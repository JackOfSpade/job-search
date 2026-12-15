#!/usr/bin/env node
/**
 * Dry-run every recurring BigQuery query the apps and the usage report send
 * (docs/bigquery-storage-design.md, "Schema review 2026-11-27", "Dry-run and
 * billed targets") and print each one's upper bound. Dry runs bill nothing.
 *
 * BigQuery checks maximumBytesBilled against that upper bound (before cluster
 * and JSON-path pruning), so this fails when any bound passes half of the
 * query's own cap (DEFAULT_MAX_BYTES_BILLED unless it sets one): a cap refusal
 * then shows here before it reaches app start. Billed bytes come only from real runs
 * (INFORMATION_SCHEMA.JOBS_BY_USER); a dry run cannot show them.
 *
 *   node scripts/bigquery-dry-run-check.mjs [--json]
 *
 * Manual; uses Google application-default credentials.
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureBigQueryOutbox } from '../shared/electron/bigquery/bigQueryOutbox.js';
import { DEFAULT_MAX_BYTES_BILLED, getBigQueryClient } from '../shared/electron/bigquery/bigQueryClient.js';
import { folderQueries, jobAppBigQueryFolders, jobStreamsFolderSpec, lazyFolderQueries } from '../shared/electron/bigquery/bigQueryFolderStore.js';
import { recordSetQueries } from '../shared/electron/bigquery/bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from '../shared/electron/bigquery/roleScreenVerdictRecordSet.js';
import { boardListingRecordSetSpec } from '../apps/job-board/electron/ipc/jobs/boardListingRecordSet.js';
import { queryListingArchive, queryListingArchiveSnapshot, queryListingCoverage, queryListingCoverageSnapshot } from '../shared/electron/bigquery/listingArchiveStore.js';
import { queryRunTelemetryDaily } from '../shared/electron/bigquery/runTelemetry.js';
import { boardBodyQueries } from '../apps/job-board/electron/ipc/jobs/boardBodyRestore.js';
import { runCostCheck, runDailyChecks } from '../shared/electron/bigquery/runTelemetryChecks.js';
import { readBigQueryUsageRows } from './ai-spend-report.mjs';

export const dryRunLimitBytes = options => (options.maximumBytesBilled ?? DEFAULT_MAX_BYTES_BILLED) / 2;

/**
 * A client whose query() only dry-runs and records { name, bytes } for each
 * query. `answer(options)` may return rows, so code that issues a second query
 * from the first one's answer (the coverage snapshot) reaches it.
 */
export function dryRunClient(real, results, name, answer = () => []) {
  return {
    ...real,
    tableRef: real.tableRef,
    async query(options) {
      const { bytesProcessed } = await real.query({ ...options, dryRun: true });
      const kind = String(options.query).split('\n')[0].replace(/^--\s*/, '');
      results.push({ name: `${name}${kind.startsWith('SELECT') ? '' : ` ${kind}`}`, bytes: bytesProcessed, limit: dryRunLimitBytes(options) });
      return { rows: answer(options), bytesProcessed };
    },
  };
}

export async function dryRunEverything(client = getBigQueryClient()) {
  const results = [];
  const run = async (name, options) => {
    const { bytesProcessed } = await client.query({ ...options, dryRun: true });
    results.push({ name, bytes: bytesProcessed, limit: dryRunLimitBytes(options) });
  };
  const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
  const sharedRoot = path.join(appSupport, 'infinite-canvas-shared');
  const day = Math.floor(Date.now() / 86400000) * 86400000;
  const month = { lo: day - 30 * 86400000, hi: day + 86399999 };
  // Folder stores: open (versions, then contents over 30 days of partitions), release (present).
  const folders = [
    ...jobAppBigQueryFolders({ sharedRoot, userData: path.join(appSupport, 'Job Search') }),
    ...jobAppBigQueryFolders({ sharedRoot, userData: path.join(appSupport, 'Job Board') }).filter(spec => !spec.shared && !spec.store.endsWith('/job-streams') && !spec.store.endsWith('/jobs-history')),
  ];
  for (const spec of folders) {
    const q = folderQueries(client, spec, { ranges: [month], lo: month.lo, hi: month.hi });
    for (const [kind, options] of Object.entries(q)) await run(`${spec.store} ${kind}`, options);
  }
  const streams = jobStreamsFolderSpec({ sharedRoot });
  for (const [kind, options] of Object.entries(lazyFolderQueries(client, streams, { ranges: [month] }))) await run(`${streams.store} lazy ${kind}`, options);
  // Hot record sets: generations, rebuild and present over all time.
  for (const spec of [roleScreenVerdictRecordSetSpec({ sharedRoot }), boardListingRecordSetSpec(path.join(os.homedir(), 'Desktop', 'Job Search', 'x.board-listings.json'))]) {
    const q = recordSetQueries(client, spec, { since: 0, genSince: 0, gen: 1, lo: 0, hi: day + 86399999 });
    for (const [kind, options] of Object.entries(q)) await run(`${spec.table || 'hot_records'} ${spec.store} ${kind}`, options);
  }
  // Listing archive: the run-start snapshot and coverage reads, and the manual rehydrates.
  await queryListingArchiveSnapshot({ platform: 'indeed', listingKeys: ['x'], searchKeys: ['x'], client: dryRunClient(client, results, 'listing_archive snapshot'), timeoutMs: 60000 });
  const claim = JSON.stringify({ recordId: 'x', walkStartedAt: new Date(day).toISOString() });
  await queryListingCoverageSnapshot({ platform: 'indeed', searchKeys: ['x'], client: dryRunClient(client, results, 'listing_coverage snapshot', options => (options.query.includes('covered_from IS NOT NULL') ? [{ record: claim }] : [])), timeoutMs: 60000 });
  await queryListingArchive({ searchKey: 'x', from: new Date(month.lo).toISOString(), to: new Date(day).toISOString(), client: dryRunClient(client, results, 'listing_archive rehydrate 30d') });
  await queryListingCoverage({ searchKey: 'x', client: dryRunClient(client, results, 'listing_coverage rehydrate') });
  // Board body trimming: the hourly presence checks (46 days of archive, one stream day) and the archive restore.
  for (const [kind, options] of Object.entries(boardBodyQueries(client, { store: streams.store }))) await run(`board body ${kind}`, options);
  // The usage report.
  await readBigQueryUsageRows({ client: dryRunClient(client, results, 'ai-spend-report') });
  // Run telemetry: the daily summary over 30 days (report 4.6; no runtime reader).
  await queryRunTelemetryDaily({ from: new Date(month.lo).toISOString().slice(0, 10), to: new Date(day + 86400000).toISOString().slice(0, 10), client: dryRunClient(client, results, 'run_telemetry daily 30d') });
  // The app-start checks (report 4.6, 4.13): 7-day summary, TimesFM 2.5 anomalies over 56 + 1 days, monthly cost.
  const checks = dryRunClient(client, results, 'bigquery checks');
  await runDailyChecks({ client: checks, now: Date.now(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
  await runCostCheck({ client: checks, now: Date.now() });
  return results;
}

const isEntryPoint = (() => {
  try { return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; }
})();

if (isEntryPoint) {
  configureBigQueryOutbox({ root: null });
  const results = await dryRunEverything();
  const over = results.filter(result => result.bytes > result.limit);
  if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  else for (const { name, bytes } of results) process.stdout.write(`${String(bytes).padStart(14)}  ${(bytes / 1024 ** 2).toFixed(2).padStart(9)} MiB  ${name}\n`);
  if (over.length) {
    process.stderr.write(`${over.length} quer${over.length === 1 ? 'y' : 'ies'} over half of the query's bytes cap\n`);
    process.exitCode = 1;
  }
}
