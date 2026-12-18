import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendJobListingStreamRecords, readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import {
  coordinatorIdsForStreams, jobCoordinatorRegistryPath, publishJobCoordinator, readJobCoordinatorRegistry, registerJobCoordinatorRegistryHandlers,
} from '../../shared/electron/ipc/jobCoordinatorRegistry.js';
import { appendBoardListingRecords, boardListingStorePath, loadBoardListingState } from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { boardRowMatchedMembers, runBoardIntakeStep, runBoardReevaluationStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';

const T0 = Date.UTC(2026, 10, 23, 12, 0, 0);
const CAREER = 'c'.repeat(64);
const LONG = 'Builds customer-facing product features end to end. '.repeat(12);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'job-coordinator-board-test-'));
const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: 'Example Co', location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: LONG, ...extra,
});


/** A Board over real stream and store files; the judge accepts everything except what a member's preferences rule out. */
function board(dir, { filterFor = {} } = {}) {
  const streamRoot = path.join(dir, 'streams');
  const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
  const calls = { evaluate: [], score: [] };
  let clock = T0;
  const deps = {
    readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
    loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
    hasDescription: j => String(j.snippet || '').length >= 200,
    filterLanguage: jobs => jobs,
    evaluate: async ({ jobs, run }) => {
      calls.evaluate.push({ plan: run.jobPreferences, titles: jobs.map(j => j.title) });
      const accepted = []; const filtered = [];
      jobs.forEach((j, index) => {
        const isFiltered = (filterFor[run.jobPreferences] || []).includes(j.title);
        const out = { ...j, roleScreen: { outcome: 'match' }, preferenceAssessment: { status: isFiltered ? 'filtered' : 'accepted', by: run.jobPreferences } };
        (isFiltered ? filtered : accepted).push({ index, job: out });
      });
      return { accepted, filtered, wrongRole: [] };
    },
    score: async ({ jobs, careerSnapshotId }) => { calls.score.push(jobs.map(j => j.title)); return jobs.map(j => ({ ...j, matchScore: 70, careerSnapshotId })); },
    save: async (records) => { await appendBoardListingRecords(storePath, records, { now: (clock += 1) }); },
  };
  const step = async (extra = {}) => runBoardIntakeStep({ streamIds: ['coord-1'], state: await loadBoardListingState(storePath), deps, ...extra });
  const run = { careerSnapshotId: CAREER, members: Object.fromEntries(['A', 'B', 'C'].map(id => [id, { jobPreferences: id.toLowerCase(), jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER }])) };
  const append = (records, offset = 0) => appendJobListingStreamRecords(streamRoot, 'coord-1', records, { now: T0 + offset });
  const row = async (n) => {
    const state = await loadBoardListingState(storePath);
    return [...state.rows.values()].find(r => r.job?.title === `Engineer ${n}` || r.key.includes(String(n)));
  };
  return { streamRoot, storePath, deps, calls, step, run, append, row, load: () => loadBoardListingState(storePath) };
}

const verdictSummary = row => Object.fromEntries(Object.entries(row.verdicts).map(([m, v]) => [m, `${v.state}${v.reason ? `:${v.reason}` : ''}`]));

export default [
  {
    name: 'coordinator registry: publish, read back, delete, and tolerate a missing or corrupt file',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        assert.deepEqual(await readJobCoordinatorRegistry(), { version: 1, coordinators: {} });
        await publishJobCoordinator({ coordinatorId: 'coord-1', members: ['A', 'B', 'A'] });
        await publishJobCoordinator({ coordinatorId: 'coord-2', members: ['C'] });
        const registry = await readJobCoordinatorRegistry();
        assert.deepEqual(registry.coordinators['coord-1'].members, ['A', 'B']);
        assert.deepEqual(Object.keys(registry.coordinators).sort(), ['coord-1', 'coord-2']);
        await publishJobCoordinator({ coordinatorId: 'coord-2', members: null });
        assert.deepEqual(Object.keys((await readJobCoordinatorRegistry()).coordinators), ['coord-1']);
        assert.equal(fs.existsSync(`${jobCoordinatorRegistryPath()}.lock`), false, 'the lock is released');
        assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.tmp')), [], 'no temp file is left behind');
        fs.writeFileSync(jobCoordinatorRegistryPath(), '{not json');
        assert.deepEqual(await readJobCoordinatorRegistry(), { version: 1, coordinators: {} });
        await assert.rejects(() => publishJobCoordinator({ coordinatorId: '', members: [] }));
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'coordinator registry: past the cap the least recently updated Coordinators go, never the one just published',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const coordinators = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`old-${i}`, { members: ['A'], updatedAt: 1000 + i }]));
        fs.writeFileSync(jobCoordinatorRegistryPath(), JSON.stringify({ version: 1, coordinators }));
        const written = await publishJobCoordinator({ coordinatorId: 'newest', members: ['B'] });
        assert.equal(Object.keys(written.coordinators).length, 200, 'the file is written already capped');
        const ids = Object.keys((await readJobCoordinatorRegistry()).coordinators);
        assert.equal(ids.length, 200);
        assert.ok(ids.includes('newest'), 'the newly published Coordinator is kept');
        assert.ok(!ids.includes('old-0'), 'the least recently updated one is dropped');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'coordinator registry: the IPC is refused with the gate off, and stream expansion only adds Coordinators with a requested member',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const handlers = new Map();
        registerJobCoordinatorRegistryHandlers((channel, fn) => handlers.set(channel, fn));
        const publish = handlers.get('publish-job-coordinator');
        assert.ok(publish);
        assert.equal(fs.existsSync(jobCoordinatorRegistryPath()), false);
        assert.equal((await publish({}, { coordinatorId: 'coord-1', members: ['A', 'B'] })).success, true);
        assert.equal((await publish({}, { coordinatorId: 'coord-2', members: ['Z'] })).success, true);
        assert.equal((await publish({}, { coordinatorId: '', members: [] })).success, false);
        assert.deepEqual(await coordinatorIdsForStreams(['B', 'Q']), ['coord-1']);
        assert.deepEqual(await coordinatorIdsForStreams(['Q']), []);
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a Coordinator record is judged only for connected members; a member the record leaves out is still judged',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {}, C: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { C: {} } },
        ]);
        const result = await b.step({ connectedMembers: ['B', 'A'] });
        assert.equal(result.counts.unchanged, 0, 'the run names A and B, so the record for C alone still covers them');
        assert.deepEqual(b.calls.evaluate.map(c => c.plan).sort(), ['a', 'b']);
        const state = await b.load();
        assert.equal(state.rows.size, 2);
        assert.deepEqual(Object.keys((await b.row(2)).verdicts).sort(), ['A', 'B']);
        const one = await b.row(1);
        assert.deepEqual(Object.keys(one.verdicts).sort(), ['A', 'B']);
        assert.equal(one.originMemberId, 'A');
        assert.deepEqual(boardRowMatchedMembers(one), ['A', 'B']);
        // Without a connected set every named member is judged, as before.
        const all = board(tempDir());
        try {
          await all.append([{ type: 'status', code: 'run-started', runId: 'run-c', run: all.run }, { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {}, C: {} } }]);
          await all.step();
          assert.deepEqual(Object.keys((await all.row(1)).verdicts).sort(), ['A', 'B', 'C']);
        } finally { fs.rmSync(path.dirname(all.storePath), { recursive: true, force: true }); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: the origin is the first passing connected member, not a disconnected one that was judged earlier',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filterFor: { a: ['Engineer 1'] } });
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {}, C: {} } },
        ]);
        await b.step();
        const first = await b.row(1);
        assert.equal(first.state, 'scored');
        assert.equal(first.originMemberId, 'B', 'A filtered it out, so the first passing member is B');
        // The listing changes; only C is connected now: C is judged and B no longer decides the card.
        await b.append([{ type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1, { snippet: `${LONG} Updated.` }), members: { A: {}, B: {}, C: {} } }], 5);
        await b.step({ connectedMembers: ['C'] });
        const next = await b.row(1);
        assert.equal(next.originMemberId, 'C');
        assert.equal(next.job.preferenceAssessment.by, 'c');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: member outcomes update only the named verdicts, never call AI, and are not skipped as unchanged',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {}, C: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {}, B: {}, C: {} } },
        ]);
        await b.step();
        const key = (await b.row(1)).key;
        const evaluated = b.calls.evaluate.length;
        const scored = b.calls.score.length;
        await b.append([
          { type: 'member-outcomes', key, runId: 'run-c', sourceId: 'indeed', members: {
            A: { drop: 'country' }, B: { roleScreen: { outcome: 'mismatch', reason: 'not an engineer' } }, C: { roleScreen: { outcome: 'match', via: 'page-title' } } } },
        ], 10);
        const result = await b.step();
        assert.equal(b.calls.evaluate.length, evaluated, 'no AI call');
        assert.equal(b.calls.score.length, scored);
        assert.equal(result.counts.unchanged, 0);
        const one = await b.row(1);
        assert.deepEqual(verdictSummary(one), { A: 'dropped:settings', B: 'dropped:role', C: 'scored' });
        assert.equal(one.verdicts.C.roleScreen.via, 'page-title', 'a match is kept on the verdict');
        assert.equal(one.verdicts.B.roleScreen.outcome, 'mismatch');
        assert.equal(one.state, 'scored');
        assert.equal(one.originMemberId, 'C', 'the origin moves to the first member still passing');
        assert.equal(one.job.preferenceAssessment.by, 'c');
        assert.equal(one.scores[CAREER].matchScore, 70);
        assert.deepEqual(boardRowMatchedMembers(one), ['C']);
        // The other listing is untouched.
        assert.deepEqual(verdictSummary(await b.row(2)), { A: 'scored', B: 'scored', C: 'scored' });
        // Every member out: the row is dropped and keeps no card.
        await b.append([{ type: 'member-outcomes', key, runId: 'run-c', sourceId: 'indeed', members: { C: { drop: 'window' } } }], 11);
        await b.step();
        const gone = (await b.load()).rows.get(key);
        assert.equal(gone.state, 'dropped');
        assert.equal(gone.job, null);
        // Reading the same outcomes again changes nothing.
        const before = JSON.stringify((await b.load()).rows.get(key));
        await b.append([{ type: 'member-outcomes', key, runId: 'run-c', sourceId: 'indeed', members: { C: { drop: 'window' } } }], 12);
        await b.step();
        assert.equal(JSON.stringify((await b.load()).rows.get(key)).replace(/"at":\d+/u, ''), before.replace(/"at":\d+/u, ''));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: outcomes read in the same step as their listing are applied right after it, and a later outcome replaces the backstop verdict',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        const records = [
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ];
        await b.append(records);
        const listingKey = (await readJobListingStream(b.streamRoot, 'coord-1', null, { limit: 10 })).records.find(r => r.type === 'listing').key;
        await b.append([{ type: 'member-outcomes', key: listingKey, runId: 'run-c', sourceId: 'indeed', members: { A: { drop: 'platform' } } }], 3);
        let last;
        for (let i = 0; i < 5; i += 1) { last = await b.step({ connectedMembers: ['A', 'B'] }); if (last.done) break; }
        assert.equal(last.done, true);
        const row = await b.row(1);
        assert.deepEqual(verdictSummary(row), { A: 'dropped:settings', B: 'scored' });
        assert.equal(row.originMemberId, 'B');
        // An outcome for a member that is not connected changes nothing.
        await b.append([{ type: 'member-outcomes', key: listingKey, runId: 'run-c', sourceId: 'indeed', members: { B: { drop: 'cap' } } }], 4);
        await b.step({ connectedMembers: ['A'] });
        assert.deepEqual(verdictSummary(await b.row(1)), { A: 'dropped:settings', B: 'scored' });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake handlers: Coordinator rows are grouped under their origin member, and the step reads the Coordinator stream only with the gate on',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        await appendBoardListingRecords(storePath, [
          { t: 'row', key: 'k1', streamId: 'coord-1', runId: 'r', state: 'scored', mark: 'm', verdicts: { A: { state: 'filtered' }, B: { state: 'scored' } }, originMemberId: 'B', job: { title: 'T1' } },
          { t: 'row', key: 'k2', streamId: 'A', runId: 'r', state: 'scored', mark: 'm', job: { title: 'T2' } },
        ], { now: T0 });
        const state = await handlers.get('board-intake-state')({}, { canvasFilePath, nodeId: 'board-1', includeRows: true });
        const byTitle = Object.fromEntries(state.rows.map(r => [r.title, r]));
        assert.equal(byTitle.T1.originHubId, 'B');
        assert.equal(byTitle.T1.originMemberId, 'B');
        assert.deepEqual(byTitle.T1.matchedMembers, ['B']);
        assert.equal(byTitle.T2.originHubId, 'A', 'a single-search row is unchanged');
        assert.equal('originMemberId' in byTitle.T2, false);
        // A Coordinator stream with one record for the connected member A and one for Z.
        const streamRoot = path.join(dir, 'job-streams');
        await publishJobCoordinator({ coordinatorId: 'coord-9', members: ['A', 'Z'] });
        await appendJobListingStreamRecords(streamRoot, 'coord-9', [
          { type: 'status', code: 'run-started', runId: 'rc', run: {} },
          { type: 'listing', runId: 'rc', sourceId: 'indeed', job: job(5), members: { Z: {} } },
        ], { now: T0 });
        const stepArgs = { canvasFilePath, nodeId: 'board-1', streamIds: ['A'] };
        const on = await handlers.get('board-intake-step')({}, stepArgs, undefined);
        assert.ok(on.streams['coord-9'], 'the Coordinator stream is read');
        assert.equal(on.counts.unchanged, 1, 'its record names no connected member');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a record the emitter wrote without members, or with only some, is judged for every member of its run',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1) },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { B: { roleScreen: { outcome: 'match' } } } },
        ]);
        await b.step({ connectedMembers: ['A'] });
        assert.deepEqual(verdictSummary(await b.row(1)), { A: 'scored' }, 'no members field: judged by the member\'s Search Preferences, not the run level');
        assert.deepEqual(verdictSummary(await b.row(2)), { A: 'scored' }, 'a record naming only B still judges A');
        assert.ok(b.calls.evaluate.every(c => c.plan === 'a'));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a page-time role mismatch is a role drop for that member, not a scored card',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: { roleScreen: { outcome: 'mismatch', reason: 'not an engineer' } }, B: { roleScreen: { outcome: 'match' } } } },
        ]);
        await b.step({ connectedMembers: ['A', 'B'] });
        const one = await b.row(1);
        assert.deepEqual(verdictSummary(one), { A: 'dropped:role', B: 'scored' });
        assert.equal(one.originMemberId, 'B');
        assert.deepEqual(b.calls.evaluate.map(c => c.plan), ['b'], 'the mismatching member is not judged or scored');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a settings drop is judged again by a later run, a country drop is not',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-1', run: b.run },
          { type: 'listing', runId: 'run-1', sourceId: 'indeed', job: job(1), members: { A: { drop: 'cap' }, B: { drop: 'country' } } },
        ]);
        await b.step({ connectedMembers: ['A', 'B'] });
        assert.deepEqual(verdictSummary(await b.row(1)), { A: 'dropped:settings', B: 'dropped:settings' });
        const evaluated = b.calls.evaluate.length;
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-2', run: b.run },
          { type: 'listing', runId: 'run-2', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ], 20);
        await b.step({ connectedMembers: ['A', 'B'] });
        assert.deepEqual(verdictSummary(await b.row(1)), { A: 'scored', B: 'dropped:settings' });
        assert.equal(b.calls.evaluate.length, evaluated + 1, 'only A is judged again');
        // The same run sending it again is unchanged.
        const again = board(tempDir());
        try {
          await again.append([
            { type: 'status', code: 'run-started', runId: 'run-1', run: again.run },
            { type: 'listing', runId: 'run-1', sourceId: 'indeed', job: job(1), members: { A: { drop: 'cap' } } },
          ]);
          await again.step({ connectedMembers: ['A'] });
          await again.append([{ type: 'listing', runId: 'run-1', sourceId: 'indeed', job: job(1), members: { A: { drop: 'cap' } } }], 5);
          assert.equal((await again.step({ connectedMembers: ['A'] })).counts.unchanged, 1);
        } finally { fs.rmSync(path.dirname(again.storePath), { recursive: true, force: true }); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board re-evaluation: a disconnected member is not judged again and never becomes the origin',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
        ]);
        await b.step({ connectedMembers: ['A', 'B'] });
        const evaluated = b.calls.evaluate.length;
        const result = await runBoardReevaluationStep({ state: await b.load(), select: row => row.state === 'scored', connectedMembers: ['B'], careerSnapshotId: CAREER, deps: b.deps });
        assert.equal(result.counts.read, 1);
        assert.equal(b.calls.evaluate.length, evaluated + 1);
        assert.equal(b.calls.evaluate.at(-1).plan, 'b');
        assert.equal((await b.row(1)).originMemberId, 'B');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a member connected later gets the Coordinator listings read before it was connected',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: { ...b.run, members: { B: b.run.members.B, C: b.run.members.C } } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { B: {} } },
        ]);
        const first = await b.step({ connectedMembers: ['A'] });
        assert.equal(first.counts.unchanged, 1, 'not A\'s listing');
        assert.equal(await b.row(1), undefined);
        await b.step({ connectedMembers: ['A'] });
        assert.equal(await b.row(1), undefined, 'the same members read nothing again');
        await b.step({ connectedMembers: ['A', 'B'] });
        assert.deepEqual(verdictSummary(await b.row(1)), { B: 'scored' });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: connecting an unrelated search does not send a Coordinator stream back to the start',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {} } },
        ]);
        const coordinatorMembers = { 'coord-1': ['A', 'B', 'C'] };
        await b.step({ connectedMembers: ['A'], coordinatorMembers });
        const evaluated = b.calls.evaluate.length;
        const again = await b.step({ connectedMembers: ['A', 'unrelated-search'], coordinatorMembers });
        assert.equal(again.counts.read, 0, 'the stream is not read again from its start');
        assert.equal(b.calls.evaluate.length, evaluated);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board re-evaluation: a filtered row is not dropped as seen by its own member history',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filterFor: { a: ['Engineer 1'] } });
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {} } },
        ]);
        await b.step({ connectedMembers: ['A'] });
        assert.deepEqual(verdictSummary(await b.row(1)), { A: 'filtered' });
        // Judging recorded the member's own history; it says seen for everything.
        b.deps.loadMemberSeen = async () => () => [];
        await runBoardReevaluationStep({ state: await b.load(), select: row => row.state === 'filtered', connectedMembers: ['A'], careerSnapshotId: CAREER, deps: b.deps });
        const after = await b.row(1);
        assert.deepEqual(verdictSummary(after), { A: 'filtered' });
        assert.ok(after.job, 'the listing is still held');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: preference-filtered verdicts are not recorded; a role verdict is, only after its rows are saved',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filterFor: { a: ['Engineer 1'] } });
        const events = [];
        const save = b.deps.save;
        b.deps.save = async (records) => { events.push('save'); return save(records); };
        b.deps.recordJudged = async (entries) => { events.push(`judged:${entries.map(e => `${e.kind}:${e.member.memberId}`).join()}`); };
        const evaluate = b.deps.evaluate;
        b.deps.evaluate = async (args) => {
          const out = await evaluate(args);
          // Member B's preferences find Engineer 2 the wrong role.
          if (args.run.jobPreferences === 'b') return { ...out, accepted: out.accepted.filter(e => e.job.title !== 'Engineer 2'), wrongRole: [out.accepted.find(e => e.job.title === 'Engineer 2')?.index].filter(i => i != null) };
          return out;
        };
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { B: {} } },
        ]);
        await b.step({ connectedMembers: ['A', 'B'] });
        assert.equal(verdictSummary(await b.row(1)).A, 'filtered');
        assert.equal(verdictSummary(await b.row(2)).B, 'dropped:role');
        const judgedAt = events.findIndex(e => e.startsWith('judged'));
        assert.ok(judgedAt > 0 && events.slice(0, judgedAt).includes('save'), `recorded after a save: ${events}`);
        assert.deepEqual(events.filter(e => e.startsWith('judged')), ['judged:role:B'], 'no preference row');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: an update to a held listing is not dropped as seen by a judged row, and nothing is recorded when the step fails before saving',
    async run() {
      const dir = tempDir();
      try {
        const b = board(dir, { filterFor: { a: ['Engineer 1'] } });
        const recorded = [];
        b.deps.recordJudged = async (entries) => { recorded.push(...entries); };
        // Memberships report each member unseen on a first sight; for a held row only a judged row would hide it.
        b.deps.loadMemberSeen = async () => (_job, members, options) => (options?.shownOnly ? members.map(m => m.memberId) : []);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {} } },
        ]);
        b.deps.loadMemberSeen = async () => (_job, members) => members.map(m => m.memberId);
        await b.step({ connectedMembers: ['A'] });
        assert.equal(verdictSummary(await b.row(1)).A, 'filtered');
        // The same listing comes back with new text: the Board holds a row for it, so a judged row cannot hide it.
        await b.append([{ type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1, { snippet: `${LONG} Updated.` }), members: { A: {} } }], 1000);
        b.deps.loadMemberSeen = async () => (_job, members, options) => (options?.shownOnly ? members.map(m => m.memberId) : []);
        await b.step({ connectedMembers: ['A'] });
        assert.notEqual(verdictSummary(await b.row(1)).A, 'dropped:seen');
        // A step that fails while scoring records nothing.
        const fresh = board(tempDir());
        fresh.deps.recordJudged = async (entries) => { recorded.push(...entries); };
        fresh.deps.score = async () => { throw new Error('scoring down'); };
        const before = recorded.length;
        await fresh.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: fresh.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(5), members: { A: {} } },
        ]);
        await assert.rejects(() => fresh.step({ connectedMembers: ['A'] }), /scoring down/);
        assert.equal(recorded.length, before);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a solo Board treats the Coordinator\'s shown rows for that Search as seen',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
        const canvasFilePath = path.join(dir, 'canvas.json');
        fs.writeFileSync(canvasFilePath, '{}');
        const { recordCoordinatorShown } = await import('../../shared/electron/ipc/jobCoordinatorHistory.js');
        const member = { memberId: 'solo-1', jobPreferences: 'p', jobPreferencePlan: { titles: ['Engineer'] } };
        await recordCoordinatorShown(canvasFilePath, [{ job: job(1), member }]);
        const streamRoot = path.join(dir, 'job-listing-streams');
        const { jobListingStreamRoot } = await import('../../shared/electron/ipc/sharedAppData.js');
        await appendJobListingStreamRecords(jobListingStreamRoot(), 'solo-1', [
          { type: 'status', code: 'run-started', runId: 'r', run: { careerSnapshotId: CAREER, jobPreferences: 'p', jobPreferencePlan: { titles: ['Engineer'] } } },
          { type: 'listing', runId: 'r', sourceId: 'indeed', job: job(1) },
          { type: 'listing', runId: 'r', sourceId: 'indeed', job: job(2, { snippet: 'short' }) },
        ], { now: T0 });
        void streamRoot;
        const result = await handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: ['solo-1'] }, new AbortController().signal);
        assert.equal(result.success, true);
        assert.equal(result.counts.seen, 1, 'the listing the Coordinator showed for this Search is already seen');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake: a solo Board treats a shown row another card (or a card#ca location) recorded as seen too',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
        const canvasFilePath = path.join(dir, 'canvas.json');
        fs.writeFileSync(canvasFilePath, '{}');
        const { recordCoordinatorShown } = await import('../../shared/electron/ipc/jobCoordinatorHistory.js');
        const member = { memberId: 'other-card#ca', jobPreferences: 'p', jobPreferencePlan: { titles: ['Engineer'] } };
        await recordCoordinatorShown(canvasFilePath, [{ job: job(1), member }]);
        const streamRoot = path.join(dir, 'job-listing-streams');
        const { jobListingStreamRoot } = await import('../../shared/electron/ipc/sharedAppData.js');
        await appendJobListingStreamRecords(jobListingStreamRoot(), 'solo-1', [
          { type: 'status', code: 'run-started', runId: 'r', run: { careerSnapshotId: CAREER, jobPreferences: 'p', jobPreferencePlan: { titles: ['Engineer'] } } },
          { type: 'listing', runId: 'r', sourceId: 'indeed', job: job(1) },
          { type: 'listing', runId: 'r', sourceId: 'indeed', job: job(2, { snippet: 'short' }) },
        ], { now: T0 });
        void streamRoot;
        const result = await handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: ['solo-1'] }, new AbortController().signal);
        assert.equal(result.success, true);
        assert.equal(result.counts.seen, 1, 'a listing shown for another card is already seen');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake handlers: a Coordinator stream status is shown on its members, and a member keeps its own',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        await appendBoardListingRecords(storePath, [
          { t: 'status', streamId: 'coord-1', status: { code: 'searching', at: 5 } },
          { t: 'status', streamId: 'B', status: { code: 'done', at: 6 } },
        ], { now: T0 });
        await publishJobCoordinator({ coordinatorId: 'coord-1', members: ['A', 'B'] });
        const read = () => handlers.get('board-intake-state')({}, { canvasFilePath, nodeId: 'board-1' });
        const on = await read();
        assert.equal(on.statuses.A.code, 'searching');
        assert.equal(on.statuses.B.code, 'done');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
