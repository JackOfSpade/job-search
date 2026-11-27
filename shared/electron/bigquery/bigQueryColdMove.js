/**
 * Move the BigQuery-only ("cold") stores off disk: AI usage logs, AI replay
 * samples, official-posting judge logs and finished AI test runs. They are
 * never read at runtime; the user chose BigQuery as their only home
 * (docs/bigquery-storage-design.md, "BigQuery-only stores").
 *
 * A local file is deleted only after every row it produces has been found in
 * BigQuery itself (its dedup_key is in the table), so a failed or partial load
 * deletes nothing. Append logs are first renamed aside, so lines another
 * process appends meanwhile land in a fresh file that the next move takes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { enqueueBigQueryRows, flushBigQueryBuffer, flushBigQueryOutbox } from './bigQueryOutbox.js';
import { MANUAL_MAX_BYTES_BILLED } from './bigQueryClient.js';
import { fileRows, storeRecordRows } from './bigQueryMirror.js';
import { BIGQUERY_STORES, aiReplaySampleEntries, logLineEntries } from './bigQueryStoreHooks.js';

const MOVING_SUFFIX = '.moving-to-bigquery';
// A test run folder touched this recently may still be running.
export const TEST_RUN_QUIET_MS = 6 * 60 * 60 * 1000;

function jsonlRows(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    try { const row = JSON.parse(line); if (row && typeof row === 'object' && !Array.isArray(row)) rows.push(row); } catch { /* a torn line has no row */ }
  }
  return rows;
}

async function walk(dir) {
  const out = [];
  const visit = async (current) => {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  await visit(dir);
  return out.sort();
}

async function newestMtime(dir) {
  let newest = 0;
  for (const file of await walk(dir)) newest = Math.max(newest, (await fs.promises.stat(file).catch(() => null))?.mtimeMs || 0);
  return newest;
}

async function removeEmptyDirs(dir, keepRoot = true) {
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) await removeEmptyDirs(path.join(dir, entry.name), false);
  }
  if (!keepRoot && !(await fs.promises.readdir(dir).catch(() => ['x'])).length) await fs.promises.rmdir(dir).catch(() => {});
}

/** Rename an append log aside (once), so its writers start a fresh file. */
async function rotate(file) {
  const moving = `${file}${MOVING_SUFFIX}`;
  if (await fs.promises.stat(file).then(() => true, () => false)) {
    if (await fs.promises.stat(moving).then(() => true, () => false)) {
      // An earlier move did not finish: fold this file into the aside copy.
      await fs.promises.appendFile(moving, await fs.promises.readFile(file));
      await fs.promises.rm(file);
    } else {
      await fs.promises.rename(file, moving);
    }
  }
  return (await fs.promises.stat(moving).then(() => true, () => false)) ? moving : null;
}

/**
 * Plan the move: the local files and the rows each one produces.
 * Returns [{ file, table, rows }].
 */
export async function planColdMove({ userDataDirs = [], aiTestRunsDirs = [], now = Date.now() } = {}) {
  const plan = [];
  for (const root of userDataDirs) {
    const usage = await rotate(path.join(root, 'claude-task-usage.jsonl'));
    if (usage) plan.push({ file: usage, table: 'records', rows: storeRecordRows(BIGQUERY_STORES.aiUsage, logLineEntries(jsonlRows(await fs.promises.readFile(usage, 'utf8'))), { sourcePath: 'claude-task-usage.jsonl', app: 'backfill' }) });
    for (const name of ['judgments.jsonl.1', 'judgments.jsonl']) {
      const log = await rotate(path.join(root, 'official-postings', name));
      if (log) plan.push({ file: log, table: 'records', rows: storeRecordRows(BIGQUERY_STORES.officialPostingJudgments, logLineEntries(jsonlRows(await fs.promises.readFile(log, 'utf8'))), { sourcePath: 'official-postings/judgments.jsonl', app: 'backfill' }) });
    }
    for (const sample of await walk(path.join(root, 'ai-replay-samples'))) {
      if (!sample.endsWith('.json')) continue;
      const [row] = jsonlRows(await fs.promises.readFile(sample, 'utf8'));
      if (row) plan.push({ file: sample, table: 'records', rows: storeRecordRows(BIGQUERY_STORES.aiReplaySamples, aiReplaySampleEntries(sample, row), { sourcePath: 'ai-replay-samples', app: 'backfill' }) });
    }
  }
  for (const dir of aiTestRunsDirs) {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      // A run folder (or a loose run log) still being written is in-flight state; it stays.
      const recent = entry.isDirectory() ? await newestMtime(full) : (await fs.promises.stat(full)).mtimeMs;
      if (now - recent < TEST_RUN_QUIET_MS) continue;
      const files = entry.isDirectory() ? await walk(full) : [full];
      for (const file of files) {
        const stat = await fs.promises.stat(file);
        plan.push({ file, table: 'files', rows: fileRows(BIGQUERY_STORES.aiTestRuns, path.relative(dir, file), await fs.promises.readFile(file), { modifiedAt: stat.mtimeMs, app: 'backfill' }) });
      }
    }
  }
  return plan;
}

/**
 * dedup_keys present in BigQuery among `rows` of one table, pruned by the
 * rows' stores and their recorded_at range (both tables carry `store`).
 */
export const COLD_PRESENT_SQL = table => `-- cold-move:present
SELECT DISTINCT dedup_key FROM ${table}
WHERE store IN UNNEST(@stores)
  AND recorded_at BETWEEN TIMESTAMP_MILLIS(@lo) AND TIMESTAMP_MILLIS(@hi)
  AND dedup_key IN UNNEST(@keys)`;

/**
 * The same lookup without the recorded_at bound. dedup_key does not fix
 * recorded_at (a files row's recorded_at is the file's mtime; a record with
 * no parseable time gets the time it was built), and the outbox never
 * reloads a key it has loaded, so a key stored under an older recorded_at
 * is only found here. Run only for the keys the bounded query missed, so
 * the answer is exactly the unbounded key lookup's.
 */
export const COLD_PRESENT_ANY_TIME_SQL = table => `-- cold-move:present-any-time
SELECT DISTINCT dedup_key FROM ${table}
WHERE store IN UNNEST(@stores)
  AND dedup_key IN UNNEST(@keys)`;

async function presentKeys(client, table, rows) {
  const present = new Set();
  const list = [...new Map(rows.map(row => [row.dedup_key, row])).values()];
  for (let i = 0; i < list.length; i += 10000) {
    const batch = list.slice(i, i + 10000);
    const times = batch.map(row => Date.parse(row.recorded_at)).filter(Number.isFinite);
    const { rows: found } = await client.query({
      query: COLD_PRESENT_SQL(client.tableRef(table)),
      params: {
        stores: [...new Set(batch.map(row => String(row.store)))],
        lo: (times.length ? Math.min(...times) : 0) - 1000,
        hi: (times.length ? Math.max(...times) : Date.now()) + 1000,
        keys: batch.map(row => row.dedup_key),
      },
      maximumBytesBilled: MANUAL_MAX_BYTES_BILLED,
    });
    for (const row of found) present.add(row.dedup_key);
    const missing = batch.filter(row => !present.has(row.dedup_key));
    if (!missing.length) continue;
    const { rows: late } = await client.query({
      query: COLD_PRESENT_ANY_TIME_SQL(client.tableRef(table)),
      params: {
        stores: [...new Set(missing.map(row => String(row.store)))],
        keys: missing.map(row => row.dedup_key),
      },
      maximumBytesBilled: MANUAL_MAX_BYTES_BILLED,
    });
    for (const row of late) present.add(row.dedup_key);
  }
  return present;
}

/**
 * Queue, load, verify, delete. `loader` loads outbox batches (the BigQuery
 * client); `client` answers the verification query. Returns counts.
 */
export async function moveColdStores({ userDataDirs = [], aiTestRunsDirs = [], loader, client, now = Date.now(), log = () => {} } = {}) {
  const plan = await planColdMove({ userDataDirs, aiTestRunsDirs, now });
  for (const item of plan) enqueueBigQueryRows(item.table, item.rows);
  await flushBigQueryBuffer();
  for (let round = 0; round < 100; round += 1) {
    const result = await flushBigQueryOutbox({ loader, force: true });
    if (result.error) throw new Error(`Load failed, nothing deleted: ${result.error}`);
    if (!result.remainingBatches || result.skipped) break;
  }
  const byTable = new Map();
  for (const item of plan) for (const row of item.rows) {
    if (!byTable.has(item.table)) byTable.set(item.table, []);
    byTable.get(item.table).push(row);
  }
  const present = new Map();
  for (const [table, rows] of byTable) present.set(table, await presentKeys(client, table, rows));
  let deleted = 0;
  let kept = 0;
  let bytes = 0;
  for (const item of plan) {
    const loaded = item.rows.every(row => present.get(item.table)?.has(row.dedup_key));
    if (!loaded) { kept += 1; log(`kept (not all rows found in BigQuery): ${item.file}`); continue; }
    bytes += (await fs.promises.stat(item.file).catch(() => null))?.size || 0;
    await fs.promises.rm(item.file, { force: true });
    deleted += 1;
  }
  for (const root of userDataDirs) await removeEmptyDirs(path.join(root, 'ai-replay-samples'));
  for (const dir of aiTestRunsDirs) await removeEmptyDirs(dir);
  return { files: plan.length, deleted, kept, bytesFreed: bytes };
}
