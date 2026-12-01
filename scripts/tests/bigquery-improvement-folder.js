// The application-improvement folder on the BigQuery folder store. On
// 2026-12-01 a status check that never opened the folder wrote a blank
// counter into Job Board's cleared folder; the next start used it as the
// folder, and that quit pushed the blank counter and deleted the watch list,
// archives, reviews and backups. These tests pin both halves of the fix.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { folderStateFile, jobAppBigQueryFolders, openBigQueryFolder, releaseBigQueryFolder } from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { improvementFolderStore, improvementFolderWriteRefused } from '../../shared/electron/bigquery/improvementFolderGuard.js';
import { improvementStatus, resetImprovementCounter } from '../../apps/job-board/electron/ipc/applicationEditLog.js';

const ms = value => Date.parse(value?.value ?? value);

// An in-memory folder_files table answering the folder store's three queries.
function fakeFolderBigQuery() {
  const rows = [];
  const fake = {
    rows,
    tableRef: table => `\`${table}\``,
    async load({ table, filePath }) {
      rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => ({ ...JSON.parse(line), _table: table })));
      return { ok: true };
    },
    async query({ query, params }) {
      const kind = query.split('\n')[0];
      const files = rows.filter(row => row._table === 'folder_files' && row.store === params.store);
      if (kind === '-- files:versions') {
        return { rows: files.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !['content', '_table', 'dedup_key'].includes(key)))) };
      }
      if (kind === '-- files:contents') {
        const shas = new Set(params.shas);
        return { rows: files.filter(row => shas.has(row.content_sha256)).map(row => ({ rel_path: row.rel_path, chunk_index: row.chunk_index, content_sha256: row.content_sha256, content: row.content })) };
      }
      if (kind === '-- files:present') {
        const keys = new Set(params.keys);
        const ranged = Number.isFinite(params.lo);
        return { rows: [...new Set(files.filter(row => keys.has(row.dedup_key) && (!ranged || (ms(row.recorded_at) >= params.lo && ms(row.recorded_at) <= params.hi))).map(row => row.dedup_key))].map(dedup_key => ({ dedup_key })) };
      }
      throw new Error(`unexpected query ${kind}`);
    },
  };
  return fake;
}

async function withJobBoardRoot(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-improvement-folder-'));
  const sharedRoot = path.join(dir, 'infinite-canvas-shared');
  const userData = path.join(dir, 'Job Board');
  fs.mkdirSync(sharedRoot, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  let clock = 1800000000000;
  try {
    configureBigQueryOutbox({ root: sharedRoot, app: 'test', now: () => (clock += 1000) });
    const spec = jobAppBigQueryFolders({ sharedRoot, userData }).find(item => item.store === improvementFolderStore(userData));
    assert.ok(spec, 'the job apps keep their improvement folder in BigQuery');
    return await fn({ dir, sharedRoot, userData, spec });
  } finally {
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const readFolder = dir => {
  const out = {};
  const visit = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else out[path.relative(dir, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8');
    }
  };
  if (fs.existsSync(dir)) visit(dir);
  return out;
};

const isAlive = () => true;
const REAL_STATE = JSON.stringify({ version: 1, modelLabel: 'm', countSinceSession: 11, pairs: [{ id: 'a' }], summaries: [{ id: 'a' }] });
const BLANK_STATE = JSON.stringify({ version: 1, modelLabel: 'm', countSinceSession: 0, pairs: [], summaries: [] });

export default [{
  name: 'improvement folder: files written into a cleared folder are kept aside and the folder is rebuilt from BigQuery, so the quit deletes nothing',
  async run() {
    await withJobBoardRoot(async ({ spec }) => {
      const client = fakeFolderBigQuery();
      await openBigQueryFolder(spec, { client, pid: 11, isAlive });
      fs.mkdirSync(path.join(spec.dir, 'archive'), { recursive: true });
      fs.writeFileSync(path.join(spec.dir, 'state.json'), REAL_STATE);
      fs.writeFileSync(path.join(spec.dir, 'watchlist.json'), '[{"summary":"kept"}]');
      fs.writeFileSync(path.join(spec.dir, 'frozen-regression.json'), '[{"pair":"a"}]');
      fs.writeFileSync(path.join(spec.dir, 'archive', 'old.json'), '{"pairs":[]}');
      const held = readFolder(spec.dir);
      assert.equal((await releaseBigQueryFolder(spec, { client, pid: 11, isAlive })).outcome, 'pushed');
      assert.deepEqual(readFolder(spec.dir), {}, 'the quit cleared the folder');

      // A process that never opened the folder writes a blank counter into it.
      fs.mkdirSync(spec.dir, { recursive: true });
      fs.writeFileSync(path.join(spec.dir, 'state.json'), BLANK_STATE);
      fs.writeFileSync(path.join(spec.dir, 'frozen-regression.json'), '[]\n');
      const lines = [];
      const opened = await openBigQueryFolder(spec, { client, pid: 12, isAlive, log: line => lines.push(line) });
      assert.equal(opened.source, 'bigquery+stray-kept');
      assert.deepEqual(readFolder(spec.dir), held, 'the folder is what BigQuery holds, not the stray files');
      assert.match(lines.join('\n'), /state\.json.*did not open the store; kept in/);
      const stateFile = folderStateFile(spec);
      const asides = fs.readdirSync(path.dirname(stateFile)).filter(name => name.startsWith(`${path.basename(stateFile)}.stray-`));
      assert.equal(asides.length, 1, 'the stray files are kept beside the state file');
      const kept = JSON.parse(fs.readFileSync(path.join(path.dirname(stateFile), asides[0]), 'utf8'));
      assert.equal(Buffer.from(kept['state.json'], 'base64').toString('utf8'), BLANK_STATE);

      const tombstonesBefore = client.rows.filter(row => row.encoding === 'deleted').length;
      const released = await releaseBigQueryFolder(spec, { client, pid: 12, isAlive });
      assert.equal(released.pushed, 0, 'nothing changed, so nothing is pushed');
      assert.equal(client.rows.filter(row => row.encoding === 'deleted').length, tombstonesBefore, 'no file is marked deleted');
      await openBigQueryFolder(spec, { client, pid: 13, isAlive });
      assert.deepEqual(readFolder(spec.dir), held, 'the next start rebuilds the same folder');
    });
  },
}, {
  name: 'improvement folder: a process that did not open the folder never writes it; status still reads',
  async run() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-improvement-guard-'));
    const sharedRoot = path.join(dir, 'infinite-canvas-shared');
    const userData = path.join(dir, 'Other App');
    try {
      fs.mkdirSync(userData, { recursive: true });
      const outboxDir = path.join(sharedRoot, 'bigquery-outbox');
      const spec = { store: improvementFolderStore(userData) };
      assert.equal(improvementFolderWriteRefused(userData), false, 'no state file: the folder never moved, writes go ahead');
      fs.mkdirSync(path.dirname(folderStateFile(spec, outboxDir)), { recursive: true });
      fs.writeFileSync(folderStateFile(spec, outboxDir), JSON.stringify({ store: spec.store, leases: [], manifest: {}, cleared: true }));
      assert.equal(improvementFolderWriteRefused(userData), true);
      await assert.rejects(resetImprovementCounter(userData), /did not open it/);
      assert.equal((await improvementStatus(userData)).count, 0, 'a read still answers');
      assert.equal(fs.existsSync(path.join(userData, 'application-improvement')), false, 'no fresh file in the real folder');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}];
