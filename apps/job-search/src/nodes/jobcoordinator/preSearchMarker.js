/**
 * The Coordinator's pre-search manual-AI marker, as pure functions.
 *
 * A member's AI step (preferences, role titles) can be a manual hand-off that
 * outlives the app. Before search-jobs is called no manifest exists, so nothing
 * on disk says which search the hand-off belonged to. This marker is that
 * record, kept on the Coordinator node: the run's manual-AI id, the window and
 * due platforms each member froze when the run began, and the profile
 * fingerprint. A later Run reads it, reuses the id and the frozen values, and
 * passes the checkpoint to search-jobs as manualAiPreSearchRecovery, exactly as
 * a Job Search card's resume does. React side: useCoordinatorRun.js.
 */
import { createManualAiPreSearchRecovery, manualAiPreSearchRecoveryForResume } from '../../../../../shared/src/utils/manualAiRecovery.js';
import { splitPassMemberId } from '../../../../../shared/src/utils/jobSearchPasses.js';
import { unionSourceWindows } from './memberSnapshot.js';

export const PRE_SEARCH_MARKER_VERSION = 1;

/** What a run freezes for each member before preparation: its due platforms and its own windows. */
const frozenMember = (entry) => ({
  sourceIds: Array.isArray(entry.sourceIds) ? [...entry.sourceIds] : [],
  searchWindow: entry.searchWindow || null,
  sourceSearchWindows: entry.sourceSearchWindows || {},
  lastCompletedRunAt: entry.lastCompletedRunAt ?? null,
  // The settings the windows were frozen for; a recovery refuses when either has since changed.
  ...(typeof entry.locationText === 'string' ? { locationText: entry.locationText } : {}),
  ...(typeof entry.preferencesKey === 'string' ? { preferencesKey: entry.preferencesKey } : {}),
  pending: null,
});

/**
 * A new marker for a run that has frozen its members, or null when the frozen
 * values cannot form a valid checkpoint (then there is nothing to recover from).
 * `members` is `[{ memberId, sourceIds, searchWindow, sourceSearchWindows, lastCompletedRunAt }]`.
 */
export function buildPreSearchMarker({ coordinatorId, runId, startedAt, profileFingerprint, members }) {
  const list = Array.isArray(members) ? members.filter(entry => entry?.memberId && entry.searchWindow) : [];
  if (!coordinatorId || !runId || list.length === 0) return null;
  const union = unionSourceWindows(list).searchWindow;
  const recovery = createManualAiPreSearchRecovery({
    manualAiRunId: runId, nodeId: coordinatorId, searchWindow: union, profileFingerprint: profileFingerprint || undefined, startedAt,
  });
  if (!recovery) return null;
  return {
    version: PRE_SEARCH_MARKER_VERSION,
    runId,
    nodeId: coordinatorId,
    startedAt,
    preSearchRecovery: recovery,
    members: Object.fromEntries(list.map(entry => [entry.memberId, frozenMember(entry)])),
    updatedAt: startedAt,
  };
}

/** The marker with one member's open hand-off noted. A step from another run, or another member, changes nothing. */
export function notePendingStep(marker, { runId, memberId, task = null, stepKey = null, now = Date.now() }) {
  if (!marker || marker.runId !== runId || !marker.members?.[memberId]) return marker;
  return {
    ...marker,
    members: { ...marker.members, [memberId]: { ...marker.members[memberId], pending: { task, stepKey } } },
    updatedAt: now,
  };
}

/**
 * The marker after one member's hand-off was answered: that member is no longer pending, and a
 * marker with no open hand-off left is spent (null), so a run that ends afterwards never replays
 * a stale window. A step from another run, or another member, changes nothing.
 */
export function settlePendingStep(marker, { runId, memberId, now = Date.now() }) {
  if (!marker || marker.runId !== runId || !marker.members?.[memberId]) return marker;
  const members = { ...marker.members, [memberId]: { ...marker.members[memberId], pending: null } };
  if (!Object.values(members).some(entry => entry?.pending)) return null;
  return { ...marker, members, updatedAt: now };
}

/** True when the marker holds any member of the card `cardId` (pass 0 or a `<cardId>#<passKey>` member). */
export function markerHasCardMember(marker, cardId) {
  return Object.keys(marker?.members || {}).some(key => splitPassMemberId(key).cardId === cardId);
}

/** How many distinct cards a list of member snapshots covers (a multi-location card is one card). */
export function countMemberCards(snapshots) {
  return new Set((Array.isArray(snapshots) ? snapshots : []).map(s => splitPassMemberId(s?.memberId).cardId)).size;
}

/** A well-formed marker of this Coordinator, or null. */
export function readPreSearchMarker(value, coordinatorId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.version !== PRE_SEARCH_MARKER_VERSION || value.nodeId !== coordinatorId) return null;
  if (typeof value.runId !== 'string' || !value.runId || !value.members || typeof value.members !== 'object') return null;
  return manualAiPreSearchRecoveryForResume(
    { runId: value.runId, preSearchRecovery: value.preSearchRecovery }, { runId: value.runId, nodeId: coordinatorId },
  ) ? value : null;
}

/** True only when a hand-off was actually left open, which is what makes a marker worth offering. */
export function preSearchMarkerHasPendingStep(marker) {
  return !!marker && Object.values(marker.members || {}).some(entry => entry?.pending);
}

/**
 * Whether the saved marker may drive this run. Fail closed: a member that has
 * left, or a damaged checkpoint, never adopts the old window. A member
 * connected since is not part of the saved run and sits it out. Returns
 * `{ ok: true, recovery, runId, dueByMember, marker }` or `{ ok: false, error }`.
 */
export function resolvePreSearchRecovery(value, { coordinatorId, memberIds, currentByMember = null }) {
  const marker = readPreSearchMarker(value, coordinatorId);
  if (!marker) {
    return { ok: false, error: 'This saved Coordinator step is missing its original search window. Discard it before starting a new search.' };
  }
  const current = new Set(memberIds);
  const saved = Object.keys(marker.members).sort();
  if (saved.length === 0 || saved.some(memberId => !current.has(memberId))) {
    return { ok: false, error: 'The connected Job Searches changed since this step was saved. Discard it before starting a new search.' };
  }
  // Fail closed when the location or Search Preferences changed while paused. A frozen field a
  // marker never saved is not compared.
  const settingsChanged = saved.some((memberId) => {
    const frozen = marker.members[memberId];
    const now = currentByMember?.[memberId];
    if (typeof frozen?.locationText === 'string' && frozen.locationText !== (now?.locationText ?? '')) return true;
    if (typeof frozen?.preferencesKey === 'string' && frozen.preferencesKey !== (now?.preferencesKey ?? '')) return true;
    return false;
  });
  if (settingsChanged) {
    return { ok: false, error: 'The location or Search Preferences changed since this step was saved. Discard it before starting a new search.' };
  }
  return {
    ok: true,
    recovery: marker.preSearchRecovery,
    runId: marker.runId,
    dueByMember: Object.fromEntries(saved.map(memberId => [memberId, marker.members[memberId].sourceIds])),
    marker,
  };
}

/** True when the saved checkpoint belongs to different career data than the run now preparing. */
export function preSearchProfileMismatch(resolved, profileFingerprint) {
  const frozen = resolved?.recovery?.profileFingerprint;
  return !!frozen && frozen !== profileFingerprint;
}

/** The snapshots with each member's windows put back to the ones frozen when the run began. */
export function applyFrozenMemberWindows(snapshots, marker) {
  return (Array.isArray(snapshots) ? snapshots : []).map((snapshot) => {
    const frozen = marker?.members?.[snapshot.memberId];
    if (!frozen?.searchWindow) return snapshot;
    return {
      ...snapshot,
      searchWindow: frozen.searchWindow,
      sourceSearchWindows: frozen.sourceSearchWindows || {},
      lastCompletedRunAt: frozen.lastCompletedRunAt ?? null,
    };
  });
}
