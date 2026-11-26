/**
 * Which edges a Job Search Coordinator may have on the canvas. Pure: callers
 * pass the live nodes and edges and show the returned label themselves.
 *
 * Edges are undirected here (the canvas draws them loose), so every rule tests
 * both ends. Edges that touch no Coordinator are never judged, so a canvas with
 * no Coordinator behaves exactly as before.
 */

import { TRANSIENT_PROCESSING_HUB_STATES } from './persistenceTransientState.js';
import { JOB_COORDINATOR_TYPE, getMemberCoordinatorIds } from './jobCoordinatorTopology.js';

const UNFINISHED_HUB_STATES = new Set([...TRANSIENT_PROCESSING_HUB_STATES, 'sources-ready', 'paused']);

const nodeMap = (nodes) => (nodes instanceof Map ? nodes : new Map((Array.isArray(nodes) ? nodes : []).map(node => [node?.id, node])));

const hasContent = (value) => (Array.isArray(value) ? value.length > 0 : !!value);

/**
 * Whether a Job Search or Coordinator still has run work that a membership
 * change could strand: it is searching or paused on blocked sources, has jobs
 * waiting to be finished, or holds a resumable manual or finalization marker.
 */
export function hasUnfinishedJobRunWork(data) {
  if (!data || typeof data !== 'object') return false;
  return UNFINISHED_HUB_STATES.has(data.hubState)
    || hasContent(data.pendingJobs)
    || !!data.queuedModuleRun
    || !!data.providerPhaseAwaitingResume
    || !!data.manualAiResume?.runId
    || !!data.terminalFinalizationRecovery;
}

const refuse = (label) => ({ ok: false, label });

/**
 * Whether the edge `params` ({ source, target }) may be drawn. Returns
 * `{ ok: true }` or `{ ok: false, label }`.
 */
export function canConnectCoordinatorEdge(params, nodes, edges, { enabled = false } = {}) {
  const byId = nodeMap(nodes);
  const source = byId.get(params?.source);
  const target = byId.get(params?.target);
  if (!source || !target) return { ok: true };
  const isCoordinator = (node) => node.type === JOB_COORDINATOR_TYPE;
  if (!isCoordinator(source) && !isCoordinator(target)) return { ok: true };

  if (!enabled) return refuse('Job Search Coordinators are turned off');
  if (isCoordinator(source) && isCoordinator(target)) return refuse('A Coordinator can’t connect to another Coordinator');

  const coordinator = isCoordinator(source) ? source : target;
  const other = coordinator === source ? target : source;
  if (other.type === 'jobboardlink') return { ok: true };
  if (other.type !== 'jobhub') return refuse('A Coordinator connects to Job Searches and a Job Board');

  const joined = getMemberCoordinatorIds(other.id, byId, edges);
  if (joined.length > 0) {
    return refuse(joined.includes(coordinator.id)
      ? 'This Job Search is already connected to the Coordinator'
      : 'A Job Search can belong to only one Coordinator');
  }
  if (hasUnfinishedJobRunWork(other.data)) return refuse('Finish this Job Search’s run before connecting it to a Coordinator');
  if (hasUnfinishedJobRunWork(coordinator.data)) return refuse('Wait for the Coordinator’s run to finish before adding a Job Search');
  return { ok: true };
}

/**
 * Whether these edges may be removed. Only a member edge (Coordinator to Job
 * Search) of a Coordinator with an unfinished run is refused, because its run
 * is frozen over those members. Edges that go away because their own node is
 * being deleted (`deletedNodeIds`) are never judged here.
 */
export function canDetachCoordinatorEdges(removedEdges, nodes, { enabled = false, deletedNodeIds = [] } = {}) {
  if (!enabled) return { ok: true };
  const byId = nodeMap(nodes);
  const deleted = new Set(deletedNodeIds);
  for (const edge of Array.isArray(removedEdges) ? removedEdges : []) {
    if (deleted.has(edge?.source) || deleted.has(edge?.target)) continue;
    const source = byId.get(edge?.source);
    const target = byId.get(edge?.target);
    if (!source || !target) continue;
    const coordinator = source.type === JOB_COORDINATOR_TYPE ? source : target.type === JOB_COORDINATOR_TYPE ? target : null;
    if (!coordinator) continue;
    const other = coordinator === source ? target : source;
    if (other.type !== 'jobhub') continue;
    if (hasUnfinishedJobRunWork(coordinator.data)) return refuse('Wait for the Coordinator’s run to finish before disconnecting a Job Search');
  }
  return { ok: true };
}
