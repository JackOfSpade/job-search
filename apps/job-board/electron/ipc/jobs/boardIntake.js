/**
 * One step of a Job Board taking listings from the streams it reads.
 *
 * The Board never asks a Job Search for anything. It reads each stream from its
 * own saved position, judges what it reads, and saves the outcome
 * (boardListingStore.js). A step judges its listings in small batches, several
 * at once, and saves each batch as it finishes, so an interrupted step redoes
 * little; the caller repeats steps until every stream is at its end.
 *
 * For each new or changed listing, in order:
 *   1. already decided and unchanged → nothing to do;
 *   2. deleted from this Board, applied to, or already shown earlier → dropped;
 *   3. no readable description yet → waiting (an update may bring one);
 *   4. wrong language → dropped;
 *   5. judged against the preferences of the search that found it (or the
 *      Board's own, when it has some): wrong role → dropped, ruled out → filtered;
 *   6. scored against the career data.
 *
 * Every outside effect comes in through `deps`, so this file has no Electron or
 * AI imports and is tested with plain functions.
 */
import crypto from 'node:crypto';
import { createBoardDeletedMatcher } from '../../../../../shared/src/utils/jobListingIdentity.js';
import { listingHasText } from '../../../../../shared/src/utils/listingContent.js';
import { boardListingMark, continuedBoardRun } from './boardListingStore.js';

/** Listings judged together: about one scoring batch. */
export const BOARD_INTAKE_LISTINGS_PER_BATCH = 20;
/** Batches judged at once. One fewer than the app's Claude task limit, so other work is not held up by a backlog. */
export const BOARD_INTAKE_BATCHES_AT_ONCE = 3;
/** Listings taken per step: several rounds of batches, so a slow batch rarely leaves the others idle. */
export const BOARD_INTAKE_LISTINGS_PER_STEP = 120;
/** Stream records read per step (status lines and unchanged re-reads cost nothing). */
export const BOARD_INTAKE_RECORDS_PER_STEP = 400;

const runKey = (streamId, runId) => `${streamId}\n${runId}`;

/**
 * Judge `entries` in batches, several at once, saving each batch's rows as soon
 * as it finishes. After a failure no new batch starts, but batches already
 * running finish and are saved before the failure is thrown.
 */
async function judgeInBatches({ entries, listingsPerBatch, batchesAtOnce, save, ...shared }) {
  const size = Math.max(1, Math.floor(listingsPerBatch));
  const batches = [];
  const byStream = new Map();
  for (const entry of entries) {
    if (!byStream.has(entry.streamId)) byStream.set(entry.streamId, []);
    byStream.get(entry.streamId).push(entry);
  }
  for (const list of byStream.values()) {
    for (let start = 0; start < list.length; start += size) batches.push(list.slice(start, start + size));
  }
  let next = 0;
  let failure = null;
  const worker = async () => {
    while (!failure && next < batches.length) {
      const batch = batches[next++];
      try {
        const rows = await judgeListings({ ...shared, entries: batch, streamId: batch[0].streamId });
        await save(rows);
      } catch (error) {
        failure ||= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, Math.floor(batchesAtOnce)), batches.length) }, worker));
  if (failure) throw failure.error;
}

function emptyCounts() {
  return { read: 0, unchanged: 0, scored: 0, filtered: 0, waiting: 0, unscored: 0, seen: 0, applied: 0, deleted: 0, language: 0, role: 0 };
}

/**
 * @param {object}   args
 * @param {string[]} args.streamIds       the streams this Board reads (its connected Job Searches)
 * @param {object}   args.state           the Board's current record (loadBoardListingState)
 * @param {string[]} [args.deletedKeys]   listing keys the user deleted from this Board
 * @param {string}   [args.careerSnapshotId] the Board's own career data, when it has some; otherwise each
 *                                         listing is scored on the career data of the search that found it
 * @param {object}   args.deps
 * @param {function} args.deps.readStream        (streamId, position, { limit }) → { records, position, atEnd }
 * @param {function} args.deps.loadSeen          () → { dropSeen(jobs) → { kept, seen, applied } }  one load per step
 * @param {function} args.deps.hasDescription    (job) → boolean
 * @param {function} args.deps.filterLanguage    (jobs) → jobs kept
 * @param {function} args.deps.evaluate          ({ jobs, run, streamId }) → { accepted, filtered, wrongRole }  wrongRole lists indexes; a row in none was not judged and is kept
 * @param {function} args.deps.score             ({ jobs, careerSnapshotId }) → scored rows, same order (a row may come back unscored)
 * @param {function} [args.deps.readLatestStatus] (streamId) → the newest status in the stream, which a Board with a backlog has not reached yet
 * @param {function} args.deps.save              (records) → saves them durably, in order
 * @returns {{ counts, streams: { [streamId]: { position, atEnd, status } }, done: boolean }}
 */
export async function runBoardIntakeStep({ streamIds, state, deletedKeys = [], careerSnapshotId = null, deps,
  listingsPerStep = BOARD_INTAKE_LISTINGS_PER_STEP, listingsPerBatch = BOARD_INTAKE_LISTINGS_PER_BATCH,
  batchesAtOnce = BOARD_INTAKE_BATCHES_AT_ONCE, recordsPerStep = BOARD_INTAKE_RECORDS_PER_STEP }) {
  const counts = emptyCounts();
  const streams = {};
  const isDeleted = createBoardDeletedMatcher(deletedKeys);
  const ids = [...new Set((Array.isArray(streamIds) ? streamIds : []).filter(id => typeof id === 'string' && id))];
  let seen = null;
  let done = true;
  let budget = Math.max(1, Math.floor(listingsPerStep));
  // Listings taken from any stream in this step, so two searches that found the
  // same one never have it judged twice at the same time.
  const taken = new Map();
  const reads = [];
  const newRuns = new Map();
  let readFailure = null;

  for (const streamId of ids) {
    const startPosition = state.positions.get(streamId) || null;
    if (budget <= 0) {
      streams[streamId] = { position: startPosition, atEnd: false, status: state.statuses.get(streamId) || null };
      done = false;
      continue;
    }
    let read;
    try {
      read = await deps.readStream(streamId, startPosition, { limit: recordsPerStep });
    } catch (error) {
      // One unreadable stream does not hold back the others.
      readFailure ||= { error };
      continue;
    }
    const records = [];
    const runs = new Map();
    let latestStatus = null;
    // Listings to judge, newest content per key. Reading stops once this step
    // has as many as it will judge; the position then stops there too.
    const candidates = new Map();
    let position = startPosition;
    let stoppedEarly = false;
    for (const record of read.records) {
      if (record.type === 'status') {
        if (record.code === 'run-started' && typeof record.runId === 'string') {
          runs.set(record.runId, continuedBoardRun(runs.get(record.runId) || state.runs.get(runKey(streamId, record.runId)), record.run));
          records.push({ t: 'run', streamId, runId: record.runId, run: runs.get(record.runId) });
        }
        const { next: _next, run: _run, ...status } = record;
        latestStatus = status;
        position = record.next;
        continue;
      }
      const key = typeof record.key === 'string' ? record.key : null;
      const job = record.job && typeof record.job === 'object' ? record.job : null;
      if (!key || !job) { position = record.next; continue; }
      counts.read += 1;
      const mark = boardListingMark(job);
      const known = taken.get(key) || state.rows.get(key);
      const decidedForGood = known?.state === 'dropped' && ['seen', 'applied', 'deleted'].includes(known.reason);
      // A copy without its text never replaces one the Board has read: a
      // throttled re-read would otherwise take a scored job back to waiting.
      const saysLess = !!known?.job && listingHasText(known.job) && !listingHasText(job);
      if (saysLess || (!taken.has(key) && (known?.mark === mark || decidedForGood))) {
        counts.unchanged += 1;
        position = record.next;
        continue;
      }
      const elsewhere = taken.get(key);
      if (elsewhere && elsewhere.streamId !== streamId) {
        if (elsewhere.mark === mark) { counts.unchanged += 1; position = record.next; continue; }
        // Another search's copy says something else: left for the next step.
        stoppedEarly = true;
        break;
      }
      if (!candidates.has(key) && candidates.size >= budget) { stoppedEarly = true; break; }
      const entry = { key, job, mark, streamId, runId: typeof record.runId === 'string' ? record.runId : null, wasShown: state.rows.get(key)?.state === 'scored' };
      candidates.set(key, entry);
      taken.set(key, entry);
      position = record.next;
    }
    budget -= candidates.size;
    // A Board reading a backlog is hours behind, but what it says about the
    // search must be what the search is doing now.
    const newest = deps.readLatestStatus ? await Promise.resolve().then(() => deps.readLatestStatus(streamId)).catch(() => null) : null;
    if (newest && !(Number(latestStatus?.at) > Number(newest.at))
      && JSON.stringify(newest) !== JSON.stringify(state.statuses.get(streamId))) latestStatus = newest;
    else if (newest && Number(latestStatus?.at) < Number(newest.at)) latestStatus = null;

    // Judging can take minutes, so what the search is doing is saved first. No
    // position moves here: an interruption reads these records again.
    if (candidates.size > 0 && (records.length > 0 || latestStatus)) {
      await deps.save([...records, ...(latestStatus ? [{ t: 'status', streamId, status: latestStatus }] : [])]);
      records.length = 0;
    }
    for (const [runId, run] of runs) newRuns.set(runKey(streamId, runId), run);
    reads.push({ streamId, startPosition, position, records, latestStatus, hasCandidates: candidates.size > 0, atEnd: !stoppedEarly && read.atEnd === true });
  }

  await judgeInBatches({
    entries: [...taken.values()], listingsPerBatch, batchesAtOnce, save: deps.save, counts, isDeleted, careerSnapshotId, deps,
    runFor: (runId, streamId) => newRuns.get(runKey(streamId, runId)) || state.runs.get(runKey(streamId, runId)) || {},
    seenLoader: () => (seen ||= deps.loadSeen()),
  });

  for (const { streamId, startPosition, position, records, latestStatus, hasCandidates, atEnd } of reads) {
    if (latestStatus && !hasCandidates) records.push({ t: 'status', streamId, status: latestStatus });
    const moved = JSON.stringify(position) !== JSON.stringify(startPosition);
    // The position goes last, once every batch is saved: never ahead of the rows it covers.
    if (moved) records.push({ t: 'pos', streamId, position });
    if (records.length > 0) await deps.save(records);
    if (!atEnd) done = false;
    streams[streamId] = { position, atEnd, status: latestStatus || state.statuses.get(streamId) || null };
  }
  if (readFailure) throw readFailure.error;
  return { counts, streams, done };
}

/**
 * Judge a set of listings and return the row records to save. Shared by the
 * stream intake above and by re-evaluation of listings the Board already holds.
 * Each entry: { key, job, mark, runId, wasShown }.
 */
async function judgeListings({ entries, streamId, counts, isDeleted, careerSnapshotId, deps, runFor, seenLoader }) {
  const pending = entries.map(entry => ({ ...entry, state: null, reason: null }));
  const decide = (entry, nextState, reason = null) => {
    entry.state = nextState;
    entry.reason = reason;
    const bucket = reason && nextState === 'dropped' ? reason : nextState;
    counts[bucket] = (counts[bucket] || 0) + 1;
  };
  const undecided = () => pending.filter(entry => entry.state == null);

  for (const entry of undecided()) {
    // A listing already on this Board may be the copy the user kept; the
    // Board's own build, which sees its cards, decides about those.
    if (isDeleted({ ...entry.job, listingStreamKey: entry.key }, { copies: !entry.wasShown })) decide(entry, 'dropped', 'deleted');
  }
  // A listing already on this Board is being updated, not seen for the first
  // time: the record of having shown it must not remove it.
  const fresh = undecided().filter(entry => !entry.wasShown);
  if (fresh.length > 0) {
    const seen = await seenLoader();
    const result = seen.dropSeen(fresh.map(entry => entry.job));
    const seenSet = new Set(result.seen || []);
    const appliedSet = new Set(result.applied || []);
    for (const entry of fresh) {
      if (appliedSet.has(entry.job)) decide(entry, 'dropped', 'applied');
      else if (seenSet.has(entry.job)) decide(entry, 'dropped', 'seen');
    }
  }
  for (const entry of undecided()) {
    if (!deps.hasDescription(entry.job)) decide(entry, 'waiting');
  }
  {
    const rest = undecided();
    const kept = new Set(deps.filterLanguage(rest.map(entry => entry.job)));
    for (const entry of rest) if (!kept.has(entry.job)) decide(entry, 'dropped', 'language');
  }
  // Judge each listing by the search run that found it.
  const byRun = new Map();
  for (const entry of undecided()) {
    const id = entry.runId || '';
    if (!byRun.has(id)) byRun.set(id, []);
    byRun.get(id).push(entry);
  }
  for (const [runId, group] of byRun) {
    const run = runFor(runId, group[0].streamId || streamId);
    const judged = await deps.evaluate({ jobs: group.map(entry => entry.job), run, streamId: group[0].streamId || streamId });
    // Rows come back as new objects; each names the position it was sent at.
    const acceptedAt = new Map((judged.accepted || []).map(item => [item.index, item.job]));
    const filteredAt = new Map((judged.filtered || []).map(item => [item.index, item.job]));
    const wrongRole = new Set(judged.wrongRole || []);
    const toScore = [];
    const career = careerSnapshotId || (typeof run.careerSnapshotId === 'string' ? run.careerSnapshotId : null);
    group.forEach((entry, index) => {
      if (acceptedAt.has(index)) {
        const judgedJob = acceptedAt.get(index);
        // Only its preferences were judged again: a score on the same career data stands.
        if (entry.keepScore && career && entry.keepScore.careerSnapshotId === career && entry.keepScore.matchScore != null && Number.isFinite(Number(entry.keepScore.matchScore))) {
          entry.job = { ...entry.keepScore, preferenceAssessment: judgedJob.preferenceAssessment, ...(judgedJob.roleScreen ? { roleScreen: judgedJob.roleScreen } : {}) };
          decide(entry, 'scored');
          return;
        }
        entry.job = judgedJob;
        toScore.push(entry);
      }
      else if (filteredAt.has(index)) { entry.job = filteredAt.get(index); decide(entry, 'filtered'); }
      else if (wrongRole.has(index)) decide(entry, 'dropped', 'role');
      // No verdict came back for this listing. Dropping it would lose a job
      // nobody judged, so it is kept and judged again later.
      else decide(entry, 'unscored', 'not-judged');
    });
    if (toScore.length === 0) continue;
    if (!career) { for (const entry of toScore) decide(entry, 'unscored', 'no-career'); continue; }
    const scored = await deps.score({ jobs: toScore.map(entry => entry.job), careerSnapshotId: career });
    toScore.forEach((entry, index) => {
      const row = scored?.[index];
      if (row && typeof row === 'object' && row.unscored !== true && Number.isFinite(Number(row.matchScore))) {
        entry.job = row;
        decide(entry, 'scored');
      } else {
        decide(entry, 'unscored', 'scoring-failed');
      }
    });
  }
  // A card already on the Board is not taken away by a second look that came to no answer.
  for (const entry of pending) {
    if (!entry.keepScore || !['unscored', 'waiting'].includes(entry.state)) continue;
    counts[entry.state] -= 1;
    entry.reason = null;
    entry.job = entry.keepScore;
    decide(entry, 'scored');
  }
  return pending.map(entry => ({
    t: 'row', key: entry.key, streamId: entry.streamId || streamId, runId: entry.runId, state: entry.state,
    ...(entry.reason ? { reason: entry.reason } : {}), mark: entry.mark,
    ...(boardRunPlanKey(runFor(entry.runId || '', entry.streamId || streamId)) ? { planKey: boardRunPlanKey(runFor(entry.runId || '', entry.streamId || streamId)) } : {}),
    ...(entry.state !== 'dropped' ? { job: entry.job } : {}),
  }));
}

/** Names the preference plan a run's listings are judged by; null without one. */
export function boardRunPlanKey(run) {
  const plan = run?.jobPreferencePlan;
  return plan && typeof plan === 'object' ? crypto.createHash('sha1').update(JSON.stringify(plan)).digest('hex').slice(0, 16) : null;
}

/**
 * A listing whose run has a plan but which was judged by other criteria: while a
 * resumed run's plan was missing, each step interpreted the preferences anew, so
 * listings were kept or ruled out by requirements the person never approved. A
 * row judged since carries its plan's key and is never picked again.
 */
export function boardRowJudgedByOtherPlan(row, run) {
  if (!['scored', 'filtered'].includes(row?.state) || !row.runId || row.planKey) return false;
  const plan = run?.jobPreferencePlan;
  const matches = row.job?.preferenceAssessment?.matches;
  if (!plan || !Array.isArray(matches) || matches.length === 0) return false;
  const known = new Set([...(plan.softPreferences || []), ...(plan.strictRequirements || [])].map(item => item?.criterion));
  for (const direction of [...(plan.direction?.roleDirections || []), ...(plan.direction?.avoidDirections || [])]) known.add(direction);
  return matches.some(match => !known.has(match?.criterion));
}

/**
 * Judge again listings the Board already holds: ones that could not be scored
 * (no career data then, or scoring failed), or every kept listing after the
 * Board's career data or preferences changed. `select(row)` picks them. Takes
 * a limited number per step; returns how many are left.
 */
export async function runBoardReevaluationStep({ state, select, deletedKeys = [], careerSnapshotId = null, keepScores = false, deps,
  listingsPerStep = BOARD_INTAKE_LISTINGS_PER_STEP, listingsPerBatch = BOARD_INTAKE_LISTINGS_PER_BATCH,
  batchesAtOnce = BOARD_INTAKE_BATCHES_AT_ONCE }) {
  const counts = emptyCounts();
  // Longest-waiting first, so listings that keep failing cannot hold back the rest.
  const chosen = [...state.rows.values()].filter(row => row.job && select(row, state.runs.get(runKey(row.streamId || '', row.runId)) || {}))
    .sort((a, b) => a.at - b.at);
  const batch = chosen.slice(0, Math.max(1, Math.floor(listingsPerStep)));
  if (batch.length === 0) return { counts, remaining: 0, done: true };
  let seen = null;
  await judgeInBatches({
    entries: batch.map(row => ({ key: row.key, job: stripJudgement(row.job), mark: row.mark, runId: row.runId, streamId: row.streamId || '', wasShown: row.state === 'scored',
      ...(keepScores && row.state === 'scored' ? { keepScore: row.job } : {}) })),
    listingsPerBatch, batchesAtOnce, save: deps.save, counts, isDeleted: createBoardDeletedMatcher(deletedKeys), careerSnapshotId, deps,
    runFor: (runId, streamId) => state.runs.get(runKey(streamId, runId)) || {},
    seenLoader: () => (seen ||= deps.loadSeen()),
  });
  counts.read = batch.length;
  return { counts, remaining: chosen.length - batch.length, done: chosen.length === batch.length };
}

// A listing judged again starts from what the search sent: an earlier
// preference verdict must not be read as the new one.
function stripJudgement(job) {
  if (!job || typeof job !== 'object') return job;
  const { preferenceAssessment: _preference, ...rest } = job;
  return rest;
}
