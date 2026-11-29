/**
 * Auto-Solve for a Coordinator: when a scrape pauses with blocked sources, work
 * through them without the person, pressing each source card's own Solve and
 * Skip (the same request/ack/done protocol as "Solve all").
 *
 * - Two lanes run at once: Indeed (its own browser folder) and the shared
 *   folder (Google, ZipRecruiter, Glassdoor, LinkedIn). Within a lane, one
 *   Solve at a time.
 * - A check only a person can pass parks the source as "Needs you"; a stall
 *   leaves it for the person; a recommended Skip is pressed; a timed block gets
 *   one retry after its wait (at most 60 minutes), then Skip. The rules live in
 *   shared/src/utils/autoSolvePolicy.js.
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
  autoSolveAfterSolve, autoSolveHasPendingWork, autoSolveLaneForSource, autoSolveNextAction,
} from '../../../../../shared/src/utils/autoSolvePolicy';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';
import { requestSkip, requestSolve } from './useCoordinatorSolveAll';

const SKIP_SETTLE_TIMEOUT_MS = 10 * 60 * 1000;
const LANES = ['shared', 'indeed'];

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export function useCoordinatorAutoSolve({
  id, getNode, updateGlobal, scrapeWarningsRef, sourceIds, ensureBlockedSourceCards, guard,
  hubState, jobRunId, record, manualSolveRunning = false,
}) {
  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const wakeRef = useRef(new Set());
  const [running, setRunning] = useState(false);
  const [activeSources, setActiveSources] = useState({});

  const readRecord = useCallback(() => getNode(id)?.data?.autoSolve || null, [getNode, id]);
  const writeSource = useCallback((sourceId, patch) => {
    updateGlobal(id, (node) => {
      const current = node?.data?.autoSolve;
      if (!current || current.runId !== (node?.data?.jobRunId || null)) return null;
      const previous = current.sources?.[sourceId] || {};
      return {
        autoSolve: {
          ...current,
          sources: { ...(current.sources || {}), [sourceId]: { ...previous, ...patch, updatedAt: Date.now() } },
        },
      };
    });
  }, [id, updateGlobal]);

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
    return { outcome, detail: detail || {} };
  }, [id]);

  const pressSkip = useCallback(async (sourceId) => {
    let answer = requestSkip(id, sourceId);
    if (answer === 'not-delivered') {
      await sleep(0);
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

  /** One lane: its sources in run order, one at a time, until none has work left. */
  const runLane = useCallback(async (lane, runId) => {
    for (;;) {
      if (!stillOwned(runId)) return;
      const current = readRecord();
      const now = Date.now();
      let nextWakeAt = null;
      let acted = false;
      for (const sourceId of sourceIds) {
        if (autoSolveLaneForSource(sourceId) !== lane) continue;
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
        writeSource(sourceId, patch);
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
      if (acted) continue;
      if (nextWakeAt == null) return;
      await interruptibleWait(nextWakeAt - Date.now());
    }
  }, [gatingWarningFor, id, interruptibleWait, pressSkip, pressSolve, readRecord, sourceIds, stillOwned, writeSource]);

  const drive = useCallback(async (runId) => {
    if (runningRef.current) return;
    runningRef.current = true;
    stopRef.current = false;
    setRunning(true);
    ensureBlockedSourceCards(scrapeWarningsRef.current, sourceIds);
    // Give freshly spawned cards one React turn to mount their listeners.
    await sleep(0);
    EventLogger.log(`[JobCoordinator][${id}] Auto-Solve started for run ${runId}`);
    try {
      await Promise.allSettled(LANES.map(lane => runLane(lane, runId)));
    } finally {
      runningRef.current = false;
      setRunning(false);
      setActiveSources({});
      EventLogger.log(`[JobCoordinator][${id}] Auto-Solve ${stopRef.current ? 'stopped' : 'finished'} for run ${runId}`);
    }
  }, [ensureBlockedSourceCards, id, runLane, scrapeWarningsRef, sourceIds]);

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
    if (hubState !== 'sources-ready' || !jobRunId || runningRef.current || manualSolveRunning || guard?.active) return;
    if (isJobWorkflowDeletionPending(id)) return;
    const data = getNode(id)?.data || {};
    if (data.locked) return;
    const saved = data.autoSolve || null;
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
  }, [drive, getNode, guard?.active, hasBlocked, hubState, id, jobRunId, manualSolveRunning, scrapeWarningsRef, updateGlobal]);

  // A record left from an older run never shows on this one.
  const visibleRecord = record && record.runId === jobRunId ? record : null;
  return { running, stop, record: visibleRecord, activeSources };
}
