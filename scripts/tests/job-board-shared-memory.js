import assert from 'node:assert/strict';
import {
  unionKeys, diffKeys, originIdsOfCard, isOrphanOriginCard, orphanOriginCards, mergeKeptCards, planDeletionSync,
} from '../../apps/job-board/src/nodes/jobboard/jobBoardSharedMemory.js';

const card = (id, data) => ({ id, type: 'jobcard', data: { hubId: 'board', ...data } });
const nodes = [{ id: 'board' }, { id: 'alive' }];

export default [
  {
    name: 'unionKeys and diffKeys',
    run() {
      assert.deepEqual(unionKeys(['a', 'b'], ['b', 'c', '', 5], null), ['a', 'b', 'c']);
      assert.deepEqual(diffKeys(['a', 'b'], ['b', 'c']), { added: ['c'], removed: ['a'] });
      assert.deepEqual(diffKeys(undefined, ['x']), { added: ['x'], removed: [] });
    },
  },
  {
    name: 'planDeletionSync publishes on first mount, never removes; later diffs add and remove',
    run() {
      assert.deepEqual(planDeletionSync(undefined, ['a', 'b'], true), { add: ['a', 'b'], remove: [] });
      assert.deepEqual(planDeletionSync(['z'], ['a'], true), { add: ['a'], remove: [] });
      assert.deepEqual(planDeletionSync(['a', 'b'], ['b', 'c']), { add: ['c'], remove: ['a'] });
      assert.deepEqual(planDeletionSync(['a'], ['a']), { add: [], remove: [] });
    },
  },
  {
    name: 'orphan origin cards',
    run() {
      assert.deepEqual(originIdsOfCard(card('c', { originHubId: 'h', originMemberId: 'm#pass1' })), ['h', 'm']);
      assert.equal(isOrphanOriginCard(card('c1', { originHubId: 'gone' }), nodes, 'board'), true);
      assert.equal(isOrphanOriginCard(card('c2', { originHubId: 'alive' }), nodes, 'board'), false);
      assert.equal(isOrphanOriginCard(card('c3', { originHubId: 'gone', originMemberId: 'alive#p' }), nodes, 'board'), false);
      assert.equal(isOrphanOriginCard(card('c4', { originHubId: 'gone', originMemberId: 'dead#p' }), nodes, 'board'), true);
      assert.equal(isOrphanOriginCard(card('c5', { originHubId: 'gone' }), null, 'board'), false);
      assert.equal(isOrphanOriginCard(card('c6', { originHubId: 'gone' }), [{ id: 'alive' }], 'board'), false);
      assert.equal(isOrphanOriginCard(card('c7', {}), nodes, 'board'), false);
      const orphans = orphanOriginCards([card('c1', { originHubId: 'gone' }), card('c2', { originHubId: 'alive' })], nodes, 'board');
      assert.deepEqual(orphans.map(c => c.id), ['c1']);
      assert.deepEqual(mergeKeptCards([card('c1', {}), card('p', {})], orphans).map(c => c.id), ['c1', 'p']);
    },
  },
  {
    name: 'orphan cards survive with no input modules left; moved modules are not deleted',
    run() {
      const onlyBoard = [{ id: 'board' }];
      const cards = [card('c1', { originHubId: 'gone' }), card('c2', { originHubId: 'gone2' })];
      assert.deepEqual(orphanOriginCards(cards, onlyBoard, 'board').map(c => c.id), ['c1', 'c2']);
      const withMoved = [{ id: 'board' }, { id: 'moved' }];
      assert.deepEqual(orphanOriginCards([card('m1', { originHubId: 'moved' })], withMoved, 'board'), []);
      assert.equal(isOrphanOriginCard({ id: 'g', type: 'jobgroup', data: { originHubId: 'gone' } }, onlyBoard, 'board'), false);
      const both = mergeKeptCards([cards[0]], orphanOriginCards(cards, onlyBoard, 'board'));
      assert.deepEqual(both.map(c => c.id), ['c1', 'c2']);
    },
  },
];
