/**
 * Who belongs to which Job Search Coordinator, read from the canvas.
 * A member is a Job Search (`jobhub`) joined to a `jobcoordinator` by an edge,
 * in either direction (canvas edges are undirected here). Pure.
 */

export const JOB_COORDINATOR_TYPE = 'jobcoordinator';

const nodeMap = (nodes) => (nodes instanceof Map ? nodes : new Map((Array.isArray(nodes) ? nodes : []).map(node => [node?.id, node])));

function neighbourIds(id, edges) {
  const out = [];
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (edge?.source === id && typeof edge.target === 'string') out.push(edge.target);
    else if (edge?.target === id && typeof edge.source === 'string') out.push(edge.source);
  }
  return out;
}

/** The Coordinator's members in a stable order: edge order on the canvas, deduped. */
export function getCoordinatorMembers(coordinatorId, nodes, edges) {
  const byId = nodeMap(nodes);
  if (byId.get(coordinatorId)?.type !== JOB_COORDINATOR_TYPE) return [];
  const out = [];
  for (const id of neighbourIds(coordinatorId, edges)) {
    if (byId.get(id)?.type === 'jobhub' && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The Coordinators a Job Search is joined to (normally zero or one). */
export function getMemberCoordinatorIds(memberId, nodes, edges) {
  const byId = nodeMap(nodes);
  if (byId.get(memberId)?.type !== 'jobhub') return [];
  return [...new Set(neighbourIds(memberId, edges).filter(id => byId.get(id)?.type === JOB_COORDINATOR_TYPE))];
}

export function getMemberCoordinatorId(memberId, nodes, edges) {
  return getMemberCoordinatorIds(memberId, nodes, edges)[0] || null;
}
