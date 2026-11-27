#!/usr/bin/env node
/**
 * Move the on-disk copies of the hot stores into BigQuery
 * (docs/bigquery-storage-design.md, "Migration of on-disk data"). Built so far:
 * step 1, the role-screen verdict files (the shared file, each app's own
 * userData file, and the `.merged-into-shared` copies), step 2, seen
 * history (the three shared history files; the new build's first quit already
 * moves them, so this mostly verifies), and step 3, the job listing streams
 * (stream.json, every day file, and a send index built for each stream that
 * has none; the new build's quits move them too, a big first push over more
 * than one quit), and step 4, the Board listing files (every
 * `*.board-listings.*.jsonl` in the workspace folder, each pushed as the next
 * generation of its hot record set and rebuilt and compared fold for fold;
 * the new build's quits move them too). A file is deleted only after BigQuery returns every pushed
 * row and the rebuilt store matches (byte for byte for folders).
 * Refuses while Job Search, Job Board or the legacy canvas app runs, while the
 * outbox holds rows, and until both apps have started once on this build.
 * Safe to repeat.
 *
 *   node scripts/bigquery-move-hot.mjs --dry-run   # list what it would move
 *   node scripts/bigquery-move-hot.mjs
 *   node scripts/bigquery-move-hot.mjs --include-stale-history
 *       # also deletes the stale pre-split canvas.jobs-history.csv files under
 *       # ~/Desktop/Job Search whose every row is in jobs_history (owner's yes needed)
 *   node scripts/bigquery-move-hot.mjs --measure   # dry-run the folder store's and record sets' queries; prints bytes
 *   node scripts/bigquery-move-hot.mjs --workspace "/path/to/folder"
 *       # where the Board files are (beside the Job Board canvas); default ~/Desktop/Job Search.
 *       # A 281 MB Board needs a larger heap: node --max-old-space-size=6144 scripts/bigquery-move-hot.mjs
 *
 * Uses Google application-default credentials (gcloud auth application-default login).
 */
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { configureBigQueryOutbox } from '../shared/electron/bigquery/bigQueryOutbox.js';
import { getBigQueryClient } from '../shared/electron/bigquery/bigQueryClient.js';
import { moveJobStreamsToBigQuery, moveRoleScreenVerdictsToBigQuery, moveSeenHistoryToBigQuery } from '../shared/electron/bigquery/bigQueryHotMove.js';
import { folderQueries, jobStreamsFolderSpec, lazyFolderQueries, readFolderRowsFromBigQuery, seenHistoryFolderSpec } from '../shared/electron/bigquery/bigQueryFolderStore.js';
import { isAppRunning } from '../shared/electron/ipc/appPresence.js';
import { recordSetQueries } from '../shared/electron/bigquery/bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from '../shared/electron/bigquery/roleScreenVerdictRecordSet.js';
import { moveBoardListingsToBigQuery, boardListingFilesIn } from '../apps/job-board/electron/ipc/jobs/boardListingHotMove.js';
import { boardListingRecordSetSpec } from '../apps/job-board/electron/ipc/jobs/boardListingRecordSet.js';

const dryRun = process.argv.includes('--dry-run');
const includeStale = process.argv.includes('--include-stale-history');
const measure = process.argv.includes('--measure');
const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
const sharedRoot = path.join(appSupport, 'infinite-canvas-shared');
const userDataDirs = ['Job Search', 'Job Board', 'infinite-canvas'].map(name => path.join(appSupport, name));
const workspaceAt = process.argv.indexOf('--workspace');
const workspaceDirs = [workspaceAt > 0 && process.argv[workspaceAt + 1] ? path.resolve(process.argv[workspaceAt + 1]) : path.join(os.homedir(), 'Desktop', 'Job Search')];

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
const client = getBigQueryClient();

if (measure) {
  // Dry runs only (no bytes billed): the G1.1 rebuild queries and the G1.4
  // confirmation for seen history and one existing folder, next to the old single query.
  const specs = [seenHistoryFolderSpec({ sharedRoot }), { store: 'folder:Job Board/official-postings' }];
  const today = Math.floor(Date.now() / 86400000) * 86400000;
  for (const spec of specs) {
    const q = folderQueries(client, spec, { ranges: [{ lo: today, hi: today + 86399999 }], lo: today, hi: today + 86399999 });
    for (const [name, options] of Object.entries(q)) {
      const { bytesProcessed } = await client.query({ ...options, dryRun: true });
      console.log(`${spec.store} ${name}: ${bytesProcessed} bytes processed (dry run)`);
    }
    let oldBytes = 0;
    await readFolderRowsFromBigQuery({ ...client, query: async options => { const result = await client.query({ ...options, dryRun: true }); oldBytes = result.bytesProcessed; return result; } }, spec.store);
    console.log(`${spec.store} old single-query rebuild: ${oldBytes} bytes processed (dry run)`);
  }
  // The job streams' lazy queries (open: metadata; a day fetch: its versions, then its content in its days).
  // They name base_sha256/segment_offset, which the first load adds to `files`; before that the dry run fails
  // on those columns, so it is retried with them left out (they are tiny next to the other columns).
  const streams = jobStreamsFolderSpec({ sharedRoot });
  const lazy = lazyFolderQueries(client, streams, { ranges: [{ lo: today, hi: today + 86399999 }] });
  for (const [name, options] of Object.entries(lazy)) {
    let result;
    try { result = await client.query({ ...options, dryRun: true }); } catch (error) {
      if (!/base_sha256|segment_offset/.test(String(error?.message))) throw error;
      const query = options.query.replace(/, base_sha256, segment_offset/g, '').replace(/,\s*base_sha256,\s*segment_offset/g, '');
      result = { ...(await client.query({ ...options, query, dryRun: true })), note: ' (without the two new columns)' };
    }
    console.log(`${streams.store} ${name}: ${result.bytesProcessed} bytes processed (dry run)${result.note || ''}`);
  }
  // The hot record sets' queries (open: generations, then the rebuild; release: the confirmation),
  // for the verdicts and for each Board file found. Before the first hot_records load the table
  // does not exist and the dry run says so.
  const boards = (await boardListingFilesIn(workspaceDirs)).map(file => boardListingRecordSetSpec(file));
  for (const spec of [roleScreenVerdictRecordSetSpec({ sharedRoot }), ...boards]) {
    const q = recordSetQueries(client, spec, { since: 0, gen: 1, lo: today, hi: today + 86399999 });
    for (const [name, options] of Object.entries(q)) {
      try {
        const { bytesProcessed } = await client.query({ ...options, dryRun: true });
        console.log(`${spec.table || 'hot_records'} ${spec.store}/${spec.scope || '-'} ${name}: ${bytesProcessed} bytes processed (dry run)`);
      } catch (error) { console.log(`${spec.table || 'hot_records'} ${spec.store}/${spec.scope || '-'} ${name}: dry run failed: ${error?.message || error}`); }
    }
  }
  process.exit(0);
}

const verdicts = await moveRoleScreenVerdictsToBigQuery({
  sharedRoot, userDataDirs, client, dryRun, appsRunning, log: line => console.log(line),
});
console.log(JSON.stringify(verdicts, null, 2));
const history = await moveSeenHistoryToBigQuery({
  sharedRoot, client, dryRun, appsRunning, includeStale,
  staleDirs: [path.join(os.homedir(), 'Desktop', 'Job Search')],
  log: line => console.log(line),
});
console.log(JSON.stringify(history, null, 2));
const streams = await moveJobStreamsToBigQuery({
  sharedRoot, client, dryRun, appsRunning, log: line => console.log(line),
});
console.log(JSON.stringify({ ...streams, deleted: streams.deleted.length, kept: streams.kept.length }, null, 2));
const boards = await moveBoardListingsToBigQuery({
  sharedRoot, workspaceDirs, client, dryRun, appsRunning, log: line => console.log(line),
});
console.log(JSON.stringify(boards, null, 2));
for (const result of [verdicts, history, streams, boards]) if (!result.moved && result.reason !== 'dry run') process.exitCode = 1;
