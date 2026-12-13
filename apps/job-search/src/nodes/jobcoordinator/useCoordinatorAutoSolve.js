/**
 * Auto-Solve for a Coordinator: when a scrape pauses with blocked sources, work
 * through them without the person, pressing each source card's own Solve and
 * Skip (the same request/ack/done protocol as "Solve all").
 *
 * - One lane per job site ('<sourceId>@<host>', autoSolveLaneForSource), and
 *   the lanes run at once. Within a lane, one Solve at a time. Coordinators
 *   run at the same time, so the card's own Solve waits in the renderer queue
 *   behind another Coordinator's Solve of the same site, and the main process
 *   allows one scrape per site (sources that still share a browser folder
 *   take turns there).
 * - A check only a person can pass parks the source as "Needs you"; a stall
 *   leaves it for the person; a recommended Skip is pressed; a timed block gets
 *   one retry after its wait (at most 60 minutes), then Skip. The rules live in
 *   shared/src/utils/autoSolvePolicy.js.
 * - A pass that ends still blocked leaves the source "waiting" (repeat-wait);
 *   the lane sleeps until its retryAt, then presses Solve again. A Skip pressed
 *   on the card wakes the lanes early.
 * - Parked sources do not hold anything up: every listing already gathered is
 *   on the Job Board, which judges it as it arrives. The run finishes by itself
 *   once the last parked source is solved or skipped by the person.
 * - State is saved on the hub (`data.autoSolve`), so a restart shows the same
 *   parked and waiting sources and carries on with what is left.
 *
 * Like Solve all it owns NO lane lease: each card takes its own lane for its own
 * Solve, and a lease held here would deadlock on the first card.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';
import { isJobSourceWarningGating } from '../../../../../shared/src/utils/jobSourceWarningPolicy';
import {
  AUTO_SOLVE_TERMINAL_STATES, autoSolveAfterSolve, autoSolveHasPendingWork, autoSolveLaneForSource, autoSolveNextAction,
  autoSolvePressHistory,
} from '../../../../../shared/src/utils/autoSolvePolicy';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';
import { requestSkip, requestSolve } from './useCoordinatorSolveAll';

const SKIP_SETTLE_TIMEOUT_MS = 10 * 60 * 1000;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export function useCoordinatorAutoSolve({
  id, getNode, updateGlobal, scrapeWarningsRef, sourceIds, ensureBlockedSourceCards, guard,
  hubState, jobRunId, record, manualSolveRunning = false,
  recoveryChecked = false, manualRecoveryRequired = false,
}) {
  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const wakeRef = useRef(new Set());
  const [running, setRunningState] = useState(false);
  const [activeSources, setActiveSourcesState] = useState({});

  // A lane that outlives the component (a pass ends after unmount) must not set state.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const setRunning = useCallback((value) => { if (mountedRef.current) setRunningState(value); }, []);
  const setActiveSources = useCallback((value) => { if (mountedRef.current) setActiveSourcesState(value); }, []);

  // updateGlobal only QUEUES a canvas update; getNode shows it after React
  // commits. The driver keeps its own writes here, per source, for the run it is
  // driving, so its next read sees them at once instead of the stale state.
  const localRef = useRef({ runId: null, sources: {} });

  const readRecord = useCallback(() => {
    const stored = getNode(id)?.data?.autoSolve || null;
    const local = localRef.current;
    if (!stored || !local.runId || stored.runId !== local.runId) return stored;
    const patched = Object.keys(local.sources);
    if (!patched.length) return stored;
    const sources = { ...(stored.sources || {}) };
    for (const sourceId of patched) sources[sourceId] = { ...(sources[sourceId] || {}), ...local.sources[sourceId] };
    return { ...stored, sources };
  }, [getNode, id]);

  const writeSource = useCallback((sourceId, patch) => {
    const updatedAt = Date.now();
    const data = getNode(id)?.data;
    const stored = data?.autoSolve;
    const local = localRef.current;
    if (stored && local.runId && stored.runId === local.runId && stored.runId === (data?.jobRunId || null)) {
      local.sources[sourceId] = { ...(local.sources[sourceId] || {}), ...patch, updatedAt };
    }
    updateGlobal(id, (node) => {
      const current = node?.data?.autoSolve;
      if (!current || current.runId !== (node?.data?.jobRunId || null)) return null;
      const previous = current.sources?.[sourceId] || {};
      return {
        autoSolve: {
          ...current,
          sources: { ...(current.sources || {}), [sourceId]: { ...previous, ...patch, updatedAt } },
        },
      };
    });
  }, [getNode, id, updateGlobal]);

  const stillOwned = useCallback((runId) => {
    if (stopRef.current || isJobWorkflowDeletionPending(id)) return false;
    const data = getNode(id)?.data || {};
    return data.hubState === 'sources-ready' && (data.jobRunId || null) === runId && data.autoSolve?.runId === runId && !data.autoSolve?.stopped;
  }, [getNode, id]);

  // A wait that ends early on Stop.
  const interruptibleWait = useCallback((ms) => new Promise((resolve) => {
    const timer = setTimeout(done, Math.max(0, ms));
    function done() { clearTimeout(timer); wakeRef.current.delete(done); resolve(); }
    wakeRef.current.add(done);
  }), []);

  const gatingWarningFor = useCallback((sourceId) => (scrapeWarningsRef.current || []).find(
    warning => warning?.sourceId === sourceId && isJobSourceWarningGating(warning),
  ) || null, [scrapeWarningsRef]);

  const pressSolve = useCallback(async (sourceId) => {
    let { outcome, detail } = await requestSolve(id, sourceId, { auto: true });
    if (outcome === 'not-delivered') {
      await sleep(0);
      ({ outcome, detail } = await requestSolve(id, sourceId, { auto: true }));
    }
    for (let retries = 0; outcome === 'busy' && retries < 20 && !stopRef.current; retries += 1) {
      await sleep(500);
      ({ outcome, detail } = await requestSolve(id, sourceId, { auto: true }));
    }
    // The card is still checking its saved recovery: nothing was attempted, so
    // press again in place, about 30 s at most, rather than parking the source.
    for (
      let retries = 0;
      outcome === 'recovery-not-ready' && detail?.recoveryReadiness === 'pending' && retries < 30 && !stopRef.current;
      retries += 1
    ) {
      await sleep(1000);
      ({ outcome, detail } = await requestSolve(id, sourceId, { auto: true }));
    }
    return { outcome, detail: detail || {} };
  }, [id]);

  const pressSkip = useCallback(async (sourceId) => {
    let answer = requestSkip(id, sourceId);
    if (answer === 'not-delivered') {
      await sleep(0);
      answer = requestSkip(id, sourceId);
    }
    // The card still renders as solving (its Solve just ended and React has not
    // repainted): a click now would only stop a walk, so it declined. Ask again
    // shortly, about 10 s at most.
    for (let retries = 0; answer === 'busy' && retries < 40 && !stopRef.current; retries += 1) {
      await sleep(250);
      answer = requestSkip(id, sourceId);
    }
    if (answer !== 'pressed') return answer;
    // The card's Skip clears the warning through the hub; wait until it has.
    const startedAt = Date.now();
    while (gatingWarningFor(sourceId) && Date.now() - startedAt < SKIP_SETTLE_TIMEOUT_MS && !stopRef.current) {
      await sleep(250);
    }
    return gatingWarningFor(sourceId) ? 'not-settled' : 'skipped';
  }, [gatingWarningFor, id]);

  /** One lane (one site): its sources in run order, one at a time, until none has work left. */
  const runLane = useCallback(async (lane, runId, laneOf) => {
    for (;;) {
      if (!stillOwned(runId)) return;
      const current = readRecord();
      const now = Date.now();
      let nextWakeAt = null;
      let acted = false;
      for (const sourceId of sourceIds) {
        if (laneOf.get(sourceId) !== lane) continue;
        const warning = gatingWarningFor(sourceId);
        const sourceState = current?.sources?.[sourceId] || null;
        const next = autoSolveNextAction(warning, sourceState, now, { startedAt: current?.startedAt });
        if (next.action === 'done') continue;
        if (next.action === 'wait') {
          if (sourceState?.state !== 'waiting' || sourceState?.retryAt !== next.retryAt) {
            writeSource(sourceId, { state: 'waiting', reason: next.reason, retryAt: next.retryAt });
          }
          nextWakeAt = nextWakeAt == null ? next.retryAt : Math.min(nextWakeAt, next.retryAt);
          continue;
        }
        acted = true;
        if (next.action === 'park') {
          writeSource(sourceId, { state: next.state, reason: next.reason, retryAt: null });
          EventLogger.log(`[JobCoordinator][${id}] Auto-Solve left ${sourceId} for you (${next.reason})`);
          break;
        }
        if (next.action === 'skip') {
          writeSource(sourceId, { state: 'skipping', reason: next.reason, retryAt: null });
          const skipped = await pressSkip(sourceId);
          writeSource(sourceId, skipped === 'skipped'
            ? { state: 'skipped', reason: next.reason }
            : { state: 'failed', reason: `skip-${skipped}` });
          EventLogger.log(`[JobCoordinator][${id}] Auto-Solve skipped ${sourceId} (${next.reason}): ${skipped}`);
          break;
        }
        // Solve.
        writeSource(sourceId, { state: 'solving', reason: null, retryAt: null });
        setActiveSources(previous => ({ ...previous, [lane]: sourceId }));
        const { outcome, detail } = await pressSolve(sourceId);
        setActiveSources(previous => ({ ...previous, [lane]: null }));
        if (stopRef.current) {
          writeSource(sourceId, { state: 'pending', reason: 'stopped' });
          return;
        }
        const after = autoSolveAfterSolve({
          outcome, extra: detail, timedRetry: next.timedRetry === true, sourceState: readRecord()?.sources?.[sourceId] || null,
        });
        const { skip, ...patch } = after;
        // What each press did, so a report can tell a source that recovers a
        // little every time from one that recovers nothing.
        writeSource(sourceId, { ...patch, history: autoSolvePressHistory(readRecord()?.sources?.[sourceId]?.history, { outcome, detail, after }) });
        EventLogger.log(`[JobCoordinator][${id}] Auto-Solve ${sourceId}: ${outcome} -> ${after.state}${after.reason ? ` (${after.reason})` : ''}`);
        if (skip) {
          const skipped = await pressSkip(sourceId);
          writeSource(sourceId, skipped === 'skipped'
            ? { state: 'skipped', reason: after.reason }
            : { state: 'failed', reason: `skip-${skipped}` });
        }
        // Ownership changed under us: stop this lane rather than press again.
        if (['board-owned', 'stale-run', 'hub-locked', 'cancelled', 'fenced', 'interrupted'].includes(outcome)) return;
        break;
      }
      if (acted) {
        // Never let a pass loop run synchronously: yield a macrotask so React can
        // commit; the loop top then re-checks ownership.
        await sleep(0);
        continue;
      }
      if (nextWakeAt == null) return;
      await interruptibleWait(nextWakeAt - Date.now());
    }
  }, [gatingWarningFor, id, interruptibleWait, pressSkip, pressSolve, readRecord, setActiveSources, sourceIds, stillOwned, writeSource]);

  const drive = useCallback(async (runId) => {
    if (runningRef.current) return;
    runningRef.current = true;
    stopRef.current = false;
    localRef.current = { runId, sources: {} };
    setRunning(true);
    ensureBlockedSourceCards(scrapeWarningsRef.current, sourceIds);
    // Give freshly spawned cards one React turn to mount their listeners.
    await sleep(0);
    EventLogger.log(`[JobCoordinator][${id}] Auto-Solve started for run ${runId}`);
    // Each source's site, fixed for this drive from its blocked URL when it has one.
    const laneOf = new Map(sourceIds.map(sourceId => [sourceId, autoSolveLaneForSource(sourceId, gatingWarningFor(sourceId)?.url)]));
    const lanes = [...new Set(laneOf.values())];
    try {
      await Promise.allSettled(lanes.map(lane => runLane(lane, runId, laneOf)));
    } finally {
      runningRef.current = false;
      setRunning(false);
      setActiveSources({});
      EventLogger.log(`[JobCoordinator][${id}] Auto-Solve ${stopRef.current ? 'stopped' : 'finished'} for run ${runId}`);
    }
  }, [ensureBlockedSourceCards, gatingWarningFor, id, runLane, scrapeWarningsRef, setActiveSources, setRunning, sourceIds]);

  // A pressed Skip on one of this hub's cards clears its warning: wake the lanes
  // so a source that was waiting is not slept on after it is gone.
  useEffect(() => {
    const onSkipAck = (event) => {
      const detail = event?.detail || {};
      if (detail.hubId !== id || detail.pressed !== true) return;
      for (const wake of [...wakeRef.current]) wake();
    };
    document.addEventListener('job-source-skip-ack', onSkipAck);
    return () => document.removeEventListener('job-source-skip-ack', onSkipAck);
  }, [id]);

  const stop = useCallback(() => {
    stopRef.current = true;
    updateGlobal(id, (node) => {
      const current = node?.data?.autoSolve;
      return current ? { autoSolve: { ...current, stopped: true, stoppedAt: Date.now() } } : null;
    });
    for (const wake of [...wakeRef.current]) wake();
    // Scoped stop, the same one Solve all uses: the open pass finishes, then the
    // card's walk ends. Never a task cancel on the hub.
    document.dispatchEvent(new CustomEvent('job-source-solve-stop', { detail: { hubId: id, sourceId: null } }));
    EventLogger.log(`[JobCoordinator][${id}] User stopped Auto-Solve`);
  }, [id, updateGlobal]);

  // Start once per run when the scrape pauses with blocked sources, and carry
  // on after a restart while the saved record still has work.
  const hasBlocked = (Array.isArray(scrapeWarningsRef.current) ? scrapeWarningsRef.current : []).some(isJobSourceWarningGating);
  useEffect(() => {
    // A persisted explicit Pause & Save revokes the run's write authority.
    // Wait for the durable peek before deciding whether unattended source
    // recovery may continue, and require an explicit Resume for manual runs.
    if (!recoveryChecked || manualRecoveryRequired) return;
    if (hubState !== 'sources-ready' || !jobRunId || runningRef.current || manualSolveRunning || guard?.active) return;
    if (isJobWorkflowDeletionPending(id)) return;
    const data = getNode(id)?.data || {};
    if (data.locked) return;
    const saved = data.autoSolve || null;
    // The run paused but its listings could not be sealed for Solve, so every
    // press (and every hand Solve) would be refused at begin. Do not press:
    // leave each blocked source for the person at once, pointing at Finish
    // with listings gathered or Skip (report 2026-12-09: ~27 minutes of
    // refused presses ended as "stalled (no-progress)").
    if (data.solveParentSeal?.sealed === false && data.solveParentSeal.runId === jobRunId) {
      if (!hasBlocked || saved?.stopped) return;
      const base = saved && saved.runId === jobRunId
        ? saved
        : { runId: jobRunId, startedAt: Date.now(), stopped: false, sources: {} };
      const parked = {};
      for (const warning of (scrapeWarningsRef.current || []).filter(isJobSourceWarningGating)) {
        if (!warning?.sourceId || AUTO_SOLVE_TERMINAL_STATES.has(base.sources?.[warning.sourceId]?.state)) continue;
        parked[warning.sourceId] = {
          ...(base.sources?.[warning.sourceId] || {}), state: 'needs-you', reason: 'solve-unavailable', retryAt: null, updatedAt: Date.now(),
        };
      }
      if (Object.keys(parked).length === 0) return;
      updateGlobal(id, { autoSolve: { ...base, sources: { ...(base.sources || {}), ...parked } } });
      EventLogger.log(`[JobCoordinator][${id}] Auto-Solve did not press Solve on run ${jobRunId}: its listings were not sealed (${data.solveParentSeal.reason || 'unknown'}); left ${Object.keys(parked).join(', ')} for you`);
      return;
    }
    if (!saved || saved.runId !== jobRunId) {
      if (!hasBlocked) return;
      updateGlobal(id, { autoSolve: { runId: jobRunId, startedAt: Date.now(), stopped: false, sources: {} } });
      void Promise.resolve().then(() => drive(jobRunId));
      return;
    }
    if (saved.stopped) return;
    if (!autoSolveHasPendingWork(saved, scrapeWarningsRef.current)) return;
    // A press that was open when the app closed is pressed again.
    void drive(jobRunId);
  }, [drive, getNode, guard?.active, hasBlocked, hubState, id, jobRunId, manualRecoveryRequired, manualSolveRunning, recoveryChecked, scrapeWarningsRef, updateGlobal]);

  // A record left from an older run never shows on this one.
  const visibleRecord = record && record.runId === jobRunId ? record : null;
  return { running, stop, record: visibleRecord, activeSources };
}
