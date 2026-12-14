/**
 * Hot record sets: keyed stores whose only lasting home is BigQuery
 * (docs/bigquery-storage-design.md, "Hot stores: BigQuery only", G2). The app
 * keeps using its file exactly as before; the file exists only while an app
 * has the store open:
 *
 *   open     at app start. Another live lease: the file is already in use
 *            ('shared'). A file on disk (a crash, a missed push): used as it is
 *            ('disk'), unless G0.2 shows it was written by a process that held
 *            no lease, in which case the store is rebuilt and the stray file is
 *            folded in with the codec's merge. Otherwise the file is rebuilt
 *            from table `hot_records` ('bigquery'): the newest row (highest
 *            rev) of every record since the newest complete generation, plus
 *            rows still in the outbox, in `seq` order.
 *   release  at quit, the last lease holder diffs the file against the
 *            manifest (what BigQuery holds): one row per changed or new record,
 *            a tombstone per record gone, and pushes them. The file is deleted
 *            only after BigQuery itself returns every pushed row.
 *
 * Row identity is {store, scope, type, id, rev, generation}, never a push id
 * (G1.6): a row re-sent after an unconfirmed push keeps its key, so BigQuery
 * stores it once. `rev` is a per-store counter; `seq` is the record's place in
 * the file. Order rule: walking the file with `last`, a record whose kept seq
 * is not above `last` gets a new seq, so a rebuilt file has the pushed file's
 * order exactly. When the bytes pushed since the last generation pass twice
 * the live size, a release rewrites every live record as the next generation
 * (continued over later quits if it does not fit) and ends it with a `__gen`
 * marker; rebuilds read only from the newest complete generation onward.
 *
 * A spec is { store, scope, file, codec, shared?, fileLock?, withFile?, rank?, table? }
 * (`table`: the BigQuery table, default `hot_records`):
 *   codec.decode(text) -> [{ type, id, text }] in file order (throws on a file
 *                         it cannot read, which keeps the file)
 *   codec.decodeFile(file) -> the same records read by the codec itself, or
 *                         null when the file is absent (optional; for a file
 *                         too large to hold as one text; used in place of decode)
 *   codec.encode(records) -> file text, or null for "no file"
 *   codec.merge(base, stray) -> records (G0.2; without it a stray file stops the open)
 *   codec.orderGroup(type) -> the group whose order the seq rule keeps (default
 *                         one group for the whole file), or null for a type
 *                         whose place in the file carries no meaning (its seq
 *                         is kept once given, and never re-sent for order)
 *   withFile(fn)        runs fn in turn with the runtime's own writes to the
 *                         file (in place of the cross-process `fileLock`)
 * State: <outbox>/records/<sha256(store\nscope)[0:24]>.json, with the folder
 * store's leases and cross-process lock.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import {
  bigQueryFlushCannotProceed,
  bigQueryOutboxDir,
  bigQueryOutboxHeadroom,
  buildBigQueryRow,
  enqueueBigQueryRows,
  flushBigQueryBuffer,
  flushBigQueryOutbox,
  readBigQueryOutboxRows,
} from './bigQueryOutbox.js';

export const RECORD_SET_SCHEMA = 1;
export const HOT_RECORDS_TABLE = 'hot_records';
// Boards' job bodies are large and grow every day; they get their own table, so
// a verdict rebuild (every app start) never scans their partitions.
export const HOT_BOARD_RECORDS_TABLE = 'hot_board_records';
export const GENERATION_MARKER_TYPE = '__gen';
const STATE_LOCK = { staleMs: 10 * 60 * 1000, timeoutMs: 10 * 60 * 1000 };
// The runtime's own lock on the store file (crossProcessLock defaults).
const FILE_LOCK = { staleMs: 30000, timeoutMs: 15000 };
const PRESENT_BATCH = 10000;
const SLICE_MAX_ROWS = 10000;
const GENERATION_FACTOR = 2;

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const textHash = text => sha256(text).slice(0, 32);
const scopeOf = spec => String(spec.scope ?? '');
const tableOf = spec => spec.table || HOT_RECORDS_TABLE;
const setKey = spec => `${spec.store}\n${scopeOf(spec)}`;
const idKey = (type, id) => `${type}\n${id}`;
const splitId = (key) => { const at = key.indexOf('\n'); return { type: key.slice(0, at), id: key.slice(at + 1) }; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const message = error => error?.message || String(error);

/** Where a record set's state file lives (outboxDir defaults to the configured outbox). */
export function recordSetStateFile(spec, outboxDir = bigQueryOutboxDir()) {
  if (!outboxDir) throw new Error('The BigQuery outbox is not configured.');
  return path.join(outboxDir, 'records', `${sha256(setKey(spec)).slice(0, 24)}.json`);
}

function statePaths(spec) {
  const file = recordSetStateFile(spec);
  return { file, lock: `${file}.lock` };
}

async function readState(file, spec) {
  try {
    const state = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    if (state && typeof state === 'object' && state.store === spec.store && String(state.scope ?? '') === scopeOf(spec)) {
      return {
        ...state,
        leases: Array.isArray(state.leases) ? state.leases : [],
        manifest: state.manifest && typeof state.manifest === 'object' ? state.manifest : {},
        seqMax: Number(state.seqMax) || 0,
        revMax: Number(state.revMax) || 0,
        generation: Number(state.generation) || 0,
        liveBytes: Number(state.liveBytes) || 0,
        deltaBytesSinceGen: Number(state.deltaBytesSinceGen) || 0,
      };
    }
  } catch { /* none yet */ }
  return { store: spec.store, scope: scopeOf(spec), file: spec.file, leases: [], manifest: {}, seqMax: 0, revMax: 0, generation: 0, liveBytes: 0, deltaBytesSinceGen: 0 };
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

const withFileLock = (spec, fn) => {
  if (typeof spec.withFile === 'function') return spec.withFile(fn);
  return spec.fileLock ? withCrossProcessLock(spec.fileLock, fn, FILE_LOCK) : fn();
};
const orderGroupOf = (spec, type) => (typeof spec.codec.orderGroup === 'function' ? spec.codec.orderGroup(type) : '');

// Long loops over every record give the app's other work a turn.
const YIELD_EVERY = 400;
const turn = () => new Promise(resolve => setImmediate(resolve));

/** SHA-256 of a file's bytes, read a piece at a time; null when it is absent. */
async function fileSha256(file) {
  let handle;
  try { handle = await fs.promises.open(file, 'r'); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const hash = crypto.createHash('sha256');
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      hash.update(chunk.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}

/**
 * What identifies the file's content now, to tell whether it changed since it
 * was read; null when it is absent. A codec that reads its own file
 * (`decodeFile`) is hashed from the bytes on disk, never from one string of
 * the whole file: hashing a 400 MB Board file's text ended the app at quit.
 */
async function localSha(spec) {
  if (typeof spec.codec.decodeFile === 'function') return fileSha256(spec.file);
  try { return sha256(await fs.promises.readFile(spec.file, 'utf8')); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * The local file decoded: { sha, records: [{ type, id, text }] } with one
 * entry per id, or null when absent. `sha` (see localSha) is read only when
 * asked for: a push that keeps the file never compares it.
 */
async function readLocal(spec, { sha: wantSha = true } = {}) {
  let decoded;
  let sha = null;
  if (typeof spec.codec.decodeFile === 'function') {
    decoded = await spec.codec.decodeFile(spec.file);
    if (!decoded) return null;
    if (wantSha) sha = await fileSha256(spec.file);
  } else {
    let text;
    try { text = await fs.promises.readFile(spec.file, 'utf8'); } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
    decoded = spec.codec.decode(text);
    if (wantSha) sha = sha256(text);
  }
  // A Map keeps an id's first place and its last value, as the runtime's own Map does.
  const byId = new Map();
  for (const record of decoded) {
    if (!record || typeof record.type !== 'string' || !record.type || record.type.includes('\n') || typeof record.id !== 'string' || typeof record.text !== 'string') continue;
    byId.set(idKey(record.type, record.id), { type: record.type, id: record.id, text: record.text });
  }
  return { sha, records: [...byId.values()] };
}

async function writeLocal(spec, records) {
  const text = spec.codec.encode(records);
  if (text === null || text === undefined) {
    await fs.promises.rm(spec.file, { force: true });
    return false;
  }
  await fs.promises.mkdir(path.dirname(spec.file), { recursive: true, mode: 0o700 });
  const partial = `${spec.file}.partial`;
  await fs.promises.writeFile(partial, text, { mode: 0o600 });
  await fs.promises.rename(partial, spec.file);
  return true;
}

async function removeLocal(spec) {
  await fs.promises.rm(spec.file, { force: true });
  await fs.promises.rm(`${spec.file}.partial`, { force: true });
}

function sameAsManifest(records, manifest) {
  if (records.length !== Object.keys(manifest).length) return false;
  return records.every(record => manifest[idKey(record.type, record.id)]?.sha === textHash(record.text));
}

// ---------------------------------------------------------------- BigQuery reads

// Reads no `text`, and only the partitions from the newest generation start the
// state knows (a marker is recorded after its generation started), so it stays
// small however long the table grows.
const GENERATIONS_SQL = (table, tableType) => `-- ${tableType}:generations
SELECT generation, MIN(gen_started_ms) AS started_ms, MIN(gen_count) AS live
FROM ${table}
WHERE store = @store AND scope = @scope AND record_type = '${GENERATION_MARKER_TYPE}'
  AND recorded_at >= TIMESTAMP_MILLIS(@since)
GROUP BY generation
ORDER BY generation DESC`;

const REBUILD_SQL = (table, tableType) => `-- ${tableType}:rebuild
SELECT record_type, record_id, seq, rev, generation, deleted, text, in_gen, max_rev, max_seq, max_gen FROM (
  SELECT record_type, record_id, seq, rev, generation, deleted, text,
    LOGICAL_OR(generation = @gen) OVER (PARTITION BY record_type, record_id) AS in_gen,
    MAX(rev) OVER () AS max_rev, MAX(seq) OVER () AS max_seq, MAX(generation) OVER () AS max_gen,
    ROW_NUMBER() OVER (PARTITION BY record_type, record_id ORDER BY rev DESC, generation DESC) AS rank_in_id
  FROM ${table}
  WHERE store = @store AND scope = @scope AND record_type != '${GENERATION_MARKER_TYPE}'
    AND recorded_at >= TIMESTAMP_MILLIS(@since))
WHERE rank_in_id = 1`;

const PRESENT_SQL = (table, tableType) => `-- ${tableType}:present
SELECT DISTINCT dedup_key FROM ${table}
WHERE store = @store AND scope = @scope
  AND recorded_at BETWEEN TIMESTAMP_MILLIS(@lo) AND TIMESTAMP_MILLIS(@hi)
  AND dedup_key IN UNNEST(@keys)`;

// Rows this computer did not push since it last pushed everything.
const NEWER_SQL = (table, tableType) => `-- ${tableType}:newer
SELECT COUNT(*) AS newer FROM ${table}
WHERE store = @store AND scope = @scope
  AND recorded_at >= TIMESTAMP_MILLIS(@since)
  AND (rev > @revMax OR recorded_at > TIMESTAMP_MILLIS(@after))`;

/** Every recurring query this module runs, for dry runs (scripts/bigquery-move-hot.mjs --measure). */
export function recordSetQueries(client, spec, { since = 0, genSince = 0, gen = -1, lo = 0, hi = 0, keys = ['x'] } = {}) {
  const table = client.tableRef(tableOf(spec));
  const tableType = tableOf(spec); // Use actual table name in query tags
  const base = { store: spec.store, scope: scopeOf(spec) };
  return {
    generations: { query: GENERATIONS_SQL(table, tableType), params: { ...base, since: genSince } },
    rebuild: { query: REBUILD_SQL(table, tableType), params: { ...base, since, gen } },
    present: { query: PRESENT_SQL(table, tableType), params: { ...base, lo, hi, keys } },
    newer: { query: NEWER_SQL(table, tableType), params: { ...base, since: genSince, revMax: 0, after: 0 } },
  };
}

/** True when BigQuery or the outbox holds rows of this set that the state does not know. */
async function hasNewerRows(client, spec, state) {
  await flushBigQueryBuffer();
  await client.ensureTables?.();
  const { newer } = recordSetQueries(client, spec, { genSince: Number(state.genStartedAt) || 0 });
  const revMax = Number(state.revMax) || 0;
  const after = Number(state.lastStampAt) || 0;
  const { rows } = await client.query({ ...newer, params: { ...newer.params, revMax, after } });
  if (Number(rows[0]?.newer) > 0) return true;
  const queued = await readBigQueryOutboxRows(tableOf(spec), row => row.store === spec.store && String(row.scope ?? '') === scopeOf(spec)
    && (Number(row.rev) > revMax || atMs(row.recorded_at) > after), { hint: `"store":${JSON.stringify(spec.store)}` });
  return queued.length > 0;
}

async function queryAll(client, options, onRows) {
  if (typeof client.queryPages === 'function') return client.queryPages({ ...options, onPage: onRows });
  const { rows } = await client.query(options);
  return onRows(rows);
}

const num = value => (value === null || value === undefined || value === '' ? null : Number(value));
const atMs = value => Date.parse(value?.value ?? value) || 0;

function takeRow(best, row) {
  const key = idKey(String(row.record_type), String(row.record_id));
  const current = best.get(key);
  const rev = num(row.rev) ?? -1;
  if (current && current.rev >= rev) return;
  best.set(key, {
    type: String(row.record_type), id: String(row.record_id), text: row.text ?? null,
    seq: num(row.seq), rev, gen: num(row.generation) ?? 0, deleted: row.deleted === true || row.deleted === 'true',
  });
}

/**
 * The store as BigQuery (plus the outbox) holds it: { records (seq order,
 * no tombstones), since, generation, maxRev, maxSeq, maxGen }. `genSince`:
 * the start of the newest generation known to be complete (the state's
 * genStartedAt); generation markers older than it are not read.
 */
export async function readBigQueryRecordSet(spec, { client, genSince = 0 }) {
  await flushBigQueryBuffer();
  // The tables (and their columns) exist before the first read names them; on
  // the fast path (schema version stored) this makes no BigQuery call.
  await client.ensureTables?.();
  const { generations: genQuery, rebuild } = recordSetQueries(client, spec, { genSince: Number(genSince) || 0 });
  const { rows: markers } = await client.query(genQuery);
  const candidates = markers
    .map(row => ({ generation: num(row.generation), startedAt: num(row.started_ms), live: num(row.live) }))
    .filter(marker => Number.isInteger(marker.generation) && Number.isFinite(marker.startedAt) && Number.isFinite(marker.live));
  candidates.push({ generation: -1, startedAt: 0, live: 0 });
  let maxGen = Math.max(0, ...candidates.map(marker => marker.generation));
  const tableType = tableOf(spec); // For timing store parameter
  for (const marker of candidates) {
    const best = new Map();
    let inGen = 0;
    let maxRev = 0;
    let maxSeq = 0;
    await queryAll(client, { ...rebuild, params: { ...rebuild.params, since: marker.startedAt, gen: marker.generation }, store: `${tableType}/${spec.store}` }, (rows) => {
      for (const row of rows) {
        takeRow(best, row);
        if (row.in_gen === true || row.in_gen === 'true') inGen += 1;
        maxRev = Math.max(maxRev, num(row.max_rev) ?? 0);
        maxSeq = Math.max(maxSeq, num(row.max_seq) ?? 0);
        maxGen = Math.max(maxGen, num(row.max_gen) ?? 0);
      }
    });
    // Complete when every record the marker counted has a row of its generation
    // (DISTINCT ids, so a batch loaded twice cannot fake it). The marker is only
    // queued after all of them were confirmed, so this is a second check.
    if (marker.generation >= 0 && inGen < marker.live) continue;
    // Rows still waiting in the outbox win when their rev is higher.
    const pending = await readBigQueryOutboxRows(tableOf(spec), row => row.store === spec.store && String(row.scope ?? '') === scopeOf(spec)
      && row.record_type !== GENERATION_MARKER_TYPE && atMs(row.recorded_at) >= marker.startedAt, { hint: `"store":${JSON.stringify(spec.store)}` });
    for (const row of pending) {
      takeRow(best, row);
      maxRev = Math.max(maxRev, num(row.rev) ?? 0);
      maxSeq = Math.max(maxSeq, num(row.seq) ?? 0);
      maxGen = Math.max(maxGen, num(row.generation) ?? 0);
    }
    const records = [...best.values()].filter(record => !record.deleted && typeof record.text === 'string')
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { records, since: marker.startedAt, generation: Math.max(0, marker.generation), maxRev, maxSeq, maxGen };
  }
  throw new Error('unreachable');
}

/** Rows' dedup keys BigQuery holds, pruned by store, scope and the rows' own recorded_at range (G1.4). */
async function presentKeys(client, spec, rows) {
  const present = new Set();
  const { present: base } = recordSetQueries(client, spec);
  for (let i = 0; i < rows.length; i += PRESENT_BATCH) {
    const batch = rows.slice(i, i + PRESENT_BATCH);
    const lo = Math.min(...batch.map(row => row.at));
    const hi = Math.max(...batch.map(row => row.at));
    const { rows: found } = await client.query({ ...base, params: { ...base.params, lo, hi, keys: batch.map(row => row.key) } });
    for (const row of found) present.add(row.dedup_key);
  }
  return present;
}

// ---------------------------------------------------------------- open

const opened = new Map();

/** True when this process has the record set open. */
export function isBigQueryRecordSetOpen(spec) {
  return opened.has(setKey(spec));
}

/**
 * G0.1: true when a process that has NOT opened the store must not write it,
 * because a state file shows the store lives in BigQuery. `outboxDir` lets a
 * caller without a configured outbox name it (<sharedRoot>/bigquery-outbox).
 */
export function bigQueryRecordSetNeedsOpen(spec, { outboxDir = bigQueryOutboxDir() } = {}) {
  if (isBigQueryRecordSetOpen(spec) || !outboxDir) return false;
  try { return fs.existsSync(recordSetStateFile(spec, outboxDir)); } catch { return false; }
}

/** Record sets this process opened, in the order they opened. */
export function openedBigQueryRecordSets() {
  return [...opened.values()];
}

// G0.2: the last holder pushed and deleted the store, nobody holds it now, and
// nothing was left half done; a file found now was written without a lease.
function isStray(state) {
  return Boolean(state.pushedAt) && state.leases.length === 0 && !state.pending && !state.hydrating && !state.deleting;
}

/**
 * The manifest of a rebuilt set. `previous` is the manifest the state held:
 * an entry BigQuery had confirmed with the same text and rev keeps its push
 * time (`at`, the row's recorded_at), so a reader can find that row's
 * partition again (boardBodyRestore.js). A record only the outbox holds gets
 * no `at`: it is not confirmed yet.
 */
function manifestOf(records, previous = {}) {
  const manifest = {};
  for (const record of records) {
    const id = idKey(record.type, record.id);
    const sha = textHash(record.text);
    const before = previous?.[id];
    const at = before && before.sha === sha && before.rev === record.rev && Number.isFinite(before.at) ? before.at : null;
    manifest[id] = { sha, seq: record.seq, rev: record.rev, gen: record.gen, ...(at !== null ? { at } : {}) };
  }
  return manifest;
}

/**
 * What BigQuery is confirmed to hold of a record set, read from its state
 * file (no query): Map `${type}\n${id}` → { sha, at } for every manifest
 * entry with a push time that no unconfirmed row of the same record may still
 * replace. Rows only queued in the outbox are not in it. Empty when the set
 * has never been pushed.
 */
export async function readBigQueryRecordSetConfirmed(spec, { outboxDir = bigQueryOutboxDir() } = {}) {
  const out = new Map();
  if (!outboxDir) return out;
  let state;
  try { state = JSON.parse(await fs.promises.readFile(recordSetStateFile(spec, outboxDir), 'utf8')); } catch { return out; }
  if (!state || state.store !== spec.store || String(state.scope ?? '') !== scopeOf(spec)) return out;
  const pending = state.pending?.rows && typeof state.pending.rows === 'object' ? state.pending.rows : {};
  for (const [id, entry] of Object.entries(state.manifest || {})) {
    if (!entry || typeof entry.sha !== 'string' || !Number.isFinite(entry.at) || pending[id]) continue;
    out.set(id, { sha: entry.sha, at: entry.at });
  }
  return out;
}

function raiseCounters(state, built) {
  state.revMax = Math.max(state.revMax, built.maxRev);
  state.seqMax = Math.max(state.seqMax, built.maxSeq);
  state.maxGenSeen = Math.max(Number(state.maxGenSeen) || 0, built.maxGen);
  state.generation = Math.max(state.generation, built.generation);
}

/**
 * Open a record set for this process. Resolves to
 * { store, scope, source: 'bigquery' | 'bigquery+stray' | 'disk' | 'shared', records };
 * throws when BigQuery cannot be read, so the caller never works on an empty stand-in.
 */
export async function openBigQueryRecordSet(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, app = null } = {}) {
  const { file, lock } = statePaths(spec);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  // Time spent waiting for this set's lock, kept apart for the bug report's BigQuery Timings.
  const asked = performance.now();
  let lockWaitMs = 0;
  const result = await withCrossProcessLock(lock, async () => {
    lockWaitMs = Math.round(performance.now() - asked);
    const state = await readState(file, spec);
    const others = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
    let source;
    let count = Object.keys(state.manifest).length;
    if (others.length) source = 'shared';
    else {
      // A rebuild that crashed part way: its file came from BigQuery, so it is redone.
      // A stray merge that crashed part way is not: its file (the stray file, or
      // the merged one that replaced it whole) holds the stray records, which are
      // nowhere else, so it is merged again (the codec's merge keeps what it has).
      let redoStray = false;
      if (state.hydrating) {
        if (state.hydrating.stray && fs.existsSync(spec.file)) redoStray = true;
        else await removeLocal(spec);
        delete state.hydrating;
      }
      // A delete that crashed part way: a file that still matches the manifest is in BigQuery.
      if (state.deleting) {
        const left = await readLocal(spec).catch(() => null);
        if (left && sameAsManifest(left.records, state.manifest)) await removeLocal(spec);
        delete state.deleting;
      }
      const onDisk = fs.existsSync(spec.file);
      // A copy kept by the last clean quit (`keepLocal`): used as it is while it
      // is still what was pushed and BigQuery has nothing newer. One changed
      // since is merged like any file written without a lease.
      const kept = onDisk && !redoStray && spec.keepLocal ? state.kept : null;
      const changed = Boolean(kept) && await localSha(spec) !== kept.sha;
      const outdated = Boolean(kept) && !changed && await hasNewerRows(client, spec, state);
      const stray = onDisk && (kept ? changed : redoStray || isStray(state));
      if (onDisk && !stray && !outdated) source = 'disk';
      else {
        let strayRecords = null;
        if (stray) {
          if (typeof spec.codec.merge !== 'function') throw new Error(`${spec.store}: ${spec.file} was written by a process that did not open the store, and it cannot be merged.`);
          strayRecords = (await withFileLock(spec, () => readLocal(spec)))?.records || [];
        }
        const built = await readBigQueryRecordSet(spec, { client, genSince: state.genStartedAt });
        raiseCounters(state, built);
        state.manifest = manifestOf(built.records, state.manifest);
        const records = stray ? spec.codec.merge(built.records, strayRecords) : built.records;
        state.hydrating = { files: [spec.file], ...(stray ? { stray: true } : {}) };
        await writeState(file, state);
        await withFileLock(spec, () => writeLocal(spec, records));
        delete state.hydrating;
        state.hydratedAt = now();
        count = records.length;
        source = stray ? 'bigquery+stray' : 'bigquery';
      }
    }
    // G0.2's sign is a push and delete since the last open: from here on a
    // file on disk is this open's (a later release that keeps it, 'in-use',
    // must not leave it looking stray).
    delete state.pushedAt;
    delete state.kept;
    state.file = spec.file;
    state.schema = RECORD_SET_SCHEMA;
    if (app) state.openedBy = { ...(state.openedBy || {}), [app]: RECORD_SET_SCHEMA };
    state.leases = [...others, { pid, at: now(), ...(app ? { app } : {}) }];
    await writeState(file, state);
    return { store: spec.store, scope: scopeOf(spec), source, records: count };
  }, STATE_LOCK);
  result.lockWaitMs = lockWaitMs;
  opened.set(setKey(spec), spec);
  return result;
}

// ---------------------------------------------------------------- release

function rowOf(spec, plan) {
  return buildBigQueryRow(tableOf(spec), {
    identity: { store: spec.store, scope: scopeOf(spec), type: plan.type, id: plan.id, rev: plan.rev, generation: plan.gen },
    recordedAt: plan.at,
    columns: {
      store: spec.store, scope: scopeOf(spec), record_type: plan.type, record_id: plan.id,
      seq: plan.seq, rev: plan.rev, generation: plan.gen, deleted: plan.deleted, text: plan.text,
      // A generation marker's numbers, read without `text` (GENERATIONS_SQL).
      ...(plan.marker ? { gen_started_ms: plan.marker.startedAt, gen_count: plan.marker.count } : {}),
    },
  });
}

const pendingEntry = plan => ({ key: plan.key, sha: plan.sha, seq: plan.seq, rev: plan.rev, gen: plan.gen, at: plan.at, deleted: plan.deleted });

function adopt(manifest, id, entry) {
  if (entry.type === GENERATION_MARKER_TYPE || id.startsWith(`${GENERATION_MARKER_TYPE}\n`)) return;
  if (entry.deleted) delete manifest[id];
  // `at` is the row's recorded_at (its partition), kept so the row can be read back by day.
  else manifest[id] = { sha: entry.sha, seq: entry.seq, rev: entry.rev, gen: entry.gen, ...(Number.isFinite(entry.at) ? { at: entry.at } : {}) };
}

async function loadOutbox(client, deadline) {
  let error = null;
  while (Date.now() < deadline) {
    const result = await flushBigQueryOutbox({ loader: client, force: true }).catch(failure => ({ error: message(failure) }));
    error = result?.error || null;
    if (error) break;
    if (bigQueryFlushCannotProceed(result)) { error = `outbox ${result.skipped}`; break; }
    if (!result?.skipped && !result?.remainingBatches) break;
    await sleep(500);
  }
  return error;
}

/**
 * Queue `plans` in slices that fit the outbox (G1.5), recording each slice in
 * state.pending before it is queued, and load them. Returns the ids BigQuery
 * confirmed (already adopted into the manifest) and the last load error.
 */
async function sendPlans(spec, client, state, stateFile, plans, deadline, progress = null) {
  const handed = [];
  let index = 0;
  let error = null;
  while (index < plans.length && Date.now() < deadline) {
    await flushBigQueryBuffer();
    const room = await bigQueryOutboxHeadroom();
    const slice = [];
    let bytes = 0;
    while (index + slice.length < plans.length && slice.length < Math.min(SLICE_MAX_ROWS, room.rows)) {
      const plan = plans[index + slice.length];
      const row = rowOf(spec, plan);
      const size = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (bytes + size > room.bytes) break;
      bytes += size;
      plan.key = row.dedup_key;
      slice.push({ plan, row });
    }
    if (!slice.length) {
      // Full: load what is queued, then measure again.
      error = await loadOutbox(client, deadline);
      if (error) break;
      const again = await bigQueryOutboxHeadroom();
      if (again.rows === room.rows && again.bytes === room.bytes) break;
      continue;
    }
    // Recorded before it is queued: a crash from here on leaves rows whose
    // keys the next release re-sends unchanged or confirms.
    for (const { plan } of slice) state.pending.rows[`${plan.type}\n${plan.id}`] = pendingEntry(plan);
    await writeState(stateFile, state);
    enqueueBigQueryRows(tableOf(spec), slice.map(item => item.row));
    await flushBigQueryBuffer();
    handed.push(...slice.map(item => item.plan));
    index += slice.length;
    error = await loadOutbox(client, deadline);
    if (error) break;
  }
  const confirmed = new Set();
  if (handed.length && !error) {
    progress?.phase('confirming');
    const present = await presentKeys(client, spec, handed).catch((failure) => { error = message(failure); return new Set(); });
    progress?.confirm(present);
    for (const plan of handed) {
      if (!present.has(plan.key)) continue;
      const id = `${plan.type}\n${plan.id}`;
      adopt(state.manifest, id, plan);
      delete state.pending.rows[id];
      confirmed.add(id);
    }
  }
  return { confirmed, error, handed: handed.length };
}

/**
 * Release this process's hold on a record set. Resolves to
 * { store, scope, outcome: 'in-use' | 'unchanged' | 'pushed' | 'kept', pushed, deleted, kept }.
 * `forceGeneration` writes every live record again as the next generation.
 * `removed`: the store itself was deleted (a deleted Board). Every record gets
 * a tombstone (nothing in BigQuery is removed) and the state records the scope
 * as removed. `verify(records)` (the migration) runs once every row is
 * confirmed and before the file is deleted; false keeps the file.
 */
export async function releaseBigQueryRecordSet(spec, { client, pid = process.pid, isAlive = alive, now = Date.now, deadline = Infinity, log = () => {}, otherAppRunning = () => false, forceGeneration = false, removed = false, verify = null, progress = null, keep = false } = {}) {
  const { file, lock } = statePaths(spec);
  progress?.phase('checking');
  const outcome = (name, extra = {}) => ({ store: spec.store, scope: scopeOf(spec), outcome: name, pushed: 0, deleted: 0, kept: 0, ...extra });
  return withCrossProcessLock(lock, async () => {
    const state = await readState(file, spec);
    if (keep) {
      // A checkpoint: this process keeps its lease and its file; another live holder means it is not ours alone to push.
      if (removed || !opened.has(setKey(spec)) || liveLeases(state.leases, isAlive).some(lease => lease.pid !== pid)) return outcome('in-use');
    } else {
      state.leases = liveLeases(state.leases, isAlive).filter(lease => lease.pid !== pid);
      if (state.leases.length || (spec.shared && otherAppRunning())) {
        await writeState(file, state);
        return outcome('in-use');
      }
    }
    try {
      const stamp = Math.max(now(), (Number(state.lastStampAt) || 0) + 1);
      state.lastStampAt = stamp;
      // Rows of an earlier push that BigQuery has loaded since count as held.
      const candidates = { ...(state.pending?.rows || {}) };
      const earlier = Object.entries(candidates).filter(([, entry]) => entry?.key);
      if (earlier.length) {
        const present = await presentKeys(client, spec, earlier.map(([, entry]) => entry)).catch(() => null);
        for (const [id, entry] of earlier) {
          if (present?.has(entry.key)) { adopt(state.manifest, id, entry); delete candidates[id]; }
        }
      }
      const local = removed ? { sha: null, records: [] } : await withFileLock(spec, () => readLocal(spec, { sha: !keep }));
      if (!local && keep) return outcome('unchanged');
      if (!local) {
        // The runtime never deletes the file, so an absent file is not taken as
        // "every record removed": nothing is pushed and nothing is tombstoned.
        if (Object.keys(state.manifest).length) log(`[bigquery] ${spec.store}: ${spec.file} is missing at quit; nothing pushed, BigQuery keeps the last confirmed copy.`);
        const unconfirmed = Object.fromEntries(Object.entries(candidates).filter(([, entry]) => entry?.key));
        if (Object.keys(unconfirmed).length) state.pending = { rows: unconfirmed };
        else { delete state.pending; state.pushedAt = stamp; }
        await writeState(file, state);
        return outcome('unchanged');
      }

      const liveBytes = local.records.reduce((sum, record) => sum + Buffer.byteLength(record.text), 0);
      let gen = state.genInProgress?.generation ?? null;
      // A checkpoint never starts a generation (a quit does); one in progress is continued.
      if (!keep && gen === null && local.records.length && (forceGeneration || (liveBytes > 0 && state.deltaBytesSinceGen > GENERATION_FACTOR * liveBytes))) {
        gen = Math.max(state.generation, Number(state.maxGenSeen) || 0) + 1;
        state.genInProgress = { generation: gen, startedAt: stamp };
      }
      const rowGen = gen ?? state.generation;

      // Diff in file order (the seq rule keeps that order exactly).
      const plans = [];
      const seen = new Set();
      // One `last` per order group; a type with no group keeps any seq it holds.
      const lastByGroup = new Map();
      let compared = 0;
      for (const record of local.records) {
        // Each record's text is hashed here; a Board holds tens of thousands.
        if (++compared % YIELD_EVERY === 0) await turn();
        const group = orderGroupOf(spec, record.type);
        const last = group === null ? -Infinity : (lastByGroup.get(group) ?? -1);
        const id = idKey(record.type, record.id);
        seen.add(id);
        const sha = textHash(record.text);
        const held = state.manifest[id];
        const waiting = candidates[id];
        if (waiting && !waiting.deleted && waiting.sha === sha && waiting.seq > last && waiting.gen === rowGen) {
          plans.push({ ...waiting, type: record.type, id: record.id, text: record.text });
          if (group !== null) lastByGroup.set(group, waiting.seq);
          continue;
        }
        const keepSeq = Boolean(held) && held.seq > last;
        // Unchanged, unless an unconfirmed row for it may still land, or a generation needs it rewritten.
        if (held && held.sha === sha && keepSeq && !waiting && (gen === null || held.gen === gen)) { if (group !== null) lastByGroup.set(group, held.seq); continue; }
        const seq = keepSeq ? held.seq : ++state.seqMax;
        const rev = gen !== null && held && held.sha === sha && keepSeq && !waiting ? held.rev : ++state.revMax;
        plans.push({ type: record.type, id: record.id, text: record.text, sha, seq, rev, gen: rowGen, at: stamp, deleted: false });
        if (group !== null) lastByGroup.set(group, seq);
      }
      const gone = new Set([...Object.keys(state.manifest), ...Object.keys(candidates).filter(id => candidates[id]?.key && !candidates[id].deleted)]);
      for (const id of gone) {
        if (seen.has(id) || id.startsWith(`${GENERATION_MARKER_TYPE}\n`)) continue;
        const { type, id: recordId } = splitId(id);
        const waiting = candidates[id];
        if (waiting?.deleted && waiting.gen === rowGen) plans.push({ ...waiting, type, id: recordId, text: null });
        else plans.push({ type, id: recordId, text: null, sha: null, seq: null, rev: ++state.revMax, gen: rowGen, at: stamp, deleted: true });
      }

      // Earlier rows not confirmed yet stay named until a newer row for the same
      // record is queued over them or BigQuery confirms them: they may still load
      // from the outbox, and only the state knows a newer value must follow.
      state.pending = { rows: Object.fromEntries(Object.entries(candidates).filter(([, entry]) => entry?.key)) };
      let pushed = 0;
      let confirmedAll = true;
      if (plans.length) {
        // The quit's progress counts each row by its key and size (the same row sendPlans builds).
        progress?.expect(plans.map(plan => rowOf(spec, plan)));
        const sent = await sendPlans(spec, client, state, file, plans, deadline, progress);
        pushed += sent.confirmed.size;
        confirmedAll = sent.confirmed.size === plans.length;
        if (!confirmedAll) log(`[bigquery] ${spec.store}: ${plans.length - sent.confirmed.size} of ${plans.length} rows not confirmed${sent.error ? ` (${sent.error})` : ''}; the local copy stays and is pushed again next quit.`);
        if (gen === null) state.deltaBytesSinceGen += plans.reduce((sum, plan) => sum + (plan.text ? Buffer.byteLength(plan.text) : 0), 0);
      }
      // A generation ends with its marker once every live record has a confirmed row of it.
      if (confirmedAll && gen !== null && local.records.every(record => state.manifest[idKey(record.type, record.id)]?.gen === gen)) {
        const marker = {
          type: GENERATION_MARKER_TYPE, id: String(gen), seq: null, rev: 0, gen, at: stamp, deleted: false, sha: null,
          text: JSON.stringify({ generation: gen, startedAt: state.genInProgress.startedAt, count: local.records.length }),
          marker: { startedAt: state.genInProgress.startedAt, count: local.records.length },
        };
        progress?.expect([rowOf(spec, marker)]);
        const sent = await sendPlans(spec, client, state, file, [marker], deadline, progress);
        if (sent.confirmed.size === 1) {
          state.generation = gen;
          state.genStartedAt = state.genInProgress.startedAt;
          delete state.genInProgress;
          state.deltaBytesSinceGen = 0;
        }
        // A marker that did not load only means rebuilds keep the older start,
        // which is still correct; the next release queues it again (same key).
        delete state.pending.rows[idKey(GENERATION_MARKER_TYPE, String(gen))];
      }
      state.liveBytes = liveBytes;
      if (!confirmedAll) {
        await writeState(file, state);
        return outcome('kept', { pushed, kept: 1 });
      }
      if (keep) {
        // Every row of the checkpoint is confirmed; the file and the lease stay (the quit pushes what changes after).
        if (!Object.keys(state.pending?.rows || {}).length) delete state.pending;
        await writeState(file, state);
        return outcome(plans.length ? 'checkpointed' : 'unchanged', { pushed, kept: 1 });
      }
      if (typeof verify === 'function' && !(await verify(local.records))) {
        log(`[bigquery] ${spec.store}: the copy BigQuery rebuilds does not match ${spec.file}; it stays on disk.`);
        await writeState(file, state);
        return outcome('kept', { pushed, kept: 1 });
      }

      // Every row is in BigQuery: record that, then delete the file only if it
      // is still what was pushed (G1.3).
      delete state.pending;
      state.pushedAt = stamp;
      if (removed) state.removedAt = stamp;
      state.deleting = true;
      await writeState(file, state);
      if (spec.keepLocal && !removed) {
        state.kept = { sha: local.sha };
        delete state.deleting;
        await writeState(file, state);
        return outcome(plans.length ? 'pushed' : 'unchanged', { pushed, kept: 1 });
      }
      let deleted = 0;
      await withFileLock(spec, async () => {
        const now_ = await localSha(spec);
        if (now_ !== null && (removed || now_ === local.sha)) { await removeLocal(spec); deleted = 1; }
      });
      delete state.deleting;
      // Written meanwhile: it stays, opens as 'disk' next start, and is pushed next quit.
      if (!deleted && fs.existsSync(spec.file)) state.pending = { rows: {} };
      await writeState(file, state);
      return outcome(plans.length ? 'pushed' : 'unchanged', { pushed, deleted, kept: deleted ? 0 : 1 });
    } catch (error) {
      // Keeps the file from being taken as stray at the next start.
      state.pending ||= { rows: {} };
      state.pending.error = message(error);
      await writeState(file, state).catch(() => {});
      throw error;
    }
  }, STATE_LOCK);
}

/**
 * Push what changed in an open record set without releasing it (the file and
 * this process's lease stay): the same diff, rows and confirmation query as a
 * release, so BigQuery holds the records now and not only after the quit.
 * Resolves to { outcome: 'checkpointed' | 'unchanged' | 'kept' | 'in-use', pushed }.
 * Never starts a generation; refuses when another live process holds the set.
 */
export function checkpointBigQueryRecordSet(spec, options = {}) {
  return releaseBigQueryRecordSet(spec, { ...options, keep: true, removed: false, forceGeneration: false, verify: null });
}

/** This process no longer holds the record set (after its release). */
export function forgetBigQueryRecordSet(spec) {
  opened.delete(setKey(spec));
}
