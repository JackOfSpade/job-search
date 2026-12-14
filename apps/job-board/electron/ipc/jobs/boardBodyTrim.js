/**
 * Trimming the text of Board rows that are never shown, once BigQuery holds it
 * (docs/bigquery-storage-design.md, "Board size and start latency", section 2).
 *
 * Trim set: rows that carry a job and are never cards: `filtered`, and
 * `scored` with a best score below 70. A row stays whole when any of these
 * holds:
 *   - no source in BigQuery confirms its text (the pre-stream rows, and every
 *     row while nothing has loaded the archive or the stream folder);
 *   - it has a card on the canvas (`protectedKeys`, sent by the Board);
 *   - it is a location sibling of a shown card (board-intake-state sends it);
 *   - the other-plan re-judge would pick it (boardRowJudgedByOtherPlan): that
 *     path runs inside the intake step and must never wait on BigQuery;
 *   - the Board preference override is on (its pool is every filtered and
 *     scored row, read through board-intake-candidates);
 *   - its own job no longer reproduces its mark (a restore could never match).
 *
 * Confirmation is strict: a source counts only when a query returns a record
 * from which a restore reproduces the row's text exactly (checked here, against
 * the text the row still holds) and so its mark. Rows only queued in the
 * outbox never count.
 *
 * Stubs (owner decision T2): a row whose whole job BigQuery holds in
 * hot_board_records (the Board's own push, at a quit or a checkpoint during
 * the session, confirmed by the record set's manifest) keeps only a stub job
 * (boardStubJob: identity and the shown score, about 0.5 KB) and its row
 * fields as they are. `bodyTrim` is then
 *   { v, stub: true, mark, chars, at, from: { kind: 'board', store, scope, jobSha, pushedAt } }
 *   (plus `jobMark` when the job's own mark is not the row's: its text changed after the listing was read)
 * and the restore reads that one job record back by its sha, on its push day.
 * The same exemptions hold. Stubs come first; the archive and the stream
 * folder trim only the bodies of rows no push has confirmed yet.
 *
 * What is removed: description, snippet and fullText. The job keeps every other
 * field and gains `bodyTrim` (boardListingStore.js holds the field helpers):
 *   { v, mark, contentHash, chars, at, text?, literal?, from }
 *   from: { kind: 'archive', platform, listingKey, recordId, scrapedAt }
 *      or { kind: 'stream', store, relPath, contentSha256, size, offset, end }
 * `text` and `literal` say where the archive's one text goes back (archive
 * only); a stream restore takes the fields from the stream's own record.
 *
 * A pass runs on a snapshot outside the store's write path and applies the trim
 * through the same serialized append as intake (appendBoardListingRecordsWith),
 * only to rows unchanged since the snapshot. It never runs inside
 * runBoardIntakeStep, so neither the intake nor the goldens' harness waits on it.
 */
import crypto from 'node:crypto';
import { jobTitleCompanyLocationKey, sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { normalizeText } from '../../../../../shared/src/utils/jobLocationConsolidation.js';
import {
  BOARD_BODY_FIELDS, appendBoardListingRecordsWith, boardJobBodyOf, boardJobBodyTrimmed, boardJobNestedTrimmed, boardListingMark, boardStubFetchedMark, boardStubRowWithHashedCriteria, boardStubRowPlanKeyed, boardRestoredJob,
  boardJobStubbed, boardRowRecord, boardRowShown, boardSameBody, boardSlimStubRowDetail, boardStubJob, boardTrimmedJob, boardTextCutOf, loadBoardListingState,
} from './boardListingStore.js';
import { boardMemberRun, boardRowJudgedByOtherPlan, memberVerdictRow } from './boardIntake.js';

export const BOARD_BODY_TRIM_VERSION = 1;
/** Rows a pass checks at most (one presence query per source). */
export const BOARD_BODY_TRIM_MAX_KEYS = 5000;
/** Limit on each presence query, and on a restore. */
export const BOARD_BODY_TRIM_TIMEOUT_MS = 20000;
/** Whole jobs asked of BigQuery per fetch while slimming stubs (each fetch has its own timeout). */
export const BOARD_BODY_SLIM_CHUNK = 500;
/** After a productive slimming pass with stubs left, or sources not ready, the next pass may run this soon. */
export const BOARD_BODY_SLIM_RETRY_MS = 2 * 60 * 1000;
/** A pass runs at most this often per Board while it is open. */
export const BOARD_BODY_TRIM_EVERY_MS = 60 * 60 * 1000;
/** The archive keeps one text of at most this many characters (listingArchive.js ARCHIVE_TEXT_MAX_CHARS). */
export const BOARD_ARCHIVE_TEXT_MAX_CHARS = 60000;
/** Archive records that carry the text (a card or sighting record has none; a tombstone neither). */
export const BOARD_ARCHIVE_TEXT_KINDS = Object.freeze(['detail']);
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * How far before a row's judgement its archive record can be: the stream keeps
 * 30 days, the archive serves a text up to 14 days old, plus 2 days of margin.
 * A record outside the window only fails to confirm.
 */
export const BOARD_ARCHIVE_LOOKBACK_MS = 46 * DAY_MS;

// The archive's own key and content hash (apps/job-search/electron/ipc/jobs/listingArchive.js
// archiveListingKey / archiveContentHash), kept here so the Board app does not load the
// archive run's code; a test pins them equal.
const sha256 = value => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
/** The id hot_board_records stores a job under (boardListingRecordSet.js boardJobSha). */
const jobSha = job => sha256(JSON.stringify(job));
const collapse = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

export function boardArchiveListingKey(job, platform = job?.source) {
  if (typeof platform !== 'string' || !platform || !job) return null;
  const withSource = { ...job, source: platform };
  const key = sourceJobKey(withSource);
  if (!key) return null;
  if (!job.jobkey && key === jobTitleCompanyLocationKey(withSource)) return null;
  return `${platform}:${key}`;
}

export function boardArchiveContentHash(job) {
  const text = job?.snippet || job?.description || '';
  return sha256([job?.title, job?.company, job?.location, text].map(value => collapse(value).toLowerCase()).join('\u0001')).slice(0, 32);
}

/** A row that is never a card and still carries its text. */
export function boardRowInTrimSet(row) {
  if (!row?.job || boardJobBodyTrimmed(row.job)) return false;
  return row.state === 'filtered' || (row.state === 'scored' && !boardRowShown(row));
}

/**
 * A row that is never a card and may become a stub: one that still carries
 * its text, or one text-trimmed to the archive or the stream before stubs
 * existed (its job keeps every judgement field; it becomes a nested stub).
 */
export function boardRowStubbable(row) {
  if (boardRowInTrimSet(row)) return true;
  if (!row?.job || !boardJobNestedTrimmed(row.job)) return false;
  return row.state === 'filtered' || (row.state === 'scored' && !boardRowShown(row));
}

/** True when the other-plan re-judge would pick the row, for any of its members. */
export function boardRowPickedByOtherPlan(row, state) {
  const run = state?.runs?.get(`${row.streamId || ''}\n${row.runId}`) || {};
  if (!row.verdicts) return boardRowJudgedByOtherPlan(row, run);
  return Object.entries(row.verdicts).some(([memberId, verdict]) => boardRowJudgedByOtherPlan(memberVerdictRow(row, verdict), boardMemberRun(run, memberId)));
}

const consolidationGroupKey = job => `${normalizeText(job?.title)}\n${normalizeText(job?.company)}`;

/** Hidden scored rows with the title and company of a shown row (boardShownRows sends them in full). */
export function boardLocationSiblingKeys(state) {
  const scored = [...(state?.rows?.values?.() || [])].filter(row => row.state === 'scored' && row.job);
  const groups = new Set(scored.filter(boardRowShown).map(row => consolidationGroupKey(row.job)));
  // A screened row is never a sibling: it is not sent to the window.
  return new Set(scored.filter(row => !boardRowShown(row) && !row.job.screenOnly && groups.has(consolidationGroupKey(row.job))).map(row => row.key));
}

/**
 * Why rows that never show as cards and still hold their text are not trim
 * candidates (bug report): counts only, the first rule that keeps each row.
 */
export function boardBodyTrimExclusions(state, { protectedKeys = [], overrideActive = false } = {}) {
  const out = { inTrimSet: 0, override: 0, protectedCard: 0, locationSibling: 0, otherPlan: 0 };
  const kept = new Set(Array.isArray(protectedKeys) ? protectedKeys : []);
  const siblings = boardLocationSiblingKeys(state);
  for (const row of state?.rows?.values?.() || []) {
    if (!boardRowStubbable(row)) continue;
    out.inTrimSet += 1;
    if (overrideActive) out.override += 1;
    else if (kept.has(row.key)) out.protectedCard += 1;
    else if (siblings.has(row.key)) out.locationSibling += 1;
    else if (boardRowPickedByOtherPlan(row, state)) out.otherPlan += 1;
  }
  return out;
}

/** The rows a pass may trim, oldest first. A row whose job no longer gives its mark may only become a stub. */
export function boardBodyTrimCandidates(state, { protectedKeys = [], overrideActive = false } = {}) {
  if (overrideActive) return [];
  const kept = new Set(Array.isArray(protectedKeys) ? protectedKeys : []);
  const siblings = boardLocationSiblingKeys(state);
  return [...(state?.rows?.values?.() || [])]
    .filter(row => boardRowStubbable(row) && !kept.has(row.key) && !siblings.has(row.key)
      && !boardRowPickedByOtherPlan(row, state))
    .sort((a, b) => a.at - b.at);
}

/**
 * The archive record a row's text would come back from, when one text can
 * restore it exactly: the archive keeps `snippet || description`, clipped to
 * 60,000 characters, and no fullText. Null when the archive cannot hold it.
 */
export function boardArchiveSource(row) {
  const job = row?.job;
  const platform = job?.source;
  const listingKey = boardArchiveListingKey(job, platform);
  if (!listingKey || job.fullText !== undefined) return null;
  const body = boardJobBodyOf(job);
  const text = (typeof job.snippet === 'string' && job.snippet) || (typeof job.description === 'string' && job.description) || '';
  if (!text || text.length > BOARD_ARCHIVE_TEXT_MAX_CHARS) return null;
  const fields = Object.keys(body).filter(field => body[field] === text);
  const literal = Object.fromEntries(Object.entries(body).filter(([field]) => !fields.includes(field)));
  // Another field with other text (a snippet and a different description) cannot come back from one text.
  if (Object.values(literal).some(value => value !== '' && value !== null)) return null;
  const layout = { text: fields, literal };
  const back = boardArchiveBody(text, layout);
  if (!boardSameBody(job, back) || boardListingMark(boardRestoredJob(boardTrimmedJob(job, {}), back)) !== row.mark) return null;
  // `text` is what the archive record must hold exactly for the trim to be confirmed.
  return { platform, listingKey, contentHash: boardArchiveContentHash(job), layout, text };
}

/** The text fields an archive text restores, by the layout pinned at trim time. */
export function boardArchiveBody(text, layout) {
  const body = { ...(layout?.literal || {}) };
  for (const field of layout?.text || []) if (BOARD_BODY_FIELDS.includes(field)) body[field] = text;
  return body;
}

const chars = body => Object.values(body).reduce((sum, value) => sum + (typeof value === 'string' ? value.length : 0), 0);

/** Resolves `work`, or rejects after `ms` (the work itself is not cancelled; its answer is dropped). */
export function withBoardTimeout(work, ms, what) {
  let timer = null;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${what} timed out after ${ms} ms.`), { code: 'BODY_TIMEOUT' })), Math.max(1, ms));
    timer.unref?.();
  });
  return Promise.race([Promise.resolve().then(() => work), timeout]).finally(() => clearTimeout(timer));
}

const rowSignature = row => JSON.stringify([row.state, row.reason, row.mark, row.at, row.originMemberId || null, row.planKey || null]);

/**
 * One trim pass over a Board's record. `sources` (boardBodyRestore.js
 * createBoardBodySources): `board.confirmed(storePath)` → Map jobSha → push
 * time (the record set's manifest, no query), with `board.store` and
 * `board.scopeOf(storePath)`; `ready()` (false: trim nothing, e.g. a source table
 * gained a partition expiration), `archive.confirm(items, { since })` → Map
 * key → { recordId, scrapedAt } and `stream.confirm(rows)` → Map key → `from`.
 * A source that fails or runs out of time confirms nothing this pass.
 * Returns { candidates, confirmed, trimmed, stubbed, unconfirmedChars, failures }, and
 * `trimmedKeys` / `stubbedKeys`: the listings this pass wrote and those now stubs.
 */
export async function runBoardBodyTrimPass(options) {
  const result = await trimBoardBodies(options);
  await slimFatStubs(options, result);
  await hashStubCriteria(options, result);
  return result;
}

/**
 * Stubs that still name their matched criteria in full keep them by hash
 * (boardStubRowWithHashedCriteria): no query, under compare and set. Counts
 * them in `result.hashed`. Rows a person or a step changed meanwhile are left
 * for the next pass.
 */
async function hashStubCriteria({ storePath, overrideActive = false, now = Date.now }, result) {
  result.hashed = 0;
  if (overrideActive) return;
  const state = await loadBoardListingState(storePath);
  const keys = [...state.rows.values()].filter(row => boardStubRowWithHashedCriteria(row)).map(row => row.key);
  if (keys.length === 0) return;
  const { appended } = await appendBoardListingRecordsWith(storePath, (current) => {
    const records = [];
    for (const key of keys) {
      const next = boardStubRowWithHashedCriteria(current.rows.get(key));
      if (next) records.push(boardRowRecord(next));
    }
    return records;
  }, { now: Number(now()) });
  result.hashed = appended;
}

// A stub compared with its whole job and found to have nothing to slim says so on the row (`bodyTrim.slimChecked`),
// so no later run fetches it again. The stamp covers the verdicts and scores compared (a change asks again) and the
// slimming rule's version.
const BOARD_SLIM_RULE = 1;
const slimStamp = row => `${BOARD_SLIM_RULE}:${crypto.createHash('sha256').update(JSON.stringify([row.verdicts, row.scores])).digest('hex').slice(0, 16)}`;

/**
 * Stubs made before their verdicts and scores were slimmed (no `bodyTrim.rowDetail`) fat: fetch the whole job
 * of up to `maxKeys` of them, BOARD_BODY_SLIM_CHUNK per call (`fetchWholeJobs(rows, { timeoutMs })` → Map key → the
 * pushed whole job, sha verified; each call under its own timeout) and slim what boardSlimStubRowDetail can, under
 * compare and set. Counts them in `result.slimmed`; a failed chunk goes to `result.failures` and `result.slim.failure`,
 * stops the later chunks and keeps the rows already fetched. `result.slim` always says what happened (counts only).
 */
async function slimFatStubs({
  storePath, sources, protectedKeys = [], overrideActive = false, now = Date.now, fetchWholeJobs = null,
  maxKeys = BOARD_BODY_TRIM_MAX_KEYS, timeoutMs = BOARD_BODY_TRIM_TIMEOUT_MS, log = () => {},
}, result) {
  const outcome = {
    skipped: null, eligible: 0, requested: 0, fetched: 0, missing: 0, notMatching: 0, nothingToSlim: 0, changed: 0, slimmed: 0, remaining: 0, failure: null,
  };
  result.slim = outcome;
  if (typeof fetchWholeJobs !== 'function') { outcome.skipped = 'no-fetch'; return; }
  if (overrideActive) { outcome.skipped = 'override'; return; }
  if (!sources || !Array.isArray(protectedKeys)) { outcome.skipped = 'not-ready'; return; }
  if (sources.ready && !(await Promise.resolve().then(() => sources.ready()).catch(() => false))) { outcome.skipped = 'not-ready'; return; }
  const state = await loadBoardListingState(storePath);
  const kept = new Set(protectedKeys);
  const siblings = boardLocationSiblingKeys(state);
  const hasEntries = value => !!value && typeof value === 'object' && Object.keys(value).length > 0;
  const eligible = (row, from) => boardJobStubbed(row.job) && !row.job.bodyTrim.rowDetail && !row.job.bodyTrim.unavailable
    && (hasEntries(row.verdicts) || hasEntries(row.scores))
    && (!row.job.bodyTrim.slimChecked || row.job.bodyTrim.slimChecked !== slimStamp(row))
    && (row.state === 'filtered' || (row.state === 'scored' && !boardRowShown(row)))
    && !kept.has(row.key) && !siblings.has(row.key) && !boardRowPickedByOtherPlan(row, from);
  const every = [...state.rows.values()]
    .filter(row => row.job && eligible(row, state) && typeof row.job.bodyTrim.from.jobSha === 'string')
    .sort((a, b) => a.at - b.at);
  const rows = every.slice(0, Math.max(0, Math.floor(maxKeys)));
  outcome.eligible = every.length;
  if (every.length === 0) { outcome.skipped = 'none-eligible'; return; }
  const answered = [];
  const wholes = new Map();
  for (let start = 0; start < rows.length; start += BOARD_BODY_SLIM_CHUNK) {
    const chunk = rows.slice(start, start + BOARD_BODY_SLIM_CHUNK);
    outcome.requested += chunk.length;
    try {
      const got = await withBoardTimeout(fetchWholeJobs(chunk, { timeoutMs }), timeoutMs, 'The whole-job fetch');
      for (const row of chunk) {
        answered.push(row);
        const whole = got?.get?.(row.key);
        if (whole) wholes.set(row.key, whole);
      }
    } catch (error) {
      const message = `slim: ${error?.message || error}`;
      result.failures.push(message);
      outcome.failure = message;
      log(message);
      break;
    }
  }
  outcome.remaining = every.length - outcome.requested;
  const snapshot = new Map();
  for (const row of answered) {
    const whole = wholes.get(row.key);
    if (!whole || typeof whole !== 'object') { outcome.missing += 1; continue; }
    outcome.fetched += 1;
    const usable = row.job.bodyTrim.nested === true ? boardJobNestedTrimmed(whole) : !boardJobBodyTrimmed(whole);
    if (!usable || boardListingMark(whole) !== boardStubFetchedMark(row)) { outcome.notMatching += 1; continue; }
    const slim = boardSlimStubRowDetail(row, whole);
    if (!slim) outcome.nothingToSlim += 1;
    snapshot.set(row.key, {
      signature: rowSignature(row), job: JSON.stringify(row.job), verdicts: JSON.stringify(row.verdicts), scores: JSON.stringify(row.scores), slim,
    });
  }
  if (snapshot.size === 0) return;
  const at = Number(now());
  let slimmed = 0;
  await appendBoardListingRecordsWith(storePath, (current) => {
    const currentSiblings = boardLocationSiblingKeys(current);
    const currentKept = new Set(protectedKeys);
    const records = [];
    for (const [key, was] of snapshot) {
      const row = current.rows.get(key);
      if (!row || !row.job || rowSignature(row) !== was.signature || JSON.stringify(row.job) !== was.job
        || JSON.stringify(row.verdicts) !== was.verdicts || JSON.stringify(row.scores) !== was.scores) continue;
      if (!eligible(row, current) || currentKept.has(key) || currentSiblings.has(key)) continue;
      if (!was.slim) {
        records.push(boardRowRecord({ ...row, job: { ...row.job, bodyTrim: { ...row.job.bodyTrim, slimChecked: slimStamp(row) } } }));
        continue;
      }
      slimmed += 1;
      const { verdicts, scores, rowDetail } = was.slim;
      records.push(boardRowRecord({ ...row, textCut: boardTextCutOf(row.job) || row.textCut, verdicts, scores, job: boardStubJob(row.job, { ...row.job.bodyTrim, rowDetail }, { planKeyed: boardStubRowPlanKeyed(row) }) }));
    }
    return records;
  }, { now: at });
  result.slimmed = slimmed;
  outcome.slimmed = slimmed;
  outcome.changed = Math.max(0, snapshot.size - outcome.nothingToSlim - slimmed);
}

async function trimBoardBodies({
  storePath, sources, protectedKeys = [], overrideActive = false, now = Date.now,
  maxKeys = BOARD_BODY_TRIM_MAX_KEYS, timeoutMs = BOARD_BODY_TRIM_TIMEOUT_MS, log = () => {},
}) {
  // unconfirmedChars: the whole jobs (as JSON) of candidates no push has confirmed yet; above a limit the caller pushes first.
  const result = { candidates: 0, confirmed: 0, trimmed: 0, stubbed: 0, slimmed: 0, unconfirmedChars: 0, failures: [] };
  if (!sources || !Array.isArray(protectedKeys)) { result.skipped = 'not-ready'; return result; }
  if (sources.ready && !(await Promise.resolve().then(() => sources.ready()).catch(() => false))) { result.skipped = 'not-ready'; return result; }
  const state = await loadBoardListingState(storePath);
  const every = boardBodyTrimCandidates(state, { protectedKeys, overrideActive });
  result.excluded = boardBodyTrimExclusions(state, { protectedKeys, overrideActive });
  const at = Number(now());
  const confirmed = new Map();
  // Whole rows BigQuery holds become stubs; this reads no table, so every candidate is checked.
  const stubShas = new Map();
  if (sources.board && typeof sources.board.confirmed === 'function' && every.length > 0) {
    try {
      const found = await withBoardTimeout(sources.board.confirmed(storePath), timeoutMs, 'The Board record check');
      for (const row of every) {
        const text = JSON.stringify(row.job);
        const sha = sha256(text);
        const pushedAt = found?.get?.(sha);
        if (!Number.isFinite(pushedAt)) { result.unconfirmedChars += text.length; continue; }
        stubShas.set(row.key, sha);
        confirmed.set(row.key, {
          v: BOARD_BODY_TRIM_VERSION, stub: true, mark: row.mark, chars: text.length, at,
          ...(boardListingMark(row.job) !== row.mark ? { jobMark: boardListingMark(row.job) } : {}),
          // A row text-trimmed before stubs existed: BigQuery holds that trimmed job, whose text the archive or stream holds.
          ...(boardJobBodyTrimmed(row.job) ? { nested: true } : {}),
          from: { kind: 'board', store: sources.board.store, scope: sources.board.scopeOf(storePath), jobSha: sha, pushedAt },
        });
      }
    } catch (error) {
      result.failures.push(`board: ${error?.message || error}`);
    }
  }
  // The archive and stream checks are queries: at most `maxKeys` rows a pass, of those no push confirmed.
  // The archive and the stream hold the listing as read: only a row whose job still gives its mark can come back from them.
  const candidates = every.filter(row => !confirmed.has(row.key) && !boardJobBodyTrimmed(row.job) && boardListingMark(row.job) === row.mark)
    .slice(0, Math.max(0, Math.floor(maxKeys)));
  result.candidates = candidates.length + confirmed.size;
  if (result.candidates === 0) return result;
  const snapshot = new Map([...candidates, ...every.filter(row => confirmed.has(row.key))].map(row => [row.key, { signature: rowSignature(row), body: boardJobBodyOf(row.job), row }]));

  if (sources.archive && candidates.length > 0) {
    const items = [];
    for (const row of candidates) {
      const source = boardArchiveSource(row);
      if (source) items.push({ key: row.key, ...source });
    }
    if (items.length > 0) {
      const itemKeys = new Set(items.map(item => item.key));
      const since = Math.min(...candidates.filter(row => itemKeys.has(row.key)).map(row => Number(row.at) || at)) - BOARD_ARCHIVE_LOOKBACK_MS;
      try {
        const found = await withBoardTimeout(sources.archive.confirm(items, { since }), timeoutMs, 'The listing archive check');
        for (const item of items) {
          const hit = found?.get?.(item.key);
          if (!hit?.recordId) continue;
          const row = snapshot.get(item.key).row;
          confirmed.set(item.key, {
            v: BOARD_BODY_TRIM_VERSION, mark: row.mark, contentHash: item.contentHash, chars: chars(snapshot.get(item.key).body), at,
            text: item.layout.text, literal: item.layout.literal,
            from: { kind: 'archive', platform: item.platform, listingKey: item.listingKey, recordId: hit.recordId, scrapedAt: hit.scrapedAt || null },
          });
        }
      } catch (error) {
        result.failures.push(`archive: ${error?.message || error}`);
      }
    }
  }
  if (sources.stream && candidates.length > 0) {
    const rest = candidates.filter(row => !confirmed.has(row.key));
    if (rest.length > 0) {
      try {
        const found = await withBoardTimeout(sources.stream.confirm(rest), timeoutMs, 'The job stream check');
        for (const row of rest) {
          const from = found?.get?.(row.key);
          if (!from || from.kind !== 'stream') continue;
          confirmed.set(row.key, {
            v: BOARD_BODY_TRIM_VERSION, mark: row.mark, contentHash: boardArchiveContentHash(row.job), chars: chars(snapshot.get(row.key).body), at, from,
          });
        }
      } catch (error) {
        result.failures.push(`stream: ${error?.message || error}`);
      }
    }
  }
  result.confirmed = confirmed.size;
  for (const failure of result.failures) log(failure);
  if (confirmed.size === 0) return result;

  // Compare and set, inside the serialized append: only a row nothing changed since the snapshot.
  // The keys this pass wrote (a caller that runs two passes counts each listing once).
  let writtenKeys = [];
  const { appended } = await appendBoardListingRecordsWith(storePath, (current) => {
    const siblings = boardLocationSiblingKeys(current);
    const kept = new Set(protectedKeys);
    const records = [];
    for (const [key, bodyTrim] of confirmed) {
      const row = current.rows.get(key);
      const was = snapshot.get(key);
      if (!row || rowSignature(row) !== was.signature || !boardSameBody(row.job, was.body)) continue;
      if (!boardRowStubbable(row) || kept.has(key) || siblings.has(key) || boardRowPickedByOtherPlan(row, current)) continue;
      if (bodyTrim.stub) {
        // The whole job must still be the one BigQuery holds.
        if (jobSha(row.job) !== stubShas.get(key)) continue;
        // Its verdicts and scores that the whole job reproduces shrink with it (bodyTrim.rowDetail says which).
        const slim = boardSlimStubRowDetail(row, row.job);
        records.push(boardRowRecord({
          ...row, textCut: boardTextCutOf(row.job) || row.textCut, ...(slim ? { verdicts: slim.verdicts, scores: slim.scores } : {}),
          job: boardStubJob(row.job, slim ? { ...bodyTrim, rowDetail: slim.rowDetail } : bodyTrim, { planKeyed: boardStubRowPlanKeyed(row) }),
        }));
      } else records.push(boardRowRecord({ ...row, textCut: boardTextCutOf(row.job) || row.textCut, job: boardTrimmedJob(row.job, bodyTrim) }));
    }
    writtenKeys = records.map(record => record.key);
    return records;
  }, { now: at });
  result.trimmed = appended;
  result.trimmedKeys = appended > 0 ? writtenKeys : [];
  if (appended > 0) {
    const after = await loadBoardListingState(storePath);
    result.stubbedKeys = [...stubShas.keys()].filter(key => after.rows.get(key)?.job?.bodyTrim?.stub === true);
    result.stubbed = result.stubbedKeys.length;
  }
  return result;
}
