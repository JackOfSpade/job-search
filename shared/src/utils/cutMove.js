// Cut and paste: moves nodes between canvas levels and keeps their ids, so
// saved work, cards and the other app's connections still belong to them.
// Nothing leaves its level until the paste. Pure: no React.

import { getNodesBounds } from './constants.js';
import { collectAbsorptionClosure, partitionEdgesForMove } from './nestedCanvasAbsorption.js';
import { canDetachCoordinatorEdges } from './jobCoordinatorConnection.js';
import { hasActiveExternalRunState } from './undoNonRestorableState.js';

/** The level (nodes + edges) that holds `id`, searching nested canvases too. */
function findLevel(nodes, edges, id, skipGroupId = null) {
  if (!Array.isArray(nodes)) return null;
  if (nodes.some(node => node?.id === id)) return { nodes, edges: Array.isArray(edges) ? edges : [] };
  for (const node of nodes) {
    // The group the user is inside: its stored contents are an old copy.
    if (node?.id === skipGroupId) continue;
    const nested = node?.data?.canvasData;
    const found = nested && findLevel(nested.nodes, nested.edges, id);
    if (found) return found;
  }
  return null;
}

/**
 * What pasting the cut nodes onto the active level (centred on `center`) would
 * do: `{ ok: false, reason, gone }` (gone: no later paste can succeed), or the moved nodes with their new positions, the
 * edges that travel and how many are cut.
 */
export function planCutMove({ ids, nodes, edges, stack = [], center }) {
  const refuse = (reason, gone = false) => ({ ok: false, reason, gone });
  const wanted = new Set(ids);
  let source = null;
  for (const id of wanted) {
    source = findLevel(nodes, edges, id);
    for (let i = stack.length - 1; !source && i >= 0; i--) source = findLevel(stack[i].nodes, stack[i].edges, id, stack[i].nodeId);
    if (source) break;
  }
  const requested = source ? source.nodes.filter(node => wanted.has(node.id)) : [];
  if (requested.length === 0) return refuse('The cut items are no longer on this canvas.', true);
  if (stack.some(level => wanted.has(level.nodeId))) return refuse('A canvas cannot be pasted inside itself.');

  const closure = collectAbsorptionClosure(requested, source.nodes);
  if (closure.lockedBlockerId || closure.nodes.some(node => node.data?.locked)) {
    return refuse('Unlock the cut items and their cards first.');
  }
  const sameLevel = source.nodes === nodes;
  if (hasActiveExternalRunState(closure.nodes, { recursive: true })) return refuse('Finish or pause the run first.');

  const movedIds = new Set(closure.nodes.map(node => node.id));
  const visible = requested.filter(node => !node.hidden);
  const { minX, maxX, minY, maxY } = getNodesBounds(visible.length ? visible : requested);
  const dx = center.x - (minX + maxX) / 2;
  const dy = center.y - (minY + maxY) / 2;
  const moved = closure.nodes.map(node => ({
    ...node,
    position: { x: node.position.x + dx, y: node.position.y + dy },
    selected: wanted.has(node.id),
  }));
  const { internal, crossing } = partitionEdgesForMove(source.edges, movedIds);
  if (!sameLevel && crossing.length > 0) {
    const detach = canDetachCoordinatorEdges(crossing, source.nodes);
    if (!detach.ok) return refuse(detach.label);
  }
  return {
    ok: true, sameLevel, movedIds, moved,
    edges: sameLevel ? [] : internal,
    cutEdgeCount: sameLevel ? 0 : crossing.length,
  };
}
