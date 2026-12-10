/**
 * Mirror hooks: one call per local write site turns what was just written into
 * rows for the permanent BigQuery copy (docs/bigquery-storage-design.md).
 *
 * Every hook is synchronous-cheap, never throws and never waits on the
 * network. With the mirror not started (tests, the canvas app, the switch
 * INFINITE_CANVAS_BIGQUERY=0) every hook is a no-op.
 */
import { recordBigQueryFlush } from './bigQueryOutboxReport.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  buildBigQueryRow,
  configureBigQueryOutbox,
  enqueueBigQueryRows,
  flushBigQueryBuffer,
  flushBigQueryOutbox,
  isBigQueryOutboxConfigured,
  readBigQueryOutboxState,
  setBigQueryOutboxLogger,
} from './bigQueryOutbox.js';

export const FILE_CHUNK_CHARS = 4 * 1024 * 1024;
const DEFAULT_FLUSH_INTERVAL_MS = 10 * 60 * 1000;
// At app start, whatever a crash or an earlier failure left in the outbox is
// retried soon, ignoring any backoff the earlier session recorded.
const FIRST_FLUSH_DELAY_MS = 5 * 1000;

let flushTimer = null;
let firstFlushTimer = null;
let activeLoader = null;
let warn = () => {};

function safely(fn) {
  if (!isBigQueryOutboxConfigured()) return 0;
  try { return fn(); } catch (error) { try { warn(`[bigquery] mirror skipped a record: ${error?.message || error}`); } catch { /* never throw */ } return 0; }
}

/**
 * True while the mirror runs in this process. Stores that live only in
 * BigQuery (docs/bigquery-storage-design.md, "BigQuery-only stores") write no
 * local file while it is true.
 */
export function isBigQueryMirrorActive() {
  return isBigQueryOutboxConfigured();
}

export function bigQueryMirrorDisabledByEnv(env = process.env) {
  return env.INFINITE_CANVAS_BIGQUERY === '0';
}

/**
 * Start the mirror in an app's main process: configure the shared outbox and
 * flush it periodically. `loader` defaults to the real BigQuery client.
 */
export async function startBigQueryMirror({ root, app, loader = null, intervalMs = DEFAULT_FLUSH_INTERVAL_MS, firstFlushDelayMs = FIRST_FLUSH_DELAY_MS, logger = null } = {}) {
  if (bigQueryMirrorDisabledByEnv()) return false;
  if (logger?.warn) warn = message => logger.warn(message);
  if (!configureBigQueryOutbox({ root, app })) return false;
  setBigQueryOutboxLogger(logger);
  if (!loader) {
    const { getBigQueryClient } = await import('./bigQueryClient.js');
    loader = getBigQueryClient();
  }
  activeLoader = loader;
  // A second start replaces the first one's timers instead of running both.
  if (flushTimer) clearInterval(flushTimer);
  if (firstFlushTimer) clearTimeout(firstFlushTimer);
  const tick = async ({ force = false } = {}) => {
    const startedAt = Date.now();
    try {
      const result = await flushBigQueryOutbox({ loader: activeLoader, force });
      recordBigQueryFlush({ ms: Date.now() - startedAt, result, force });
      if (result?.error) warn(`[bigquery] flush will retry: ${result.error}`);
    } catch (error) {
      recordBigQueryFlush({ ms: Date.now() - startedAt, error, force });
      warn(`[bigquery] flush failed: ${error?.message || error}`);
    }
  };
  firstFlushTimer = setTimeout(() => { firstFlushTimer = null; void tick({ force: true }); }, firstFlushDelayMs);
  firstFlushTimer.unref?.();
  flushTimer = setInterval(tick, intervalMs);
  flushTimer.unref?.();
  return true;
}

/** At quit: write buffered rows to the outbox on disk; the next start loads them. */
export async function stopBigQueryMirror() {
  if (flushTimer) clearInterval(flushTimer);
  if (firstFlushTimer) clearTimeout(firstFlushTimer);
  flushTimer = null;
  firstFlushTimer = null;
  if (!isBigQueryOutboxConfigured()) return;
  try { await flushBigQueryBuffer(); } catch (error) { warn(`[bigquery] could not save queued rows at quit: ${error?.message || error}`); }
}

export async function bigQueryMirrorStatus() {
  return readBigQueryOutboxState();
}

const text = value => (value === undefined || value === null ? null : String(value));
const int = value => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Math.trunc(Number(value)) : null);

// ---------------------------------------------------------------- job streams

/** Rows for job-stream records (listing / update / status / member-outcomes / withdraw). */
export function listingStreamRows(streamId, records, { app } = {}) {
  const rows = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== 'object') continue;
    const { at, ...rest } = record;
    // A listing re-emitted with the same content in the same run is one row;
    // a status line is its own event, so its time is part of it. So is a
    // withdraw: the same listing can be withdrawn, sent back and withdrawn again.
    const identity = record.type === 'status' || record.type === 'withdraw' ? { streamId, ...record } : { streamId, ...rest };
    const job = record.job && typeof record.job === 'object' ? record.job : {};
    rows.push(buildBigQueryRow('listing_events', {
      identity,
      recordedAt: at,
      app,
      columns: {
        stream_id: text(streamId),
        run_id: text(record.runId),
        event_type: text(record.type),
        source_id: text(record.sourceId),
        listing_key: text(record.key),
        query: text(record.query),
        query_index: int(record.queryIndex),
        page: int(record.page),
        title: text(job.title),
        company: text(job.company),
        location: text(job.location),
        url: text(job.url),
        payload: record,
      },
    }));
  }
  return rows;
}

/** Hook: jobListingStream.appendJobListingStreamRecords after the append is durable. */
export function mirrorListingStreamRecords(streamId, records) {
  return safely(() => enqueueBigQueryRows('listing_events', listingStreamRows(streamId, records)));
}

// ---------------------------------------------------------------- jobs history CSV

/** RFC 4180 CSV -> array of string arrays. */
export function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = String(content || '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function jobsHistoryRows(historyFile, csvContent, { app } = {}) {
  const [header, ...body] = parseCsv(csvContent);
  if (!header) return [];
  const rows = [];
  for (const cells of body) {
    const record = Object.fromEntries(header.map((name, index) => [name, cells[index] ?? '']));
    const seenDate = ISO_DAY.test(record.seen_date) ? record.seen_date : null;
    rows.push(buildBigQueryRow('jobs_history', {
      identity: { historyFile, record },
      recordedAt: seenDate ? `${seenDate}T00:00:00Z` : undefined,
      app,
      columns: {
        history_file: historyFile,
        seen_date: seenDate,
        source: text(record.source),
        company: text(record.company),
        title: text(record.title),
        location: text(record.location),
        url: text(record.url),
        payload: record,
      },
    }));
  }
  return rows;
}

/**
 * Hook: jobsHistory after the CSV is rewritten. The whole file is offered;
 * rows this process already queued are dropped, so only new rows travel.
 */
export function mirrorJobsHistoryCsv(filePath, csvContent) {
  return safely(() => enqueueBigQueryRows('jobs_history', jobsHistoryRows(path.basename(String(filePath || '')), csvContent)));
}

// ---------------------------------------------------------------- structured records

/**
 * Rows for one store's records. Each entry: { id, payload, recordedAt?, type?,
 * identity? }. `identity` defaults to { id, payload }, so a record is a new row
 * only when its content changes; pass a narrower identity to ignore fields
 * that change on every touch (e.g. a last-used time).
 */
export function storeRecordRows(store, entries, { sourcePath = null, app } = {}) {
  const rows = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || entry.payload === undefined) continue;
    rows.push(buildBigQueryRow('records', {
      identity: { store, id: entry.id ?? null, value: entry.identity ?? entry.payload },
      recordedAt: entry.recordedAt,
      app,
      columns: {
        store,
        record_type: text(entry.type),
        record_id: text(entry.id),
        source_path: text(sourcePath),
        payload: entry.payload,
      },
    }));
  }
  return rows;
}

/** Hook: a store that writes records (append or rewrite-whole). */
export function mirrorStoreRecords(store, entries, options = {}) {
  return safely(() => enqueueBigQueryRows('records', storeRecordRows(store, entries, options)));
}

// ---------------------------------------------------------------- whole files

function looksBinary(buffer) {
  const sample = buffer.subarray(0, 8000);
  for (const byte of sample) if (byte === 0) return true;
  return false;
}

/** Rows for one file's content (split into ordered chunks when large). */
export function fileRows(store, relPath, buffer, { modifiedAt = null, app, chunkChars = FILE_CHUNK_CHARS, identityExtra = null } = {}) {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer ?? ''), 'utf8');
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  const binary = looksBinary(data);
  const body = binary ? data.toString('base64') : data.toString('utf8');
  const chunkCount = Math.max(1, Math.ceil(body.length / chunkChars));
  const rows = [];
  for (let index = 0; index < chunkCount; index += 1) {
    rows.push(buildBigQueryRow('files', {
      identity: { store, relPath, sha, index, ...(identityExtra || {}) },
      recordedAt: modifiedAt,
      app,
      columns: {
        store,
        rel_path: relPath,
        content_sha256: sha,
        size_bytes: data.length,
        modified_at: modifiedAt ? new Date(modifiedAt).toISOString() : null,
        encoding: binary ? 'base64' : 'utf8',
        chunk_index: index,
        chunk_count: chunkCount,
        content: body.slice(index * chunkChars, (index + 1) * chunkChars),
      },
    }));
  }
  return rows;
}

/**
 * Hook: a file-shaped store wrote `absPath`. `relPath` names it inside its
 * store (default: its basename). The file is read in the background unless
 * `content` is given.
 */
export function mirrorFile(store, absPath, { relPath = null, content = undefined, modifiedAt = undefined } = {}) {
  if (!isBigQueryOutboxConfigured()) return;
  const name = relPath || path.basename(String(absPath || ''));
  const run = async () => {
    const data = content !== undefined ? content : await fs.promises.readFile(absPath);
    const mtime = modifiedAt !== undefined ? modifiedAt : (await fs.promises.stat(absPath).catch(() => null))?.mtimeMs ?? null;
    safely(() => enqueueBigQueryRows('files', fileRows(store, name, data, { modifiedAt: mtime })));
  };
  void run().catch(error => { try { warn(`[bigquery] could not mirror ${store}/${name}: ${error?.message || error}`); } catch { /* never throw */ } });
}
