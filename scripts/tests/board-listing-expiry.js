// Board listing expiry (owner decision 2026-12-07, "do 7 days", then 2026-12-08 "14 days"): a listing
// kept 14 days without ever becoming a card (ruled out, scored below 70,
// waiting, unscored) is dropped as 'expired'; its text goes, its mark stays,
// so the same listing arriving again stays dropped and a changed one is judged
// afresh. A row scored 70 or more waiting in the Board's reserve (held back
// while the Board is full; owner decision 2026-12-08) goes after 14 days too,
// but only when the Board names it as reserve. Cards, other 70+ rows and
// location siblings of shown cards are never touched. Age counts from the row's first record (`firstAt`), which
// survives re-judging, compaction and a rebuild from BigQuery.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { appendJobListingStreamRecords, readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';
import {
  appendBoardListingRecords, appendBoardListingRecordsWith, boardListingMark, boardListingStorePath, boardRowTakenAt, compactedBoardListingRecords,
  emptyBoardListingState, foldBoardListingText, loadBoardListingState,
} from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { boardListingCodec } from '../../apps/job-board/electron/ipc/jobs/boardListingRecordSet.js';
import { runBoardIntakeStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { BOARD_RESERVE_MAX_AGE_MS, BOARD_UNSHOWN_MAX_AGE_MS, boardExpiredRowRecords, registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const CAREER = 'c'.repeat(64);
const TEXT = 'Builds data pipelines and dashboards with the analytics team, owns SQL models end to end. '.repeat(6);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'board-listing-expiry-'));

const job = (n, extra = {}) => ({
  title: `Analyst ${n}`, company: `Company ${n}`, location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, description: TEXT, ...extra,
});
const row = (n, state, score = null, extra = {}) => {
  const base = job(n, extra.job || {});
  return {
    t: 'row', key: `k${n}`, streamId: 'search-1', runId: 'r1', state, mark: boardListingMark(base), planKey: 'p1',
    ...(state === 'dropped' ? { reason: extra.reason || 'role' } : {}),
    ...(state === 'dropped' ? {} : { job: { ...base, ...(score !== null ? { matchScore: score, careerSnapshotId: CAREER } : {}) } }),
  };
};

function plainDeps(streamRoot, storePath, { score = 50, clock = { at: T0 } } = {}) {
  const judged = [];
  return {
    judged,
    deps: {
      readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
      loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
      hasDescription: j => String(j.description || '').length >= 200,
      filterLanguage: jobs => jobs,
      evaluate: async ({ jobs }) => ({ accepted: jobs.map((j, index) => ({ index, job: j })), filtered: [], wrongRole: [] }),
      score: async ({ jobs }) => { judged.push(...jobs.map(j => j.title)); return jobs.map(j => ({ ...j, matchScore: score })); },
      save: records => appendBoardListingRecords(storePath, records, { now: (clock.at += 1) }),
    },
  };
}

export default [
  {
    name: 'board listing expiry: a 70+ listing waiting in the reserve goes after 14 days, only when the Board names it as reserve and it has no card',
    run() {
      assert.equal(BOARD_RESERVE_MAX_AGE_MS, 14 * DAY);
      const state = emptyBoardListingState();
      const fold = (record, at) => foldBoardListingText(JSON.stringify({ ...record, at }), state);
      fold(row(1, 'scored', 85), T0); // reserve, old: goes
      fold(row(2, 'scored', 90), T0); // 70+, not named as reserve (a card the window could not name, or never built): stays
      fold(row(3, 'scored', 88), T0); // named as reserve but now a card (brought in): stays
      fold(row(4, 'scored', 80), T0 + 5 * DAY); // reserve, 10 days old: stays
      fold(row(5, 'scored', 40), T0); // below 70: goes as before
      const now = T0 + 15 * DAY;
      const keys = boardExpiredRowRecords(state, { protectedKeys: ['k3'], reserveKeys: ['k1', 'k3', 'k4'], now }).map(record => record.key).sort();
      assert.deepEqual(keys, ['k1', 'k5']);
      assert.deepEqual(boardExpiredRowRecords(state, { protectedKeys: ['k3'], now }).map(record => record.key), ['k5'], 'no reserve named, no 70+ row goes');
      assert.deepEqual(boardExpiredRowRecords(state, { protectedKeys: [], reserveKeys: ['k1'], now, reserveMaxAgeMs: null }).map(record => record.key), ['k5'], 'reserve expiry off');
      assert.deepEqual(boardExpiredRowRecords(state, { reserveKeys: ['k1'], now: T0 + 14 * DAY - 1 }).map(record => record.key), [], 'nothing is 14 days old yet');
    },
  },
  {
    name: 'board listing expiry: only listings kept 14 days that never became cards go; cards, 70+ rows, location siblings and newer rows stay',
    async run() {
      const dir = tempDir();
      try {
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        await appendBoardListingRecords(storePath, [
          row(1, 'filtered'), // ruled out, old: goes
          row(2, 'scored', 55), // below 70, old: goes
          row(3, 'scored', 85), // a card: stays
          row(4, 'filtered'), // ruled out but has a card on the canvas: stays
          row(5, 'unscored'), // never scored, old: goes
          row(6, 'scored', 40, { job: { title: 'Analyst 3', company: 'Company 3', url: 'https://www.indeed.com/viewjob?jk=sibling0000000006', location: 'Dallas, TX' } }), // sibling of 3
          row(7, 'dropped', null, { reason: 'deleted' }), // already gone
        ], { now: T0 });
        await appendBoardListingRecords(storePath, [row(8, 'filtered')], { now: T0 + 10 * DAY }); // only 4 days old: stays
        const state = await loadBoardListingState(storePath);
        const liveBefore = state.liveBytes;
        const now = T0 + BOARD_UNSHOWN_MAX_AGE_MS + 1000;
        const records = boardExpiredRowRecords(state, { protectedKeys: ['k4'], now });
        assert.deepEqual(records.map(record => record.key).sort(), ['k1', 'k2', 'k5']);
        for (const record of records) {
          assert.deepEqual([record.state, record.reason, record.job, record.firstAt], ['dropped', 'expired', undefined, T0]);
          assert.equal(record.mark, state.rows.get(record.key).mark, 'the mark stays, so the same listing arriving again stays dropped');
        }
        assert.deepEqual(boardExpiredRowRecords(state, { now: T0 + BOARD_UNSHOWN_MAX_AGE_MS - 1 }), [], 'nothing is 14 days old yet');
        assert.deepEqual(boardExpiredRowRecords(state, { now: Number.NaN }), [], 'no clock, no expiry');
        await appendBoardListingRecordsWith(storePath, current => boardExpiredRowRecords(current, { protectedKeys: ['k4'], now }), { now });
        const after = await loadBoardListingState(storePath);
        assert.deepEqual(['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k8'].map(key => [key, after.rows.get(key).state, after.rows.get(key).reason || null]), [
          ['k1', 'dropped', 'expired'], ['k2', 'dropped', 'expired'], ['k3', 'scored', null], ['k4', 'filtered', null],
          ['k5', 'dropped', 'expired'], ['k6', 'scored', null], ['k8', 'filtered', null],
        ]);
        assert.ok(after.liveBytes < liveBefore, 'the expired rows give their space back');
        assert.deepEqual(boardExpiredRowRecords(after, { protectedKeys: ['k4'], now: now + DAY }), [], 'an expired row is not expired twice');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board listing expiry: age counts from the first record, through re-judging, compaction and a BigQuery rebuild; a listing judged afresh after a drop starts again',
    async run() {
      const state = emptyBoardListingState();
      const fold = (record, at) => foldBoardListingText(JSON.stringify({ ...record, at }), state);
      fold(row(1, 'filtered'), T0);
      fold(row(1, 'scored', 60), T0 + 5 * DAY); // re-judged under new preferences
      assert.equal(boardRowTakenAt(state.rows.get('k1')), T0, 're-judging does not restart the clock');
      assert.equal(boardExpiredRowRecords(state, { now: T0 + 14 * DAY }).length, 1);
      // Compaction keeps it.
      const compacted = foldBoardListingText(compactedBoardListingRecords(state, T0 + 6 * DAY).map(record => JSON.stringify(record)).join('\n'));
      assert.equal(boardRowTakenAt(compacted.rows.get('k1')), T0);
      // A rebuild from BigQuery keeps it.
      const text = compactedBoardListingRecords(state, T0 + 6 * DAY).map(record => JSON.stringify(record)).join('\n');
      const rebuilt = foldBoardListingText(boardListingCodec.encode(boardListingCodec.decode(text), { now: T0 + 6 * DAY }));
      assert.equal(boardRowTakenAt(rebuilt.rows.get('k1')), T0);
      // A row never re-judged needs no firstAt of its own.
      fold(row(2, 'filtered'), T0 + DAY);
      assert.equal(state.rows.get('k2').firstAt, undefined);
      assert.equal(boardRowTakenAt(state.rows.get('k2')), T0 + DAY);
      // Dropped, then a changed listing arrives: it is a new listing and its 14 days start again.
      fold({ ...row(1, 'dropped', null, { reason: 'withdrawn' }), mark: null }, T0 + 6 * DAY);
      fold(row(1, 'filtered', null, { job: { description: `${TEXT} Now hybrid.` } }), T0 + 8 * DAY);
      assert.equal(boardRowTakenAt(state.rows.get('k1')), T0 + 8 * DAY);
    },
  },
  {
    name: 'board listing expiry: an expired listing arriving again unchanged stays dropped and is not scored again; a changed one is judged afresh',
    async run() {
      const dir = tempDir();
      try {
        const streamRoot = path.join(dir, 'job-streams');
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        await appendJobListingStreamRecords(streamRoot, 'search-1', [1, 2].map(n => ({ type: 'listing', key: `k${n}`, runId: 'r1', job: job(n) })), { now: T0 });
        const clock = { at: T0 };
        const first = plainDeps(streamRoot, storePath, { score: 50, clock });
        await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps: first.deps, careerSnapshotId: CAREER });
        assert.deepEqual(first.judged, ['Analyst 1', 'Analyst 2']);
        const now = T0 + 15 * DAY;
        await appendBoardListingRecordsWith(storePath, current => boardExpiredRowRecords(current, { now }), { now });
        const expired = await loadBoardListingState(storePath);
        assert.deepEqual(['k1', 'k2'].map(key => expired.rows.get(key).reason), ['expired', 'expired']);
        // Both listings are posted again a day later; k2's text changed.
        await appendJobListingStreamRecords(streamRoot, 'search-1', [
          { type: 'listing', key: 'k1', runId: 'r2', job: job(1) },
          { type: 'listing', key: 'k2', runId: 'r2', job: job(2, { description: `${TEXT} Now hybrid, three days a week.` }) },
        ], { now: now + DAY });
        clock.at = now + DAY;
        const again = plainDeps(streamRoot, storePath, { score: 50, clock });
        await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps: again.deps, careerSnapshotId: CAREER });
        assert.deepEqual(again.judged, ['Analyst 2'], 'only the changed listing is judged again');
        const after = await loadBoardListingState(storePath);
        assert.deepEqual([after.rows.get('k1').state, after.rows.get('k1').reason], ['dropped', 'expired']);
        assert.equal(after.rows.get('k2').state, 'scored');
        assert.equal(boardRowTakenAt(after.rows.get('k2')), after.rows.get('k2').at, 'the changed listing starts its own 14 days');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board listing expiry: the intake step expires old listings only when the window names its cards, at most every 30 minutes',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        const old = Date.now() - 15 * DAY;
        await appendBoardListingRecords(storePath, [row(1, 'filtered'), row(2, 'scored', 85)], { now: old });
        const handlers = new Map();
        registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null,
          boardBodySources: () => null,
        });
        const call = args => handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: [], ...args });
        await call({});
        assert.equal((await loadBoardListingState(storePath)).rows.get('k1').state, 'filtered', 'without the card list nothing expires');
        await call({ trim: { protectedKeys: [], overrideActive: false } });
        const after = await loadBoardListingState(storePath);
        assert.deepEqual([after.rows.get('k1').state, after.rows.get('k1').reason, after.rows.get('k2').state], ['dropped', 'expired', 'scored']);
        await appendBoardListingRecords(storePath, [row(3, 'filtered')], { now: old });
        await call({ trim: { protectedKeys: [], overrideActive: false } });
        assert.equal((await loadBoardListingState(storePath)).rows.get('k3').state, 'filtered', 'the next pass waits 30 minutes');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
