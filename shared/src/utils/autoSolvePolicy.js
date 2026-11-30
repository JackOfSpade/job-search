// Auto-Solve: the decisions the Coordinator's automatic Solve driver makes for
// each blocked source, kept pure so they can be tested without a canvas.
//
// The driver presses each source card's own Solve and Skip. This module only
// decides WHICH of those to press next, how long to wait, and when to leave a
// source for the person. The rules, as decided by the owner (2026-11-28):
// - A real human check (captcha, login, challenge window) parks the source as
//   "Needs you" and the driver moves on.
// - The backend's recovery guidance `recommendation: 'skip'` presses Skip.
// - `stalled: true` (opened listings, nothing recovered) stops and leaves the
//   card for the person, without Skip.
// - A timed block gets one retry per source after its wait, at most 60
//   minutes; if it blocks again after that retry, Skip.
import {
  AUTOMATIC_DESCRIPTION_SOLVE_CODES, AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS,
  canAttemptJobSourceResolve, hardBlockRetryWaitMs, isJobSourceWarningGating,
  isTimedRetrySourceWarning, jobSourceWarningAction,
} from './jobSourceWarningPolicy.js';

export const AUTO_SOLVE_MAX_TIMED_WAIT_MS = 60 * 60 * 1000;
// Solve presses per source in one Auto-Solve run before it is left for the
// person. A pass that ends "still blocked" with no guidance can otherwise loop.
export const AUTO_SOLVE_MAX_PRESSES = 3;

// Source states the driver records on the hub. Terminal ones are never pressed
// again in the same run; `waiting` is pressed once its `retryAt` passes.
export const AUTO_SOLVE_PARKED_STATES = new Set(['needs-you', 'stalled', 'failed']);
// 'resolved' is not terminal: a source whose warning is still gating after a
// resolved pass is pressed again, bounded by AUTO_SOLVE_MAX_PRESSES.
export const AUTO_SOLVE_TERMINAL_STATES = new Set(['skipped', ...AUTO_SOLVE_PARKED_STATES]);

const PERSON_ACTIONS = new Set(['open-external', 'login-platform']);

/**
 * What to do next for one source.
 * Returns { action: 'solve' | 'wait' | 'skip' | 'park' | 'done', state?, reason?, retryAt? }.
 */
export function autoSolveNextAction(warning, sourceState = null, now = Date.now(), { startedAt = null } = {}) {
  if (!warning || !isJobSourceWarningGating(warning)) return { action: 'done' };
  const state = sourceState || {};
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
    if (state.timedRetryUsed) {
      // Its one retry already ran and the source is blocked again.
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
  // A platform that refused descriptions gets the same rest the scan gives a
  // refusal before its first unattended Solve (the existing automatic retry).
  if (AUTOMATIC_DESCRIPTION_SOLVE_CODES.has(warning.code) && !(Number(state.presses) > 0)
    && Number.isFinite(startedAt) && now < startedAt + AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS) {
    return { action: 'wait', state: 'waiting', retryAt: startedAt + AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS, reason: 'refusal-rest' };
  }
  if ((Number(state.presses) || 0) >= AUTO_SOLVE_MAX_PRESSES) {
    return { action: 'park', state: 'failed', reason: 'press-limit' };
  }
  return { action: 'solve' };
}

/**
 * The source's next recorded state after one Solve press ended with `outcome`
 * (the card's job-source-solve-done outcome) and `extra` (its detail).
 * Returns { state, reason?, skip?: true } — `skip` means press Skip now.
 */
export function autoSolveAfterSolve({ outcome, extra = {}, timedRetry = false, sourceState = null } = {}) {
  const presses = (Number(sourceState?.presses) || 0) + 1;
  const base = { presses, ...(timedRetry || sourceState?.timedRetryUsed ? { timedRetryUsed: true } : {}) };
  if (outcome === 'resolved') return { ...base, state: 'resolved' };
  if (outcome === 'needs-person' || outcome === 'login-unverified' || outcome === 'login-failed' || outcome === 'login-unavailable') {
    return { ...base, state: 'needs-you', reason: outcome };
  }
  const guidance = extra?.recoveryGuidance || null;
  // The explicit recommendation wins over a stall flag raised in the same pass.
  if (guidance?.recommendation === 'skip') return { ...base, state: 'skipping', reason: 'recommended-skip', skip: true };
  if (guidance?.stalled === true) return { ...base, state: 'stalled', reason: 'no-progress' };
  if (extra?.stoppedByUser) return { ...base, state: 'pending', reason: 'stopped' };
  if (outcome === 'still-blocked' || outcome === 'failed' || outcome === 'busy') {
    return { ...base, state: 'pending', reason: outcome };
  }
  // Ownership changes and anything unknown leave the source for the person.
  return { ...base, state: 'failed', reason: outcome || 'unknown' };
}

/** Lane a source's Solve runs in: Indeed has its own browser folder. */
export function autoSolveLaneForSource(sourceId) {
  return sourceId === 'indeed' ? 'indeed' : 'shared';
}

/**
 * Whether a saved Auto-Solve record still has work to do for this run: a
 * gating warning whose next action is 'solve', 'wait', 'skip' or 'park'. A
 * 'park' counts because the driver must still record it (a source saved as
 * 'solving' that is now at the press limit, needs a person, or is not
 * solvable); sources already in a terminal state are 'done' and never count.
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
