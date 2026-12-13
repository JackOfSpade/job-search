import assert from 'node:assert/strict';
import { screenJobsOnCareerRecord, screenedScoreRow, scoreRowsOnCareerRecord, rescoreMaterialOfficialText, JOB_SCORING_SCREEN_TAIL, validateJobScoringScreenSubmission } from '../../shared/electron/ipc/jobs/scoring.js';
import { JOB_SCORE_SCREEN_CUTOFF } from '../../shared/electron/ipc/resultCaps.js';
import { CLAUDE_TASK_PROFILES } from '../../shared/electron/ipc/claudeTaskProfiles.js';
import { KNOWN_TASKS } from '../../shared/electron/ipc/knownTasks.js';

const mkJob = (n) => ({
  title: `Screen Test Role ${n}`, company: `Acme ${n}`, location: 'Remote',
  url: `https://example.com/jobs/${n}`, sourceJobKey: `screen-test-${n}`,
  description: `Unique description ${n}. ${'Build and operate services. '.repeat(20)}`,
});
const readPinned = async () => ({ profile: { workHistory: [] }, careerData: 'Candidate career evidence.', pinned: true });
// Screen answers by job title; the opus call always fails (non-abort) so only routing is observed.
const harness = ({ screenScores, screenError, opusError }) => {
  const calls = [];
  const callScore = async (prompt, options) => {
    calls.push({ prompt, options });
    if (options.task === 'job-scoring-screen') {
      if (screenError) throw screenError;
      return typeof screenScores === 'function' ? screenScores(prompt) : screenScores;
    }
    if (opusError) throw opusError;
    throw new Error('opus stub failure');
  };
  return { calls, callScore };
};
const screenRun = (jobs, h, extra = {}) => screenJobsOnCareerRecord({ jobs, careerSnapshotId: 'snap-1', nodeId: 'n1', signal: undefined,
  callScore: h.callScore, readPinned, attemptKind: 'board-intake', ...extra });
const opusCalls = h => h.calls.filter(c => c.options.task === 'job-scoring');
const screenCalls = h => h.calls.filter(c => c.options.task === 'job-scoring-screen');

export default [
  {
    name: 'job scoring screen: task is registered with a haiku low profile and cutoff is 40',
    run: () => {
      assert.equal(JOB_SCORE_SCREEN_CUTOFF, 40);
      assert(KNOWN_TASKS.has('job-scoring-screen'));
      assert.deepEqual(CLAUDE_TASK_PROFILES['job-scoring-screen'], CLAUDE_TASK_PROFILES['job-role-screen-batch']);
    },
  },
  {
    name: 'job scoring screen: 39 is screened out, exactly 40 and 100 pass; screened row shape',
    run: async () => {
      const jobs = [mkJob(1), mkJob(2), mkJob(3)];
      const h = harness({ screenScores: { scores: [{ index: 0, matchScore: 39 }, { index: 1, matchScore: 40 }, { index: 2, matchScore: 100 }] } });
      const result = await screenRun(jobs, h);
      assert.equal(screenCalls(h).length, 1);
      const call = screenCalls(h)[0];
      assert(call.prompt.endsWith(JOB_SCORING_SCREEN_TAIL), 'screen prompt ends with the exact tail');
      assert.equal(call.options.retryOnTruncation, false);
      assert.equal(opusCalls(h).length, 0, 'screening never scores');
      assert.deepEqual([...result], [[jobs[0], 39]]);
      const row = screenedScoreRow(jobs[0], 39, 'snap-1');
      assert.equal(row.matchScore, 39);
      assert.equal(row.screenOnly, true);
      assert.equal(row.careerSnapshotId, 'snap-1');
      assert.deepEqual(row.scoreScreen, { score: 39, cutoff: 40 });
      assert.equal(row.reasoning, '');
      assert.equal(row.fitAssessment, undefined);
      assert.equal(row.preferenceAssessment, undefined);
      assert.equal(row.scoreStatus, undefined);
      assert.equal(row.scoringEvidenceReceipt.mode, 'screen');
      assert.equal(row.scoringEvidenceReceipt.careerSnapshotId, 'snap-1');
      assert(row.scoringEvidenceReceipt.contract);
      assert.equal(row.title, jobs[0].title);
    },
  },
  {
    name: 'job scoring screen: at most 5 jobs a call',
    run: async () => {
      const h = harness({ screenScores: { scores: [] } });
      await screenRun(Array.from({ length: 12 }, (_, at) => mkJob(90 + at)), h);
      assert.deepEqual(screenCalls(h).map(c => c.options.hints.itemCount), [5, 5, 2]);
    },
  },
  {
    name: 'job scoring screen: invalid, missing, duplicate rows, a failed call and unreadable career data screen nothing',
    run: async () => {
      const jobs = [mkJob(11), mkJob(12), mkJob(13), mkJob(14)];
      const h = harness({ screenScores: { scores: [{ index: 0, matchScore: 'low' }, { index: 1, matchScore: 5 }, { index: 1, matchScore: 90 }, { index: 3, matchScore: -5 }] } });
      assert.equal((await screenRun(jobs, h)).size, 0);
      assert.equal((await screenRun([mkJob(21)], harness({ screenScores: 'not json' }))).size, 0);
      const failing = harness({ screenError: new Error('provider down') });
      assert.equal((await screenRun([mkJob(31)], failing)).size, 0);
      assert.equal(screenCalls(failing).length, 1, 'screen is never retried');
      const unread = harness({ screenScores: { scores: [{ index: 0, matchScore: 1 }] } });
      assert.equal((await screenRun([mkJob(32)], unread, { readPinned: async () => { throw new Error('gone'); } })).size, 0);
      assert.equal(screenCalls(unread).length, 0);
    },
  },
  {
    name: 'job scoring screen: abort and supersession propagate',
    run: async () => {
      const controller = new AbortController();
      const h = harness({ screenScores: null });
      h.callScore = async () => { controller.abort(); throw new Error('aborted'); };
      await assert.rejects(screenRun([mkJob(41)], h, { signal: controller.signal }), /aborted/);
      const superseded = Object.assign(new Error('superseded'), { operationSuperseded: true });
      await assert.rejects(screenRun([mkJob(42)], harness({ screenError: superseded })), /superseded/);
      const named = harness({ screenError: Object.assign(new Error('Manual AI job cancelled'), { name: 'AbortError' }) });
      await assert.rejects(screenRun([mkJob(43)], named), /Manual AI job cancelled/);
    },
  },
  {
    name: 'job scoring screen: buildScoredJob removes a stale scoreScreen',
    run: async () => {
      const { buildScoredJob } = await import('../../shared/electron/ipc/jobBatchReconcile.js');
      const stale = { ...mkJob(81), matchScore: 10, scoreScreen: { score: 10, cutoff: 40 } };
      const real = buildScoredJob(stale, { matchScore: 77 }, { fallbackScore: 0, allNull: false });
      assert.equal(real.matchScore, 77);
      assert.equal('scoreScreen' in real, false);
      assert.equal('screenOnly' in buildScoredJob({ ...stale, screenOnly: true }, { matchScore: 77 }, { fallbackScore: 0, allNull: false }), false);
      const failed = buildScoredJob(stale, null, { fallbackScore: 0, allNull: true });
      assert.equal('scoreScreen' in failed, false);
    },
  },
  {
    name: 'job scoring screen: the scoring pass itself never screens',
    run: async () => {
      const h = harness({ screenScores: { scores: [{ index: 0, matchScore: 1 }] } });
      await scoreRowsOnCareerRecord({ jobs: [mkJob(61)], careerSnapshotId: 'snap-1', nodeId: 'n1', signal: undefined,
        callScore: h.callScore, runGapReview: async () => {}, readPinned, attemptKind: 'board-intake', screen: true });
      assert.equal(screenCalls(h).length, 0);
      assert.equal(opusCalls(h).length > 0, true);
    },
  },
  {
    name: 'job scoring screen: validator keeps only valid in-range unique rows',
    run: () => {
      const { scores } = validateJobScoringScreenSubmission({ scores: [{ index: 0, matchScore: 40 }, { index: 0, matchScore: 1 },
        { index: 1, matchScore: 101 }, { index: 2, matchScore: 0 }, { index: 9, matchScore: 5 }] }, 4);
      assert.deepEqual(scores, [null, null, 0, null]);
    },
  },
  {
    name: 'job scoring screen: rescoreMaterialOfficialText does not screen',
    run: async () => {
      const h = harness({ screenScores: { scores: [{ index: 0, matchScore: 1 }] } });
      const rows = [{ ...mkJob(71), scoringEvidenceReceipt: { careerSnapshotId: 'c'.repeat(64) },
        officialPosting: { level: 'L2', outcome: 'found', employer: 'Northwind Labs', contentHash: 'a'.repeat(64),
          trail: ['careers-page', 'semantic-match-v1', 'material-jd-change'] } }];
      const counts = { rescoreAttempted: 0, rescoreFailed: 0, rescoreChanged: 0, rescoreFellBelow: 0 };
      await rescoreMaterialOfficialText({ rows, indexes: [0], counts, nodeId: 'n1', signal: undefined,
        callScore: h.callScore, runGapReview: async () => {}, readPinned });
      assert.equal(screenCalls(h).length, 0);
      assert.equal(counts.rescoreAttempted, 1);
    },
  },
];
