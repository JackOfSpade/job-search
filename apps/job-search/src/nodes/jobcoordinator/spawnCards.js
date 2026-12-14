/**
 * Placement of a Coordinator's source cards: the same radial layout a Job
 * Search card uses, with the hub size a parameter because a Coordinator card is
 * not the 260 x 140 Job Search hub. New cards never overlap an existing card,
 * the hub, or each other (bounded, deterministic search).
 */
import { radialRadius } from '../../../../../shared/src/utils/layoutGeometry.js';
import { pickEdgeHandles, structuralEdge } from '../../../../../shared/src/nodes/_shared/edgeHelpers.js';

export const COORDINATOR_CARD_SIZE = Object.freeze({ width: 330, height: 200 });
export const SOURCE_CARD_NOMINAL_SIZE = Object.freeze({ width: 140, height: 150 });
const CARD_W = SOURCE_CARD_NOMINAL_SIZE.width;
const CARD_H = SOURCE_CARD_NOMINAL_SIZE.height;
const GAP = 12;
const RING_STEPS = 8;
const RING_GROWTH = 0.2;
const EXTRA_ANGLES = 36;

function overlaps(a, b) {
  return a.x < b.x + b.width + GAP && b.x < a.x + a.width + GAP
    && a.y < b.y + b.height + GAP && b.y < a.y + a.height + GAP;
}

/** New card nodes and the structural edges joining them to the owner. */
export function buildSourceCardElements({
  hubId, hubPosition, hubSize = COORDINATOR_CARD_SIZE, existingCount = 0, existingRects = [], items, edgeColor, stamp = Date.now(),
}) {
  const position = hubPosition || { x: 0, y: 0 };
  const cx = position.x + hubSize.width / 2;
  const cy = position.y + hubSize.height / 2;
  const existing = (existingRects || []).filter(rect => rect && Number.isFinite(rect.x) && Number.isFinite(rect.y))
    .map(rect => ({
      x: rect.x,
      y: rect.y,
      width: Number.isFinite(rect.width) && rect.width > 0 ? rect.width : CARD_W,
      height: Number.isFinite(rect.height) && rect.height > 0 ? rect.height : CARD_H,
    }));
  const baseCount = Math.max(existingCount, existing.length);
  const total = baseCount + items.length;
  const radius = radialRadius({ count: total, cardW: CARD_W, cardH: CARD_H, hubW: hubSize.width, hubH: hubSize.height });
  const occupied = [{ x: position.x, y: position.y, width: hubSize.width, height: hubSize.height }, ...existing];
  const rectAt = (angle, r) => ({
    x: cx + Math.cos(angle) * r - CARD_W / 2,
    y: cy + Math.sin(angle) * r - CARD_H / 2,
    width: CARD_W,
    height: CARD_H,
  });
  const slotAngle = (slot, count) => (slot / count) * 2 * Math.PI - Math.PI / 2;

  const nodes = items.map(({ source, persistedProgress }, index) => {
    // The first card sits at the top and the rest follow clockwise.
    const preferred = baseCount + index;
    let chosen = null;
    for (let step = 0; step < RING_STEPS && !chosen; step += 1) {
      const r = Math.round(radius * (1 + RING_GROWTH * step));
      const angles = [];
      for (let k = 0; k < total; k += 1) angles.push(slotAngle(preferred + k, total));
      for (let k = 0; k < EXTRA_ANGLES; k += 1) angles.push(slotAngle(k, EXTRA_ANGLES));
      for (const angle of angles) {
        const rect = rectAt(angle, r);
        if (!occupied.some(other => overlaps(rect, other))) { chosen = rect; break; }
      }
    }
    // Bounded fallback: far outside the largest ring, still clear of everything.
    if (!chosen) chosen = rectAt(slotAngle(preferred, total), Math.round(radius * (1 + RING_GROWTH * RING_STEPS)) + preferred * (CARD_H + GAP));
    occupied.push(chosen);
    return {
      id: `js-${hubId}-${source.id}-${stamp}`,
      type: 'jobsourcecard',
      position: { x: chosen.x, y: chosen.y },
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
