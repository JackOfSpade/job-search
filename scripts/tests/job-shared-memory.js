import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeScanEntry, scanMemoryKey } from '../../shared/src/utils/jobSharedMemory.js';
import {
  addBoardDeletions, loadBoardDeletions, loadScanMemory, removeBoardDeletions, saveScanMemory,
} from '../../shared/electron/ipc/jobSharedMemory.js';
import { jobAppBigQueryFolders } from '../../shared/electron/bigquery/bigQueryFolderStore.js';

const US = { city: 'Austin', subdivision: 'TX', country: 'United States' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'job-shared-memory-'));
const canvasIn = dir => path.join(dir, 'canvas.json');

export default [
  {
    name: 'scanMemoryKey ignores title order, case, spaces and duplicates; empty without country or title',
    run() {
      const a = scanMemoryKey(US, ['Data Engineer', ' product manager ', 'data engineer']);
      assert.ok(a);
      assert.equal(scanMemoryKey({ ...US, city: ' Austin ' }, ['PRODUCT MANAGER', 'Data Engineer']), a);
      assert.notEqual(scanMemoryKey({ ...US, city: 'Dallas' }, ['Data Engineer', 'product manager']), a);
      assert.notEqual(scanMemoryKey(US, ['Data Engineer']), a);
      assert.equal(scanMemoryKey({ city: 'Austin' }, ['x']), '');
      assert.equal(scanMemoryKey(US, ['  ', '']), '');
      assert.equal(scanMemoryKey(US, []), '');
    },
  },
  {
    name: 'mergeScanEntry keeps the newer coverage, its ledger and owed listings, later anchors, newest 20 bundles; no mutation',
    run() {
      const a = {
        sourceCoverage: { x: { coverageStartedAt: 1, completedAt: 100 }, y: { coverageStartedAt: 1, completedAt: 500 } },
        sourceReadLedger: { x: { read: 'a' }, y: { read: 'a-y' } },
        sourceOwedListings: { x: ['stale'], y: ['owed-a'] },
        lastCompletedRunAt: 10, lastSearchCoverageStartedAt: 50,
        queryBundles: { k1: { queries: ['a'], savedAt: 5 } },
      };
      const b = {
        sourceCoverage: { x: { coverageStartedAt: 2, completedAt: 200 }, y: { coverageStartedAt: 1, completedAt: 400 } },
        sourceReadLedger: { x: { read: 'b' } },
        sourceOwedListings: { x: ['fresh'], y: ['owed-b'] },
        lastCompletedRunAt: 5, lastSearchCoverageStartedAt: 60,
        queryBundles: { k1: { queries: ['b'], savedAt: 9 } },
      };
      const snapshot = JSON.stringify([a, b]);
      const m = mergeScanEntry(a, b);
      assert.equal(JSON.stringify([a, b]), snapshot);
      assert.equal(m.sourceCoverage.x.completedAt, 200);
      assert.equal(m.sourceCoverage.y.completedAt, 500);
      assert.deepEqual(m.sourceReadLedger.x, { read: 'b' });
      assert.deepEqual(m.sourceReadLedger.y, { read: 'a-y' });
      assert.deepEqual(m.sourceOwedListings.x, ['fresh']);
      assert.deepEqual(m.sourceOwedListings.y, ['owed-a']);
      assert.equal(m.lastCompletedRunAt, 10);
      assert.equal(m.lastSearchCoverageStartedAt, 60);
      assert.deepEqual(m.queryBundles.k1.queries, ['b']);

      const many = {};
      for (let i = 0; i < 30; i += 1) many[`q${i}`] = { queries: [], savedAt: i };
      const capped = mergeScanEntry({ queryBundles: many }, { queryBundles: { extra: { queries: [], savedAt: 1000 } } });
      const keys = Object.keys(capped.queryBundles);
      assert.equal(keys.length, 20);
      assert.ok(keys.includes('extra') && keys.includes('q29') && !keys.includes('q10'));
      assert.deepEqual(mergeScanEntry({}, {}), {});
    },
  },
  {
    name: 'mergeScanEntry keeps the bookmarks of both locations when the newer entry wins',
    run() {
      const a = { sourceCoverage: { x: { coverageStartedAt: 1, completedAt: 100, locationKey: 'Austin', otherLocations: { Dallas: { coverageStartedAt: 7, completedAt: 50 } } } } };
      const b = { sourceCoverage: { x: { coverageStartedAt: 2, completedAt: 200, locationKey: 'Toronto', otherLocations: { Dallas: { coverageStartedAt: 8, completedAt: 60 } } } } };
      const snapshot = JSON.stringify([a, b]);
      for (const [first, second] of [[a, b], [b, a]]) {
        const x = mergeScanEntry(first, second).sourceCoverage.x;
        assert.equal(x.locationKey, 'Toronto');
        assert.equal(x.completedAt, 200);
        assert.deepEqual(x.otherLocations, {
          Austin: { coverageStartedAt: 1, completedAt: 100 },
          Dallas: { coverageStartedAt: 8, completedAt: 60 },
        });
      }
      assert.equal(JSON.stringify([a, b]), snapshot);
      const many = {};
      for (let i = 0; i < 8; i += 1) many[`L${i}`] = { coverageStartedAt: 1, completedAt: i };
      const bounded = mergeScanEntry(
        { sourceCoverage: { x: { completedAt: 500, locationKey: 'Own', otherLocations: many } } },
        { sourceCoverage: { x: { completedAt: 1, locationKey: 'Own' } } },
      ).sourceCoverage.x;
      assert.deepEqual(Object.keys(bounded.otherLocations).sort(), ['L3', 'L4', 'L5', 'L6', 'L7']);
    },
  },
  {
    name: 'scan memory round-trips, merges on save, and a missing file loads empty',
    async run() {
      const dir = tmp();
      try {
        const canvas = canvasIn(dir);
        assert.deepEqual(await loadScanMemory(canvas, ['k']), {});
        await saveScanMemory(canvas, { k: { lastCompletedRunAt: 5, sourceCoverage: { x: { completedAt: 1 } } } });
        await saveScanMemory(canvas, { k: { lastCompletedRunAt: 3, sourceCoverage: { x: { completedAt: 9 } } }, j: { lastCompletedRunAt: 1 } });
        const loaded = await loadScanMemory(canvas, ['k', 'missing']);
        assert.deepEqual(Object.keys(loaded), ['k']);
        assert.equal(loaded.k.lastCompletedRunAt, 5);
        assert.equal(loaded.k.sourceCoverage.x.completedAt, 9);
        assert.ok(loaded.k && (await loadScanMemory(canvas, ['j'])).j);
        const file = JSON.parse(fs.readFileSync(path.join(dir, 'job-scan-memory.json'), 'utf8'));
        assert.equal(file.version, 1);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'a corrupt memory or deletions file is never overwritten',
    async run() {
      const dir = tmp();
      try {
        const canvas = canvasIn(dir);
        const scan = path.join(dir, 'job-scan-memory.json');
        const del = path.join(dir, 'job-board-deletions.json');
        fs.writeFileSync(scan, '{not json');
        fs.writeFileSync(del, '{"version":1,"keys":');
        const saved = await saveScanMemory(canvas, { k: { lastCompletedRunAt: 1 } });
        const added = await addBoardDeletions(canvas, ['a']);
        const removed = await removeBoardDeletions(canvas, ['a']);
        assert.equal(saved.ok, false);
        assert.equal(added.ok, false);
        assert.equal(removed.ok, false);
        assert.equal(fs.readFileSync(scan, 'utf8'), '{not json');
        assert.equal(fs.readFileSync(del, 'utf8'), '{"version":1,"keys":');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board deletions add, dedupe, remove and cap at the newest 20000',
    async run() {
      const dir = tmp();
      try {
        const canvas = canvasIn(dir);
        assert.deepEqual(await loadBoardDeletions(canvas), []);
        await addBoardDeletions(canvas, ['a', 'b']);
        await addBoardDeletions(canvas, ['b', 'c']);
        assert.deepEqual((await loadBoardDeletions(canvas)).sort(), ['a', 'b', 'c']);
        await removeBoardDeletions(canvas, ['b', 'zzz']);
        assert.deepEqual((await loadBoardDeletions(canvas)).sort(), ['a', 'c']);
        await addBoardDeletions(canvas, Array.from({ length: 20005 }, (_, i) => `n${i}`));
        const all = await loadBoardDeletions(canvas);
        assert.equal(all.length, 20000);
        assert.ok(all.includes('n20004') && !all.includes('n0') && !all.includes('a'));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'both files are shared BigQuery folder specs, after the existing folders',
    run() {
      const root = path.join(os.tmpdir(), 'jsm-shared');
      const specs = jobAppBigQueryFolders({ sharedRoot: root, userData: path.join(os.tmpdir(), 'jsm-own') });
      for (const file of ['job-scan-memory.json', 'job-board-deletions.json']) {
        const spec = specs.find(s => s.files?.length === 1 && s.files[0] === file);
        assert.ok(spec, file);
        assert.equal(spec.shared, true);
        assert.equal(spec.dir, root);
      }
      // Seen history stays last (other suites assert it); both files sit just before it.
      assert.equal(specs.at(-2).files[0], 'job-board-deletions.json');
      assert.equal(specs.at(-3).files[0], 'job-scan-memory.json');
      assert.equal(specs[1].files[0], 'company-research-cache.json');
    },
  },
];
