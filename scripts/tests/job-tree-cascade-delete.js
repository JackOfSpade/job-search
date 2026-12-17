import assert from 'node:assert';
import fs from 'node:fs';

import { expandJobTreeDeletion, computeJobTreeView } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { hubCardFilterWithOverrides } from '../../shared/src/utils/jobCardFilters.js';
import {
  beginJobCardDisplayRemoval,
  isJobCardDisplayRemoval,
  isJobTreeDisplayRemoval,
} from '../../shared/src/utils/jobCardRemovalIntent.js';

const readSource = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');

const group = (id, kind, childIds, extra = {}, hubId = 'hub') => ({
  id,
  type: 'jobgroup',
  position: { x: 0, y: 0 },
  data: { hubId, kind, childIds, ...extra },
});
const card = (id, hubId = 'hub', extra = {}) => ({
  id,
  type: 'jobcard',
  position: { x: 0, y: 0 },
  data: { hubId, ...extra },
});

// hub -> B -> (S1 -> (R1 -> c1,c2 ; R2 -> c3), S2 -> (R3 -> c4))
const tree = () => [
  { id: 'hub', type: 'jobboard', position: { x: 0, y: 0 }, data: {} },
  group('B', 'band', ['S1', 'S2']),
  group('S1', 'salary', ['R1', 'R2']),
  group('S2', 'salary', ['R3']),
  group('R1', 'role', ['c1', 'c2']),
  group('R2', 'role', ['c3']),
  group('R3', 'role', ['c4']),
  card('c1'),
  card('c2'),
  card('c3'),
  card('c4'),
];

const ids = (nodes) => nodes.map((n) => n.id);
const byId = (nodes, id) => nodes.find((n) => n.id === id);

export default [
  {
    name: 'expandJobTreeDeletion cascades band -> salary -> role -> cards from the top group',
    run: async () => {
      const live = tree();
      const out = expandJobTreeDeletion([byId(live, 'B')], live);
      assert.deepStrictEqual(ids(out), ['B', 'S1', 'S2', 'R1', 'R2', 'R3', 'c1', 'c2', 'c3', 'c4']);
      assert(out[0] === byId(live, 'B'), 'the requested node keeps its identity');
      assert(out[5] === byId(live, 'R3'), 'added nodes are the live node objects');
    },
  },
  {
    name: 'expandJobTreeDeletion on a middle group removes only its subtree',
    run: async () => {
      const live = tree();
      const out = expandJobTreeDeletion([byId(live, 'S1')], live);
      assert.deepStrictEqual(ids(out), ['S1', 'R1', 'R2', 'c1', 'c2', 'c3']);
      for (const kept of ['B', 'S2', 'R3', 'c4', 'hub']) {
        assert(!ids(out).includes(kept), `${kept} must stay`);
      }
    },
  },
  {
    name: 'expandJobTreeDeletion never adds a child id that belongs to a different hub',
    run: async () => {
      const live = [
        ...tree(),
        card('x1', 'other-hub'),
        group('xg', 'role', [], {}, 'other-hub'),
      ];
      byId(live, 'R1').data.childIds = ['c1', 'x1', 'xg'];
      const out = expandJobTreeDeletion([byId(live, 'R1')], live);
      assert.deepStrictEqual(ids(out), ['R1', 'c1']);
    },
  },
  {
    name: 'expandJobTreeDeletion keeps a locked descendant group and its whole subtree',
    run: async () => {
      const live = tree();
      byId(live, 'S2').data.locked = true;
      const out = expandJobTreeDeletion([byId(live, 'B')], live);
      assert.deepStrictEqual(ids(out), ['B', 'S1', 'R1', 'R2', 'c1', 'c2', 'c3']);
    },
  },
  {
    name: 'expandJobTreeDeletion keeps a locked descendant card but still adds its unlocked siblings',
    run: async () => {
      const live = tree();
      byId(live, 'c2').data.locked = true;
      const out = expandJobTreeDeletion([byId(live, 'R1')], live);
      assert.deepStrictEqual(ids(out), ['R1', 'c1']);
    },
  },
  {
    name: 'expandJobTreeDeletion terminates on a cyclic childIds graph',
    run: async () => {
      const live = [
        group('A', 'band', ['B', 'A']),
        group('B', 'salary', ['A', 'c1', 'B']),
        card('c1'),
      ];
      const out = expandJobTreeDeletion([byId(live, 'A')], live);
      assert.deepStrictEqual(ids(out), ['A', 'B', 'c1']);
    },
  },
  {
    name: 'expandJobTreeDeletion skips child ids that name no live node',
    run: async () => {
      const live = tree();
      byId(live, 'R1').data.childIds = ['ghost', 'c1', 'c2'];
      const out = expandJobTreeDeletion([byId(live, 'R1')], live);
      assert.deepStrictEqual(ids(out), ['R1', 'c1', 'c2']);
    },
  },
  {
    name: 'expandJobTreeDeletion does not duplicate a descendant that was also requested',
    run: async () => {
      const live = tree();
      const requested = [byId(live, 'B'), byId(live, 'S1')];
      const out = expandJobTreeDeletion(requested, live);
      assert.deepStrictEqual(ids(out), ['B', 'S1', 'S2', 'R1', 'R2', 'R3', 'c1', 'c2', 'c3', 'c4']);
      assert.strictEqual(new Set(ids(out)).size, out.length, 'no id appears twice');
      assert(out[1] === requested[1], 'the requested descendant stays at its requested position');
    },
  },
  {
    name: 'expandJobTreeDeletion returns the same nodes for non-group requests',
    run: async () => {
      const live = tree();
      const requested = [byId(live, 'c1'), byId(live, 'hub')];
      const out = expandJobTreeDeletion(requested, live);
      assert.deepStrictEqual(ids(out), ['c1', 'hub']);
      assert(out[0] === requested[0] && out[1] === requested[1], 'same object references');
    },
  },
  {
    name: 'useCanvasOSDeletion expands the request with expandJobTreeDeletion before the locked filter',
    run: async () => {
      const source = readSource('../../shared/src/hooks/useCanvasOSDeletion.js');
      assert(/import \{ emptiedJobTreeGroups, expandJobTreeDeletion \} from '\.\.\/nodes\/jobsearch\/buildJobTree\.js';/.test(source),
        'expandJobTreeDeletion is imported from buildJobTree');
      const start = source.indexOf('const onBeforeDelete');
      assert(start >= 0, 'onBeforeDelete is defined');
      const callIndex = source.indexOf('expandJobTreeDeletion(', start);
      const lockedIndex = source.indexOf('const lockedIds', start);
      assert(callIndex > start, 'expandJobTreeDeletion is called inside onBeforeDelete');
      assert(lockedIndex > start, 'the locked filter is inside onBeforeDelete');
      assert(callIndex < lockedIndex, 'the cascade runs before the locked filter');
      // Groups the deletion leaves with no card join the same request, so their
      // edges, the lock filter and the cleanup all see them.
      const emptiedIndex = source.indexOf('emptiedJobTreeGroups(cascadedNodes.filter(node => !node?.data?.locked)', start);
      assert(emptiedIndex > callIndex && emptiedIndex < lockedIndex, 'emptied groups are found after the cascade and before the locked filter');
      assert(source.includes('isPersonDeletion: (node) => !isJobCardDisplayRemoval(node?.id)'), 'a Board replacing its own cards empties no group');
      assert(source.includes('const requestedNodes = emptiedGroups.length > 0 ? [...cascadedNodes, ...emptiedGroups] : cascadedNodes;'), 'the emptied groups are deleted with the cards');
    },
  },
  {
    name: 'expandJobTreeDeletion keeps a requested group but cascades nothing when skipCascadeFrom is true',
    run: async () => {
      const live = tree();
      const requested = [byId(live, 'B')];
      const out = expandJobTreeDeletion(requested, live, { skipCascadeFrom: (node) => node.id === 'B' });
      assert.deepStrictEqual(ids(out), ['B']);
      assert(out[0] === requested[0], 'the requested group keeps its identity');
    },
  },
  {
    name: 'expandJobTreeDeletion still cascades when skipCascadeFrom is false or omitted',
    run: async () => {
      const live = tree();
      const expected = ['S1', 'R1', 'R2', 'c1', 'c2', 'c3'];
      const withFalse = expandJobTreeDeletion([byId(live, 'S1')], live, { skipCascadeFrom: () => false });
      assert.deepStrictEqual(ids(withFalse), expected);
      const withEmpty = expandJobTreeDeletion([byId(live, 'S1')], live, {});
      assert.deepStrictEqual(ids(withEmpty), expected);
      const omitted = expandJobTreeDeletion([byId(live, 'S1')], live);
      assert.deepStrictEqual(ids(omitted), expected);
      const other = expandJobTreeDeletion([byId(live, 'S1')], live, { skipCascadeFrom: (node) => node.id === 'B' });
      assert.deepStrictEqual(ids(other), expected);
    },
  },
  {
    name: 'beginJobCardDisplayRemoval tracks groups in a separate registry released by the returned function',
    run: async () => {
      const g = group('reg-g', 'role', ['reg-c']);
      const c = card('reg-c');
      const release = beginJobCardDisplayRemoval([g, c]);
      assert.strictEqual(isJobTreeDisplayRemoval(g.id), true);
      assert.strictEqual(isJobCardDisplayRemoval(g.id), false);
      assert.strictEqual(isJobCardDisplayRemoval(c.id), true);
      assert.strictEqual(isJobTreeDisplayRemoval(c.id), false);
      release();
      assert.strictEqual(isJobTreeDisplayRemoval(g.id), false);
      assert.strictEqual(isJobCardDisplayRemoval(c.id), false);
    },
  },
  {
    name: 'a display replacement of groups does not cascade into the preserved cards',
    run: async () => {
      const live = tree();
      const groups = live.filter((n) => n.type === 'jobgroup');
      const release = beginJobCardDisplayRemoval(groups);
      const skipCascadeFrom = (node) => isJobTreeDisplayRemoval(node?.id);
      try {
        const out = expandJobTreeDeletion(groups, live, { skipCascadeFrom });
        assert.deepStrictEqual(ids(out), ['B', 'S1', 'S2', 'R1', 'R2', 'R3']);
        assert.deepStrictEqual(out.filter((n) => n.type === 'jobcard').map((n) => n.id), []);
      } finally {
        release();
      }
      // Once released, a user deleting the same group cascades again.
      const userOut = expandJobTreeDeletion([byId(live, 'R1')], live, { skipCascadeFrom });
      assert.deepStrictEqual(ids(userOut), ['R1', 'c1', 'c2']);
    },
  },
  {
    name: 'hubCardFilterWithOverrides keeps cardFloor and applies only defined overrides',
    run: async () => {
      const hub = { sourceFilter: 'indeed', scoreThreshold: 40, showReviewCards: true };
      const none = hubCardFilterWithOverrides(hub, {});
      assert.strictEqual(none.cardFloor, 70);
      assert.strictEqual(none.sourceFilter, 'indeed');
      assert.strictEqual(none.scoreThreshold, 40);
      assert.strictEqual(none.showReviewCards, true);
      const over = hubCardFilterWithOverrides(hub, { sourceFilter: null, scoreThreshold: 0, showReviewCards: false });
      assert.strictEqual(over.sourceFilter, null, 'null source override is honored');
      assert.strictEqual(over.scoreThreshold, 0, 'zero threshold override is honored');
      assert.strictEqual(over.showReviewCards, false);
      assert.strictEqual(over.cardFloor, 70);
      assert.strictEqual(hubCardFilterWithOverrides(hub).cardFloor, 70);
    },
  },
  {
    name: 'computeJobTreeView with the override filter hides a group holding only below-70 cards',
    run: async () => {
      const live = [
        { id: 'hub', type: 'jobboard', position: { x: 0, y: 0 }, data: {} },
        group('Glow', 'role', ['low']),
        group('Ghigh', 'role', ['high']),
        card('low', 'hub', { matchScore: 55 }),
        card('high', 'hub', { matchScore: 80 }),
      ];
      const hidden = (nodes, id) => !!byId(nodes, id).hidden;
      const withFloor = computeJobTreeView(live, 'hub', hubCardFilterWithOverrides({}, { scoreThreshold: 0 }));
      assert.strictEqual(hidden(withFloor, 'low'), true, 'below-70 card hidden');
      assert.strictEqual(hidden(withFloor, 'Glow'), true, 'group of only below-70 cards hidden');
      assert.strictEqual(hidden(withFloor, 'Ghigh'), false, 'group with a 70+ card stays');
      const floorless = computeJobTreeView(live, 'hub', { sourceFilter: null, scoreThreshold: 0, showReviewCards: true });
      assert.strictEqual(hidden(floorless, 'Glow'), false, 'old floor-less filter leaves the group visible');
    },
  },
];
