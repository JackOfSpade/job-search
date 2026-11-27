#!/usr/bin/env node
/**
 * Queue existing local job-search data into the shared BigQuery outbox, then
 * (with --load) load every queued batch. Safe to repeat: rows already loaded
 * are skipped by their dedup keys. See docs/bigquery-storage-design.md.
 *
 *   node scripts/bigquery-backfill.mjs [--load] [--canvas-dir <dir> --include-hot-stores]... [--no-test-runs]
 *       --canvas-dir is read only with --include-hot-stores: a canvas folder holds
 *       the Board listing files and per-canvas history CSVs, which live in
 *       BigQuery's hot_records/files tables now (docs/bigquery-storage-design.md,
 *       "Backfill guard"); copying them into the frozen tables would be a second copy.
 *   node scripts/bigquery-backfill.mjs --load-only     # just flush the outbox
 *
 * Uses Google application-default credentials (gcloud auth application-default login).
 */
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox, countBigQueryOutboxRows, flushBigQueryOutbox, readBigQueryOutboxState } from '../shared/electron/bigquery/bigQueryOutbox.js';
import { runBigQueryBackfill } from '../shared/electron/bigquery/bigQueryBackfill.js';
import { getBigQueryClient } from '../shared/electron/bigquery/bigQueryClient.js';
import { isAppRunning } from '../shared/electron/ipc/appPresence.js';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const values = name => args.flatMap((arg, i) => (arg === name && args[i + 1] ? [args[i + 1]] : []));

const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
const sharedRoot = path.join(appSupport, 'infinite-canvas-shared');
const userDataDirs = ['Job Search', 'Job Board', 'infinite-canvas'].map(name => path.join(appSupport, name));
const aiTestRunsDirs = flag('--no-test-runs') ? [] : [path.join(appSupport, 'infinite-canvas', 'ai-test-runs')];

// The hot stores (role-screen verdicts first) exist on disk only while an app
// has them open; read then, they would be copied into the frozen tables a
// second time (docs/bigquery-storage-design.md, "Backfill guard").
const runningApps = ['job-search', 'job-board'].filter(role => isAppRunning(sharedRoot, role));
if (runningApps.length && !flag('--load-only')) {
  console.error(`Close ${runningApps.join(' and ')} first: the backfill must not read stores that are open.`);
  process.exit(1);
}

// A backfill queues everything first and then loads it, so it lifts the outbox size cap.
configureBigQueryOutbox({ root: sharedRoot, app: 'backfill', maxBytes: Infinity });

if (!flag('--load-only')) {
  const canvasDirs = flag('--include-hot-stores') ? values('--canvas-dir') : [];
  if (values('--canvas-dir').length && !canvasDirs.length) console.log('--canvas-dir skipped: the Board listing files there are a hot store (add --include-hot-stores to copy them anyway).');
  const counts = await runBigQueryBackfill({
    sharedRoot, userDataDirs, canvasDirs, aiTestRunsDirs, log: line => console.log(line),
  });
  console.log('queued rows by table:', counts);
}
console.log('outbox rows:', await countBigQueryOutboxRows());

if (flag('--load') || flag('--load-only')) {
  const loader = getBigQueryClient();
  for (let round = 0; round < 1000; round += 1) {
    const result = await flushBigQueryOutbox({ loader, force: true });
    console.log('flush:', result);
    if (result.error || result.skipped || !result.remainingBatches) break;
  }
  const state = await readBigQueryOutboxState();
  console.log('loaded rows by table:', state.loadedRowsByTable, 'last error:', state.lastError ?? null);
}
