import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planCutMove } from '../../shared/src/utils/cutMove.js';
import { copyLossNotice, withoutModuleLinks } from '../../shared/src/utils/copyLossNotice.js';
import { discardDeletedJobAnalysisSnapshots, discardDeletedJobRuns } from '../../shared/src/utils/canvasInteractions.js';
import { removeNodesFromActiveLevel, removeNodesFromStack } from '../../shared/src/utils/navigationUtils.js';
import {
  clearJobAnalysisOperationAuthority, jobAnalysisOperationAuthorityReceipt, withCurrentJobAnalysisOperationAuthority,
} from '../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';

const at = (id, type, x, data = {}, extra = {}) => ({ id, type, position: { x, y: 0 }, data, ...extra });
const link = at('search-1', 'jobhublink', 0, { linkedApp: 'job-search' });
const board = at('board-1', 'jobboard', 100, { hubState: 'done', resultCount: 2 });
const cards = [
  at('group-1', 'jobgroup', 200, { hubId: 'board-1', childIds: ['card-1', 'card-2'] }),
  at('card-1', 'jobcard', 300, { hubId: 'board-1' }, { hidden: true }),
  at('card-2', 'jobcard', 300, { hubId: 'board-1' }, { hidden: true }),
];
const edges = [{ id: 'e1', source: 'board-1', target: 'search-1' }, { id: 'e2', source: 'board-1', target: 'group-1' },
  { id: 'e3', source: 'board-1', target: 'note' }];
const sub = () => at('sub', 'group', 0, { canvasData: { nodes: [link, board, ...cards, at('note', 'text', 0)], edges, drawings: [] } });
const center = { x: 1000, y: 500 };

export default [
  {
    name: 'cut and paste: a Job Board moves out of a sub-canvas with every card, its ids and its connections',
    run() {
      const root = [sub()];
      const plan = planCutMove({ ids: ['search-1', 'board-1'], nodes: root, edges: [], center });
      assert.equal(plan.ok, true);
      assert.deepEqual([...plan.movedIds].sort(), ['board-1', 'card-1', 'card-2', 'group-1', 'search-1']);
      assert.deepEqual(plan.edges.map(edge => edge.id), ['e1', 'e2']);
      assert.equal(plan.cutEdgeCount, 1);
      const before = Object.fromEntries([link, board, ...cards].map(node => [node.id, node.position.x]));
      const shift = plan.moved[0].position.x - before[plan.moved[0].id];
      assert.ok(plan.moved.every(node => node.position.x - before[node.id] === shift), 'the layout is kept');
      const left = removeNodesFromActiveLevel(root, plan.movedIds)[0].data.canvasData;
      assert.deepEqual(left.nodes.map(node => node.id), ['note'], 'nothing is left behind twice');
      assert.deepEqual(left.edges, []);
    },
  },
  {
    name: 'cut and paste: items move down into a sub-canvas, read from the live level and not an old copy',
    run() {
      const stack = [{ nodeId: 'sub', nodes: [at('sub', 'group', 0, { canvasData: { nodes: [at('old', 'text', 0)], edges: [] } }), at('note', 'text', 0)], edges: [] }];
      const plan = planCutMove({ ids: ['note'], nodes: [], edges: [], stack, center });
      assert.equal(plan.ok, true);
      assert.deepEqual(removeNodesFromStack(stack, plan.movedIds)[0].nodes.map(node => node.id), ['sub']);
      assert.equal(planCutMove({ ids: ['old'], nodes: [], edges: [], stack, center }).ok, false, 'the dived-into copy is stale');
      assert.equal(planCutMove({ ids: ['sub'], nodes: [], edges: [], stack, center }).reason, 'A canvas cannot be pasted inside itself.');
    },
  },
  {
    name: 'cut and paste: locked, running or missing items are refused, and a same-level paste only repositions',
    run() {
      const run = nodes => planCutMove({ ids: ['board-1'], nodes, edges, center });
      assert.deepEqual([run([]).ok, run([]).gone], [false, true]);
      assert.match(run([board, { ...cards[0], data: { ...cards[0].data, locked: true } }]).reason, /Unlock/u);
      assert.match(planCutMove({ ids: ['hub'], nodes: [at('hub', 'jobhub', 0, { hubState: 'searching' })], edges: [], center }).reason, /run/u);
      const same = run([board, ...cards]);
      assert.equal(same.sameLevel, true);
      assert.deepEqual([same.edges, same.cutEdgeCount], [[], 0]);
    },
  },
  {
    name: 'copies: a Board copied without its cards and a box for the other app are both reported',
    run() {
      const ids = new Map([['board-1', 'copy']]);
      const lost = copyLossNotice([link, board], [{ ...board, id: 'copy', data: { hubState: 'empty' } }], ids);
      assert.match(lost.description, /none of the job cards/u);
      assert.match(lost.description, /not connected to the other app/u);
      assert.match(lost.description, /Cut/u);
      assert.ok(copyLossNotice([sub()], [], ids));
      const inner = withoutModuleLinks([link, sub()])[0].data.canvasData;
      assert.ok(!inner.nodes.some(node => node.id === 'search-1') && inner.edges.every(edge => edge.id !== 'e1'), 'no dead box inside a copied canvas');
      assert.equal(copyLossNotice([board], [{ ...board, id: 'copy' }], ids), null);
    },
  },
  {
    name: 'deleting a Job Search: both cleanups carry one current clear receipt, so neither is refused',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-delete-'));
      const canvas = path.join(dir, 'canvas.json');
      fs.writeFileSync(canvas, '{}');
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
      let clears = 0;
      const kinds = [];
      const failures = [];
      const admitted = async ({ canvasFilePath, nodeId, operationAuthority }, kind) => {
        const receipt = jobAnalysisOperationAuthorityReceipt(operationAuthority);
        if (receipt?.semanticBase.kind !== 'clear') return { success: true, ok: false, operationAuthorityMismatch: true };
        const result = await withCurrentJobAnalysisOperationAuthority(
          { canvasFilePath, hubId: nodeId, ...receipt, allowRevoked: true }, async () => true);
        kinds.push(kind);
        return { success: true, ok: result.admitted === true };
      };
      Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: {
        clearJobAnalysisOperation: async (args) => { clears += 1; return { success: true, ...await clearJobAnalysisOperationAuthority(args) }; },
        discardJobRun: args => admitted(args, 'run'),
        discardJobAnalysisSnapshot: args => admitted(args, 'analysis'),
      } } });
      try {
        const hubs = [{ id: 'hub-1', type: 'jobhub', data: { jobRunId: 'run-1' } }];
        const failed = (...args) => failures.push(args);
        discardDeletedJobRuns(hubs, canvas, failed);
        discardDeletedJobAnalysisSnapshots(hubs, canvas, failed);
        for (let i = 0; i < 100 && kinds.length < 2 && failures.length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 10));
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.deepEqual(failures, []);
        assert.deepEqual([clears, kinds.sort()], [1, ['analysis', 'run']]);
        assert.match(fs.readFileSync(new URL('../../shared/src/hooks/useCanvasActions.js', import.meta.url), 'utf8'),
          /cleanupCanvasPath = depth === 0 \? null : canvasFilePath/u, 'clearing the root canvas leaves the saved file and its recovery alone');
        discardDeletedJobAnalysisSnapshots(hubs, null, failed);
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.deepEqual([clears, failures], [1, []], 'an unsaved canvas has nothing to clear and raises no warning');
        globalThis.window.electronAPI.clearJobAnalysisOperation = async () => ({ success: true, cleared: false, reason: 'refused' });
        discardDeletedJobAnalysisSnapshots(hubs, canvas, failed);
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.match(failures[0][0].message, /refused/u, 'a refused clearance is still reported');
      } finally {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else delete globalThis.window;
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'packaging: the save helper is unpacked from where each app is really compiled',
    run() {
      const { build } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
      // electron-builder matches source paths, which now start with build-output/<app>/.
      assert.deepEqual(build.asarUnpack, ['**/dist-electron/workspaceSaveWorker.js']);
    },
  },
];
