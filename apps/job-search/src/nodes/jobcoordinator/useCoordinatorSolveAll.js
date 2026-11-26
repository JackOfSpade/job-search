/**
 * "Solve all blocked sources" for a Coordinator: one press works through every
 * blocked source in order, asking each source card to press its own Solve over
 * the DOM ack/done protocol and waiting for the card to report back.
 *
 * Copied from the Job Search card's driver. It deliberately owns NO lane lease:
 * each card takes the shared 'job-search' lane for its own Solve, and a lane has
 * one holder, so a lease held across these awaits would deadlock on the first card.
 */
import { useCallback, useRef, useState } from 'react';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';
import { canAutomaticallyResolveJobSourceWarning, isJobSourceWarningGating } from '../../../../../shared/src/utils/jobSourceWarningPolicy';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';

/** One request, one terminal reply, correlated by request id. Unanswered means no card was listening. */
function requestSolve(hubId, sourceId) {
  return new Promise((resolve) => {
    const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    let acked = false;
    let settled = false;
    const settle = (outcome, detail = {}) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('job-source-solve-ack', onAck);
      document.removeEventListener('job-source-solve-done', onDone);
      resolve({ outcome, detail });
    };
    const onAck = (event) => {
      const d = event.detail || {};
      if (d.hubId === hubId && d.requestId === requestId) acked = true;
    };
    const onDone = (event) => {
      const d = event.detail || {};
      if (d.hubId === hubId && d.requestId === requestId) settle(d.outcome || 'failed', d);
    };
    document.addEventListener('job-source-solve-ack', onAck);
    document.addEventListener('job-source-solve-done', onDone);
    // The card acks synchronously during this dispatch.
    document.dispatchEvent(new CustomEvent('job-source-solve-request', { detail: { hubId, sourceId, requestId } }));
    if (!acked) settle('not-delivered');
  });
}

export function useCoordinatorSolveAll({ id, getNode, scrapeWarningsRef, sourceIds, ensureBlockedSourceCards, addToast, guard }) {
  const abortRef = useRef(false);
  const runningRef = useRef(false);
  const activeSourceRef = useRef(null);
  const [progress, setProgress] = useState(null);

  const stop = useCallback(() => {
    if (!runningRef.current) return;
    abortRef.current = true;
    setProgress(previous => (previous ? { ...previous, stopping: true } : previous));
    // The flag alone only stops the driver BETWEEN sources, so tell the running
    // card to end its own walk after the pass already open. Not a task cancel:
    // that would abort every task registered under this node.
    document.dispatchEvent(new CustomEvent('job-source-solve-stop', { detail: { hubId: id, sourceId: activeSourceRef.current || null } }));
    EventLogger.log(`[JobCoordinator][${id}] User stopped Solve all`);
  }, [id]);

  const solveAll = useCallback(async () => {
    if (runningRef.current || isJobWorkflowDeletionPending(id)) return;
    if (getNode(id)?.data?.hubState !== 'sources-ready' || guard.active) return;
    ensureBlockedSourceCards(scrapeWarningsRef.current, sourceIds);

    // In the run's own source order, one entry per source.
    const blocked = [];
    for (const sourceId of sourceIds) {
      const warning = (scrapeWarningsRef.current || []).find(w => (
        w?.sourceId === sourceId && isJobSourceWarningGating(w) && canAutomaticallyResolveJobSourceWarning(w)
      ));
      if (warning && !blocked.includes(sourceId)) blocked.push(sourceId);
    }
    if (blocked.length === 0) {
      addToast({
        title: 'Nothing to Solve',
        description: 'No blocked source has a recoverable action. Skip the remaining warnings or finish with the listings gathered.',
        type: 'info',
      });
      return;
    }

    runningRef.current = true;
    abortRef.current = false;
    setProgress({ index: 0, total: blocked.length, sourceId: blocked[0], stopping: false });
    EventLogger.log(`[JobCoordinator][${id}] Solve all started for ${blocked.length} blocked source(s): ${blocked.join(', ')}`);
    const outcomes = [];
    try {
      for (let index = 0; index < blocked.length; index += 1) {
        if (abortRef.current) break;
        const sourceId = blocked[index];
        activeSourceRef.current = sourceId;
        setProgress({ index, total: blocked.length, sourceId, stopping: false });
        if (isJobWorkflowDeletionPending(id)) break;
        if (getNode(id)?.data?.hubState !== 'sources-ready') break;
        let { outcome } = await requestSolve(id, sourceId);
        // A card spawned just above is in the store before its listener effect
        // has run: give React one turn and ask once more.
        if (outcome === 'not-delivered') {
          await new Promise(resolve => setTimeout(resolve, 0));
          ({ outcome } = await requestSolve(id, sourceId));
        }
        // The owner can go busy between sources; wait for it rather than skip a
        // source that is still blocked.
        for (let retries = 0; outcome === 'busy' && retries < 20 && !abortRef.current; retries += 1) {
          await new Promise(resolve => setTimeout(resolve, 500));
          ({ outcome } = await requestSolve(id, sourceId));
        }
        outcomes.push({ sourceId, outcome });
        EventLogger.log(`[JobCoordinator][${id}] Solve all: ${sourceId} -> ${outcome}`);
        // Ownership changed under us: stop rather than stack a toast per source.
        if (['board-owned', 'stale-run', 'hub-locked', 'cancelled'].includes(outcome)) break;
      }
    } finally {
      runningRef.current = false;
      abortRef.current = false;
      activeSourceRef.current = null;
      setProgress(null);
      const resolved = outcomes.filter(entry => entry.outcome === 'resolved').length;
      const unresolved = outcomes.filter(entry => entry.outcome !== 'resolved');
      const unreached = blocked.length - outcomes.length;
      if (unresolved.length > 0 || unreached > 0) {
        addToast({
          title: `Solved ${resolved} of ${blocked.length} sources`,
          description: `Still needs attention: ${[
            ...unresolved.map(entry => `${entry.sourceId} (${entry.outcome})`),
            unreached > 0 ? `${unreached} not reached` : null,
          ].filter(Boolean).join(', ')}. Solve or skip them individually, or finish with the listings gathered.`,
          type: 'info',
          dedupeKey: `job-solve-all-summary:${id}`,
        });
      }
    }
  }, [addToast, ensureBlockedSourceCards, getNode, guard, id, scrapeWarningsRef, sourceIds]);

  return { solveAll, stopSolveAll: stop, progress, running: !!progress };
}
