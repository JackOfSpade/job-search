import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendJobListingStreamRecords, measureJobListingStreamBacklog, readJobListingStream, readLatestJobListingStreamStatus } from '../../shared/electron/ipc/jobListingStream.js';
import { createListingStreamEmitter as createQueuedListingStreamEmitter } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';
import {
  appendBoardListingRecords,
  __dropBoardListingStateForTests,
  boardRowRecord,
  boardTextCutOf,
  boardListingMark,
  boardListingStorePath,
  compactBoardListingStore,
  loadBoardListingState,
  removeBoardListingStore,
  summarizeBoardListingState,
  summarizeBoardLiveBytes,
  continuedBoardRun,
} from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { boardCapacityReportLine } from '../../shared/electron/ipc/bugReport/boardCapacityLines.js';
import { boardIntakeCapacity, boardIntakeProgress } from '../../shared/electron/ipc/jobs/telemetry.js';
import { boardIntakeBacklogTerm, boardIntakeExtraTerms, boardIntakeReadRate } from '../../shared/electron/ipc/bugReport/boardIntakeLines.js';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { getScopedJobsTelemetry } from '../../shared/electron/ipc/jobs/state.js';
import { logger } from '../../shared/electron/logger.js';
import { BOARD_INTAKE_LISTINGS_PER_STEP, boardFailedStrictPreferences, boardTruncatedListingCopy, boardRowJudgedByOtherPlan, boardRowMatchedMembers, applyWithdraw, runBoardIntakeStep, runBoardReevaluationStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { runBoardPreferenceOverrideStage } from '../../apps/job-board/src/nodes/jobboard/jobBoardPreferenceOverrideStage.js';
import { __dropAnswerMemosForTests, answerKey, answerMemoPath, boardAnswerMemo } from '../../apps/job-board/electron/ipc/jobs/boardIntakeAnswerMemo.js';
import { filterAppliedListings } from '../../shared/src/utils/applicationBundleIdentity.js';
import { addBoardDeletedJobKeys, jobAndVariantKeys } from '../../shared/src/utils/jobListingIdentity.js';
import {
  addFilteredRules, boardIntakeHistoryWith, boardStepStreamBytes, classifyRefusedBoardRow, markedSteps, measureBoardStreamBacklog, registerBoardIntakeHandlers,
} from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';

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

const T0 = Date.UTC(2026, 10, 23, 12, 0, 0);
// Writes listing records straight into the stream, as the Search's late copies land (the emitter itself skips unchanged ones).
const rawUpdate = (b, jobs) => appendJobListingStreamRecords(b.streamRoot, 'search-1', jobs.map(j => ({ type: 'listing', runId: 'run-1', sourceId: 'dice', job: j })), { now: T0 + 1000 });
const CAREER = 'c'.repeat(64);
const LONG = 'Builds customer-facing product features end to end. '.repeat(12);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'job-board-intake-test-'));
const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: 'Example Co', location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: LONG, ...extra,
});

/** A Board over real stream and store files, with plain functions standing in for AI and history. */
function board(dir, { seen = [], applied = [], filteredTitles = [], wrongRoleTitles = [], unjudgedTitles = [], failScoreTitles = [], screenedTitles = [] } = {}) {
  const streamRoot = path.join(dir, 'streams');
  const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
  const calls = { evaluate: [], score: [], screen: [], preference: [], saves: 0 };
  let clock = T0;
  let failSave = false;
  const deps = {
    readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
    loadSeen: async () => ({
      dropSeen: jobs => ({
        seen: jobs.filter(j => seen.includes(j.title)),
        applied: jobs.filter(j => applied.includes(j.title)),
      }),
    }),
    hasDescription: j => String(j.snippet || '').length >= 200,
    filterLanguage: jobs => jobs.filter(j => j.language !== 'fr'),
    screen: async ({ jobs, careerSnapshotId }) => {
      calls.screen.push({ titles: jobs.map(j => j.title), careerSnapshotId });
      return jobs.map(j => (screenedTitles.includes(j.title)
        ? { ...j, matchScore: 20, reasoning: '', screenOnly: true, scoreScreen: { score: 20, cutoff: 40 }, careerSnapshotId } : null));
    },
    evaluate: async ({ jobs, run, screen }) => {
      calls.evaluate.push({ titles: jobs.map(j => j.title), plan: run.jobPreferences || '' });
      // As the real one does: the fit screen runs after the title check, before the preference check.
      const screenedAt = screen ? await screen(jobs.map((_j, at) => at).filter(at => !wrongRoleTitles.includes(jobs[at].title))) : new Map();
      calls.preference.push(...jobs.filter((j, at) => !screenedAt.has(at) && !wrongRoleTitles.includes(j.title)).map(j => j.title));
      const accepted = [];
      const filtered = [];
      const wrongRole = [];
      jobs.forEach((j, index) => {
        if (wrongRoleTitles.includes(j.title)) { wrongRole.push(index); return; }
        if (unjudgedTitles.includes(j.title) || screenedAt.has(index)) return;
        const judged = { ...j, roleScreen: { outcome: 'match' }, preferenceAssessment: { status: filteredTitles.includes(j.title) ? 'filtered' : 'accepted' } };
        (filteredTitles.includes(j.title) ? filtered : accepted).push({ index, job: judged });
      });
      return { accepted, filtered, wrongRole, screened: [...screenedAt].map(([index, job]) => ({ index, job })) };
    },
    score: async ({ jobs, careerSnapshotId }) => {
      calls.score.push({ titles: jobs.map(j => j.title), careerSnapshotId });
      return jobs.map(j => (failScoreTitles.includes(j.title) ? { ...j, unscored: true } : { ...j, matchScore: 80, careerSnapshotId }));
    },
    save: async (records) => {
      if (failSave) throw new Error('disk full');
      calls.saves += 1;
      await appendBoardListingRecords(storePath, records, { now: (clock += 1) });
    },
  };
  const emitter = (runId = 'run-1', streamId = 'search-1') => createListingStreamEmitter({
    root: streamRoot, streamId, runId, location: 'United States', now: () => (clock += 1),
  });
  const step = async (extra = {}) => runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps, ...extra });
  const drain = async (extra = {}) => {
    let last;
    for (let i = 0; i < 50; i += 1) { last = await step(extra); if (last.done) return last; }
    throw new Error('intake did not finish');
  };
  const rows = async () => Object.fromEntries([...(await loadBoardListingState(storePath)).rows.values()].map(r => [r.job?.title || r.key, r.reason ? `${r.state}:${r.reason}` : r.state]));
  return { streamRoot, storePath, deps, calls, emitter, step, drain, rows, failSaves: (on) => { failSave = on; } };
}

export default [
  {
    name: 'board intake: a freshly checked listing is saved with the applied-check stamp dropSeen set (solo and Coordinator)',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        // As the real one does: filterAppliedListings stamps kept jobs in place.
        b.deps.loadSeen = async () => ({
          dropSeen: (jobs) => { filterAppliedListings(jobs, new Set()); return { seen: [], applied: [] }; },
        });
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'p' });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1)] });
        await b.drain();
        const solo = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.equal(solo.state, 'scored');
        assert.ok(Number.isFinite(Date.parse(solo.job.appliedCheckAt)), 'solo row carries the stamp');

        const dir2 = tempDir();
        try {
          const c = board(dir2);
          c.deps.loadSeen = b.deps.loadSeen;
          const run = { careerSnapshotId: CAREER, members: { A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER } } };
          await appendJobListingStreamRecords(c.streamRoot, 'coord-1', [
            { type: 'status', code: 'run-started', runId: 'run-c', run },
            { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {} } },
          ], { now: T0 });
          await c.drain({ streamIds: ['coord-1'] });
          const member = [...(await loadBoardListingState(c.storePath)).rows.values()][0];
          assert.equal(member.state, 'scored');
          assert.ok(Number.isFinite(Date.parse(member.job.appliedCheckAt)), 'Coordinator row carries the stamp');
        } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a later same-step record naming only member A does not drop the candidate pending for member B',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const runOf = ids => ({ careerSnapshotId: CAREER, members: Object.fromEntries(ids.map(id => [id, { jobPreferences: id.toLowerCase(), jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER }])) });
        const append = (records, offset) => appendJobListingStreamRecords(b.streamRoot, 'coord-1', records, { now: T0 + offset });
        const listing = (j, members, runId = 'run-c') => ({ type: 'listing', runId, sourceId: 'indeed', job: j, members });
        await append([{ type: 'status', code: 'run-started', runId: 'run-c', run: runOf(['A']) }, listing(job(1), { A: {} })], 0);
        await b.step({ streamIds: ['coord-1'] });
        assert.deepEqual(b.calls.evaluate.map(c => c.plan), ['a']);
        // Content changed for A and B (a candidate pending for both), then the original content again, naming only A.
        await append([
          { type: 'status', code: 'run-started', runId: 'run-d', run: runOf(['A', 'B']) },
          listing(job(1, { snippet: `${LONG} Updated.` }), { A: {}, B: {} }, 'run-d'),
          listing(job(1), { A: {} }, 'run-d'),
        ], 5);
        for (let i = 0; i < 10; i += 1) { if ((await b.step({ streamIds: ['coord-1'] })).done) break; }
        assert.ok(b.calls.evaluate.some(c => c.plan === 'b'), 'member B is still judged');
        const stored = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.ok(stored.verdicts?.B, 'the stored row carries a verdict for B');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a preference rejection is saved before scoring and is not checked again after a failed scoring call',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filteredTitles: ['Engineer 2'] });
        const run = { careerSnapshotId: CAREER, members: { A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER } } };
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {} } },
        ], { now: T0 });
        const realScore = b.deps.score;
        b.deps.score = async () => { throw new Error('quit during scoring'); };
        await assert.rejects(() => b.step({ streamIds: ['coord-1'] }), /quit during scoring/);
        const stored = [...(await loadBoardListingState(b.storePath)).rows.values()];
        assert.deepEqual(stored.map(r => [r.job?.title, r.state]), [['Engineer 2', 'filtered']], 'only the rejected row is stored');
        b.deps.score = realScore;
        const evaluatedBefore = b.calls.evaluate.length;
        await b.drain({ streamIds: ['coord-1'] });
        const again = b.calls.evaluate.slice(evaluatedBefore).flatMap(c => c.titles);
        assert.deepEqual(again, ['Engineer 1'], 'the rejected listing is not sent to evaluate again; the accepted one is');
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'scored', 'Engineer 2': 'filtered' });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: on success each row of a member batch is saved exactly once',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filteredTitles: ['Engineer 2'] });
        const run = { careerSnapshotId: CAREER, members: { A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER } } };
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {} } },
        ], { now: T0 });
        const saved = [];
        const innerSave = b.deps.save;
        b.deps.save = async (records) => { saved.push(...records.filter(r => r.t === 'row').map(r => r.key)); return innerSave(records); };
        await b.drain({ streamIds: ['coord-1'] });
        assert.equal(saved.length, 2);
        assert.equal(new Set(saved).size, 2, 'no key is saved twice');
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'scored', 'Engineer 2': 'filtered' });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a stream record with no contentHash still matches a researched held row; a different hash does not',
    run: () => {
      const held = job(1, { description: LONG, snippet: LONG, officialPosting: { contentHash: 'a'.repeat(64) } });
      const cut = job(1, { description: `${LONG.slice(0, 200)}…`, snippet: '' });
      assert.equal(boardTruncatedListingCopy(cut, held), true);
      assert.equal(boardTruncatedListingCopy({ ...cut, officialPosting: { contentHash: 'a'.repeat(64) } }, held), true);
      assert.equal(boardTruncatedListingCopy({ ...cut, officialPosting: { contentHash: 'b'.repeat(64) } }, held), false);
    },
  },
  {
    name: 'board intake: listings are judged and scored as they arrive, each by the search that found it',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { seen: ['Engineer 2'], applied: ['Engineer 3'], filteredTitles: ['Engineer 4'], wrongRoleTitles: ['Engineer 5'] });
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'product roles' });
        await search.page({ sourceId: 'indeed', queryIndex: 0, queryTotal: 2, page: 1, jobs: [
          job(1), job(2), job(3), job(4), job(5), job(6, { language: 'fr' }), job(7, { snippet: '' }),
        ] });
        // The scrape is still running; the Board already has its first results.
        let result = await b.drain({ deletedKeys: [] });
        const kept = Object.fromEntries(Object.entries(await b.rows()).filter(([title]) => title.startsWith('Engineer')));
        assert.deepEqual(kept, { 'Engineer 1': 'scored', 'Engineer 4': 'filtered', 'Engineer 7': 'waiting' });
        assert.deepEqual(summarizeBoardListingState(await loadBoardListingState(b.storePath)), {
          scored: 1, filtered: 1, waiting: 1, unscored: 0, dropped: 4, droppedByReason: { seen: 1, applied: 1, role: 1, language: 1 }, hiddenBelowThreshold: 0, bodyTrimmed: 0, bodyStubbed: 0, bodyUnavailable: 0, total: 7,
        });
        assert.deepEqual(b.calls.evaluate, [{ titles: ['Engineer 1', 'Engineer 4', 'Engineer 5'], plan: 'product roles' }],
          'seen, applied, wrong-language and undescribed listings never reach the preference check');
        assert.deepEqual(b.calls.score, [{ titles: ['Engineer 1'], careerSnapshotId: CAREER }]);
        assert.equal(result.streams['search-1'].status.code, 'source-progress');
        assert.equal(result.streams['search-1'].status.queryTotal, 2);
        assert.equal(result.streams['search-1'].atEnd, true);
        // A dropped listing keeps no text; a kept one does.
        const state = await loadBoardListingState(b.storePath);
        assert.ok([...state.rows.values()].every(r => (r.state === 'dropped') === (r.job === null)));
        // More arrives later, including the description that was owed.
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [job(8), job(7)] });
        await search.status('run-finished', {});
        result = await b.drain();
        assert.equal((await b.rows())['Engineer 8'], 'scored');
        assert.equal((await b.rows())['Engineer 7'], 'scored', 'a waiting listing is judged once its description arrives');
        assert.equal(result.streams['search-1'].status.code, 'run-finished');
        assert.deepEqual(b.calls.score.map(c => c.titles), [['Engineer 1'], ['Engineer 8', 'Engineer 7']]);
        // Nothing new: a further step reads nothing and calls no AI.
        const before = { evaluate: b.calls.evaluate.length, saves: b.calls.saves };
        result = await b.step();
        assert.deepEqual({ done: result.done, read: result.counts.read }, { done: true, read: 0 });
        assert.deepEqual({ evaluate: b.calls.evaluate.length, saves: b.calls.saves }, before);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a resent listing costs nothing, a changed one is judged again, a deleted one stays gone',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2)] });
        await b.drain();
        assert.equal(b.calls.score.length, 1);
        // A resumed run sends its saved listings again (a new writer has no memory of what was sent).
        const resumed = b.emitter();
        await resumed.runStarted({ careerSnapshotId: CAREER, resumed: true });
        await resumed.page({ sourceId: 'indeed', jobs: [job(1), job(2)] });
        let result = await b.drain();
        assert.equal(result.counts.unchanged, 2);
        assert.equal(b.calls.score.length, 1, 'unchanged listings are not scored twice');
        // A copy without its text (a throttled re-read) never takes a scored job back to waiting.
        await appendJobListingStreamRecords(b.streamRoot, 'search-1', [{ type: 'update', runId: 'run-1', sourceId: 'indeed', job: job(1, { snippet: '' }) }], { now: T0 + 500 });
        result = await b.drain();
        assert.deepEqual({ waiting: result.counts.waiting, unchanged: result.counts.unchanged, state: (await b.rows())['Engineer 1'] }, { waiting: 0, unchanged: 1, state: 'scored' });
        // The user deletes Engineer 2's card; later the listing changes and is sent again.
        const deletedKeys = jobAndVariantKeys(job(2));
        await resumed.update([job(1, { snippet: `${LONG} Now hybrid.` }), job(2, { snippet: `${LONG} Reposted.` })]);
        result = await b.drain({ deletedKeys });
        assert.deepEqual({ scored: result.counts.scored, deleted: result.counts.deleted }, { scored: 1, deleted: 1 });
        assert.equal(b.calls.score.at(-1).titles.join(), 'Engineer 1', 'the changed listing still on the Board is scored again');
        const state = await loadBoardListingState(b.storePath);
        const deletedRow = [...state.rows.values()].find(r => r.state === 'dropped');
        assert.equal(deletedRow.reason, 'deleted');
        // Even a further change never brings a deleted listing back.
        await resumed.update([job(2, { snippet: `${LONG} Reposted again.` })]);
        result = await b.drain();
        assert.equal(result.counts.unchanged, 1);
        assert.equal((await loadBoardListingState(b.storePath)).rows.get(deletedRow.key).state, 'dropped');
        // A listing already shown is not removed by the record of having shown it.
        const shown = board(dir + '-shown', { seen: ['Engineer 1'] });
        fs.mkdirSync(dir + '-shown', { recursive: true });
        try {
          const s2 = shown.emitter();
          await s2.runStarted({ careerSnapshotId: CAREER });
          await appendBoardListingRecords(shown.storePath, [{ t: 'row', key: [...state.rows.keys()][0], streamId: 'search-1', runId: 'run-1', state: 'scored', mark: 'old', job: job(1) }], { now: T0 });
          await s2.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1, { snippet: `${LONG} Edited.` })] });
          result = await shown.drain();
          assert.deepEqual({ scored: result.counts.scored, seen: result.counts.seen }, { scored: 1, seen: 0 });
        } finally { fs.rmSync(dir + '-shown', { recursive: true, force: true }); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a long backlog is taken in steps, and an interrupted step loses nothing and redoes little',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: Array.from({ length: 7 }, (_, n) => job(n + 1)) });
        let result = await b.step({ listingsPerStep: 3 });
        assert.deepEqual({ done: result.done, scored: result.counts.scored }, { done: false, scored: 3 });
        const afterFirst = (await loadBoardListingState(b.storePath)).positions.get('search-1');
        // The save fails: the position must not move and no listing may be lost.
        b.failSaves(true);
        await assert.rejects(() => b.step({ listingsPerStep: 3 }), /disk full/u);
        assert.deepEqual((await loadBoardListingState(b.storePath)).positions.get('search-1'), afterFirst);
        b.failSaves(false);
        result = await b.drain({ listingsPerStep: 3 });
        assert.equal(summarizeBoardListingState(await loadBoardListingState(b.storePath)).scored, 7);
        assert.deepEqual(b.calls.score.map(c => c.titles.length), [3, 3, 3, 1], 'only the interrupted three were redone');
        // The position record follows the rows it covers in every save.
        const lines = fs.readFileSync(b.storePath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
        const firstSave = lines.slice(0, lines.findIndex(record => record.t === 'pos') + 1).map(record => record.t);
        assert.deepEqual(firstSave, ['run', 'status', 'row', 'row', 'row', 'pos'], 'what the search is doing first, then rows, the position last');
        assert.ok(lines.every((record, at) => record.t !== 'pos' || at === lines.length - 1 || ['run', 'row', 'status'].includes(lines[at + 1].t)));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: listings that could not be scored are judged again later, and the Board can re-evaluate what it holds',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { failScoreTitles: ['Engineer 2'] });
        const search = b.emitter();
        await search.runStarted({ jobPreferences: 'product roles' }); // no approved career data yet
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2)] });
        await b.drain();
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'unscored:no-career', 'Engineer 2': 'unscored:no-career' });
        assert.equal(b.calls.score.length, 0);
        // The Board gets career data of its own: the unscored listings are judged again from the Board's record.
        const reevaluate = async (select) => runBoardReevaluationStep({ state: await loadBoardListingState(b.storePath), select, careerSnapshotId: CAREER, deps: b.deps });
        let result = await reevaluate(row => row.state === 'unscored');
        assert.deepEqual({ done: result.done, scored: result.counts.scored, unscored: result.counts.unscored }, { done: true, scored: 1, unscored: 1 });
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'scored', 'Engineer 2': 'unscored:scoring-failed' });
        assert.equal(b.calls.evaluate.at(-1).plan, 'product roles', 'still judged by the preferences of the run that found them');
        // Re-evaluating every kept listing (new career data) starts from what the search sent.
        result = await reevaluate(row => row.state === 'scored');
        assert.equal(result.counts.scored, 1);
        const state = await loadBoardListingState(b.storePath);
        const scored = [...state.rows.values()].find(r => r.state === 'scored');
        assert.equal(scored.job.matchScore, 80);
        assert.equal(scored.mark, boardListingMark(job(1)), 'the mark still names what the search sent, so a re-read stays free');
        const none = await reevaluate(() => false);
        assert.deepEqual({ done: none.done, remaining: none.remaining }, { done: true, remaining: 0 });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board listing store: newest record wins, compaction keeps the same content, and a removed Board leaves nothing',
    async run() {
      const dir = tempDir();
      try {
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board/../x');
        assert.equal(path.dirname(storePath), dir, 'a Board id cannot place the file elsewhere');
        assert.equal(boardListingStorePath('relative.json', 'b'), null);
        for (let n = 0; n < 30; n += 1) {
          await appendBoardListingRecords(storePath, [
            { t: 'row', key: 'k1', streamId: 's', runId: 'r', state: 'waiting', mark: `m${n}`, job: job(1, { snippet: `v${n}` }) },
            { t: 'pos', streamId: 's', position: { day: '2026-11-23', offset: n } },
          ], { now: T0 + n });
        }
        await appendBoardListingRecords(storePath, [{ t: 'row', key: 'k2', streamId: 's', runId: 'r', state: 'dropped', reason: 'seen', mark: 'x', job: job(2) }], { now: T0 + 99 });
        fs.appendFileSync(storePath, '{"t":"row","key":"torn');
        const before = await loadBoardListingState(storePath);
        assert.equal(before.rows.get('k1').job.snippet, 'v29');
        assert.equal(before.rows.get('k2').job, null);
        assert.deepEqual(before.positions.get('s'), { day: '2026-11-23', offset: 29 });
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 100, minRecords: 10 }), true);
        const after = await loadBoardListingState(storePath);
        assert.equal(after.records, 3);
        assert.deepEqual([...after.rows.keys()], ['k1', 'k2']);
        assert.equal(after.rows.get('k1').mark, 'm29');
        assert.deepEqual(after.positions.get('s'), { day: '2026-11-23', offset: 29 });
        assert.equal(fs.readFileSync(storePath, 'utf8').trim().split('\n').at(-1).includes('"t":"pos"'), true, 'positions are written last');
        assert.equal(await compactBoardListingStore(storePath, { now: T0 + 101, minRecords: 10 }), false, 'nothing to gain');
        await appendBoardListingRecords(storePath, [{ t: 'forget', streamId: 's' }], { now: T0 + 102 });
        assert.equal((await loadBoardListingState(storePath)).positions.has('s'), false);
        assert.equal((await loadBoardListingState(storePath)).rows.size, 2, 'cards already shown are kept when a stream is disconnected');
        await removeBoardListingStore(storePath);
        assert.equal(fs.existsSync(storePath), false);
        assert.equal((await loadBoardListingState(storePath)).rows.size, 0);
        // An append still in flight when the Board is removed lands first, so it cannot recreate the file afterwards.
        const appending = appendBoardListingRecords(storePath, [{ t: 'pos', streamId: 's', position: { day: '2026-11-23', offset: 1 } }], { now: T0 + 103 });
        await removeBoardListingStore(storePath);
        await appending;
        assert.equal(fs.existsSync(storePath), false, 'a removal waits for the append queued before it');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a resumed run announced without its preference plan keeps the plan it started with',
    run() {
      const plan = { titles: ['Product Engineer'] };
      const first = { jobPreferences: 'product roles', jobPreferencePlan: plan };
      assert.equal(continuedBoardRun(first, { jobPreferences: 'product roles', jobPreferencePlan: null, resumed: true }).jobPreferencePlan, plan);
      assert.equal(continuedBoardRun(first, { jobPreferences: 'other', jobPreferencePlan: null, resumed: true }).jobPreferencePlan, null);
      assert.equal(continuedBoardRun(first, { jobPreferences: 'product roles', jobPreferencePlan: null }).jobPreferencePlan, null);
      const source = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      const started = source.slice(source.indexOf('await listingStream.runStarted({'));
      assert.match(started.slice(0, 1200), /jobPreferences: activeJobPreferences,\s+jobPreferencePlan: activeJobPreferencePlan/u, 'a resumed search sends the plan its manifest restored');
    },
  },
  {
    name: 'board intake: listings judged by criteria that are not their plan are judged again once, and kept scores are not scored again',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const plan = { titles: [], softPreferences: [{ id: 'soft-1', criterion: 'Small team' }], strictRequirements: [] };
        const run = { careerSnapshotId: CAREER, jobPreferences: 'product roles', jobPreferencePlan: plan };
        const judged = (n, criterion, extra = {}) => ({ ...job(n), preferenceAssessment: { status: 'accepted', matches: [{ criterion }] }, ...extra });
        const row = (key, state, value, extra = {}) => ({ t: 'row', key, streamId: 'search-1', runId: 'run-1', state, mark: key, job: value, ...extra });
        await appendBoardListingRecords(b.storePath, [
          { t: 'run', streamId: 'search-1', runId: 'run-1', run },
          { t: 'run', streamId: 'search-1', runId: 'run-1', run: { ...run, jobPreferencePlan: null, resumed: true } },
          row('a', 'scored', judged(1, 'Reworded team', { matchScore: 77, careerSnapshotId: CAREER, reasoning: 'kept' })),
          row('b', 'filtered', judged(2, 'Reworded team')),
          row('c', 'scored', judged(3, 'Small team', { matchScore: 70, careerSnapshotId: CAREER })),
          { ...row('d', 'scored', judged(4, 'Reworded team', { matchScore: 70, careerSnapshotId: CAREER })), runId: null },
        ], { now: T0 });
        const again = async () => runBoardReevaluationStep({ state: await loadBoardListingState(b.storePath), select: boardRowJudgedByOtherPlan, keepScores: true, deps: b.deps });
        const result = await again();
        assert.equal(result.counts.read, 2);
        assert.deepEqual(b.calls.evaluate.flatMap(call => call.titles).sort(), ['Engineer 1', 'Engineer 2']);
        assert.deepEqual(b.calls.score.flatMap(call => call.titles), ['Engineer 2'], 'only the one that had no score');
        const rows = (await loadBoardListingState(b.storePath)).rows;
        assert.equal(rows.get('a').job.matchScore, 77);
        assert.equal(rows.get('a').job.reasoning, 'kept');
        assert.equal(rows.get('b').state, 'scored');
        assert.equal((await again()).counts.read, 0, 'never picked twice');
        await appendBoardListingRecords(b.storePath, [row('e', 'scored', judged(5, 'Reworded team', { matchScore: 81, careerSnapshotId: CAREER }))], { now: T0 });
        const silent = await runBoardReevaluationStep({ state: await loadBoardListingState(b.storePath), select: boardRowJudgedByOtherPlan, keepScores: true,
          deps: { ...b.deps, evaluate: async () => ({ accepted: [], filtered: [], wrongRole: [] }) } });
        assert.deepEqual([silent.counts.read, silent.counts.scored, silent.counts.unscored], [1, 1, 0]);
        const kept = (await loadBoardListingState(b.storePath)).rows.get('e');
        assert.deepEqual([kept.state, kept.job.matchScore], ['scored', 81], 'a shown card stays when no verdict comes back');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: two connected searches are read side by side, each from its own position',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const first = b.emitter('run-a', 'search-1');
        const second = b.emitter('run-b', 'search-2');
        await first.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'product roles' });
        await second.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'data roles' });
        await first.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1)] });
        await second.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(2)] });
        const result = await runBoardIntakeStep({ streamIds: ['search-1', 'search-2', 'search-1'], state: await loadBoardListingState(b.storePath), deps: b.deps });
        assert.equal(result.done, true);
        assert.deepEqual(Object.keys(result.streams), ['search-1', 'search-2']);
        assert.deepEqual(b.calls.evaluate, [{ titles: ['Engineer 1'], plan: 'product roles' }, { titles: ['Engineer 2'], plan: 'data roles' }]);
        const state = await loadBoardListingState(b.storePath);
        assert.deepEqual([...state.rows.values()].map(r => r.streamId), ['search-1', 'search-2']);
        assert.equal(state.positions.size, 2);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a listing nobody judged is kept and judged again, longest-waiting first, and a failed read never passes unread listings',
    async run() {
      const dir = tempDir();
      const realRead = fs.promises.readFile;
      try {
        const b = board(dir, { unjudgedTitles: ['Engineer 2'] });
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'product roles' });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2)] });
        fs.promises.readFile = async (file, ...rest) => {
          if (String(file).endsWith('.jsonl') && String(file).includes('streams')) throw Object.assign(new Error('busy'), { code: 'EMFILE' });
          return realRead(file, ...rest);
        };
        await assert.rejects(b.step(), /busy/);
        fs.promises.readFile = realRead;
        assert.equal((await loadBoardListingState(b.storePath)).positions.size, 0);
        await b.drain();
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'scored', 'Engineer 2': 'unscored:not-judged' });
        const state = await loadBoardListingState(b.storePath);
        assert.equal([...state.rows.values()].find(r => r.state === 'unscored').job.title, 'Engineer 2');
        const before = { all: state.revision, rows: state.rowsRevision };
        await appendBoardListingRecords(b.storePath, [{ t: 'pos', streamId: 'search-1', position: { day: '2026-11-23', offset: 1 } }], { now: T0 });
        assert.deepEqual({ all: state.revision, rows: state.rowsRevision }, before, 'a moved position alone sends nothing to the window');
        await appendBoardListingRecords(b.storePath, [{ t: 'status', streamId: 'search-1', status: { code: 'run-finished' } }], { now: T0 });
        assert.equal(state.revision, before.all + 1);
        assert.equal(state.rowsRevision, before.rows, 'a status line does not resend the listings');
      } finally { fs.promises.readFile = realRead; fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a backlog is judged in batches of 20, three at once, each saved as it finishes; a failed batch is the only one redone',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: Array.from({ length: 130 }, (_, n) => job(n + 1)) });
        const score = b.deps.score;
        let running = 0;
        let peak = 0;
        let failing = true;
        b.deps.score = async (args) => {
          running += 1;
          peak = Math.max(peak, running);
          await new Promise(resolve => setTimeout(resolve, 10));
          running -= 1;
          if (failing && args.jobs.some(j => j.title === 'Engineer 21')) throw new Error('claude stopped');
          return score(args);
        };
        await assert.rejects(b.step(), /claude stopped/u);
        assert.equal(running, 0, 'nothing is left running behind a failed step');
        assert.equal(peak, 3);
        let state = await loadBoardListingState(b.storePath);
        assert.equal(summarizeBoardListingState(state).scored, 40, 'the batches beside it finished and were saved');
        assert.equal(state.positions.size, 0, 'the position stays behind the listings that were not judged');
        failing = false;
        const result = await b.drain();
        assert.equal(result.done, true);
        const titles = b.calls.score.flatMap(call => call.titles);
        assert.equal(titles.length, 130);
        assert.equal(new Set(titles).size, 130, 'no listing is scored twice');
        assert.ok(b.calls.score.every(call => call.titles.length <= 20));
        assert.equal(peak, 3);
        state = await loadBoardListingState(b.storePath);
        assert.equal(summarizeBoardListingState(state).scored, 130);
        // Judging everything again goes the same way.
        b.calls.score.length = 0;
        const again = await runBoardReevaluationStep({ state, select: () => true, careerSnapshotId: CAREER, deps: b.deps });
        assert.deepEqual({ read: again.counts.read, remaining: again.remaining }, { read: 120, remaining: 10 });
        assert.deepEqual(b.calls.score.map(call => call.titles.length), Array(6).fill(20));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a listing two searches found is judged once per step, and one unreadable stream does not hold back the other',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const first = b.emitter('run-a', 'search-1');
        const second = b.emitter('run-b', 'search-2');
        await first.runStarted({ careerSnapshotId: CAREER });
        await second.runStarted({ careerSnapshotId: CAREER });
        await first.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2)] });
        await second.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2, { snippet: `${LONG} Edited.` }), job(3)] });
        const streamIds = ['search-1', 'search-2'];
        const read = b.deps.readStream;
        b.deps.readStream = async (id, ...rest) => { if (id === 'search-1') throw new Error('busy'); return read(id, ...rest); };
        await assert.rejects(b.step({ streamIds }), /busy/u);
        assert.equal(summarizeBoardListingState(await loadBoardListingState(b.storePath)).scored, 3);
        await removeBoardListingStore(b.storePath);
        b.calls.score.length = 0;
        b.deps.readStream = read;
        let result = await b.step({ streamIds });
        assert.equal(result.done, false, 'a different copy of a listing being judged waits for the next step');
        assert.deepEqual(b.calls.score.map(call => call.titles), [['Engineer 1', 'Engineer 2']]);
        result = await b.step({ streamIds });
        assert.equal(result.done, true);
        assert.deepEqual(b.calls.score.at(-1).titles, ['Engineer 2', 'Engineer 3']);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a step counts only the listings it judged, not the one it stopped at and left for the next step',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: Array.from({ length: BOARD_INTAKE_LISTINGS_PER_STEP + 10 }, (_, n) => job(n + 1)) });
        const outcomes = c => c.scored + c.filtered + c.waiting + c.unscored + c.seen + c.applied + c.deleted + c.language + c.role + c.settings;
        // Stopped by the step's budget: the 121st listing is read next step, not counted now.
        const first = await b.step();
        assert.equal(first.done, false);
        assert.equal(first.counts.read - first.counts.unchanged, BOARD_INTAKE_LISTINGS_PER_STEP);
        assert.equal(outcomes(first.counts), BOARD_INTAKE_LISTINGS_PER_STEP);
        const rest = await b.step();
        assert.equal(rest.done, true);
        assert.equal(rest.counts.read - rest.counts.unchanged, 10);

        // Stopped by another search's different copy at its first new listing: that search read nothing this step.
        const first2 = b.emitter('run-a', 'search-2');
        const second2 = b.emitter('run-b', 'search-3');
        await first2.runStarted({ careerSnapshotId: CAREER });
        await second2.runStarted({ careerSnapshotId: CAREER });
        await first2.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(500)] });
        await second2.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(500, { snippet: `${LONG} Edited.` })] });
        const split = await b.step({ streamIds: ['search-2', 'search-3'] });
        assert.equal(split.done, false);
        assert.deepEqual([split.counts.read, split.counts.unchanged, outcomes(split.counts)], [1, 0, 1]);

        // Stopped by the step's budget at the next search's first listing: only the one judged is counted.
        await first2.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [job(501)] });
        await second2.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [job(502)] });
        const capped = await b.step({ streamIds: ['search-2', 'search-3'], listingsPerStep: 1 });
        assert.equal(capped.done, false);
        assert.deepEqual([capped.counts.read - capped.counts.unchanged, outcomes(capped.counts)], [1, 1]);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a Board reading a backlog says what the search is doing now, not what it was doing back then',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        for (let page = 1; page <= 3; page += 1) await search.page({ sourceId: 'indeed', queryIndex: 0, page, jobs: [job(page)] });
        await search.page({ sourceId: 'glassdoor', queryIndex: 4, page: 9, jobs: [job(4, { source: 'glassdoor' })] });
        b.deps.readLatestStatus = id => readLatestJobListingStreamStatus(b.streamRoot, id);
        const newest = await b.deps.readLatestStatus('search-1');
        assert.deepEqual([newest.sourceId, newest.page, 'run' in newest], ['glassdoor', 9, false]);
        assert.equal(await readLatestJobListingStreamStatus(b.streamRoot, 'no-such-search'), null);
        const first = await b.step({ listingsPerStep: 1 });
        assert.equal(first.done, false);
        assert.deepEqual(first.streams['search-1'].status, newest);
        let state = await loadBoardListingState(b.storePath);
        assert.deepEqual(state.statuses.get('search-1'), newest);
        // Older statuses met on the way never replace it, and the run's inputs are still kept.
        await b.step({ listingsPerStep: 1 });
        state = await loadBoardListingState(b.storePath);
        assert.deepEqual(state.statuses.get('search-1'), newest);
        assert.equal(state.runs.size, 1);
        await b.drain();
        assert.equal((await b.step()).streams['search-1'].status.page, 9);
        // A half-written last line is not read.
        const streamDir = path.join(b.streamRoot, fs.readdirSync(b.streamRoot)[0]);
        fs.appendFileSync(path.join(streamDir, fs.readdirSync(streamDir).filter(name => name.endsWith('.jsonl')).sort().at(-1)), '{"v":1,"type":"status","code":"run-fin');
        assert.deepEqual(await b.deps.readLatestStatus('search-1'), newest);
        // A day that has only listings so far: the status before it is still the newest.
        fs.writeFileSync(path.join(streamDir, '2099-01-01.jsonl'), `${JSON.stringify({ v: 1, type: 'listing', at: T0, key: 'k', job: { title: 'x' } })}\n`);
        assert.deepEqual(await b.deps.readLatestStatus('search-1'), newest);
        b.deps.readLatestStatus = async () => { throw new Error('busy'); };
        assert.equal((await b.step()).done, true, 'an unreadable status never stops intake');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: another site\'s copy of a deleted job reaches no AI call, but a listing already on the Board is not dropped as a copy',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        const text = Array.from({ length: 200 }, (_, n) => `term${n} part${(n * 31) % 97}`).join(' ');
        const deletedKeys = addBoardDeletedJobKeys([], [{ data: job(1, { source: 'linkedin', url: 'https://linkedin.test/1', snippet: text }) }]);
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1, { snippet: text }), job(2)] });
        const result = await b.drain({ deletedKeys });
        assert.deepEqual({ deleted: result.counts.deleted, scored: result.counts.scored }, { deleted: 1, scored: 1 });
        assert.deepEqual(b.calls.evaluate.map(call => call.titles), [['Engineer 2']]);
        const kept = board(`${dir}-kept`);
        fs.mkdirSync(`${dir}-kept`, { recursive: true });
        try {
          const s2 = kept.emitter();
          await s2.runStarted({ careerSnapshotId: CAREER });
          await s2.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1, { snippet: text })] });
          await kept.drain();
          await s2.update([job(1, { snippet: `${text} Edited.` })]);
          const again = await kept.drain({ deletedKeys });
          assert.deepEqual({ deleted: again.counts.deleted, scored: again.counts.scored }, { deleted: 0, scored: 1 });
        } finally { fs.rmSync(`${dir}-kept`, { recursive: true, force: true }); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },

  {
    name: 'board intake: a cut copy of held text keeps the fuller row unscored again; a genuinely different shorter text is judged',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        const full = `${LONG}  Responsibilities:\n\n Ship   features.`.repeat(3);
        // A list page's teaser: the first 500 characters, its spacing differently, cut mid-word with an ellipsis.
        const teaser = `${full.replace(/\s+/gu, ' ').slice(0, 497)}...`;
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1, { description: full, snippet: full.slice(0, 300) })] });
        await b.drain();
        assert.equal(b.calls.score.length, 1);
        const before = (await loadBoardListingState(b.storePath)).rows;
        const [key, heldRow] = [...before.entries()][0];
        // The teaser arrives (description and snippet both cut; the list page's salary in its own form).
        await search.update([job(1, { description: teaser, snippet: teaser.slice(0, 200), salary: '65' })]);
        let result = await b.drain();
        assert.deepEqual({ truncated: result.counts.truncated, unchanged: result.counts.unchanged, scored: result.counts.scored }, { truncated: 1, unchanged: 1, scored: 0 });
        assert.equal(b.calls.score.length, 1, 'a cut copy is not scored again');
        const kept = (await loadBoardListingState(b.storePath)).rows.get(key);
        assert.deepEqual({ mark: kept.mark, state: kept.state, description: kept.job.description, score: kept.job.matchScore },
          { mark: heldRow.mark, state: 'scored', description: full, score: 80 }, 'the fuller row, its mark and score stay as they were');
        // The full copy again: the held mark, so nothing to do.
        await search.update([job(1, { description: full, snippet: full.slice(0, 300) })]);
        result = await b.drain();
        assert.deepEqual({ truncated: result.counts.truncated, unchanged: result.counts.unchanged }, { truncated: 0, unchanged: 1 });
        assert.equal(b.calls.score.length, 1);
        // Teaser then full in one step: only what the full copy says reaches the Board (nothing, it is unchanged).
        await search.update([job(1, { description: teaser, snippet: '' })]);
        await search.update([job(1, { description: full, snippet: full.slice(0, 300) })]);
        result = await b.drain();
        assert.equal(b.calls.score.length, 1);
        // A shorter text that is not a cut copy (it says something else) is a real change: judged again.
        const rewritten = `${LONG.slice(0, 400)} Now fully remote.`;
        await search.update([job(1, { description: rewritten, snippet: rewritten })]);
        result = await b.drain();
        assert.deepEqual({ truncated: result.counts.truncated, scored: result.counts.scored }, { truncated: 0, scored: 1 });
        assert.equal(b.calls.score.length, 2, 'a real change is scored again');
        assert.equal((await loadBoardListingState(b.storePath)).rows.get(key).job.description, rewritten);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a truncated copy is recognised only for the same role with its text in memory',
    run() {
      const held = job(1, { description: LONG, snippet: LONG.slice(0, 120) });
      const cut = `${LONG.slice(0, 200)}…`;
      assert.equal(boardTruncatedListingCopy(job(1, { description: cut, snippet: '' }), held), true);
      assert.equal(boardTruncatedListingCopy(job(1, { description: '', snippet: cut }), held), true, 'a snippet-only teaser');
      assert.equal(boardTruncatedListingCopy(job(1, { description: LONG, snippet: LONG }), held), false, 'not shorter than the held text');
      assert.equal(boardTruncatedListingCopy(job(1, { description: LONG.slice(0, Math.ceil(LONG.length * 0.8)), snippet: '' }), held), false, 'an edit that drops the closing section is a real change');
      assert.equal(boardTruncatedListingCopy(job(1, { description: `${LONG.slice(0, 200)} Remote.` }), held), false, 'a different text');
      assert.equal(boardTruncatedListingCopy(job(1, { description: '', snippet: '' }), held), false, 'no text is the without-text rule, not this one');
      assert.equal(boardTruncatedListingCopy(job(1, { title: 'Staff Engineer', description: cut }), held), false, 'another title');
      assert.equal(boardTruncatedListingCopy(job(1, { description: cut, boardClosed: true }), held), false, 'a closure is a change');
      // A trimmed or stub row keeps its text only in BigQuery: no match, so the copy is judged as before.
      const { description: _d, snippet: _s, ...rest } = held;
      assert.equal(boardTruncatedListingCopy(job(1, { description: cut }), { ...rest, bodyTrim: { v: 1, stub: true, mark: 'm', chars: LONG.length } }), false);
      assert.deepEqual(boardIntakeExtraTerms({ truncated: 3 }), ['kept fuller text for 3 truncated copy(ies)']);
      assert.deepEqual(boardIntakeExtraTerms({ truncated: 0 }), []);
    },
  },
  {
    name: 'board intake: a Coordinator cut copy keeps the members\' verdicts on the fuller text',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const run = { careerSnapshotId: CAREER, members: {
          A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER },
        } };
        const full = LONG.repeat(2);
        const teaser = full.slice(0, 500);
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: job(1, { description: full }), members: { A: {} } },
        ], { now: T0 });
        const stepC = async () => runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(b.storePath), deps: b.deps });
        await stepC();
        assert.equal(b.calls.score.length, 1);
        const held = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: job(1, { description: teaser, _diceId: 'x' }), members: { A: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: job(1, { description: full }), members: { A: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: job(1, { description: teaser, _diceId: 'x' }), members: { A: {} } },
        ], { now: T0 + 10 });
        const result = await stepC();
        assert.deepEqual({ truncated: result.counts.truncated, unchanged: result.counts.unchanged, scored: result.counts.scored }, { truncated: 2, unchanged: 3, scored: 0 });
        assert.equal(b.calls.score.length, 1, 'switching between the teaser and the full text scores nothing');
        const after = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.deepEqual({ mark: after.mark, verdictMark: after.verdicts.A.mark, state: after.state }, { mark: held.mark, verdictMark: held.verdicts.A.mark, state: held.state });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },

  {
    name: 'board intake: a preview of a stubbed row with textCut, or a liveness-only change, is not judged; closed and real edits are',
    async run() {
      const dir = tempDir();
      try {
        const FULL = LONG.repeat(2);
        const pending = { verdict: 'pending', basis: 'neither', board: 'dice' };
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        await search.page({ sourceId: 'dice', queryIndex: 0, page: 1, jobs: [job(1, { description: FULL, snippet: FULL, listingLiveness: pending })] });
        await b.drain();
        assert.equal(b.calls.evaluate.length, 1);
        const stored = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        const wholeCut = boardTextCutOf(job(1, { description: FULL }));
        assert.equal(wholeCut.chars, FULL.replace(/\s+/gu, ' ').trim().length);
        assert.equal(stored.textCut, undefined, 'a whole row has no textCut');
        // Stub the row (the text is now only in BigQuery); the signature of the whole text is stored and survives a reload.
        await appendBoardListingRecords(b.storePath, [boardRowRecord({
          ...stored, textCut: boardTextCutOf(stored.job), job: { title: stored.job.title, company: stored.job.company, location: stored.job.location, matchScore: 80, bodyTrim: { v: 1, stub: true, from: { kind: 'board' } } },
        })], { now: T0 + 5000 });
        __dropBoardListingStateForTests(b.storePath);
        const stub = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.deepEqual(stub.textCut, wholeCut, 'textCut persists through serialization and reload');
        assert.equal(stub.job.bodyTrim.stub, true);
        // A preview without liveness (pending vs absent), 500 characters: not judged, row unchanged.
        await rawUpdate(b, [job(1, { description: FULL.slice(0, 500), snippet: FULL.slice(0, 500) })]);
        await b.drain();
        assert.equal(b.calls.evaluate.length, 1, 'no judging of the preview');
        assert.equal(b.calls.score.length, 1);
        assert.equal(JSON.stringify([...(await loadBoardListingState(b.storePath)).rows.values()][0]), JSON.stringify(stub), 'the row is unchanged');
        // A real edit is judged again.
        const other = 'Completely different duties for this role. '.repeat(20);
        await rawUpdate(b, [job(1, { description: other, snippet: other })]);
        await b.drain();
        assert.equal(b.calls.evaluate.length, 2);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: only a closed liveness verdict is a change',
    async run() {
      const dir = tempDir();
      try {
        const FULL = LONG.repeat(2);
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        const base = { description: FULL, snippet: FULL };
        await search.page({ sourceId: 'dice', queryIndex: 0, page: 1, jobs: [job(1, { ...base, listingLiveness: { verdict: 'pending', basis: 'neither', board: 'dice' } })] });
        await b.drain();
        assert.equal(b.calls.evaluate.length, 1);
        const before = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        await rawUpdate(b, [job(1, base)]);
        await b.drain();
        assert.equal(b.calls.evaluate.length, 1, 'pending to absent is not a change');
        await rawUpdate(b, [job(1, { ...base, listingLiveness: { verdict: 'unknown', board: 'dice' } })]);
        await b.drain();
        assert.equal(b.calls.evaluate.length, 1, 'pending to unknown is not a change');
        assert.equal([...(await loadBoardListingState(b.storePath)).rows.values()][0].mark, before.mark, 'the stored mark is as before');
        await rawUpdate(b, [job(1, { ...base, listingLiveness: { verdict: 'closed', board: 'dice' } })]);
        await b.drain();
        assert.equal(b.calls.evaluate.length, 2, 'becoming closed is judged again');
        // Cut copies: only closed differs.
        const held = job(1, { ...base, listingLiveness: { verdict: 'pending' } });
        const cut = job(1, { description: FULL.slice(0, 400), snippet: '' });
        assert.equal(boardTruncatedListingCopy(cut, held), true);
        assert.equal(boardTruncatedListingCopy({ ...cut, listingLiveness: { verdict: 'closed' } }, held), false);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: previews drop runs of repeated characters and still match, with the text or a stub signature',
    run() {
      const body = LONG.repeat(2);
      const full = `Platform Engineer III, you will ship. AI Engineer !!! ${body}`;
      const preview = `Platform Engineer , you will ship. AI Engineer ${body}`.slice(0, 500);
      const held = job(1, { description: full, snippet: full });
      const incoming = job(1, { description: preview, snippet: '' });
      assert.equal(boardTruncatedListingCopy(incoming, held), true, 'III and !!! runs are ignored');
      assert.equal(boardTruncatedListingCopy(job(1, { description: preview.replace('ship', 'sail'), snippet: '' }), held), false);
      const textCut = boardTextCutOf(held);
      const stub = { title: held.title, company: held.company, location: held.location, bodyTrim: { v: 1, stub: true, from: { kind: 'board' } } };
      assert.equal(boardTruncatedListingCopy(incoming, stub, textCut), true);
      assert.equal(boardTruncatedListingCopy(incoming, stub, null), false, 'without a signature it is judged as before');
      assert.equal(boardTruncatedListingCopy(job(1, { description: preview.slice(0, 200), snippet: '' }), stub, textCut), false, 'under 300 characters');
      assert.equal(boardTruncatedListingCopy(job(1, { description: full.slice(0, Math.ceil(full.length * 0.8)), snippet: '' }), stub, textCut), false, 'more than half the length');
    },
  },
  {
    name: 'board intake: a preview and the full copy in one step cost no judging for a stored unchanged job (solo and Coordinator)',
    async run() {
      const dir = tempDir();
      const dir2 = tempDir();
      try {
        const FULL = LONG.repeat(2);
        const stubOf = row => ({ title: row.job.title, company: row.job.company, location: row.job.location, matchScore: 80, bodyTrim: { v: 1, stub: true, from: { kind: 'board' } } });
        const fullJob = job(1, { description: FULL, snippet: FULL, listingLiveness: { verdict: 'pending', basis: 'neither', board: 'dice' } });
        const previewJob = job(1, { description: FULL.slice(0, 500), snippet: FULL.slice(0, 500) });
        // Solo: judge once, then move the row to a fresh Board as a stub without a signature.
        const first = board(dir);
        const search = first.emitter();
        await search.runStarted({ careerSnapshotId: CAREER });
        await search.page({ sourceId: 'dice', queryIndex: 0, page: 1, jobs: [fullJob] });
        await first.drain();
        const row = [...(await loadBoardListingState(first.storePath)).rows.values()][0];
        const b = board(dir2);
        await appendBoardListingRecords(b.storePath, [{ ...boardRowRecord({ ...row, textCut: null, job: stubOf(row) }), runId: 'run-1' }], { now: T0 + 1 });
        assert.equal((await loadBoardListingState(b.storePath)).rows.get(row.key).textCut, undefined);
        const s2 = b.emitter();
        await s2.runStarted({ careerSnapshotId: CAREER });
        await rawUpdate(b, [previewJob, fullJob]);
        const result = await b.step();
        assert.equal(b.calls.evaluate.length, 0, 'solo: no judge call');
        assert.equal(b.calls.score.length, 0);
        assert.equal(result.counts.scored, 0);
        assert.equal((await loadBoardListingState(b.storePath)).rows.get(row.key).mark, row.mark);
        // Coordinator members.
        const run = { careerSnapshotId: CAREER, members: { A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER } } };
        const c0 = board(`${dir}-c0`);
        fs.mkdirSync(`${dir}-c0`, { recursive: true });
        await appendJobListingStreamRecords(c0.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: fullJob, members: { A: {} } },
        ], { now: T0 });
        await runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(c0.storePath), deps: c0.deps });
        assert.equal(c0.calls.evaluate.length, 1);
        const crow = [...(await loadBoardListingState(c0.storePath)).rows.values()][0];
        const c = board(`${dir}-c`);
        fs.mkdirSync(`${dir}-c`, { recursive: true });
        await appendBoardListingRecords(c.storePath, [boardRowRecord({ ...crow, textCut: null, job: stubOf(crow) })], { now: T0 + 1 });
        await appendJobListingStreamRecords(c.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: previewJob, members: { A: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'dice', job: fullJob, members: { A: {} } },
        ], { now: T0 });
        await runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(c.storePath), deps: c.deps });
        assert.equal(c.calls.evaluate.length, 0, 'Coordinator: no judge call');
        assert.equal(c.calls.score.length, 0);
        fs.rmSync(`${dir}-c0`, { recursive: true, force: true });
        fs.rmSync(`${dir}-c`, { recursive: true, force: true });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a Coordinator listing is judged once per member group and scored once per career snapshot',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filteredTitles: [] });
        const calls = { evaluate: [], score: [] };
        // Member B rules out Engineer 2; A accepts everything.
        b.deps.evaluate = async ({ jobs, run }) => {
          calls.evaluate.push({ plan: run.jobPreferences, titles: jobs.map(j => j.title), stamped: jobs.map(j => j.roleScreen?.outcome || null) });
          const accepted = []; const filtered = [];
          jobs.forEach((j, index) => {
            const out = { ...j, roleScreen: j.roleScreen || { outcome: 'match' }, preferenceAssessment: { status: run.jobPreferences === 'b' && j.title === 'Engineer 2' ? 'filtered' : 'accepted', by: run.jobPreferences } };
            (out.preferenceAssessment.status === 'filtered' ? filtered : accepted).push({ index, job: out });
          });
          return { accepted, filtered, wrongRole: [] };
        };
        b.deps.score = async ({ jobs, careerSnapshotId }) => {
          calls.score.push({ titles: jobs.map(j => j.title), careerSnapshotId });
          return jobs.map(j => ({ ...j, matchScore: 70, careerSnapshotId }));
        };
        const run = { careerSnapshotId: CAREER, members: {
          A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER },
          B: { jobPreferences: 'b', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER },
          C: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER },
        } };
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: { roleScreen: { outcome: 'match', via: 'page-title' } }, B: {}, C: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {}, B: {}, C: { drop: 'country' } } },
        ], { now: T0 });
        const stepC = async () => runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(b.storePath), deps: b.deps });
        await stepC();
        // A and C share titles, preferences and career data: one call for both. B is its own group.
        assert.equal(calls.evaluate.length, 2, JSON.stringify(calls.evaluate));
        const aCall = calls.evaluate.find(c => c.plan === 'a');
        assert.deepEqual(aCall.titles, ['Engineer 1', 'Engineer 2']);
        assert.deepEqual(aCall.stamped, ['match', null], "the search's own page screen for a member stands for its group");
        assert.deepEqual(calls.score, [{ titles: ['Engineer 1', 'Engineer 2'], careerSnapshotId: CAREER }],
          'one career snapshot scores each listing once, however many members accepted it');
        const state = await loadBoardListingState(b.storePath);
        const byTitle = Object.fromEntries([...state.rows.values()].map(r => [r.job?.title, r]));
        const one = byTitle['Engineer 1'];
        assert.equal(one.state, 'scored');
        assert.deepEqual(Object.fromEntries(Object.entries(one.verdicts).map(([m, v]) => [m, v.state])), { A: 'scored', B: 'scored', C: 'scored' });
        assert.equal(one.originMemberId, 'A');
        assert.equal(one.scores[CAREER].matchScore, 70);
        const two = byTitle['Engineer 2'];
        assert.deepEqual(Object.fromEntries(Object.entries(two.verdicts).map(([m, v]) => [m, `${v.state}${v.reason ? `:${v.reason}` : ''}`])),
          { A: 'scored', B: 'filtered', C: 'dropped:settings' });
        assert.equal(two.state, 'scored', 'one member matching is enough to show the card');
        assert.deepEqual(boardRowMatchedMembers(two), ['A']);
        assert.equal(two.job.preferenceAssessment.by, 'a', "the card carries its origin member's assessment");
        // The same records again cost nothing.
        const before = calls.evaluate.length;
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {}, C: {} } },
        ], { now: T0 + 1 });
        const again = await stepC();
        assert.equal(again.counts.unchanged, 1);
        assert.equal(calls.evaluate.length, before);
        // A member the listing was never judged for is judged now, and only it.
        run.members.D = { jobPreferences: 'd', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER };
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {}, C: {}, D: {} } },
        ], { now: T0 + 2 });
        await stepC();
        assert.deepEqual(calls.evaluate.slice(before).map(c => c.plan), ['d']);
        const after = (await loadBoardListingState(b.storePath)).rows.get(one.key);
        assert.deepEqual(Object.keys(after.verdicts).sort(), ['A', 'B', 'C', 'D'], 'earlier members keep their verdicts');
        // Compaction keeps every verdict and score.
        const folded = JSON.stringify([...(await loadBoardListingState(b.storePath)).rows.values()].map(row => { const r = { ...row }; delete r.at; return r; }));
        assert.equal(await compactBoardListingStore(b.storePath, { now: T0 + 10, minRecords: 1, ratio: 0 }), true);
        const refolded = JSON.stringify([...(await loadBoardListingState(b.storePath)).rows.values()].map(row => { const r = { ...row }; delete r.at; return r; }));
        assert.equal(refolded, folded);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: members on different career snapshots each get their own score, and the card shows its origin member\'s',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const OTHER = 'd'.repeat(64);
        const scoreCalls = [];
        b.deps.score = async ({ jobs, careerSnapshotId }) => {
          scoreCalls.push(careerSnapshotId);
          return jobs.map(j => ({ ...j, matchScore: careerSnapshotId === CAREER ? 60 : 90, careerSnapshotId }));
        };
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'r', run: { members: {
            A: { jobPreferences: 'x', careerSnapshotId: CAREER }, B: { jobPreferences: 'x', careerSnapshotId: OTHER },
          } } },
          { type: 'listing', runId: 'r', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ], { now: T0 });
        await runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(b.storePath), deps: b.deps });
        assert.deepEqual(scoreCalls.sort(), [CAREER, OTHER].sort());
        const row = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.equal(row.scores[CAREER].matchScore, 60);
        assert.equal(row.scores[OTHER].matchScore, 90);
        assert.equal(row.originMemberId, 'A');
        assert.equal(row.job.matchScore, 60);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a single-search listing keeps its old one-verdict row and behaviour',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'p' });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1)] });
        await b.drain();
        const row = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.equal(row.verdicts, undefined, 'no verdict map is written for a single search');
        assert.equal(row.originMemberId, undefined);
        assert.deepEqual(boardRowMatchedMembers(row), ['search-1']);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },

  {
    name: 'board re-evaluation: only the Coordinator members whose own verdict is picked are judged again',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const plans = [];
        b.deps.evaluate = async ({ jobs, run }) => {
          plans.push(run.jobPreferences);
          return { accepted: jobs.map((j, index) => ({ index, job: { ...j, roleScreen: { outcome: 'match' }, preferenceAssessment: { status: 'accepted' } } })), filtered: [], wrongRole: [] };
        };
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'r', run: { members: {
            A: { jobPreferences: 'a', careerSnapshotId: CAREER }, B: { jobPreferences: 'b' },
          } } },
          { type: 'listing', runId: 'r', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ], { now: T0 });
        await runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(b.storePath), deps: b.deps });
        let row = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.equal(row.verdicts.B.state, 'unscored');
        assert.equal(row.verdicts.B.reason, 'no-career');
        plans.length = 0;
        const result = await runBoardReevaluationStep({
          state: await loadBoardListingState(b.storePath),
          select: r => r.state === 'unscored', careerSnapshotId: CAREER, deps: b.deps,
        });
        assert.equal(result.counts.read, 1);
        assert.deepEqual(plans, ['b'], 'member A, already scored, is not judged again');
        row = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.equal(row.verdicts.A.state, 'scored');
        assert.equal(row.verdicts.B.state, 'scored');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board capacity: live bytes are split by what holds them',
    async run() {
      const sizes = { rshown: 1000, rhidden: 2000, rfilt: 300, rwait: 5, runs: 3, rdrop: 2, rstub: 400, rghost: 7, 'psearch-1': 25, 'uA\nB': 11 };
      const state = {
        liveBytes: 3753,
        lineBytes: new Map(Object.entries(sizes)),
        rows: new Map([
          ['shown', { key: 'shown', state: 'scored', job: { matchScore: 80 } }],
          ['hidden', { key: 'hidden', state: 'scored', job: { matchScore: 50 } }],
          ['filt', { key: 'filt', state: 'filtered', job: { title: 'x' } }],
          ['wait', { key: 'wait', state: 'waiting', job: { title: 'x' } }],
          ['uns', { key: 'uns', state: 'unscored', job: { title: 'x' } }],
          ['drop', { key: 'drop', state: 'dropped', job: null }],
          ['stub', { key: 'stub', state: 'scored', job: { matchScore: 50, bodyTrim: { stub: true, from: { kind: 'board', jobSha: 'a' } } } }],
        ]),
      };
      assert.deepEqual(summarizeBoardLiveBytes(state), {
        total: 3753, shownCards: 1000, hiddenScored: 2000, filtered: 300, waiting: 5, unscored: 3, dropped: 2, stubbedRows: 400, otherRows: 7, nonRow: 36,
      });
    },
  },
  {
    name: 'board capacity: the bug report line names the size, the holders and the last trim',
    async run() {
      const MB = 1048576;
      const now = T0 + 60000;
      const stopped = {
        liveBytes: 7.5 * MB, cap: 8 * MB, stopAt: 6 * MB, stopAtCap: false, full: false, fullSince: null, stopped: true, stoppedSince: T0,
        bytes: { total: 7.5 * MB, shownCards: 3 * MB, hiddenScored: 2 * MB, filtered: 1.5 * MB, waiting: 0, unscored: 0.5 * MB, dropped: 0, stubbedRows: 0.5 * MB, nonRow: 0 },
        lastTrim: { ts: now - 42000, ok: true, trimmed: 12, stubbed: 10, candidates: 15, confirmed: 12, checkpointOutcome: 'checkpointed' },
      };
      assert.equal(boardCapacityReportLine(stopped, { now }),
        '  - Capacity: holds 7.5 MB of the 8.0 MB cap (stops reading new listings at 6.0 MB) · not full · ⚠️ new listings waiting in the job stream since 2026-11-23T12:00:00.000Z'
        + ' · held by: shown cards 3.0 MB, hidden scored 2.0 MB, filtered 1.5 MB, waiting for a description 0.0 MB, unscored 0.5 MB, deleted/dropped 0.0 MB, stubs 0.5 MB, other ? MB'
        + ' · last text trim 42s ago: freed text of 12 listing(s) (10 as stubs; 15 checked, 12 confirmed in BigQuery)');
      const roomy = {
        liveBytes: 1 * MB, cap: 8 * MB, stopAt: 6 * MB, stopAtCap: false, full: false, fullSince: null, stopped: false, stoppedSince: null,
        bytes: { total: 1 * MB, shownCards: 0.5 * MB, hiddenScored: 0.5 * MB, filtered: 0, waiting: 0, unscored: 0, dropped: 0, stubbedRows: 0, otherRows: 0, nonRow: 0 },
        lastTrim: null,
      };
      assert.equal(boardCapacityReportLine(roomy, { now }),
        '  - Capacity: holds 1.0 MB of the 8.0 MB cap (stops reading new listings at 6.0 MB) · not full · reading new listings'
        + ' · held by: shown cards 0.5 MB, hidden scored 0.5 MB, filtered 0.0 MB, waiting for a description 0.0 MB, unscored 0.0 MB, deleted/dropped 0.0 MB, stubs 0.0 MB, other 0.0 MB'
        + ' · no text trim in this process');
      assert.equal(boardCapacityReportLine({ ...roomy, full: true, fullSince: T0, lastTrim: { ts: now - 5000, ok: false, trimmed: null } }, { now }),
        '  - Capacity: holds 1.0 MB of the 8.0 MB cap (stops reading new listings at 6.0 MB) · full since 2026-11-23T12:00:00.000Z · reading new listings'
        + ' · held by: shown cards 0.5 MB, hidden scored 0.5 MB, filtered 0.0 MB, waiting for a description 0.0 MB, unscored 0.0 MB, deleted/dropped 0.0 MB, stubs 0.0 MB, other 0.0 MB'
        + ' · last text trim 5s ago: failed');
      const roomyHead = '  - Capacity: holds 1.0 MB of the 8.0 MB cap (stops reading new listings at 6.0 MB) · not full · reading new listings'
        + ' · held by: shown cards 0.5 MB, hidden scored 0.5 MB, filtered 0.0 MB, waiting for a description 0.0 MB, unscored 0.0 MB, deleted/dropped 0.0 MB, stubs 0.0 MB, other 0.0 MB';
      const trimBase = { ts: now - 821000, ok: true, trimmed: 0, stubbed: 0, candidates: 0, confirmed: 0 };
      const trimText = ' · last text trim 821s ago: freed text of 0 listing(s) (0 as stubs; 0 checked, 0 confirmed in BigQuery)';
      // A receipt without `slim` renders as before.
      assert.equal(boardCapacityReportLine({ ...roomy, lastTrim: trimBase }, { now }), roomyHead + trimText);
      // The file on disk beside what it holds (report 2026-12-09: 420 MB on disk for 129 MB held), and how old the measure is.
      assert.equal(boardCapacityReportLine({ ...roomy, at: now - 5000, file: { bytes: 2.5 * MB, lines: 900, needed: 400 } }, { now }),
        `${roomyHead} · no text trim in this process · file on disk 2.5 MB in 900 line(s) for 400 kept`);
      assert.equal(boardCapacityReportLine({ ...roomy, at: now - 300000, file: { bytes: 3.2 * MB, lines: 9000, needed: 400 } }, { now }),
        `${roomyHead} · no text trim in this process · file on disk 3.2 MB in 9000 line(s) for 400 kept ⚠️ over three times what it holds · measured 300s ago`);
      assert.equal(boardCapacityReportLine({ ...roomy, file: { bytes: null } }, { now }), `${roomyHead} · no text trim in this process`);
      const slimCounts = { skipped: null, eligible: 13000, requested: 500, fetched: 480, missing: 20, notMatching: 3, nothingToSlim: 4, changed: 2, slimmed: 471, remaining: 12500, failure: null };
      assert.equal(boardCapacityReportLine({ ...roomy, lastTrim: { ...trimBase, slim: slimCounts } }, { now }),
        `${roomyHead}${trimText}; stub slimming: 13000 eligible, 480 fetched, 471 slimmed, 12500 still to slim (missing 20, not matching 3, nothing to slim 4, changed 2)`);
      assert.equal(boardCapacityReportLine({ ...roomy, lastTrim: { ...trimBase, slim: { ...slimCounts, failure: 'slim: offline' } } }, { now }),
        `${roomyHead}${trimText}; stub slimming: 13000 eligible, 480 fetched, 471 slimmed, 12500 still to slim (missing 20, not matching 3, nothing to slim 4, changed 2), failed: slim: offline`);
      assert.equal(boardCapacityReportLine({ ...roomy, lastTrim: { ...trimBase, slim: { ...slimCounts, skipped: 'not-ready' } } }, { now }),
        `${roomyHead}${trimText}; stub slimming skipped (not-ready)`);
      // Through the telemetry projection the report reads (it once dropped `slim`, so a full Board never said why it stayed full).
      const excluded = { inTrimSet: 900, override: 0, protectedCard: 2, locationSibling: 8, otherPlan: 890 };
      const projected = boardIntakeCapacity({ ...roomy, lastTrim: { ...trimBase, excluded, slim: { ...slimCounts, failure: 'slim: /private/path offline' } } });
      assert.equal(boardCapacityReportLine(projected, { now }),
        `${roomyHead}${trimText}; of 900 hidden row(s) that could become stubs, kept whole: card 2, location sibling 8, re-judge by another plan 890, preference override 0`
        + '; stub slimming: 13000 eligible, 480 fetched, 471 slimmed, 12500 still to slim (missing 20, not matching 3, nothing to slim 4, changed 2), a fetch failed');
      assert.equal(boardCapacityReportLine(boardIntakeCapacity({ ...roomy, lastTrim: { ...trimBase, skipped: 'not-ready', slim: { skipped: 'not-ready' } } }), { now }),
        `${roomyHead} · last text trim 821s ago: skipped (BigQuery not ready); stub slimming skipped (not-ready)`);
      assert.equal(boardCapacityReportLine(null, { now }), null);
      assert.equal(boardCapacityReportLine({ cap: 1 }, { now }), null);
    },
  },
  {
    name: 'board intake: each long step marks its start and its answer, and gives back exactly what the step gave',
    async run() {
      const marks = [];
      const failure = new Error('scorer down');
      const deps = markedSteps({
        save: async records => records.length,
        filterLanguage: jobs => jobs.slice(1),
        evaluate: async () => { throw failure; },
        score: () => { throw failure; },
        hasDescription: () => true,
        recordJudged: null,
      }, label => marks.push(label));
      assert.equal(await deps.save([1, 2, 3]), 3);
      assert.deepEqual(deps.filterLanguage(['a', 'b']), ['b'], 'a step that answers at once is not turned into a promise');
      await assert.rejects(deps.evaluate({}), failure);
      assert.throws(() => deps.score({}), failure);
      assert.equal(deps.hasDescription({}), true, 'a quick check is left unmarked');
      assert.equal(deps.recordJudged, null, 'a missing step stays missing');
      assert.deepEqual(marks, [
        'intake:save', 'intake:save:done', 'intake:language', 'intake:language:done',
        'intake:evaluate', 'intake:evaluate:done', 'intake:score', 'intake:score:done',
      ]);
    },
  },  {
    name: 'board intake: a step counts the strict preferences that filtered listings, withdrawals, and shown cards judged again',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filteredTitles: ['Engineer 2', 'Engineer 3', 'Engineer 4'] });
        // Ids and categories only: the criterion wording is never counted or printed.
        const rulesFor = { 'Engineer 2': ['strict-3'], 'Engineer 3': ['strict-3', 'strict-7'], 'Engineer 4': [] };
        const evaluate = b.deps.evaluate;
        b.deps.evaluate = async (args) => {
          const out = await evaluate(args);
          for (const item of out.filtered) {
            item.job.preferenceAssessment.matches = [
              ...(rulesFor[item.job.title] || []).map(id => ({ preferenceId: id, category: id === 'strict-3' ? 'role' : 'company', strict: true, outcome: 'conflicts', criterion: 'secret wording' })),
              { preferenceId: 'soft-1', category: 'role', strict: false, outcome: 'conflicts' },
              { preferenceId: 'strict-9', category: 'role', strict: true, outcome: 'confirmed' },
            ];
          }
          return out;
        };
        const search = b.emitter();
        await search.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'product roles' });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2), job(3), job(4)] });
        const first = await b.drain();
        assert.deepEqual(first.insights.filteredByRule, { 'strict-3': { category: 'role', count: 2 }, 'strict-7': { category: 'company', count: 1 } });
        assert.equal(first.insights.filteredNoRule, 1);
        assert.equal(first.insights.shownRejudged, 0);
        // Engineer 1 is a card the Board put on screen; then its listing changes and is now ruled out.
        const state = await loadBoardListingState(b.storePath);
        const shown = [...state.rows.values()].find(row => row.job?.title === 'Engineer 1');
        await appendBoardListingRecords(b.storePath, [{ ...shown, t: 'row', boardCommittedAt: T0 + 5 }], { now: T0 + 5 });
        rulesFor['Engineer 1'] = ['strict-3'];
        b.deps.evaluate = async (args) => {
          const out = await evaluate(args);
          // Now filtered: move Engineer 1 from accepted to filtered.
          const moved = out.accepted.filter(item => item.job.title === 'Engineer 1');
          out.accepted = out.accepted.filter(item => item.job.title !== 'Engineer 1');
          for (const item of moved) out.filtered.push({ index: item.index, job: { ...item.job, preferenceAssessment: { status: 'filtered', matches: [{ preferenceId: 'strict-3', category: 'role', strict: true, outcome: 'conflicts' }] } } });
          return out;
        };
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [job(1, { snippet: `${LONG} Now on site.` })] });
        const second = await b.drain();
        assert.deepEqual({ shown: second.insights.shownRejudged, lost: second.insights.shownRejudgedLost }, { shown: 1, lost: 1 });
        assert.deepEqual(second.insights.filteredByRule, { 'strict-3': { category: 'role', count: 1 } });
        // The running total keeps the largest counts.
        assert.deepEqual(addFilteredRules(first.insights.filteredByRule, second.insights.filteredByRule),
          { 'strict-3': { category: 'role', count: 3 }, 'strict-7': { category: 'company', count: 1 } });
        // A worded id (AI-chosen, may spell out the rule) becomes an opaque digest; an unknown category becomes 'other'.
        const worded = boardFailedStrictPreferences({ preferenceAssessment: { matches: [
          { preferenceId: 'no_defense_companies', category: 'company', strict: true, outcome: 'conflicts' },
          { preferenceId: 'strict-12', category: 'secret wording', strict: true, outcome: 'conflicts' },
        ] } });
        assert.match(worded[0].id, /^rule-[a-f0-9]{8}$/u);
        assert.equal(worded[0].category, 'company');
        assert.deepEqual(worded[1], { id: 'strict-12', category: 'other' });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: what is left to read is measured from the stream position with a stat, never a read',
    async run() {
      const dir = tempDir();
      try {
        const root = path.join(dir, 'streams');
        const DAY = 24 * 60 * 60 * 1000;
        let now = T0;
        const search = createListingStreamEmitter({ root, streamId: 'search-1', runId: 'run-1', location: 'United States', now: () => now });
        await search.runStarted({ careerSnapshotId: CAREER, jobPreferences: 'x' });
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [job(1), job(2)] });
        now = T0 + DAY;
        await search.page({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: [job(3)] });
        const dirOf = fs.readdirSync(root).map(name => path.join(root, name)).find(item => fs.statSync(item).isDirectory());
        const sizes = fs.readdirSync(dirOf).filter(name => name.endsWith('.jsonl')).sort().map(name => fs.statSync(path.join(dirOf, name)).size);
        const start = await measureJobListingStreamBacklog(root, 'search-1', null);
        assert.deepEqual(start, { currentDay: '2026-11-23', unreadBytes: sizes[0], laterDays: 1, laterDaysBytes: sizes[1] });
        const partway = await measureJobListingStreamBacklog(root, 'search-1', { day: '2026-11-23', offset: 100 });
        assert.equal(partway.unreadBytes, sizes[0] - 100);
        const read = await readJobListingStream(root, 'search-1', null, { limit: 1000 });
        assert.deepEqual(await measureJobListingStreamBacklog(root, 'search-1', read.position), { currentDay: '2026-11-24', unreadBytes: 0, laterDays: 0, laterDaysBytes: 0 });
        assert.equal(await measureJobListingStreamBacklog(root, 'never-written', null).then(value => value?.unreadBytes ?? 0), 0);
        // Summed over streams; a current day file not on this computer is "not measured", never fetched.
        const summed = await measureBoardStreamBacklog(['a', 'b'], () => null, async id => (id === 'a' ? { unreadBytes: 1000, laterDays: 2, laterDaysBytes: 5000 } : { unreadBytes: 300, laterDays: 0, laterDaysBytes: 0 }));
        assert.deepEqual({ ...summed, at: 0 }, { at: 0, streams: 2, unreadBytes: 1300, notMeasured: 0, laterDays: 2, laterDaysBytes: 5000 });
        const remote = await measureBoardStreamBacklog(['a', 'b'], () => null, async id => (id === 'a' ? { unreadBytes: null, laterDays: 1, laterDaysBytes: null } : { unreadBytes: 300, laterDays: 0, laterDaysBytes: 0 }));
        assert.deepEqual({ unread: remote.unreadBytes, notMeasured: remote.notMeasured, laterDaysBytes: remote.laterDaysBytes }, { unread: null, notMeasured: 1, laterDaysBytes: null });
        // Bytes a step moved past: same day only.
        const before = new Map([['a', { day: '2026-11-23', offset: 100 }], ['b', { day: '2026-11-23', offset: 0 }]]);
        assert.equal(boardStepStreamBytes(before, { a: { position: { day: '2026-11-23', offset: 600 } }, b: { position: { day: '2026-11-23', offset: 0 } } }), 500);
        assert.equal(boardStepStreamBytes(before, { a: { position: { day: '2026-11-24', offset: 10 } } }), null);
        // The history keeps the last 20 steps that judged listings.
        let history = [];
        for (let i = 0; i < 25; i += 1) history = boardIntakeHistoryWith(history, { ts: i, judged: i % 2, durationMs: 1 });
        assert.equal(history.length, 12);
        for (let i = 0; i < 25; i += 1) history = boardIntakeHistoryWith(history, { ts: 100 + i, judged: 1, durationMs: 1 });
        assert.equal(history.length, 20);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake report: a paused step prints the last finished step\'s backlog with its age, what is left, the read rate and an estimate; rule ids only',
    run() {
      const MB = 1048576;
      const now = T0 + 4 * 3600000;
      // Four hours at about 1,450 listings an hour, 2,000 bytes of stream per listing judged.
      const history = Array.from({ length: 20 }, (_, i) => ({ ts: T0 + (i + 1) * 720000, judged: 290, durationMs: 700000, bytes: 580000 }));
      const rate = boardIntakeReadRate(history);
      assert.equal(Math.round(rate.perHour), 1452);
      assert.equal(rate.bytesPerListing, 2000);
      const intake = {
        running: false, stopped: true, caughtUp: null, newestStatusAt: null,
        lastFinished: { at: now - 300000, caughtUp: false, newestStatusAt: T0 },
        backlog: { at: now - 300000, streams: 2, unreadBytes: 4 * MB, notMeasured: 0, laterDays: 1, laterDaysBytes: 2 * MB },
        history,
      };
      assert.equal(boardIntakeBacklogTerm(intake, { now }),
        'last finished step 5 min ago: ⚠️ more saved listings still to read · newest search status 2026-11-23T12:00:00.000Z'
        + ' · left to read: 4.0 MB unread in the current day file(s), 1 later day(s) not started (2.0 MB), measured 5 min ago'
        + ' · read rate 1452 listing(s)/hour over the last 20 step(s) (4.0 h)'
        + ' · about 3146 listing(s) left, about 2.2 h to catch up (estimate; new listings keep arriving)');
      // A day file not on this computer: not measured, and no estimate.
      assert.equal(boardIntakeBacklogTerm({ ...intake, caughtUp: true, newestStatusAt: T0, backlog: { ...intake.backlog, at: now, unreadBytes: null, notMeasured: 1, laterDays: 0, laterDaysBytes: 0 } }, { now }),
        'caught up with the saved listings · newest search status 2026-11-23T12:00:00.000Z · left to read: unread bytes not measured (1 current day file(s) not on this computer), 0 later day(s) not started'
        + ' · read rate 1452 listing(s)/hour over the last 20 step(s) (4.0 h)');
      // An older record with none of it.
      assert.equal(boardIntakeBacklogTerm({ caughtUp: null }, { now }), 'backlog not recorded · newest search status not recorded');
      // Through the telemetry projection: ids that are not plain ids (criterion text) are dropped.
      const projected = boardIntakeProgress({
        ...intake, filteredByRule: { 'strict-3': { category: 'role', count: 4 } },
        filteredByRuleTotal: { 'strict-3': { category: 'role', count: 812 }, 'strict-11': { category: 'company', count: 40 }, 'no remote work please': { category: 'role', count: 9 }, no_defense_companies: { category: 'company', count: 8 } },
      });
      assert.deepEqual(Object.keys(projected.filteredByRuleTotal), ['strict-3', 'strict-11']);
      assert.deepEqual(projected.lastFinished, { at: now - 300000, newestStatusAt: T0, caughtUp: false });
      assert.deepEqual(boardIntakeExtraTerms({ withdrawn: 3, shownRejudged: 5, shownRejudgedLost: 2, filteredNoRule: 1, ...projected }), [
        'withdrawn 3', '5 shown card(s) re-judged (2 now below 70 or filtered)',
        'filtered by rule (this process): strict-3 (role) 812, strict-11 (company) 40', 'filtered by rule (this step): strict-3 (role) 4',
        '1 filtered with no failing strict preference named',
      ]);
      assert.deepEqual(boardIntakeExtraTerms({}), [], 'older records print none of these terms');
    },
  },
  {
    name: 'board intake: a step that stops carries the last finished step\'s backlog answer; expired hidden keys are an info line, not a warning',
    async run() {
      const dir = tempDir();
      const lines = { info: [], warn: [] };
      const { info, warn } = logger;
      logger.info = (line, ...rest) => { lines.info.push(String(line)); return info.call(logger, line, ...rest); };
      logger.warn = (line, ...rest) => { lines.warn.push(String(line)); return warn.call(logger, line, ...rest); };
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        const row = (n, state, extra = {}) => ({ t: 'row', key: `k${n}`, streamId: 'search-1', runId: 'r1', state, mark: boardListingMark(job(n)), ...(state === 'dropped' ? {} : { job: { ...job(n), matchScore: 40, careerSnapshotId: CAREER } }), ...extra });
        await appendBoardListingRecords(storePath, [row(1, 'scored'), row(2, 'dropped', { reason: 'expired' }), row(3, 'dropped', { reason: 'expired' }), row(4, 'dropped', { reason: 'withdrawn' }), row(5, 'filtered')], { now: T0 });
        const handlers = new Map();
        let failLimits = false;
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null,
          boardBodySources: () => null, boardUnshownMaxAgeMs: null,
          boardLiveLimits: () => { if (failLimits) throw new Error('stopped'); return { cap: 1e9, stopAt: 1e9, ceiling: 1e9 }; } });
        const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });
        const done = await call('board-intake-step', { streamIds: [] });
        assert.equal(done.success, true);
        const finished = getScopedJobsTelemetry().boardIntake;
        assert.equal(finished.lastFinished.caughtUp, true);
        failLimits = true;
        await assert.rejects(call('board-intake-step', { streamIds: [] }));
        const stopped = getScopedJobsTelemetry().boardIntake;
        assert.equal(stopped.running, true);
        assert.equal(stopped.caughtUp, undefined);
        assert.deepEqual(stopped.lastFinished, finished.lastFinished, 'the last finished step\'s answer, with its time');
        assert.match(boardIntakeBacklogTerm(boardIntakeProgress(stopped)), /^last finished step \d+s ago: caught up with the saved listings/u);
        failLimits = false;

        // A step that only reads a withdrawal is not idle: its log line counts it, and what is left is measured.
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [{ type: 'withdraw', key: 'k1', runId: 'r1', sourceId: 'indeed' }], { now: T0 + 10 });
        lines.info.length = 0;
        const withdrew = await call('board-intake-step', { streamIds: ['search-1'] });
        assert.equal(withdrew.counts.withdrawn, 1);
        assert.ok(lines.info.some(line => /step judged 0 listing\(s\) in \d+ms: .*, 1 withdrawn; caught up/u.test(line)), lines.info.join('\n'));
        const after = getScopedJobsTelemetry().boardIntake;
        assert.equal(after.withdrawn, 1);
        assert.deepEqual({ streams: after.backlog.streams, unreadBytes: after.backlog.unreadBytes, laterDays: after.backlog.laterDays }, { streams: 1, unreadBytes: 0, laterDays: 0 });
        assert.equal(after.history.length, finished.history.length, 'a step that judged nothing adds nothing to the read rate');

        // Hidden keys the 14-day expiry dropped since the Board built its list: an info line. The rest stay a warning, with why.
        assert.deepEqual([undefined, { state: 'dropped', reason: 'expired' }, { state: 'dropped', reason: 'withdrawn' }, { state: 'dropped', reason: 'seen' }, { state: 'filtered' }, { state: 'unscored' }].map(classifyRefusedBoardRow),
          ['missing', 'expired', 'withdrawn', 'dropped', 'filtered', 'rejudged']);
        lines.info.length = 0; lines.warn.length = 0;
        const expiredOnly = await call('record-board-shown-listings', { hiddenKeys: ['k2', 'k3'] });
        assert.equal(expiredOnly.refused, 2);
        assert.ok(lines.info.some(line => line.includes('2 hidden listing(s) expired (14 days) since the Board\'s list was built')), lines.info.join('\n'));
        assert.equal(lines.warn.filter(line => line.includes('not marked seen')).length, 0, 'no warning for expired listings');
        lines.info.length = 0; lines.warn.length = 0;
        await call('record-board-shown-listings', { hiddenKeys: ['k2', 'k4', 'k5', 'k9'] });
        const warned = lines.warn.find(line => line.includes('not marked seen'));
        assert.ok(warned, lines.warn.join('\n'));
        assert.match(warned, /2 listing\(s\) were not in this Board's record as scored and were not marked seen: 0 shown \(none\), 2 kept below 70 \(1 withdrawn, 1 missing\)/u);
        assert.ok(lines.info.some(line => line.includes('1 hidden listing(s) were filtered since the Board\'s list was built')), lines.info.join('\n'));
        assert.ok(lines.info.some(line => line.includes('1 hidden listing(s) expired (14 days)')));
        // Rows dropped for another reason: the warning names the stored reason codes with counts.
        await appendBoardListingRecords(storePath, [row(6, 'dropped', { reason: 'role' }), row(7, 'dropped', { reason: 'role' }), row(8, 'dropped', { reason: 'seen' }), row(10, 'dropped')], { now: T0 });
        lines.info.length = 0; lines.warn.length = 0;
        await call('record-board-shown-listings', { shown: [{ key: 'k8' }], hiddenKeys: ['k6', 'k7', 'k10'] });
        const droppedWarn = lines.warn.find(line => line.includes('not marked seen'));
        assert.ok(droppedWarn, lines.warn.join('\n'));
        assert.ok(droppedWarn.endsWith('were not marked seen: 1 shown (1 dropped for another reason: seen 1), 3 kept below 70 (3 dropped for another reason: role 2, unrecorded 1)'), droppedWarn);
      } finally {
        logger.info = info; logger.warn = warn;
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board intake handlers: two steps for one Board at once run one after the other, so each listing is read once and the step history keeps both',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [
          { type: 'status', code: 'run-started', runId: 'r1', run: {} },
          ...[1, 2, 3, 4, 5].map(n => ({ type: 'listing', runId: 'r1', sourceId: 'indeed', job: job(n) })),
        ], { now: T0 });
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null,
          boardBodySources: () => null, boardUnshownMaxAgeMs: null, boardLiveLimits: () => ({ cap: 1e9, stopAt: 1e9, ceiling: 1e9 }) });
        const step = (signal = undefined) => handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: ['search-1'] }, signal);
        const historyBefore = getScopedJobsTelemetry().boardIntake?.history?.length || 0;
        // The Board's intake effect ran again while its first step was still going (a career-override approval).
        const [first, second] = await Promise.all([step(), step()]);
        assert.equal(first.success, true);
        assert.equal(second.success, true);
        assert.equal(first.counts.read, 5, 'the first step reads the stream');
        assert.equal(second.counts.read, 0, 'the second starts from the position the first saved: nothing is judged twice');
        assert.equal(first.streams['search-1'].position.offset, second.streams['search-1'].position.offset);
        assert.equal(getScopedJobsTelemetry().boardIntake.history.length, historyBefore + 1, 'the step that judged listings stays in the history');

        // A step queued behind one whose Board has gone away does not start.
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [{ type: 'listing', runId: 'r1', sourceId: 'indeed', job: job(6) }], { now: T0 + 10 });
        const ac = new AbortController();
        const running = step();
        const waiting = step(ac.signal);
        ac.abort(Object.assign(new Error('Node deleted'), { name: 'AbortError' }));
        await assert.rejects(waiting, /Node deleted/u);
        assert.equal((await running).counts.read, 1);
        assert.equal((await loadBoardListingState(storePath)).rows.size, 6);
      } finally {
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board intake screen: a screened listing gets neither the preference check nor scoring, is stored hidden, and keeps its mark on reload and compaction',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { screenedTitles: ['Engineer 2'] });
        const emitter = b.emitter();
        await emitter.runStarted({ careerSnapshotId: CAREER });
        await emitter.page({ sourceId: 'indeed', jobs: [job(1), job(2)] });
        const result = await b.drain();
        assert.deepEqual(b.calls.preference, ['Engineer 1']);
        assert.deepEqual(b.calls.score.map(call => call.titles), [['Engineer 1']]);
        assert.equal(result.counts.screened, 1);
        assert.equal(result.counts.scored, 1);
        assert.equal(result.counts.filtered, 0);
        const marker = async () => {
          const row = [...(await loadBoardListingState(b.storePath)).rows.values()].find(r => r.job.title === 'Engineer 2');
          return [row.state, row.job.screenOnly, row.job.matchScore, row.job.preferenceAssessment];
        };
        assert.deepEqual(await marker(), ['scored', true, 20, undefined]);
        await compactBoardListingStore(b.storePath, { now: T0 + 50, minRecords: 1, ratio: 0 });
        __dropBoardListingStateForTests(b.storePath);
        assert.deepEqual(await marker(), ['scored', true, 20, undefined]);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake screen: hidden rows judged again are screened; cards and kept scores are not; no career data, no screen',
    async run() {
      const dir = tempDir();
      try {
        const screened = [];
        const b = board(dir, { screenedTitles: screened });
        const inner = b.deps.score;
        b.deps.score = async args => (await inner(args)).map(row => (row.title === 'Engineer 2' ? { ...row, matchScore: 55 } : row));
        const emitter = b.emitter();
        await emitter.runStarted({ careerSnapshotId: CAREER });
        await emitter.page({ sourceId: 'indeed', jobs: [job(1), job(2)] });
        await b.drain();
        screened.push('Engineer 1', 'Engineer 2');
        // Changed text: the card (80) is not screened, the hidden scored row (55) is.
        await emitter.page({ sourceId: 'indeed', jobs: [job(1, { snippet: `${LONG} Changed.` }), job(2, { snippet: `${LONG} Changed.` })] });
        await b.drain();
        assert.deepEqual(b.calls.screen.at(-1).titles, ['Engineer 2']);
        assert.deepEqual(b.calls.preference.slice(2), ['Engineer 1']);
        const state = await loadBoardListingState(b.storePath);
        assert.deepEqual([...state.rows.values()].map(r => [r.job.title, r.job.screenOnly || false]), [['Engineer 1', false], ['Engineer 2', true]]);
        // A career change: the former card's score keeps it unscreened, the screened row is screened again.
        const before = b.calls.screen.length;
        await runBoardReevaluationStep({ state, select: () => true, careerSnapshotId: 'd'.repeat(64), keepScores: false, deps: b.deps });
        assert.deepEqual(b.calls.screen.slice(before), [{ titles: ['Engineer 2'], careerSnapshotId: 'd'.repeat(64) }]);
        // Kept score on the same career: never screened.
        const kept = b.calls.screen.length;
        await runBoardReevaluationStep({ state: await loadBoardListingState(b.storePath), select: row => row.job.title === 'Engineer 1', keepScores: true, deps: b.deps });
        assert.equal(b.calls.screen.length, kept);

        const bare = board(tempDir(), { screenedTitles: ['Engineer 1'] });
        await bare.emitter().page({ sourceId: 'indeed', jobs: [job(1)] });
        await bare.drain();
        assert.equal(bare.calls.screen.length, 0);
        assert.deepEqual(bare.calls.preference, ['Engineer 1']);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake screen: a hidden row already in seen history is judged again after it was screened, not dropped as seen',
    async run() {
      const dir = tempDir();
      try {
        const seen = [];
        const screened = [];
        const b = board(dir, { seen, screenedTitles: screened });
        const scores = [55, 90];
        b.deps.score = async ({ jobs, careerSnapshotId }) => jobs.map(j => ({ ...j, matchScore: scores.shift(), careerSnapshotId }));
        const emitter = b.emitter();
        await emitter.runStarted({ careerSnapshotId: CAREER });
        const send = async (extra) => { await emitter.page({ sourceId: 'indeed', jobs: [job(1, extra)] }); await b.drain(); };
        await send({});
        seen.push('Engineer 1'); // its hidden key was recorded
        screened.push('Engineer 1');
        await send({ snippet: `${LONG} Cut.` });
        screened.length = 0;
        await send({ snippet: `${LONG} Improved.` });
        const row = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.deepEqual([row.state, row.reason, row.job.matchScore], ['scored', null, 90]);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake screen: a former card saved without a score (failed re-score, or ruled out) is still never screened, also after compaction',
    async run() {
      const dir = tempDir();
      try {
        const screened = [];
        const failing = [];
        const ruledOut = [];
        const b = board(dir, { screenedTitles: screened, failScoreTitles: failing, filteredTitles: ruledOut });
        const emitter = b.emitter();
        await emitter.runStarted({ careerSnapshotId: CAREER });
        const send = async (text) => { await emitter.page({ sourceId: 'indeed', jobs: [1, 2].map(n => job(n, { snippet: `${LONG}${text}` })) }); await b.drain(); };
        await send('');
        screened.push('Engineer 1', 'Engineer 2');
        failing.push('Engineer 1');
        ruledOut.push('Engineer 2');
        await send(' Changed.');
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'unscored:scoring-failed', 'Engineer 2': 'filtered' });
        const liveBytes = (await loadBoardListingState(b.storePath)).liveBytes;
        await compactBoardListingStore(b.storePath, { now: T0 + 50, minRecords: 1, ratio: 0 });
        __dropBoardListingStateForTests(b.storePath);
        const reloaded = await loadBoardListingState(b.storePath);
        assert.deepEqual([...reloaded.rows.values()].map(r => r.formerCard), [true, true]);
        assert.equal(reloaded.liveBytes, liveBytes);
        failing.length = 0;
        ruledOut.length = 0;
        await runBoardReevaluationStep({ state: reloaded, select: row => row.state === 'unscored', deps: b.deps });
        await send(' Changed again.');
        assert.equal(b.calls.screen.length, 1, 'only the first look, before either was a card');
        assert.deepEqual(await b.rows(), { 'Engineer 1': 'scored', 'Engineer 2': 'scored' });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: "board intake screen: a screened row's shown stamp does not follow its next judgement",
    async run() {
      const dir = tempDir();
      try {
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        const row = extra => ({ t: 'row', key: 'k', streamId: 'coord-1', runId: 'r', state: 'scored', mark: 'm', job: { title: 'T', matchScore: 20, ...extra } });
        await appendBoardListingRecords(storePath, [{ ...row({ screenOnly: true }), boardCommittedAt: T0 }], { now: T0 });
        await appendBoardListingRecords(storePath, [row({ screenOnly: true })], { now: T0 + 1 });
        assert.equal((await loadBoardListingState(storePath)).rows.get('k').boardCommittedAt, T0);
        await appendBoardListingRecords(storePath, [row({ matchScore: 55 })], { now: T0 + 2 });
        assert.equal((await loadBoardListingState(storePath)).rows.get('k').boardCommittedAt, undefined);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: "board intake screen: withdrawing a screened row drops its shown stamp, a real card's stamp stays",
    run: () => {
      const row = job => ({ key: 'k', streamId: 'coord-1', runId: 'r', state: 'scored', mark: 'm', job, boardCommittedAt: T0 });
      const screened = applyWithdraw({ row: row({ title: 'T', matchScore: 20, screenOnly: true }), streamId: 'coord-1' });
      assert.equal(screened.record.boardCommittedAt, undefined);
      assert.equal(screened.working.boardCommittedAt, undefined);
      assert.equal(applyWithdraw({ row: row({ title: 'T', matchScore: 80 }), streamId: 'coord-1' }).record.boardCommittedAt, T0);
    },
  },
  {
    name: 'board intake screen: Coordinator members that differ only in preferences share one screen, and a screen verdict is no match, tab or origin',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { screenedTitles: ['Engineer 2'] });
        const member = prefs => ({ jobPreferences: prefs, jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER });
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run: { careerSnapshotId: CAREER, members: { A: member('a'), B: member('b') } } },
          ...[1, 2].map(n => ({ type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(n), members: { A: {}, B: {} } })),
        ], { now: T0 });
        const saves = [];
        const innerSave = b.deps.save;
        b.deps.save = async (records) => { saves.push(records.filter(r => r.t === 'row').map(r => r.job?.title)); return innerSave(records); };
        const result = await b.drain({ streamIds: ['coord-1'] });
        assert.deepEqual(b.calls.screen, [{ titles: ['Engineer 1', 'Engineer 2'], careerSnapshotId: CAREER }]);
        assert.deepEqual(b.calls.preference, ['Engineer 1', 'Engineer 1'], 'once per member group, never the screened one');
        assert.deepEqual(b.calls.score.map(call => call.titles), [['Engineer 1']]);
        assert.deepEqual(saves.find(rows => rows.length > 0), ['Engineer 2'], 'the screened row is saved before scoring');
        assert.equal(result.counts.screened, 1);
        const row = [...(await loadBoardListingState(b.storePath)).rows.values()].find(r => r.job.title === 'Engineer 2');
        __dropBoardListingStateForTests(b.storePath);
        const reloaded = (await loadBoardListingState(b.storePath)).rows.get(row.key);
        assert.deepEqual(Object.values(reloaded.verdicts).map(v => [v.state, v.screenOnly, v.preferenceAssessment]), [['scored', true, undefined], ['scored', true, undefined]]);
        assert.equal(reloaded.scores[CAREER].screenOnly, true);
        assert.equal(reloaded.job.screenOnly, true);
        assert.deepEqual(boardRowMatchedMembers(reloaded), []);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake screen: a member with a real verdict is the origin over a screened one, and a screen never keeps a member checked again',
    async run() {
      const dir = tempDir();
      try {
        const OTHER = 'd'.repeat(64);
        const b = board(dir);
        const screen = b.deps.screen;
        b.deps.screen = async args => (await screen(args)).map((row, at) => (args.careerSnapshotId === CAREER
          ? { ...args.jobs[at], matchScore: 20, screenOnly: true, careerSnapshotId: CAREER } : row));
        const member = career => ({ jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: career });
        const listing = (n, members) => ({ type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(n), members });
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'run-c', run: { members: { A: member(CAREER), B: member(OTHER) } } },
          listing(1, { A: {}, B: {} }),
        ], { now: T0 });
        await b.drain({ streamIds: ['coord-1'] });
        const row = [...(await loadBoardListingState(b.storePath)).rows.values()][0];
        assert.equal(row.originMemberId, 'B');
        assert.equal(row.job.screenOnly, undefined);
        assert.equal(row.job.matchScore, 80);
        assert.deepEqual(boardRowMatchedMembers(row), ['B']);
        // A has not seen the next one, B has: B is checked again only if A keeps it, and a screen keeps nothing.
        b.deps.loadMemberSeen = async () => (_job, members, options) => (options?.judgedKinds ? members.map(m => m.memberId) : members.filter(m => m.memberId === 'A').map(m => m.memberId));
        await appendJobListingStreamRecords(b.streamRoot, 'coord-1', [listing(2, { A: {}, B: {} })], { now: T0 + 10 });
        await b.drain({ streamIds: ['coord-1'] });
        const second = [...(await loadBoardListingState(b.storePath)).rows.values()].find(r => r.key !== row.key);
        assert.deepEqual(Object.values(second.verdicts).map(v => [v.state, v.reason || null]).sort(), [['dropped', 'seen'], ['scored', null]]);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake screen handlers: the real screen runs before the preference check; a screened row is only a hidden key and is not marked seen',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        // Same title and company: were the screened one a scored sibling, its location would reach the card.
        const shown = job(1, { title: 'Screen Kept', location: 'Austin, TX' });
        const rejected = job(2, { title: 'Screen Kept', location: 'Boston, MA' });
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [
          { type: 'status', code: 'run-started', runId: 'r1', run: { careerSnapshotId: CAREER } },
          ...[shown, rejected].map(j => ({ type: 'listing', runId: 'r1', sourceId: 'indeed', job: j })),
        ], { now: T0 });
        const preference = [];
        const scoring = [];
        const handlers = new Map();
        registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn),
          resolvePinnedScoringInputForHandler: async () => ({ profile: { workHistory: [] }, careerData: 'Candidate career evidence.', pinned: true }),
          runScoreBatch: async (prompt, options) => {
            if (options.task === 'job-scoring-screen') {
              const jobs = JSON.parse(prompt.slice(prompt.indexOf('['), prompt.lastIndexOf('\n\nSCREENING PASS')));
              return { scores: jobs.map(j => ({ index: j.index, matchScore: j.location === 'Boston, MA' ? 10 : 90 })) };
            }
            scoring.push(prompt);
            throw new Error('scoring stub');
          },
          boardEvaluatePreferences: async ({ jobs }) => {
            preference.push(...jobs.map(j => j.location));
            return { acceptedJobs: jobs.map(j => ({ ...j, preferenceAssessment: { status: 'accepted', matches: [] } })), filteredJobs: [] };
          },
          runGapReview: async () => null, boardBodySources: () => null, boardUnshownMaxAgeMs: null, boardLiveLimits: () => ({ cap: 1e9, stopAt: 1e9, ceiling: 1e9 }),
        });
        const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });
        const step = await call('board-intake-step', { streamIds: ['search-1'] });
        assert.equal(step.counts.screened, 1);
        assert.deepEqual(preference, ['Austin, TX']);
        assert(scoring.length > 0 && !scoring.some(prompt => prompt.includes('Boston, MA')), 'the screened listing is never sent to scoring');
        const state = await loadBoardListingState(storePath);
        const screenedRow = [...state.rows.values()].find(r => r.job.screenOnly);
        assert.equal(screenedRow.job.location, 'Boston, MA');
        // Give the kept one a card score, then read what the window gets.
        const card = [...state.rows.values()].find(r => !r.job.screenOnly);
        await appendBoardListingRecords(storePath, [boardRowRecord({ ...card, state: 'scored', reason: null, job: { ...card.job, matchScore: 90, careerSnapshotId: CAREER, scoreStatus: undefined, unscored: undefined } })], { now: T0 + 100 });
        const window = await call('board-intake-state', { includeRows: true });
        assert.deepEqual(window.rows.map(r => r.location), ['Austin, TX']);
        assert.deepEqual(window.hiddenKeys.map(entry => [entry.key, entry.screenOnly]), [[screenedRow.key, true]]);
        const recorded = await call('record-board-shown-listings', { hiddenKeys: [screenedRow.key] });
        assert.equal(recorded.written, 0);
        assert.equal(recorded.hidden, 0);
        assert.equal(recorded.refused, 0);
        assert.ok((await loadBoardListingState(storePath)).rows.get(screenedRow.key).boardCommittedAt, 'stamped: no stream days are held for it');
      } finally {
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board intake screen: the preference override scores a screened listing it admits, and a real score wins over it',
    async run() {
      const screened = { ...job(1), matchScore: 20, screenOnly: true, scoreScreen: { score: 20, cutoff: 40 }, careerSnapshotId: CAREER };
      const other = { ...job(2), matchScore: 20, screenOnly: true, careerSnapshotId: CAREER };
      const sent = [];
      const result = await runBoardPreferenceOverrideStage([
        { id: 'search-1', careerSnapshotId: CAREER, scoredJobs: [screened, other], preferenceCandidatePool: [] },
        { id: 'search-2', careerSnapshotId: CAREER, scoredJobs: [{ ...job(2), matchScore: 85, careerSnapshotId: CAREER }], preferenceCandidatePool: [] },
      ], {
        override: { brief: 'x', plan: { softPreferences: [], strictRequirements: [], titles: [] } },
        reapply: async () => ({ success: true, candidatePool: [] }),
        evaluate: async ({ jobs }) => ({ success: true, candidatePool: jobs.map(j => ({ ...j, preferenceAssessment: { status: 'accepted' } })) }),
        score: async ({ jobs }) => { sent.push(...jobs); return { success: true, scoredJobs: jobs.map(j => ({ ...j, matchScore: 75 })) }; },
      });
      assert.deepEqual(sent.map(j => j.title), ['Engineer 1']);
      assert.equal(sent[0].screenOnly, undefined);
      assert.equal(sent[0].matchScore, undefined);
      assert.deepEqual(result.jobArrays.flat().map(j => [j.title, j.matchScore]).sort(), [['Engineer 1', 75], ['Engineer 2', 85], ['Engineer 2', 85]]);
    },
  },
  {
    name: 'board intake answer memo: a step stopped before scoring keeps its screen and preference answers; the next step asks only for scoring, and the file goes',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        __dropAnswerMemosForTests();
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        const sidecar = answerMemoPath(storePath);
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [
          { type: 'status', code: 'run-started', runId: 'r1', run: { careerSnapshotId: CAREER, jobPreferences: 'remote only' } },
          ...[job(1), job(2), job(3)].map(j => ({ type: 'listing', runId: 'r1', sourceId: 'indeed', job: j })),
        ], { now: T0 });
        let screenCalls = 0;
        let preferenceCalls = 0;
        let abortOnScore = true;
        const controller = new AbortController();
        const handlers = new Map();
        registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn),
          resolvePinnedScoringInputForHandler: async () => ({ profile: { workHistory: [] }, careerData: 'Candidate career evidence.', pinned: true }),
          runScoreBatch: async (prompt, options) => {
            if (options.task === 'job-scoring-screen') {
              screenCalls += 1;
              const jobs = JSON.parse(prompt.slice(prompt.indexOf('['), prompt.lastIndexOf('\n\nSCREENING PASS')));
              return { scores: jobs.map(j => ({ index: j.index, matchScore: 90 })) };
            }
            if (abortOnScore) { controller.abort(); throw new Error('held by Pause'); }
            throw new Error('scoring stub');
          },
          boardEvaluatePreferences: async ({ jobs }) => {
            preferenceCalls += jobs.length;
            return { acceptedJobs: jobs.map(j => ({ ...j, preferenceAssessment: { status: 'accepted', matches: [] } })), filteredJobs: [] };
          },
          runGapReview: async () => null, boardBodySources: () => null, boardUnshownMaxAgeMs: null, boardLiveLimits: () => ({ cap: 1e9, stopAt: 1e9, ceiling: 1e9 }),
        });
        const step = signal => handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: ['search-1'] }, signal);
        await assert.rejects(() => step(controller.signal));
        assert.equal(screenCalls, 1);
        assert.equal(preferenceCalls, 3);
        assert.ok(fs.existsSync(sidecar), 'a step that ended by throwing writes its kept answers');
        assert.ok(getScopedJobsTelemetry().boardIntake.answersKept >= 6, 'three screen and three preference answers are counted as kept');
        // A restart: nothing in memory, the sidecar is read.
        __dropAnswerMemosForTests();
        abortOnScore = false;
        const resumed = await step(new AbortController().signal);
        assert.equal(resumed.success, true);
        assert.equal(screenCalls, 1, 'no second screen call');
        assert.equal(preferenceCalls, 3, 'no second preference call');
        assert.ok(getScopedJobsTelemetry().boardIntake.answersReused >= 6);
        assert.equal(fs.existsSync(sidecar), false, 'the used answers are removed with the file');
      } finally {
        __dropAnswerMemosForTests();
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board intake answer memo: a screen of 20 listings stopped after 2 of its 4 calls makes only the other 2 on the next step',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        __dropAnswerMemosForTests();
        const canvasFilePath = path.join(dir, 'canvas.json');
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [
          { type: 'status', code: 'run-started', runId: 'r1', run: { careerSnapshotId: CAREER } },
          ...Array.from({ length: 20 }, (_, i) => job(i + 1)).map(j => ({ type: 'listing', runId: 'r1', sourceId: 'indeed', job: j })),
        ], { now: T0 });
        let screenCalls = 0;
        let stopAfter = 2;
        const controller = new AbortController();
        const handlers = new Map();
        registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn),
          resolvePinnedScoringInputForHandler: async () => ({ profile: { workHistory: [] }, careerData: 'Candidate career evidence.', pinned: true }),
          runScoreBatch: async (prompt, options) => {
            if (options.task === 'job-scoring-screen') {
              screenCalls += 1;
              if (screenCalls > stopAfter) { controller.abort(); throw new Error('held by Pause'); }
              const jobs = JSON.parse(prompt.slice(prompt.indexOf('['), prompt.lastIndexOf('\n\nSCREENING PASS')));
              return { scores: jobs.map(j => ({ index: j.index, matchScore: 90 })) };
            }
            throw new Error('scoring stub');
          },
          boardEvaluatePreferences: async ({ jobs }) => ({ acceptedJobs: jobs.map(j => ({ ...j, preferenceAssessment: { status: 'accepted', matches: [] } })), filteredJobs: [] }),
          runGapReview: async () => null, boardBodySources: () => null, boardUnshownMaxAgeMs: null, boardLiveLimits: () => ({ cap: 1e9, stopAt: 1e9, ceiling: 1e9 }),
        });
        const step = signal => handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: ['search-1'] }, signal);
        await step(controller.signal).catch(() => {});
        assert.equal(screenCalls, 3, 'two answered calls, then the stop');
        __dropAnswerMemosForTests();
        screenCalls = 0;
        stopAfter = Infinity;
        await step(new AbortController().signal).catch(() => {});
        assert.equal(screenCalls, 2, 'only the two calls not yet answered are made');
      } finally {
        __dropAnswerMemosForTests();
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board intake answer memo: an uninterrupted step writes no sidecar file',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        __dropAnswerMemosForTests();
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        await appendJobListingStreamRecords(path.join(dir, 'job-streams'), 'search-1', [
          { type: 'status', code: 'run-started', runId: 'r1', run: { careerSnapshotId: CAREER } },
          { type: 'listing', runId: 'r1', sourceId: 'indeed', job: job(1) },
        ], { now: T0 });
        const handlers = new Map();
        registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn),
          resolvePinnedScoringInputForHandler: async () => ({ profile: { workHistory: [] }, careerData: 'Candidate career evidence.', pinned: true }),
          runScoreBatch: async (prompt, options) => {
            if (options.task === 'job-scoring-screen') return { scores: [{ index: 0, matchScore: 90 }] };
            throw new Error('scoring stub');
          },
          boardEvaluatePreferences: async ({ jobs }) => ({ acceptedJobs: jobs.map(j => ({ ...j, preferenceAssessment: { status: 'accepted', matches: [] } })), filteredJobs: [] }),
          runGapReview: async () => null, boardBodySources: () => null, boardUnshownMaxAgeMs: null, boardLiveLimits: () => ({ cap: 1e9, stopAt: 1e9, ceiling: 1e9 }),
        });
        const done = await handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: ['search-1'] }, new AbortController().signal);
        assert.equal(done.success, true);
        assert.equal(fs.existsSync(answerMemoPath(storePath)), false);
        assert.deepEqual(fs.readdirSync(path.dirname(storePath)).filter(name => name.includes('paused-answers')), []);
      } finally {
        __dropAnswerMemosForTests();
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board intake answer memo keys: a changed description, career or preference misses, and stages never share an answer',
    async run() {
      const base = { stage: 'preference', careerSnapshotId: CAREER, job: job(1, { description: 'A' }), identity: 'k1', jobPreferences: 'remote', preferencePlan: { titles: ['x'] } };
      const key = over => answerKey({ ...base, ...over });
      assert.equal(key({}), key({}));
      assert.notEqual(key({}), key({ job: job(1, { description: 'B' }) }));
      assert.notEqual(key({}), key({ careerSnapshotId: 'd'.repeat(64) }));
      assert.notEqual(key({}), key({ jobPreferences: 'onsite' }));
      assert.notEqual(key({}), key({ preferencePlan: { titles: ['y'] } }));
      assert.notEqual(key({}), key({ stage: 'screen' }));
      assert.notEqual(key({ stage: 'screen' }), key({ stage: 'score' }));
    },
  },
  {
    name: 'board intake answer memo: a corrupt sidecar is ignored and expired answers are dropped',
    async run() {
      const dir = tempDir();
      try {
        __dropAnswerMemosForTests();
        const storePath = path.join(dir, 'board.jsonl');
        fs.writeFileSync(answerMemoPath(storePath), '{not json');
        const memo = boardAnswerMemo(storePath);
        await memo.beginStep();
        assert.equal(memo.size(), 0);
        memo.set('k', { a: 1 });
        assert.equal(await memo.keep(), 1);
        __dropAnswerMemosForTests();
        const later = boardAnswerMemo(storePath, { now: () => Date.now() + 8 * 24 * 60 * 60 * 1000 });
        await later.beginStep();
        assert.equal(later.size(), 0, 'older than 7 days: dropped');
        __dropAnswerMemosForTests();
        const again = boardAnswerMemo(storePath);
        await again.beginStep();
        assert.deepEqual(again.get('k'), { value: { a: 1 } });
      } finally {
        __dropAnswerMemosForTests();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
];
