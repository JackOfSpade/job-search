import assert from 'node:assert/strict';
import { buildJobTreeNodes, computeJobTreeView } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { carryBoardFilters, carryBoardTreeView, reuseLiveBoardCards } from '../../apps/job-board/src/nodes/jobboard/carryBoardView.js';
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

export default [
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
];
