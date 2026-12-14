// The Board listing state as a hot record set (docs/bigquery-storage-design.md,
// "Store 4: Board listing state"): the codec, the lazy open per Board, the
// quit release, restart, crash, a second holder, stray files, BigQuery off,
// a removed Board and the one-time migration.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import {
  forgetBigQueryRecordSet,
  GENERATION_MARKER_TYPE,
  isBigQueryRecordSetOpen,
  openBigQueryRecordSet,
  readBigQueryRecordSet,
  recordSetStateFile,
  releaseBigQueryRecordSet,
} from '../../shared/electron/bigquery/bigQueryRecordSet.js';
import { releaseBigQueryFolders } from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { roleScreenVerdictRecordSetSpec } from '../../shared/electron/bigquery/roleScreenVerdictRecordSet.js';
import {
  __dropBoardListingStateForTests,
  appendBoardListingRecords,
  boardListingStorePath,
  compactBoardListingStore,
  compactedBoardListingRecords,
  emptyBoardListingState,
  foldBoardListingFile,
  foldBoardListingText,
  loadBoardListingState,
  removeBoardListingStore,
} from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import {
  __resetBoardListingRecordSetsForTests,
  BOARD_JOB_RECORD_TYPE,
  boardListingCodec,
  boardListingRecordSetSpec,
  checkpointBoardListingStore,
  ensureBoardListingStore,
  releaseRemovedBoardListingStore,
} from '../../apps/job-board/electron/ipc/jobs/boardListingRecordSet.js';
import { boardListingFoldsEqual, moveBoardListingsToBigQuery } from '../../apps/job-board/electron/ipc/jobs/boardListingHotMove.js';
import { fakeHotBigQuery } from './bigquery-record-set.js';

const SNAP = 'a'.repeat(64);
const job = (n, extra = {}) => ({ title: `Engineer ${n}`, company: `Co ${n}`, url: `https://example.test/${n}`, description: `Role ${n} `.repeat(20), matchScore: 70 + n, careerSnapshotId: SNAP, ...extra });

// Real Board traffic: runs, judged rows (two sharing one job body), a dropped
// row, a Coordinator row, statuses, positions, a forget and a re-read.
function boardTraffic() {
  return [
    [{ t: 'run', streamId: 's1', runId: 'r1', run: { jobPreferences: 'remote', careerSnapshotId: SNAP } }],
    [
      { t: 'row', key: 'k1', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm1', job: job(1) },
      { t: 'row', key: 'k2', streamId: 's1', runId: 'r1', state: 'filtered', reason: 'pay', mark: 'm2', planKey: 'p1', job: job(2) },
      { t: 'row', key: 'k3', streamId: 's1', runId: 'r1', state: 'dropped', reason: 'seen', mark: 'm3', job: job(3) },
      { t: 'row', key: 'k4', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm4', job: job(1) },
      { t: 'pos', streamId: 's1', position: { day: '2026-11-26', offset: 120 } },
    ],
    [{ t: 'status', streamId: 's1', status: { code: 'run-finished', at: 5 } }, { t: 'pos', streamId: 's2', position: { day: '2026-11-25', offset: 7 } }],
    [{ t: 'run', streamId: 'c1', runId: 'r9', run: { coordinator: true, members: ['m1', 'm2'] } }],
    [{ t: 'row', key: 'k5', streamId: 'c1', runId: 'r9', state: 'scored', mark: 'm5', originMemberId: 'm1',
      verdicts: { m1: { state: 'scored', mark: 'm5', careerSnapshotId: SNAP }, m2: { state: 'filtered', reason: 'title' } },
      scores: { [SNAP]: { matchScore: 88 } }, job: job(5) }],
    [{ t: 'forget', streamId: 's2' }],
    [{ t: 'row', key: 'k1', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm1b', job: job(1, { matchScore: 90 }) }, { t: 'pos', streamId: 's2', position: { day: '2026-11-26', offset: 9 } }],
  ];
}

async function writeTraffic(storePath, batches = boardTraffic(), start = 1700000000000) {
  let at = start;
  for (const batch of batches) await appendBoardListingRecords(storePath, batch, { now: (at += 1000) });
}

const fold = async storePath => foldBoardListingText(fs.existsSync(storePath) ? fs.readFileSync(storePath, 'utf8') : '');
const dataRows = client => client.rows.filter(row => row.record_type !== GENERATION_MARKER_TYPE);

async function withBoard(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-board-'));
  const sharedRoot = path.join(dir, 'shared');
  const workspace = path.join(dir, 'Job Search');
  fs.mkdirSync(sharedRoot, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  let clock = 1800000000000;
  const now = () => (clock += 1000);
  const env = process.env.INFINITE_CANVAS_BIGQUERY;
  delete process.env.INFINITE_CANVAS_BIGQUERY;
  try {
    configureBigQueryOutbox({ root: sharedRoot, app: 'test', now });
    const canvasFilePath = path.join(workspace, 'job-board.json');
    const storePath = boardListingStorePath(canvasFilePath, 'board-1');
    return await fn({ dir, sharedRoot, workspace, canvasFilePath, storePath, spec: boardListingRecordSetSpec(storePath), now, client: fakeHotBigQuery() });
  } finally {
    __resetBoardListingRecordSetsForTests();
    forgetBigQueryRecordSet(roleScreenVerdictRecordSetSpec({ sharedRoot }));
    configureBigQueryOutbox({ root: null });
    if (env === undefined) delete process.env.INFINITE_CANVAS_BIGQUERY; else process.env.INFINITE_CANVAS_BIGQUERY = env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A new app process: nothing opened yet.
const restart = () => __resetBoardListingRecordSetsForTests();
const readState = spec => JSON.parse(fs.readFileSync(recordSetStateFile(spec), 'utf8'));

export default [{
  name: 'board record set: the codec maps a Board file to records and back to its compacted file',
  async run() {
    await withBoard(async ({ storePath }) => {
      await writeTraffic(storePath);
      const original = await loadBoardListingState(storePath);
      const records = boardListingCodec.decode(fs.readFileSync(storePath, 'utf8'));
      // One job body per distinct job; rows refer to it.
      const jobs = records.filter(record => record.type === BOARD_JOB_RECORD_TYPE);
      assert.equal(jobs.length, 4, 'k1 and k4 shared a body until k1 changed; k3 is dropped (no body kept)');
      const k4 = JSON.parse(records.find(record => record.type === 'row' && record.id === 'k4').text);
      assert.equal(typeof k4.jobSha, 'string');
      assert.equal('job' in k4, false);
      // run/status/pos texts carry no `at`; a row keeps its own.
      for (const record of records.filter(item => ['run', 'status', 'pos'].includes(item.type))) assert.equal('at' in JSON.parse(record.text), false, record.type);
      assert.ok(Number(k4.at) > 0);
      assert.deepEqual(records.filter(item => item.type === 'pos').map(item => item.id), ['s1', 's2'], 'positions keep the fold order');
      const encoded = boardListingCodec.encode(records, { now: 5 });
      assert.ok(boardListingFoldsEqual(foldBoardListingText(encoded), original));
      assert.deepEqual(boardListingCodec.decode(encoded), records, 'decode(encode(x)) = x');
      // A rebuilt file is exactly a compacted file (stamped with the same time).
      assert.equal(await compactBoardListingStore(storePath, { now: 5, minRecords: 1, ratio: 0 }), true);
      assert.equal(encoded, fs.readFileSync(storePath, 'utf8'));
      assert.equal(`${compactedBoardListingRecords(original, 5).map(line => JSON.stringify(line)).join('\n')}\n`, encoded);
      assert.equal(boardListingCodec.encode([]), null, 'an empty Board has no file');
    });
  },
}, {
  name: 'board record set: first use opens the Board, quit pushes it and keeps the file, a rebuild shows the identical Board',
  async run() {
    await withBoard(async ({ storePath, spec, client }) => {
      assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'bigquery');
      assert.equal(fs.existsSync(storePath), false, 'nothing in BigQuery yet: no file');
      await writeTraffic(storePath);
      const before = await fold(storePath);
      // Job Search still running does not keep a Board (it is the Job Board's alone).
      const released = await releaseBigQueryFolders({ client, otherAppRunning: () => true });
      assert.deepEqual(released.map(result => [result.store, result.outcome]), [['board-listings', 'pushed']]);
      assert.equal(fs.existsSync(storePath), true, 'kept for the next start');
      assert.ok(readState(spec).kept?.sha);
      assert.ok(readState(spec).pushedAt);
      const bodies = dataRows(client).filter(row => row.record_type === BOARD_JOB_RECORD_TYPE);
      assert.equal(bodies.length, 4, 'each job body stored once');
      // Boards have their own table, so a verdict rebuild never scans their job bodies.
      assert.equal(spec.table, 'hot_board_records');
      assert.ok(client.rows.every(row => row._table === 'hot_board_records'));
      // A Board released at quit is not opened again by this process.
      await assert.rejects(ensureBoardListingStore(storePath, { client }), /already saved to BigQuery/);

      restart();
      // Without the kept copy the Board comes back from BigQuery alone.
      fs.rmSync(storePath);
      assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'bigquery');
      const after = await loadBoardListingState(storePath);
      assert.ok(boardListingFoldsEqual(after, before), 'rows, positions, runs and statuses identical, in Map order');
      assert.deepEqual([...after.rows.keys()], ['k1', 'k2', 'k3', 'k4', 'k5']);
      assert.deepEqual([...after.positions.keys()], ['s1', 's2']);

      // A re-judge that changes only a row's state pushes that row, not its job body.
      const sent = client.rows.length;
      await appendBoardListingRecords(storePath, [{ t: 'row', key: 'k2', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm2', planKey: 'p1', job: job(2) }], { now: 1800000500000 });
      await releaseBigQueryFolders({ client });
      assert.deepEqual(client.rows.slice(sent).map(row => [row.record_type, row.record_id]), [['row', 'k2']]);

      // A new run and a new listing: only those (and the new body) are pushed; earlier rows keep their seq.
      restart();
      await ensureBoardListingStore(storePath, { client });
      const sent2 = client.rows.length;
      await appendBoardListingRecords(storePath, [
        { t: 'run', streamId: 's1', runId: 'r2', run: { jobPreferences: 'hybrid' } },
        { t: 'row', key: 'k6', streamId: 's1', runId: 'r2', state: 'scored', mark: 'm6', job: job(6) },
        { t: 'pos', streamId: 's1', position: { day: '2026-11-27', offset: 3 } },
      ], { now: 1800000600000 });
      const expected = await fold(storePath);
      await releaseBigQueryFolders({ client });
      assert.deepEqual(client.rows.slice(sent2).map(row => row.record_type).sort(), ['job', 'pos', 'row', 'run']);
      restart();
      await ensureBoardListingStore(storePath, { client });
      assert.ok(boardListingFoldsEqual(await loadBoardListingState(storePath), expected));
      assert.equal(new Set(client.rows.map(row => row.dedup_key)).size, client.rows.length, 'no row stored twice');
    });
  },
}, {
  name: 'board record set: a crash mid-run keeps the file; the next start uses it and its quit pushes it',
  async run() {
    await withBoard(async ({ storePath, client }) => {
      await ensureBoardListingStore(storePath, { client, pid: 71, isAlive: () => true });
      await writeTraffic(storePath);
      const before = await fold(storePath);
      // Crash: no release. The next process sees a dead lease and the file.
      restart();
      const dead = pid => pid !== 71;
      assert.equal((await ensureBoardListingStore(storePath, { client, pid: 72, isAlive: dead })).source, 'disk');
      assert.ok(boardListingFoldsEqual(await loadBoardListingState(storePath), before));
      const released = await releaseBigQueryFolders({ client, pid: 72, isAlive: dead });
      assert.equal(released[0].outcome, 'pushed');
      restart();
      await ensureBoardListingStore(storePath, { client, pid: 73, isAlive: dead });
      assert.ok(boardListingFoldsEqual(await loadBoardListingState(storePath), before));
    });
  },
}, {
  name: 'board record set: a crash during a rebuild is redone; a push that is not confirmed keeps the file',
  async run() {
    await withBoard(async ({ storePath, spec, client }) => {
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      const before = await fold(storePath);
      await releaseBigQueryFolders({ client });
      // A rebuild that died part way: hydrating recorded, a torn file on disk.
      restart();
      fs.writeFileSync(storePath, '{"t":"row","key":"k1"');
      const state = readState(spec);
      fs.writeFileSync(recordSetStateFile(spec), JSON.stringify({ ...state, hydrating: { files: [storePath] }, leases: [{ pid: 999999, at: 1 }] }));
      assert.equal((await ensureBoardListingStore(storePath, { client, isAlive: pid => pid === process.pid })).source, 'bigquery');
      assert.ok(boardListingFoldsEqual(await loadBoardListingState(storePath), before));
      // BigQuery refuses the load: the file stays, `pending` is recorded, nothing is lost.
      await appendBoardListingRecords(storePath, [{ t: 'status', streamId: 's1', status: { code: 'running' } }], { now: 1800000700000 });
      const expected = await fold(storePath);
      client.failLoad = () => new Error('offline');
      const kept = await releaseBigQueryFolders({ client, budgetMs: 1500 });
      assert.equal(kept[0].outcome, 'kept');
      assert.ok(fs.existsSync(storePath));
      assert.ok(readState(spec).pending, 'not taken for a stray file next start');
      client.failLoad = null;
      restart();
      assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'disk');
      assert.equal((await releaseBigQueryFolders({ client }))[0].outcome, 'pushed');
      restart();
      await ensureBoardListingStore(storePath, { client });
      assert.ok(boardListingFoldsEqual(await loadBoardListingState(storePath), expected));
    });
  },
}, {
  name: 'board record set: a second live holder shares the file; only the last one out pushes',
  async run() {
    await withBoard(async ({ storePath, spec, client }) => {
      const alive = () => true;
      await ensureBoardListingStore(storePath, { client, pid: 81, isAlive: alive });
      await writeTraffic(storePath);
      // A second process (the dev runtime, say) with the same Board.
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 82, isAlive: alive })).source, 'shared');
      assert.equal((await releaseBigQueryFolders({ client, pid: 81, isAlive: alive }))[0].outcome, 'in-use');
      assert.ok(fs.existsSync(storePath), 'still in use');
      assert.equal(dataRows(client).length, 0);
      const { releaseBigQueryRecordSet } = await import('../../shared/electron/bigquery/bigQueryRecordSet.js');
      assert.equal((await releaseBigQueryRecordSet(spec, { client, pid: 82, isAlive: alive })).outcome, 'pushed');
      assert.equal(fs.existsSync(storePath), true);
    });
  },
}, {
  name: 'board record set: a file written without a lease after the push is folded in, newest record wins (G0.2)',
  async run() {
    await withBoard(async ({ storePath, client }) => {
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      await releaseBigQueryFolders({ client });
      // An old build writes a small fresh file where the Board was.
      await appendBoardListingRecords(storePath, [
        { t: 'row', key: 'k7', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm7', job: job(7) },
        { t: 'row', key: 'k2', streamId: 's1', runId: 'r1', state: 'dropped', reason: 'deleted', mark: 'm2' },
      ], { now: 1800000800000 });
      restart();
      assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'bigquery+stray');
      const state = await loadBoardListingState(storePath);
      assert.deepEqual([...state.rows.keys()], ['k1', 'k2', 'k3', 'k4', 'k5', 'k7']);
      assert.equal(state.rows.get('k2').state, 'dropped');
      assert.equal(state.rows.get('k1').job.matchScore, 90, 'the pushed Board is all still there');
      assert.deepEqual([...state.positions.keys()], ['s1', 's2']);
    });
  },
}, {
  name: 'board record set: with BigQuery off the Board works on disk as before, and refuses a Board that lives in BigQuery (G0.1)',
  async run() {
    await withBoard(async ({ sharedRoot, storePath, spec, client }) => {
      // Pushed once by the real app.
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      await releaseBigQueryFolders({ client });
      restart();
      // As when the kept copy is gone: nothing may start a fresh file in its place.
      fs.rmSync(storePath);
      const realOutbox = path.join(sharedRoot, 'bigquery-outbox');
      for (const off of [() => { process.env.INFINITE_CANVAS_BIGQUERY = '0'; }, () => { delete process.env.INFINITE_CANVAS_BIGQUERY; configureBigQueryOutbox({ root: null }); }]) {
        off();
        await assert.rejects(ensureBoardListingStore(storePath, { guardOutboxDir: realOutbox }), /live in BigQuery/);
        assert.equal(fs.existsSync(storePath), false, 'no fresh file in place of the real one');
        // A Board BigQuery has never held works locally, as it always did.
        const other = boardListingStorePath(path.join(path.dirname(storePath), 'job-board.json'), 'board-2');
        assert.equal((await ensureBoardListingStore(other, { guardOutboxDir: realOutbox })).source, 'local');
        await writeTraffic(other);
        assert.equal((await loadBoardListingState(other)).rows.size, 5);
        fs.rmSync(other, { force: true });
        delete process.env.INFINITE_CANVAS_BIGQUERY;
        configureBigQueryOutbox({ root: sharedRoot, app: 'test' });
      }
      assert.equal(isBigQueryRecordSetOpen(spec), false);
      // The handlers open the Board before every read or write (board-intake-candidates is the fifth).
      const handlers = fs.readFileSync(path.resolve('apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js'), 'utf8');
      assert.equal(handlers.split('await ensureBoardListingStore(storePath);').length - 1, 5);
      assert.equal(fs.readFileSync(path.resolve('apps/job-board/electron/ipc/jobs/boardListingStore.js'), 'utf8').includes('mirrorBoardListingRecords'), false, 'the frozen records copy gets no new rows');
    });
  },
}, {
  name: 'board record set: a removed Board gets a tombstone for every record and stays removed',
  async run() {
    await withBoard(async ({ storePath, spec, client }) => {
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      await releaseBigQueryFolders({ client });
      restart();
      await ensureBoardListingStore(storePath, { client });
      const live = boardListingCodec.decode(fs.readFileSync(storePath, 'utf8')).length;
      await removeBoardListingStore(storePath);
      const sent = client.rows.length;
      const result = await releaseRemovedBoardListingStore(storePath, { client });
      assert.equal(result.outcome, 'pushed');
      const tombstones = client.rows.slice(sent);
      assert.equal(tombstones.length, live);
      assert.ok(tombstones.every(row => row.deleted === true));
      assert.ok(readState(spec).removedAt);
      assert.equal((await readBigQueryRecordSet(spec, { client })).records.length, 0);
      assert.ok(client.rows.length > sent && client.rows.slice(0, sent).every(row => !row.deleted), 'nothing in BigQuery removed');
      await assert.rejects(ensureBoardListingStore(storePath, { client }), /already saved/);
      assert.equal(fs.existsSync(storePath), false);
    });
  },
}, {
  name: 'board record set migration: refuses until safe, pushes each Board as a generation, verifies, then deletes',
  async run() {
    await withBoard(async ({ sharedRoot, workspace, storePath, spec, client, now }) => {
      await writeTraffic(storePath);
      const original = await fold(storePath);
      const move = options => moveBoardListingsToBigQuery({ sharedRoot, workspaceDirs: [workspace], client, ...options });
      assert.match((await move({ appsRunning: () => ['Job Board'] })).reason, /close Job Board/);
      assert.match((await move({})).reason, /start Job Board once/);
      const verdicts = roleScreenVerdictRecordSetSpec({ sharedRoot });
      await openBigQueryRecordSet(verdicts, { client, pid: 61, isAlive: () => true, now, app: 'job-board' });
      fs.writeFileSync(recordSetStateFile(verdicts), JSON.stringify({ ...JSON.parse(fs.readFileSync(recordSetStateFile(verdicts), 'utf8')), leases: [] }));
      forgetBigQueryRecordSet(verdicts);
      const dry = await move({ dryRun: true });
      assert.deepEqual(dry.kept, [storePath]);
      assert.equal(client.rows.length, 0);

      const result = await move({ pid: 62 });
      assert.equal(result.moved, true, result.reason);
      assert.deepEqual(result.deleted, [storePath]);
      assert.equal(fs.existsSync(storePath), false);
      assert.equal(readState(spec).generation, 1, 'pushed as generation 1; the state file is a release\'s');
      assert.ok(readState(spec).revMax >= dataRows(client).length);
      const built = await readBigQueryRecordSet(spec, { client });
      assert.ok(boardListingFoldsEqual(foldBoardListingText(boardListingCodec.encode(built.records)), original));
      // The app's next start rebuilds the same Board.
      await ensureBoardListingStore(storePath, { client });
      assert.ok(boardListingFoldsEqual(await loadBoardListingState(storePath), original));
      await releaseBigQueryFolders({ client });
      assert.equal((await move({ pid: 63 })).reason, 'nothing to move');
    });
  },
}, {
  name: 'board record set migration: a Board BigQuery does not give back is kept',
  async run() {
    await withBoard(async ({ sharedRoot, workspace, storePath, client, now }) => {
      await writeTraffic(storePath);
      const verdicts = roleScreenVerdictRecordSetSpec({ sharedRoot });
      await openBigQueryRecordSet(verdicts, { client, pid: 64, isAlive: () => true, now, app: 'job-board' });
      fs.writeFileSync(recordSetStateFile(verdicts), JSON.stringify({ ...JSON.parse(fs.readFileSync(recordSetStateFile(verdicts), 'utf8')), leases: [] }));
      forgetBigQueryRecordSet(verdicts);
      // BigQuery loses the job bodies: the rebuilt Board would differ.
      const realQuery = client.query;
      client.query = async (options) => {
        const result = await realQuery(options);
        if (/^-- \w+:rebuild\b/.test(options.query)) return { rows: result.rows.filter(row => row.record_type !== BOARD_JOB_RECORD_TYPE) };
        return result;
      };
      const result = await moveBoardListingsToBigQuery({ sharedRoot, workspaceDirs: [workspace], client, pid: 65 });
      assert.equal(result.moved, false);
      assert.deepEqual(result.kept, [storePath]);
      assert.ok(fs.existsSync(storePath));
    });
  },
}, {
  name: 'board record set: two Boards at quit are two progress entries and two scoped log lines; a failing second Board keeps the first done',
  async run() {
    await withBoard(async ({ canvasFilePath, storePath, client }) => {
      const second = boardListingStorePath(canvasFilePath, 'board-2');
      const tagOf = file => /\.([a-f0-9]{24})\.jsonl$/u.exec(file)[1].slice(0, 8);
      for (const file of [storePath, second]) {
        assert.equal((await ensureBoardListingStore(file, { client })).source, 'bigquery');
        await writeTraffic(file);
      }
      const snapshots = [];
      const done = [];
      let fractionAfterFirst = null;
      await releaseBigQueryFolders({
        client,
        onProgress: snapshot => snapshots.push(snapshot),
        onStoreDone: (entry) => {
          done.push(entry);
          // The first Board finished: its entry is done, the save is not.
          if (done.length === 1) {
            // Kept and asserted after the release: an assert thrown here would be swallowed by the listener guard.
            fractionAfterFirst = snapshots.at(-1).overall.fraction;
            // The second Board's file cannot be read: its release throws.
            const next = entry.scope === path.basename(storePath) ? second : storePath;
            fs.rmSync(next, { force: true });
            fs.mkdirSync(next);
          }
        },
      });
      assert.ok(Number.isFinite(fractionAfterFirst) && fractionAfterFirst < 1, 'one Board of two is not the whole save');
      const boards = snapshots.at(-1).stores.filter(store => store.store === 'board-listings');
      assert.equal(boards.length, 2, 'one entry per Board');
      assert.deepEqual(boards.map(store => store.phase), ['done', 'failed']);
      assert.deepEqual(boards.map(store => store.label).sort(), [storePath, second].map(file => `board-listings · Board ${tagOf(file)}`).sort());
      assert.ok(boards[0].rows > 0 && boards[0].rows === boards[0].confirmedRows, 'the first keeps only its own rows');
      // While the second Board checked, the first stayed done.
      const duringSecond = snapshots.filter(snapshot => snapshot.stores.filter(store => store.store === 'board-listings')[1]?.phase === 'checking');
      assert.ok(duringSecond.length > 0);
      for (const snapshot of duringSecond) assert.equal(snapshot.stores.filter(store => store.store === 'board-listings')[0].phase, 'done');
      for (let i = 1; i < snapshots.length; i += 1) assert.ok(snapshots[i].overall.done >= snapshots[i - 1].overall.done, 'overall.done never goes down');
      assert.deepEqual(done.map(entry => entry.store), ['board-listings', 'board-listings'], 'the store name is unchanged');
      assert.deepEqual(new Set(done.map(entry => entry.scope)), new Set([path.basename(storePath), path.basename(second)]));
      assert.ok(done[0].result && !done[0].error);
      assert.equal(done[1].result, null);
      assert.ok(done[1].error, 'the second Board failed');
      assert.ok(done[1].scope, 'the failed Board is logged with its scope');
    });
  },
}, {
  // 2026-12-09: a Board's file reached 400 MB. Read as one text it was an 800 MB
  // string the folded Board kept alive, and hashing that string at quit ended the app.
  name: 'board record set: a Board file is read a piece at a time, to the same Board and the same records as one text',
  async run() {
    await withBoard(async ({ storePath }) => {
      // Lines with characters of two, three and four bytes, a torn line, blank lines and no final newline.
      const batches = boardTraffic();
      batches.push([{ t: 'row', key: 'k6', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm6', job: job(6, { title: 'Ingénieur·e – données 日本語 🚀', description: 'é'.repeat(300) }) }]);
      await writeTraffic(storePath, batches);
      fs.appendFileSync(storePath, '\n\n{"t":"row","key":"torn","state":"scor');
      const text = fs.readFileSync(storePath, 'utf8');
      const whole = foldBoardListingText(text);
      // Every read size, so a line, a character and the newline itself each fall across two reads.
      for (const chunkBytes of [1, 2, 3, 7, 64, 1000, 1 << 20]) {
        const state = emptyBoardListingState();
        assert.equal(await foldBoardListingFile(storePath, state, { chunkBytes }), true);
        assert.ok(boardListingFoldsEqual(state, whole), `read ${chunkBytes} byte(s) at a time`);
        assert.equal(state.records, whole.records);
        assert.equal(state.liveBytes, whole.liveBytes, 'the live size counts the same bytes');
        assert.equal(state.rows.get('k6').job.title, 'Ingénieur·e – données 日本語 🚀');
      }
      assert.equal(await foldBoardListingFile(`${storePath}.absent`, emptyBoardListingState()), false);
      assert.deepEqual(await boardListingCodec.decodeFile(storePath), boardListingCodec.decode(text), 'the records a push sends');
      assert.equal(await boardListingCodec.decodeFile(`${storePath}.absent`), null, 'no file is not an empty Board');
    });
  },
}, {
  name: 'board record set: a push during the session reads the Board already in memory, and leaves it there',
  async run() {
    await withBoard(async ({ storePath, client }) => {
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      const held = await loadBoardListingState(storePath);
      // Two callers that find the file unread share one read.
      __dropBoardListingStateForTests(storePath);
      const [first, second] = await Promise.all([loadBoardListingState(storePath), loadBoardListingState(storePath)]);
      assert.equal(first, second);
      assert.ok(boardListingFoldsEqual(first, held));
      // The push reads no file text: the whole file is never one string.
      const readFile = fs.promises.readFile;
      const wholeReads = [];
      fs.promises.readFile = function (file, ...rest) { if (file === storePath) wholeReads.push(file); return readFile.call(this, file, ...rest); };
      let pushed;
      try { pushed = await checkpointBoardListingStore(storePath, { client }); } finally { fs.promises.readFile = readFile; }
      assert.equal(pushed.outcome, 'checkpointed');
      assert.ok(pushed.pushed > 0);
      assert.deepEqual(wholeReads, []);
      assert.equal(await loadBoardListingState(storePath), first, 'the folded Board is kept: the next intake step does not read the file again');
      assert.equal((await checkpointBoardListingStore(storePath, { client })).outcome, 'unchanged');
      // A change to the file by anything else is still seen.
      fs.appendFileSync(storePath, `${JSON.stringify({ t: 'row', key: 'k9', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm9', job: job(9), at: 1700000099000 })}\n`);
      const after = await loadBoardListingState(storePath);
      assert.notEqual(after, first);
      assert.equal(after.rows.has('k9'), true);
      // The quit hashes the file from disk, pushes the new row and keeps the file.
      const before = client.rows.length;
      const released = await releaseBigQueryRecordSet(boardListingRecordSetSpec(storePath), { client });
      assert.equal(released.outcome, 'pushed');
      assert.equal(released.deleted, 0);
      assert.ok(client.rows.length > before);
      assert.equal(fs.existsSync(storePath), true);
    });
  },
}, {
  name: 'board record set kept copy: an unchanged one is used without reading the Board; another computer\'s push, or a change since the quit, is still honoured',
  async run() {
    await withBoard(async ({ storePath, spec, client }) => {
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      await releaseBigQueryFolders({ client });
      const pushed = fs.readFileSync(storePath, 'utf8');
      const rebuilds = () => client.queries.filter(query => query.kind.endsWith(':rebuild')).length;
      const reopen = async () => {
        restart();
        const before = rebuilds();
        const { source } = await ensureBoardListingStore(storePath, { client });
        const read = rebuilds() - before;
        await releaseBigQueryFolders({ client });
        return [source, read];
      };
      assert.deepEqual(await reopen(), ['disk', 0]);
      assert.equal(fs.readFileSync(storePath, 'utf8'), pushed);

      // Another computer pushed a newer row: the kept file is out of date.
      const row = client.rows.find(item => item.record_type === 'row' && item.record_id === 'k1');
      client.rows.push({ ...row, dedup_key: 'other-computer', rev: row.rev + 1000, text: JSON.stringify({ ...JSON.parse(row.text), mark: 'from-elsewhere' }), recorded_at: new Date(Date.parse(row.recorded_at) + 3600000).toISOString() });
      assert.deepEqual(await reopen(), ['bigquery', 1]);
      assert.equal((await loadBoardListingState(storePath)).rows.get('k1').mark, 'from-elsewhere');

      // Written since the quit by something without a lease: folded in, not lost.
      fs.appendFileSync(storePath, `${JSON.stringify({ t: 'row', key: 'k9', streamId: 's1', runId: 'r1', state: 'scored', mark: 'm9', job: job(9), at: 1700000099000 })}\n`);
      restart();
      assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'bigquery+stray');
      const merged = await loadBoardListingState(storePath);
      assert.equal(merged.rows.has('k9'), true);
      assert.equal(merged.rows.get('k1').mark, 'from-elsewhere');
      assert.equal(spec.keepLocal, true);
    });
  },
}, {
  name: 'board record set kept copy: a failed BigQuery check fails the open and leaves the file as it was',
  async run() {
    await withBoard(async ({ storePath, client }) => {
      await ensureBoardListingStore(storePath, { client });
      await writeTraffic(storePath);
      await releaseBigQueryFolders({ client });
      const pushed = fs.readFileSync(storePath, 'utf8');
      restart();
      const realQuery = client.query;
      client.query = async () => { throw new Error('offline'); };
      await assert.rejects(ensureBoardListingStore(storePath, { client }), /offline/);
      assert.equal(fs.readFileSync(storePath, 'utf8'), pushed);
      client.query = realQuery;
      assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'disk');
    });
  },
}];
