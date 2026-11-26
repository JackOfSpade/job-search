#!/usr/bin/env node
/**
 * Move the BigQuery-only stores off disk:
 * - AI usage logs, AI replay samples and official-posting judge logs from the
 *   Job Search, Job Board and legacy infinite-canvas folders;
 * - AI test runs that have been quiet for 6 h.
 * A file is deleted only once all its rows are found in BigQuery.
 * Safe to repeat. See docs/bigquery-storage-design.md, "BigQuery-only stores".
 *
 *   node scripts/bigquery-move-cold.mjs
 */
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox } from '../shared/electron/bigquery/bigQueryOutbox.js';
import { getBigQueryClient } from '../shared/electron/bigquery/bigQueryClient.js';
import { moveColdStores } from '../shared/electron/bigquery/bigQueryColdMove.js';

const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
configureBigQueryOutbox({ root: path.join(appSupport, 'infinite-canvas-shared'), app: 'backfill', maxBytes: Infinity });
const client = getBigQueryClient();
const result = await moveColdStores({
  userDataDirs: ['Job Search', 'Job Board', 'infinite-canvas'].map(name => path.join(appSupport, name)),
  aiTestRunsDirs: [path.join(appSupport, 'infinite-canvas', 'ai-test-runs')],
  loader: client,
  client,
  log: line => console.log(line),
});
console.log(`files ${result.files}, deleted ${result.deleted}, kept ${result.kept}, freed ${(result.bytesFreed / 1e6).toFixed(1)} MB`);
