// A Job Board rebuilds its cards on its own whenever listings arrive. The
// person may be reading, typing or sorting at that moment, so a rebuild keeps
// what they set: which groups are open, the filters, hand-placed cards, and
// the cards themselves (notes, marks and queued work live on the card).
import { jobTitleCompanyUrlKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { isJobCardVisible } from '../../../../../shared/src/utils/jobCardFilters.js';
import { JOB_CARD_USER_POSITION_KEY, JOB_TREE_LAYOUT_RESTORE_KEY, ROLE_VISIBLE_DEFAULT, computeJobTreeView, normalizeJobGroupVisibleCount } from '../../../../../shared/src/nodes/jobsearch/buildJobTree.js';

const nonempty = value => typeof value === 'string' && value.length > 0;

/**
 * Point each rebuilt row at the live card already showing that listing, so the
 * card is kept instead of deleted and made again. A row that already names a
 * live card keeps it. Only an unambiguous match is used: one row and one card
 * per key.
 */
export function reuseLiveBoardCards(rows, liveCards) {
  const list = Array.isArray(rows) ? rows : [];
  const liveIds = new Set(liveCards.map(card => card.id));
  const taken = new Set(list.map(row => row?.reuseCardId).filter(id => liveIds.has(id)));
  const result = list.slice();
  const open = index => !liveIds.has(result[index]?.reuseCardId);
  const match = (keyOf) => {
    const cards = new Map();
    for (const card of liveCards) {
      if (taken.has(card.id)) continue;
      const key = keyOf(card.data || {});
      if (key) cards.set(key, cards.has(key) ? null : card);
    }
    const indexes = new Map();
    result.forEach((row, index) => {
      if (!row || !open(index)) return;
      const key = keyOf(row);
      if (key) indexes.set(key, indexes.has(key) ? null : index);
    });
    for (const [key, index] of indexes) {
      const card = cards.get(key);
      if (index == null || !card) continue;
      result[index] = { ...result[index], reuseCardId: card.id };
      taken.add(card.id);
    }
  };
  match(data => (nonempty(data.listingStreamKey) ? data.listingStreamKey : null));
  // Cards built before the listing key was kept on them.
  match(data => (nonempty(data.title) && (nonempty(data.url) || nonempty(data.googleCardUrl)) ? jobTitleCompanyUrlKey(data) : null));
  return result;
}

// The fixed reasons a rebuild left out a card that was on screen, in the order they are tried.
export const DROPPED_CARD_REASONS = Object.freeze(['deleted', 'belowThreshold', 'filtered', 'researchRemoved', 'merged', 'notInRecord']);

// A listing's two identities, as reuseLiveBoardCards matches them. A bare string is a listing key.
function identitiesOf(entry) {
  if (typeof entry === 'string') return entry ? [`k:${entry}`] : [];
  const data = entry || {};
  const ids = [];
  if (nonempty(data.listingStreamKey)) ids.push(`k:${data.listingStreamKey}`);
  if (nonempty(data.title) && (nonempty(data.url) || nonempty(data.googleCardUrl))) ids.push(`t:${jobTitleCompanyUrlKey(data)}`);
  return ids;
}
function identitySet(entries) {
  const set = new Set();
  for (const entry of entries || []) for (const id of identitiesOf(entry)) set.add(id);
  return set;
}

/**
 * Why a rebuild left out each card that was on screen, from the rows the
 * Combine already read (rows, or listing keys as strings). One reason per
 * card, the first that fits:
 * - deleted: the person deleted its listing (on this Board or while the build ran).
 * - belowThreshold: the Board's record now keeps it below 70 (re-scored).
 * - filtered: read by this Combine but ruled out by preferences.
 * - researchRemoved: Board research removed it.
 * - merged: passed every check but was folded into another card (dedup or locations).
 * - notInRecord: this Combine read no row for it (withdrawn, ruled out or
 *   expired in the app's record: the window is not told which).
 * Returns { dropped, counts } with a count for every reason.
 */
export function droppedShownCardReasons(droppedCards, {
  deleted = [], belowThreshold = [], read = [], passed = [], researchIn = [], researchOut = [],
} = {}) {
  const sets = {
    deleted: identitySet(deleted), belowThreshold: identitySet(belowThreshold), read: identitySet(read),
    passed: identitySet(passed), researchIn: identitySet(researchIn), researchOut: identitySet(researchOut),
  };
  const any = (ids, set) => ids.some(id => set.has(id));
  const reasonOf = (ids) => {
    if (any(ids, sets.deleted)) return 'deleted';
    if (any(ids, sets.belowThreshold)) return 'belowThreshold';
    if (any(ids, sets.read) && !any(ids, sets.passed)) return 'filtered';
    if (any(ids, sets.researchIn) && !any(ids, sets.researchOut)) return 'researchRemoved';
    if (any(ids, sets.passed)) return 'merged';
    return 'notInRecord';
  };
  const counts = Object.fromEntries(DROPPED_CARD_REASONS.map(reason => [reason, 0]));
  const cards = Array.isArray(droppedCards) ? droppedCards : [];
  for (const card of cards) counts[reasonOf(identitiesOf(card?.data || {}))] += 1;
  return { dropped: cards.length, counts };
}

/**
 * Split rows (with `reuseCardId` set by reuseLiveBoardCards) into the ones a
 * live card already shows and new ones held in reserve. Order is kept;
 * shownIndexes are the shown rows' positions in `rows`.
 */
export function splitBoardReserve(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const shownRows = [];
  const reserveRows = [];
  const shownIndexes = [];
  list.forEach((row, index) => {
    if (nonempty(row?.reuseCardId)) { shownRows.push(row); shownIndexes.push(index); } else reserveRows.push(row);
  });
  return { shownRows, reserveRows, shownIndexes };
}

/**
 * The role group each row's card sits in now, parallel to `rows` (which carry
 * `reuseCardId` from reuseLiveBoardCards); null for a row with no card yet.
 * Bands and ranges are the ones saved at the last commit. Returns null when
 * the shown grouping cannot be read: no saved bands or ranges, a card that is
 * not in exactly one named role group, or two rows naming one card.
 */
function shownRoles({ rows, liveNodes, hubId, savedTaxonomy }) {
  const list = Array.isArray(rows) ? rows : [];
  const nodes = Array.isArray(liveNodes) ? liveNodes : [];
  if (list.length === 0) return null;
  const bands = savedTaxonomy?.likelihoodBands;
  const ranges = savedTaxonomy?.salaryRanges;
  if (!Array.isArray(bands) || bands.length === 0 || !Array.isArray(ranges) || ranges.length === 0) return null;
  const liveCards = new Map(nodes.filter(n => n?.type === 'jobcard' && n.data?.hubId === hubId).map(n => [n.id, n]));
  const rolesOfCard = new Map();
  for (const node of nodes) {
    if (node?.type !== 'jobgroup' || node.data?.hubId !== hubId || node.data?.kind !== 'role') continue;
    for (const childId of new Set(node.data.childIds || [])) {
      if (!rolesOfCard.has(childId)) rolesOfCard.set(childId, []);
      rolesOfCard.get(childId).push(node);
    }
  }
  const seen = new Set();
  const keptRoles = [];
  const cards = [];
  for (const row of list) {
    const cardId = row?.reuseCardId;
    if (!nonempty(cardId)) { keptRoles.push(null); cards.push(null); continue; }
    if (!liveCards.has(cardId) || seen.has(cardId)) return null;
    seen.add(cardId);
    const holders = rolesOfCard.get(cardId);
    const name = holders?.length === 1 ? holders[0].data.label : null;
    if (!nonempty(name) || !name.trim()) return null;
    keptRoles.push(name);
    cards.push(liveCards.get(cardId));
  }
  return { bands, ranges, keptRoles, cards };
}

const rolesOf = (names) => {
  const roles = new Map();
  names.forEach((name, index) => {
    if (!roles.has(name)) roles.set(name, []);
    roles.get(name).push(index);
  });
  return [...roles].map(([name, jobIndices]) => ({ name, jobIndices }));
};

/**
 * The grouping already on screen, for a rebuild that adds no card. Each row
 * (with `reuseCardId` set by reuseLiveBoardCards) joins the role group that
 * holds its card now; bands and ranges are the ones saved at the last commit.
 * Returns null when a card would appear or the shown grouping cannot be read.
 */
export function keepShownTaxonomy({ rows, liveNodes, hubId, savedTaxonomy }) {
  const shown = shownRoles({ rows, liveNodes, hubId, savedTaxonomy });
  if (!shown || shown.keptRoles.includes(null)) return null;
  return { likelihoodBands: shown.bands, salaryRanges: shown.ranges, roles: rolesOf(shown.keptRoles) };
}

// How a role label reads once the taxonomy handler has cleaned it.
const cleanRoleName = name => String(name || '').trim().replace(/\s+/g, ' ').slice(0, 120);

/**
 * What it takes to add new cards to the grouping on screen without planning it
 * again: `keptRoles` (each row's shown role, null for a new row) and
 * `roleNames`, the role groups a new card may join. Only a group that still
 * holds a card the Board can show is offered (`isShowable(cardData)`), so a
 * group the person emptied is never filled again or used as a model.
 * Returns null when there is no new row or the shown grouping cannot be read.
 */
export function shownGroupingForInsert({ rows, liveNodes, hubId, savedTaxonomy, isShowable = () => true }) {
  const shown = shownRoles({ rows, liveNodes, hubId, savedTaxonomy });
  if (!shown || !shown.keptRoles.includes(null)) return null;
  const roleNames = [];
  shown.keptRoles.forEach((name, index) => {
    if (name === null || roleNames.includes(name) || !isShowable(shown.cards[index].data || {})) return;
    roleNames.push(name);
  });
  return { keptRoles: shown.keptRoles, roleNames, likelihoodBands: shown.bands, salaryRanges: shown.ranges };
}

/**
 * The taxonomy for a rebuild that added new cards to the shown grouping:
 * `roles` is what the taxonomy handler answered for shownGroupingForInsert's
 * request. Bands and ranges stay the saved ones. Returns null unless every
 * shown row is still in its own group and every row has exactly one group, so
 * a wrong answer can never regroup a card that is on screen.
 */
export function insertedTaxonomy(shown, roles) {
  const count = shown?.keptRoles?.length || 0;
  const roleOfRow = Array(count).fill(null);
  for (const role of Array.isArray(roles) ? roles : []) {
    const name = cleanRoleName(role?.name);
    if (!name || !Array.isArray(role?.jobIndices)) return null;
    for (const index of role.jobIndices) {
      if (!Number.isInteger(index) || index < 0 || index >= count || roleOfRow[index] !== null) return null;
      roleOfRow[index] = name;
    }
  }
  for (let index = 0; index < count; index += 1) {
    if (roleOfRow[index] === null) return null;
    const kept = shown.keptRoles[index];
    if (kept === null) continue;
    if (roleOfRow[index] !== cleanRoleName(kept)) return null;
    // The shown label is kept letter for letter.
    roleOfRow[index] = kept;
  }
  return { likelihoodBands: shown.likelihoodBands, salaryRanges: shown.salaryRanges, roles: rolesOf(roleOfRow) };
}

/**
 * What an automatic rebuild (one a listing stream starts) may do with the
 * grouping already on screen. With a card in view it keeps the shown grouping:
 * no card regroups, and listings with no card yet are added to it (a shown
 * group, or a new one when none fits) instead of the whole Board being planned
 * again. A Combine the person pressed, and a Board with no card in view, plan
 * a new grouping. Returns { keepShown }.
 */
export function automaticRebuildGrouping({ fromListingStream = false, liveCardCount = 0 } = {}) {
  return { keepShown: fromListingStream === true && Number.isFinite(liveCardCount) && liveCardCount > 0 };
}

// Each pair is one result: a changed half carries both, an unchanged pair leaves the build's own.
const LOOKUP_PAIRS = [['officialPosting', 'postedBy'], ['listingLiveness', 'boardClosed']];

/**
 * Generate stays usable during a build and checks its own posting. What it wrote
 * on a card is newer than this build's row, so the card keeps it.
 */
export function carryLookupsMadeDuringBuild(rows, cardsAtStart, liveCards) {
  const before = new Map(cardsAtStart.map(card => [card.id, card.data || {}]));
  const live = new Map(liveCards.map(card => [card.id, card.data || {}]));
  return rows.map((row) => {
    const start = before.get(row?.reuseCardId);
    const now = live.get(row?.reuseCardId);
    if (!start || !now) return row;
    const changed = LOOKUP_PAIRS.filter(pair => pair.some(field => JSON.stringify(start[field]) !== JSON.stringify(now[field]))).flat();
    return changed.length ? { ...row, ...Object.fromEntries(changed.map(field => [field, now[field]])) } : row;
  });
}

function groupsOf(nodes, hubId) {
  const groups = new Map(nodes.filter(n => n?.type === 'jobgroup' && n.data?.hubId === hubId).map(n => [n.id, n]));
  const parent = new Map();
  for (const group of groups.values()) for (const childId of group.data.childIds || []) parent.set(childId, group.id);
  const cards = new Map([...groups.keys()].map(id => [id, new Set()]));
  for (const [childId, parentId] of parent) {
    if (groups.has(childId)) continue;
    const walked = new Set();
    for (let id = parentId; id && !walked.has(id); id = parent.get(id)) { walked.add(id); cards.get(id)?.add(childId); }
  }
  const path = (id) => {
    const labels = [];
    const walked = new Set();
    for (let at = id; at && groups.has(at) && !walked.has(at); at = parent.get(at)) { walked.add(at); labels.unshift(`${groups.get(at).data.kind}:${groups.get(at).data.label}`); }
    return labels.join('\n');
  };
  return { groups, parent, cards, path };
}

/**
 * The new group that continues each old one: the same kind of group holding
 * most of its cards, or, when that is a tie or none of its cards remain, the
 * one with the same labels. Labels alone are not enough because each rebuild
 * may word roles and draw salary ranges differently.
 */
function matchGroups(before, after) {
  const result = new Map();
  for (const [oldId, old] of before.groups) {
    const oldCards = before.cards.get(oldId);
    let best = null;
    for (const [newId, group] of after.groups) {
      if (group.data.kind !== old.data.kind) continue;
      let shared = 0;
      for (const cardId of after.cards.get(newId)) if (oldCards.has(cardId)) shared += 1;
      const sameLabels = before.path(oldId) === after.path(newId);
      if (shared === 0 && !sameLabels) continue;
      if (!best || shared > best.shared || (shared === best.shared && sameLabels)) best = { newId, shared, sameLabels };
    }
    if (best) result.set(oldId, best.newId);
  }
  return result;
}

/** Filters after a rebuild: the person's own, unless the new results no longer have what they select. */
export function carryBoardFilters(boardData, { scoreRangeMin, scoreRangeMax, finalSourceCounts, finalCountryCounts }) {
  const threshold = Number(boardData?.scoreThreshold);
  const priorMin = Number(boardData?.scoreRangeMin ?? 0);
  // A slider left at its lowest end means "show all", so it follows the new lowest score.
  const chosen = boardData?.scoreThreshold != null && Number.isFinite(threshold) && threshold > priorMin;
  return {
    scoreThreshold: chosen ? Math.min(Math.max(threshold, scoreRangeMin), scoreRangeMax) : scoreRangeMin,
    sourceFilter: boardData?.sourceFilter && finalSourceCounts?.[boardData.sourceFilter] ? boardData.sourceFilter : null,
    // Present only while kept: a dropped country filter leaves the key out.
    ...(boardData?.countryFilter && finalCountryCounts?.[boardData.countryFilter] > 0 ? { countryFilter: boardData.countryFilter } : {}),
    showReviewCards: boardData?.showReviewCards,
  };
}

/**
 * Give a freshly built (fully collapsed) tree the view the person had. Pure:
 * returns the new nodes with expand state, visibility and positions set.
 */
export function carryBoardTreeView({ liveNodes, newNodes, hubId, hubPosition, filter }) {
  const before = groupsOf(liveNodes, hubId);
  const liveById = new Map(liveNodes.map(n => [n.id, n]));
  let nodes = newNodes;
  if (before.groups.size > 0) {
    const after = groupsOf(newNodes, hubId);
    const continuedBy = matchGroups(before, after);
    const opened = new Set();
    const pages = new Map();
    const positions = new Map();
    const placedByHand = new Set();
    const openPath = (id) => { for (let at = id; at && !opened.has(at); at = after.parent.get(at)) opened.add(at); };
    const reachable = id => { for (let at = before.parent.get(id); at; at = before.parent.get(at)) if (!before.groups.get(at)?.data.expanded) return false; return true; };
    for (const [oldId, newId] of continuedBy) {
      const old = before.groups.get(oldId);
      if (old.position && !positions.has(newId)) positions.set(newId, old.position);
      if (old.data?.[JOB_CARD_USER_POSITION_KEY] === true) placedByHand.add(newId);
      if (!old.data.expanded || !reachable(oldId)) continue;
      openPath(newId);
      if (old.data.kind === 'role') pages.set(newId, Math.max(pages.get(newId) || ROLE_VISIBLE_DEFAULT, normalizeJobGroupVisibleCount(old.data.visibleCount)));
    }
    // A card that is new to the Board sorts in by score. An open role group shows
    // one more card for each one the filters let through, so none of the cards in
    // view is pushed out of it (a new card the filters hide takes no place).
    const newById = new Map(newNodes.map(node => [node.id, node]));
    for (const [groupId, page] of pages) {
      let added = 0;
      for (const cardId of after.cards.get(groupId)) if (!liveById.has(cardId) && isJobCardVisible(newById.get(cardId)?.data || {}, filter || {})) added += 1;
      if (added > 0) pages.set(groupId, page + added);
    }
    const arranged = liveNodes.some(n => n.data?.hubId === hubId && n.data?.[JOB_TREE_LAYOUT_RESTORE_KEY] === 'user-arranged');
    nodes = newNodes.map((node) => {
      if (node.type !== 'jobgroup') return node;
      return { ...node, data: { ...node.data,
        expanded: opened.has(node.id),
        ...(pages.has(node.id) ? { visibleCount: pages.get(node.id) } : {}),
        ...(placedByHand.has(node.id) ? { [JOB_CARD_USER_POSITION_KEY]: true } : {}),
        ...(arranged ? { [JOB_TREE_LAYOUT_RESTORE_KEY]: 'user-arranged' } : {}) } };
    });
    nodes = layout(nodes);
    // A group the person dragged keeps its place across the rebuild too.
    nodes = nodes.map(node => (placedByHand.has(node.id) && positions.has(node.id) ? { ...node, position: positions.get(node.id) } : node));
    // A card that is new to the Board needs a place in its column. The layout
    // already leaves every card and group the person dragged where it is and
    // only slides the rest, so it is kept; freezing the rest too would put the
    // new card on top of one of them.
    const addsCards = newNodes.some(node => node.type === 'jobcard' && !liveById.has(node.id));
    if (arranged && !addsCards) {
      // A hand-arranged tree stays where the person put it.
      nodes = nodes.map((node) => {
        const position = node.type === 'jobcard' ? liveById.get(node.id)?.position : positions.get(node.id);
        return position ? { ...node, position } : node;
      });
    }
    return nodes;
  }
  return layout(nodes);

  function layout(list) {
    // Kept cards do not mount again, so their real heights are used for spacing.
    const measured = list.map(n => (liveById.get(n.id)?.measured ? { ...n, measured: liveById.get(n.id).measured } : n));
    const viewed = computeJobTreeView([{ id: hubId, type: 'jobboard', position: hubPosition, data: {} }, ...measured], hubId, filter, undefined, true);
    const byId = new Map(viewed.map(n => [n.id, n]));
    return list.map(n => ({ ...n, hidden: byId.get(n.id).hidden, position: byId.get(n.id).position }));
  }
}
