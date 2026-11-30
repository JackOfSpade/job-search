/**
 * Which of a Coordinator's source cards outlived their run.
 *
 * A source card is only useful while its run can still act on it: Solve and Skip
 * need a live or resumable run, and "Searching…" needs a search in progress.
 * Once the Coordinator records a finish, no card can do either, whatever path
 * ended the run (Finish, the last Skip, Solve all, a reload of a finished
 * canvas). This is decided from the saved hub and card state rather than from
 * each exit path, so a new exit path cannot leave dead cards behind.
 *
 * Removed: a blocked or failed card, an in-flight one and one that never got
 * progress. Kept here: a clean card (the Coordinator dispatches the clean-card
 * dismissal, 'job-source-dismiss-clean', after its grace period, so the counts
 * stay visible briefly) and a finished card with a non-blocking warning (it is
 * there to be read and dismissed by the person).
 */
import { isJobSourceWarningGating } from '../../../../../shared/src/utils/jobSourceWarningPolicy.js';
import { isTerminalSourceStatus } from '../../../../../shared/src/utils/sourceProgress.js';

/**
 * The run is over for good only when finishRun wrote its summary for the
 * current run and its terminal receipt was recorded (no finalization error).
 * A Stop leaves jobRunId on the stopped run while lastRunSummary still names
 * an earlier one, so a resumable run never matches.
 */
export function coordinatorRunIsFinished(hub) {
  const runId = typeof hub?.jobRunId === 'string' ? hub.jobRunId : '';
  return hub?.hubState === 'done'
    && runId !== ''
    && hub?.lastRunSummary?.runId === runId
    && !hub?.errorMessage;
}

/** Ids of this Coordinator's cards with nothing left to do after a recorded finish. */
export function staleFinishedRunCardIds({ hubId, hub, nodes }) {
  if (!hubId || !coordinatorRunIsFinished(hub)) return [];
  return (Array.isArray(nodes) ? nodes : [])
    .filter(node => node?.type === 'jobsourcecard' && node.data?.hubId === hubId)
    .filter((node) => {
      const progress = node.data?.persistedProgress;
      if (!progress || typeof progress !== 'object') return true;
      if (progress.warning && isJobSourceWarningGating(progress.warning)) return true;
      // A failed card offers Solve, which has no run left to act on.
      if (progress.status === 'error') return true;
      return !isTerminalSourceStatus(progress.status);
    })
    .map(node => node.id);
}
