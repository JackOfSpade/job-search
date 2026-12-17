// Board preferences replace the Board's cards with the ones that pass them.
// Clearing the preferences used to rebuild the whole Board (grouping, official
// postings and pay asked again over every listing). Instead the Board keeps the
// cards and groups it showed before the preferences were first applied, and
// clearing puts those back as they were: same cards, groups, open groups and
// hand-placed positions. Cards the user deleted meanwhile stay deleted, a card
// still on the canvas keeps its current data (notes, marks, applications), and
// anything that cannot be put back exactly falls back to the full rebuild.
// The copy lives in this window's memory only: after a restart, clearing
// rebuilds as before.
import { boardDeletedJobKeys, dropDeletedFromBuild } from '../../../../../shared/src/utils/jobListingIdentity.js';
import { keepShownTaxonomy } from './carryBoardView.js';

/** What a restore puts back on the Board besides its cards (from the Board's data at the time). */
export const BOARD_PREFERENCE_BASELINE_FIELDS = Object.freeze([
  'moduleCount', 'scoreThreshold', 'sourceFilter', 'countryFilter', 'jobTaxonomy', 'mergeStats',
  'combineSignature', 'combineCardsSignature', 'combineSourceRuns', 'reserveJobCount', 'reserveSignature', 'reserveUnreadable',
  'researchRemovedLookups', 'salaryCareerSnapshotId', 'salaryMethodVersion',
]);

const baselines = new Map();
const slot = (canvasFilePath, hubId) => `${canvasFilePath || ''}\n${hubId}`;
const ownedBy = hubId => node => (node?.type === 'jobcard' || node?.type === 'jobgroup') && node.data?.hubId === hubId;

/**
 * The Board as it is now, before preferences are first applied, or null when
 * there is nothing worth keeping (no cards, or a Board that is not a finished,
 * current build).
 */
export function captureBoardPreferenceBaseline({ hubId, nodes, data, now = Date.now() }) {
  if (!data || data.hubState !== 'done' || data.stale || data.locked) return null;
  if (!Array.isArray(data.jobTaxonomy?.likelihoodBands) || !Array.isArray(data.jobTaxonomy?.salaryRanges)) return null;
  const owned = (Array.isArray(nodes) ? nodes : []).filter(ownedBy(hubId));
  if (!owned.some(node => node.type === 'jobcard')) return null;
  return {
    hubId,
    at: now,
    nodes: owned,
    data: Object.fromEntries(BOARD_PREFERENCE_BASELINE_FIELDS.filter(field => field in data).map(field => [field, data[field]])),
  };
}

export function rememberBoardPreferenceBaseline(canvasFilePath, hubId, baseline) {
  if (baseline) baselines.set(slot(canvasFilePath, hubId), baseline);
}
export function boardPreferenceBaseline(canvasFilePath, hubId) {
  return baselines.get(slot(canvasFilePath, hubId)) || null;
}
export function forgetBoardPreferenceBaseline(canvasFilePath, hubId) {
  baselines.delete(slot(canvasFilePath, hubId));
}

/**
 * How to put the kept Board back: the rows (card data, the live card's where it
 * is still on the canvas), the grouping they had, and the cards whose ids and
 * data the rebuilt tree reuses. Returns { fallback: reason } when it cannot be
 * done exactly, so the caller rebuilds the Board in full instead.
 */
export function planBoardPreferenceRestore({ baseline, liveNodes, hubId, deletedKeys, isProtected = () => false }) {
  if (!baseline || baseline.hubId !== hubId || !Array.isArray(baseline.nodes)) return { fallback: 'no-baseline' };
  const live = Array.isArray(liveNodes) ? liveNodes : [];
  const liveCards = live.filter(node => node?.type === 'jobcard' && node.data?.hubId === hubId);
  const liveById = new Map(liveCards.map(card => [card.id, card]));
  const savedCards = baseline.nodes.filter(node => node?.type === 'jobcard' && node.data?.hubId === hubId);
  if (savedCards.length === 0) return { fallback: 'no-cards' };
  const cards = savedCards.map(card => liveById.get(card.id) || card);
  const rows = cards.map(card => ({ ...card.data, reuseCardId: card.id }));
  const bucketTree = keepShownTaxonomy({ rows, liveNodes: baseline.nodes, hubId, savedTaxonomy: baseline.data?.jobTaxonomy });
  if (!bucketTree) return { fallback: 'grouping-unreadable' };
  const dropped = dropDeletedFromBuild(rows, bucketTree, boardDeletedJobKeys(deletedKeys, liveCards));
  if (!dropped.usable) return { fallback: 'deleted-cards' };
  // A card with an application (or one being written) that the kept Board does not hold: the full build keeps it.
  const keptIds = new Set(dropped.rows.map(row => row.reuseCardId));
  if (liveCards.some(card => !keptIds.has(card.id) && isProtected(card))) return { fallback: 'application-cards' };
  return { rows: dropped.rows, bucketTree: dropped.bucketTree, protectedCards: cards, deletedLeftOut: dropped.removed.length };
}
