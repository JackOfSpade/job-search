/**
 * One-time move of the on-disk role-screen verdict files into the hot record
 * set (docs/bigquery-storage-design.md, "Migration of on-disk data", step 1).
 * Run by scripts/bigquery-move-hot.mjs; never at app start.
 *
 *   - Refuses while Job Search, Job Board or the legacy canvas app runs, while
 *     the outbox holds rows, and until both apps have opened the store on this
 *     build (so the G0 guards are in place before any copy is deleted).
 *   - Opens the store through the record-set code under its lock, folds in the
 *     per-app files the runtime would merge (`job-role-screen-verdicts.json` in
 *     each userData folder) with the store's own legacy-merge rule, and
 *     releases it as the next generation. That leaves the state file as any
 *     release would (manifest, seqMax, revMax, generation, pushedAt).
 *   - Rebuilds from BigQuery and compares; a local file is deleted only when
 *     the rebuilt store equals the union and the release confirmed every row.
 *   - `.merged-into-shared` copies are NOT merged again: the runtime already
 *     merged them once, and merging them again would bring back verdicts the
 *     screen has since forgotten or evicted. Each is deleted only when every
 *     one of its keys is in the rebuilt store or in the frozen `records` copy.
 * Safe to repeat. `dryRun` lists what it would move and changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { countBigQueryOutboxRows } from './bigQueryOutbox.js';
import { MANUAL_MAX_BYTES_BILLED } from './bigQueryClient.js';
import { openBigQueryRecordSet, readBigQueryRecordSet, recordSetStateFile, releaseBigQueryRecordSet, forgetBigQueryRecordSet, RECORD_SET_SCHEMA } from './bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from './roleScreenVerdictRecordSet.js';
import { mergeRoleScreenVerdictDocs, roleScreenVerdictDocEntries, ROLE_SCREEN_VERDICT_FILE_NAME } from '../ipc/jobRoleScreenVerdicts.js';
import { BIGQUERY_STORES } from './bigQueryStoreHooks.js';
import crypto from 'node:crypto';
import { FOLDER_SCHEMA, folderStateFile, forgetBigQueryFolder, jobStreamsFolderSpec, openBigQueryFolder, readBigQueryFolderFiles, readBigQueryLazyFiles, releaseBigQueryFolder, seenHistoryFolderSpec } from './bigQueryFolderStore.js';
import { jobsHistoryRows } from './bigQueryMirror.js';
import { JOB_LISTING_STREAM_INDEX_FILE, jobListingStreamKey, listJobListingStreams, refreshJobListingStreamIndex } from '../ipc/jobListingStream.js';

const MERGED_SUFFIX = '.merged-into-shared';
const REQUIRED_APPS = ['job-search', 'job-board'];

async function readDoc(file) {
  try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw new Error(`${file} cannot be read: ${error?.message || error}`);
  }
}

/** Keys of `ids` the frozen `records` copy holds for the verdict store. */
async function keysInFrozenRecords(client, ids) {
  const found = new Set();
  for (let i = 0; i < ids.length; i += 10000) {
    const { rows } = await client.query({
      query: `-- records:verdict-keys
SELECT DISTINCT record_id FROM ${client.tableRef('records')} WHERE store = @store AND record_id IN UNNEST(@ids)`,
      params: { store: BIGQUERY_STORES.roleScreenVerdicts, ids: ids.slice(i, i + 10000) },
      maximumBytesBilled: MANUAL_MAX_BYTES_BILLED,
    });
    for (const row of rows) found.add(row.record_id);
  }
  return found;
}

/**
 * Move the verdict files. Returns { moved, deleted: [files], kept: [files], keys, reason? }.
 * `appsRunning()` returns the names of running apps (an empty list to proceed).
 */
export async function moveRoleScreenVerdictsToBigQuery({ sharedRoot, userDataDirs = [], client, dryRun = false, appsRunning = () => [], log = () => {}, pid = process.pid }) {
  const spec = roleScreenVerdictRecordSetSpec({ sharedRoot });
  const refuse = reason => ({ moved: false, deleted: [], kept: [], keys: 0, reason });
  const running = await appsRunning();
  if (running.length) return refuse(`close ${running.join(', ')} first`);
  const outbox = await countBigQueryOutboxRows();
  if (outbox.open + outbox.sealed + outbox.buffered > 0) return refuse(`the outbox still holds ${outbox.open + outbox.sealed + outbox.buffered} rows; let an app load them (or run scripts/bigquery-backfill.mjs --load-only) first`);
  const state = await readDoc(recordSetStateFile(spec)).catch(() => null);
  const missing = REQUIRED_APPS.filter(app => !(Number(state?.openedBy?.[app]) >= RECORD_SET_SCHEMA));
  if (missing.length) return refuse(`start ${missing.join(' and ')} once on this build first`);

  const perApp = [];
  const mergedCopies = [];
  for (const dir of userDataDirs) {
    const own = path.join(dir, ROLE_SCREEN_VERDICT_FILE_NAME);
    if (fs.existsSync(own)) perApp.push(own);
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      if (name.startsWith(ROLE_SCREEN_VERDICT_FILE_NAME) && name.endsWith(MERGED_SUFFIX)) mergedCopies.push(path.join(dir, name));
    }
  }
  const sharedFile = fs.existsSync(spec.file) ? spec.file : null;
  log(`verdicts: shared file ${sharedFile ? 'present' : 'absent'}; per-app files ${perApp.length}; merged copies ${mergedCopies.length}`);
  if (!sharedFile && !perApp.length && !mergedCopies.length) return { moved: true, deleted: [], kept: [], keys: 0, reason: 'nothing to move' };
  if (dryRun) return { moved: false, deleted: [], kept: [sharedFile, ...perApp, ...mergedCopies].filter(Boolean), keys: 0, reason: 'dry run' };

  // Push: open (rebuild, or the shared file as it is), fold in the per-app
  // files, release as the next generation (the record-set code writes the
  // state file under the store's lock).
  const perAppDocs = [];
  for (const file of perApp) perAppDocs.push(await readDoc(file));
  await openBigQueryRecordSet(spec, { client, pid });
  let union;
  try {
    await withCrossProcessLock(spec.fileLock, async () => {
      const base = (await readDoc(spec.file)) || { version: 3, entries: [] };
      if (base.version !== 3 || !Array.isArray(base.entries)) throw new Error(`${spec.file} has version ${base.version}; not moved`);
      union = mergeRoleScreenVerdictDocs([base, ...perAppDocs]);
      if (union.entries.length) {
        const tmp = `${spec.file}.${pid}.move.tmp`;
        await fs.promises.writeFile(tmp, `${JSON.stringify(union)}\n`, { mode: 0o600 });
        await fs.promises.rename(tmp, spec.file);
      }
    });
  } catch (error) {
    // The store stays open in the state file only until this process exits.
    await releaseBigQueryRecordSet(spec, { client, pid, log }).catch(() => {});
    forgetBigQueryRecordSet(spec);
    throw error;
  }
  const released = await releaseBigQueryRecordSet(spec, { client, pid, log, forceGeneration: true });
  forgetBigQueryRecordSet(spec);
  log(`verdicts: release ${released.outcome}, ${released.pushed} rows confirmed`);
  if (released.outcome === 'kept' || released.outcome === 'in-use') return { moved: false, deleted: [], kept: [spec.file, ...perApp, ...mergedCopies], keys: union.entries.length, reason: `release ${released.outcome}` };

  // Verify: what BigQuery now rebuilds must be the union, entry for entry.
  const rebuilt = await readBigQueryRecordSet(spec, { client });
  const rebuiltDoc = { version: 3, entries: rebuilt.records.map(record => JSON.parse(record.text)) };
  if (!isDeepStrictEqual(roleScreenVerdictDocEntries(rebuiltDoc), roleScreenVerdictDocEntries(union))) {
    return { moved: false, deleted: [], kept: [...perApp, ...mergedCopies], keys: union.entries.length, reason: 'the rebuilt store does not match what was pushed; nothing deleted' };
  }
  const deleted = [];
  for (const file of perApp) { await fs.promises.rm(file, { force: true }); deleted.push(file); }
  const kept = [];
  const held = new Set(rebuiltDoc.entries.map(row => row[0]));
  for (const file of mergedCopies) {
    const keys = ((await readDoc(file).catch(() => null))?.entries || []).filter(Array.isArray).map(row => String(row[0]));
    const notHeld = keys.filter(key => !held.has(key));
    const frozen = notHeld.length ? await keysInFrozenRecords(client, notHeld) : new Set();
    const missing = notHeld.filter(key => !frozen.has(key));
    if (missing.length) { kept.push(file); log(`verdicts: ${path.basename(path.dirname(file))}/${path.basename(file)} kept: ${missing.length} keys are in no BigQuery table`); continue; }
    await fs.promises.rm(file, { force: true });
    deleted.push(file);
  }
  if (released.deleted) deleted.unshift(spec.file);
  return { moved: true, deleted, kept, keys: union.entries.length };
}

// ---------------------------------------------------------------- step 2: seen history

/** jobs_history dedup keys of `rows` that BigQuery holds (pruned by the rows' recorded_at days). */
async function keysInJobsHistory(client, rows) {
  const found = new Set();
  for (let i = 0; i < rows.length; i += 10000) {
    const batch = rows.slice(i, i + 10000);
    const times = batch.map(row => Date.parse(row.recorded_at)).filter(Number.isFinite);
    const { rows: hits } = await client.query({
      query: `-- jobs_history:present
SELECT DISTINCT dedup_key FROM ${client.tableRef('jobs_history')}
WHERE recorded_at BETWEEN TIMESTAMP_MILLIS(@lo) AND TIMESTAMP_MILLIS(@hi) AND dedup_key IN UNNEST(@keys)`,
      params: { lo: Math.min(...times) - 1000, hi: Math.max(...times) + 1000, keys: batch.map(row => row.dedup_key) },
      maximumBytesBilled: MANUAL_MAX_BYTES_BILLED,
    });
    for (const row of hits) found.add(row.dedup_key);
  }
  return found;
}

const STALE_HISTORY = /^canvas\.jobs-history\.csv(\..+)?$/;

/**
 * Move seen history (docs/bigquery-storage-design.md, "Migration of on-disk
 * data", step 2). The new build's first quit already pushes and deletes the
 * three shared files (they open as 'disk'), so this mostly verifies:
 *   - the same preconditions as step 1 (apps closed, outbox empty, both apps
 *     opened the folder on this build);
 *   - any of the three files still on disk: opened (as 'disk', or merged in if
 *     G0.2 calls it stray) and released through the folder-store code under
 *     its lock, so the state file is left as a release leaves it; the release
 *     deletes them only after BigQuery returned every row AND a rebuild from
 *     BigQuery matched them byte for byte;
 *   - with nothing local, the BigQuery copy is read back to show it rebuilds.
 * Stale pre-split files (canvas.jobs-history.csv and its backups beside the
 * old canvas, `staleDirs`) are listed with a row-presence check against the
 * frozen jobs_history table, and deleted only with `includeStale` (the
 * owner's yes) when every row is present. Their .pending.json is never
 * deleted here: it is no CSV, so jobs_history cannot show it is held.
 * Returns { moved, deleted, kept, files, stale, reason? }.
 */
export async function moveSeenHistoryToBigQuery({ sharedRoot, client, dryRun = false, appsRunning = () => [], staleDirs = [], includeStale = false, log = () => {}, pid = process.pid, isAlive = undefined }) {
  const spec = seenHistoryFolderSpec({ sharedRoot });
  const refuse = reason => ({ moved: false, deleted: [], kept: [], files: 0, stale: [], reason });
  const running = await appsRunning();
  if (running.length) return refuse(`close ${running.join(', ')} first`);
  const outbox = await countBigQueryOutboxRows();
  if (outbox.open + outbox.sealed + outbox.buffered > 0) return refuse(`the outbox still holds ${outbox.open + outbox.sealed + outbox.buffered} rows; let an app load them (or run scripts/bigquery-backfill.mjs --load-only) first`);
  const state = await readDoc(folderStateFile(spec)).catch(() => null);
  const missing = REQUIRED_APPS.filter(app => !(Number(state?.openedBy?.[app]) >= FOLDER_SCHEMA));
  if (missing.length) return refuse(`start ${missing.join(' and ')} once on this build first`);

  const local = spec.files.map(name => path.join(spec.dir, name)).filter(file => fs.existsSync(file));
  const stale = [];
  for (const dir of staleDirs) {
    for (const name of (await fs.promises.readdir(dir).catch(() => [])).sort()) {
      if (STALE_HISTORY.test(name)) stale.push(path.join(dir, name));
    }
  }
  log(`seen history: ${local.length} of ${spec.files.length} shared files on disk; ${stale.length} stale pre-split files`);
  if (dryRun) return { moved: false, deleted: [], kept: [...local, ...stale], files: local.length, stale, reason: 'dry run' };

  const deleted = [];
  const kept = [];
  if (local.length) {
    await openBigQueryFolder(spec, { client, pid, log, ...(isAlive ? { isAlive } : {}) });
    const released = await releaseBigQueryFolder(spec, {
      client, pid, log, ...(isAlive ? { isAlive } : {}),
      // Byte-for-byte: what BigQuery rebuilds must be what was pushed.
      verify: async (pushed) => {
        const rebuilt = await readBigQueryFolderFiles(spec, { client });
        return rebuilt.size === pushed.size && [...pushed].every(([rel, data]) => rebuilt.get(rel)?.equals(data));
      },
    });
    log(`seen history: release ${released.outcome}, ${released.pushed} rows, ${released.deleted} files deleted`);
    if (!released.deleted) return { moved: false, deleted, kept: [...local, ...stale], files: local.length, stale, reason: `release ${released.outcome}; nothing deleted` };
    deleted.push(...local);
  } else {
    const rebuilt = await readBigQueryFolderFiles(spec, { client });
    log(`seen history: nothing on disk; BigQuery rebuilds ${rebuilt.size} files (${[...rebuilt.keys()].join(', ') || 'none'})`);
  }

  for (const file of stale) {
    if (!includeStale || file.endsWith('.pending.json')) { kept.push(file); continue; }
    const rows = jobsHistoryRows('canvas.jobs-history.csv', await fs.promises.readFile(file, 'utf8'));
    const present = rows.length ? await keysInJobsHistory(client, rows) : new Set();
    const absent = rows.filter(row => !present.has(row.dedup_key)).length;
    if (absent) { kept.push(file); log(`seen history: ${path.basename(file)} kept: ${absent} of ${rows.length} rows are not in jobs_history`); continue; }
    await fs.promises.rm(file, { force: true });
    deleted.push(file);
  }
  return { moved: true, deleted, kept, files: local.length, stale };
}

// ---------------------------------------------------------------- step 3: job listing streams

const SCRATCH_FILE = /(\.tmp|\.lock|\.partial)$|^\.DS_Store$/;

async function filesUnder(dir) {
  const out = [];
  const visit = async (current) => {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && !SCRATCH_FILE.test(entry.name)) out.push(full);
    }
  };
  await visit(dir);
  return out.sort();
}

/**
 * Move the job listing streams (docs/bigquery-storage-design.md, "Migration
 * of on-disk data", step 3). The new build's first quit already pushes them
 * (they open as 'disk'; a push too big for the 20 s quit stays on disk and
 * finishes at a later quit), so this finishes or verifies:
 *   - the same preconditions as steps 1 and 2;
 *   - every stream gets its send index (one full read of its local days) if
 *     it has none;
 *   - the folder is opened and released through the folder-store code under
 *     its lock: each day file goes whole (a later day as an append segment),
 *     one file at a time within the outbox caps, with no deadline;
 *   - before anything is deleted, every local file is rebuilt from BigQuery
 *     and compared byte for byte; the release deletes the local copy only
 *     after BigQuery returned every row and that comparison passed.
 * The Board's saved byte offsets stay valid because the bytes are identical.
 * Returns { moved, deleted, kept, files, indexed, reason? }.
 */
export async function moveJobStreamsToBigQuery({ sharedRoot, client, dryRun = false, appsRunning = () => [], log = () => {}, pid = process.pid, isAlive = undefined }) {
  const spec = jobStreamsFolderSpec({ sharedRoot });
  const refuse = reason => ({ moved: false, deleted: [], kept: [], files: 0, indexed: 0, reason });
  const running = await appsRunning();
  if (running.length) return refuse(`close ${running.join(', ')} first`);
  const outbox = await countBigQueryOutboxRows();
  if (outbox.open + outbox.sealed + outbox.buffered > 0) return refuse(`the outbox still holds ${outbox.open + outbox.sealed + outbox.buffered} rows; let an app load them (or run scripts/bigquery-backfill.mjs --load-only) first`);
  const state = await readDoc(folderStateFile(spec)).catch(() => null);
  const missing = REQUIRED_APPS.filter(app => !(Number(state?.openedBy?.[app]) >= FOLDER_SCHEMA));
  if (missing.length) return refuse(`start ${missing.join(' and ')} once on this build first`);

  const local = await filesUnder(spec.dir);
  const bytes = (await Promise.all(local.map(file => fs.promises.stat(file).then(stat => stat.size).catch(() => 0)))).reduce((a, b) => a + b, 0);
  log(`job streams: ${local.length} files on disk (${bytes} bytes)`);
  if (!local.length) return { moved: true, deleted: [], kept: [], files: 0, indexed: 0, reason: 'nothing to move' };
  if (dryRun) return { moved: false, deleted: [], kept: local, files: local.length, indexed: 0, reason: 'dry run' };

  await openBigQueryFolder(spec, { client, pid, log, ...(isAlive ? { isAlive } : {}) });
  let indexed = 0;
  let released;
  let pushed = local;
  try {
    for (const { streamId } of await listJobListingStreams(spec.dir)) {
      const indexFile = path.join(spec.dir, jobListingStreamKey(streamId), JOB_LISTING_STREAM_INDEX_FILE);
      if (fs.existsSync(indexFile)) continue;
      if (await refreshJobListingStreamIndex(spec.dir, streamId)) indexed += 1;
    }
    pushed = await filesUnder(spec.dir);
    released = await releaseBigQueryFolder(spec, {
      client, pid, log, ...(isAlive ? { isAlive } : {}),
      // Byte for byte: every local file, rebuilt from what BigQuery now holds.
      verify: async (rels) => {
        const targets = [];
        const data = new Map();
        for (const rel of rels) {
          const bytes = await fs.promises.readFile(path.join(spec.dir, ...rel.split('/')));
          data.set(rel, bytes);
          targets.push([rel, crypto.createHash('sha256').update(bytes).digest('hex')]);
        }
        const rebuilt = await readBigQueryLazyFiles(spec, targets, { client });
        return targets.every(([rel]) => rebuilt.get(rel)?.equals(data.get(rel)));
      },
    });
  } finally {
    await forgetBigQueryFolder(spec);
  }
  log(`job streams: release ${released.outcome}, ${released.pushed} rows, ${released.deleted} files deleted, ${indexed} send indexes built`);
  const after = await filesUnder(spec.dir);
  if (!released.deleted) return { moved: false, deleted: [], kept: after, files: local.length, indexed, reason: `release ${released.outcome}; nothing deleted` };
  const left = new Set(after);
  return { moved: true, deleted: pushed.filter(file => !left.has(file)), kept: after, files: local.length, indexed };
}
