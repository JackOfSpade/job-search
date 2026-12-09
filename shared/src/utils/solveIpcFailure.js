/**
 * Begin refusals about the run's sealed listings (the Solve's parent) that no
 * retry can fix: the run never sealed them, or what is sealed belongs to
 * another run, was replaced, or cannot be read back. Transient read failures
 * (unavailable, unstable) are not here. A Solve refused this way ends with the
 * 'solve-unavailable' outcome, which Auto-Solve leaves for the person at once.
 */
export const SOLVE_UNAVAILABLE_REFUSALS = new Set([
  'parent-artifact-unsealed', 'parent-artifact-mismatch', 'parent-artifact-superseded',
  'parent-artifact-too-large', 'parent-artifact-invalid',
]);

/**
 * Convert a failed handleSafe IPC response into brief, user-actionable Solve
 * copy. The main-process error can include Puppeteer stderr or a multi-line
 * Chrome diagnostic; keep that in the event log, not in persisted card data.
 */
export function solveIpcFailureMessage(result) {
  const raw = String(result?.error || '').replace(/\s+/g, ' ').trim();

  if (raw === 'coordinator-run-mismatch') {
    return 'This saved run was started by a single Job Search and cannot be continued now that a Job Search Coordinator runs it. Use the saved listings or discard it.';
  }
  if (raw === 'parent-artifact-unsealed') {
    // The run paused without saving its listings for Solve; retrying cannot help.
    return 'This search paused before its listings were saved for Solve, so this source cannot be solved. Use "Finish with listings gathered" on the Job Search Coordinator, or Skip this source.';
  }
  if (SOLVE_UNAVAILABLE_REFUSALS.has(raw)) {
    // The saved listings cannot be reopened for this run; retrying cannot help.
    return 'This search\'s saved listings cannot be reopened for Solve, so this source cannot be solved. Use "Finish with listings gathered" on the Job Search Coordinator, or Skip this source.';
  }
  if (/about:blank|blank (?:page|window)|navigation.*(?:stuck|fail)|did not reach/i.test(raw)) {
    return 'The verification window did not reach the site. Close it, then try Solve again.';
  }
  if (/profile.*(?:reserved|lock)|already running|opening in existing browser session/i.test(raw)) {
    return 'Another verification window is using the shared browser session. Close it or wait, then try Solve again.';
  }
  if (/chrome.*(?:launch|start)|failed to launch|spawn\s+(?:enoent|eacces)|permission/i.test(raw)) {
    return 'The verification browser could not start. Close any verification windows, then try Solve again.';
  }
  if (/could not be saved/i.test(raw)) {
    return 'Solve ran, but its result could not be saved, so nothing changed. Try Solve again.';
  }
  return 'Solve did not start. Please try again.';
}

export function isSolveIpcFailure(result) {
  // Every production Solve IPC is wrapped by handleSafe and therefore marks a
  // real completion explicitly. Fail closed for an absent/malformed preload
  // result so optional chaining cannot turn a missing bridge into a silent
  // unresolved Solve.
  return result?.success !== true;
}

/** Failures caused by lifecycle cancellation are not browser-launch errors. */
export function isSolveIpcCancellation(result) {
  if (result?.name === 'AbortError') return true;
  const message = String(result?.error || result?.message || '').replace(/\s+/g, ' ').trim();
  return /^(?:Node deleted|Window closed|Sender destroyed|Renderer navigated|Operation cancel(?:l)?ed)\.?$/i.test(message);
}

/** Preserve the source's action/code while making a launch failure visible. */
export function warningForSolveIpcFailure(warning, result) {
  if (!warning) return null;
  const message = solveIpcFailureMessage(result);
  return {
    ...warning,
    evidence: message,
    suggestion: message,
  };
}

/**
 * Whether Solve was refused for the Coordinator's current run. Every source of
 * a run shares one sealed parent, so one refusal holds for all of them.
 */
export function solveRefusedForRun(data) {
  const seal = data?.solveParentSeal;
  return !!data?.jobRunId && seal?.sealed === false && seal.runId === data.jobRunId;
}

/**
 * The Coordinator patch that records a Solve refused for good on its current
 * run, or null when there is nothing new to record. Before this was recorded
 * only at pause, so a run paused by an older build (or one whose seal was lost
 * later) kept offering "Solve all", and each press was refused the same way
 * (2026-12-09: three presses, six refusals). `message` is the Coordinator's
 * banner text, shown only when the refusal means the listings were never saved.
 */
export function solveRefusalSealPatch(data, refusalCode, message = null) {
  const runId = data?.jobRunId;
  if (!runId || !SOLVE_UNAVAILABLE_REFUSALS.has(refusalCode) || solveRefusedForRun(data)) return null;
  const neverSaved = refusalCode === 'parent-artifact-unsealed' || refusalCode === 'parent-artifact-too-large';
  return {
    solveParentSeal: { runId, sealed: false, reason: refusalCode },
    ...(neverSaved && message && !data.errorMessage ? { errorMessage: message } : {}),
  };
}
