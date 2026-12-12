import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canConnectCoordinatorEdge, canDetachCoordinatorEdges, hasUnfinishedJobRunWork } from '../../shared/src/utils/jobCoordinatorConnection.js';
import { appRoleAllowsModule } from '../../shared/src/utils/appRoleRules.js';
import { NODE_FACTORIES, cloneNode } from '../../shared/src/utils/nodeFactory.js';
import { sanitizeNodesForSave } from '../../shared/src/utils/serializationUtils.js';
import { isNestedStartupRecoveryCandidate, createWorkspaceStartupRecoveryCoordinator } from '../../shared/src/utils/workspaceStartupRecovery.js';
import { collectDeletedJobAnalysisDiscards } from '../../shared/src/utils/canvasInteractions.js';
import { hasActiveExternalRunState, mergeNonRestorableEdgesFromLive } from '../../shared/src/utils/undoNonRestorableState.js';
import { planCutMove } from '../../shared/src/utils/cutMove.js';
import { getAbsorptionRejection, buildGroupHoverState } from '../../shared/src/utils/nestedCanvasAbsorption.js';

const node = (id, type, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
const edge = (source, target) => ({ id: `${source}-${target}`, source, target });
const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

export default [
  {
    name: 'coordinator edges: untouched when no coordinator is involved, and no option can switch the rules off',
    async run() {
      const nodes = [node('a', 'jobhub'), node('b', 'jobboardlink'), node('c', 'jobcoordinator')];
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'a', target: 'b' }, nodes, []), { ok: true });
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'c', target: 'a' }, nodes, []), { ok: true });
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'b', target: 'c' }, nodes, []), { ok: true });
      // The old `enabled: false` option is gone: a Coordinator pair is judged by the topology rules always.
      assert.equal(canConnectCoordinatorEdge({ source: 'c', target: 'c2' }, [...nodes, node('c2', 'jobcoordinator')], [], { enabled: false }).ok, false);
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
      assert.equal(canConnectCoordinatorEdge({ source: 'c1', target: 'c2' }, nodes, []).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'c1', target: 'board' }, nodes, []).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'c2', target: 'a' }, nodes, [edge('c1', 'a')]).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'a', target: 'c1' }, nodes, [edge('c1', 'a')]).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'c1', target: 'busy' }, nodes, []).ok, false);
      assert.equal(canConnectCoordinatorEdge({ source: 'running', target: 'a' }, nodes, []).ok, false);
    },
  },
  {
    name: 'detaching a member is refused only while the coordinator run is unfinished',
    async run() {
      const e = edge('c', 'a');
      const idle = [node('c', 'jobcoordinator', { hubState: 'done' }), node('a', 'jobhub')];
      const running = [node('c', 'jobcoordinator', { hubState: 'sources-ready' }), node('a', 'jobhub')];
      assert.deepEqual(canDetachCoordinatorEdges([e], idle), { ok: true });
      assert.equal(canDetachCoordinatorEdges([e], running).ok, false);
      assert.deepEqual(canDetachCoordinatorEdges([e], running, { deletedNodeIds: ['a'] }), { ok: true });
      const board = [node('c', 'jobcoordinator', { hubState: 'searching' }), node('l', 'jobboardlink')];
      assert.deepEqual(canDetachCoordinatorEdges([edge('c', 'l')], board), { ok: true });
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
    name: 'a saved run or a pre-search manual AI marker counts as unfinished work',
    async run() {
      assert.equal(hasUnfinishedJobRunWork({ savedRunId: 'r1' }), true);
      assert.equal(hasUnfinishedJobRunWork({ manualAiPreSearch: { runId: 'r' } }), true);
      assert.equal(hasUnfinishedJobRunWork({ savedRunId: null, hubState: 'done' }), false);
    },
  },
  {
    name: 'attach and detach are refused while the coordinator has a saved run',
    async run() {
      const build = (savedRunId) => [node('c', 'jobcoordinator', { hubState: 'done', savedRunId }), node('a', 'jobhub', { hubState: 'done' })];
      const saved = build('r1');
      assert.equal(canConnectCoordinatorEdge({ source: 'c', target: 'a' }, saved, []).ok, false);
      assert.equal(canDetachCoordinatorEdges([edge('c', 'a')], saved).ok, false);
      const cleared = build(null);
      assert.deepEqual(canConnectCoordinatorEdge({ source: 'c', target: 'a' }, cleared, []), { ok: true });
      assert.deepEqual(canDetachCoordinatorEdges([edge('c', 'a')], cleared), { ok: true });
    },
  },
  {
    name: 'undo and redo cannot change member edges of a coordinator with a saved run',
    async run() {
      const nodesFor = (savedRunId) => [node('c', 'jobcoordinator', { hubState: 'done', savedRunId }), node('a', 'jobhub'), node('b', 'jobhub'), node('x', 'note')];
      const live = [edge('c', 'a'), edge('a', 'x')];
      const history = [edge('c', 'b'), edge('b', 'x')];
      const busy = nodesFor('r1');
      const merged = mergeNonRestorableEdgesFromLive(history, live, busy, busy).map(e => e.id).sort();
      assert.deepEqual(merged, ['b-x', 'c-a']);
      const idle = nodesFor(null);
      const restored = mergeNonRestorableEdgesFromLive(history, live, idle, idle).map(e => e.id).sort();
      assert.deepEqual(restored, ['b-x', 'c-b']);
    },
  },
  {
    name: 'cutting a member jobhub to another level is refused while the coordinator has a saved run',
    async run() {
      const plan = (savedRunId) => planCutMove({
        ids: ['a'],
        nodes: [node('other', 'note')],
        edges: [],
        stack: [{ nodeId: 'g', nodes: [node('c', 'jobcoordinator', { hubState: 'done', savedRunId }), node('a', 'jobhub')], edges: [edge('c', 'a')] }],
        center: { x: 0, y: 0 },
      });
      const refused = plan('r1');
      assert.equal(refused.ok, false);
      assert.equal(refused.reason, 'Wait for the Coordinator’s run to finish before disconnecting a Job Search');
      const allowed = plan(null);
      assert.equal(allowed.ok, true);
      assert.equal(allowed.cutEdgeCount, 1);
    },
  },
  {
    name: 'dragging a member jobhub into a sub-canvas shows a reject cue while the coordinator has a saved run',
    async run() {
      const hover = (savedRunId) => {
        const nodes = [node('c', 'jobcoordinator', { hubState: 'done', savedRunId }), node('a', 'jobhub'), node('g', 'group', { canvasData: { nodes: [], edges: [] } })];
        return buildGroupHoverState([nodes[1]], nodes[2], nodes, [edge('c', 'a')]);
      };
      assert.deepEqual(hover('r1'), { kind: 'reject', label: 'Wait for the Coordinator’s run to finish before disconnecting a Job Search' });
      assert.notEqual(hover(null).kind, 'reject');
    },
  },
  {
    name: 'savedRunId survives saving and the Stop path writes it',
    async run() {
      const saved = sanitizeNodesForSave([node('c', 'jobcoordinator', { hubState: 'done', savedRunId: 'r1' })]);
      assert.equal(saved[0].data.savedRunId, 'r1');
      assert.match(read('shared/src/utils/undoNonRestorableState.js'), /'runMembers',\s*'savedRunId'/u);
      const hook = read('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js');
      assert.match(hook, /const stoppedRunId = acknowledgement\?\.runId \|\| jobRunIdRef\.current/u);
      assert.match(hook, /savedRunId: stoppedRunId/u);
      assert.match(hook, /const savedRunId = own\?\.runId \|\| null;/u);
      assert.match(hook, /!== savedRunId\) write\(\{ savedRunId \}\)/u);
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
  {
    name: 'scraping starts only from the Coordinator: searchJobs( is called from useCoordinatorRun.js and nowhere else in the renderer',
    async run() {
      const callers = [];
      const walk = (dir) => {
        for (const entry of fs.readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true })) {
          const rel = `${dir}/${entry.name}`;
          if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(rel); continue; }
          if (!/\.(js|jsx)$/u.test(entry.name)) continue;
          const lines = read(rel).split('\n');
          // Comments may mention the name; only a call counts.
          if (lines.some(line => /\bsearchJobs\??\.?\(/u.test(line) && !/^\s*(\/\/|\*|\/\*)/u.test(line))) callers.push(rel);
        }
      };
      for (const dir of ['apps/job-search/src', 'apps/job-board/src', 'shared/src']) {
        try { walk(dir); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      }
      assert.deepEqual(callers, ['apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js']);
    },
  },
  {
    name: 'no renderer gate reader remains, and a Coordinator is always offered',
    async run() {
      for (const file of ['shared/src/utils/nodeFactory.js', 'shared/src/Canvas.jsx', 'shared/src/hooks/useCanvasActions.js',
        'shared/src/components/sidebar/JobsTab.jsx', 'apps/job-search/src/nodes/JobSearchNode.jsx', 'apps/job-search/src/nodes/JobSourceCardNode.jsx',
        'apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js']) {
        const text = read(file);
        assert.equal(text.includes('isJobCoordinatorEnabled'), false, `${file} must not read the gate`);
        assert.equal(text.includes('featureFlags'), false, `${file} must not read feature flags`);
        assert.equal(text.includes('ownerIsCoordinatorMember'), false, `${file} must not send the removed owner flag`);
      }
      assert.equal(read('shared/src/utils/jobCoordinatorPlan.js').includes('isJobCoordinatorEnabled'), false);
      assert.match(read('shared/src/components/sidebar/JobsTab.jsx'), /appAllowsModule\('jobcoordinator'\) && <DraggableModuleCard/u);
    },
  },
];
