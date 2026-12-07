import assert from 'node:assert/strict';
import { JOB_CARD_USER_POSITION_KEY, buildJobTreeNodes, computeJobTreeView, markJobGroupsUserPositioned } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { automaticRebuildGrouping, carryBoardFilters, carryBoardTreeView, keepShownTaxonomy, reuseLiveBoardCards, splitBoardReserve } from '../../apps/job-board/src/nodes/jobboard/carryBoardView.js';
import { validateJobBoardTaxonomy } from '../../shared/src/utils/jobBoardAiProvider.js';
import { replaceBoardDisplayChildren } from '../../apps/job-board/src/nodes/jobboard/replaceBoardDisplayChildren.js';

const HUB = 'board';
const POS = { x: 0, y: 0 };
const job = (n, score, extra = {}) => ({ title: `Engineer ${n}`, company: 'Example Co', url: `https://example.com/${n}`, matchScore: score, source: 'indeed', listingStreamKey: `key-${n}`, ...extra });
const tree = (jobs, roles, baseNodeId, liveCards = []) => buildJobTreeNodes({
  displayedJobs: reuseLiveBoardCards(jobs, liveCards), bucketTree: { roles }, originalPos: POS, hubId: HUB, baseNodeId, protectedCards: liveCards,
});
const cardsOf = nodes => nodes.filter(n => n.type === 'jobcard');
const visibleTitles = nodes => cardsOf(nodes).filter(n => !n.hidden).map(n => n.data.title).sort();
const group = (nodes, kind, label) => nodes.find(n => n.type === 'jobgroup' && n.data.kind === kind && (!label || n.data.label === label));
const open = (nodes, ids) => computeJobTreeView(nodes.map(n => (ids.includes(n.id) ? { ...n, data: { ...n.data, expanded: true } } : n)), HUB, {});

/** A board with two roles in one score band, and the first role opened. */
function openedBoard() {
  const built = tree([job(1, 80), job(2, 78), job(3, 75)], [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data', jobIndices: [2] }], 'b1');
  const ids = [group(built.newNodes, 'likelihood').id, group(built.newNodes, 'salary').id, group(built.newNodes, 'role', 'Product').id];
  return open([{ id: HUB, type: 'jobboard', position: POS, data: {} }, ...built.newNodes], ids);
}

const RANGES = [{ label: '$100k+', minSalary: 100000, maxSalary: 0 }, { label: '$50k-$100k', minSalary: 50000, maxSalary: 100000 }, { label: 'Unspecified', minSalary: 0, maxSalary: 0 }];
const spread = (n, score, salary) => job(n, score, { salary });

/** A board over four jobs in two roles, with the bands and ranges the Board would have saved. */
function shownBoard() {
  const jobs = [spread(1, 92, '$120,000 a year'), spread(2, 74, '$60,000 a year'), spread(3, 88, '$120,000 a year'), spread(4, 60, '$70,000 a year')];
  const built = buildJobTreeNodes({
    displayedJobs: jobs, bucketTree: { likelihoodBands: [], salaryRanges: RANGES, roles: [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data', jobIndices: [2, 3] }] },
    originalPos: POS, hubId: HUB, baseNodeId: 'b1',
  });
  const saved = { likelihoodBands: built.taxonomy.likelihoodBands, salaryRanges: built.taxonomy.salaryRanges };
  return { jobs, saved, live: [{ id: HUB, type: 'jobboard', position: POS, data: { jobTaxonomy: saved } }, ...built.newNodes] };
}

/** Each card's band, range and role label, in the order the cards are listed. */
function placements(nodes) {
  const holder = (kind, childId) => nodes.find(n => n.type === 'jobgroup' && n.data.kind === kind && n.data.childIds.includes(childId));
  return cardsOf(nodes).map((card) => {
    const role = holder('role', card.id);
    const range = holder('salary', role.id);
    const band = holder('likelihood', range.id);
    return { title: card.data.title, band: band.data.label, range: range.data.label, role: role.data.label };
  });
}

export default [
  {
    name: 'Board rebuild after a deletion: surviving cards keep their band, range, role and relative order',
    run() {
      const { jobs, saved, live } = shownBoard();
      const before = placements(live);
      assert.ok(new Set(before.map(p => p.band)).size > 1 && new Set(before.map(p => p.role)).size === 2, 'the board has more than one band and two roles');
      const deletedId = cardsOf(live).find(n => n.data.title === 'Engineer 3').id;
      // Deleting a card leaves its group's childIds as they were.
      const afterDelete = live.filter(n => n.id !== deletedId);
      const survivors = jobs.filter(j => j.title !== 'Engineer 3');
      const rows = reuseLiveBoardCards(survivors, cardsOf(afterDelete));
      const kept = keepShownTaxonomy({ rows, liveNodes: afterDelete, hubId: HUB, savedTaxonomy: saved });
      assert.ok(kept, 'no new card, so the grouping is kept');
      assert.deepEqual(kept.likelihoodBands, saved.likelihoodBands);
      assert.deepEqual(kept.salaryRanges, saved.salaryRanges);
      const rebuilt = buildJobTreeNodes({ displayedJobs: rows, bucketTree: kept, originalPos: POS, hubId: HUB, baseNodeId: 'b2', protectedCards: cardsOf(afterDelete) });
      const expected = before.filter(p => p.title !== 'Engineer 3');
      assert.equal(expected.length, 3);
      assert.deepEqual(placements(rebuilt.newNodes), expected);
    },
  },
  {
    name: 'Keep shown grouping: a row with no live card, a repeated card or an unreadable role group returns null',
    run() {
      const { jobs, saved, live } = shownBoard();
      const args = rows => ({ rows, liveNodes: live, hubId: HUB, savedTaxonomy: saved });
      const full = reuseLiveBoardCards(jobs, cardsOf(live));
      assert.ok(keepShownTaxonomy(args(full)), 'every row has its card');
      assert.equal(keepShownTaxonomy(args([])), null);
      assert.equal(keepShownTaxonomy(args([...full, job(9, 70)])), null, 'a new listing has no card');
      assert.equal(keepShownTaxonomy(args([full[0], { ...full[1], reuseCardId: full[0].reuseCardId }])), null, 'one card cannot serve two rows');
      assert.equal(keepShownTaxonomy(args([{ ...full[0], reuseCardId: 'gone' }])), null, 'the card named is not on the board');
      const otherHub = live.map(n => (n.type === 'jobcard' ? { ...n, data: { ...n.data, hubId: 'other' } } : n));
      assert.equal(keepShownTaxonomy({ ...args(full), liveNodes: otherHub }), null, 'a card of another board does not count');
      const cardId = full[0].reuseCardId;
      const unheld = live.map(n => (n.type === 'jobgroup' && n.data.kind === 'role' ? { ...n, data: { ...n.data, childIds: n.data.childIds.filter(c => c !== cardId) } } : n));
      assert.equal(keepShownTaxonomy({ ...args(full), liveNodes: unheld }), null, 'a card in no role group');
      const twice = live.map(n => (n.type === 'jobgroup' && n.data.kind === 'role' ? { ...n, data: { ...n.data, childIds: [...new Set([...n.data.childIds, cardId])] } } : n));
      assert.equal(keepShownTaxonomy({ ...args(full), liveNodes: twice }), null, 'a card in two role groups');
    },
  },
  {
    name: 'Keep shown grouping: missing saved bands or ranges return null, and the kept tree validates',
    run() {
      const { jobs, saved, live } = shownBoard();
      const rows = reuseLiveBoardCards(jobs, cardsOf(live));
      const call = savedTaxonomy => keepShownTaxonomy({ rows, liveNodes: live, hubId: HUB, savedTaxonomy });
      assert.equal(call(undefined), null);
      assert.equal(call(null), null);
      assert.equal(call({ likelihoodBands: saved.likelihoodBands }), null);
      assert.equal(call({ salaryRanges: saved.salaryRanges }), null);
      assert.equal(call({ likelihoodBands: [], salaryRanges: saved.salaryRanges }), null);
      assert.equal(call({ likelihoodBands: saved.likelihoodBands, salaryRanges: [] }), null);
      const kept = call(saved);
      assert.deepEqual(validateJobBoardTaxonomy(kept, rows.length), { valid: true, reason: '' });
      assert.deepEqual(kept.roles.map(r => r.name), ['Product', 'Data'], 'roles are listed in first-seen row order');
      assert.deepEqual(kept.roles.map(r => r.jobIndices), [[0, 1], [2, 3]]);
    },
  },
  {
    name: 'Board rebuild: opened groups stay open under new role names, new cards and new ids; closed ones stay closed',
    run() {
      const live = openedBoard();
      assert.deepEqual(visibleTitles(live), ['Engineer 1', 'Engineer 2']);
      const rebuilt = tree(
        [job(1, 80), job(2, 78), job(3, 75), job(4, 77), job(5, 50)],
        [{ name: 'Product engineering', jobIndices: [0, 1, 3] }, { name: 'Data', jobIndices: [2, 4] }], 'b2', cardsOf(live),
      );
      const next = carryBoardTreeView({ liveNodes: live, newNodes: rebuilt.newNodes, hubId: HUB, hubPosition: POS, filter: {} });
      assert.deepEqual(visibleTitles(next), ['Engineer 1', 'Engineer 2', 'Engineer 4']);
      assert.equal(group(next, 'role', 'Product engineering').data.expanded, true);
      assert.equal(group(next, 'role', 'Data').data.expanded, false);
      const idOf = (nodes, title) => cardsOf(nodes).find(n => n.data.title === title)?.id;
      for (const title of ['Engineer 1', 'Engineer 2', 'Engineer 3']) assert.equal(idOf(next, title), idOf(live, title), 'the card showing a listing is kept');
      const shown = next.filter(n => !n.hidden).map(n => `${n.position.x}:${n.position.y}`);
      assert.equal(new Set(shown).size, shown.length, 'nothing visible overlaps');
    },
  },
  {
    name: 'Board rebuild: a role group the person dragged keeps its dropped position and its mark',
    run() {
      const live0 = openedBoard();
      const role = group(live0, 'role', 'Product');
      const dropped = { x: 9000, y: 4321 };
      const live = markJobGroupsUserPositioned(live0.map(n => (n.id === role.id ? { ...n, position: dropped } : n)), [role.id]);
      const rebuilt = tree([job(1, 80), job(2, 78), job(3, 75)], [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data', jobIndices: [2] }], 'b2', cardsOf(live));
      const next = carryBoardTreeView({ liveNodes: live, newNodes: rebuilt.newNodes, hubId: HUB, hubPosition: POS, filter: {} });
      const carried = group(next, 'role', 'Product');
      assert.deepEqual(carried.position, dropped);
      assert.equal(carried.data[JOB_CARD_USER_POSITION_KEY], true);
      assert.notDeepEqual(group(next, 'salary').position, dropped, 'groups the person did not drag are still laid out');
    },
  },
  {
    name: 'Board rebuild: a first build is collapsed, and a group whose cards all left is matched by its labels',
    run() {
      const built = tree([job(1, 80)], [{ name: 'Product', jobIndices: [0] }], 'b1');
      const first = carryBoardTreeView({ liveNodes: [], newNodes: built.newNodes, hubId: HUB, hubPosition: POS, filter: {} });
      assert.deepEqual(first.filter(n => !n.hidden).map(n => n.data.kind), ['likelihood']);
      const live = openedBoard();
      const rebuilt = tree([job(7, 82)], [{ name: 'Product', jobIndices: [0] }], 'b2', cardsOf(live));
      const next = carryBoardTreeView({ liveNodes: live, newNodes: rebuilt.newNodes, hubId: HUB, hubPosition: POS, filter: {} });
      assert.deepEqual(visibleTitles(next), ['Engineer 7']);
    },
  },
  {
    name: 'Board rebuild: Show more pages and a hand-arranged layout are kept',
    run() {
      const jobs = Array.from({ length: 25 }, (_, i) => job(i, 80));
      const roles = [{ name: 'Product', jobIndices: jobs.map((_, i) => i) }];
      const built = tree(jobs, roles, 'b1');
      let live = open([{ id: HUB, type: 'jobboard', position: POS, data: {} }, ...built.newNodes], built.newNodes.filter(n => n.type === 'jobgroup').map(n => n.id));
      live = live.map(n => (n.data.kind === 'role' ? { ...n, data: { ...n.data, visibleCount: 20 } } : n));
      live = live.map(n => (n.type === 'jobcard' ? { ...n, position: { x: 999, y: n.position.y }, data: { ...n.data, _preserveTreeLayoutOnRestore: 'user-arranged' } } : n));
      const next = carryBoardTreeView({ liveNodes: live, newNodes: tree(jobs, roles, 'b2', cardsOf(live)).newNodes, hubId: HUB, hubPosition: POS, filter: {} });
      assert.equal(visibleTitles(next).length, 20);
      assert.ok(cardsOf(next).every(n => n.position.x === 999));
    },
  },
  {
    name: 'Board rebuild: notes, marks, queued work and locked cards survive on the kept card',
    run() {
      let nodes = openedBoard().map(n => (n.data.title === 'Engineer 1' ? { ...n, data: { ...n.data, additionalNotes: 'mention the demo', markColor: '#f00', queuedApplicationDocument: 'resume' } }
        : n.data.title === 'Engineer 2' ? { ...n, data: { ...n.data, locked: true } } : n));
      const rebuilt = tree([job(1, 83), job(2, 40), job(3, 75)], [{ name: 'Product', jobIndices: [0, 1, 2] }], 'b2', cardsOf(nodes));
      let added = null;
      replaceBoardDisplayChildren({
        hubId: HUB, newNodes: rebuilt.newNodes, newEdges: rebuilt.newEdges, getNodes: () => nodes,
        clearChildren: ({ preserveNodeIds }) => { nodes = nodes.filter(n => n.id === HUB || preserveNodeIds.has(n.id)); },
        setNodes: (update) => { nodes = update(nodes); },
        addElements: (list) => { added = list; },
      });
      assert.ok(added.every(n => n.type === 'jobgroup'), 'no card is made a second time');
      const card = cardsOf(nodes).find(n => n.data.title === 'Engineer 1');
      assert.deepEqual([card.data.additionalNotes, card.data.markColor, card.data.queuedApplicationDocument, card.data.matchScore], ['mention the demo', '#f00', 'resume', 83]);
      assert.equal(cardsOf(nodes).find(n => n.data.title === 'Engineer 2').data.matchScore, 78, 'a locked card is left as it is');
    },
  },
  {
    name: 'Board rebuild: cards are matched only when one row and one card share a key, including cards saved without one',
    run() {
      const card = (id, data) => ({ id, type: 'jobcard', data: { hubId: HUB, ...data } });
      const { listingStreamKey: _key, ...old } = job(1, 80);
      const rows = reuseLiveBoardCards([job(1, 80), job(2, 80), job(3, 80, { listingStreamKey: 'same' }), job(4, 80, { listingStreamKey: 'same' }), job(5, 80, { reuseCardId: 'c5' })],
        [card('c1', old), card('c2', { ...job(2, 80), title: 'Renamed', url: 'https://example.com/moved' }), card('c3', { listingStreamKey: 'same', title: 'x' }), card('c5', job(5, 80))]);
      assert.deepEqual(rows.map(row => row.reuseCardId), ['c1', 'c2', undefined, undefined, 'c5']);
    },
  },
  {
    name: 'Board rebuild: the filters the person set are kept, and a slider at its lowest end follows the new lowest score',
    run() {
      const next = { scoreRangeMin: 5, scoreRangeMax: 90, finalSourceCounts: { indeed: 3 } };
      assert.deepEqual(carryBoardFilters({ scoreThreshold: 70, scoreRangeMin: 10, sourceFilter: 'indeed', showReviewCards: false }, next), { scoreThreshold: 70, sourceFilter: 'indeed', showReviewCards: false });
      assert.deepEqual(carryBoardFilters({ scoreThreshold: 10, scoreRangeMin: 10, sourceFilter: 'dice' }, next), { scoreThreshold: 5, sourceFilter: null, showReviewCards: undefined });
      assert.equal(carryBoardFilters({ scoreThreshold: 95, scoreRangeMin: 10 }, next).scoreThreshold, 90);
      assert.equal(carryBoardFilters({}, next).scoreThreshold, 5);
    },
  },
  {
    name: 'Board reserve: rows with a live card are shown, new rows are held, and original order is kept',
    run() {
      const card = (id, n) => ({ id, type: 'jobcard', data: { hubId: HUB, ...job(n, 80) } });
      const rows = reuseLiveBoardCards([job(7, 80), job(1, 80), job(8, 80), job(2, 80), job(9, 80)], [card('c1', 1), card('c2', 2)]);
      const { shownRows, reserveRows, shownIndexes } = splitBoardReserve(rows);
      assert.deepEqual(shownRows.map(r => r.title), ['Engineer 1', 'Engineer 2']);
      assert.deepEqual(shownRows.map(r => r.reuseCardId), ['c1', 'c2']);
      assert.deepEqual(reserveRows.map(r => r.title), ['Engineer 7', 'Engineer 8', 'Engineer 9']);
      assert.deepEqual(shownIndexes, [1, 3]);
      assert.ok(reserveRows.every(r => r.reuseCardId === undefined));
    },
  },
  {
    name: 'Board reserve: when every row has a live card the reserve is empty and nothing is dropped',
    run() {
      const { jobs, live } = shownBoard();
      const rows = reuseLiveBoardCards(jobs, cardsOf(live));
      const split = splitBoardReserve(rows);
      assert.deepEqual(split.reserveRows, []);
      assert.deepEqual(split.shownRows.map(r => r.title), rows.map(r => r.title));
      assert.deepEqual(split.shownIndexes, [0, 1, 2, 3]);
      assert.deepEqual(splitBoardReserve(undefined), { shownRows: [], reserveRows: [], shownIndexes: [] });
    },
  },
  {
    name: 'Board reserve: new rows held back leave every existing card in its band, range, role and relative order',
    run() {
      const { jobs, saved, live } = shownBoard();
      const before = placements(live);
      assert.equal(before.length, 4);
      const added = [job(9, 95, { salary: '$150,000 a year' }), job(10, 55, { salary: '$40,000 a year' })];
      const union = [added[0], jobs[0], jobs[1], added[1], jobs[2], jobs[3]];
      const { shownRows, reserveRows } = splitBoardReserve(reuseLiveBoardCards(union, cardsOf(live)));
      assert.equal(reserveRows.length, 2);
      assert.equal(shownRows.length, 4);
      const kept = keepShownTaxonomy({ rows: shownRows, liveNodes: live, hubId: HUB, savedTaxonomy: saved });
      assert.ok(kept, 'the shown rows all have cards, so the grouping is kept');
      const rebuilt = buildJobTreeNodes({ displayedJobs: shownRows, bucketTree: kept, originalPos: POS, hubId: HUB, baseNodeId: 'b2', protectedCards: cardsOf(live) });
      assert.deepEqual(placements(rebuilt.newNodes), before);
      const titles = cardsOf(rebuilt.newNodes).map(n => n.data.title);
      assert.ok(!titles.includes('Engineer 9') && !titles.includes('Engineer 10'), 'no held row becomes a card');
      assert.equal(titles.length, 4);
    },
  },
  {
    name: 'job board carry view: an automatic rebuild keeps the shown grouping, also while refilling',
    run() {
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: true, liveCardCount: 5, refilling: true }), { holdReserve: false, tryKeepShown: true });
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: true, liveCardCount: 5, refilling: false }), { holdReserve: true, tryKeepShown: true });
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: false, liveCardCount: 5, refilling: false }), { holdReserve: false, tryKeepShown: false });
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: false, liveCardCount: 5, refilling: true }), { holdReserve: false, tryKeepShown: false });
      // No cards on screen: nothing to keep.
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: true, liveCardCount: 0, refilling: true }), { holdReserve: false, tryKeepShown: false });
    },
  },
];
