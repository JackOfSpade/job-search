/**
 * Placement of a Coordinator's source cards: the same radial layout a Job
 * Search card uses, with the hub size a parameter because a Coordinator card is
 * not the 260 x 140 Job Search hub.
 */
import { radialRadius } from '../../../../../shared/src/utils/layoutGeometry.js';
import { pickEdgeHandles, structuralEdge } from '../../../../../shared/src/nodes/_shared/edgeHelpers.js';

export const COORDINATOR_CARD_SIZE = Object.freeze({ width: 330, height: 200 });
const CARD_W = 140;
const CARD_H = 50;

/** New card nodes and the structural edges joining them to the owner. */
export function buildSourceCardElements({
  hubId, hubPosition, hubSize = COORDINATOR_CARD_SIZE, existingCount = 0, items, edgeColor, stamp = Date.now(),
}) {
  const position = hubPosition || { x: 0, y: 0 };
  const cx = position.x + hubSize.width / 2;
  const cy = position.y + hubSize.height / 2;
  const total = existingCount + items.length;
  const radius = radialRadius({ count: total, cardW: CARD_W, cardH: CARD_H, hubW: hubSize.width, hubH: hubSize.height });
  const nodes = items.map(({ source, persistedProgress }, index) => {
    // The first card sits at the top and the rest follow clockwise.
    const angle = ((existingCount + index) / total) * 2 * Math.PI - Math.PI / 2;
    return {
      id: `js-${hubId}-${source.id}-${stamp}`,
      type: 'jobsourcecard',
      position: { x: cx + Math.cos(angle) * radius - CARD_W / 2, y: cy + Math.sin(angle) * radius - CARD_H / 2 },
      data: {
        sourceId: source.id,
        name: source.name,
        letter: source.letter,
        color: source.color,
        domain: source.domain,
        hubId,
        ...(persistedProgress ? { persistedProgress } : {}),
      },
    };
  });
  const edges = nodes.map(node => ({
    id: `edge-${hubId}-${node.id}`,
    source: hubId,
    target: node.id,
    ...pickEdgeHandles({ x: node.position.x + CARD_W / 2, y: node.position.y + CARD_H / 2 }, { x: cx, y: cy }),
    ...structuralEdge(edgeColor),
  }));
  return { nodes, edges, total };
}
