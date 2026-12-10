/**
 * Pure helpers for what the Coordinator card says about its run's status: a
 * Stop that is already on its way, the lane turn a queued run is waiting for,
 * and a finished run that an unfinished newer one has since replaced.
 * Nothing here is saved on the node; the card derives it at render time.
 */
import { coordinatorLabel, memberLabel } from './memberSnapshot.js';

export const COORDINATOR_LANE = 'job-search';
export const STOPPING_STATUS_TEXT = 'Stopping — saving progress…';

/**
 * Run start() once at a time. A call while one is pending gets the same promise
 * back and starts nothing, so ten presses of Stop are one pause. The slot is
 * cleared when the promise settles either way (refused or thrown included), so a
 * later call can try again. onSettled runs after the slot is cleared.
 */
export function joinOrStart(ref, start, onSettled = null) {
  if (ref.current) return { promise: ref.current, joined: true };
  let started;
  try {
    started = Promise.resolve(start());
  } catch (error) {
    started = Promise.reject(error);
  }
  const tracked = started.finally(() => {
    if (ref.current === tracked) ref.current = null;
    onSettled?.();
  });
  ref.current = tracked;
  return { promise: tracked, joined: false };
}

/** A name for whatever holds a lane, from the node that owns it when there is one. */
export function laneHolderLabel(entry, getNode) {
  if (!entry) return null;
  const node = entry.nodeId && typeof getNode === 'function' ? getNode(entry.nodeId) : null;
  if (node?.type === 'jobcoordinator') return coordinatorLabel(node.data);
  if (node?.type === 'jobhub') return memberLabel(node.data);
  return entry.label || entry.kind || null;
}

/**
 * Where this node waits in the Coordinator lane: what holds the lane and its
 * place in line. Null when it is not waiting there.
 */
export function describeLaneWait({ snapshot, nodeId, getNode, lane = COORDINATOR_LANE }) {
  const state = snapshot?.lanes?.[lane];
  if (!state || !nodeId) return null;
  const mine = (Array.isArray(state.queued) ? state.queued : []).find(entry => entry?.nodeId === nodeId);
  if (!mine) return null;
  const holder = state.active && state.active.nodeId !== nodeId ? state.active : null;
  return {
    position: Number(mine.position) || null,
    holderNodeId: holder?.nodeId || null,
    holderLabel: laneHolderLabel(holder, getNode),
  };
}

/** The queued card's line. Falls back to the plain text when nothing is known. */
export function laneWaitText(wait, fallback = 'Waiting to run...') {
  if (!wait) return fallback;
  const position = wait.position ? ` · position ${wait.position}` : '';
  return wait.holderLabel ? `Waiting for ${wait.holderLabel} to finish${position}` : `${fallback.replace(/\.+$/, '')}${position}`;
}

/** The log line's name for a lane holder: its label, or its kind and id. */
export function laneHolderForLog(snapshot, nodeId, getNode, lane = COORDINATOR_LANE) {
  const active = snapshot?.lanes?.[lane]?.active || null;
  if (!active || active.nodeId === nodeId) return snapshot?.admissionsSuspended ? 'nothing (admissions held)' : 'nothing active';
  const label = laneHolderLabel(active, getNode);
  return active.nodeId ? `${label || active.kind} (${active.nodeId})` : (label || active.kind || 'unknown');
}

/**
 * The card is at rest with a finished run's summary, but the saved, unfinished
 * run on offer is a different (newer) one. The summary then belongs to the
 * earlier run and must not read as this one's result. A partial finish offer of
 * the same run still shows its own summary.
 */
export function doneSummaryIsFromEarlierRun({ hubState, resumeOfferRunId, lastRunId }) {
  return hubState === 'done'
    && typeof resumeOfferRunId === 'string' && resumeOfferRunId !== ''
    && resumeOfferRunId !== (lastRunId || null);
}
