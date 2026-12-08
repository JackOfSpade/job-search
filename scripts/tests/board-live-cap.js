// Board live-state cap (docs/bigquery-storage-design.md, "Board size and start
// latency", section 3): the live size is measured per key as the file holds
// it; at the limit a step reads no stream records, its positions hold and the
// listings wait in the stream, taken oldest first once there is room again
// (resuming below 95 %); while full the Board holds its unread stream days so
// pruning never drops a waiting listing; and one sticky toast per full episode,
// kept dismissed across a restart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import {
  JOB_LISTING_STREAM_HOLDS_FILE, appendJobListingStreamRecords, configureJobListingStreamStorage, jobListingStreamDay, jobListingStreamHeldFrom,
  jobListingStreamKey, readJobListingStream, readJobListingStreamHolds, runJobListingStreamMaintenance, setJobListingStreamHolds,
} from '../../shared/electron/ipc/jobListingStream.js';
import {
  appendBoardListingRecords, boardListingMark, boardListingStorePath, compactBoardListingStore, compactedBoardListingRecords, foldBoardListingText,
  loadBoardListingState,
} from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { runBoardIntakeStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import {
  BOARD_FULL_SINCE_KEY, BOARD_LIVE_CAP_BYTES, BOARD_LIVE_CEILING_BYTES, boardCapacityRecords, boardLiveCapacity, boardLiveLimits, boardLiveReadLimit,
  boardLiveLimitsFor, boardLiveStopAtCap, boardPendingDisplayHolds, boardStreamHoldsAfterStep,
} from '../../apps/job-board/electron/ipc/jobs/boardLiveCap.js';
import { registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import { BOARD_FULL_TOAST_EVERY_MS, boardFullToastContent, boardFullToastPlan } from '../../apps/job-board/src/utils/boardFullToast.js';
import { jobBoardFullModuleStatus, nextJobBoardIntakeDelayMs } from '../../apps/job-board/src/utils/jobBoardStreamIntake.js';

const DAY = 24 * 60 * 60 * 1000;
const CAREER = 'c'.repeat(64);
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
const TEXT = 'Builds data pipelines and dashboards with the analytics team, owns SQL models end to end. '.repeat(6);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'board-live-cap-'));

const job = (n, extra = {}) => ({
  title: `Analyst ${n}`, company: `Company ${n}`, location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, description: TEXT, ...extra,
});
const fileBytes = file => fs.statSync(file).size;

/** Plain intake deps on a real stream root: every listing accepted and scored 90. */
function deps(streamRoot, storePath, calls = { read: 0, judged: [] }) {
  let clock = T0;
  return {
    calls,
    readStream: (streamId, position, options) => { calls.read += 1; return readJobListingStream(streamRoot, streamId, position, options); },
    loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
    hasDescription: j => String(j.description || '').length >= 200,
    filterLanguage: jobs => jobs,
    evaluate: async ({ jobs }) => ({ accepted: jobs.map((j, index) => ({ index, job: j })), filtered: [], wrongRole: [] }),
    score: async ({ jobs }) => { calls.judged.push(...jobs.map(j => j.title)); return jobs.map(j => ({ ...j, matchScore: 90 })); },
    save: records => appendBoardListingRecords(storePath, records, { now: (clock += 1) }),
  };
}

async function appendListings(streamRoot, streamId, from, to, at) {
  const records = [];
  for (let n = from; n <= to; n += 1) records.push({ type: 'listing', key: `k${n}`, runId: 'r1', job: job(n) });
  await appendJobListingStreamRecords(streamRoot, streamId, records, { now: at });
}

export default [
  {
    name: 'board live cap: liveBytes counts the newest line of each key, follows replaces and forgets, and equals the compacted file',
    async run() {
      const dir = tempDir();
      try {
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        const row = (key, n, extra = {}) => ({ t: 'row', key, streamId: 's', runId: 'r', state: 'scored', mark: `m${n}`, job: job(n, extra) });
        await appendBoardListingRecords(storePath, [
          { t: 'run', streamId: 's', runId: 'r', run: { jobPreferences: 'analytics' } },
          row('a', 1), row('b', 2), { t: 'status', streamId: 's', status: { code: 'run-started', at: T0 } },
          { t: 'pos', streamId: 's', position: { day: '2026-11-20', offset: 10 } },
        ], { now: T0 });
        const first = await loadBoardListingState(storePath);
        assert.equal(first.liveBytes, fileBytes(storePath), 'an append log with one line per key is all live');
        // A replaced row counts once, at its new size.
        await appendBoardListingRecords(storePath, [row('a', 3, { description: `${TEXT}${TEXT}` }), { t: 'pos', streamId: 's', position: { day: '2026-11-20', offset: 20 } }], { now: T0 + 1 });
        const second = await loadBoardListingState(storePath);
        const lines = compactedBoardListingRecords(second, T0 + 1);
        assert.equal(second.liveBytes, lines.reduce((sum, line) => sum + Buffer.byteLength(JSON.stringify(line)) + 1, 0), 'equals what a compaction writes');
        // A fold of the file gives the same number as the appends did.
        assert.equal(foldBoardListingText(fs.readFileSync(storePath, 'utf8')).liveBytes, second.liveBytes);
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 1, minRecords: 1, ratio: 0 }), true);
        const secondBytes = second.liveBytes;
        const compactedBytes = (await loadBoardListingState(storePath)).liveBytes;
        assert.equal(compactedBytes, fileBytes(storePath), 'after compaction the file is exactly the live size');
        assert.equal(compactedBytes, secondBytes);
        // A dropped row keeps no job, so it frees its text; a forget frees the position and status.
        await appendBoardListingRecords(storePath, [{ t: 'row', key: 'b', streamId: 's', runId: 'r', state: 'dropped', reason: 'deleted', mark: 'm2' }], { now: T0 + 2 });
        const dropped = await loadBoardListingState(storePath);
        assert.ok(dropped.liveBytes < compactedBytes - TEXT.length);
        await appendBoardListingRecords(storePath, [{ t: 'forget', streamId: 's' }], { now: T0 + 3 });
        const forgot = await loadBoardListingState(storePath);
        assert.equal(forgot.lineBytes.has('ps'), false);
        assert.equal(forgot.lineBytes.has('ss'), false);
        assert.equal(forgot.liveBytes, [...forgot.lineBytes.values()].reduce((sum, bytes) => sum + bytes, 0));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board live cap: compaction is byte-based (2x the live size, or the 400 MB size limit) and keeps the record-count rule',
    async run() {
      const dir = tempDir();
      try {
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        // Four records for two keys (2x the records: the count rule alone would wait), but one large row written three times.
        for (let n = 0; n < 3; n += 1) {
          await appendBoardListingRecords(storePath, [{ t: 'row', key: 'big', streamId: 's', runId: 'r', state: 'scored', mark: `m${n}`, job: job(n, { description: TEXT.repeat(20) }) }], { now: T0 + n });
        }
        await appendBoardListingRecords(storePath, [{ t: 'pos', streamId: 's', position: { day: '2026-11-20', offset: 1 } }], { now: T0 + 5 });
        const state = await loadBoardListingState(storePath);
        assert.ok(fileBytes(storePath) >= 2 * state.liveBytes);
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 6, minRecords: 1, bytesRatio: 1e9 }), false, 'without the byte rule it would wait');
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 6, minRecords: 1 }), true);
        assert.equal(fileBytes(storePath), (await loadBoardListingState(storePath)).liveBytes);
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 7, minRecords: 1, maxFileBytes: 1 }), false, 'a file that is all live stays');
        await appendBoardListingRecords(storePath, [{ t: 'pos', streamId: 's', position: { day: '2026-11-20', offset: 2 } }], { now: T0 + 8 });
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 9, minRecords: 1e9, maxFileBytes: 1 }), true, 'past the size limit with anything to gain');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board live cap: limits are 160 MB (toast and, by default, reading) and the 240 MB ceiling when the stop is off; episodes keep reading stopped down to 95 %',
    async run() {
      // On by default with owner decision T2; the switch turns it off.
      assert.equal(boardLiveStopAtCap({}), true);
      assert.equal(boardLiveStopAtCap({ INFINITE_CANVAS_BOARD_STOP_AT_CAP: '1' }), true);
      assert.equal(boardLiveStopAtCap({ INFINITE_CANVAS_BOARD_STOP_AT_CAP: '0' }), false);
      assert.deepEqual(boardLiveLimits({ stopAtCap: false }), { cap: BOARD_LIVE_CAP_BYTES, stopAt: BOARD_LIVE_CEILING_BYTES, stopAtCap: false });
      assert.deepEqual(boardLiveLimits({ stopAtCap: true }), { cap: BOARD_LIVE_CAP_BYTES, stopAt: BOARD_LIVE_CAP_BYTES, stopAtCap: true });
      // The handlers' choice: the cap once stubs can be made; the ceiling without them, and while Board preferences
      // are on (their pool is kept whole), so switching them on does not stop today's Board at once.
      assert.equal(boardLiveLimitsFor({ canStub: true, stopAtCap: true }).stopAt, BOARD_LIVE_CAP_BYTES);
      assert.equal(boardLiveLimitsFor({ canStub: false, stopAtCap: true }).stopAt, BOARD_LIVE_CEILING_BYTES);
      assert.equal(boardLiveLimitsFor({ canStub: true, overrideActive: true, stopAtCap: true }).stopAt, BOARD_LIVE_CEILING_BYTES);
      assert.equal(boardLiveLimitsFor({ canStub: true, stopAtCap: false }).stopAt, BOARD_LIVE_CEILING_BYTES);
      assert.equal(BOARD_LIVE_CAP_BYTES, 160 * 1024 * 1024);
      assert.equal(BOARD_LIVE_CEILING_BYTES, 240 * 1024 * 1024);
      const limits = { cap: 1000, stopAt: 2000, stopAtCap: false };
      const at = (liveBytes, positions = new Map()) => ({ liveBytes, positions });
      // Below the cap: nothing. At the cap: full (toast) but still reading.
      assert.deepEqual([boardLiveCapacity(at(999), { limits }).full, boardLiveCapacity(at(999), { limits }).stopped], [false, false]);
      const atCap = boardLiveCapacity(at(1000), { limits });
      assert.deepEqual([atCap.full, atCap.stopped, boardLiveReadLimit(atCap)], [true, false, 2000]);
      const records = boardCapacityRecords(atCap, T0);
      assert.deepEqual(records, [{ t: 'pos', streamId: BOARD_FULL_SINCE_KEY, position: { day: '2000-01-01', offset: T0 } }]);
      // Saved, the episode continues down to 95 % and ends below it.
      const state = { liveBytes: 960, positions: new Map(), rows: new Map(), runs: new Map(), statuses: new Map(), records: 0, revision: 0, rowsRevision: 0 };
      foldBoardListingText(records.map(record => JSON.stringify(record)).join('\n'), state);
      state.liveBytes = 960;
      assert.deepEqual([boardLiveCapacity(state, { limits }).full, boardLiveCapacity(state, { limits }).fullSince], [true, T0]);
      state.liveBytes = 949;
      const ended = boardLiveCapacity(state, { limits });
      assert.equal(ended.full, false);
      assert.deepEqual(boardCapacityRecords(ended, T0 + 1), [{ t: 'forget', streamId: BOARD_FULL_SINCE_KEY }]);
      // At the reading limit: stopped, and the step may read nothing.
      const stopped = boardLiveCapacity(at(2000), { limits });
      assert.deepEqual([stopped.stopped, boardLiveReadLimit(stopped)], [true, 0]);
      // A step that stopped at its estimate begins the stop episode too.
      assert.equal(boardLiveCapacity(at(1990), { limits, stoppedNow: true }).stopped, true);
    },
  },
  {
    name: 'board live cap: a full step reads no stream records and holds its position; once room frees the oldest waiting listing is taken first',
    async run() {
      const dir = tempDir();
      try {
        const streamRoot = path.join(dir, 'job-streams');
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        await appendListings(streamRoot, 'search-1', 1, 4, T0);
        await appendListings(streamRoot, 'search-1', 5, 8, T0 + DAY);
        const d = deps(streamRoot, storePath);
        // Full: nothing read at all, the position does not move, the step is not done.
        const full = await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps: d, careerSnapshotId: CAREER, liveBytesLimit: 0 });
        assert.equal(d.calls.read, 0);
        assert.equal(full.done, false);
        assert.ok(full.full);
        assert.deepEqual(full.streams['search-1'].position, null);
        assert.equal((await loadBoardListingState(storePath)).positions.size, 0);
        assert.deepEqual(d.calls.judged, []);

        // Room for about two listings: reading stops there, as at the record budget; the position stops before the rest.
        const oneLine = JSON.stringify(job(1)).length + 400;
        const roomForTwo = await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps: d, careerSnapshotId: CAREER, liveBytesLimit: Math.floor(oneLine * 2.5) });
        assert.deepEqual(d.calls.judged, ['Analyst 1', 'Analyst 2']);
        assert.ok(roomForTwo.full);
        assert.equal(roomForTwo.done, false);
        const held = (await loadBoardListingState(storePath)).positions.get('search-1');
        assert.equal(held.day, jobListingStreamDay(T0));

        // Still full (the saved size is at the limit): nothing more is read.
        const live = (await loadBoardListingState(storePath)).liveBytes;
        const still = await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps: d, careerSnapshotId: CAREER, liveBytesLimit: live });
        assert.ok(still.full);
        assert.deepEqual(d.calls.judged, ['Analyst 1', 'Analyst 2']);
        assert.deepEqual((await loadBoardListingState(storePath)).positions.get('search-1'), held);

        // Room again: the waiting listings come in stream order, oldest day first, none skipped or judged twice.
        const after = await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps: d, careerSnapshotId: CAREER, liveBytesLimit: null });
        assert.equal(after.full, undefined);
        assert.equal(after.done, true);
        assert.deepEqual(d.calls.judged, [1, 2, 3, 4, 5, 6, 7, 8].map(n => `Analyst ${n}`));
        assert.equal((await loadBoardListingState(storePath)).rows.size, 8);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board live cap: stream holds keep held days from pruning and from being marked removed, never expire by age, and go when read past',
    async run() {
      const dir = tempDir();
      try {
        const root = path.join(dir, 'job-streams');
        await appendListings(root, 'search-1', 1, 1, T0);
        await appendListings(root, 'search-1', 2, 2, T0 + DAY);
        await appendListings(root, 'search-1', 3, 3, T0 + 2 * DAY);
        await appendListings(root, 'search-2', 4, 4, T0);
        const streamDir = path.join(root, jobListingStreamKey('search-1'));
        const days = () => fs.readdirSync(streamDir).filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name)).sort();
        assert.equal(await setJobListingStreamHolds(root, 'board-a.jsonl', { 'search-1': { day: jobListingStreamDay(T0 + DAY) } }, { now: T0 }), true);
        assert.equal(jobListingStreamHeldFrom(await readJobListingStreamHolds(root), 'search-1'), jobListingStreamDay(T0 + DAY));
        // A year on: the held day and the ones after it stay; the day before it, and the other stream, go by age as before.
        const removedMarks = [];
        configureJobListingStreamStorage({
          root,
          view: async () => ({ remote: new Map(), removed: new Set() }),
          ensure: async () => {},
          markRemoved: async (_dir, names) => { removedMarks.push(...names); },
          markStreamRemoved: async () => {},
        });
        try {
          const result = await runJobListingStreamMaintenance(root, { now: T0 + 365 * DAY });
          assert.equal(result.ageRemoved, 2);
        } finally { configureJobListingStreamStorage(null); }
        assert.deepEqual(days(), [`${jobListingStreamDay(T0 + DAY)}.jsonl`, `${jobListingStreamDay(T0 + 2 * DAY)}.jsonl`]);
        assert.deepEqual(removedMarks.sort(), [`${jobListingStreamDay(T0)}.jsonl`, `${jobListingStreamDay(T0)}.jsonl`], 'only the unheld days are marked removed');
        // A hold on the whole stream (a Board that has not read it) keeps every day.
        await setJobListingStreamHolds(root, 'board-b.jsonl', { 'search-1': { day: null } }, { now: T0 });
        await setJobListingStreamHolds(root, 'board-a.jsonl', {}, { now: T0 });
        assert.equal(jobListingStreamHeldFrom(await readJobListingStreamHolds(root), 'search-1'), null);
        assert.equal((await runJobListingStreamMaintenance(root, { now: T0 + 400 * DAY })).ageRemoved, 0);
        // Read past: the hold goes, and age pruning applies again.
        await setJobListingStreamHolds(root, 'board-b.jsonl', {}, { now: T0 });
        assert.equal(fs.existsSync(path.join(root, JOB_LISTING_STREAM_HOLDS_FILE)), false);
        assert.equal((await runJobListingStreamMaintenance(root, { now: T0 + 400 * DAY })).ageRemoved, 2);
        // A scope that could escape the file, or a bad stream id, is refused or dropped.
        assert.equal(await setJobListingStreamHolds(root, '../x', { 'search-1': { day: null } }, { now: T0 }), false);

        // The holds a step leaves: every stream while stopped; afterwards each follows its position until caught up.
        const streams = { a: { position: { day: '2026-11-20', offset: 5 }, atEnd: false }, b: { position: null, atEnd: false } };
        assert.deepEqual(boardStreamHoldsAfterStep({ stopped: true, streams }), { a: { day: '2026-11-20' }, b: { day: null } });
        assert.deepEqual(boardStreamHoldsAfterStep({ stopped: false, streams: { a: { position: { day: '2026-11-21', offset: 1 }, atEnd: false } }, previous: { a: { day: '2026-11-20' } } }), { a: { day: '2026-11-21' } });
        assert.deepEqual(boardStreamHoldsAfterStep({ stopped: false, streams: { a: { position: { day: '2026-11-22', offset: 9 }, atEnd: true } }, previous: { a: { day: '2026-11-21' } } }), {});
        assert.deepEqual(boardStreamHoldsAfterStep({ stopped: false, streams }), {}, 'a Board that was never full holds nothing');
        assert.deepEqual(boardPendingDisplayHolds({ rows: new Map([
          ['committed', { key: 'committed', streamId: 's', state: 'scored', job: job(1), sourcePosition: { day: '2026-11-19', offset: 1 }, boardCommittedAt: T0 }],
          ['pending-old', { key: 'pending-old', streamId: 's', state: 'scored', job: job(2), sourcePosition: { day: '2026-11-20', offset: 7 } }],
          ['pending-new', { key: 'pending-new', streamId: 's', state: 'scored', job: job(3), sourcePosition: { day: '2026-11-22', offset: 3 } }],
          ['filtered', { key: 'filtered', streamId: 's', state: 'filtered', job: job(4), sourcePosition: { day: '2026-11-18', offset: 2 } }],
        ]) }), { s: { day: '2026-11-20' } }, 'retention follows the oldest uncommitted scored listing');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board live cap: the step handler stops reading when full, saves the episode and the holds, survives a restart, and resumes oldest first once room frees',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const streamRoot = path.join(dir, 'job-streams');
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        // The Board already holds listings 1-3 (the stream copies are unchanged re-reads), plus one large hidden row.
        await appendListings(streamRoot, 'search-1', 1, 3, T0);
        const rows = [1, 2, 3].map(n => ({ t: 'row', key: `k${n}`, streamId: 'search-1', runId: 'r1', state: 'scored', mark: boardListingMark(job(n)), job: { ...job(n), matchScore: 90 } }));
        await appendBoardListingRecords(storePath, [...rows, { t: 'row', key: 'bulk', streamId: 'search-1', runId: 'r1', state: 'filtered', mark: 'x', job: job(99, { description: TEXT.repeat(30) }) }], { now: T0 });
        const live = (await loadBoardListingState(storePath)).liveBytes;
        const limits = { cap: Math.floor(live * 0.9), stopAt: Math.floor(live * 0.95), stopAtCap: false };
        const handlers = new Map();
        const register = () => registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null,
          boardBodySources: () => null, boardLiveLimits: () => limits,
        });
        register();
        const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });

        const step = await call('board-intake-step', { streamIds: ['search-1'] });
        assert.equal(step.success, true);
        assert.equal(step.done, false);
        assert.deepEqual(step.full, { liveBytes: step.capacity.liveBytes, cap: limits.stopAt });
        assert.equal(step.counts.read, 0, 'nothing was read');
        assert.deepEqual([step.capacity.full, step.capacity.stopped], [true, true]);
        const since = step.capacity.fullSince;
        assert.ok(since > 0);
        assert.equal((await loadBoardListingState(storePath)).positions.has('search-1'), false, 'the position did not move');
        // The Board holds the whole stream (it has not read any of it).
        const scope = path.basename(storePath);
        assert.deepEqual(Object.keys((await readJobListingStreamHolds(streamRoot))[scope] || {}), ['search-1']);
        assert.equal((await readJobListingStreamHolds(streamRoot))[scope]['search-1'].day, null);

        // A restart (the record folded again from its file) shows the same episode.
        const restarted = foldBoardListingText(fs.readFileSync(storePath, 'utf8'));
        assert.equal(boardLiveCapacity(restarted, { limits }).fullSince, since);
        const state = await call('board-intake-state', { includeRows: true });
        assert.deepEqual([state.capacity.full, state.capacity.fullSince, state.capacity.stopped], [true, since, true]);
        const again = await call('board-intake-step', { streamIds: ['search-1'] });
        assert.equal(again.capacity.fullSince, since, 'the same episode, not a new one');

        // Room frees (the large row is dropped, as a deletion would): reading resumes from the start, oldest first.
        await appendBoardListingRecords(storePath, [{ t: 'row', key: 'bulk', streamId: 'search-1', runId: 'r1', state: 'dropped', reason: 'deleted', mark: 'x' }], { now: T0 + 10 });
        const resumed = await call('board-intake-step', { streamIds: ['search-1'] });
        assert.equal(resumed.full, undefined);
        assert.equal(resumed.done, true);
        assert.equal(resumed.counts.read, 3);
        assert.equal(resumed.counts.unchanged, 3);
        assert.deepEqual([resumed.capacity.full, resumed.capacity.stopped, resumed.capacity.fullSince], [false, false, null]);
        assert.equal((await loadBoardListingState(storePath)).positions.get('search-1').day, jobListingStreamDay(T0));
        assert.deepEqual((await readJobListingStreamHolds(streamRoot))[scope], undefined, 'caught up: the hold is gone');
        const final = await loadBoardListingState(storePath);
        assert.equal(final.positions.has(BOARD_FULL_SINCE_KEY), false, 'the episode ended');
      } finally {
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board live cap: one sticky toast per full episode, dismissed for good (a restart too), at most one new episode a day; member boxes say the Board is full',
    async run() {
      const episode = T0;
      const capacity = { full: true, fullSince: episode - 1000, stopped: true, stoppedSince: episode, stopAtCap: true };
      // Not stopped: nothing. At the cap while the Board still reads (before T2, under the ceiling): nothing either.
      assert.equal(boardFullToastPlan({ capacity: { full: false, fullSince: null } }).show, false);
      assert.equal(boardFullToastPlan({ capacity: { full: true, fullSince: episode, stopped: false, stoppedSince: null, stopAtCap: false } }).show, false);
      // A first episode shows, and asks to be saved as shown.
      assert.deepEqual(boardFullToastPlan({ capacity, saved: null, now: T0 + 1 }), { show: true, episode, markShown: true });
      // Shown before (a restart, or the next poll): shows again without a new mark.
      const shown = { episode, shownAt: T0 + 1 };
      assert.deepEqual(boardFullToastPlan({ capacity, saved: shown, now: T0 + 5 * DAY }), { show: true, episode, markShown: false });
      // Dismissed: it stays dismissed for this episode, whatever the time.
      const dismissed = { ...shown, dismissedAt: T0 + 2 };
      assert.equal(boardFullToastPlan({ capacity, saved: dismissed, now: T0 + 30 * DAY }).show, false);
      // A new episode the same day waits; a day after the last one shows.
      const next = { ...capacity, stoppedSince: T0 + 3 * 60 * 60 * 1000 };
      const held = boardFullToastPlan({ capacity: next, saved: dismissed, now: next.stoppedSince + 1 });
      assert.equal(held.show, false);
      // Held back by the once-a-day rule, it says when it may show, so a Board that stays stopped shows it then (as a restart would).
      assert.equal(held.recheckAt, shown.shownAt + BOARD_FULL_TOAST_EVERY_MS);
      assert.equal(boardFullToastPlan({ capacity: next, saved: dismissed, now: held.recheckAt }).show, true);
      assert.equal(boardFullToastPlan({ capacity, saved: dismissed, now: T0 + 30 * DAY }).recheckAt, undefined, 'a dismissed episode asks for no recheck');
      assert.deepEqual(boardFullToastPlan({ capacity: next, saved: dismissed, now: T0 + 1 + BOARD_FULL_TOAST_EVERY_MS }), { show: true, episode: next.stoppedSince, markShown: true });
      // The words: the design's, shown only when new listings wait (at the ceiling before T2, so the same words).
      const on = boardFullToastContent(capacity);
      assert.deepEqual(on, {
        title: 'Board is full', type: 'warning',
        description: 'This Board holds as many listings as memory safely allows. Delete cards to make room. New listings wait in the job stream and are added, oldest first, once there is space.',
      });
      assert.deepEqual(boardFullToastContent({ ...capacity, stopAtCap: false }), on);
      // With Board preferences on, their pool's text is what holds the room: the toast says to clear them.
      const withPreferences = boardFullToastContent({ overrideActive: true });
      assert.match(withPreferences.description, /clear the Board preferences to make room/);
      assert.doesNotMatch(withPreferences.description, /Delete cards/);
      // While full the renderer ticks slowly, and the member boxes are not "caught up".
      assert.equal(nextJobBoardIntakeDelayMs({ done: false, full: true }), 15_000);
      assert.equal(nextJobBoardIntakeDelayMs({ done: false }), 250);
      const box = jobBoardFullModuleStatus({ id: 'search-1', label: 'Analytics', statusLabel: 'Search finished', streamActive: true });
      assert.deepEqual([box.statusLabel, box.streamActive, box.label], ['Waiting: Board full', false, 'Analytics']);
    },
  },
];
