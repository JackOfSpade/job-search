// Job listing streams on the BigQuery folder store (docs/bigquery-storage-design.md,
// "Hot stores: BigQuery only", Store 3): a lazy folder whose day files are
// fetched only when a reader needs them, append segments stored once, no
// tombstones for unfetched days, the day-listing and per-day fetch hooks, the
// send index, the G0 guards, both apps open, crashes, and the migration.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox, flushBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import {
  appendSegmentRows,
  folderStateFile,
  isBigQueryFolderOpen,
  jobAppBigQueryFolders,
  jobStreamsFolderSpec,
  openBigQueryFolder,
  openJobAppBigQueryFolders,
  readBigQueryLazyFiles,
  releaseBigQueryFolder,
  releaseBigQueryFolders,
} from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { moveJobStreamsToBigQuery } from '../../shared/electron/bigquery/bigQueryHotMove.js';
import {
  JOB_LISTING_STREAM_INDEX_FILE,
  JOB_LISTING_STREAM_RETENTION_MS,
  appendJobListingStreamRecords,
  jobListingStreamKeyFor,
  configureJobListingStreamStorage,
  jobListingStreamKey,
  jobListingStreamTailPosition,
  jobListingStreamWriteRefused,
  listJobListingStreams,
  pruneJobListingStream,
  readJobListingStream,
  readJobListingStreamIndex,
  readLatestJobListingStreamStatus,
  refreshJobListingStreamIndex,
  jobListingStreamWriteState,
  removeJobListingStream,
  runJobListingStreamMaintenance,
} from '../../shared/electron/ipc/jobListingStream.js';
import { sendListingsToStream } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';
import { createQuitWorkGate } from '../../shared/electron/quitWorkGate.js';
import { createSha256State, digestSha256, parseSha256, serializeSha256, sha256StateFor, updateSha256, updateSha256Async } from '../../shared/electron/bigquery/resumableSha256.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
const ms = value => Date.parse(value?.value ?? value);
const isAlive = () => true;

// An in-memory `files` table. Each query is recognised by its leading comment
// and answered the way the SQL would, partition filters included, so a range
// that misses a row's day misses the row.
function fakeFilesBigQuery() {
  const rows = [];
  const queries = [];
  const fake = {
    rows,
    queries,
    failLoad: null,
    failQuery: null,
    ensured: 0,
    tableRef: table => `\`${table}\``,
    async ensureTables() { fake.ensured += 1; },
    async load({ table, filePath }) {
      if (fake.failLoad) throw fake.failLoad();
      rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => ({ ...JSON.parse(line), _table: table })));
      return { ok: true };
    },
    async query({ query, params }) {
      const kind = query.split('\n')[0];
      queries.push({ kind, params, query });
      if (fake.failQuery) throw fake.failQuery();
      const files = rows.filter(row => row._table === 'folder_files' && row.store === params.store);
      const inRanges = (row) => {
        const ranges = Object.keys(params).filter(key => /^lo\d+$/.test(key)).map(key => [params[key], params[`hi${key.slice(2)}`]]);
        return ranges.some(([lo, hi]) => ms(row.recorded_at) >= lo && ms(row.recorded_at) <= hi);
      };
      if (kind === '-- files:versions') {
        const rels = params.rels ? new Set(params.rels) : null;
        return { rows: files.filter(row => !rels || rels.has(row.rel_path)).map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !['content', '_table', 'dedup_key'].includes(key)))) };
      }
      if (kind === '-- files:contents') {
        const shas = new Set(params.shas);
        const grouped = new Map();
        for (const row of files.filter(item => shas.has(item.content_sha256) && inRanges(item))) {
          grouped.set([row.rel_path, row.chunk_index, row.content_sha256, row.base_sha256 ?? '', row.segment_offset ?? ''].join('\n'), row);
        }
        return { rows: [...grouped.values()].map(row => ({ rel_path: row.rel_path, chunk_index: row.chunk_index, content_sha256: row.content_sha256, base_sha256: row.base_sha256 ?? null, segment_offset: row.segment_offset ?? null, content: row.content })) };
      }
      if (kind === '-- files:present') {
        const keys = new Set(params.keys);
        const ranged = Number.isFinite(params.lo);
        return { rows: [...new Set(files.filter(row => keys.has(row.dedup_key) && (!ranged || (ms(row.recorded_at) >= params.lo && ms(row.recorded_at) <= params.hi))).map(row => row.dedup_key))].map(dedup_key => ({ dedup_key })) };
      }
      if (kind.startsWith('-- hot_records')) return { rows: [] };
      throw new Error(`unexpected query ${kind}`);
    },
  };
  return fake;
}

async function withShared(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-job-streams-'));
  const sharedRoot = path.join(dir, 'infinite-canvas-shared');
  fs.mkdirSync(sharedRoot, { recursive: true });
  let clock = 1800000000000;
  try {
    configureBigQueryOutbox({ root: sharedRoot, app: 'test', now: () => (clock += 1000) });
    return await fn({ dir, sharedRoot, spec: jobStreamsFolderSpec({ sharedRoot }) });
  } finally {
    await releaseBigQueryFolders({ client: { tableRef: t => t, query: async () => ({ rows: [] }) }, budgetMs: 1 }).catch(() => {});
    configureJobListingStreamStorage(null);
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: 'Example Co', location: 'Toronto, ON', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: '', ...extra,
});
const listing = (n, runId = 'run-1', extra = {}) => ({ type: 'listing', runId, sourceId: 'indeed', query: 'Engineer', queryIndex: 0, page: 1, job: job(n), ...extra });

/** Every file under the streams folder: relPath -> utf8 content. */
const readTree = (root) => {
  const out = {};
  const visit = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full); else out[path.relative(root, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
    }
  };
  visit(root);
  return out;
};

/** What a Board sees: every record from the start, in pages, with its next position. */
async function readAll(root, streamId, from = null) {
  const out = [];
  for (let position = from, atEnd = false; !atEnd;) {
    const read = await readJobListingStream(root, streamId, position, { limit: 3 });
    out.push(...read.records);
    position = read.position;
    atEnd = read.atEnd || read.records.length === 0;
  }
  return out;
}

async function writeTwoDays(root, streamId = 'search-1') {
  await appendJobListingStreamRecords(root, streamId, [{ type: 'status', code: 'run-started', runId: 'run-1', run: { q: 1 } }, listing(1), listing(2)], { now: T0, label: 'Product roles' });
  await appendJobListingStreamRecords(root, streamId, [listing(3, 'run-1', { job: job(3, { snippet: 'Builds things' }) })], { now: T0 + 1000 });
  await appendJobListingStreamRecords(root, streamId, [listing(4, 'run-2'), { type: 'status', code: 'run-finished', runId: 'run-2' }], { now: T0 + DAY });
}

const streamDir = (spec, streamId = 'search-1') => path.join(spec.dir, jobListingStreamKey(streamId));
const day = at => new Date(at).toISOString().slice(0, 10);
const jobListingStreamKeyForTest = n => jobListingStreamKeyFor(job(n));

// ---- tails
const sha256Hex = data => crypto.createHash('sha256').update(data).digest('hex');
const contentsQueries = client => client.queries.filter(query => query.kind === '-- files:contents').length;
const dayRelOf = at => `${jobListingStreamKey('search-1')}/${day(at)}.jsonl`;
const tailsOf = spec => (fs.existsSync(streamDir(spec)) ? fs.readdirSync(streamDir(spec)).filter(name => name.endsWith('.tail')) : []);
const fullDayFile = (spec, at) => path.join(spec.dir, ...dayRelOf(at).split('/'));
const controlDayBytes = (control, at) => fs.readFileSync(path.join(control, jobListingStreamKey('search-1'), `${day(at)}.jsonl`));
/** The same append to the store and to a plain local control stream (no hooks there). */
async function appendBoth(spec, control, records, now) {
  const one = await appendJobListingStreamRecords(spec.dir, 'search-1', records, { now });
  await appendJobListingStreamRecords(control, 'search-1', records, { now });
  return one;
}
function editState(spec, edit) {
  const file = folderStateFile(spec);
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  edit(state);
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
}

export default [{
  name: 'job streams: a lazy spec before seen history, shared, released after the other folders',
  async run() {
    const sharedRoot = '/x/infinite-canvas-shared';
    const specs = jobAppBigQueryFolders({ sharedRoot, userData: '/x/Job Board' });
    const streams = specs.find(spec => spec.store === 'folder:infinite-canvas-shared/job-streams');
    assert.ok(streams);
    assert.equal(streams.dir, path.join(sharedRoot, 'job-streams'));
    assert.equal(streams.shared, true);
    assert.equal(streams.rank, 3, 'after verdicts (0), seen history (1) and the other folders (2)');
    assert.equal(streams.files, undefined);
    assert.ok(streams.lazy.test('abc/2026-11-27.jsonl') && !streams.lazy.test('abc/stream.json') && streams.lazy.test(`abc/${JOB_LISTING_STREAM_INDEX_FILE}`), 'the send index is lazy beside the day files; stream.json stays eager');
    assert.ok(streams.appendOnly.test('abc/2026-11-27.jsonl') && streams.appendOnly.test(`abc/${JOB_LISTING_STREAM_INDEX_FILE}`) && !streams.appendOnly.test('abc/stream.json'));
    assert.equal(specs[specs.length - 1].store, 'folder:infinite-canvas-shared/jobs-history', 'seen history stays last');
  },
}, {
  name: 'job streams: pushed and deleted at quit; the next open fetches only stream.json, and a Board reads exactly what it read before',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 11, isAlive };
      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      assert.equal(client.ensured, 1, 'new columns are added before phase 1 names them');
      await writeTwoDays(spec.dir);
      const before = readTree(spec.dir);
      const seen = await readAll(spec.dir, 'search-1');
      const position = seen[1].next;
      const streams = await listJobListingStreams(spec.dir);
      const status = await readLatestJobListingStreamStatus(spec.dir, 'search-1');
      const released = await releaseBigQueryFolder(spec, options);
      assert.equal(released.outcome, 'pushed');
      assert.equal(fs.existsSync(spec.dir), false, 'nothing is left on disk once BigQuery holds it');

      client.queries.length = 0;
      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      const opened = readTree(spec.dir);
      const key = jobListingStreamKey('search-1');
      assert.deepEqual(Object.keys(opened).sort(), [`${key}/stream.json`], 'day files and the send index stay in BigQuery');
      assert.deepEqual(await listJobListingStreams(spec.dir), streams);
      assert.deepEqual(await readLatestJobListingStreamStatus(spec.dir, 'search-1'), status, 'the status read fetches the newest day');
      assert.deepEqual(await readAll(spec.dir, 'search-1', position), seen.slice(2), 'a saved position reads on exactly as before');
      assert.deepEqual(await readAll(spec.dir, 'search-1'), seen, 'and so does a new reader');
      await readJobListingStreamIndex(spec.dir, 'search-1');
      assert.deepEqual(readTree(spec.dir), before, 'every fetched file is byte for byte what was pushed');

      // Restart again without reading anything: release changes nothing in BigQuery and deletes the local copy.
      const rows = client.rows.length;
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'unchanged');
      await openBigQueryFolder(spec, options);
      assert.equal(client.rows.length, rows);
      assert.deepEqual(await readAll(spec.dir, 'search-1'), seen);
    });
  },
}, {
  name: 'job streams: opening does not fetch the send index; the first index read or refresh fetches it and keeps its content',
  async run() {
    for (const via of ['read', 'refresh']) {
      await withShared(async ({ spec }) => {
        const client = fakeFilesBigQuery();
        const options = { client, pid: 51, isAlive };
        await openBigQueryFolder(spec, options);
        await writeTwoDays(spec.dir);
        const indexPath = path.join(streamDir(spec), JOB_LISTING_STREAM_INDEX_FILE);
        const pushedIndex = fs.readFileSync(indexPath, 'utf8');
        assert.ok(pushedIndex.length > 0);
        await releaseBigQueryFolder(spec, options);
        await openBigQueryFolder(spec, options);
        assert.equal(fs.existsSync(indexPath), false, 'the open did not download the index');
        assert.equal(fs.existsSync(path.join(streamDir(spec), 'stream.json')), true, 'stream.json is still fetched at open');
        if (via === 'read') assert.ok(await readJobListingStreamIndex(spec.dir, 'search-1'));
        else assert.equal(await refreshJobListingStreamIndex(spec.dir, 'search-1'), true);
        assert.equal(fs.readFileSync(indexPath, 'utf8'), pushedIndex, `the ${via} fetched the index and kept its content`);
      });
    }
  },
}, {
  name: 'job streams: a day that grows across sessions is pushed as append segments, stored once, and rebuilt through its chain',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 21, isAlive };
      await openBigQueryFolder(spec, options);
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(1), listing(2)], { now: T0 });
      await releaseBigQueryFolder(spec, options);
      for (let n = 3; n <= 5; n += 1) {
        await openBigQueryFolder(spec, options);
        await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(n)], { now: T0 + n * 1000 });
        assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      }
      const rel = `${jobListingStreamKey('search-1')}/${day(T0)}.jsonl`;
      const dayRows = client.rows.filter(row => row.rel_path === rel);
      assert.equal(dayRows.filter(row => !row.base_sha256).length, 1, 'one whole push');
      assert.equal(dayRows.filter(row => row.base_sha256).length, 3, 'then one segment per session');
      await openBigQueryFolder(spec, options);
      const rebuilt = await readAll(spec.dir, 'search-1');
      assert.deepEqual(rebuilt.map(record => record.job.title), [1, 2, 3, 4, 5].map(n => `Engineer ${n}`));
      const stored = dayRows.reduce((total, row) => total + Buffer.byteLength(row.content, 'utf8'), 0);
      assert.equal(stored, fs.statSync(path.join(spec.dir, ...rel.split('/'))).size, 'each byte of the day is stored once');
      assert.equal(new Set(client.rows.map(row => row.dedup_key)).size, client.rows.length, 'no row is stored twice');

      // A broken chain is never served as the file.
      const segment = client.rows.find(row => row.rel_path === rel && row.base_sha256);
      const original = segment.content;
      segment.content = original.replace('Engineer', 'EngineeR');
      await assert.rejects(readBigQueryLazyFiles(spec, [[rel, JSON.parse(fs.readFileSync(folderStateFile(spec), 'utf8')).manifest[rel]]], { client }), /does not match its hash/);
      segment.content = original;

      // Every piece of the chain is checked with the running hash: the whole
      // base, the middle segment and the last one each fail the read when changed.
      const head = JSON.parse(fs.readFileSync(folderStateFile(spec), 'utf8')).manifest[rel];
      const ordered = dayRows.slice().sort((a, b) => (Number(a.segment_offset) || 0) - (Number(b.segment_offset) || 0));
      for (const row of [ordered[0], ordered[2], ordered[ordered.length - 1]]) {
        const kept = row.content;
        row.content = kept.replace('Engineer', 'EngineeR');
        await assert.rejects(readBigQueryLazyFiles(spec, [[rel, head]], { client }), /does not match its hash/);
        row.content = kept;
      }
      const whole = await readBigQueryLazyFiles(spec, [[rel, head]], { client });
      assert.equal(crypto.createHash('sha256').update(whole.get(rel)).digest('hex'), head, 'the rebuilt chain is the version named');
      assert.equal(whole.get(rel).length, fs.statSync(path.join(spec.dir, ...rel.split('/'))).size);
    });
  },
}, {
  name: 'job streams: an open that waits for the folder\'s lock reports that wait apart from the open',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const free = await openBigQueryFolder(spec, { client, pid: 31, isAlive });
      assert.ok(Number.isFinite(free.lockWaitMs) && free.lockWaitMs < 500, 'an open that found the lock free waited (almost) nothing for it');
      // Another app holds the folder's lock (its own open); this open waits for it, then finds that app's lease.
      const lock = `${folderStateFile(spec)}.lock`;
      fs.writeFileSync(lock, JSON.stringify({ pid: process.ppid, t: Date.now(), token: 'held' }));
      setTimeout(() => fs.rmSync(lock, { force: true }), 700);
      const shared = await openBigQueryFolder(spec, { client, pid: 32, isAlive });
      assert.equal(shared.source, 'shared');
      assert.ok(shared.lockWaitMs >= 600, `waited ${shared.lockWaitMs} ms for the lock`);
    });
  },
}, {
  name: 'job streams: segment rows are content-derived (no pushId) and a segment only appends to the version it names',
  run() {
    const data = Buffer.from('a\nbb\nccc\n');
    const whole = appendSegmentRows('s', 'k/2026-11-20.jsonl', data.subarray(0, 5), { modifiedAt: 5 });
    const again = appendSegmentRows('s', 'k/2026-11-20.jsonl', data.subarray(0, 5), { modifiedAt: 9 });
    assert.equal(whole[0].dedup_key, again[0].dedup_key, 're-sending the same bytes makes the same row key');
    const seg = appendSegmentRows('s', 'k/2026-11-20.jsonl', data, { base: whole[0].content_sha256, offset: 5, modifiedAt: 9 });
    assert.equal(seg[0].content, 'ccc\n');
    assert.equal(seg[0].segment_offset, 5);
    assert.equal(seg[0].size_bytes, data.length);
    assert.notEqual(appendSegmentRows('s', 'k/2026-11-20.jsonl', data.subarray(0, 5), { epoch: 1 })[0].dedup_key, whole[0].dedup_key, 'a file re-created after a tombstone is a new row');
    // Bytes that are not whole UTF-8 (a torn multi-byte character) travel as base64.
    const torn = Buffer.concat([Buffer.from('x'), Buffer.from('é').subarray(0, 1)]);
    assert.equal(appendSegmentRows('s', 'k/2026-11-21.jsonl', torn)[0].encoding, 'base64');
    // Chunks never split a surrogate pair.
    const emoji = Buffer.from('ab\u{1F600}cd\n');
    const chunks = appendSegmentRows('s', 'k/2026-11-22.jsonl', emoji, { chunkChars: 3 });
    assert.equal(chunks.map(row => row.content).join(''), emoji.toString('utf8'));
    assert.ok(chunks.every(row => !/[\uD800-\uDBFF]$/.test(row.content)));
  },
}, {
  name: 'job streams: a missed quit keeps the files; the re-push reuses the queued rows and stores nothing twice',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 31, isAlive };
      await openBigQueryFolder(spec, options);
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(1)], { now: T0 });
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(2)], { now: T0 + 1000 });
      client.failLoad = () => new Error('network down');
      const kept = await releaseBigQueryFolder(spec, { ...options, deadline: Date.now() + 600 });
      assert.equal(kept.outcome, 'kept');
      assert.ok(fs.existsSync(streamDir(spec)), 'the local copy stays');
      const state = JSON.parse(fs.readFileSync(folderStateFile(spec), 'utf8'));
      assert.ok(state.pending.keys.length && state.pending.sizes);
      client.failLoad = null;
      // The next start opens the files as they are (a missed push is not stray).
      assert.equal((await openBigQueryFolder(spec, options)).source, 'disk');
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(3)], { now: T0 + 2000 });
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      assert.equal(new Set(client.rows.map(row => row.dedup_key)).size, client.rows.length, 'the queued rows loaded once');
      const rel = `${jobListingStreamKey('search-1')}/${day(T0)}.jsonl`;
      await openBigQueryFolder(spec, options);
      const size = (await readAll(spec.dir, 'search-1')).length && fs.statSync(path.join(spec.dir, ...rel.split('/'))).size;
      const stored = client.rows.filter(row => row.rel_path === rel).reduce((total, row) => total + Buffer.byteLength(row.content, 'utf8'), 0);
      assert.equal(stored, size, 'the day is stored once although its push spanned two quits');
      assert.deepEqual((await readAll(spec.dir, 'search-1')).map(record => record.job.title), ['Engineer 1', 'Engineer 2', 'Engineer 3']);

      // A push that loaded after its quit is adopted, not repeated.
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(4)], { now: T0 + 3000 });
      client.failLoad = () => new Error('network down');
      assert.equal((await releaseBigQueryFolder(spec, { ...options, deadline: Date.now() + 600 })).outcome, 'kept');
      client.failLoad = null;
      await flushBigQueryOutbox({ loader: client, force: true });
      const rows = client.rows.length;
      await openBigQueryFolder(spec, options);
      const adopted = await releaseBigQueryFolder(spec, options);
      assert.equal(adopted.outcome, 'unchanged');
      assert.equal(client.rows.length, rows);
      assert.equal(fs.existsSync(spec.dir), false);
    });
  },
}, {
  name: 'job streams: a release never tombstones a day nobody fetched; a pruned remote day is tombstoned without a download',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 41, isAlive };
      await openBigQueryFolder(spec, options);
      for (let d = 0; d < 3; d += 1) await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(d + 1)], { now: T0 + d * DAY });
      await releaseBigQueryFolder(spec, options);
      // A session that only appends today.
      await openBigQueryFolder(spec, options);
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(9)], { now: T0 + 3 * DAY });
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      assert.equal(client.rows.filter(row => row.encoding === 'deleted').length, 0, 'the three unfetched days are not tombstoned');
      await openBigQueryFolder(spec, options);
      assert.deepEqual((await readAll(spec.dir, 'search-1')).map(record => record.job.title), ['Engineer 1', 'Engineer 2', 'Engineer 3', 'Engineer 9']);
      await releaseBigQueryFolder(spec, options);

      // Age pruning of days only BigQuery holds: recorded, never downloaded.
      await openBigQueryFolder(spec, options);
      client.queries.length = 0;
      const now = T0 + 1 * DAY + JOB_LISTING_STREAM_RETENTION_MS + DAY;
      const pruned = await runJobListingStreamMaintenance(spec.dir, { now });
      assert.equal(pruned.ageRemoved, 2);
      assert.ok(pruned.bytesBefore > 0, 'remote days count at the size BigQuery holds');
      assert.equal(client.queries.filter(query => query.kind === '-- files:contents').length, 0, 'nothing was fetched to prune');
      // A reader behind the removed days continues from the oldest kept day, as on disk.
      assert.deepEqual((await readJobListingStream(spec.dir, 'search-1', { day: day(T0), offset: 0 })).records.map(record => record.job.title), ['Engineer 3', 'Engineer 9']);
      await releaseBigQueryFolder(spec, options);
      assert.equal(client.rows.filter(row => row.encoding === 'deleted').length, 2);
      await openBigQueryFolder(spec, options);
      assert.deepEqual((await readAll(spec.dir, 'search-1')).map(record => record.job.title), ['Engineer 3', 'Engineer 9']);
      // The byte cap removes the oldest remote day the same way.
      const capped = await runJobListingStreamMaintenance(spec.dir, { now: T0 + 3 * DAY, maxBytes: 1 });
      assert.equal(capped.capRemoved, 1, 'the newest day is never removed');
      // A removed stream is tombstoned whole.
      assert.equal(await removeJobListingStream(spec.dir, 'search-1'), true);
      assert.equal(fs.existsSync(streamDir(spec)), false);
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      assert.deepEqual(await listJobListingStreams(spec.dir), []);
      assert.deepEqual(await readAll(spec.dir, 'search-1'), []);
    });
  },
}, {
  name: 'job streams: a reader never moves past a day only BigQuery holds; at the end of one nothing is fetched',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 51, isAlive };
      await openBigQueryFolder(spec, options);
      await writeTwoDays(spec.dir);
      const all = await readAll(spec.dir, 'search-1');
      const endOfFirstDay = all[3].next;
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      client.queries.length = 0;
      // Positioned at the end of day 1 (remote): continues into day 2 without fetching day 1.
      const fetched = [];
      const query = client.query;
      client.query = async (options2) => { if (options2.query.startsWith('-- files:contents')) fetched.push(...options2.params.shas); return query(options2); };
      const read = await readJobListingStream(spec.dir, 'search-1', endOfFirstDay);
      assert.deepEqual(read.records.map(record => record.job?.title ?? record.code), ['Engineer 4', 'run-finished']);
      assert.equal(fetched.length, 1, 'only day 2 was fetched');
      assert.equal(fs.existsSync(path.join(streamDir(spec), `${day(T0)}.jsonl`)), false);
      // A failed fetch throws; the reader stays where it was.
      client.failQuery = () => new Error('offline');
      await assert.rejects(readJobListingStream(spec.dir, 'search-1', null), /offline/);
      assert.equal((await readLatestJobListingStreamStatus(spec.dir, 'search-1')).code, 'run-finished', 'day 2 is local now');
      fs.rmSync(path.join(streamDir(spec), `${day(T0 + DAY)}.jsonl`));
      assert.equal(await readLatestJobListingStreamStatus(spec.dir, 'search-1'), null, 'an unknown status is not guessed from an older day');
      client.failQuery = null;
      const tail = await jobListingStreamTailPosition(spec.dir, 'search-1');
      assert.deepEqual(tail.position, { day: day(T0), offset: 0 }, 'tail sizes come from the manifest');
      assert.equal((await readAll(spec.dir, 'search-1')).length, all.length);
    });
  },
}, {
  name: 'job streams: a crash mid-run reopens as disk; a crash mid-fetch or mid-delete never half-opens; .partial files are scratch',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 61, isAlive });
      await writeTwoDays(spec.dir);
      const written = readTree(spec.dir);
      // pid 61 dies with the files on disk.
      assert.equal((await openBigQueryFolder(spec, { client, pid: 62, isAlive: pid => pid === 62 })).source, 'disk');
      assert.deepEqual(readTree(spec.dir), written);
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(7, 'run-2')], { now: T0 + DAY + 5 });
      const grown = readTree(spec.dir);
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 62, isAlive: pid => pid === 62 })).outcome, 'pushed');

      // Crash while fetching the small files: the state still says hydrating.
      const stateFile = folderStateFile(spec);
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const meta = `${jobListingStreamKey('search-1')}/stream.json`;
      fs.mkdirSync(streamDir(spec), { recursive: true });
      fs.writeFileSync(path.join(spec.dir, ...meta.split('/')), '{"half');
      fs.writeFileSync(path.join(streamDir(spec), `${day(T0)}.jsonl.abc.partial`), 'scratch');
      fs.writeFileSync(stateFile, JSON.stringify({ ...state, cleared: undefined, hydrating: { files: [meta] } }));
      assert.equal((await openBigQueryFolder(spec, { client, pid: 63, isAlive: pid => pid === 63 })).source, 'bigquery', 'redone, not opened as disk');
      assert.equal(readTree(spec.dir)[meta], grown[meta]);
      assert.deepEqual((await readAll(spec.dir, 'search-1')).map(record => record.job?.title ?? record.code), ['run-started', 'Engineer 1', 'Engineer 2', 'Engineer 3', 'Engineer 4', 'run-finished', 'Engineer 7']);
      await releaseBigQueryFolder(spec, { client, pid: 63, isAlive: pid => pid === 63 });

      // Crash mid-delete: a file that still matches BigQuery goes; the store rebuilds.
      const pushed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.mkdirSync(streamDir(spec), { recursive: true });
      fs.writeFileSync(path.join(spec.dir, ...meta.split('/')), grown[meta]);
      fs.writeFileSync(stateFile, JSON.stringify({ ...pushed, cleared: undefined, leases: [], deleting: true }));
      assert.equal((await openBigQueryFolder(spec, { client, pid: 64, isAlive: pid => pid === 64 })).source, 'bigquery');
      assert.equal((await readAll(spec.dir, 'search-1')).length, 7);
    });
  },
}, {
  name: 'job streams: both apps open share one copy; a day one fetched the other reuses; only the last out pushes',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 71, isAlive });
      await writeTwoDays(spec.dir);
      await releaseBigQueryFolder(spec, { client, pid: 71, isAlive });
      assert.equal((await openBigQueryFolder(spec, { client, pid: 72, isAlive, app: 'job-search' })).source, 'bigquery');
      client.queries.length = 0;
      assert.equal((await openBigQueryFolder(spec, { client, pid: 73, isAlive, app: 'job-board' })).source, 'shared');
      assert.deepEqual(client.queries, [], 'the second app reads nothing at open');
      const seen = await readAll(spec.dir, 'search-1');
      const contents = client.queries.filter(query => query.kind === '-- files:contents').length;
      assert.equal((await readAll(spec.dir, 'search-1')).length, seen.length);
      assert.equal(client.queries.filter(query => query.kind === '-- files:contents').length, contents, 'fetched once, then read from disk');
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(8, 'run-3')], { now: T0 + 2 * DAY });
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 73, isAlive })).outcome, 'in-use');
      assert.ok(fs.existsSync(streamDir(spec)));
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 72, isAlive, otherAppRunning: () => true })).outcome, 'in-use', 'an older build of the other app takes no lease');
      assert.equal((await openBigQueryFolder(spec, { client, pid: 74, isAlive })).source, 'disk');
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 74, isAlive })).outcome, 'pushed');
      await openBigQueryFolder(spec, { client, pid: 75, isAlive });
      assert.deepEqual((await readAll(spec.dir, 'search-1')).map(record => record.job?.title ?? record.code), [...seen.map(record => record.job?.title ?? record.code), 'Engineer 8']);
    });
  },
}, {
  name: 'job streams (G0): a process that did not open the store writes nothing; a contradicting stray day stops the open; BigQuery off works as before',
  async run() {
    await withShared(async ({ dir, sharedRoot, spec }) => {
      const client = fakeFilesBigQuery();
      assert.equal(jobListingStreamWriteRefused(spec.dir), false, 'no state file: never moved');
      assert.equal(await openJobAppBigQueryFolders({ sharedRoot, userData: path.join(dir, 'Job Search'), client, app: 'job-search', ask: async () => 'quit' }), true);
      assert.equal(isBigQueryFolderOpen(spec), true);
      await writeTwoDays(spec.dir);
      const results = await releaseBigQueryFolders({ client, budgetMs: 5000 });
      const order = results.map(result => result.store);
      assert.ok(order.indexOf(spec.store) > order.indexOf('folder:infinite-canvas-shared/jobs-history'));
      assert.ok(order.indexOf(spec.store) > order.indexOf('folder:infinite-canvas-shared/career-snapshot-store'));
      assert.equal(order.indexOf(spec.store), order.length - 1, 'streams go last');
      // After the quit: writes are refused until the next open.
      assert.equal(jobListingStreamWriteRefused(spec.dir), true);
      await assert.rejects(appendJobListingStreamRecords(spec.dir, 'search-1', [listing(5)], { now: T0 + 2 * DAY }), /did not open/);
      assert.deepEqual(await runJobListingStreamMaintenance(spec.dir, { now: T0 + 90 * DAY }), { ageRemoved: 0, capRemoved: 0, bytesBefore: 0, bytesAfter: 0, streams: 0 });
      assert.equal(await removeJobListingStream(spec.dir, 'search-1'), false);
      assert.equal(fs.existsSync(spec.dir), false, 'no fresh file in the real root');

      // A lease-less writer (an older build) wrote a day BigQuery holds differently: the open stops, naming it.
      const key = jobListingStreamKey('search-1');
      fs.mkdirSync(path.join(spec.dir, key), { recursive: true });
      fs.writeFileSync(path.join(spec.dir, key, `${day(T0)}.jsonl`), '{"v":1,"type":"listing"}\n');
      await assert.rejects(openBigQueryFolder(spec, { client, pid: 81, isAlive }), new RegExp(`${key}/${day(T0)}\\.jsonl.*did not open the store`));
      // One that only extends BigQuery's version (or a day it does not hold) is kept and pushed.
      fs.rmSync(path.join(spec.dir, key, `${day(T0)}.jsonl`));
      const later = day(T0 + 5 * DAY);
      fs.writeFileSync(path.join(spec.dir, key, `${later}.jsonl`), `${JSON.stringify({ v: 1, type: 'status', at: T0 + 5 * DAY, code: 'run-finished', runId: 'x' })}\n`);
      assert.equal((await openBigQueryFolder(spec, { client, pid: 81, isAlive, log: () => {} })).source, 'disk');
      assert.equal((await readAll(spec.dir, 'search-1')).length, 7);
      await releaseBigQueryFolder(spec, { client, pid: 81, isAlive });

      // BigQuery off (INFINITE_CANVAS_BIGQUERY=0 runs in a throwaway shared root): no state file, no hooks, plain files.
      configureJobListingStreamStorage(null);
      const offRoot = path.join(dir, 'unleased', 'job-streams');
      await writeTwoDays(offRoot);
      assert.equal((await readAll(offRoot, 'search-1')).length, 6);
      assert.equal((await pruneJobListingStream(offRoot, 'search-1', { now: T0 + DAY + JOB_LISTING_STREAM_RETENTION_MS })), 1);
    });
  },
}, {
  // 2026-11-27: a run's end with nothing new fetched the run's three days (91 MB) from BigQuery
  // only to learn that everything had been sent. The index now answers that.
  name: 'job streams: a run\'s end decided from the send index reads none of the run\'s older days, and an old index is rebuilt with marks',
  async run() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'job-streams-noread-'));
    try {
      const root = path.join(base, 'a');
      await appendJobListingStreamRecords(root, 's', [{ type: 'status', code: 'run-started', runId: 'r1', run: {} }, listing(1, 'r1'), listing(2, 'r1')], { now: T0 });
      await appendJobListingStreamRecords(root, 's', [listing(3, 'r1', { job: job(3, { snippet: 'Has text' }) })], { now: T0 + DAY });
      await appendJobListingStreamRecords(root, 's', [listing(9, 'other')], { now: T0 + 2 * DAY });
      const dir = path.join(root, jobListingStreamKey('s'));
      const full = path.join(base, 'full');
      fs.cpSync(root, full, { recursive: true });
      // The run's older days cannot be read at all: only the index can answer.
      const older = [day(T0), day(T0 + DAY)].map(d => path.join(dir, `${d}.jsonl`));
      for (const file of older) fs.chmodSync(file, 0o000);
      const item = { runId: 'r1', jobs: [job(1), job(2), job(3, { snippet: 'Has text' }), job(4)], finished: true, now: () => T0 + 2 * DAY + 5 };
      let viaIndex;
      try { viaIndex = await sendListingsToStream({ root, streamId: 's', ...item }); } finally { for (const file of older) fs.chmodSync(file, 0o600); }
      const viaFull = await sendListingsToStream({ root: full, streamId: 's', ...item, fullRead: true });
      assert.deepEqual(viaIndex, viaFull, 'same counts without reading the older days');
      assert.deepEqual(await readAll(root, 's'), await readAll(full, 's'), 'same records written');
      assert.equal(viaIndex.listings, 1, 'only the new listing is written');

      // A version 1 index (no marks) still answers runStart, is not trusted for marks, and the next append rewrites it.
      const old = path.join(base, 'old');
      fs.cpSync(full, old, { recursive: true });
      const indexFile = path.join(old, jobListingStreamKey('s'), JOB_LISTING_STREAM_INDEX_FILE);
      const v1 = fs.readFileSync(indexFile, 'utf8').split('\n').filter(Boolean).map(line => {
        const { marks: _m, sent: _s, started: _st, ...rest } = JSON.parse(line);
        return JSON.stringify({ ...rest, v: 1 });
      });
      fs.writeFileSync(indexFile, `${v1.join('\n')}\n`);
      const legacy = await readJobListingStreamIndex(old, 's');
      assert.equal(legacy.runStart('r1'), day(T0));
      assert.equal(legacy.runRecords, null, 'no marks from a version 1 index');
      await appendJobListingStreamRecords(old, 's', [listing(5, 'r2')], { now: T0 + 2 * DAY + 10 });
      const rewritten = fs.readFileSync(indexFile, 'utf8').split('\n').filter(Boolean);
      assert.equal(rewritten.length, 1, 'rewritten whole');
      assert.equal(JSON.parse(rewritten[0]).v, 2);
      const upgraded = await readJobListingStreamIndex(old, 's');
      const r1 = upgraded.runRecords('r1');
      assert.deepEqual([...r1.sent].sort(), [jobListingStreamKeyForTest(1), jobListingStreamKeyForTest(2), jobListingStreamKeyForTest(3), jobListingStreamKeyForTest(4)].sort());
      assert.equal(r1.started, true);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  },
},
{
  name: 'job streams: sendListingsToStream with the send index gives exactly what the full read gives',
  async run() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'job-streams-index-'));
    try {
      const root = path.join(base, 'a');
      // Several runs over several days, updates, text arriving late, a torn line, a status-only run.
      await appendJobListingStreamRecords(root, 's', [{ type: 'status', code: 'run-started', runId: 'r1', run: {} }, listing(1, 'r1'), listing(2, 'r1')], { now: T0 });
      await appendJobListingStreamRecords(root, 's', [listing(2, 'r2', { job: job(2, { snippet: 'Has text' }) })], { now: T0 + DAY });
      await appendJobListingStreamRecords(root, 's', [listing(3, 'r1')], { now: T0 + DAY + 10 });
      fs.appendFileSync(path.join(root, jobListingStreamKey('s'), `${day(T0 + DAY)}.jsonl`), '{"v":1,"type":"listing","key":"torn"');
      await appendJobListingStreamRecords(root, 's', [{ type: 'status', code: 'run-started', runId: 'r3', run: {} }], { now: T0 + 2 * DAY });
      // A crash lost the index line of the last append: the next append (and every read) makes it up.
      const indexFile = path.join(root, jobListingStreamKey('s'), JOB_LISTING_STREAM_INDEX_FILE);
      const lines = fs.readFileSync(indexFile, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(indexFile, `${lines.slice(0, -1).join('\n')}\n`);
      const cases = [
        { runId: 'r1', jobs: [job(1), job(2), job(3, { snippet: 'new text' }), job(4)] },
        { runId: 'r2', jobs: [job(2)], finished: true },
        { runId: 'r3', jobs: [job(5)], run: { q: 3 } },
        { runId: 'r9', jobs: [job(1)], run: { q: 9 } },
      ];
      for (const [i, item] of cases.entries()) {
        const a = path.join(base, `case-${i}-index`);
        const b = path.join(base, `case-${i}-full`);
        fs.cpSync(root, a, { recursive: true });
        fs.cpSync(root, b, { recursive: true });
        const now = () => T0 + 2 * DAY + 100;
        const viaIndex = await sendListingsToStream({ root: a, streamId: 's', ...item, now });
        const viaFull = await sendListingsToStream({ root: b, streamId: 's', ...item, now, fullRead: true });
        assert.deepEqual(viaIndex, viaFull, `${item.runId}: same counts`);
        assert.deepEqual(await readAll(a, 's'), await readAll(b, 's'), `${item.runId}: same records written`);
      }
      // After pruning, a key whose only text record was pruned drops out, and a pruned run reads nothing.
      await pruneJobListingStream(root, 's', { now: T0 + DAY + JOB_LISTING_STREAM_RETENTION_MS + 10 });
      const index = await readJobListingStreamIndex(root, 's');
      assert.equal(index.runStart('r1'), day(T0), 'r1 still has a kept record (its first day is pruned; the read continues from the oldest kept day)');
      assert.ok(!index.keysWithText.has(listing(2).job && 'x'));
      for (const runId of ['r1', 'r2', 'r3']) {
        const a = path.join(base, `pruned-${runId}-index`);
        const b = path.join(base, `pruned-${runId}-full`);
        fs.cpSync(root, a, { recursive: true });
        fs.cpSync(root, b, { recursive: true });
        const now = () => T0 + 3 * DAY;
        assert.deepEqual(await sendListingsToStream({ root: a, streamId: 's', runId, jobs: [job(2), job(3)], now }), await sendListingsToStream({ root: b, streamId: 's', runId, jobs: [job(2), job(3)], now, fullRead: true }));
        assert.deepEqual(await readAll(a, 's'), await readAll(b, 's'));
      }
      // A broken index falls back to the full read (and the next append rewrites it).
      fs.writeFileSync(indexFile, 'not json\n');
      assert.equal(await readJobListingStreamIndex(root, 's'), null);
      await appendJobListingStreamRecords(root, 's', [listing(6, 'r4')], { now: T0 + 3 * DAY });
      assert.equal((await readJobListingStreamIndex(root, 's')).runStart('r4'), day(T0 + 3 * DAY));
      assert.equal(fs.readFileSync(indexFile, 'utf8').split('\n').filter(Boolean).length, 1, 'rewritten whole');
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  },
}, {
  name: 'job streams migration: refuses until the apps are closed and opened it on this build; pushes whole, builds the index, verifies, then deletes',
  async run() {
    await withShared(async ({ spec, sharedRoot }) => {
      const client = fakeFilesBigQuery();
      // Streams from before the new build: no state file, no send index.
      configureJobListingStreamStorage(null);
      await writeTwoDays(spec.dir);
      fs.rmSync(path.join(streamDir(spec), JOB_LISTING_STREAM_INDEX_FILE));
      const before = readTree(spec.dir);
      const seen = await readAll(spec.dir, 'search-1');
      assert.match((await moveJobStreamsToBigQuery({ sharedRoot, client, appsRunning: () => ['Job Board'] })).reason, /close Job Board/);
      assert.match((await moveJobStreamsToBigQuery({ sharedRoot, client })).reason, /start job-search and job-board once on this build/);
      // Both builds started (and crashed: the files are still on disk).
      await openBigQueryFolder(spec, { client, pid: 91, isAlive: pid => pid === 91, app: 'job-search' });
      await openBigQueryFolder(spec, { client, pid: 92, isAlive: pid => pid === 92, app: 'job-board' });
      configureJobListingStreamStorage(null);
      const dry = await moveJobStreamsToBigQuery({ sharedRoot, client, dryRun: true, pid: 93, isAlive: pid => pid === 93 });
      assert.equal(dry.reason, 'dry run');
      assert.equal(dry.kept.length, 3);
      assert.deepEqual(readTree(spec.dir), before, 'a dry run changes nothing');
      const moved = await moveJobStreamsToBigQuery({ sharedRoot, client, pid: 93, isAlive: pid => pid === 93 });
      assert.equal(moved.moved, true, moved.reason);
      assert.equal(moved.indexed, 1, 'the missing send index was built');
      assert.equal(moved.deleted.length, 4);
      assert.equal(fs.existsSync(spec.dir), false);
      await openBigQueryFolder(spec, { client, pid: 94, isAlive });
      assert.deepEqual(await readAll(spec.dir, 'search-1'), seen, 'the moved streams read exactly as before');
      const key = jobListingStreamKey('search-1');
      for (const [rel, text] of Object.entries(before)) assert.equal(readTree(spec.dir)[rel], text, `${rel} byte for byte`);
      await readJobListingStreamIndex(spec.dir, 'search-1'); // the index is fetched on first use
      assert.ok(readTree(spec.dir)[`${key}/${JOB_LISTING_STREAM_INDEX_FILE}`]);
      await releaseBigQueryFolder(spec, { client, pid: 94, isAlive });
      // Safe to repeat: nothing left to move.
      assert.equal((await moveJobStreamsToBigQuery({ sharedRoot, client, pid: 95, isAlive: pid => pid === 95 })).reason, 'nothing to move');
    });
  },
}, {
  name: 'job streams: a send index appended over many days sits in one partition, so a cold open scans one day for it',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 91, isAlive };
      const dir = streamDir(spec);
      for (let n = 0; n < 6; n += 1) {
        await openBigQueryFolder(spec, options);
        const at = T0 + n * DAY;
        await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(n + 1)], { now: at, label: 'Product roles' });
        // Every file was last written that day.
        for (const name of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, name), new Date(at), new Date(at));
        assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      }
      const index = `${jobListingStreamKey('search-1')}/${JOB_LISTING_STREAM_INDEX_FILE}`;
      const indexRows = client.rows.filter(row => row.rel_path === index);
      assert.ok(indexRows.filter(row => row.base_sha256).length >= 5, 'appended as segments');
      assert.equal(new Set(indexRows.map(row => day(ms(row.recorded_at)))).size, 1, 'every segment is in its chain\'s first day');
      assert.ok(indexRows.every(row => ms(row.modified_at) >= T0), 'modified_at still says when each was written');
      client.queries.length = 0;
      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      const contents = client.queries.filter(query => query.kind === '-- files:contents');
      assert.equal(contents.length, 1);
      const ranges = Object.keys(contents[0].params).filter(key => /^lo\d+$/.test(key)).map(key => [contents[0].params[key], contents[0].params[`hi${key.slice(2)}`]]);
      assert.deepEqual(ranges, [[Date.UTC(2026, 10, 20), Date.UTC(2026, 10, 21) - 1]], 'one day partition, not six');
      assert.deepEqual((await readAll(spec.dir, 'search-1')).map(record => record.job.title), [1, 2, 3, 4, 5, 6].map(n => `Engineer ${n}`));
      await releaseBigQueryFolder(spec, options);
    });
  },
}, {
  name: 'job streams: an append already queued when the quit releases the streams is in what is pushed',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 91, isAlive });
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(1)], { now: T0 });
      await releaseBigQueryFolder(spec, { client, pid: 91, isAlive });
      // The day is only in BigQuery now, and its fetch is slow.
      const query = client.query;
      client.query = async (options) => {
        if (options.query.startsWith('-- files:contents')) await new Promise(resolve => setTimeout(resolve, 200));
        return query(options);
      };
      await openBigQueryFolder(spec, { client, pid: 92, isAlive });
      // A run's last status, still being written (its day still being fetched) as the quit starts.
      const last = appendJobListingStreamRecords(spec.dir, 'search-1', [{ type: 'status', code: 'source-stopped', runId: 'run-1' }], { now: T0 + 1000 });
      await new Promise(resolve => setTimeout(resolve, 20));
      const released = await releaseBigQueryFolders({ client, pid: 92, isAlive, budgetMs: 5000 });
      await last;
      assert.equal(released.find(result => result.store === spec.store).outcome, 'pushed');
      assert.equal(fs.existsSync(spec.dir), false);
      await openBigQueryFolder(spec, { client, pid: 93, isAlive });
      assert.equal((await readLatestJobListingStreamStatus(spec.dir, 'search-1'))?.code, 'source-stopped', 'the restart shows the stopped status');
      await releaseBigQueryFolder(spec, { client, pid: 93, isAlive });
    });
  },
}, {
  name: 'quit: the BigQuery release waits (bounded) for running work to stop, and has no 20 s cap',
  async run() {
    let clock = 0;
    const gate = createQuitWorkGate({ waitMs: 50, backstopMs: 25000, releaseBackstopMs: 600000, now: () => clock });
    await gate.wait();
    assert.equal(gate.releaseBudgetMs(), 598500, 'no quit begun: no wait, the whole release backstop');
    gate.begin();
    let done = false;
    const waiting = gate.wait().then(() => { done = true; });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(done, false, 'waits while work is stopping');
    gate.workStopped();
    await waiting;
    clock = 6000;
    assert.equal(gate.releaseBudgetMs(), 592500, 'what is left of the release backstop, less a margin (no 20 s cap)');
    clock = 599000;
    assert.equal(gate.releaseBudgetMs(), 5000);
    assert.ok(createQuitWorkGate().releaseBudgetMs() > 9 * 60 * 1000, 'the default release budget is minutes, not 20 s');
    const timed = createQuitWorkGate({ waitMs: 20 });
    timed.begin();
    const started = Date.now();
    await timed.wait();
    assert.ok(Date.now() - started < 1000, 'a stuck closer does not hold the release');
    const main = fs.readFileSync(path.resolve('shared/electron/main.js'), 'utf8');
    assert.match(main, /addAppModule\(\{ shutdown: async \(\) => \{[\s\S]*?await quitWorkGate\.wait\(\);[\s\S]*?await quitWorkGate\.trackRelease\([\s\S]*?const budgetMs = quitWorkGate\.releaseBudgetMs\(\);[\s\S]*?await releaseBigQueryFolders\(\{\s*budgetMs, /);
    assert.match(main, /quitWorkGate\.begin\(\);\s*const claudeRunnerStop = shutdownAppModules\(\);/);
    assert.match(main, /closeAllPages\(\),\s*closeStealthBrowser\(true\),\s*stopAppModules\(\),\s*\]\)\.finally\(\(\) => quitWorkGate\.workStopped\(\)\);/);
    assert.match(main, /const backstop = quitWorkGate\.backstop\(\);[\s\S]*?await Promise\.race\(\[cleanup\(\), backstop\.done\]\);/);
    assert.doesNotMatch(main, /QUIT_BACKSTOP_MS = 25000/, 'the old 25 s race over the whole cleanup is gone');
  },
}, {
  name: 'quit: the backstop waits past its short limit only while a release runs, up to the release backstop',
  async run() {
    const gate = createQuitWorkGate({ backstopMs: 20, releaseBackstopMs: 400 });
    // Nothing releasing: the short backstop.
    let started = Date.now();
    const idle = gate.backstop();
    await idle.done;
    assert.ok(Date.now() - started < 300, 'no release: the short backstop ends the wait');
    // A release that outlasts the short backstop holds it until the release ends.
    let finishRelease;
    const release = gate.trackRelease(() => new Promise((resolve) => { finishRelease = resolve; }));
    started = Date.now();
    const held = gate.backstop();
    let ended = false;
    void held.done.then(() => { ended = true; });
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(ended, false, 'a release under way keeps the quit waiting');
    assert.equal(gate.releasing(), true);
    finishRelease('ok');
    assert.equal(await release, 'ok');
    await held.done;
    assert.ok(Date.now() - started < 300, 'ends as soon as the release ends');
    // A release that never ends is cut off by the release backstop (its rows stay on disk).
    void gate.trackRelease(() => new Promise(() => {}));
    started = Date.now();
    await gate.backstop().done;
    assert.ok(Date.now() - started >= 390, 'the release backstop is the hard limit');
    const cancelled = gate.backstop();
    cancelled.cancel();
  },
}, {
  name: 'quit progress: a folder push reports its rows, bytes sent and confirmed per store, live',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 95, isAlive });
      await writeTwoDays(spec.dir);
      const snapshots = [];
      const released = await releaseBigQueryFolders({ client, pid: 95, isAlive, onProgress: snapshot => snapshots.push(snapshot) });
      assert.equal(released.find(result => result.store === spec.store).outcome, 'pushed');
      assert.ok(snapshots.length >= 3, 'several updates, not just the end');
      const mine = snapshots.map(snapshot => snapshot.stores.find(store => store.store === spec.store));
      assert.equal(mine[0].phase, 'waiting', 'every store is listed from the first update');
      const last = mine.at(-1);
      const pushedRows = client.rows.filter(row => row.store === spec.store).length;
      assert.equal(last.phase, 'done');
      assert.equal(last.outcome, 'pushed');
      assert.equal(last.label, spec.store.split('/').pop(), 'shown by its short name');
      assert.equal(last.rows, pushedRows, 'the total is the rows this store pushed');
      assert.equal(last.sentRows, last.rows);
      assert.equal(last.confirmedRows, last.rows);
      assert.ok(last.bytes > 0 && last.sentBytes === last.bytes && last.confirmedBytes === last.bytes);
      assert.ok(mine.some(store => store.phase === 'sending' && store.sentRows < store.rows), 'shows rows queued before they are sent');
      assert.ok(mine.some(store => store.sentRows === store.rows && store.confirmedRows === 0), 'sent before confirmed');
      const fractions = snapshots.map(snapshot => snapshot.overall.fraction);
      assert.ok(fractions.every((value, index) => index === 0 || value >= fractions[index - 1]), 'the overall bar never goes back');
      assert.equal(fractions.at(-1), 1);
      assert.equal(snapshots.at(-1).overall.done, snapshots.at(-1).overall.stores);
    });
  },
}, {
  name: 'quit progress: a push BigQuery does not confirm ends kept, not confirmed, and the store stays on disk',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 96, isAlive });
      await writeTwoDays(spec.dir);
      client.failLoad = () => Object.assign(new Error('network down'), { code: 'ECONNRESET' });
      const snapshots = [];
      const released = await releaseBigQueryFolders({ client, pid: 96, isAlive, onProgress: snapshot => snapshots.push(snapshot) });
      assert.equal(released.find(result => result.store === spec.store).outcome, 'kept');
      const last = snapshots.at(-1).stores.find(store => store.store === spec.store);
      assert.equal(last.phase, 'done');
      assert.equal(last.outcome, 'kept');
      assert.ok(last.rows > 0);
      assert.equal(last.confirmedRows, 0);
      assert.equal(last.sendingRows, 0, 'nothing is shown as still on the way once the store is done');
      assert.ok(fs.existsSync(streamDir(spec)), 'the local copy stays for the next start');
    });
  },
}, {
  name: 'job streams: an append waiting on a BigQuery fetch shows in the write state; a removal asked meanwhile drops it and nothing re-creates the stream',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 81, isAlive };
      await openBigQueryFolder(spec, options);
      await appendJobListingStreamRecords(spec.dir, 'search-1', [listing(1)], { now: T0 });
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      assert.deepEqual(jobListingStreamWriteState(), { queued: 0, waitingSince: null, byStream: [] });
      // Without a saved hash of the day BigQuery holds, an append cannot go to a tail.
      editState(spec, state => { delete state.hashes; });

      // The day is only in BigQuery, so the next append fetches it first; hold that fetch.
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let fetching = false;
      const query = client.query;
      client.query = async (options2) => {
        if (options2.query.startsWith('-- files:contents')) { fetching = true; await gate; }
        return query(options2);
      };
      const before = Date.now();
      const first = appendJobListingStreamRecords(spec.dir, 'search-1', [listing(2)], { now: T0 + 1000 });
      for (let i = 0; i < 1000 && !fetching; i += 1) await new Promise(resolve => setImmediate(resolve));
      assert.equal(fetching, true, 'the append is fetching its day');
      const second = appendJobListingStreamRecords(spec.dir, 'search-1', [listing(3)], { now: T0 + 2000 });
      const waiting = jobListingStreamWriteState();
      assert.equal(waiting.queued, 2);
      assert.ok(Number.isFinite(waiting.waitingSince) && waiting.waitingSince >= before && waiting.waitingSince <= Date.now());
      // Per stream: the one stream is named by the report digest of its id
      // (the first 10 hex of the folder name), with both steps and the wait.
      const streamTag = `#${crypto.createHash('sha256').update('search-1', 'utf8').digest('hex').slice(0, 10)}`;
      assert.deepEqual(waiting.byStream, [{ stream: streamTag, queued: 2, waitingSince: waiting.waitingSince }]);

      const removal = removeJobListingStream(spec.dir, 'search-1');
      assert.equal(jobListingStreamWriteState().queued, 3, 'the removal waits its turn');
      release();
      assert.deepEqual(await first, { appended: 0, skipped: 1, removed: true }, 'the fetched append is dropped, not written');
      assert.deepEqual(await second, { appended: 0, skipped: 1, removed: true }, 'a queued append never fetches');
      assert.equal(await removal, true);
      assert.equal(fs.existsSync(streamDir(spec)), false, 'nothing queued before the removal re-created the stream');
      assert.deepEqual(jobListingStreamWriteState(), { queued: 0, waitingSince: null, byStream: [] });
    });
  },
}, {
  name: 'job streams: on plain disk an append queued before a removal is dropped, and pruning waits for the appends before it',
  async run() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'job-stream-remove-'));
    try {
      await appendJobListingStreamRecords(root, 'search-1', [listing(1)], { now: T0 });
      const queued = appendJobListingStreamRecords(root, 'search-1', [listing(2)], { now: T0 + DAY });
      const removed = removeJobListingStream(root, 'search-1');
      assert.deepEqual(await queued, { appended: 0, skipped: 1, removed: true });
      assert.equal(await removed, true);
      assert.equal(fs.existsSync(path.join(root, jobListingStreamKey('search-1'))), false);
      // An append asked after the removal starts a new stream.
      await appendJobListingStreamRecords(root, 'search-1', [listing(5)], { now: T0 });
      assert.deepEqual((await readAll(root, 'search-1')).map(record => record.job.title), ['Engineer 5']);
      await removeJobListingStream(root, 'search-1');

      // Age pruning runs in the appends' queue: the append asked first lands first, and its day is kept.
      await appendJobListingStreamRecords(root, 'search-1', [listing(3)], { now: T0 });
      const later = appendJobListingStreamRecords(root, 'search-1', [listing(4)], { now: T0 + 40 * DAY });
      const pruned = pruneJobListingStream(root, 'search-1', { now: T0 + 40 * DAY, holds: {} });
      await later;
      assert.equal(await pruned, 1);
      assert.deepEqual((await readAll(root, 'search-1')).map(record => record.job.title), ['Engineer 4']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
}, {
  name: 'resumable SHA-256: matches node:crypto at every split, block edge and saved state, and a wrong state is refused',
  async run() {
    for (let n = 0; n <= 200; n += 1) {
      const data = crypto.randomBytes(n);
      for (const split of new Set([0, 1, 55, 56, 63, 64, 65, Math.floor(n / 2), n].filter(at => at <= n))) {
        const head = updateSha256(createSha256State(), data.subarray(0, split));
        const saved = JSON.parse(JSON.stringify(serializeSha256(head)));
        const resumed = updateSha256(parseSha256(saved), data.subarray(split));
        assert.equal(digestSha256(resumed), sha256Hex(data), `length ${n}, split ${split}`);
        assert.equal(digestSha256(head), sha256Hex(data.subarray(0, split)), 'a digest does not change the state');
        assert.equal(resumed.lastByte, n ? data[n - 1] : null);
      }
    }
    const big = crypto.randomBytes(3 * 1024 * 1024 + 17);
    assert.equal(digestSha256(await updateSha256Async(createSha256State(), big, { chunk: 1024 * 1024 })), sha256Hex(big));
    const saved = serializeSha256(updateSha256(createSha256State(), big));
    assert.ok(sha256StateFor(saved, sha256Hex(big), big.length));
    assert.equal(sha256StateFor(saved, sha256Hex(big), big.length + 1), null, 'the size must match');
    assert.equal(sha256StateFor(saved, sha256Hex(Buffer.from('x')), big.length), null, 'the digest must match');
    assert.equal(sha256StateFor({ ...saved, pending: 'zz' }, sha256Hex(big), big.length), null, 'a malformed state is refused');
  },
}, {
  name: 'job streams tails: the first append to a day only BigQuery holds fetches nothing; reads, release and reopen give exactly the bytes and offsets of a plain file',
  async run() {
    await withShared(async ({ dir, spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 51, isAlive };
      const control = path.join(dir, 'control-streams');
      await openBigQueryFolder(spec, options);
      await writeTwoDays(spec.dir);
      await writeTwoDays(control);
      const end = (await readAll(spec.dir, 'search-1')).at(-1).next;
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      await openBigQueryFolder(spec, options);
      await readJobListingStreamIndex(spec.dir, 'search-1'); // the index is fetched on first use, not at open
      client.queries.length = 0;

      const at = T0 + DAY + 5000;
      await appendBoth(spec, control, [{ type: 'status', code: 'run-started', runId: 'run-3', run: { q: 2 } }, listing(5, 'run-3'), listing(6, 'run-3')], at);
      assert.equal(contentsQueries(client), 0, 'the append fetched nothing');
      assert.equal(fs.existsSync(fullDayFile(spec, at)), false, 'the day stays in BigQuery');
      assert.equal(tailsOf(spec).length, 1, 'the append went to a tail');

      // A Board at the end of what BigQuery held reads the new records at the same offsets, from the tail alone.
      const fresh = await readAll(spec.dir, 'search-1', end);
      assert.equal(fresh.length, 3);
      assert.deepEqual(fresh, await readAll(control, 'search-1', end));
      assert.deepEqual(await readLatestJobListingStreamStatus(spec.dir, 'search-1'), await readLatestJobListingStreamStatus(control, 'search-1'), 'the status comes from the tail');
      assert.deepEqual(await jobListingStreamTailPosition(spec.dir, 'search-1'), await jobListingStreamTailPosition(control, 'search-1'));
      const index = await readJobListingStreamIndex(spec.dir, 'search-1');
      assert.equal(index.runStart('run-3'), day(at), 'the send index took the tail in');
      assert.deepEqual([...index.runRecords('run-3').sent].sort(), [5, 6].map(jobListingStreamKeyForTest).sort());
      assert.equal(contentsQueries(client), 0, 'reading after the old end fetched nothing either');

      // A reader from the start fetches the base once, into a cache beside the tail, never into the day file.
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
      assert.ok(contentsQueries(client) >= 1);
      assert.equal(fs.existsSync(fullDayFile(spec, at)), false, 'the tail is never merged in place');
      await appendBoth(spec, control, [listing(7, 'run-3')], at + 1000);
      assert.equal(tailsOf(spec).length, 1, 'later appends keep to the same tail');
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));

      // The release pushes the tail as a segment that names the whole file's hash.
      const before = client.rows.length;
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      const bytes = controlDayBytes(control, at);
      const pushed = client.rows.slice(before).filter(row => row.rel_path === dayRelOf(at));
      assert.ok(pushed.length > 0 && pushed.every(row => row.base_sha256 && row.segment_offset > 0), 'a segment, not a whole push');
      assert.equal(pushed[0].content_sha256, sha256Hex(bytes));
      assert.equal(pushed[0].size_bytes, bytes.length);
      assert.equal(fs.existsSync(spec.dir), false, 'tail and base cache are gone with the folder');

      await openBigQueryFolder(spec, options);
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
      assert.ok(fs.readFileSync(fullDayFile(spec, at)).equals(bytes), 'BigQuery rebuilds the day byte for byte');
      await readJobListingStreamIndex(spec.dir, 'search-1'); // the index is fetched on first use, not at open
      const indexRel = `${jobListingStreamKey('search-1')}/${JOB_LISTING_STREAM_INDEX_FILE}`;
      assert.equal(readTree(spec.dir)[indexRel], readTree(control)[indexRel], 'the send index is the one a plain file gives');
    });
  },
}, {
  name: 'job streams tails: a base ending in a torn line gets its newline; an older app\'s lease or a missing hash falls back to the fetch, then tails resume',
  async run() {
    await withShared(async ({ dir, spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 52, isAlive };
      const control = path.join(dir, 'control-streams');
      await openBigQueryFolder(spec, options);
      await appendBoth(spec, control, [listing(1)], T0);
      const torn = '{"v":1,"type":"listing","ke';
      fs.appendFileSync(fullDayFile(spec, T0), torn);
      fs.appendFileSync(path.join(control, jobListingStreamKey('search-1'), `${day(T0)}.jsonl`), torn);
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      client.queries.length = 0;
      await appendBoth(spec, control, [listing(2)], T0 + 1000);
      // (The send index's last position is before the torn line, inside the
      // base, so bringing the index up to date reads the base: a crash-only case.)
      const [tail] = tailsOf(spec);
      assert.equal(fs.readFileSync(path.join(streamDir(spec), tail), 'utf8')[0], '\n', 'the tail starts on a fresh line, as a whole-file append would');
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
      assert.ok(fs.readFileSync(fullDayFile(spec, T0)).equals(controlDayBytes(control, T0)));
      await releaseBigQueryFolder(spec, options);

      // A lease taken by a build that does not know tails: the day is fetched first, as before.
      await openBigQueryFolder(spec, options);
      editState(spec, state => { state.leases = state.leases.map(lease => ({ ...lease, tails: undefined })); });
      client.queries.length = 0;
      await appendBoth(spec, control, [listing(3)], T0 + 2000);
      assert.ok(contentsQueries(client) >= 1);
      assert.equal(tailsOf(spec).length, 0);
      assert.ok(fs.existsSync(fullDayFile(spec, T0)));
      await releaseBigQueryFolder(spec, options);

      // No saved hash of the version BigQuery holds: fetched first too.
      await openBigQueryFolder(spec, options);
      editState(spec, state => { delete state.hashes; });
      client.queries.length = 0;
      await appendBoth(spec, control, [listing(4)], T0 + 3000);
      assert.ok(contentsQueries(client) >= 1);
      assert.equal(tailsOf(spec).length, 0);
      await releaseBigQueryFolder(spec, options);

      // That release saved the hash again: the next session's append fetches nothing.
      await openBigQueryFolder(spec, options);
      await readJobListingStreamIndex(spec.dir, 'search-1'); // the index is fetched on first use, not at open
      client.queries.length = 0;
      await appendBoth(spec, control, [listing(5)], T0 + 4000);
      assert.equal(contentsQueries(client), 0);
      assert.equal(tailsOf(spec).length, 1);
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      await readAll(spec.dir, 'search-1');
      assert.ok(fs.readFileSync(fullDayFile(spec, T0)).equals(controlDayBytes(control, T0)));
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
    });
  },
}, {
  name: 'job streams tails: an unconfirmed tail push then more appends pushes only the rest; a lost hash state fetches the base once at release',
  async run() {
    await withShared(async ({ dir, spec }) => {
      const client = fakeFilesBigQuery();
      const logs = [];
      const options = { client, pid: 53, isAlive, log: line => logs.push(line) };
      const control = path.join(dir, 'control-streams');
      await openBigQueryFolder(spec, options);
      await writeTwoDays(spec.dir);
      await writeTwoDays(control);
      await releaseBigQueryFolder(spec, options);
      const at = T0 + DAY + 1000;
      await openBigQueryFolder(spec, options);
      await appendBoth(spec, control, [listing(5, 'run-2')], at);
      client.failLoad = () => new Error('network down');
      assert.equal((await releaseBigQueryFolder(spec, { ...options, deadline: Date.now() + 600 })).outcome, 'kept');
      assert.equal(tailsOf(spec).length, 1, 'the tail stays');
      client.failLoad = null;
      assert.equal((await openBigQueryFolder(spec, options)).source, 'disk');
      await appendBoth(spec, control, [listing(6, 'run-2')], at + 1000);
      assert.equal(tailsOf(spec).length, 1, 'the same tail grows');
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      assert.equal(new Set(client.rows.map(row => row.dedup_key)).size, client.rows.length, 'nothing is stored twice');
      const rel = dayRelOf(at);
      const stored = client.rows.filter(row => row.rel_path === rel).reduce((total, row) => total + Buffer.byteLength(row.content, 'utf8'), 0);
      assert.equal(stored, controlDayBytes(control, at).length, 'each byte of the day is stored once');
      await openBigQueryFolder(spec, options);
      await readAll(spec.dir, 'search-1');
      assert.ok(fs.readFileSync(fullDayFile(spec, at)).equals(controlDayBytes(control, at)));
      await releaseBigQueryFolder(spec, options);

      // The saved hash states are lost while a tail waits: the release fetches the base to sign the segment.
      await openBigQueryFolder(spec, options);
      await appendBoth(spec, control, [listing(7, 'run-2')], at + 2000);
      editState(spec, state => { delete state.hashes; });
      client.queries.length = 0;
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      assert.ok(contentsQueries(client) >= 1);
      assert.ok(logs.some(line => line.includes('no saved hash')));
      await openBigQueryFolder(spec, options);
      await readAll(spec.dir, 'search-1');
      assert.ok(fs.readFileSync(fullDayFile(spec, at)).equals(controlDayBytes(control, at)));
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
    });
  },
}, {
  name: 'job streams tails: a fetch that lands after a tail started becomes its base; the reader reads base + tail; no whole day file appears',
  async run() {
    await withShared(async ({ dir, spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 54, isAlive };
      const control = path.join(dir, 'control-streams');
      await openBigQueryFolder(spec, options);
      await writeTwoDays(spec.dir);
      await writeTwoDays(control);
      await releaseBigQueryFolder(spec, options);
      await openBigQueryFolder(spec, options);
      await readJobListingStreamIndex(spec.dir, 'search-1'); // the index is fetched on first use, not at open
      const at = T0 + DAY + 1000;
      let open;
      const gate = new Promise((resolve) => { open = resolve; });
      const query = client.query;
      let waiting = false;
      client.query = async (options2) => {
        if (options2.query.startsWith('-- files:contents')) { waiting = true; await gate; }
        return query(options2);
      };
      const from = { day: day(at), offset: 0 };
      const reading = readAll(spec.dir, 'search-1', from);
      for (let i = 0; i < 200 && !waiting; i += 1) await new Promise(resolve => setTimeout(resolve, 5));
      assert.ok(waiting, 'the reader is fetching the day');
      await appendBoth(spec, control, [listing(5, 'run-2')], at);
      assert.equal(tailsOf(spec).length, 1);
      open();
      assert.deepEqual(await reading, await readAll(control, 'search-1', from));
      assert.equal(fs.existsSync(fullDayFile(spec, at)), false, 'the fetched bytes did not land as the day file');
      assert.ok(fs.readdirSync(streamDir(spec)).some(name => name.endsWith('.base')), 'they became the tail\'s base');
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      await openBigQueryFolder(spec, options);
      await readAll(spec.dir, 'search-1');
      assert.ok(fs.readFileSync(fullDayFile(spec, at)).equals(controlDayBytes(control, at)));
    });
  },
}, {
  name: 'job streams tails: a pruned day with a tail is tombstoned and its tail removed; two apps share one tail and the last out pushes it',
  async run() {
    await withShared(async ({ dir, spec }) => {
      const client = fakeFilesBigQuery();
      const search = { client, pid: 55, isAlive };
      const board = { client, pid: 56, isAlive };
      const control = path.join(dir, 'control-streams');
      await openBigQueryFolder(spec, search);
      await writeTwoDays(spec.dir);
      await writeTwoDays(control);
      await releaseBigQueryFolder(spec, search);

      await openBigQueryFolder(spec, search);
      await openBigQueryFolder(spec, board);
      const at = T0 + DAY + 1000;
      await appendBoth(spec, control, [listing(5, 'run-2')], at);
      assert.equal(tailsOf(spec).length, 1);
      assert.equal((await releaseBigQueryFolder(spec, search)).outcome, 'in-use');
      assert.equal(tailsOf(spec).length, 1, 'the tail stays while the Board holds the folder');
      assert.deepEqual(await readAll(spec.dir, 'search-1'), await readAll(control, 'search-1'));
      assert.equal((await releaseBigQueryFolder(spec, board)).outcome, 'pushed');
      await openBigQueryFolder(spec, search);
      await readAll(spec.dir, 'search-1');
      assert.ok(fs.readFileSync(fullDayFile(spec, at)).equals(controlDayBytes(control, at)));
      await releaseBigQueryFolder(spec, search);

      await openBigQueryFolder(spec, search);
      await appendBoth(spec, control, [listing(6, 'run-2')], at + 1000);
      assert.equal(tailsOf(spec).length, 1);
      assert.equal(await pruneJobListingStream(spec.dir, 'search-1', { now: T0 + 40 * DAY, holds: {} }), 2);
      assert.equal(tailsOf(spec).length, 0, 'the tail went with its day');
      const before = client.rows.length;
      assert.equal((await releaseBigQueryFolder(spec, search)).outcome, 'pushed');
      const added = client.rows.slice(before);
      assert.deepEqual(added.filter(row => row.encoding === 'deleted').map(row => row.rel_path).sort(), [dayRelOf(T0), dayRelOf(at)].sort());
      assert.equal(added.filter(row => row.rel_path === dayRelOf(at) && row.encoding !== 'deleted').length, 0, 'the tail was not pushed');
      await openBigQueryFolder(spec, search);
      assert.deepEqual(await readAll(spec.dir, 'search-1'), []);
    });
  },
}];
