/**
 * "Solve all blocked sources" for a Coordinator: one press works through every
 * blocked source in order, asking each source card to press its own Solve over
 * the DOM ack/done protocol and waiting for the card to report back.
 *
 * Copied from the Job Search card's driver. It deliberately owns NO lane lease:
 * each card takes its own Solve lane (for a Coordinator's card, the lane of its
 * job site, 'job-source:<sourceId>@<host>'; see jobSourceSolveLane), and a lane
 * has one holder, so a lease held across these awaits could deadlock on a card.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';
import {
  AUTOMATIC_DESCRIPTION_SOLVE_CODES, AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS, automaticDescriptionSolveDue,
  canAutomaticallyResolveJobSourceWarning, isJobSourceWarningGating,
} from '../../../../../shared/src/utils/jobSourceWarningPolicy';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';
import { JOB_SOURCE_BY_ID } from '../../../../../shared/src/utils/constants';
import { getJobAuthPreflightSourceIds } from '../../utils/jobAuthPreflight';
import { solveRefusalSealPatch, solveRefusedForRun } from '../../../../../shared/src/utils/solveIpcFailure';
import { COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE } from './useCoordinatorRun';

/** One request, one terminal reply, correlated by request id. Unanswered means no card was listening. */
export function requestSolve(hubId, sourceId, { auto = false } = {}) {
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
    document.dispatchEvent(new CustomEvent('job-source-solve-request', { detail: { hubId, sourceId, requestId, ...(auto ? { auto: true } : {}) } }));
    if (!acked) settle('not-delivered');
  });
}

/**
 * Press a source card's own Skip. Resolves 'pressed' once the card has pressed
 * it, 'not-pressable' when the button was disabled, 'busy' when the card is
 * still rendered as solving (a click now would only stop its Solve walk, so it
 * was not pressed; ask again), 'not-delivered' when no card answered. The card
 * acks synchronously during the dispatch.
 */
export function requestSkip(hubId, sourceId) {
  const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let answer = 'not-delivered';
  const onAck = (event) => {
    const d = event.detail || {};
    if (d.hubId === hubId && d.requestId === requestId) answer = d.pressed ? 'pressed' : (d.busy === true ? 'busy' : 'not-pressable');
  };
  document.addEventListener('job-source-skip-ack', onAck);
  try {
    document.dispatchEvent(new CustomEvent('job-source-skip-request', { detail: { hubId, sourceId, requestId } }));
  } finally {
    document.removeEventListener('job-source-skip-ack', onAck);
  }
  return answer;
}

export function useCoordinatorSolveAll({
  id, getNode, scrapeWarningsRef, sourceIds, ensureBlockedSourceCards, addToast, guard, updateGlobal,
  hubState, jobRunId, automaticSolveRunId, scrapeWarnings, autoSolveRunId = null,
}) {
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

  /** One pass over the blocked sources. `automaticCodes` limits it to those warning codes (the automatic retry). */
  const drive = useCallback(async (automaticCodes = null) => {
    if (runningRef.current || isJobWorkflowDeletionPending(id)) return;
    if (getNode(id)?.data?.hubState !== 'sources-ready' || guard.active) return;
    // Solve was already refused for this run: every source shares its sealed
    // listings, so pressing again is refused the same way.
    if (solveRefusedForRun(getNode(id)?.data)) {
      if (!automaticCodes) addToast({
        title: 'Solve Is Not Available',
        description: 'This run\'s listings cannot be reopened for Solve. Use "Finish with listings gathered", or Skip the blocked sources.',
        type: 'info',
        dedupeKey: `job-solve-all-summary:${id}`,
      });
      return;
    }
    // In the run's own source order, one entry per source.
    const blocked = [];
    for (const sourceId of sourceIds) {
      const warning = (scrapeWarningsRef.current || []).find(w => (
        w?.sourceId === sourceId && isJobSourceWarningGating(w) && canAutomaticallyResolveJobSourceWarning(w)
        && (!automaticCodes || automaticCodes.has(w.code))
      ));
      if (warning && !blocked.includes(sourceId)) blocked.push(sourceId);
    }
    if (blocked.length === 0) {
      // An automatic retry with nothing to retry is silent.
      if (automaticCodes) return;
      addToast({
        title: 'Nothing to Solve',
        description: 'No blocked source has a recoverable action. Skip the remaining warnings or finish with the listings gathered.',
        type: 'info',
      });
      return;
    }

    // Solve All can touch any selected source, so require verified sessions
    // for the whole run before dispatching even the first card action.
    const loginIds = getJobAuthPreflightSourceIds(ids => ids.filter(sourceId => sourceIds.includes(sourceId)));
    const notLoggedIn = (await Promise.all(loginIds.map(async platformId => {
      try {
        const status = await window.electronAPI?.checkJobPlatformAuth?.({ platformId });
        return status?.connected ? null : (JOB_SOURCE_BY_ID[platformId]?.name || platformId);
      } catch { return JOB_SOURCE_BY_ID[platformId]?.name || platformId; }
    }))).filter(Boolean);
    if (notLoggedIn.length > 0) {
      if (!automaticCodes) addToast({
        title: 'Log In Before Solve All',
        description: `Sign in to ${notLoggedIn.join(', ')} in Settings → Job Platform Logins, then try again. No sources were started.`,
        type: 'warning',
      });
      return;
    }
    ensureBlockedSourceCards(scrapeWarningsRef.current, sourceIds);

    runningRef.current = true;
    abortRef.current = false;
    setProgress({ index: 0, total: blocked.length, sourceId: blocked[0], stopping: false });
    EventLogger.log(`[JobCoordinator][${id}] Solve all started ${automaticCodes ? 'automatically ' : ''}for ${blocked.length} blocked source(s): ${blocked.join(', ')}`);
    const outcomes = [];
    try {
      for (let index = 0; index < blocked.length; index += 1) {
        if (abortRef.current) break;
        const sourceId = blocked[index];
        activeSourceRef.current = sourceId;
        setProgress({ index, total: blocked.length, sourceId, stopping: false });
        if (isJobWorkflowDeletionPending(id)) break;
        if (getNode(id)?.data?.hubState !== 'sources-ready') break;
        let { outcome, detail } = await requestSolve(id, sourceId);
        // A card spawned just above is in the store before its listener effect
        // has run: give React one turn and ask once more.
        if (outcome === 'not-delivered') {
          await new Promise(resolve => setTimeout(resolve, 0));
          ({ outcome, detail } = await requestSolve(id, sourceId));
        }
        // The owner can go busy between sources; wait for it rather than skip a
        // source that is still blocked.
        for (let retries = 0; outcome === 'busy' && retries < 20 && !abortRef.current; retries += 1) {
          await new Promise(resolve => setTimeout(resolve, 500));
          ({ outcome, detail } = await requestSolve(id, sourceId));
        }
        outcomes.push({ sourceId, outcome });
        EventLogger.log(`[JobCoordinator][${id}] Solve all: ${sourceId} -> ${outcome}`);
        // Ownership changed under us: stop rather than stack a toast per source.
        if (['board-owned', 'stale-run', 'hub-locked', 'cancelled'].includes(outcome)) break;
        if (outcome === 'solve-unavailable') {
          // Refused for the whole run, not this source: record it so the
          // Coordinator stops offering Solve all and Auto-Solve leaves the
          // sources for the person, and press no further source.
          const patch = solveRefusalSealPatch(getNode(id)?.data, detail?.refusalCode, COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE);
          if (patch) {
            updateGlobal?.(id, patch);
            EventLogger.log(`[JobCoordinator][${id}] Solve refused for run ${patch.solveParentSeal.runId} (${patch.solveParentSeal.reason}); Solve all stopped`);
          }
          break;
        }
      }
    } finally {
      runningRef.current = false;
      abortRef.current = false;
      activeSourceRef.current = null;
      setProgress(null);
      const resolved = outcomes.filter(entry => entry.outcome === 'resolved').length;
      const unresolved = outcomes.filter(entry => entry.outcome !== 'resolved');
      const unreached = blocked.length - outcomes.length;
      const refused = outcomes.some(entry => entry.outcome === 'solve-unavailable');
      if (unresolved.length > 0 || unreached > 0) {
        addToast({
          title: `Solved ${resolved} of ${blocked.length} sources`,
          description: `Still needs attention: ${[
            ...unresolved.map(entry => `${entry.sourceId} (${entry.outcome})`),
            unreached > 0 ? `${unreached} not reached` : null,
          ].filter(Boolean).join(', ')}. ${refused
            ? 'Solve is refused on this run, so pressing it again will not help: finish with the listings gathered, or skip the blocked sources.'
            : 'Solve or skip them individually, or finish with the listings gathered.'}`,
          type: 'info',
          dedupeKey: `job-solve-all-summary:${id}`,
        });
      }
    }
  }, [addToast, ensureBlockedSourceCards, getNode, guard, id, scrapeWarningsRef, sourceIds, updateGlobal]);

  // A button press always drives every blocked source.
  const solveAll = useCallback(() => drive(null), [drive]);

  // A platform that refused descriptions part-way leaves listings unread. The scan waits and
  // resumes on later result pages but never goes back to the listings it passed while refused;
  // Solve does. So Solve is pressed once per run without the person, after the same rest the
  // scan gives a refusal. A check that needs a person is never started this way.
  const automaticRunRef = useRef(null);
  // Auto-Solve owns this run's unattended presses, including this rest-then-retry.
  const automaticDue = autoSolveRunId !== jobRunId && automaticDescriptionSolveDue({
    hubState, jobRunId, attemptedRunId: automaticSolveRunId, warnings: scrapeWarnings,
  });
  useEffect(() => {
    if (!automaticDue) return undefined;
    if (automaticRunRef.current === jobRunId) return undefined;
    const timer = setTimeout(() => {
      if (automaticRunRef.current === jobRunId) return;
      automaticRunRef.current = jobRunId;
      // Saved, so a restart does not press Solve a second time for the same run.
      updateGlobal?.(id, { automaticSolveRunId: jobRunId });
      EventLogger.log(`[JobCoordinator][${id}] Retrying refused descriptions automatically for run ${jobRunId}`);
      void drive(AUTOMATIC_DESCRIPTION_SOLVE_CODES);
    }, AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [automaticDue, drive, id, jobRunId, updateGlobal]);

  return { solveAll, stopSolveAll: stop, progress, running: !!progress };
}
