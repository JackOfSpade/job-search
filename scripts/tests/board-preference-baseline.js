// Clearing Board preferences puts back the Board kept when they were first
// applied (owner decision 2026-12-07), without a full rebuild: same cards and
// groups, open groups and dragged groups as they were, the live data of cards
// still on the canvas, and never a card the user deleted meanwhile. Anything
// that cannot be put back exactly falls back to the full rebuild.
import assert from 'node:assert/strict';
import { JOB_CARD_USER_POSITION_KEY, buildJobTreeNodes, computeJobTreeView } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { carryBoardTreeView } from '../../apps/job-board/src/nodes/jobboard/carryBoardView.js';
import {
  BOARD_PREFERENCE_BASELINE_FIELDS, boardPreferenceBaseline, captureBoardPreferenceBaseline, forgetBoardPreferenceBaseline, planBoardPreferenceRestore, rememberBoardPreferenceBaseline,
} from '../../apps/job-board/src/nodes/jobboard/boardPreferenceBaseline.js';
import { addBoardDeletedJobKeys } from '../../shared/src/utils/jobListingIdentity.js';

const HUB = 'board';
const POS = { x: 0, y: 0 };
const RANGES = [{ label: '$100k+', minSalary: 100000, maxSalary: 0 }, { label: '$50k-$100k', minSalary: 50000, maxSalary: 100000 }, { label: 'Unspecified', minSalary: 0, maxSalary: 0 }];
const job = (n, score, salary) => ({ title: `Engineer ${n}`, company: 'Example Co', url: `https://example.com/${n}`, matchScore: score, source: 'indeed', listingStreamKey: `key-${n}`, salary });
const cardsOf = nodes => nodes.filter(n => n.type === 'jobcard');
const cardTitled = (nodes, title) => cardsOf(nodes).find(n => n.data.title === title);
const groupOf = (nodes, kind, label) => nodes.find(n => n.type === 'jobgroup' && n.data.kind === kind && (!label || n.data.label === label));
const isProtected = card => !!card.data?.localApplication;

function placements(nodes) {
  const holder = (kind, childId) => nodes.find(n => n.type === 'jobgroup' && n.data.kind === kind && n.data.childIds.includes(childId));
  return cardsOf(nodes).map((card) => {
    const role = holder('role', card.id);
    const range = holder('salary', role.id);
    return { id: card.id, title: card.data.title, band: holder('likelihood', range.id).data.label, range: range.data.label, role: role.data.label };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

/** The Board as the searches built it: four cards in two roles, Product opened, the Data group dragged by hand. */
function baseBoard() {
  const jobs = [job(1, 92, '$120,000 a year'), job(2, 74, '$60,000 a year'), job(3, 88, '$120,000 a year'), job(4, 72, '$70,000 a year')];
  const built = buildJobTreeNodes({
    displayedJobs: jobs, bucketTree: { likelihoodBands: [], salaryRanges: RANGES, roles: [{ name: 'Product', jobIndices: [0, 1] }, { name: 'Data', jobIndices: [2, 3] }] },
    originalPos: POS, hubId: HUB, baseNodeId: 'b1',
  });
  const saved = { likelihoodBands: built.taxonomy.likelihoodBands, salaryRanges: built.taxonomy.salaryRanges };
  const product = groupOf(built.newNodes, 'role', 'Product');
  const parentOf = id => built.newNodes.find(n => n.type === 'jobgroup' && n.data.childIds.includes(id))?.id;
  const opened = new Set();
  for (let at = product.id; at; at = parentOf(at)) opened.add(at);
  let nodes = computeJobTreeView([{ id: HUB, type: 'jobboard', position: POS, data: {} }, ...built.newNodes.map(n => (opened.has(n.id) ? { ...n, data: { ...n.data, expanded: true } } : n))], HUB, {});
  const data = groupOf(nodes, 'role', 'Data');
  nodes = nodes.map(n => (n.id === data.id ? { ...n, position: { x: 4321, y: 1234 }, data: { ...n.data, [JOB_CARD_USER_POSITION_KEY]: true } } : n));
  const boardData = { hubState: 'done', stale: false, jobTaxonomy: saved, combineSignature: 'sig-base', combineCardsSignature: 'cards-base', resultCount: 4, mergeStats: { unique: 4, resultCount: 4 }, reserveJobCount: 2 };
  return { nodes, boardData };
}

/** The Board under preferences: card 1 kept (with a note added since), a preference-only card, in a new grouping. */
function preferenceBoard(base) {
  const kept = cardTitled(base.nodes, 'Engineer 1');
  const built = buildJobTreeNodes({
    displayedJobs: [{ ...kept.data, reuseCardId: kept.id, notes: 'call Tuesday' }, job(9, 81, '$90,000 a year')],
    bucketTree: { likelihoodBands: [], salaryRanges: RANGES, roles: [{ name: 'Remote roles', jobIndices: [0, 1] }] },
    originalPos: POS, hubId: HUB, baseNodeId: 'b2', protectedCards: [kept],
  });
  return [{ id: HUB, type: 'jobboard', position: POS, data: {} }, ...built.newNodes.map(n => (n.id === kept.id ? { ...n, data: { ...n.data, notes: 'call Tuesday' } } : n))];
}

function restore(plan, baseline) {
  const built = buildJobTreeNodes({ displayedJobs: plan.rows, bucketTree: plan.bucketTree, originalPos: POS, hubId: HUB, baseNodeId: 'b3', protectedCards: plan.protectedCards });
  return carryBoardTreeView({ liveNodes: baseline.nodes, newNodes: built.newNodes, hubId: HUB, hubPosition: POS, filter: {} });
}

export default [
  {
    name: 'board preference baseline: kept only from a finished, current Board with cards, holding only its own cards and groups',
    run() {
      const base = baseBoard();
      const other = { id: 'other-card', type: 'jobcard', position: POS, data: { hubId: 'other-board', title: 'Elsewhere' } };
      const baseline = captureBoardPreferenceBaseline({ hubId: HUB, nodes: [...base.nodes, other], data: base.boardData, now: 5 });
      assert.equal(baseline.nodes.length, base.nodes.length - 1, 'the Board node and other Boards\' cards are not kept');
      assert.deepEqual(baseline.data.combineSignature, 'sig-base');
      assert.equal(baseline.data.reserveJobCount, 2);
      assert.equal('resultCount' in baseline.data, false, 'the count is the restored cards\', not the old one');
      assert.equal(captureBoardPreferenceBaseline({ hubId: HUB, nodes: base.nodes, data: { ...base.boardData, stale: true } }), null);
      assert.equal(captureBoardPreferenceBaseline({ hubId: HUB, nodes: base.nodes, data: { ...base.boardData, hubState: 'combining' } }), null);
      assert.equal(captureBoardPreferenceBaseline({ hubId: HUB, nodes: base.nodes, data: { ...base.boardData, jobTaxonomy: null } }), null);
      assert.equal(captureBoardPreferenceBaseline({ hubId: HUB, nodes: base.nodes.filter(n => n.type !== 'jobcard'), data: base.boardData }), null);
      rememberBoardPreferenceBaseline('/a/canvas.json', HUB, baseline);
      assert.equal(boardPreferenceBaseline('/b/canvas.json', HUB), null, 'kept per canvas');
      assert.equal(boardPreferenceBaseline('/a/canvas.json', HUB), baseline);
      forgetBoardPreferenceBaseline('/a/canvas.json', HUB);
      assert.equal(boardPreferenceBaseline('/a/canvas.json', HUB), null);
    },
  },
  {
    name: 'board preference baseline: clearing puts back the same cards in the same groups, open and dragged as before, with live card data, never a card deleted meanwhile',
    run() {
      const base = baseBoard();
      const baseline = captureBoardPreferenceBaseline({ hubId: HUB, nodes: base.nodes, data: base.boardData });
      const live = preferenceBoard(base);
      // Card 2 was deleted before the preferences (Clear-style keys are the same keys a deletion saves).
      const deletedKeys = addBoardDeletedJobKeys([], [cardTitled(base.nodes, 'Engineer 2')]);
      const plan = planBoardPreferenceRestore({ baseline, liveNodes: live, hubId: HUB, deletedKeys, isProtected });
      assert.equal(plan.fallback, undefined);
      assert.equal(plan.deletedLeftOut, 1);
      const restored = restore(plan, baseline);
      const expected = placements(base.nodes).filter(p => p.title !== 'Engineer 2');
      assert.deepEqual(placements(restored).map(({ id, title, band, range, role }) => ({ id, title, band, range, role })), expected, 'same ids, bands, ranges and roles');
      assert.equal(cardTitled(restored, 'Engineer 1').data.notes, 'call Tuesday', 'a card still on the canvas keeps what changed on it');
      assert.equal(cardTitled(restored, 'Engineer 9'), undefined, 'the preference-only card goes');
      assert.equal(groupOf(restored, 'role', 'Product').data.expanded, true, 'the open group is open again');
      assert.equal(groupOf(restored, 'role', 'Data').data.expanded, false);
      assert.deepEqual(groupOf(restored, 'role', 'Data').position, { x: 4321, y: 1234 }, 'the dragged group is where it was put');
    },
  },
  {
    name: 'board preference baseline: a card deleted under preferences stays deleted; what cannot be put back exactly falls back to the full rebuild',
    run() {
      const base = baseBoard();
      const baseline = captureBoardPreferenceBaseline({ hubId: HUB, nodes: base.nodes, data: base.boardData });
      const live = preferenceBoard(base);
      // Card 1 is deleted while the preferences are on: it is gone from the canvas and its keys are saved.
      const deleted = cardTitled(live, 'Engineer 1');
      const afterDelete = live.filter(n => n.id !== deleted.id);
      const plan = planBoardPreferenceRestore({ baseline, liveNodes: afterDelete, hubId: HUB, deletedKeys: addBoardDeletedJobKeys([], [deleted]), isProtected });
      assert.deepEqual(plan.rows.map(row => row.title).sort(), ['Engineer 2', 'Engineer 3', 'Engineer 4']);
      // Every kept card deleted (the Board was cleared): rebuild.
      const all = addBoardDeletedJobKeys([], cardsOf(base.nodes));
      const cleared = [{ id: HUB, type: 'jobboard', position: POS, data: {} }];
      assert.equal(planBoardPreferenceRestore({ baseline, liveNodes: cleared, hubId: HUB, deletedKeys: all, isProtected }).fallback, 'deleted-cards');
      // An application started on a preference-only card: the kept Board does not hold it, so rebuild.
      const withApplication = preferenceBoard(base).map(n => (n.data?.title === 'Engineer 9' ? { ...n, data: { ...n.data, localApplication: { status: 'done' } } } : n));
      assert.equal(planBoardPreferenceRestore({ baseline, liveNodes: withApplication, hubId: HUB, deletedKeys: [], isProtected }).fallback, 'application-cards');
      // Nothing kept, or kept for another Board.
      assert.equal(planBoardPreferenceRestore({ baseline: null, liveNodes: live, hubId: HUB }).fallback, 'no-baseline');
      assert.equal(planBoardPreferenceRestore({ baseline: { ...baseline, hubId: 'x' }, liveNodes: live, hubId: HUB }).fallback, 'no-baseline');
      // A kept grouping that cannot be read (no saved bands): rebuild.
      assert.equal(planBoardPreferenceRestore({ baseline: { ...baseline, data: { ...baseline.data, jobTaxonomy: null } }, liveNodes: live, hubId: HUB }).fallback, 'grouping-unreadable');
    },
  },
  {
    name: 'the baseline restores the country filter beside the source filter',
    run: () => {
      assert.ok(BOARD_PREFERENCE_BASELINE_FIELDS.includes('sourceFilter'));
      assert.ok(BOARD_PREFERENCE_BASELINE_FIELDS.includes('countryFilter'));
    },
  },
];
