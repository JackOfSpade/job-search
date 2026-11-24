import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrate, splitLevel } from '../migrate-from-infinite-canvas.mjs';
import { clearAppPresence, isAppRunning, writeAppPresence, APP_PRESENCE_MAX_AGE_MS } from '../../shared/electron/ipc/appPresence.js';
import { getConnectedJobSearchIds, isJobSearchConnectedToBoard } from '../../shared/src/utils/jobBoardSearchSelection.js';
import { loadBoardListingState, boardListingStorePath } from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';

const node = (id, type, data = {}) => ({ id, type, position: { x: 1, y: 2 }, data });
const level = () => ({
  nodes: [
    node('s1', 'jobhub', { hubState: 'done', scoredJobs: [{ title: 'A', company: 'C', url: 'https://x.test/a', source: 'dice', matchScore: 80 }], sourceCoverage: { dice: 1 }, resolvedRoles: ['Engineer'], manualAiResume: { runId: 'r' } }),
    node('b1', 'jobboard', { hubState: 'done', boardScanResume: { version: 1 }, combineSignature: 'old' }),
    node('c1', 'jobcard', { hubId: 'b1' }), node('d1', 'document'),
  ],
  edges: [{ id: 'e1', source: 'b1', target: 's1' }, { id: 'e2', source: 'b1', target: 'c1' }], drawings: [],
});

export default [
  {
    name: 'app split move: each app gets its own modules plus a box for the other app\'s, with connections kept',
    run() {
      const { search, board } = splitLevel({ nodes: [node('g', 'group', { canvasData: level() })], edges: [] });
      const s = search.nodes[0].data.canvasData;
      const b = board.nodes[0].data.canvasData;
      assert.deepEqual(s.nodes.map(n => n.type), ['jobhub', 'jobboardlink', 'document']);
      assert.deepEqual(b.nodes.map(n => n.type), ['jobhublink', 'jobboard', 'jobcard', 'document']);
      assert.deepEqual(s.edges.map(e => e.id), ['e1']);
      assert.deepEqual(b.edges.map(e => e.id), ['e1', 'e2']);
      assert.deepEqual(s.nodes[0].data.sourceCoverage, { dice: 1 }, 'the search dates already covered are kept');
      assert.ok(!('scoredJobs' in s.nodes[0].data) && !('manualAiResume' in s.nodes[0].data) && !('boardScanResume' in b.nodes[1].data));
      assert.deepEqual(getConnectedJobSearchIds('b1', b.nodes, b.edges), ['s1'], 'a Board reads a box as its connected search');
      assert.equal(isJobSearchConnectedToBoard('s1', s.nodes, s.edges), true);
    },
  },
  {
    name: 'app split move: reads the source only, seeds a shown Board and refuses to overwrite',
    async run() {
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'app-split-')));
      try {
        const source = path.join(dir, 'canvas.json');
        fs.writeFileSync(source, JSON.stringify(level()));
        fs.writeFileSync(path.join(dir, 'canvas.jobs-history.csv'), 'seen_date,source,company,title,location,url\n');
        const before = fs.readFileSync(source, 'utf8');
        const options = { source, out: dir, shared: path.join(dir, 'shared') };
        await migrate(options);
        assert.equal(fs.readFileSync(source, 'utf8'), before);
        const out = path.join(dir, 'job-board.json');
        assert.notEqual(JSON.parse(fs.readFileSync(out, 'utf8')).nodes.find(n => n.id === 'b1').data.combineSignature, 'old');
        assert.equal((await loadBoardListingState(boardListingStorePath(out, 'b1'))).rows.size, 1);
        await assert.rejects(() => migrate(options), /Refusing to overwrite/u);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'app presence: an app reads as running only with a fresh file and a live process',
    run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-presence-'));
      try {
        assert.equal(isAppRunning(dir, 'job-board'), false);
        writeAppPresence(dir, 'job-board', { pid: 42, now: 1000 });
        assert.equal(isAppRunning(dir, 'job-board', { now: 1001, isAlive: () => true }), true);
        assert.equal(isAppRunning(dir, 'job-board', { now: 1001, isAlive: () => false }), false);
        assert.equal(isAppRunning(dir, 'job-board', { now: 1001 + APP_PRESENCE_MAX_AGE_MS, isAlive: () => true }), false);
        clearAppPresence(dir, 'job-board', { pid: 7 });
        assert.equal(isAppRunning(dir, 'job-board', { now: 1001, isAlive: () => true }), true, 'another process cannot clear it');
        clearAppPresence(dir, 'job-board', { pid: 42 });
        assert.equal(isAppRunning(dir, 'job-board', { now: 1001, isAlive: () => true }), false);
        assert.equal(writeAppPresence(dir, '../evil'), false);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
