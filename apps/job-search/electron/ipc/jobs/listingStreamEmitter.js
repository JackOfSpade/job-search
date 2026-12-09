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
  const rows = (Array.isArray(jobs) ? jobs : []).filter(job => job && typeof job === 'object').map(job => structuredClone(job));
  repairJobsMojibake(rows);
  return normalizeJobsMarkup(rows);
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
 */
export function createListingStreamEmitter({
  root, streamId, runId, label = '', location = null, postedSinceFor = null, jobsPerPlatform = null, members = null, pairMembers = null,
  now = () => Date.now(), append = appendJobListingStreamRecords, readIndex = readJobListingStreamIndex,
} = {}) {
  const memberList = Array.isArray(members) && members.length > 0 ? members : null;
  const enabled = typeof root === 'string' && !!root && typeof streamId === 'string' && !!streamId;
  const limit = Number.isFinite(Number(jobsPerPlatform)) && Number(jobsPerPlatform) > 0 ? Math.floor(Number(jobsPerPlatform)) : Infinity;
  const sentKeysBySource = new Map();
  const withText = new Set();
  const counts = { listings: 0, updates: 0, outsideCountry: 0, beforeWindow: 0, repeated: 0, overLimit: 0, unreadable: 0 };

  const write = async (records) => {
    if (!enabled || records.length === 0) return { appended: 0, skipped: 0 };
    return append(root, streamId, records, { now: now(), label });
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
  const heldInStream = () => {
    heldRead ||= (async () => {
      if (!enabled) return null;
      try {
        const index = await readIndex(root, streamId);
        const known = index?.runRecords?.(runId);
        return known ? { marks: known.marks, sent: known.sent, withText: index.keysWithText || new Set() } : null;
      } catch { return null; }
    })();
    return heldRead;
  };
  const sentFor = (sourceId) => {
    let sent = sentKeysBySource.get(sourceId);
    if (!sent) { sent = new Map(); sentKeysBySource.set(sourceId, sent); }
    return sent;
  };

  return {
    enabled,
    counts: () => ({ ...counts }),

    /** Coordinator runs: whether the member's own arrival-ordered allowance already admitted this listing. */
    admittedFor(memberId, job) {
      const key = job ? jobListingStreamKeyFor(job) : null;
      const sourceId = typeof job?.source === 'string' ? job.source : null;
      return !!key && !!sourceId && admittedByMember.get(memberId)?.get(sourceId)?.has(key) === true;
    },

    /** The run's inputs, so a reader can judge each listing by the search that found it. */
    async runStarted(run = {}) {
      await write([{ type: 'status', code: 'run-started', runId, run }]);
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
      const rows = cleaned(jobs);
      if (rows.length === 0) return [];
      const held = saved ? await heldInStream() : null;
      const inCountry = memberList ? anyMemberKeepsCountry(memberList, rows) : filterProvablyOutsideCountryScope(rows, location).jobs;
      counts.outsideCountry += rows.length - inCountry.length;
      const since = typeof postedSinceFor === 'function' ? postedSinceFor(sourceId) : null;
      const inWindow = filterJobsByPostedSince(inCountry, since, new Date(now()));
      counts.beforeWindow += inCountry.length - inWindow.length;
      const sent = sentFor(sourceId);
      const records = [];
      // Saved rows can hold several copies of one listing, oldest first (the page
      // row, then the row with its description). Only the newest is compared
      // with the stream, so an older copy is never written as a change.
      const newestCopy = held ? new Map(inWindow.map((job, index) => [jobListingStreamKeyFor(job), index])) : null;
      for (const [index, job] of inWindow.entries()) {
        const key = jobListingStreamKeyFor(job);
        if (!key) { counts.unreadable += 1; continue; }
        const mark = contentMark(job);
        if (memberList) trackMemberAllowance(job, key, sourceId, new Date(now()));
        const heldMark = held?.sent.has(key) ? held.marks.get(key) : undefined;
        // A withdrawn listing sent again is new to the reader, whose card is gone.
        const inStream = typeof heldMark === 'string' && heldMark !== JOB_LISTING_WITHDRAWN_MARK;
        if (inStream && held.withText.has(key)) withText.add(key);
        const settled = inStream && (heldMark === mark || newestCopy.get(key) !== index || (held.withText.has(key) && !listingHasText(job)));
        if (sent.has(key)) {
          // The same listing read again. Unchanged: nothing to say. Changed (a
          // description that was owed has arrived): the reader gets an update.
          // A re-read that came back without its text (the site was throttling)
          // says less than what was sent, so it is not an update.
          if (sent.get(key) === mark || seedOnly || (withText.has(key) && !listingHasText(job))) { counts.repeated += 1; continue; }
          if (listingHasText(job)) withText.add(key);
          sent.set(key, mark);
          if (settled) { counts.repeated += 1; continue; }
          records.push({ type: 'update', key, runId, sourceId, ...membersField(job, sourceId), job: withoutPairProvenance(job) });
          continue;
        }
        // The run's final rows already obey its limit. In a Coordinator run the summed
        // limit never hides a row some member's own allowance admits: that member's
        // single search would have streamed it.
        if (!final && sent.size >= limit && !(memberList && memberList.some(member => admittedByMember.get(member.memberId)?.get(sourceId)?.has(key)))) { counts.overLimit += 1; continue; }
        sent.set(key, mark);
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
        await write([...records, progress]);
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
    async update(jobs = []) {
      const records = [];
      for (const job of cleaned(jobs)) {
        const key = jobListingStreamKeyFor(job);
        const sourceId = typeof job?.source === 'string' ? job.source : null;
        const sent = sourceId ? sentKeysBySource.get(sourceId) : null;
        if (!key || !sent?.has(key)) continue;
        const mark = contentMark(job);
        if (sent.get(key) === mark || (withText.has(key) && !listingHasText(job))) continue; // nothing new to say
        if (listingHasText(job)) withText.add(key);
        sent.set(key, mark);
        records.push({ type: 'update', key, runId, sourceId, ...membersField(job, sourceId), job: withoutPairProvenance(job) });
      }
      await write(records);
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
      await write(records);
      if (records.length > 0) counts.memberOutcomes = (counts.memberOutcomes || 0) + records.length;
      return records.length;
    },

    /** What the Search side is doing, for the reader to show. Never a command. */
    async status(code, detail = {}) {
      if (!LISTING_STREAM_STATUS_CODES.includes(code)) return;
      const { type: _type, code: _code, ...rest } = detail && typeof detail === 'object' ? detail : {};
      await write([{ type: 'status', code, runId, ...rest }]);
    },
  };
}
