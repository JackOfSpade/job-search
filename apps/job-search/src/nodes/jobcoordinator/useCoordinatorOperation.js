/**
 * Operation authority for a Coordinator run. A minimal mirror of a Job Search
 * card's claimAnalysisOperation for the 'initial' disposition: prepare an
 * opaque id, have the host admit it, adopt the receipt (which revokes any older
 * capability synchronously) and publish it on the node. The claim's semantic
 * base carries the snapshot-SET id, not any one member's snapshot.
 */
import { useCallback, useRef } from 'react';
import { createJobAnalysisOperationLedger, jobAnalysisOperationMatches } from '../../utils/jobAnalysisOperationLedger';
import { waitForJobRendererCommit } from '../../utils/jobRendererCommit';
import { normalizedJobCareerSnapshotId } from '../../../../../shared/src/utils/jobCareerSnapshotBinding';
import { waitForRendererCommitFrame } from '../../../../../shared/src/nodes/jobsearch/manualAiRunReceipts';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';

export function useCoordinatorOperation({ id, canvasFilePath, getNode, updateGlobal }) {
  const ledgerRef = useRef(createJobAnalysisOperationLedger());
  // Claims are admitted in the order the person asked for them, so an older
  // request cannot become the durable authority after a newer click.
  const claimTailRef = useRef(Promise.resolve());

  const claim = useCallback((disposition, snapshotSetId, { runId = null, predecessor = null } = {}) => {
    const runClaim = async () => {
      const ledger = ledgerRef.current;
      const prepared = ledger.prepare({ canvasFilePath, hubId: id, disposition, runId, fingerprint: null });
      const admitted = await window.electronAPI?.claimJobAnalysisOperation?.({
        canvasFilePath, hubId: id, operationId: prepared?.operationId,
        semanticBase: {
          kind: disposition,
          careerSnapshotId: normalizedJobCareerSnapshotId(snapshotSetId),
          runId: runId || null,
          fingerprint: null,
          analysisRevisionId: null,
          sourceArtifactFingerprint: null,
          continuationId: null,
        },
        // A resume continues the saved run's own authority, so the host needs the exact predecessor.
        ...(disposition === 'crash-resume' ? (() => {
          const prior = predecessor || getNode(id)?.data?.analysisOperation?.authority || null;
          return prior ? { predecessor: prior } : {};
        })() : {}),
      });
      if (!admitted?.admitted) {
        EventLogger.log(`[JobCoordinator] analysis admission declined kind=${disposition} reason=${String(admitted?.reason || 'no-receipt').slice(0, 100)}`);
        return null;
      }
      const capability = ledger.adopt(prepared, admitted.receipt);
      const localReceipt = ledger.receiptFor(capability);
      updateGlobal(id, () => (ledger.canCommit(capability)
        ? { analysisOperation: { ...localReceipt, authority: admitted.receipt } }
        : null));
      // A React write can stay batched after the host's acknowledgement; wait
      // until the receipt is observable so the caller's own check does not cancel it.
      const observed = await waitForJobRendererCommit({
        isCurrent: () => ledger.canCommit(capability),
        isCommitted: () => jobAnalysisOperationMatches(getNode(id)?.data, capability),
        waitForFrame: waitForRendererCommitFrame,
      });
      return observed ? capability : null;
    };
    const queued = claimTailRef.current.then(runClaim, runClaim);
    claimTailRef.current = queued.catch(() => {});
    return queued;
  }, [canvasFilePath, getNode, id, updateGlobal]);

  const canCommit = useCallback((capability) => (
    !!capability
    && ledgerRef.current.canCommit(capability)
    && jobAnalysisOperationMatches(getNode(id)?.data, capability)
  ), [getNode, id]);

  /** The host receipt to pass with a call: the live capability's, else the one saved on the node. */
  const authorityFor = useCallback((capability = null) => {
    if (capability?.authority && ledgerRef.current.canCommit(capability)) return capability.authority;
    return getNode(id)?.data?.analysisOperation?.authority || null;
  }, [getNode, id]);

  const revoke = useCallback(() => ledgerRef.current.revoke(), []);

  return { claim, canCommit, authorityFor, revoke };
}
