/**
 * Recovery of a Coordinator run, as pure functions: whether a saved run is
 * the Coordinator's own and still open, which frozen members it resumes with,
 * whether a member's Search Preferences have changed since, and what a quit does to the card.
 * The React side lives in useCoordinatorRun.js.
 */
import { splitPassMemberId } from '../../../../../shared/src/utils/jobSearchPasses.js';
import { coordinatorRunIdentity, buildCoordinatorSearchPayload } from './memberSnapshot.js';

export const COORDINATOR_PREFERENCES_CHANGED_NOTE = 'Resumed with the Search Preferences from when this run started.';

/** A peek result that is this Coordinator's own unfinished run. */
export function isOwnIncompleteOffer(offer, coordinatorId) {
  return offer?.found === true && offer.incomplete === true && offer.nodeId === coordinatorId
    && typeof offer.runId === 'string' && offer.runId !== '';
}

/**
 * The members a resume sends. The manifest's own copy wins when the peek
 * carries it; the snapshots saved on the node at the start of the run are the
 * same frozen values, never the members' live data.
 */
export function frozenResumeMembers(offer, node) {
  if (Array.isArray(offer?.members) && offer.members.length > 0) return offer.members;
  return Array.isArray(node?.memberSnapshots) ? node.memberSnapshots : [];
}

/** Members whose Search Preferences now differ from those the run froze (or that are gone). */
export function changedPreferencesMemberIds(snapshots, getMemberData) {
  const changed = [];
  for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
    const { cardId } = splitPassMemberId(snapshot.memberId);
    const live = getMemberData(cardId);
    if (!live || String(live.jobPreferences || '').trim() !== String(snapshot.jobPreferences || '').trim()) {
      if (!changed.includes(cardId)) changed.push(cardId);
    }
  }
  return changed;
}

/**
 * The one search-jobs call that continues a saved run. The main process rebuilds
 * the members and pairs from the manifest and refuses a request that disagrees,
 * so this carries the frozen members and nothing live.
 */
export async function buildResumePayload({
  coordinatorId, canvasFilePath, manualAiRunId, offer, snapshots, operationAuthority, finishWithSavedListings = false,
}) {
  const identity = await coordinatorRunIdentity(snapshots);
  const payload = buildCoordinatorSearchPayload({
    coordinatorId, canvasFilePath, manualAiRunId, identity, operationAuthority, snapshots,
    runOrigin: 'crash-resume',
  });
  return {
    identity,
    payload: {
      ...payload,
      searchWindow: offer.searchWindow || payload.searchWindow,
      resume: true,
      resumeRunId: offer.runId,
      finishWithStaged: finishWithSavedListings === true,
    },
  };
}

/** What a quit asks of a Coordinator: nothing when it holds no run, otherwise a durable pause. */
export function coordinatorQuitDisposition({ active, hubState, forceSavedRecovery = false }) {
  if (forceSavedRecovery || active) return 'pause';
  return ['searching', 'interpreting-preferences', 'querying', 'queued', 'sources-ready'].includes(hubState) ? 'pause' : 'idle';
}
