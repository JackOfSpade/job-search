/**
 * Local outbox for the permanent BigQuery copy.
 *
 * Writers never wait on the network: a mirrored record becomes one NDJSON row
 * in memory, is appended to `<outbox>/open/<table>.ndjson` within a few
 * seconds, and a flusher later seals each open file and loads it with a free
 * batch load job. Both apps share the outbox, so every file operation runs under
 * a cross-process lock.
 *
 *   <shared>/bigquery-outbox/
 *     open/<table>.ndjson                 rows not yet sealed (append-only)
 *     sealed/<table>__<stamp>__<id>.ndjson  batches waiting for a load job
 *     failed/<same name>                  batches BigQuery rejected (kept, never deleted)
 *     seen/<table>.keys                   dedup keys already loaded (recent ones)
 *     state.json                          backoff, last error, totals, backfill marks
 *     append.lock / flush.lock            cross-process locks
 *
 * Idempotency: each row carries a dedup_key; a key already loaded or already
 * queued in this process is dropped, and readers keep one row per key (QUALIFY
 * on dedup_key over the base table), which hides any duplicate that slips
 * through (two processes, a lost seen file). Each load job's id is
 * derived from its batch's content, so a load whose reply was lost is found
 * again instead of loaded twice.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { BIGQUERY_TABLES, FOLDER_FILES_TABLE, FOLDER_STORE_PREFIX, bigQueryTableForRow, isBigQueryTable } from './bigQueryTables.js';

const BUFFER_FLUSH_MS = 2000;
const BUFFER_MAX_ROWS = 2000;
const SEAL_MAX_BYTES = 64 * 1024 * 1024;
const NEWLINE = Buffer.from('\n');
const SEEN_KEEP = 300000;
// The outbox never grows past this on disk (open + sealed + failed): rows
// offered beyond it are dropped and counted (state.droppedRows); the source
// stores still hold them and a later backfill can re-queue them.
export const OUTBOX_MAX_BYTES = 256 * 1024 * 1024;
const BUFFER_HARD_MAX_ROWS = 50000;
// Bulk, re-creatable tables (the listing archive) get a share of both budgets so they never crowd out the mirror.
const LOW_PRIORITY_ROW_SHARE = 0.4;
const LOW_PRIORITY_BYTE_SHARE = 0.5;
const SIZE_RECHECK_MS = 30000;
// Batches BigQuery cannot load even when told to skip bad rows are kept in
// failed/ for diagnosis, newest first, up to this many bytes; older ones are
// deleted (each is recorded in state.failedBatches and the log first).
export const FAILED_KEEP_BYTES = 32 * 1024 * 1024;
let warn = () => {};
/** Where outbox problems are logged (the app logger feeds bug reports). */
export function setBigQueryOutboxLogger(logger) {
  warn = typeof logger?.warn === 'function' ? message => { try { logger.warn(message); } catch { /* never throw */ } } : () => {};
}
const BACKOFF_BASE_MS = 60 * 1000;
const BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
// A flush can run long (a backfill); a dead owner is still detected by its pid.
const FLUSH_LOCK = { staleMs: 6 * 60 * 60 * 1000, timeoutMs: 2000 };
const APPEND_LOCK = { staleMs: 30000, timeoutMs: 15000 };

let config = null; // { dir, app, now, maxBytes }
let outboxSize = { bytes: 0, at: -Infinity };
let droppedSinceState = 0;
let invalidSinceState = 0;
let buffer = new Map(); // table -> rows[]
let bufferRows = 0;
let lowPriorityRows = 0;
const lowPriorityTables = new Set();
let bufferTimer = null;
const seen = new Map(); // table -> { set: Set of loaded keys, loaded: boolean }
const queuedKeys = new Map(); // table -> Set of keys this process queued
const batchListeners = new Set();

/**
 * A flush result that waiting cannot change (no outbox, no loader). The
 * quit's release has no short cap, so its retry loops stop on these instead
 * of waiting out the backstop.
 */
export function bigQueryFlushCannotProceed(result) {
  return result?.skipped === 'not-configured' || result?.skipped === 'no-loader';
}

/**
 * Calls `listener({ phase: 'loading' | 'loaded', table, keys, bytes })` as
 * each batch is handed to BigQuery and once it has loaded (`bytes[i]` is the
 * size of the row with `keys[i]`). The quit's saving progress uses it.
 * Returns the unsubscribe.
 */
export function onBigQueryOutboxBatch(listener) {
  batchListeners.add(listener);
  return () => { batchListeners.delete(listener); };
}

function tellBatchListeners(event) {
  for (const listener of [...batchListeners]) {
    try { listener(event); } catch { /* progress never stops a load */ }
  }
}

function hashHex(text, length = 32) {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, length);
}

/** Canonical JSON: object keys sorted, so equal content hashes equally. */
export function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function bigQueryDedupKey(table, identity) {
  return hashHex(`${table}\n${stableStringify(identity)}`);
}

// BigQuery's TIMESTAMP and DATE end at year 9999; a later time (a microsecond
// value read as milliseconds, say) makes the whole load job reject the row.
export const BIGQUERY_MAX_TIME_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
export function bigQueryTimeInRange(time) {
  return Number.isFinite(time) && time >= 0 && time <= BIGQUERY_MAX_TIME_MS;
}

function toTimestamp(value, fallback) {
  if (value instanceof Date && bigQueryTimeInRange(value.getTime())) return value.toISOString();
  if (typeof value === 'number' && value > 0 && bigQueryTimeInRange(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (bigQueryTimeInRange(parsed)) return new Date(parsed).toISOString();
  }
  return fallback;
}

/**
 * One outbox line. A lone UTF-16 surrogate (half of an emoji cut by a
 * truncation, for example) is written by JSON.stringify as a \udXXX escape
 * that BigQuery's JSON reader refuses, failing the row; it becomes U+FFFD.
 */
export function bigQueryRowLine(row) {
  try {
    let line = JSON.stringify(row, (_key, value) => (typeof value === 'string' && !value.isWellFormed() ? value.toWellFormed() : value));
    if (typeof line !== 'string') return null;
    // Slow path: a lone-surrogate or NUL escape, or a raw noncharacter, in the output (keys included).
    if (/\\u(?:d[89a-f][0-9a-f]{2}|0000)|\p{Noncharacter_Code_Point}/iu.test(line)) line = JSON.stringify(cleanForBigQuery(JSON.parse(line)));
    // U+2028/U+2029 are legal in JSON strings but break line-splitting readers; the escape means the same text.
    line = line.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return isStrictRowLine(line) ? line : null;
  } catch { return null; }
}

function isStrictRowLine(line) {
  // eslint-disable-next-line no-control-regex -- rejects raw control characters in a row line
  if (typeof line !== 'string' || !line || !line.isWellFormed() || /[\u0000-\u001f\u2028\u2029]/.test(line)) return false;
  try { const parsed = JSON.parse(line); return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed); } catch { return false; }
}

function cleanBigQueryText(text) {
  const wellFormed = text.isWellFormed() ? text : text.toWellFormed();
  // eslint-disable-next-line no-control-regex -- NUL is replaced on purpose
  return wellFormed.replace(/[\u0000\p{Noncharacter_Code_Point}]/gu, '\uFFFD');
}

function cleanForBigQuery(value) {
  if (typeof value === 'string') return cleanBigQueryText(value);
  if (Array.isArray(value)) return value.map(cleanForBigQuery);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[cleanBigQueryText(key)] = cleanForBigQuery(value[key]);
    return out;
  }
  return value;
}

/** Hex code points (no text) of up to `limit` lone surrogates / control characters in a string. */
function offendingCodePoints(text, found, limit) {
  for (const ch of text) {
    if (found.length >= limit) return;
    const code = ch.codePointAt(0);
    if ((code >= 0xd800 && code <= 0xdfff) || code < 0x20 || (code >= 0x7f && code <= 0x9f)) found.push(code.toString(16).padStart(4, '0'));
  }
}

function offendingInLine(line, limit = 5) {
  const found = [];
  try {
    let budget = 20000;
    const walk = (value) => {
      if (found.length >= limit || budget-- <= 0) return;
      if (typeof value === 'string') offendingCodePoints(value, found, limit);
      else if (Array.isArray(value)) for (const item of value) walk(item);
      else if (value && typeof value === 'object') {
        for (const key of Object.keys(value)) { offendingCodePoints(key, found, limit); walk(value[key]); }
      }
    };
    try { walk(JSON.parse(line)); } catch { offendingCodePoints(line, found, limit); }
  } catch { /* diagnostics never throw */ }
  return found;
}

/**
 * Where the rejected rows are, without their content: [{ line, offset, length,
 * codePoints }] (at most 5 rows), from BigQuery's "row starting at position N".
 */
function rejectedDiagnostics(text, rowErrors) {
  try {
    const bytes = Buffer.from(text, 'utf8');
    const starts = [];
    for (const message of rowErrors || []) {
      const match = /row starting at position (\d+)/i.exec(String(message));
      if (match && Number(match[1]) < bytes.length && !starts.includes(Number(match[1]))) starts.push(Number(match[1]));
    }
    const out = [];
    for (const start of starts.slice(0, 5)) {
      const end = bytes.indexOf(10, start);
      const lineBytes = bytes.subarray(start, end === -1 ? bytes.length : end);
      let index = 0;
      for (let at = bytes.indexOf(10); at !== -1 && at < start; at = bytes.indexOf(10, at + 1)) index += 1;
      out.push({ line: index, offset: start, length: lineBytes.length, codePoints: offendingInLine(lineBytes.toString('utf8')) });
    }
    return out;
  } catch { return []; }
}

export function configureBigQueryOutbox({ root, app = null, now = () => Date.now(), maxBytes = OUTBOX_MAX_BYTES } = {}) {
  if (bufferTimer) { clearTimeout(bufferTimer); bufferTimer = null; }
  buffer = new Map();
  bufferRows = 0;
  lowPriorityRows = 0;
  lowPriorityTables.clear();
  seen.clear();
  queuedKeys.clear();
  outboxSize = { bytes: 0, at: -Infinity };
  droppedSinceState = 0;
  invalidSinceState = 0;
  config = typeof root === 'string' && path.isAbsolute(root)
    ? { dir: path.join(root, 'bigquery-outbox'), app, now, maxBytes }
    : null;
  return config ? config.dir : null;
}

export function bigQueryOutboxDir() {
  return config?.dir || null;
}

export function isBigQueryOutboxConfigured() {
  return Boolean(config);
}

const sub = (...parts) => path.join(config.dir, ...parts);

async function ensureDirs() {
  for (const name of ['open', 'sealed', 'failed', 'seen']) {
    await fs.promises.mkdir(sub(name), { recursive: true, mode: 0o700 });
  }
}

// Keys already loaded (read once from seen/<table>.keys, then kept current).
async function seenFor(table) {
  let entry = seen.get(table);
  if (entry?.loaded) return entry.set;
  if (!entry) { entry = { set: new Set(), loaded: false }; seen.set(table, entry); }
  try {
    const text = await fs.promises.readFile(sub('seen', `${table}.keys`), 'utf8');
    for (const key of text.split('\n').filter(Boolean).slice(-SEEN_KEEP)) entry.set.add(key);
  } catch { /* no seen file yet */ }
  entry.loaded = true;
  return entry.set;
}

function trimSet(set) {
  if (set.size <= SEEN_KEEP * 2) return set;
  return new Set([...set].slice(-SEEN_KEEP));
}

// Keys queued by this process, so a store rewritten whole re-queues only what changed.
function rememberQueued(table, key) {
  const set = queuedKeys.get(table) || new Set();
  set.add(key);
  queuedKeys.set(table, trimSet(set));
}

/**
 * Build one table row: the envelope plus `columns`. `identity` is what makes
 * the record itself (usually its natural id plus its content); `recordedAt` is
 * the store's own time for it.
 */
export function buildBigQueryRow(table, { identity, recordedAt, columns = {}, app } = {}) {
  if (!isBigQueryTable(table)) throw new Error(`Unknown BigQuery table: ${table}`);
  const nowIso = new Date(config?.now?.() ?? Date.now()).toISOString();
  const row = {
    // A table moved out of another keeps that table's keys (dedupKeyTable).
    dedup_key: bigQueryDedupKey(BIGQUERY_TABLES[table].dedupKeyTable ?? table, identity ?? columns),
    recorded_at: toTimestamp(recordedAt, nowIso),
    ingested_at: nowIso,
    app: app ?? config?.app ?? null,
  };
  const known = new Set(BIGQUERY_TABLES[table].fields.map(field => field.name));
  for (const [name, value] of Object.entries(columns)) {
    if (!known.has(name)) throw new Error(`Column ${name} is not in BigQuery table ${table}`);
    if (value === undefined) continue;
    row[name] = value;
  }
  return row;
}

/**
 * Queue rows for the permanent copy. Never throws to the caller and never
 * waits on the network; returns how many rows were queued (0 when the outbox
 * is not configured, e.g. in tests or with the mirror switched off).
 */
export function enqueueBigQueryRows(table, rows, { lowPriority = false } = {}) {
  if (!config || !isBigQueryTable(table) || !Array.isArray(rows) || !rows.length) return 0;
  let queued = 0;
  const offered = table;
  for (const row of rows) {
    if (!row || typeof row.dedup_key !== 'string') continue;
    // Folder-store rows offered for `files` belong in folder_files (same key).
    const table = bigQueryTableForRow(offered, row);
    const loaded = seen.get(table)?.set;
    if (queuedKeys.get(table)?.has(row.dedup_key) || loaded?.has(row.dedup_key)) continue;
    if (bufferRows >= BUFFER_HARD_MAX_ROWS || (lowPriority && lowPriorityRows >= BUFFER_HARD_MAX_ROWS * LOW_PRIORITY_ROW_SHARE)) { droppedSinceState += 1; continue; }
    rememberQueued(table, row.dedup_key);
    if (!buffer.has(table)) buffer.set(table, []);
    buffer.get(table).push(row);
    bufferRows += 1;
    if (lowPriority) { lowPriorityRows += 1; lowPriorityTables.add(table); }
    queued += 1;
  }
  if (bufferRows >= BUFFER_MAX_ROWS) void flushBigQueryBuffer().catch(() => {});
  else if (queued && !bufferTimer) {
    bufferTimer = setTimeout(() => { bufferTimer = null; void flushBigQueryBuffer().catch(() => {}); }, BUFFER_FLUSH_MS);
    bufferTimer.unref?.();
  }
  return queued;
}

async function outboxBytes() {
  if (Date.now() - outboxSize.at < SIZE_RECHECK_MS) return outboxSize.bytes;
  let bytes = 0;
  for (const dir of ['open', 'sealed', 'failed']) {
    for (const name of await fs.promises.readdir(sub(dir)).catch(() => [])) {
      bytes += (await fs.promises.stat(sub(dir, name)).catch(() => null))?.size || 0;
    }
  }
  outboxSize = { bytes, at: Date.now() };
  return bytes;
}

/**
 * Room left for new rows right now: rows under the in-memory hard cap and
 * bytes under the outbox size cap (measured afresh). A store that must not
 * lose rows (bigQueryRecordSet.js) sizes its slices by this instead of letting
 * the caps drop them.
 */
export async function bigQueryOutboxHeadroom() {
  if (!config) return { rows: 0, bytes: 0 };
  outboxSize = { bytes: 0, at: -Infinity };
  const bytes = Number.isFinite(config.maxBytes) ? Math.max(0, config.maxBytes - (await outboxBytes())) : Infinity;
  return { rows: Math.max(0, BUFFER_HARD_MAX_ROWS - bufferRows), bytes };
}

/**
 * Rows of `table` still waiting in the outbox (the open file and sealed
 * batches) for which `match(row)` is true. `hint` is a substring every
 * matching line contains, so other lines are not parsed. Call
 * flushBigQueryBuffer first to include rows still in memory.
 */
export async function readBigQueryOutboxRows(table, match, { hint = '' } = {}) {
  if (!config || !isBigQueryTable(table)) return [];
  const files = [sub('open', `${table}.ndjson`)];
  for (const name of await fs.promises.readdir(sub('sealed')).catch(() => [])) {
    if (name.startsWith(`${table}__`) && name.endsWith('.ndjson')) files.push(sub('sealed', name));
  }
  const rows = [];
  for (const file of files) {
    const text = await fs.promises.readFile(file, 'utf8').catch(() => '');
    for (const line of text.split('\n')) {
      if (!line || (hint && !line.includes(hint))) continue;
      try { const row = JSON.parse(line); if (row && match(row)) rows.push(row); } catch { /* a torn line has no row */ }
    }
  }
  return rows;
}

async function recordDropped() {
  if (!droppedSinceState && !invalidSinceState) return;
  const count = droppedSinceState;
  const invalid = invalidSinceState;
  droppedSinceState = 0;
  invalidSinceState = 0;
  await updateBigQueryOutboxState((s) => {
    if (count) s.droppedRows = (Number(s.droppedRows) || 0) + count;
    if (invalid) s.invalidJsonRows = (Number(s.invalidJsonRows) || 0) + invalid;
    s.lastDropAt = config.now();
    return s;
  }).catch(() => { droppedSinceState += count; invalidSinceState += invalid; });
}

async function endsWithoutNewline(file) {
  let handle;
  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    if (!size) return false;
    const last = Buffer.alloc(1);
    await handle.read(last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch { return false; } finally { await handle?.close().catch(() => {}); }
}

/** Append the in-memory rows to the open outbox files (up to the outbox size cap). */
export async function flushBigQueryBuffer() {
  if (!config) return 0;
  if (bufferTimer) { clearTimeout(bufferTimer); bufferTimer = null; }
  if (!bufferRows) return 0;
  const pending = buffer;
  buffer = new Map();
  bufferRows = 0;
  lowPriorityRows = 0;
  let written = 0;
  // Tables whose rows are on disk (or were dropped on purpose): a failure part
  // way puts back only the others, so a retry never appends a table twice.
  const settled = new Set();
  try {
    await ensureDirs();
    await withCrossProcessLock(sub('append.lock'), async () => {
      for (const [table, rows] of pending) {
        // Drop rows a seen file (another process, an earlier session) already holds.
        const known = await seenFor(table);
        const fresh = rows.filter(row => !known.has(row.dedup_key));
        if (!fresh.length) { settled.add(table); continue; }
        const lines = [];
        let size = await outboxBytes();
        for (const row of fresh) {
          const line = bigQueryRowLine(row);
          if (line === null) {
            invalidSinceState += 1;
            warn(`[bigquery] ${table}: a row could not be serialized to valid JSON and was dropped (dedup_key ${String(row.dedup_key).slice(0, 64)})`);
            continue;
          }
          const bytes = Buffer.byteLength(line) + 1;
          if (size + bytes > (lowPriorityTables.has(table) ? config.maxBytes * LOW_PRIORITY_BYTE_SHARE : config.maxBytes)) { droppedSinceState += 1; continue; }
          size += bytes;
          lines.push(line);
        }
        if (!lines.length) { settled.add(table); continue; }
        // A crash can leave the open file without its last newline; start on a
        // fresh line so the torn line swallows none of these rows.
        const openFile = sub('open', `${table}.ndjson`);
        const separator = await endsWithoutNewline(openFile) ? '\n' : '';
        await fs.promises.appendFile(openFile, `${separator}${lines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
        settled.add(table);
        outboxSize = { bytes: size, at: outboxSize.at };
        written += lines.length;
      }
    }, APPEND_LOCK);
  } catch (error) {
    // Put the unwritten rows back so a later flush retries them.
    for (const [table, rows] of pending) {
      if (settled.has(table)) continue;
      if (!buffer.has(table)) buffer.set(table, []);
      buffer.get(table).unshift(...rows);
      bufferRows += rows.length;
      if (lowPriorityTables.has(table)) lowPriorityRows += rows.length;
    }
    throw error;
  }
  await recordDropped();
  return written;
}

const batchName = (table) => `${table}__${new Date(config.now()).toISOString().replace(/[:.]/g, '-')}__${crypto.randomBytes(4).toString('hex')}.ndjson`;

/**
 * Seal every non-empty open file into a batch: a rename, so the append lock is
 * held only for an instant. Oversized batches are split later, outside it.
 */
async function sealOpenFiles() {
  const sealed = [];
  await withCrossProcessLock(sub('append.lock'), async () => {
    const names = await fs.promises.readdir(sub('open')).catch(() => []);
    for (const name of names) {
      if (!name.endsWith('.ndjson')) continue;
      const table = name.slice(0, -'.ndjson'.length);
      if (!isBigQueryTable(table)) continue;
      const source = sub('open', name);
      const stat = await fs.promises.stat(source).catch(() => null);
      if (!stat?.size) continue;
      const target = batchName(table);
      await fs.promises.rename(source, sub('sealed', target));
      sealed.push(target);
    }
  }, APPEND_LOCK);
  return sealed;
}

/**
 * Folder-store rows (store `folder:*`) that an older build queued for `files`
 * move to a folder_files batch before any load, keeping their keys (the
 * folder_files spec hashes as `files`). Runs under flush.lock, after the open
 * files are sealed. The folder part is written first: a crash in between
 * leaves the rows in both batches, and both tables dedup on the key.
 */
async function retargetFolderRows() {
  const marker = `"store":${JSON.stringify(FOLDER_STORE_PREFIX).slice(0, -1)}`;
  for (const name of await fs.promises.readdir(sub('sealed')).catch(() => [])) {
    if (!name.startsWith('files__') || !name.endsWith('.ndjson')) continue;
    const source = sub('sealed', name);
    const text = await fs.promises.readFile(source, 'utf8').catch(() => '');
    if (!text.includes(marker)) continue;
    const keep = [];
    const move = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      let row = null;
      try { row = JSON.parse(line); } catch { /* torn: sanitizeBatch drops it */ }
      (row && bigQueryTableForRow('files', row) === FOLDER_FILES_TABLE ? move : keep).push(line);
    }
    if (!move.length) continue;
    const target = batchName(FOLDER_FILES_TABLE);
    const partial = sub('sealed', `${target}.partial`);
    await fs.promises.writeFile(partial, `${move.join('\n')}\n`, { mode: 0o600 });
    await fs.promises.rename(partial, sub('sealed', target));
    if (keep.length) {
      const tmp = `${source}.${process.pid}.retarget.partial`;
      await fs.promises.writeFile(tmp, `${keep.join('\n')}\n`, { mode: 0o600 });
      await fs.promises.rename(tmp, source);
    } else {
      await fs.promises.rm(source, { force: true });
    }
    warn(`[bigquery] batch ${name}: ${move.length} folder-store row(s) moved to ${target}`);
  }
}

/**
 * Stream-split a sealed batch larger than maxBytes into line-aligned batches.
 * Splits on the byte 0x0A only: readline would also split on U+2028/U+2029,
 * which JSON.stringify leaves unescaped inside strings.
 */
async function splitOversizedBatch(name, maxBytes = SEAL_MAX_BYTES) {
  const source = sub('sealed', name);
  const stat = await fs.promises.stat(source).catch(() => null);
  if (!stat || stat.size <= maxBytes) return [name];
  const table = name.split('__')[0];
  const parts = [];
  let out = null;
  let bytes = 0;
  const close = async () => { if (out) { await new Promise((resolve, reject) => out.end(error => (error ? reject(error) : resolve()))); out = null; } };
  const writeLine = async (line) => {
    if (!line.length) return;
    const size = line.length + 1;
    if (out && bytes + size > maxBytes) await close();
    if (!out) {
      const part = batchName(table);
      parts.push(part);
      out = fs.createWriteStream(sub('sealed', `${part}.partial`), { mode: 0o600, flags: 'wx' });
      bytes = 0;
    }
    if (!out.write(Buffer.concat([line, NEWLINE]))) await new Promise(resolve => out.once('drain', resolve));
    bytes += size;
  };
  let carry = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(source)) {
    let data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let start = 0;
    for (let index = data.indexOf(0x0a); index !== -1; index = data.indexOf(0x0a, start)) {
      await writeLine(data.subarray(start, index));
      start = index + 1;
    }
    carry = Buffer.from(data.subarray(start));
    data = null;
  }
  await writeLine(carry);
  await close();
  // Publish the parts, then drop the original: a crash before the rm leaves
  // both, and the duplicate rows share dedup keys.
  for (const part of parts) await fs.promises.rename(sub('sealed', `${part}.partial`), sub('sealed', part));
  await fs.promises.rm(source, { force: true });
  return parts;
}

export async function readBigQueryOutboxState() {
  if (!config) return null;
  try { return JSON.parse(await fs.promises.readFile(sub('state.json'), 'utf8')); } catch { return {}; }
}

async function writeState(state) {
  const tmp = sub(`state.json.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  await fs.promises.writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fs.promises.rename(tmp, sub('state.json'));
}

/** Update state.json under the append lock (both apps write it). */
export async function updateBigQueryOutboxState(mutate) {
  if (!config) return null;
  await ensureDirs();
  return withCrossProcessLock(sub('append.lock'), async () => {
    const state = (await readBigQueryOutboxState()) || {};
    const next = mutate(state) || state;
    await writeState(next);
    return next;
  }, APPEND_LOCK);
}

// ---------------------------------------------------------------- table setup version

// The schema versions `ensureTables` has set up for this outbox's destination
// (bigQueryClient.js). Every version ensured is kept, so two apps or builds with
// different table specs do not reset each other's fast path.
const SCHEMA_FILE = 'bigquery-schema.json';
const SCHEMA_VERSIONS_KEEP = 50;

/** { projectId, datasetId, versions: { <version>: at } } as stored, or null (none, unreadable or no outbox). */
export async function readBigQuerySchemaVersions() {
  if (!config) return null;
  try {
    const parsed = JSON.parse(await fs.promises.readFile(sub(SCHEMA_FILE), 'utf8'));
    return parsed && typeof parsed === 'object' && parsed.versions && typeof parsed.versions === 'object' ? parsed : null;
  } catch { return null; }
}

/** Add `version` for the destination: a temporary file renamed into place, under the append lock. */
export async function recordBigQuerySchemaVersion({ projectId, datasetId, version, at = Date.now() } = {}) {
  if (!config || typeof version !== 'string' || !version) return false;
  await fs.promises.mkdir(config.dir, { recursive: true, mode: 0o700 });
  return withCrossProcessLock(sub('append.lock'), async () => {
    const current = await readBigQuerySchemaVersions();
    const same = current && current.projectId === projectId && current.datasetId === datasetId;
    const entries = Object.entries(same ? current.versions : {}).filter(([key]) => key !== version);
    entries.push([version, at]);
    const versions = Object.fromEntries(entries.sort((a, b) => Number(a[1]) - Number(b[1])).slice(-SCHEMA_VERSIONS_KEEP));
    const tmp = sub(`${SCHEMA_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    await fs.promises.writeFile(tmp, JSON.stringify({ projectId, datasetId, versions }, null, 2), { mode: 0o600 });
    await fs.promises.rename(tmp, sub(SCHEMA_FILE));
    return true;
  }, APPEND_LOCK);
}

/** Forget every stored version (a table or column turned out missing), under the append lock. */
export async function clearBigQuerySchemaVersions() {
  if (!config) return false;
  await fs.promises.mkdir(config.dir, { recursive: true, mode: 0o700 });
  return withCrossProcessLock(sub('append.lock'), async () => {
    await fs.promises.rm(sub(SCHEMA_FILE), { force: true });
    return true;
  }, APPEND_LOCK);
}

export function bigQueryBackoffMs(failures) {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1));
  return Math.round(exp * (0.75 + Math.random() * 0.5));
}

function loadJobId(table, batchHash, attempt) {
  return `outbox_${table}_${batchHash}_${attempt}`;
}

/**
 * What a crash, a quit mid-flush or a failed load can leave behind, cleaned up
 * before loading (runs under flush.lock):
 *   sealed/*.partial      an interrupted split or retarget; its original batch still exists
 *   sealed/*.clean        an interrupted sanitize; its original batch still exists
 *   state.json.*.tmp      an interrupted state write (bigquery-schema.json.*.tmp likewise)
 *   failed/ over its cap  oldest quarantined batches
 */
async function recoverLeftovers() {
  for (const name of await fs.promises.readdir(sub('sealed')).catch(() => [])) {
    if (name.endsWith('.partial') || name.endsWith('.clean')) await fs.promises.rm(sub('sealed', name), { force: true });
  }
  // Their writers hold append.lock, so under it no write is in flight.
  await withCrossProcessLock(sub('append.lock'), async () => {
    for (const name of await fs.promises.readdir(config.dir).catch(() => [])) {
      if (/^(state|bigquery-schema)\.json\..+\.tmp$/.test(name)) await fs.promises.rm(sub(name), { force: true });
    }
  }, APPEND_LOCK);
  await trimFailed();
}

async function trimFailed() {
  const entries = [];
  for (const name of await fs.promises.readdir(sub('failed')).catch(() => [])) {
    const stat = await fs.promises.stat(sub('failed', name)).catch(() => null);
    if (stat?.isFile()) entries.push({ name, size: stat.size, mtime: stat.mtimeMs });
  }
  entries.sort((x, y) => y.mtime - x.mtime);
  let kept = 0;
  for (const entry of entries) {
    kept += entry.size;
    if (kept > FAILED_KEEP_BYTES) await fs.promises.rm(sub('failed', entry.name), { force: true });
  }
}

/**
 * The lines BigQuery named by byte offset ("row starting at position N"), or ''.
 * A whole batch can be larger than failed/ keeps, so only these are saved then.
 */
function rejectedLines(text, rowErrors) {
  const bytes = Buffer.from(text, 'utf8');
  const starts = new Set();
  for (const message of rowErrors || []) {
    const match = /row starting at position (\d+)/i.exec(String(message));
    if (match && Number(match[1]) < bytes.length) starts.add(Number(match[1]));
  }
  return [...starts].map((start) => {
    const end = bytes.indexOf(10, start);
    return `${bytes.toString('utf8', start, end === -1 ? bytes.length : end)}\n`;
  }).join('');
}

/**
 * A batch's loadable lines and their dedup keys: each must parse as a JSON
 * object with a dedup_key. A torn last line (crash mid-append) or any other broken line is
 * dropped and counted; the batch file is rewritten without it.
 */
async function sanitizeBatch(filePath) {
  const text = await fs.promises.readFile(filePath, 'utf8');
  const lines = text.split('\n').filter(Boolean);
  const good = [];
  const keys = [];
  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      if (row && typeof row === 'object' && typeof row.dedup_key === 'string') { good.push(line); keys.push(row.dedup_key); }
    } catch { /* torn */ }
  }
  const dropped = lines.length - good.length;
  if (dropped) {
    const tmp = `${filePath}.${process.pid}.clean`;
    await fs.promises.writeFile(tmp, good.length ? `${good.join('\n')}\n` : '', { mode: 0o600 });
    await fs.promises.rename(tmp, filePath);
  }
  const clean = dropped ? (good.length ? `${good.join('\n')}\n` : '') : text;
  return { text: clean, rows: good, keys, dropped };
}

/**
 * Seal open rows and load every sealed batch with `loader`:
 *   loader.load({ table, filePath, jobId, maxBadRecords }) -> { ok, badRecords? } | throws
 *
 * - Leftovers from a crash are cleaned up first, and broken lines are dropped
 *   before a load. Every batch is deleted once its load is confirmed.
 * - A thrown error with `permanent: true` means BigQuery rejected rows. The
 *   batch is retried once, letting BigQuery skip the bad rows. If even that
 *   fails, the batch is logged and recorded, moved to failed/ (capped at
 *   FAILED_KEEP_BYTES) and the queue moves on.
 * - Any other error is transient: the flush stops, backs off and retries
 *   later. `force` ignores the backoff (app start uses it).
 */
export async function flushBigQueryOutbox({ loader, force = false, maxBatchBytes = SEAL_MAX_BYTES } = {}) {
  if (!config) return { skipped: 'not-configured' };
  if (!loader || typeof loader.load !== 'function') return { skipped: 'no-loader' };
  await flushBigQueryBuffer().catch(() => {});
  await ensureDirs();
  const state = (await readBigQueryOutboxState()) || {};
  if (!force && Number(state.nextAttemptAt) > config.now()) return { skipped: 'backoff', nextAttemptAt: state.nextAttemptAt };
  try {
    return await withCrossProcessLock(sub('flush.lock'), async () => {
      await recoverLeftovers();
      await sealOpenFiles();
      await retargetFolderRows();
      const names = [];
      for (const name of (await fs.promises.readdir(sub('sealed'))).filter(entry => entry.endsWith('.ndjson')).sort()) {
        names.push(...await splitOversizedBatch(name, maxBatchBytes));
      }
      const result = { loadedBatches: 0, loadedRows: 0, failedBatches: 0, droppedLines: 0, skippedBadRows: 0, remainingBatches: names.length };
      const recordFailure = async (name, table, rowCount, error, extra = {}) => {
        const message = String(error?.message || error).slice(0, 2000);
        warn(`[bigquery] batch ${name} (${rowCount} rows of ${table}) could not be loaded: ${message}`);
        await updateBigQueryOutboxState((s) => {
          s.failedBatches = [...(s.failedBatches || []), { name, table, rows: rowCount, at: config.now(), error: message, ...extra }].slice(-200);
          s.lastError = { at: config.now(), message, permanent: true };
          return s;
        });
      };
      // The batch loaded once BigQuery skipped its unreadable rows: recorded
      // beside real failures (loadedSkippingBadRows) but never as a lasting error.
      const recordSkippedRows = async (name, table, rowCount, error, badRecords, retained, diagnostics = []) => {
        const message = String(error?.message || error).slice(0, 2000);
        const rowError = String(error?.rowErrors?.[0] || '').slice(0, 300);
        const loaded = badRecords == null ? `${rowCount} rows` : `${Math.max(0, rowCount - badRecords)} of ${rowCount} rows`;
        const skipped = badRecords == null ? 'an unknown number of' : String(badRecords);
        warn(`[bigquery] batch ${name} loaded ${loaded} of ${table} and skipped ${skipped} unreadable row(s): ${rowError || message}`);
        await updateBigQueryOutboxState((s) => {
          s.failedBatches = [...(s.failedBatches || []), { name, table, rows: rowCount, at: config.now(), error: message,
            ...(rowError ? { rowError } : {}), loadedSkippingBadRows: true, badRecords,
            ...(retained ? { partialBatchRetained: retained } : {}),
            ...(diagnostics.length ? { badRows: diagnostics } : {}) }].slice(-200);
          return s;
        });
      };
      for (const name of names) {
        const table = name.split('__')[0];
        const filePath = sub('sealed', name);
        const { text, rows, keys, dropped } = await sanitizeBatch(filePath);
        if (dropped) {
          result.droppedLines += dropped;
          warn(`[bigquery] batch ${name}: dropped ${dropped} broken line(s) (a crash mid-write)`);
          await updateBigQueryOutboxState((s) => { s.droppedBrokenLines = (Number(s.droppedBrokenLines) || 0) + dropped; return s; });
        }
        if (!rows.length) {
          await fs.promises.rm(filePath, { force: true });
          result.remainingBatches -= 1;
          continue;
        }
        const batchHash = hashHex(text, 40);
        const attempts = Number(state.batchAttempts?.[batchHash]) || 1;
        const batch = batchListeners.size ? { table, keys, bytes: rows.map(line => Buffer.byteLength(line) + 1) } : null;
        if (batch) tellBatchListeners({ phase: 'loading', ...batch });
        let outcome = null;
        let failure = null;
        // What failed/ keeps of a partly loaded batch: '' | 'batch' | 'rows'.
        let retain = '';
        let keptLines = '';
        try {
          outcome = await loader.load({ table, filePath, jobId: loadJobId(table, batchHash, attempts), rowCount: rows.length });
        } catch (error) {
          failure = error;
          if (error?.permanent) {
            // Retry once letting BigQuery skip the rows it cannot read.
            try {
              outcome = await loader.load({ table, filePath, jobId: `${loadJobId(table, batchHash, attempts)}_skipbad`, rowCount: rows.length, maxBadRecords: rows.length });
              const badRecords = Number(outcome?.badRecords);
              if (Number(outcome?.badRecords) > 0) {
                if (Buffer.byteLength(text) <= FAILED_KEEP_BYTES) retain = 'batch';
                else {
                  keptLines = rejectedLines(text, error.rowErrors);
                  // Position unknown: keep what fits of the batch rather than nothing.
                  if (!keptLines) keptLines = Buffer.from(text, 'utf8').subarray(0, FAILED_KEEP_BYTES).toString('utf8');
                  retain = 'rows';
                }
              }
              await recordSkippedRows(name, table, rows.length, error, Number.isFinite(badRecords) && outcome?.badRecords != null ? badRecords : null, retain,
                Number(outcome?.badRecords) > 0 ? rejectedDiagnostics(text, error.rowErrors) : []);
              result.skippedBadRows += Number(outcome?.badRecords) || 0;
            } catch (again) {
              if (again?.permanent) {
                await fs.promises.rename(filePath, sub('failed', name));
                await trimFailed();
                outboxSize.at = -Infinity;
                result.failedBatches += 1;
                result.remainingBatches -= 1;
                await recordFailure(name, table, rows.length, again);
                continue;
              }
              failure = again;
            }
          }
          if (!outcome) {
            const error = failure;
            if (error?.retryWithNewJobId) {
              await updateBigQueryOutboxState((s) => { s.batchAttempts = { ...(s.batchAttempts || {}), [batchHash]: attempts + 1 }; return s; });
            }
            await updateBigQueryOutboxState((s) => {
              s.failures = (Number(s.failures) || 0) + 1;
              s.nextAttemptAt = config.now() + bigQueryBackoffMs(s.failures);
              s.lastError = { at: config.now(), message: String(error?.message || error).slice(0, 2000), code: error?.code ?? null };
              return s;
            });
            result.error = String(error?.message || error);
            return result;
          }
        }
        // Loaded: remember its keys, then delete the local batch.
        if (batch) tellBatchListeners({ phase: 'loaded', ...batch });
        await fs.promises.appendFile(sub('seen', `${table}.keys`), keys.join('\n') + '\n', { mode: 0o600 });
        const known = await seenFor(table);
        for (const key of keys) known.add(key);
        seen.get(table).set = trimSet(known);
        if (retain === 'batch') {
          await fs.promises.rename(filePath, sub('failed', name));
        } else {
          if (retain === 'rows') await fs.promises.writeFile(sub('failed', `${name}.rejected`), keptLines, { mode: 0o600 });
          await fs.promises.rm(filePath, { force: true });
        }
        if (retain) await trimFailed();
        outboxSize.at = -Infinity;
        result.loadedBatches += 1;
        result.loadedRows += rows.length;
        result.remainingBatches -= 1;
        await updateBigQueryOutboxState((s) => {
          s.failures = 0;
          s.nextAttemptAt = 0;
          s.lastSuccessAt = config.now();
          s.loadedRows = (Number(s.loadedRows) || 0) + rows.length;
          s.loadedRowsByTable = { ...(s.loadedRowsByTable || {}), [table]: (Number(s.loadedRowsByTable?.[table]) || 0) + rows.length };
          if (s.batchAttempts) delete s.batchAttempts[batchHash];
          return s;
        });
      }
      await compactSeenFiles();
      return result;
    }, FLUSH_LOCK);
  } catch (error) {
    if (error?.code === 'CROSS_PROCESS_LOCK_TIMEOUT') return { skipped: 'another-flush-running' };
    throw error;
  }
}

async function compactSeenFiles() {
  const names = await fs.promises.readdir(sub('seen')).catch(() => []);
  for (const name of names) {
    const file = sub('seen', name);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat || stat.size < SEEN_KEEP * 2 * 33) continue;
    const lines = (await fs.promises.readFile(file, 'utf8')).split('\n').filter(Boolean);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, lines.slice(-SEEN_KEEP).join('\n') + '\n', { mode: 0o600 });
    await fs.promises.rename(tmp, file);
  }
}

async function countLines(file) {
  let total = 0;
  try {
    for await (const chunk of fs.createReadStream(file)) {
      for (let i = 0; i < chunk.length; i += 1) if (chunk[i] === 0x0a) total += 1;
    }
  } catch { /* gone meanwhile */ }
  return total;
}

/** File names in the outbox failed/ folder: [] when the folder is missing, null when unknown (not configured or unreadable). */
export async function listBigQueryOutboxFailedFiles() {
  if (!config) return null;
  try {
    return await fs.promises.readdir(sub('failed'));
  } catch (error) {
    return error?.code === 'ENOENT' ? [] : null;
  }
}

/** Rows waiting locally (open + sealed + failed), for diagnostics and tests. */
export async function countBigQueryOutboxRows() {
  if (!config) return { open: 0, sealed: 0, failed: 0, buffered: bufferRows };
  const count = async (dir) => {
    let total = 0;
    for (const name of await fs.promises.readdir(sub(dir)).catch(() => [])) {
      if (name.endsWith('.ndjson')) total += await countLines(sub(dir, name));
    }
    return total;
  };
  return { open: await count('open'), sealed: await count('sealed'), failed: await count('failed'), buffered: bufferRows };
}
