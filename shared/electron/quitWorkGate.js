/**
 * Quit order for the stores kept only in BigQuery: running work (a search in
 * the main process, its browser pages) is stopped before the stores are
 * released, so its last writes (a run's final status, its last listings) land
 * in the stores instead of being refused after the release.
 *
 * The wait is bounded (`waitMs` from the start of the quit). The release itself
 * has no short cap: a large push may take minutes, and the "Saving to
 * BigQuery" window shows its progress (quitSavingWindow.js). Its budget is what
 * is left of the release backstop (`releaseBackstopMs`, a generous safety net,
 * never less than `minBudgetMs`); anything not confirmed by then stays on disk
 * and is pushed at the next start's quit, as before.
 *
 * The rest of the quit's cleanup keeps its short backstop (`backstopMs`): the
 * quit waits past it only while a release is under way (`trackRelease`).
 */
export const QUIT_WORK_BACKSTOP_MS = 25000;
export const QUIT_RELEASE_BACKSTOP_MS = 10 * 60 * 1000;

export function createQuitWorkGate({
  waitMs = 6000, backstopMs = QUIT_WORK_BACKSTOP_MS, releaseBackstopMs = QUIT_RELEASE_BACKSTOP_MS,
  marginMs = 1500, minBudgetMs = 5000, now = Date.now,
} = {}) {
  let startedAt = null;
  let markStopped = () => {};
  let stopped = null;
  let releasing = 0;
  const releaseEnded = new Set();
  return {
    /** The quit's cleanup has started; work stopping is on its way. */
    begin() {
      startedAt = now();
      stopped = new Promise((resolve) => { markStopped = resolve; });
    },
    /** Every closer of running work has settled. */
    workStopped() { markStopped(); },
    /** Resolves when the work has stopped, or when the wait runs out. No quit begun: at once. */
    async wait() {
      if (startedAt === null) return;
      const left = waitMs - (now() - startedAt);
      if (left <= 0) return;
      let timer;
      await Promise.race([stopped, new Promise((resolve) => { timer = setTimeout(resolve, left); })]);
      clearTimeout(timer);
    },
    /** The release budget: what is left of the release backstop. */
    releaseBudgetMs() {
      if (startedAt === null) return releaseBackstopMs - marginMs;
      return Math.max(minBudgetMs, releaseBackstopMs - marginMs - (now() - startedAt));
    },
    /** Runs `release()`; while it runs, the quit's backstop waits for it (up to the release backstop). */
    async trackRelease(release) {
      releasing += 1;
      try { return await release(); } finally {
        releasing -= 1;
        for (const notify of [...releaseEnded]) notify();
      }
    },
    /** A release is under way. */
    releasing() { return releasing > 0; },
    /**
     * The quit's safety backstop, started now: `done` resolves once `backstopMs`
     * has passed and no release is under way, or once `releaseBackstopMs` has
     * passed whatever runs. `cancel()` clears its timers.
     */
    backstop() {
      const start = now();
      let resolveDone;
      const done = new Promise((resolve) => { resolveDone = resolve; });
      const timers = [];
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        for (const timer of timers) clearTimeout(timer);
        releaseEnded.delete(check);
        resolveDone();
      };
      function check() {
        const elapsed = now() - start;
        if (elapsed >= releaseBackstopMs || (elapsed >= backstopMs && releasing === 0)) finish();
      }
      releaseEnded.add(check);
      timers.push(setTimeout(check, backstopMs));
      timers.push(setTimeout(finish, releaseBackstopMs));
      return { done, cancel: () => { if (!finished) { finished = true; for (const timer of timers) clearTimeout(timer); releaseEnded.delete(check); } } };
    },
  };
}
