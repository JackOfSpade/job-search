// Seen history on the BigQuery folder store (docs/bigquery-storage-design.md,
// "Hot stores: BigQuery only", Store 2, with the G0/G1 folder-store groundwork
// it needs): byte-exact rebuilds, crash recovery, both apps open, the G0.1
// write guard, the G0.2 stray-file merge, the pruned queries and the migration.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox, flushBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import {
  bigQueryFolderNeedsOpen,
  folderStateFile,
  isBigQueryFolderOpen,
  jobAppBigQueryFolders,
  openBigQueryFolder,
  openJobAppBigQueryFolders,
  releaseBigQueryFolder,
  releaseBigQueryFolders,
  SEEN_HISTORY_FILES,
  seenHistoryFolderSpec,
} from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { moveSeenHistoryToBigQuery } from '../../shared/electron/bigquery/bigQueryHotMove.js';
import { jobsHistoryRows } from '../../shared/electron/bigquery/bigQueryMirror.js';
import {
  appendJobsHistory,
  appendJudgedJobsHistory,
  appendShownJobsHistoryV2,
  configureSharedJobsHistoryRoot,
  loadJobsHistory,
  loadJobsHistoryV2,
  stageDisplayedJobsHistory,
} from '../../shared/electron/ipc/jobsHistory.js';
import { loadCoordinatorHistory, loadSoloSeenHistory } from '../../shared/electron/ipc/jobCoordinatorHistory.js';

const CANVAS = '/nowhere/canvas.json';
const ms = value => Date.parse(value?.value ?? value);
const [V1, PENDING, V2] = SEEN_HISTORY_FILES;

// An in-memory `files` (and `jobs_history`) table. Each query is recognised by
// its leading comment and answered the way the SQL would, partition filters
// included, so a range that misses a row's day misses the row.
function fakeFilesBigQuery() {
  const rows = [];
  const queries = [];
  const fake = {
    rows,
    queries,
    failLoad: null,
    tableRef: table => `\`${table}\``,
    async load({ table, filePath }) {
      if (fake.failLoad) throw fake.failLoad();
      rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => ({ ...JSON.parse(line), _table: table })));
      return { ok: true };
    },
    async query({ query, params }) {
      const kind = query.split('\n')[0];
      queries.push({ kind, params });
      const files = rows.filter(row => row._table === 'folder_files' && row.store === params.store);
      const inRanges = (row) => {
        const ranges = Object.keys(params).filter(key => /^lo\d+$/.test(key)).map(key => [params[key], params[`hi${key.slice(2)}`]]);
        return ranges.some(([lo, hi]) => ms(row.recorded_at) >= lo && ms(row.recorded_at) <= hi);
      };
      if (kind === '-- files:versions') {
        // Phase 1 never gets `content`.
        return { rows: files.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !['content', '_table', 'dedup_key'].includes(key)))) };
      }
      if (kind === '-- files:contents') {
        const shas = new Set(params.shas);
        const grouped = new Map();
        for (const row of files.filter(item => shas.has(item.content_sha256) && inRanges(item))) grouped.set(`${row.rel_path}\n${row.chunk_index}\n${row.content_sha256}`, row);
        return { rows: [...grouped.values()].map(row => ({ rel_path: row.rel_path, chunk_index: row.chunk_index, content_sha256: row.content_sha256, content: row.content })) };
      }
      if (kind === '-- files:present') {
        const keys = new Set(params.keys);
        const ranged = Number.isFinite(params.lo);
        return { rows: [...new Set(files.filter(row => keys.has(row.dedup_key) && (!ranged || (ms(row.recorded_at) >= params.lo && ms(row.recorded_at) <= params.hi))).map(row => row.dedup_key))].map(dedup_key => ({ dedup_key })) };
      }
      if (kind === '-- jobs_history:present') {
        const keys = new Set(params.keys);
        return { rows: rows.filter(row => row._table === 'jobs_history' && keys.has(row.dedup_key)).map(row => ({ dedup_key: row.dedup_key })) };
      }
      if (kind.startsWith('-- hot_records')) return { rows: [] };
      throw new Error(`unexpected query ${kind}`);
    },
  };
  return fake;
}

async function withShared(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-seen-history-'));
  const sharedRoot = path.join(dir, 'infinite-canvas-shared');
  fs.mkdirSync(sharedRoot, { recursive: true });
  let clock = 1800000000000;
  try {
    configureBigQueryOutbox({ root: sharedRoot, app: 'test', now: () => (clock += 1000) });
    configureSharedJobsHistoryRoot(sharedRoot);
    return await fn({ dir, sharedRoot, spec: seenHistoryFolderSpec({ sharedRoot }) });
  } finally {
    configureSharedJobsHistoryRoot(null);
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const job = (n, extra = {}) => ({ source: 'linkedin', company: `Company ${n}`, title: `Engineer ${n}`, location: 'Remote', url: `https://example.com/jobs/${n}`, ...extra });

const readFiles = spec => Object.fromEntries(spec.files.filter(name => fs.existsSync(path.join(spec.dir, name))).map(name => [name, fs.readFileSync(path.join(spec.dir, name), 'utf8')]));

async function visibleState() {
  return {
    legacy: await loadJobsHistory(CANVAS),
    v2: await loadJobsHistoryV2(CANVAS),
    coordinator: await loadCoordinatorHistory(CANVAS),
    solo: await loadSoloSeenHistory(CANVAS, 'member-a'),
  };
}

async function writeSomeHistory(from = 1) {
  assert.equal((await appendJobsHistory(CANVAS, [job(from), job(from + 1)])).written, 2);
  await stageDisplayedJobsHistory(CANVAS, [{ hubId: 'hub-1', runId: `run-${from}`, rows: [job(from + 2)] }]);
  assert.equal((await appendJudgedJobsHistory(CANVAS, [job(from + 3)], { brief: 'member-a', briefKey: 'k1' })).written, 1);
  assert.equal((await appendShownJobsHistoryV2(CANVAS, [job(from + 4)], { brief: 'member-a', briefKey: 'k1' })).written, 1);
}

const isAlive = () => true;

export default [{
  name: 'seen history: its folder spec is last in the job apps\' folders, shared, and released right after the verdicts',
  async run() {
    const sharedRoot = '/x/infinite-canvas-shared';
    const specs = jobAppBigQueryFolders({ sharedRoot, userData: '/x/Job Board' });
    const history = specs[specs.length - 1];
    assert.equal(history.store, 'folder:infinite-canvas-shared/jobs-history');
    assert.deepEqual(history.files, ['jobs.jobs-history.csv', 'jobs.jobs-history.csv.pending.json', 'jobs.jobs-history.v2.csv']);
    assert.equal(history.dir, sharedRoot);
    assert.equal(history.shared, true);
    assert.equal(history.rank, 1);
    assert.equal(specs.find(spec => spec.files).store, 'folder:infinite-canvas-shared/company-research-cache.json', 'the research cache is still the first single-file spec');
  },
}, {
  name: 'seen history: pushed and deleted at quit, then rebuilt byte for byte; matching reads are identical after restart',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 11, isAlive };
      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      assert.deepEqual(client.queries.map(query => query.kind), ['-- files:versions'], 'an empty store needs no content query');
      await writeSomeHistory();
      const before = readFiles(spec);
      assert.deepEqual(Object.keys(before).sort(), [...SEEN_HISTORY_FILES].sort());
      const seen = await visibleState();
      const released = await releaseBigQueryFolder(spec, options);
      assert.equal(released.outcome, 'pushed');
      assert.equal(released.deleted, 3);
      assert.deepEqual(readFiles(spec), {}, 'nothing is left on disk once BigQuery holds it');
      assert.ok(!client.queries.some(query => query.kind === '-- files:present' && !Number.isFinite(query.params.lo)), 'confirmation is pruned by recorded_at');

      client.queries.length = 0;
      assert.equal((await openBigQueryFolder(spec, options)).source, 'bigquery');
      assert.deepEqual(readFiles(spec), before, 'rebuilt byte for byte');
      assert.deepEqual(await visibleState(), seen, 'matching, cooldown and solo reads see exactly what they saw before the restart');
      const contents = client.queries.find(query => query.kind === '-- files:contents');
      assert.ok(contents, 'phase 2 reads content');
      assert.equal(contents.params.shas.length, 3, 'content only for the three winners');
      assert.ok(Number.isFinite(contents.params.lo0) && contents.params.hi0 - contents.params.lo0 < 86400000 * 2, 'and only in their partitions');

      // A second session: a v2 replace and new rows; only changed files travel.
      assert.equal((await appendShownJobsHistoryV2(CANVAS, [job(4)], { brief: 'member-a', briefKey: 'k1' })).replaced, 1, 'shown replaces judged');
      const second = readFiles(spec);
      const pushed = await releaseBigQueryFolder(spec, options);
      assert.equal(pushed.outcome, 'pushed');
      assert.equal(pushed.pushed, 1, 'only the v2 file changed');
      await openBigQueryFolder(spec, options);
      assert.deepEqual(readFiles(spec), second);
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'unchanged');
      assert.deepEqual(readFiles(spec), {});
    });
  },
}, {
  name: 'seen history: an older file (mtime partitions before the push day) still confirms; an unconfirmed push is adopted later',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      const options = { client, pid: 12, isAlive };
      await openBigQueryFolder(spec, options);
      await writeSomeHistory();
      const old = new Date(Date.now() - 40 * 86400000);
      for (const name of spec.files) fs.utimesSync(path.join(spec.dir, name), old, old);
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed', 'rows in a 40-day-old partition are found');
      await openBigQueryFolder(spec, options);
      const before = readFiles(spec);
      assert.deepEqual(Object.keys(before).length, 3, 'rebuilt from the old partitions');

      await appendJobsHistory(CANVAS, [job(50)]);
      client.failLoad = () => new Error('network down');
      const kept = await releaseBigQueryFolder(spec, { ...options, deadline: Date.now() + 1000 });
      assert.equal(kept.outcome, 'kept');
      const state = JSON.parse(fs.readFileSync(folderStateFile(spec), 'utf8'));
      assert.ok(state.pending.keys.length && Number.isFinite(state.pending.lo) && Number.isFinite(state.pending.hi));
      client.failLoad = null;
      assert.equal((await openBigQueryFolder(spec, options)).source, 'disk', 'a missed push is not stray');
      await flushBigQueryOutbox({ loader: client, force: true });
      const adopted = await releaseBigQueryFolder(spec, options);
      assert.equal(adopted.outcome, 'unchanged', 'the push that loaded later is adopted, not repeated');
      assert.equal(adopted.deleted, 3);
    });
  },
}, {
  name: 'seen history: a crash mid-run, mid-rebuild or mid-delete never loses or half-opens the store',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 21, isAlive });
      await writeSomeHistory();
      const written = readFiles(spec);
      // Crash mid-run: pid 21 dies with the files on disk.
      assert.equal((await openBigQueryFolder(spec, { client, pid: 22, isAlive: pid => pid === 22 })).source, 'disk');
      assert.deepEqual(readFiles(spec), written);
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 22, isAlive: pid => pid === 22 })).outcome, 'pushed');

      // Crash mid-rebuild: one file written, the state still says hydrating.
      const stateFile = folderStateFile(spec);
      const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.writeFileSync(stateFile, JSON.stringify({ ...state, hydrating: { files: [...SEEN_HISTORY_FILES] } }));
      fs.writeFileSync(path.join(spec.dir, V1), 'half written');
      assert.equal((await openBigQueryFolder(spec, { client, pid: 23, isAlive: pid => pid === 23 })).source, 'bigquery', 'redone, not opened as disk');
      assert.deepEqual(readFiles(spec), written);
      assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).hydrating, undefined);

      // Crash mid-delete: the manifest is confirmed, one file is already gone.
      const pushed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.writeFileSync(stateFile, JSON.stringify({ ...pushed, leases: [], deleting: true }));
      fs.rmSync(path.join(spec.dir, V2));
      assert.equal((await openBigQueryFolder(spec, { client, pid: 24, isAlive: pid => pid === 24 })).source, 'bigquery', 'the leftovers match BigQuery, so it rebuilds');
      assert.deepEqual(readFiles(spec), written);

      // Crash mid-delete after a file changed: the rest comes back from BigQuery, the change stays.
      const again = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      fs.writeFileSync(stateFile, JSON.stringify({ ...again, leases: [], deleting: true }));
      fs.rmSync(path.join(spec.dir, PENDING));
      fs.appendFileSync(path.join(spec.dir, V1), 'changed\n');
      assert.equal((await openBigQueryFolder(spec, { client, pid: 25, isAlive: pid => pid === 25 })).source, 'disk');
      assert.equal(readFiles(spec)[PENDING], written[PENDING], 'restored');
      assert.equal(readFiles(spec)[V2], written[V2], 'restored');
      assert.ok(readFiles(spec)[V1].endsWith('changed\n'), 'the changed file is kept');
    });
  },
}, {
  name: 'seen history: both apps open share one copy; only the last out pushes; a file changed during the quit keeps all three',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      assert.equal((await openBigQueryFolder(spec, { client, pid: 31, isAlive })).source, 'bigquery');
      assert.equal((await openBigQueryFolder(spec, { client, pid: 32, isAlive })).source, 'shared');
      await writeSomeHistory();
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 31, isAlive })).outcome, 'in-use');
      assert.equal(Object.keys(readFiles(spec)).length, 3);
      // An older build of the other app takes no lease: the files stay, and are not taken as stray.
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 32, isAlive, otherAppRunning: () => true })).outcome, 'in-use');
      assert.equal((await openBigQueryFolder(spec, { client, pid: 33, isAlive })).source, 'disk');
      const before = readFiles(spec);
      // A write lands between the confirmation and the delete: nothing is deleted.
      const result = await releaseBigQueryFolder(spec, {
        client, pid: 33, isAlive,
        verify: async () => { fs.writeFileSync(path.join(spec.dir, V1), `${before[V1]}late\n`); return true; },
      });
      assert.equal(result.outcome, 'pushed');
      assert.equal(result.deleted, 0);
      assert.equal(result.kept, 3, 'the whole folder stays, never half of it');
      assert.equal((await openBigQueryFolder(spec, { client, pid: 34, isAlive })).source, 'disk');
      const pushed = await releaseBigQueryFolder(spec, { client, pid: 34, isAlive });
      assert.equal(pushed.pushed, 1, 'only the late change travels');
      assert.equal(pushed.deleted, 3);
      await openBigQueryFolder(spec, { client, pid: 35, isAlive });
      assert.ok(readFiles(spec)[V1].endsWith('late\n'));
      assert.equal(readFiles(spec)[V2], before[V2]);
    });
  },
}, {
  name: 'seen history (G0.1): a process that did not open the store writes nothing; with BigQuery off history works on disk as before',
  async run() {
    await withShared(async ({ spec }) => {
      assert.equal(bigQueryFolderNeedsOpen(spec), false, 'no state file: never moved');
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 41, isAlive });
      await writeSomeHistory();
      await releaseBigQueryFolder(spec, { client, pid: 41, isAlive });
      assert.equal(isBigQueryFolderOpen(spec), true, 'released, but this process still lists it until releaseBigQueryFolders forgets it');
    });
    // A fresh process view: the state file exists and nobody here opened it.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-seen-history-'));
    const sharedRoot = path.join(dir, 'other-shared');
    try {
      const spec = seenHistoryFolderSpec({ sharedRoot });
      fs.mkdirSync(path.dirname(folderStateFile(spec, path.join(sharedRoot, 'bigquery-outbox'))), { recursive: true });
      fs.writeFileSync(folderStateFile(spec, path.join(sharedRoot, 'bigquery-outbox')), JSON.stringify({ store: spec.store, leases: [], manifest: {}, cleared: true }));
      configureSharedJobsHistoryRoot(sharedRoot);
      assert.equal(bigQueryFolderNeedsOpen(spec, { outboxDir: path.join(sharedRoot, 'bigquery-outbox') }), true);
      assert.match((await appendJobsHistory(CANVAS, [job(1)])).error, /did not open it/);
      assert.match((await appendJudgedJobsHistory(CANVAS, [job(2)], { brief: 'b', briefKey: 'k' })).error, /did not open it/);
      await assert.rejects(stageDisplayedJobsHistory(CANVAS, [{ hubId: 'h', runId: 'r', rows: [job(3)] }]), /did not open it/);
      assert.deepEqual(readFiles(spec), {}, 'no fresh file in the real root');
      assert.deepEqual(await loadJobsHistory(CANVAS), [], 'reads fail open');

      // BigQuery off (INFINITE_CANVAS_BIGQUERY=0 runs in a throwaway root): no state file, no outbox, works as before.
      const offRoot = path.join(dir, 'unleased');
      configureBigQueryOutbox({ root: null });
      configureSharedJobsHistoryRoot(offRoot);
      fs.mkdirSync(offRoot, { recursive: true });
      assert.equal((await appendJobsHistory(CANVAS, [job(1)])).written, 1);
      assert.equal((await loadJobsHistory(CANVAS)).length, 1);
      await assert.rejects(openBigQueryFolder(seenHistoryFolderSpec({ sharedRoot: offRoot }), { client: fakeFilesBigQuery() }), /outbox is not configured/);
    } finally {
      configureSharedJobsHistoryRoot(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'seen history (G0.2): files written without a lease after the push are merged into the rebuild, never taken as the store',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 51, isAlive });
      await writeSomeHistory();
      const held = readFiles(spec);
      await releaseBigQueryFolder(spec, { client, pid: 51, isAlive });
      // A lease-less writer (an older build) starts from nothing and writes small fresh files.
      const today = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(path.join(spec.dir, V1), `seen_date,source,company,title,location,url\n${today},linkedin,Company 1,Engineer 1,Remote,https://example.com/jobs/1\n${today},linkedin,Company 90,Engineer 90,Remote,https://example.com/jobs/90\n`);
      fs.writeFileSync(path.join(spec.dir, V2), `seen_date,source,company,title,location,url,brief,state,briefKey\n${today},linkedin,Company 91,Engineer 91,Remote,https://example.com/jobs/91,member-b,judged,k2\n`);
      const opened = await openBigQueryFolder(spec, { client, pid: 52, isAlive, log: () => {} });
      assert.equal(opened.source, 'bigquery+stray');
      const merged = readFiles(spec);
      assert.equal(merged[PENDING], held[PENDING], 'untouched files are exactly what BigQuery holds');
      assert.ok(merged[V1].startsWith(held[V1]), 'the real history comes first, unchanged');
      assert.equal(merged[V1].slice(held[V1].length), `${today},linkedin,Company 90,Engineer 90,Remote,https://example.com/jobs/90\n`, 'only the stray row it did not have is added');
      assert.ok(merged[V2].startsWith(held[V2]) && merged[V2].includes('member-b,judged,k2'));
      const pushed = await releaseBigQueryFolder(spec, { client, pid: 52, isAlive });
      assert.equal(pushed.pushed, 2, 'the two merged files are pushed');
      await openBigQueryFolder(spec, { client, pid: 53, isAlive });
      assert.deepEqual(readFiles(spec), merged);
    });
  },
}, {
  name: 'seen history (G0.2): a failed BigQuery read or a crash during the stray merge never loses the stray rows',
  async run() {
    await withShared(async ({ spec }) => {
      const client = fakeFilesBigQuery();
      await openBigQueryFolder(spec, { client, pid: 51, isAlive });
      await writeSomeHistory();
      await releaseBigQueryFolder(spec, { client, pid: 51, isAlive });
      const today = new Date().toISOString().slice(0, 10);
      const strayV1 = `seen_date,source,company,title,location,url\n${today},linkedin,Company 90,Engineer 90,Remote,https://example.com/jobs/90\n`;
      fs.writeFileSync(path.join(spec.dir, V1), strayV1);
      // A transient failure: the open fails and the stray file is untouched.
      const failing = { ...client, query: async () => { throw new Error('transient 503'); } };
      await assert.rejects(openBigQueryFolder(spec, { client: failing, pid: 52, isAlive, log: () => {} }), /transient 503/);
      assert.equal(fs.readFileSync(path.join(spec.dir, V1), 'utf8'), strayV1, 'nothing was removed before BigQuery was read');
      // A crash in the merge itself: the next open restores the stray file from its copy.
      const crashing = { ...spec, mergeStray: async () => { throw new Error('killed'); } };
      await assert.rejects(openBigQueryFolder(crashing, { client, pid: 53, isAlive, log: () => {} }), /killed/);
      assert.equal(JSON.parse(fs.readFileSync(folderStateFile(spec), 'utf8')).hydrating?.stray, true);
      assert.ok(fs.existsSync(`${folderStateFile(spec)}.stray`));
      const opened = await openBigQueryFolder(spec, { client, pid: 54, isAlive, log: () => {} });
      assert.equal(opened.source, 'bigquery+stray');
      assert.ok(fs.readFileSync(path.join(spec.dir, V1), 'utf8').includes('Company 90'), 'the stray seen row is kept');
      assert.equal(fs.existsSync(`${folderStateFile(spec)}.stray`), false, 'the copy goes once the open is recorded');
      await releaseBigQueryFolder(spec, { client, pid: 54, isAlive });
    });
  },
}, {
  name: 'seen history: the app-start open includes it, and the quit releases verdicts, then history, then the other folders',
  async run() {
    await withShared(async ({ dir, sharedRoot, spec }) => {
      const client = fakeFilesBigQuery();
      assert.equal(await openJobAppBigQueryFolders({ sharedRoot, userData: path.join(dir, 'Job Board'), client, app: 'job-board', ask: async () => 'quit' }), true);
      assert.equal(isBigQueryFolderOpen(spec), true);
      assert.equal(JSON.parse(fs.readFileSync(folderStateFile(spec), 'utf8')).openedBy['job-board'], 1);
      await appendJobsHistory(CANVAS, [job(1)]);
      const results = await releaseBigQueryFolders({ client, budgetMs: 5000 });
      const order = results.map(result => result.store);
      const history = order.indexOf(spec.store);
      assert.ok(history >= 0);
      assert.equal(order[0], 'role-screen-verdicts');
      for (const other of jobAppBigQueryFolders({ sharedRoot, userData: path.join(dir, 'Job Board') }).slice(0, -1)) {
        assert.ok(order.indexOf(other.store) > history, `${other.store} is released after seen history`);
      }
      assert.equal(isBigQueryFolderOpen(spec), false);
      assert.equal(bigQueryFolderNeedsOpen(spec), true, 'after the quit, writes are refused until the next open');
      assert.match((await appendJobsHistory(CANVAS, [job(2)])).error, /did not open it/);
    });
  },
}, {
  name: 'seen history migration: refuses until the apps are closed and opened it on this build; pushes, verifies, then deletes',
  async run() {
    await withShared(async ({ dir, sharedRoot, spec }) => {
      const client = fakeFilesBigQuery();
      // Files from before the new build (no state file yet).
      await writeSomeHistory();
      const before = readFiles(spec);
      assert.match((await moveSeenHistoryToBigQuery({ sharedRoot, client, appsRunning: () => ['Job Board'] })).reason, /close Job Board/);
      assert.match((await moveSeenHistoryToBigQuery({ sharedRoot, client })).reason, /start job-search and job-board once on this build/);
      await openBigQueryFolder(spec, { client, pid: 61, isAlive, app: 'job-search' });
      assert.match((await moveSeenHistoryToBigQuery({ sharedRoot, client })).reason, /start job-board/);
      await openBigQueryFolder(spec, { client, pid: 62, isAlive: pid => pid === 62, app: 'job-board' });
      // Both builds ran but crashed (no quit): the files are still on disk.
      const staleDir = path.join(dir, 'Job Search');
      fs.mkdirSync(staleDir);
      const csv = 'seen_date,source,company,title,location,url\n2026-08-01,linkedin,A,B,Remote,https://a\n';
      fs.writeFileSync(path.join(staleDir, 'canvas.jobs-history.csv'), csv);
      fs.writeFileSync(path.join(staleDir, 'canvas.jobs-history.csv.pending.json'), '{}');
      const dry = await moveSeenHistoryToBigQuery({ sharedRoot, client, dryRun: true, staleDirs: [staleDir], pid: 63, isAlive: pid => pid === 63 });
      assert.equal(dry.reason, 'dry run');
      assert.equal(dry.kept.length, 5);
      assert.deepEqual(readFiles(spec), before, 'a dry run changes nothing');
      const moved = await moveSeenHistoryToBigQuery({ sharedRoot, client, staleDirs: [staleDir], pid: 63, isAlive: pid => pid === 63 });
      assert.equal(moved.moved, true);
      assert.equal(moved.deleted.length, 3);
      assert.deepEqual(readFiles(spec), {});
      assert.equal(moved.kept.length, 2, 'stale files stay without --include-stale-history');
      // The stale CSV goes only when every row is in the frozen jobs_history table.
      const notHeld = await moveSeenHistoryToBigQuery({ sharedRoot, client, staleDirs: [staleDir], includeStale: true, pid: 63, isAlive: pid => pid === 63 });
      assert.equal(notHeld.kept.length, 2);
      client.rows.push(...jobsHistoryRows('canvas.jobs-history.csv', csv).map(row => ({ ...row, _table: 'jobs_history' })));
      const stale = await moveSeenHistoryToBigQuery({ sharedRoot, client, staleDirs: [staleDir], includeStale: true, pid: 63, isAlive: pid => pid === 63 });
      assert.deepEqual(stale.deleted, [path.join(staleDir, 'canvas.jobs-history.csv')]);
      assert.ok(fs.existsSync(path.join(staleDir, 'canvas.jobs-history.csv.pending.json')), 'the receipts file is never deleted here');
      await openBigQueryFolder(spec, { client, pid: 64, isAlive });
      assert.deepEqual(readFiles(spec), before, 'the moved history rebuilds byte for byte');
    });
  },
}];
