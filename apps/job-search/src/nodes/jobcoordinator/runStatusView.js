/**
 * Pure helpers for what the Coordinator card says about its run's status: a
 * Stop that is already on its way, the lane turn a queued run is waiting for,
 * the job sites its scrape is waiting for, and a finished run that an
 * unfinished newer one has since replaced.
 * Nothing here is saved on the node; the card derives it at render time.
 */
import { coordinatorLabel, memberLabel } from './memberSnapshot.js';
import { jobSourceSiteWait } from '../../../../../shared/src/utils/jobSourceSite.js';
import { JOB_SOURCE_BY_ID } from '../../../../../shared/src/utils/constants.js';

// The app-wide lane a Coordinator takes for its preparation turn only:
// admission, the cooldown plan, the sign-in check and member preparation
// (which may open a manual AI hand-off; those stay one at a time). The lane is
// released before search-jobs, so Coordinators scrape at the same time; the
// main process then allows one scrape per job site (scrapeSlots.js).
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
 * place in line. Null when it is not waiting there. `holderIsCoordinator` says
 * the holder is another Coordinator, which holds the lane only while it
 * prepares (never through its scrape).
 */
export function describeLaneWait({ snapshot, nodeId, getNode, lane = COORDINATOR_LANE }) {
  const state = snapshot?.lanes?.[lane];
  if (!state || !nodeId) return null;
  const mine = (Array.isArray(state.queued) ? state.queued : []).find(entry => entry?.nodeId === nodeId);
  if (!mine) return null;
  const holder = state.active && state.active.nodeId !== nodeId ? state.active : null;
  const holderNode = holder?.nodeId && typeof getNode === 'function' ? getNode(holder.nodeId) : null;
  return {
    position: Number(mine.position) || null,
    holderNodeId: holder?.nodeId || null,
    holderLabel: laneHolderLabel(holder, getNode),
    holderIsCoordinator: holderNode?.type === 'jobcoordinator',
  };
}

/**
 * The queued card's line. Falls back to the plain text when nothing is known.
 * Another Coordinator is waited for only until it has prepared its members.
 */
export function laneWaitText(wait, fallback = 'Waiting to run...') {
  if (!wait) return fallback;
  const position = wait.position ? ` · position ${wait.position}` : '';
  if (!wait.holderLabel) return `${fallback.replace(/\.+$/, '')}${position}`;
  return wait.holderIsCoordinator
    ? `Waiting for ${wait.holderLabel} to finish preparing${position}`
    : `Waiting for ${wait.holderLabel} to finish${position}`;
}

/**
 * While searching, the sources of this run that wait because another
 * Coordinator is scraping the same site, as one line ("Waiting for
 * www.indeed.com — in use by another Coordinator"). Null when none waits. A
 * wait is not an error or a stall: the scrape starts as soon as the site frees.
 */
export function siteWaitText(sourceProgress) {
  const sites = [];
  for (const entry of Object.values(sourceProgress || {})) {
    const wait = jobSourceSiteWait(entry);
    if (!wait) continue;
    const site = wait.site || 'a job site';
    if (!sites.includes(site)) sites.push(site);
  }
  if (sites.length === 0) return null;
  return `Waiting for ${sites.join(', ')} — in use by another Coordinator`;
}

/**
 * While searching, the post-gather description reads still running, as one line
 * ("Reading full descriptions — LinkedIn 120 of 450"). Null when none runs.
 */
export function activityStatusText(sourceProgress) {
  const parts = [];
  for (const [sourceId, entry] of Object.entries(sourceProgress || {})) {
    if (!entry || ['done', 'error', 'skipped'].includes(entry.status)) continue;
    if (entry.activity !== 'description-enrichment') continue;
    if (jobSourceSiteWait(entry)) continue;
    const name = JOB_SOURCE_BY_ID[sourceId]?.name || sourceId;
    const done = entry.activityCompleted;
    const total = entry.activityTotal;
    parts.push(Number.isFinite(done) && Number.isFinite(total) && total > 0 ? `${name} ${done} of ${total}` : name);
  }
  return parts.length > 0 ? `Reading full descriptions — ${parts.join(', ')}` : null;
}

/**
 * While searching, once every announced source of this run has finished (done,
 * error or skipped), the remaining work is post-gather processing. Null when no
 * source is announced yet or any source is still unfinished.
 */
export function allSourcesFinishedText(sourceProgress) {
  const entries = Object.values(sourceProgress || {});
  if (entries.length === 0) return null;
  const finished = entries.every((entry) => entry && ['done', 'error', 'skipped'].includes(entry.status));
  return finished ? 'Processing the jobs found...' : null;
}

/**
 * The log line's name for whatever holds the Coordinator lane: its label, or
 * its kind and id. A Coordinator holder is in its preparation turn.
 */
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
