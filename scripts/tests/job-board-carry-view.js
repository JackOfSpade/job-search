import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JOB_CARD_USER_POSITION_KEY, buildJobTreeNodes, computeJobTreeView, emptiedJobTreeGroups, expandJobTreeDeletion, markJobCardsUserPositioned, markJobGroupsUserPositioned } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { DROPPED_CARD_REASONS, automaticRebuildGrouping, carryBoardFilters, droppedShownCardReasons, carryBoardTreeView, insertedTaxonomy, keepShownTaxonomy, reuseLiveBoardCards, shownGroupingForInsert, splitBoardReserve } from '../../apps/job-board/src/nodes/jobboard/carryBoardView.js';
import { validateJobBoardTaxonomy } from '../../shared/src/utils/jobBoardAiProvider.js';
import { countShowableBoardCards, isBoardCardShowable } from '../../shared/src/utils/jobCardFilters.js';
import { jobBoardAutoFillStep } from '../../apps/job-board/src/utils/jobBoardStreamIntake.js';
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
    name: 'job board carry view: an automatic rebuild keeps the shown grouping whenever a card is in view',
    run() {
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: true, liveCardCount: 5 }), { keepShown: true });
      // A Combine the person pressed plans the grouping again.
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: false, liveCardCount: 5 }), { keepShown: false });
      // No cards on screen: nothing to keep.
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: true, liveCardCount: 0 }), { keepShown: false });
      assert.deepEqual(automaticRebuildGrouping(), { keepShown: false });
    },
  },
  {
    name: 'Board insert: new rows join the shown grouping and every existing card keeps its band, range, role and order',
    run() {
      const { jobs, saved, live } = shownBoard();
      const before = placements(live);
      const added = [spread(9, 95, '$150,000 a year'), spread(10, 72, '$55,000 a year'), spread(11, 90, '')];
      const union = [added[0], jobs[0], jobs[1], added[1], jobs[2], jobs[3], added[2]];
      const rows = reuseLiveBoardCards(union, cardsOf(live));
      assert.equal(keepShownTaxonomy({ rows, liveNodes: live, hubId: HUB, savedTaxonomy: saved }), null, 'a card would appear, so keeping alone is not enough');
      const shown = shownGroupingForInsert({ rows, liveNodes: live, hubId: HUB, savedTaxonomy: saved, isShowable: isBoardCardShowable });
      assert.deepEqual(shown.keptRoles, [null, 'Product', 'Product', null, 'Data', 'Data', null]);
      // Engineer 4 scored 60 is not shown, but Engineer 3 keeps Data in view.
      assert.deepEqual(shown.roleNames, ['Product', 'Data']);
      // What the handler answers: 9 joins Product, 10 joins Data, 11 starts a new group.
      const answered = [{ name: 'Product', jobIndices: [0, 1, 2] }, { name: 'Data', jobIndices: [3, 4, 5] }, { name: 'Design', jobIndices: [6] }];
      const bucketTree = insertedTaxonomy(shown, answered);
      assert.equal(validateJobBoardTaxonomy(bucketTree, rows.length).valid, true);
      assert.equal(bucketTree.salaryRanges, saved.salaryRanges);
      assert.equal(bucketTree.likelihoodBands, saved.likelihoodBands);
      const rebuilt = buildJobTreeNodes({ displayedJobs: rows, bucketTree, originalPos: POS, hubId: HUB, baseNodeId: 'b2', protectedCards: cardsOf(live) });
      const after = placements(rebuilt.newNodes);
      const oldTitles = new Set(before.map(p => p.title));
      assert.deepEqual(after.filter(p => oldTitles.has(p.title)), before, 'no existing card changed band, range, role or relative order');
      const placed = Object.fromEntries(after.map(p => [p.title, p]));
      // A new card's salary range is the one the saved ranges give its pay, the same as the card beside it.
      assert.deepEqual([placed['Engineer 9'].role, placed['Engineer 9'].range], ['Product', placed['Engineer 1'].range]);
      assert.deepEqual([placed['Engineer 10'].role, placed['Engineer 10'].range], ['Data', placed['Engineer 2'].range]);
      assert.deepEqual([placed['Engineer 11'].role, placed['Engineer 11'].range], ['Design', saved.salaryRanges.at(-1).label]);
      assert.notEqual(placed['Engineer 1'].range, placed['Engineer 2'].range);
      assert.equal(placed['Engineer 9'].band, placed['Engineer 1'].band, 'a new card is banded by its score like the cards beside it');
      const idOf = (nodes, title) => cardsOf(nodes).find(n => n.data.title === title).id;
      for (const title of oldTitles) assert.equal(idOf(rebuilt.newNodes, title), idOf(live, title), 'the card showing a listing is kept, not made again');
    },
  },
  {
    name: 'Board insert: a group the person emptied is not offered, and nothing is offered when no row is new',
    run() {
      const { jobs, saved, live } = shownBoard();
      // The person deleted Engineer 3; Data now holds only Engineer 4 (scored 60, never shown).
      const gone = cardsOf(live).find(n => n.data.title === 'Engineer 3').id;
      const liveAfter = live.filter(n => n.id !== gone);
      const rows = reuseLiveBoardCards([jobs[0], jobs[1], jobs[3], spread(9, 91, '')], cardsOf(liveAfter));
      const shown = shownGroupingForInsert({ rows, liveNodes: liveAfter, hubId: HUB, savedTaxonomy: saved, isShowable: isBoardCardShowable });
      assert.deepEqual(shown.roleNames, ['Product'], 'Data has no card in view, so no new card is put into it');
      assert.deepEqual(shown.keptRoles, ['Product', 'Product', 'Data', null], 'the hidden card still keeps its own group');
      // Without the showable test every group that still holds a card is offered.
      assert.deepEqual(shownGroupingForInsert({ rows, liveNodes: liveAfter, hubId: HUB, savedTaxonomy: saved }).roleNames, ['Product', 'Data']);
      const noneNew = reuseLiveBoardCards([jobs[0], jobs[1]], cardsOf(liveAfter));
      assert.equal(shownGroupingForInsert({ rows: noneNew, liveNodes: liveAfter, hubId: HUB, savedTaxonomy: saved }), null);
      // An unreadable grouping: no saved ranges, or a card that sits in no role group.
      assert.equal(shownGroupingForInsert({ rows, liveNodes: liveAfter, hubId: HUB, savedTaxonomy: { likelihoodBands: saved.likelihoodBands } }), null);
      const orphaned = liveAfter.map(n => (n.type === 'jobgroup' && n.data.kind === 'role' ? { ...n, data: { ...n.data, childIds: [] } } : n));
      assert.equal(shownGroupingForInsert({ rows, liveNodes: orphaned, hubId: HUB, savedTaxonomy: saved }), null);
    },
  },
  {
    name: 'Board insert: an answer that would move a shown card, skip a row or place one twice is refused',
    run() {
      const shown = { keptRoles: ['Product', null, 'Data  science'], roleNames: ['Product'], likelihoodBands: [{ label: 'A' }], salaryRanges: [{ label: 'R' }] };
      const ok = insertedTaxonomy(shown, [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data science', jobIndices: [2] }]);
      // The handler tidies spacing in a label; the card stays under the label it has on screen.
      assert.deepEqual(ok.roles, [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data  science', jobIndices: [2] }]);
      assert.equal(insertedTaxonomy(shown, [{ name: 'Data science', jobIndices: [0, 2] }, { name: 'Product', jobIndices: [1] }]), null, 'a shown card would change group');
      assert.equal(insertedTaxonomy(shown, [{ name: 'Product', jobIndices: [0] }, { name: 'Data science', jobIndices: [2] }]), null, 'the new row has no group');
      assert.equal(insertedTaxonomy(shown, [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data science', jobIndices: [2, 1] }]), null, 'a row is in two groups');
      assert.equal(insertedTaxonomy(shown, [{ name: 'Product', jobIndices: [0, 1, 7] }, { name: 'Data science', jobIndices: [2] }]), null, 'an index names no row');
      assert.equal(insertedTaxonomy(shown, [{ name: ' ', jobIndices: [0, 1] }, { name: 'Data science', jobIndices: [2] }]), null);
      assert.equal(insertedTaxonomy(shown, undefined), null);
    },
  },
  {
    name: 'Board insert: an open role group shows one more card per new card, and a dragged card stays where it was dropped',
    run() {
      const jobs = Array.from({ length: 12 }, (_, i) => job(i, 80));
      const roles = [{ name: 'Product', jobIndices: jobs.map((_, i) => i) }];
      const built = tree(jobs, roles, 'b1');
      let live = open([{ id: HUB, type: 'jobboard', position: POS, data: {} }, ...built.newNodes], built.newNodes.filter(n => n.type === 'jobgroup').map(n => n.id));
      const shownBefore = visibleTitles(live);
      assert.equal(shownBefore.length, 10);
      // The person dragged one card in view; a drag also marks the Board hand-arranged.
      const dragged = cardsOf(live).find(n => n.data.title === 'Engineer 3');
      const dropped = { x: 7000, y: 3333 };
      live = markJobCardsUserPositioned(live.map(n => (n.id === dragged.id ? { ...n, position: dropped } : n)), [dragged.id]);
      live = live.map(n => (n.type === 'jobcard' ? { ...n, data: { ...n.data, _preserveTreeLayoutOnRestore: 'user-arranged' } } : n));
      // Two new cards that outscore every card in the group.
      const nextJobs = [...jobs, job(50, 84), job(51, 83)];
      const rebuilt = tree(nextJobs, [{ name: 'Product', jobIndices: nextJobs.map((_, i) => i) }], 'b2', cardsOf(live));
      const next = carryBoardTreeView({ liveNodes: live, newNodes: rebuilt.newNodes, hubId: HUB, hubPosition: POS, filter: {} });
      assert.equal(group(next, 'role', 'Product').data.visibleCount, 12);
      const shownAfter = visibleTitles(next);
      for (const title of shownBefore) assert.ok(shownAfter.includes(title), `${title} is still in view`);
      assert.ok(shownAfter.includes('Engineer 50') && shownAfter.includes('Engineer 51'));
      const kept = cardsOf(next).find(n => n.id === dragged.id);
      assert.deepEqual(kept.position, dropped);
      assert.equal(kept.data[JOB_CARD_USER_POSITION_KEY], true);
      const spots = next.filter(n => !n.hidden).map(n => `${n.position.x}:${n.position.y}`);
      assert.equal(new Set(spots).size, spots.length, 'the new cards land on no other card');
      // A new card the filters hide takes no place in the open group: the window grows only for the one that shows.
      const mixedJobs = [...jobs, job(60, 84), job(61, 83, { source: 'dice' })];
      const mixed = tree(mixedJobs, [{ name: 'Product', jobIndices: mixedJobs.map((_, i) => i) }], 'b3', cardsOf(live));
      assert.equal(group(mixed.newNodes, 'role', 'Product').data.childIds.length, 14, 'both new cards are in the open group');
      const filtered = carryBoardTreeView({ liveNodes: live, newNodes: mixed.newNodes, hubId: HUB, hubPosition: POS, filter: { sourceFilter: 'indeed' } });
      assert.equal(group(filtered, 'role', 'Product').data.visibleCount, 11);
      assert.ok(!visibleTitles(filtered).includes('Engineer 61') && visibleTitles(filtered).includes('Engineer 60'));
      // The cards the person did not drag keep their order below the new ones.
      const column = cardsOf(next).filter(n => !n.hidden && n.id !== dragged.id).sort((a, b) => a.position.y - b.position.y).map(n => n.data.title);
      assert.deepEqual(column.slice(0, 2), ['Engineer 50', 'Engineer 51']);
      const orderBefore = cardsOf(live).filter(n => !n.hidden && n.id !== dragged.id).sort((a, b) => a.position.y - b.position.y).map(n => n.data.title);
      assert.deepEqual(column.slice(2), orderBefore);
    },
  },
  {
    name: 'Board deletion: a group left with no card goes with its last cards, up to each parent it was the last child of',
    run() {
      const { live } = shownBoard();
      const byTitle = title => cardsOf(live).find(n => n.data.title === title);
      const holder = (kind, childId) => live.find(n => n.type === 'jobgroup' && n.data.kind === kind && n.data.childIds.includes(childId));
      // Engineer 2 (74, $60k) is alone in its role, salary range and score band.
      const alone = byTitle('Engineer 2');
      const role = holder('role', alone.id);
      const range = holder('salary', role.id);
      const band = holder('likelihood', range.id);
      assert.deepEqual(emptiedJobTreeGroups([alone], live).map(n => n.id).sort(), [band.id, range.id, role.id].sort());
      // Engineer 1 and 3 share a band and a range but not a role: deleting one empties only its role.
      const one = byTitle('Engineer 1');
      const oneRole = holder('role', one.id);
      assert.deepEqual(emptiedJobTreeGroups([one], live).map(n => n.id), [oneRole.id]);
      // Both together empty the range and the band too.
      const both = emptiedJobTreeGroups([one, byTitle('Engineer 3')], live);
      assert.equal(both.length, 4);
      assert.deepEqual([...new Set(both.map(n => n.data.kind))].sort(), ['likelihood', 'role', 'salary']);
      // Deleting a group cascades to its cards first; the parents it leaves empty follow.
      const cascade = expandJobTreeDeletion([oneRole], live);
      assert.deepEqual(emptiedJobTreeGroups(cascade, live).map(n => n.id), []);
      const rangeOfOne = holder('salary', oneRole.id);
      const wholeRange = expandJobTreeDeletion([rangeOfOne], live);
      assert.deepEqual(emptiedJobTreeGroups(wholeRange, live).map(n => n.id), [holder('likelihood', rangeOfOne.id).id]);
      // A locked group stays, and so does everything above a card that stays.
      const locked = live.map(n => (n.id === role.id ? { ...n, data: { ...n.data, locked: true } } : n));
      assert.deepEqual(emptiedJobTreeGroups([alone], locked).map(n => n.id).sort(), [band.id, range.id].sort());
      // A Board replacing its own cards during a rebuild empties nothing.
      assert.deepEqual(emptiedJobTreeGroups([alone], live, { isPersonDeletion: () => false }), []);
      // Nothing but cards of this Board counts.
      assert.deepEqual(emptiedJobTreeGroups([{ id: 'x', type: 'textnode', data: {} }], live), []);
      assert.deepEqual(emptiedJobTreeGroups(undefined, live), []);
      // After the deletion the next insert has no such group to choose or reopen.
      const after = live.filter(n => ![alone.id, role.id, range.id, band.id].includes(n.id));
      assert.equal(after.some(n => n.type === 'jobgroup' && n.data.label === role.data.label && n.data.childIds.includes(alone.id)), false);
    },
  },
  {
    // Report 2026-12-08: after the person deleted every card in view, two Boards stayed empty with 3 and 5
    // cards in reserve, because their cards rescored below 70 (hidden by the fixed floor) still counted as cards.
    name: 'job board refill: cards the Board cannot show (below 70, or closed) do not count as cards',
    run() {
      const card = (id, data, hubId = HUB) => ({ id, type: 'jobcard', data: { hubId, title: id, ...data } });
      // The listing itself says closed and no official posting outranks it.
      const closed = { listingLiveness: { verdict: 'closed', basis: 'structural', board: 'indeed', at: '2026-10-01T00:00:00.000Z' } };
      assert.equal(isBoardCardShowable({ matchScore: 82 }), true);
      assert.equal(isBoardCardShowable({ matchScore: 69 }), false);
      // Another Coordinator member scored it at least 70: it shows.
      assert.equal(isBoardCardShowable({ matchScore: 61, boardBestScore: 74 }), true);
      // A card holding a generated application is still held to the floor: below 70 stays hidden whatever application it holds.
      assert.equal(isBoardCardShowable({ matchScore: 40, localApplication: { path: 'x' } }), false);
      // No score at all is not a low score.
      assert.equal(isBoardCardShowable({ title: 'unscored' }), true);
      assert.equal(isBoardCardShowable(null), false);

      const hiddenOnly = [
        { id: HUB, type: 'jobboard', data: {} },
        card('a', { matchScore: 56 }), card('b', { matchScore: 69 }), card('c', { matchScore: 64 }),
        card('other-board', { matchScore: 90 }, 'elsewhere'),
        { id: 'g', type: 'jobgroup', data: { hubId: HUB } },
      ];
      assert.equal(countShowableBoardCards(hiddenOnly, HUB), 0);
      assert.equal(countShowableBoardCards([...hiddenOnly, card('d', { matchScore: 71 })], HUB), 1);
      assert.equal(countShowableBoardCards(null, HUB), 0);
      assert.equal(countShowableBoardCards(hiddenOnly, ''), 0);
      // A closed card leaves view whatever its score, so it is not a card in view either.
      assert.equal(countShowableBoardCards([card('e', { matchScore: 88, ...closed })], HUB), 0);
      assert.equal(countShowableBoardCards([card('f', { matchScore: 88, ...closed, localApplication: { path: 'x' } })], HUB), 1);

      // With that count the emptied Board refills, and its next automatic rebuild holds nothing back.
      const visibleCards = countShowableBoardCards(hiddenOnly, HUB);
      const step = jobBoardAutoFillStep({ visibleCards, reserve: 3, now: 1000 });
      assert.deepEqual([step.bringIn, step.holdReserve, !!step.autoFill], [true, false, true]);
      assert.deepEqual(automaticRebuildGrouping({ fromListingStream: true, liveCardCount: visibleCards }), { keepShown: false });
      // Counting every card node (the defect) kept the reserve held.
      assert.equal(jobBoardAutoFillStep({ visibleCards: 3, reserve: 3, now: 1000 }).bringIn, false);
    },
  },
  {
    name: 'Automatic Combine that drops shown cards: one fixed reason per card, logged as counts only',
    run() {
      const card = (n, extra = {}) => ({ id: `card-${n}`, type: 'jobcard', data: { ...job(n, 80), hubId: HUB, ...extra } });
      const dropped = [
        card(1), // re-sent with new content and re-scored below 70 (the reported case)
        card(2), // deleted
        card(3), // ruled out by preferences
        card(4), // removed by Board research
        card(5), // folded into another card
        card(6), // no row at all in this Combine
        card(7, { listingStreamKey: undefined }), // an older card matched by title, company and link
      ];
      const research = [job(4, 80), job(5, 80)];
      const result = droppedShownCardReasons(dropped, {
        deleted: [job(2, 80), 'key-99'],
        belowThreshold: ['key-1'],
        read: [job(3, 80, { preferenceAssessment: { status: 'filtered' } }), job(4, 80), job(5, 80), job(7, 50)],
        passed: [job(4, 80), job(5, 80), job(7, 50, { listingStreamKey: undefined })],
        researchIn: research,
        researchOut: [job(5, 80)],
      });
      assert.equal(result.dropped, 7);
      assert.deepEqual(result.counts, { deleted: 1, belowThreshold: 1, filtered: 1, researchRemoved: 1, merged: 2, notInRecord: 1 });
      assert.deepEqual(Object.keys(result.counts), [...DROPPED_CARD_REASONS]);
      // Nothing dropped, nothing counted.
      assert.deepEqual(droppedShownCardReasons([], {}).counts, Object.fromEntries(DROPPED_CARD_REASONS.map(reason => [reason, 0])));
      // A deleted listing that also sits below 70 counts once, as deleted.
      assert.deepEqual(droppedShownCardReasons([card(8)], { deleted: ['key-8'], belowThreshold: ['key-8'] }).counts.deleted, 1);

      // The Board logs it per automatic Combine that drops live cards, by fixed reason, with no listing text or card ids.
      const board = fs.readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      const at = board.indexOf('[JobBoard] combine dropped ${dropped} shown card(s) id=${id}');
      assert.ok(at > 0, 'the drop line is logged');
      const line = board.slice(at, board.indexOf('`', at));
      for (const field of ['belowThreshold=${counts.belowThreshold}', 'filtered=${counts.filtered}', 'withdrawnOrNotInRecord=${counts.notInRecord}', 'researchRemoved=${counts.researchRemoved}', 'deleted=${counts.deleted}', 'merged=${counts.merged}']) {
        assert.ok(line.includes(field), field);
      }
      assert.ok(!/title|company|url|card\.id|listingStreamKey/.test(line), 'no listing text or card ids');
      const guard = board.lastIndexOf('if (options?.fromListingStream) {', at);
      assert.ok(guard > 0 && at - guard < 2000, 'only an automatic Combine logs it');
      assert.ok(board.indexOf('replaceBoardDisplayChildren({', at) > at, 'logged before the cards are replaced');
    },
  },
  {
    name: 'carryBoardFilters keeps the country filter only while its count is positive',
    run: () => {
      const base = { scoreRangeMin: 0, scoreRangeMax: 100, finalSourceCounts: {} };
      const board = { countryFilter: 'CA' };
      assert.equal(carryBoardFilters(board, { ...base, finalCountryCounts: { US: 2, CA: 1 } }).countryFilter, 'CA');
      assert.equal(carryBoardFilters(board, { ...base, finalCountryCounts: { US: 2 } }).countryFilter ?? null, null);
      assert.equal(carryBoardFilters(board, { ...base, finalCountryCounts: { US: 2, CA: 0 } }).countryFilter ?? null, null);
      assert.equal(carryBoardFilters(board, base).countryFilter ?? null, null);
      assert.equal(carryBoardFilters({}, { ...base, finalCountryCounts: { CA: 1 } }).countryFilter ?? null, null);
    },
  },
];
