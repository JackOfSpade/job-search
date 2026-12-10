import { useEffect, useRef, useState } from 'react';
import {
  createWorkspaceStartupRecoveryCoordinator,
  workspaceStartupRecoverySignature,
} from '../utils/workspaceStartupRecovery';
import { EventLogger } from '../utils/EventLogger';
import { useModuleRunQueue } from '../contexts/useModuleRunQueue';

/**
 * Workspace-level startup recovery for nodes that are hidden in nested
 * canvases and therefore never mount their own recovery effects. It only
 * invokes sidecars with an exact durable canvas/node/run/input capability.
 * Exact headless source-rescrapes may continue once; browser-native reads,
 * CAPTCHA/login paths and manual AI handoffs stay paused for an explicitly
 * mounted owner.
 */
export function useWorkspaceStartupRecovery({ canvasFilePath, rootNodes, hydrated, updateNodeDataGlobally }) {
  const [plan, setPlan] = useState([]);
  const rootNodesRef = useRef(rootNodes);
  useEffect(() => {
    rootNodesRef.current = rootNodes;
  }, [rootNodes]);
  const recoverySignature = workspaceStartupRecoverySignature(rootNodes);
  const moduleRunQueue = useModuleRunQueue();
  const [coordinator] = useState(() => (
    createWorkspaceStartupRecoveryCoordinator({
      peekJobRun: (args) => window.electronAPI?.peekJobRun?.(args),
      listJobContinuations: (args) => window.electronAPI?.listJobContinuations?.(args),
    })
  ));

  useEffect(() => {
    let cancelled = false;
    if (!hydrated || !canvasFilePath) {
      void Promise.resolve().then(() => { if (!cancelled) setPlan([]); });
      return undefined;
    }
    void coordinator.discover({ canvasFilePath, rootNodes: rootNodesRef.current }).then(async (next) => {
      // Nothing has acted on this plan yet: give its claims back so the
      // effect's next run offers the same recoveries instead of losing them.
      if (cancelled) { coordinator.release?.(next); return; }
      const settled = await Promise.all(next.map((entry) => (async () => {
        if (entry.kind === 'jobcontinuation' && entry.state === 'terminal-ack-ready') {
          const completed = await window.electronAPI?.completeJobContinuation?.({
            canvasFilePath,
            nodeId: entry.nodeId,
            careerSnapshotId: entry.careerSnapshotId,
            operationAuthority: entry.operationAuthority,
            parentArtifactFingerprint: entry.parentArtifactFingerprint,
            parentRunId: entry.intent?.parentRunId,
            intentId: entry.intent?.intentId,
            expectedResultKey: entry.receipt?.resultKey,
            appliedProcessEpoch: entry.receipt?.appliedProcessEpoch,
          });
          return completed?.success === true && completed?.ok === true && completed?.removed === true
            ? { ...entry, state: 'terminal-acknowledged' }
            : { ...entry, state: 'terminal-ack-deferred', error: completed?.error || completed?.reason };
        }

        if (entry.kind === 'jobcontinuation' && entry.state === 'ready') {
          let lease = null;
          let continuationClaim = null;
          try {
            const operationId = globalThis.crypto?.randomUUID?.();
            if (!operationId || !entry.operationAuthority || !entry.operationSemanticBase) {
              return { ...entry, state: 'operation-authority-deferred', error: 'The hidden continuation has no exact current analysis authority.' };
            }
            // A hidden workspace has no mounted JobSearchNode to adopt a local
            // capability. Claim a fresh host lineage receipt before it can
            // replay provider I/O; the predecessor proves it extends the exact
            // sealed/current generation discovered from canvas state.
            const operationClaim = await window.electronAPI?.claimJobAnalysisOperation?.({
              canvasFilePath,
              hubId: entry.nodeId,
              operationId,
              semanticBase: entry.operationSemanticBase,
              predecessor: entry.operationAuthority,
            });
            if (operationClaim?.admitted !== true || !operationClaim?.receipt) {
              return { ...entry, state: 'operation-authority-deferred', error: operationClaim?.reason || 'The hidden continuation was superseded before admission.' };
            }
            const operationAuthority = operationClaim.receipt;
            updateNodeDataGlobally?.(entry.nodeId, (node) => ({
              analysisOperation: {
                ...(node?.data?.analysisOperation || {}),
                operationId: operationAuthority.operationId,
                authority: operationAuthority,
              },
            }));
            // This stays on the shared 'job-search' lane rather than a site lane:
            // an Indeed description retry picks its host per listing, so one
            // batch can span www.indeed.com and ca.indeed.com, and no single
            // site lane fits it. The lane no longer covers any Coordinator's
            // scrape (only preparation turns), and the main process still
            // allows one scrape per site.
            lease = await moduleRunQueue.acquireModuleRun({
              nodeId: entry.nodeId,
              kind: 'jobsearch',
              lane: 'job-search',
              label: 'Resume saved description recovery',
            });
            if (cancelled) return { ...entry, state: 'cancelled' };
            continuationClaim = await window.electronAPI?.claimJobContinuation?.({
              ...entry.identity,
              operationAuthority,
              intentId: entry.intent?.intentId,
              autoResume: true,
              automaticOperation: 'execute',
            });
            if (
              continuationClaim?.success !== true
              || continuationClaim?.ok !== true
              || !continuationClaim?.leaseToken
            ) {
              return {
                ...entry,
                state: 'continuation-deferred',
                error: continuationClaim?.error || continuationClaim?.reason || 'The exact continuation is already owned.',
              };
            }
            const request = {
              ...entry.request,
              operationAuthority,
              continuationIntentId: entry.intent.intentId,
              continuationLeaseToken: continuationClaim.leaseToken,
            };
            const result = await window.electronAPI?.resumeJobSource?.(request);
            if (cancelled) return { ...entry, state: 'cancelled' };
            if (result?.operationSuperseded === true) {
              return { ...entry, state: 'operation-superseded' };
            }
            if (!result || result.success === false) {
              return { ...entry, state: 'provider-deferred', error: result?.error || 'The saved provider continuation did not settle.' };
            }
            if (result?.continuationCheckpoint?.saved === true) {
              return {
                ...entry,
                state: 'terminal-replay-ready',
                resultKey: result.continuationCheckpoint.resultKey,
              };
            }
            return { ...entry, state: 'provider-deferred', error: 'The provider result was not terminal; its continuation remains saved.' };
          } catch (error) {
            return { ...entry, state: 'provider-deferred', error: error?.message || String(error) };
          } finally {
            if (continuationClaim?.leaseToken) {
              try {
                await window.electronAPI?.releaseJobContinuation?.({
                  intentId: entry.intent.intentId,
                  leaseToken: continuationClaim.leaseToken,
                });
              } catch { /* sender teardown releases the lease */ }
            }
            lease?.release();
          }
        }

        // A Job Search hub never has a provider phase to replay here: its saved run is an orphan (no
        // Coordinator), planned only for the mounted card. A Coordinator resumes from its own panel.
        return entry;
      })().catch((error) => {
        // One entry's failing call must not reject the whole plan: the entry
        // is deferred and keeps its saved state for the next startup.
        EventLogger.log(`[StartupRecovery] ${entry.kind} id=${entry.nodeId} failed: ${error?.message || error}`);
        return { ...entry, state: 'provider-deferred', error: error?.message || String(error) };
      })));
      if (cancelled) return;
      setPlan(settled);
      for (const entry of settled) {
        EventLogger.log(`[StartupRecovery] nested ${entry.kind} id=${entry.nodeId} state=${entry.state}`);
      }
    }).catch((error) => {
      EventLogger.log(`[StartupRecovery] discovery failed: ${error?.message || error}`);
    });
    return () => { cancelled = true; };
  }, [canvasFilePath, coordinator, hydrated, moduleRunQueue, recoverySignature, updateNodeDataGlobally]);

  return plan;
}
