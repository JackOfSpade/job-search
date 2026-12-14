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
 *   5. judged against the preferences of the search run that found it: wrong
 *      role → dropped; then screened against the career data (below the screen's
 *      cutoff → a hidden `screenOnly` score, never preference-checked); then
 *      ruled out → filtered;
 *   6. scored against the career data.
 *
 * A record from a Job Search Coordinator names its members (`members`), each judged by its own Search Preferences.
 * Steps 1-4 are shared; steps 5-6 run once per member, grouped so
 * members with the same titles, plan and career data are judged once, and each
 * distinct career snapshot scores a listing once. The row keeps every member's
 * verdict and takes the most useful state among them.
 *
 * Every outside effect comes in through `deps`, so this file has no Electron or
 * AI imports and is tested with plain functions.
 */
import crypto from 'node:crypto';
import { APPLIED_CHECK_FIELD } from '../../../../../shared/src/utils/applicationBundleIdentity.js';
import { createBoardDeletedMatcher } from '../../../../../shared/src/utils/jobListingIdentity.js';
import { listingHasText } from '../../../../../shared/src/utils/listingContent.js';
import {
  boardJobBodyOf, boardJobBodyTrimmed, boardJobStubbed, boardListingMark, boardCanonicalText, boardTextCutOf, boardTextHead, boardTrimmedJobMark, boardRowRecord, boardRowShown as boardRowIsShown, boardSameBody, boardStubJob, boardTrimmedJob, boardCriterionKnown, boardSlimAssessmentOf,
  continuedBoardRun, derivedBoardRowState, rowVerdicts, boardRowScreenExempt,
} from './boardListingStore.js';

// Which scored listings are cards (best score at least 70); kept with the record so the summary can count them.
export { boardRowBestScore, boardRowShown } from './boardListingStore.js';

/** Listings judged together: about one scoring batch. */
export const BOARD_INTAKE_LISTINGS_PER_BATCH = 20;
/** Batches judged at once. One fewer than the app's Claude task limit, so other work is not held up by a backlog. */
export const BOARD_INTAKE_BATCHES_AT_ONCE = 3;
/** Listings taken per step: several rounds of batches, so a slow batch rarely leaves the others idle. */
export const BOARD_INTAKE_LISTINGS_PER_STEP = 120;
/** Stream records read per step (status lines and unchanged re-reads cost nothing). */
export const BOARD_INTAKE_RECORDS_PER_STEP = 400;
/** What a row line adds beside its job (key, state, mark, verdicts), for the live-size estimate while reading. */
const BOARD_ROW_LINE_OVERHEAD = 400;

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
        const rows = await judgeListings({ ...shared, entries: batch, streamId: batch[0].streamId, save });
        const alreadySaved = new Set(rows.saved || []);
        const rest = alreadySaved.size > 0 ? rows.filter(row => !alreadySaved.has(row)) : rows;
        if (rest.length > 0 || alreadySaved.size === 0) await save(rest);
        if (shared.insights) noteJudgedRows(shared.insights, batch, rows);
        // Remembered only once the batch's rows are saved: a step cut off before that judges the listing again.
        if (rows.judged?.length > 0 && shared.deps?.recordJudged) await Promise.resolve().then(() => shared.deps.recordJudged(rows.judged)).catch(() => {});
      } catch (error) {
        failure ||= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, Math.floor(batchesAtOnce)), batches.length) }, worker));
  if (failure) throw failure.error;
}

/**
 * What a step's judged rows say beyond the counts (for the bug report; ids and
 * counts only, never criterion wording): which strict preferences ruled
 * listings out, and how many cards already on screen were judged again and how
 * many of those are no longer cards.
 */
export function emptyBoardIntakeInsights() {
  return { filteredByRule: {}, filteredNoRule: 0, shownRejudged: 0, shownRejudgedLost: 0 };
}

// Preference ids are chosen by the plan's AI and may spell out the rule (e.g.
// "no_defense_companies"), so a report keeps only the plain numbered form
// (strict-11, soft-2); any other id becomes a short opaque digest. Categories are
// the plan's fixed list, anything else 'other'.
const BOARD_REPORT_RULE_CATEGORIES = new Set(['role', 'company', 'perk', 'location', 'employment', 'compensation', 'other']);
export const BOARD_REPORT_RULE_ID = /^(?:(?:strict|soft)-\d{1,3}(?:-\d{1,3})?|rule-[a-f0-9]{8})$/u;
export function boardReportRuleId(id) {
  return /^(?:strict|soft)-\d{1,3}(?:-\d{1,3})?$/u.test(id) ? id : `rule-${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 8)}`;
}
export const boardReportRuleCategory = category => (BOARD_REPORT_RULE_CATEGORIES.has(category) ? category : 'other');

/** The strict preferences a filtered job failed: [{ id, category }] (report-safe ids), each id once. */
export function boardFailedStrictPreferences(job) {
  const matches = Array.isArray(job?.preferenceAssessment?.matches) ? job.preferenceAssessment.matches : [];
  const out = new Map();
  for (const match of matches) {
    if (!match || match.strict !== true || match.outcome !== 'conflicts') continue;
    const raw = typeof match.preferenceId === 'string' ? match.preferenceId.trim() : '';
    if (!raw) continue;
    const id = boardReportRuleId(raw);
    if (out.has(id)) continue;
    out.set(id, { id, category: boardReportRuleCategory(match.category) });
  }
  return [...out.values()];
}

function noteJudgedRows(insights, entries, rows) {
  const byKey = new Map(entries.map(entry => [entry.key, entry]));
  for (const row of rows) {
    if (row?.state === 'filtered') {
      const failed = boardFailedStrictPreferences(row.job);
      if (failed.length === 0) insights.filteredNoRule += 1;
      for (const { id, category } of failed) {
        const slot = insights.filteredByRule[id] ||= { category, count: 0 };
        slot.count += 1;
      }
    }
    if (byKey.get(row?.key)?.wasCard) {
      insights.shownRejudged += 1;
      if (!boardRowIsShown(row)) insights.shownRejudgedLost += 1;
    }
  }
}

/** Adds `more` into `into` (both from emptyBoardIntakeInsights). */
export function mergeBoardIntakeInsights(into, more) {
  if (!into || !more) return into;
  for (const [id, { category, count }] of Object.entries(more.filteredByRule || {})) {
    const slot = into.filteredByRule[id] ||= { category, count: 0 };
    slot.count += count;
  }
  into.filteredNoRule += more.filteredNoRule || 0;
  into.shownRejudged += more.shownRejudged || 0;
  into.shownRejudgedLost += more.shownRejudgedLost || 0;
  return into;
}

// A card the Board put on screen (a scored row at or above 70 that the Board acknowledged) before this step.
const boardRowWasCard = row => boardRowIsShown(row) && !!row?.boardCommittedAt;
// A score from a full scoring call; the intake screen's own is not one.
const realScore = score => !!score && !score.screenOnly && score.matchScore != null && Number.isFinite(Number(score.matchScore));

// The screen of one `evaluate` call: `keys[index]` names a listing so its
// answer is shared through `memo`; null leaves it unscreened.
function fitScreen({ deps, jobs, careerSnapshotId, keys, memo }) {
  return async (indexes) => {
    if (!careerSnapshotId || !deps.screen) return new Map();
    const ask = indexes.filter(index => keys[index] != null && !memo.has(keys[index]));
    if (ask.length > 0) {
      const rows = await deps.screen({ jobs: ask.map(index => jobs[index]), careerSnapshotId });
      ask.forEach((index, at) => memo.set(keys[index], rows?.[at] ? scoreFields(jobs[index], rows[at]) : null));
    }
    return new Map(indexes.filter(index => keys[index] != null && memo.get(keys[index]))
      .map(index => [index, { ...jobs[index], ...memo.get(keys[index]) }]));
  };
}

function emptyCounts() {
  return { read: 0, unchanged: 0, scored: 0, screened: 0, filtered: 0, waiting: 0, unscored: 0, seen: 0, applied: 0, deleted: 0, language: 0, role: 0, settings: 0, withdrawn: 0, truncated: 0 };
}

const normalizedText = value => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');
// A cut copy often ends mid-word with an ellipsis or a dangling punctuation mark.
const withoutCutMark = value => value.replace(/(?:\s|\.|…|,|;|:|!|\?|-|–|—)+$/u, '');

/**
 * True when `incoming` is a cut copy of the listing `held` already carries: the
 * same role (title, company and, when given, location) with no closure or
 * official-posting change, whose every text field (description, snippet),
 * whitespace-normalized and without a trailing ellipsis or punctuation, is
 * non-empty only as a prefix of one of the held text fields, and whose longest
 * text is at most half as long as the held one's. A list-page teaser (2026-12-08:
 * Dice's 500-character list summary of a listing whose detail page gave the
 * Board 3.7k-6.4k characters) changes the mark but says nothing new; judging it
 * would score a cut description and take a card below 70. Any other change of
 * text (not a prefix) is a real change and is judged as before.
 *
 * Salary, employment type and links are not compared: a list page gives them
 * in its own, often poorer, form (Dice: "65" beside the detail page's
 * "$65/hr"). A real change of those alone, arriving in a cut copy, is judged
 * once a full copy brings it (its mark then differs from the held one).
 *
 * A held job without its text in memory (trimmed or a stub: BigQuery holds the
 * text, boardBodyTrim.js) is never matched here, so its copy is judged as
 * before: the text is not downloaded per record on the hot path, and its
 * stored length alone cannot tell a cut copy from a shorter real change.
 */
export function boardTruncatedListingCopy(incoming, held, textCut = null) {
  if (!incoming || !held || typeof incoming !== 'object' || typeof held !== 'object') return false;
  const trimmed = boardJobBodyTrimmed(held);
  if (trimmed && !(textCut && Number.isFinite(textCut.chars) && typeof textCut.head === 'string')) return false;
  for (const field of ['title', 'company']) if (normalizedText(incoming[field]) !== normalizedText(held[field])) return false;
  const location = normalizedText(incoming.location);
  if (location && location !== normalizedText(held.location)) return false;
  const incomingHash = normalizedText(incoming.officialPosting?.contentHash);
  if (incomingHash && incomingHash !== normalizedText(held.officialPosting?.contentHash)) return false;
  if (!!incoming.boardClosed !== !!held.boardClosed) return false;
  // Only a closed verdict matters: pending, open, unknown, needs-ai and none are the same.
  if ((incoming.listingLiveness?.verdict === 'closed') !== (held.listingLiveness?.verdict === 'closed')) return false;
  const incomingTexts = [boardCanonicalText(incoming.description), boardCanonicalText(incoming.snippet)].filter(Boolean);
  if (incomingTexts.length === 0) return false;
  if (trimmed) {
    // The held text is in BigQuery: its signature (length and head hash) stands for it.
    if (incomingTexts.some(text => text.length < 300)) return false;
    const longest = incomingTexts.reduce((a, b) => (b.length > a.length ? b : a));
    return longest.length * 2 <= textCut.chars && boardTextHead(longest) === textCut.head;
  }
  const heldTexts = [boardCanonicalText(held.description), boardCanonicalText(held.snippet)].filter(Boolean);
  if (heldTexts.length === 0) return false;
  for (const text of incomingTexts) {
    const cut = withoutCutMark(text);
    if (!cut || !heldTexts.some(heldText => heldText.startsWith(cut))) return false;
  }
  // At most half the held text: a list teaser is a small slice of the posting
  // (Dice: 500 of 3.7k-6.4k characters), while an employer who edits the
  // posting by dropping its closing section (a cut that is also a prefix) is a
  // real change and is judged again.
  return Math.max(...incomingTexts.map(text => text.length)) * 2 <= Math.max(...heldTexts.map(text => text.length));
}

// The connected-member set of a Coordinator stream is kept as a pseudo position
// beside the stream's own, so the store needs no record type of its own.
const membersMarkKey = streamId => `${streamId}\nmembers`;
function connectedMembersMark(connected) {
  let hash = 5381;
  for (const ch of [...connected].sort().join('\n')) hash = ((hash * 33) ^ ch.charCodeAt(0)) >>> 0;
  return hash % 2147483647;
}

/**
 * @param {object}   args
 * @param {string[]} args.streamIds       the streams this Board reads (its connected Job Searches)
 * @param {string[]} [args.connectedMembers] the members this Board is connected to; a Coordinator record is judged only for these. Null judges every member a record names.
 * @param {object}   args.state           the Board's current record (loadBoardListingState)
 * @param {string[]} [args.deletedKeys]   listing keys the user deleted from this Board
 * @param {string}   [args.careerSnapshotId] the Board's own career data, when it has some; otherwise each
 *                                         listing is scored on the career data of the search that found it
 * @param {object}   args.deps
 * @param {function} args.deps.readStream        (streamId, position, { limit }) → { records, position, atEnd }
 * @param {function} args.deps.loadSeen          () → { dropSeen(jobs, streamId) → { kept, seen, applied } }  one load per step
 * @param {function} args.deps.hasDescription    (job) → boolean
 * @param {function} args.deps.filterLanguage    (jobs) → jobs kept (may be a promise)
 * @param {function} args.deps.evaluate          ({ jobs, run, streamId, screen }) → { accepted, filtered, wrongRole, screened }  wrongRole lists indexes; a row in none was not judged and is kept.
 *                                               `screen(indexes)` → Map(index → screened row), called after the role check: those are not preference-checked
 * @param {function} [args.deps.screen]          ({ jobs, careerSnapshotId }) → a screened row or null per job, same order
 * @param {function} args.deps.score             ({ jobs, careerSnapshotId }) → scored rows, same order (a row may come back unscored)
 * @param {function} [args.deps.readLatestStatus] (streamId) → the newest status in the stream, which a Board with a backlog has not reached yet
 * @param {function} args.deps.save              (records) → saves them durably, in order
 * @param {number}   [args.liveBytesLimit]       the Board's live size this step may read up to (boardLiveCap.js); 0 reads
 *                                         nothing. At the limit reading stops as at the record budget: the position
 *                                         stays before the listings not taken, which wait in the stream. Null: no limit.
 * @returns {{ counts, streams: { [streamId]: { position, atEnd, status } }, done: boolean, full?: { liveBytes, limit } }}
 */
export async function runBoardIntakeStep({ streamIds, connectedMembers = null, coordinatorMembers = null, state, deletedKeys = [], careerSnapshotId = null, deps,
  listingsPerStep = BOARD_INTAKE_LISTINGS_PER_STEP, listingsPerBatch = BOARD_INTAKE_LISTINGS_PER_BATCH,
  batchesAtOnce = BOARD_INTAKE_BATCHES_AT_ONCE, recordsPerStep = BOARD_INTAKE_RECORDS_PER_STEP, liveBytesLimit = null }) {
  const counts = emptyCounts();
  const insights = emptyBoardIntakeInsights();
  const limit = Number.isFinite(liveBytesLimit) ? Math.max(0, liveBytesLimit) : null;
  // What the listings taken so far will add once saved (their job's length, about a row line each).
  let pendingBytes = 0;
  let full = false;
  const atLimit = (adding = 0) => limit !== null && (Number(state.liveBytes) || 0) + pendingBytes + adding >= limit;
  const streams = {};
  const isDeleted = createBoardDeletedMatcher(deletedKeys);
  const connected = connectedMembers ? new Set([...connectedMembers].filter(id => typeof id === 'string' && id)) : null;
  // Rows a member-outcomes record changed in this step, newest first for a key.
  const outcomeRows = new Map();
  const ids = [...new Set((Array.isArray(streamIds) ? streamIds : []).filter(id => typeof id === 'string' && id))];
  let seen = null;
  let done = true;
  let budget = Math.max(1, Math.floor(listingsPerStep));
  // Listings taken from any stream in this step, so two searches that found the
  // same one never have it judged twice at the same time.
  const taken = new Map();
  // What a candidate added to the pending bytes, and the full jobs found settled in this step.
  const candidateBytes = new Map();
  const settledFull = new Map();
  const reads = [];
  const newRuns = new Map();
  let readFailure = null;

  for (const streamId of ids) {
    // A Coordinator stream was read with the members this Board was connected
    // to then; connecting another member sends its earlier listings through again
    // (settled rows are skipped cheaply, only the new member's are judged).
    const membersKey = connected && !connected.has(streamId) ? membersMarkKey(streamId) : null;
    // Only this Coordinator's own connected members count: connecting an
    // unrelated search must not send its stream back to the start.
    const ownMembers = Array.isArray(coordinatorMembers?.[streamId]) ? new Set(coordinatorMembers[streamId]) : null;
    const membersMark = membersKey ? connectedMembersMark(ownMembers ? new Set([...connected].filter(id => ownMembers.has(id))) : connected) : null;
    const membersChanged = !!membersKey && state.positions.get(membersKey)?.offset !== membersMark;
    const startPosition = membersChanged ? null : (state.positions.get(streamId) || null);
    if (budget <= 0 || atLimit()) {
      // The Board is full: nothing is read, so the position (and every listing after it) waits.
      if (budget > 0) full = true;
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
      if (record.type === 'withdraw') {
        // A listing judged in this same step is settled first; the withdrawal is read next step.
        if (key && taken.has(key)) { stoppedEarly = true; break; }
        const updated = key ? applyWithdraw({ row: outcomeRows.get(key) || state.rows.get(key), streamId }) : null;
        if (updated) { outcomeRows.set(key, updated.working); records.push(updated.record); counts.withdrawn += 1; }
        position = record.next;
        continue;
      }
      if (record.type === 'member-outcomes') {
        if (key && taken.has(key)) { stoppedEarly = true; break; }
        const updated = key ? applyMemberOutcomes({ row: outcomeRows.get(key) || state.rows.get(key), outcomes: recordMemberOutcomes(record), connected, runId: record.runId }) : null;
        if (updated) { outcomeRows.set(key, updated.working); records.push(updated.record); }
        position = record.next;
        continue;
      }
      const job = record.job && typeof record.job === 'object' ? record.job : null;
      if (!key || !job) { position = record.next; continue; }
      counts.read += 1;
      const mark = boardListingMark(job);
      const marks = equivalentMarks(job, mark);
      const known = taken.get(key) || state.rows.get(key);
      const namedOutcomes = recordRunMemberOutcomes(record, runs.get(record.runId) || state.runs.get(runKey(streamId, record.runId)));
      const memberOutcomes = namedOutcomes && connected ? connectedOutcomes(namedOutcomes, connected) : namedOutcomes;
      // A Coordinator record that names no member this Board is connected to is not its listing.
      if (namedOutcomes && Object.keys(memberOutcomes).length === 0) { counts.unchanged += 1; position = record.next; continue; }
      // A Coordinator record is unchanged only when every member it names has
      // already judged this content; the others are judged now.
      const storedVerdicts = memberOutcomes && !taken.has(key) ? rowVerdicts(state.rows.get(key)) : null;
      const pendingMembers = storedVerdicts
        ? Object.keys(memberOutcomes).filter(memberId => !verdictSettled(storedVerdicts[memberId], marks, record.runId))
        : (memberOutcomes ? Object.keys(memberOutcomes) : null);
      const decidedForGood = !memberOutcomes && known?.state === 'dropped' && ['seen', 'applied', 'deleted'].includes(known.reason);
      // A copy without its text never replaces one the Board has read: a
      // throttled re-read would otherwise take a scored job back to waiting.
      // A row whose text BigQuery holds instead (boardBodyTrim.js) has read it.
      const saysLess = !!known?.job && (listingHasText(known.job) || boardJobBodyTrimmed(known.job)) && !listingHasText(job);
      const settled = memberOutcomes ? pendingMembers.length === 0 : (marks.has(known?.mark) || decidedForGood);
      if (saysLess || (!taken.has(key) && settled)) {
        if (settled && !saysLess && !taken.has(key) && listingHasText(job)) settledFull.set(key, job);
        counts.unchanged += 1;
        position = record.next;
        continue;
      }
      // A record of this step made the key a candidate, and this newer one says what the
      // stored row already settled: the newest content equals what was judged, so the
      // candidate is not judged at all.
      const candidate = candidates.get(key);
      const storedRow = state.rows.get(key);
      if (candidate && taken.get(key) === candidate && storedRow) {
        const storedSettled = memberOutcomes
          ? Object.keys(memberOutcomes).every(memberId => verdictSettled(rowVerdicts(storedRow)[memberId], marks, record.runId))
          : marks.has(storedRow.mark);
        const pendingState = state => state === 'waiting' || state === 'unscored';
        const storedMemberVerdicts = memberOutcomes ? rowVerdicts(storedRow) : null;
        const coversCandidate = candidate.streamId === streamId
          && !pendingState(storedRow.state)
          && (!memberOutcomes || (Array.isArray(candidate.members)
            && candidate.members.every(memberId => Object.prototype.hasOwnProperty.call(memberOutcomes, memberId)
              && verdictSettled(storedMemberVerdicts[memberId], marks, record.runId)
              && !pendingState(storedMemberVerdicts[memberId]?.state))));
        if (storedSettled && coversCandidate && !!candidate.members === !!memberOutcomes) {
          candidates.delete(key);
          taken.delete(key);
          pendingBytes -= candidateBytes.get(key) || 0;
          candidateBytes.delete(key);
          if (listingHasText(job)) settledFull.set(key, job);
          counts.unchanged += 2;
          position = record.next;
          continue;
        }
      }
      // A cut copy of the text the Board already holds (taken in this step or
      // stored) keeps the fuller row as it is: its job, verdicts and scores, so
      // the full copy read again later is unchanged too. A Coordinator record
      // is kept only when every member it names was judged on the held text.
      const heldJob = known?.job && boardJobBodyTrimmed(known.job) && !known.textCut && settledFull.has(key) ? settledFull.get(key) : known?.job;
      const heldKnown = heldJob && known.mark !== mark && boardTruncatedListingCopy(job, heldJob, known.textCut);
      const fullerCovers = heldKnown && (!memberOutcomes ? !known.memberOrder
        : taken.has(key) ? Array.isArray(known.memberOrder) && Object.keys(memberOutcomes).every(memberId => known.memberOrder.includes(memberId))
          : Object.keys(memberOutcomes).every(memberId => verdictSettled(storedVerdicts?.[memberId], known.mark, record.runId)));
      if (fullerCovers) {
        counts.unchanged += 1;
        counts.truncated += 1;
        position = record.next;
        continue;
      }
      const elsewhere = taken.get(key);
      if (elsewhere && elsewhere.streamId !== streamId) {
        if (elsewhere.mark === mark) { counts.unchanged += 1; position = record.next; continue; }
        // Another search's copy says something else: left for the next step.
        // A record left for the next step is read then, so it is not counted
        // now: the step would otherwise say it judged one more than it did.
        counts.read -= 1;
        stoppedEarly = true;
        break;
      }
      if (!candidates.has(key) && candidates.size >= budget) { counts.read -= 1; stoppedEarly = true; break; }
      const adding = candidates.has(key) || limit === null ? 0 : JSON.stringify(job).length + BOARD_ROW_LINE_OVERHEAD;
      if (adding > 0 && atLimit(adding)) { counts.read -= 1; full = true; stoppedEarly = true; break; }
      pendingBytes += adding;
      if (!candidates.has(key)) candidateBytes.set(key, adding);
      const stored = state.rows.get(key);
      const entry = {
        key, job, mark, streamId, priorTextCut: stored?.textCut || null, sourcePosition: record.next, runId: typeof record.runId === 'string' ? record.runId : null, wasShown: stored?.state === 'scored', wasCard: boardRowWasCard(stored), screenExempt: boardRowScreenExempt(stored),
        ...(memberOutcomes ? {
          // A row the Board already holds is updated, not seen for the first time: only what was shown can hide it.
          heldRow: !!stored,
          members: pendingMembers,
          connected,
          memberOrder: Object.keys(memberOutcomes),
          memberOutcomes,
          priorVerdicts: stored?.verdicts || null,
          priorScores: stored?.scores || null,
        } : {}),
      };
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
    reads.push({ streamId, startPosition, membersKey, membersMark, membersChanged, position, records, latestStatus, hasCandidates: candidates.size > 0, atEnd: !stoppedEarly && read.atEnd === true });
  }

  // A held stub whose verdicts and scores were slimmed (bodyTrim.rowDetail) gets
  // them back in full, in one batched fetch, before anything is judged: a kept
  // score must reach the card whole. When the fetch fails or comes back
  // incomplete the step stops here, with nothing judged and no position saved,
  // so the next step reads the same records again.
  const slimEntries = [...taken.values()].filter(entry => Array.isArray(entry.members) && state.rows.get(entry.key)?.job?.bodyTrim?.rowDetail);
  if (slimEntries.length > 0) {
    let fetched = null;
    let failure = null;
    try {
      if (typeof deps.restoreBodies !== 'function') throw new Error('restoreBodies is not available');
      // Only the prior verdicts and scores are needed here: the Board step gives them; a nested stub's text is not fetched.
      fetched = await deps.restoreBodies(slimEntries.map(entry => state.rows.get(entry.key)), { detailsOnly: true });
    } catch (error) {
      failure = error;
    }
    const detailOf = key => (fetched?.details instanceof Map ? fetched.details.get(key) : null);
    const missing = failure ? slimEntries : slimEntries.filter(entry => !detailOf(entry.key));
    if (missing.length > 0) {
      throw Object.assign(new Error(`Listing ${missing[0].key} keeps slimmed verdicts and scores that were not fetched back from BigQuery${failure?.message ? `: ${failure.message}` : ''}.`), { code: 'BODY_RESTORE_PENDING' });
    }
    for (const entry of slimEntries) {
      const detail = detailOf(entry.key);
      entry.priorVerdicts = detail.verdicts || null;
      entry.priorScores = detail.scores || null;
    }
  }

  await judgeInBatches({
    entries: [...taken.values()], listingsPerBatch, batchesAtOnce, save: deps.save, counts, insights, isDeleted, careerSnapshotId, deps,
    runFor: (runId, streamId) => newRuns.get(runKey(streamId, runId)) || state.runs.get(runKey(streamId, runId)) || {},
    seenLoader: () => (seen ||= deps.loadSeen()),
  });

  for (const { streamId, startPosition, membersKey, membersMark, membersChanged, position, records, latestStatus, hasCandidates, atEnd } of reads) {
    if (latestStatus && !hasCandidates) records.push({ t: 'status', streamId, status: latestStatus });
    const moved = membersChanged || JSON.stringify(position) !== JSON.stringify(startPosition);
    // The position goes last, once every batch is saved: never ahead of the rows it covers.
    if (moved) records.push({ t: 'pos', streamId, position });
    if (membersChanged) records.push({ t: 'pos', streamId: membersKey, position: { day: '2000-01-01', offset: membersMark } });
    if (records.length > 0) await deps.save(records);
    if (!atEnd) done = false;
    streams[streamId] = { position, atEnd, status: latestStatus || state.statuses.get(streamId) || null };
  }
  if (readFailure) throw readFailure.error;
  return { counts, insights, streams, done, ...(full ? { full: { liveBytes: Number(state.liveBytes) || 0, limit } } : {}) };
}

/**
 * Judge a set of listings and return the row records to save. Shared by the
 * stream intake above and by re-evaluation of listings the Board already holds.
 * Each entry: { key, job, mark, runId, wasShown }.
 */
async function judgeListings(args) {
  // Nothing is judged on a job whose text was trimmed: it is fetched back first (runBoardReevaluationStep).
  const trimmed = args.entries.find(entry => boardJobBodyTrimmed(entry.job) || boardJobBodyTrimmed(entry.keepScore));
  if (trimmed) throw Object.assign(new Error(`Listing ${trimmed.key} has no text to judge: it is kept in BigQuery and was not fetched back.`), { code: 'BODY_TRIMMED' });
  const memberEntries = args.entries.filter(entry => Array.isArray(entry.members));
  const legacyEntries = args.entries.filter(entry => !Array.isArray(entry.members));
  const rows = [];
  if (legacyEntries.length > 0) rows.push(...await judgeSingleSearchListings({ ...args, entries: legacyEntries }));
  if (memberEntries.length > 0) {
    const judgedRows = await judgeMemberListings({ ...args, entries: memberEntries });
    rows.push(...judgedRows);
    if (judgedRows.judged?.length > 0) rows.judged = judgedRows.judged;
    if (judgedRows.saved?.length > 0) rows.saved = judgedRows.saved;
  }
  return rows;
}

async function judgeSingleSearchListings({ entries, streamId, counts, isDeleted, careerSnapshotId, deps, runFor, seenLoader }) {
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
    const result = seen.dropSeen(fresh.map(entry => entry.job), streamId);
    const seenSet = new Set(result.seen || []);
    const appliedSet = new Set(result.applied || []);
    for (const entry of fresh) {
      // Later steps replace entry.job with rebuilt copies: keep the stamp dropSeen set.
      if (entry.job?.[APPLIED_CHECK_FIELD]) entry.appliedCheckAt = entry.job[APPLIED_CHECK_FIELD];
      if (appliedSet.has(entry.job)) decide(entry, 'dropped', 'applied');
      else if (seenSet.has(entry.job)) decide(entry, 'dropped', 'seen');
    }
  }
  for (const entry of undecided()) {
    if (!deps.hasDescription(entry.job)) decide(entry, 'waiting');
  }
  {
    const rest = undecided();
    const kept = new Set(await deps.filterLanguage(rest.map(entry => entry.job)));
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
    const career = careerSnapshotId || (typeof run.careerSnapshotId === 'string' ? run.careerSnapshotId : null);
    const jobs = group.map(entry => entry.job);
    const keys = group.map(entry => (entry.screenExempt || (entry.keepScore && entry.keepScore.careerSnapshotId === career && realScore(entry.keepScore)) ? null : entry.key));
    const judged = await deps.evaluate({ jobs, run, streamId: group[0].streamId || streamId, screen: fitScreen({ deps, jobs, careerSnapshotId: career, keys, memo: new Map() }) });
    const screenedAt = new Map((judged.screened || []).map(item => [item.index, item.job]));
    // Rows come back as new objects; each names the position it was sent at.
    const acceptedAt = new Map((judged.accepted || []).map(item => [item.index, item.job]));
    const filteredAt = new Map((judged.filtered || []).map(item => [item.index, item.job]));
    const wrongRole = new Set(judged.wrongRole || []);
    const toScore = [];
    group.forEach((entry, index) => {
      if (screenedAt.has(index)) {
        entry.job = screenedAt.get(index);
        entry.state = 'scored';
        counts.screened += 1;
      } else if (acceptedAt.has(index)) {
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
  return pending.map((entry) => {
    if (entry.appliedCheckAt && entry.job && typeof entry.job === 'object' && !entry.job[APPLIED_CHECK_FIELD]) {
      entry.job = { ...entry.job, [APPLIED_CHECK_FIELD]: entry.appliedCheckAt };
    }
    const planKey = boardRunPlanKey(runFor(entry.runId || '', entry.streamId || streamId));
    return {
      t: 'row', key: entry.key, streamId: entry.streamId || streamId, runId: entry.runId, state: entry.state,
      ...(entry.reason ? { reason: entry.reason } : {}), mark: entry.mark,
      ...(entry.sourcePosition ? { sourcePosition: entry.sourcePosition } : {}),
      ...(planKey ? { planKey } : {}),
      ...(entry.state !== 'dropped' ? { job: entry.job } : {}),
      ...(entry.state !== 'dropped' && rowTextCut(entry.job, entry.priorTextCut) ? { textCut: rowTextCut(entry.job, entry.priorTextCut) } : {}),
    };
  });
}

/** The signature of the full text a row was judged on: from its job in memory, or kept while its job is a stub. */
function rowTextCut(job, prior) {
  if (!job) return null;
  return boardJobBodyTrimmed(job) ? prior || null : null;
}

const MEMBER_DROP_REASONS = new Set(['country', 'window', 'platform', 'cap', 'read']);

/** The members a stream record names, or null for a single Job Search. */
function recordMemberOutcomes(record) {
  const members = record?.members;
  if (!members || typeof members !== 'object' || Array.isArray(members)) return null;
  const entries = Object.entries(members)
    .filter(([memberId, outcome]) => typeof memberId === 'string' && memberId && memberId.length <= 300
      && outcome && typeof outcome === 'object' && !Array.isArray(outcome))
    .slice(0, 64);
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/**
 * The members a Coordinator record covers. The search leaves out a member
 * that had nothing to say about a listing (and the whole field when none had),
 * so with the run's member list every member counts, named or not: an unnamed
 * one is judged by the Board. Without one the record's own list stands.
 */
function recordRunMemberOutcomes(record, run) {
  const named = recordMemberOutcomes(record);
  const memberIds = run?.members && typeof run.members === 'object' && !Array.isArray(run.members) ? Object.keys(run.members) : [];
  if (memberIds.length === 0) return named;
  return Object.fromEntries(memberIds.slice(0, 64).map(memberId => [memberId, named?.[memberId] || {}]));
}

/**
 * A member has judged this content already, or the listing is gone for good.
 * A drop for the search's settings (window, platform, cap) belongs to the run
 * that sent it, so a later run judges the member again; a country drop, which
 * the search remembers, stays.
 */
function verdictSettled(verdict, mark, runId = null) {
  if (!verdict) return false;
  if (verdict.state === 'dropped' && ['seen', 'applied', 'deleted'].includes(verdict.reason)) return true;
  if (verdict.state === 'dropped' && verdict.reason === 'settings' && verdict.settingsKey !== 'country'
    && (verdict.runId || null) !== (runId || null)) return false;
  return mark instanceof Set ? mark.has(verdict.mark) : verdict.mark === mark;
}

/**
 * The marks that say the same as `job`'s own: its mark with the liveness verdict
 * replaced by none, pending, open, unknown or needs-ai. Never for a closed verdict
 * (neither substituting 'closed'), so a listing becoming closed is judged again.
 */
function equivalentMarks(job, mark) {
  const marks = new Set([mark]);
  if (job?.listingLiveness?.verdict === 'closed') return marks;
  const { verdict: _verdict, ...liveness } = job?.listingLiveness && typeof job.listingLiveness === 'object' ? job.listingLiveness : {};
  marks.add(boardListingMark({ ...job, listingLiveness: liveness }));
  for (const verdict of ['pending', 'open', 'unknown', 'needs-ai']) marks.add(boardListingMark({ ...job, listingLiveness: { ...liveness, verdict } }));
  return marks;
}

/** The inputs one member's listings are judged by. */
export function boardMemberRun(run, memberId) {
  const member = run?.members && typeof run.members === 'object' ? run.members[memberId] : null;
  return member && typeof member === 'object' ? member : (run || {});
}

function stableHash(value) {
  return crypto.createHash('sha1').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);
}

/** The title-list key members are grouped by for role screens. */
export function boardTargetsKey(plan) {
  const titles = Array.isArray(plan?.titles)
    ? [...new Set(plan.titles.filter(title => typeof title === 'string' && title.trim()).map(title => title.trim().toLowerCase()))].sort()
    : [];
  return titles.length > 0 ? stableHash(titles) : null;
}

/** What a scorer added to a listing: kept per career snapshot. */
function scoreFields(input, scored) {
  const out = {};
  for (const [key, value] of Object.entries(scored || {})) {
    if (input?.[key] !== value) out[key] = value;
  }
  return out;
}

function withoutJudgement(job) {
  if (!job || typeof job !== 'object') return job;
  const { roleScreen: _role, roleScreens: _roles, preferenceAssessment: _preference, ...rest } = withoutScreenScore(job);
  return rest;
}

// A screened row judged again starts unscored: its screen score must not follow the new judgement.
function withoutScreenScore(job) {
  if (!job?.screenOnly) return job;
  const { screenOnly: _only, scoreScreen: _screen, matchScore: _score, reasoning: _reasoning, scoringEvidenceReceipt: _receipt, ...rest } = job;
  return rest;
}

/**
 * Judge listings that name Coordinator members. Shared steps run once per listing;
 * the preference-dependent steps once per group of members that would get the
 * same answer; scores once per distinct career snapshot.
 */
async function judgeMemberListings({ entries, streamId, counts, isDeleted, careerSnapshotId: boardCareer, deps, runFor, seenLoader, save }) {
  const work = entries.map(entry => ({
    ...entry,
    base: withoutJudgement(entry.job),
    shared: null,
    verdicts: {},
    scores: { ...(entry.priorScores || {}) },
  }));
  const sharedDecide = (item, state, reason = null) => { item.shared = { state, reason }; };
  for (const item of work) {
    if (isDeleted({ ...item.job, listingStreamKey: item.key }, { copies: !item.wasShown })) sharedDecide(item, 'dropped', 'deleted');
  }
  const fresh = work.filter(item => !item.shared && !item.wasShown);
  if (fresh.length > 0) {
    const seen = await seenLoader();
    const result = seen.dropSeen(fresh.map(item => item.job));
    const seenSet = new Set(result.seen || []);
    const appliedSet = new Set(result.applied || []);
    for (const item of fresh) {
      // dropSeen stamps the check time on item.job; the saved row is built from base, a copy.
      const stamp = item.job?.[APPLIED_CHECK_FIELD];
      if (stamp && item.base && typeof item.base === 'object') item.base = { ...item.base, [APPLIED_CHECK_FIELD]: stamp };
      if (appliedSet.has(item.job)) sharedDecide(item, 'dropped', 'applied');
      else if (seenSet.has(item.job)) sharedDecide(item, 'dropped', 'seen');
    }
  }
  for (const item of work) if (!item.shared && !deps.hasDescription(item.job)) sharedDecide(item, 'waiting');
  {
    const rest = work.filter(item => !item.shared);
    const kept = new Set(await deps.filterLanguage(rest.map(item => item.job)));
    for (const item of rest) if (!kept.has(item.job)) sharedDecide(item, 'dropped', 'language');
  }

  const verdictBase = (item, memberRun) => {
    const planKey = boardRunPlanKey(memberRun);
    const targetsKey = boardTargetsKey(memberRun?.jobPreferencePlan);
    return {
      mark: item.mark,
      streamId: item.streamId || streamId,
      ...(item.runId ? { runId: item.runId } : {}),
      ...(planKey ? { planKey } : {}),
      ...(targetsKey ? { targetsKey } : {}),
    };
  };

  // Group the preference-dependent work: same run, titles, plan, preferences and career data.
  // Per-member seen history: a member that already showed or judged this
  // listing is not asked again (a legacy brief-less row was already applied above).
  const memberSeen = deps.loadMemberSeen ? await deps.loadMemberSeen() : null;
  const memberSnapshot = (memberId, memberRun) => ({ memberId, ...memberRun });
  // A listing the search itself judged the wrong role (a judged row of the member's current
  // role key, with no shown or legacy row) is a role drop, as it is on a solo Board; only a
  // shown or legacy row, or another kind of judgement, makes it seen.
  const roleJudgedOnly = new Map();
  const judgedAsRole = (item, memberId, run) => {
    if (!memberSeen) return false;
    if (!roleJudgedOnly.has(item)) {
      const asMembers = item.members.map(id => memberSnapshot(id, boardMemberRun(run, id)));
      const notShown = new Set(memberSeen(item.job, asMembers, { shownOnly: true }));
      const notRoleJudged = new Set(memberSeen(item.job, asMembers, { judgedKinds: ['role'] }));
      roleJudgedOnly.set(item, new Set(item.members.filter(id => notShown.has(id) && !notRoleJudged.has(id))));
    }
    return roleJudgedOnly.get(item).has(memberId);
  };
  const groups = new Map();
  for (const item of work) {
    const run = runFor(item.runId || '', item.streamId || streamId);
    const unseen = memberSeen && !item.shared && !item.wasShown && !item.held
      ? new Set(memberSeen(item.job, item.members.map(memberId => memberSnapshot(memberId, boardMemberRun(run, memberId))), { shownOnly: !!item.heldRow }))
      : null;
    for (const memberId of item.members) {
      const memberRun = boardMemberRun(run, memberId);
      const outcome = item.memberOutcomes?.[memberId] || {};
      if (item.shared) {
        item.verdicts[memberId] = { ...verdictBase(item, memberRun), state: item.shared.state, ...(item.shared.reason ? { reason: item.shared.reason } : {}) };
        continue;
      }
      if (unseen && !unseen.has(memberId) && judgedAsRole(item, memberId, run)) {
        item.verdicts[memberId] = { ...verdictBase(item, memberRun), state: 'dropped', reason: 'role' };
        continue;
      }
      if (unseen && !unseen.has(memberId)) {
        const seenVerdict = { ...verdictBase(item, memberRun), state: 'dropped', reason: 'seen' };
        // Another member has not seen the listing, so it is judged anyway: this member is
        // checked again too, so the card shows every member it passes (its match tabs).
        // A member checked again never makes a card on its own (see the rows below).
        if (unseen.size === 0) {
          item.verdicts[memberId] = seenVerdict;
          continue;
        }
        (item.rechecked ||= new Map()).set(memberId, seenVerdict);
      }
      if (MEMBER_DROP_REASONS.has(outcome.drop)) {
        item.verdicts[memberId] = { ...verdictBase(item, memberRun), state: 'dropped', reason: 'settings', settingsKey: outcome.drop };
        continue;
      }
      // The search's own page-time screen found the wrong role for this member: judged as such, not scored.
      if (outcome.roleScreen?.outcome === 'mismatch') {
        item.verdicts[memberId] = { ...verdictBase(item, memberRun), state: 'dropped', reason: 'role', roleScreen: outcome.roleScreen };
        continue;
      }
      const career = boardCareer || (typeof memberRun.careerSnapshotId === 'string' ? memberRun.careerSnapshotId : null);
      const groupKey = stableHash({
        runId: item.runId || '', targets: boardTargetsKey(memberRun.jobPreferencePlan),
        plan: boardRunPlanKey(memberRun), prefs: memberRun.jobPreferences || '', career,
      });
      if (!groups.has(groupKey)) groups.set(groupKey, { memberRun, career, items: new Map() });
      const group = groups.get(groupKey);
      if (!group.items.has(item.key)) group.items.set(item.key, { item, members: [] });
      group.items.get(item.key).members.push(memberId);
    }
  }

  const toScore = new Map(); // career -> Map(key -> { item, job, verdicts: [verdict] })
  // One screen per career and listing: members that differ only in preferences share it.
  const screenMemo = new Map();
  // Left unscreened: a card or former card, or a real score on this career that the step keeps.
  const screenKey = (item, career) => {
    if (item.screenExempt) return null;
    const kept = realScore(item.priorScores?.[career]) && (item.members.some(memberId => item.keepScores?.[memberId])
      || Object.entries(item.priorVerdicts || {}).some(([memberId, verdict]) => !item.members.includes(memberId)
        && verdict.state === 'scored' && !verdict.screenOnly && verdict.careerSnapshotId === career));
    return kept ? null : `${career}\n${item.key}`;
  };
  for (const group of groups.values()) {
    const list = [...group.items.values()];
    // A role screen the search already ran for one of these members applies to all of them: they share titles.
    const jobs = list.map(({ item, members }) => {
      const stamp = members.map(memberId => item.memberOutcomes?.[memberId]?.roleScreen).find(value => value && typeof value === 'object');
      return { ...item.base, ...(stamp ? { roleScreen: stamp } : {}) };
    });
    const judged = await deps.evaluate({ jobs, run: group.memberRun, streamId: list[0].item.streamId || streamId,
      screen: fitScreen({ deps, jobs, careerSnapshotId: group.career, keys: list.map(({ item }) => screenKey(item, group.career)), memo: screenMemo }) });
    const screenedAt = new Map((judged.screened || []).map(entry => [entry.index, entry.job]));
    const acceptedAt = new Map((judged.accepted || []).map(entry => [entry.index, entry.job]));
    const filteredAt = new Map((judged.filtered || []).map(entry => [entry.index, entry.job]));
    const wrongRole = new Set(judged.wrongRole || []);
    list.forEach(({ item, members }, index) => {
      const screenedJob = screenedAt.get(index) || null;
      const judgedJob = screenedJob || acceptedAt.get(index) || filteredAt.get(index) || null;
      for (const memberId of members) {
        const verdict = {
          ...verdictBase(item, group.memberRun),
          ...(judgedJob?.preferenceAssessment ? { preferenceAssessment: judgedJob.preferenceAssessment } : {}),
          ...(judgedJob?.roleScreen ? { roleScreen: judgedJob.roleScreen } : (jobs[index].roleScreen ? { roleScreen: jobs[index].roleScreen } : {})),
        };
        item.verdicts[memberId] = verdict;
        if (screenedJob) {
          Object.assign(verdict, { state: 'scored', careerSnapshotId: group.career, screenOnly: true });
          const { roleScreen: _roleScreen, ...score } = scoreFields(jobs[index], screenedJob);
          item.scores[group.career] = { ...score, matchScore: screenedJob.matchScore, careerSnapshotId: group.career };
        } else if (acceptedAt.has(index)) {
          if (!group.career) { Object.assign(verdict, { state: 'unscored', reason: 'no-career' }); continue; }
          verdict.careerSnapshotId = group.career;
          const prior = item.keepScores?.[memberId] ? item.scores[group.career] : null;
          if (realScore(prior)) { verdict.state = 'scored'; continue; }
          verdict.state = 'pending-score';
          if (!toScore.has(group.career)) toScore.set(group.career, new Map());
          const byKey = toScore.get(group.career);
          if (!byKey.has(item.key)) byKey.set(item.key, { item, job: judgedJob, verdicts: [] });
          byKey.get(item.key).verdicts.push(verdict);
        } else if (filteredAt.has(index)) {
          verdict.state = 'filtered';
        } else if (wrongRole.has(index)) {
          Object.assign(verdict, { state: 'dropped', reason: 'role' });
        } else {
          Object.assign(verdict, { state: 'unscored', reason: 'not-judged' });
        }
      }
    });
  }

  // What depends on the listing itself is remembered per member, so a later run
  // need not open it again for that member: a wrong role. A preference rule-out
  // is not: the listing may be edited, and solo never hides it either. The
  // caller records these once the batch's rows are saved.
  const judgedEntries = [];
  if (deps.recordJudged) {
    for (const group of groups.values()) {
      for (const { item, members } of group.items.values()) {
        for (const memberId of members) {
          const verdict = item.verdicts[memberId];
          if (verdict?.state === 'dropped' && verdict.reason === 'role') judgedEntries.push({ job: item.base, member: memberSnapshot(memberId, group.memberRun), kind: 'role' });
        }
      }
    }
  }

  const buildRecord = (item) => {
    restoreSeenRechecks(item);
    // A card already on the Board is not taken away by a second look that came to no answer.
    for (const memberId of item.members) {
      const prior = item.priorVerdicts?.[memberId];
      if (item.keepScores?.[memberId] && prior?.state === 'scored' && ['unscored', 'waiting'].includes(item.verdicts[memberId]?.state)) {
        item.verdicts[memberId] = prior;
      }
    }
    const verdicts = { ...(item.priorVerdicts || {}), ...item.verdicts };
    const record = memberRowRecord({
      key: item.key, streamId: item.streamId || streamId, runId: item.runId, mark: item.mark,
      verdicts, scores: item.scores, base: item.base, order: item.memberOrder || [], connected: item.connected, priorTextCut: item.priorTextCut,
    });
    const bucket = record.state === 'dropped' && record.reason ? record.reason : (record.job?.screenOnly ? 'screened' : record.state);
    counts[bucket] = (counts[bucket] || 0) + 1;
    return record;
  };

  // Screened listings and preference rejections are final before scoring: save them now so an interrupted
  // scoring call does not lose (and re-buy) those answers.
  const earlyRecords = new Map();
  const earlySaved = [];
  if (toScore.size > 0 && typeof save === 'function') {
    for (const item of work) {
      const verdicts = Object.values(item.verdicts);
      if (verdicts.length === 0 || !verdicts.every(verdict => verdict?.state === 'filtered' || verdict?.screenOnly)) continue;
      if (item.wasShown || item.wasCard || item.keepScores) continue;
      const record = buildRecord(item);
      earlyRecords.set(item, record);
      earlySaved.push(record);
    }
    if (earlySaved.length > 0) await save([...earlySaved]);
  }

  for (const [career, byKey] of toScore) {
    const list = [...byKey.values()];
    const scored = await deps.score({ jobs: list.map(entry => entry.job), careerSnapshotId: career });
    list.forEach((entry, index) => {
      const row = scored?.[index];
      const ok = row && typeof row === 'object' && row.unscored !== true && Number.isFinite(Number(row.matchScore));
      if (ok) entry.item.scores[career] = { ...scoreFields(entry.job, row), matchScore: row.matchScore, careerSnapshotId: career };
      for (const verdict of entry.verdicts) {
        if (ok) verdict.state = 'scored';
        else Object.assign(verdict, { state: 'unscored', reason: 'scoring-failed' });
      }
    });
  }

  const rows = work.map(item => earlyRecords.get(item) || buildRecord(item));
  if (earlySaved.length > 0) rows.saved = earlySaved;
  if (judgedEntries.length > 0) rows.judged = judgedEntries;
  return rows;
}

/**
 * Members that had already seen a listing are checked again only to show which
 * members a card passes. They never decide whether the listing becomes a card:
 * unless the members that had not seen it keep it (scored, or kept unscored),
 * each goes back to `dropped: seen`, as it was before.
 */
function restoreSeenRechecks(item) {
  if (!(item.rechecked?.size > 0)) return;
  // A screened listing is kept by no member.
  const firstLook = Object.fromEntries(Object.entries(item.verdicts).filter(([memberId, verdict]) => !item.rechecked.has(memberId) && !verdict.screenOnly));
  if (['scored', 'unscored'].includes(derivedBoardRowState(firstLook))) return;
  for (const [memberId, seenVerdict] of item.rechecked) item.verdicts[memberId] = seenVerdict;
}

/**
 * The row-level state and origin of a set of member verdicts. The origin is
 * the first member, in the record's order, whose verdict is the row's state.
 * Only members this Board is connected to count, so a member it has since
 * been disconnected from never decides what its cards show.
 */
function memberRowOutcome(verdicts, order, connected) {
  const scope = connected ? Object.keys(verdicts).filter(memberId => connected.has(memberId)) : [];
  const considered = scope.length > 0 ? Object.fromEntries(scope.map(memberId => [memberId, verdicts[memberId]])) : verdicts;
  const state = derivedBoardRowState(considered);
  const ordered = [...new Set([...order, ...Object.keys(considered)])].filter(memberId => considered[memberId]);
  const inState = ordered.filter(memberId => considered[memberId].state === state);
  // A screen-only verdict is the origin only when no member has a real one in that state.
  return { state, originMemberId: inState.find(memberId => !considered[memberId].screenOnly) || inState[0] || ordered[0] };
}

/** The row record saved for a Coordinator listing, from its members' verdicts. */
function memberRowRecord({ key, streamId, runId, mark, verdicts, scores, base, order, connected, priorTextCut = null }) {
  const { state, originMemberId } = memberRowOutcome(verdicts, order, connected);
  const origin = verdicts[originMemberId] || {};
  const roleScreens = Object.fromEntries(Object.entries(verdicts).filter(([, verdict]) => verdict.roleScreen).map(([memberId, verdict]) => [memberId, verdict.roleScreen]));
  const originScore = origin.careerSnapshotId ? scores[origin.careerSnapshotId] : null;
  const job = state === 'dropped' ? null : {
    ...base,
    ...(Object.keys(roleScreens).length ? { roleScreens } : {}),
    ...(state === 'scored' && originScore ? originScore : {}),
    ...(origin.preferenceAssessment ? { preferenceAssessment: origin.preferenceAssessment } : {}),
  };
  const kept = Object.keys(scores).length > 0 ? scores : null;
  return {
    t: 'row', key, streamId, runId, state,
    ...(origin.reason ? { reason: origin.reason } : {}), mark,
    ...(origin.planKey ? { planKey: origin.planKey } : {}),
    verdicts, ...(kept ? { scores: kept } : {}), ...(originMemberId ? { originMemberId } : {}),
    ...(job ? { job } : {}),
    ...(rowTextCut(job, priorTextCut) ? { textCut: rowTextCut(job, priorTextCut) } : {}),
  };
}

/** The outcomes of a record, kept to the members this Board is connected to. */
function connectedOutcomes(outcomes, connected) {
  return Object.fromEntries(Object.entries(outcomes).filter(([memberId]) => connected.has(memberId)));
}

/** A listing without what the scorers added to it, so a new origin's score is not mixed with an old one. */
export function boardWithoutScoreFields(job, scores) {
  if (!job || typeof job !== 'object') return job;
  const rest = { ...withoutJudgement(job) };
  delete rest.roleScreens;
  for (const score of Object.values(scores || {})) for (const field of Object.keys(score)) delete rest[field];
  return rest;
}

/**
 * Apply what the search's own post-gather screen said to the verdicts of the
 * members it names, on a row the Board already holds. A drop becomes
 * dropped:settings, a role mismatch dropped:role, and a role match is only
 * kept on the verdict (the Board's own judgement stands). Nothing is judged:
 * a later outcome of the search simply replaces the Board's own verdict for
 * that member. Returns { record, working } or null when nothing changed.
 */
// Gone for good before anything was judged: a withdrawal changes none of these.
const FINAL_DROP_REASONS = new Set(['seen', 'applied', 'deleted']);

/**
 * The row a withdraw record leaves: the listing is dropped as 'withdrawn' with
 * no mark, so its card comes down and a later listing record of the same key
 * is judged afresh. Only the stream that sent the row can withdraw it, and a
 * listing already shown, applied to or deleted keeps that reason.
 */
export function applyWithdraw({ row, streamId }) {
  if (!row || row.streamId !== streamId) return null;
  if (row.state === 'dropped' && (row.reason === 'withdrawn' || FINAL_DROP_REASONS.has(row.reason))) return null;
  const verdicts = row.verdicts && typeof row.verdicts === 'object'
    ? Object.fromEntries(Object.entries(row.verdicts).map(([memberId, verdict]) => [memberId,
      verdict?.state === 'dropped' && FINAL_DROP_REASONS.has(verdict.reason)
        ? verdict
        : { ...verdict, state: 'dropped', reason: 'withdrawn', mark: null }]))
    : null;
  const next = { ...row, state: 'dropped', reason: 'withdrawn', mark: null, job: null, ...(verdicts ? { verdicts } : {}) };
  // A screened row was never on screen: its stamp must not pass to a later real judgement.
  if (row.job?.screenOnly) delete next.boardCommittedAt;
  const record = boardRowRecord(next);
  return { record, working: next };
}

function applyMemberOutcomes({ row, outcomes, connected, runId = null }) {
  if (!row || !row.verdicts || !outcomes) return null;
  const verdicts = { ...row.verdicts };
  let changed = false;
  for (const [memberId, outcome] of Object.entries(connected ? connectedOutcomes(outcomes, connected) : outcomes)) {
    const prior = verdicts[memberId];
    // Gone for good (seen, applied, deleted, language) before any member was consulted, or expired with its text gone.
    if (prior?.state === 'dropped' && ['seen', 'applied', 'deleted', 'language', 'expired'].includes(prior.reason)) continue;
    const mismatch = outcome?.roleScreen?.outcome === 'mismatch';
    const dropped = MEMBER_DROP_REASONS.has(outcome?.drop) ? 'settings' : (mismatch ? 'role' : null);
    const screen = outcome?.roleScreen && typeof outcome.roleScreen === 'object' ? outcome.roleScreen : null;
    let next = null;
    if (dropped) {
      if (prior?.state === 'dropped' && prior.reason === dropped && (!screen || JSON.stringify(prior.roleScreen) === JSON.stringify(screen))) continue;
      const { preferenceAssessment: _assessment, screenOnly: _screenOnly, ...kept } = prior || {};
      const stamped = runId || prior?.runId || null;
      next = { ...kept, mark: prior?.mark || row.mark, streamId: prior?.streamId || row.streamId, state: 'dropped', reason: dropped,
        ...(stamped ? { runId: stamped } : {}), ...(dropped === 'settings' ? { settingsKey: outcome.drop } : {}), ...(screen ? { roleScreen: screen } : {}) };
    } else if (screen && prior && JSON.stringify(prior.roleScreen) !== JSON.stringify(screen)) {
      next = { ...prior, roleScreen: screen };
    }
    if (next) { verdicts[memberId] = next; changed = true; }
  }
  if (!changed) return null;
  const base = boardWithoutScoreFields(row.job, row.scores);
  const record = memberRowRecord({
    key: row.key, streamId: row.streamId, runId: row.runId, mark: row.mark, verdicts, scores: row.scores || {},
    base, order: Object.keys(row.verdicts), connected, priorTextCut: row.textCut || null,
  });
  // A stub stands for the whole job BigQuery holds: the new origin's score, assessment and role screens go in
  // `bodyTrim.overlay`, which a restore puts over that job (boardBodyRestore.js), and the row stays a stub.
  if (record.job && boardJobStubbed(row.job)) record.job = restubbedMemberJob(row.job, record.job, base);
  return { record, working: { ...row, ...record, job: record.job || null, reason: record.reason || null } };
}

/**
 * A Coordinator row's stub after its job was built again from its verdicts
 * (`built`, from `base`, the stub without score fields): what the build added
 * to the base is kept as `bodyTrim.overlay`, so the restored job is the one
 * the same build gives on the whole job (boardMemberStubRestoredJob).
 */
function restubbedMemberJob(stub, built, base) {
  const overlay = {};
  for (const [field, value] of Object.entries(built)) {
    if (field === 'bodyTrim') continue;
    if (!Object.hasOwn(base, field) || JSON.stringify(base[field]) !== JSON.stringify(value)) overlay[field] = value;
  }
  const { overlay: _previous, ...bodyTrim } = stub.bodyTrim;
  return boardStubJob(built, Object.keys(overlay).length > 0 ? { ...bodyTrim, overlay } : bodyTrim);
}

/** A stub's whole job (`whole`, as BigQuery holds it) with the overlay a later member outcome left on the stub. */
export function boardMemberStubRestoredJob(row, whole) {
  const overlay = row?.job?.bodyTrim?.overlay;
  if (!overlay || typeof overlay !== 'object' || Array.isArray(overlay)) return whole;
  const restored = boardWithoutScoreFields(whole, row.scores);
  // A row slimmed to its whole job (bodyTrim.rowDetail): `row` carries the rebuilt full verdicts and scores, and the
  // overlay holds only their slim forms, so the origin's full score and assessment go back as the build gives them.
  if (row.job.bodyTrim.rowDetail) {
    const origin = row.verdicts?.[row.originMemberId];
    const originScore = origin?.careerSnapshotId ? row.scores?.[origin.careerSnapshotId] : null;
    if (row.state === 'scored' && originScore) Object.assign(restored, originScore);
    const merged = { ...restored, ...overlay };
    if (origin?.preferenceAssessment && overlay.preferenceAssessment !== undefined
      && boardSlimAssessmentOf(overlay.preferenceAssessment, origin.preferenceAssessment)) {
      merged.preferenceAssessment = origin.preferenceAssessment;
    }
    return merged;
  }
  return { ...restored, ...overlay };
}

/**
 * Whether a member's verdict passed its Search Preferences: scored, or kept
 * but not scored because scoring failed. Each such member is a match tab on the card.
 */
export function boardVerdictMatched(verdict) {
  return (verdict?.state === 'scored' && !verdict.screenOnly) || (verdict?.state === 'unscored' && verdict.reason === 'scoring-failed');
}

/** Members a row passed (its card's match tabs), in the verdicts' order. */
export function boardRowMatchedMembers(row) {
  return Object.entries(rowVerdicts(row)).filter(([, verdict]) => boardVerdictMatched(verdict)).map(([memberId]) => memberId);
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
  // A stub keeps its criteria by hash (boardStubCriteria); a whole row by name.
  return matches.some(match => !boardCriterionKnown(match, known));
}

/**
 * Judge again listings the Board already holds: ones that could not be scored
 * (no career data then, or scoring failed), or every kept listing after the
 * Board's career data or preferences changed. `select(row)` picks them. Takes
 * a limited number per step; returns how many are left.
 */
export async function runBoardReevaluationStep({ state, select, deletedKeys = [], careerSnapshotId = null, keepScores = false, connectedMembers = null, deps,
  listingsPerStep = BOARD_INTAKE_LISTINGS_PER_STEP, listingsPerBatch = BOARD_INTAKE_LISTINGS_PER_BATCH,
  batchesAtOnce = BOARD_INTAKE_BATCHES_AT_ONCE }) {
  const counts = emptyCounts();
  const insights = emptyBoardIntakeInsights();
  const runOf = row => state.runs.get(runKey(row.streamId || '', row.runId)) || {};
  // Only members this Board is still connected to are judged again or decide a card's origin.
  const connected = connectedMembers ? new Set([...connectedMembers].filter(id => typeof id === 'string' && id)) : null;
  // A Coordinator row is picked when any member's own verdict is picked; only those members are judged again.
  const selectedMembers = row => Object.entries(row.verdicts)
    .filter(([memberId]) => !connected || connected.has(memberId))
    .filter(([memberId, verdict]) => select(memberVerdictRow(row, verdict), boardMemberRun(runOf(row), memberId)))
    .map(([memberId]) => memberId);
  const picked = [];
  for (const row of state.rows.values()) {
    if (!row.job) continue;
    // A row whose text is kept only in BigQuery is judged again only when it can be fetched back,
    // and never after a fetch found it gone (it would be picked on every pass).
    if (boardJobBodyTrimmed(row.job) && (row.job.bodyTrim.unavailable || typeof deps.restoreBodies !== 'function')) continue;
    if (row.verdicts) {
      const members = selectedMembers(row);
      if (members.length > 0) picked.push({ row, members });
    } else if (select(row, runOf(row))) picked.push({ row, members: null });
  }
  // Longest-waiting first, so listings that keep failing cannot hold back the rest.
  const chosen = picked.sort((a, b) => a.row.at - b.row.at);
  let batch = chosen.slice(0, Math.max(1, Math.floor(listingsPerStep)));
  if (batch.length === 0) return { counts, insights, remaining: 0, done: true };
  // Trimmed text comes back from BigQuery in one batched fetch, held in memory
  // for this step only. When the fetch fails (BigQuery off, offline, timed
  // out), the step judges the picked rows that hold their text and leaves the
  // trimmed ones unchanged for a later step; with none of those it throws
  // before any row changes. A row whose text is gone is marked and left as it is.
  const restored = new Map();
  const details = new Map();
  let save = deps.save;
  let trimmedRows = batch.map(({ row }) => row).filter(row => boardJobBodyTrimmed(row.job));
  let fetched = null;
  // Rows left for a later step when BigQuery could not be read.
  let deferred = null;
  if (trimmedRows.length > 0) {
    try {
      fetched = await deps.restoreBodies(trimmedRows);
    } catch (error) {
      // BigQuery cannot be read now (off, offline, timed out): the rows that hold
      // their text are judged as usual, the trimmed ones wait for a later step.
      const whole = chosen.filter(({ row }) => !boardJobBodyTrimmed(row.job));
      if (whole.length === 0) throw error;
      batch = whole.slice(0, Math.max(1, Math.floor(listingsPerStep)));
      deferred = chosen.length - batch.length;
      trimmedRows = [];
    }
  }
  if (trimmedRows.length > 0) {
    for (const row of trimmedRows) {
      const job = fetched?.restored?.get(row.key);
      if (job && !boardJobBodyTrimmed(job) && boardListingMark(job) === boardTrimmedJobMark(row)) {
        restored.set(row.key, job);
        // A stub slimmed to its whole job gets its full verdicts and scores back with the text.
        const detail = fetched?.details?.get?.(row.key);
        if (detail) details.set(row.key, detail);
      }
    }
    const unavailable = trimmedRows.filter(row => !restored.has(row.key));
    if (unavailable.length > 0) {
      const at = Number(deps.now?.()) || Date.now();
      await deps.save(unavailable.map(row => boardRowRecord({ ...row, job: { ...row.job, bodyTrim: { ...row.job.bodyTrim, unavailable: { at } } } })));
    }
    batch = batch.filter(({ row }) => !boardJobBodyTrimmed(row.job) || restored.has(row.key));
    // A row that stays hidden goes back trimmed, with the same marker: its source still holds the same text.
    const trims = new Map(trimmedRows.filter(row => restored.has(row.key)).map(row => [row.key, { bodyTrim: row.job.bodyTrim, body: boardJobBodyOf(restored.get(row.key)) }]));
    save = records => deps.save((Array.isArray(records) ? records : []).map(record => retrimmedRecord(record, trims.get(record?.key))));
  }
  const jobOf = row => restored.get(row.key) || row.job;
  let seen = null;
  await judgeInBatches({
    entries: batch.map(({ row: held, members }) => {
      // A restored stub's verdicts and scores come back in full with its text.
      const detail = details.get(held.key);
      const row = detail ? { ...held, verdicts: detail.verdicts, scores: detail.scores } : held;
      return members ? {
      key: row.key, job: jobOf(row), mark: row.mark, runId: row.runId, streamId: row.streamId || '', wasShown: row.state === 'scored', wasCard: boardRowWasCard(row), screenExempt: boardRowScreenExempt(row),
      // Held by the Board already: its own earlier history is not a reason to drop it.
      held: true,
      members,
      memberOrder: Object.keys(row.verdicts),
      connected,
      // The role screen each member already passed stands: only preferences and scores are judged again.
      memberOutcomes: Object.fromEntries(members.map(memberId => [memberId, row.verdicts[memberId]?.roleScreen ? { roleScreen: row.verdicts[memberId].roleScreen } : {}])),
      priorVerdicts: row.verdicts,
      priorScores: row.scores || null,
      keepScores: keepScores ? Object.fromEntries(members.filter(memberId => row.verdicts[memberId]?.state === 'scored').map(memberId => [memberId, true])) : null,
    } : {
      key: row.key, job: stripJudgement(jobOf(row)), mark: row.mark, runId: row.runId, streamId: row.streamId || '', wasShown: row.state === 'scored', wasCard: boardRowWasCard(row), screenExempt: boardRowScreenExempt(row),
      ...(keepScores && row.state === 'scored' && !row.job?.screenOnly ? { keepScore: jobOf(row) } : {}) };
    }),
    listingsPerBatch, batchesAtOnce, save, counts, insights, isDeleted: createBoardDeletedMatcher(deletedKeys), careerSnapshotId, deps,
    runFor: (runId, streamId) => state.runs.get(runKey(streamId, runId)) || {},
    seenLoader: () => (seen ||= deps.loadSeen()),
  });
  counts.read = batch.length;
  const left = deferred ?? chosen.length - Math.min(chosen.length, Math.max(1, Math.floor(listingsPerStep)));
  return { counts, insights, remaining: left, done: left === 0 };
}

/**
 * A row judged again after its text was fetched back: still hidden (ruled
 * out, or scored below 70) with the same mark and text, it is saved trimmed
 * again under the same marker; shown, it keeps the text.
 */
function retrimmedRecord(record, trim) {
  if (!trim || record?.t !== 'row' || !record.job || record.mark !== trim.bodyTrim.mark) return record;
  // A stub stood for the whole job BigQuery holds; judged again, the job is a new one, so it is saved whole
  // and becomes a stub again only once a push has confirmed it (boardBodyTrim.js).
  if (trim.bodyTrim.stub === true) return record;
  if (!['filtered', 'scored'].includes(record.state) || boardRowIsShown(record) || !boardSameBody(record.job, trim.body)) return record;
  const { unavailable: _unavailable, ...bodyTrim } = trim.bodyTrim;
  const textCut = boardTextCutOf(record.job) || record.textCut;
  return { ...record, ...(textCut ? { textCut } : {}), job: boardTrimmedJob(record.job, bodyTrim) };
}

/** One member's verdict on a row, shaped like a row for the selectors. */
export function memberVerdictRow(row, verdict) {
  return {
    ...row,
    state: verdict?.state,
    reason: verdict?.reason || null,
    runId: verdict?.runId || row.runId,
    planKey: verdict?.planKey || null,
    job: row.job ? { ...row.job, preferenceAssessment: verdict?.preferenceAssessment } : row.job,
  };
}

// A listing judged again starts from what the search sent: an earlier
// preference verdict must not be read as the new one.
function stripJudgement(job) {
  if (!job || typeof job !== 'object') return job;
  const { preferenceAssessment: _preference, ...rest } = withoutScreenScore(job);
  return rest;
}
