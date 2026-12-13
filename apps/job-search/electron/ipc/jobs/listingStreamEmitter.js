/**
 * One Job Search run's writer for its saved listing stream.
 *
 * The Search side hands each results page here as soon as the page is saved.
 * Only the rules that belong to collecting are applied before a listing is
 * written, one row at a time, so nothing waits for the rest of the scrape:
 *
 *   - a listing that names a different country than the search is left out;
 *   - a listing posted before the search's date window is left out;
 *   - a listing this run already sent (same platform, same identity) is not
 *     sent twice;
 *   - a platform that has reached its listing limit sends no more.
 *
 * Everything that judges a listing (already seen or applied, role fit,
 * preferences, score, official posting, pay) belongs to the reader.
 */
import { filterProvablyOutsideCountryScope } from '../../../../../shared/src/utils/jobLocation.js';
import { filterJobsByPostedSince } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { listingHasText } from '../../../../../shared/src/utils/listingContent.js';
import { normalizeJobsMarkup, repairJobsMojibake } from '../../../../../shared/src/utils/textEncoding.js';
import { JOB_LISTING_WITHDRAWN_MARK, appendJobListingStreamRecords, jobListingContentMark, jobListingStreamKeyFor, readJobListingStream, readJobListingStreamIndex } from '../../../../../shared/electron/ipc/jobListingStream.js';
import { normalizeJobCollectionLimits, resolveJobsPerPlatform } from '../../../../../shared/src/utils/jobCollectionLimits.js';
import { anyMemberKeepsCountry, memberStatesForJob, withoutPairProvenance } from './coordinatorRun.js';

/** Status codes the Search side writes. Fixed, so a reader can show them as text it owns. */
export const LISTING_STREAM_STATUS_CODES = Object.freeze([
  'run-started', 'source-progress', 'source-finished', 'source-stopped', 'run-gathered', 'run-paused', 'run-finished', 'run-failed',
]);

// update() cleans and marks rows in slices of this size, yielding between them.
const UPDATE_SLICE = 250;

// What a listing said when it was last written, so a row that comes round
// again unchanged is not written twice and a changed one becomes an update.
function contentMark(job) {
  return jobListingContentMark(job);
}

/**
 * Send listings that reached a Job Search outside its page-by-page run (a
 * Solve, a Resume, a late refresh) or that a run ends with. What the stream
 * already holds is read first, so an unchanged listing is never written twice
 * and a changed one becomes an update. Returns how many listings this run has
 * sent in all.
 *
 * Only this run's records and which keys ever had text matter here, so the
 * stream's send index lets the read start at the run's first day (a run with
 * no record kept reads nothing); without a usable index the whole stream is
 * read. Both give the same records (`fullRead` forces the second; tests).
 */
export async function sendListingsToStream({ root, streamId, runId, jobs = [], withdrawKeys = [], withdrawReason = null, run = null, finished = false, members = null, now = () => Date.now(), fullRead = false }) {
  const marks = new Map();
  const withText = new Set();
  const sentByRun = new Set();
  let runKnown = false;
  const index = fullRead ? null : await readJobListingStreamIndex(root, streamId).catch(() => null);
  let start = null;
  if (index) {
    for (const key of index.keysWithText) withText.add(key);
    const day = index.runStart(runId);
    start = day ? { day, offset: 0 } : false;
    // The index already knows what that read would find, so a run's days held
    // only in BigQuery are not fetched (they were, 91 MB, for nothing new).
    const known = index.runRecords?.(runId);
    if (known) {
      for (const [key, mark] of known.marks) marks.set(key, mark);
      for (const key of known.sent) sentByRun.add(key);
      runKnown = known.started;
      start = false;
    }
  }
  for (let position = start || null, atEnd = start === false; !atEnd;) {
    const read = await readJobListingStream(root, streamId, position, { limit: 5000 });
    for (const record of read.records) {
      if (record.type === 'status') {
        if (record.code === 'run-started' && record.runId === runId) runKnown = true;
        continue;
      }
      if (record.type === 'withdraw') {
        marks.set(record.key, JOB_LISTING_WITHDRAWN_MARK);
        continue;
      }
      // A member-outcomes record names a listing but carries none.
      if (!record.job) continue;
      marks.set(record.key, contentMark(record.job));
      if (listingHasText(record.job)) withText.add(record.key);
      if (record.runId === runId) sentByRun.add(record.key);
    }
    position = read.position;
    atEnd = read.atEnd || read.records.length === 0;
  }
  const records = [];
  // Rows sent here (a Solve or Resume, a run's end) are judged by each member's run
  // window only, as a single search's recovery is: a platform's own narrower
  // bookmark applies to the main gather's pages, not to recovered rows.
  const memberList = Array.isArray(members) && members.length > 0 ? members.map(member => ({ ...member, sourceSearchWindows: null })) : null;
  let listings = 0;
  let updates = 0;
  let withdrawn = 0;
  // Listings this run sent that a Solve has since taken back (its source's set
  // was replaced, or the listing was found closed). Only this run's own, once,
  // and never one this same call sends again.
  const sending = new Set(cleaned(jobs).map(jobListingStreamKeyFor).filter(Boolean));
  for (const key of new Set((Array.isArray(withdrawKeys) ? withdrawKeys : []).filter(value => typeof value === 'string' && value))) {
    if (!sentByRun.has(key) || sending.has(key) || marks.get(key) === JOB_LISTING_WITHDRAWN_MARK) continue;
    marks.set(key, JOB_LISTING_WITHDRAWN_MARK);
    withdrawn += 1;
    records.push({ type: 'withdraw', key, runId, ...(typeof withdrawReason === 'string' && withdrawReason ? { reason: withdrawReason } : {}) });
  }
  for (const job of cleaned(jobs)) {
    const key = jobListingStreamKeyFor(job);
    if (!key) continue;
    const mark = contentMark(job);
    const wasWithdrawn = marks.get(key) === JOB_LISTING_WITHDRAWN_MARK;
    if (sentByRun.has(key) && !wasWithdrawn && (marks.get(key) === mark || (withText.has(key) && !listingHasText(job)))) continue;
    // A withdrawn listing sent again is new to the reader, whose card is gone.
    const type = sentByRun.has(key) && !wasWithdrawn ? 'update' : 'listing';
    if (type === 'listing') listings += 1; else updates += 1;
    marks.set(key, mark);
    sentByRun.add(key);
    const sourceId = typeof job.source === 'string' ? job.source : null;
    const states = memberList ? memberStatesForJob(memberList, job, sourceId, new Date(now())) : null;
    records.push({ type, key, runId, sourceId, ...(states ? { members: states } : {}), job: withoutPairProvenance(job) });
  }
  // The reader judges a listing by the run that found it, so the run comes first.
  if (records.length > 0 && !runKnown && run && typeof run === 'object') records.unshift({ type: 'status', code: 'run-started', runId, run });
  if (finished) records.push({ type: 'status', code: 'run-finished', runId });
  await appendJobListingStreamRecords(root, streamId, records, { now: now() });
  return { listings, updates, ...(withdrawn > 0 ? { withdrawn } : {}), sent: sentByRun.size };
}

// The same text cleanup every row gets at the end of a run, done before a
// listing is first sent, so that cleanup is not mistaken for a changed listing.
// Copies, because the run still holds the originals.
function cleaned(jobs) {
  const rows = (Array.isArray(jobs) ? jobs : []).filter(job => job && typeof job === 'object').map(job => streamableDiceRow(structuredClone(job)));
  repairJobsMojibake(rows);
  return normalizeJobsMarkup(rows);
}

/**
 * A Dice row straight from the list API still carries the internal `_diceId`,
 * which every detail read (enrichDiceDescriptions, the listing archive) takes
 * off. Its text is Dice's ~500-character teaser: a cut copy of the posting's
 * full text, not a different listing. Sent as it was, it read as a changed
 * listing and the Board scored it again on the teaser (2026-12-08/09: every
 * Resume replayed the gather-time teaser rows it had saved, so cards at 70+
 * fell to 50-58 and were combined away, then came back with the full text).
 * Such a row is sent without text, as the gather always sent it (the reader
 * holds it as waiting for its text, and a row without text never replaces one
 * with text), and never with the internal field. A row that was read has no
 * `_diceId` (the end-of-run merge with the early read drops it too), so its
 * text, even a detail read that found nothing longer, still goes out.
 */
export function streamableDiceRow(job) {
  if (!job || typeof job !== 'object' || !Object.prototype.hasOwnProperty.call(job, '_diceId')) return job;
  const { _diceId: _unread, ...rest } = job;
  return { ...rest, description: '', snippet: '' };
}

function boundedText(value, max = 200) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/**
 * @param {object}   options
 * @param {string}   options.root              stream root folder; null turns the writer off (no saved place to write)
 * @param {string}   options.streamId          the Job Search module's id
 * @param {string}   options.runId
 * @param {string}   [options.label]           the module's name, for the reader
 * @param {*}        [options.location]        the search location (country backstop)
 * @param {function} [options.postedSinceFor]  sourceId → inclusive start timestamp of that platform's date window
 * @param {number}   [options.jobsPerPlatform] listing limit per platform; none when not a positive number
 * @param {object[]} [options.members]         Coordinator runs: the frozen member snapshots. The country and window
 *                                             filters then drop a row only when every member's scope drops it, each
 *                                             record carries `members`, and the limit is the summed cap the caller gives
 * @param {number[][]} [options.pairMembers]   Coordinator runs: the member ids that asked for each pair, index-aligned to a row's `pairIndexes`.
 *                                             With it the emitter also replays each member's OWN arrival-ordered allowance
 *                                             (`admittedFor`), which is the set of rows a single search of that member would
 *                                             have streamed
 * @param {function} [options.now]
 * @param {function} [options.append]          test seam; defaults to the durable stream append
 * @param {object}   [options.logger]          warns when a write fails or a resumed run's saved rows must all be written again
 * @param {number}   [options.savedRowCount]   a resumed run's saved rows, for that warning
 *
 * Writes do not hold the caller. Each method decides its records and hands
 * them to the stream at once (so they land in call order) and returns without
 * waiting for them to land: an append can wait a long time behind a BigQuery
 * fetch of the stream's newest day, and the walk used to wait with it (87 s
 * before the first platform started, with Pause unable to interrupt).
 * `flush()` waits for every write so far and throws the first one that failed;
 * `failed` is that failure (or null), for a caller that checks between pages.
 * A status line or a member-outcomes record never sets `failed`: losing one
 * never failed a run before either.
 */
export function createListingStreamEmitter({
  root, streamId, runId, label = '', location = null, postedSinceFor = null, jobsPerPlatform = null, members = null, pairMembers = null,
  now = () => Date.now(), append = appendJobListingStreamRecords, readIndex = readJobListingStreamIndex,
  logger = null, savedRowCount = null,
} = {}) {
  const memberList = Array.isArray(members) && members.length > 0 ? members : null;
  const enabled = typeof root === 'string' && !!root && typeof streamId === 'string' && !!streamId;
  const limit = Number.isFinite(Number(jobsPerPlatform)) && Number(jobsPerPlatform) > 0 ? Math.floor(Number(jobsPerPlatform)) : Infinity;
  const sentKeysBySource = new Map();
  const withText = new Set();
  const counts = { listings: 0, updates: 0, outsideCountry: 0, beforeWindow: 0, repeated: 0, overLimit: 0, unreadable: 0 };

  // Every write so far, settled (never rejects), and the first fatal failure.
  let pending = Promise.resolve();
  let failed = null;
  // Set once the run's last status line is queued. A saved page still waiting
  // on the send index then writes nothing: its records would land after
  // 'run-paused' and the reader would show the paused run as still reading.
  let ended = false;
  const warn = (message) => { try { logger?.warn?.(`[Jobs][${streamId}] ${message}`); } catch { /* a log line never fails a write */ } };
  // Called synchronously by each method, so the append is queued in call order.
  // Returns the landed promise, already handled: an unobserved failure is
  // recorded here, never an unhandled rejection.
  const write = (records, { fatal = true, what = 'listings' } = {}) => {
    if (!enabled || records.length === 0) return Promise.resolve({ appended: 0, skipped: 0 });
    let landed;
    try { landed = Promise.resolve(append(root, streamId, records, { now: now(), label })); } catch (error) { landed = Promise.reject(error); }
    const settled = landed.then(() => {}, (error) => {
      // A status line's caller hears of its failure from the returned promise.
      if (!fatal) { if (what) warn(`listing stream ${what} not written: ${error?.message || error}`); return; }
      if (failed) return;
      failed = error instanceof Error ? error : new Error(String(error));
      warn(`listing stream write failed: ${failed.message}`);
    });
    pending = pending.then(() => settled);
    return landed;
  };
  // Coordinator runs: each member's page screen and settings drop for the row.
  const membersField = (job, sourceId) => {
    const states = memberList ? memberStatesForJob(memberList, job, sourceId, new Date(now())) : null;
    return states ? { members: states } : {};
  };
  // Coordinator runs: each member's own arrival-ordered allowance. A single
  // search streams the first `limit` unique rows its own queries return (inside
  // its own country and window), whatever the final order turns out to be, and
  // never tells the Board about the rest. The run-level stream above uses the
  // summed cap; this replays the per-member one so the post-gather cap can tell
  // a member only about rows its own search would not have streamed.
  const memberLimit = new Map((memberList || []).map(member => [member.memberId, resolveJobsPerPlatform(normalizeJobCollectionLimits(member.collectionLimits))]));
  const admittedByMember = new Map();
  const ownPairsOf = new Map((memberList || []).map(member => [member.memberId, Array.isArray(pairMembers)
    ? new Set(pairMembers.map((ids, index) => (Array.isArray(ids) && ids.includes(member.memberId) ? index : -1)).filter(index => index >= 0))
    : null]));
  const trackMemberAllowance = (job, key, sourceId, at) => {
    for (const member of memberList || []) {
      if (memberStatesForJob([member], job, sourceId, at)?.[member.memberId]?.drop) continue;
      const own = ownPairsOf.get(member.memberId);
      if (own && Array.isArray(job?.pairIndexes) && job.pairIndexes.length > 0 && !job.pairIndexes.some(index => own.has(index))) continue;
      const bySource = admittedByMember.get(member.memberId) || new Map();
      admittedByMember.set(member.memberId, bySource);
      const admitted = bySource.get(sourceId) || new Set();
      bySource.set(sourceId, admitted);
      if (!admitted.has(key) && admitted.size < memberLimit.get(member.memberId)) admitted.add(key);
    }
  };
  // What the stream already holds from this run (its send index), read once
  // for a resumed run's saved rows. Null when there is no usable index: the
  // saved rows are then all written, as they were before the index existed.
  let heldRead = null;
  const heldInStream = (rowCount) => {
    heldRead ||= (async () => {
      if (!enabled) return null;
      // The index is read after this run's own queued writes have landed.
      await pending;
      let reason = null;
      let held = null;
      try {
        const index = await readIndex(root, streamId);
        const known = index ? index.runRecords?.(runId) : null;
        if (!index) reason = 'no-index';
        else if (!known) reason = 'no-run-records';
        else held = { marks: known.marks, sent: known.sent, withText: index.keysWithText || new Set() };
      } catch { reason = 'threw'; }
      // Every saved row is then written again. A Resume that did this grew a
      // day file to 195 MB, which the next run then had to fetch back.
      if (reason) warn(`listing stream send index unusable (${reason}); ${Number.isSafeInteger(savedRowCount) ? savedRowCount : rowCount} saved listing(s) of run ${runId} will be written again`);
      return held;
    })();
    return heldRead;
  };
  const sentFor = (sourceId) => {
    let sent = sentKeysBySource.get(sourceId);
    if (!sent) { sent = new Map(); sentKeysBySource.set(sourceId, sent); }
    return sent;
  };
  // When each sent listing last changed, in call order (a counter, not a time).
  // update() yields while it cleans a large batch; a change made by a later call
  // in that gap is newer than the batch's copy (see update()).
  let sentChangeSeq = 0;
  const sentChangedAtBySource = new Map();
  const noteSentChange = (sourceId, key) => {
    let changedAt = sentChangedAtBySource.get(sourceId);
    if (!changedAt) { changedAt = new Map(); sentChangedAtBySource.set(sourceId, changedAt); }
    changedAt.set(key, ++sentChangeSeq);
  };

  return {
    enabled,
    counts: () => ({ ...counts }),

    /** The first write that failed, or null. */
    get failed() { return failed; },

    /** Waits for every write so far; throws the first that failed. */
    async flush() {
      await pending;
      if (failed) throw failed;
    },

    /** Coordinator runs: whether the member's own arrival-ordered allowance already admitted this listing. */
    admittedFor(memberId, job) {
      const key = job ? jobListingStreamKeyFor(job) : null;
      const sourceId = typeof job?.source === 'string' ? job.source : null;
      return !!key && !!sourceId && admittedByMember.get(memberId)?.get(sourceId)?.has(key) === true;
    },

    /** The run's inputs, so a reader can judge each listing by the search that found it. */
    async runStarted(run = {}) {
      write([{ type: 'status', code: 'run-started', runId, run }]);
    },

    /**
     * One saved results page. Returns the listings written.
     * `seedOnly` records rows as already sent without writing them (a resumed
     * run's earlier pages were written by the attempt that read them).
     * `final` marks the rows the run ended with.
     * `saved` marks rows a resumed run read back from its own save. The stream
     * usually holds them already (the attempt that read them wrote them), so a
     * listing it holds from this run, saying the same, is not written again.
     * A large run wrote all 10,000 of its listings (76 MB) on every Resume
     * before this. A listing the stream does not hold, or holds saying less
     * than the newest saved copy, is still written.
     */
    async page({ sourceId, query = '', queryIndex = null, queryTotal = null, page = null, jobs = [], seedOnly = false, final = false, saved = false } = {}) {
      const yieldTurn = () => new Promise(resolve => setImmediate(resolve));
      let rows;
      if (saved) {
        // A saved replay can be tens of thousands of rows: slice the work.
        const input = Array.isArray(jobs) ? jobs : [];
        rows = [];
        for (let from = 0; from < input.length; from += UPDATE_SLICE) {
          if (from > 0) await yieldTurn();
          for (const row of cleaned(input.slice(from, from + UPDATE_SLICE))) rows.push(row);
        }
      } else {
        rows = cleaned(jobs);
      }
      if (rows.length === 0) return [];
      // Only a saved page waits here; any other page decides and queues its
      // records without yielding, so its write keeps its place in call order.
      const held = saved ? await heldInStream(rows.length) : null;
      if (ended) return [];
      const inCountry = memberList ? anyMemberKeepsCountry(memberList, rows) : filterProvablyOutsideCountryScope(rows, location).jobs;
      counts.outsideCountry += rows.length - inCountry.length;
      const since = typeof postedSinceFor === 'function' ? postedSinceFor(sourceId) : null;
      const inWindow = filterJobsByPostedSince(inCountry, since, new Date(now()));
      counts.beforeWindow += inCountry.length - inWindow.length;
      const sent = sentFor(sourceId);
      const records = [];
      // Saved rows can hold several copies of one listing, oldest first (the page
      // row, then the row with its description). Only the newest is compared
      // with the stream or written, so an older copy is never written as a
      // change, except that a copy without text never stands in for an earlier
      // one with text (a later re-read that came back without it says less).
      // Before this a replay with no usable send index wrote the older teaser
      // as a listing and the described copy as an update right behind it.
      const newestCopy = saved ? new Map() : null;
      if (newestCopy) {
        for (let index = 0; index < inWindow.length; index += 1) {
          if (index > 0 && index % UPDATE_SLICE === 0) {
            await yieldTurn();
            if (ended) return [];
          }
          const job = inWindow[index];
          const key = jobListingStreamKeyFor(job);
          if (!key) continue;
          const chosen = newestCopy.get(key);
          if (chosen === undefined || listingHasText(job) || !listingHasText(inWindow[chosen])) newestCopy.set(key, index);
        }
      }
      for (const [index, job] of inWindow.entries()) {
        if (saved && index > 0 && index % UPDATE_SLICE === 0) {
          await yieldTurn();
          if (ended) return [];
        }
        const key = jobListingStreamKeyFor(job);
        if (!key) { counts.unreadable += 1; continue; }
        if (newestCopy && newestCopy.get(key) !== index) { counts.repeated += 1; continue; }
        const mark = contentMark(job);
        if (memberList) trackMemberAllowance(job, key, sourceId, new Date(now()));
        const heldMark = held?.sent.has(key) ? held.marks.get(key) : undefined;
        // A withdrawn listing sent again is new to the reader, whose card is gone.
        const inStream = typeof heldMark === 'string' && heldMark !== JOB_LISTING_WITHDRAWN_MARK;
        if (inStream && held.withText.has(key)) withText.add(key);
        const settled = inStream && (heldMark === mark || (held.withText.has(key) && !listingHasText(job)));
        if (sent.has(key)) {
          // The same listing read again. Unchanged: nothing to say. Changed (a
          // description that was owed has arrived): the reader gets an update.
          // A re-read that came back without its text (the site was throttling)
          // says less than what was sent, so it is not an update.
          if (sent.get(key) === mark || seedOnly || (withText.has(key) && !listingHasText(job))) { counts.repeated += 1; continue; }
          if (listingHasText(job)) withText.add(key);
          sent.set(key, mark);
          noteSentChange(sourceId, key);
          if (settled) { counts.repeated += 1; continue; }
          records.push({ type: 'update', key, runId, sourceId, ...membersField(job, sourceId), job: withoutPairProvenance(job) });
          continue;
        }
        // The run's final rows already obey its limit. In a Coordinator run the summed
        // limit never hides a row some member's own allowance admits: that member's
        // single search would have streamed it.
        if (!final && sent.size >= limit && !(memberList && memberList.some(member => admittedByMember.get(member.memberId)?.get(sourceId)?.has(key)))) { counts.overLimit += 1; continue; }
        sent.set(key, mark);
        noteSentChange(sourceId, key);
        if (listingHasText(job)) withText.add(key);
        if (seedOnly) continue;
        if (settled) { counts.repeated += 1; continue; }
        // The stream holds an older copy from this run: the reader has the listing, so this is a change to it.
        if (inStream) {
          records.push({ type: 'update', key, runId, sourceId, ...membersField(job, sourceId), job: withoutPairProvenance(job) });
          continue;
        }
        records.push({ type: 'listing', key, runId, sourceId, query: boundedText(query), queryIndex, page, ...membersField(job, sourceId), job: withoutPairProvenance(job) });
      }
      if (seedOnly) return [];
      if (records.length > 0 || Number.isSafeInteger(queryIndex)) {
        const progress = {
          type: 'status', code: 'source-progress', runId, sourceId,
          queryIndex: Number.isSafeInteger(queryIndex) ? queryIndex : null,
          queryTotal: Number.isSafeInteger(queryTotal) ? queryTotal : null,
          page: Number.isSafeInteger(page) ? page : null,
          sent: sent.size,
        };
        write([...records, progress]);
      }
      const listings = records.filter(record => record.type === 'listing');
      counts.listings += listings.length;
      counts.updates += records.length - listings.length;
      return listings.map(record => record.job);
    },

    /**
     * Listings this run already sent that now have more known about them
     * (a description fetched after the page was read). Rows never sent are
     * ignored: an update only ever describes a listing the reader has.
     */
    async update(jobs = [], { fatal = true } = {}) {
      // Clean and mark the rows in slices with a yield between them: one Dice
      // detail read hands over thousands of rows, and cleaning plus hashing
      // them in one stretch held the main process for about 1 s (2026-12-09).
      const input = Array.isArray(jobs) ? jobs : [];
      const changeSeqAtCall = sentChangeSeq;
      const candidates = [];
      for (let from = 0; from < input.length; from += UPDATE_SLICE) {
        if (from > 0) await new Promise(resolve => setImmediate(resolve));
        for (const job of cleaned(input.slice(from, from + UPDATE_SLICE))) {
          const key = jobListingStreamKeyFor(job);
          const sourceId = typeof job?.source === 'string' ? job.source : null;
          if (!key || !sourceId || !sentKeysBySource.get(sourceId)?.has(key)) continue;
          candidates.push({ job, key, sourceId, mark: contentMark(job), hasText: listingHasText(job) });
        }
      }
      // Decide and queue in one step with no yield; nothing is written after the
      // run's last status line.
      if (ended) return 0;
      const records = [];
      const writtenHere = new Set();
      for (const { job, key, sourceId, mark, hasText } of candidates) {
        const sent = sentKeysBySource.get(sourceId);
        if (!sent?.has(key)) continue;
        if (sent.get(key) === mark || (withText.has(key) && !hasText)) continue; // nothing new to say
        // A later call wrote this listing while the slices above yielded: its
        // copy is the newer one, so this older copy is not written over it,
        // unless this copy has the text and the later one did not.
        const changedLater = (sentChangedAtBySource.get(sourceId)?.get(key) ?? 0) > changeSeqAtCall;
        if (!writtenHere.has(key) && changedLater && (!hasText || withText.has(key))) continue;
        if (hasText) withText.add(key);
        sent.set(key, mark);
        noteSentChange(sourceId, key);
        writtenHere.add(key);
        records.push({ type: 'update', key, runId, sourceId, ...membersField(job, sourceId), job: withoutPairProvenance(job) });
      }
      write(records, { fatal, what: 'updates' });
      counts.updates += records.length;
      return records.length;
    },

    /**
     * Coordinator runs: what the post-gather screen decided for each member
     * about listings already written (or dropped from the run since). One
     * record per row, `{ type: 'member-outcomes', key, runId, sourceId, members }`.
     * It bypasses the content-mark dedup on purpose: a screen verdict is not
     * listing content, and the reader must still hear it. A row this run never
     * sent has nothing for a reader to update, so it is skipped.
     * `entries` are `{ job, members }`. Returns how many records were written.
     */
    async memberOutcomes(entries = []) {
      const records = [];
      for (const entry of Array.isArray(entries) ? entries : []) {
        const job = entry?.job;
        const key = job ? jobListingStreamKeyFor(job) : null;
        const sourceId = typeof job?.source === 'string' ? job.source : null;
        if (!key || !sourceId || !sentKeysBySource.get(sourceId)?.has(key)) continue;
        if (!entry.members || Object.keys(entry.members).length === 0) continue;
        records.push({ type: 'member-outcomes', key, runId, sourceId, members: entry.members });
      }
      write(records, { fatal: false, what: 'member outcomes' });
      if (records.length > 0) counts.memberOutcomes = (counts.memberOutcomes || 0) + records.length;
      return records.length;
    },

    /**
     * What the Search side is doing, for the reader to show. Never a command.
     * Queued at once; the returned promise settles when the line has landed
     * (and rejects if it did not), so a caller may wait for it or not.
     */
    /**
     * The run's last status line ('run-paused' or 'run-failed'), once. Nothing
     * the run still has waiting (a saved page behind the send index) is
     * written after it.
     */
    async end(code, detail = {}) {
      if (ended) return;
      ended = true;
      if (!LISTING_STREAM_STATUS_CODES.includes(code)) return;
      const { type: _type, code: _code, ...rest } = detail && typeof detail === 'object' ? detail : {};
      await write([{ type: 'status', code, runId, ...rest }], { fatal: false, what: null });
    },

    async status(code, detail = {}) {
      if (!LISTING_STREAM_STATUS_CODES.includes(code)) return;
      const { type: _type, code: _code, ...rest } = detail && typeof detail === 'object' ? detail : {};
      await write([{ type: 'status', code, runId, ...rest }], { fatal: false, what: null });
    },
  };
}
