import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  JOB_LISTING_STREAM_RETENTION_MS,
  appendJobListingStreamRecords,
  configureJobListingStreamStorage,
  jobListingStreamDay,
  jobListingStreamKey,
  jobListingStreamKeyFor,
  jobListingStreamStart,
  listJobListingStreams,
  normalizeJobListingStreamPosition,
  pruneJobListingStream,
  readJobListingStream,
  removeJobListingStream,
} from '../../shared/electron/ipc/jobListingStream.js';
import { applyLegacySearchCountry, boardListingKey, moduleFingerprint, unionScoredJobs } from '../../shared/src/nodes/jobboard/mergeJobs.js';
import { createListingStreamEmitter as createQueuedListingStreamEmitter, sendListingsToStream } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';

// The emitter queues its writes and returns without waiting for them to land
// (listingStreamEmitter.js). These tests read the stream right after each call,
// so each call here also waits for its write.
const landing = emitter => new Proxy(emitter, {
  get(target, prop) {
    const value = Reflect.get(target, prop);
    if (typeof value !== 'function' || !['runStarted', 'page', 'update', 'memberOutcomes', 'status'].includes(prop)) return value;
    return async (...args) => {
      const result = await value.apply(target, args);
      await target.flush();
      return result;
    };
  },
});
const createListingStreamEmitter = options => landing(createQueuedListingStreamEmitter(options));

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 23, 12, 0, 0);
const tempRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'job-listing-stream-test-'));
const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: 'Example Co', location: 'Toronto, ON', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: '', ...extra,
});
const listing = (n, extra = {}) => ({ type: 'listing', runId: 'run-1', sourceId: 'indeed', query: 'Engineer', queryIndex: 0, page: 1, job: job(n), ...extra });

export default [
  {
    name: 'listing stream: appended listings are read back in order from a saved position, and a re-read is harmless',
    async run() {
      const root = tempRoot();
      try {
        const first = await appendJobListingStreamRecords(root, 'search-1', [listing(1), listing(2)], { now: T0, label: 'Product roles' });
        assert.deepEqual(first, { appended: 2, skipped: 0 });
        let read = await readJobListingStream(root, 'search-1', jobListingStreamStart());
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 1', 'Engineer 2']);
        assert.equal(read.atEnd, true);
        assert.equal(read.records[0].key, jobListingStreamKeyFor(job(1)), 'a listing carries its stable identity');
        assert.equal(read.records[0].at, T0);
        assert.equal(read.records[0].v, 1);
        // The reader saves the position after the last record it finished.
        const afterFirst = read.records[0].next;
        const afterAll = read.position;
        assert.deepEqual(read.records[1].next, afterAll);
        // Nothing new: the same position reads nothing.
        read = await readJobListingStream(root, 'search-1', afterAll);
        assert.deepEqual(read.records, []);
        assert.deepEqual(read.position, afterAll);
        // A reader that was interrupted after the first job redoes only the second.
        read = await readJobListingStream(root, 'search-1', afterFirst);
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 2']);
        // Later appends are read from the saved position.
        await appendJobListingStreamRecords(root, 'search-1', [listing(3)], { now: T0 + 1000 });
        read = await readJobListingStream(root, 'search-1', afterAll);
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 3']);
        // Another reader keeps its own position.
        read = await readJobListingStream(root, 'search-1', jobListingStreamStart());
        assert.equal(read.records.length, 3);
        assert.deepEqual(await listJobListingStreams(root), [{ streamId: 'search-1', label: 'Product roles', createdAt: T0 }]);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'listing stream: updates and status records pass through; malformed records are never written',
    async run() {
      const root = tempRoot();
      try {
        const result = await appendJobListingStreamRecords(root, 'search-1', [
          listing(1),
          { type: 'update', runId: 'run-1', sourceId: 'indeed', job: job(1, { snippet: 'Full description.' }) },
          { type: 'status', code: 'source-progress', runId: 'run-1', sourceId: 'glassdoor', queryIndex: 2, queryTotal: 10 },
          { type: 'status' },
          { type: 'listing', job: null },
          { type: 'command', code: 'start-scrape' },
          { type: 'listing', job: { title: '', company: '' } },
        ], { now: T0 });
        assert.deepEqual(result, { appended: 3, skipped: 4 });
        const read = await readJobListingStream(root, 'search-1', null);
        assert.deepEqual(read.records.map(r => r.type), ['listing', 'update', 'status']);
        assert.equal(read.records[1].key, read.records[0].key, 'an update names the listing it belongs to');
        assert.equal(read.records[1].job.snippet, 'Full description.');
        assert.equal(read.records[2].code, 'source-progress');
        assert.equal(read.records[2].queryTotal, 10);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'listing stream: a line still being written is left for the next read; a line torn by a crash is passed over',
    async run() {
      const root = tempRoot();
      try {
        await appendJobListingStreamRecords(root, 'search-1', [listing(1)], { now: T0 });
        const file = path.join(root, jobListingStreamKey('search-1'), `${jobListingStreamDay(T0)}.jsonl`);
        fs.appendFileSync(file, '{"v":1,"type":"listing","at":1,"key":"k","job":{"title":"Half');
        let read = await readJobListingStream(root, 'search-1', null);
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 1']);
        const held = read.position;
        // The same day: the writer starts a fresh line, the torn one fails to parse and is skipped.
        await appendJobListingStreamRecords(root, 'search-1', [listing(2)], { now: T0 + 1000 });
        read = await readJobListingStream(root, 'search-1', held);
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 2']);
        // A torn last line in an older day file must not hold the reader there for ever.
        fs.appendFileSync(file, '{"v":1,"type":"listing","torn');
        await appendJobListingStreamRecords(root, 'search-1', [listing(3)], { now: T0 + DAY });
        read = await readJobListingStream(root, 'search-1', read.position);
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 3']);
        assert.equal(read.position.day, jobListingStreamDay(T0 + DAY));
        assert.equal(read.atEnd, true);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'listing stream: a long backlog is read in steps; old days are removed by age and a reader carries on from what is left',
    async run() {
      const root = tempRoot();
      try {
        await appendJobListingStreamRecords(root, 'search-1', [listing(1), listing(2), listing(3)], { now: T0 });
        await appendJobListingStreamRecords(root, 'search-1', [listing(4), listing(5)], { now: T0 + DAY });
        let read = await readJobListingStream(root, 'search-1', null, { limit: 2 });
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 1', 'Engineer 2']);
        assert.equal(read.atEnd, false);
        read = await readJobListingStream(root, 'search-1', read.position, { limit: 2 });
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 3', 'Engineer 4']);
        assert.equal(read.atEnd, false);
        const middle = read.position;
        read = await readJobListingStream(root, 'search-1', middle, { limit: 2 });
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 5']);
        assert.equal(read.atEnd, true);
        // Retention is by age, whatever any reader has confirmed.
        assert.equal(await pruneJobListingStream(root, 'search-1', { now: T0 + DAY }), 0, 'nothing is old enough yet');
        const later = T0 + DAY + JOB_LISTING_STREAM_RETENTION_MS;
        assert.equal(await pruneJobListingStream(root, 'search-1', { now: later }), 1, 'the first day is past the retention age');
        read = await readJobListingStream(root, 'search-1', null);
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 4', 'Engineer 5'], 'a new reader starts from what is kept');
        read = await readJobListingStream(root, 'search-1', { day: jobListingStreamDay(T0), offset: 5 });
        assert.deepEqual(read.records.map(r => r.job.title), ['Engineer 4', 'Engineer 5'], 'a reader whose file was removed continues from the oldest left');
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'listing stream: ids are confined to the root, streams are separate, and a removed stream is gone',
    async run() {
      const root = tempRoot();
      try {
        const odd = '../../etc/passwd\u0000 weird id';
        await appendJobListingStreamRecords(root, odd, [listing(1)], { now: T0 });
        await appendJobListingStreamRecords(root, 'search-2', [listing(9)], { now: T0 + 5 });
        assert.deepEqual(fs.readdirSync(root).sort(), [jobListingStreamKey(odd), jobListingStreamKey('search-2')].sort());
        assert.match(jobListingStreamKey(odd), /^[a-f0-9]{32}$/u);
        assert.deepEqual((await readJobListingStream(root, odd, null)).records.map(r => r.job.title), ['Engineer 1']);
        assert.deepEqual((await readJobListingStream(root, 'search-2', null)).records.map(r => r.job.title), ['Engineer 9']);
        assert.deepEqual((await readJobListingStream(root, 'never-written', null)).records, []);
        assert.equal((await listJobListingStreams(root)).length, 2);
        assert.equal(await removeJobListingStream(root, odd), true);
        assert.deepEqual((await listJobListingStreams(root)).map(s => s.streamId), ['search-2']);
        await assert.rejects(() => appendJobListingStreamRecords('relative/root', 'search-1', [listing(1)], { now: T0 }));
        await assert.rejects(() => appendJobListingStreamRecords(root, 'search-1', [listing(1)], {}), /timestamp/u);
        assert.deepEqual(normalizeJobListingStreamPosition({ day: 'nope', offset: -4 }), { day: null, offset: 0 });
        assert.deepEqual(normalizeJobListingStreamPosition({ day: '2026-11-23', offset: 12 }), { day: '2026-11-23', offset: 12 });
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'search emitter: a resumed run does not write again the saved listings the stream already holds',
    async run() {
      const root = tempRoot();
      try {
        const described = n => job(n, { description: `The full text of posting ${n}. `.repeat(20) });
        const allRecords = async () => (await readJobListingStream(root, 'search-1', jobListingStreamStart())).records.filter(r => r.type !== 'status');
        // The first attempt reads a page, then a description for listing 1; listing 3 is withdrawn by a Solve.
        const first = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 });
        await first.runStarted({});
        await first.page({ sourceId: 'indeed', query: 'Engineer', queryIndex: 0, page: 1, jobs: [job(1), job(2), job(3)] });
        await first.update([described(1)]);
        await sendListingsToStream({ root, streamId: 'search-1', runId: 'run-1', jobs: [], withdrawKeys: [jobListingStreamKeyFor(job(3))], now: () => T0 + 1 });
        const before = await allRecords();
        assert.deepEqual(before.map(r => r.type), ['listing', 'listing', 'listing', 'update', 'withdraw']);

        // Resume: the run's saved rows, oldest copy first. Listing 2 gained a
        // description that never reached the stream; listing 4 was saved but its
        // write did not land.
        const saved = [job(1), job(2), job(3), described(1), described(2), job(4)];
        const resumed = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 + 2 });
        await resumed.runStarted({ resumed: true });
        await resumed.page({ sourceId: 'indeed', jobs: saved, saved: true });
        const added = (await allRecords()).slice(before.length);
        assert.deepEqual(added.map(r => [r.type, r.job.title, Boolean(r.job.description)]), [
          ['listing', 'Engineer 3', false],  // withdrawn earlier: new to the reader again
          ['update', 'Engineer 2', true],    // the stream held it saying less
          ['listing', 'Engineer 4', false],  // never reached the stream
        ], 'only what the stream does not already hold is written; listing 1 is not written at all');
        assert.equal(resumed.counts().repeated, 3, 'both copies of listing 1 and the older copy of listing 2 are counted as already sent');

        // The run goes on as if it had written them: the same row again says nothing, a changed one is an update.
        assert.deepEqual(await resumed.page({ sourceId: 'indeed', query: 'Engineer', queryIndex: 0, page: 2, jobs: [described(1), job(5)] }), [job(5)]);
        await resumed.update([job(1, { description: 'A different text for posting 1. '.repeat(20) })]);
        const later = (await allRecords()).slice(before.length + added.length);
        assert.deepEqual(later.map(r => [r.type, r.job.title]), [['listing', 'Engineer 5'], ['update', 'Engineer 1']]);

        // A second Resume writes nothing: the stream now holds everything the run saved.
        const again = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 + 3 });
        const size = (await allRecords()).length;
        await again.page({ sourceId: 'indeed', jobs: [...saved, job(5)], saved: true });
        assert.equal((await allRecords()).length, size + 1, 'only the changed listing 1 differs from the newest saved copy');

        // Another run's records do not count as this run's: its saved rows are all written.
        const other = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-2', now: () => T0 + 4 });
        const written = await other.page({ sourceId: 'indeed', jobs: [job(1), job(2)], saved: true });
        assert.equal(written.length, 2);

        // No usable index (or no stream yet): everything is written, as before.
        const blind = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 + 5, readIndex: async () => { throw new Error('unreadable'); } });
        const records = [];
        const capture = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 + 5, readIndex: async () => null, append: async (_root, _id, rows) => { records.push(...rows); return { appended: rows.length, skipped: 0 }; } });
        await capture.page({ sourceId: 'indeed', jobs: [job(1), job(2)], saved: true });
        assert.deepEqual(records.filter(r => r.type === 'listing').length, 2);
        assert.equal((await blind.page({ sourceId: 'indeed', jobs: [job(8)], saved: true })).length, 1);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    // 2026-12-09 report: one Dice detail read updated 5,341 rows, and cleaning
    // plus hashing them in one stretch held the main process for about 1 s.
    name: 'search emitter: a large update yields between slices and writes the same records in order',
    async run() {
      const root = tempRoot();
      try {
        const emitter = createListingStreamEmitter({ root, streamId: 'search-big', runId: 'run-1', now: () => T0 });
        const rows = Array.from({ length: 1000 }, (_, i) => job(i + 1));
        await emitter.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: rows });
        const described = rows.map(row => ({ ...row, snippet: `Full text for ${row.title}. `.repeat(10) }));
        let yielded = false;
        setImmediate(() => { yielded = true; });
        assert.equal(await emitter.update([...described, described[0]]), 1000, 'a repeated row in the same batch is not sent twice');
        assert.equal(yielded, true, 'the main process was let go between slices');
        const read = await readJobListingStream(root, 'search-big', null, { limit: 100_000 });
        const updates = read.records.filter(record => record.type === 'update');
        assert.deepEqual(updates.map(record => record.job.title), described.map(row => row.title), 'updates keep the input order');
        assert.equal(await emitter.update(described), 0, 'an unchanged listing is not sent again');
        // Nothing is written after the run's last status line, even when the
        // run ends while an update is between slices.
        const late = emitter.update(rows.map(row => ({ ...row, snippet: 'Changed again. '.repeat(10) })));
        await emitter.end('run-paused');
        assert.equal(await late, 0);
        const after = await readJobListingStream(root, 'search-big', null, { limit: 100_000 });
        assert.equal(after.records.at(-1).code, 'run-paused');

        // A small update that starts while a large one is between slices is the
        // newer word on its listing: the large one must not write its older copy over it.
        const racing = createListingStreamEmitter({ root, streamId: 'search-race', runId: 'run-2', now: () => T0 });
        await racing.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: rows });
        const older = rows.map(row => ({ ...row, snippet: `Older text for ${row.title}. `.repeat(10) }));
        const newer = { ...rows[999], snippet: 'Newer text. '.repeat(10) };
        const big = racing.update(older);
        assert.equal(await racing.update([newer]), 1);
        assert.equal(await big, 999, 'the row a later call already updated is left alone');
        const raced = await readJobListingStream(root, 'search-race', null, { limit: 100_000 });
        const lastFor = raced.records.filter(record => record.type === 'update' && record.job.title === rows[999].title).at(-1);
        assert.match(lastFor.job.snippet, /^Newer text/);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'search emitter: each page is written at once, with only the collecting rules applied',
    async run() {
      const root = tempRoot();
      try {
        const windowStart = T0 - 7 * DAY;
        const us = (n, extra = {}) => job(n, { location: 'Austin, TX', ...extra });
        const emitter = createListingStreamEmitter({
          root, streamId: 'search-1', runId: 'run-1', label: 'Product roles', location: 'United States',
          postedSinceFor: () => windowStart, jobsPerPlatform: 3, now: () => T0,
        });
        assert.equal(emitter.enabled, true);
        await emitter.runStarted({ queries: ['Engineer'], canonicalLocation: 'United States', careerSnapshotId: 'c'.repeat(64) });
        const sent = await emitter.page({
          sourceId: 'indeed', query: 'Engineer', queryIndex: 0, queryTotal: 10, page: 1,
          jobs: [
            us(1, { posted: '2 days ago' }),
            us(2, { posted: '30 days ago' }),
            job(3, { location: 'Toronto, ON, Canada' }),
            us(1, { posted: '2 days ago' }),
            us(4),
            us(5),
            us(6),
          ],
        });
        assert.deepEqual(sent.map(j => j.title), ['Engineer 1', 'Engineer 4', 'Engineer 5']);
        assert.deepEqual(emitter.counts(), { listings: 3, updates: 0, outsideCountry: 1, beforeWindow: 1, repeated: 1, overLimit: 1, unreadable: 0 });
        // Another platform has its own limit and its own identities.
        await emitter.page({ sourceId: 'glassdoor', queryIndex: 0, page: 1, jobs: [us(7, { source: 'glassdoor', url: 'https://www.glassdoor.com/job-listing/a.htm?jl=7' })] });
        // A description that arrives later is an update to a listing already sent; an unsent row is ignored.
        assert.equal(await emitter.update([us(4, { snippet: 'Now with the full text.' }), us(2, { snippet: 'never sent' })]), 1);
        assert.equal(await emitter.update([us(4, { snippet: 'Now with the full text.' })]), 0, 'an unchanged listing is not sent again');
        // A page that brings an owed description for a listing already sent becomes an update, not a second listing.
        assert.deepEqual(await emitter.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [us(5, { snippet: 'Owed text, now read.' }), us(1, { posted: '2 days ago' })] }), []);
        await emitter.status('source-stopped', { sourceId: 'indeed', reason: 'check' });
        await emitter.status('start-scrape', { sourceId: 'indeed' });
        const read = await readJobListingStream(root, 'search-1', null);
        assert.deepEqual(read.records.map(r => (r.type === 'status' ? r.code : `${r.type}:${r.job.title}`)), [
          'run-started', 'listing:Engineer 1', 'listing:Engineer 4', 'listing:Engineer 5', 'source-progress',
          'listing:Engineer 7', 'source-progress', 'update:Engineer 4', 'update:Engineer 5', 'source-progress', 'source-stopped',
        ]);
        assert.equal(read.records[0].run.canonicalLocation, 'United States');
        assert.deepEqual({ q: read.records[4].queryIndex, total: read.records[4].queryTotal, page: read.records[4].page, sent: read.records[4].sent },
          { q: 0, total: 10, page: 1, sent: 3 });
        assert.equal(read.records[7].job.snippet, 'Now with the full text.');
        assert.ok(read.records.every(r => r.runId === 'run-1'));
        // A resumed run marks its earlier pages as sent without writing them again.
        const resumed = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', location: 'United States', now: () => T0 + 1 });
        assert.deepEqual(await resumed.page({ sourceId: 'indeed', jobs: [us(1), us(4)], seedOnly: true }), []);
        assert.deepEqual((await resumed.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [us(4), us(8)] })).map(j => j.title), ['Engineer 8']);
        // The rows a run ends with are all sent, past the per-platform limit and whether or not a page hook saw them.
        const end = createListingStreamEmitter({ root, streamId: 'search-9', runId: 'run-9', jobsPerPlatform: 1, now: () => T0 });
        await end.page({ sourceId: 'dice', jobs: [job(1, { source: 'dice', snippet: '' }), job(2, { source: 'dice' })] });
        await end.page({ sourceId: 'dice', jobs: [job(1, { source: 'dice', snippet: 'full' }), job(2, { source: 'dice' })], final: true });
        assert.deepEqual((await readJobListingStream(root, 'search-9', null)).records.filter(r => r.type !== 'status').map(r => `${r.type}:${r.job.title}`),
          ['listing:Engineer 1', 'update:Engineer 1', 'listing:Engineer 2']);
        const handlers = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
        assert.ok(handlers.includes('await listingStream.page({ sourceId, jobs, final: true });'));
        const http = handlers.slice(handlers.indexOf('const stageHttpSource = async'), handlers.indexOf('await markGatheredSourceTerminal(sourceId, [{ jobs, warning'));
        assert.ok(http.includes('await listingStream.page('), 'platforms read over plain HTTP reach the stream too');
        // No saved place to write: the writer is off and never throws.
        const off = createListingStreamEmitter({ root: null, streamId: 'search-1', runId: 'run-1' });
        assert.equal(off.enabled, false);
        assert.deepEqual((await off.page({ sourceId: 'indeed', jobs: [us(9)] })).map(j => j.title), ['Engineer 9']);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'Solve, Resume and the end of a run: every listing reaches the stream once, whatever route it took',
    async run() {
      const root = tempRoot();
      try {
        const emitter = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 });
        await emitter.runStarted({ jobPreferences: 'product' });
        await emitter.page({ sourceId: 'indeed', jobs: [job(1), job(2, { snippet: '' })] });
        const send = extra => sendListingsToStream({ root, streamId: 'search-1', runId: 'run-1', run: { jobPreferences: 'x' }, now: () => T0 + 1, ...extra });
        // A Solve brings a missing description and a listing no page had.
        assert.deepEqual(await send({ jobs: [job(2, { snippet: 'Full text.' }), job(3)] }), { listings: 1, updates: 1, sent: 3 });
        // The end of the run: our own stamps and a moving date are not a change.
        assert.deepEqual(await send({ finished: true, jobs: [job(1, { posted: '3 days ago', roleScreen: { outcome: 'match' }, appliedCheckAt: 'now' }), job(2, { snippet: 'Full text.' }), job(3)] }),
          { listings: 0, updates: 0, sent: 3 });
        const records = (await readJobListingStream(root, 'search-1', null)).records;
        assert.deepEqual(records.filter(r => r.type !== 'status').map(r => `${r.type}:${r.job.title}`),
          ['listing:Engineer 1', 'listing:Engineer 2', 'update:Engineer 2', 'listing:Engineer 3']);
        assert.equal(records.filter(r => r.code === 'run-started').length, 1, 'a run the stream knows is not announced again');
        assert.equal(records.at(-1).code, 'run-finished');
        // Text cleanup at the end of a run is not a changed listing.
        await emitter.page({ sourceId: 'remoteok', jobs: [job(8, { source: 'remoteok', description: '<p>Build &amp; ship</p>' })] });
        const beforeClean = (await readJobListingStream(root, 'search-1', null)).records.at(-2);
        assert.ok(!beforeClean.job.description.includes('<p>'));
        assert.equal((await send({ jobs: [beforeClean.job] })).updates, 0);
        records.push(null, null);
        // A throttled re-read without its text never replaces the text already sent.
        const before = (await readJobListingStream(root, 'search-1', null)).records.length;
        assert.deepEqual(await send({ jobs: [job(3, { snippet: 'Text.' })] }), { listings: 0, updates: 1, sent: 4 });
        assert.equal((await send({ jobs: [job(3, { snippet: '' })] })).updates, 0);
        await emitter.update([job(1, { snippet: 'Text.' })]);
        assert.equal(await emitter.update([job(1, { snippet: '' })]), 0);
        assert.equal((await readJobListingStream(root, 'search-1', null)).records.length, before + 2);
        records.push(null, null);
        // A run the stream never heard of announces itself before its listings.
        await send({ runId: 'run-2', jobs: [job(4)] });
        const added = (await readJobListingStream(root, 'search-1', null)).records.slice(records.length);
        assert.deepEqual(added.map(r => r.code || r.type), ['run-started', 'listing']);
        assert.equal(added[0].run.jobPreferences, 'x');
        const card = fs.readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
        assert.ok(card.includes('const sentToBoard = await sendListings({'), 'the step every route ends in sends');
        assert.ok(card.includes('if (items.length > 0) {'), 'a Solve sends at once');
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'search emitter: a write waiting on a slow stream does not hold the run, and still lands in order',
    async run() {
      const root = tempRoot();
      // The stream's newest day is only in BigQuery, so the first append waits
      // for it to be fetched (one such fetch took 84 s and held the run).
      let release;
      const fetched = new Promise(resolve => { release = resolve; });
      let ensures = 0;
      configureJobListingStreamStorage({
        root,
        view: async () => ({ remote: new Map(), removed: new Set() }),
        ensure: async () => { ensures += 1; await fetched; },
        markRemoved: async () => {},
        markStreamRemoved: async () => {},
      });
      try {
        const emitter = createQueuedListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', now: () => T0 });
        const settledWithin = (promise, ms) => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), ms))]);
        assert.equal(await settledWithin(emitter.runStarted({}), 100), true, 'runStarted returns while its write waits');
        const page1 = emitter.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1)] });
        assert.equal(await settledWithin(page1, 100), true, 'a page returns while the writes before it wait');
        assert.deepEqual((await page1).map(j => j.title), ['Engineer 1'], 'the page still returns the listings it decided to write');
        assert.deepEqual((await emitter.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [job(2)] })).map(j => j.title), ['Engineer 2']);
        const flushed = emitter.flush();
        assert.equal(await settledWithin(flushed, 100), false, 'flush waits for the queued writes');
        assert.ok(ensures >= 1, 'the first append is waiting on the fetch');
        release();
        await flushed;
        const read = await readJobListingStream(root, 'search-1', null);
        assert.deepEqual(read.records.map(r => (r.type === 'status' ? r.code : `${r.type}:${r.job.title}`)),
          ['run-started', 'listing:Engineer 1', 'source-progress', 'listing:Engineer 2', 'source-progress']);
        assert.equal(emitter.failed, null);
      } finally {
        release();
        configureJobListingStreamStorage(null);
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'search emitter: a failed write is kept for the run to see, never an unhandled rejection',
    async run() {
      const warnings = [];
      const logger = { warn: message => warnings.push(message) };
      const unhandled = [];
      const onUnhandled = reason => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);
      try {
        let fail = true;
        const append = async (_root, _id, rows) => {
          if (fail && rows.some(r => r.type === 'listing')) throw new Error('disk full');
          return { appended: rows.length, skipped: 0 };
        };
        const emitter = createQueuedListingStreamEmitter({ root: '/streams', streamId: 'search-1', runId: 'run-1', now: () => T0, append, logger });
        await emitter.runStarted({});
        assert.deepEqual((await emitter.page({ sourceId: 'indeed', jobs: [job(1)] })).map(j => j.title), ['Engineer 1'], 'the page returns before its write fails');
        await assert.rejects(emitter.flush(), /disk full/u);
        assert.match(emitter.failed?.message || '', /disk full/u);
        fail = false;
        await emitter.page({ sourceId: 'indeed', jobs: [job(2)] });
        await assert.rejects(emitter.flush(), /disk full/u, 'the first failure stays');
        // A status line or a member-outcomes record that fails is only logged; it never fails the run.
        const lines = createQueuedListingStreamEmitter({ root: '/streams', streamId: 'search-2', runId: 'run-2', now: () => T0, logger,
          append: async (_root, _id, rows) => { if (rows.some(r => r.type === 'status' && r.code === 'run-paused')) throw new Error('slow store gave up'); return { appended: rows.length, skipped: 0 }; } });
        await assert.rejects(lines.status('run-paused', {}), /slow store gave up/u, 'the status caller hears of its own failure');
        await lines.flush();
        assert.equal(lines.failed, null);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(unhandled, []);
        assert.equal(warnings.filter(w => w.includes('disk full')).length, 1, 'the failure is logged once');
      } finally { process.off('unhandledRejection', onUnhandled); }
    },
  },
  {
    name: 'search emitter: a resumed run whose saved rows must all be written again says why',
    async run() {
      for (const [readIndex, reason] of [
        [async () => { throw new Error('unreadable'); }, 'threw'],
        [async () => null, 'no-index'],
        [async () => ({ keysWithText: new Set(), runRecords: () => null }), 'no-run-records'],
      ]) {
        const warnings = [];
        const emitter = createQueuedListingStreamEmitter({ root: '/streams', streamId: 'search-1', runId: 'run-1', now: () => T0, readIndex,
          append: async (_root, _id, rows) => ({ appended: rows.length, skipped: 0 }), logger: { warn: message => warnings.push(message) }, savedRowCount: 10352 });
        await emitter.page({ sourceId: 'indeed', jobs: [job(1), job(2)], saved: true });
        await emitter.page({ sourceId: 'glassdoor', jobs: [job(3, { source: 'glassdoor', url: 'https://www.glassdoor.com/job-listing/a.htm?jl=3' })], saved: true });
        assert.equal(warnings.length, 1, `one line for the run (${reason})`);
        assert.ok(warnings[0].includes(`(${reason})`) && warnings[0].includes('10352 saved listing(s)'), warnings[0]);
      }
    },
  },
  {
    name: 'search emitter: a saved page still waiting on the send index writes nothing once the run ended',
    async run() {
      const written = [];
      let releaseIndex;
      const indexGate = new Promise(resolve => { releaseIndex = resolve; });
      const emitter = createQueuedListingStreamEmitter({ root: '/streams', streamId: 'search-1', runId: 'run-1', now: () => T0,
        append: async (_root, _id, rows) => { written.push(...rows); return { appended: rows.length, skipped: 0 }; },
        readIndex: async () => { await indexGate; return null; } });
      const replay = emitter.page({ sourceId: 'indeed', jobs: [job(1), job(2)], saved: true });
      // A Pause abandons the replay and ends the run before the index is read.
      await emitter.end('run-paused', {});
      releaseIndex();
      assert.deepEqual(await replay, [], 'the abandoned page writes nothing');
      await emitter.flush();
      assert.deepEqual(written.map(r => r.code || r.type), ['run-paused'], 'nothing lands after the run-paused line');
      await emitter.end('run-failed', {});
      assert.equal(written.length, 1, 'the last status line is written once');
    },
  },
  {
    name: 'listing stream: appends made at the same time all land as whole lines',
    async run() {
      const root = tempRoot();
      try {
        await Promise.all(Array.from({ length: 20 }, (_, n) => appendJobListingStreamRecords(root, 'search-1', [listing(n + 1), listing(n + 101)], { now: T0 + n })));
        const read = await readJobListingStream(root, 'search-1', null);
        assert.equal(read.records.length, 40);
        assert.equal(new Set(read.records.map(r => r.key)).size, 40);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'search emitter: a Dice list teaser never supersedes the full text of the same listing (Resume replay, updates, end-of-run sends)',
    async run() {
      const root = tempRoot();
      try {
        const id = '4bf81aff-be89-466b-9d59-446b3c62f78b';
        const full = 'Design and validate electronics systems for field products. '.repeat(60);
        // Dice's list API: the first 500 characters, plus the internal id only a detail read removes.
        const teaser = () => ({ title: 'Engineer Product II', company: 'Epitec', location: 'Grovetown, GA', source: 'dice',
          url: `https://www.dice.com/job-detail/${id}`, description: full.slice(0, 500), snippet: full.slice(0, 500), _diceId: id });
        const described = () => { const { _diceId: _id, ...row } = teaser(); return { ...row, description: full, snippet: full }; };
        const records = async () => (await readJobListingStream(root, 'coord-1', jobListingStreamStart())).records.filter(r => r.type !== 'status');

        // The gather: the teaser row goes out without text and without the internal field; the early read brings the text.
        const first = createListingStreamEmitter({ root, streamId: 'coord-1', runId: 'run-1', now: () => T0 });
        assert.equal((await first.page({ sourceId: 'dice', jobs: [teaser()] })).length, 1);
        await first.update([described()]);
        // A late update that still holds the list row (a carried salary) says nothing new.
        assert.equal(await first.update([{ ...teaser(), salary: '$52/hr' }]), 0, 'a teaser row is not an update of a described listing');
        let held = await records();
        assert.deepEqual(held.map(r => [r.type, r.job.description.length, '_diceId' in r.job]), [['listing', 0, false], ['update', full.length, false]]);

        // Resume (2026-12-09): the saved rows are the gather's teaser row, then the described copy.
        const resumed = createListingStreamEmitter({ root, streamId: 'coord-1', runId: 'run-1', now: () => T0 + 1 });
        await resumed.page({ sourceId: 'dice', jobs: [teaser(), described()], saved: true });
        assert.equal((await records()).length, held.length, 'nothing is written: the stream holds the full text');
        // Dice gathered again after the text was saved: the newest saved copy is a teaser.
        const again = createListingStreamEmitter({ root, streamId: 'coord-1', runId: 'run-1', now: () => T0 + 2 });
        await again.page({ sourceId: 'dice', jobs: [teaser(), described(), teaser()], saved: true });
        assert.equal((await records()).length, held.length);

        // No usable send index: the replay writes the listing once, with its full text, not teaser-then-text.
        const written = [];
        const blind = createListingStreamEmitter({ root, streamId: 'coord-1', runId: 'run-1', now: () => T0 + 3, readIndex: async () => null,
          append: async (_root, _id, rows) => { written.push(...rows); return { appended: rows.length, skipped: 0 }; } });
        await blind.page({ sourceId: 'dice', jobs: [teaser(), described()], saved: true });
        assert.deepEqual(written.filter(r => r.type !== 'status').map(r => [r.type, r.job.description.length]), [['listing', full.length]]);

        // A run's end (or a Solve) sending the list row again changes nothing.
        const sent = await sendListingsToStream({ root, streamId: 'coord-1', runId: 'run-1', jobs: [teaser()], now: () => T0 + 4 });
        assert.equal(sent.listings + sent.updates, 0);
        assert.equal((await records()).length, held.length);

        // An unread row waits without text however long its list text is; the id never goes out.
        const unread = createListingStreamEmitter({ root, streamId: 'coord-2', runId: 'run-9', now: () => T0 });
        const [row] = await unread.page({ sourceId: 'dice', jobs: [{ ...described(), _diceId: id }] });
        assert.equal(row.description, '');
        assert.equal('_diceId' in row, false);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'search emitter: a real change to a Dice listing is still sent as an update',
    async run() {
      const root = tempRoot();
      try {
        const id = 'c215bb3f-a1e5-4d2d-99c8-2741f5498ebc';
        const row = text => ({ title: 'Process Engineer', company: 'Talent Advantage', location: 'San Antonio, TX', source: 'dice',
          url: `https://www.dice.com/job-detail/${id}`, description: text, snippet: text });
        const emitter = createListingStreamEmitter({ root, streamId: 'coord-1', runId: 'run-1', now: () => T0 });
        await emitter.page({ sourceId: 'dice', jobs: [{ ...row('x'.repeat(400)), _diceId: id }] });
        await emitter.update([row('First posted text. '.repeat(80))]);
        assert.equal(await emitter.update([row('The employer rewrote the posting. '.repeat(80))]), 1);
        // A detail read that found nothing longer (no internal id left) still sends the text it has.
        const other = createListingStreamEmitter({ root, streamId: 'coord-3', runId: 'run-1', now: () => T0 });
        const [sent] = await other.page({ sourceId: 'dice', jobs: [row('Short but complete posting.')] });
        assert.equal(sent.description, 'Short but complete posting.');
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'search emitter: a saved replay yields between slices and picks the newest copy across the whole call',
    async run() {
      const written = [];
      const emitter = createQueuedListingStreamEmitter({
        root: '/unused', streamId: 'big', runId: 'run-1', now: () => T0, readIndex: async () => null,
        append: async (_root, _id, rows) => { written.push(...rows); return { appended: rows.length, skipped: 0 }; },
      });
      const rows = Array.from({ length: 3000 }, (_, i) => job(i + 1, { snippet: `Posting ${i + 1}` }));
      // 10 and 2900 are copies of one listing, the later without text: 10 stays.
      rows[2899] = { ...job(10), snippet: '' };
      // 21 appears early without text and late with text: the later wins across slices.
      rows[20] = { ...job(21), snippet: '' };
      rows[1999] = { ...job(21), snippet: 'Described copy' };
      let probes = 0;
      let running = true;
      const probe = () => { if (!running) return; probes += 1; setImmediate(probe); };
      setImmediate(probe);
      const result = await emitter.page({ sourceId: 'indeed', jobs: rows, saved: true });
      running = false;
      await emitter.flush();
      assert.ok(probes >= 5, `saved replay should yield to the event loop between slices (probes: ${probes})`);
      const listings = written.filter(r => r.type === 'listing');
      assert.equal(result.length, listings.length);
      const copy21 = listings.filter(r => r.key === jobListingStreamKeyFor(job(21)));
      assert.equal(copy21.length, 1);
      assert.equal(copy21[0].job.snippet, 'Described copy');
      const copy10 = listings.filter(r => r.key === jobListingStreamKeyFor(job(10)));
      assert.equal(copy10.length, 1);
      assert.equal(copy10[0].job.snippet, 'Posting 10');
      const titles = listings.map(r => r.job.title);
      assert.equal(titles[0], 'Engineer 1');
      assert.equal(titles[titles.length - 1], 'Engineer 3000');
      assert.equal(written[written.length - 1].type, 'status');
      assert.equal(written.filter(r => r.type === 'status').length, 1);
    },
  },
  {
    name: 'search emitter: a non-saved page queues its append before yielding',
    async run() {
      let calls = 0;
      const emitter = createQueuedListingStreamEmitter({
        root: '/unused', streamId: 'sync', runId: 'run-1', now: () => T0,
        append: async () => { calls += 1; return { appended: 1, skipped: 0 }; },
      });
      const pending = emitter.page({ sourceId: 'indeed', jobs: [job(1, { snippet: 'Text' })] });
      assert.equal(calls, 1, 'append is called synchronously, before page() is awaited');
      await pending;
      await emitter.flush();
    },
  },
  {
    name: 'listing stream: only a non-US searchCountry changes the stream key, and both copies survive the board union',
    run() {
      const base = { jobkey: 'jk123', title: 'Data Analyst', company: 'Acme', url: 'https://x.com/a/1' };
      assert.equal(jobListingStreamKeyFor(base), 'jk123');
      assert.equal(jobListingStreamKeyFor({ ...base, searchCountry: 'US' }), 'jk123');
      assert.equal(jobListingStreamKeyFor({ ...base, searchCountry: '' }), 'jk123');
      assert.equal(jobListingStreamKeyFor({ ...base, searchCountry: 'CA' }), 'jk123|c:CA');
      assert.equal(boardListingKey(base), 'data analyst|acme|https://x.com/a/1');
      assert.equal(boardListingKey({ ...base, searchCountry: 'US' }), 'data analyst|acme|https://x.com/a/1');
      assert.equal(boardListingKey({ ...base, searchCountry: 'CA' }), 'data analyst|acme|https://x.com/a/1|c:CA');
      const unlinked = { title: 'Data Analyst', company: 'Acme', originHubId: 'h1', location: 'Toronto' };
      assert.equal(boardListingKey(unlinked), 'unlinked:h1|data analyst|acme|toronto');
      assert.equal(boardListingKey({ ...unlinked, searchCountry: 'CA' }), 'unlinked:h1|data analyst|acme|toronto|c:CA');
      const merged = unionScoredJobs([[{ ...base, searchCountry: 'CA', matchScore: 70 }, { ...base, searchCountry: 'US', matchScore: 60 }]]);
      assert.equal(merged.length, 2);
      assert.deepEqual(merged.map(j => j.searchCountry), ['CA', 'US']);
      assert.equal(unionScoredJobs([[{ ...base, matchScore: 70 }, { ...base, matchScore: 60 }]]).length, 1);
      assert.equal(moduleFingerprint([base]), '7:1:25002002');
    },
  },
  {
    name: 'applyLegacySearchCountry stamps only untagged rows of mapped origins, purely and idempotently',
    run() {
      const mk = (extra) => ({ title: 'Data Analyst', company: 'Acme', url: 'https://x.com/a/1', originHubId: 'h1', ...extra });
      const untagged = mk({});
      const tagged = mk({ searchCountry: 'US' });
      const other = mk({ originHubId: 'h2' });
      const rows = [untagged, tagged, other];
      const snapshot = JSON.stringify(rows);
      const out = applyLegacySearchCountry(rows, { h1: 'CA' });
      assert.equal(JSON.stringify(rows), snapshot);
      assert.notEqual(out[0], untagged);
      assert.equal(out[0].searchCountry, 'CA');
      assert.equal(untagged.searchCountry, undefined);
      assert.equal(out[1], tagged);
      assert.equal(out[2], other);
      const again = applyLegacySearchCountry(out, { h1: 'CA' });
      assert.equal(again[0], out[0]);
      assert.deepEqual(again, out);
      assert.equal(applyLegacySearchCountry(rows, { h1: 'US' })[0], untagged);
      assert.equal(applyLegacySearchCountry(rows, { h1: '' })[0], untagged);
      const member = { title: 'T', company: 'C', url: 'u', originMemberId: 'm1' };
      assert.equal(applyLegacySearchCountry([member], { m1: 'CA' })[0].searchCountry, 'CA');
    },
  },
  {
    name: 'legacy-stamped old CA row and new CA twin union to one row; CA and US copies stay two',
    run() {
      const base = { title: 'Data Analyst', company: 'Acme', url: 'https://x.com/a/1', originHubId: 'h1' };
      const oldRow = { ...base, matchScore: 70 };
      const newCa = { ...base, searchCountry: 'CA', matchScore: 75 };
      const newUs = { ...base, searchCountry: 'US', matchScore: 60 };
      assert.equal(unionScoredJobs([[oldRow, newCa]]).length, 2);
      const stamped = applyLegacySearchCountry([oldRow, newCa], { h1: 'CA' });
      const merged = unionScoredJobs([stamped]);
      assert.equal(merged.length, 1);
      assert.equal(boardListingKey(stamped[0]), boardListingKey(newCa));
      const cross = unionScoredJobs([applyLegacySearchCountry([oldRow, newUs], { h1: 'CA' })]);
      assert.equal(cross.length, 2);
      assert.deepEqual(cross.map(j => j.searchCountry).sort(), ['CA', 'US']);
    },
  },
];
