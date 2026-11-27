/**
 * Folders whose only lasting home is BigQuery (docs/bigquery-storage-design.md,
 * "BigQuery-only folders"). The apps keep using the folder on disk exactly as
 * before; it is temporary:
 *
 *   open     at app start, when no other running app has the folder open and
 *            it is not on disk, it is rebuilt from BigQuery: the newest version
 *            of every file in the `files` table, plus versions still waiting in
 *            the outbox. A folder already on disk (another app has it open, or
 *            a crash left it) is used as it is.
 *   release  at quit, the last app with the folder open pushes once: every file
 *            that changed since the version BigQuery holds, and a tombstone for
 *            every file removed. The local copy is deleted only after BigQuery
 *            itself returns every pushed row; otherwise it stays, and the next
 *            start uses it and pushes again.
 *
 * Each folder's leases and manifest (the content hash BigQuery holds for every
 * file) live in <outbox>/folders/, outside the folder. One cross-process lock
 * per folder orders opens and releases between the two apps.
 *
 * Hot-store groundwork (docs/bigquery-storage-design.md, "Hot stores: BigQuery
 * only", G0/G1), used first by seen history:
 *   - the rebuild reads metadata first and `content` only for the winners, in
 *     the partitions that hold them (G1.1);
 *   - `hydrating` and `deleting` in the state file let an open recover from a
 *     crash part way through a rebuild or the delete (G1.2, G1.3);
 *   - push confirmation is pruned by store and the rows' recorded_at range (G1.4);
 *   - a spec with `mergeStray` treats files found after the last holder pushed
 *     and deleted everything (`cleared`, no lease, nothing half done) as written
 *     by a process that held no lease: it rebuilds and folds them in (G0.2);
 *   - a release deletes the local copy only when every file still matches what
 *     BigQuery holds, so the next start never sees half a folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { bigQueryOutboxDir, buildBigQueryRow, enqueueBigQueryRows, flushBigQueryBuffer, flushBigQueryOutbox } from './bigQueryOutbox.js';
import { fileRows } from './bigQueryMirror.js';
import { forgetBigQueryRecordSet, openBigQueryRecordSet, openedBigQueryRecordSets, releaseBigQueryRecordSet } from './bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from './roleScreenVerdictRecordSet.js';

const FOLDER_LOCK = { staleMs: 10 * 60 * 1000, timeoutMs: 10 * 60 * 1000 };
export const TOMBSTONE_ENCODING = 'deleted';
// Writers' own scratch files; never data.
const SCRATCH = /(\.tmp|\.lock|\.partial)$|^\.DS_Store$/;

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const posix = rel => rel.split(path.sep).join('/');

/** The folders the Job Search and Job Board apps keep only in BigQuery. */
export function jobAppBigQueryFolders({ sharedRoot, userData }) {
  const shared = path.basename(sharedRoot);
  const own = path.basename(userData);
  return [
    { store: `folder:${shared}/career-snapshot-store`, dir: path.join(sharedRoot, 'career-snapshot-store'), shared: true },
    { store: `folder:${shared}/company-research-cache.json`, dir: sharedRoot, files: ['company-research-cache.json'], shared: true },
    { store: `folder:${own}/official-postings`, dir: path.join(userData, 'official-postings') },
    { store: `folder:${own}/application-improvement`, dir: path.join(userData, 'application-improvement') },
    // Last, so `.find(spec => spec.files)` still finds the research cache first.
    seenHistoryFolderSpec({ sharedRoot }),
  ];
}

/** Seen history's three files in the shared folder (ipc/jobsHistory.js). */
export const SEEN_HISTORY_FILES = Object.freeze(['jobs.jobs-history.csv', 'jobs.jobs-history.csv.pending.json', 'jobs.jobs-history.v2.csv']);

/** Seen history's store name for a shared folder. */
export function seenHistoryStore(sharedRoot) {
  return `folder:${path.basename(sharedRoot)}/jobs-history`;
}

/**
 * Seen history on the folder store (Store 2): the v1 CSV, its display
 * receipts and the v2 per-brief CSV, pushed whole and rebuilt byte for byte.
 * Released after the verdicts and before the other folders (G1.8).
 */
export function seenHistoryFolderSpec({ sharedRoot }) {
  return {
    store: seenHistoryStore(sharedRoot),
    dir: sharedRoot,
    files: [...SEEN_HISTORY_FILES],
    shared: true,
    rank: 1,
    // Loaded on use: jobsHistory.js reads this module for its write guard (G0.1).
    mergeStray: async options => (await import('../ipc/jobsHistory.js')).mergeStrayJobsHistoryFiles(options),
  };
}

/**
 * The hot record sets the job apps keep only in BigQuery (bigQueryRecordSet.js),
 * opened beside the folders. A separate list, so the folder list and its order stay as they are.
 */
export function jobAppBigQueryRecordSets({ sharedRoot }) {
  return [roleScreenVerdictRecordSetSpec({ sharedRoot })];
}

export const FOLDER_SCHEMA = 1;

/** Where a folder's state file lives (outboxDir defaults to the configured outbox). */
export function folderStateFile(spec, outboxDir = bigQueryOutboxDir()) {
  if (!outboxDir) throw new Error('The BigQuery outbox is not configured.');
  return path.join(outboxDir, 'folders', `${sha256(spec.store).slice(0, 24)}.json`);
}

function statePaths(spec) {
  const file = folderStateFile(spec);
  return { file, lock: `${file}.lock` };
}

async function readState(file, spec) {
  try {
    const state = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    if (state && typeof state === 'object' && state.store === spec.store) {
      return { ...state, leases: Array.isArray(state.leases) ? state.leases : [], manifest: state.manifest && typeof state.manifest === 'object' ? state.manifest : {} };
    }
  } catch { /* none yet */ }
  return { store: spec.store, dir: spec.dir, leases: [], manifest: {} };
}

async function writeState(file, state) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  await fs.promises.rename(tmp, file);
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

const liveLeases = (leases, isAlive) => leases.filter(lease => lease && isAlive(lease.pid));

/** Included regular files: Map relPath -> absolute path. */
async function listLocal(spec) {
  const out = new Map();
  if (spec.files) {
    for (const name of spec.files) {
      const full = path.join(spec.dir, name);
      const stat = await fs.promises.lstat(full).catch(() => null);
      if (stat?.isFile()) out.set(name, full);
    }
    return out;
  }
  const visit = async (current) => {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && !SCRATCH.test(entry.name)) out.set(posix(path.relative(spec.dir, full)), full);
    }
  };
  await visit(spec.dir);
  return out;
}

async function hashLocal(local) {
  const hashes = new Map();
  for (const [rel, full] of local) {
    const data = await fs.promises.readFile(full).catch(() => null);
    if (data) hashes.set(rel, { sha: sha256(data), data, mtimeMs: (await fs.promises.stat(full).catch(() => null))?.mtimeMs ?? null });
  }
  return hashes;
}

const atMs = value => Date.parse(value?.value ?? value) || 0;

/** Newest version of each file: Map relPath -> { sha, encoding, chunks: Map(index -> content), chunkCount, ingestedAt }. */
function newestVersions(rows) {
  const winners = new Map();
  for (const row of rows) {
    if (Number(row.chunk_index) !== 0) continue;
    const at = atMs(row.ingested_at);
    const recorded = atMs(row.recorded_at);
    const current = winners.get(row.rel_path);
    if (!current || at > current.ingestedAt || (at === current.ingestedAt && recorded > current.recordedAt)) {
      winners.set(row.rel_path, { sha: row.content_sha256 ?? null, encoding: row.encoding, chunkCount: Number(row.chunk_count) || 1, ingestedAt: at, recordedAt: recorded, chunks: new Map() });
    }
  }
  for (const row of rows) {
    const winner = winners.get(row.rel_path);
    if (winner && winner.encoding !== TOMBSTONE_ENCODING && row.content_sha256 === winner.sha) winner.chunks.set(Number(row.chunk_index), row.content ?? '');
  }
  return winners;
}

/**
 * The single-query read used before G1.1: it reads `content` for every
 * version of the store. Kept only for the dry-run comparison
 * (scripts/bigquery-move-hot.mjs --measure); rebuilds use readBigQueryFolderFiles.
 */
export async function readFolderRowsFromBigQuery(client, store) {
  const files = client.tableRef('files');
  const { rows } = await client.query({
    query: `WITH latest AS (
  SELECT rel_path, ARRAY_AGG(STRUCT(content_sha256 AS sha, encoding, ingested_at) ORDER BY ingested_at DESC, recorded_at DESC LIMIT 1)[OFFSET(0)] AS v
  FROM ${files} WHERE store = @store AND chunk_index = 0 GROUP BY rel_path)
SELECT f.rel_path, f.chunk_index, ANY_VALUE(f.chunk_count) AS chunk_count, ANY_VALUE(f.encoding) AS encoding,
  f.content_sha256, ANY_VALUE(f.content) AS content, ANY_VALUE(l.v.ingested_at) AS ingested_at
FROM ${files} f JOIN latest l ON f.rel_path = l.rel_path AND f.content_sha256 = l.v.sha
WHERE f.store = @store
GROUP BY f.rel_path, f.chunk_index, f.content_sha256
UNION ALL
SELECT rel_path, 0, 1, v.encoding, CAST(NULL AS STRING), CAST(NULL AS STRING), v.ingested_at FROM latest WHERE v.encoding = '${TOMBSTONE_ENCODING}'`,
    params: { store },
  });
  return rows;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const VERSIONS_SQL = files => `-- files:versions
SELECT rel_path, chunk_index, chunk_count, encoding, content_sha256, ingested_at, recorded_at
FROM ${files} WHERE store = @store`;

const PRESENT_SQL = (files, ranged) => `-- files:present
SELECT DISTINCT dedup_key FROM ${files}
WHERE store = @store${ranged ? `
  AND recorded_at BETWEEN TIMESTAMP_MILLIS(@lo) AND TIMESTAMP_MILLIS(@hi)` : ''}
  AND dedup_key IN UNNEST(@keys)`;

/** Day ranges [lo, hi] (ms) covering `times`, consecutive days merged. */
function dayRanges(times) {
  const days = [...new Set(times.filter(Number.isFinite).map(ms => Math.floor(ms / DAY_MS)))].sort((a, b) => a - b);
  const ranges = [];
  for (const day of days) {
    const last = ranges[ranges.length - 1];
    if (last && last.lastDay === day - 1) { last.lastDay = day; last.hi = (day + 1) * DAY_MS - 1; } else ranges.push({ lo: day * DAY_MS, hi: (day + 1) * DAY_MS - 1, lastDay: day });
  }
  return ranges.map(({ lo, hi }) => ({ lo, hi }));
}

/** Phase 2 of the rebuild: `content` of the given versions, only in the partitions (days) that hold their rows. */
function contentsQuery(files, store, ranges, shas) {
  const params = { store, shas };
  const clauses = ranges.map((range, index) => {
    params[`lo${index}`] = range.lo;
    params[`hi${index}`] = range.hi;
    return `recorded_at BETWEEN TIMESTAMP_MILLIS(@lo${index}) AND TIMESTAMP_MILLIS(@hi${index})`;
  });
  return {
    query: `-- files:contents
SELECT rel_path, chunk_index, content_sha256, ANY_VALUE(content) AS content
FROM ${files}
WHERE store = @store AND content_sha256 IN UNNEST(@shas)
  AND (${clauses.join('\n    OR ')})
GROUP BY rel_path, chunk_index, content_sha256`,
    params,
  };
}

/** Every recurring query the folder store runs, for dry runs (scripts/bigquery-move-hot.mjs --measure). */
export function folderQueries(client, spec, { ranges = [{ lo: 0, hi: DAY_MS - 1 }], shas = ['x'], keys = ['x'], lo = 0, hi = DAY_MS - 1 } = {}) {
  const files = client.tableRef('files');
  return {
    versions: { query: VERSIONS_SQL(files), params: { store: spec.store } },
    contents: contentsQuery(files, spec.store, ranges, shas),
    present: { query: PRESENT_SQL(files, true), params: { store: spec.store, lo, hi, keys } },
  };
}

/**
 * The folder as BigQuery (plus the outbox) holds it: Map relPath -> Buffer of
 * every file whose newest version is not a tombstone (G1.1 two-phase read).
 * `only` limits it to some relPaths.
 */
export async function readBigQueryFolderFiles(spec, { client, only = null } = {}) {
  await flushBigQueryBuffer();
  const files = client.tableRef('files');
  // Phase 1: metadata only, no `content`.
  const { rows: meta } = await client.query({ query: VERSIONS_SQL(files), params: { store: spec.store } });
  const winners = newestVersions(meta.filter(row => row.store === undefined || row.store === spec.store));
  const pending = newestVersions(await readPendingRows(spec.store));
  for (const [rel, version] of pending) {
    if (!winners.has(rel) || version.ingestedAt >= winners.get(rel).ingestedAt) winners.set(rel, { ...version, pending: true });
  }
  const wanted = new Map();
  for (const [rel, version] of winners) {
    if (version.encoding === TOMBSTONE_ENCODING) { winners.delete(rel); continue; }
    if (spec.files ? !spec.files.includes(rel) : (rel.split('/').includes('..') || path.isAbsolute(rel))) { winners.delete(rel); continue; }
    if (only && !only.has(rel)) { winners.delete(rel); continue; }
    // Metadata rows carry no content; phase 2 fills the chunks.
    if (!version.pending) { version.chunks = new Map(); wanted.set(rel, version); }
  }
  // Phase 2: `content` for the BigQuery winners, in the days their rows sit in
  // (folder rows carry the file's mtime as recorded_at, so this is per row).
  if (wanted.size) {
    const times = meta.filter(row => wanted.get(row.rel_path)?.sha === row.content_sha256).map(row => atMs(row.recorded_at));
    const shas = [...new Set([...wanted.values()].map(version => version.sha))];
    const { rows } = await client.query(contentsQuery(files, spec.store, dayRanges(times), shas));
    for (const row of rows) {
      const version = wanted.get(row.rel_path);
      if (version && row.content_sha256 === version.sha) version.chunks.set(Number(row.chunk_index), row.content ?? '');
    }
  }
  const out = new Map();
  for (const [rel, version] of winners) {
    const parts = [];
    for (let index = 0; index < version.chunkCount; index += 1) {
      if (!version.chunks.has(index)) throw new Error(`BigQuery copy of ${spec.store}/${rel} is missing chunk ${index}.`);
      parts.push(version.chunks.get(index));
    }
    const body = parts.join('');
    const data = version.encoding === 'base64' ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8');
    if (version.sha && sha256(data) !== version.sha) throw new Error(`BigQuery copy of ${spec.store}/${rel} does not match its hash.`);
    out.set(rel, data);
  }
  return out;
}

/** This store's rows still waiting in the outbox (open and sealed batches). */
async function readPendingRows(store) {
  const outbox = bigQueryOutboxDir();
  const files = [path.join(outbox, 'open', 'files.ndjson')];
  for (const name of await fs.promises.readdir(path.join(outbox, 'sealed')).catch(() => [])) {
    if (name.startsWith('files__') && name.endsWith('.ndjson')) files.push(path.join(outbox, 'sealed', name));
  }
  const rows = [];
  for (const file of files) {
    const text = await fs.promises.readFile(file, 'utf8').catch(() => '');
    for (const line of text.split('\n')) {
      if (!line.includes(store)) continue;
      try { const row = JSON.parse(line); if (row?.store === store) rows.push(row); } catch { /* a torn line has no row */ }
    }
  }
  return rows;
}

async function writeFileAtomic(full, data) {
  await fs.promises.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
  const tmp = `${full}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmp, data, { mode: 0o600 });
  await fs.promises.rename(tmp, full);
}

/**
 * Rebuild the folder on disk; returns its manifest (relPath -> sha).
 * `beforeWrite(relPaths)` runs before the first file is written (G1.2).
 */
async function hydrate(spec, client, { only = null, beforeWrite = async () => {} } = {}) {
  const files = await readBigQueryFolderFiles(spec, { client, only });
  const manifest = {};
  if (files.size) await beforeWrite([...files.keys()]);
  for (const [rel, data] of files) {
    await writeFileAtomic(path.join(spec.dir, ...rel.split('/')), data);
    manifest[rel] = sha256(data);
  }
  return manifest;
}

async function removeRel(spec, rel) {
  await fs.promises.rm(path.join(spec.dir, ...rel.split('/')), { force: true });
}

const opened = new Map();

/** True when this process has the folder open. */
export function isBigQueryFolderOpen(spec) {
  return opened.has(spec.store);
}

/**
 * G0.1: true when a process that has NOT opened the folder must not write it,
 * because a state file shows the folder lives in BigQuery. `outboxDir` lets a
 * caller without a configured outbox name it (<sharedRoot>/bigquery-outbox).
 */
export function bigQueryFolderNeedsOpen(spec, { outboxDir = bigQueryOutboxDir() } = {}) {
  if (isBigQueryFolderOpen(spec) || !outboxDir) return false;
  try { return fs.existsSync(folderStateFile(spec, outboxDir)); } catch { return false; }
}

// G0.2: the last holder pushed and deleted every file, nobody holds the folder
// (no lease, live or dead) and nothing was left half done. Files found now were
// written by a process that held no lease.
function isStray(state) {
  return state.cleared === true && state.leases.length === 0 && !state.pending && !state.hydrating && !state.deleting;
}

/**
 * Open a folder for this process (see the header). Resolves to
 * { store, source: 'bigquery' | 'bigquery+stray' | 'disk' | 'shared', files }; throws when the
 * BigQuery read fails, so the caller never works on an empty stand-in.
 */
export async function openBigQueryFolder(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, app = null, log = () => {} } = {}) {
  const { file, lock } = statePaths(spec);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const result = await withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    const others = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    let source;
    if (others.length) source = 'shared';
    else {
      const stray = isStray(state);
      // A rebuild that crashed part way: its files came from BigQuery, so it is redone (G1.2).
      if (state.hydrating) {
        for (const rel of Array.isArray(state.hydrating.files) ? state.hydrating.files : []) await removeRel(spec, String(rel));
        delete state.hydrating;
      }
      // A delete that crashed part way (G1.3): a file that still matches the
      // manifest is in BigQuery. If one changed, the rest is restored from
      // BigQuery so the folder is whole again.
      let restore = null;
      if (state.deleting) {
        const left = await hashLocal(await listLocal(spec));
        let changed = false;
        for (const [rel, item] of left) {
          if (state.manifest[rel] === item.sha) await removeRel(spec, rel); else changed = true;
        }
        delete state.deleting;
        if (changed) restore = new Set(Object.keys(state.manifest).filter(rel => !left.has(rel) || state.manifest[rel] === left.get(rel).sha));
        else state.cleared = true;
      }
      const local = await listLocal(spec);
      if (restore?.size) {
        await hydrate(spec, client, { only: restore, beforeWrite: async (rels) => { state.hydrating = { files: rels }; await writeState(file, state); } });
        delete state.hydrating;
        source = 'disk';
      } else if (local.size && !(stray && typeof spec.mergeStray === 'function')) source = 'disk';
      else if (local.size) {
        // G0.2: rebuild, then fold the stray files in with the store's own merge rule.
        const strayFiles = new Map();
        for (const [rel, full] of local) {
          const data = await fs.promises.readFile(full).catch(() => null);
          if (data) strayFiles.set(rel, data);
        }
        log(`[bigquery] ${spec.store}: ${[...strayFiles.keys()].join(', ')} was written by a process that did not open the store; rebuilding and merging it in.`);
        state.hydrating = { files: [...new Set([...(spec.files || []), ...strayFiles.keys()])] };
        await writeState(file, state);
        for (const rel of strayFiles.keys()) await removeRel(spec, rel);
        state.manifest = await hydrate(spec, client);
        await spec.mergeStray({ dir: spec.dir, stray: strayFiles, log });
        delete state.hydrating;
        state.hydratedAt = now();
        source = 'bigquery+stray';
      } else {
        state.manifest = await hydrate(spec, client, { beforeWrite: async (rels) => { state.hydrating = { files: rels }; await writeState(file, state); } });
        delete state.hydrating;
        state.hydratedAt = now();
        source = 'bigquery';
      }
    }
    delete state.cleared;
    state.dir = spec.dir;
    state.schema = FOLDER_SCHEMA;
    if (app) state.openedBy = { ...(state.openedBy || {}), [app]: FOLDER_SCHEMA };
    state.leases = [...others, { pid, at: now(), ...(app ? { app } : {}) }];
    await writeState(file, state);
    return { store: spec.store, source, files: Object.keys(state.manifest).length };
  }, FOLDER_LOCK);
  opened.set(spec.store, spec);
  return result;
}

/** Rows' recorded_at range, padded a second each way (G1.4). */
function recordedRange(rows) {
  const times = rows.map(row => atMs(row.recorded_at)).filter(ms => ms > 0);
  return times.length ? { lo: Math.min(...times) - 1000, hi: Math.max(...times) + 1000 } : {};
}

/**
 * Dedup keys BigQuery holds, pruned by store and, when known, the rows' own
 * recorded_at range (G1.4): folder rows carry the file's mtime, so a filter
 * on the push day would miss them.
 */
async function presentKeys(client, store, keys, { lo, hi } = {}) {
  const present = new Set();
  const ranged = Number.isFinite(lo) && Number.isFinite(hi);
  for (let i = 0; i < keys.length; i += 10000) {
    const { rows } = await client.query({
      query: PRESENT_SQL(client.tableRef('files'), ranged),
      params: { store, keys: keys.slice(i, i + 10000), ...(ranged ? { lo, hi } : {}) },
    });
    for (const row of rows) present.add(row.dedup_key);
  }
  return present;
}

async function removeEmptyDirs(dir, keepRoot) {
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) await removeEmptyDirs(path.join(dir, entry.name), false);
  }
  if (!keepRoot && !(await fs.promises.readdir(dir).catch(() => ['x'])).length) await fs.promises.rmdir(dir).catch(() => {});
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Release this process's hold on a folder (see the header). Resolves to
 * { store, outcome: 'in-use' | 'unchanged' | 'pushed' | 'kept', pushed, deleted, kept }.
 * `verify(files)` (Map relPath -> Buffer of what was pushed), when given, runs
 * after BigQuery confirmed the push and before anything is deleted; false keeps the files.
 */
export async function releaseBigQueryFolder(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, deadline = Infinity, log = () => {}, otherAppRunning = () => false, verify = null } = {}) {
  const { file, lock } = statePaths(spec);
  return withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    state.leases = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    // A shared folder also stays while the other job app runs a build that takes no lease.
    if (state.leases.length || (spec.shared && otherAppRunning())) {
      await writeState(file, state);
      return { store: spec.store, outcome: 'in-use', pushed: 0, deleted: 0, kept: 0 };
    }
    // A push that missed its quit deadline but has loaded since counts as done,
    // so it is not pushed whole again.
    if (state.pending?.keys?.length) {
      const present = await presentKeys(client, spec.store, state.pending.keys, state.pending).catch(() => null);
      if (present && state.pending.keys.every(key => present.has(key))) state.manifest = state.pending.manifest;
      if (present) delete state.pending;
    }
    const local = await hashLocal(await listLocal(spec));
    const pushId = `${now()}-${pid}-${crypto.randomBytes(4).toString('hex')}`;
    const rows = [];
    for (const [rel, item] of local) {
      if (state.manifest[rel] === item.sha) continue;
      rows.push(...fileRows(spec.store, rel, item.data, { modifiedAt: item.mtimeMs, identityExtra: { pushId } }));
    }
    for (const rel of Object.keys(state.manifest)) {
      if (local.has(rel)) continue;
      const stamp = new Date(now()).toISOString();
      rows.push(buildBigQueryRow('files', {
        identity: { store: spec.store, relPath: rel, deleted: true, pushId },
        recordedAt: stamp,
        columns: { store: spec.store, rel_path: rel, content_sha256: null, size_bytes: 0, modified_at: stamp, encoding: TOMBSTONE_ENCODING, chunk_index: 0, chunk_count: 1, content: null },
      }));
    }
    const localManifest = Object.fromEntries([...local].map(([rel, item]) => [rel, item.sha]));
    let outcome = 'unchanged';
    if (rows.length) {
      enqueueBigQueryRows('files', rows);
      await flushBigQueryBuffer();
      let error = null;
      while (Date.now() < deadline) {
        const result = await flushBigQueryOutbox({ loader: client, force: true }).catch(failure => ({ error: failure?.message || String(failure) }));
        error = result?.error || null;
        if (error) break;
        if (!result?.skipped && !result?.remainingBatches) break;
        await sleep(500);
      }
      const range = recordedRange(rows);
      const present = error ? new Set() : await presentKeys(client, spec.store, rows.map(row => row.dedup_key), range).catch(() => new Set());
      if (!rows.every(row => present.has(row.dedup_key))) {
        log(`[bigquery] ${spec.store}: push not confirmed${error ? ` (${error})` : ''}; the local copy stays and is pushed again next quit.`);
        state.pending = { manifest: localManifest, keys: rows.map(row => row.dedup_key), ...range };
        delete state.cleared;
        await writeState(file, state);
        return { store: spec.store, outcome: 'kept', pushed: 0, deleted: 0, kept: local.size };
      }
      outcome = 'pushed';
    }
    state.manifest = localManifest;
    state.pushedAt = now();
    delete state.pending;
    delete state.cleared;
    if (verify && !(await Promise.resolve(verify(new Map([...local].map(([rel, item]) => [rel, item.data])))).catch(() => false))) {
      log(`[bigquery] ${spec.store}: the copy in BigQuery did not verify; the local copy stays.`);
      state.pending = { manifest: localManifest, keys: [] };
      await writeState(file, state);
      return { store: spec.store, outcome: 'kept', pushed: rows.length, deleted: 0, kept: local.size };
    }
    // Delete only when every file still matches what BigQuery now holds (G1.3).
    // A file written meanwhile keeps the whole folder for the next push, so the
    // next start never opens half a folder and tombstones the rest.
    state.deleting = true;
    await writeState(file, state);
    let deleted = 0;
    let kept = 0;
    const after = await hashLocal(await listLocal(spec));
    if ([...after].every(([rel, item]) => state.manifest[rel] === item.sha)) {
      for (const rel of after.keys()) { await removeRel(spec, rel); deleted += 1; }
      if (!spec.files) {
        await removeEmptyDirs(spec.dir, false);
        await fs.promises.rm(spec.dir, { recursive: true, force: true });
      }
      state.cleared = true;
    } else {
      kept = after.size;
      // Not cleared: the next start opens these as they are, and the next release pushes them.
      state.pending = { manifest: state.manifest, keys: [] };
    }
    delete state.deleting;
    await writeState(file, state);
    return { store: spec.store, outcome, pushed: rows.length, deleted, kept };
  }, FOLDER_LOCK);
}

/** Open every folder at once; resolves once all are on disk (rejects if any fails). */
export async function openBigQueryFolders(specs, options = {}) {
  const settled = await Promise.allSettled(specs.map(spec => openBigQueryFolder(spec, options)));
  const failed = settled.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map(result => result.value);
}

// Quit order (G1.8): smallest and most shared first, so a big push cannot use
// up the budget before them: verdicts (rank 0), seen history (1), then the
// other folders (2). A spec may carry its own rank.
const FOLDER_RELEASE_RANK = 2;

/** Release every folder and record set this process opened, within `budgetMs`. Never throws. */
export async function releaseBigQueryFolders({ budgetMs = 20000, ...options } = {}) {
  const deadline = Date.now() + budgetMs;
  const results = [];
  // The app's quit passes no client; without one nothing could load or be
  // confirmed, and every store would wait out the budget and stay on disk.
  if (!options.client && (opened.size || openedBigQueryRecordSets().length)) {
    try { options.client = (await import('./bigQueryClient.js')).getBigQueryClient(); } catch (error) { options.log?.(`[bigquery] no BigQuery client at quit: ${error?.message || error}`); }
  }
  const queue = [
    ...openedBigQueryRecordSets().map(spec => ({ spec, rank: Number.isFinite(spec.rank) ? spec.rank : FOLDER_RELEASE_RANK, records: true })),
    ...[...opened.values()].map(spec => ({ spec, rank: Number.isFinite(spec.rank) ? spec.rank : FOLDER_RELEASE_RANK, records: false })),
  ].sort((a, b) => a.rank - b.rank);
  for (const { spec, records } of queue) {
    try {
      results.push(await (records ? releaseBigQueryRecordSet : releaseBigQueryFolder)(spec, { ...options, deadline }));
    } catch (error) { options.log?.(`[bigquery] ${spec.store}: release failed: ${error?.message || error}`); }
    if (records) forgetBigQueryRecordSet(spec); else opened.delete(spec.store);
  }
  return results;
}

/**
 * App start: open the job apps' folders, asking `ask(error)` ('retry' | 'quit')
 * when BigQuery cannot be read. Resolves true once open, false on 'quit'.
 */
export async function openJobAppBigQueryFolders({ sharedRoot, userData, client = null, ask, log = () => {}, app = null }) {
  const specs = jobAppBigQueryFolders({ sharedRoot, userData });
  const recordSets = jobAppBigQueryRecordSets({ sharedRoot });
  for (;;) {
    try {
      client ||= (await import('./bigQueryClient.js')).getBigQueryClient();
      // The record sets open in parallel with the folders; any failure fails the open.
      // Settled before a retry, so a retry never races an open still running.
      const settled = await Promise.allSettled([
        openBigQueryFolders(specs, { client, app, log }),
        ...recordSets.map(spec => openBigQueryRecordSet(spec, { client, app })),
      ]);
      const failed = settled.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      const [folders, ...sets] = settled.map(result => result.value);
      for (const result of folders) log(`[bigquery] ${result.store}: opened from ${result.source} (${result.files} files)`);
      for (const result of sets) log(`[bigquery] ${result.store}: opened from ${result.source} (${result.records} records)`);
      return true;
    } catch (error) {
      log(`[bigquery] could not load the folders kept in BigQuery: ${error?.message || error}`);
      if ((await ask(error)) !== 'retry') return false;
    }
  }
}
