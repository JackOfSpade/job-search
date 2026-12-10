/**
 * Persisted per-source "manual-verification" history for the browser-scrape order.
 *
 * Browser job sources scrape one-at-a-time. We want the ones that historically
 * force the USER to manually solve a challenge (captcha / login wall) to run
 * FIRST, so the user clears them up front and can walk away while the rest finish
 * unattended. Each run records, per source, whether it required a manual solve
 * (1) or finished clean (0); an EMA of that drives the next run's order.
 *
 * Own electron-store file ('scrape-verification'), mirroring scrapeBudget.js. The
 * ordering/EMA math lives in shared/src/utils/scrapeOrder.js (pure + unit-tested).
 */
import { foldVerificationSample, orderByVerification, verificationScore } from '../../src/utils/scrapeOrder.js';
import { lazyStore } from '../utils/lazyStore.js';
import { currentScrapeCall } from './browser/manualScraper/scrapeState.js';

const store = lazyStore('scrape-verification');

function allStats() { return store.get('verification') || {}; }

// ── Per-run manual-solve tracking (in-memory) ───────────────────────────────
// A scrape driver MARKS a source when it pauses for the user to solve a challenge
// (manualScraper's waitForReady). The orchestrator RESETS once at the start of the
// browser phase and RECORDS each source's outcome after it finishes. Indeed does
// not wait inside its initial driver, but a returned native-challenge handoff is
// marked by the orchestrator before that run's single outcome is recorded.
//
// Several Coordinators run at once, so the marks are kept per job run: run B's
// start never clears run A's marks, and A's Glassdoor mark never counts for B.
// A driver inside a scrape call marks its call's run (the call store carries the
// runId); a caller outside one passes the runId. Marks made with no run at all
// (direct callers and tests) live under the null key, as before.
const manualSolveByRun = new Map();
// Runs are dropped oldest first; a run needs its marks only until its browser
// phase has recorded each source's outcome.
const MAX_TRACKED_RUNS = 16;
const runKey = (runId) => (runId === undefined ? (currentScrapeCall()?.runId || null) : (runId || null));
export function resetManualSolveTracking(runId = null) {
  if (!runId) {
    manualSolveByRun.clear();
    return;
  }
  manualSolveByRun.delete(runId);
  manualSolveByRun.set(runId, new Set());
  while (manualSolveByRun.size > MAX_TRACKED_RUNS) manualSolveByRun.delete(manualSolveByRun.keys().next().value);
}
export function markManualSolveRequired(sourceId, runId = undefined) {
  if (!sourceId) return;
  const key = runKey(runId);
  if (!manualSolveByRun.has(key)) manualSolveByRun.set(key, new Set());
  manualSolveByRun.get(key).add(sourceId);
}
export function wasManualSolveRequired(sourceId, runId = undefined) {
  return manualSolveByRun.get(runKey(runId))?.has(sourceId) === true;
}

// Fold one run's outcome for a source into its EMA. `neededManual` = did this run
// make the user manually solve a challenge for this source.
export function recordVerificationOutcome(sourceId, neededManual) {
  if (!sourceId) return;
  try {
    const all = allStats();
    all[sourceId] = foldVerificationSample(all[sourceId], neededManual);
    store.set('verification', all);
  } catch { /* persistence is best-effort — never break a scrape over it */ }
}

// Reorder `defaultOrder` so manual-prone sources lead (see orderByVerification).
export function orderBrowserSources(defaultOrder) {
  return orderByVerification(defaultOrder, allStats());
}

// For the bug report: per-source {ema, samples, score} so a run's chosen order is
// explainable ("why did Google go first?").
export function getVerificationSnapshot() {
  const all = allStats();
  const out = {};
  for (const [id, s] of Object.entries(all)) {
    out[id] = { ema: s.ema, samples: s.samples, score: verificationScore(s), lastSample: s.lastSample };
  }
  return out;
}
