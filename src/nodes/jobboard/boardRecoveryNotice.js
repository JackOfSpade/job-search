// Job Board recovery notice helpers.
//
// A build is persisted as a durable marker in the Board node's data. After a
// crash or interruption the Board rehydrates that marker and says so; while
// a combine is actually running in this mount, the marker is owned by that
// live run and must never be presented as "restored from disk". These small
// pure helpers keep that ownership decision and the supersede diagnostics in
// one place so the surrounding node remains readable.

import { boardPauseBackendAnswer, pauseFlagsOf, withPauseFlags } from './boardPauseRefusal.js';

// Shown after a build was paused (or the app quit while one was running). The
// Board builds again on its own from the listings it holds.
export const SAVED_HANDOFF_READY_MESSAGE = 'Building paused. The Board adds the new listings again on its own.';

// The saved-pause notice means "waiting", never a failure.
export function isSavedPauseNotice(message) {
  return message === SAVED_HANDOFF_READY_MESSAGE;
}

// Reports which of the pre-commit invariants failed, in the same
// priority order the guard historically evaluated them. Any non-true value
// counts as failing so callers can pass raw boolean expressions directly.
export function combineCommitMismatchReason({ signatureMatches, exactSourceRunsMatch }) {
  if (signatureMatches !== true) return 'input-signature';
  if (exactSourceRunsMatch !== true) return 'exact-source-runs';
  return null;
}

// A marker is owned by a live combine only when both ids are non-empty
// strings and identical; otherwise the marker must have been restored from
// disk (or is simply a different run) and is eligible for the restore notice.
export function isLiveCombineOwnedMarker(resumeRunId, activeCombineRunId) {
  return (
    typeof resumeRunId === 'string'
    && resumeRunId.length > 0
    && typeof activeCombineRunId === 'string'
    && activeCombineRunId.length > 0
    && resumeRunId === activeCombineRunId
  );
}

// Preserve the exact replay marker before aborting its backend requests. The
// host acknowledgement is the stop boundary; accepted registry answers remain
// available when the same run is explicitly resumed.
export async function pauseBoardCombine({ runId, getMarker, saveMarker, waitForCommit, fence, pauseBackend, settle }) {
  const marker = getMarker();
  if (!runId || marker?.runId !== runId || marker.retirementPending) throw new Error('The Job Board run changed before it could pause.');
  saveMarker({ ...marker, pausedByUser: true, autoResumeEligible: false, updatedAt: Date.now() });
  await waitForCommit();
  if (getMarker()?.runId !== runId || getMarker()?.pausedByUser !== true) throw new Error('The Job Board checkpoint was not saved.');
  fence();
  let result = null;
  let backendError = null;
  try {
    result = await pauseBackend();
  } catch (error) {
    backendError = error;
  }
  if (backendError || result?.settled !== true) {
    // The app process refused or did not confirm, so the work was not proven
    // stopped. Take back the paused mark this call set (only while the marker
    // still names this run and still carries it); the fence above cannot be
    // undone, so the caller holds the run for an explicit Retry.
    const answer = boardPauseBackendAnswer(result, backendError);
    const current = getMarker();
    const alreadyPaused = marker?.pausedByUser === true && marker?.autoResumeEligible === false;
    const restored = !alreadyPaused && current?.runId === runId && current.pausedByUser === true && current.autoResumeEligible === false;
    if (restored) saveMarker(withPauseFlags(current, pauseFlagsOf(marker)));
    const error = new Error([
      answer.kind === 'refused'
        ? `The app refused the Job Board's pause (${answer.reason}) and stopped none of its work, so that work is still running.`
        : answer.kind === 'not-settled'
          ? `The Job Board did not confirm that its saved work stopped (${answer.reason}).`
          : `The pause request failed (${answer.reason}), so the Job Board did not confirm that its saved work stopped.`,
      restored ? 'The Job Board is not marked paused. It builds again on its own.' : alreadyPaused ? 'The Job Board was already marked paused and stays so.' : 'Retry Pause & save.',
    ].join(' '));
    error.pauseMarkRestored = restored;
    error.pauseRefusalReason = answer.reason;
    throw error;
  }
  settle();
  return { success: true };
}
