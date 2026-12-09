import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  JOB_LISTING_STREAM_RETENTION_MS,
  appendJobListingStreamRecords,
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
import { createListingStreamEmitter, sendListingsToStream } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';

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
];
