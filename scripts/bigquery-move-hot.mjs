#!/usr/bin/env node
/**
 * Move the on-disk copies of the hot stores into BigQuery
 * (docs/bigquery-storage-design.md, "Migration of on-disk data"). Built so far:
 * step 1, the role-screen verdict files (the shared file, each app's own
 * userData file, and the `.merged-into-shared` copies). A file is deleted only
 * after BigQuery returns every pushed row and the rebuilt store matches.
 * Refuses while Job Search, Job Board or the legacy canvas app runs, while the
 * outbox holds rows, and until both apps have started once on this build.
 * Safe to repeat.
 *
 *   node scripts/bigquery-move-hot.mjs --dry-run   # list what it would move
 *   node scripts/bigquery-move-hot.mjs
 *
 * Uses Google application-default credentials (gcloud auth application-default login).
 */
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { configureBigQueryOutbox } from '../shared/electron/bigquery/bigQueryOutbox.js';
import { getBigQueryClient } from '../shared/electron/bigquery/bigQueryClient.js';
import { moveRoleScreenVerdictsToBigQuery } from '../shared/electron/bigquery/bigQueryHotMove.js';
import { isAppRunning } from '../shared/electron/ipc/appPresence.js';

const dryRun = process.argv.includes('--dry-run');
const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
const sharedRoot = path.join(appSupport, 'infinite-canvas-shared');
const userDataDirs = ['Job Search', 'Job Board', 'infinite-canvas'].map(name => path.join(appSupport, name));

function appsRunning() {
  const running = ['job-search', 'job-board'].filter(role => isAppRunning(sharedRoot, role));
  // The legacy canvas app writes no presence file; look for its process.
  let processes = '';
  try { processes = execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }); } catch { /* no ps: presence files only */ }
  for (const name of ['Job Search', 'Job Board', 'infinite-canvas', 'Infinite Canvas']) {
    if (processes.split('\n').some(line => line.includes(`/${name}.app/`)) && !running.includes(name)) running.push(name);
  }
  return running;
}

configureBigQueryOutbox({ root: sharedRoot, app: 'move-hot' });
const result = await moveRoleScreenVerdictsToBigQuery({
  sharedRoot, userDataDirs, client: getBigQueryClient(), dryRun, appsRunning, log: line => console.log(line),
});
console.log(JSON.stringify(result, null, 2));
if (!result.moved && result.reason !== 'dry run') process.exitCode = 1;
