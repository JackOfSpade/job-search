/**
 * Match tabs: which Job Search Coordinator member briefs a Job Board card passed.
 *
 * Each Coordinator member (a `jobhub` joined to a `jobcoordinator`) keeps a
 * colour in `data.ribbonColor`, a key of MATCH_TAB_PALETTE. A member gets the
 * first colour its Coordinator is not using when it joins (and once, on load,
 * through migration v15), and keeps it when disconnected and reconnected. The
 * Job Search app publishes each Coordinator's member colours (and labels) in
 * the shared registry (jobCoordinatorRegistry.js); the Job Board copies them
 * onto its node (`data.matchTabMembers`), and each card shows one tab per
 * matched member found there. Pure.
 */
import { JOB_COORDINATOR_TYPE, getCoordinatorMembers, getMemberCoordinatorIds } from './jobCoordinatorTopology.js';

/**
 * Okabe–Ito colour-blind-safe colours (black swapped for a dark grey), in the
 * order new members take them.
 */
export const MATCH_TAB_PALETTE = Object.freeze([
  Object.freeze({ key: 'orange', hex: '#E69F00', label: 'Orange' }),
  Object.freeze({ key: 'sky-blue', hex: '#56B4E9', label: 'Sky blue' }),
  Object.freeze({ key: 'bluish-green', hex: '#009E73', label: 'Bluish green' }),
  Object.freeze({ key: 'yellow', hex: '#F0E442', label: 'Yellow' }),
  Object.freeze({ key: 'blue', hex: '#0072B2', label: 'Blue' }),
  Object.freeze({ key: 'vermillion', hex: '#D55E00', label: 'Vermillion' }),
  Object.freeze({ key: 'reddish-purple', hex: '#CC79A7', label: 'Reddish purple' }),
  Object.freeze({ key: 'dark-grey', hex: '#4D4D4D', label: 'Dark grey' }),
]);

/** Tabs a card shows before the rest go into one "+N" tab. */
export const MATCH_TAB_LIMIT = 5;
const MAX_LABEL_LENGTH = 120;

const BY_KEY = new Map(MATCH_TAB_PALETTE.map(entry => [entry.key, entry]));
const BY_HEX = new Map(MATCH_TAB_PALETTE.map(entry => [entry.hex.toLowerCase(), entry]));

/** The palette entry of a colour key, or null for anything else. */
export function matchTabColor(key) {
  return typeof key === 'string' ? BY_KEY.get(key) || null : null;
}

/** The palette entry of a hex value (as the context menu's swatches give it), or null. */
export function matchTabColorByHex(hex) {
  return typeof hex === 'string' ? BY_HEX.get(hex.toLowerCase()) || null : null;
}

/**
 * The first palette colour not in `used`. With all eight taken, the least-used
 * one, earliest in the palette on a tie, so a ninth member still gets a colour.
 */
export function firstFreeMatchTabColor(used) {
  const counts = new Map(MATCH_TAB_PALETTE.map(entry => [entry.key, 0]));
  for (const key of used || []) if (counts.has(key)) counts.set(key, counts.get(key) + 1);
  let best = MATCH_TAB_PALETTE[0].key;
  for (const { key } of MATCH_TAB_PALETTE) if (counts.get(key) < counts.get(best)) best = key;
  return best;
}

/**
 * Give every Coordinator member without a palette colour the first colour its
 * Coordinator is not using, in member (edge) order. A member that already has
 * one keeps it. Returns the same array when nothing changed.
 */
export function assignCoordinatorRibbonColors(nodes, edges) {
  if (!Array.isArray(nodes) || !nodes.some(node => node?.type === JOB_COORDINATOR_TYPE)) return nodes;
  const byId = new Map(nodes.map(node => [node?.id, node]));
  const assigned = new Map();
  for (const coordinator of nodes) {
    if (coordinator?.type !== JOB_COORDINATOR_TYPE) continue;
    const members = getCoordinatorMembers(coordinator.id, byId, edges);
    const colorOf = memberId => assigned.get(memberId) || (matchTabColor(byId.get(memberId)?.data?.ribbonColor) ? byId.get(memberId).data.ribbonColor : null);
    const used = members.map(colorOf).filter(Boolean);
    for (const memberId of members) {
      if (colorOf(memberId)) continue;
      const key = firstFreeMatchTabColor(used);
      assigned.set(memberId, key);
      used.push(key);
    }
  }
  if (assigned.size === 0) return nodes;
  return nodes.map(node => (assigned.has(node?.id) ? { ...node, data: { ...(node.data || {}), ribbonColor: assigned.get(node.id) } } : node));
}

/** Migration v15: existing Coordinator members get a colour once, on load (needs the level's edges). */
export function migrateCoordinatorRibbonColors(nodes, edges = []) {
  return assignCoordinatorRibbonColors(nodes, edges);
}

/** The colour keys the other members of a member's Coordinator(s) use. */
export function coordinatorUsedRibbonColors(memberId, nodes, edges) {
  const byId = new Map((Array.isArray(nodes) ? nodes : []).map(node => [node?.id, node]));
  const used = new Set();
  for (const coordinatorId of getMemberCoordinatorIds(memberId, byId, edges)) {
    for (const otherId of getCoordinatorMembers(coordinatorId, byId, edges)) {
      const key = byId.get(otherId)?.data?.ribbonColor;
      if (otherId !== memberId && matchTabColor(key)) used.add(key);
    }
  }
  return used;
}

/**
 * The context-menu swatches for a Job Search in a Coordinator (null for any
 * other node): the palette, with colours other members of its Coordinator use
 * marked, and its own colour selected.
 */
export function matchTabMenuSwatches(nodeId, nodes, edges) {
  const byId = new Map((Array.isArray(nodes) ? nodes : []).map(node => [node?.id, node]));
  if (getMemberCoordinatorIds(nodeId, byId, edges).length === 0) return null;
  const used = coordinatorUsedRibbonColors(nodeId, nodes, edges);
  const current = matchTabColor(byId.get(nodeId)?.data?.ribbonColor);
  return {
    swatches: MATCH_TAB_PALETTE.map(color => ({
      value: color.hex,
      label: used.has(color.key) ? `${color.label} (used in this Coordinator)` : color.label,
      used: used.has(color.key),
    })),
    selected: current?.hex ?? null,
  };
}

/**
 * The nodes after a Job Search's colour is changed to the palette colour of
 * `hex`: only that node changes. Same array for anything not in the palette.
 */
export function recolorMatchTabNode(nodes, nodeId, hex) {
  const color = matchTabColorByHex(hex);
  if (!color || !Array.isArray(nodes)) return nodes;
  return nodes.map(node => (node?.id === nodeId && node.type === 'jobhub' ? { ...node, data: { ...(node.data || {}), ribbonColor: color.key } } : node));
}

/**
 * The registry form of a Coordinator's member tabs: { [memberId]: { color, label } },
 * only for members with a palette colour.
 */
export function normalizeMatchTabMembers(value, memberIds = null) {
  const allowed = Array.isArray(memberIds) ? new Set(memberIds) : null;
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [memberId, entry] of Object.entries(value)) {
    if (!memberId || (allowed && !allowed.has(memberId))) continue;
    const color = typeof entry === 'string' ? entry : entry?.color;
    if (!matchTabColor(color)) continue;
    const label = typeof entry?.label === 'string' ? entry.label.slice(0, MAX_LABEL_LENGTH) : '';
    out[memberId] = { color, label };
  }
  return out;
}

/**
 * Every Coordinator member's tab, over the whole registry: a member that left
 * its Coordinator is no longer in its list, so its tabs disappear.
 */
export function matchTabMembersFromRegistry(registry) {
  const out = {};
  for (const entry of Object.values(registry?.coordinators || {})) {
    const tabs = normalizeMatchTabMembers(entry?.tabs, entry?.members);
    for (const memberId of Array.isArray(entry?.members) ? entry.members : []) if (tabs[memberId]) out[memberId] = tabs[memberId];
  }
  return out;
}

/**
 * The tabs a card shows: one per matched member with a published colour, in
 * the card's order, at most MATCH_TAB_LIMIT; the rest are `overflow`, shown as
 * one "+N" tab whose hover lists every matched member (`all`).
 */
export function cardMatchTabs(matchedMembers, tabMembers, limit = MATCH_TAB_LIMIT) {
  const all = [];
  const seen = new Set();
  for (const memberId of Array.isArray(matchedMembers) ? matchedMembers : []) {
    const tab = tabMembers?.[memberId];
    const color = matchTabColor(tab?.color);
    if (!color || seen.has(memberId)) continue;
    seen.add(memberId);
    all.push({ memberId, color: color.key, hex: color.hex, label: tab.label || '' });
  }
  return { shown: all.slice(0, limit), overflow: all.slice(limit), all };
}
