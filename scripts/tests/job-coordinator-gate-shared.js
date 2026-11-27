import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canConnectCoordinatorEdge, canDetachCoordinatorEdges, hasUnfinishedJobRunWork } from '../../shared/src/utils/jobCoordinatorConnection.js';
import { appRoleAllowsModule } from '../../shared/src/utils/appRoleRules.js';
import { NODE_FACTORIES, cloneNode } from '../../shared/src/utils/nodeFactory.js';
import { sanitizeNodesForSave } from '../../shared/src/utils/serializationUtils.js';
import { isNestedStartupRecoveryCandidate, createWorkspaceStartupRecoveryCoordinator } from '../../shared/src/utils/workspaceStartupRecovery.js';
import { collectDeletedJobAnalysisDiscards } from '../../shared/src/utils/canvasInteractions.js';
import { hasActiveExternalRunState } from '../../shared/src/utils/undoNonRestorableState.js';
import { getAbsorptionRejection } from '../../shared/src/utils/nestedCanvasAbsorption.js';

const node = (id, type, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source, target) => ({ id: `${source}-${target}`, source, target });
const on = { enabled: true };
const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

export default [
  {
    name: 'coordinator edges: untouched when no coordinator is involved, refused when gated off',
    async run() {
      const nodes = [node('a', 'jobhub'), node('b', 'jobboardlink'), node('c', 'jobcoordinator')];
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'a', target: 'b' }, nodes, [], { enabled: false }), { ok: true });
      const off = canConnectCoordinatorEdge({ source: 'c', target: 'a' }, nodes, [], { enabled: false });
      assert.equal(off.ok, false);
      assert.ok(off.label);
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'c', target: 'a' }, nodes, [], on), { ok: true });
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'b', target: 'c' }, nodes, [], on), { ok: true });
    },
  },
  {
    name: 'coordinator edges: kinds, single coordinator per member, unfinished work',
    async run() {
      const nodes = [
        node('a', 'jobhub'), node('c1', 'jobcoordinator'), node('c2', 'jobcoordinator'),
        node('board', 'jobboard'), node('busy', 'jobhub', { hubState: 'sources-ready' }),
        node('running', 'jobcoordinator', { hubState: 'searching' }),
      ];
      assert.equal(canConnectCoordinatorEdge({ source: 'c1', target: 'c2' }, nodes, [], on).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'c1', target: 'board' }, nodes, [], on).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'c2', target: 'a' }, nodes, [edge('c1', 'a')], on).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'a', target: 'c1' }, nodes, [edge('c1', 'a')], on).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'c1', target: 'busy' }, nodes, [], on).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'running', target: 'a' }, nodes, [], on).ok, false);
    },
  },
  {
    name: 'detaching a member is refused only while the coordinator run is unfinished',
    async run() {
      const e = edge('c', 'a');
      const idle = [node('c', 'jobcoordinator', { hubState: 'done' }), node('a', 'jobhub')];
      const running = [node('c', 'jobcoordinator', { hubState: 'sources-ready' }), node('a', 'jobhub')];
      assert.deepEqual(canDetachCoordinatorEdges([e], idle, on), { ok: true });
      assert.equal(canDetachCoordinatorEdges([e], running, on).ok, false);
      assert.deepEqual(canDetachCoordinatorEdges([e], running, { enabled: false }), { ok: true });
      assert.deepEqual(canDetachCoordinatorEdges([e], running, { ...on, deletedNodeIds: ['a'] }), { ok: true });
      const board = [node('c', 'jobcoordinator', { hubState: 'searching' }), node('l', 'jobboardlink')];
      assert.deepEqual(canDetachCoordinatorEdges([edge('c', 'l')], board, on), { ok: true });
    },
  },
  {
    name: 'unfinished run work predicate',
    async run() {
      for (const data of [{ hubState: 'searching' }, { hubState: 'paused' }, { pendingJobs: [{}] }, { providerPhaseAwaitingResume: true }, { manualAiResume: { runId: 'r' } }]) {
        assert.equal(hasUnfinishedJobRunWork(data), true, JSON.stringify(data));
      }
      for (const data of [undefined, {}, { hubState: 'done', pendingJobs: [] }, { hubState: 'empty' }]) {
        assert.equal(hasUnfinishedJobRunWork(data), false);
      }
    },
  },
  {
    name: 'gate removed: role rules allow the module and the factory always builds it',
    async run() {
      assert.equal(appRoleAllowsModule('job-search', 'jobcoordinator'), true);
      assert.equal(appRoleAllowsModule('job-board', 'jobcoordinator'), false);
      const previous = globalThis.window;
      try {
        // No flag of any kind decides this any more, so a window without featureFlags builds one too.
        for (const electronAPI of [{}, { featureFlags: { jobCoordinator: false } }]) {
          globalThis.window = { electronAPI };
          const created = NODE_FACTORIES.jobcoordinator({ x: 1, y: 2 });
          assert.equal(created.type, 'jobcoordinator');
          assert.equal(created.data.hubState, 'empty');
        }
      } finally {
        if (previous === undefined) delete globalThis.window; else globalThis.window = previous;
      }
    },
  },
  {
    name: 'cloning a coordinator clears its run state and members',
    async run() {
      const original = node('c', 'jobcoordinator', {
        hubState: 'sources-ready', jobRunId: 'run', members: [{ memberId: 'a' }], pendingJobs: [{}], scoredJobs: [{ title: 'x' }], locked: true,
        collectionLimits: { pagesPerPlatform: 2 },
      });
      const clone = cloneNode(original);
      assert.notEqual(clone.id, 'c');
      assert.equal(clone.data.hubState, 'empty');
      for (const key of ['jobRunId', 'members', 'pendingJobs', 'scoredJobs']) assert.equal(key in clone.data, false, key);
      assert.equal(clone.data.locked, false);
      assert.deepEqual(clone.data.collectionLimits, { pagesPerPlatform: 2 });
    },
  },
  {
    name: 'a saved coordinator stuck in a processing state resets like a Job Search',
    async run() {
      const saved = sanitizeNodesForSave([node('c', 'jobcoordinator', { hubState: 'searching' })]);
      assert.equal(saved[0].data.hubState, 'empty');
      const keep = sanitizeNodesForSave([
        node('c', 'jobcoordinator', { hubState: 'sources-ready' }),
        node('s', 'jobsourcecard', { hubId: 'c', persistedProgress: { status: 'done' } }),
      ]);
      assert.equal(keep.length, 2);
    },
  },
  {
    name: 'coordinator owns analysis discards, undo run guards, and absorption fences',
    async run() {
      const nodes = [node('c', 'jobcoordinator', { jobRunId: 'run-1' })];
      assert.equal(collectDeletedJobAnalysisDiscards(nodes, '/x.canvas', 5)[0]?.nodeId, 'c');
      assert.equal(hasActiveExternalRunState([node('c', 'jobcoordinator', { hubState: 'searching' })]), true);
      assert.equal(hasActiveExternalRunState([node('c', 'jobcoordinator', { hubState: 'empty' })]), false);
      assert.deepEqual(getAbsorptionRejection([node('c', 'jobcoordinator', { hubState: 'searching' })], { data: {} }), { kind: 'reject', label: 'Finish the run first' });
    },
  },
  {
    name: 'startup recovery: a coordinator is only ever planned for mounted recovery',
    async run() {
      assert.equal(isNestedStartupRecoveryCandidate(node('c', 'jobcoordinator', { jobRunId: 'r' })), true);
      assert.equal(isNestedStartupRecoveryCandidate(node('c', 'jobcoordinator', {})), false);
      let continuationsListed = 0;
      const coordinator = createWorkspaceStartupRecoveryCoordinator({
        listJobContinuations: async () => { continuationsListed += 1; return []; },
        peekJobRun: async ({ nodeId }) => ({ found: true, incomplete: true, nodeId, runId: 'run-9', autoResumeEligible: true }),
      });
      const planned = await coordinator.discover({
        canvasFilePath: '/tmp/x.canvas',
        rootNodes: [node('g', 'group', { canvasData: { nodes: [node('c', 'jobcoordinator', { jobRunId: 'run-9', resumeProfile: {} })], edges: [] } })],
      });
      assert.equal(planned.length, 1);
      assert.equal(planned[0].state, 'awaiting-mounted-recovery');
      assert.equal(planned[0].request, undefined);
      assert.equal(continuationsListed, 0);
    },
  },
  {
    name: 'gate removed in main and preload; the Coordinator wiring remains',
    async run() {
      for (const file of ['shared/electron/main.js', 'shared/electron/preload.js', 'shared/electron/ipc/jobCoordinatorRegistry.js',
        'apps/job-search/electron/ipc/jobs/coordinatorRun.js', 'apps/job-search/electron/ipc/jobs/searchHandlers.js',
        'apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js']) {
        const text = read(file);
        assert.equal(text.includes('INFINITE_CANVAS_COORDINATOR'), false, `${file} must not read the gate`);
        assert.equal(text.includes('--job-coordinator'), false, `${file} must not pass the gate flag`);
        assert.equal(text.includes('coordinator-disabled'), false, `${file} must not refuse as disabled`);
        assert.equal(text.includes('isCoordinatorGateOn') || text.includes('jobCoordinatorGateOn'), false, `${file} must not call a gate`);
      }
      const preload = read('shared/electron/preload.js');
      assert.equal(preload.includes('featureFlags'), false);
      assert.match(preload, /publishJobCoordinator: \(args\) => ipcRenderer\.invoke\('publish-job-coordinator', args\)/);
      assert.match(read('shared/src/hooks/useCanvasActions.js'), /canConnectCoordinatorEdge/);
      assert.match(read('shared/src/Canvas.jsx'), /canDetachCoordinatorEdges/);
      assert.match(read('apps/job-search/src/nodeTypes.js'), /jobcoordinator: JobCoordinatorNode/);
    },
  },
];
