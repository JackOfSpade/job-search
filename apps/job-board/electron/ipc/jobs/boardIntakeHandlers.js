/**
 * The Job Board side's link to the saved listing streams.
 *
 * A Board calls `board-intake-step` again and again while any stream it reads
 * has unread records; each call judges small batches, several at once, and
 * saves each as it finishes (boardIntake.js), so the first cards appear while
 * a long scrape is still running and an interrupted step redoes little. Nothing here starts, pauses or steers a search.
 */
import { filterAppliedListings } from '../../../../../shared/src/utils/applicationBundleIdentity.js';
import { createBoardDeletedMatcher } from '../../../../../shared/src/utils/jobListingIdentity.js';
import { normalizeText } from '../../../../../shared/src/utils/jobLocationConsolidation.js';
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { filterNonEnglishJobs } from '../../../../../shared/src/utils/jobLanguage.js';
import { logger } from '../../../../../shared/electron/logger.js';
import { readJobListingStream, readLatestJobListingStreamStatus } from '../../../../../shared/electron/ipc/jobListingStream.js';
import { evaluateJobPreferences, screenJobRolesByTitle } from '../../../../../shared/electron/ipc/jobPreferences.js';
import { needsRoleScreen } from '../../../../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { getJobRoleScreenVerdictStore } from '../../../../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { appendJobsHistory, dedupAgainstHistory } from '../../../../../shared/electron/ipc/jobsHistory.js';
import { coordinatorSeenMatcher, loadCoordinatorHistory, recordCoordinatorJudged, recordCoordinatorShown, soloSeenRows } from '../../../../../shared/electron/ipc/jobCoordinatorHistory.js';
import { callLLMRaw, callLLMText } from '../../../../../shared/electron/ipc/llm.js';
import { loadAppliedListingKeys } from '../../../../../shared/electron/ipc/savedApplicationReceipts.js';
import { jobListingStreamRoot } from '../../../../../shared/electron/ipc/sharedAppData.js';
import { coordinatorIdsForStreams, readJobCoordinatorRegistry } from '../../../../../shared/electron/ipc/jobCoordinatorRegistry.js';
import { BOARD_INTAKE_LISTINGS_PER_BATCH, BOARD_INTAKE_BATCHES_AT_ONCE, boardMemberRun, boardRowBestScore, boardRowJudgedByOtherPlan, boardRowMatchedMembers, boardRowShown, runBoardIntakeStep, runBoardReevaluationStep } from './boardIntake.js';
import { appendBoardListingRecords, boardListingStorePath, compactBoardListingStore, loadBoardListingState, removeBoardListingStore, summarizeBoardListingState } from './boardListingStore.js';
import { ensureBoardListingStore, releaseRemovedBoardListingStore } from './boardListingRecordSet.js';
import { getScopedJobsTelemetry } from '../../../../../shared/electron/ipc/jobs/state.js';
import { UNSCORED_FALLBACK_SCORE, officialPostingConsumerJobs, restoreOfficialPostingConsumerIdentity, scoreRowsOnCareerRecord } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { hasResolvedJobDescription } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';

/** Which listings a re-evaluation takes: only those never scored, or every kept one. */
const REEVALUATION_SELECTORS = Object.freeze({
  // A listing with no career data to score it on is left until there is some.
  unscored: (row, run, boardCareer) => row.state === 'unscored'
    && (row.reason !== 'no-career' || !!(boardCareer || run?.careerSnapshotId)),
  all: row => ['scored', 'filtered', 'unscored'].includes(row.state),
});

const rejudgeNotBefore = new Map();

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
    ...row.job, originHubId: (row.verdicts && row.originMemberId) || row.streamId, listingStreamKey: row.key,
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
 * as seen in the Combine that would have shown it.
 */
export function boardShownRows(state) {
  const scored = [...state.rows.values()].filter(row => row.state === 'scored' && row.job);
  const shown = new Set(scored.filter(boardRowShown));
  const shownGroups = new Set([...shown].map(row => consolidationGroupKey(row.job)));
  const rows = [];
  const hiddenKeys = [];
  for (const row of scored) {
    if (shown.has(row)) rows.push(boardWindowRow(row));
    else if (shownGroups.has(consolidationGroupKey(row.job))) rows.push({ ...boardWindowRow(row), consolidationOnly: true });
    else hiddenKeys.push({ key: row.key, originHubId: (row.verdicts && row.originMemberId) || row.streamId });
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
 * `loadMemberSeen` is for Coordinator listings only: which member briefs have not seen a listing yet.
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
      const history = await loadCoordinatorHistory(canvasFilePath);
      return (job, members, options) => coordinatorSeenMatcher(members, history, options)(job).unseenMembers;
    },
  };
}

export function registerBoardIntakeHandlers(ctx) {
  const { handleSafe, resolvePinnedScoringInputForHandler, runScoreBatch, runGapReview } = ctx;

  const intakeDeps = ({ canvasFilePath, storePath, nodeId, signal }) => ({
    readStream: (streamId, position, options) => readJobListingStream(jobListingStreamRoot(), streamId, position, options),
    readLatestStatus: streamId => readLatestJobListingStreamStatus(jobListingStreamRoot(), streamId),
    ...boardSeenLoaders({ canvasFilePath, nodeId }),
    recordJudged: entries => recordCoordinatorJudged(canvasFilePath, entries).catch(error => {
      logger.warn(`[BoardIntake][${nodeId}] member verdicts not recorded in seen history: ${error?.message || error}`);
    }),
    hasDescription: hasResolvedJobDescription,
    filterLanguage: jobs => filterNonEnglishJobs(jobs).jobs,
    // Judged by the preferences of the search run that found the listing.
    evaluate: async ({ jobs, run }) => {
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
      let pool = jobs;
      // Listings the search's own per-page title check did not judge.
      const unscreened = [];
      pool.forEach((job, at) => { if (needsRoleScreen(job)) unscreened.push({ job, at }); });
      if (titles.length > 0 && unscreened.length > 0) {
        const screen = await screenJobRolesByTitle({
          jobs: await officialPostingConsumerJobs(unscreened.map(entry => entry.job)),
          titles, signal, callText: callLLMText, verdictStore: getJobRoleScreenVerdictStore(), meta: {},
        });
        const next = pool.slice();
        unscreened.forEach((entry, index) => {
          const verdict = screen?.verdictsByIndex?.[index] || { outcome: 'unclear', reason: '' };
          next[entry.at] = { ...entry.job, roleScreen: verdict };
          if (verdict.outcome === 'mismatch') wrongRole.add(entry.at);
        });
        pool = next.filter((_job, at) => !wrongRole.has(at));
      }
      if (pool.length === 0) return { accepted: [], filtered: [], wrongRole: [...wrongRole] };
      // A listing already ruled out takes no verdict meant for another with its key.
      for (const [key, indexes] of indexesByKey) indexesByKey.set(key, indexes.filter(index => !wrongRole.has(index)));
      const careerSnapshotId = typeof run?.careerSnapshotId === 'string' ? run.careerSnapshotId : null;
      const pinned = careerSnapshotId ? await resolvePinnedScoringInputForHandler({ careerSnapshotId }) : null;
      const result = await evaluateJobPreferences({
        jobs: await officialPostingConsumerJobs(pool),
        identityJob: restoreOfficialPostingConsumerIdentity,
        jobPreferences: typeof run?.jobPreferences === 'string' ? run.jobPreferences : '',
        preferencePlan: plan,
        profile: pinned?.profile || null,
        careerData: pinned?.careerData || '',
        signal,
        callText: callLLMText,
        callRaw: callLLMRaw,
        deferCompanyResearch: true,
        meta: {},
      });
      const place = rows => (Array.isArray(rows) ? rows : []).map(restoreOfficialPostingConsumerIdentity)
        .map(job => ({ index: indexesByKey.get(sourceJobKey(job))?.shift(), job }))
        .filter(item => Number.isSafeInteger(item.index));
      return { accepted: place(result?.acceptedJobs), filtered: place(result?.filteredJobs), wrongRole: [...wrongRole] };
    },
    score: async ({ jobs, careerSnapshotId }) => {
      const { scored, sources, failed } = await scoreRowsOnCareerRecord({
        jobs, careerSnapshotId, nodeId, signal, callScore: runScoreBatch, runGapReview,
        readPinned: resolvePinnedScoringInputForHandler, attemptKind: 'board-intake',
      });
      // Returned in the order sent; a row the scorer could not settle comes back marked unscored.
      const scoredByJob = new Map(sources.map((job, index) => [job, scored[index]]));
      const failedSet = new Set(failed);
      return jobs.map((job) => {
        const row = scoredByJob.get(job);
        if (row && !failedSet.has(job)) return { ...row, careerSnapshotId };
        return { ...job, unscored: true, matchScore: UNSCORED_FALLBACK_SCORE };
      });
    },
    save: records => appendBoardListingRecords(storePath, records, { now: Date.now() }),
  });

  // Take the next batch from the Board's streams (or judge again listings it
  // already holds, when `reevaluate` names which).
  handleSafe('board-intake-step', async (_event, { canvasFilePath, nodeId, streamIds, deletedKeys = [], careerSnapshotId = null, reevaluate = null } = {}, signal) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: false, error: 'Save this canvas before the Job Board can take listings.' };
    await ensureBoardListingStore(storePath);
    const deps = intakeDeps({ canvasFilePath, storePath, nodeId, signal });
    const state = await loadBoardListingState(storePath);
    const boardCareer = typeof careerSnapshotId === 'string' && careerSnapshotId ? careerSnapshotId : null;
    const telemetry = getScopedJobsTelemetry();
    const startedAt = Date.now();
    const held = (summary) => ({ heldScored: summary.scored, heldFiltered: summary.filtered, heldWaiting: summary.waiting, heldUnscored: summary.unscored });
    const newestStatusAt = streams => Math.max(0, ...Object.values(streams || {}).map(stream => Number(stream?.status?.at) || 0)) || null;
    const previous = telemetry.boardIntake;
    const record = { ts: startedAt, startedAt, running: true, reevaluation: !!(reevaluate && REEVALUATION_SELECTORS[reevaluate]), ...held(summarizeBoardListingState(state)) };
    telemetry.boardIntake = record;
    let result;
    let rejudged = null;
    let rejudgedLeft = 0;
    try {
    // A member this Board is connected to may also be on a Coordinator's
    // stream: that stream is read too, but judged only for the connected members.
    const connectedIds = normalizedIds(streamIds);
    const coordinatorIds = await coordinatorIdsForStreams(connectedIds).catch(() => []);
    if (reevaluate && REEVALUATION_SELECTORS[reevaluate]) {
      result = await runBoardReevaluationStep({ state, select: (row, run) => REEVALUATION_SELECTORS[reevaluate](row, run, boardCareer), deletedKeys, careerSnapshotId: boardCareer, deps,
        ...(coordinatorIds.length > 0 ? { connectedMembers: connectedIds } : {}) });
    } else {
      result = await runBoardIntakeStep({
        streamIds: coordinatorIds.length > 0 ? normalizedIds([...connectedIds, ...coordinatorIds]) : connectedIds,
        ...(coordinatorIds.length > 0 ? { connectedMembers: connectedIds, coordinatorMembers: await coordinatorMemberLists(coordinatorIds) } : {}),
        state, deletedKeys, careerSnapshotId: boardCareer, deps });
      // New listings first; then one round of those judged by criteria that are not their run's.
      // That second look must not undo the step that came before it, and one that fails waits half an hour.
      if (result.done && !(Date.now() < rejudgeNotBefore.get(storePath))) try {
        const again = await runBoardReevaluationStep({ state: await loadBoardListingState(storePath), select: boardRowJudgedByOtherPlan, keepScores: true,
          ...(coordinatorIds.length > 0 ? { connectedMembers: connectedIds } : {}), deletedKeys, careerSnapshotId: boardCareer, deps, listingsPerStep: BOARD_INTAKE_LISTINGS_PER_BATCH * BOARD_INTAKE_BATCHES_AT_ONCE });
        if (again.counts.read > 0) {
          rejudged = again.counts;
          rejudgedLeft = again.remaining;
          for (const key of Object.keys(result.counts)) result.counts[key] += again.counts[key] || 0;
          result.done = again.done;
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        rejudgeNotBefore.set(storePath, Date.now() + 30 * 60 * 1000);
        logger.warn(`[BoardIntake][${nodeId}] judging earlier listings again failed and will be retried: ${error?.message || error}`);
      }
    }
    } catch (error) {
      Object.assign(record, { ts: Date.now(), running: false, error: true, errorCode: error?.code || null });
      throw error;
    }
    await compactBoardListingStore(storePath, { now: Date.now() }).catch(() => false);
    const summary = summarizeBoardListingState(await loadBoardListingState(storePath));
    const { counts } = result;
    const worked = counts.read > counts.unchanged;
    Object.assign(record, counts, held(summary), {
      ts: Date.now(), durationMs: Date.now() - startedAt, running: false, caughtUp: result.done === true, newestStatusAt: newestStatusAt(result.streams),
    });
    // An idle check says nothing new: the report keeps the latest step that did something.
    if (!worked && previous && !previous.running && !previous.error) {
      // Written into the record itself: a build that started meanwhile already holds it.
      Object.assign(record, previous, held(summary), { caughtUp: result.done === true, newestStatusAt: record.newestStatusAt ?? previous.newestStatusAt ?? null });
    }
    if (worked) {
      logger.info(`[BoardIntake][${nodeId}] step judged ${counts.read - counts.unchanged} listing(s) in ${record.durationMs}ms: ${counts.scored} scored, ${counts.filtered} filtered, ${counts.role} wrong role, ${counts.waiting} waiting, ${counts.unscored} unscored, ${counts.seen} already seen, ${counts.applied} applied, ${counts.deleted} deleted, ${counts.language} other language, ${counts.settings || 0} dropped by search settings; ${result.done ? 'caught up' : 'more to read'}`);
    }
    if (rejudged) logger.info(`[BoardIntake][${nodeId}] of those, ${rejudged.read} were judged again by their search's own preferences: ${rejudged.scored} scored, ${rejudged.filtered} filtered, ${rejudged.role} wrong role; ${rejudgedLeft} left`);
    return { success: true, ...result, summary };
  }, { logTaskRegistration: false });

  // What the Board holds now: the scored listings its cards are built from
  // (best score at least 70, and their location siblings), the keys of those
  // kept below 70, the latest status of each stream. Listings preferences
  // ruled out, and those below 70 in full, come only through
  // `board-intake-candidates`, which the Board reads while its preference
  // override is on.
  handleSafe('board-intake-state', async (_event, { canvasFilePath, nodeId, includeRows = false, known = null } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: true, summary: summarizeBoardListingState(null), statuses: {}, rows: [], filtered: [], hiddenKeys: [] };
    await ensureBoardListingStore(storePath);
    const state = await loadBoardListingState(storePath);
    // Copying every listing to the window for nothing freezes it for a moment each time.
    const revision = { id: state.id, all: state.revision, rows: state.rowsRevision };
    if (known?.id === revision.id && known.all === revision.all) return { success: true, unchanged: true, revision };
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
    const shown = includeRows && !rowsUnchanged ? boardShownRows(state) : { rows: [], hiddenKeys: [] };
    return {
      success: true,
      revision,
      rowsUnchanged,
      summary: summarizeBoardListingState(state),
      statuses,
      rows: shown.rows,
      filtered: [],
      hiddenKeys: shown.hiddenKeys,
    };
  }, { logTaskRegistration: false });

  // The Board preference override's pool, as the Board read it before cards
  // below 70 were hidden: every listing preferences ruled out (`filtered`) and
  // every scored listing, shown or not (`scored`), in the record's order. Read
  // in pages; `revision` is the `rows` revision of the first page, and a page
  // asked for an older one says `stale` so the reader starts again.
  handleSafe('board-intake-candidates', async (_event, { canvasFilePath, nodeId, offset = 0, limit = BOARD_INTAKE_CANDIDATES_PAGE, revision = null } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: true, revision: null, filtered: [], scored: [], next: null, total: 0 };
    await ensureBoardListingStore(storePath);
    const state = await loadBoardListingState(storePath);
    const current = { id: state.id, rows: state.rowsRevision };
    if (revision && (revision.id !== current.id || revision.rows !== current.rows)) return { success: true, stale: true, revision: current };
    const all = [...state.rows.values()];
    const sequence = [
      ...all.filter(row => row.state === 'filtered' && row.job).map(row => ['filtered', row]),
      ...all.filter(row => row.state === 'scored' && row.job).map(row => ['scored', row]),
    ];
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const size = Math.min(BOARD_INTAKE_CANDIDATES_PAGE, Math.max(1, Math.floor(Number(limit) || BOARD_INTAKE_CANDIDATES_PAGE)));
    const page = sequence.slice(start, start + size);
    return {
      success: true,
      revision: current,
      filtered: page.filter(([list]) => list === 'filtered').map(([, row]) => boardWindowRow(row)),
      scored: page.filter(([list]) => list === 'scored').map(([, row]) => boardWindowRow(row)),
      next: start + size < sequence.length ? start + size : null,
      total: sequence.length,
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
    let refused = 0;
    const recordRows = (stored, identityRows) => {
      for (const row of identityRows) {
        const next = { source: text(row?.source), company: text(row?.company), title: text(row?.title), location: text(row?.location), url: text(row?.url) };
        if (!next.title && !next.url) continue;
        // A Coordinator listing is shown for the briefs that matched it, not for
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
      if (stored?.state !== 'scored') { refused += 1; continue; }
      shownKeys.add(entry.key);
      recordRows(stored, Array.isArray(entry.rows) ? entry.rows.slice(0, 50) : []);
    }
    const isDeleted = createBoardDeletedMatcher(deletedKeys);
    let hiddenWritten = 0;
    for (const key of new Set(Array.isArray(hiddenKeys) ? hiddenKeys.slice(0, 100000) : [])) {
      if (typeof key !== 'string' || shownKeys.has(key)) continue;
      const stored = state.rows.get(key);
      if (stored?.state !== 'scored' || !stored.job) { refused += 1; continue; }
      if (isDeleted({ ...stored.job, listingStreamKey: key }, { copies: false })) continue;
      const job = stored.job;
      hiddenWritten += 1;
      recordRows(stored, [{ source: job.source, company: job.company, title: job.title, location: job.location, url: job.url }]);
    }
    if (memberShown.length > 0) await recordCoordinatorShown(canvasFilePath, memberShown);
    const result = rows.length > 0 ? await appendJobsHistory(canvasFilePath, rows) : { written: 0, pruned: 0 };
    if (refused > 0) logger.warn(`[BoardIntake][${nodeId}] ${refused} shown listing(s) were not in this Board's record and were not marked seen`);
    return { success: true, written: Number(result?.written) || 0, refused, hidden: hiddenWritten };
  });

  // The Board stopped reading a stream (its Search was disconnected), or the
  // Board itself was deleted.
  handleSafe('board-intake-forget', async (_event, { canvasFilePath, nodeId, streamId = null, removeBoard = false } = {}) => {
    const storePath = boardListingStorePath(canvasFilePath, nodeId);
    if (!storePath) return { success: true };
    await ensureBoardListingStore(storePath);
    // A removed Board's records get tombstones in BigQuery (nothing there is deleted).
    if (removeBoard === true) { await removeBoardListingStore(storePath); await releaseRemovedBoardListingStore(storePath, { log: line => logger.warn(line) }); }
    else if (typeof streamId === 'string' && streamId) await appendBoardListingRecords(storePath, [{ t: 'forget', streamId }], { now: Date.now() });
    return { success: true };
  });
}
