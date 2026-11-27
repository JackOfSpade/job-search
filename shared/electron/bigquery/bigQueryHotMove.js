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
import { openBigQueryRecordSet, readBigQueryRecordSet, recordSetStateFile, releaseBigQueryRecordSet, forgetBigQueryRecordSet, RECORD_SET_SCHEMA } from './bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from './roleScreenVerdictRecordSet.js';
import { mergeRoleScreenVerdictDocs, roleScreenVerdictDocEntries, ROLE_SCREEN_VERDICT_FILE_NAME } from '../ipc/jobRoleScreenVerdicts.js';
import { BIGQUERY_STORES } from './bigQueryStoreHooks.js';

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
