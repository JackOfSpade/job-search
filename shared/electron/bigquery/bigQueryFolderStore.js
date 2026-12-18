/**
 * Folders whose only lasting home is BigQuery (docs/bigquery-storage-design.md,
 * "BigQuery-only folders"). The apps keep using the folder on disk exactly as
 * before; it is temporary:
 *
 *   open     at app start, when no other running app has the folder open and
 *            it is not on disk, it is rebuilt from BigQuery: the newest version
 *            of every file in the `folder_files` table, plus versions still waiting in
 *            the outbox. A folder already on disk (another app has it open, or
 *            a crash left it) is used as it is; files written into a folder
 *            nobody held are not (see stray files below).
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
 *   - files found after the last holder pushed and deleted everything
 *     (`cleared`, no lease, nothing half done) were written by a process that
 *     held no lease: a spec with `mergeStray` rebuilds and folds them in (G0.2);
 *     any other spec keeps them beside the state file and rebuilds from BigQuery;
 *   - a release deletes the local copy only when every file still matches what
 *     BigQuery holds, so the next start never sees half a folder;
 *   - a `keepLocal` spec's copy is not deleted: the next open after a clean
 *     release checks it against BigQuery and fetches only what differs.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { bigQueryFlushCannotProceed, bigQueryOutboxDir, bigQueryOutboxHeadroom, buildBigQueryRow, enqueueBigQueryRows, flushBigQueryBuffer, flushBigQueryOutbox, readBigQueryOutboxRows } from './bigQueryOutbox.js';
import { FILE_CHUNK_CHARS, fileRows } from './bigQueryMirror.js';
import { FOLDER_BASE_CACHE, folderBaseCacheName, folderStateFileIn, folderTailName, jobStreamsStore, parseFolderTail } from './bigQueryFolderPaths.js';
import { createSha256State, digestSha256, serializeSha256, sha256StateFor, updateSha256Async } from './resumableSha256.js';
import { FOLDER_FILES_TABLE } from './bigQueryTables.js';
import { FOLDER_CONTENTS_MAX_BYTES_BILLED } from './bigQueryClient.js';
import { forgetBigQueryRecordSet, openBigQueryRecordSet, openedBigQueryRecordSets, releaseBigQueryRecordSet } from './bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from './roleScreenVerdictRecordSet.js';
import { createBigQueryReleaseProgress } from './bigQueryReleaseProgress.js';
import { LOCK_WAIT_SHOWN_MS, recordBigQueryTiming } from './bigQueryTimings.js';

const FOLDER_LOCK = { staleMs: 10 * 60 * 1000, timeoutMs: 10 * 60 * 1000 };
export const TOMBSTONE_ENCODING = 'deleted';
// Writers' own scratch files and fetched base caches of tails; never data.
const SCRATCH = /(\.tmp|\.lock|\.partial)$|^\.DS_Store$/;
const skipLocal = name => SCRATCH.test(name) || FOLDER_BASE_CACHE.test(name);

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const posix = rel => rel.split(path.sep).join('/');

/** The folders the Job Search and Job Board apps keep only in BigQuery. */
export function jobAppBigQueryFolders({ sharedRoot, userData }) {
  const shared = path.basename(sharedRoot);
  const own = path.basename(userData);
  return [
    { store: `folder:${shared}/career-snapshot-store`, dir: path.join(sharedRoot, 'career-snapshot-store'), shared: true },
    { store: `folder:${shared}/company-research-cache.json`, dir: sharedRoot, files: ['company-research-cache.json'], shared: true },
    // keepLocal: the copy stays on disk after the quit and the next open only
    // fetches what differs from BigQuery (downloading it all held up the first window).
    { store: `folder:${own}/official-postings`, dir: path.join(userData, 'official-postings'), keepLocal: true },
    { store: `folder:${own}/application-improvement`, dir: path.join(userData, 'application-improvement') },
    // After the research cache, so `.find(spec => spec.files)` still finds it first.
    jobStreamsFolderSpec({ sharedRoot }),
    // Before seen history: existing tests keep that spec last.
    ...sharedMemoryFolderSpecs({ sharedRoot }),
    seenHistoryFolderSpec({ sharedRoot }),
  ];
}

/** Shared job memory files (ipc/jobSharedMemory.js), one spec per file in the shared folder. */
export const SHARED_MEMORY_FILES = Object.freeze(['job-scan-memory.json', 'job-board-deletions.json']);

export function sharedMemoryFolderSpecs({ sharedRoot }) {
  const shared = path.basename(sharedRoot);
  return SHARED_MEMORY_FILES.map(file => ({ store: `folder:${shared}/${file}`, dir: sharedRoot, files: [file], shared: true }));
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

/** A job-stream day file (<streamKey>/<YYYY-MM-DD>.jsonl): fetched only when a reader needs it. */
export const JOB_STREAM_DAY_FILE = /(^|\/)\d{4}-\d{2}-\d{2}\.jsonl$/;

/** Lazy files of a job-streams folder: the day files and each stream's send index (44 MB in all; fetched on first use). */
export const JOB_STREAM_LAZY_FILE = /(^|\/)(\d{4}-\d{2}-\d{2}\.jsonl|send-index\.ndjson)$/;

/**
 * The job listing streams (Store 3, ipc/jobListingStream.js): a lazy folder.
 * The open reads only metadata and fetches the small files (each stream.json);
 * a day file or a send index is fetched when a reader first needs it.
 * Day files and the send index only grow, so a release pushes just the bytes
 * appended since the version BigQuery holds (append segments). Released after
 * the other folders (G1.8).
 */
export function jobStreamsFolderSpec({ sharedRoot }) {
  const spec = {
    store: jobStreamsStore(sharedRoot),
    dir: path.join(sharedRoot, 'job-streams'),
    shared: true,
    lazy: JOB_STREAM_LAZY_FILE,
    appendOnly: /\.(jsonl|ndjson)$/,
    rank: 3,
  };
  // Loaded on use: jobStreamFolderStore.js imports ipc/jobListingStream.js, which installs the read hooks.
  spec.onOpen = async ({ client }) => (await import('./jobStreamFolderStore.js')).installJobStreamStorage(spec, { client });
  spec.onClose = async () => (await import('./jobStreamFolderStore.js')).uninstallJobStreamStorage(spec);
  // Appends already queued (a run's last status at quit) land before the push.
  spec.beforeRelease = async () => (await import('../ipc/jobListingStream.js')).drainJobListingStreamWrites();
  return spec;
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
  return folderStateFileIn(spec.store, outboxDir);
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
      else if (entry.isFile() && !skipLocal(entry.name)) out.set(posix(path.relative(spec.dir, full)), full);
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
  const files = client.tableRef(FOLDER_FILES_TABLE);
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
    maximumBytesBilled: FOLDER_CONTENTS_MAX_BYTES_BILLED,
  };
}

/** Every recurring query the folder store runs, for dry runs (scripts/bigquery-move-hot.mjs --measure). */
export function folderQueries(client, spec, { ranges = [{ lo: 0, hi: DAY_MS - 1 }], shas = ['x'], keys = ['x'], lo = 0, hi = DAY_MS - 1 } = {}) {
  const files = client.tableRef(FOLDER_FILES_TABLE);
  return {
    versions: { query: VERSIONS_SQL(files), params: { store: spec.store } },
    contents: contentsQuery(files, spec.store, ranges, shas),
    present: { query: PRESENT_SQL(files, true), params: { store: spec.store, lo, hi, keys } },
  };
}

/** The sha of every file BigQuery (plus the outbox) holds, no `content` read: Map relPath -> sha. */
async function readBigQueryFolderVersions(spec, { client }) {
  await flushBigQueryBuffer();
  const { rows } = await client.query({ query: VERSIONS_SQL(client.tableRef(FOLDER_FILES_TABLE)), params: { store: spec.store } });
  const winners = newestVersions(rows.filter(row => row.store === undefined || row.store === spec.store));
  for (const [rel, version] of newestVersions(await readFolderOutboxRows(spec.store))) {
    if (!winners.has(rel) || version.ingestedAt >= winners.get(rel).ingestedAt) winners.set(rel, version);
  }
  const usable = rel => (spec.files ? spec.files.includes(rel) : !(rel.split('/').includes('..') || path.isAbsolute(rel)));
  return new Map([...winners].filter(([rel, version]) => version.encoding !== TOMBSTONE_ENCODING && usable(rel)).map(([rel, version]) => [rel, version.sha]));
}

/**
 * The folder as BigQuery (plus the outbox) holds it: Map relPath -> Buffer of
 * every file whose newest version is not a tombstone (G1.1 two-phase read).
 * `only` limits it to some relPaths.
 */
export async function readBigQueryFolderFiles(spec, { client, only = null } = {}) {
  await flushBigQueryBuffer();
  const files = client.tableRef(FOLDER_FILES_TABLE);
  // Phase 1: metadata only, no `content`.
  const { rows: meta } = await client.query({ query: VERSIONS_SQL(files), params: { store: spec.store } });
  const winners = newestVersions(meta.filter(row => row.store === undefined || row.store === spec.store));
  const pending = newestVersions(await readFolderOutboxRows(spec.store));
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

/** A folder's rows still in the outbox (open and sealed batches): folder_files, plus `files` rows an older build queued (the flush moves them). */
async function readFolderOutboxRows(store) {
  const match = row => row.store === store;
  return [
    ...await readBigQueryOutboxRows(FOLDER_FILES_TABLE, match, { hint: store }),
    ...await readBigQueryOutboxRows('files', match, { hint: store }),
  ];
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
  if (files.size) await beforeWrite([...files.keys()]);
  return writeFolderFiles(spec, files);
}

/** Write files read from BigQuery into the folder; returns their manifest (relPath -> sha). */
async function writeFolderFiles(spec, files) {
  const manifest = {};
  for (const [rel, data] of files) {
    await writeFileAtomic(path.join(spec.dir, ...rel.split('/')), data);
    manifest[rel] = sha256(data);
  }
  return manifest;
}

// G0.2: the stray files' bytes, kept beside the state file while their merge runs.
const strayCopyFile = stateFile => `${stateFile}.stray`;

async function saveStrayCopy(stateFile, strayFiles) {
  const copy = Object.fromEntries([...strayFiles].map(([rel, data]) => [rel, Buffer.from(data).toString('base64')]));
  await writeFileAtomic(strayCopyFile(stateFile), `${JSON.stringify(copy)}\n`);
}

/** Puts the saved stray files back in the folder; false when there is no readable copy. */
async function restoreStrayCopy(spec, stateFile) {
  let copy;
  try { copy = JSON.parse(await fs.promises.readFile(strayCopyFile(stateFile), 'utf8')); } catch { return false; }
  if (!copy || typeof copy !== 'object') return false;
  let restored = false;
  for (const [rel, base64] of Object.entries(copy)) {
    if (typeof base64 !== 'string' || rel.split('/').includes('..') || path.isAbsolute(rel)) continue;
    if (spec.files && !spec.files.includes(rel)) continue;
    await writeFileAtomic(path.join(spec.dir, ...rel.split('/')), Buffer.from(base64, 'base64'));
    restored = true;
  }
  return restored;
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
 * { store, source: 'bigquery' | 'bigquery+stray' | 'bigquery+stray-kept' | 'disk' | 'shared', files, lockWaitMs }
 * (lockWaitMs: how long it waited for the folder's lock before starting); throws when the
 * BigQuery read fails, so the caller never works on an empty stand-in.
 */
export async function openBigQueryFolder(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, app = null, log = () => {} } = {}) {
  if (spec.lazy) return openLazyFolder(spec, { client, pid, isAlive, now, app, log });
  const { file, lock } = statePaths(spec);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  // Time spent waiting for this folder's lock, kept apart (see openLazyFolder).
  const asked = performance.now();
  let lockWaitMs = 0;
  const result = await withCrossProcessLock(lock, async () => {
    lockWaitMs = Math.round(performance.now() - asked);
    const state = await readState(file, spec);
    const others = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    let source;
    let strayCopyDone = false;
    if (others.length) source = 'shared';
    else {
      let stray = isStray(state);
      // A rebuild that crashed part way: its files came from BigQuery, so it is redone (G1.2).
      if (state.hydrating) {
        for (const rel of Array.isArray(state.hydrating.files) ? state.hydrating.files : []) await removeRel(spec, String(rel));
        // A stray merge that crashed part way: its stray files are back from their
        // saved copy and merged again, so they are never lost.
        if (state.hydrating.stray && await restoreStrayCopy(spec, file)) stray = true;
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
      if (spec.keepLocal && state.kept && local.size) {
        const fetched = await syncKeptFolder(spec, { client, state, file, now, log });
        state.hydratedAt = now();
        source = fetched ? 'disk+bigquery' : 'disk';
      } else if (restore?.size) {
        await hydrate(spec, client, { only: restore, beforeWrite: async (rels) => { state.hydrating = { files: rels }; await writeState(file, state); } });
        delete state.hydrating;
        source = 'disk';
      } else if (local.size && !stray) source = 'disk';
      else if (local.size && typeof spec.mergeStray !== 'function') {
        // Files found after the last holder pushed and deleted everything were
        // written by a process that held no lease. Without a merge rule they
        // are not the folder: using them as it is made the next quit push them
        // and delete every other file (2026-12-01, the improvement folder lost
        // its counter, watch list and archives). They are kept beside the state
        // file and the folder is rebuilt from BigQuery.
        const strayFiles = new Map();
        for (const [rel, full] of local) {
          const data = await fs.promises.readFile(full).catch(() => null);
          if (data) strayFiles.set(rel, data);
        }
        // BigQuery is read before the stray files are touched: a failed read leaves them in place.
        const fromBigQuery = await readBigQueryFolderFiles(spec, { client });
        const aside = `${file}.stray-${now()}`;
        await writeFileAtomic(aside, `${JSON.stringify(Object.fromEntries([...strayFiles].map(([rel, data]) => [rel, Buffer.from(data).toString('base64')])))}\n`);
        log(`[bigquery] ${spec.store}: ${[...strayFiles.keys()].join(', ')} was written by a process that did not open the store; kept in ${aside} and rebuilt from BigQuery.`);
        state.hydrating = { files: [...new Set([...strayFiles.keys(), ...fromBigQuery.keys()])] };
        await writeState(file, state);
        for (const rel of strayFiles.keys()) await removeRel(spec, rel);
        state.manifest = await writeFolderFiles(spec, fromBigQuery);
        delete state.hydrating;
        state.hydratedAt = now();
        source = 'bigquery+stray-kept';
      } else if (local.size) {
        // G0.2: rebuild, then fold the stray files in with the store's own merge rule.
        const strayFiles = new Map();
        for (const [rel, full] of local) {
          const data = await fs.promises.readFile(full).catch(() => null);
          if (data) strayFiles.set(rel, data);
        }
        log(`[bigquery] ${spec.store}: ${[...strayFiles.keys()].join(', ')} was written by a process that did not open the store; rebuilding and merging it in.`);
        // BigQuery is read before the stray files are touched: a failed read
        // leaves them where they are, and the next open merges them again.
        const fromBigQuery = await readBigQueryFolderFiles(spec, { client });
        // A copy beside the state file until the open is recorded: a crash from
        // here on restores them from it (above) and merges them again.
        await saveStrayCopy(file, strayFiles);
        strayCopyDone = true;
        state.hydrating = { files: [...new Set([...(spec.files || []), ...strayFiles.keys(), ...fromBigQuery.keys()])], stray: true };
        await writeState(file, state);
        for (const rel of strayFiles.keys()) await removeRel(spec, rel);
        state.manifest = await writeFolderFiles(spec, fromBigQuery);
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
    delete state.kept;
    state.dir = spec.dir;
    state.schema = FOLDER_SCHEMA;
    if (app) state.openedBy = { ...(state.openedBy || {}), [app]: FOLDER_SCHEMA };
    state.leases = [...others, { pid, at: now(), ...(app ? { app } : {}) }];
    await writeState(file, state);
    if (strayCopyDone) await fs.promises.rm(strayCopyFile(file), { force: true });
    return { store: spec.store, source, files: Object.keys(state.manifest).length };
  }, FOLDER_LOCK);
  result.lockWaitMs = lockWaitMs;
  opened.set(spec.store, spec);
  return result;
}

/**
 * Open a copy kept by the last clean quit (`keepLocal`): the same result as a
 * rebuild from BigQuery, reusing every file that already matches it. A local
 * file BigQuery holds differently, or not at all, is saved beside the state
 * file before it is replaced or removed. Safe to repeat after a crash.
 * Resolves to how many files were fetched or removed.
 */
async function syncKeptFolder(spec, { client, state, file, now, log }) {
  const held = await readBigQueryFolderVersions(spec, { client });
  const local = await hashLocal(await listLocal(spec));
  const fetch = new Set([...held].filter(([rel, sha]) => local.get(rel)?.sha !== sha).map(([rel]) => rel));
  const extra = [...local.keys()].filter(rel => !held.has(rel));
  // Read before anything local is touched: a failed read leaves the copy as it was.
  const files = fetch.size ? await readBigQueryFolderFiles(spec, { client, only: fetch }) : new Map();
  // Changed or added since the last quit by something that did not open the store.
  const unpushed = [...local].filter(([rel, item]) => state.manifest[rel] !== item.sha && held.get(rel) !== item.sha);
  if (unpushed.length) {
    const aside = `${file}.stray-${now()}`;
    await writeFileAtomic(aside, `${JSON.stringify(Object.fromEntries(unpushed.map(([rel, item]) => [rel, item.data.toString('base64')])))}\n`);
    log(`[bigquery] ${spec.store}: ${unpushed.map(([rel]) => rel).join(', ')} was written by a process that did not open the store; kept in ${aside} and replaced by the BigQuery copy.`);
  }
  if (files.size || extra.length) {
    state.hydrating = { files: [...files.keys()] };
    await writeState(file, state);
    await writeFolderFiles(spec, files);
    for (const rel of extra) await removeRel(spec, rel);
    delete state.hydrating;
  }
  state.manifest = Object.fromEntries(held);
  return files.size + extra.length;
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
      query: PRESENT_SQL(client.tableRef(FOLDER_FILES_TABLE), ranged),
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
export async function releaseBigQueryFolder(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, deadline = Infinity, log = () => {}, otherAppRunning = () => false, verify = null, progress = null } = {}) {
  progress?.phase('checking');
  // Writes already under way finish first, so they are in what is pushed (bounded by the deadline).
  if (typeof spec.beforeRelease === 'function') {
    let timer;
    await Promise.race([
      Promise.resolve().then(() => spec.beforeRelease()).catch(() => {}),
      new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, Math.min(deadline - Date.now(), 5000))); }),
    ]);
    clearTimeout(timer);
  }
  if (spec.lazy) return releaseLazyFolder(spec, { client, pid, isAlive, now, deadline, log, otherAppRunning, verify, progress });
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
      rows.push(buildBigQueryRow(FOLDER_FILES_TABLE, {
        identity: { store: spec.store, relPath: rel, deleted: true, pushId },
        recordedAt: stamp,
        columns: { store: spec.store, rel_path: rel, content_sha256: null, size_bytes: 0, modified_at: stamp, encoding: TOMBSTONE_ENCODING, chunk_index: 0, chunk_count: 1, content: null },
      }));
    }
    const localManifest = Object.fromEntries([...local].map(([rel, item]) => [rel, item.sha]));
    let outcome = 'unchanged';
    if (rows.length) {
      progress?.expect(rows);
      enqueueBigQueryRows(FOLDER_FILES_TABLE, rows);
      await flushBigQueryBuffer();
      let error = null;
      while (Date.now() < deadline) {
        const result = await flushBigQueryOutbox({ loader: client, force: true }).catch(failure => ({ error: failure?.message || String(failure) }));
        error = result?.error || null;
        if (error) break;
        if (bigQueryFlushCannotProceed(result)) { error = `outbox ${result.skipped}`; break; }
        if (!result?.skipped && !result?.remainingBatches) break;
        await sleep(500);
      }
      const range = recordedRange(rows);
      progress?.phase('confirming');
      const present = error ? new Set() : await presentKeys(client, spec.store, rows.map(row => row.dedup_key), range).catch(() => new Set());
      progress?.confirm(present);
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
    if (spec.keepLocal) {
      state.kept = true;
      await writeState(file, state);
      return { store: spec.store, outcome, pushed: rows.length, deleted: 0, kept: local.size };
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

// ---------------------------------------------------------------- lazy folders with append segments
//
// A spec with `lazy` (a RegExp of relPaths fetched on demand) is opened from
// metadata only: the manifest (what BigQuery holds) and each file's size go in
// the state file, the files that do not match `lazy` are fetched, and the rest
// stay in BigQuery until ensureFolderFiles fetches them (the download runs
// outside the folder lock). A release never writes a tombstone just because a
// file is not local: only paths named in the state's `removed` list get one
// (markFolderFilesRemoved). Files matching `appendOnly` are pushed as append
// segments when their local bytes start with the version BigQuery holds; a
// segment row's identity is content-derived (no pushId, G1.6), so re-sending
// it after a missed quit stores nothing new.

const APPEND_VERSIONS_SQL = (files, forRels = false) => `-- files:versions
SELECT rel_path, chunk_index, chunk_count, encoding, content_sha256, size_bytes, base_sha256, segment_offset, ingested_at, recorded_at
FROM ${files} WHERE store = @store${forRels ? ' AND rel_path IN UNNEST(@rels)' : ''}`;

function appendContentsQuery(files, store, ranges, shas) {
  const { query, ...options } = contentsQuery(files, store, ranges, shas);
  return {
    ...options,
    query: query
      .replace('SELECT rel_path, chunk_index, content_sha256, ANY_VALUE(content)', 'SELECT rel_path, chunk_index, content_sha256, base_sha256, segment_offset, ANY_VALUE(content)')
      .replace('GROUP BY rel_path, chunk_index, content_sha256', 'GROUP BY rel_path, chunk_index, content_sha256, base_sha256, segment_offset'),
  };
}

/** Every recurring query of a lazy folder, for dry runs (scripts/bigquery-move-hot.mjs --measure). */
export function lazyFolderQueries(client, spec, { ranges = [{ lo: 0, hi: DAY_MS - 1 }], shas = ['x'], rels = ['x'] } = {}) {
  const files = client.tableRef(FOLDER_FILES_TABLE);
  return {
    versions: { query: APPEND_VERSIONS_SQL(files), params: { store: spec.store } },
    versionsFor: { query: APPEND_VERSIONS_SQL(files, true), params: { store: spec.store, rels } },
    contents: appendContentsQuery(files, spec.store, ranges, shas),
  };
}

const repKey = (sha, base, offset) => `${sha}\n${base ?? ''}\n${base ? offset : ''}`;

/** Metadata rows -> Map relPath -> Map repKey -> { sha, base, offset, encoding, chunkCount, size, ingestedAt, times }. */
function appendVersions(rows) {
  const byRel = new Map();
  for (const row of rows) {
    const rel = row.rel_path;
    const base = row.base_sha256 ?? null;
    const offset = base ? Number(row.segment_offset) : 0;
    const key = repKey(row.content_sha256 ?? null, base, offset);
    if (!byRel.has(rel)) byRel.set(rel, new Map());
    const reps = byRel.get(rel);
    let rep = reps.get(key);
    if (!rep) {
      rep = { sha: row.content_sha256 ?? null, base, offset, encoding: row.encoding, chunkCount: Number(row.chunk_count) || 1, size: Number(row.size_bytes) || 0, ingestedAt: 0, times: [], indexes: new Set(), key };
      reps.set(key, rep);
    }
    rep.times.push(atMs(row.recorded_at));
    rep.indexes.add(Number(row.chunk_index));
    if (Number(row.chunk_index) === 0) rep.ingestedAt = Math.max(rep.ingestedAt, atMs(row.ingested_at));
  }
  return byRel;
}

const complete = rep => rep.indexes.size === rep.chunkCount && [...rep.indexes].every(index => index >= 0 && index < rep.chunkCount);

/**
 * The version BigQuery holds for one file: the newest pushed whose every
 * chunk, and every chunk of its chain, has loaded (a version with a chunk
 * still missing is not held yet, so its file is pushed again). A day file only
 * grows, so a tie goes to the larger.
 */
function winnerOf(reps) {
  let best = null;
  for (const rep of reps.values()) {
    if (!rep.ingestedAt || !complete(rep)) continue;
    if (best && !(rep.ingestedAt > best.ingestedAt || (rep.ingestedAt === best.ingestedAt && rep.size > best.size))) continue;
    if (rep.encoding !== TOMBSTONE_ENCODING) {
      try { chainFor(null, null, reps, rep.sha); } catch { continue; }
    }
    best = rep;
  }
  return best;
}

/** The representations that rebuild version `sha`: a whole one, then segments in offset order. */
function chainFor(spec, rel, reps, sha) {
  const chain = [];
  const visited = new Set();
  for (let current = sha; ;) {
    if (visited.has(current)) throw new Error(`BigQuery copy of ${spec?.store}/${rel} has a loop in its segments.`);
    visited.add(current);
    const candidates = [...(reps?.values() || [])].filter(rep => rep.sha === current && rep.encoding !== TOMBSTONE_ENCODING && complete(rep));
    const rep = candidates.find(item => !item.base) || candidates.sort((a, b) => b.offset - a.offset)[0];
    if (!rep) throw new Error(`BigQuery copy of ${spec?.store}/${rel} is missing version ${String(current).slice(0, 12)}.`);
    chain.unshift(rep);
    if (!rep.base) return chain;
    current = rep.base;
  }
}

/**
 * The size of version `sha` of `rel` when `rows` (metadata rows of
 * folder_files, as APPEND_VERSIONS_SQL selects them) hold every chunk of it and
 * of every segment it is built on; null otherwise. A tombstone loaded after it
 * does not matter: its chunks stay, and readBigQueryLazyFiles reads them.
 */
export function folderVersionHeld(rows, rel, sha) {
  const reps = appendVersions((Array.isArray(rows) ? rows : []).filter(row => row?.rel_path === rel)).get(rel);
  if (!reps || !sha) return null;
  try {
    const chain = chainFor(null, rel, reps, sha);
    return chain[chain.length - 1].size;
  } catch {
    return null;
  }
}

/**
 * Files of a lazy folder as BigQuery holds them: `targets` is [[relPath, sha]];
 * resolves to Map relPath -> Buffer. Every sha in each append chain is checked.
 * `meta` is the phase-1 rows of an earlier read, reused when it names the version.
 */
export async function readBigQueryLazyFiles(spec, targets, { client, meta = null, purpose = 'fetch' } = {}) {
  if (!client) throw new Error(`No BigQuery client to read ${spec.store}.`);
  const out = new Map();
  if (!targets.length) return out;
  const label = `${purpose}: ${targets.slice(0, 3).map(([rel]) => rel).join(', ')}${targets.length > 3 ? ` +${targets.length - 3}` : ''}`;
  const files = client.tableRef(FOLDER_FILES_TABLE);
  const versionKey = (rel, sha) => `${rel}\n${sha}`;
  const metaVersions = meta ? new Set(meta.map(row => versionKey(row.rel_path, row.content_sha256))) : null;
  const known = metaVersions && targets.every(([rel, sha]) => metaVersions.has(versionKey(rel, sha)));
  let rows = known ? meta : null;
  if (!rows) {
    await client.ensureTables?.();
    rows = (await client.query({ query: APPEND_VERSIONS_SQL(files, true), params: { store: spec.store, rels: targets.map(([rel]) => rel) }, label })).rows;
  }
  const targetRels = new Set(targets.map(([rel]) => rel));
  const versions = appendVersions(rows.filter(row => (row.store === undefined || row.store === spec.store) && targetRels.has(row.rel_path)));
  const chains = targets.map(([rel, sha]) => [rel, sha, chainFor(spec, rel, versions.get(rel), sha)]);
  const reps = chains.flatMap(([, , chain]) => chain);
  const chunks = new Map(reps.map(rep => [rep, new Map()]));
  const { rows: contents } = await client.query({ ...appendContentsQuery(files, spec.store, dayRanges(reps.flatMap(rep => rep.times)), [...new Set(reps.map(rep => rep.sha))]), label });
  // Content rows by file and representation, so each chain takes only its own.
  const contentsByRep = new Map();
  for (const row of contents) {
    const key = `${row.rel_path}\n${repKey(row.content_sha256, row.base_sha256 ?? null, Number(row.segment_offset))}`;
    if (!contentsByRep.has(key)) contentsByRep.set(key, []);
    contentsByRep.get(key).push(row);
  }
  for (const [rel, , chain] of chains) {
    for (const rep of chain) {
      for (const row of contentsByRep.get(`${rel}\n${rep.key}`) || []) chunks.get(rep).set(Number(row.chunk_index), row.content ?? '');
    }
  }
  for (const [rel, sha, chain] of chains) {
    // One running hash over the pieces, read at each segment boundary, and one
    // concat at the end: re-hashing (and re-copying) the whole prefix for every
    // segment made a long chain cost k times the file, on the main thread.
    const pieces = [];
    let length = 0;
    let hash = null;
    for (const rep of chain) {
      const parts = [];
      for (let index = 0; index < rep.chunkCount; index += 1) {
        if (!chunks.get(rep).has(index)) throw new Error(`BigQuery copy of ${spec.store}/${rel} is missing chunk ${index}.`);
        parts.push(chunks.get(rep).get(index));
      }
      const body = parts.join('');
      const piece = rep.encoding === 'base64' ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8');
      if (rep.base) {
        if (!hash || length !== rep.offset) throw new Error(`BigQuery copy of ${spec.store}/${rel}: a segment starts at ${rep.offset}, not ${length}.`);
      } else {
        pieces.length = 0;
        length = 0;
        hash = crypto.createHash('sha256');
      }
      pieces.push(piece);
      length += piece.length;
      hash.update(piece);
      if (hash.copy().digest('hex') !== rep.sha) throw new Error(`BigQuery copy of ${spec.store}/${rel} does not match its hash.`);
    }
    // chainFor ends every chain with the representation whose sha is `sha`, so
    // the loop has already hashed the whole file against it; this only guards that.
    if (chain[chain.length - 1]?.sha !== sha) throw new Error(`BigQuery copy of ${spec.store}/${rel} does not match its hash.`);
    out.set(rel, pieces.length === 1 ? pieces[0] : Buffer.concat(pieces, length));
  }
  return out;
}

/** Chunks of a string, never splitting a surrogate pair. */
function chunkText(body, size) {
  const parts = [];
  for (let start = 0; start < body.length || !parts.length;) {
    let end = Math.min(body.length, start + size);
    if (end < body.length && /[\uD800-\uDBFF]/.test(body[end - 1])) end -= 1;
    parts.push(body.slice(start, end));
    start = end;
    if (start >= body.length) break;
  }
  return parts;
}

/**
 * Rows for an append-only file: the bytes after `offset` on top of version
 * `base` (a segment), or the whole file (`base` null). The identity is
 * content-derived, without pushId (G1.6); `epoch` counts the file's earlier
 * tombstones, so a file re-created after one is a new row. `recordedAt` (the
 * partition) defaults to the file's mtime; a segment is given its chain's
 * first time, so a whole chain sits in one day partition and a fetch of it
 * scans that day only, however many days it was appended over.
 */
export function appendSegmentRows(store, relPath, data, { base = null, offset = 0, epoch = 0, modifiedAt = null, recordedAt = modifiedAt, chunkChars = FILE_CHUNK_CHARS, segment: given = null, fileSha: givenSha = null, fileSize: givenSize = null } = {}) {
  // A tail's release passes only the appended bytes (`segment`) and the whole
  // file's hash and size, computed from the base's saved hash state.
  const segment = given ?? (base ? data.subarray(offset) : data);
  const asText = segment.toString('utf8');
  const utf8 = !segment.includes(0) && Buffer.from(asText, 'utf8').equals(segment);
  const body = utf8 ? asText : segment.toString('base64');
  const parts = chunkText(body, chunkChars);
  const segmentSha = sha256(segment);
  const fileSha = givenSha ?? sha256(data);
  const fileSize = givenSize ?? data.length;
  return parts.map((content, index) => buildBigQueryRow(FOLDER_FILES_TABLE, {
    identity: { store, relPath, base, offset: base ? offset : 0, segment: segmentSha, epoch, index },
    recordedAt,
    columns: {
      store,
      rel_path: relPath,
      content_sha256: fileSha,
      size_bytes: fileSize,
      modified_at: modifiedAt ? new Date(modifiedAt).toISOString() : null,
      encoding: utf8 ? 'utf8' : 'base64',
      chunk_index: index,
      chunk_count: parts.length,
      content,
      base_sha256: base,
      segment_offset: base ? offset : null,
    },
  }));
}

// Phase-1 rows this process read at its open, reused by ensureFolderFiles.
const lazyMeta = new Map();
// A lazy folder's state as readers see it, re-read when the state file changes.
const viewCache = new Map();

/** { manifest, sizes, removed: Set, hashes } of a lazy folder (read-only; cached on the state file's mtime). */
export async function lazyFolderView(spec) {
  const { file } = statePaths(spec);
  const stat = await fs.promises.stat(file).catch(() => null);
  const stamp = stat ? `${stat.mtimeMs}:${stat.size}` : 'none';
  const cached = viewCache.get(spec.store);
  if (cached?.stamp === stamp) return cached.view;
  const state = await readState(file, spec);
  const view = { manifest: state.manifest, sizes: state.sizes || {}, removed: new Set(Array.isArray(state.removed) ? state.removed : []), hashes: state.hashes || {} };
  viewCache.set(spec.store, { stamp, view });
  return view;
}

/** Record relPaths as removed (age or cap pruning, a deleted stream): their next release writes tombstones. */
export async function markFolderFilesRemoved(spec, rels) {
  const { file, lock } = statePaths(spec);
  await withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    const removed = new Set(Array.isArray(state.removed) ? state.removed : []);
    const before = removed.size;
    for (const rel of rels) if (state.manifest[rel] && !removed.has(rel)) removed.add(rel);
    if (removed.size !== before) {
      state.removed = [...removed];
      await writeState(file, state);
    }
  }, FOLDER_LOCK);
  viewCache.delete(spec.store);
}

const fetching = new Map();

const relFull = (spec, rel) => path.join(spec.dir, ...rel.split('/'));

// ---------------------------------------------------------------- tails
//
// An append to an append-only file that
// only BigQuery holds goes to a local tail (<name>.<baseSize>.<baseSha>.tail)
// instead of fetching the file first. The file then reads as that base
// version followed by the tail; a reader that needs bytes of the base fetches
// them into <name>.<baseSha>.base (immutable, never pushed). The release
// pushes the tail as an append segment on the version BigQuery holds; the
// whole-file hash the segment row records comes from the base's saved hash
// state (state.hashes, keyed by version sha), never from its bytes.

/** The saved hash state of version `sha` of `size` bytes, checked; null when there is none. */
function savedHash(hashes, sha, size) {
  return sha && Number.isSafeInteger(size) ? sha256StateFor(hashes?.[sha], sha, size) : null;
}

/** Keep the hash states still useful: versions named by the manifest, a pending push or a tail on disk. */
function keepHashes(state, extra = []) {
  const keep = new Set([...Object.values(state.manifest || {}), ...Object.values(state.pending?.manifest || {}), ...extra]);
  state.hashes = Object.fromEntries(Object.entries(state.hashes || {}).filter(([sha]) => keep.has(sha)));
}

/** The hash state of `data` as a saved entry, hashed in steps that yield. */
async function hashStateOf(data, base = null) {
  return base ? updateSha256Async(base, data) : updateSha256Async(createSha256State(), data);
}

/**
 * The tail of `rel`, or null: { full, baseSha, baseSize, size }. One file has
 * at most one tail (only an append that finds none creates one, under the lock).
 */
export async function folderTailOf(spec, rel) {
  const full = relFull(spec, rel);
  const name = path.basename(full);
  let names;
  try { names = await fs.promises.readdir(path.dirname(full)); } catch { return null; }
  for (const entry of names.sort()) {
    const tail = parseFolderTail(entry);
    if (!tail || tail.name !== name) continue;
    const tailFull = path.join(path.dirname(full), entry);
    const stat = await fs.promises.stat(tailFull).catch(() => null);
    if (stat?.isFile()) return { full: tailFull, baseSha: tail.baseSha, baseSize: tail.baseSize, size: stat.size };
  }
  return null;
}

/** Remove the tails and base caches of `rel` (a removed file). */
export async function removeFolderTails(spec, rel) {
  const full = relFull(spec, rel);
  const name = path.basename(full);
  let names;
  try { names = await fs.promises.readdir(path.dirname(full)); } catch { return 0; }
  let removed = 0;
  for (const entry of names) {
    const isTail = parseFolderTail(entry)?.name === name;
    const isBase = FOLDER_BASE_CACHE.test(entry) && entry.slice(0, -'.base'.length).replace(/\.[0-9a-f]{64}$/u, '') === name;
    if (!isTail && !isBase) continue;
    await fs.promises.rm(path.join(path.dirname(full), entry), { force: true });
    if (isTail) removed += 1;
  }
  return removed;
}

/**
 * Where an append to `rel` goes: { path } for the whole local file (local
 * already, new, or fetched now), or { path, tail: { baseSha, baseSize,
 * lastByte } } for a tail. A tail is started only when the version BigQuery
 * holds has a saved hash state and every lease was taken by a build that knows
 * tails; otherwise the file is fetched first, as before.
 */
export async function folderAppendTarget(spec, rel, { client } = {}) {
  const full = relFull(spec, rel);
  const { file, lock } = statePaths(spec);
  const chosen = await withCrossProcessLock(lock, async () => {
    if (fs.existsSync(full)) return { path: full };
    const state = await readState(file, spec);
    const tail = await folderTailOf(spec, rel);
    if (tail) {
      const base = savedHash(state.hashes, tail.baseSha, tail.baseSize);
      return { path: tail.full, tail: { baseSha: tail.baseSha, baseSize: tail.baseSize, lastByte: base ? base.lastByte : undefined } };
    }
    const sha = state.manifest[rel];
    const size = Number(state.sizes?.[rel]);
    if (!sha || (Array.isArray(state.removed) && state.removed.includes(rel)) || !spec.appendOnly?.test(rel)) return { path: full };
    const base = savedHash(state.hashes, sha, size);
    if (!base || !state.leases.length || !state.leases.every(lease => lease?.tails === true)) return null;
    const tailFull = path.join(path.dirname(full), folderTailName(path.basename(full), size, sha));
    await fs.promises.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await (await fs.promises.open(tailFull, 'wx', 0o600)).close();
    return { path: tailFull, tail: { baseSha: sha, baseSize: size, lastByte: base.lastByte } };
  }, FOLDER_LOCK);
  if (chosen) return chosen;
  await ensureFolderFiles(spec, [rel], { client });
  return { path: full };
}

/** Save the hash state of version `sha` (when not saved yet), under the folder lock. */
async function saveHashState(spec, sha, hashState) {
  if (!hashState || digestSha256(hashState) !== sha) return;
  const { file, lock } = statePaths(spec);
  await withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    if (state.hashes?.[sha]) return;
    state.hashes = { ...(state.hashes || {}), [sha]: serializeSha256(hashState) };
    await writeState(file, state);
  }, FOLDER_LOCK);
  viewCache.delete(spec.store);
}

/**
 * The fetched bytes of a tail's base version, as a local file: its path. The
 * base cache is written once (partial, then rename) and never changed; any
 * process may write it, and the tail is never touched.
 */
export async function ensureFolderBase(spec, rel, { baseSha, baseSize }, { client } = {}) {
  const full = relFull(spec, rel);
  const cache = path.join(path.dirname(full), folderBaseCacheName(path.basename(full), baseSha));
  if (fs.existsSync(cache)) return cache;
  if (!fetching.has(cache)) {
    const job = (async () => {
      const data = (await readBigQueryLazyFiles(spec, [[rel, baseSha]], { client, meta: lazyMeta.get(spec.store), purpose: 'tail-base' })).get(rel);
      if (!data || data.length !== baseSize) throw new Error(`BigQuery copy of ${spec.store}/${rel} is ${data?.length ?? 0} bytes, not the ${baseSize} its tail extends.`);
      if (!fs.existsSync(cache)) await writeFileAtomic(cache, data);
      if (!(await lazyFolderView(spec)).hashes?.[baseSha]) await saveHashState(spec, baseSha, await hashStateOf(data));
    })().finally(() => fetching.delete(cache));
    fetching.set(cache, job);
  }
  await fetching.get(cache);
  return cache;
}

/**
 * Make the named files of a lazy folder local. A file already local, removed,
 * not in BigQuery, or represented by a tail (it is read as base + tail) is
 * left as it is. The download runs outside the folder lock into
 * `<file>.<random>.partial`; the lock is taken only to check that the file is
 * still wanted and not local, and to rename it into place.
 */
export async function ensureFolderFiles(spec, rels, { client } = {}) {
  const view = await lazyFolderView(spec);
  const work = [];
  for (const rel of rels) {
    const full = relFull(spec, rel);
    if (fs.existsSync(full)) continue;
    const sha = view.manifest[rel];
    if (!sha || view.removed.has(rel)) continue;
    if (spec.appendOnly?.test(rel) && await folderTailOf(spec, rel)) continue;
    if (!fetching.has(full)) {
      const job = fetchLazyFile(spec, rel, sha, full, client).finally(() => fetching.delete(full));
      fetching.set(full, job);
    }
    work.push(fetching.get(full));
  }
  await Promise.all(work);
}

async function fetchLazyFile(spec, rel, sha, full, client) {
  const { file, lock } = statePaths(spec);
  const data = (await readBigQueryLazyFiles(spec, [[rel, sha]], { client, meta: lazyMeta.get(spec.store), purpose: 'fetch' })).get(rel);
  // An append-only file's hash state is kept, so a later append can start a tail on it.
  const hashState = spec.appendOnly?.test(rel) && !(await lazyFolderView(spec)).hashes?.[sha] ? await hashStateOf(data) : null;
  await fs.promises.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
  const partial = `${full}.${crypto.randomBytes(6).toString('hex')}.partial`;
  await fs.promises.writeFile(partial, data, { mode: 0o600 });
  try {
    await withCrossProcessLock(lock, async () => {
      const state = await readState(file, spec);
      if (hashState && !state.hashes?.[sha] && digestSha256(hashState) === sha) {
        state.hashes = { ...(state.hashes || {}), [sha]: serializeSha256(hashState) };
        await writeState(file, state);
      }
      if (fs.existsSync(full) || state.manifest[rel] !== sha || (state.removed || []).includes(rel)) return;
      // An append started a tail while this was downloading: the file now
      // reads as base + tail, and these bytes are that base when they match.
      const tail = spec.appendOnly?.test(rel) ? await folderTailOf(spec, rel) : null;
      if (tail) {
        const cache = path.join(path.dirname(full), folderBaseCacheName(path.basename(full), tail.baseSha));
        if (tail.baseSha === sha && !fs.existsSync(cache)) await fs.promises.rename(partial, cache);
        return;
      }
      await fs.promises.rename(partial, full);
    }, FOLDER_LOCK);
  } finally {
    await fs.promises.rm(partial, { force: true });
    viewCache.delete(spec.store);
  }
}

/**
 * How a tail (base state `baseState`, bytes `data`) stands against the version
 * BigQuery holds (`heldSha`, `heldSize`): 'held' when that version already is
 * base + tail, 'segment' when it is base + the first `from` bytes of the tail
 * (push the rest on it), 'conflict' otherwise. Never needs the base's bytes.
 */
async function placeTail(baseState, baseSize, data, heldSha, heldSize) {
  const fullState = await hashStateOf(data, baseState);
  const fullSha = digestSha256(fullState);
  const size = baseSize + data.length;
  if (heldSha === fullSha && Number(heldSize) === size) return { kind: 'held', fullState, fullSha, size };
  const from = Number(heldSize) - baseSize;
  if (heldSha && Number.isSafeInteger(from) && from >= 0 && from < data.length) {
    const prefix = from === 0 ? baseState : await hashStateOf(data.subarray(0, from), baseState);
    if (digestSha256(prefix) === heldSha) return { kind: 'segment', from, fullState, fullSha, size };
  }
  return { kind: 'conflict', fullState, fullSha, size };
}

/** A tail's relPath -> { target (the file's relPath), baseSha, baseSize }, or null. */
function tailOfRel(rel) {
  const tail = parseFolderTail(rel);
  return tail ? { target: tail.name, baseSha: tail.baseSha, baseSize: tail.baseSize } : null;
}

/** True when `data` extends version `sha` of `size` bytes. */
const extendsVersion = (data, sha, size) => !!sha && Number.isSafeInteger(size) && size < data.length && sha256(data.subarray(0, size)) === sha;

async function openLazyFolder(spec, { client, pid, isAlive, now, app, log }) {
  const { file, lock } = statePaths(spec);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  let meta = null;
  // Time spent waiting for this folder's lock (another app's or step's work on
  // it), kept apart from the open itself for the bug report's BigQuery Timings.
  const asked = performance.now();
  let lockWaitMs = 0;
  const result = await withCrossProcessLock(lock, async () => {
    lockWaitMs = Math.round(performance.now() - asked);
    const state = await readState(file, spec);
    const others = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    let source = 'shared';
    if (!others.length) {
      const stray = isStray(state);
      // A fetch of the small files that crashed part way is redone (G1.2).
      if (state.hydrating) {
        for (const rel of Array.isArray(state.hydrating.files) ? state.hydrating.files : []) await removeRel(spec, String(rel));
        delete state.hydrating;
      }
      // A delete that crashed part way (G1.3): files that still match are in
      // BigQuery. A missing file is no loss in a lazy folder (it is fetched when needed).
      if (state.deleting) {
        for (const [rel, item] of await hashLocal(await listLocal(spec))) {
          const tail = tailOfRel(rel);
          if (!tail) { if (state.manifest[rel] === item.sha) await removeRel(spec, rel); continue; }
          // A tail goes when BigQuery's version already is its base + its bytes.
          const base = savedHash(state.hashes, tail.baseSha, tail.baseSize);
          if (base && (await placeTail(base, tail.baseSize, item.data, state.manifest[tail.target], state.sizes?.[tail.target])).kind === 'held') await removeRel(spec, rel);
        }
        delete state.deleting;
      }
      // Phase 1 only: what BigQuery holds, without content. The new columns
      // are added first, so this read never names a column the table lacks.
      await client.ensureTables?.();
      ({ rows: meta } = await client.query({ query: APPEND_VERSIONS_SQL(client.tableRef(FOLDER_FILES_TABLE)), params: { store: spec.store } }));
      meta = meta.filter(row => row.store === undefined || row.store === spec.store);
      const manifest = {};
      const sizes = {};
      const roots = {};
      for (const [rel, reps] of appendVersions(meta)) {
        if (rel.split('/').includes('..') || path.isAbsolute(rel)) continue;
        const winner = winnerOf(reps);
        if (!winner || winner.encoding === TOMBSTONE_ENCODING) continue;
        manifest[rel] = winner.sha;
        sizes[rel] = winner.size;
        if (spec.appendOnly?.test(rel)) {
          try { roots[rel] = Math.min(...chainFor(spec, rel, reps, winner.sha)[0].times); } catch { /* winnerOf checked the chain */ }
        }
      }
      state.manifest = manifest;
      state.sizes = sizes;
      state.roots = roots;
      state.removed = (Array.isArray(state.removed) ? state.removed : []).filter(rel => manifest[rel]);
      const local = await listLocal(spec);
      keepHashes(state, [...local.keys()].map(tailOfRel).filter(Boolean).map(tail => tail.baseSha));
      // G0.2: files written after the last holder pushed and deleted
      // everything, by a process that held no lease. A file BigQuery does not
      // hold, or one that only extends BigQuery's version, is taken as it is
      // and pushed at the release. A day file that contradicts BigQuery's
      // cannot be merged (readers keep byte offsets into it): the open stops.
      if (stray && local.size) {
        const conflicts = [];
        for (const [rel, item] of await hashLocal(local)) {
          const tail = tailOfRel(rel);
          if (tail) {
            // A tail contradicts BigQuery only when BigQuery's version is known not to be a prefix of base + tail.
            const base = savedHash(state.hashes, tail.baseSha, tail.baseSize);
            if (manifest[tail.target] && base && (await placeTail(base, tail.baseSize, item.data, manifest[tail.target], sizes[tail.target])).kind === 'conflict') conflicts.push(rel);
            continue;
          }
          if (!manifest[rel] || manifest[rel] === item.sha) continue;
          if (spec.appendOnly?.test(rel) && extendsVersion(item.data, manifest[rel], sizes[rel])) continue;
          conflicts.push(rel);
        }
        if (conflicts.length) {
          throw new Error(`${spec.store}: ${conflicts.join(', ')} in ${spec.dir} was written by a process that did not open the store and differs from the copy in BigQuery. Move it out of that folder, then retry.`);
        }
        log(`[bigquery] ${spec.store}: ${[...local.keys()].join(', ')} was written by a process that did not open the store; kept (it does not contradict BigQuery).`);
      }
      const removed = new Set(state.removed);
      const eager = Object.keys(manifest).filter(rel => !spec.lazy.test(rel) && !local.has(rel) && !removed.has(rel));
      if (eager.length) {
        state.hydrating = { files: eager };
        await writeState(file, state);
        const fetched = await readBigQueryLazyFiles(spec, eager.map(rel => [rel, manifest[rel]]), { client, meta });
        for (const [rel, data] of fetched) await writeFileAtomic(path.join(spec.dir, ...rel.split('/')), data);
        delete state.hydrating;
      }
      source = local.size ? 'disk' : 'bigquery';
      state.hydratedAt = now();
    }
    delete state.cleared;
    state.dir = spec.dir;
    state.schema = FOLDER_SCHEMA;
    if (app) state.openedBy = { ...(state.openedBy || {}), [app]: FOLDER_SCHEMA };
    // `tails`: this build reads a tail as base + tail, so an append may start one.
    state.leases = [...others, { pid, at: now(), ...(app ? { app } : {}), tails: true }];
    await writeState(file, state);
    return { store: spec.store, source, files: Object.keys(state.manifest).length };
  }, FOLDER_LOCK);
  result.lockWaitMs = lockWaitMs;
  viewCache.delete(spec.store);
  opened.set(spec.store, spec);
  if (meta) lazyMeta.set(spec.store, meta);
  await spec.onOpen?.({ client, log });
  return result;
}

const jsonBytes = rows => rows.reduce((total, row) => total + Buffer.byteLength(JSON.stringify(row)) + 1, 0);

/** G1.5: room in the outbox for `rows`, loading what is queued first when needed. */
async function outboxRoomFor(rows, client, deadline) {
  const bytes = jsonBytes(rows);
  for (let attempt = 0; ; attempt += 1) {
    const room = await bigQueryOutboxHeadroom();
    if (rows.length <= room.rows && bytes <= room.bytes) return true;
    if (attempt > 0 || Date.now() >= deadline || !client) return false;
    await flushBigQueryBuffer().catch(() => {});
    await flushBigQueryOutbox({ loader: client, force: true }).catch(() => null);
  }
}

async function releaseLazyFolder(spec, { client, pid, isAlive, now, deadline, log, otherAppRunning, verify, progress = null }) {
  const { file, lock } = statePaths(spec);
  const result = await withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    state.leases = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    if (state.leases.length || (spec.shared && otherAppRunning())) {
      await writeState(file, state);
      return { store: spec.store, outcome: 'in-use', pushed: 0, deleted: 0, kept: 0 };
    }
    const inManifest = manifest => rel => !!manifest[rel];
    let base = { manifest: state.manifest, sizes: state.sizes || {}, epochs: state.epochs || {}, roots: state.roots || {} };
    let carried = null;
    // An earlier push that missed its quit: adopted when it has loaded since;
    // when its rows are still in the outbox, this push builds on it (its rows
    // are not made again) and confirms them with its own.
    if (state.pending?.keys?.length) {
      const present = await presentKeys(client, spec.store, state.pending.keys, state.pending).catch(() => null);
      if (present && state.pending.keys.every(key => present.has(key))) {
        base = { manifest: state.pending.manifest, sizes: state.pending.sizes || {}, epochs: state.pending.epochs || {}, roots: state.pending.roots || state.roots || {} };
        state.manifest = base.manifest;
        state.sizes = base.sizes;
        state.epochs = base.epochs;
        state.roots = base.roots;
      } else if (present) {
        const missing = state.pending.keys.filter(key => !present.has(key));
        const queuedRows = await readFolderOutboxRows(spec.store);
        const queued = new Set(queuedRows.map(row => row.dedup_key));
        if (missing.every(key => queued.has(key))) {
          base = { manifest: state.pending.manifest, sizes: state.pending.sizes || {}, epochs: state.pending.epochs || {}, roots: state.pending.roots || state.roots || {} };
          carried = { keys: state.pending.keys, lo: state.pending.lo, hi: state.pending.hi };
          // The earlier push's rows still queued are part of what this quit sends.
          const waiting = new Set(missing);
          progress?.expect(queuedRows.filter(row => waiting.has(row.dedup_key)));
          progress?.confirm(state.pending.keys.filter(key => present.has(key)));
        }
      }
      if (present) delete state.pending;
    }
    const next = { manifest: { ...base.manifest }, sizes: { ...base.sizes }, epochs: { ...base.epochs }, roots: { ...base.roots } };
    const removed = (Array.isArray(state.removed) ? state.removed : []).filter(inManifest(base.manifest));
    const pushId = `${now()}-${pid}-${crypto.randomBytes(4).toString('hex')}`;
    const rows = [];
    const stamp = new Date(now()).toISOString();
    const tombstones = removed.map(rel => buildBigQueryRow(FOLDER_FILES_TABLE, {
      identity: { store: spec.store, relPath: rel, deleted: true, pushId },
      recordedAt: stamp,
      columns: { store: spec.store, rel_path: rel, content_sha256: null, size_bytes: 0, modified_at: stamp, encoding: TOMBSTONE_ENCODING, chunk_index: 0, chunk_count: 1, content: null },
    }));
    if (tombstones.length) {
      progress?.expect(tombstones);
      enqueueBigQueryRows(FOLDER_FILES_TABLE, tombstones);
      rows.push(...tombstones);
      for (const rel of removed) {
        delete next.manifest[rel];
        delete next.sizes[rel];
        delete next.roots[rel];
        next.epochs[rel] = (Number(next.epochs[rel]) || 0) + 1;
      }
    }
    // A removed file that is local again (a prune raced a fetch) goes too, with its tail.
    for (const rel of removed) { await removeRel(spec, rel); await removeFolderTails(spec, rel); }
    const local = await listLocal(spec);
    const seen = new Map();
    const hashes = { ...(state.hashes || {}) };
    const tails = [];
    let incomplete = false;
    for (const [rel, full] of local) {
      const tailInfo = tailOfRel(rel);
      if (tailInfo) { tails.push({ rel, full, ...tailInfo }); continue; }
      const stat = await fs.promises.stat(full).catch(() => null);
      const data = stat ? await fs.promises.readFile(full).catch(() => null) : null;
      if (!data) { incomplete = true; continue; }
      const sha = sha256(data);
      seen.set(rel, { size: stat.size, mtimeMs: stat.mtimeMs, sha });
      if (next.manifest[rel] === sha) continue;
      const appendOnly = spec.appendOnly?.test(rel);
      const segment = appendOnly && extendsVersion(data, next.manifest[rel], next.sizes[rel]);
      const base0 = { sha: next.manifest[rel], size: next.sizes[rel] };
      // A segment joins its chain's partition; a whole push starts a new chain at its mtime.
      const recordedAt = segment && Number.isFinite(next.roots[rel]) ? next.roots[rel] : stat.mtimeMs;
      const fileRowsOut = appendOnly
        ? appendSegmentRows(spec.store, rel, data, {
          ...(segment ? { base: next.manifest[rel], offset: next.sizes[rel] } : {}),
          epoch: Number(next.epochs[rel]) || 0, modifiedAt: stat.mtimeMs, recordedAt,
        })
        : fileRows(spec.store, rel, data, { modifiedAt: stat.mtimeMs, identityExtra: { pushId } });
      // G1.5: never let the outbox caps drop a row; what does not fit stays local for the next release.
      if (!(await outboxRoomFor(fileRowsOut, client, deadline))) { incomplete = true; continue; }
      progress?.expect(fileRowsOut);
      enqueueBigQueryRows(FOLDER_FILES_TABLE, fileRowsOut);
      await flushBigQueryBuffer();
      rows.push(...fileRowsOut);
      next.manifest[rel] = sha;
      next.sizes[rel] = data.length;
      if (appendOnly) {
        next.roots[rel] = recordedAt;
        // The new version's hash state, so a later session can append to it as a tail.
        const baseState = segment ? savedHash(hashes, base0.sha, base0.size) : null;
        const hashState = await hashStateOf(baseState ? data.subarray(base0.size) : data, baseState);
        if (digestSha256(hashState) === sha) hashes[sha] = serializeSha256(hashState);
      }
    }
    // Tails: each is pushed as a segment on the version BigQuery holds, its
    // whole-file hash taken from the base's saved hash state.
    for (const tail of tails) {
      const stat = await fs.promises.stat(tail.full).catch(() => null);
      const data = stat ? await fs.promises.readFile(tail.full).catch(() => null) : null;
      if (!data) { incomplete = true; continue; }
      seen.set(tail.rel, { size: stat.size, mtimeMs: stat.mtimeMs, sha: null, of: tail.target });
      if (local.has(tail.target)) {
        log(`[bigquery] ${spec.store}: ${tail.target} is both a whole local file and a tail; neither is pushed as the tail, which stays.`);
        incomplete = true;
        continue;
      }
      let baseState = savedHash(hashes, tail.baseSha, tail.baseSize);
      if (!baseState) {
        // No saved state (the state file was lost): the base is fetched once to rebuild it.
        try {
          const bytes = (await readBigQueryLazyFiles(spec, [[tail.target, tail.baseSha]], { client, meta: lazyMeta.get(spec.store) })).get(tail.target);
          baseState = bytes && bytes.length === tail.baseSize ? await hashStateOf(bytes) : null;
          log(`[bigquery] ${spec.store}: ${tail.target} had no saved hash for its tail's base; fetched it to push the tail.`);
        } catch (error) {
          log(`[bigquery] ${spec.store}: ${tail.target}: the tail's base could not be read (${error?.message || error}); the tail stays.`);
        }
        if (!baseState || digestSha256(baseState) !== tail.baseSha) { incomplete = true; continue; }
        hashes[tail.baseSha] = serializeSha256(baseState);
      }
      const placed = await placeTail(baseState, tail.baseSize, data, next.manifest[tail.target], next.sizes[tail.target]);
      seen.get(tail.rel).sha = placed.fullSha;
      if (placed.kind === 'held') { hashes[placed.fullSha] = serializeSha256(placed.fullState); continue; }
      if (placed.kind === 'conflict') {
        log(`[bigquery] ${spec.store}: ${tail.target}: BigQuery holds ${String(next.manifest[tail.target] || 'nothing').slice(0, 12)}, which its tail on ${tail.baseSha.slice(0, 12)} does not extend; the tail stays and is not pushed.`);
        incomplete = true;
        continue;
      }
      const recordedAt = Number.isFinite(next.roots[tail.target]) ? next.roots[tail.target] : stat.mtimeMs;
      const fileRowsOut = appendSegmentRows(spec.store, tail.target, null, {
        base: next.manifest[tail.target], offset: next.sizes[tail.target], segment: data.subarray(placed.from),
        fileSha: placed.fullSha, fileSize: placed.size,
        epoch: Number(next.epochs[tail.target]) || 0, modifiedAt: stat.mtimeMs, recordedAt,
      });
      if (!(await outboxRoomFor(fileRowsOut, client, deadline))) { incomplete = true; continue; }
      progress?.expect(fileRowsOut);
      enqueueBigQueryRows(FOLDER_FILES_TABLE, fileRowsOut);
      await flushBigQueryBuffer();
      rows.push(...fileRowsOut);
      next.manifest[tail.target] = placed.fullSha;
      next.sizes[tail.target] = placed.size;
      next.roots[tail.target] = recordedAt;
      hashes[placed.fullSha] = serializeSha256(placed.fullState);
    }
    // Content-addressed, so kept whether or not this push is confirmed.
    state.hashes = hashes;
    const keys = [...(carried?.keys || []), ...rows.map(row => row.dedup_key)];
    let outcome = 'unchanged';
    if (keys.length) {
      await flushBigQueryBuffer();
      let error = null;
      while (Date.now() < deadline) {
        const flushed = await flushBigQueryOutbox({ loader: client, force: true }).catch(failure => ({ error: failure?.message || String(failure) }));
        error = flushed?.error || null;
        if (error) break;
        if (bigQueryFlushCannotProceed(flushed)) { error = `outbox ${flushed.skipped}`; break; }
        if (!flushed?.skipped && !flushed?.remainingBatches) break;
        await sleep(500);
      }
      const own = recordedRange(rows);
      const los = [own.lo, carried?.lo].filter(Number.isFinite);
      const his = [own.hi, carried?.hi].filter(Number.isFinite);
      const range = los.length && his.length ? { lo: Math.min(...los), hi: Math.max(...his) } : {};
      progress?.phase('confirming');
      const present = error ? new Set() : await presentKeys(client, spec.store, keys, range).catch(() => new Set());
      progress?.confirm(present);
      if (!keys.every(key => present.has(key))) {
        log(`[bigquery] ${spec.store}: push not confirmed${error ? ` (${error})` : ''}; the local copy stays and is pushed again next quit.`);
        state.pending = { manifest: next.manifest, sizes: next.sizes, epochs: next.epochs, roots: next.roots, keys, ...range };
        delete state.cleared;
        await writeState(file, state);
        return { store: spec.store, outcome: 'kept', pushed: 0, deleted: 0, kept: local.size };
      }
      outcome = 'pushed';
    }
    state.manifest = next.manifest;
    state.sizes = next.sizes;
    state.epochs = next.epochs;
    state.roots = next.roots;
    state.removed = (Array.isArray(state.removed) ? state.removed : []).filter(rel => !removed.includes(rel) && next.manifest[rel]);
    keepHashes(state, tails.map(tail => tail.baseSha));
    state.pushedAt = now();
    delete state.pending;
    delete state.cleared;
    if (incomplete || state.removed.length) {
      // Some files did not fit this quit (or were removed during it): everything stays for the next release.
      log(`[bigquery] ${spec.store}: part of the push did not fit this quit; the local copy stays and the rest is pushed next quit.`);
      state.pending = { manifest: state.manifest, keys: [] };
      await writeState(file, state);
      return { store: spec.store, outcome: rows.length ? 'kept' : outcome, pushed: rows.length, deleted: 0, kept: local.size };
    }
    if (verify && !(await Promise.resolve(verify([...local.keys()])).catch(() => false))) {
      log(`[bigquery] ${spec.store}: the copy in BigQuery did not verify; the local copy stays.`);
      state.pending = { manifest: state.manifest, keys: [] };
      await writeState(file, state);
      return { store: spec.store, outcome: 'kept', pushed: rows.length, deleted: 0, kept: local.size };
    }
    state.deleting = true;
    await writeState(file, state);
    let deleted = 0;
    let kept = 0;
    const after = await listLocal(spec);
    let same = after.size === seen.size;
    for (const [rel, full] of after) {
      if (!same) break;
      const stat = await fs.promises.stat(full).catch(() => null);
      const before = seen.get(rel);
      same = !!stat && !!before && stat.size === before.size && stat.mtimeMs === before.mtimeMs && state.manifest[before.of ?? rel] === before.sha;
    }
    if (same) {
      for (const rel of after.keys()) { await removeRel(spec, rel); deleted += 1; }
      await fs.promises.rm(spec.dir, { recursive: true, force: true });
      state.cleared = true;
    } else {
      kept = after.size;
      state.pending = { manifest: state.manifest, keys: [] };
    }
    delete state.deleting;
    await writeState(file, state);
    return { store: spec.store, outcome, pushed: rows.length, deleted, kept };
  }, FOLDER_LOCK);
  viewCache.delete(spec.store);
  return result;
}

/** Forget a folder this process opened without releasing it again (the migration's own open). */
export async function forgetBigQueryFolder(spec) {
  opened.delete(spec.store);
  lazyMeta.delete(spec.store);
  try { await spec.onClose?.(); } catch { /* the hooks only route reads */ }
}

/**
 * Open every folder at once; resolves once all are on disk (rejects if any fails).
 * `onTimed({ store, ms, source, lockWaitMs, ok })` hears how long each open took (lockWaitMs of it waiting for the folder's lock).
 */
export async function openBigQueryFolders(specs, { onTimed = null, ...options } = {}) {
  const settled = await Promise.allSettled(specs.map(async (spec) => {
    const started = performance.now();
    try {
      const result = await openBigQueryFolder(spec, options);
      onTimed?.({ store: spec.store, ms: performance.now() - started, source: result?.source, lockWaitMs: result?.lockWaitMs });
      return result;
    } catch (error) {
      onTimed?.({ store: spec.store, ms: performance.now() - started, ok: false });
      throw error;
    }
  }));
  const failed = settled.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return settled.map(result => result.value);
}

// Quit order (G1.8): smallest and most shared first, so a big push cannot use
// up the budget before them: verdicts (rank 0), seen history (1), then the
// other folders (2). A spec may carry its own rank.
const FOLDER_RELEASE_RANK = 2;

/**
 * Release every folder and record set this process opened, within `budgetMs`
 * (no limit unless given: the quit passes what is left of its safety
 * backstop). `onProgress(snapshot)` follows each store's push
 * (bigQueryReleaseProgress.js). Never throws.
 */
// `onStoreDone({ store, scope, result, ms, error })` hears each store as it finishes (the quit's durable log, bigQueryQuitLog.js).
export async function releaseBigQueryFolders({ budgetMs = Infinity, onProgress = null, onStoreDone = null, ...options } = {}) {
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
  const progress = typeof onProgress === 'function' ? createBigQueryReleaseProgress({ onProgress }) : null;
  // A record set's scope tells apart sets sharing one store name (each Board's 'board-listings').
  const targetOf = spec => ({ store: spec.store, scope: spec.scope || null });
  progress?.plan(queue.map(({ spec }) => targetOf(spec)));
  for (const { spec, records } of queue) {
    let result = null;
    const startedAt = Date.now();
    let failure = null;
    try {
      result = await (records ? releaseBigQueryRecordSet : releaseBigQueryFolder)(spec, { ...options, deadline, progress: progress?.forStore(targetOf(spec)) ?? null });
      results.push(result);
    } catch (error) { failure = error; options.log?.(`[bigquery] ${spec.store}: release failed: ${error?.message || error}`); }
    try { onStoreDone?.({ store: spec.store, scope: spec.scope || null, result, ms: Date.now() - startedAt, error: failure }); } catch { /* a listener cannot stop the release */ }
    progress?.finish(targetOf(spec), result);
    if (records) forgetBigQueryRecordSet(spec);
    else {
      opened.delete(spec.store);
      lazyMeta.delete(spec.store);
      try { await spec.onClose?.(); } catch { /* the hooks only route reads */ }
    }
  }
  progress?.close();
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
    // How long the first window waits, per store (bigQueryTimings.js, for the bug report).
    const started = performance.now();
    const parts = [];
    const onTimed = part => parts.push({ ...part, ms: Math.round(part.ms), ...(Number.isFinite(part.lockWaitMs) ? { lockWaitMs: Math.round(part.lockWaitMs) } : {}) });
    const timedSet = async (spec) => {
      const at = performance.now();
      try {
        const result = await openBigQueryRecordSet(spec, { client, app });
        onTimed({ store: spec.store, ms: performance.now() - at, source: result?.source, lockWaitMs: result?.lockWaitMs });
        return result;
      } catch (error) {
        onTimed({ store: spec.store, ms: performance.now() - at, ok: false });
        throw error;
      }
    };
    try {
      client ||= (await import('./bigQueryClient.js')).getBigQueryClient();
      // The record sets open in parallel with the folders; any failure fails the open.
      // Settled before a retry, so a retry never races an open still running.
      const settled = await Promise.allSettled([
        openBigQueryFolders(specs, { client, app, log, onTimed }),
        ...recordSets.map(timedSet),
      ]);
      const failed = settled.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      const [folders, ...sets] = settled.map(result => result.value);
      const waited = result => (result.lockWaitMs >= LOCK_WAIT_SHOWN_MS ? `; waited ${Math.round(result.lockWaitMs)} ms for its lock first` : '');
      for (const result of folders) log(`[bigquery] ${result.store}: opened from ${result.source} (${result.files} files${waited(result)})`);
      for (const result of sets) log(`[bigquery] ${result.store}: opened from ${result.source} (${result.records} records${waited(result)})`);
      const ms = Math.round(performance.now() - started);
      recordBigQueryTiming({ kind: 'app-start', ms, parts });
      const slowest = [...parts].sort((a, b) => b.ms - a.ms)[0];
      log(`[bigquery] start: stores open in ${ms} ms${slowest ? ` (slowest ${slowest.store} ${slowest.ms} ms)` : ''}`);
      return true;
    } catch (error) {
      recordBigQueryTiming({ kind: 'app-start', ms: performance.now() - started, ok: false, parts });
      log(`[bigquery] could not load the folders kept in BigQuery: ${error?.message || error}`);
      if ((await ask(error)) !== 'retry') return false;
    }
  }
}
