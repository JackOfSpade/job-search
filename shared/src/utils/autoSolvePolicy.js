// Auto-Solve: the decisions the Coordinator's automatic Solve driver makes for
// each blocked source, kept pure so they can be tested without a canvas.
//
// The driver presses each source card's own Solve and Skip. This module only
// decides WHICH of those to press next, how long to wait, and when to leave a
// source for the person. The rules, as decided by the owner (2026-12-07):
// - A real human check (captcha, login, challenge window) parks the source as
//   "Needs you" and the driver moves on.
// - The backend's recovery guidance `recommendation: 'skip'` presses Skip.
// - `stalled: true` (opened listings, nothing recovered) stops and leaves the
//   card for the person, without Skip.
// - A timed block gets up to four retries (AUTO_SOLVE_MAX_TIMED_RETRIES) per
//   source, each after its wait of at most 60 minutes; if it still blocks
//   after the fourth retry, Skip (owner, 2026-12-17).
// - A pass that ends still blocked or failed waits (repeat-wait, doubling for
//   each press in a row that made no progress, at most 15 minutes) and then
//   presses Solve again. There is no total cap on presses while progress
//   continues. Progress means fewer listings or queries are left to recover
//   than the fewest seen before (or, with no earlier count, something was
//   recovered). A source stops ("stopped recovering") after
//   AUTO_SOLVE_MAX_NO_PROGRESS presses in a row with no progress,
//   AUTO_SOLVE_MAX_IDLE_PRESSES presses in a row that could not start, or
//   AUTO_SOLVE_MAX_UNMEASURED_PRESSES presses in a row whose progress could
//   not be measured (they recovered something but gave no remaining count).
// - A press the card ended `recovery-not-ready` while still checking its saved
//   recovery (recoveryReadiness 'pending') waits like a repeat-wait without
//   counting as no-progress, but counts as a press that could not start; one
//   awaiting a Resume parks as "Needs you". Legacy records saved as
//   failed/recovery-not-ready are re-pressed, keeping their counters.
// - A press the host refused before any work ran (the card's `refusalCode`)
//   is a press that could not start, never a no-progress pass. A refusal no
//   retry can fix (outcome `solve-unavailable`: the run's listings were not
//   sealed for Solve) parks the source as "Needs you" at once (2026-12-09).
import {
  AUTOMATIC_DESCRIPTION_SOLVE_CODES, AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS,
  canAttemptJobSourceResolve, hardBlockRetryWaitMs, isJobSourceWarningGating,
  isTimedRetrySourceWarning, jobSourceWarningAction,
} from './jobSourceWarningPolicy.js';
import { jobSourceSiteKey } from './jobSourceSite.js';

export const AUTO_SOLVE_MAX_TIMED_WAIT_MS = 60 * 60 * 1000;
// Timed retries a source gets after its timed block waits, before Skip.
export const AUTO_SOLVE_MAX_TIMED_RETRIES = 4;
// Presses in a row that made no progress before the source is left for the person.
export const AUTO_SOLVE_MAX_NO_PROGRESS = 3;
// Presses in a row that could not start (busy, recovery not ready) before the
// source is left for the person.
export const AUTO_SOLVE_MAX_IDLE_PRESSES = 10;
// Presses in a row that recovered something but gave no remaining count to
// measure it against, before the source is left for the person.
export const AUTO_SOLVE_MAX_UNMEASURED_PRESSES = 40;
// Wait between presses; doubles per no-progress press, up to the cap.
export const AUTO_SOLVE_REPEAT_WAIT_MS = AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS;
export const AUTO_SOLVE_MAX_REPEAT_WAIT_MS = 15 * 60 * 1000;

export function autoSolveRepeatWaitMs(noProgress = 0) {
  const count = Math.max(0, Math.floor(Number(noProgress) || 0));
  return Math.min(AUTO_SOLVE_MAX_REPEAT_WAIT_MS, AUTO_SOLVE_REPEAT_WAIT_MS * (2 ** Math.min(count, 20)));
}

// Source states the driver records on the hub. Terminal ones are never pressed
// again in the same run; `waiting` is pressed once its `retryAt` passes.
export const AUTO_SOLVE_PARKED_STATES = new Set(['needs-you', 'stalled', 'failed']);
// 'resolved' is not terminal: a source whose warning is still gating after a
// resolved pass is pressed again, bounded by AUTO_SOLVE_MAX_NO_PROGRESS. A
// legacy record saved as failed/press-limit stays terminal here.
export const AUTO_SOLVE_TERMINAL_STATES = new Set(['skipped', ...AUTO_SOLVE_PARKED_STATES]);

const PERSON_ACTIONS = new Set(['open-external', 'login-platform']);

/**
 * What to do next for one source.
 * Returns { action: 'solve' | 'wait' | 'skip' | 'park' | 'done', state?, reason?, retryAt? }.
 */
export function autoSolveNextAction(warning, sourceState = null, now = Date.now(), { startedAt = null } = {}) {
  if (!warning || !isJobSourceWarningGating(warning)) return { action: 'done' };
  const saved = sourceState || {};
  // A record saved before recovery-not-ready stopped parking as failed is
  // pressable again: continue as if it had no state, keeping its counters.
  const legacyNotReady = saved.state === 'failed' && saved.reason === 'recovery-not-ready';
  const state = legacyNotReady ? { ...saved, state: undefined, reason: undefined } : saved;
  if (AUTO_SOLVE_TERMINAL_STATES.has(state.state)) return { action: 'done' };
  // A Skip that was decided but had not landed when the app closed.
  if (state.state === 'skipping') return { action: 'skip', reason: state.reason || 'resumed-skip' };
  if (PERSON_ACTIONS.has(jobSourceWarningAction(warning))) {
    return { action: 'park', state: 'needs-you', reason: 'person-action' };
  }
  if (!canAttemptJobSourceResolve(warning)) {
    return { action: 'park', state: 'failed', reason: 'not-solvable' };
  }
  if (isTimedRetrySourceWarning(warning)) {
    const waitMs = hardBlockRetryWaitMs(warning, now);
    // A legacy record with timedRetryUsed but no counter used one retry.
    const timedRetries = Number.isFinite(Number(state.timedRetries)) && state.timedRetries !== undefined && state.timedRetries !== null
      ? Number(state.timedRetries) : (state.timedRetryUsed ? 1 : 0);
    if (timedRetries >= AUTO_SOLVE_MAX_TIMED_RETRIES) {
      // Every retry already ran and the source is blocked again.
      return { action: 'skip', reason: 'timed-retry-used' };
    }
    if (waitMs > AUTO_SOLVE_MAX_TIMED_WAIT_MS) {
      return { action: 'skip', reason: 'wait-over-cap' };
    }
    if (waitMs > 0) {
      return { action: 'wait', state: 'waiting', retryAt: now + waitMs, reason: 'timed-block' };
    }
    return { action: 'solve', timedRetry: true };
  }
  if (state.state === 'waiting' && state.reason === 'repeat-wait' && Number.isFinite(state.retryAt) && now < state.retryAt) {
    return { action: 'wait', state: 'waiting', retryAt: state.retryAt, reason: 'repeat-wait' };
  }
  if ((Number(state.noProgress) || 0) >= AUTO_SOLVE_MAX_NO_PROGRESS) {
    return { action: 'park', state: 'stalled', reason: 'no-progress' };
  }
  if ((Number(state.unmeasured) || 0) >= AUTO_SOLVE_MAX_UNMEASURED_PRESSES) {
    return { action: 'park', state: 'stalled', reason: 'unmeasured-progress' };
  }
  if ((Number(state.idle) || 0) >= AUTO_SOLVE_MAX_IDLE_PRESSES) {
    return { action: 'park', state: 'stalled', reason: 'never-ready' };
  }
  // A platform that refused descriptions gets the same rest the scan gives a
  // refusal before its first unattended Solve (the existing automatic retry).
  if (AUTOMATIC_DESCRIPTION_SOLVE_CODES.has(warning.code) && !(Number(state.presses) > 0)
    && Number.isFinite(startedAt) && now < startedAt + AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS) {
    return { action: 'wait', state: 'waiting', retryAt: startedAt + AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS, reason: 'refusal-rest' };
  }
  return { action: 'solve' };
}

/**
 * The source's next recorded state after one Solve press ended with `outcome`
 * (the card's job-source-solve-done outcome) and `extra` (its detail).
 * Returns { state, reason?, skip?: true } — `skip` means press Skip now.
 */
export function autoSolveAfterSolve({
  outcome, extra = {}, timedRetry = false, sourceState = null, now = Date.now(),
} = {}) {
  const presses = (Number(sourceState?.presses) || 0) + 1;
  const priorRetries = Number(sourceState?.timedRetries) || (sourceState?.timedRetryUsed ? 1 : 0);
  const timedRetries = priorRetries + (timedRetry ? 1 : 0);
  const base = {
    presses,
    ...(timedRetry || sourceState?.timedRetryUsed ? { timedRetryUsed: true } : {}),
    ...(timedRetries > 0 ? { timedRetries } : {}),
  };
  // A resolved press clears the warning, so the source is done. If the hub
  // still holds a gating warning for it, the press did not clear it: count it
  // toward the no-progress streak so it cannot loop with no wait.
  if (outcome === 'resolved') return { ...base, state: 'resolved', noProgress: (Number(sourceState?.noProgress) || 0) + 1 };
  if (outcome === 'needs-person' || outcome === 'login-unverified' || outcome === 'login-failed' || outcome === 'login-unavailable') {
    return { ...base, state: 'needs-you', reason: outcome };
  }
  // Every Solve on this run is refused the same way, by hand too: the person
  // finishes with the listings gathered or skips the source.
  if (outcome === 'solve-unavailable') return { ...base, state: 'needs-you', reason: 'solve-unavailable' };
  if (outcome === 'failed' && typeof extra?.refusalCode === 'string' && extra.refusalCode) {
    // The host refused the press before anything ran: it could not start, so
    // it counts toward idle and keeps the no-progress streak as it was.
    const noProgress = Number(sourceState?.noProgress) || 0;
    const lastRemaining = Number.isFinite(sourceState?.lastRemaining) ? sourceState.lastRemaining : undefined;
    return {
      ...base, state: 'waiting', reason: 'repeat-wait', retryAt: now + autoSolveRepeatWaitMs(noProgress), noProgress,
      idle: (Number(sourceState?.idle) || 0) + 1,
      ...(lastRemaining !== undefined ? { lastRemaining } : {}),
    };
  }
  const guidance = extra?.recoveryGuidance || null;
  // The explicit recommendation wins over a stall flag raised in the same pass.
  if (guidance?.recommendation === 'skip') return { ...base, state: 'skipping', reason: 'recommended-skip', skip: true };
  if (guidance?.stalled === true) return { ...base, state: 'stalled', reason: 'no-progress' };
  if (extra?.stoppedByUser) return { ...base, state: 'pending', reason: 'stopped' };
  if (outcome === 'still-blocked' || outcome === 'failed') {
    // Progress: fewer are left than the fewest seen before; with no earlier
    // count, or none now, it recovered something.
    const progressFact = extra?.solveProgress || null;
    const previousRemaining = Number.isFinite(sourceState?.lastRemaining) ? sourceState.lastRemaining : null;
    const factRemaining = Number.isFinite(progressFact?.remaining) ? progressFact.remaining : null;
    const queueRemaining = Number.isFinite(extra?.remainingBlockedCount) ? extra.remainingBlockedCount : null;
    const remainingNow = factRemaining ?? queueRemaining;
    const recovered = progressFact?.recovered > 0;
    let progress;
    let lastRemaining = previousRemaining;
    let unmeasured = 0;
    if (remainingNow != null) {
      progress = previousRemaining != null ? remainingNow < previousRemaining : recovered;
      lastRemaining = previousRemaining != null ? Math.min(previousRemaining, remainingNow) : remainingNow;
    } else {
      progress = recovered;
      unmeasured = progress ? (Number(sourceState?.unmeasured) || 0) + 1 : 0;
    }
    const noProgress = progress ? 0 : (Number(sourceState?.noProgress) || 0) + 1;
    return {
      ...base, state: 'waiting', reason: 'repeat-wait', retryAt: now + autoSolveRepeatWaitMs(noProgress),
      lastRemaining, noProgress, unmeasured, idle: 0,
    };
  }
  if (outcome === 'busy') return { ...base, state: 'pending', reason: outcome, idle: (Number(sourceState?.idle) || 0) + 1 };
  if (outcome === 'recovery-not-ready') {
    if (extra?.recoveryReadiness === 'pending') {
      // Nothing was attempted, so this is not a no-progress press: keep the
      // streak. It is a press that could not start, so it counts toward idle.
      const noProgress = Number(sourceState?.noProgress) || 0;
      const lastRemaining = Number.isFinite(sourceState?.lastRemaining) ? sourceState.lastRemaining : undefined;
      return {
        ...base, state: 'waiting', reason: 'repeat-wait', retryAt: now + autoSolveRepeatWaitMs(noProgress), noProgress,
        idle: (Number(sourceState?.idle) || 0) + 1,
        ...(lastRemaining !== undefined ? { lastRemaining } : {}),
      };
    }
    return { ...base, state: 'needs-you', reason: 'recovery-not-ready' };
  }
  // Ownership changes and anything unknown leave the source for the person.
  return { ...base, state: 'failed', reason: outcome || 'unknown' };
}

export const AUTO_SOLVE_HISTORY_LIMIT = 8;
const HISTORY_CODE = /^[a-z0-9-]{1,40}$/u;
const historyCode = value => (typeof value === 'string' && HISTORY_CODE.test(value) ? value : null);
const historyCount = value => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);

/**
 * The source's press history with one more entry: when, the card's outcome,
 * the state it left, and the backend's own progress facts (blocked queries
 * still queued, the stall flag, the recommendation). Fixed codes and counts
 * only; the newest AUTO_SOLVE_HISTORY_LIMIT entries are kept.
 */
export function autoSolvePressHistory(previous, { outcome, detail = {}, after = {}, at = Date.now() } = {}) {
  const guidance = detail?.recoveryGuidance || null;
  const entry = {
    at,
    outcome: historyCode(outcome) || 'other',
    state: historyCode(after.state) || 'other',
    ...(historyCode(after.reason) ? { reason: after.reason } : {}),
    // The host's begin refusal, so a report can tell a press that never
    // started (and why) from one that ran and recovered nothing.
    ...(historyCode(detail?.refusalCode) ? { refused: detail.refusalCode } : {}),
    ...(historyCount(detail?.remainingBlockedCount) != null ? { remaining: historyCount(detail.remainingBlockedCount) } : {}),
    ...(historyCount(detail?.solveProgress?.recovered) != null ? { recovered: historyCount(detail.solveProgress.recovered) } : {}),
    ...(guidance?.stalled === true ? { stalled: true } : {}),
    ...(historyCode(guidance?.recommendation) ? { recommendation: guidance.recommendation } : {}),
  };
  return [...(Array.isArray(previous) ? previous : []), entry].slice(-AUTO_SOLVE_HISTORY_LIMIT);
}

/**
 * The Auto-Solve lane a source's presses run in: its job site,
 * '<sourceId>@<host>' (the host of its blocked URL when that is on the
 * platform's own site, such as ca.indeed.com; else the platform's default
 * host). Each site gets its own lane, so different sites are solved at the
 * same time, and within a site one press at a time. The card's own Solve
 * takes the matching site lane in the renderer queue, so two Coordinators'
 * Auto-Solves take turns on one site; the main process allows one scrape per
 * site and keeps sources that still share a browser folder in turn.
 */
export function autoSolveLaneForSource(sourceId, ...urlsOrHosts) {
  return jobSourceSiteKey(sourceId, ...urlsOrHosts);
}

/**
 * Whether a saved Auto-Solve record still has work to do for this run: a
 * gating warning whose next action is 'solve', 'wait', 'skip' or 'park'. A
 * 'park' counts because the driver must still record it (a source saved as
 * 'solving' that is now stalled, needs a person, or is not solvable);
 * sources already in a terminal state are 'done' and never count.
 * A stopped or missing record has no pending work.
 */
export function autoSolveHasPendingWork(record, warnings, now = Date.now()) {
  if (!record || record.stopped) return false;
  const list = Array.isArray(warnings) ? warnings : [];
  return list.some(warning => {
    if (!isJobSourceWarningGating(warning)) return false;
    const next = autoSolveNextAction(warning, record.sources?.[warning.sourceId] || null, now, { startedAt: record.startedAt });
    return next.action === 'solve' || next.action === 'wait' || next.action === 'skip' || next.action === 'park';
  });
}
