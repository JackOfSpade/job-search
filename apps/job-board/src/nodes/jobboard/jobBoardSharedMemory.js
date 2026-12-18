// Pure helpers: cards of a deleted Job Search card stay on the Board, and the
// Board's deleted-listing keys are shared through the canvas-level list.

const cleanKeys = keys => (Array.isArray(keys) ? keys : []).filter(key => typeof key === 'string' && key);

export function unionKeys(...lists) {
  return [...new Set(lists.flatMap(cleanKeys))];
}

// Keys added to / removed from a Board's own list between two states.
export function diffKeys(previous, next) {
  const before = new Set(cleanKeys(previous));
  const after = new Set(cleanKeys(next));
  return {
    added: [...after].filter(key => !before.has(key)),
    removed: [...before].filter(key => !after.has(key)),
  };
}

// What to send to the shared list when the Board's own list changes.
// previous === undefined means first mount: publish existing keys, never remove.
export function planDeletionSync(previous, next, isFirst = false) {
  if (isFirst) return { add: unionKeys(next), remove: [] };
  const { added, removed } = diffKeys(previous, next);
  return { add: added, remove: removed };
}

// A member id may be `cardId#passKey`: the card is the part before '#'.
export function originIdsOfCard(card) {
  const data = card?.data || {};
  const ids = [];
  if (typeof data.originHubId === 'string' && data.originHubId) ids.push(data.originHubId);
  if (typeof data.originMemberId === 'string' && data.originMemberId) {
    const base = data.originMemberId.split('#')[0];
    if (base) ids.push(base);
  }
  return [...new Set(ids)];
}

// Only an origin that is truly gone counts. `liveNodes` must be the complete
// enumeration of nodes (null/undefined when it is unknown or the Board itself
// is not in it): then nothing is called deleted, as before.
export function isOrphanOriginCard(card, liveNodes, boardId) {
  if (!card || card.type !== 'jobcard' || !Array.isArray(liveNodes)) return false;
  if (!liveNodes.some(node => node?.id === boardId)) return false;
  const origins = originIdsOfCard(card);
  if (origins.length === 0) return false;
  const live = new Set(liveNodes.map(node => node?.id));
  return origins.every(origin => !live.has(origin));
}

export function orphanOriginCards(cards, liveNodes, boardId) {
  return (Array.isArray(cards) ? cards : []).filter(card => isOrphanOriginCard(card, liveNodes, boardId));
}

// Protected cards plus orphaned ones, each card once.
export function mergeKeptCards(protectedCards, orphanCards) {
  const seen = new Set();
  const out = [];
  for (const card of [...(protectedCards || []), ...(orphanCards || [])]) {
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    out.push(card);
  }
  return out;
}
