
// This host-issued receipt proves the source-resolution boundary was already
// crossed. Reopening its provider ledger would lose later recovered details.
export function hasCheckpointedPostCollectionAnalysis(offer) {
  const base = offer?.operationAuthority?.semanticBase;
  return offer?.found === true && offer.providerGathered === true
    && !!offer.runId && base?.runId === offer.runId
    && !!offer.careerSnapshotId && base.careerSnapshotId === offer.careerSnapshotId
    && ['resolved-source-continuation', 'resume-saved-scrape'].includes(base.kind);
}



// True when the Board's saved plan names this Search as a child it had already
// started: the app closed (or was paused) while that child was running.
export function isInterruptedBoardChild(plan, sourceId) {
  if (!plan || plan.phase !== 'searches' || typeof sourceId !== 'string' || !sourceId) return false;
  return plan.activeSourceId === sourceId
    || (Array.isArray(plan.activeSourceIds) && plan.activeSourceIds.includes(sourceId));
}



/** True when the lookup itself failed, so nothing is known about the disk. */
export function unfinishedRunLookupFailed(info) {
  return !info || info.success === false;
}

/**
 * The id of an unfinished search run on disk that belongs to this Search and
 * is not the run its saved results came from, or null.
 */
export function ownedUnfinishedRunOnDisk(info, { nodeId, savedRunId = null } = {}) {
  if (info?.found !== true || typeof nodeId !== 'string' || !nodeId || info.nodeId !== nodeId) return null;
  const runId = typeof info.runId === 'string' ? info.runId.trim() : '';
  if (!runId || runId === savedRunId) return null;
  return runId;
}

