/**
 * The Job Board side's link to the saved listing streams.
 *
 * A Board calls `board-intake-step` again and again while any stream it reads
 * has unread records; each call judges small batches, several at once, and
 * saves each as it finishes (boardIntake.js), so the first cards appear while
 * a long scrape is still running and an interrupted step redoes little. Nothing here starts, pauses or steers a search.
 */
import fs from 'node:fs';
import { answerKey, answerKeyOfText, boardAnswerMemo, removeBoardAnswerMemo } from './boardIntakeAnswerMemo.js';
import path from 'node:path';
import { filterAppliedListings } from '../../../../../shared/src/utils/applicationBundleIdentity.js';
import { createBoardDeletedMatcher } from '../../../../../shared/src/utils/jobListingIdentity.js';
import { normalizeText } from '../../../../../shared/src/utils/jobLocationConsolidation.js';
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { filterNonEnglishJobsInSlices } from '../../../../../shared/src/utils/jobLanguage.js';
import { noteMainStep } from '../../../../../shared/electron/ipc/perfDiagnostics.js';
import { logger } from '../../../../../shared/electron/logger.js';
import { measureJobListingStreamBacklog, readJobListingStream, readJobListingStreamHolds, readLatestJobListingStreamStatus, setJobListingStreamHolds } from '../../../../../shared/electron/ipc/jobListingStream.js';
import { evaluateJobPreferences, screenJobRolesByTitle } from '../../../../../shared/electron/ipc/jobPreferences.js';
import { needsRoleScreen } from '../../../../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { getJobRoleScreenVerdictStore } from '../../../../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { appendJobsHistory, dedupAgainstHistory } from '../../../../../shared/electron/ipc/jobsHistory.js';
import { coordinatorSeenLookup, loadCoordinatorHistory, recordCoordinatorJudged, recordCoordinatorShown, soloSeenRows } from '../../../../../shared/electron/ipc/jobCoordinatorHistory.js';
import { callLLMRaw, callLLMText } from '../../../../../shared/electron/ipc/llm.js';
import { loadAppliedListingKeys } from '../../../../../shared/electron/ipc/savedApplicationReceipts.js';
import { jobListingStreamRoot } from '../../../../../shared/electron/ipc/sharedAppData.js';
import { coordinatorIdsForStreams, readJobCoordinatorRegistry, readJobCoordinatorRegistryCached } from '../../../../../shared/electron/ipc/jobCoordinatorRegistry.js';
import { matchTabMembersFromRegistry } from '../../../../../shared/src/utils/matchTabs.js';
import { BOARD_INTAKE_LISTINGS_PER_BATCH, BOARD_INTAKE_BATCHES_AT_ONCE, emptyBoardIntakeInsights, mergeBoardIntakeInsights, boardMemberRun, boardRowBestScore, boardRowJudgedByOtherPlan, boardRowMatchedMembers, boardRowShown, runBoardIntakeStep, runBoardReevaluationStep } from './boardIntake.js';
import {
  appendBoardListingRecords, appendBoardListingRecordsWith, boardJobBodyTrimmed, boardListingStorePath, boardRowRecord, boardRowTakenAt, compactBoardListingStore,
  loadBoardListingState, removeBoardListingStore, summarizeBoardListingState, summarizeBoardLiveBytes,
} from './boardListingStore.js';
import { BOARD_BODY_SLIM_RETRY_MS, BOARD_BODY_TRIM_EVERY_MS, boardLocationSiblingKeys, runBoardBodyTrimPass } from './boardBodyTrim.js';
import { createBoardBodySources } from './boardBodyRestore.js';
import {
  BOARD_LIVE_TRIM_RATIO, boardCapacityForWindow, boardCapacityRecords, boardLiveCapacity, boardLiveLimitsFor, boardLiveReadLimit, boardPendingDisplayHolds, boardStreamHoldsAfterStep,
} from './boardLiveCap.js';
import { isBigQueryOutboxConfigured } from '../../../../../shared/electron/bigquery/bigQueryOutbox.js';
import { bigQueryMirrorDisabledByEnv } from '../../../../../shared/electron/bigquery/bigQueryMirror.js';
import { getBigQueryClient } from '../../../../../shared/electron/bigquery/bigQueryClient.js';
import { isBigQueryFolderOpen, jobStreamsFolderSpec } from '../../../../../shared/electron/bigquery/bigQueryFolderStore.js';
import { checkpointBoardListingStore, ensureBoardListingStore, isBoardListingStoreInBigQuery, releaseRemovedBoardListingStore } from './boardListingRecordSet.js';
import { getScopedJobsTelemetry } from '../../../../../shared/electron/ipc/jobs/state.js';
import { UNSCORED_FALLBACK_SCORE, officialPostingConsumerJobs, restoreOfficialPostingConsumerIdentity, scoreRowsOnCareerRecord, screenJobsOnCareerRecord, screenedScoreRow } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { hasResolvedJobDescription } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';

/** Which listings a re-evaluation takes: only those never scored, or every kept one. */
const REEVALUATION_SELECTORS = Object.freeze({
  // A listing with no career data to score it on is left until there is some.
  unscored: (row, run, boardCareer) => row.state === 'unscored'
    && (row.reason !== 'no-career' || !!(boardCareer || run?.careerSnapshotId)),
  all: row => ['scored', 'filtered', 'unscored'].includes(row.state),
});

// A Board preferences read pages through a potentially large saved pool while
// live intake can keep changing the folded store. Keep one small array of row
// references so every page belongs to the same revision without rebuilding the
// full candidate list (and copying every listing body) for each 500-row page.
const boardCandidateSnapshots = new Map();
let boardCandidateSnapshotSequence = 0;
const BOARD_CANDIDATE_SNAPSHOT_TTL_MS = 5 * 60 * 1000;
const BOARD_CANDIDATE_SNAPSHOT_LIMIT = 12;

function rememberBoardCandidateSnapshot(snapshot) {
  const now = Date.now();
  for (const [id, candidate] of boardCandidateSnapshots) {
    if (candidate.expiresAt <= now) boardCandidateSnapshots.delete(id);
  }
  while (boardCandidateSnapshots.size >= BOARD_CANDIDATE_SNAPSHOT_LIMIT) {
    boardCandidateSnapshots.delete(boardCandidateSnapshots.keys().next().value);
  }
  const id = `${now.toString(36)}-${(++boardCandidateSnapshotSequence).toString(36)}`;
  boardCandidateSnapshots.set(id, { ...snapshot, expiresAt: now + BOARD_CANDIDATE_SNAPSHOT_TTL_MS });
  return id;
}

const rejudgeNotBefore = new Map();
// One `board-intake-step` at a time per Board record. The Board's intake effect can run again while a step is
// still going (a career-override approval changes its career snapshot, for one), and the step it left running is
// not stopped. Two steps at once each load the same saved stream positions, so they read and judge the same
// listings twice (AI spend doubled) and each overwrites the report's step history with its own start-time copy.
// A second call waits for the one running and then starts from the positions it saved.
const intakeStepRunning = new Map();
// 14-day expiry of listings that never became cards (boardExpiredRowRecords): at most one pass per Board every 30 minutes.
const expiryNotBefore = new Map();

// Body trimming (boardBodyTrim.js): at most one pass per Board an hour, never two at once.
const trimNotBefore = new Map();
const trimRunning = new Map();
// What each Board's last trim pass in this process did (counts only; for the bug report).
const lastTrimByStore = new Map();
// When each Board's latest trim pass started (an urgent pass waits BOARD_BODY_SLIM_RETRY_MS after it).
const trimStartedAt = new Map();
// Whether each Board's last step had Board preferences on: once they are cleared, the pool kept whole for them
// is trimmed at the next pass without waiting out the hour.
const overrideWasOn = new Map();
// Boards that made stubs in this process: the stop at the cap applies to them.
const stubsMade = new Set();
/** The trim pass running for a Board record now, if any (tests wait on it). */
export function boardBodyTrimRunning(storePath) {
  return trimRunning.get(storePath) || null;
}

// A hidden row trimmed earlier that is now a location sibling of a shown card
// gets its text back (it is never trimmed while it is one): one fetch at a
// time per Board, in the background, and a failed one waits half an hour.
const siblingRestoreRunning = new Map();
const siblingRestoreNotBefore = new Map();
/** The sibling text restore running for a Board record now, if any (tests wait on it). */
export function boardSiblingRestoreRunning(storePath) {
  return siblingRestoreRunning.get(storePath) || null;
}

/** Trimmed rows that are location siblings of a shown card now (their text can still come back). */
export function boardTrimmedSiblingRows(state) {
  const siblings = boardLocationSiblingKeys(state);
  return [...siblings].map(key => state.rows.get(key)).filter(row => row && boardJobBodyTrimmed(row.job) && !row.job.bodyTrim.unavailable);
}

// The Board preference override reads every filtered and scored row in full. Rows whose text BigQuery
// holds are fetched back once, in one batched fetch, and written back whole (the trim pass leaves the
// pool alone while the override is on, so they stay whole until it is cleared, and then become stubs
// again once a push confirms them, as any whole hidden row does). Every later read of the pool is then local: nothing is fetched again per
// change of the rows. A failed fetch waits a few minutes before the next one.
const overrideRestoreNotBefore = new Map();
/** Rows fetched back per query (each query reads the push days of its rows once). */
export const BOARD_OVERRIDE_RESTORE_CHUNK = 20000;
/** Limit on each of those fetches (a whole pool's text is larger than a page's). */
export const BOARD_OVERRIDE_RESTORE_TIMEOUT_MS = 120000;
/** After a failed fetch, the override's pool is not fetched again for this long. */
export const BOARD_OVERRIDE_RESTORE_RETRY_MS = 5 * 60 * 1000;
const inOverridePool = row => (row.state === 'filtered' || row.state === 'scored') && !!row.job;
const trimmedInPool = state => [...state.rows.values()].filter(row => inOverridePool(row) && boardJobBodyTrimmed(row.job) && !row.job.bodyTrim.unavailable);

// Live-state cap (boardLiveCap.js): whether a Board has stream holds on file (unknown until read once per process).
const boardHasHolds = new Map();
const sameHolds = (a, b) => JSON.stringify(Object.entries(a || {}).map(([id, hold]) => [id, hold?.day ?? null]).sort())
  === JSON.stringify(Object.entries(b || {}).map(([id, hold]) => [id, hold?.day ?? null]).sort());

/**
 * After a step: the Board holds its unread day of each stream while it is
 * full, and until it has read past it, so pruning keeps the listings waiting
 * for it. Best effort: a failed write is logged and tried at the next step.
 */
async function syncBoardStreamHolds({ storePath, nodeId, streamIds, streams, stopped, state = null, root = jobListingStreamRoot() }) {
  const pendingDisplay = boardPendingDisplayHolds(state);
  if (!root || (!stopped && boardHasHolds.get(storePath) === false && Object.keys(pendingDisplay).length === 0)) return;
  const scope = path.basename(storePath);
  try {
    const previous = (await readJobListingStreamHolds(root))[scope] || {};
    const next = boardStreamHoldsAfterStep({ stopped, streams, previous });
    // A scored listing remains in the source stream until the renderer confirms
    // its Board commit. Hold its source day even though intake has persisted a
    // copy, so retention cannot discard the last retryable source record.
    for (const [streamId, pending] of Object.entries(pendingDisplay)) {
      const existing = next[streamId];
      const oldDay = existing?.day ?? null;
      const pendingDay = pending?.day ?? null;
      next[streamId] = { day: oldDay === null || pendingDay === null ? null : (oldDay < pendingDay ? oldDay : pendingDay) };
    }
    // A stream this step could not read keeps its hold.
    for (const streamId of streamIds) if (previous[streamId] && !streams?.[streamId] && !next[streamId]) next[streamId] = previous[streamId];
    if (!sameHolds(previous, next)) {
      const written = await setJobListingStreamHolds(root, scope, next, { now: Date.now() });
      if (!written) { logger.warn(`[BoardIntake][${nodeId}] the Board is full but could not hold its unread stream days (the streams are not open in this process)`); return; }
    }
    boardHasHolds.set(storePath, Object.keys(next).length > 0);
  } catch (error) {
    logger.warn(`[BoardIntake][${nodeId}] stream holds not saved: ${error?.message || error}`);
  }
}

/** Establish source retention before intake can move its durable read cursor. */
async function holdBoardStreamsBeforeStep({ storePath, nodeId, streamIds, state, root = jobListingStreamRoot() }) {
  const ids = [...new Set((streamIds || []).filter(id => typeof id === 'string' && id))];
  if (ids.length === 0) return;
  const scope = path.basename(storePath);
  const previous = (await readJobListingStreamHolds(root))[scope] || {};
  const next = { ...previous };
  const keepFrom = (streamId, day) => {
    const oldDay = next[streamId]?.day ?? null;
    next[streamId] = { day: oldDay === null || day === null ? null : (oldDay < day ? oldDay : day) };
  };
  for (const [streamId, hold] of Object.entries(boardPendingDisplayHolds(state))) keepFrom(streamId, hold.day);
  for (const streamId of ids) {
    const position = state?.positions?.get(streamId);
    keepFrom(streamId, typeof position?.day === 'string' ? position.day : null);
  }
  if (!sameHolds(previous, next) && !await setJobListingStreamHolds(root, scope, next, { now: Date.now() })) {
    throw new Error(`[BoardIntake][${nodeId}] source listings could not be secured before processing; the queue position was not advanced.`);
  }
  boardHasHolds.set(storePath, Object.keys(next).length > 0);
}

/** Drop a Board's holds on one stream (`streamId`), or on all of them (null). */
async function forgetBoardStreamHolds({ storePath, nodeId, streamId = null, root = jobListingStreamRoot() }) {
  if (!root || boardHasHolds.get(storePath) === false) return;
  const scope = path.basename(storePath);
  try {
    const previous = (await readJobListingStreamHolds(root))[scope] || {};
    const next = streamId ? Object.fromEntries(Object.entries(previous).filter(([id]) => id !== streamId)) : {};
    if (sameHolds(previous, next) || await setJobListingStreamHolds(root, scope, next, { now: Date.now() })) boardHasHolds.set(storePath, Object.keys(next).length > 0);
  } catch (error) {
    logger.warn(`[BoardIntake][${nodeId}] stream holds not removed: ${error?.message || error}`);
  }
}

/**
 * Write fetched-back text over trimmed rows (compare and set, in the
 * serialized append): only a row still the one fetched for (same mark, time
 * and marker) is written, whole when its text came back (`restored`: key →
 * job), marked unavailable when it did not. Returns the rows written.
 */
async function writeBackRestoredRows(storePath, rows, restored, details = new Map()) {
  const snapshot = new Map(rows.map(row => [row.key, row]));
  const at = Date.now();
  const { appended } = await appendBoardListingRecordsWith(storePath, (current) => {
    const records = [];
    for (const [key, was] of snapshot) {
      const row = current.rows.get(key);
      if (!row || row.mark !== was.mark || row.at !== was.at || JSON.stringify(row.job?.bodyTrim) !== JSON.stringify(was.job.bodyTrim)) continue;
      // The row is the one fetched for, so its restored job is its whole job.
      const job = restored.get(key);
      // A stub slimmed to its whole job gets its full verdicts and scores back with its text (when they are still the ones rebuilt from).
      const detail = job ? details.get(key) : null;
      if (detail && (JSON.stringify(row.verdicts) !== JSON.stringify(was.verdicts) || JSON.stringify(row.scores) !== JSON.stringify(was.scores))) continue;
      records.push(boardRowRecord({ ...row, ...(detail ? { verdicts: detail.verdicts, scores: detail.scores } : {}), job: job || { ...row.job, bodyTrim: { ...row.job.bodyTrim, unavailable: { at } } } }));
    }
    return records;
  }, { now: at });
  return appended;
}

let bodySourcesCache = null;
/**
 * The BigQuery sources trimming and restoring read, or null when the mirror
 * is off (then nothing is trimmed and nothing trimmed can come back). The
 * stream source counts only while this process has the lazy stream folder open.
 */
function defaultBoardBodySources() {
  if (!isBigQueryOutboxConfigured() || bigQueryMirrorDisabledByEnv()) return null;
  const streamRoot = jobListingStreamRoot();
  const spec = streamRoot ? jobStreamsFolderSpec({ sharedRoot: path.dirname(streamRoot) }) : null;
  const streamSpec = spec && isBigQueryFolderOpen(spec) ? spec : null;
  const id = `${streamRoot}\n${streamSpec?.store || ''}`;
  if (bodySourcesCache?.id !== id) bodySourcesCache = { id, sources: createBoardBodySources({ client: getBigQueryClient(), streamRoot, streamSpec }) };
  return bodySourcesCache.sources;
}

/**
 * Hidden text not yet confirmed in BigQuery (characters of whole jobs) above
 * which a trim pass first pushes the Board's changes (a checkpoint), so new
 * rows become stubs in the same session instead of at the next quit.
 */
export const BOARD_CHECKPOINT_MIN_CHARS = 16 * 1024 * 1024;

/**
 * Rows to drop because their cards were deleted through a whole Combine
 * (`settledKeys`, which leave out keys a live card holds): a live row that
 * carries a job becomes dropped:deleted, without its job, which frees its
 * space. A listing with a card on the canvas (`protectedKeys`) is never
 * dropped. A Coordinator row's members all get the same verdict, so no
 * member judges it again. Built inside the serialized append (compare and set).
 */
export function boardDeletedRowRecords(state, settledKeys, { protectedKeys = [] } = {}) {
  if (!Array.isArray(settledKeys) || settledKeys.length === 0) return [];
  const isDeleted = createBoardDeletedMatcher(settledKeys);
  const kept = new Set(Array.isArray(protectedKeys) ? protectedKeys : []);
  const records = [];
  for (const row of state.rows.values()) {
    if (!row.job || row.state === 'dropped' || kept.has(row.key)) continue;
    if (!isDeleted({ ...row.job, listingStreamKey: row.key }, { copies: false })) continue;
    const verdicts = row.verdicts ? Object.fromEntries(Object.entries(row.verdicts).map(([memberId, verdict]) => [memberId, {
      mark: verdict?.mark || row.mark, streamId: verdict?.streamId || row.streamId, ...(verdict?.runId ? { runId: verdict.runId } : {}), state: 'dropped', reason: 'deleted',
    }])) : null;
    records.push({
      t: 'row', key: row.key, streamId: row.streamId, runId: row.runId, state: 'dropped', reason: 'deleted', mark: row.mark,
      ...(verdicts ? { verdicts } : {}), ...(row.originMemberId ? { originMemberId: row.originMemberId } : {}),
    });
  }
  return records;
}

/** How long a listing that never became a card stays on the Board (owner decision 2026-12-08: 14 days, was 7). */
export const BOARD_UNSHOWN_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * How long a listing scored 70 or more stays waiting in the Board's reserve (held back because the Board
 * is full) before it goes (owner decision 2026-12-08). Only listings the Board names as its reserve.
 */
export const BOARD_RESERVE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Expiry runs at most this often per Board. */
export const BOARD_EXPIRY_EVERY_MS = 30 * 60 * 1000;

/**
 * Listings that never became a card, dropped once the Board has held them for
 * `maxAgeMs` (counted from when it first took them): ruled out by the rules,
 * scored below 70, still waiting for text, or never scored. A row scored 70
 * or more goes only when the Board names it as waiting in its reserve
 * (`reserveKeys`, from its last build) and it is older than `reserveMaxAgeMs`;
 * one the Board does not name is kept. Always kept: every row with a card on
 * this Board (`protectedKeys`) and a hidden row that lists another location of
 * a shown card. The row stays as a drop with its mark, so the
 * same listing arriving again unchanged costs nothing; a changed one is judged
 * as new.
 */
export function boardExpiredRowRecords(state, {
  protectedKeys = [], reserveKeys = [], now, maxAgeMs = BOARD_UNSHOWN_MAX_AGE_MS, reserveMaxAgeMs = BOARD_RESERVE_MAX_AGE_MS,
} = {}) {
  const at = Number(now);
  if (!Number.isFinite(at) || !(maxAgeMs > 0)) return [];
  const kept = new Set(Array.isArray(protectedKeys) ? protectedKeys : []);
  const reserve = new Set(Array.isArray(reserveKeys) ? reserveKeys : []);
  const siblings = boardLocationSiblingKeys(state);
  const records = [];
  for (const row of state.rows.values()) {
    if (!row.job || row.state === 'dropped' || kept.has(row.key) || siblings.has(row.key)) continue;
    const shown = row.state === 'scored' && boardRowShown(row);
    if (shown && (!reserve.has(row.key) || !(reserveMaxAgeMs > 0))) continue;
    const takenAt = boardRowTakenAt(row);
    if (!(takenAt > 0) || at - takenAt < (shown ? reserveMaxAgeMs : maxAgeMs)) continue;
    const verdicts = row.verdicts ? Object.fromEntries(Object.entries(row.verdicts).map(([memberId, verdict]) => [memberId,
      verdict?.state === 'dropped' ? verdict : {
        mark: verdict?.mark || row.mark, streamId: verdict?.streamId || row.streamId, ...(verdict?.runId ? { runId: verdict.runId } : {}), state: 'dropped', reason: 'expired',
      }])) : null;
    records.push({
      t: 'row', key: row.key, streamId: row.streamId, runId: row.runId, state: 'dropped', reason: 'expired', mark: row.mark,
      ...(row.planKey ? { planKey: row.planKey } : {}), ...(verdicts ? { verdicts } : {}), ...(row.originMemberId ? { originMemberId: row.originMemberId } : {}),
      firstAt: takenAt,
    });
  }
  return records;
}

/** Rows per `board-intake-candidates` page. */
export const BOARD_INTAKE_CANDIDATES_PAGE = 500;

/**
 * A row as the Board window reads it. originHubId is the stream that delivered
 * the row; for a Coordinator row it is the origin member (the first passing
 * member this Board is connected to), so the Board groups the card under the
 * member box it already shows. originMemberId names the same member for
 * per-member readers. A scored row carries `boardBestScore`, the score the
 * card floor reads (the best over the members that matched it).
 */
function boardWindowRow(row) {
  const best = row.state === 'scored' ? boardRowBestScore(row) : null;
  return {
    ...row.job, originHubId: (row.verdicts && row.originMemberId) || row.streamId, listingStreamKey: row.key, listingStreamMark: row.mark,
    ...(row.verdicts ? { originMemberId: row.originMemberId || null, matchedMembers: boardRowMatchedMembers(row) } : {}),
    ...(best !== null ? { boardBestScore: best } : {}),
  };
}

/** Location consolidation groups postings of one title at one company. */
const consolidationGroupKey = job => `${normalizeText(job?.title)}\n${normalizeText(job?.company)}`;

/**
 * What the Board shows of its record. Shown: every scored row whose best score
 * is at least 70. Location siblings: a hidden scored row with the same
 * normalized title and company as a shown row, sent so a shown card lists the
 * same locations as before (it is never a card of its own: the floor hides
 * it). Hidden: every other scored row, by key only, so the Board can record it
 * as seen in the Combine that would have shown it. A screened row (`screenOnly`)
 * is only ever a hidden key.
 */
export function boardShownRows(state) {
  const scored = [...state.rows.values()].filter(row => row.state === 'scored' && row.job);
  const shown = new Set(scored.filter(boardRowShown));
  const shownGroups = new Set([...shown].map(row => consolidationGroupKey(row.job)));
  const rows = [];
  const hiddenKeys = [];
  for (const row of scored) {
    if (shown.has(row)) rows.push(boardWindowRow(row));
    // A screened listing was never preference-checked, so its location and links must not reach a card.
    else if (!row.job.screenOnly && shownGroups.has(consolidationGroupKey(row.job))) rows.push({ ...boardWindowRow(row), consolidationOnly: true });
    else hiddenKeys.push({ key: row.key, originHubId: (row.verdicts && row.originMemberId) || row.streamId, ...(row.job.screenOnly ? { screenOnly: true } : {}) });
  }
  return { rows, hiddenKeys, hiddenBelowThreshold: scored.length - shown.size };
}

/** Each Coordinator's published members, for scoping its re-read trigger. */
async function coordinatorMemberLists(coordinatorIds) {
  const registry = await readJobCoordinatorRegistry().catch(() => null);
  return Object.fromEntries(coordinatorIds.map(id => [id, registry?.coordinators?.[id]?.members || []]));
}

function normalizedIds(value) {
  return [...new Set((Array.isArray(value) ? value : []).filter(id => typeof id === 'string' && id))];
}

/**
 * The Board's seen-history loaders, shared by the handlers and the solo-equivalence test.
 * `loadSeen` is one load per step: what was already shown on a Board, and what was applied to.
 * `loadMemberSeen` is for Coordinator listings only: which members have not seen a listing yet.
 */
export function boardSeenLoaders({ canvasFilePath, nodeId = null }) {
  return {
    loadSeen: async () => {
      // A solo Search's listings also count as seen when a Coordinator showed them for that Search.
      const history = await loadCoordinatorHistory(canvasFilePath);
      const rowsByStream = new Map();
      const historyFor = (streamId) => {
        if (typeof streamId !== 'string' || !streamId) return history.legacy;
        if (!rowsByStream.has(streamId)) rowsByStream.set(streamId, soloSeenRows(history, streamId));
        return rowsByStream.get(streamId);
      };
      let appliedKeys = new Set();
      try {
        appliedKeys = await loadAppliedListingKeys(canvasFilePath);
      } catch (error) {
        logger.warn(`[BoardIntake][${nodeId}] applied-listing check unavailable: ${error?.message || error}`);
      }
      return {
        dropSeen(jobs, streamId = null) {
          const afterHistory = new Set(dedupAgainstHistory(jobs, historyFor(streamId)).kept);
          const notSeen = jobs.filter(job => afterHistory.has(job));
          const afterApplied = new Set(filterAppliedListings(notSeen, appliedKeys).kept);
          return {
            seen: jobs.filter(job => !afterHistory.has(job)),
            applied: notSeen.filter(job => !afterApplied.has(job)),
          };
        },
      };
    },
    loadMemberSeen: async () => {
      // One index per distinct question, not one per listing: the history is tens of thousands of rows.
      return coordinatorSeenLookup(await loadCoordinatorHistory(canvasFilePath));
    },
  };
}

const MARKED_INTAKE_STEPS = Object.freeze({
  readStream: 'intake:read-stream', loadSeen: 'intake:load-seen', loadMemberSeen: 'intake:load-member-seen', filterLanguage: 'intake:language',
  evaluate: 'intake:evaluate', screen: 'intake:screen', score: 'intake:score', save: 'intake:save', recordJudged: 'intake:record-judged', restoreBodies: 'intake:restore-bodies',
});

/**
 * The same dependencies, each long one marking when it starts and when it has
 * answered (`…:done`): what runs after a `:done` mark is the intake's own work
 * between two dependencies.
 */
export function markedSteps(deps, mark = noteMainStep) {
  const marked = { ...deps };
  for (const [name, label] of Object.entries(MARKED_INTAKE_STEPS)) {
    const run = deps[name];
    if (typeof run !== 'function') continue;
    marked[name] = (...args) => {
      mark(label);
      let result;
      try {
        result = run(...args);
      } catch (error) {
        mark(`${label}:done`);
        throw error;
      }
      if (result && typeof result.then === 'function') return result.finally(() => mark(`${label}:done`));
      mark(`${label}:done`);
      return result;
    };
  }
  return marked;
}

/** Finished steps that judged listings, kept on the intake telemetry for the report's read rate. */
export const BOARD_INTAKE_HISTORY_MAX = 20;
/** Strict preference ids kept per step and in the running total (largest counts first). */
const BOARD_FILTERED_RULES_MAX = 40;

/** `{ id: { category, count } }` kept to the `max` largest counts. */
function topFilteredRules(byRule, max = BOARD_FILTERED_RULES_MAX) {
  return Object.fromEntries(Object.entries(byRule || {}).sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1)).slice(0, max)
    .map(([id, { category, count }]) => [id, { category, count }]));
}

/** The running total of filtered-by-rule counts with one step's added. */
export function addFilteredRules(total, step) {
  const out = Object.fromEntries(Object.entries(total || {}).map(([id, value]) => [id, { ...value }]));
  for (const [id, { category, count }] of Object.entries(step || {})) {
    const slot = out[id] ||= { category, count: 0 };
    slot.count += count;
    if (!slot.category && category) slot.category = category;
  }
  return topFilteredRules(out);
}

/** The history of finished steps with one more (only steps that judged listings), newest last. */
export function boardIntakeHistoryWith(history, entry) {
  const list = Array.isArray(history) ? history.slice() : [];
  if (entry && entry.judged > 0) list.push(entry);
  return list.slice(-BOARD_INTAKE_HISTORY_MAX);
}

/**
 * Stream bytes a step's read moved past: the positions' offset difference on
 * the same day file. Null when a stream moved to another day (not measured).
 */
export function boardStepStreamBytes(before, streams) {
  let bytes = 0;
  for (const [streamId, { position } = {}] of Object.entries(streams || {})) {
    const from = before.get(streamId) || null;
    const to = position || null;
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    if (!to || !from || from.day !== to.day || !Number.isSafeInteger(from.offset) || !Number.isSafeInteger(to.offset)) return null;
    bytes += Math.max(0, to.offset - from.offset);
  }
  return bytes;
}

/**
 * What is left to read in the streams a step read, from each stream's position:
 * a stat per stream, nothing read or fetched. `unreadBytes` is null when a
 * current day file is not on this computer (`notMeasured` counts them).
 */
export async function measureBoardStreamBacklog(streamIds, positionOf, measure = (streamId, position) => measureJobListingStreamBacklog(jobListingStreamRoot(), streamId, position)) {
  const out = { at: Date.now(), streams: 0, unreadBytes: 0, notMeasured: 0, laterDays: 0, laterDaysBytes: 0 };
  for (const streamId of streamIds) {
    const found = await Promise.resolve().then(() => measure(streamId, positionOf(streamId))).catch(() => undefined);
    out.streams += 1;
    // A stream with no folder (never written) has nothing to read.
    if (found === null) continue;
    if (Number.isSafeInteger(found?.unreadBytes)) out.unreadBytes += found.unreadBytes;
    else out.notMeasured += 1;
    out.laterDays = out.laterDays !== null && Number.isSafeInteger(found?.laterDays) ? out.laterDays + found.laterDays : null;
    if (out.laterDaysBytes !== null) out.laterDaysBytes = Number.isSafeInteger(found?.laterDaysBytes) ? out.laterDaysBytes + found.laterDaysBytes : null;
  }
  if (out.notMeasured > 0) out.unreadBytes = null;
  return out;
}

/**
 * Hidden keys the Board named that its record no longer holds as scored, by
 * what became of them: expired (the 14-day expiry), withdrawn, other dropped,
 * filtered, judged again (another state or content), or missing.
 */
export function classifyRefusedBoardRow(stored) {
  if (!stored) return 'missing';
  if (stored.state === 'dropped') return stored.reason === 'expired' ? 'expired' : stored.reason === 'withdrawn' ? 'withdrawn' : 'dropped';
  if (stored.state === 'filtered') return 'filtered';
  return 'rejudged';
}

/** The size of a Board's file on disk in bytes, or null when it cannot be read. */
async function fileBytesOf(storePath) {
  try { return (await fs.promises.stat(storePath)).size; } catch { return null; }
}

export function registerBoardIntakeHandlers(ctx) {
  const { handleSafe, resolvePinnedScoringInputForHandler, runScoreBatch, runGapReview } = ctx;
  const bodySources = typeof ctx.boardBodySources === 'function' ? ctx.boardBodySources : defaultBoardBodySources;
  // The preference check; a test passes its own.
  const evaluatePreferences = ctx.boardEvaluatePreferences || evaluateJobPreferences;
  // 14-day expiry of listings that never became cards; a test set on fixed past dates passes null to keep its rows.
  const unshownMaxAgeMs = ctx.boardUnshownMaxAgeMs === undefined ? BOARD_UNSHOWN_MAX_AGE_MS : ctx.boardUnshownMaxAgeMs;
  const unshownReserveMaxAgeMs = ctx.boardReserveMaxAgeMs === undefined ? BOARD_RESERVE_MAX_AGE_MS : ctx.boardReserveMaxAgeMs;
  // The live-state limits (boardLiveCap.js); a test passes small ones. The stop at the cap is on (T2)
  // once hidden rows do become stubs: the Board is held in BigQuery and holds stubs (or made some in this
  // process). Until then (today's 208 MB Board on its first start, before its first push) and wherever
  // no stub can be made, the 240 MB ceiling stays, so a Board never opens full.
  // While Board preferences are on, their pool is kept whole (it is read in full), so the Board stops at the
  // ceiling instead of the cap: switching them on does not make today's Board full at once.
  const liveLimits = typeof ctx.boardLiveLimits === 'function' ? ctx.boardLiveLimits
    : ({ storePath, state, overrideActive = false }) => boardLiveLimitsFor({ overrideActive, canStub: !overrideActive && canStub(storePath, state) });
  const canStub = typeof ctx.boardCanStub === 'function' ? ctx.boardCanStub
    : (storePath, state) => isBoardListingStoreInBigQuery(storePath) && (stubsMade.has(storePath) || summarizeBoardListingState(state).bodyStubbed > 0);
  // Pushing the Board during the session (boardListingRecordSet.js); a test passes its own.
  const checkpoint = typeof ctx.boardCheckpoint === 'function' ? ctx.boardCheckpoint : storePath => checkpointBoardListingStore(storePath);
  const checkpointAtChars = Number.isFinite(ctx.boardCheckpointMinChars) ? ctx.boardCheckpointMinChars : null;

  /**
   * After an idle, caught-up step: one trim pass in the background, at most
   * hourly. The Board names its cards' listings (`protectedKeys`) and whether
   * its preference override is on; without that nothing is trimmed.
   */
  const startBodyTrim = ({ storePath, nodeId, trim, nearCap = false }) => {
    if (!trim || typeof trim !== 'object' || !Array.isArray(trim.protectedKeys)) return null;
    const overrideOn = trim.overrideActive === true;
    if (overrideWasOn.get(storePath) === true && !overrideOn && !trimRunning.has(storePath)) trimNotBefore.delete(storePath);
    overrideWasOn.set(storePath, overrideOn);
    // An emptied, full Board asks for its space now (`urgent`): the hourly wait is skipped, at most every BOARD_BODY_SLIM_RETRY_MS.
    const urgentOk = trim.urgent === true && Date.now() >= (trimStartedAt.get(storePath) || 0) + BOARD_BODY_SLIM_RETRY_MS;
    if (trimRunning.has(storePath) || (Date.now() < (trimNotBefore.get(storePath) || 0) && !urgentOk)) return null;
    const sources = bodySources();
    if (!sources) return null;
    trimNotBefore.set(storePath, Date.now() + BOARD_BODY_TRIM_EVERY_MS);
    trimStartedAt.set(storePath, Date.now());
    const pass = () => runBoardBodyTrimPass({
      storePath, sources, protectedKeys: trim.protectedKeys.filter(key => typeof key === 'string').slice(0, 100000), overrideActive: trim.overrideActive === true,
      // Stubs made before their verdicts and scores were slimmed shrink once the whole job is read back.
      ...(typeof sources.board?.wholeJobs === 'function' ? { fetchWholeJobs: sources.board.wholeJobs } : {}),
      log: line => logger.warn(`[BoardIntake][${nodeId}] text trim: ${line}`),
    });
    const run = (async () => {
      let result = await pass();
      // Hidden rows no push has confirmed yet: push the Board now (a checkpoint) and stub them in this session.
      if (result.unconfirmedChars >= (checkpointAtChars ?? BOARD_CHECKPOINT_MIN_CHARS) || (nearCap && result.unconfirmedChars > 0)) {
        const pushed = await checkpoint(storePath, { log: line => logger.warn(line) }).catch((error) => {
          logger.warn(`[BoardIntake][${nodeId}] the Board could not be pushed to BigQuery during the session: ${error?.message || error}`);
          return null;
        });
        if (pushed?.outcome === 'checkpointed' || pushed?.outcome === 'unchanged') {
          const again = await pass();
          // A listing text-trimmed in the first pass and made a stub in the second is one listing, counted once.
          const written = new Set([...(result.trimmedKeys || []), ...(again.trimmedKeys || [])]);
          const stubKeys = new Set([...(result.stubbedKeys || []), ...(again.stubbedKeys || [])]);
          let stubbed = stubKeys.size;
          if (stubKeys.size > 0) {
            const after = await loadBoardListingState(storePath);
            stubbed = [...stubKeys].filter(key => after.rows.get(key)?.job?.bodyTrim?.stub === true).length;
          }
          result = { ...again, trimmed: written.size, stubbed, trimmedKeys: [...written], stubbedKeys: [...stubKeys], slimmed: (result.slimmed || 0) + (again.slimmed || 0),
            hashed: (result.hashed || 0) + (again.hashed || 0), checkpoint: pushed };
        }
      }
      return result;
    })().then((result) => {
      const slim = result.slim && typeof result.slim === 'object' ? { ...result.slim } : null;
      lastTrimByStore.set(storePath, {
        ts: Date.now(), ok: true, trimmed: result.trimmed, stubbed: result.stubbed || 0, slimmed: result.slimmed || 0, slim,
        candidates: result.candidates, confirmed: result.confirmed, checkpointOutcome: result.checkpoint?.outcome || null,
        hashed: result.hashed || 0, skipped: result.skipped || null, excluded: result.excluded && typeof result.excluded === 'object' ? { ...result.excluded } : null,
      });
      if (result.stubbed > 0) stubsMade.add(storePath);
      if (slim) {
        if (result.slimmed > 0) logger.info(`[BoardIntake][${nodeId}] slimmed ${result.slimmed} fat stub(s) (${slim.eligible} eligible, ${slim.fetched} fetched, ${slim.remaining} still to slim)`);
        else if (slim.eligible > 0) {
          const counts = `${slim.eligible} eligible, ${slim.requested} requested, ${slim.fetched} fetched, ${slim.missing} missing, ${slim.notMatching} not matching, ${slim.nothingToSlim} nothing to slim, ${slim.changed} changed${slim.failure ? `, failed: ${slim.failure}` : ''}`;
          const level = slim.failure || slim.missing > 0 || slim.notMatching > 0 ? 'warn' : 'info';
          logger[level](`[BoardIntake][${nodeId}] stub slimming slimmed none: ${slim.skipped || counts}`);
        }
        // More stubs to slim after a productive pass, or sources not ready yet: do not wait the whole hour.
        if ((slim.remaining > 0 && result.slimmed > 0) || slim.skipped === 'not-ready') trimNotBefore.set(storePath, Date.now() + BOARD_BODY_SLIM_RETRY_MS);
      }
      if (result.hashed > 0) logger.info(`[BoardIntake][${nodeId}] ${result.hashed} stub(s) now keep their criteria by hash`);
      if (result.trimmed > 0) logger.info(`[BoardIntake][${nodeId}] kept ${result.trimmed} hidden listing(s) only in BigQuery (${result.stubbed || 0} as stubs; ${result.candidates} checked, ${result.confirmed} confirmed)`);
      return result;
    }, (error) => {
      lastTrimByStore.set(storePath, { ts: Date.now(), ok: false, trimmed: null, stubbed: null, slimmed: null, slim: null, candidates: null, confirmed: null, checkpointOutcome: null });
      logger.warn(`[BoardIntake][${nodeId}] text trim failed and will be tried next hour: ${error?.message || error}`);
      return null;
    }).finally(() => { if (trimRunning.get(storePath) === run) trimRunning.delete(storePath); });
    trimRunning.set(storePath, run);
    return run;
  };

  /** Trimmed text back for `rows` (batched); null when BigQuery cannot be read in this process. */
  const restoreBodies = (rows, options) => {
    const sources = bodySources();
    if (!sources) throw Object.assign(new Error('Listing text kept in BigQuery cannot be fetched: BigQuery is off.'), { code: 'BODY_UNREACHABLE' });
    return options ? sources.restore(rows, options) : sources.restore(rows);
  };

  /**
   * The override pool's rows whose text BigQuery holds, fetched back and
   * written back whole (compare and set: a row changed since is left for the
   * next read). A row whose text is gone is marked unavailable. Throws when
   * the fetch fails; then no row changes. Returns the rows written.
   */
  const writeBackOverridePool = async ({ storePath, nodeId, rows }) => {
    if (Date.now() < (overrideRestoreNotBefore.get(storePath) || 0)) {
      throw Object.assign(new Error('Listing text could not be fetched from BigQuery a moment ago; it is tried again in a few minutes.'), { code: 'BODY_RESTORE_WAIT' });
    }
    const restored = new Map();
    const details = new Map();
    try {
      for (let start = 0; start < rows.length; start += BOARD_OVERRIDE_RESTORE_CHUNK) {
        const fetched = await restoreBodies(rows.slice(start, start + BOARD_OVERRIDE_RESTORE_CHUNK), { timeoutMs: BOARD_OVERRIDE_RESTORE_TIMEOUT_MS });
        for (const [key, job] of fetched.restored) restored.set(key, job);
        for (const [key, detail] of fetched.details || []) details.set(key, detail);
      }
    } catch (error) {
      overrideRestoreNotBefore.set(storePath, Date.now() + BOARD_OVERRIDE_RESTORE_RETRY_MS);
      throw error;
    }
    const appended = await writeBackRestoredRows(storePath, rows, restored, details);
    const gone = rows.length - restored.size;
    logger.info(`[BoardIntake][${nodeId}] Board preferences read every saved listing: the text of ${restored.size} listing(s) came back from BigQuery and is kept on this computer until they are cleared`);
    if (gone > 0) logger.warn(`[BoardIntake][${nodeId}] the text of ${gone} listing(s) is no longer in BigQuery; they are left out of the preference check`);
    return appended;
  };

  /**
   * Put back the text of trimmed rows that became location siblings of a shown
   * card, so the window's "Multiple locations" card is the same as without
   * trimming (it clusters on the description). Compare and set: a row changed
   * since is left for the next step. Never inside the step, so it never slows
   * the listings being judged.
   */
  const startSiblingRestore = ({ storePath, nodeId, state }) => {
    if (siblingRestoreRunning.has(storePath) || Date.now() < (siblingRestoreNotBefore.get(storePath) || 0)) return null;
    const rows = boardTrimmedSiblingRows(state).slice(0, BOARD_INTAKE_CANDIDATES_PAGE);
    if (rows.length === 0) return null;
    const run = (async () => {
      // Never inside a step, so it can wait out a slow day-file read (about 80 s
      // on 2026-12-14; the default 20 s failed every retry all day).
      const fetched = await restoreBodies(rows, { timeoutMs: BOARD_OVERRIDE_RESTORE_TIMEOUT_MS });
      const appended = await writeBackRestoredRows(storePath, rows, fetched.restored, fetched.details);
      if (appended > 0) logger.info(`[BoardIntake][${nodeId}] brought back the text of ${fetched.restored.size} hidden listing(s) that now list a location of a shown card`);
      return appended;
    })().catch((error) => {
      siblingRestoreNotBefore.set(storePath, Date.now() + 30 * 60 * 1000);
      logger.warn(`[BoardIntake][${nodeId}] the text of location siblings could not be fetched and will be tried again: ${error?.message || error}`);
      return 0;
    }).finally(() => { if (siblingRestoreRunning.get(storePath) === run) siblingRestoreRunning.delete(storePath); });
    siblingRestoreRunning.set(storePath, run);
    return run;
  };

  // Each intake step marks where it is, so an app-process stall in the bug report (PERF) names the stretch it fell in.
  // A paid AI call's response is kept as soon as it returns, so a stop before the stage's later calls does not lose it.
  const keepEachCall = (memo, stage, careerSnapshotId, task, call) => async (prompt, options, ...rest) => {
    if (options?.task !== task) return call(prompt, options, ...rest);
    const key = answerKeyOfText(stage, careerSnapshotId, prompt, options?.cachedPrefix);
    const hit = memo.get(key);
    if (hit) return hit.value;
    const response = await call(prompt, options, ...rest);
    memo.set(key, response, { call: true });
    return response;
  };
  const intakeDeps = args => markedSteps(unmarkedIntakeDeps(args));
  const unmarkedIntakeDeps = ({ canvasFilePath, storePath, nodeId, signal, memo }) => ({
    readStream: (streamId, position, options) => readJobListingStream(jobListingStreamRoot(), streamId, position, options),
    readLatestStatus: streamId => readLatestJobListingStreamStatus(jobListingStreamRoot(), streamId),
    ...boardSeenLoaders({ canvasFilePath, nodeId }),
    recordJudged: entries => recordCoordinatorJudged(canvasFilePath, entries).catch(error => {
      logger.warn(`[BoardIntake][${nodeId}] member verdicts not recorded in seen history: ${error?.message || error}`);
    }),
    hasDescription: hasResolvedJobDescription,
    filterLanguage: async jobs => (await filterNonEnglishJobsInSlices(jobs)).jobs,
    // Judged by the preferences of the search run that found the listing.
    // Answers already paid for (a step stopped by Pause & save) are served from the memo; only the rest is asked.
    screen: async ({ jobs, careerSnapshotId }) => {
      const keyOf = job => answerKey({ stage: 'screen', careerSnapshotId, job, identity: sourceJobKey(job) });
      const out = new Array(jobs.length).fill(null);
      const misses = [];
      jobs.forEach((job, at) => {
        const hit = memo.get(keyOf(job));
        if (hit) out[at] = hit.value; else misses.push(at);
      });
      if (misses.length === 0) return out;
      let failedCall = false;
      const keptScore = keepEachCall(memo, 'screen-call', careerSnapshotId, 'job-scoring-screen', runScoreBatch);
      const callScore = async (...callArgs) => {
        try { return await keptScore(...callArgs); } catch (error) { failedCall = true; throw error; }
      };
      const missJobs = misses.map(at => jobs[at]);
      const scores = await screenJobsOnCareerRecord({ jobs: missJobs, careerSnapshotId, nodeId, signal, callScore,
        readPinned: resolvePinnedScoringInputForHandler, attemptKind: 'board-intake', prefixReused: true });
      missJobs.forEach((job, index) => {
        const row = scores.has(job) ? screenedScoreRow(job, scores.get(job), careerSnapshotId) : null;
        out[misses[index]] = row;
        // A null from a failed call is "not screened", not "passed": only a settled answer is kept.
        if (row || !failedCall) memo.set(keyOf(job), row);
      });
      return out;
    },
    evaluate: async ({ jobs, run, screen }) => {
      const plan = run?.jobPreferencePlan || null;
      const titles = Array.isArray(plan?.titles) ? plan.titles.filter(title => typeof title === 'string' && title.trim()) : [];
      // Two listings can share an identity key, so each key keeps every index.
      const indexesByKey = new Map();
      jobs.forEach((job, index) => {
        const key = sourceJobKey(job);
        if (!indexesByKey.has(key)) indexesByKey.set(key, []);
        indexesByKey.get(key).push(index);
      });
      const wrongRole = new Set();
      // The listings as sent, each with its title-check verdict once it has one.
      let roleJudged = jobs;
      // Listings the search's own per-page title check did not judge.
      const unscreened = [];
      jobs.forEach((job, at) => { if (needsRoleScreen(job)) unscreened.push({ job, at }); });
      if (titles.length > 0 && unscreened.length > 0) {
        const titleCheck = await screenJobRolesByTitle({
          jobs: await officialPostingConsumerJobs(unscreened.map(entry => entry.job)),
          titles, signal, callText: callLLMText, verdictStore: getJobRoleScreenVerdictStore(), meta: {},
        });
        roleJudged = jobs.slice();
        unscreened.forEach((entry, index) => {
          const verdict = titleCheck?.verdictsByIndex?.[index] || { outcome: 'unclear', reason: '' };
          roleJudged[entry.at] = { ...entry.job, roleScreen: verdict };
          if (verdict.outcome === 'mismatch') wrongRole.add(entry.at);
        });
      }
      // The fit screen comes first: what it rejects never gets the preference check.
      const survivors = jobs.map((_job, at) => at).filter(at => !wrongRole.has(at));
      const screenedAt = screen && survivors.length > 0 ? await screen(survivors) : new Map();
      const screened = [...screenedAt].map(([index, row]) => {
        const roleScreen = roleJudged[index].roleScreen;
        return { index, job: roleScreen ? { ...row, roleScreen } : row };
      });
      const poolAt = survivors.filter(at => !screenedAt.has(at));
      const pool = poolAt.map(at => roleJudged[at]);
      if (pool.length === 0) return { accepted: [], filtered: [], wrongRole: [...wrongRole], screened };
      const careerSnapshotId = typeof run?.careerSnapshotId === 'string' ? run.careerSnapshotId : null;
      const jobPreferences = typeof run?.jobPreferences === 'string' ? run.jobPreferences : '';
      // Verdicts already paid for come from the memo; only the listings without one are asked.
      const keyOf = job => answerKey({ stage: 'preference', careerSnapshotId, job, identity: sourceJobKey(job), jobPreferences, preferencePlan: plan });
      const remembered = [];
      const missPool = [];
      pool.forEach((poolJob, poolIndex) => {
        const hit = memo.get(keyOf(poolJob));
        if (hit && hit.value && (hit.value.status === 'accepted' || hit.value.status === 'filtered') && hit.value.row) remembered.push({ index: poolAt[poolIndex], ...hit.value });
        else missPool.push(poolIndex);
      });
      const accepted = [];
      const filtered = [];
      if (missPool.length > 0) {
        // A listing already ruled out, or answered from the memo, takes no verdict meant for another with its key.
        const missIndexesByKey = new Map();
        const missPoolByKey = new Map();
        missPool.forEach((poolIndex) => {
          const key = sourceJobKey(pool[poolIndex]);
          if (!missIndexesByKey.has(key)) { missIndexesByKey.set(key, []); missPoolByKey.set(key, []); }
          missIndexesByKey.get(key).push(poolAt[poolIndex]);
          missPoolByKey.get(key).push(pool[poolIndex]);
        });
        const pinned = careerSnapshotId ? await resolvePinnedScoringInputForHandler({ careerSnapshotId }) : null;
        const result = await evaluatePreferences({
          jobs: await officialPostingConsumerJobs(missPool.map(poolIndex => pool[poolIndex])),
          identityJob: restoreOfficialPostingConsumerIdentity,
          jobPreferences,
          preferencePlan: plan,
          profile: pinned?.profile || null,
          careerData: pinned?.careerData || '',
          signal,
          callText: keepEachCall(memo, 'preference-call', careerSnapshotId, 'job-preference-evaluation', callLLMText),
          callRaw: callLLMRaw,
          deferCompanyResearch: true,
          meta: {},
        });
        const place = (rows, status, into) => (Array.isArray(rows) ? rows : []).map(restoreOfficialPostingConsumerIdentity).forEach((row) => {
          const key = sourceJobKey(row);
          const index = missIndexesByKey.get(key)?.shift();
          const source = missPoolByKey.get(key)?.shift();
          if (!Number.isSafeInteger(index)) return;
          into.push({ index, job: row });
          memo.set(keyOf(source), { status, row });
        });
        place(result?.acceptedJobs, 'accepted', accepted);
        place(result?.filteredJobs, 'filtered', filtered);
      }
      for (const entry of remembered) (entry.status === 'accepted' ? accepted : filtered).push({ index: entry.index, job: entry.row });
      if (remembered.length > 0) { accepted.sort((a, b) => a.index - b.index); filtered.sort((a, b) => a.index - b.index); }
      return { accepted, filtered, wrongRole: [...wrongRole], screened };
    },
    score: async ({ jobs, careerSnapshotId }) => {
      const keyOf = job => answerKey({ stage: 'score', careerSnapshotId, job, identity: sourceJobKey(job) });
      const out = new Array(jobs.length);
      const misses = [];
      jobs.forEach((job, at) => {
        const hit = memo.get(keyOf(job));
        if (hit && hit.value && typeof hit.value === 'object') out[at] = hit.value; else misses.push(at);
      });
      if (misses.length === 0) return out;
      // The gap review runs after every scoring answer and may be stopped: a scoring answer that came back is kept by its prompt.
      const callScore = async (prompt, options, ...rest) => {
        if (options?.task !== 'job-scoring') return runScoreBatch(prompt, options, ...rest);
        const key = answerKeyOfText('score-call', careerSnapshotId, prompt, options?.cachedPrefix);
        const hit = memo.get(key);
        if (hit) return hit.value;
        const response = await runScoreBatch(prompt, options, ...rest);
        memo.set(key, response);
        return response;
      };
      const missJobs = misses.map(at => jobs[at]);
      const { scored, sources, failed } = await scoreRowsOnCareerRecord({
        jobs: missJobs, careerSnapshotId, nodeId, signal, callScore, runGapReview,
        readPinned: resolvePinnedScoringInputForHandler, attemptKind: 'board-intake', prefixReused: true,
      });
      // Returned in the order sent; a row the scorer could not settle comes back marked unscored.
      const scoredByJob = new Map(sources.map((job, index) => [job, scored[index]]));
      const failedSet = new Set(failed);
      missJobs.forEach((job, index) => {
        const row = scoredByJob.get(job);
        if (row && !failedSet.has(job)) {
          out[misses[index]] = { ...row, careerSnapshotId };
          memo.set(keyOf(job), out[misses[index]]);
        } else out[misses[index]] = { ...job, unscored: true, matchScore: UNSCORED_FALLBACK_SCORE };
      });
      return out;
    },
    restoreBodies,
    save: records => appendBoardListingRecords(storePath, records, { now: Date.now() }),
  });

  // Take the next batch from the Board's streams (or judge again listings it
  // already holds, when `reevaluate` names which).
  handleSafe('board-intake-step', async (_event, args = {}, signal) => {
    const storePath = boardListingStorePath(args?.canvasFilePath, args?.nodeId);
    if (!storePath) return { success: false, error: 'Save this canvas before the Job Board can take listings.' };
    const before = intakeStepRunning.get(storePath);
    const run = (async () => {
      if (before) {
        logger.info(`[BoardIntake][${args?.nodeId}] a step is still running for this Board: this one waits for it`);
        await before.catch(() => {});
        // The Board that asked has gone away (paused, removed, its effect torn down by a pause): no step starts.
        signal?.throwIfAborted?.();
      }
      return intakeStep(storePath, args || {}, signal);
    })();
    intakeStepRunning.set(storePath, run);
    try {
      return await run;
    } finally {
      if (intakeStepRunning.get(storePath) === run) intakeStepRunning.delete(storePath);
    }
  }, { logTaskRegistration: false });

  async function intakeStep(storePath, { canvasFilePath, nodeId, streamIds, deletedKeys = [], deletedSettledKeys = [], careerSnapshotId = null, reevaluate = null, trim = null }, signal) {
    await ensureBoardListingStore(storePath);
    const memo = boardAnswerMemo(storePath);
    await memo.beginStep();
    const deps = intakeDeps({ canvasFilePath, storePath, nodeId, signal, memo });
    // Cards deleted through a whole Combine give their space back first (compare and set, in the serialized append).
    if (Array.isArray(deletedSettledKeys) && deletedSettledKeys.length > 0) {
      const settled = deletedSettledKeys.filter(key => typeof key === 'string' && key).slice(0, 100000);
      const protectedKeys = Array.isArray(trim?.protectedKeys) ? trim.protectedKeys : [];
      const { appended } = await appendBoardListingRecordsWith(storePath, current => boardDeletedRowRecords(current, settled, { protectedKeys }), { now: Date.now() });
      if (appended > 0) logger.info(`[BoardIntake][${nodeId}] dropped ${appended} listing(s) whose cards were deleted, freeing their space`);
    }
    // Listings kept 14 days without ever becoming a card go, and reserve listings (70+, held back while the Board is
    // full) after 14 days; needs the Board's card list so no card's listing is touched.
    if (unshownMaxAgeMs > 0 && Array.isArray(trim?.protectedKeys) && Date.now() >= (expiryNotBefore.get(storePath) || 0)) {
      expiryNotBefore.set(storePath, Date.now() + BOARD_EXPIRY_EVERY_MS);
      const protectedKeys = trim.protectedKeys.filter(key => typeof key === 'string');
      const reserveKeys = Array.isArray(trim.reserveKeys) ? trim.reserveKeys.filter(key => typeof key === 'string') : [];
      try {
        let fromReserve = 0;
        const { appended } = await appendBoardListingRecordsWith(storePath, (current) => {
          const records = boardExpiredRowRecords(current, { protectedKeys, reserveKeys, now: Date.now(), maxAgeMs: unshownMaxAgeMs, reserveMaxAgeMs: unshownReserveMaxAgeMs });
          fromReserve = records.filter(record => reserveKeys.includes(record.key) && boardRowShown(current.rows.get(record.key))).length;
          return records;
        }, { now: Date.now() });
        if (appended > 0) logger.info(`[BoardIntake][${nodeId}] dropped ${appended} listing(s) kept 14 days without becoming a card (${fromReserve} from the reserve)`);
      } catch (error) {
        logger.warn(`[BoardIntake][${nodeId}] expiring old listings failed: ${error?.message || error}`);
      }
    }
    noteMainStep('intake:load-state');
    const state = await loadBoardListingState(storePath);
    noteMainStep('intake:step-start');
    const boardCareer = typeof careerSnapshotId === 'string' && careerSnapshotId ? careerSnapshotId : null;
    const telemetry = getScopedJobsTelemetry();
    const startedAt = Date.now();
    const held = (summary) => ({ heldScored: summary.scored, heldFiltered: summary.filtered, heldWaiting: summary.waiting, heldUnscored: summary.unscored,
      heldBodyTrimmed: summary.bodyTrimmed, heldBodyUnavailable: summary.bodyUnavailable });
    const newestStatusAt = streams => Math.max(0, ...Object.values(streams || {}).map(stream => Number(stream?.status?.at) || 0)) || null;
    const previous = telemetry.boardIntake;
    // What a step still running, stopped or failed has not measured itself stays from the last one, with its time:
    // capacity, the backlog and whether the last finished step caught up, the read history and the filtered-by-rule total.
    const carried = previous ? {
      ...(previous.capacity ? { capacity: previous.capacity } : {}),
      ...(previous.backlog ? { backlog: previous.backlog } : {}),
      ...(previous.lastFinished ? { lastFinished: previous.lastFinished } : {}),
      ...(Array.isArray(previous.history) ? { history: previous.history } : {}),
      ...(previous.filteredByRuleTotal ? { filteredByRuleTotal: previous.filteredByRuleTotal } : {}),
    } : {};
    const record = { ts: startedAt, startedAt, running: true, reevaluation: !!(reevaluate && REEVALUATION_SELECTORS[reevaluate]), ...held(summarizeBoardListingState(state)), ...carried };
    telemetry.boardIntake = record;
    let result;
    let rejudged = null;
    let rejudgedLeft = 0;
    // Full: no stream record is read, so new listings wait in the stream (boardLiveCap.js).
    const limits = liveLimits({ storePath, state, overrideActive: trim?.overrideActive === true });
    const capacityBefore = boardLiveCapacity(state, { limits });
    let readStreamIds = [];
    try {
    // A member this Board is connected to may also be on a Coordinator's
    // stream: that stream is read too, but judged only for the connected members.
    const connectedIds = normalizedIds(streamIds);
    const coordinatorIds = await coordinatorIdsForStreams(connectedIds).catch(() => []);
    if (reevaluate && REEVALUATION_SELECTORS[reevaluate]) {
      result = await runBoardReevaluationStep({ state, select: (row, run) => REEVALUATION_SELECTORS[reevaluate](row, run, boardCareer), deletedKeys, careerSnapshotId: boardCareer, deps,
        ...(coordinatorIds.length > 0 ? { connectedMembers: connectedIds } : {}) });
    } else {
      readStreamIds = coordinatorIds.length > 0 ? normalizedIds([...connectedIds, ...coordinatorIds]) : connectedIds;
      // Install the retention fence before any scoring or cursor write. If
      // this fails, the handler stops before the stream position can advance.
      await holdBoardStreamsBeforeStep({ storePath, nodeId, streamIds: readStreamIds, state });
      result = await runBoardIntakeStep({
        streamIds: readStreamIds,
        ...(coordinatorIds.length > 0 ? { connectedMembers: connectedIds, coordinatorMembers: await coordinatorMemberLists(coordinatorIds) } : {}),
        state, deletedKeys, careerSnapshotId: boardCareer, deps, liveBytesLimit: boardLiveReadLimit(capacityBefore) });
      // New listings first; then one round of those judged by criteria that are not their run's.
      // That second look must not undo the step that came before it, and one that fails waits half an hour.
      if (result.done && !(Date.now() < rejudgeNotBefore.get(storePath))) try {
        const again = await runBoardReevaluationStep({ state: await loadBoardListingState(storePath), select: boardRowJudgedByOtherPlan, keepScores: true,
          ...(coordinatorIds.length > 0 ? { connectedMembers: connectedIds } : {}), deletedKeys, careerSnapshotId: boardCareer, deps, listingsPerStep: BOARD_INTAKE_LISTINGS_PER_BATCH * BOARD_INTAKE_BATCHES_AT_ONCE });
        if (again.counts.read > 0) {
          rejudged = again.counts;
          rejudgedLeft = again.remaining;
          for (const key of Object.keys(result.counts)) result.counts[key] += again.counts[key] || 0;
          result.insights = mergeBoardIntakeInsights(result.insights || emptyBoardIntakeInsights(), again.insights);
          result.done = again.done;
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        rejudgeNotBefore.set(storePath, Date.now() + 30 * 60 * 1000);
        logger.warn(`[BoardIntake][${nodeId}] judging earlier listings again failed and will be retried: ${error?.message || error}`);
      }
    }
    } catch (error) {
      // Answers already paid for stay for the next step (in a sidecar file too: a quit may follow Pause & save).
      const answersKept = await memo.keep();
      const answersReused = memo.stats().reused;
      Object.assign(record, { answersKept, answersReused });
      if (answersKept > 0 || answersReused > 0) logger.info(`[BoardIntake][${nodeId}] step ended early: ${answersKept} AI answer(s) kept for resume, ${answersReused} reused`);
      // Stopped from the app side (Pause & save, a removed Board, a quit) is not a failed step.
      if (signal?.aborted) Object.assign(record, { ts: Date.now(), running: false, stopped: true, stopCause: error?.cancelCause || signal.reason?.cancelCause || null });
      else Object.assign(record, { ts: Date.now(), running: false, error: true, errorCode: error?.code || null });
      throw error;
    }
    const answersReused = memo.stats().reused;
    const answersKept = await memo.complete();
    if (answersReused > 0) logger.info(`[BoardIntake][${nodeId}] step reused ${answersReused} AI answer(s) kept from an earlier stop; ${answersKept} still kept`);
    noteMainStep('intake:compact');
    await compactBoardListingStore(storePath, { now: Date.now() }).catch(() => false);
    noteMainStep('intake:capacity');
    // The full and stopped episodes are saved with the record, so a restart sees the same ones.
    const capacityAt = Date.now();
    const capacity = boardLiveCapacity(await loadBoardListingState(storePath), { limits, stoppedNow: !reevaluate && !!result.full });
    const episodeRecords = boardCapacityRecords(capacity, capacityAt);
    if (episodeRecords.length > 0) {
      await appendBoardListingRecords(storePath, episodeRecords, { now: capacityAt });
      if (capacity.full && capacity.fullSince === null) logger.warn(`[BoardIntake][${nodeId}] the Board is full (${Math.round(capacity.liveBytes / 1048576)} MB of ${Math.round(capacity.cap / 1048576)} MB)`);
      if (capacity.stopped && capacity.stoppedSince === null) logger.warn(`[BoardIntake][${nodeId}] new listings now wait in the job stream: the Board holds ${Math.round(capacity.liveBytes / 1048576)} MB (limit ${Math.round(capacity.stopAt / 1048576)} MB)`);
      if (!capacity.stopped && capacity.stoppedSince !== null) logger.info(`[BoardIntake][${nodeId}] there is room again: listings waiting in the job stream are taken, oldest first`);
    }
    const stateAfter = await loadBoardListingState(storePath);
    noteMainStep('intake:summary');
    if (!reevaluate) await syncBoardStreamHolds({ storePath, nodeId, streamIds: readStreamIds, streams: result.streams, stopped: capacity.stopped || !!result.full, state: stateAfter });
    const summary = summarizeBoardListingState(stateAfter);
    const { counts } = result;
    const insights = result.insights || emptyBoardIntakeInsights();
    const judged = counts.read - counts.unchanged;
    // A withdrawal changes the Board too: a step that only read withdrawals is not idle.
    // Nor is one that kept fuller text against cut copies: the report says how many.
    const worked = judged > 0 || counts.withdrawn > 0 || counts.truncated > 0;
    const finishedAt = Date.now();
    const stepRules = topFilteredRules(insights.filteredByRule);
    Object.assign(record, counts, held(summary), {
      ts: finishedAt, durationMs: finishedAt - startedAt, running: false, caughtUp: result.done === true, newestStatusAt: newestStatusAt(result.streams),
      filteredByRule: stepRules, filteredNoRule: insights.filteredNoRule, shownRejudged: insights.shownRejudged, shownRejudgedLost: insights.shownRejudgedLost,
    });
    // An idle check says nothing new: the report keeps the latest step that did something.
    if (!worked && previous && !previous.running && !previous.error) {
      // Written into the record itself: a build that started meanwhile already holds it.
      Object.assign(record, previous, held(summary), { caughtUp: result.done === true, newestStatusAt: record.newestStatusAt ?? previous.newestStatusAt ?? null });
    }
    // This step's own, also on an idle one: whether it caught up (with its time), the read history, the running rule total.
    Object.assign(record, { answersKept, answersReused });
    record.lastFinished = { at: finishedAt, caughtUp: result.done === true, newestStatusAt: newestStatusAt(result.streams) ?? previous?.lastFinished?.newestStatusAt ?? null };
    record.history = boardIntakeHistoryWith(carried.history, {
      ts: finishedAt, judged, durationMs: finishedAt - startedAt, ...(reevaluate ? {} : { bytes: boardStepStreamBytes(state.positions, result.streams) }),
    });
    record.filteredByRuleTotal = addFilteredRules(carried.filteredByRuleTotal, stepRules);
    // What is left to read: a stat per stream from its saved position (no read, no download).
    if (!reevaluate && readStreamIds.length > 0) {
      noteMainStep('intake:backlog');
      record.backlog = await measureBoardStreamBacklog(readStreamIds, streamId => result.streams?.[streamId]?.position ?? stateAfter.positions.get(streamId) ?? null)
        .catch(() => carried.backlog || null);
    }
    // Capacity is this step's own, also on an idle step (the copy of `previous` above must not replace it).
    const episodes = boardCapacityForWindow(capacity, capacityAt);
    record.capacity = {
      liveBytes: capacity.liveBytes, cap: capacity.cap, stopAt: capacity.stopAt, stopAtCap: capacity.stopAtCap,
      full: capacity.full, fullSince: episodes.fullSince, stopped: capacity.stopped, stoppedSince: episodes.stoppedSince,
      bytes: summarizeBoardLiveBytes(stateAfter), lastTrim: lastTrimByStore.get(storePath) || null,
      // The file itself, beside what it needs to hold: a file many times its
      // live size means listings are being written again and again.
      at: capacityAt,
      file: { bytes: await fileBytesOf(storePath), lines: stateAfter.records, needed: stateAfter.rows.size + stateAfter.positions.size + stateAfter.runs.size + stateAfter.statuses.size },
    };
    if (worked) {
      const rejudgedCards = insights.shownRejudged > 0 ? `, ${insights.shownRejudged} shown card(s) re-judged (${insights.shownRejudgedLost} now below 70 or filtered)` : '';
      logger.info(`[BoardIntake][${nodeId}] step judged ${judged} listing(s) in ${finishedAt - startedAt}ms: ${counts.scored} scored, ${counts.screened} screened out, ${counts.filtered} filtered, ${counts.role} wrong role, ${counts.waiting} waiting, ${counts.unscored} unscored, ${counts.seen} already seen, ${counts.applied} applied, ${counts.deleted} deleted, ${counts.language} other language, ${counts.settings || 0} dropped by search settings, ${counts.withdrawn || 0} withdrawn${counts.truncated > 0 ? `, kept fuller text for ${counts.truncated} truncated copy(ies)` : ''}${rejudgedCards}; ${result.done ? 'caught up' : 'more to read'}`);
    }
    if (rejudged) logger.info(`[BoardIntake][${nodeId}] of those, ${rejudged.read} were judged again by their search's own preferences: ${rejudged.scored} scored, ${rejudged.screened} screened out, ${rejudged.filtered} filtered, ${rejudged.role} wrong role; ${rejudgedLeft} left`);
    // Caught up with nothing new, or near the cap: hidden rows whose text BigQuery holds may give it back (in the background).
    const nearCap = capacity.liveBytes >= capacity.cap * BOARD_LIVE_TRIM_RATIO;
    if (!reevaluate && ((result.done === true && !worked) || nearCap)) startBodyTrim({ storePath, nodeId, trim, nearCap });
    // A trimmed hidden row that a newly shown card made its location sibling gets its text back.
    startSiblingRestore({ storePath, nodeId, state: stateAfter });
    const { full: _full, ...rest } = result;
    noteMainStep('intake:reply');
    return {
      success: true, ...rest, summary, capacity: boardCapacityForWindow(capacity, capacityAt),
      ...(result.full ? { full: { liveBytes: capacity.liveBytes, cap: capacity.stopAt } } : {}),
    };
  }

  // What the Board holds now: the scored listings its cards are built from
  // (best score at least 70, and their location siblings), the keys of those
  // kept below 70, the latest status of each stream. Listings preferences
  // ruled out, and those below 70 in full, come only through
  // `board-intake-candidates`, which the Board reads while its preference
  // override is on.
  handleSafe('board-intake-state', async (_event, { canvasFilePath, nodeId, includeRows = false, known = null, overrideActive = false } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    // Every Coordinator member's match-tab colour and label, sent on every answer (unchanged rows too),
    // so a colour changed in a Job Search recolours the cards at once.
    const matchTabMembers = matchTabMembersFromRegistry(await readJobCoordinatorRegistryCached().catch(() => null));
    if (!storePath) return { success: true, summary: summarizeBoardListingState(null), statuses: {}, rows: [], filtered: [], hiddenKeys: [], matchTabMembers };
    await ensureBoardListingStore(storePath);
    const state = await loadBoardListingState(storePath);
    // Copying every listing to the window for nothing freezes it for a moment each time.
    const revision = { id: state.id, all: state.revision, rows: state.rowsRevision };
    // How full the Board is (the toast and member boxes follow it); computed from the record, so it is cheap.
    const capacity = boardCapacityForWindow(boardLiveCapacity(state, { limits: liveLimits({ storePath, state, overrideActive: overrideActive === true }) }), Date.now());
    // A hidden row kept as a stub that is now a location sibling of a shown card gets its text back first:
    // the Board waits for that fetch before it builds on its own, so the "Multiple locations" card is the
    // same as without stubs. After a failed fetch (BigQuery cannot be read) it builds without waiting.
    const siblingTextPending = boardTrimmedSiblingRows(state).length > 0
      && (siblingRestoreRunning.has(storePath) || Date.now() >= (siblingRestoreNotBefore.get(storePath) || 0));
    if (siblingTextPending) startSiblingRestore({ storePath, nodeId, state });
    const pendingDisplayKeys = [...state.rows.values()]
      .filter(row => row.state === 'scored' && row.job && row.sourcePosition && !row.boardCommittedAt)
      .slice(0, 10000).map(row => ({ key: row.key, mark: row.mark }));
    if (known?.id === revision.id && known.all === revision.all) return { success: true, unchanged: true, revision, capacity, siblingTextPending, pendingDisplayKeys, matchTabMembers };
    // A Coordinator's stream status is its members' status: the Board shows it on each member box.
    const statuses = Object.fromEntries(state.statuses);
    if (state.statuses.size > 0) {
      const { coordinators } = await readJobCoordinatorRegistry().catch(() => ({ coordinators: {} }));
      for (const [coordinatorId, entry] of Object.entries(coordinators)) {
        if (!statuses[coordinatorId]) continue;
        for (const memberId of entry.members) if (!statuses[memberId]) statuses[memberId] = statuses[coordinatorId];
      }
    }
    const rowsUnchanged = known?.id === revision.id && known.rows === revision.rows;
    noteMainStep('intake-state:shown-rows');
    const shown = includeRows && !rowsUnchanged ? boardShownRows(state) : { rows: [], hiddenKeys: [] };
    noteMainStep('intake-state:shown-rows:done');
    // Rows dropped after their cards were deleted: a card brought back for one is kept from its own data (owner decision D1).
    const deletedRowKeys = includeRows && !rowsUnchanged
      ? [...state.rows.values()].filter(row => row.state === 'dropped' && row.reason === 'deleted').map(row => row.key) : [];
    return {
      success: true,
      revision,
      rowsUnchanged,
      summary: summarizeBoardListingState(state),
      statuses,
      rows: shown.rows,
      filtered: [],
      hiddenKeys: shown.hiddenKeys,
      pendingDisplayKeys,
      deletedRowKeys,
      capacity,
      siblingTextPending,
      matchTabMembers,
    };
  }, { logTaskRegistration: false });

  // The Board preference override's pool, as the Board read it before cards
  // below 70 were hidden: every listing preferences ruled out (`filtered`) and
  // every scored listing, shown or not (`scored`), in the record's order. Read
  // in pages from one in-memory row-reference snapshot, so live intake cannot
  // invalidate later pages or force the reader to rebuild the whole pool.
  handleSafe('board-intake-candidates', async (_event, { canvasFilePath, nodeId, offset = 0, limit = BOARD_INTAKE_CANDIDATES_PAGE, snapshotId = null } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: true, revision: null, snapshotId: null, filtered: [], scored: [], next: null, total: 0 };
    let snapshot = snapshotId ? boardCandidateSnapshots.get(snapshotId) : null;
    if (snapshotId && (!snapshot || snapshot.expiresAt <= Date.now() || snapshot.storePath !== storePath || snapshot.nodeId !== nodeId)) {
      boardCandidateSnapshots.delete(snapshotId);
      return { success: true, stale: true };
    }
    if (!snapshot) {
      await ensureBoardListingStore(storePath);
      let state = await loadBoardListingState(storePath);
      // Rows whose text BigQuery holds come back whole first, once (see
      // writeBackOverridePool), so the override judges what it judged before.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const trimmedRows = trimmedInPool(state);
        if (trimmedRows.length === 0) break;
        try {
          await writeBackOverridePool({ storePath, nodeId, rows: trimmedRows });
        } catch (error) {
          logger.warn(`[BoardIntake][${nodeId}] listing text could not be fetched from BigQuery: ${error?.message || error}`);
          return { success: false, error: 'Listing text could not be fetched from BigQuery. The current cards are kept.', code: 'BODY_RESTORE_FAILED' };
        }
        state = await loadBoardListingState(storePath);
      }
      if (trimmedInPool(state).length > 0) return { success: false, error: 'Listing text could not be fetched from BigQuery. The current cards are kept.', code: 'BODY_RESTORE_FAILED' };
      const all = [...state.rows.values()];
      const pooled = all.filter(row => (row.state === 'filtered' || row.state === 'scored') && row.job);
      // Text that could not come back (marked unavailable) is left out of the preference check, and counted.
      const unavailable = pooled.filter(row => boardJobBodyTrimmed(row.job)).length;
      const candidateRows = [
        ...pooled.filter(row => row.state === 'filtered' && !boardJobBodyTrimmed(row.job)).map(row => ['filtered', row]),
        ...pooled.filter(row => row.state === 'scored' && !boardJobBodyTrimmed(row.job)).map(row => ['scored', row]),
      ];
      const revision = { id: state.id, rows: state.rowsRevision };
      snapshotId = rememberBoardCandidateSnapshot({ storePath, nodeId, sequence: candidateRows, revision, unavailable });
      snapshot = boardCandidateSnapshots.get(snapshotId);
    }
    const sequence = snapshot.sequence;
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const size = Math.min(BOARD_INTAKE_CANDIDATES_PAGE, Math.max(1, Math.floor(Number(limit) || BOARD_INTAKE_CANDIDATES_PAGE)));
    const next = start + size < sequence.length ? start + size : null;
    if (next === null) boardCandidateSnapshots.delete(snapshotId);
    return {
      success: true,
      revision: snapshot.revision,
      snapshotId: next === null ? null : snapshotId,
      filtered: sequence.slice(start, start + size).filter(([list]) => list === 'filtered').map(([, row]) => boardWindowRow(row)),
      scored: sequence.slice(start, start + size).filter(([list]) => list === 'scored').map(([, row]) => boardWindowRow(row)),
      next,
      total: sequence.length,
      ...(start === 0 && snapshot.unavailable > 0 ? { bodyUnavailable: snapshot.unavailable } : {}),
    };
  }, { logTaskRegistration: false });

  // Listings whose cards a Board has just put on screen are recorded as seen,
  // so no later Board shows them again. The Board names each by its stream
  // key; only a listing this Board's own record holds as scored is written,
  // so a stale or mistaken caller cannot mark unseen listings as seen.
  // `hiddenKeys` are the listings kept below 70 that the same Combine would
  // have shown as cards before they were hidden: each is recorded from its own
  // saved listing, as its card would have been, except one the user deleted.
  handleSafe('record-board-shown-listings', async (_event, { canvasFilePath, nodeId, shown = [], hiddenKeys = [], deletedKeys = [] } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: false, error: 'Save this canvas before listings can be recorded as seen.' };
    await ensureBoardListingStore(storePath);
    const state = await loadBoardListingState(storePath);
    const text = value => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, 2000) : '');
    const rows = [];
    const memberShown = [];
    const committedKeys = new Map();
    let refused = 0;
    // Of `refused`, how many were listings kept below 70 (not shown cards): a
    // row the intake withdrew, expired or re-judged between the Combine's
    // snapshot and this call is expected to be refused, and is not an error.
    let refusedHidden = 0;
    // What became of each refused listing (classifyRefusedBoardRow).
    const refusedWhy = { shown: {}, hidden: {} };
    // The stored reason of rows classified 'dropped' (fixed codes only; anything else is 'unrecorded').
    const droppedReasons = { shown: {}, hidden: {} };
    const noteRefused = (list, stored) => {
      const why = classifyRefusedBoardRow(stored);
      refusedWhy[list][why] = (refusedWhy[list][why] || 0) + 1;
      if (why === 'dropped') {
        const code = typeof stored?.reason === 'string' && /^[a-z][a-z-]{0,30}$/u.test(stored.reason) ? stored.reason : 'unrecorded';
        droppedReasons[list][code] = (droppedReasons[list][code] || 0) + 1;
      }
    };
    const recordRows = (stored, identityRows) => {
      for (const row of identityRows) {
        const next = { source: text(row?.source), company: text(row?.company), title: text(row?.title), location: text(row?.location), url: text(row?.url) };
        if (!next.title && !next.url) continue;
        // A Coordinator listing is shown for the members that matched it, not for
        // every brief: a brief-less row would hide it from the others for good.
        if (stored.verdicts) {
          const run = state.runs.get(`${stored.streamId || ''}\n${stored.runId}`) || {};
          for (const memberId of boardRowMatchedMembers(stored)) memberShown.push({ job: next, member: { memberId, ...boardMemberRun(run, memberId) } });
        } else rows.push(next);
      }
    };
    const shownKeys = new Set();
    for (const entry of Array.isArray(shown) ? shown.slice(0, 10000) : []) {
      const stored = state.rows.get(entry?.key);
      if (stored?.state !== 'scored') { refused += 1; noteRefused('shown', stored); continue; }
      if (stored.sourcePosition && entry.mark !== stored.mark) { refused += 1; noteRefused('shown', stored); continue; }
      shownKeys.add(entry.key);
      committedKeys.set(entry.key, stored.mark);
      recordRows(stored, Array.isArray(entry.rows) ? entry.rows.slice(0, 50) : []);
    }
    const isDeleted = createBoardDeletedMatcher(deletedKeys);
    let hiddenWritten = 0;
    // Listings kept below 70 that an earlier call already recorded, as judged
    // then. The Board sends every hidden key each time one changes, thousands
    // of them: writing them all again added 28 MB to the Board's file per call
    // (2026-12-09: 270 MB in five minutes; the 400 MB file ended the app at quit).
    let hiddenAlready = 0;
    for (const key of new Set(Array.isArray(hiddenKeys) ? hiddenKeys.slice(0, 100000) : [])) {
      if (typeof key !== 'string' || shownKeys.has(key)) continue;
      const stored = state.rows.get(key);
      if (stored?.state !== 'scored' || !stored.job) { refused += 1; refusedHidden += 1; noteRefused('hidden', stored); continue; }
      // A listing judged again from the stream loses the stamp (applyRecord), so it is recorded once more.
      if (stored.boardCommittedAt) { hiddenAlready += 1; continue; }
      if (isDeleted({ ...stored.job, listingStreamKey: key }, { copies: false })) continue;
      committedKeys.set(key, stored.mark);
      // A screened listing is stamped (no stream days held) but not written to seen history: a career change can bring it back.
      // (One the preference override scored and showed as a card arrives in `shown` instead, and is recorded there.)
      if (stored.job.screenOnly) continue;
      const job = stored.job;
      hiddenWritten += 1;
      recordRows(stored, [{ source: job.source, company: job.company, title: job.title, location: job.location, url: job.url }]);
    }
    if (memberShown.length > 0) await recordCoordinatorShown(canvasFilePath, memberShown);
    const result = rows.length > 0 ? await appendJobsHistory(canvasFilePath, rows) : { written: 0, pruned: 0 };
    // The renderer calls this only after replacing/confirming the visible
    // Board cascade. Persist that receipt before releasing source-stream holds.
    let acknowledged = 0;
    if (committedKeys.size > 0) {
      const at = Date.now();
      const saved = await appendBoardListingRecordsWith(storePath, current => [...committedKeys]
        .map(([key, mark]) => current.rows.get(key)?.mark === mark ? current.rows.get(key) : null)
        // Stamped once: a row that already carries the stamp is not written again.
        .filter(row => row?.state === 'scored' && !row.boardCommittedAt)
        .map(row => boardRowRecord({ ...row, boardCommittedAt: at })), { now: at });
      acknowledged = saved.appended;
    }
    // The next intake step recomputes holds against both this receipt and the
    // live capacity state; do not release a full Board's unread-stream hold here.
    // Hidden listings the 14-day expiry dropped since the Board built its list are expected: an info line, not a warning.
    const expiredHidden = refusedWhy.hidden.expired || 0;
    if (expiredHidden > 0) logger.info(`[BoardIntake][${nodeId}] ${expiredHidden} hidden listing(s) expired (14 days) since the Board's list was built and were not marked seen`);
    // So are hidden ones filtered since (company research or a re-judge removed them): a filtered
    // listing is never marked seen, and the Board drops it at its next step (2026-12-10 report).
    const filteredHidden = refusedWhy.hidden.filtered || 0;
    if (filteredHidden > 0) logger.info(`[BoardIntake][${nodeId}] ${filteredHidden} hidden listing(s) were filtered since the Board's list was built and were not marked seen`);
    const unexpected = refused - expiredHidden - filteredHidden;
    if (unexpected > 0) {
      const why = (counts, reasons) => ['expired', 'withdrawn', 'dropped', 'filtered', 'rejudged', 'missing'].filter(key => counts[key] > 0)
        .map(key => {
          const label = `${counts[key]} ${{ expired: 'expired', withdrawn: 'withdrawn', dropped: 'dropped for another reason', filtered: 'filtered', rejudged: 're-judged', missing: 'missing' }[key]}`;
          if (key !== 'dropped') return label;
          const parts = Object.entries(reasons).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([code, n]) => `${code} ${n}`);
          return parts.length ? `${label}: ${parts.join(', ')}` : label;
        }).join(', ') || 'none';
      const { expired: _expired, filtered: _filtered, ...hiddenOther } = refusedWhy.hidden;
      logger.warn(`[BoardIntake][${nodeId}] ${unexpected} listing(s) were not in this Board's record as scored and were not marked seen: ${refused - refusedHidden} shown (${why(refusedWhy.shown, droppedReasons.shown)}), ${refusedHidden - expiredHidden - filteredHidden} kept below 70 (${why(hiddenOther, droppedReasons.hidden)})`);
    }
    return { success: true, written: Number(result?.written) || 0, refused, hidden: hiddenWritten, hiddenAlready, acknowledged };
  });

  // The Board stopped reading a stream (its Search was disconnected), or the
  // Board itself was deleted.
  handleSafe('board-intake-forget', async (_event, { canvasFilePath, nodeId, streamId = null, removeBoard = false } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: true };
    await ensureBoardListingStore(storePath);
    // A removed Board's records get tombstones in BigQuery (nothing there is deleted).
    if (removeBoard === true) { await removeBoardListingStore(storePath); await removeBoardAnswerMemo(storePath); await releaseRemovedBoardListingStore(storePath, { log: line => logger.warn(line) }); }
    else if (typeof streamId === 'string' && streamId) await appendBoardListingRecords(storePath, [{ t: 'forget', streamId }], { now: Date.now() });
    // A removed Board, or a stream it no longer reads, holds no stream days.
    await forgetBoardStreamHolds({ storePath, nodeId, streamId: removeBoard === true ? null : streamId });
    return { success: true };
  });
}
