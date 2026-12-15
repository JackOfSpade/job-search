// BigQuery timings for the bug report (shared/electron/bigquery/bigQueryTimings.js;
// docs/bigquery-free-tier-report.md section 7 step 7): what each query, the
// table setup and the run-start reads cost in wall time, bounded and in memory.
// Also the opt-in replay-mirror cap override.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBigQueryClient } from '../../shared/electron/bigquery/bigQueryClient.js';
import {
  BIGQUERY_QUERY_TIMINGS_MAX, BIGQUERY_TIMINGS_MAX, bigQueryQueryTag, bigQueryTimings, bigQueryTimingsMarkdown,
  recordBigQueryTiming, resetBigQueryTimings, timeBigQuery,
} from '../../shared/electron/bigquery/bigQueryTimings.js';
import { AI_REPLAY_MIRROR_CAP_ENV, AI_REPLAY_MIRROR_PER_TASK_PER_DAY, aiReplayMirrorCap, mirrorAiReplaySample } from '../../shared/electron/bigquery/bigQueryStoreHooks.js';
import { configureBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { createListingArchiveRun } from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';

function fakeBigQuery({ fail = false } = {}) {
  const table = () => ({ async exists() { return [true]; }, async getMetadata() { return [{ schema: { fields: [] }, clustering: { fields: [] } }]; }, async setMetadata() { return []; } });
  return {
    dataset: () => ({ async exists() { return [true]; }, async getTables() { return [[]]; }, async createTable() { return []; }, table }),
    async createQueryJob() {
      if (fail) throw new Error('no route');
      return [{
        metadata: { statistics: { totalBytesProcessed: '0' } },
        async getMetadata() { return [{ statistics: { totalBytesProcessed: '1048576' } }]; },
        async getQueryResults(opts = {}) { return opts.autoPaginate === false ? [[{ a: 1 }, { a: 2 }], null] : [[{ a: 1 }, { a: 2 }, { a: 3 }]]; },
      }];
    },
  };
}

export default [{
  name: 'bigquery timings: a query is tagged by its leading comment, else by the first table it names',
  async run() {
    assert.equal(bigQueryQueryTag('-- files:versions\nSELECT 1'), 'files:versions');
    assert.equal(bigQueryQueryTag('  SELECT x FROM `p.d.listing_archive` WHERE 1'), 'listing_archive');
    assert.equal(bigQueryQueryTag('SELECT 1'), 'query');
  },
}, {
  name: 'bigquery timings: the client times each query and its one table setup; dry runs are not timed',
  async run() {
    resetBigQueryTimings();
    const client = createBigQueryClient({ bigquery: fakeBigQuery() });
    await client.ensureTables();
    await client.ensureTables();
    assert.deepEqual((await client.query({ query: '-- files:versions\nSELECT 1' })).rows.length, 3);
    await client.query({ query: 'SELECT 1', dryRun: true });
    const pages = [];
    assert.equal((await client.queryPages({ query: '-- hot_records:rebuild\nSELECT 1', onPage: rows => pages.push(rows) })).rows, 2);
    const { events, queries } = bigQueryTimings();
    assert.deepEqual(events.map(item => item.kind), ['ensure-tables'], 'table setup is timed once per client');
    assert.deepEqual(queries.map(item => [item.tag, item.ok, item.rows, item.bytes]), [['files:versions', true, 3, 1048576], ['hot_records:rebuild', true, 2, 1048576]]);
    const failing = createBigQueryClient({ bigquery: fakeBigQuery({ fail: true }) });
    await assert.rejects(failing.query({ query: '-- files:contents\nSELECT 1' }), /no route/);
    assert.deepEqual(bigQueryTimings().queries.at(-1), { ...bigQueryTimings().queries.at(-1), tag: 'files:contents', ok: false });
    const text = bigQueryTimingsMarkdown();
    assert.match(text, /## BigQuery Timings/);
    assert.match(text, /table setup \(ensureTables\): \d+ ms/);
    assert.match(text, /files:versions: 1× · min \d+ ms · median \d+ ms · max \d+ ms · 1\.05 MB processed/);
    assert.match(text, /files:contents: 1× .* 1 failed/);
  },
}, {
  name: 'bigquery timings: a query records its store and start; the report names the slowest run and when it started',
  async run() {
    resetBigQueryTimings();
    const client = createBigQueryClient({ bigquery: fakeBigQuery() });
    const before = Date.now();
    await client.query({ query: '-- files:contents\nSELECT 1', params: { store: 'job-listing-stream/2026-12-09' } });
    await client.query({ query: '-- files:versions\nSELECT 1', params: { store: 42 } });
    const [contents, versions] = bigQueryTimings().queries;
    assert.equal(contents.store, 'job-listing-stream/2026-12-09');
    assert.ok(contents.startedAt >= before && contents.startedAt <= Date.now(), 'startedAt is the wall clock at the start');
    assert.equal(versions.store, undefined, 'a store param that is not a string is not recorded');
    resetBigQueryTimings();
    const start = Date.parse('2026-12-09T18:16:34.000Z');
    recordBigQueryTiming({ kind: 'query', tag: 'files:contents', ms: 120, startedAt: start - 60000, store: 'other', ok: true });
    recordBigQueryTiming({ kind: 'query', tag: 'files:contents', ms: 83978, startedAt: start, store: 'job-listing-stream/2026-12-09', ok: false });
    recordBigQueryTiming({ kind: 'query', tag: 'files:versions', ms: 30 });
    const text = bigQueryTimingsMarkdown();
    assert.match(text, /files:contents: 2× .* max 83978 ms.* · 1 failed · slowest started 18:16:34 on job-listing-stream\/2026-12-09 \(failed\)/);
    assert.match(text, /files:versions: 1× · min 30 ms · median 30 ms · max 30 ms( · [\d.]+ MB processed)?\n/, 'a run recorded without a start shows no slowest line');
    assert.match(text, /Queries \(all 3 queries this process ran;/);
    assert.match(text, /archive snapshot \(fail-open, 60 s limit\) runs in the background and does not hold the run's start/);
    assert.doesNotMatch(text, /Run start: the archive snapshot/);
    resetBigQueryTimings();
    for (let n = 0; n < BIGQUERY_QUERY_TIMINGS_MAX + 1; n += 1) recordBigQueryTiming({ kind: 'query', tag: 'q', ms: n });
    assert.match(bigQueryTimingsMarkdown(), new RegExp(`Queries \\(last ${BIGQUERY_QUERY_TIMINGS_MAX};`), 'at the cap, older queries were dropped');
    resetBigQueryTimings();
  },
}, {
  name: 'bigquery timings: a query label is recorded and shown beside the slowest run; an unlabelled query renders as before',
  async run() {
    resetBigQueryTimings();
    const client = createBigQueryClient({ bigquery: fakeBigQuery() });
    await client.query({ query: '-- files:contents\nSELECT 1', params: { store: 'folder:x/y' }, label: 'fetch: 2026-12-15.jsonl' });
    await client.queryPages({ query: '-- hot_records:rebuild\nSELECT 1', onPage: () => {}, label: 'pages' });
    await client.query({ query: '-- files:versions\nSELECT 1' });
    const { queries } = bigQueryTimings();
    assert.equal(queries[0].label, 'fetch: 2026-12-15.jsonl');
    assert.equal(queries[1].label, 'pages');
    assert.equal('label' in queries[2], false, 'no label, none recorded');
    const text = bigQueryTimingsMarkdown();
    assert.match(text, /files:contents: 1× .* · slowest started \d\d:\d\d:\d\d on folder:x\/y \(fetch: 2026-12-15\.jsonl\)\n/);
    assert.match(text, /files:versions: 1× .* · slowest started \d\d:\d\d:\d\d\n/, 'an unlabelled query has no parentheses');
    resetBigQueryTimings();
    recordBigQueryTiming({ kind: 'query', tag: 'q', ms: 5, startedAt: 0, label: 'x'.repeat(300) });
    assert.equal(bigQueryTimings().queries[0].label.length, 160);
    resetBigQueryTimings();
  },
}, {
  name: 'bigquery timings: the median of an even count averages the two middle runs, and min shows the fastest',
  async run() {
    resetBigQueryTimings();
    recordBigQueryTiming({ kind: 'query', tag: 'hot_records:rebuild', ms: 3000, ok: true });
    recordBigQueryTiming({ kind: 'query', tag: 'hot_records:rebuild', ms: 1000, ok: true });
    recordBigQueryTiming({ kind: 'query', tag: 'files:versions', ms: 50, ok: true });
    recordBigQueryTiming({ kind: 'query', tag: 'files:versions', ms: 10, ok: true });
    recordBigQueryTiming({ kind: 'query', tag: 'files:versions', ms: 20, ok: true });
    const text = bigQueryTimingsMarkdown();
    assert.match(text, /hot_records:rebuild: 2× · min 1000 ms · median 2000 ms · max 3000 ms/);
    assert.match(text, /files:versions: 3× · min 10 ms · median 20 ms · max 50 ms/);
  },
}, {
  name: 'bigquery timings: bounded, never throws, and empty when nothing waited on BigQuery',
  async run() {
    resetBigQueryTimings();
    assert.equal(bigQueryTimingsMarkdown(), '');
    recordBigQueryTiming({ kind: 'not-a-kind', ms: 5 });
    recordBigQueryTiming(null);
    assert.deepEqual(bigQueryTimings(), { events: [], queries: [] });
    for (let n = 0; n < BIGQUERY_TIMINGS_MAX + 10; n += 1) recordBigQueryTiming({ kind: 'archive-snapshot', ms: n, rows: n });
    for (let n = 0; n < BIGQUERY_QUERY_TIMINGS_MAX + 10; n += 1) recordBigQueryTiming({ kind: 'query', tag: 'q', ms: n });
    const { events, queries } = bigQueryTimings();
    assert.equal(events.length, BIGQUERY_TIMINGS_MAX);
    assert.equal(queries.length, BIGQUERY_QUERY_TIMINGS_MAX);
    assert.equal(events[0].ms, 10, 'the oldest go first');
    assert.equal(await timeBigQuery({ kind: 'record-set-open', store: 'board-listings/x' }, async () => 7), 7);
    await assert.rejects(timeBigQuery({ kind: 'record-set-open', store: 'board-listings/y' }, async () => { throw new Error('down'); }), /down/);
    const opens = bigQueryTimings().events.filter(item => item.kind === 'record-set-open');
    assert.deepEqual(opens.map(item => [item.store, item.ok]), [['board-listings/x', true], ['board-listings/y', false]]);
    assert.match(bigQueryTimingsMarkdown(), /record set board-listings\/y open: \d+ ms · \*\*failed\*\*/);
    resetBigQueryTimings();
  },
}, {
  name: 'bigquery timings: an app-start open that waited for its store\'s lock says so, apart from a shared open that read nothing',
  async run() {
    resetBigQueryTimings();
    recordBigQueryTiming({ kind: 'app-start', ms: 22572, parts: [
      { store: 'folder:infinite-canvas-shared/job-streams', ms: 22509, source: 'shared', lockWaitMs: 22450 },
      { store: 'folder:infinite-canvas-shared/seen', ms: 300, source: 'bigquery', lockWaitMs: 40 },
      { store: 'folder:old-build', ms: 10, source: 'disk' },
    ] });
    const [start] = bigQueryTimings().events;
    assert.equal(start.parts[0].lockWaitMs, 22450);
    assert.equal('lockWaitMs' in start.parts[2], false, 'a part with no measured wait claims none');
    const text = bigQueryTimingsMarkdown();
    assert.match(text, /job-streams: 22509 ms \(shared; 22450 ms of it waiting for its lock\)/);
    assert.match(text, /seen: 300 ms \(bigquery\)\n/, 'a short lock wait is not named');
    assert.match(text, /old-build: 10 ms \(disk\)/);
    assert.match(text, /"shared" means another running app already holds that store/);
    resetBigQueryTimings();
  },
}, {
  name: 'bigquery timings: the run-start archive snapshot is timed, a run with no keys is not',
  async run() {
    resetBigQueryTimings();
    const load = async () => ({ ok: true, byListingKey: new Map([['k', { recordId: 'r' }]]), rows: 1 });
    const run = createListingArchiveRun({ runId: 'r1', sourceIds: ['indeed'], queries: ['designer'], load, mirrorActive: () => true });
    await run.startSnapshot();
    const none = createListingArchiveRun({ runId: 'r2', sourceIds: [], queries: [], load, mirrorActive: () => true });
    await none.startSnapshot();
    const snaps = bigQueryTimings().events.filter(item => item.kind === 'archive-snapshot');
    assert.equal(snaps.length, 1);
    assert.deepEqual([snaps[0].ok, snaps[0].rows, snaps[0].count], [true, 1, 1]);
    resetBigQueryTimings();
  },
}, {
  name: 'replay mirror: 12 a task a day unless the owner sets a whole-number override of 1-48',
  async run() {
    assert.equal(aiReplayMirrorCap({}), AI_REPLAY_MIRROR_PER_TASK_PER_DAY);
    assert.equal(aiReplayMirrorCap({ [AI_REPLAY_MIRROR_CAP_ENV]: '24' }), 24);
    for (const bad of ['0', '49', '2.5', 'many', '']) assert.equal(aiReplayMirrorCap({ [AI_REPLAY_MIRROR_CAP_ENV]: bad }), 12, bad);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-timings-'));
    try {
      configureBigQueryOutbox({ root: dir, app: 'test', now: () => 1800000000000 });
      const day = Date.parse('2026-11-27T12:00:00Z');
      const env = { [AI_REPLAY_MIRROR_CAP_ENV]: '20' };
      let queued = 0;
      for (let n = 0; n < 25; n += 1) queued += mirrorAiReplaySample(`/s/${n}.json`, { task: 'cap-override', at: day, text: String(n) }, { now: day, env });
      assert.equal(queued, 20);
    } finally {
      configureBigQueryOutbox({ root: null });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}];
