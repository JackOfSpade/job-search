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
  ];
}

/**
 * The hot record sets the job apps keep only in BigQuery (bigQueryRecordSet.js),
 * opened beside the folders. A separate list, so the folder list and its order stay as they are.
 */
export function jobAppBigQueryRecordSets({ sharedRoot }) {
  return [roleScreenVerdictRecordSetSpec({ sharedRoot })];
}

function statePaths(spec) {
  const outbox = bigQueryOutboxDir();
  if (!outbox) throw new Error('The BigQuery outbox is not configured.');
  const file = path.join(outbox, 'folders', `${sha256(spec.store).slice(0, 24)}.json`);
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

/** Newest version of each file: Map relPath -> { sha, encoding, chunks: Map(index -> content), chunkCount, ingestedAt }. */
function newestVersions(rows) {
  const winners = new Map();
  for (const row of rows) {
    if (Number(row.chunk_index) !== 0) continue;
    const at = Date.parse(row.ingested_at?.value ?? row.ingested_at) || 0;
    const current = winners.get(row.rel_path);
    if (!current || at > current.ingestedAt) winners.set(row.rel_path, { sha: row.content_sha256 ?? null, encoding: row.encoding, chunkCount: Number(row.chunk_count) || 1, ingestedAt: at, chunks: new Map() });
  }
  for (const row of rows) {
    const winner = winners.get(row.rel_path);
    if (winner && winner.encoding !== TOMBSTONE_ENCODING && row.content_sha256 === winner.sha) winner.chunks.set(Number(row.chunk_index), row.content ?? '');
  }
  return winners;
}

/** Rows of this store's newest versions in BigQuery (chunk 0 of every version, plus the winners' chunks). */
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

/** Rebuild the folder on disk; returns its manifest (relPath -> sha). */
async function hydrate(spec, client) {
  await flushBigQueryBuffer();
  const fromBigQuery = newestVersions(await readFolderRowsFromBigQuery(client, spec.store));
  const pending = newestVersions(await readPendingRows(spec.store));
  for (const [rel, version] of pending) {
    if (!fromBigQuery.has(rel) || version.ingestedAt >= fromBigQuery.get(rel).ingestedAt) fromBigQuery.set(rel, version);
  }
  const manifest = {};
  for (const [rel, version] of fromBigQuery) {
    if (version.encoding === TOMBSTONE_ENCODING) continue;
    if (spec.files ? !spec.files.includes(rel) : (rel.split('/').includes('..') || path.isAbsolute(rel))) continue;
    const parts = [];
    for (let index = 0; index < version.chunkCount; index += 1) {
      if (!version.chunks.has(index)) throw new Error(`BigQuery copy of ${spec.store}/${rel} is missing chunk ${index}.`);
      parts.push(version.chunks.get(index));
    }
    const body = parts.join('');
    const data = version.encoding === 'base64' ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8');
    if (version.sha && sha256(data) !== version.sha) throw new Error(`BigQuery copy of ${spec.store}/${rel} does not match its hash.`);
    await writeFileAtomic(path.join(spec.dir, ...rel.split('/')), data);
    manifest[rel] = sha256(data);
  }
  return manifest;
}

const opened = new Map();

/**
 * Open a folder for this process (see the header). Resolves to
 * { store, source: 'bigquery' | 'disk' | 'shared', files }; throws when the
 * BigQuery read fails, so the caller never works on an empty stand-in.
 */
export async function openBigQueryFolder(spec, { client, pid = process.pid, isAlive = alive, now = Date.now } = {}) {
  const { file, lock } = statePaths(spec);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const result = await withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    const others = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    let source;
    if (others.length) source = 'shared';
    else if ((await listLocal(spec)).size) source = 'disk';
    else {
      state.manifest = await hydrate(spec, client);
      state.hydratedAt = now();
      source = 'bigquery';
    }
    state.dir = spec.dir;
    state.leases = [...others, { pid, at: now() }];
    await writeState(file, state);
    return { store: spec.store, source, files: Object.keys(state.manifest).length };
  }, FOLDER_LOCK);
  opened.set(spec.store, spec);
  return result;
}

async function presentKeys(client, keys) {
  const present = new Set();
  for (let i = 0; i < keys.length; i += 10000) {
    const { rows } = await client.query({
      query: `SELECT DISTINCT dedup_key FROM ${client.tableRef('files')} WHERE dedup_key IN UNNEST(@keys)`,
      params: { keys: keys.slice(i, i + 10000) },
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
 */
export async function releaseBigQueryFolder(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, deadline = Infinity, log = () => {}, otherAppRunning = () => false } = {}) {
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
      const present = await presentKeys(client, state.pending.keys).catch(() => null);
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
      const present = error ? new Set() : await presentKeys(client, rows.map(row => row.dedup_key)).catch(() => new Set());
      if (!rows.every(row => present.has(row.dedup_key))) {
        log(`[bigquery] ${spec.store}: push not confirmed${error ? ` (${error})` : ''}; the local copy stays and is pushed again next quit.`);
        state.pending = { manifest: Object.fromEntries([...local].map(([rel, item]) => [rel, item.sha])), keys: rows.map(row => row.dedup_key) };
        await writeState(file, state);
        return { store: spec.store, outcome: 'kept', pushed: 0, deleted: 0, kept: local.size };
      }
      outcome = 'pushed';
    }
    state.manifest = Object.fromEntries([...local].map(([rel, item]) => [rel, item.sha]));
    state.pushedAt = now();
    // Delete only what still matches what BigQuery now holds; a file written
    // meanwhile stays for the next push.
    let deleted = 0;
    let kept = 0;
    const after = await hashLocal(await listLocal(spec));
    for (const [rel, item] of after) {
      if (state.manifest[rel] === item.sha) { await fs.promises.rm(path.join(spec.dir, ...rel.split('/')), { force: true }); deleted += 1; } else kept += 1;
    }
    if (!spec.files) {
      await removeEmptyDirs(spec.dir, kept > 0);
      if (!kept) await fs.promises.rm(spec.dir, { recursive: true, force: true });
    }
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
// up the budget before them. Record sets carry their own rank; folders are 2.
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
    ...[...opened.values()].map(spec => ({ spec, rank: FOLDER_RELEASE_RANK, records: false })),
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
        openBigQueryFolders(specs, { client }),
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
