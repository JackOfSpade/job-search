import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bigQueryDedupKey,
  bigQueryRowLine,
  bigQueryTimeInRange,
  buildBigQueryRow,
  configureBigQueryOutbox,
  countBigQueryOutboxRows,
  enqueueBigQueryRows,
  flushBigQueryBuffer,
  flushBigQueryOutbox,
  readBigQueryOutboxState,
  setBigQueryOutboxLogger,
  stableStringify,
} from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { fileRows, jobsHistoryRows, listingStreamRows, mirrorListingStreamRecords, parseCsv, startBigQueryMirror, stopBigQueryMirror } from '../../shared/electron/bigquery/bigQueryMirror.js';
import { spawn } from 'node:child_process';
import { AI_REPLAY_MIRROR_PER_TASK_PER_DAY, boardListingEntries, mirrorAiReplaySample, mirrorRoleScreenVerdicts, roleScreenVerdictEntries, researchCacheEntries } from '../../shared/electron/bigquery/bigQueryStoreHooks.js';
import { BIGQUERY_TABLES, dedupViewSql } from '../../shared/electron/bigquery/bigQueryTables.js';
import { createBigQueryClient, loadFailureMessage } from '../../shared/electron/bigquery/bigQueryClient.js';
import { runBigQueryBackfill } from '../../shared/electron/bigquery/bigQueryBackfill.js';
import { onArchiveAppend, queryListingArchive, queryListingArchiveSnapshot, queryListingCoverage, ARCHIVE_APPEND_MAX_RECORDS } from '../../shared/electron/bigquery/listingArchiveStore.js';
import { appendJobListingStreamRecords } from '../../shared/electron/ipc/jobListingStream.js';
import { moveColdStores, TEST_RUN_QUIET_MS } from '../../shared/electron/bigquery/bigQueryColdMove.js';
import { configureAiRecording, recordAiReplaySample, recordAiUsage } from '../../shared/electron/ipc/aiReplaySamples.js';
import { jobAppBigQueryFolders, openBigQueryFolder, openJobAppBigQueryFolders, releaseBigQueryFolder } from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { bigQueryTimings, bigQueryTimingsMarkdown, resetBigQueryTimings } from '../../shared/electron/bigquery/bigQueryTimings.js';

function scratch() { return fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-store-')); }

function fakeLoader({ fail = null } = {}) {
  const calls = [];
  return {
    calls,
    async load({ table, filePath, jobId }) {
      const rows = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
      calls.push({ table, jobId, rows });
      if (fail) { const error = fail(calls.length); if (error) throw error; }
      return { ok: true };
    },
  };
}

const sampleRow = (n, extra = {}) => buildBigQueryRow('records', {
  identity: { n }, recordedAt: 1700000000000 + n, columns: { store: 'test', record_id: String(n), payload: { n, ...extra } },
});

async function withOutbox(fn) {
  const dir = scratch();
  try {
    configureBigQueryOutbox({ root: dir, app: 'test', now: () => 1800000000000 });
    return await fn(dir);
  } finally {
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// An in-memory BigQuery for the folder tests: loads append rows; the folder read
// returns the store's rows (the module picks the newest version itself).
function fakeFolderBigQuery({ failLoad = null, failQuery = null } = {}) {
  const rows = [];
  return {
    rows,
    tableRef: table => `\`${table}\``,
    async load({ table, filePath }) {
      if (failLoad) throw failLoad();
      if (table === 'folder_files') rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)));
      return { ok: true };
    },
    async query({ query, params }) {
      if (failQuery) throw failQuery();
      if (query.includes('UNNEST(@keys)')) return { rows: rows.filter(row => params.keys.includes(row.dedup_key)).map(row => ({ dedup_key: row.dedup_key })) };
      return { rows: rows.filter(row => row.store === params.store) };
    },
  };
}

async function withFolderOutbox(fn) {
  const dir = scratch();
  let clock = 1800000000000;
  try {
    configureBigQueryOutbox({ root: path.join(dir, 'shared'), app: 'test', now: () => (clock += 1000) });
    return await fn(dir);
  } finally {
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const readTree = dir => {
  const out = {};
  const visit = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full); else out[path.relative(dir, full)] = fs.readFileSync(full).toString('base64');
    }
  };
  visit(dir);
  return out;
};

export default [{
  name: 'bigquery: dedup keys ignore object key order; rows carry the envelope and reject unknown columns',
  run() {
    assert.equal(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
    assert.equal(bigQueryDedupKey('records', { a: 1, b: 2 }), bigQueryDedupKey('records', { b: 2, a: 1 }));
    assert.notEqual(bigQueryDedupKey('records', { a: 1 }), bigQueryDedupKey('files', { a: 1 }));
    const row = sampleRow(1);
    assert.match(row.dedup_key, /^[0-9a-f]{32}$/);
    assert.equal(row.recorded_at, new Date(1700000000001).toISOString());
    assert.ok(row.ingested_at);
    assert.throws(() => buildBigQueryRow('records', { columns: { store: 'x', nope: 1 } }), /not in BigQuery table/);
    assert.throws(() => buildBigQueryRow('no_such_table', {}), /Unknown BigQuery table/);
    for (const [name, spec] of Object.entries(BIGQUERY_TABLES)) {
      assert.deepEqual(spec.fields.slice(0, 4).map(field => field.name), ['dedup_key', 'recorded_at', 'ingested_at', 'app'], name);
      assert.ok(spec.clustering.every(field => spec.fields.some(f => f.name === field)), `${name} clusters on its own columns`);
    }
    assert.match(dedupViewSql('records', { projectId: 'p', datasetId: 'd' }), /PARTITION BY dedup_key/);
  },
}, {
  name: 'bigquery: row lines never carry lone surrogates (keys or values, any depth) or U+0000',
  run() {
    const bad = '\ud83d';
    const keyLine = bigQueryRowLine({ dedup_key: 'k', [`a${bad}b`]: 1, nested: [{ [`${bad}`]: { [`x${bad}`]: 'v' } }] });
    assert.equal(keyLine, '{"dedup_key":"k","a\ufffdb":1,"nested":[{"\ufffd":{"x\ufffd":"v"}}]}');
    const valueLine = bigQueryRowLine({ dedup_key: 'k', v: `x${bad}y`, deep: { list: [`${bad}`] } });
    assert.equal(valueLine, '{"dedup_key":"k","v":"x\ufffdy","deep":{"list":["\ufffd"]}}');
    const nulLine = bigQueryRowLine({ dedup_key: 'k', ['a\u0000b']: 'c\u0000d' });
    assert.equal(nulLine, '{"dedup_key":"k","a\ufffdb":"c\ufffdd"}');
    for (const line of [keyLine, valueLine, nulLine]) assert.doesNotMatch(line, /\\u(?:d[89a-f][0-9a-f]{2}|0000)/i);
    // A valid pair, and text that merely spells an escape, are untouched.
    const ordinary = { dedup_key: 'k', emoji: '\ud83d\ude00', text: 'a\\u0000b', n: [1, null, true], o: { z: 1, a: 2 } };
    assert.equal(bigQueryRowLine(ordinary), JSON.stringify(ordinary));
    assert.equal(bigQueryRowLine(ordinary), '{"dedup_key":"k","emoji":"\ud83d\ude00","text":"a\\\\u0000b","n":[1,null,true],"o":{"z":1,"a":2}}');
  },
}, {
  name: 'bigquery: a load that skips a bad row records where it was (no content) and keeps the row in failed/',
  async run() {
    await withOutbox(async (dir) => {
      const outbox = path.join(dir, 'bigquery-outbox');
      fs.mkdirSync(path.join(outbox, 'sealed'), { recursive: true });
      const good = JSON.stringify({ dedup_key: 'k1', v: 'ok' });
      const bad = JSON.stringify({ dedup_key: 'k2', ['\ud83dk']: 'secret-text', v: 'a\u0000b' });
      const name = 'records__2026-12-14T00-00-00-000Z__diag.ndjson';
      fs.writeFileSync(path.join(outbox, 'sealed', name), `${good}\n${bad}\n`);
      const rowErrors = [`JSON parsing error in row starting at position ${Buffer.byteLength(good) + 1}: Unexpected token`];
      const loader = { async load({ maxBadRecords }) {
        if (!maxBadRecords) throw Object.assign(new Error('too many errors'), { permanent: true, rowErrors });
        return { ok: true, badRecords: 1 };
      } };
      await flushBigQueryOutbox({ loader });
      const entry = (await readBigQueryOutboxState()).failedBatches[0];
      assert.deepEqual(entry.badRows, [{ line: 1, offset: Buffer.byteLength(good) + 1, length: Buffer.byteLength(bad), codePoints: ['d83d', '0000'] }]);
      assert.equal(JSON.stringify(entry).includes('secret-text'), false, 'no row content in the state');
      assert.equal(entry.partialBatchRetained, 'batch');
      assert.equal(fs.readFileSync(path.join(outbox, 'failed', name), 'utf8'), `${good}\n${bad}\n`);
    });
  },
}, {
  name: 'bigquery: hooks are no-ops until the outbox is configured',
  async run() {
    configureBigQueryOutbox({ root: null });
    assert.equal(enqueueBigQueryRows('records', [sampleRow(1)]), 0);
    assert.equal(mirrorListingStreamRecords('s', [{ v: 1, type: 'listing', at: 1, key: 'k', job: {} }]), 0);
    assert.equal(onArchiveAppend([{ recordId: 'a'.repeat(64), kind: 'card' }]), 0);
    assert.equal(await flushBigQueryBuffer(), 0);
  },
}, {
  name: 'bigquery: rows go buffer -> open file -> sealed batch -> load; loaded keys are never queued again',
  async run() {
    await withOutbox(async (dir) => {
      assert.equal(enqueueBigQueryRows('records', [sampleRow(1), sampleRow(2), sampleRow(1)]), 2, 'a duplicate in the same process is dropped');
      assert.equal(await flushBigQueryBuffer(), 2);
      assert.deepEqual(await countBigQueryOutboxRows(), { open: 2, sealed: 0, failed: 0, buffered: 0 });
      const loader = fakeLoader();
      const result = await flushBigQueryOutbox({ loader });
      assert.equal(result.loadedRows, 2);
      assert.equal(loader.calls.length, 1);
      assert.match(loader.calls[0].jobId, /^outbox_records_[0-9a-f]{40}_1$/);
      assert.deepEqual(await countBigQueryOutboxRows(), { open: 0, sealed: 0, failed: 0, buffered: 0 });
      const state = await readBigQueryOutboxState();
      assert.equal(state.loadedRowsByTable.records, 2);
      // A new process (fresh in-memory state) offering the same rows again.
      configureBigQueryOutbox({ root: dir, app: 'test', now: () => 1800000000000 });
      enqueueBigQueryRows('records', [sampleRow(1), sampleRow(3)]);
      assert.equal(await flushBigQueryBuffer(), 1, 'the seen file drops the row already loaded');
      await flushBigQueryOutbox({ loader });
      assert.deepEqual(loader.calls[1].rows.map(row => row.record_id), ['3']);
    });
  },
}, {
  name: 'bigquery: a transient failure keeps the batch and backs off; a retry reuses the same job id',
  async run() {
    await withOutbox(async () => {
      enqueueBigQueryRows('records', [sampleRow(1)]);
      const loader = fakeLoader({ fail: call => (call === 1 ? Object.assign(new Error('offline'), { code: 'ENOTFOUND' }) : null) });
      const first = await flushBigQueryOutbox({ loader });
      assert.equal(first.error, 'offline');
      const state = await readBigQueryOutboxState();
      assert.equal(state.failures, 1);
      assert.ok(state.nextAttemptAt > 1800000000000);
      assert.equal(state.lastError.message, 'offline');
      assert.equal((await countBigQueryOutboxRows()).sealed, 1);
      assert.equal((await flushBigQueryOutbox({ loader })).skipped, 'backoff');
      const second = await flushBigQueryOutbox({ loader, force: true });
      assert.equal(second.loadedRows, 1);
      assert.equal(loader.calls[0].jobId, loader.calls[1].jobId, 'a lost reply is found again, not loaded twice');
      assert.equal((await readBigQueryOutboxState()).failures, 0);
    });
  },
}, {
  name: 'bigquery: a rejected batch moves to failed/ and is kept; a failed job retries under a new id',
  async run() {
    await withOutbox(async (dir) => {
      enqueueBigQueryRows('records', [sampleRow(1)]);
      const rejecting = fakeLoader({ fail: () => Object.assign(new Error('bad row'), { permanent: true }) });
      const result = await flushBigQueryOutbox({ loader: rejecting });
      assert.equal(result.failedBatches, 1);
      assert.equal(fs.readdirSync(path.join(dir, 'bigquery-outbox', 'failed')).length, 1);
      assert.equal((await readBigQueryOutboxState()).failedBatches[0].rows, 1);

      enqueueBigQueryRows('records', [sampleRow(2)]);
      const retrying = fakeLoader({ fail: call => (call === 1 ? Object.assign(new Error('backend'), { retryWithNewJobId: true }) : null) });
      await flushBigQueryOutbox({ loader: retrying });
      await flushBigQueryOutbox({ loader: retrying, force: true });
      assert.match(retrying.calls[0].jobId, /_1$/);
      assert.match(retrying.calls[1].jobId, /_2$/);
    });
  },
}, {
  name: 'bigquery: an oversized batch is split on line boundaries before loading',
  async run() {
    await withOutbox(async () => {
      // U+2028/U+2029 stay raw inside JSON strings; a split must not break on them.
      enqueueBigQueryRows('records', Array.from({ length: 30 }, (_, n) => sampleRow(n, { pad: 'x'.repeat(200), text: 'a\u2028b\u2029c\r' })));
      const loader = fakeLoader();
      const result = await flushBigQueryOutbox({ loader, maxBatchBytes: 2000 });
      assert.ok(loader.calls.length > 3, `split into ${loader.calls.length} batches`);
      assert.equal(result.loadedRows, 30);
      assert.equal(new Set(loader.calls.flatMap(call => call.rows.map(row => row.record_id))).size, 30);
      assert.ok(loader.calls.every(call => call.rows.every(row => row.payload.text === 'a\u2028b\u2029c\r')));
    });
  },
}, {
  name: 'bigquery: job-stream rows fold re-emitted listings but keep every status line',
  run() {
    const listing = { v: 1, type: 'listing', at: 10, key: 'k1', runId: 'r', sourceId: 'indeed', query: 'q', queryIndex: 0, page: 2, job: { title: 'T', company: 'C', location: 'L', url: 'u' } };
    const [a] = listingStreamRows('s', [listing]);
    const [b] = listingStreamRows('s', [{ ...listing, at: 99 }]);
    const [c] = listingStreamRows('s', [{ ...listing, job: { ...listing.job, title: 'T2' } }]);
    assert.equal(a.dedup_key, b.dedup_key);
    assert.notEqual(a.dedup_key, c.dedup_key);
    assert.equal(a.title, 'T');
    assert.equal(a.page, 2);
    assert.equal(a.payload, listing);
    const status = { v: 1, type: 'status', at: 1, code: 'source-progress' };
    assert.notEqual(listingStreamRows('s', [status])[0].dedup_key, listingStreamRows('s', [{ ...status, at: 2 }])[0].dedup_key);
  },
}, {
  name: 'bigquery: jobs-history CSV rows parse quoted fields and keep their seen day',
  run() {
    assert.deepEqual(parseCsv('a,b\n"x, y","he said ""hi"""\r\n'), [['a', 'b'], ['x, y', 'he said "hi"']]);
    const rows = jobsHistoryRows('jobs.jobs-history.csv', 'seen_date,source,company,title,location,url\n2026-10-06,indeed,"Acme, Inc.",Dev,"Toronto,ON",https://x\n');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].seen_date, '2026-10-06');
    assert.equal(rows[0].recorded_at, '2026-10-06T00:00:00.000Z');
    assert.equal(rows[0].company, 'Acme, Inc.');
  },
}, {
  name: 'bigquery: store adapters ignore touch-only fields and keep position bookkeeping local',
  async run() {
    const [one] = roleScreenVerdictEntries([['t|title', 'match', 'ok', 1, null]]);
    const [two] = roleScreenVerdictEntries([['t|title', 'match', 'ok', 2, null]]);
    assert.deepEqual(one.identity, two.identity);
    assert.equal(roleScreenVerdictEntries([['snippet\u0002x', 'unclear', '', 1]])[0].type, 'snippet');
    assert.equal(researchCacheEntries([['k', { cachedAt: 5, result: { a: 1 } }]])[0].recordedAt, 5);
    assert.deepEqual(boardListingEntries([{ t: 'row', key: 'k' }, { t: 'pos', position: {} }]).map(entry => entry.type), ['row']);
    await withOutbox(async () => {
      assert.equal(mirrorRoleScreenVerdicts([['t|title', 'match', 'ok', 1, null]]), 1);
      assert.equal(mirrorRoleScreenVerdicts([['t|title', 'match', 'ok', 2, null]]), 0, 'a rewrite that only moved usedAt queues nothing');
      assert.equal(mirrorRoleScreenVerdicts([['t|title', 'mismatch', 'no', 3, null]]), 1);
      const day = Date.parse('2026-11-25T12:00:00Z');
      let queued = 0;
      for (let n = 0; n < AI_REPLAY_MIRROR_PER_TASK_PER_DAY + 5; n += 1) queued += mirrorAiReplaySample(`/s/${n}.json`, { task: 'cap-test', at: day, text: String(n) }, { now: day });
      assert.equal(queued, AI_REPLAY_MIRROR_PER_TASK_PER_DAY, 'replay samples are capped per task per day');
      assert.equal(mirrorAiReplaySample('/s/next.json', { task: 'cap-test', at: day, text: 'next' }, { now: day + 86400000 }), 1, 'a new day starts a new allowance');
    });
  },
}, {
  name: 'bigquery: large files split into ordered chunks that rebuild the file',
  run() {
    const body = 'abcdefghij'.repeat(25);
    const rows = fileRows('bug-reports', 'r.md', body, { chunkChars: 100, modifiedAt: 5 });
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map(row => row.chunk_index), [0, 1, 2]);
    assert.ok(rows.every(row => row.chunk_count === 3 && row.encoding === 'utf8' && row.size_bytes === 250));
    assert.equal(rows.map(row => row.content).join(''), body);
    const binary = fileRows('x', 'b.bin', Buffer.from([0, 1, 2]));
    assert.equal(binary[0].encoding, 'base64');
    assert.equal(Buffer.from(binary[0].content, 'base64').length, 3);
  },
}, {
  name: 'bigquery: the job-stream write site no longer mirrors to listing_events (the streams live in the files table, Store 3)',
  async run() {
    await withOutbox(async (dir) => {
      const records = [{ type: 'listing', key: 'k1', runId: 'r', sourceId: 'indeed', job: { title: 'A' } }];
      await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'stream-1', records, { now: 1800000000000 });
      await flushBigQueryBuffer();
      const loader = fakeLoader();
      await flushBigQueryOutbox({ loader });
      assert.deepEqual(loader.calls, [], 'nothing is queued: listing_events is a frozen archive');
      // The row builder stays for the backfill and the frozen table's readers.
      const [row] = listingStreamRows('stream-1', [{ v: 1, at: 1800000000000, ...records[0] }]);
      assert.equal(row.stream_id, 'stream-1');
      assert.equal(row.listing_key, 'k1');
      assert.equal(row.title, 'A');
    });
  },
}, {
  name: 'bigquery: backfill queues local stores with the same keys as the live hooks',
  async run() {
    await withOutbox(async (dir) => {
      const shared = path.join(dir, 'shared');
      const userData = path.join(dir, 'Job Board');
      fs.mkdirSync(path.join(shared, 'job-streams', 'abc'), { recursive: true });
      fs.writeFileSync(path.join(shared, 'job-streams', 'abc', 'stream.json'), JSON.stringify({ streamId: 'stream-1' }));
      fs.writeFileSync(path.join(shared, 'job-streams', 'abc', '2026-11-24.jsonl'), `${JSON.stringify({ v: 1, type: 'listing', at: 1, key: 'k1', job: {} })}\n{torn`);
      fs.writeFileSync(path.join(shared, 'jobs.jobs-history.csv'), 'seen_date,source,company,title,location,url\n2026-10-06,indeed,A,B,C,https://x\n');
      fs.mkdirSync(path.join(userData, 'bug-reports'), { recursive: true });
      fs.writeFileSync(path.join(userData, 'bug-reports', 'bug-report-1.md'), '# report');
      fs.writeFileSync(path.join(userData, 'job-role-screen-verdicts.json'), JSON.stringify({ version: 3, entries: [['t|x', 'match', 'r', 1, null]] }));
      const counts = await runBigQueryBackfill({ sharedRoot: shared, userDataDirs: [userData] });
      assert.deepEqual(counts, { listing_events: 1, jobs_history: 1, files: 1, records: 1 });
      // The live hook offering the same verdict afterwards queues nothing new.
      assert.equal(mirrorRoleScreenVerdicts([['t|x', 'match', 'r', 9, null]]), 0);
      assert.ok((await readBigQueryOutboxState()).backfill.lastRunAt);
    });
  },
}, {
  name: 'bigquery: onArchiveAppend routes archive and coverage records, folds repeats by recordId and skips bad records',
  async run() {
    await withOutbox(async () => {
      const id = n => `${n}`.padStart(64, 'a');
      const card = { recordId: id(1), schemaVersion: 2, kind: 'card', platform: 'glassdoor', searchKey: 'sk1', key: 'L1', contentHash: 'h1', scrapedAt: '2026-11-20T10:00:00Z', card: { title: 'T' } };
      const coverage = { recordId: id(2), kind: 'coverage', platform: 'glassdoor', searchKey: 'sk1', coveredFrom: '2026-11-01', coveredTo: '2026-11-07', scrapedAt: 1795000000000 };
      assert.equal(onArchiveAppend([card, coverage, { kind: 'card' }, null, { recordId: 'short' }]), 2);
      assert.equal(onArchiveAppend([card]), 0, 'a repeated recordId is dropped');
      assert.equal(onArchiveAppend('not a list'), 0);
      assert.equal(onArchiveAppend(Array.from({ length: ARCHIVE_APPEND_MAX_RECORDS + 3 }, (_, n) => ({ recordId: id(`9${n}`), kind: 'sighting' }))), ARCHIVE_APPEND_MAX_RECORDS, 'one call is bounded');
      const loader = fakeLoader();
      await flushBigQueryOutbox({ loader });
      const byTable = Object.fromEntries(loader.calls.map(call => [call.table, call.rows]));
      const archived = byTable.listing_archive.find(row => row.dedup_key === id(1));
      assert.equal(archived.schema_version, 2);
      assert.equal(archived.listing_key, 'L1');
      assert.equal(archived.record_kind, 'card');
      assert.equal(archived.recorded_at, '2026-11-20T10:00:00.000Z');
      assert.deepEqual(archived.record, card);
      const [covered] = byTable.listing_coverage;
      assert.equal(covered.dedup_key, id(2));
      assert.equal(covered.schema_version, 1, 'schema version defaults to 1');
      assert.deepEqual([covered.covered_from, covered.covered_to], ['2026-11-01', '2026-11-07']);
    });
    const seen = [];
    const client = { tableRef: name => `\`p.d.${name}\``, async query(options) { seen.push(options); return { rows: [{ record: '{"recordId":"x"}' }] }; } };
    assert.deepEqual(await queryListingArchive({ searchKey: 'sk1', from: '2026-11-01', kinds: ['card'], client }), [{ recordId: 'x' }]);
    assert.match(seen[0].query, /`p\.d\.listing_archive`[\s\S]*QUALIFY ROW_NUMBER\(\) OVER \(PARTITION BY dedup_key ORDER BY ingested_at\) = 1/, 'the base table, deduped by key');
    assert.doesNotMatch(seen[0].query, /_dedup`/);
    assert.deepEqual([seen[0].params.from, seen[0].params.to, seen[0].params.kinds], ['2026-11-01', null, ['card']]);
    await queryListingArchive({ searchKey: 'sk1', client });
    assert.deepEqual(seen[1].params.kinds, [], 'no kind filter is an empty array (the client cannot type a null array)');
    assert.deepEqual(await queryListingCoverage({ searchKey: 'sk1', to: '2026-11-30', client }), [{ recordId: 'x' }]);
    assert.match(seen[2].query, /`p\.d\.listing_coverage`[\s\S]*QUALIFY/);
    assert.doesNotMatch(seen[2].query, /_dedup`/);
    await assert.rejects(queryListingArchive({ client }), /search key/);
  },
}, {
  name: 'bigquery: the archive snapshot returns the latest record per listing key and fails open on error or timeout',
  async run() {
    const seen = [];
    const ok = { tableRef: name => `\`p.d.${name}\``, async query(options) { seen.push(options); return { rows: [{ listing_key: 'L1', record: '{"recordId":"r1"}' }, { listing_key: 'L2', record: 'not json' }] }; } };
    const snap = await queryListingArchiveSnapshot({ platform: 'glassdoor', listingKeys: ['L1', 'L1', 'L2'], since: '2026-11-01', client: ok });
    assert.equal(snap.ok, true);
    assert.deepEqual([...snap.byListingKey.entries()], [['L1', { recordId: 'r1' }]]);
    assert.deepEqual(seen[0].params.listingKeys, ['L1', 'L2']);
    assert.deepEqual(seen[0].params.searchKeys, []);
    assert.equal(seen[0].params.since, '2026-11-01T00:00:00.000Z');
    assert.match(seen[0].query, /PARTITION BY listing_key ORDER BY scraped_at DESC/);
    assert.ok(seen[0].jobTimeoutMs >= 1000 && seen[0].maximumBytesBilled > 0, 'the query is bounded server-side too');

    const failing = { tableRef: n => n, async query() { throw new Error('Could not load the default credentials'); } };
    const failed = await queryListingArchiveSnapshot({ platform: 'glassdoor', searchKeys: ['sk'], client: failing });
    assert.equal(failed.ok, false);
    assert.equal(failed.byListingKey.size, 0);
    assert.match(failed.error, /credentials/);

    const hanging = { tableRef: n => n, query: () => new Promise(() => {}) };
    const started = Date.now();
    const slow = await queryListingArchiveSnapshot({ platform: 'glassdoor', listingKeys: ['L1'], timeoutMs: 50, client: hanging });
    assert.equal(slow.ok, false);
    assert.match(slow.error, /timed out/);
    assert.ok(Date.now() - started < 2000);

    const throwingRef = { tableRef() { throw new Error('boom'); }, query: async () => ({ rows: [] }) };
    assert.equal((await queryListingArchiveSnapshot({ platform: 'x', listingKeys: ['a'], client: throwingRef })).ok, false, 'never throws');
    assert.equal((await queryListingArchiveSnapshot({ listingKeys: ['a'], client: ok })).ok, false, 'a platform is required');
    assert.equal((await queryListingArchiveSnapshot({ platform: 'x', client: ok })).byListingKey.size, 0);
    assert.equal(seen.length, 1, 'no keys means no query');
  },
}, {
  name: 'bigquery: cold stores move off disk only once every row is found in BigQuery',
  async run() {
    await withOutbox(async (dir) => {
      const userData = path.join(dir, 'Job Board');
      const runs = path.join(dir, 'ai-test-runs');
      fs.mkdirSync(path.join(userData, 'ai-replay-samples', 'job-scoring'), { recursive: true });
      fs.mkdirSync(path.join(userData, 'official-postings'), { recursive: true });
      fs.writeFileSync(path.join(userData, 'claude-task-usage.jsonl'), `${JSON.stringify({ at: '2026-11-25T00:00:00Z', task: 'a' })}\n`);
      fs.writeFileSync(path.join(userData, 'official-postings', 'judgments.jsonl'), `${JSON.stringify({ at: 1, choice: 'x' })}\n`);
      fs.writeFileSync(path.join(userData, 'ai-replay-samples', 'job-scoring', 's1.json'), `${JSON.stringify({ at: '2026-11-25T00:00:00Z', task: 'job-scoring', text: 't' })}\n`);
      fs.mkdirSync(path.join(runs, 'old-run'), { recursive: true });
      fs.mkdirSync(path.join(runs, 'live-run'), { recursive: true });
      fs.writeFileSync(path.join(runs, 'old-run', 'results.jsonl'), 'r\n');
      fs.writeFileSync(path.join(runs, 'live-run', 'results.jsonl'), 'r\n');
      const now = Date.now();
      const old = (now - TEST_RUN_QUIET_MS - 60000) / 1000;
      fs.utimesSync(path.join(runs, 'old-run', 'results.jsonl'), old, old);
      const loaded = new Set();
      const loader = { async load({ filePath }) { for (const line of fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean)) loaded.add(JSON.parse(line).dedup_key); return { ok: true }; } };
      // During the first move one row is missing from BigQuery (a lost load): that file must stay.
      let lost = null;
      let losing = true;
      const client = {
        tableRef: name => name,
        async query({ params }) {
          let rows = params.keys.filter(key => loaded.has(key)).map(key => ({ dedup_key: key }));
          if (losing && lost === null && rows.length) lost = rows.pop().dedup_key;
          if (losing) rows = rows.filter(row => row.dedup_key !== lost);
          return { rows };
        },
      };
      const first = await moveColdStores({ userDataDirs: [userData], aiTestRunsDirs: [runs], loader, client, now });
      losing = false;
      assert.equal(first.files, 4, 'usage, judgments, sample and the quiet run file');
      assert.equal(first.kept, 1);
      assert.equal(first.deleted, 3);
      assert.ok(fs.existsSync(path.join(runs, 'live-run', 'results.jsonl')), 'a run touched recently stays');
      assert.ok(!fs.existsSync(path.join(userData, 'claude-task-usage.jsonl')));
      const second = await moveColdStores({ userDataDirs: [userData], aiTestRunsDirs: [runs], loader, client, now });
      assert.equal(second.kept, 0);
      assert.equal(second.deleted, 1, 'the kept file goes once its rows are found');
      assert.ok(!fs.existsSync(path.join(runs, 'old-run')), 'emptied run folders are removed');
    });
  },
}, {
  name: 'bigquery: cold move finds a key stored under an older recorded_at (same answer as the unbounded key lookup)',
  async run() {
    await withOutbox(async (dir) => {
      const runs = path.join(dir, 'ai-test-runs');
      const file = path.join(runs, 'old-run', 'results.jsonl');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const now = Date.now();
      const t1 = (now - TEST_RUN_QUIET_MS - 10 * 86400000) / 1000;
      const t2 = (now - TEST_RUN_QUIET_MS - 60000) / 1000;
      // BigQuery: dedup_key -> stored recorded_at, as the loader wrote it.
      const stored = new Map();
      const loader = { async load({ filePath }) { for (const line of fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean)) { const row = JSON.parse(line); stored.set(row.dedup_key, Date.parse(row.recorded_at)); } return { ok: true }; } };
      const queries = [];
      // Answers each query by its own WHERE clause.
      const client = {
        tableRef: name => name,
        async query({ query, params }) {
          queries.push(query);
          const bounded = /recorded_at BETWEEN/.test(query);
          const rows = params.keys.filter(key => stored.has(key) && (!bounded || (stored.get(key) >= params.lo && stored.get(key) <= params.hi))).map(key => ({ dedup_key: key }));
          return { rows };
        },
      };
      // Day 1: mirrored with mtime T1.
      fs.writeFileSync(file, 'same bytes\n');
      fs.utimesSync(file, t1, t1);
      const first = await moveColdStores({ aiTestRunsDirs: [runs], loader, client, now });
      assert.equal(first.deleted, 1);
      assert.equal(stored.size, 1);
      // Restored with the same bytes but mtime T2: same key, the outbox drops the re-offered row.
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'same bytes\n');
      fs.utimesSync(file, t2, t2);
      queries.length = 0;
      const second = await moveColdStores({ aiTestRunsDirs: [runs], loader, client, now });
      assert.equal(stored.size, 1, 'the key was not loaded again');
      assert.ok(Math.abs([...stored.values()][0] - t1 * 1000) < 1000, 'still stored under T1, outside the T2 window');
      assert.ok(queries.some(q => /recorded_at BETWEEN/.test(q)), 'the bounded query runs first');
      assert.ok(queries.some(q => q.includes('cold-move:present-any-time')), 'then the unbounded lookup for the keys it missed');
      assert.equal(second.kept, 0, 'found, as the old key-only lookup would');
      assert.equal(second.deleted, 1);
      assert.ok(!fs.existsSync(file));
      // Nothing missed by the bounded query means no second query.
      fs.mkdirSync(path.join(runs, 'r2'), { recursive: true });
      fs.writeFileSync(path.join(runs, 'r2', 'a.jsonl'), 'new\n');
      fs.utimesSync(path.join(runs, 'r2', 'a.jsonl'), t2, t2);
      queries.length = 0;
      const third = await moveColdStores({ aiTestRunsDirs: [runs], loader, client, now });
      assert.equal(third.deleted, 1);
      assert.equal(queries.length, 1, 'only the bounded query when it finds every key');
    });
  },
}, {
  name: 'bigquery: while the mirror runs, AI usage and replay samples are written to BigQuery only',
  async run() {
    await withOutbox(async (dir) => {
      const userData = path.join(dir, 'Job Search');
      fs.mkdirSync(userData, { recursive: true });
      configureAiRecording({ userData });
      try {
        assert.equal(recordAiUsage({ at: '2026-11-25T00:00:00Z', task: 'job-scoring' }), null);
        assert.equal(recordAiReplaySample({ at: '2026-11-25T00:00:00Z', task: 'job-scoring', text: 'prompt', answer: 'a' }), null);
        assert.deepEqual(fs.readdirSync(userData), [], 'no local file');
        const loader = fakeLoader();
        await flushBigQueryOutbox({ loader });
        assert.deepEqual(loader.calls[0].rows.map(row => row.store).sort(), ['ai-replay-samples', 'claude-task-usage']);
      } finally { configureAiRecording({ userData: null }); }
    });
  },
}, {
  name: 'bigquery: on app start, a crash-left outbox is loaded and emptied (torn lines dropped, leftovers removed)',
  async run() {
    const dir = scratch();
    const outbox = path.join(dir, 'bigquery-outbox');
    try {
      for (const sub of ['open', 'sealed', 'failed', 'seen']) fs.mkdirSync(path.join(outbox, sub), { recursive: true });
      const line = n => JSON.stringify(sampleRow(n));
      // Open rows whose last append was torn by a crash, a sealed batch never loaded,
      // an interrupted split part and an interrupted state write.
      fs.writeFileSync(path.join(outbox, 'open', 'records.ndjson'), `${line(1)}\n${line(2).slice(0, 40)}`);
      fs.writeFileSync(path.join(outbox, 'sealed', 'records__2026-11-26T00-00-00-000Z__aaaa.ndjson'), `${line(3)}\n${line(4)}\n`);
      fs.writeFileSync(path.join(outbox, 'sealed', 'records__2026-11-26T00-00-00-000Z__bbbb.ndjson.partial'), line(5).slice(0, 10));
      fs.writeFileSync(path.join(outbox, 'state.json'), JSON.stringify({ failures: 7, nextAttemptAt: Date.now() + 3600000 }));
      fs.writeFileSync(path.join(outbox, 'state.json.999.abcd.tmp'), '{');
      // An interrupted sanitize rewrite and an interrupted schema-version write.
      fs.writeFileSync(path.join(outbox, 'sealed', 'records__2026-11-26T00-00-00-000Z__cccc.ndjson.999.clean'), line(7));
      fs.writeFileSync(path.join(outbox, 'bigquery-schema.json.999.abcd.tmp'), '{');
      const loader = fakeLoader();
      const warnings = [];
      assert.equal(await startBigQueryMirror({ root: dir, app: 'test', loader, firstFlushDelayMs: 1, logger: { warn: m => warnings.push(m) } }), true);
      // The app keeps writing after the crash: the new row starts on a fresh line.
      enqueueBigQueryRows('records', [sampleRow(6)]);
      for (let i = 0; i < 100 && loader.calls.length < 2; i += 1) await new Promise(resolve => setTimeout(resolve, 20));
      await flushBigQueryOutbox({ loader, force: true });
      await stopBigQueryMirror();
      const loadedIds = loader.calls.flatMap(call => call.rows.map(row => row.record_id)).sort();
      assert.deepEqual(loadedIds, ['1', '3', '4', '6'], 'every whole row loads once, despite the backoff the crashed session left');
      for (const sub of ['open', 'sealed', 'failed']) assert.deepEqual(fs.readdirSync(path.join(outbox, sub)), [], `${sub}/ is empty`);
      assert.ok(!fs.existsSync(path.join(outbox, 'state.json.999.abcd.tmp')));
      assert.ok(!fs.existsSync(path.join(outbox, 'bigquery-schema.json.999.abcd.tmp')));
      const state = JSON.parse(fs.readFileSync(path.join(outbox, 'state.json'), 'utf8'));
      assert.equal(state.droppedBrokenLines, 1);
      assert.equal(state.failures, 0);
      assert.ok(warnings.some(m => /broken line/.test(m)));
    } finally {
      await stopBigQueryMirror();
      configureBigQueryOutbox({ root: null });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'bigquery: a buffer flush that fails part way puts back only the tables it did not write',
  async run() {
    await withOutbox(async (dir) => {
      const outbox = path.join(dir, 'bigquery-outbox');
      enqueueBigQueryRows('records', [sampleRow(1)]);
      enqueueBigQueryRows('jobs_history', jobsHistoryRows('jobs.jobs-history.csv', 'url,seen_date\nhttps://example.test/1,2026-11-01\n'));
      // The second table's open file cannot be appended to.
      fs.mkdirSync(path.join(outbox, 'open', 'jobs_history.ndjson'), { recursive: true });
      await assert.rejects(flushBigQueryBuffer());
      fs.rmSync(path.join(outbox, 'open', 'jobs_history.ndjson'), { recursive: true, force: true });
      assert.equal(await flushBigQueryBuffer(), 1, 'only the unwritten table is retried');
      const lines = file => fs.readFileSync(path.join(outbox, 'open', file), 'utf8').split('\n').filter(Boolean).length;
      assert.equal(lines('records.ndjson'), 1, 'the written table is not appended twice');
      assert.equal(lines('jobs_history.ndjson'), 1);
    });
  },
}, {
  name: 'bigquery: two apps starting at once load each outbox batch once',
  async run() {
    const dir = scratch();
    const outbox = path.join(dir, 'bigquery-outbox');
    try {
      fs.mkdirSync(path.join(outbox, 'sealed'), { recursive: true });
      for (const id of ['a', 'b', 'c']) fs.writeFileSync(path.join(outbox, 'sealed', `records__2026-11-26T00-00-00-000Z__${id}.ndjson`), `${JSON.stringify(sampleRow(id.charCodeAt(0)))}\n`);
      const moduleUrl = new URL('../../shared/electron/bigquery/bigQueryOutbox.js', import.meta.url).href;
      const child = path.join(dir, 'app.mjs');
      const log = path.join(dir, 'loads.log');
      fs.writeFileSync(child, `
        import fs from 'node:fs';
        const { configureBigQueryOutbox, flushBigQueryOutbox } = await import(${JSON.stringify(moduleUrl)});
        configureBigQueryOutbox({ root: process.argv[2] });
        const loader = { async load({ jobId }) { await new Promise(r => setTimeout(r, 150)); fs.appendFileSync(process.argv[3], jobId + '\\n'); return { ok: true }; } };
        const result = await flushBigQueryOutbox({ loader, force: true });
        process.stdout.write(JSON.stringify(result));
      `);
      const run = () => new Promise((resolve, reject) => {
        const proc = spawn(process.execPath, [child, dir, log], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = ''; let err = '';
        proc.stdout.on('data', d => { out += d; });
        proc.stderr.on('data', d => { err += d; });
        proc.on('exit', code => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
      });
      const results = await Promise.all([run(), run()]);
      const jobs = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
      assert.equal(jobs.length, 3, `loads: ${jobs.join(', ')}; results: ${JSON.stringify(results)}`);
      assert.equal(new Set(jobs).size, 3);
      assert.deepEqual(fs.readdirSync(path.join(outbox, 'sealed')), []);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
}, {
  name: 'bigquery: a permanently failing batch never wedges the queue',
  async run() {
    await withOutbox(async (dir) => {
      const outbox = path.join(dir, 'bigquery-outbox');
      fs.mkdirSync(path.join(outbox, 'sealed'), { recursive: true });
      const batch = (id, n) => fs.writeFileSync(path.join(outbox, 'sealed', `records__2026-11-26T00-00-00-000Z__${id}.ndjson`), `${JSON.stringify(sampleRow(n))}\n`);
      batch('a-bad', 1);
      batch('b-skipbad', 2);
      batch('c-good', 3);
      const loads = [];
      const loader = {
        async load({ filePath, jobId, maxBadRecords }) {
          loads.push({ name: path.basename(filePath), jobId, maxBadRecords });
          if (filePath.includes('a-bad')) throw Object.assign(new Error('JSON parsing error'), { permanent: true });
          if (filePath.includes('b-skipbad') && !maxBadRecords) throw Object.assign(new Error('too many errors — JSON parsing error in row starting at position 9'), { permanent: true, rowErrors: ['JSON parsing error in row starting at position 9'] });
          return { ok: true, badRecords: filePath.includes('b-skipbad') ? 1 : 0 };
        },
      };
      const warnings = [];
      setBigQueryOutboxLogger({ warn: m => warnings.push(m) });
      let result;
      try { result = await flushBigQueryOutbox({ loader }); } finally { setBigQueryOutboxLogger(null); }
      const skipLine = warnings.find(m => m.includes('b-skipbad'));
      assert.match(skipLine, /loaded 0 of 1 rows of records and skipped 1 unreadable row\(s\): JSON parsing error in row starting at position 9$/, 'a skip-bad load is not logged as a failure');
      assert.doesNotMatch(skipLine, /could not be loaded/);
      assert.match(warnings.find(m => m.includes('a-bad')), /could not be loaded: JSON parsing error/, 'a batch moved to failed/ keeps the failure wording');
      assert.equal(result.error, undefined);
      assert.equal(result.loadedBatches, 2, 'the batch after the bad one still loads');
      assert.equal(result.failedBatches, 1);
      assert.equal(result.skippedBadRows, 1);
      assert.deepEqual(loads.filter(l => l.name.includes('a-bad')).map(l => Boolean(l.maxBadRecords)), [false, true], 'retried once skipping bad rows');
      assert.match(loads.find(l => l.maxBadRecords)?.jobId, /_skipbad$/);
      assert.deepEqual(fs.readdirSync(path.join(outbox, 'sealed')), []);
      assert.deepEqual(fs.readdirSync(path.join(outbox, 'failed')), ['records__2026-11-26T00-00-00-000Z__a-bad.ndjson', 'records__2026-11-26T00-00-00-000Z__b-skipbad.ndjson'], 'both the unloadable batch and the partially loaded one (bad rows skipped) are kept aside for diagnosis, inside its cap');
      const state = await readBigQueryOutboxState();
      assert.equal(state.failedBatches.length, 2, 'both problems are recorded');
      assert.ok(state.failedBatches.some(entry => entry.loadedSkippingBadRows && entry.badRecords === 1));
      const again = await flushBigQueryOutbox({ loader });
      assert.equal(again.loadedBatches + again.failedBatches, 0, 'the failed batch is not retried forever');
    });
  },
}, {
  name: 'bigquery: a batch too large to keep leaves its rejected row in failed/',
  async run() {
    await withOutbox(async (dir) => {
      const outbox = path.join(dir, 'bigquery-outbox');
      fs.mkdirSync(path.join(outbox, 'sealed'), { recursive: true });
      const good = JSON.stringify(sampleRow(1, { pad: 'x'.repeat(33 * 1024 * 1024) }));
      const bad = JSON.stringify(sampleRow(2));
      const name = 'records__2026-11-26T00-00-00-000Z__big.ndjson';
      fs.writeFileSync(path.join(outbox, 'sealed', name), `${good}\n${bad}\n`);
      const rowErrors = [`JSON parsing error in row starting at position ${Buffer.byteLength(good) + 1}: Unexpected token`];
      const loader = { async load({ maxBadRecords }) {
        if (!maxBadRecords) throw Object.assign(new Error('too many errors'), { permanent: true, rowErrors });
        return { ok: true, badRecords: 1 };
      } };
      await flushBigQueryOutbox({ loader, maxBatchBytes: 80 * 1024 * 1024 });
      assert.deepEqual(fs.readdirSync(path.join(outbox, 'failed')), [`${name}.rejected`]);
      assert.equal(fs.readFileSync(path.join(outbox, 'failed', `${name}.rejected`), 'utf8'), `${bad}\n`);
      assert.equal((await readBigQueryOutboxState()).failedBatches[0].partialBatchRetained, 'rows');
    });
  },
}, {
  name: 'bigquery: the outbox stops growing at its size cap and counts what it dropped',
  async run() {
    const dir = scratch();
    try {
      configureBigQueryOutbox({ root: dir, app: 'test', now: () => 1800000000000, maxBytes: 3000 });
      enqueueBigQueryRows('records', Array.from({ length: 40 }, (_, n) => sampleRow(n, { pad: 'x'.repeat(100) })));
      const written = await flushBigQueryBuffer();
      assert.ok(written > 0 && written < 40, `wrote ${written} of 40`);
      const size = fs.readdirSync(path.join(dir, 'bigquery-outbox', 'open')).reduce((sum, name) => sum + fs.statSync(path.join(dir, 'bigquery-outbox', 'open', name)).size, 0);
      assert.ok(size <= 3000, `outbox is ${size} bytes`);
      assert.equal((await readBigQueryOutboxState()).droppedRows, 40 - written);
    } finally {
      configureBigQueryOutbox({ root: null });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'bigquery folders: a folder pushed at quit is deleted, then rebuilt from BigQuery at the next start (edits and deletions too)',
  async run() {
    await withFolderOutbox(async (dir) => {
      const client = fakeFolderBigQuery();
      const spec = { store: 'folder:test/official-postings', dir: path.join(dir, 'Job Board', 'official-postings') };
      const options = { client, pid: 101, isAlive: () => true };
      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      fs.mkdirSync(path.join(spec.dir, 'aliases'), { recursive: true });
      fs.writeFileSync(path.join(spec.dir, 'aliases', 'a.json'), '{"a":1}');
      fs.writeFileSync(path.join(spec.dir, 'binary.bin'), Buffer.from([0, 1, 2, 255]));
      fs.writeFileSync(path.join(spec.dir, 'gone.txt'), 'remove me');
      fs.writeFileSync(path.join(spec.dir, '.x.tmp'), 'scratch');
      const first = readTree(spec.dir);
      delete first['.x.tmp'];
      const pushed = await releaseBigQueryFolder(spec, options);
      assert.equal(pushed.outcome, 'pushed');
      assert.equal(fs.existsSync(spec.dir), false, 'the local copy is gone once BigQuery holds it');

      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      assert.deepEqual(readTree(spec.dir), first, 'rebuilt byte for byte, without scratch files');
      fs.writeFileSync(path.join(spec.dir, 'aliases', 'a.json'), '{"a":2}');
      fs.rmSync(path.join(spec.dir, 'gone.txt'));
      const second = await releaseBigQueryFolder(spec, options);
      assert.equal(second.outcome, 'pushed');
      assert.equal(second.pushed, 2, 'one changed file and one tombstone; the unchanged file is not pushed again');

      await openBigQueryFolder(spec, options);
      assert.equal(fs.readFileSync(path.join(spec.dir, 'aliases', 'a.json'), 'utf8'), '{"a":2}');
      assert.equal(fs.existsSync(path.join(spec.dir, 'gone.txt')), false);
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'unchanged');
      assert.equal(fs.existsSync(spec.dir), false);
    });
  },
}, {
  name: 'bigquery folders: only the last app to quit pushes; a shared folder stays while the other job app runs',
  async run() {
    await withFolderOutbox(async (dir) => {
      const client = fakeFolderBigQuery();
      const [snapshots] = jobAppBigQueryFolders({ sharedRoot: path.join(dir, 'shared'), userData: path.join(dir, 'Job Board') });
      assert.equal(snapshots.shared, true);
      const isAlive = () => true;
      assert.equal((await openBigQueryFolder(snapshots, { client, pid: 1, isAlive })).source, 'bigquery');
      fs.mkdirSync(snapshots.dir, { recursive: true });
      fs.writeFileSync(path.join(snapshots.dir, 's.json'), '{}');
      assert.equal((await openBigQueryFolder(snapshots, { client, pid: 2, isAlive })).source, 'shared');
      assert.equal((await releaseBigQueryFolder(snapshots, { client, pid: 1, isAlive })).outcome, 'in-use');
      assert.ok(fs.existsSync(path.join(snapshots.dir, 's.json')));
      assert.equal((await releaseBigQueryFolder(snapshots, { client, pid: 2, isAlive, otherAppRunning: () => true })).outcome, 'in-use', 'an older build of the other app takes no lease');
      await openBigQueryFolder(snapshots, { client, pid: 2, isAlive });
      assert.equal((await releaseBigQueryFolder(snapshots, { client, pid: 2, isAlive })).outcome, 'pushed');
      assert.equal(fs.existsSync(snapshots.dir), false);
      // A lease left by a crashed process does not hold the folder.
      await openBigQueryFolder(snapshots, { client, pid: 3, isAlive });
      assert.equal((await openBigQueryFolder(snapshots, { client, pid: 4, isAlive: pid => pid === 4 })).source, 'disk', 'what the crash left is used as it is');
    });
  },
}, {
  name: 'bigquery folders: an unconfirmed push keeps the local copy; rows still in the outbox win over BigQuery at the next start',
  async run() {
    await withFolderOutbox(async (dir) => {
      const spec = { store: 'folder:test/application-improvement', dir: path.join(dir, 'Job Board', 'application-improvement') };
      const good = fakeFolderBigQuery();
      const options = { pid: 7, isAlive: () => true };
      await openBigQueryFolder(spec, { ...options, client: good });
      fs.mkdirSync(spec.dir, { recursive: true });
      fs.writeFileSync(path.join(spec.dir, 'state.json'), '{"counter":1}');
      await releaseBigQueryFolder(spec, { ...options, client: good });

      // The quit's load fails: nothing is deleted, the next start uses the disk copy.
      await openBigQueryFolder(spec, { ...options, client: good });
      fs.writeFileSync(path.join(spec.dir, 'state.json'), '{"counter":2}');
      const offline = { ...good, load: async () => { throw new Error('network down'); } };
      const kept = await releaseBigQueryFolder(spec, { ...options, client: offline, deadline: Date.now() + 2000 });
      assert.equal(kept.outcome, 'kept');
      assert.equal(fs.readFileSync(path.join(spec.dir, 'state.json'), 'utf8'), '{"counter":2}');
      assert.equal((await openBigQueryFolder(spec, { ...options, client: good })).source, 'disk');
      // The unconfirmed rows load later (the next flush): that push is not repeated.
      await flushBigQueryOutbox({ loader: good, force: true });
      assert.equal((await releaseBigQueryFolder(spec, { ...options, client: good })).outcome, 'unchanged');
      assert.equal(fs.existsSync(spec.dir), false);
      await openBigQueryFolder(spec, { ...options, client: good });
      assert.equal(fs.readFileSync(path.join(spec.dir, 'state.json'), 'utf8'), '{"counter":2}');
      fs.writeFileSync(path.join(spec.dir, 'state.json'), '{"counter":3}');
      assert.equal((await releaseBigQueryFolder(spec, { ...options, client: offline, deadline: Date.now() + 1000 })).outcome, 'kept');

      // The folder is gone but its newest version is still only in the outbox:
      // the rebuild takes it, not the older copy BigQuery holds.
      fs.rmSync(spec.dir, { recursive: true });
      assert.equal((await openBigQueryFolder(spec, { pid: 8, isAlive: pid => pid === 8, client: good })).source, 'bigquery');
      assert.equal(fs.readFileSync(path.join(spec.dir, 'state.json'), 'utf8'), '{"counter":3}');
    });
  },
}, {
  name: 'bigquery folders: a failed read never opens an empty stand-in; a single-file folder leaves its neighbours alone',
  async run() {
    await withFolderOutbox(async (dir) => {
      const sharedRoot = path.join(dir, 'shared');
      const userData = path.join(dir, 'Job Board');
      const broken = fakeFolderBigQuery({ failQuery: () => new Error('no route') });
      const asked = [];
      assert.equal(await openJobAppBigQueryFolders({ sharedRoot, userData, client: broken, ask: async (error) => { asked.push(error.message); return 'quit'; } }), false);
      assert.deepEqual(asked, ['no route']);
      let attempts = 0;
      const flaky = fakeFolderBigQuery();
      const realQuery = flaky.query;
      flaky.query = async (options) => { attempts += 1; if (attempts === 1) throw new Error('once'); return realQuery(options); };
      resetBigQueryTimings();
      assert.equal(await openJobAppBigQueryFolders({ sharedRoot, userData, client: flaky, ask: async () => 'retry' }), true);
      // Both attempts are timed for the bug report: the failed one, then every store of the one that opened.
      const starts = bigQueryTimings().events.filter(item => item.kind === 'app-start');
      assert.deepEqual(starts.map(item => item.ok), [false, true]);
      assert.deepEqual(starts[1].parts.map(part => part.store).sort(), [...jobAppBigQueryFolders({ sharedRoot, userData }).map(spec => spec.store), 'role-screen-verdicts'].sort());
      assert.ok(starts[1].parts.every(part => part.ok && Number.isInteger(part.ms) && part.source === 'bigquery'));
      assert.match(bigQueryTimingsMarkdown(), /## BigQuery Timings[\s\S]*app start opens: \d+ ms/);

      const research = jobAppBigQueryFolders({ sharedRoot, userData }).find(spec => spec.files);
      fs.writeFileSync(path.join(sharedRoot, 'company-research-cache.json'), '{"entries":[]}');
      fs.writeFileSync(path.join(sharedRoot, 'jobs.jobs-history.csv'), 'not this store');
      assert.equal((await releaseBigQueryFolder(research, { client: flaky })).outcome, 'pushed');
      assert.equal(fs.existsSync(path.join(sharedRoot, 'company-research-cache.json')), false);
      assert.equal(fs.readFileSync(path.join(sharedRoot, 'jobs.jobs-history.csv'), 'utf8'), 'not this store');
      await openBigQueryFolder(research, { client: flaky });
      assert.equal(fs.readFileSync(path.join(sharedRoot, 'company-research-cache.json'), 'utf8'), '{"entries":[]}');
    });
  },
}, {
  name: 'bigquery client: a lost load reply is recovered from the existing job; invalid rows are permanent',
  async run() {
    const jobs = new Map();
    const fakeBigQuery = (behavior) => ({
      dataset: () => ({
        exists: async () => [true],
        getTables: async () => [Object.keys(BIGQUERY_TABLES).flatMap(name => [{ id: name }, { id: `${name}_dedup` }])],
        table: (name) => ({
          exists: async () => [true],
          getMetadata: async () => [{ schema: { fields: BIGQUERY_TABLES[name.replace(/_dedup$/, '')]?.fields || [] } }],
          setMetadata: async () => {},
          createLoadJob: async (_file, metadata) => behavior(metadata),
        }),
      }),
      job: id => ({ getMetadata: async () => [jobs.get(id)] }),
    });
    jobs.set('j1', { status: { state: 'DONE' }, statistics: { load: { outputRows: '3' } } });
    const recovered = createBigQueryClient({ destination: { projectId: 'p', datasetId: 'd', location: 'US' }, bigquery: fakeBigQuery(() => { throw Object.assign(new Error('Already Exists'), { code: 409 }); }) });
    assert.deepEqual(await recovered.load({ table: 'records', filePath: '/x', jobId: 'j1' }), { ok: true, outputRows: 3, badRecords: 0 });

    jobs.set('j2', { status: { state: 'DONE', errorResult: { reason: 'invalid', message: 'bad' }, errors: [{ message: 'row 1' }] } });
    const invalid = createBigQueryClient({ destination: { projectId: 'p', datasetId: 'd', location: 'US' }, bigquery: fakeBigQuery(() => [{ id: 'j2' }]) });
    await assert.rejects(invalid.load({ table: 'records', filePath: '/x', jobId: 'j2' }), error => error.permanent === true && /row 1/.test(error.message));

    // BigQuery repeats errorResult as errors[0]; the row-level error comes right after it.
    const head = 'Error while reading data, error message: JSON table encountered too many errors, giving up. Rows: 6905; errors: 1.';
    const rowError = 'Error while reading data, error message: JSON parsing error in row starting at position 5967562: Unexpected token';
    const repeated = loadFailureMessage({ reason: 'invalid', message: head }, [
      { message: head },
      { message: 'Error while reading data, error message: JSON processing encountered too many errors, giving up. Rows: 6905; errors: 1; max bad: 0; error percent: 0' },
      { message: rowError },
    ]);
    assert.equal(repeated.message.split(head).length, 2, 'the errorResult sentence appears once');
    assert.ok(repeated.message.startsWith(`${head} — ${rowError} | `), 'the row-level error comes first in the detail');
    assert.deepEqual(repeated.rowErrors, [rowError]);
    jobs.set('j4', { status: { state: 'DONE', errorResult: { reason: 'invalid', message: head }, errors: [{ message: head }, { message: rowError }] } });
    const rowLevel = createBigQueryClient({ destination: { projectId: 'p', datasetId: 'd', location: 'US' }, bigquery: fakeBigQuery(() => [{ id: 'j4' }]) });
    await assert.rejects(rowLevel.load({ table: 'records', filePath: '/x', jobId: 'j4' }), error => error.permanent === true && error.rowErrors?.[0] === rowError);

    jobs.set('j3', { status: { state: 'DONE', errorResult: { reason: 'backendError', message: 'try later' } } });
    const backend = createBigQueryClient({ destination: { projectId: 'p', datasetId: 'd', location: 'US' }, bigquery: fakeBigQuery(() => [{ id: 'j3' }]) });
    await assert.rejects(backend.load({ table: 'records', filePath: '/x', jobId: 'j3' }), error => !error.permanent && error.retryWithNewJobId === true);
  },
}, {
  name: 'rows BigQuery would refuse are cleaned before they are written (bug report 2026-12-06)',
  run: async () => {
    const line = bigQueryRowLine({ dedup_key: 'k', record: { title: `cut emoji ${'\u{1F600}'.slice(0, 1)}`, ok: 'é' } });
    assert.ok(!line.includes('\\ud83d'), 'no lone surrogate escape reaches the outbox');
    assert.equal(JSON.parse(line).record.title, 'cut emoji \uFFFD');
    assert.equal(JSON.parse(line).record.ok, 'é');
    assert.ok(bigQueryTimeInRange(Date.UTC(9999, 11, 31)) && !bigQueryTimeInRange(Date.UTC(10000, 0, 1)) && !bigQueryTimeInRange(-1));
    const row = buildBigQueryRow('records', { identity: { n: 1 }, recordedAt: 1_700_000_000_000_000, columns: { store: 'test', record_id: '1', payload: {} } });
    assert.ok(/^\d{4}-/.test(row.recorded_at), 'a microsecond time falls back to now instead of a year BigQuery cannot read');
  },
}, {
  name: 'bigquery kept folder: the next open reuses matching files and fetches only what differs, saving aside what was never pushed',
  async run() {
    await withFolderOutbox(async (dir) => {
      const folder = path.join(dir, 'official-postings');
      const spec = { store: 'folder:Job Board/official-postings', dir: folder, keepLocal: true };
      const client = fakeFolderBigQuery();
      const contentReads = [];
      const realQuery = client.query;
      client.query = async (options) => {
        if (options.query.startsWith('-- files:contents')) contentReads.push(options.params.shas.length);
        return realQuery(options);
      };
      const file = name => path.join(folder, name);
      const reopen = async () => {
        const before = contentReads.length;
        const { source } = await openBigQueryFolder(spec, { client });
        const fetched = contentReads.slice(before).reduce((sum, count) => sum + count, 0);
        return [source, fetched];
      };
      await openBigQueryFolder(spec, { client });
      fs.mkdirSync(folder, { recursive: true });
      for (const name of ['a.json', 'b.json', 'c.json']) fs.writeFileSync(file(name), `${name} v1`);
      const released = await releaseBigQueryFolder(spec, { client });
      assert.deepEqual([released.outcome, released.deleted, released.kept], ['pushed', 0, 3]);
      const pushed = readTree(folder);

      assert.deepEqual(await reopen(), ['disk', 0]);
      assert.deepEqual(readTree(folder), pushed);
      await releaseBigQueryFolder(spec, { client });

      // Since the quit: one file edited here, one gone, one added.
      fs.writeFileSync(file('a.json'), 'edited without a lease');
      fs.rmSync(file('b.json'));
      fs.writeFileSync(file('extra.json'), 'extra');
      assert.deepEqual(await reopen(), ['disk+bigquery', 2]);
      assert.deepEqual(readTree(folder), pushed, 'the same folder a rebuild gives');
      const stateDir = path.join(dir, 'shared', 'bigquery-outbox', 'folders');
      const aside = fs.readdirSync(stateDir).find(name => name.includes('.stray-'));
      const saved = JSON.parse(fs.readFileSync(path.join(stateDir, aside), 'utf8'));
      assert.deepEqual(Object.keys(saved).sort(), ['a.json', 'extra.json']);
      assert.equal(Buffer.from(saved['a.json'], 'base64').toString(), 'edited without a lease');

      // The app's own changes are pushed, and a deletion stays deleted.
      fs.writeFileSync(file('a.json'), 'a.json v2');
      fs.rmSync(file('c.json'));
      assert.equal((await releaseBigQueryFolder(spec, { client })).outcome, 'pushed');
      assert.deepEqual(await reopen(), ['disk', 0]);
      assert.deepEqual(Object.keys(readTree(folder)).sort(), ['a.json', 'b.json']);
      assert.equal(fs.readFileSync(file('a.json'), 'utf8'), 'a.json v2');

      // A crash (no clean quit): the folder on disk is used as it is, edits and deletions included.
      fs.writeFileSync(file('a.json'), 'a.json v3, never pushed');
      fs.rmSync(file('b.json'));
      assert.equal((await openBigQueryFolder(spec, { client })).source, 'disk');
      assert.equal(fs.readFileSync(file('a.json'), 'utf8'), 'a.json v3, never pushed');
      assert.equal(fs.existsSync(file('b.json')), false);
    });
  },
}, {
  name: 'role-screen verdicts: a replay refreshes usedAt only for rows a day or more old, and writes nothing otherwise',
  async run() {
    const { createJobRoleScreenVerdictStore, roleScreenTargetsKey, ROLE_SCREEN_VERDICT_FILE_NAME } = await import('../../shared/electron/ipc/jobRoleScreenVerdicts.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-verdict-touch-'));
    try {
      const DAY = 24 * 60 * 60 * 1000;
      const t0 = 10 * DAY;
      const file = path.join(dir, ROLE_SCREEN_VERDICT_FILE_NAME);
      const key = roleScreenTargetsKey(['Engineer']);
      const store = createJobRoleScreenVerdictStore(dir);
      for (const title of ['a', 'b', 'c']) await store.record(key, [{ title, outcome: 'match' }], { now: t0 });
      const usedAt = () => Object.fromEntries(JSON.parse(fs.readFileSync(file, 'utf8')).entries.map(row => [row[0].split('\u0001')[1], row[3]]));
      assert.deepEqual(usedAt(), { a: t0, b: t0, c: t0 });

      // Within a day: file untouched (same bytes, same inode = not rewritten).
      const bytes = fs.readFileSync(file, 'utf8');
      const ino = fs.statSync(file).ino;
      const got = await store.lookup(key, ['a', 'b', 'c'], { now: t0 + DAY - 1 });
      assert.deepEqual([...got.keys()].sort(), ['a', 'b', 'c']);
      assert.equal(fs.readFileSync(file, 'utf8'), bytes);
      assert.equal(fs.statSync(file).ino, ino);

      // Exactly a day old: refreshed.
      await store.lookup(key, ['a', 'b', 'c'], { now: t0 + DAY });
      assert.deepEqual(usedAt(), { a: t0 + DAY, b: t0 + DAY, c: t0 + DAY });

      // Mixed: refresh only b later, then replay all; only the stale ones move.
      const t1 = t0 + 3 * DAY;
      await store.lookup(key, ['b'], { now: t1 });
      assert.deepEqual(usedAt(), { a: t0 + DAY, b: t1, c: t0 + DAY });
      await store.lookup(key, ['a', 'b', 'c'], { now: t1 + DAY / 2 });
      assert.deepEqual(usedAt(), { a: t1 + DAY / 2, b: t1, c: t1 + DAY / 2 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'bigquery: row lines stay strict JSON for hostile coverage records',
  run() {
    const hostile = {
      sep: 'a\u2028b\u2029c',
      controls: 'x\u0000y\u0001z\u001f\u007f\u0085',
      nonchar: 'p\uFFFEq\uFFFFr\uFDD0s',
      lone: `ok${'\uD83D'}${'\uDE00'.slice(0, 0)}cut`,
      loneLow: 'a\uDE00b',
      cutPair: '😀😀'.slice(0, 3),
      nan: NaN, inf: Infinity, negZero: -0,
      ['k\u2028\u0000\uD800']: 'v',
    };
    const row = buildBigQueryRow('listing_coverage', { identity: 'cov-1', columns: { platform: 'x', record: { kind: 'coverage', ...hostile } } });
    const line = bigQueryRowLine(row);
    assert.equal(typeof line, 'string');
    assert.doesNotThrow(() => JSON.parse(line));
    // eslint-disable-next-line no-control-regex -- asserts no raw control character survives
    assert.equal(/[\u0000-\u001f\u2028\u2029]/.test(line), false);
    assert.equal(line.isWellFormed(), true);
    assert.equal(/\\u0000|\\ud[89a-f][0-9a-f]{2}|\p{Noncharacter_Code_Point}/iu.test(line), false);
    const parsed = JSON.parse(line).record;
    assert.equal(parsed.sep, 'a\u2028b\u2029c');
    assert.equal(parsed.controls.includes('\u0000'), false);
    assert.equal(parsed.nan, null);
    assert.equal(parsed.inf, null);
    assert.equal(parsed.negZero, 0);
  },
}, {
  name: 'bigquery: an unserializable row is dropped with a content-free warning and counted',
  async run() {
    await withOutbox(async () => {
      const secret = 'SECRET-ROW-CONTENT';
      const bad = buildBigQueryRow('listing_coverage', { identity: 'bad', columns: { record: { secret, big: 10n } } });
      const good = buildBigQueryRow('listing_coverage', { identity: 'good', columns: { record: { fine: true } } });
      assert.equal(bigQueryRowLine(bad), null);
      const warnings = [];
      setBigQueryOutboxLogger({ warn: m => warnings.push(m) });
      try {
        enqueueBigQueryRows('listing_coverage', [bad, good]);
        assert.equal(await flushBigQueryBuffer(), 1);
      } finally { setBigQueryOutboxLogger(null); }
      assert.equal((await readBigQueryOutboxState()).invalidJsonRows, 1);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].includes(secret), false);
      const counts = await countBigQueryOutboxRows();
      assert.equal(counts.open, 1);
    });
  },
}];

