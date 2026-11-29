// Plain-HTTP request helpers shared by the job-source API extractors.
import { resolveBudget } from '../ipc/scrapeBudget.js';

// Per-source API fetch timeouts. These are SEEDS / ceilings, read through the
// shared scrapeBudget store so they live in one place and share the budget
// machinery used by the browser scrape path. NOTE: unlike the browser path
// these are single-shot fetches with no "time to stable" to learn from, so
// they're not actively learned yet — this indirection removes the scattered
// magic literals and leaves a single hook to switch on learning later.
// This is a hard ceiling, not a retry window: an unresponsive request still
// has one bounded attempt, and provider blocks retain their no-retry behavior.
export const DICE_SEARCH_REQUEST_TIMEOUT_SEED_MS = 25_000;

export const API_TIMEOUT_SEEDS = {
  'linkedin-api':   10000,
  'usajobs-api':    10000,
  'remoteok-api':   10000,
  'wwr-api':        10000,
  // Dice search pages can carry 1,000 rows and arrive while up to four paced
  // fan-out queries are in flight. The old 10s ceiling aborted otherwise
  // healthy siblings immediately after a successful key warm. Detail-page
  // enrichment keeps its shorter, independent budget below.
  'dice-search-api': DICE_SEARCH_REQUEST_TIMEOUT_SEED_MS,
  'dice-api':       10000,
};

/** Resolve an API fetch timeout from its seed via the shared budget store. */
export function apiTimeout(key) {
  return resolveBudget(key, API_TIMEOUT_SEEDS[key] ?? 10000).timeoutMs;
}

export const DESKTOP_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Combines an IPC abort signal (for window closes) with a hard timeout.
 * Prevents fetch requests from hanging forever if the backend drops connection.
 */
export function createTimeoutSignal(baseSignal, timeoutMs) {
  // Electron's bundled Chromium/Node always provides AbortSignal.any/.timeout, so
  // combine the IPC abort signal (window close) with a hard timeout directly.
  // (A legacy manual-AbortController fallback used to live here but was both
  // unreachable on supported runtimes and leaked its setTimeout on the happy path.)
  return AbortSignal.any([baseSignal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
}
