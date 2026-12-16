/** Focused adversarial contract: a continuation lease is never authority. */
import { appSourcePath } from '../lib/app-source.mjs';
import assert from 'node:assert/strict';
import { readJobsSource } from './jobsSourceFixture.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import {
  claimJobAnalysisOperationAuthority,
  withCurrentJobAnalysisOperationAuthority,
} from '../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { getJobAnalysisPaths } from '../../shared/electron/ipc/jobAnalysisPaths.js';
import {
  beginJobContinuation,
  claimJobContinuation,
  checkpointJobContinuationResult,
  releaseJobContinuationExecution,
  listJobContinuations,
  readJobContinuationResult,
  validateJobContinuationAuthority,
  publishJobContinuationParentUpdate,
  __jobContinuationPathForTests,
} from '../../shared/electron/ipc/jobContinuation.js';
import {
  buildJobAnalysisSnapshot,
  __createDescriptionRecoveryCheckpointForTests,
  __saveJobAnalysisSnapshotForTests,
  __saveDescriptionRecoverySnapshotIfCurrentForTests,
  __loadDescriptionRecoveryCheckpointForTests,
} from '../../dev/electron/ipc/jobs.js';

import {
  assessDescriptionRecoveryCheckpoint,
  loadDescriptionRecoveryCheckpoint,
  saveDescriptionRecoverySnapshotIfCurrent,
} from '../../shared/electron/ipc/jobs/analysisStore.js';
import { sealCoordinatorPausedRunParent } from '../../apps/job-search/electron/ipc/jobs/coordinatorPauseSeal.js';
import { dedupScoringRows } from '../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js';
import { startRun } from '../test-dependencies.js';

const sha = value => crypto.createHash('sha256').update(value).digest('hex');

export async function runJobContinuationAuthorityContract() {
  const careerSnapshotId = 'a'.repeat(64);
  const sender = { once() {} };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-continuation-authority-'));
  const canvas = path.join(dir, 'canvas.json');
  const nodeId = 'hub-contract';
  const parentRunId = 'run-contract';
  const base = {
    kind: 'search', careerSnapshotId, runId: null, analysisRevisionId: null,
    fingerprint: null, continuationId: null, sourceArtifactFingerprint: null,
  };
  try {
    await fs.writeFile(canvas, '{}\n');
    const first = await claimJobAnalysisOperationAuthority({
      canvasFilePath: canvas, hubId: nodeId, operationId: 'contract-s1', semanticBase: base,
    });
    assert.equal(first.admitted, true, 'S1 authority claim must succeed');
    const snapshot = { nodeId, sourceHubId: nodeId, runId: parentRunId, careerSnapshotId, operationAuthority: first.receipt };
    const serialized = `${JSON.stringify(snapshot)}\n`;
    const digest = sha(serialized);
    const paths = getJobAnalysisPaths(canvas, null, nodeId);
    await withCurrentJobAnalysisOperationAuthority({ canvasFilePath: canvas, hubId: nodeId, ...first.receipt }, async (_record, stage) => {
      await stage({ publications: [{ slot: 'current', digest }] });
      await fs.writeFile(paths.jsonPath, serialized, { mode: 0o600 });
      return { ok: true };
    });
    const identity = {
      nodeId, parentRunId, profileFingerprint: 'c'.repeat(64), kind: 'late-source-refresh',
      operation: 'resume-job-source', sourceId: 'usajobs', careerSnapshotId,
      operationAuthority: first.receipt, parentArtifactFingerprint: digest,
      searchWindow: { startTimestamp: 1, endTimestamp: 2 }, canonicalLocation: 'Toronto',
      generationFingerprint: 'generation-contract', recoveryMode: 'automatic', now: Date.now(),
    };
    const started = await beginJobContinuation(canvas, identity);
    assert.equal(started.ok, true, `sealed S1 snapshot permits exact continuation intent: ${JSON.stringify(started)}`);
    const badPin = await beginJobContinuation(canvas, { ...identity, careerSnapshotId: 'b'.repeat(64), now: Date.now() + 1 });
    assert.equal(badPin.ok, false, 'wrong career pin must create no continuation');
    // Exercise the actual renderer claim argument expressions against the host
    // store. A public begin/list response deliberately has no canvasFilePath;
    // tests that spread the original begin inputs masked this IPC regression.
    for (const component of ['JobSourceCardNode']) {
      const source = await fs.readFile(appSourcePath(`src/nodes/${component}.jsx`), 'utf8');
      const calls = [...source.matchAll(/claimJobContinuation\?\.\((\{[\s\S]*?\n\s*\})\);/g)];
      assert.equal(calls.length, 2, `${component} must exercise both saved and fresh claims`);
      for (const [index, call] of calls.entries()) {
        const sourceRecovery = component === 'JobSourceCardNode';
        const automatic = index === 0;
        const begun = await beginJobContinuation(canvas, {
          ...identity,
          kind: sourceRecovery ? 'source-recovery' : 'late-source-refresh',
          operation: automatic ? 'resume-job-source' : 'resolve-job-source',
          sourceId: sourceRecovery ? 'linkedin' : 'usajobs',
          generationFingerprint: `${component}-${index}`,
          recoveryMode: sourceRecovery && !automatic ? 'manual' : 'automatic',
        });
        assert.equal(begun.ok, true, 'renderer fixture commits a sealed parent checkpoint');
        assert.equal(Object.hasOwn(begun.intent, 'canvasFilePath'), false, 'public intents omit the canvas path');
        const claimArgs = vm.runInNewContext(`(${call[1]})`, {
          continuationIntent: begun.intent,
          continuationIdentity: { canvasFilePath: canvas },
          canvasFilePath: canvas,
        });
        const { canvasFilePath: ownerCanvas, ...unscopedArgs } = claimArgs;
        const unscoped = await claimJobContinuation(undefined, unscopedArgs, { sender });
        assert.equal(unscoped.ok, false, 'the old unscoped IPC envelope is rejected before execution');
        assert.equal(ownerCanvas, canvas, 'renderer supplies the current owning canvas independently of the intent');
        const execution = await claimJobContinuation(ownerCanvas, claimArgs, { sender });
        assert.equal(execution.ok, true, `${component} ${automatic ? 'saved' : 'fresh'} claim: ${JSON.stringify(execution)}`);
        assert.ok(execution.leaseToken, 'claim reaches executable provider ownership');
        assert.equal(releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender), true);
      }
    }
    const claimed = await claimJobContinuation(canvas, { ...identity, intentId: started.intent.intentId }, { sender });
    assert.equal(claimed.ok, true, `exact identity claims one execution lease: ${JSON.stringify(claimed)}`);
    const second = await claimJobAnalysisOperationAuthority({
      canvasFilePath: canvas, hubId: nodeId, operationId: 'contract-s2',
      semanticBase: { ...base, kind: 'resolved-source-continuation', runId: parentRunId, continuationId: started.intent.intentId },
      predecessor: first.receipt,
    });
    assert.equal(second.admitted, true, 'S2 supersedes S1 through its exact predecessor');
    assert.equal(releaseJobContinuationExecution(started.intent.intentId, claimed.leaseToken, sender), true);
    const reboundS2 = await claimJobContinuation(canvas, { ...identity, operationAuthority: second.receipt, intentId: started.intent.intentId }, { sender });
    assert.equal(reboundS2.ok, true, 'S2 atomically adopts its exact S1 continuation');
    assert.equal(reboundS2.rebound, true, 'S2 adoption is reported without exposing authority internals');
    const third = await claimJobAnalysisOperationAuthority({
      canvasFilePath: canvas, hubId: nodeId, operationId: 'contract-s3',
      semanticBase: { ...base, kind: 'resume', runId: parentRunId, continuationId: reboundS2.intent.intentId },
      predecessor: second.receipt,
    });
    assert.equal(third.admitted, true, 'S3 is an exact one-step S2 successor');
    const late = await checkpointJobContinuationResult(canvas, {
      nodeId, parentRunId, intentId: reboundS2.intent.intentId, leaseToken: reboundS2.leaseToken,
      operation: 'resume-job-source', careerSnapshotId,
      operationAuthority: second.receipt, parentArtifactFingerprint: digest, result: { success: true, resolved: true, items: [] },
    }, { sender });
    assert.equal(late.saved, false, 'late S1 cannot checkpoint after S2');
    assert.equal(late.operationSuperseded, true, 'late S2 cannot checkpoint after S3');
    assert.equal(releaseJobContinuationExecution(reboundS2.intent.intentId, reboundS2.leaseToken, sender), true);
    const reboundS3 = await claimJobContinuation(canvas, { ...identity, operationAuthority: third.receipt, intentId: reboundS2.intent.intentId }, { sender });
    assert.equal(reboundS3.ok, true, `S3 adopts only the immediately rebound S2 continuation: ${JSON.stringify(reboundS3)}`);
    assert.equal(releaseJobContinuationExecution(reboundS3.intent.intentId, reboundS3.leaseToken, sender), true);
    return { rendererClaimPaths: 2, s1ToS3ExactRebind: true };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function runSourceRecoveryPublicationContract() {
  const source = readJobsSource('recoveryHandlers');
  for (const marker of ['const persistRecoveryPool = async', 'const persistSourceRecoveryJobs = async']) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-source-publication-'));
    const canvasFilePath = path.join(dir, 'canvas.json');
    const sender = { once() {} };
    let execution;
    try {
      await fs.writeFile(canvasFilePath, '{}');
      const careerSnapshotId = 'a'.repeat(64);
      const claimedAuthority = await claimJobAnalysisOperationAuthority({
        canvasFilePath, hubId: 'hub', operationId: 'source-recovery-contract',
        semanticBase: { kind: 'search', careerSnapshotId },
      });
      const operationAuthority = claimedAuthority.receipt;
      const row = { source: 'linkedin', title: 'Engineer', company: 'Example', url: 'https://example.invalid/job', snippet: 'Job description. '.repeat(50) };
      let snapshot = buildJobAnalysisSnapshot({
        jobs: [row], descriptionRecoveryJobs: [row], profile: {}, careerData: {}, careerSnapshotId,
        operationAuthority, nodeId: 'hub', snapshotContext: { sourceHubId: 'hub', runId: 'run', canvasFilePath },
      }).snapshot;
      // A gathered run's saved scrape carries its collection record, while the
      // recovery pool a Solve rebuilds from does not. Every Solve save copies
      // that record across, so the saved bytes differ from the rebuilt object.
      const collectionEvidence = {
        runId: 'run', disposition: 'unfinished-sources', startedAt: 1_700_000_000_000,
        completedAt: 1_700_000_600_000, unfinishedSourceCount: 1, completedSourceIds: ['indeed'],
      };
      await __saveJobAnalysisSnapshotForTests({ ...snapshot, collectionEvidence });
      assert.equal((await __createDescriptionRecoveryCheckpointForTests(snapshot)).saved, true);
      const begun = await beginJobContinuation(canvasFilePath, {
        nodeId: 'hub', parentRunId: 'run', profileFingerprint: 'c'.repeat(64),
        kind: 'source-recovery', operation: 'resolve-job-source', sourceId: 'linkedin',
        careerSnapshotId, operationAuthority, recoveryMode: 'manual', now: Date.now(),
      });
      assert.equal(begun.ok, true);
      execution = await claimJobContinuation(canvasFilePath, { ...begun.intent, allowManualResume: true }, { sender });
      assert.equal(execution.ok, true);
      const ownership = {
        nodeId: 'hub', parentRunId: 'run', intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
        operation: 'resolve-job-source', careerSnapshotId, operationAuthority,
        parentArtifactFingerprint: execution.intent.parentArtifactFingerprint,
      };
      // Simulate a crash after the durable intent update but before any bytes
      // are published. The old sealed layout must still be usable.
      await assert.rejects(publishJobContinuationParentUpdate(canvasFilePath, {
        ...ownership, nextParentArtifactFingerprint: 'd'.repeat(64),
      }, { sender }, async () => { throw new Error('injected-before-publication'); }), /injected/);
      assert.equal((await validateJobContinuationAuthority(canvasFilePath, ownership, { sender })).ok, true);
      const start = source.indexOf('buildJobAnalysisSnapshot({', source.indexOf(marker));
      const end = source.indexOf('\n      });', start);
      // LinkedIn has deeper indentation than the generic source rebuild.
      const linkedInEnd = source.indexOf('\n          });', start);
      const argumentEnd = marker.includes('persistRecoveryPool') ? linkedInEnd : end;
      const argsExpression = source.slice(start + 'buildJobAnalysisSnapshot('.length, argumentEnd) + '\n' + (marker.includes('persistRecoveryPool') ? '          }' : '      }');
      assert.ok(argumentEnd > start, 'production snapshot rebuild arguments are present');
      for (let pass = 1; pass <= 2; pass++) {
        const jobs = [{ ...row, snippet: `Recovered pass ${pass}. `.repeat(50) }];
        const args = vm.runInNewContext(`(${argsExpression})`, {
          snapshot, sourceRecoverySnapshot: snapshot, scoringJobs: jobs, descriptionRecoveryJobs: jobs,
          descriptionRecoveryState: null, operationAuthority, nodeId: 'hub', canvasFilePath,
          dedupScoringRows, dedupedScoringJobs: dedupScoringRows(jobs).jobs,
        });
        const built = buildJobAnalysisSnapshot(args).snapshot;
        // Pass 2 carries an unreadable copy of the collection record. The save
        // replaces it with the saved scrape's record, and the continuation
        // digest must name those written bytes.
        const next = pass === 2
          ? { ...built, collectionEvidence: { runId: 'run', disposition: 'not-a-disposition' } }
          : built;
        assert.deepEqual(next.operationAuthority, operationAuthority, 'the production rebuild retains write authority');
        const saved = await __saveDescriptionRecoverySnapshotIfCurrentForTests(next, {
          nodeId: 'hub', jobRunId: 'run', sender, continuation: ownership,
        });
        assert.equal(saved.saved, true, JSON.stringify(saved));
        assert.equal(saved.globalSaved, true);
        assert.equal((await __loadDescriptionRecoveryCheckpointForTests(canvasFilePath, 'hub', 'run')).snapshot.jobs[0].snippet, jobs[0].snippet);
        assert.equal((await validateJobContinuationAuthority(canvasFilePath, ownership, { sender })).ok, true, 'own publication preserves exact replay admission');
        const written = JSON.parse(await fs.readFile(getJobAnalysisPaths(canvasFilePath, null, 'hub').jsonPath, 'utf8'));
        assert.equal(written.collectionEvidence?.disposition, 'unfinished-sources', 'the saved collection record survives every Solve save');
        snapshot = next;
      }
      let unauthorizedPublish = false;
      const unauthorized = await publishJobContinuationParentUpdate(canvasFilePath, {
        ...ownership, nextParentArtifactFingerprint: 'd'.repeat(64),
      }, { sender: { once() {} } }, async () => { unauthorizedPublish = true; });
      assert.equal(unauthorized.saved, false);
      assert.equal(unauthorizedPublish, false, 'a different sender cannot authorize parent replacement');
      const nextBytes = `${JSON.stringify({ ...snapshot, marker: 'crash-during-publish' })}\n`;
      const nextDigest = sha(nextBytes);
      for (const writeBytes of [false, true]) {
        await assert.rejects(publishJobContinuationParentUpdate(canvasFilePath, {
          ...ownership, nextParentArtifactFingerprint: nextDigest,
        }, { sender }, async stage => {
          await stage({ publications: [{ slot: 'current', digest: nextDigest }] });
          if (writeBytes) await fs.writeFile(getJobAnalysisPaths(canvasFilePath, null, 'hub').jsonPath, nextBytes);
          throw new Error('injected-during-publication');
        }), /injected/);
        assert.equal((await validateJobContinuationAuthority(canvasFilePath, ownership, { sender })).ok, true,
          'both old and new layouts remain admissible around a staged publication crash');
      }
      const result = { resolved: true, items: snapshot.jobs, replaceSourceItems: true };
      assert.equal((await checkpointJobContinuationResult(canvasFilePath, { ...ownership, result }, { sender })).saved, true);
      assert.equal(releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender), true);
      const [listed] = await listJobContinuations(canvasFilePath, 'hub');
      execution = await claimJobContinuation(canvasFilePath, { ...listed, allowManualResume: true }, { sender });
      assert.equal(execution.ok, true, 'fresh discovery reclaims the updated parent after renderer restart');
      const replay = await readJobContinuationResult(canvasFilePath, { ...ownership, leaseToken: execution.leaseToken }, { sender });
      assert.equal(replay.found, true);
      assert.deepEqual(replay.result, result);
      releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender);
      const successor = await claimJobAnalysisOperationAuthority({
        canvasFilePath, hubId: 'hub', operationId: 'source-recovery-successor',
        semanticBase: { kind: 'resume', careerSnapshotId, runId: 'run', continuationId: listed.intentId },
        predecessor: operationAuthority,
      });
      assert.equal(successor.admitted, true);
      execution = await claimJobContinuation(canvasFilePath, {
        ...listed, operationAuthority: successor.receipt, allowManualResume: true,
      }, { sender });
      assert.equal(execution.ok, true, 'exact successor adopts the updated parent');
      Object.assign(ownership, {
        intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
        operationAuthority: successor.receipt,
      });
      snapshot = { ...snapshot, operationAuthority: successor.receipt };
      const successorSave = await __saveDescriptionRecoverySnapshotIfCurrentForTests(snapshot, {
        nodeId: 'hub', jobRunId: 'run', sender, continuation: ownership,
      });
      assert.equal(successorSave.saved, true, 'a rebound continuation publishes with its current authority');
      assert.equal((await validateJobContinuationAuthority(canvasFilePath, ownership, { sender })).ok, true);
      // An unrelated same-authority rewrite is still not an admitted parent.
      await __saveJobAnalysisSnapshotForTests({ ...snapshot, marker: 'unregistered-rewrite' });
      assert.equal((await validateJobContinuationAuthority(canvasFilePath, { ...ownership, leaseToken: execution.leaseToken }, { sender })).ok, false);
    } finally {
      if (execution?.leaseToken) releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender);
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}

export async function runSiblingSourceRecoveryPublicationContract() {
  const sender = { once() {} };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-sibling-publication-'));
  const canvasFilePath = path.join(dir, 'canvas.json');
  const leases = [];
  try {
    await fs.writeFile(canvasFilePath, '{}');
    const careerSnapshotId = 'a'.repeat(64);
    const operationAuthority = (await claimJobAnalysisOperationAuthority({
      canvasFilePath, hubId: 'hub', operationId: 'sibling-publication-contract',
      semanticBase: { kind: 'search', careerSnapshotId },
    })).receipt;
    const row = { source: 'linkedin', title: 'Engineer', company: 'Example', url: 'https://example.invalid/job', snippet: 'Job description. '.repeat(50) };
    const snapshot = buildJobAnalysisSnapshot({
      jobs: [row], descriptionRecoveryJobs: [row], profile: {}, careerData: {}, careerSnapshotId,
      operationAuthority, nodeId: 'hub', snapshotContext: { sourceHubId: 'hub', runId: 'run', canvasFilePath },
    }).snapshot;
    await __saveJobAnalysisSnapshotForTests(snapshot);
    assert.equal((await __createDescriptionRecoveryCheckpointForTests(snapshot)).saved, true);
    const jsonPath = getJobAnalysisPaths(canvasFilePath, null, 'hub').jsonPath;
    const begin = async sourceId => {
      const begun = await beginJobContinuation(canvasFilePath, {
        nodeId: 'hub', parentRunId: 'run', profileFingerprint: 'c'.repeat(64),
        kind: 'source-recovery', operation: 'resolve-job-source', sourceId,
        careerSnapshotId, operationAuthority, recoveryMode: 'manual', now: Date.now(),
      });
      assert.equal(begun.ok, true, JSON.stringify(begun));
      return begun.intent;
    };
    const claim = async intent => {
      const execution = await claimJobContinuation(canvasFilePath, { ...intent, allowManualResume: true }, { sender });
      assert.equal(execution.ok, true, JSON.stringify(execution));
      leases.push(execution);
      return {
        nodeId: 'hub', parentRunId: 'run', intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
        operation: 'resolve-job-source', careerSnapshotId, operationAuthority,
        parentArtifactFingerprint: execution.intent.parentArtifactFingerprint,
      };
    };
    const publish = async (ownership, marker) => {
      const bytes = `${JSON.stringify({ ...snapshot, marker })}\n`;
      const digest = sha(bytes);
      const published = await publishJobContinuationParentUpdate(canvasFilePath, {
        ...ownership, nextParentArtifactFingerprint: digest,
      }, { sender }, async stage => {
        await stage({ publications: [{ slot: 'current', digest }] });
        await fs.writeFile(jsonPath, bytes, { mode: 0o600 });
        return { saved: true };
      });
      return { published, digest };
    };
    const validate = ownership => validateJobContinuationAuthority(canvasFilePath, ownership, { sender });
    const intentA = await begin('linkedin');
    const intentB = await begin('indeed');
    assert.equal(intentA.parentArtifactFingerprint, intentB.parentArtifactFingerprint, 'both intents pin the same sealed parent');
    const a = await claim(intentA);
    const b = await claim(intentB);
    const first = await publish(a, 'published-by-a');
    assert.equal(first.published.saved, true, JSON.stringify(first.published));
    assert.equal((await validate(a)).ok, true, 'the publisher stays admitted');
    const bValid = await validate(b);
    assert.equal(bValid.ok, true, `sibling claimed before the publication is not fenced: ${JSON.stringify(bValid)}`);
    const [storedB] = (await listJobContinuations(canvasFilePath, 'hub')).filter(intent => intent.intentId === b.intentId);
    assert.equal(storedB.parentArtifactFingerprint, b.parentArtifactFingerprint, 'a sibling keeps its original pin');
    const second = await publish(b, 'published-by-b');
    assert.equal(second.published.saved, true, JSON.stringify(second.published));
    const third = await publish(a, 'published-by-a-again');
    assert.equal(third.published.saved, true, `the first publisher can publish again: ${JSON.stringify(third.published)}`);
    assert.equal((await validate(a)).ok, true);
    assert.equal((await validate(b)).ok, true);
    // Bytes replaced by something that is not a sibling publication stay refused.
    await __saveJobAnalysisSnapshotForTests({ ...snapshot, marker: 'unregistered-rewrite' });
    const staleA = await validate(a);
    const staleB = await validate(b);
    assert.equal(staleA.ok, false, 'an unrelated rewrite still supersedes the publisher');
    assert.equal(staleB.ok, false, 'an unrelated rewrite still supersedes the sibling');
    assert.equal(staleB.reason, 'parent-artifact-superseded', JSON.stringify(staleB));
    const refused = await publish(b, 'after-unrelated-rewrite');
    assert.notEqual(refused.published.saved, true, 'a stale sibling cannot publish');
  } finally {
    for (const lease of leases) releaseJobContinuationExecution(lease.intent.intentId, lease.leaseToken, sender);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Report 2026-11-19: three Solves on LinkedIn each left a ~10 MB terminal
 * result in the sidecar, the fourth write crossed the file limit, and every
 * later Solve failed with "could not be saved for exact restart replay".
 */
async function runRepeatedSolveRetirementContract() {
  const sender = { once() {} };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-repeated-solve-'));
  const canvasFilePath = path.join(dir, 'canvas.json');
  try {
    await fs.writeFile(canvasFilePath, '{}');
    const careerSnapshotId = 'a'.repeat(64);
    const operationAuthority = (await claimJobAnalysisOperationAuthority({
      canvasFilePath, hubId: 'hub', operationId: 'repeated-solve-contract',
      semanticBase: { kind: 'search', careerSnapshotId },
    })).receipt;
    const row = { source: 'linkedin', title: 'Engineer', company: 'Example', url: 'https://example.invalid/job', snippet: 'Job description. '.repeat(50) };
    let snapshot = buildJobAnalysisSnapshot({
      jobs: [row], descriptionRecoveryJobs: [row], profile: {}, careerData: {}, careerSnapshotId,
      operationAuthority, nodeId: 'hub', snapshotContext: { sourceHubId: 'hub', runId: 'run', canvasFilePath },
    }).snapshot;
    await __saveJobAnalysisSnapshotForTests(snapshot);
    assert.equal((await __createDescriptionRecoveryCheckpointForTests(snapshot)).saved, true);
    // ~5 MB per result: seven of them cannot share one 32 MB sidecar.
    const bulk = 'x'.repeat(5 * 1024 * 1024);
    let last = null;
    for (let pass = 1; pass <= 7; pass++) {
      const begun = await beginJobContinuation(canvasFilePath, {
        nodeId: 'hub', parentRunId: 'run', profileFingerprint: 'c'.repeat(64),
        kind: 'source-recovery', operation: 'resolve-job-source', sourceId: 'linkedin',
        careerSnapshotId, operationAuthority, recoveryMode: 'manual', now: Date.now(),
      });
      assert.equal(begun.ok, true, `Solve ${pass} begins: ${JSON.stringify(begun)}`);
      const execution = await claimJobContinuation(canvasFilePath, { ...begun.intent, allowManualResume: true }, { sender });
      assert.equal(execution.ok, true, `Solve ${pass} claims: ${JSON.stringify(execution)}`);
      const ownership = {
        nodeId: 'hub', parentRunId: 'run', intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
        operation: 'resolve-job-source', careerSnapshotId, operationAuthority,
        parentArtifactFingerprint: execution.intent.parentArtifactFingerprint,
      };
      const jobs = [{ ...row, snippet: `Recovered pass ${pass}. `.repeat(50) }];
      const next = buildJobAnalysisSnapshot({
        jobs, descriptionRecoveryJobs: jobs, profile: {}, careerData: {}, careerSnapshotId,
        operationAuthority, nodeId: 'hub', snapshotContext: { sourceHubId: 'hub', runId: 'run', canvasFilePath },
      }).snapshot;
      const published = await __saveDescriptionRecoverySnapshotIfCurrentForTests(next, {
        nodeId: 'hub', jobRunId: 'run', sender, continuation: ownership,
      });
      assert.equal(published.saved, true, `Solve ${pass} publishes its parent: ${JSON.stringify(published)}`);
      const result = { resolved: true, items: jobs, replaceSourceItems: true, bulk, pass };
      const receipt = await checkpointJobContinuationResult(canvasFilePath, { ...ownership, result }, { sender });
      assert.equal(receipt.saved, true, `Solve ${pass} saves its result after earlier Solves: ${JSON.stringify(receipt)}`);
      assert.equal(releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender), true);
      last = { ownership, result };
      snapshot = next;
    }
    const listed = await listJobContinuations(canvasFilePath, 'hub');
    assert.equal(listed.length, 1, 'only the Solve whose parent is still current is retained');
    const replayExecution = await claimJobContinuation(canvasFilePath, { ...listed[0], allowManualResume: true }, { sender });
    assert.equal(replayExecution.ok, true, 'the latest Solve stays claimable for restart replay');
    const replay = await readJobContinuationResult(canvasFilePath, { ...last.ownership, leaseToken: replayExecution.leaseToken }, { sender });
    assert.equal(replay.found, true);
    assert.equal(replay.result.pass, 7, 'the retained result is the latest Solve');
    releaseJobContinuationExecution(replayExecution.intent.intentId, replayExecution.leaseToken, sender);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// Reported 2026-11-26: a 35-hour run published a 108 MB snapshot (under the
// writer's 128 MiB bound), but the continuation reader kept its own 64 MiB
// cap, so every Solve was refused as "superseded" before it could start.
export async function runLargeParentArtifactContract() {
  const careerSnapshotId = 'a'.repeat(64);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-continuation-large-'));
  const canvas = path.join(dir, 'canvas.json');
  const nodeId = 'hub-large';
  const parentRunId = 'run-large';
  const base = {
    kind: 'search', careerSnapshotId, runId: null, analysisRevisionId: null,
    fingerprint: null, continuationId: null, sourceArtifactFingerprint: null,
  };
  try {
    await fs.writeFile(canvas, '{}\n');
    const claim = await claimJobAnalysisOperationAuthority({
      canvasFilePath: canvas, hubId: nodeId, operationId: 'large-s1', semanticBase: base,
    });
    assert.equal(claim.admitted, true, 'authority claim must succeed');
    const snapshot = {
      nodeId, sourceHubId: nodeId, runId: parentRunId, careerSnapshotId, operationAuthority: claim.receipt,
      padding: 'x'.repeat(70 * 1024 * 1024),
    };
    const serialized = `${JSON.stringify(snapshot)}\n`;
    assert.ok(Buffer.byteLength(serialized) > 64 * 1024 * 1024, 'fixture must exceed the old 64 MiB cap');
    const digest = sha(serialized);
    const paths = getJobAnalysisPaths(canvas, null, nodeId);
    await withCurrentJobAnalysisOperationAuthority({ canvasFilePath: canvas, hubId: nodeId, ...claim.receipt }, async (_record, stage) => {
      await stage({ publications: [{ slot: 'current', digest }] });
      await fs.writeFile(paths.jsonPath, serialized, { mode: 0o600 });
      return { ok: true };
    });
    const started = await beginJobContinuation(canvas, {
      nodeId, parentRunId, profileFingerprint: 'c'.repeat(64), kind: 'source-recovery',
      operation: 'resolve-job-source', sourceId: 'indeed', careerSnapshotId,
      operationAuthority: claim.receipt, parentArtifactFingerprint: digest,
      searchWindow: { startTimestamp: 1, endTimestamp: 2 }, canonicalLocation: 'Toronto',
      generationFingerprint: 'generation-large', recoveryMode: 'manual', allowManualResume: true,
      now: Date.now(),
    });
    assert.equal(started.ok, true, `a >64 MiB published parent must admit Solve: ${JSON.stringify(started)}`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Report 2026-11-28: every Solve on a paused Coordinator run was refused at
 * begin with "parent-artifact-superseded" because nothing had been sealed
 * (the solo pipeline's pre-pause seal was never ported). search-jobs now
 * seals the paused run's listings; an unsealed run is refused honestly.
 */
export async function runCoordinatorPauseSealContract() {
  const sender = { once() {} };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-coordinator-pause-seal-'));
  const canvasFilePath = path.join(dir, 'canvas.json');
  const nodeId = 'coordinator-1';
  const runId = 'coordinator-run';
  // The Coordinator's snapshot-SET id: never a resolvable member snapshot.
  const careerSnapshotId = 'e'.repeat(64);
  let execution = null;
  try {
    await fs.writeFile(canvasFilePath, '{}');
    const operationAuthority = (await claimJobAnalysisOperationAuthority({
      canvasFilePath, hubId: nodeId, operationId: 'coordinator-pause-seal',
      semanticBase: { kind: 'search', careerSnapshotId },
    })).receipt;
    await startRun(canvasFilePath, {
      runId, startedAt: Date.now(), nodeId, careerSnapshotId, profileFingerprint: 'c'.repeat(64),
      sourceIds: ['linkedin', 'indeed'], operationAuthority,
    });
    const identity = {
      nodeId, parentRunId: runId, profileFingerprint: 'c'.repeat(64),
      kind: 'source-recovery', operation: 'resolve-job-source', sourceId: 'linkedin',
      careerSnapshotId, operationAuthority, recoveryMode: 'manual', allowManualResume: true,
    };
    const unsealed = await beginJobContinuation(canvasFilePath, { ...identity, now: Date.now() });
    assert.equal(unsealed.ok, false);
    assert.equal(unsealed.reason, 'parent-artifact-unsealed', 'nothing sealed is not reported as superseded');

    const described = { source: 'indeed', title: 'Analyst', company: 'Example', url: 'https://example.invalid/a', snippet: 'Job description. '.repeat(50) };
    const walled = { source: 'linkedin', title: 'Engineer', company: 'Example', url: 'https://www.linkedin.com/jobs/view/1', snippet: '' };
    const sealed = await sealCoordinatorPausedRunParent({
      canvasFilePath, nodeId, runId, careerSnapshotId, operationAuthority,
      jobs: [described], descriptionRecoveryJobs: [described, walled],
      descriptionRecoveryState: {}, sourceGatheredCount: 2,
    });
    assert.deepEqual(sealed, { sealed: true, reason: null }, 'a paused Coordinator run seals its listings');

    const begun = await beginJobContinuation(canvasFilePath, { ...identity, now: Date.now() + 1 });
    assert.equal(begun.ok, true, `Solve begins on the sealed paused run: ${JSON.stringify(begun)}`);
    execution = await claimJobContinuation(canvasFilePath, { ...begun.intent, allowManualResume: true }, { sender });
    assert.equal(execution.ok, true, `Solve claims its lease: ${JSON.stringify(execution)}`);

    // resolve-job-source (LinkedIn) reads the run-keyed checkpoint and binds it
    // to the manifest's pin and receipt: a profile-less snapshot is accepted.
    const { snapshot, origin } = await loadDescriptionRecoveryCheckpoint(canvasFilePath, nodeId, runId);
    const ownership = await assessDescriptionRecoveryCheckpoint({ snapshot, origin, nodeId, jobRunId: runId, canvasFilePath });
    assert.equal(ownership.ok, true, `the checkpoint is owned by the paused run: ${JSON.stringify(ownership)}`);
    assert.equal(snapshot.profile ?? null, null, 'no member profile is sealed into a Coordinator snapshot');
    assert.equal(snapshot.descriptionRecoveryJobs.filter(job => job.source === 'linkedin').length, 1, 'the recovery pool keeps the walled rows');

    // The Solve's parent update, rebuilt exactly as persistRecoveryPool does.
    const recovered = { ...walled, snippet: 'Recovered description. '.repeat(40) };
    const next = buildJobAnalysisSnapshot({
      jobs: [described, recovered], descriptionRecoveryJobs: [described, recovered],
      descriptionRecoveryState: snapshot.descriptionRecoveryState,
      profile: snapshot.profile, careerData: snapshot.careerData, careerSnapshotId: snapshot.careerSnapshotId,
      operationAuthority, nodeId: snapshot.nodeId,
      jobPreferences: snapshot.jobPreferences || '', jobPreferencePlan: snapshot.jobPreferencePlan || null,
      snapshotContext: {
        sourceHubId: snapshot.sourceHubId, runId: snapshot.runId, canvasFilePath,
        resumeSummary: snapshot.resumeSummary || '', locationSnapshot: snapshot.locationSnapshot || null,
        sourceGatheredCount: snapshot.sourceGatheredCount,
      },
    }).snapshot;
    const continuation = {
      intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
      operation: 'resolve-job-source', parentArtifactFingerprint: execution.intent.parentArtifactFingerprint,
    };
    // Count whole-snapshot serializations: each one JSON-encodes the `jobs`
    // array (the only array of this shape holding the recovered row).
    const realStringify = JSON.stringify;
    let jobsArrayEncodings = 0;
    JSON.stringify = function countingStringify(value, ...rest) {
      // Only the indented whole-array encoding done by the snapshot serializer.
      if (rest[1] === 2 && Array.isArray(value) && value.length === 2 && value[1]?.snippet?.startsWith('Recovered description.')
        && value[0]?.title === 'Analyst' && value[1]?.title === 'Engineer') jobsArrayEncodings += 1;
      return realStringify.call(this, value, ...rest);
    };
    let published;
    try {
      published = await saveDescriptionRecoverySnapshotIfCurrent(next, { nodeId, jobRunId: runId, sender, continuation });
    } finally {
      JSON.stringify = realStringify;
    }
    assert.equal(published.saved, true, `the Solve publishes its parent update: ${JSON.stringify(published)}`);
    assert.equal(published.globalSaved, true, 'the sealed current snapshot is rewritten too');
    // jobs + descriptionRecoveryJobs are two arrays per serialization. Before,
    // continuation digest, checkpoint and current write each serialized (>=3).
    assert.ok(jobsArrayEncodings > 0 && jobsArrayEncodings <= 2,
      `one snapshot serialization per save, saw ${jobsArrayEncodings} array encodings`);

    const tuple = {
      nodeId, parentRunId: runId, intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
      operation: 'resolve-job-source', careerSnapshotId, operationAuthority,
      parentArtifactFingerprint: execution.intent.parentArtifactFingerprint,
    };
    assert.equal((await validateJobContinuationAuthority(canvasFilePath, tuple, { sender })).ok, true);
    const receipt = await checkpointJobContinuationResult(canvasFilePath, {
      ...tuple, result: { resolved: true, items: [recovered], replaceSourceItems: true },
    }, { sender });
    assert.equal(receipt.saved, true, 'the Solve result is saved for exact replay');
    releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender);
    execution = null;

    // A second Solve on the same run begins against the updated parent.
    const again = await beginJobContinuation(canvasFilePath, { ...identity, sourceId: 'indeed', now: Date.now() + 2 });
    assert.equal(again.ok, true, `a later Solve on the same paused run begins: ${JSON.stringify(again)}`);

    // Report 2026-12-09: a later run under the same authority whose own pause
    // seal failed (artifact-too-large) left only the earlier run's sealed
    // artifacts in the slots. Its Solve was refused as "parent-artifact-
    // mismatch", which the card treats as worth retrying. It is unsealed.
    const laterRunId = 'coordinator-run-2';
    await startRun(canvasFilePath, {
      runId: laterRunId, startedAt: Date.now(), nodeId, careerSnapshotId, profileFingerprint: 'c'.repeat(64),
      sourceIds: ['linkedin', 'indeed'], operationAuthority,
    });
    const laterUnsealed = await beginJobContinuation(canvasFilePath, { ...identity, parentRunId: laterRunId, now: Date.now() + 3 });
    assert.equal(laterUnsealed.ok, false);
    assert.equal(laterUnsealed.reason, 'parent-artifact-unsealed',
      `an unsealed run over an earlier run's seal is reported unsealed: ${JSON.stringify(laterUnsealed)}`);
  } finally {
    if (execution?.leaseToken) releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function solveFixture(prefix) {
  const sender = { once() {} };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const canvasFilePath = path.join(dir, 'canvas.json');
  await fs.writeFile(canvasFilePath, '{}');
  const careerSnapshotId = 'a'.repeat(64);
  const operationAuthority = (await claimJobAnalysisOperationAuthority({
    canvasFilePath, hubId: 'hub', operationId: `${prefix}contract`,
    semanticBase: { kind: 'search', careerSnapshotId },
  })).receipt;
  const row = { source: 'linkedin', title: 'Engineer', company: 'Example', url: 'https://example.invalid/job', snippet: 'Job description. '.repeat(50) };
  const build = jobs => buildJobAnalysisSnapshot({
    jobs, descriptionRecoveryJobs: jobs, profile: {}, careerData: {}, careerSnapshotId,
    operationAuthority, nodeId: 'hub', snapshotContext: { sourceHubId: 'hub', runId: 'run', canvasFilePath },
  }).snapshot;
  const snapshot = build([row]);
  await __saveJobAnalysisSnapshotForTests(snapshot);
  assert.equal((await __createDescriptionRecoveryCheckpointForTests(snapshot)).saved, true);
  return { sender, dir, canvasFilePath, careerSnapshotId, operationAuthority, row, build };
}

/** Begin, claim, publish a parent update and checkpoint one Solve's result. */
async function solveOnce(fx, pass, makeResult) {
  const { sender, canvasFilePath, careerSnapshotId, operationAuthority, row } = fx;
  const begun = await beginJobContinuation(canvasFilePath, {
    nodeId: 'hub', parentRunId: 'run', profileFingerprint: 'c'.repeat(64),
    kind: 'source-recovery', operation: 'resolve-job-source', sourceId: 'linkedin',
    careerSnapshotId, operationAuthority, recoveryMode: 'manual', now: Date.now(),
  });
  assert.equal(begun.ok, true, `Solve ${pass} begins: ${JSON.stringify(begun)}`);
  const execution = await claimJobContinuation(canvasFilePath, { ...begun.intent, allowManualResume: true }, { sender });
  assert.equal(execution.ok, true, `Solve ${pass} claims: ${JSON.stringify(execution)}`);
  const ownership = {
    nodeId: 'hub', parentRunId: 'run', intentId: execution.intent.intentId, leaseToken: execution.leaseToken,
    operation: 'resolve-job-source', careerSnapshotId, operationAuthority,
    parentArtifactFingerprint: execution.intent.parentArtifactFingerprint,
  };
  const jobs = [{ ...row, snippet: `Recovered pass ${pass}. `.repeat(50) }];
  const published = await __saveDescriptionRecoverySnapshotIfCurrentForTests(fx.build(jobs), {
    nodeId: 'hub', jobRunId: 'run', sender, continuation: ownership,
  });
  assert.equal(published.saved, true, `Solve ${pass} publishes its parent: ${JSON.stringify(published)}`);
  const result = makeResult(jobs, pass);
  const receipt = await checkpointJobContinuationResult(canvasFilePath, { ...ownership, result }, { sender });
  assert.equal(releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, sender), true);
  return { ownership, result, receipt };
}

async function replayLatest(fx, ownership) {
  const [listed] = await listJobContinuations(fx.canvasFilePath, 'hub');
  const execution = await claimJobContinuation(fx.canvasFilePath, { ...listed, allowManualResume: true }, { sender: fx.sender });
  assert.equal(execution.ok, true, 'the retained Solve is claimable for replay');
  try {
    return await readJobContinuationResult(fx.canvasFilePath, { ...ownership, leaseToken: execution.leaseToken }, { sender: fx.sender });
  } finally {
    releaseJobContinuationExecution(execution.intent.intentId, execution.leaseToken, fx.sender);
  }
}

async function resultPayloadNames(canvasFilePath) {
  const sidecar = __jobContinuationPathForTests(canvasFilePath, 'hub');
  const prefix = `${path.basename(sidecar).replace(/\.json$/, '')}.result-`;
  return (await fs.readdir(path.dirname(sidecar))).filter(name => name.startsWith(prefix)).sort();
}

async function runExternalTerminalResultContract() {
  const fx = await solveFixture('ic-external-result-');
  try {
    const bigItem = index => ({ ...fx.row, url: `https://example.invalid/job/${index}`, snippet: `${index} `.padEnd(1024 * 1024, 'd') });
    const big = await solveOnce(fx, 1, (_jobs, pass) => ({
      resolved: true, items: Array.from({ length: 14 }, (_, index) => bigItem(index)), replaceSourceItems: true, pass,
    }));
    assert.ok(Buffer.byteLength(JSON.stringify(big.result)) > 12 * 1024 * 1024, 'fixture exceeds the former 12 MiB cap');
    assert.equal(big.receipt.saved, true, `a >12 MiB result is saved: ${JSON.stringify(big.receipt)}`);
    const sidecar = __jobContinuationPathForTests(fx.canvasFilePath, 'hub');
    const sidecarText = await fs.readFile(sidecar, 'utf8');
    assert.ok(Buffer.byteLength(sidecarText) < 1024 * 1024, 'the sidecar stores no inline result');
    const stored = JSON.parse(sidecarText).intents[0].terminalResult;
    assert.equal(stored.external, true);
    assert.equal(Object.hasOwn(stored, 'result'), false);
    assert.equal(stored.resultKey, big.receipt.resultKey);
    const names = await resultPayloadNames(fx.canvasFilePath);
    assert.deepEqual(names, [`${path.basename(sidecar).replace(/\.json$/, '')}.result-${big.receipt.resultKey}.json`]);
    const payloadPath = path.join(path.dirname(sidecar), names[0]);
    assert.equal(sha(await fs.readFile(payloadPath)), big.receipt.resultKey, 'payload is content addressed');
    const replay = await replayLatest(fx, big.ownership);
    assert.equal(replay.found, true);
    assert.deepEqual(replay.result, big.result, 'the exact original result replays');
    // Same length, different bytes: only the digest can notice.
    const bytes = await fs.readFile(payloadPath);
    bytes[bytes.length >> 1] = bytes[bytes.length >> 1] === 0x7a ? 0x79 : 0x7a;
    await fs.writeFile(payloadPath, bytes);
    const corrupted = await replayLatest(fx, big.ownership);
    assert.deepEqual({ found: corrupted.found, reason: corrupted.reason }, { found: false, reason: 'result-unreadable' });
    await fs.writeFile(payloadPath, bytes.subarray(0, bytes.length - 10));
    assert.equal((await replayLatest(fx, big.ownership)).reason, 'result-unreadable', 'truncated payload is unreadable');
    await fs.rm(payloadPath);
    assert.equal((await replayLatest(fx, big.ownership)).reason, 'result-unreadable', 'missing payload is unreadable');
  } finally {
    await fs.rm(fx.dir, { recursive: true, force: true });
  }
}

async function runExternalPayloadCleanupContract() {
  const fx = await solveFixture('ic-external-cleanup-');
  try {
    let last = null;
    const keys = [];
    for (let pass = 1; pass <= 3; pass++) {
      last = await solveOnce(fx, pass, (jobs, n) => ({ resolved: true, items: jobs, replaceSourceItems: true, pass: n }));
      assert.equal(last.receipt.saved, true, JSON.stringify(last.receipt));
      keys.push(last.receipt.resultKey);
    }
    assert.equal((await listJobContinuations(fx.canvasFilePath, 'hub')).length, 1);
    const sidecar = __jobContinuationPathForTests(fx.canvasFilePath, 'hub');
    assert.deepEqual(await resultPayloadNames(fx.canvasFilePath),
      [`${path.basename(sidecar).replace(/\.json$/, '')}.result-${keys[2]}.json`],
      'only the retained intent keeps a payload');
    assert.equal((await replayLatest(fx, last.ownership)).result.pass, 3);
  } finally {
    await fs.rm(fx.dir, { recursive: true, force: true });
  }
}

async function runLegacyInlineTerminalResultContract() {
  const fx = await solveFixture('ic-legacy-inline-');
  try {
    const solved = await solveOnce(fx, 1, (jobs, pass) => ({ resolved: true, items: jobs, replaceSourceItems: true, pass }));
    assert.equal(solved.receipt.saved, true);
    const sidecar = __jobContinuationPathForTests(fx.canvasFilePath, 'hub');
    const store = JSON.parse(await fs.readFile(sidecar, 'utf8'));
    const { operation, completedAt, resultKey } = store.intents[0].terminalResult;
    store.intents[0].terminalResult = { operation, completedAt, resultKey, result: solved.result };
    await fs.writeFile(sidecar, `${JSON.stringify(store)}\n`);
    for (const name of await resultPayloadNames(fx.canvasFilePath)) await fs.rm(path.join(path.dirname(sidecar), name));
    const replay = await replayLatest(fx, solved.ownership);
    assert.equal(replay.found, true, `legacy inline result replays: ${JSON.stringify(replay)}`);
    assert.deepEqual(replay.result, solved.result);
    assert.equal(replay.resultKey, resultKey);
  } finally {
    await fs.rm(fx.dir, { recursive: true, force: true });
  }
}

export default [{
  name: 'terminal results over 12 MiB are stored in verified content-addressed payload files beside a small sidecar',
  run: runExternalTerminalResultContract,
}, {
  name: 'superseded Solves leave only the retained intent payload on disk',
  run: runExternalPayloadCleanupContract,
}, {
  name: 'a legacy sidecar with an inline terminal result still replays',
  run: runLegacyInlineTerminalResultContract,
}, {
  name: 'job continuation authority contract: renderer claim scope, sealed parent, exact S1→S2→S3, and late checkpoint fence',
  run: runJobContinuationAuthorityContract,
}, {
  name: 'source recovery publication preserves authority and exact restart replay for LinkedIn and generic rebuilds',
  run: runSourceRecoveryPublicationContract,
}, {
  name: 'sibling source recoveries of one run do not fence each other when one publishes the parent',
  run: runSiblingSourceRecoveryPublicationContract,
}, {
  name: 'repeated Solves on one source retire superseded saved results instead of overflowing the continuation file',
  run: runRepeatedSolveRetirementContract,
}, {
  name: 'Solve admits a published parent snapshot larger than 64 MiB (writer bound is 128 MiB)',
  run: runLargeParentArtifactContract,
}, {
  name: 'a paused Coordinator run seals its listings so Solve begins and publishes; an unsealed run is refused as unsealed',
  run: runCoordinatorPauseSealContract,
}];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runJobContinuationAuthorityContract();
  await runSourceRecoveryPublicationContract();
  await runSiblingSourceRecoveryPublicationContract();
  await runRepeatedSolveRetirementContract();
  await runLargeParentArtifactContract();
  await runCoordinatorPauseSealContract();
  await runExternalTerminalResultContract();
  await runExternalPayloadCleanupContract();
  await runLegacyInlineTerminalResultContract();
  console.log('job continuation authority contract passed, including all 4 renderer claim paths');
}
