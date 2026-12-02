/**
 * What a Coordinator does when one of its source cards reports back (Skip, a
 * Solve that recovered listings, a Solve that failed, a Solve that has begun).
 * These are the DOM events a Job Search card listens for, filtered by hubId, so
 * the card needs no change. The bookkeeping is the same; the difference is the
 * end: when the last blocking warning clears, the Coordinator finishes the
 * collection (the Board scores), it never scores itself.
 */
import { useEffect } from 'react';
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity';
import { mergeResolvedSourceItems, withdrawnSourceKeys } from '../../utils/jobSourceResolveMerge';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';
import { isDescriptionRecoveryWarningCode, isJobSourceWarningGating } from '../../../../../shared/src/utils/jobSourceWarningPolicy';
import { applySourceSkipToPendingCoverage, applySourceSolveToPendingCoverage } from '../../../../../shared/src/utils/jobSearchSourceCoverage';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';

// Warnings carry no id, so code plus severity is the only stable identity for
// "the same warning again". A differing pair is kept side by side on purpose:
// an extra visible warning stays recoverable, a wrongly dropped gate would
// silently un-pause a blocked run.
const sameWarning = (a, b) => (a?.code || null) === (b?.code || null) && (a?.severity || null) === (b?.severity || null);

/** Re-add a warning for a source while keeping that source's other gates. */
function restoreWarning(current, sourceId, warning) {
  const restored = { sourceId, ...warning };
  const remaining = current.filter(item => item.sourceId !== sourceId);
  remaining.push(
    ...current.filter(item => item?.sourceId === sourceId
      && isJobSourceWarningGating(item)
      && !sameWarning(item, restored)
      // A Solve re-runs description recovery end to end, so an earlier gate from
      // that domain describes a pass that no longer exists.
      && !(isDescriptionRecoveryWarningCode(item) && isDescriptionRecoveryWarningCode(restored))),
    restored,
  );
  return remaining;
}

export function useCoordinatorSourceEvents({ id, getNode, updateGlobal, refs, sendListings, finishRunRef, guard }) {
  const {
    scrapeWarningsRef, pendingJobsRef, gatheredCountRef, jobRunIdRef, hubStateRef,
    warningOverridesRef, skippedDuringSearchRef,
  } = refs;

  useEffect(() => {
    const finishIfClear = (remaining, detail, reason) => {
      if (remaining.some(isJobSourceWarningGating)) return;
      if (hubStateRef.current !== 'sources-ready' || guard.active) return;
      const continuation = finishRunRef.current?.({ reason, queueManagedExternally: Array.isArray(detail?.continuationPromises) });
      if (continuation && Array.isArray(detail?.continuationPromises)) detail.continuationPromises.push(Promise.resolve(continuation));
    };
    const stale = (detail) => (detail?.jobRunId || null) !== (jobRunIdRef.current || null);

    const onSkip = (event) => {
      const detail = event.detail || {};
      if (detail.hubId !== id || isJobWorkflowDeletionPending(id) || !detail.sourceId) return;
      if (stale(detail)) { EventLogger.log(`[JobCoordinator][${id}] Ignored stale source skip for ${detail.sourceId}`); return; }
      const action = detail.action === 'dismiss' ? 'dismiss' : 'skip';
      const runId = jobRunIdRef.current || null;
      // A decision made while other sources are still running must survive the
      // backend's stale final warning list.
      if (hubStateRef.current === 'searching') warningOverridesRef.current.set(detail.sourceId, null);
      const remaining = (scrapeWarningsRef.current || []).filter(warning => warning.sourceId !== detail.sourceId);
      scrapeWarningsRef.current = remaining;
      if (action === 'skip') {
        const early = skippedDuringSearchRef.current;
        if (early.runId !== runId) skippedDuringSearchRef.current = { runId, sourceIds: new Set([detail.sourceId]) };
        else early.sourceIds.add(detail.sourceId);
      }
      updateGlobal(id, (node) => {
        const staged = node?.data?.pendingSourceCoverage;
        const next = action === 'skip' && staged?.runId && staged.runId === runId
          ? applySourceSkipToPendingCoverage(staged, detail.sourceId) : staged;
        return { scrapeWarnings: remaining, ...(next !== staged ? { pendingSourceCoverage: next } : {}) };
      });
      EventLogger.log(`[JobCoordinator][${id}] User ${action === 'dismiss' ? 'dismissed warning on' : 'skipped blocked source'} ${detail.sourceId}`);
      finishIfClear(remaining, detail, 'all-blocks-skipped');
    };

    const onResolveFailed = (event) => {
      const detail = event.detail || {};
      if (detail.hubId !== id) return;
      if (isJobWorkflowDeletionPending(id) && detail.restorative !== true) return;
      if (stale(detail) || !detail.sourceId || !detail.warning) return;
      const remaining = restoreWarning(scrapeWarningsRef.current || [], detail.sourceId, detail.warning);
      scrapeWarningsRef.current = remaining;
      updateGlobal(id, { scrapeWarnings: remaining });
    };

    const onResolved = (event) => {
      const detail = event.detail || {};
      if (detail.hubId !== id || isJobWorkflowDeletionPending(id)) return;
      if (stale(detail)) { EventLogger.log(`[JobCoordinator][${id}] Ignored stale source resolve for ${detail.sourceId || 'unknown source'}`); return; }
      const sourceId = detail.sourceId;
      // The resolve channel is merge-authoritative: only an explicit success counts.
      if (!sourceId || detail.resolved !== true) return;
      const delta = Number(detail.gatheredCountDelta);
      if (Number.isFinite(delta)) gatheredCountRef.current = Math.max(0, (Number(gatheredCountRef.current) || 0) + delta);
      const items = Array.isArray(detail.items) ? detail.items : [];
      if (hubStateRef.current === 'searching') warningOverridesRef.current.set(sourceId, detail.warning || null);
      const previous = Array.isArray(pendingJobsRef.current) ? pendingJobsRef.current : [];
      const { fresh, mergedPending, replacedExisting } = mergeResolvedSourceItems(previous, items, sourceId, {
        replaceSourceItems: !!detail.replaceSourceItems,
        replaceMatchingItems: !!detail.replaceMatchingItems,
        removedItemKeys: Array.isArray(detail.removedItemKeys) ? detail.removedItemKeys : [],
      });
      pendingJobsRef.current = mergedPending;
      const runId = detail.jobRunId || jobRunIdRef.current || null;
      // Report the merge outcome like the solo Job Search card does: the
      // completion assessment's recovered-row count depends on it. Diagnostics
      // must never break the Solve, so a missing bridge or a failed call is ignored.
      try {
        if (typeof window !== 'undefined') {
          Promise.resolve(window.electronAPI?.recordResolveMerge?.({
            sourceId, nodeId: id, jobRunId: runId, replacedExisting, fresh: fresh.length,
            pendingBefore: previous.length, pendingAfter: mergedPending.length,
          })).catch(() => {});
        }
      } catch { /* diagnostics only */ }
      // Rows this Solve replaced or found closed come off the Board too.
      const withdrawKeys = withdrawnSourceKeys(previous, mergedPending, items, sourceId);
      if (items.length > 0 || withdrawKeys.length > 0) {
        // What Solve recovered goes to the Board now; the run may stay paused
        // for hours, and the end of the run sends anything this missed.
        sendListings({
          jobs: items.map(item => (item?.source ? item : { ...item, source: sourceId })), jobRunId: runId,
          ...(withdrawKeys.length > 0 ? { withdrawKeys, withdrawReason: detail.replaceSourceItems ? 'replaced' : 'removed' } : {}),
        })
          .catch(error => EventLogger.error(`[JobCoordinator][${id}] Recovered listings not sent yet; the next send or the end of the run sends them:`, error));
      }
      const current = scrapeWarningsRef.current || [];
      const remaining = detail.warning
        ? restoreWarning(current, sourceId, detail.warning)
        : current.filter(warning => warning.sourceId !== sourceId);
      scrapeWarningsRef.current = remaining;
      const resolvedKeys = items.map(item => sourceJobKey(item?.source ? item : { ...item, source: sourceId })).filter(Boolean);
      const gateCleared = !remaining.some(warning => warning?.sourceId === sourceId && isJobSourceWarningGating(warning));
      updateGlobal(id, (node) => {
        const staged = node?.data?.pendingSourceCoverage;
        const next = staged?.runId && staged.runId === runId
          ? applySourceSolveToPendingCoverage(staged, sourceId, resolvedKeys, gateCleared, {
            walkComplete: detail.walkComplete === true,
            unreadListings: Array.isArray(detail.unreadListings) ? detail.unreadListings : [],
          })
          : staged;
        return {
          pendingJobs: mergedPending,
          jobCount: mergedPending.length,
          gatheredCount: gatheredCountRef.current,
          scrapeWarnings: remaining,
          ...(next !== staged ? { pendingSourceCoverage: next } : {}),
        };
      });
      EventLogger.log(`[JobCoordinator][${id}] Resolved ${sourceId}: ${items.length} item(s); ${remaining.filter(isJobSourceWarningGating).length} block warning(s) remain`);
      finishIfClear(remaining, detail, 'all-blocks-resolved');
    };

    // Optimistic: drop the source's non-gating warnings the instant Solve is
    // pressed; a gating one is left so the paused state cannot un-pause early.
    const onRetryStart = (event) => {
      const detail = event.detail || {};
      if (detail.hubId !== id || isJobWorkflowDeletionPending(id) || !detail.sourceId) return;
      if (typeof detail.jobRunId === 'string' && detail.jobRunId && detail.jobRunId !== (jobRunIdRef.current || null)) return;
      const current = scrapeWarningsRef.current || [];
      const entries = current.filter(warning => warning?.sourceId === detail.sourceId);
      if (entries.length === 0) return;
      const remaining = entries.some(isJobSourceWarningGating)
        ? current.filter(warning => warning?.sourceId !== detail.sourceId || isJobSourceWarningGating(warning))
        : current.filter(warning => warning?.sourceId !== detail.sourceId);
      if (remaining.length === current.length) return;
      scrapeWarningsRef.current = remaining;
      updateGlobal(id, { scrapeWarnings: remaining });
    };

    document.addEventListener('job-source-skip', onSkip);
    document.addEventListener('job-source-resolve-failed', onResolveFailed);
    document.addEventListener('job-source-resolved', onResolved);
    document.addEventListener('job-source-retry-start', onRetryStart);
    return () => {
      document.removeEventListener('job-source-skip', onSkip);
      document.removeEventListener('job-source-resolve-failed', onResolveFailed);
      document.removeEventListener('job-source-resolved', onResolved);
      document.removeEventListener('job-source-retry-start', onRetryStart);
    };
  }, [finishRunRef, gatheredCountRef, getNode, guard, hubStateRef, id, jobRunIdRef, pendingJobsRef,
    scrapeWarningsRef, sendListings, skippedDuringSearchRef, updateGlobal, warningOverridesRef]);
}
