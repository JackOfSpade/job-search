// Board row stubs (owner decisions T2, P1, H1, D1, 2026-11-27;
// docs/bigquery-storage-design.md, "Board size and start latency"): a hidden
// row whose whole job the Board's own push put in hot_board_records keeps only
// a stub locally; the record set's manifest (written only from rows a query
// confirmed) is the confirmation, and a checkpoint push makes new rows
// stubbable in the same session; the whole job comes back in one day-pruned
// query; the owner's two-member scenario is unaffected; cards deleted through
// one Combine give their space back; and a 30-day simulation on the measured
// numbers never leaves the Board stuck full while the user deletes cards (one
// who deletes none gets one sticky toast and waiting listings, none lost).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { recordSetStateFile, releaseBigQueryRecordSet } from '../../shared/electron/bigquery/bigQueryRecordSet.js';
import { appendJobListingStreamRecords, readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';
import {
  appendBoardListingRecords, appendBoardListingRecordsWith, boardJobBodyTrimmed, boardJobStubbed, boardListingMark, boardListingStorePath, boardRowShown,
  compactBoardListingStore, foldBoardListingText, loadBoardListingState, summarizeBoardListingState,
  boardRestoredStubRowDetail, boardRowRecord, boardSlimStubRowDetail, boardStubJob, boardCriterionHash, boardStubRowWithHashedCriteria, boardStubRowPlanKeyed, boardTrimmedJob,
  boardTextCutOf,
} from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import {
  __resetBoardListingRecordSetsForTests, boardJobSha, boardListingConfirmedJobs, boardListingRecordSetSpec, checkpointBoardListingStore, ensureBoardListingStore,
  isBoardListingStoreInBigQuery,
} from '../../apps/job-board/electron/ipc/jobs/boardListingRecordSet.js';
import { boardRowJudgedByOtherPlan, runBoardIntakeStep, runBoardReevaluationStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { BOARD_BODY_SLIM_CHUNK, boardLocationSiblingKeys, runBoardBodyTrimPass } from '../../apps/job-board/electron/ipc/jobs/boardBodyTrim.js';
import { BOARD_JOB_RESTORE_SQL, boardBodyQueries, createBoardBodySources, restoreBoardRowBodies } from '../../apps/job-board/electron/ipc/jobs/boardBodyRestore.js';
import { boardCapacityRecords, boardLiveCapacity, boardLiveReadLimit } from '../../apps/job-board/electron/ipc/jobs/boardLiveCap.js';
import { boardBodyTrimRunning, boardDeletedRowRecords, boardShownRows, registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import { boardCapacityForWindow } from '../../apps/job-board/electron/ipc/jobs/boardLiveCap.js';
import { boardFullToastPlan } from '../../apps/job-board/src/utils/boardFullToast.js';
import { jobBoardDeletionsAwaitCombine } from '../../apps/job-board/src/utils/jobBoardStreamIntake.js';
import { jobBoardIntakeDeletedRowKeys, setJobBoardIntakeState, forgetJobBoardIntake } from '../../apps/job-board/src/utils/jobBoardIntakeCache.js';
import { fakeHotBigQuery } from './bigquery-record-set.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 27, 12, 0, 0);
const CAREER_A = 'a'.repeat(64);
const CAREER_B = 'b'.repeat(64);
const LONG = 'Builds customer-facing product features end to end with the data team. '.repeat(12);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'board-row-stub-'));
const isoDay = at => new Date(at).toISOString().slice(0, 10);
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: `Example ${n}`, location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: LONG, ...extra,
});
const judgement = { fitAssessment: { summary: 'x'.repeat(2000) }, requirementAssessments: [{ requirement: 'SQL', status: 'met', evidence: 'y'.repeat(800) }] };
const soloRow = (n, state, score = null, extra = {}) => {
  const base = job(n, extra.job || {});
  return {
    t: 'row', key: `k${n}`, streamId: 'search-1', runId: 'r1', state, mark: boardListingMark(base), planKey: 'p1',
    job: { ...base, ...(score !== null ? { matchScore: score, careerSnapshotId: CAREER_A, ...judgement } : {}), ...(extra.add || {}),
      preferenceAssessment: { status: state === 'filtered' ? 'filtered' : 'accepted', matches: [{ criterion: 'remote', met: true, note: 'z'.repeat(300) }] } },
  };
};

/** The fake hot table, also answering the stub restore as the SQL would (days, store, scope, ids, no tombstones, first copy per key). */
function hotClient() {
  const client = fakeHotBigQuery();
  const base = client.query;
  client.ensureTables = async () => {};
  client.tableMetadata = async () => ({ timePartitioning: { type: 'DAY', field: 'recorded_at' } });
  client.query = async (options) => {
    if (!options.query.startsWith('-- hot_board_records:job-restore')) return base(options);
    client.queries.push({ kind: '-- hot_board_records:job-restore', params: options.params });
    const { days, store, scope, ids } = options.params;
    const seen = new Set();
    const rows = client.rows.filter(row => row._table === 'hot_board_records' && days.includes(isoDay(Date.parse(row.recorded_at))) && row.store === store && row.scope === scope
      && row.record_type === 'job' && ids.includes(row.record_id) && row.deleted !== true)
      .filter(row => (seen.has(row.dedup_key) ? false : seen.add(row.dedup_key)));
    return { rows: rows.map(row => ({ record_id: row.record_id, text: row.text })) };
  };
  return client;
}

async function withHotBoard(fn) {
  const dir = tempDir();
  const sharedRoot = path.join(dir, 'shared');
  fs.mkdirSync(sharedRoot, { recursive: true });
  let clock = T0;
  const now = () => (clock += 1000);
  const env = process.env.INFINITE_CANVAS_BIGQUERY;
  delete process.env.INFINITE_CANVAS_BIGQUERY;
  try {
    configureBigQueryOutbox({ root: sharedRoot, app: 'test', now });
    const storePath = boardListingStorePath(path.join(dir, 'job-board.json'), 'board-1');
    return await fn({ dir, storePath, spec: boardListingRecordSetSpec(storePath), client: hotClient(), now });
  } finally {
    __resetBoardListingRecordSetsForTests();
    configureBigQueryOutbox({ root: null });
    if (env === undefined) delete process.env.INFINITE_CANVAS_BIGQUERY; else process.env.INFINITE_CANVAS_BIGQUERY = env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * An in-memory hot_board_records for runtime tests: `push(state)` holds every
 * whole job of the record as a push would (sha → text, day), `sources` is what
 * the handlers pass the trim pass, and the restore reads it through the real
 * restoreBoardRowBodies with the real SQL's parameters.
 */
function memoryBoardStore(scope = 'scope-1') {
  const pushed = new Map();
  const queries = [];
  const client = {
    tableRef: table => `\`${table}\``,
    ensureTables: async () => {},
    tableMetadata: async () => ({}),
    hang: false,
    async query({ query, params }) {
      queries.push({ kind: query.split('\n')[0], params });
      if (client.hang) return new Promise(() => {});
      assert.ok(query.startsWith('-- hot_board_records:job-restore'), query);
      return { rows: params.ids.filter(id => pushed.has(id) && params.days.includes(isoDay(pushed.get(id).at))).map(id => ({ record_id: id, text: pushed.get(id).text })) };
    },
  };
  const push = (state, at) => {
    for (const row of state.rows.values()) {
      if (!row.job || boardJobBodyTrimmed(row.job)) continue;
      const text = JSON.stringify(row.job);
      const sha = sha256(text);
      if (!pushed.has(sha)) pushed.set(sha, { text, at });
    }
  };
  const sources = {
    ready: async () => true,
    board: { store: 'board-listings', scopeOf: () => scope, confirmed: async () => new Map([...pushed].map(([sha, value]) => [sha, value.at])) },
    restore: rows => restoreBoardRowBodies(rows, { client }),
  };
  return { pushed, queries, client, push, sources };
}

/** A Board on a Coordinator stream with members A (scores 60) and B (scores 82). */
function coordinatorBoard({ streamRoot, storePath, filterFor = {}, restoreBodies = undefined }) {
  const calls = { evaluate: 0, score: 0 };
  let clock = T0;
  const deps = {
    readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
    loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
    hasDescription: j => String(j.snippet || '').length >= 200,
    filterLanguage: jobs => jobs,
    evaluate: async ({ jobs, run }) => {
      calls.evaluate += 1;
      const accepted = []; const filtered = [];
      jobs.forEach((j, index) => {
        const isFiltered = (filterFor[run.jobPreferences] || []).includes(j.title);
        const out = { ...j, roleScreen: { outcome: 'match' }, preferenceAssessment: { status: isFiltered ? 'filtered' : 'accepted', by: run.jobPreferences } };
        (isFiltered ? filtered : accepted).push({ index, job: out });
      });
      return { accepted, filtered, wrongRole: [] };
    },
    score: async ({ jobs, careerSnapshotId }) => { calls.score += 1; return jobs.map(j => ({ ...j, matchScore: careerSnapshotId === CAREER_B ? 82 : 60, careerSnapshotId, ...judgement })); },
    save: async (records) => { await appendBoardListingRecords(storePath, records, { now: (clock += 1) }); },
    ...(restoreBodies ? { restoreBodies } : {}),
  };
  const run = { members: { A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER_A }, B: { jobPreferences: 'b', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER_B } } };
  const step = async connectedMembers => runBoardIntakeStep({ streamIds: ['coord-1'], connectedMembers, state: await loadBoardListingState(storePath), deps });
  const untilDone = async (connectedMembers) => {
    let steps = 0;
    for (let last = null; !last?.done; steps += 1) { last = await step(connectedMembers); if (steps > 20) throw new Error('never caught up'); }
    return steps;
  };
  const append = (records, at = T0) => appendJobListingStreamRecords(streamRoot, 'coord-1', records, { now: at });
  return { deps, calls, run, untilDone, append, load: () => loadBoardListingState(storePath) };
}

const stripAt = row => JSON.stringify({ ...row, at: undefined });
const lineBytes = row => Buffer.byteLength(JSON.stringify(row)) + 1;

// A Coordinator row whose origin member's verdict and score are the whole job's (what memberRowRecord builds).
const FAT_ASSESSMENT = { status: 'filtered', matches: Array.from({ length: 6 }, (_, i) => ({ criterion: `criterion ${i}`, met: i % 2 === 0, evidence: 'e'.repeat(700), evidenceQuote: 'q'.repeat(200), sourceUrls: ['https://example.com/' + 'u'.repeat(60)] })) };
const FAT_SCORE = { matchScore: 60, careerSnapshotId: CAREER_A, reasoning: 'r'.repeat(3000), strengths: ['s'.repeat(1500)], materialGaps: ['g'.repeat(1500)], fitAssessment: { summary: 'x'.repeat(2000) } };
const OTHER_ASSESSMENT = { status: 'accepted', matches: [{ criterion: 'remote', met: true, evidence: 'o'.repeat(500) }] };
const wholeCoordinatorJob = n => ({ ...job(n), ...FAT_SCORE, preferenceAssessment: FAT_ASSESSMENT });
const coordinatorRow = (n, whole, extra = {}) => ({
  t: 'row', key: `k${n}`, streamId: 'search-1', runId: 'r1', state: 'scored', mark: boardListingMark(whole), planKey: 'p1', originMemberId: 'm1',
  verdicts: { m1: { state: 'scored', careerSnapshotId: CAREER_A, preferenceAssessment: FAT_ASSESSMENT }, m2: { state: 'filtered', preferenceAssessment: OTHER_ASSESSMENT } },
  scores: { [CAREER_A]: { ...FAT_SCORE }, [CAREER_B]: { ...FAT_SCORE, matchScore: 55, careerSnapshotId: CAREER_B } },
  job: whole, ...extra,
});
const stubBodyTrim = (whole, extra = {}) => ({ mark: boardListingMark(whole), stub: true, from: { kind: 'board', store: 'x', scope: 'board.jsonl', jobSha: sha256(JSON.stringify(whole)), pushedAt: T0 }, ...extra });
const slimTests = [
  {
    name: 'board row stub: a plan-keyed row keeps no criteria in its stub (job or slim verdict); old stubs lose theirs; restore is exact',
    async run() {
      const whole = wholeCoordinatorJob(1);
      const base = coordinatorRow(1, whole);
      const row = { ...base, verdicts: Object.fromEntries(Object.entries(base.verdicts).map(([id, verdict]) => [id, { ...verdict, planKey: 'plan-1' }])) };
      assert.equal(boardStubRowPlanKeyed(row), true);
      assert.equal(boardStubRowPlanKeyed(base), false, 'a verdict without its plan key keeps the criteria');
      const slim = boardSlimStubRowDetail(row, whole);
      assert.deepEqual(slim.verdicts.m1.preferenceAssessment, { status: 'filtered' }, 'no criteria in the slim verdict');
      const job = boardStubJob(whole, { ...stubBodyTrim(whole), rowDetail: slim.rowDetail }, { planKeyed: true });
      assert.equal(job.preferenceAssessment, undefined, 'no criteria in the stub job');
      const stub = boardRowRecord({ ...row, verdicts: slim.verdicts, scores: slim.scores, job });
      const text = JSON.stringify(whole);
      const client = { tableRef: table => table, ensureTables: async () => {}, query: async () => ({ rows: [{ record_id: sha256(text), text }] }) };
      const back = await restoreBoardRowBodies([stub], { client });
      assert.deepEqual(back.restored.get('k1'), whole);
      assert.deepEqual(back.details.get('k1'), { verdicts: row.verdicts, scores: row.scores });
      // A stub written with hashed criteria loses them on the next pass and still restores exactly.
      const old = boardRowRecord({ ...row, verdicts: { ...slim.verdicts, m1: { ...slim.verdicts.m1, preferenceAssessment: boardSlimStubRowDetail(base, whole).verdicts.m1.preferenceAssessment } }, scores: slim.scores, job: boardStubJob(whole, { ...stubBodyTrim(whole), rowDetail: slim.rowDetail }) });
      assert.ok(Array.isArray(old.job.preferenceAssessment.matches) && Array.isArray(old.verdicts.m1.preferenceAssessment.matches));
      const compacted = boardStubRowWithHashedCriteria(old);
      assert.equal(compacted.job.preferenceAssessment, undefined);
      assert.deepEqual(compacted.verdicts.m1.preferenceAssessment, { status: 'filtered' });
      assert.equal(JSON.stringify(compacted.verdicts.m2), JSON.stringify(old.verdicts.m2), 'a whole assessment is not touched');
      assert.equal(boardStubRowWithHashedCriteria(compacted), null, 'nothing left to drop');
      assert.ok(JSON.stringify(compacted).length < JSON.stringify(old).length);
      const compactedBack = await restoreBoardRowBodies([compacted], { client });
      assert.deepEqual(compactedBack.details.get('k1'), { verdicts: row.verdicts, scores: row.scores });
      // The other-plan selector never picks a plan-keyed verdict, criteria or not.
      const memberRow = { ...compacted, state: 'filtered', runId: 'r1', planKey: 'plan-1', job: { ...compacted.job, preferenceAssessment: compacted.verdicts.m1.preferenceAssessment } };
      assert.equal(boardRowJudgedByOtherPlan(memberRow, { jobPreferencePlan: { softPreferences: [{ criterion: 'other' }] } }), false);
    },
  },
  {
    name: 'board row stub: a Coordinator row slims its origin verdict and score to the whole job; others stay whole; restore rebuilds them',
    async run() {
      const whole = wholeCoordinatorJob(1);
      const row = coordinatorRow(1, whole);
      const slim = boardSlimStubRowDetail(row, whole);
      assert.deepEqual(slim.rowDetail, { v: 1, assessments: ['m1'], scores: { [CAREER_A]: Object.keys(FAT_SCORE) } });
      // Criteria by hash (2026-12-04: names repeated in every stub filled a Board).
      assert.deepEqual(slim.verdicts.m1.preferenceAssessment, { status: 'filtered', matches: FAT_ASSESSMENT.matches.map(match => ({ ch: boardCriterionHash(match.criterion) })) });
      assert.deepEqual(slim.scores[CAREER_A], { matchScore: 60, careerSnapshotId: CAREER_A });
      // Not reproducible from the whole job: byte-identical.
      assert.equal(JSON.stringify(slim.verdicts.m2), JSON.stringify(row.verdicts.m2));
      assert.equal(JSON.stringify(slim.scores[CAREER_B]), JSON.stringify(row.scores[CAREER_B]));
      const stubbed = boardRowRecord({ ...row, verdicts: slim.verdicts, scores: { ...slim.scores, [CAREER_B]: { matchScore: 55, careerSnapshotId: CAREER_B } }, job: boardStubJob(whole, { ...stubBodyTrim(whole), rowDetail: slim.rowDetail }) });
      // Member m2's verdict is not reproducible from the whole job and stays whole (~0.6 KB), so the bound covers it.
      const fatLength = JSON.stringify(boardRowRecord(row)).length;
      assert.ok(JSON.stringify(stubbed).length < 3072 && JSON.stringify(stubbed).length * 5 < fatLength, `saved line is ${JSON.stringify(stubbed).length} bytes (whole row ${fatLength})`);
      // Restore: a fake client returns the pushed job text.
      const text = JSON.stringify(whole);
      const client = { tableRef: table => table, ensureTables: async () => {}, query: async () => ({ rows: [{ record_id: sha256(text), text }] }) };
      const fullStub = boardRowRecord({ ...row, verdicts: slim.verdicts, scores: slim.scores, job: boardStubJob(whole, { ...stubBodyTrim(whole), rowDetail: slim.rowDetail }) });
      const before = await restoreBoardRowBodies([{ ...row, job: boardStubJob(whole, stubBodyTrim(whole)) }], { client });
      const after = await restoreBoardRowBodies([fullStub], { client });
      assert.deepEqual(after.restored.get('k1'), before.restored.get('k1'));
      assert.deepEqual(after.restored.get('k1'), whole);
      // The restore gives back exactly the pre-stub verdicts and scores (m2 and career B were never slimmed).
      assert.deepEqual(after.details.get('k1'), { verdicts: row.verdicts, scores: row.scores });
      // A stub written before criteria were hashed (names) still restores exactly, and once hashed too.
      const named = structuredClone(fullStub);
      named.verdicts.m1.preferenceAssessment = { status: 'filtered', matches: FAT_ASSESSMENT.matches.map(match => ({ criterion: match.criterion })) };
      named.job.preferenceAssessment = { matches: FAT_ASSESSMENT.matches.map(match => ({ criterion: match.criterion })) };
      const namedBack = await restoreBoardRowBodies([named], { client });
      assert.deepEqual(namedBack.restored.get('k1'), whole);
      assert.deepEqual(namedBack.details.get('k1'), { verdicts: row.verdicts, scores: row.scores });
      const hashed = boardStubRowWithHashedCriteria(named);
      assert.deepEqual(hashed.verdicts.m1.preferenceAssessment, slim.verdicts.m1.preferenceAssessment, 'the named slim form becomes the hashed one exactly');
      assert.deepEqual(hashed.job.preferenceAssessment, fullStub.job.preferenceAssessment);
      assert.equal(JSON.stringify(hashed.verdicts.m2), JSON.stringify(named.verdicts.m2), 'a whole assessment is not touched');
      assert.equal(boardStubRowWithHashedCriteria(hashed), null, 'nothing left to hash');
      const hashedBack = await restoreBoardRowBodies([hashed], { client });
      assert.deepEqual(hashedBack.details.get('k1'), { verdicts: row.verdicts, scores: row.scores });
      // The other-plan selector reads hashed criteria as it read names.
      const plan = { softPreferences: FAT_ASSESSMENT.matches.map(match => ({ criterion: match.criterion })) };
      const memberRow = { ...hashed, state: 'filtered', runId: 'r1', planKey: null, job: { ...hashed.job, preferenceAssessment: hashed.verdicts.m1.preferenceAssessment } };
      assert.equal(boardRowJudgedByOtherPlan(memberRow, { jobPreferencePlan: plan }), false);
      assert.equal(boardRowJudgedByOtherPlan(memberRow, { jobPreferencePlan: { softPreferences: plan.softPreferences.slice(1) } }), true);
    },
  },
  {
    name: 'board row stub: the trim pass slims an existing fat stub through fetchWholeJobs and leaves a row changed since the snapshot alone',
    async run() {
      const dir = tempDir();
      const storePath = path.join(dir, 'board.jsonl');
      const wholes = new Map([1, 2].map(n => [`k${n}`, wholeCoordinatorJob(n)]));
      const records = [1, 2].map(n => coordinatorRow(n, wholes.get(`k${n}`), { job: boardStubJob(wholes.get(`k${n}`), stubBodyTrim(wholes.get(`k${n}`))) }));
      await appendBoardListingRecords(storePath, records, { now: T0 });
      const sources = { ready: async () => true, board: { store: 'x', scopeOf: () => 'board.jsonl', confirmed: async () => new Map() } };
      // A real change since the snapshot (a stored field: unknown verdict fields are not kept by the store).
      const changed = { m1: { state: 'filtered', careerSnapshotId: CAREER_A, preferenceAssessment: FAT_ASSESSMENT } };
      const result = await runBoardBodyTrimPass({
        storePath, sources, now: () => T0 + 1000,
        fetchWholeJobs: async (rows) => {
          assert.deepEqual(rows.map(row => row.key).sort(), ['k1', 'k2']);
          const current = (await loadBoardListingState(storePath)).rows.get('k2');
          await appendBoardListingRecords(storePath, [boardRowRecord({ ...current, at: T0 + 500, verdicts: { ...current.verdicts, ...changed } })], { now: T0 + 500 });
          return wholes;
        },
      });
      assert.equal(result.slimmed, 1);
      assert.deepEqual(result.failures, []);
      assert.deepEqual(result.slim, {
        skipped: null, eligible: 2, requested: 2, fetched: 2, missing: 0, notMatching: 0, nothingToSlim: 0, changed: 1, slimmed: 1, remaining: 0, failure: null,
      });
      const state = await loadBoardListingState(storePath);
      assert.deepEqual(state.rows.get('k1').job.bodyTrim.rowDetail, { v: 1, assessments: ['m1'], scores: { [CAREER_A]: Object.keys(FAT_SCORE) } });
      assert.deepEqual(state.rows.get('k1').scores[CAREER_A], { matchScore: 60, careerSnapshotId: CAREER_A });
      assert.equal(state.rows.get('k2').job.bodyTrim.rowDetail, undefined);
      assert.deepEqual(state.rows.get('k2').verdicts.m1, changed.m1);
      assert.deepEqual(state.rows.get('k2').scores[CAREER_A], FAT_SCORE);
      // A failed fetch slims nothing and is reported.
      const failed = await runBoardBodyTrimPass({ storePath, sources, now: () => T0 + 2000, fetchWholeJobs: async () => { throw new Error('offline'); } });
      assert.equal(failed.slimmed, 0);
      assert.deepEqual(failed.failures, ['slim: offline']);
      assert.equal(failed.slim.failure, 'slim: offline');
      assert.equal(failed.slim.skipped, null);
      assert.equal(failed.slim.eligible, 1);
      assert.equal(failed.slim.requested, 1);
      assert.equal(failed.slim.fetched, 0);
      assert.equal(failed.slim.slimmed, 0);
    },
  },
  {
    name: 'board row stub: more eligible stubs than BOARD_BODY_SLIM_CHUNK are fetched in several calls of at most the chunk size, and all are slimmed',
    async run() {
      const dir = tempDir();
      const storePath = path.join(dir, 'board.jsonl');
      const total = BOARD_BODY_SLIM_CHUNK * 2 + 7;
      const numbers = Array.from({ length: total }, (_, i) => i + 1);
      const wholes = new Map(numbers.map(n => [`k${n}`, wholeCoordinatorJob(n)]));
      await appendBoardListingRecords(storePath, numbers.map(n => coordinatorRow(n, wholes.get(`k${n}`), { job: boardStubJob(wholes.get(`k${n}`), stubBodyTrim(wholes.get(`k${n}`))) })), { now: T0 });
      const sources = { ready: async () => true, board: { store: 'x', scopeOf: () => 'board.jsonl', confirmed: async () => new Map() } };
      const calls = [];
      const result = await runBoardBodyTrimPass({
        storePath, sources, now: () => T0 + 1000, maxKeys: total - 3,
        fetchWholeJobs: async (rows) => { calls.push(rows.map(row => row.key)); return new Map(rows.map(row => [row.key, wholes.get(row.key)])); },
      });
      assert.deepEqual(calls.map(keys => keys.length), [BOARD_BODY_SLIM_CHUNK, BOARD_BODY_SLIM_CHUNK, 4]);
      assert.equal(new Set(calls.flat()).size, total - 3, 'no stub is asked for twice');
      assert.equal(result.slimmed, total - 3);
      assert.equal(result.slim.eligible, total);
      assert.equal(result.slim.requested, total - 3);
      assert.equal(result.slim.fetched, total - 3);
      assert.equal(result.slim.slimmed, total - 3);
      assert.equal(result.slim.remaining, 3);
      assert.equal(result.slim.missing + result.slim.notMatching + result.slim.nothingToSlim + result.slim.changed, 0);
      assert.equal(result.slim.failure, null);
    },
  },
  {
    name: 'board row stub: a failed later chunk stops the fetching and still slims the rows already fetched',
    async run() {
      const dir = tempDir();
      const storePath = path.join(dir, 'board.jsonl');
      const total = BOARD_BODY_SLIM_CHUNK + 5;
      const numbers = Array.from({ length: total }, (_, i) => i + 1);
      const wholes = new Map(numbers.map(n => [`k${n}`, wholeCoordinatorJob(n)]));
      await appendBoardListingRecords(storePath, numbers.map(n => coordinatorRow(n, wholes.get(`k${n}`), { job: boardStubJob(wholes.get(`k${n}`), stubBodyTrim(wholes.get(`k${n}`))) })), { now: T0 });
      const sources = { ready: async () => true, board: { store: 'x', scopeOf: () => 'board.jsonl', confirmed: async () => new Map() } };
      let calls = 0;
      const logged = [];
      const result = await runBoardBodyTrimPass({
        storePath, sources, now: () => T0 + 1000, log: line => logged.push(line),
        fetchWholeJobs: async (rows) => {
          calls += 1;
          if (calls > 1) throw new Error('boom');
          return new Map(rows.map(row => [row.key, wholes.get(row.key)]));
        },
      });
      assert.equal(calls, 2);
      assert.equal(result.slimmed, BOARD_BODY_SLIM_CHUNK);
      assert.deepEqual(result.failures, ['slim: boom']);
      assert.deepEqual(logged, ['slim: boom']);
      assert.equal(result.slim.failure, 'slim: boom');
      assert.equal(result.slim.fetched, BOARD_BODY_SLIM_CHUNK);
      assert.equal(result.slim.requested, total);
      assert.equal(result.slim.slimmed, BOARD_BODY_SLIM_CHUNK);
    },
  },
  {
    name: 'board row stub: a stub with nothing to slim is marked and not fetched again until its verdicts or scores change',
    async run() {
      const dir = tempDir();
      const storePath = path.join(dir, 'board.jsonl');
      const whole = wholeCoordinatorJob(1);
      const tiny = { matchScore: 60, careerSnapshotId: CAREER_A };
      await appendBoardListingRecords(storePath, [coordinatorRow(1, whole, {
        job: boardStubJob(whole, stubBodyTrim(whole)), verdicts: { m1: { state: 'filtered', careerSnapshotId: CAREER_A } }, scores: { [CAREER_A]: tiny },
      })], { now: T0 });
      const sources = { ready: async () => true, board: { store: 'x', scopeOf: () => 'board.jsonl', confirmed: async () => new Map() } };
      let calls = 0;
      const pass = at => runBoardBodyTrimPass({ storePath, sources, now: () => at, fetchWholeJobs: async () => { calls += 1; return new Map([['k1', whole]]); } });
      const first = await pass(T0 + 1000);
      assert.equal(first.slim.nothingToSlim, 1);
      assert.equal(first.slimmed, 0);
      assert.equal((await pass(T0 + 2000)).slim.skipped, 'none-eligible');
      assert.equal(calls, 1);
      const row = (await loadBoardListingState(storePath)).rows.get('k1');
      await appendBoardListingRecords(storePath, [boardRowRecord({ ...row, scores: { [CAREER_A]: { ...tiny, matchScore: 55 } } })], { now: T0 + 3000 });
      await pass(T0 + 4000);
      assert.equal(calls, 2);
    },
  },
  {
    name: 'board row stub: a stub whose whole job the fetch does not return is counted as missing, and a pass without a fetch says why it skipped',
    async run() {
      const dir = tempDir();
      const storePath = path.join(dir, 'board.jsonl');
      const whole = wholeCoordinatorJob(1);
      await appendBoardListingRecords(storePath, [coordinatorRow(1, whole, { job: boardStubJob(whole, stubBodyTrim(whole)) })], { now: T0 });
      const sources = { ready: async () => true, board: { store: 'x', scopeOf: () => 'board.jsonl', confirmed: async () => new Map() } };
      const result = await runBoardBodyTrimPass({ storePath, sources, now: () => T0 + 1000, fetchWholeJobs: async () => new Map() });
      assert.equal(result.slimmed, 0);
      assert.deepEqual(result.failures, []);
      assert.deepEqual(result.slim, {
        skipped: null, eligible: 1, requested: 1, fetched: 0, missing: 1, notMatching: 0, nothingToSlim: 0, changed: 0, slimmed: 0, remaining: 0, failure: null,
      });
      assert.equal((await runBoardBodyTrimPass({ storePath, sources, now: () => T0 + 2000 })).slim.skipped, 'no-fetch');
      assert.equal((await runBoardBodyTrimPass({ storePath, sources, overrideActive: true, fetchWholeJobs: async () => new Map() })).slim.skipped, 'override');
      assert.equal((await runBoardBodyTrimPass({ storePath, sources: { ...sources, ready: async () => false }, fetchWholeJobs: async () => new Map() })).slim.skipped, 'not-ready');
    },
  },
  {
    name: 'board row stub: the rebuilt detail is what boardRestoredStubRowDetail returns, and null when a listed field is gone from the whole job',
    async run() {
      const whole = wholeCoordinatorJob(3);
      const row = coordinatorRow(3, whole);
      const slim = boardSlimStubRowDetail(row, whole);
      const stub = { ...row, verdicts: slim.verdicts, scores: slim.scores, job: boardStubJob(whole, { ...stubBodyTrim(whole), rowDetail: slim.rowDetail }) };
      assert.deepEqual(boardRestoredStubRowDetail(stub, whole), { verdicts: row.verdicts, scores: { [CAREER_A]: row.scores[CAREER_A], [CAREER_B]: row.scores[CAREER_B] } });
      const { reasoning: _reasoning, ...missing } = whole;
      assert.equal(boardRestoredStubRowDetail(stub, missing), null);
      assert.deepEqual(boardRestoredStubRowDetail({ ...row, job: boardStubJob(whole, stubBodyTrim(whole)) }, whole), { verdicts: row.verdicts, scores: row.scores });
    },
  },
];

/**
 * The owner scenario up to the point where B connects: a Coordinator listing pair hidden for A, then stubbed.
 * `restore(rows, memory)` answers deps.restoreBodies (every call is recorded in `restoreCalls`).
 */
async function stubbedCoordinatorBoard(dir, { filterFor = {}, restore }) {
  const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
  const memory = memoryBoardStore();
  const restoreCalls = [];
  const restoreOptions = [];
  const b = coordinatorBoard({
    streamRoot: path.join(dir, 'streams'), storePath, filterFor,
    restoreBodies: async (rows, options) => { restoreCalls.push(rows.map(row => row.key)); restoreOptions.push(options); return restore(rows, memory, options); },
  });
  await b.append([
    { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
    { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
    { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {}, B: {} } },
  ]);
  await b.untilDone(['A']);
  memory.push(await b.load(), T0 + 40);
  assert.equal((await runBoardBodyTrimPass({ storePath, sources: memory.sources, protectedKeys: [], now: () => T0 + 50 })).stubbed, 2);
  assert.deepEqual(restoreCalls, [], 'nothing is fetched while only A is connected');
  const saved = [];
  const save = b.deps.save;
  b.deps.save = async (records) => { saved.push(...records); return save(records); };
  return { b, memory, restoreCalls, restoreOptions, saved, storePath };
}
const positionsOf = state => JSON.stringify([...state.positions.entries()]);

/**
 * The held stubs of `state` as nested stubs: each pushed job is itself text-trimmed to the job stream (the shape rows
 * trimmed before stubs existed have), and `memory` holds that trimmed job as the Board's push. Returns the rows.
 */
async function nestedStubRows(state, memory) {
  return [...state.rows.values()].filter(row => row.job?.bodyTrim?.rowDetail).map((row) => {
    const trimmed = boardTrimmedJob(JSON.parse(memory.pushed.get(row.job.bodyTrim.from.jobSha).text), {
      v: 1, from: { kind: 'stream', store: 'stream-store', relPath: '2026-11-27/coord-1.jsonl', contentSha256: 'c'.repeat(64), offset: 0, end: 100 }, at: T0,
    });
    const text = JSON.stringify(trimmed);
    const jobSha = sha256(text);
    memory.pushed.set(jobSha, { text, at: T0 + 40 });
    return { ...row, job: boardStubJob(trimmed, { ...row.job.bodyTrim, nested: true, jobMark: boardListingMark(trimmed), from: { ...row.job.bodyTrim.from, jobSha } }) };
  });
}

slimTests.push(
  {
    name: 'board row stub (intake): a held stub with rowDetail is restored in one batched call, and its kept score reaches the card whole',
    async run() {
      const dir = tempDir();
      try {
        const { b, restoreCalls, storePath } = await stubbedCoordinatorBoard(dir, { restore: (rows, memory) => restoreBoardRowBodies(rows, { client: memory.client }) });
        const held = await b.load();
        const slimKeys = [...held.rows.values()].filter(row => row.job?.bodyTrim?.rowDetail).map(row => row.key);
        assert.equal(slimKeys.length, 2, 'both hidden listings carry slimmed detail');
        for (const key of slimKeys) assert.equal(held.rows.get(key).scores[CAREER_A].fitAssessment, undefined, 'the stored score is the slim form');
        await b.untilDone(['A', 'B']);
        assert.deepEqual(restoreCalls.map(keys => [...keys].sort()), [[...slimKeys].sort()], 'one batched call, for exactly the rows with rowDetail');
        const after = await loadBoardListingState(storePath);
        for (const key of slimKeys) {
          const row = after.rows.get(key);
          assert.deepEqual(row.scores[CAREER_A], { matchScore: 60, careerSnapshotId: CAREER_A, ...judgement }, 'A\'s kept score is whole');
          assert.equal(row.scores[CAREER_B].matchScore, 82);
          assert.deepEqual(row.job.fitAssessment, judgement.fitAssessment);
          assert.deepEqual(row.job.requirementAssessments, judgement.requirementAssessments);
          assert.equal(row.job.snippet, LONG);
        }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub (intake): when the batched restore fails, the step rejects with BODY_RESTORE_PENDING before judging, saving a row or moving a position; the next step goes through',
    async run() {
      const dir = tempDir();
      try {
        let mode = 'offline';
        const { b, restoreCalls, saved, storePath } = await stubbedCoordinatorBoard(dir, {
          restore: (rows, memory) => {
            if (mode === 'offline') throw new Error('offline');
            if (mode === 'incomplete') return { restored: new Map(), unavailable: rows.map(row => row.key), details: new Map() };
            return restoreBoardRowBodies(rows, { client: memory.client });
          },
        });
        const before = await loadBoardListingState(storePath);
        const worked = { ...b.calls };
        for (const reason of ['offline', 'incomplete']) {
          mode = reason;
          await assert.rejects(b.untilDone(['A', 'B']), error => error.code === 'BODY_RESTORE_PENDING', reason);
          assert.deepEqual(saved.filter(record => record.t === 'row' || record.t === 'pos'), [], `${reason}: no row and no position is saved`);
          assert.deepEqual(b.calls, worked, `${reason}: nothing is judged`);
          const after = await loadBoardListingState(storePath);
          assert.equal(positionsOf(after), positionsOf(before), `${reason}: no stream position moved`);
          assert.equal(JSON.stringify([...after.rows.entries()]), JSON.stringify([...before.rows.entries()]), `${reason}: rows are unchanged`);
          assert.equal([...after.rows.values()].some(row => row.job?.bodyTrim?.unavailable), false, 'rows are not marked unavailable');
        }
        assert.equal(restoreCalls.length, 2);
        mode = 'online';
        await b.untilDone(['A', 'B']);
        assert.equal(restoreCalls.length, 3);
        const done = await loadBoardListingState(storePath);
        assert.equal([...done.rows.values()].every(row => row.verdicts.B?.state === 'scored'), true, 'B is judged once the fetch works');
        assert.ok(b.calls.score > worked.score);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub (intake): the batched restore asks for details only',
    async run() {
      const dir = tempDir();
      try {
        const { b, restoreCalls, restoreOptions } = await stubbedCoordinatorBoard(dir, { restore: (rows, memory, options) => restoreBoardRowBodies(rows, { client: memory.client, ...options }) });
        await b.untilDone(['A', 'B']);
        assert.equal(restoreCalls.length, 1);
        assert.deepEqual(restoreOptions, [{ detailsOnly: true }]);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub (intake): a nested stub\'s verdicts and scores come back without its text; the stream and archive are never queried',
    async run() {
      const dir = tempDir();
      try {
        const { b, memory, restoreCalls, restoreOptions, storePath } = await stubbedCoordinatorBoard(dir, { restore: (rows, mem, options) => restoreBoardRowBodies(rows, { client: mem.client, ...options }) });
        const nested = await nestedStubRows(await b.load(), memory);
        await appendBoardListingRecords(storePath, nested.map(row => boardRowRecord(row)), { now: T0 + 100 });
        const held = [...(await b.load()).rows.values()];
        assert.equal(held.length, 2);
        for (const row of held) assert.equal(row.job.bodyTrim.nested, true, 'both rows are nested stubs');
        memory.queries.length = 0;
        await b.untilDone(['A', 'B']);
        assert.equal(restoreCalls.length, 1, 'one batched call');
        assert.deepEqual(restoreOptions, [{ detailsOnly: true }]);
        assert.deepEqual(memory.queries.map(query => query.kind), ['-- hot_board_records:job-restore'], 'only the Board query ran');
        const after = await loadBoardListingState(storePath);
        for (const key of held.map(row => row.key)) {
          const row = after.rows.get(key);
          assert.deepEqual(row.scores[CAREER_A], { matchScore: 60, careerSnapshotId: CAREER_A, ...judgement }, 'A\'s kept score is whole');
          assert.equal(row.scores[CAREER_B].matchScore, 82);
          assert.equal(row.verdicts.B?.state, 'scored');
        }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub: restoreBoardRowBodies with detailsOnly returns a nested stub\'s details from the Board query alone',
    async run() {
      const dir = tempDir();
      try {
        const { b, memory } = await stubbedCoordinatorBoard(dir, { restore: () => { throw new Error('must not be called'); } });
        const plain = [...(await b.load()).rows.values()];
        const wholeDetails = (await restoreBoardRowBodies(plain, { client: memory.client })).details;
        assert.equal(wholeDetails.size, 2);
        const nested = await nestedStubRows(await b.load(), memory);
        memory.queries.length = 0;
        const result = await restoreBoardRowBodies(nested, { client: memory.client, detailsOnly: true });
        assert.deepEqual(memory.queries.map(query => query.kind), ['-- hot_board_records:job-restore'], 'no archive or stream query');
        assert.deepEqual([...result.details.keys()].sort(), nested.map(row => row.key).sort());
        for (const row of nested) {
          assert.deepEqual(result.details.get(row.key), wholeDetails.get(row.key));
          assert.deepEqual(result.details.get(row.key).scores[CAREER_A].fitAssessment, judgement.fitAssessment);
        }
        assert.equal(result.restored.size, 0);
        assert.equal(result.unavailable.size, 0);
        // Without the option the same rows need the stream's text, which this client cannot answer.
        await assert.rejects(restoreBoardRowBodies(nested, { client: memory.client }));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub (intake): stubs without rowDetail never call restoreBodies',
    async run() {
      const dir = tempDir();
      try {
        const { b, restoreCalls } = await stubbedCoordinatorBoard(dir, { filterFor: { a: ['Engineer 1', 'Engineer 2'] }, restore: () => { throw new Error('must not be called'); } });
        const held = [...(await b.load()).rows.values()];
        assert.equal(held.length, 2);
        for (const row of held) {
          assert.equal(boardJobStubbed(row.job), true);
          assert.equal(row.job.bodyTrim.rowDetail, undefined);
        }
        await b.untilDone(['A', 'B']);
        assert.deepEqual(restoreCalls, []);
        assert.equal([...(await b.load()).rows.values()].every(row => row.verdicts.B?.state === 'scored'), true, 'B is judged as before');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
);

export default [
  ...slimTests,
  {
    name: 'board row stub: the record set keeps each confirmed row\'s push time, a checkpoint pushes during the session, and only rows a query confirmed count',
    async run() {
      await withHotBoard(async ({ storePath, spec, client }) => {
        assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'bigquery');
        assert.equal(isBoardListingStoreInBigQuery(storePath), true);
        await appendBoardListingRecords(storePath, [soloRow(1, 'filtered'), soloRow(2, 'scored', 60)], { now: T0 });
        assert.equal((await boardListingConfirmedJobs(storePath)).size, 0, 'nothing pushed yet');
        const first = await checkpointBoardListingStore(storePath, { client });
        assert.equal(first.outcome, 'checkpointed');
        assert.ok(fs.existsSync(storePath), 'the file stays: the Board is still open');
        assert.equal(isBoardListingStoreInBigQuery(storePath), true);
        const state = await loadBoardListingState(storePath);
        const confirmed = await boardListingConfirmedJobs(storePath);
        for (const key of ['k1', 'k2']) {
          const sha = boardJobSha(state.rows.get(key).job);
          const row = client.rows.find(item => item.record_type === 'job' && item.record_id === sha);
          assert.ok(row, 'the job record is in hot_board_records');
          assert.equal(confirmed.get(sha), Date.parse(row.recorded_at), 'its push time is the row\'s recorded_at');
        }
        // A push whose load fails confirms nothing: the new row is only queued.
        await appendBoardListingRecords(storePath, [soloRow(3, 'filtered')], { now: T0 + 10 });
        client.failLoad = () => new Error('load failed');
        assert.equal((await checkpointBoardListingStore(storePath, { client })).outcome, 'kept');
        client.failLoad = null;
        const k3 = boardJobSha((await loadBoardListingState(storePath)).rows.get('k3').job);
        assert.equal((await boardListingConfirmedJobs(storePath)).has(k3), false, 'queued in the outbox, not confirmed');
        // The quit pushes the rest; a restart rebuilds from BigQuery and keeps every push time.
        assert.equal((await releaseBigQueryRecordSet(spec, { client })).outcome, 'pushed');
        const atQuit = await boardListingConfirmedJobs(storePath);
        // Without the kept copy the Board comes back from BigQuery.
        fs.rmSync(storePath);
        assert.ok(atQuit.has(k3));
        __resetBoardListingRecordSetsForTests();
        assert.equal((await ensureBoardListingStore(storePath, { client })).source, 'bigquery');
        assert.deepEqual([...(await boardListingConfirmedJobs(storePath))].sort(), [...atQuit].sort(), 'a rebuild keeps the push times it had');
        // A record whose rebuilt text differs from the manifest's (a newer version) has no push time until it is confirmed.
        const stateFile = JSON.parse(fs.readFileSync(recordSetStateFile(spec), 'utf8'));
        assert.ok(Object.values(stateFile.manifest).every(entry => Number.isFinite(entry.at)));
      });
    },
  },
  {
    name: 'board row stub: a trim pass keeps only a stub of hidden rows BigQuery holds; shown and protected rows stay whole; the job comes back in one day-pruned query after the next quit tombstones it',
    async run() {
      await withHotBoard(async ({ storePath, spec, client }) => {
        await ensureBoardListingStore(storePath, { client });
        const rows = [soloRow(1, 'filtered'), soloRow(2, 'scored', 60), soloRow(3, 'scored', 80), soloRow(4, 'scored', 55),
          // H1: a capped card (raw score 75, shown score 65) is hidden, like any card shown below 70.
          soloRow(5, 'scored', 65, { add: { rawScore: 75, scoreStatus: 'capped' } })];
        await appendBoardListingRecords(storePath, rows, { now: T0 });
        const before = structuredClone(await loadBoardListingState(storePath));
        assert.equal(boardRowShown(before.rows.get('k5')), false, 'H1: the shown score decides');
        assert.deepEqual(boardShownRows(before).rows.map(row => row.listingStreamKey), ['k3']);
        // Not pushed yet: nothing to stub.
        const sources = createBoardBodySources({ client });
        assert.equal((await runBoardBodyTrimPass({ storePath, sources, protectedKeys: ['k4'], now: () => T0 + 5 })).trimmed, 0);
        await checkpointBoardListingStore(storePath, { client });
        const result = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: ['k4'], now: () => T0 + 6 });
        assert.deepEqual([result.trimmed, result.stubbed, result.unconfirmedChars], [3, 3, 0], result.failures.join('; '));
        const after = await loadBoardListingState(storePath);
        assert.ok(after.liveBytes < before.liveBytes - 3 * 2000, 'the stubs free their jobs\' space');
        for (const key of ['k1', 'k2', 'k5']) {
          const row = after.rows.get(key);
          const was = before.rows.get(key);
          assert.equal(boardJobStubbed(row.job), true);
          assert.ok(lineBytes(row) < 1024, `a stub line is about 0.5 KB (${lineBytes(row)} B)`);
          assert.deepEqual({ ...row, job: undefined, textCut: undefined }, { ...was, job: undefined, textCut: undefined }, 'every row field except textCut stays as it was');
          assert.equal(was.textCut, undefined, 'a whole row has no textCut');
          assert.deepEqual(row.textCut, boardTextCutOf(was.job) ?? undefined);
          assert.equal(row.job.matchScore, was.job.matchScore);
          assert.equal(row.job.bodyTrim.from.jobSha, boardJobSha(was.job));
          assert.deepEqual([row.job.title, row.job.company, row.job.url], [was.job.title, was.job.company, was.job.url]);
          assert.equal(boardRowShown(row), boardRowShown(was), 'visibility does not change');
        }
        assert.deepEqual(after.rows.get('k5').job.rawScore, 75);
        assert.deepEqual(after.rows.get('k3'), before.rows.get('k3'), 'a shown row stays whole');
        assert.deepEqual(after.rows.get('k4'), before.rows.get('k4'), 'a row with a card stays whole');
        assert.deepEqual(boardShownRows(after), boardShownRows(before), 'the window gets the same cards and hidden keys');
        assert.equal(summarizeBoardListingState(after).bodyStubbed, 3);

        // The quit pushes the stubs and tombstones the old job records; nothing is deleted from the table.
        assert.equal((await releaseBigQueryRecordSet(spec, { client })).outcome, 'pushed');
        const k2Sha = boardJobSha(before.rows.get('k2').job);
        assert.ok(client.rows.some(row => row.record_id === k2Sha && row.deleted === true), 'a tombstone for the replaced job');
        assert.ok(client.rows.some(row => row.record_id === k2Sha && typeof row.text === 'string'), 'its text row is still in the table');
        __resetBoardListingRecordSetsForTests();
        await ensureBoardListingStore(storePath, { client });
        const restarted = await loadBoardListingState(storePath);
        assert.deepEqual([...restarted.rows.values()].map(stripAt), [...after.rows.values()].map(stripAt), 'a restart shows the same record');
        client.queries.length = 0;
        const back = await restoreBoardRowBodies(['k1', 'k2', 'k5'].map(key => restarted.rows.get(key)), { client });
        assert.deepEqual([...back.unavailable], []);
        for (const key of ['k1', 'k2', 'k5']) assert.deepEqual(back.restored.get(key), before.rows.get(key).job, 'the whole job, exactly');
        const asked = client.queries.filter(query => query.kind === '-- hot_board_records:job-restore');
        assert.equal(asked.length, 1, 'one query for the batch');
        assert.deepEqual(asked[0].params.days, [isoDay(after.rows.get('k2').job.bodyTrim.from.pushedAt)]);
        assert.equal(asked[0].params.scope, spec.scope);
      });
    },
  },
  {
    name: 'board row stub: a hidden row whose job no longer gives its mark (description fetched later) becomes a stub carrying its job\'s mark, and comes back whole; the archive never trims it',
    async run() {
      await withHotBoard(async ({ storePath, spec, client }) => {
        await ensureBoardListingStore(storePath, { client });
        // 2026-12-04 report: 727 of 731 hidden rows holding text were never trimmed, their job enriched after the read.
        const enriched = soloRow(1, 'scored', 60);
        enriched.job = { ...enriched.job, description: `${LONG} fetched later` };
        assert.notEqual(boardListingMark(enriched.job), enriched.mark);
        await appendBoardListingRecords(storePath, [enriched], { now: T0 });
        const before = structuredClone(await loadBoardListingState(storePath));
        const sources = createBoardBodySources({ client });
        await checkpointBoardListingStore(storePath, { client });
        const result = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 6 });
        assert.deepEqual([result.trimmed, result.stubbed], [1, 1], result.failures.join('; '));
        const after = await loadBoardListingState(storePath);
        const stub = after.rows.get('k1');
        assert.equal(boardJobStubbed(stub.job), true);
        assert.equal(stub.mark, enriched.mark, 'the row keeps its listing mark');
        assert.equal(stub.job.bodyTrim.mark, enriched.mark);
        assert.equal(stub.job.bodyTrim.jobMark, boardListingMark(enriched.job), 'the stub carries its job\'s own mark');
        assert.equal((await releaseBigQueryRecordSet(spec, { client })).outcome, 'pushed');
        __resetBoardListingRecordSetsForTests();
        await ensureBoardListingStore(storePath, { client });
        const restarted = await loadBoardListingState(storePath);
        const back = await restoreBoardRowBodies([restarted.rows.get('k1')], { client });
        assert.deepEqual([...back.unavailable], []);
        assert.deepEqual(back.restored.get('k1'), before.rows.get('k1').job, 'the whole job, exactly');
        // A row with an ordinary stub keeps no jobMark.
        const plain = soloRow(2, 'filtered');
        await appendBoardListingRecords(storePath, [plain], { now: T0 + 10 });
        await checkpointBoardListingStore(storePath, { client });
        assert.equal((await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 20 })).stubbed, 1);
        assert.equal('jobMark' in (await loadBoardListingState(storePath)).rows.get('k2').job.bodyTrim, false);
      });
    },
  },
  {
    name: 'board row stub: the step handler pushes the Board during the session when enough hidden text is unconfirmed, stubs it, and only then stops at the cap',
    async run() {
      await withHotBoard(async ({ dir, storePath, client }) => {
        configureSharedAppDataRoot(dir);
        try {
          const canvasFilePath = path.join(dir, 'job-board.json');
          await ensureBoardListingStore(storePath, { client });
          await appendBoardListingRecords(storePath, [soloRow(1, 'filtered'), soloRow(2, 'scored', 60), soloRow(3, 'scored', 90)], { now: T0 });
          const handlers = new Map();
          const checkpoints = [];
          registerBoardIntakeHandlers({
            handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null,
            boardBodySources: () => createBoardBodySources({ client }),
            boardCheckpoint: async (target) => { const result = await checkpointBoardListingStore(target, { client }); checkpoints.push(result.outcome); return result; },
            boardCheckpointMinChars: 1000,
            boardUnshownMaxAgeMs: null, // fixed past dates: no 7-day expiry (board-listing-expiry.js)
          });
          const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });
          const first = await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
          assert.equal(first.capacity.stopAtCap, false, 'no stubs yet: the ceiling applies (a Board never opens full)');
          const run = boardBodyTrimRunning(storePath);
          const result = await run;
          assert.deepEqual(checkpoints, ['checkpointed'], 'pushed during the session, once');
          assert.equal(result.stubbed, 2, (result.failures || []).join('; '));
          assert.ok(fs.existsSync(storePath), 'the Board stays open');
          const second = await call('board-intake-step', { streamIds: [] });
          assert.equal(second.capacity.stopAtCap, true, 'stubs are made: the stop at the cap is on');
          assert.equal(second.summary.bodyStubbed, 2);
        } finally { configureSharedAppDataRoot(null); }
      });
    },
  },
  {
    name: 'board row stub: the restore query reads the base table with QUALIFY on the pinned days, and is in the dry-run list',
    run() {
      const sql = BOARD_JOB_RESTORE_SQL('`hot_board_records`');
      assert.match(sql, /QUALIFY ROW_NUMBER\(\) OVER \(PARTITION BY dedup_key ORDER BY ingested_at\) = 1/u);
      assert.match(sql, /DATE\(recorded_at\) IN UNNEST\(@days\)/u);
      assert.doesNotMatch(sql, /_dedup/u);
      assert.doesNotMatch(sql, /\bSELECT \*/u);
      const queries = boardBodyQueries({ tableRef: table => `\`${table}\`` });
      assert.equal(queries.boardJobRestore.query, sql);
    },
  },
  {
    name: 'board row stub: a stub whose text is gone or changed is unavailable, a hung restore times out, and a stubbed row is judged only after its job came back',
    async run() {
      const dir = tempDir();
      try {
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        await appendBoardListingRecords(storePath, [soloRow(1, 'scored', 60), soloRow(2, 'scored', 50)], { now: T0 });
        const memory = memoryBoardStore();
        memory.push(await loadBoardListingState(storePath), T0 + 1000);
        const whole = structuredClone(await loadBoardListingState(storePath));
        assert.equal((await runBoardBodyTrimPass({ storePath, sources: memory.sources, protectedKeys: [], now: () => T0 + 2000 })).stubbed, 2);
        const stubs = [...(await loadBoardListingState(storePath)).rows.values()];
        // k2's record holds other text under its id: not accepted.
        const k2 = stubs.find(row => row.key === 'k2').job.bodyTrim.from.jobSha;
        memory.pushed.set(k2, { ...memory.pushed.get(k2), text: JSON.stringify({ ...whole.rows.get('k2').job, title: 'Other' }) });
        const back = await restoreBoardRowBodies(stubs, { client: memory.client });
        assert.deepEqual([...back.restored.keys()], ['k1']);
        assert.deepEqual([...back.unavailable], ['k2']);
        memory.client.hang = true;
        await assert.rejects(restoreBoardRowBodies(stubs, { client: memory.client, timeoutMs: 20 }), /timed out/u);
        memory.client.hang = false;
        // A re-judge of every kept listing fetches the stubs back first and judges whole jobs.
        const judged = [];
        let clock = T0 + 3000;
        const deps = {
          loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }), hasDescription: () => true, filterLanguage: jobs => jobs,
          evaluate: async ({ jobs }) => { judged.push(...jobs.map(j => j.snippet)); return { accepted: jobs.map((j, index) => ({ index, job: j })), filtered: [], wrongRole: [] }; },
          score: async ({ jobs }) => jobs.map(j => ({ ...j, matchScore: 61 })),
          restoreBodies: rows => restoreBoardRowBodies(rows, { client: memory.client }),
          save: records => appendBoardListingRecords(storePath, records, { now: (clock += 1) }),
        };
        const step = await runBoardReevaluationStep({ state: await loadBoardListingState(storePath), select: row => row.state === 'scored', careerSnapshotId: CAREER_A, deps });
        assert.equal(step.counts.read, 1, 'k2 is unavailable and left as it is');
        assert.deepEqual(judged, [LONG], 'judged on the whole job');
        const after = await loadBoardListingState(storePath);
        assert.equal(boardJobBodyTrimmed(after.rows.get('k1').job), false, 'judged again, the job is new: saved whole until a push confirms it');
        assert.ok(after.rows.get('k2').job.bodyTrim.unavailable);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub (owner scenario): a listing hidden and stubbed for A; B, connected later with an overlapping role, is judged on the full stream copy, gets its own verdict, and the card is what it is without stubs',
    async run() {
      for (const variant of ['ruled out', 'below 70']) {
        const dir = tempDir();
        try {
          const outcome = async (stub) => {
            const root = path.join(dir, stub ? 'stub' : 'plain');
            const storePath = boardListingStorePath(path.join(root, 'canvas.json'), 'board-1');
            fs.mkdirSync(root, { recursive: true });
            let restoreCalls = 0;
            const memory = memoryBoardStore();
            const b = coordinatorBoard({
              streamRoot: path.join(root, 'streams'), storePath,
              filterFor: variant === 'ruled out' ? { a: ['Engineer 1'] } : {},
              restoreBodies: (rows) => { restoreCalls += 1; return restoreBoardRowBodies(rows, { client: memory.client }); },
            });
            let slimmedRows = 0;
            await b.append([
              { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
              { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
              { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {}, B: {} } },
            ]);
            await b.untilDone(['A']);
            for (const row of (await b.load()).rows.values()) assert.equal(boardRowShown(row), false);
            if (stub) {
              memory.push(await b.load(), T0 + 40);
              assert.equal((await runBoardBodyTrimPass({ storePath, sources: memory.sources, protectedKeys: [], now: () => T0 + 50 })).stubbed, 2);
              slimmedRows = [...(await b.load()).rows.values()].filter(row => row.job?.bodyTrim?.rowDetail).length;
              const stubbed = [...(await b.load()).rows.values()][0];
              assert.equal(boardJobStubbed(stubbed.job), true);
              assert.equal(stubbed.verdicts.A.state, variant === 'ruled out' ? 'filtered' : 'scored', 'A\'s verdict is kept on the stub');
            }
            const steps = await b.untilDone(['A', 'B']);
            const state = await b.load();
            return { steps, state, row: [...state.rows.values()][0], restoreCalls, slimmedRows, calls: b.calls };
          };
          const plain = await outcome(false);
          const stubbed = await outcome(true);
          assert.equal(plain.restoreCalls, 0, 'no stubs, no fetch');
          if (variant === 'below 70') assert.ok(stubbed.slimmedRows > 0, 'a stub with kept scores carries bodyTrim.rowDetail');
          assert.equal(stubbed.restoreCalls, stubbed.slimmedRows > 0 ? 1 : 0, 'one batched fetch when a held stub carries rowDetail, none otherwise');
          assert.equal(stubbed.steps, plain.steps, 'the same number of steps');
          assert.deepEqual(stubbed.calls, plain.calls, 'the same judging work');
          assert.equal(stubbed.row.verdicts.B.state, 'scored');
          assert.equal(stubbed.row.scores[CAREER_B].matchScore, 82);
          assert.equal(stubbed.row.verdicts.A.state, variant === 'ruled out' ? 'filtered' : 'scored', 'A keeps its own verdict');
          assert.equal(boardRowShown(stubbed.row), true);
          assert.equal(stubbed.row.job.snippet, LONG, 'the card has the full listing');
          assert.equal(stubbed.row.job.bodyTrim, undefined);
          assert.equal(stripAt(stubbed.row), stripAt(plain.row), 'the row is what it is without stubs');
          assert.deepEqual(boardShownRows(stubbed.state).rows, boardShownRows(plain.state).rows, 'the same cards');
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
    },
  },
  {
    name: 'board row stub: a member outcome on a stubbed Coordinator row keeps the new origin (bodyTrim.overlay), so its restore is the job the same outcome gives without stubs',
    async run() {
      const dir = tempDir();
      try {
        const outcome = async (stub) => {
          const root = path.join(dir, stub ? 'stub' : 'plain');
          const storePath = boardListingStorePath(path.join(root, 'canvas.json'), 'board-1');
          fs.mkdirSync(root, { recursive: true });
          // A scores 60 (the origin), B rules the listing out: hidden either way.
          const b = coordinatorBoard({ streamRoot: path.join(root, 'streams'), storePath, filterFor: { b: ['Engineer 1'] } });
          await b.append([
            { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
            { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
          ]);
          await b.untilDone(['A', 'B']);
          const [held] = (await b.load()).rows.values();
          assert.equal(held.originMemberId, 'A');
          assert.equal(boardRowShown(held), false);
          const memory = memoryBoardStore();
          if (stub) {
            memory.push(await b.load(), T0 + 40);
            assert.equal((await runBoardBodyTrimPass({ storePath, sources: memory.sources, protectedKeys: [], now: () => T0 + 50 })).stubbed, 1);
          }
          // The search's own screen drops A for its settings: B, which ruled the listing out, is now the origin.
          await b.append([{ type: 'member-outcomes', key: held.key, runId: 'run-c', sourceId: 'indeed', members: { A: { drop: 'cap' } } }], T0 + 60);
          await b.untilDone(['A', 'B']);
          const [row] = (await b.load()).rows.values();
          const whole = stub ? (await restoreBoardRowBodies([row], { client: memory.client })).restored.get(row.key) : row.job;
          return { row, whole };
        };
        const plain = await outcome(false);
        const stubbed = await outcome(true);
        assert.equal(plain.row.state, 'filtered');
        assert.equal(plain.row.originMemberId, 'B');
        assert.equal(boardJobStubbed(stubbed.row.job), true, 'the row stays a stub');
        assert.ok(stubbed.row.job.bodyTrim.overlay, 'what the outcome changed is kept with the stub');
        assert.equal(stubbed.row.job.matchScore, plain.row.job.matchScore, 'the stub reads the new origin\'s score');
        assert.deepEqual(stubbed.whole, plain.whole, 'the restored job is the one the same outcome gives without stubs (not A\'s old job)');
        assert.equal(stubbed.whole.preferenceAssessment.by, 'b');
        assert.equal(stubbed.whole.snippet, LONG);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub: cards deleted through one Combine drop their rows and free their space; a card on the canvas is never dropped; the window learns the dropped keys (D1)',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = boardListingStorePath(canvasFilePath, 'board-1');
        await appendBoardListingRecords(storePath, [soloRow(1, 'scored', 80), soloRow(2, 'scored', 85), soloRow(3, 'scored', 60)], { now: T0 });
        const state = await loadBoardListingState(storePath);
        assert.deepEqual(boardDeletedRowRecords(state, ['stream:k1', 'stream:k2'], { protectedKeys: ['k2'] }).map(record => [record.key, record.state, record.reason, record.job]),
          [['k1', 'dropped', 'deleted', undefined]]);
        const handlers = new Map();
        registerBoardIntakeHandlers({
          handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null,
          boardBodySources: () => null,
        });
        const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });
        const before = (await loadBoardListingState(storePath)).liveBytes;
        // Deleted, but not through a Combine yet: nothing is dropped (an Undo still finds the row).
        await call('board-intake-step', { streamIds: [], deletedKeys: ['stream:k1'], deletedSettledKeys: [] });
        assert.equal((await loadBoardListingState(storePath)).rows.get('k1').state, 'scored');
        await call('board-intake-step', { streamIds: [], deletedKeys: ['stream:k1'], deletedSettledKeys: ['stream:k1'], trim: { protectedKeys: [], overrideActive: false } });
        const after = await loadBoardListingState(storePath);
        assert.deepEqual([after.rows.get('k1').state, after.rows.get('k1').reason, after.rows.get('k1').job], ['dropped', 'deleted', null]);
        assert.ok(after.liveBytes < before - 2000, 'its space is freed');
        const window = await call('board-intake-state', { includeRows: true });
        assert.deepEqual(window.deletedRowKeys, ['k1']);
        setJobBoardIntakeState('board-1', window);
        assert.deepEqual([...jobBoardIntakeDeletedRowKeys('board-1')], ['k1'], 'the Combine keeps a card brought back for it from its own data');
        forgetJobBoardIntake('board-1');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub (simulation): 30 days at the measured rates (208 MB start, 3.8k keys a day, 13-20 KB a row): a user who deletes cards is never stuck full, one who deletes none gets one toast and waiting listings, nothing is lost, and waiting listings drain after an outage',
    async run() {
      // Scaled 1:100 in keys (each row keeps its real size): the 160 MB cap is 1.6 MB, 3.8k keys a day are 38.
      const SCALE = 100;
      const CAP = Math.round(160 * 1024 * 1024 / SCALE);
      const CEILING = Math.round(240 * 1024 * 1024 / SCALE);
      const CHECKPOINT_CHARS = Math.round(16 * 1024 * 1024 / SCALE);
      const BODY = 'Owns SQL models, dashboards and pipelines with the analytics team. '.repeat(200); // about 13 KB
      const big = n => ({ ...job(n), snippet: BODY });
      const report = [];
      // Who deletes cards, when BigQuery is reachable, and how long the run is. The no-deletion user on a reachable
      // BigQuery runs on until the cap (about 2.5 months) so its one toast is seen; its first 30 days are reported too.
      const scenarios = [
        { scenario: 'open for 30 days', deletes: true, days: 30, down: () => false },
        { scenario: 'quit every night', deletes: true, days: 30, down: () => false, quit: true },
        { scenario: 'BigQuery down on days 10-13', deletes: true, days: 30, down: day => day >= 10 && day < 14 },
        { scenario: 'no deletions, open until full', deletes: false, days: 120, down: () => false, untilFull: true },
        { scenario: 'no deletions, BigQuery never reachable', deletes: false, days: 30, down: () => true },
      ];
      const mb = bytes => Math.round(bytes * SCALE / 1048576);
      for (const { scenario, deletes, days, down, quit = false, untilFull = false } of scenarios) {
        const dir = tempDir();
        try {
          const streamRoot = path.join(dir, 'streams');
          const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
          const memory = memoryBoardStore();
          let clock = T0;
          // Outcomes by key: 2 % shown (85), 30 % scored below 70 (55), 50 % ruled out, 18 % the wrong role (dropped).
          const fate = n => { const r = (n * 2654435761) % 100; return r < 2 ? 'shown' : r < 32 ? 'low' : r < 82 ? 'filtered' : 'role'; };
          const numberOf = j => Number(j.title.split(' ')[1]);
          const deps = {
            readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
            loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
            hasDescription: () => true, filterLanguage: jobs => jobs,
            evaluate: async ({ jobs }) => ({
              accepted: jobs.map((j, index) => ({ index, job: { ...j, preferenceAssessment: { status: 'accepted' } } })).filter(item => ['shown', 'low'].includes(fate(numberOf(item.job)))),
              filtered: jobs.map((j, index) => ({ index, job: { ...j, preferenceAssessment: { status: 'filtered', notes: 'p'.repeat(1500) } } })).filter(item => fate(numberOf(item.job)) === 'filtered'),
              wrongRole: jobs.map((j, index) => (fate(numberOf(j)) === 'role' ? index : -1)).filter(index => index >= 0),
            }),
            score: async ({ jobs }) => jobs.map(j => ({ ...j, matchScore: fate(numberOf(j)) === 'shown' ? 85 : 55, careerSnapshotId: CAREER_A, ...judgement })),
            save: records => appendBoardListingRecords(storePath, records, { now: (clock += 1) }),
          };
          // Today's Board: 2.08 MB (208 MB / 100), written before the new build, so never pushed.
          let n = 0;
          const seed = [];
          while (seed.reduce((sum, row) => sum + lineBytes(row), 0) < 208 * 1024 * 1024 / SCALE) {
            n += 1;
            const f = fate(n);
            if (f === 'role') continue;
            const base = big(n);
            seed.push({ t: 'row', key: `k${n}`, streamId: 'search-1', runId: 'r0', state: f === 'filtered' ? 'filtered' : 'scored', mark: boardListingMark(base), planKey: 'p',
              job: { ...base, ...(f === 'filtered' ? { preferenceAssessment: { status: 'filtered', notes: 'p'.repeat(1500) } } : { matchScore: f === 'shown' ? 85 : 55, careerSnapshotId: CAREER_A, ...judgement }) } });
          }
          await appendBoardListingRecords(storePath, seed, { now: T0 });
          const startBytes = (await loadBoardListingState(storePath)).liveBytes;
          await appendJobListingStreamRecords(streamRoot, 'search-1', [{ type: 'status', code: 'run-started', runId: 'r1', run: { careerSnapshotId: CAREER_A } }], { now: T0 });
          const streamed = [];
          const deleted = new Set();
          let deletedThroughCombine = [];
          // A Combine runs when the Board took new rows since the last one, or (stopped) when deleted cards wait for one
          // (jobBoardDeletionsAwaitCombine): deleting cards alone changes no listing, so nothing else would start it.
          let rowsChangedSinceCombine = false;
          let stoppedNowSim = false;
          let deletionCombines = 0;
          let stubsMade = false; // the handler stops at the cap once this process has made stubs (until then the ceiling)
          let peak = 0;
          let stoppedHours = 0;
          let lastStoppedDay = null;
          let pushes = 0;
          const daily = [];
          const waitingByDay = [];
          let toastSaved = null; // the Board node's boardFullToast
          let toasts = 0;
          let toastHours = 0;
          let fullDay = null;
          let dayCount = 0;
          let toastsBeforeDeleting = null;
          let waitingAtFirstDelete = 0;
          for (let day = 0; day < days; day += 1) {
            dayCount = day + 1;
            const bigQueryUp = !down(day);
            // The no-deletion user starts deleting cards three days after the Board fills.
            const deleting = deletes || (untilFull && fullDay !== null && day >= fullDay + 3);
            if (deleting && !deletes && toastsBeforeDeleting === null) { toastsBeforeDeleting = toasts; waitingAtFirstDelete = waitingByDay[waitingByDay.length - 1]; }
            for (let hour = 0; hour < 24; hour += 1) {
              clock = Math.max(clock, T0 + day * DAY + hour * 3600 * 1000);
              // Scrapes in 8 working hours: 38 keys a day.
              if (hour >= 9 && hour < 17) {
                const records = [];
                for (let i = 0; i < (hour === 9 ? 3 : 5); i += 1) { n += 1; records.push({ type: 'listing', key: `k${n}`, runId: 'r1', job: big(n) }); streamed.push(`k${n}`); }
                await appendJobListingStreamRecords(streamRoot, 'search-1', records, { now: clock });
              }
              const limits = { cap: CAP, stopAt: stubsMade ? CAP : CEILING, stopAtCap: stubsMade };
              // The handler's order: rows of cards deleted through a Combine, steps at the read limit, compaction, the episode.
              const settled = deletedThroughCombine.filter(key => deleted.has(key)).map(key => `stream:${key}`);
              if (settled.length) await appendBoardListingRecordsWith(storePath, current => boardDeletedRowRecords(current, settled), { now: (clock += 1) });
              let stoppedThisHour = false;
              let nearCap = false;
              for (let again = 0; again < 40; again += 1) {
                const state = await loadBoardListingState(storePath);
                const result = await runBoardIntakeStep({ streamIds: ['search-1'], state, deps, liveBytesLimit: boardLiveReadLimit(boardLiveCapacity(state, { limits })) });
                await compactBoardListingStore(storePath, { now: (clock += 1) });
                const after = boardLiveCapacity(await loadBoardListingState(storePath), { limits, stoppedNow: !!result.full });
                const capacityAt = clock; // the handler saves the episode and tells the window with one time
                const episode = boardCapacityRecords(after, capacityAt);
                if (episode.length) await appendBoardListingRecords(storePath, episode, { now: (clock += 1) });
                if (after.stopped) stoppedThisHour = true;
                stoppedNowSim = after.stopped;
                if (result.counts.read > result.counts.unchanged) rowsChangedSinceCombine = true;
                // The window's toast (sticky, once an episode; boardFullToast.js).
                const plan = boardFullToastPlan({ capacity: boardCapacityForWindow(after, capacityAt), saved: toastSaved, now: clock });
                if (plan.markShown) { toasts += 1; toastSaved = { episode: plan.episode, shownAt: clock }; }
                if (again === 0 && plan.show) toastHours += 1;
                nearCap = after.liveBytes >= CAP * 0.9;
                peak = Math.max(peak, after.liveBytes);
                if (result.done || result.full) break;
              }
              if (stoppedThisHour) { stoppedHours += 1; lastStoppedDay = day; }
              // Hourly trim pass (startBodyTrim): push first (a checkpoint) when enough hidden text is unconfirmed, or near the cap.
              if (bigQueryUp) {
                let pass = await runBoardBodyTrimPass({ storePath, sources: memory.sources, protectedKeys: [], now: () => (clock += 1) });
                if (pass.unconfirmedChars >= CHECKPOINT_CHARS || (nearCap && pass.unconfirmedChars > 0)) {
                  memory.push(await loadBoardListingState(storePath), clock); pushes += 1;
                  pass = await runBoardBodyTrimPass({ storePath, sources: memory.sources, protectedKeys: [], now: () => (clock += 1) });
                }
                if (pass.stubbed > 0) stubsMade = true;
                // A quit pushes everything.
                if (quit && hour === 23) { memory.push(await loadBoardListingState(storePath), clock); pushes += 1; }
              }
              // Evenings: the user deletes about half of the day's new cards.
              if (deleting && hour === 18) {
                const shown = boardShownRows(await loadBoardListingState(storePath)).rows.map(row => row.listingStreamKey).filter(key => !deleted.has(key));
                shown.filter((_key, index) => index % 2 === 0).forEach(key => deleted.add(key));
              }
              // The Board's own rebuild: only when it is behind its listings, or stopped with deletions waiting for a Combine.
              const awaiting = jobBoardDeletionsAwaitCombine({ stopped: stoppedNowSim, deletedKeys: [...deleted], settledKeys: deletedThroughCombine });
              if (rowsChangedSinceCombine || awaiting) {
                if (awaiting && !rowsChangedSinceCombine) deletionCombines += 1;
                deletedThroughCombine = [...deleted];
                rowsChangedSinceCombine = false;
              }
            }
            const endOfDay = await loadBoardListingState(storePath);
            daily.push(endOfDay.liveBytes);
            waitingByDay.push(streamed.filter(key => !endOfDay.rows.has(key)).length);
            if (stoppedHours > 0 && fullDay === null) fullDay = day;
            if (untilFull && fullDay !== null && day >= Math.max(29, fullDay + 6)) break;
          }
          const final = await loadBoardListingState(storePath);
          const summary = summarizeBoardListingState(final);
          const at30 = daily[Math.min(29, daily.length - 1)];
          const perDay = (at30 - daily[2]) / (Math.min(29, daily.length - 1) - 2);
          report.push(`${scenario}: ${dayCount} days, start ${mb(startBytes)} MB, peak ${mb(peak)} MB, day 2 ${mb(daily[1])} MB, day 30 ${mb(at30)} MB, last day ${mb(final.liveBytes)} MB (cap 160, ceiling 240); `
            + `growth ${(perDay * SCALE / 1048576).toFixed(2)} MB a day; ${summary.bodyStubbed} stubs (${Math.round([...final.rows.values()].filter(row => boardJobStubbed(row.job)).reduce((sum, row) => sum + lineBytes(row), 0) / Math.max(1, summary.bodyStubbed))} B a line), `
            + `${pushes} pushes, ${deletionCombines} Combine(s) started by deletions alone, stopped ${stoppedHours} h${fullDay !== null ? ` (first on day ${fullDay + 1})` : ''}, ${toasts} toast(s) shown, visible ${toastHours} h; `
            + `live MB by day ${daily.map(mb).join(',')}; waiting by day (x${SCALE}) ${waitingByDay.map(w => w * SCALE).join(',')}`);
          if (process.env.BOARD_SIM_DEBUG) process.stderr.write(`${report[report.length - 1]}\n`);
          // Nothing lost: the rows taken are the oldest streamed listings, and every other one still waits, unread, in the stream.
          const taken = streamed.filter(key => final.rows.has(key));
          assert.deepEqual(taken, streamed.slice(0, taken.length), `${scenario}: listings are taken oldest first, none skipped`);
          const unread = [];
          for (let position = final.positions.get('search-1') || null, atEnd = false; !atEnd;) {
            const read = await readJobListingStream(streamRoot, 'search-1', position, { limit: 500 });
            unread.push(...read.records.filter(record => record.type === 'listing').map(record => record.key));
            ({ position, atEnd } = read);
          }
          assert.deepEqual(unread, streamed.slice(taken.length), `${scenario}: every listing not taken waits in the stream`);
          // Every stub's whole job comes back exactly.
          const stubs = [...final.rows.values()].filter(row => boardJobStubbed(row.job));
          if (stubs.length) {
            const back = await restoreBoardRowBodies(stubs, { client: memory.client });
            assert.equal(back.unavailable.size, 0, scenario);
            for (const row of stubs) assert.equal(sha256(JSON.stringify(back.restored.get(row.key))), row.job.bodyTrim.from.jobSha);
          }
          // A restart measures the same record.
          assert.equal(foldBoardListingText(fs.readFileSync(storePath, 'utf8')).liveBytes, final.liveBytes, `${scenario}: a restart measures the same`);
          if (deletes) {
            // Day 2 on (the first push done), the live size stays under the cap.
            assert.ok(Math.max(...daily.slice(1)) < CAP, `${scenario}: ${daily.slice(1).map(mb).join(',')}`);
            assert.equal(waitingByDay[waitingByDay.length - 1], 0, `${scenario}: nothing waits at the end`);
          }
          if (scenario.startsWith('BigQuery down')) {
            assert.ok(stoppedHours > 0, 'without BigQuery new rows cannot be stubbed and the Board fills');
            assert.ok(lastStoppedDay <= 14, 'once BigQuery is back the waiting listings drain');
            assert.ok(toasts <= 1, 'one toast for the outage');
          } else if (deletes) {
            assert.equal(stoppedHours, 0, `${scenario}: never full in normal use`);
            assert.equal(toasts, 0, `${scenario}: no toast`);
            assert.ok(peak < CEILING, scenario);
            assert.ok(at30 + perDay * 30 < CAP, `${scenario}: 30 more days still fit (${mb(perDay)} MB a day)`);
          } else if (untilFull) {
            // Never full in the first 30 days; then full at the cap with one sticky toast while listings wait;
            // once the user deletes cards (through a Combine) the waiting listings drain.
            assert.ok(fullDay >= 30, `${scenario}: not full in the first 30 days (full on day ${fullDay + 1})`);
            assert.ok(Math.max(...daily.slice(1)) < CAP * 1.02, `${scenario}: it stops at the cap`);
            assert.equal(toastsBeforeDeleting, 1, `${scenario}: one toast while full`);
            assert.ok(waitingAtFirstDelete > 0, `${scenario}: listings waited while full`);
            assert.equal(waitingByDay[waitingByDay.length - 1], 0, `${scenario}: after deletions nothing waits`);
            assert.ok(deletionCombines > 0, `${scenario}: while stopped, deleting cards starts the Combine that frees their space`);
            assert.ok(daily[daily.length - 1] < CAP, scenario);
          } else {
            // No stub can be made: the 240 MB ceiling applies, the Board stops there with one sticky toast, and listings wait.
            assert.equal(summary.bodyStubbed, 0);
            assert.ok(stoppedHours > 0 && toasts === 1, `${scenario}: one toast (${toasts})`);
            assert.ok(Math.max(...daily) < CEILING * 1.02, `${scenario}: it stops at the ceiling`);
            assert.ok(waitingByDay[waitingByDay.length - 1] > 0, `${scenario}: listings wait`);
            assert.ok(toastHours >= stoppedHours - 1, `${scenario}: the toast stays while stopped`);
          }
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
      process.stderr.write(`[board-row-stub] simulation (x${SCALE} scale):\n  ${report.join('\n  ')}\n`);
    },
  },
  {
    name: 'board row stub (simulation): a Board full of rows that cannot be stubbed stops, its listings wait, and after deletions they are taken oldest first',
    async run() {
      const dir = tempDir();
      try {
        const streamRoot = path.join(dir, 'streams');
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        let clock = T0;
        const order = [];
        const deps = {
          readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
          loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }), hasDescription: () => true, filterLanguage: jobs => jobs,
          evaluate: async ({ jobs }) => ({ accepted: jobs.map((j, index) => ({ index, job: j })), filtered: [], wrongRole: [] }),
          score: async ({ jobs }) => { order.push(...jobs.map(j => j.title)); return jobs.map(j => ({ ...j, matchScore: 90, careerSnapshotId: CAREER_A })); },
          save: records => appendBoardListingRecords(storePath, records, { now: (clock += 1) }),
        };
        // Ten shown cards fill the Board.
        await appendBoardListingRecords(storePath, Array.from({ length: 10 }, (_v, i) => soloRow(i + 1, 'scored', 90)), { now: T0 });
        const live = (await loadBoardListingState(storePath)).liveBytes;
        const limits = { cap: live, stopAt: live, stopAtCap: true };
        for (let i = 0; i < 6; i += 1) await appendJobListingStreamRecords(streamRoot, 'search-1', [{ type: 'listing', key: `w${i}`, runId: 'r1', job: job(100 + i) }], { now: T0 + i * 1000 });
        const step = async () => {
          const state = await loadBoardListingState(storePath);
          const result = await runBoardIntakeStep({ streamIds: ['search-1'], state, deps, careerSnapshotId: CAREER_A, liveBytesLimit: boardLiveReadLimit(boardLiveCapacity(state, { limits })), listingsPerStep: 2 });
          const after = boardLiveCapacity(await loadBoardListingState(storePath), { limits, stoppedNow: !!result.full });
          const episode = boardCapacityRecords(after, (clock += 1));
          if (episode.length) await appendBoardListingRecords(storePath, episode, { now: (clock += 1) });
          return result;
        };
        const full = await step();
        assert.ok(full.full);
        assert.equal(full.counts.read, 0, 'nothing is read: the listings wait in the stream');
        // The user deletes four cards. Stopped, nothing new arrives, so the Board starts the Combine itself
        // (jobBoardDeletionsAwaitCombine); through it their rows go and reading resumes, oldest first.
        const deletedCards = ['stream:k1', 'stream:k2', 'stream:k3', 'stream:k4'];
        assert.equal(jobBoardDeletionsAwaitCombine({ stopped: true, deletedKeys: deletedCards, settledKeys: [] }), true, 'stopped with deletions waiting: a Combine starts');
        assert.equal(jobBoardDeletionsAwaitCombine({ stopped: true, deletedKeys: deletedCards, settledKeys: deletedCards }), false, 'once through a Combine: no second one');
        assert.equal(jobBoardDeletionsAwaitCombine({ stopped: false, deletedKeys: deletedCards, settledKeys: [] }), false, 'not stopped: new listings start Combines as usual');
        await appendBoardListingRecordsWith(storePath, current => boardDeletedRowRecords(current, ['stream:k1', 'stream:k2', 'stream:k3', 'stream:k4']), { now: (clock += 1) });
        for (let i = 0; i < 10 && order.length < 6; i += 1) await step();
        assert.deepEqual(order.slice(0, 2), ['Engineer 100', 'Engineer 101'], 'the oldest waiting listings first');
        assert.ok(order.length >= 2);
        const state = await loadBoardListingState(storePath);
        assert.ok(state.liveBytes <= live + 2 * 3000, 'it reads only up to the limit again');
        // Whatever still waits is still in the stream, unread.
        const unread = [];
        for (let position = state.positions.get('search-1') || null, atEnd = false; !atEnd;) {
          const read = await readJobListingStream(streamRoot, 'search-1', position, { limit: 50 });
          unread.push(...read.records.filter(record => record.type === 'listing').map(record => record.key));
          ({ position, atEnd } = read);
        }
        assert.deepEqual([...order.map(title => `w${Number(title.split(' ')[1]) - 100}`), ...unread], ['w0', 'w1', 'w2', 'w3', 'w4', 'w5'], 'nothing lost, nothing skipped');
        assert.equal(foldBoardListingText(fs.readFileSync(storePath, 'utf8')).liveBytes, state.liveBytes, 'a restart measures the same');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board row stub: a screened row keeps screenOnly as a stub and in its slim score, and is never a location sibling',
    async run() {
      const screened = { title: 'T', company: 'C', location: 'Boston', matchScore: 20, screenOnly: true, careerSnapshotId: CAREER_A, scoreScreen: { score: 20, cutoff: 40 }, note: 'x'.repeat(900) };
      assert.equal(boardStubJob(screened, { stub: true }).screenOnly, true);
      const score = { matchScore: 20, screenOnly: true, careerSnapshotId: CAREER_A, note: 'x'.repeat(900) };
      assert.equal(boardSlimStubRowDetail({ scores: { [CAREER_A]: score } }, screened).scores[CAREER_A].screenOnly, true);
      const row = (key, job) => [key, { key, state: 'scored', job }];
      const state = { rows: new Map([row('card', { title: 'T', company: 'C', matchScore: 90 }), row('screened', screened)]) };
      assert.deepEqual([...boardLocationSiblingKeys(state)], []);
      assert.deepEqual(boardShownRows(state).rows.map(r => r.listingStreamKey), ['card']);
    },
  },
  {
    name: 'board row stub: a stub keeps searchCountry on the job and its posting variants, and omits it when absent',
    run() {
      const tagged = { title: 'T', company: 'C', url: 'https://x.com/1', searchCountry: 'CA', postingVariants: [{ url: 'https://x.com/1', searchCountry: 'CA' }], note: 'x'.repeat(900) };
      const stub = boardStubJob(tagged, { stub: true });
      assert.equal(stub.searchCountry, 'CA');
      assert.equal(stub.postingVariants[0].searchCountry, 'CA');
      assert.equal(stub.note, undefined);
      assert.equal('searchCountry' in boardStubJob({ title: 'T', company: 'C' }, { stub: true }), false);
    },
  },
];

