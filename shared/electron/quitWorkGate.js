/**
 * Quit order for the stores kept only in BigQuery: running work (a search in
 * the main process, its browser pages) is stopped before the stores are
 * released, so its last writes (a run's final status, its last listings) land
 * in the stores instead of being refused after the release.
 *
 * The wait is bounded (`waitMs` from the start of the quit), so the release
 * still runs inside the quit's backstop, and the release budget is what is
 * left of that backstop (never more than `maxBudgetMs`, never less than
 * `minBudgetMs`).
 */
export function createQuitWorkGate({ waitMs = 6000, backstopMs = 25000, marginMs = 1500, maxBudgetMs = 20000, minBudgetMs = 5000, now = Date.now } = {}) {
  let startedAt = null;
  let markStopped = () => {};
  let stopped = null;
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
    /** The release budget left inside the quit's backstop. */
    releaseBudgetMs() {
      if (startedAt === null) return maxBudgetMs;
      return Math.max(minBudgetMs, Math.min(maxBudgetMs, backstopMs - marginMs - (now() - startedAt)));
    },
  };
}
