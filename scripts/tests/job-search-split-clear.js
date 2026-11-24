import { carriedJobsForTerminal, mergeCarriedJobs, withCarriedJobsTerminalPatch } from '../../apps/job-search/src/utils/jobSearchCarriedResults.js';
import { waitForJobRendererCommit } from '../../apps/job-search/src/utils/jobRendererCommit.js';
import { dedupJobsAcrossSources } from '../../shared/src/utils/jobIdentity.js';
import { hasLegacyPageScoring, JOB_SCORING_CONTRACT } from '../../shared/src/utils/jobScoringContract.js';
import { hasStoredPreferenceVerdicts, mergeScoredJobs, splitKeptScores } from '../../shared/src/utils/jobSearchPreferenceReevaluation.js';
import assert from 'node:assert';
import {
  createJobCareerImportCapability,
} from '../../shared/src/utils/jobCareerImportCapability.js';

import {
  SAVED_JOBS_RESCORE_VERSION,
  buildJobHubCareerOnlyClearPatch,
  buildSavedJobsRescoreMarker,
  hubRetainsSavedJobs,
  isCareerClearedWithSavedJobs,
  pendingSavedJobsRescore,
  savedJobCount,
  savedJobsReevaluationKeepsScores,
  savedJobsRescoreCompletionPatch,
  currentSavedJobsRescoreSkip,
  savedJobScoringSnapshotIds,
  savedJobVersionsToCompare,
  savedJobsRescoreDecision,
  savedJobsRescoreSkipPatch,
  leftoverRunToDiscardOnClear,
} from '../../shared/src/utils/jobSearchSplitClear.js';
import {
  classifyJobBoardSourceAdmission,
  partitionJobBoardSourceAdmissions,
} from '../../shared/src/utils/jobBoardSourceAdmission.js';
import {
  JOBHUB_CAREER_IDENTITY_FIELDS,
  getHubDropLockReason,
  hubHasAcceptedInitialDrop,
} from '../../shared/src/utils/hubDropEligibility.js';
import { buildJobCareerQueryCacheKey } from '../../shared/src/utils/jobCareerSnapshotBinding.js';
import { jobSearchNextAnchor } from '../../shared/src/utils/jobSearchDateWindow.js';
import { approveCareerImportCompilation, beginCareerImportCompilation } from '../../shared/src/utils/jobCareerCompilationReceipt.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jobAnalysisInputDigest } from '../../apps/job-search/src/utils/jobAnalysisInputDigest.js';
import { createJobAnalysisOperationLedger, jobAnalysisOperationMatches } from '../../apps/job-search/src/utils/jobAnalysisOperationLedger.js';
import { claimJobAnalysisOperationAuthority, clearJobAnalysisOperationAuthority } from '../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';

function readSource(relativePath) {
  return fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

// Slice one top-level hook/function body: from its declaration to the next
// line that starts a sibling `const … = useCallback` (or the given end marker).
function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert(start >= 0, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert(end > start, `missing ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

const SNAPSHOT = 'a'.repeat(64);
const OTHER_SNAPSHOT = 'c'.repeat(64);
const FINGERPRINT = 'b'.repeat(64);

const JOBS = [
  { title: 'Product Manager', company: 'Example', url: 'https://jobs.example.test/pm', matchScore: 88 },
  { title: 'Designer', company: 'Example', url: 'https://jobs.example.test/design', matchScore: 70 },
];

function capabilityFor(nodeId, suffix = '11111111-1111-4111-8111-111111111111') {
  return `career-import:${nodeId}:${suffix}`;
}

function approvedReceipt(generation, careerSnapshotId = SNAPSHOT) {
  return { version: 1, generation, attemptId: 'attempt-1', status: 'approved', careerSnapshotId };
}

// A done hub that kept its career files and saved jobs (an ordinary terminal Search).
function terminalHub(id = 'hub-1', extra = {}) {
  return {
    id,
    type: 'jobhub',
    data: {
      hubState: 'done',
      jobRunId: 'terminal-run',
      resultDisposition: 'scored',
      scoredJobs: JOBS,
      inputLocked: true,
      ...extra,
    },
  };
}

// A done hub whose career data was cleared and re-imported, awaiting a re-score.
function rescoreHub(id = 'hub-1', { dataExtra = {}, marker } = {}) {
  const generation = capabilityFor(id);
  return terminalHub(id, {
    careerSnapshotId: SNAPSHOT,
    careerImportGeneration: generation,
    careerImportFreshCapability: generation,
    careerImportConsumption: null,
    careerImportCompilation: approvedReceipt(generation),
    savedJobsRescore: marker === undefined
      ? buildSavedJobsRescoreMarker({ careerSnapshotId: SNAPSHOT, generation, now: 5 })
      : marker,
    ...dataExtra,
  });
}

function applyPatch(data, patch) {
  return { ...data, ...patch };
}

const RESULT_RESET_KEYS = [
  'hubState', 'scoredJobs', 'finalSourceCounts', 'resultCount', 'totalScoredCount', 'scrapedCount',
  'gatheredCount', 'scoreThreshold', 'jobRunId', 'jobCount', 'scoreRangeMin', 'scoreRangeMax',
  'aiSkipped', 'collectionOnly', 'testMode', 'resultDisposition', 'searchWindow', 'pendingJobs',
  'scrapeWarnings', 'collectionScopeCaveats', 'preferenceMatchedCount',
  'preferenceFilteredCount', 'preferenceEvaluation', 'preferenceCandidatePool',
  'preferenceCareerSnapshotId', 'scoringCareerSnapshotId', 'savedJobsRescore', 'errorMessage',
  'rerunOutcome', 'rerunNotice', 'reanalysisNotice', 'testModeNote', 'queuedModuleRun',
  'analysisOperation', 'retryOperation', 'retryOperationFor', 'pendingCollectionCompletion',
  'pendingSourceCoverage',
  'partialCollectionRunId', 'terminalFinalizationRecovery', 'manualAiResume', 'dragHover',
  'savedJobsCareerClearedAt',
  'jobAnalysisClearedAt', 'jobAnalysisClearedRunId',
];

export default [

  {
    name: 'Search outcomes preserve explicit AI continuation and compilation wait reasons',
    run: async () => {
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      const start = search.indexOf('function searchRunOutcome(');
      const end = search.indexOf('\n// A hub-scoped manifest', start);
      const outcome = new Function(search.slice(start, end) + '; return searchRunOutcome;')();
      assert.strictEqual(outcome('paused', { reason: 'awaiting-explicit-ai-continue' }).reason, 'awaiting-explicit-ai-continue');
      assert.strictEqual(outcome('deferred', { reason: 'career-compiling' }).reason, 'career-compiling');
      assert.strictEqual(outcome('failed', { error: 'failure' }).error, 'failure');
      assert.strictEqual('reason' in outcome('completed'), false);
    },
  },
  {
    name: 'Analysis admission waits for exact renderer publication and fails closed on missing, revoked, replaced, or deleted owners',
    run: async () => {
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      const marker = 'const claimAnalysisOperation = useCallback(';
      const start = search.indexOf(marker) + marker.length;
      const body = search.slice(start, search.indexOf('\n  }, [', start) + '\n  }'.length);
      for (const scenario of [0, 2, 8, 9, Infinity, 'revoked', 'replaced', 'deleted']) {
        const ledger = createJobAnalysisOperationLedger();
        let node = { data: { careerSnapshotId: SNAPSHOT } };
        let publish; let frames = 0;
        const env = {
          id: 'hub', canvasFilePath: '/fixture/canvas.json',
          analysisOperationLedgerRef: { current: ledger },
          analysisOperationClaimTailRef: { current: Promise.resolve() },
          resumeOperationAuthorityRef: { current: null },
          normalizedJobCareerSnapshotId: value => value,
          getNode: () => node, jobAnalysisOperationMatches,
          updateGlobal: (_id, patch) => {
            publish = () => { if (node) node.data = { ...node.data, ...patch() }; };
            if (scenario === 0) publish();
          },
          waitForRendererCommitFrame: async () => {
            frames++;
            if (scenario === 'revoked') { ledger.revoke(); publish(); }
            if (scenario === 'deleted') node = null;
            if (scenario === 'replaced') {
              const newer = ledger.claim({ hubId: 'hub', disposition: 'search' });
              node.data.analysisOperation = ledger.receiptFor(newer);
              publish();
            }
            if (typeof scenario === 'number' && frames >= scenario) publish();
          },
          EventLogger: { log() {} },
          window: { electronAPI: { claimJobAnalysisOperation: async () => ({ admitted: true, receipt: { revision: 1 } }) } },
        };
        const claim = new Function(...Object.keys(env), `return (${body});`)(...Object.values(env));
        const result = await claim('search');
        if (typeof scenario === 'number' && scenario <= 8) {
          assert(result, `receipt should become observable after ${scenario} frames`);
          assert(jobAnalysisOperationMatches(node.data, result));
        } else {
          assert.strictEqual(result, null, `must fail closed for ${scenario}`);
        }
        assert(frames <= 8, 'receipt visibility wait must be bounded');
      }
    },
  },
  {
    name: 'savedJobCount / hubRetainsSavedJobs count only truthy entries of an array scoredJobs',
    run: async () => {
      assert.strictEqual(SAVED_JOBS_RESCORE_VERSION, 1);
      assert.strictEqual(savedJobCount({ scoredJobs: JOBS }), 2);
      assert.strictEqual(savedJobCount({ scoredJobs: [null, JOBS[0], undefined] }), 1);
      assert.strictEqual(savedJobCount({ scoredJobs: [] }), 0);
      assert.strictEqual(savedJobCount({ scoredJobs: [null] }), 0);
      assert.strictEqual(savedJobCount({ scoredJobs: { length: 3 } }), 0);
      assert.strictEqual(savedJobCount({}), 0);
      assert.strictEqual(savedJobCount(null), 0);
      assert.strictEqual(hubRetainsSavedJobs({ scoredJobs: JOBS }), true);
      assert.strictEqual(hubRetainsSavedJobs({ scoredJobs: [] }), false);
      assert.strictEqual(hubRetainsSavedJobs(undefined), false);
    },
  },
  {
    name: 'isCareerClearedWithSavedJobs is true only for a done jobhub with jobs and no accepted drop',
    run: async () => {
      const cleared = { type: 'jobhub', data: { hubState: 'done', scoredJobs: JOBS, savedJobsCareerClearedAt: 1 } };
      assert.strictEqual(isCareerClearedWithSavedJobs(cleared), true);
      assert.strictEqual(isCareerClearedWithSavedJobs({ ...cleared, type: 'sellhub' }), false);
      assert.strictEqual(isCareerClearedWithSavedJobs({ ...cleared, data: { ...cleared.data, hubState: 'empty' } }), false);
      assert.strictEqual(isCareerClearedWithSavedJobs({ ...cleared, data: { ...cleared.data, scoredJobs: [] } }), false);
      assert.strictEqual(isCareerClearedWithSavedJobs({ ...cleared, data: { ...cleared.data, inputLocked: true } }), false);
      // Without the explicit Clear Career Data stamp, an identity-less legacy
      // result is not "awaiting files" — it keeps combining as before.
      assert.strictEqual(isCareerClearedWithSavedJobs({ ...cleared, data: { ...cleared.data, savedJobsCareerClearedAt: null } }), false);
      for (const field of JOBHUB_CAREER_IDENTITY_FIELDS) {
        const value = field.endsWith('s') && field !== 'careerData' ? ['/tmp/x.pdf'] : 'x';
        assert.strictEqual(
          isCareerClearedWithSavedJobs({ ...cleared, data: { ...cleared.data, [field]: value } }),
          false,
          `identity field ${field} must mean career is not cleared`,
        );
      }
      assert.strictEqual(isCareerClearedWithSavedJobs(null), false);
    },
  },
  {
    name: 'buildSavedJobsRescoreMarker requires a 64-hex snapshot and a non-empty generation and trims them',
    run: async () => {
      const generation = capabilityFor('hub-1');
      assert.deepStrictEqual(
        buildSavedJobsRescoreMarker({ careerSnapshotId: ` ${SNAPSHOT} `, generation: `  ${generation} `, now: 42 }),
        { version: 1, careerSnapshotId: SNAPSHOT, generation, requestedAt: 42 },
      );
      const stamped = buildSavedJobsRescoreMarker({ careerSnapshotId: SNAPSHOT, generation });
      assert.strictEqual(typeof stamped.requestedAt, 'number');
      assert.strictEqual(buildSavedJobsRescoreMarker({ careerSnapshotId: 'a'.repeat(63), generation }), null);
      assert.strictEqual(buildSavedJobsRescoreMarker({ careerSnapshotId: 'A'.repeat(64), generation }), null);
      assert.strictEqual(buildSavedJobsRescoreMarker({ careerSnapshotId: SNAPSHOT, generation: '   ' }), null);
      assert.strictEqual(buildSavedJobsRescoreMarker({ careerSnapshotId: SNAPSHOT }), null);
      assert.strictEqual(buildSavedJobsRescoreMarker({ careerSnapshotId: SNAPSHOT, generation: 7 }), null);
      assert.strictEqual(buildSavedJobsRescoreMarker(), null);
    },
  },
  {
    name: 'pendingSavedJobsRescore returns the marker only while every binding still holds',
    run: async () => {
      const hub = rescoreHub();
      assert.strictEqual(pendingSavedJobsRescore(hub.data), hub.data.savedJobsRescore);
      assert.strictEqual(pendingSavedJobsRescore(hub.data).careerSnapshotId, SNAPSHOT);

      const negatives = [
        ['wrong version', { savedJobsRescore: { ...hub.data.savedJobsRescore, version: 2 } }],
        ['no marker', { savedJobsRescore: null }],
        ['hub not done', { hubState: 'empty' }],
        ['no saved jobs', { scoredJobs: [] }],
        ['generation drifted', { careerImportGeneration: capabilityFor('hub-1', '22222222-2222-4222-8222-222222222222') }],
        ['no receipt', { careerImportCompilation: null }],
        ['receipt compiling', { careerImportCompilation: { ...hub.data.careerImportCompilation, status: 'compiling' } }],
        ['receipt snapshot differs from marker', { careerImportCompilation: approvedReceipt(hub.data.careerImportGeneration, OTHER_SNAPSHOT), careerSnapshotId: OTHER_SNAPSHOT }],
        ['hub snapshot differs from receipt', { careerSnapshotId: OTHER_SNAPSHOT }],
      ];
      for (const [label, patch] of negatives) {
        assert.strictEqual(pendingSavedJobsRescore(applyPatch(hub.data, patch)), null, label);
      }
      assert.strictEqual(pendingSavedJobsRescore(null), null);
    },
  },
  {
    name: 'savedJobsRescoreCompletionPatch clears the marker and spends the fresh capability for the exact snapshot only',
    run: async () => {
      const hub = rescoreHub();
      const generation = hub.data.careerImportGeneration;
      const patch = savedJobsRescoreCompletionPatch(hub.data, SNAPSHOT, { nodeId: 'hub-1' });
      assert.strictEqual(patch.savedJobsRescore, null);
      assert.strictEqual(patch.careerImportFreshCapability, null);
      assert.strictEqual(patch.careerImportConsumption.capability, generation);
      assert.strictEqual(patch.careerImportConsumption.generation, generation);
      assert.strictEqual(patch.careerImportConsumption.origin, 'saved-jobs-rescore');

      // Capability owned by another node, or no node named: marker cleared, nothing spent.
      assert.deepStrictEqual(
        savedJobsRescoreCompletionPatch(hub.data, SNAPSHOT, { nodeId: 'other-hub' }),
        { savedJobsRescore: null },
      );
      assert.deepStrictEqual(savedJobsRescoreCompletionPatch(hub.data, SNAPSHOT), { savedJobsRescore: null });
      // An already spent capability is not spent again.
      const spent = applyPatch(hub.data, { careerImportFreshCapability: null, careerImportConsumption: { capability: generation } });
      assert.deepStrictEqual(savedJobsRescoreCompletionPatch(spent, SNAPSHOT, { nodeId: 'hub-1' }), { savedJobsRescore: null });

      assert.strictEqual(savedJobsRescoreCompletionPatch(hub.data, OTHER_SNAPSHOT, { nodeId: 'hub-1' }), null);
      assert.strictEqual(savedJobsRescoreCompletionPatch(hub.data, '', { nodeId: 'hub-1' }), null);
      assert.strictEqual(savedJobsRescoreCompletionPatch(applyPatch(hub.data, { savedJobsRescore: null }), SNAPSHOT, { nodeId: 'hub-1' }), null);
    },
  },
  {
    name: 'buildJobHubCareerOnlyClearPatch drops identity and plan caches but keeps results, pool and settings',
    run: async () => {
      const patch = buildJobHubCareerOnlyClearPatch({ jobAnalysisClearedAt: 99, jobAnalysisClearedRunId: 'run-9', now: 321 });
      assert.strictEqual(patch.savedJobsCareerClearedAt, 321);
      assert.strictEqual(Object.hasOwn(patch, 'preferenceCandidatePool'), false);
      for (const key of ['savedJobsRescore', 'searchBriefPlan', 'resolvedRoles', 'resolvedRolesMeta', 'pinnedTitles']) {
        assert.strictEqual(patch[key], null, `${key} must be reset to null`);
      }
      assert.strictEqual(patch.careerSnapshotId, null);
      assert.strictEqual(patch.jobAnalysisClearedAt, 99);
      for (const key of [
        'hubState', 'scoredJobs', 'jobRunId', 'resultDisposition', 'resultCount', 'gatheredCount', 'scrapedCount',
        'totalScoredCount', 'lastCompletedRunAt', 'lastSearchCoverageStartedAt', 'targetRole', 'jobPreferences',
        'preferredLocation', 'searchLocation', 'remoteResidences', 'initialLookbackDays', 'collectionLimits',
        'enabledSourceIds',
      ]) {
        assert.strictEqual(Object.hasOwn(patch, key), false, `${key} must not be written by the career-only clear`);
      }

      const pool = [{ url: 'https://jobs.example.test/pm' }];
      const hub = terminalHub('hub-1', {
        careerSnapshotId: SNAPSHOT,
        careerData: { name: 'x' },
        resumeProfile: { name: 'x' },
        filePath: '/tmp/a.pdf',
        filePaths: ['/tmp/a.pdf'],
        careerFilePaths: ['/tmp/a.pdf'],
        preferenceCandidatePool: pool,
        targetRole: 'PM',
      });
      assert.strictEqual(hubHasAcceptedInitialDrop(hub), true);
      const after = { ...hub, data: applyPatch(hub.data, patch) };
      assert.strictEqual(hubHasAcceptedInitialDrop(after), false);
      assert.strictEqual(after.data.preferenceCandidatePool, pool);
      assert.strictEqual(after.data.scoredJobs, JOBS);
      assert.strictEqual(after.data.hubState, 'done');
      assert.strictEqual(after.data.targetRole, 'PM');
      assert.strictEqual(isCareerClearedWithSavedJobs(after), true);
    },
  },
  {
    name: 'Board admission: career-cleared-awaiting-files, compiling, failed, rescore and approval branches in order',
    run: async () => {
      const gen = capabilityFor('hub-1');
      const compiling = { version: 1, generation: gen, attemptId: 'a1', status: 'compiling' };
      const failed = { version: 1, generation: gen, attemptId: 'a1', status: 'failed', error: 'boom' };
      const kind = hub => classifyJobBoardSourceAdmission(hub).kind;

      // An ordinary terminal hub (career identity present, no marker) is unchanged.
      const ordinary = classifyJobBoardSourceAdmission(terminalHub('hub-1'));
      assert.strictEqual(ordinary.kind, 'reuse-terminal');
      assert.strictEqual(ordinary.outcome.runId, 'terminal-run');

      // 1. Cleared career with saved jobs wins over a marker and a compiling receipt.
      const cleared = { id: 'hub-1', type: 'jobhub', data: { hubState: 'done', scoredJobs: JOBS, savedJobsCareerClearedAt: 1, savedJobsRescore: rescoreHub().data.savedJobsRescore, careerImportGeneration: gen, careerImportCompilation: compiling } };
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(cleared), {
        kind: 'career-cleared-awaiting-files',
        reason: 'Career data was cleared. Drop new career files on this Job Search to re-score its saved jobs.',
      });
      // ...but a done hub with no jobs and no identity does not take the new branch.
      assert.notStrictEqual(kind({ id: 'hub-1', type: 'jobhub', data: { hubState: 'done', scoredJobs: [] } }), 'career-cleared-awaiting-files');

      // 2. Compiling / failed receipt for the current generation (with or without a marker).
      const withReceipt = (receipt, marker) => rescoreHub('hub-1', { dataExtra: { careerImportCompilation: receipt }, marker });
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(withReceipt(compiling)), {
        kind: 'career-import-compiling',
        reason: 'New career files are still being compiled and audited.',
      });
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(withReceipt(failed)), {
        kind: 'career-import-failed',
        reason: 'Career compilation failed. Retry it on the Job Search card, then re-score its saved jobs from the Board.',
      });
      assert.strictEqual(kind(withReceipt(compiling, null)), 'career-import-compiling');
      assert.strictEqual(kind(withReceipt(failed, null)), 'career-import-failed');
      // A compiling receipt for a different generation is not consulted.
      const staleReceipt = { ...compiling, generation: capabilityFor('hub-1', '99999999-9999-4999-8999-999999999999') };
      assert.strictEqual(kind(withReceipt(staleReceipt, null)), 'reuse-terminal');

      // 3. Pending re-score.
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(rescoreHub()), {
        kind: 'rescore-saved-jobs', careerSnapshotId: SNAPSHOT, savedJobCount: 2,
      });

      // 4. Marker present but no longer pending.
      const approval = {
        kind: 'career-import-requires-approval',
        reason: 'The new career data no longer matches its approved snapshot. Clear career data and import it again.',
      };
      const staleMarker = buildSavedJobsRescoreMarker({ careerSnapshotId: OTHER_SNAPSHOT, generation: gen });
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(rescoreHub('hub-1', { marker: staleMarker })), approval);
      const wrongGeneration = buildSavedJobsRescoreMarker({
        careerSnapshotId: SNAPSHOT, generation: capabilityFor('hub-1', '44444444-4444-4444-8444-444444444444'),
      });
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(rescoreHub('hub-1', { marker: wrongGeneration })), approval);
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(rescoreHub('hub-1', { marker: { ...rescoreHub().data.savedJobsRescore, version: 9 } })), approval);

      // Non-done and non-jobhub shapes are unchanged.
      assert.deepStrictEqual(classifyJobBoardSourceAdmission({ id: 'x', type: 'sellhub', data: {} }), { kind: 'invalid' });
      assert.deepStrictEqual(
        classifyJobBoardSourceAdmission({ id: 'x', type: 'jobhub', data: { hubState: 'scoring', savedJobsRescore: rescoreHub().data.savedJobsRescore } }),
        { kind: 'intermediate-or-setup' },
      );
    },
  },
  {
    name: 'partitionJobBoardSourceAdmissions has a rescore bucket and blocks career-cleared-awaiting-files',
    run: async () => {
      const cleared = { id: 'cleared', type: 'jobhub', data: { hubState: 'done', scoredJobs: JOBS, savedJobsCareerClearedAt: 1 } };
      const rescore = rescoreHub('rescore');
      const reusable = terminalHub('reusable');
      const failing = rescoreHub('failing', { dataExtra: { careerImportCompilation: { version: 1, generation: capabilityFor('failing'), attemptId: 'a', status: 'failed' } } });
      const partition = partitionJobBoardSourceAdmissions([cleared, rescore, reusable, failing, { type: 'jobhub', data: {} }]);
      const ids = bucket => partition[bucket].map(entry => entry.sourceId);
      assert.deepStrictEqual(ids('rescore'), ['rescore']);
      assert.strictEqual(partition.rescore[0].admission.kind, 'rescore-saved-jobs');
      assert.deepStrictEqual(ids('blocked'), ['cleared', 'failing']);
      assert.deepStrictEqual(ids('reusable'), ['reusable']);
      assert.deepStrictEqual(ids('fresh'), []);
      assert.deepStrictEqual(ids('continuations'), []);
      assert.deepStrictEqual(ids('other'), []);
      assert.strictEqual(partition.invalid.length, 1);
      assert.deepStrictEqual(ids('rescrape'), []);
      assert.deepStrictEqual(ids('cooldown'), []);
      assert.deepStrictEqual(Object.keys(partition).sort(), ['blocked', 'continuations', 'cooldown', 'fresh', 'invalid', 'other', 'rescore', 'rescrape', 'reusable']);
      assert.deepStrictEqual(Object.keys(partitionJobBoardSourceAdmissions([])).sort(), Object.keys(partition).sort());
    },
  },
  {
    name: 'getHubDropLockReason lets a done jobhub with saved jobs and no career identity accept a drop',
    run: async () => {
      const cleared = { type: 'jobhub', data: { hubState: 'done', scoredJobs: JOBS, savedJobsCareerClearedAt: 1 } };
      assert.strictEqual(getHubDropLockReason(cleared), null);
      // The explicit stamp is required; an identity-less legacy result stays started.
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { ...cleared.data, savedJobsCareerClearedAt: null } }), 'started');
      // Identity present: still started.
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { ...cleared.data, careerSnapshotId: SNAPSHOT } }), 'started');
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { ...cleared.data, inputLocked: true } }), 'started');
      // Locked / busy checks above still win.
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { ...cleared.data, locked: true } }), 'locked');
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { ...cleared.data, manualAiResume: { retirementPending: true } } }), 'busy');
      // No saved jobs, other states, and other hub types are unchanged.
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { hubState: 'done', scoredJobs: [] } }), 'started');
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { hubState: 'done' } }), 'started');
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { hubState: 'error', scoredJobs: JOBS } }), 'started');
      assert.strictEqual(getHubDropLockReason({ ...cleared, data: { hubState: 'scoring', scoredJobs: JOBS } }), 'busy');
      assert.strictEqual(getHubDropLockReason({ type: 'sellhub', data: { hubState: 'done', scoredJobs: JOBS, savedJobsCareerClearedAt: 1 } }), 'started');
      assert.strictEqual(getHubDropLockReason({ type: 'jobhub', data: {} }), null);
    },
  },
  {
    name: 'career swap flow: Clear Career Data keeps jobs, a new compile owes a Board re-score, and completing it restores ordinary reuse',
    run: async () => {
      const nodeId = 'swap-hub';
      const oldGeneration = capabilityFor(nodeId, '55555555-5555-4555-8555-555555555555');
      const pool = [...JOBS, { title: 'Extra', company: 'Pool', url: 'https://jobs.example.test/extra' }];
      const start = terminalHub(nodeId, {
        careerSnapshotId: OTHER_SNAPSHOT,
        careerImportGeneration: oldGeneration,
        careerImportConsumption: { capability: oldGeneration, generation: oldGeneration, origin: 'standalone' },
        careerImportCompilation: approvedReceipt(oldGeneration, OTHER_SNAPSHOT),
        resumeProfile: { name: 'Old' },
        careerFilePaths: ['/career/old.md'],
        preferenceCandidatePool: pool,
        lastCompletedRunAt: 1_790_000_000_000,
      });
      assert.strictEqual(classifyJobBoardSourceAdmission(start).kind, 'reuse-terminal');

      // 1. Clear Career Data: identity gone, jobs/pool/run/history kept, Board blocks Combine-reuse.
      const cleared = { ...start, data: applyPatch(start.data, buildJobHubCareerOnlyClearPatch({ jobAnalysisClearedAt: 10, now: 11 })) };
      assert.strictEqual(cleared.data.scoredJobs, JOBS);
      assert.strictEqual(cleared.data.preferenceCandidatePool, pool);
      assert.strictEqual(cleared.data.jobRunId, 'terminal-run');
      assert.strictEqual(cleared.data.lastCompletedRunAt, 1_790_000_000_000);
      assert.strictEqual(classifyJobBoardSourceAdmission(cleared).kind, 'career-cleared-awaiting-files');
      assert.strictEqual(getHubDropLockReason(cleared), null);

      // 2. Drop + compile (what acceptCareerFiles/compileCareerFiles write in keep-jobs mode).
      const generation = capabilityFor(nodeId);
      const begun = beginCareerImportCompilation({ generation, attemptId: 'attempt-x' });
      const dropped = { ...cleared, data: applyPatch(cleared.data, {
        inputLocked: true, careerFilePaths: ['/career/new.md'], careerImportGeneration: generation,
        careerImportFreshCapability: generation, careerImportConsumption: null, careerImportCompilation: begun,
      }) };
      assert.strictEqual(classifyJobBoardSourceAdmission(dropped).kind, 'career-import-compiling');
      const approved = approveCareerImportCompilation(begun, { generation, attemptId: 'attempt-x', careerSnapshotId: SNAPSHOT });
      const compiled = { ...dropped, data: applyPatch(dropped.data, {
        hubState: 'done', careerSnapshotId: SNAPSHOT, resumeProfile: { name: 'New' }, careerImportCompilation: approved,
        savedJobsRescore: buildSavedJobsRescoreMarker({ careerSnapshotId: SNAPSHOT, generation }), savedJobsCareerClearedAt: null,
      }) };
      assert.deepStrictEqual(classifyJobBoardSourceAdmission(compiled), { kind: 'rescore-saved-jobs', careerSnapshotId: SNAPSHOT, savedJobCount: 2 });
      assert.deepStrictEqual(partitionJobBoardSourceAdmissions([compiled]).rescore.map(entry => entry.sourceId), [nodeId]);

      // 3. A successful re-score retires the marker and spends the import exactly once.
      const done = { ...compiled, data: applyPatch(compiled.data, savedJobsRescoreCompletionPatch(compiled.data, SNAPSHOT, { nodeId })) };
      assert.strictEqual(done.data.savedJobsRescore, null);
      assert.strictEqual(done.data.careerImportFreshCapability, null);
      assert.strictEqual(done.data.careerImportConsumption.origin, 'saved-jobs-rescore');
      const reuse = classifyJobBoardSourceAdmission(done);
      assert.strictEqual(reuse.kind, 'reuse-terminal');
      assert.strictEqual(reuse.outcome.runId, 'terminal-run');
    },
  },
  {
    name: 'Job Search integration: career-only clear uses no exact-run tombstone; compile keeps jobs listed; re-score commit retires its marker',
    run: async () => {
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      const clear = sliceBetween(search, "const handleClearCareerFiles = useCallback(async (e, requestedMode = 'all') => {", 'const handleClearCareerData = useCallback');
      assert(clear.includes('const jobAnalysisClearedRunId = clearsResults ? normalizeJobAnalysisClearRunId(runId) : null;'),
        'kept jobs re-score under their scrape run id, so a career-only clear must fence by timestamp only');
      assert(clear.includes('if (runId && clearsResults) {'), 'a career-only clear must keep the completed run files');
      assert(clear.indexOf('if (clearsResults) {\n      // Source cards belong to the cleared scrape.') > clear.indexOf('processingRunsRef.current.cancel();'),
        'only clears that remove results may delete source cards');
      const compile = sliceBetween(search, 'const compileCareerFiles = useCallback', 'const startProcessingWithProfile = useCallback');
      assert(compile.includes("hubState: retainSavedJobs ? 'done' : 'parsing'") && compile.includes("hubState: retainSavedJobs ? 'done' : 'empty',"),
        'a keep-jobs compile must hold the completed state so the saved jobs stay listed');
      assert(compile.includes('...(retainSavedJobs ? { savedJobsRescore: rescoreMarker, savedJobsCareerClearedAt: null } : {}),'),
        'the approved keep-jobs compile must record the owed re-score in the same commit');
      const reanalyze = sliceBetween(search, 'const handleReanalyze = useCallback', "// Drop the hub's career identity");
      assert((reanalyze.match(/savedJobsRescoreCompletionPatch\(node\?\.data, admittedReanalysisCareerSnapshotId, \{ nodeId: currentId \}\)/g) || []).length === 2,
        'both the scored and the all-filtered re-score commits must retire the marker');
      assert(reanalyze.includes('if (!queueManagedExternally) lease = await moduleRunQueue.acquireModuleRun({'),
        'a Board-managed re-score must not take the lane its Board already holds');
      const followUp = sliceBetween(search, 'const continueSavedJobsRescore = useCallback', 'const acceptCareerFiles = useCallback');
      assert(followUp.indexOf('isJobSearchConnectedToBoard(id, getNodes(), getEdges())') < followUp.indexOf('handleReanalyzeRef.current?.({ savedJobsRescore: true, ...queueOptions })'),
        'a Board-connected hub must leave the re-score to its Board rather than starting it standalone');
    },
  },
  {
    name: 'Job Board integration: Combine builds from the listings the Board took from its streams, never from a Job Search card\'s own result',
    run: async () => {
      const board = readSource('../../apps/job-board/src/nodes/JobBoardNode.jsx');
      const combine = sliceBetween(board, 'function liveCombineInputs(boardId, nodes, edges) {', 'function boardInputSignature');
      assert(combine.includes('const intake = jobBoardIntakeSnapshot(boardId);')
        && combine.includes('const scoredJobs = intake.rowsByStream.get(node.id) || [];')
        && combine.includes('const preferenceCandidatePool = intake.filteredByStream.get(node.id) || [];'),
      'the Board\'s rows and its ruled-out pool come from its own intake');
      assert(!combine.includes('data.scoredJobs') && !combine.includes('data.preferenceCandidatePool'),
        'a Job Search card\'s saved result is not a Board input');
      assert(combine.includes('runId: jobBoardStreamRunId(node.id),') && combine.includes('operationAuthority: null,'),
        'a stream has no search run to name');
      assert(board.includes('if (isJobBoardStreamRunId(module.runId)) continue;'), 'nothing is stamped on the Job Search card for a stream');
    },
  },
  {
    name: 'saved jobs keep their scores when new career data is the same or under 10% different from the version they were scored with',
    run: () => {
      const V1 = '1'.repeat(64); const V2 = '2'.repeat(64); const V3 = '3'.repeat(64);
      const rows = [{ id: 'a', matchScore: 80, careerSnapshotId: V1 }, { id: 'b', matchScore: 60, careerSnapshotId: V1 }];
      const hub = { hubState: 'done', scoredJobs: rows, careerSnapshotId: V2, careerImportFreshCapability: createJobCareerImportCapability('hub'), careerImportGeneration: 'unused' };
      hub.careerImportGeneration = hub.careerImportFreshCapability;

      // Same career data: nothing to measure, scores kept, rows untouched.
      assert.deepStrictEqual(savedJobVersionsToCompare(hub, V1), []);
      const same = savedJobsRescoreDecision(hub, { careerSnapshotId: V1 });
      assert(same.keepScores && same.maxDifference === 0 && same.reason === 'same-career-data');
      const samePatch = savedJobsRescoreSkipPatch({ ...hub, careerSnapshotId: V1 }, { careerSnapshotId: V1, nodeId: 'hub', now: 5 });
      assert(!('scoredJobs' in samePatch), 'rows already on this version are not rewritten');
      assert(samePatch.savedJobsRescore === null && samePatch.savedJobsCareerClearedAt === null);
      assert(samePatch.savedJobsRescoreSkip.careerSnapshotId === V1 && samePatch.savedJobsRescoreSkip.threshold === 0.1);

      // Under 10%: kept, rows re-bound, each remembering its true version.
      assert.deepStrictEqual(savedJobVersionsToCompare(hub, V2), [V1]);
      const small = savedJobsRescoreDecision(hub, { careerSnapshotId: V2, differences: { [V1]: 0.04 } });
      assert(small.keepScores && small.maxDifference === 0.04 && small.reason === 'career-nearly-unchanged');
      const patch = savedJobsRescoreSkipPatch(hub, { careerSnapshotId: V2, maxDifference: 0.04, nodeId: 'hub', now: 5 });
      assert(patch.scoredJobs.every(row => row.careerSnapshotId === V2 && row.scoredCareerSnapshotId === V1));
      assert(patch.scoredJobs[0].matchScore === 80, 'scores are untouched');
      assert(patch.scoringCareerSnapshotId === V2);
      assert(patch.careerImportFreshCapability === null
        && patch.careerImportConsumption.origin === 'saved-jobs-rescore-skipped'
        && patch.careerImportConsumption.capability === hub.careerImportFreshCapability,
      'keeping the scores spends the one-shot import permission, as a finished re-score does');
      const kept = { ...hub, ...patch };
      assert(currentSavedJobsRescoreSkip(kept)?.maxDifference === 0.04);
      assert(currentSavedJobsRescoreSkip({ ...kept, careerSnapshotId: V3 }) === null, 'a later career change voids the record');
      assert(currentSavedJobsRescoreSkip({ ...kept, savedJobsRescore: { version: 1 } }) === null);
      assert(pendingSavedJobsRescore(kept) === null, 'no re-score is requested');
      // The re-bound rows are what a later search on the same Board carries forward.
      assert(carriedJobsForTerminal(
        { ...kept, carriedResults: { runId: 'old-run', careerSnapshotId: V2 } },
        { jobRunId: 'new-run', careerSnapshotId: V2 },
      ).length === 2);

      // Small edits cannot add up unnoticed: the next comparison is against V1.
      assert.deepStrictEqual(savedJobScoringSnapshotIds(kept), [V1]);
      assert.deepStrictEqual(savedJobVersionsToCompare(kept, V3), [V1]);
      const drifted = savedJobsRescoreDecision(kept, { careerSnapshotId: V3, differences: { [V1]: 0.12, [V2]: 0.05 } });
      assert(!drifted.keepScores && drifted.reason === 'career-changed');
      // Going back to the true version drops the separate record.
      const back = savedJobsRescoreSkipPatch(kept, { careerSnapshotId: V1, nodeId: 'hub' });
      assert(back.scoredJobs.every(row => row.careerSnapshotId === V1 && !('scoredCareerSnapshotId' in row)));

      // Everything else re-scores.
      assert(!savedJobsRescoreDecision(hub, { careerSnapshotId: V2, differences: { [V1]: 0.1 } }).keepScores, 'exactly 10% re-scores');
      assert(!savedJobsRescoreDecision(hub, { careerSnapshotId: V2, differences: { [V1]: null } }).keepScores, 'an unreadable earlier version re-scores');
      assert(!savedJobsRescoreDecision(hub, { careerSnapshotId: V2 }).keepScores, 'no measurement re-scores');
      assert(!savedJobsRescoreDecision({ ...hub, scoredJobs: [...rows, { id: 'c', matchScore: 50 }] }, { careerSnapshotId: V1 }).keepScores,
        'a saved row with no recorded version re-scores');
      assert(savedJobScoringSnapshotIds({ scoredJobs: [] }) === null && !savedJobsRescoreDecision({ scoredJobs: [] }, { careerSnapshotId: V1 }).keepScores);
      const many = Array.from({ length: 22 }, (_, index) => ({ id: `r${index}`, careerSnapshotId: index.toString(16).padStart(2, '0').repeat(32) }));
      assert(savedJobVersionsToCompare({ scoredJobs: many }, V1) === null, 'more versions than one comparison reads re-scores');
      assert(buildJobHubCareerOnlyClearPatch({}).savedJobsRescoreSkip === null, 'Clear Career Data drops the record');

      // With no re-score owed, a card already shown on its Board is searched again or reused, never re-scored.
      const admitted = classifyJobBoardSourceAdmission({ id: 'hub', type: 'jobhub', data: {
        ...kept, jobRunId: 'old-run', resultDisposition: 'scored',
        careerImportCompilation: null,
      } }, { boardId: 'board' });
      assert(admitted.kind !== 'rescore-saved-jobs', `admission must not be a re-score (was ${admitted.kind})`);
    },
  },
  {
    name: 'Clear Career Data removes only this card\'s older unfinished search, never the protected run or a newer one',
    run: () => {
      const info = { found: true, nodeId: 'hub', runId: 'leftover' };
      const at = { nodeId: 'hub', clearedAt: 100, startedAt: 50 };
      assert(leftoverRunToDiscardOnClear(info, { ...at, protectedRunId: 'kept-run' }) === 'leftover');
      assert(leftoverRunToDiscardOnClear(info, { ...at, protectedRunId: null }) === 'leftover');
      assert(leftoverRunToDiscardOnClear(info, { ...at, startedAt: 100 }) === 'leftover', 'started exactly at the Clear still predates it');
      assert(leftoverRunToDiscardOnClear(info, { ...at, protectedRunId: 'leftover' }) === null, 'the kept jobs\' own run stays');
      assert(leftoverRunToDiscardOnClear(info, { ...at, startedAt: 101 }) === null, 'a run started after the Clear is a newer search');
      assert(leftoverRunToDiscardOnClear(info, { ...at, startedAt: null }) === null);
      assert(leftoverRunToDiscardOnClear(info, { ...at, clearedAt: null }) === null);
      assert(leftoverRunToDiscardOnClear({ ...info, nodeId: 'other' }, at) === null, 'another card\'s run is never touched');
      assert(leftoverRunToDiscardOnClear({ ...info, nodeId: null }, at) === null, 'an owner-unknown run has its own path');
      assert(leftoverRunToDiscardOnClear({ found: false }, at) === null && leftoverRunToDiscardOnClear(null, at) === null);
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      assert(search.includes('protectedRunId: clearsResults ? runId : (liveData.jobRunId || null),'),
        'a career-only Clear protects the run recorded on the card, not an in-memory id');
    },
  },
];
