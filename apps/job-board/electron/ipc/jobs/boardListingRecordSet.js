/**
 * A Board's listing state as a hot record set (docs/bigquery-storage-design.md,
 * "Store 4: Board listing state"). Between app sessions it lives only in
 * BigQuery (table `hot_board_records`, store 'board-listings', one scope per Board);
 * while the Job Board app has the Board open, the runtime keeps using its
 * `.jsonl` file beside the canvas exactly as before (boardListingStore.js).
 *
 * Codec. A file (an append log, or a compacted one) is folded and mapped to
 * the records of its compacted form (compactedBoardListingRecords):
 *   run     id `streamId\nrunId`   {t, streamId, runId, run}
 *   row     id = the listing key   the row's line with `job` replaced by `jobSha`
 *   status  id = the stream id     {t, streamId, status}
 *   pos     id = the stream id     {t, streamId, position}
 *   job     id = sha256(job text)  the job object's own JSON text, stored once
 *           however many rows (and re-judges) share it
 * run/status/pos texts carry no `at`: the fold keeps none for them, and a
 * compaction stamps them with its own time, so an `at` would re-send each of
 * them at every quit. A row keeps its own `at`, which the fold keeps.
 * encode() writes the compacted file (runs, rows, statuses, positions, each
 * in seq order = the fold's Map order); run/status/pos lines are stamped with
 * the rebuild time, which nothing reads. Order groups: each of run, row,
 * status and pos keeps its own order; a job body's place means nothing.
 *
 * Open. A Board is opened on its first use in a session: the first intake
 * call for it (the Board node asks for its state as soon as it mounts, so the
 * Boards in the open canvas, and only those, are fetched as the window opens).
 * Released at quit by releaseBigQueryFolders (last in the quit order), and when
 * the Board is removed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isBigQueryOutboxConfigured, bigQueryOutboxDir } from '../../../../../shared/electron/bigquery/bigQueryOutbox.js';
import { bigQueryMirrorDisabledByEnv } from '../../../../../shared/electron/bigquery/bigQueryMirror.js';
import { BIGQUERY_STORES } from '../../../../../shared/electron/bigquery/bigQueryStoreHooks.js';
import { timeBigQuery } from '../../../../../shared/electron/bigquery/bigQueryTimings.js';
import {
  bigQueryRecordSetNeedsOpen,
  checkpointBigQueryRecordSet,
  forgetBigQueryRecordSet,
  HOT_BOARD_RECORDS_TABLE,
  isBigQueryRecordSetOpen,
  openBigQueryRecordSet,
  readBigQueryRecordSetConfirmed,
  releaseBigQueryRecordSet,
} from '../../../../../shared/electron/bigquery/bigQueryRecordSet.js';
import { defaultSharedAppDataRoot } from '../../../../../shared/electron/ipc/sharedAppData.js';
import { compactedBoardListingRecords, emptyBoardListingState, foldBoardListingText, loadBoardListingState, withBoardListingStoreFile } from './boardListingStore.js';

export const BOARD_JOB_RECORD_TYPE = 'job';
const ORDERED_TYPES = new Set(['run', 'row', 'status', 'pos']);
const LINE_ORDER = ['run', 'row', 'status', 'pos'];
// Released after verdicts (0), seen history (1), the other folders (2) and streams (3).
export const BOARD_RELEASE_RANK = 4;

const jobShaOf = text => crypto.createHash('sha256').update(text).digest('hex');

/** The id of a row's job record in BigQuery: the sha256 of the job's JSON text, as the codec stores it. */
export function boardJobSha(job) {
  return jobShaOf(JSON.stringify(job));
}

/** The record of a compacted line (row: `job` replaced in place by `jobSha`). */
function lineRecords(line) {
  if (line.t === 'run') return [{ type: 'run', id: `${line.streamId}\n${line.runId}`, text: JSON.stringify({ t: 'run', streamId: line.streamId, runId: line.runId, run: line.run }) }];
  if (line.t === 'status') return [{ type: 'status', id: line.streamId, text: JSON.stringify({ t: 'status', streamId: line.streamId, status: line.status }) }];
  if (line.t === 'pos') return [{ type: 'pos', id: line.streamId, text: JSON.stringify({ t: 'pos', streamId: line.streamId, position: line.position }) }];
  if (line.t !== 'row') return [];
  const out = [];
  const row = {};
  for (const [key, value] of Object.entries(line)) {
    if (key === 'job') {
      const text = JSON.stringify(value);
      const sha = jobShaOf(text);
      out.push({ type: BOARD_JOB_RECORD_TYPE, id: sha, text });
      row.jobSha = sha;
    } else row[key] = value;
  }
  out.push({ type: 'row', id: line.key, text: JSON.stringify(row) });
  return out;
}

/** Records of a folded Board state, in file order (each job body just before its first row). */
export function boardListingStateRecords(state) {
  const records = [];
  const jobs = new Set();
  for (const line of compactedBoardListingRecords(state, 0)) {
    for (const record of lineRecords(line)) {
      if (record.type === BOARD_JOB_RECORD_TYPE) {
        if (jobs.has(record.id)) continue;
        jobs.add(record.id);
      }
      records.push(record);
    }
  }
  return records;
}

function decode(text) {
  return boardListingStateRecords(foldBoardListingText(text));
}

const DECODE_YIELD_LINES = 200;
const turn = () => new Promise(resolve => setImmediate(resolve));

/**
 * The file's records without reading it as one text (null when there is no
 * file). The Board's folded record is the one the runtime already holds while
 * the file is unchanged, so a push during the session reads nothing from disk;
 * each job body is turned to text and hashed in short steps between which the
 * app answers. Called inside withBoardListingStoreFile, so no write lands meanwhile.
 */
async function decodeFile(file) {
  if (!fs.existsSync(file)) return null;
  const state = await loadBoardListingState(file);
  const records = [];
  const jobs = new Set();
  let lines = 0;
  for (const line of compactedBoardListingRecords(state, 0)) {
    if (++lines % DECODE_YIELD_LINES === 0) await turn();
    for (const record of lineRecords(line)) {
      if (record.type === BOARD_JOB_RECORD_TYPE) {
        if (jobs.has(record.id)) continue;
        jobs.add(record.id);
      }
      records.push(record);
    }
  }
  return records;
}

function encode(records, { now = Date.now() } = {}) {
  const jobs = new Map();
  for (const record of records) if (record.type === BOARD_JOB_RECORD_TYPE) jobs.set(record.id, record.text);
  const byType = new Map(LINE_ORDER.map(type => [type, []]));
  for (const record of records) {
    const lines = byType.get(record.type);
    if (!lines) continue;
    const line = JSON.parse(record.text);
    if (record.type !== 'row') { lines.push(JSON.stringify({ ...line, at: now })); continue; }
    // `job` goes back where `jobSha` stood, so the line is the compacted line.
    const parts = [];
    for (const [key, value] of Object.entries(line)) {
      if (key !== 'jobSha') { parts.push(`${JSON.stringify(key)}:${JSON.stringify(value)}`); continue; }
      const job = jobs.get(value);
      if (typeof job === 'string') parts.push(`"job":${job}`);
    }
    lines.push(`{${parts.join(',')}}`);
  }
  const all = LINE_ORDER.flatMap(type => byType.get(type));
  return all.length ? `${all.join('\n')}\n` : null;
}

/** G0.2: the stray file's records appended after the rebuilt fold; the newest record per key wins. */
function merge(base, stray) {
  const state = emptyBoardListingState();
  foldBoardListingText(encode(base) || '', state);
  foldBoardListingText(encode(stray) || '', state);
  return boardListingStateRecords(state);
}

const orderGroup = type => (ORDERED_TYPES.has(type) ? type : null);

export const boardListingCodec = Object.freeze({ decode, decodeFile, encode, merge, orderGroup });

/** A Board's record-set spec (its store file names the canvas and the Board by hash, so the scope is unique). */
export function boardListingRecordSetSpec(storePath) {
  return {
    store: BIGQUERY_STORES.boardListings,
    scope: path.basename(storePath),
    table: HOT_BOARD_RECORDS_TABLE,
    file: storePath,
    shared: false,
    // The file stays on disk after the quit; the next open checks it against
    // BigQuery instead of downloading the whole Board again.
    keepLocal: true,
    rank: BOARD_RELEASE_RANK,
    withFile: work => withBoardListingStoreFile(storePath, work),
    codec: boardListingCodec,
  };
}

// storePath -> the open (a promise); kept after the release, so a Board
// released at quit (or removed) is not opened again in this process.
const opens = new Map();

/** True when this process opens the Board stores in BigQuery (the Job Board app, BigQuery on). */
function opensInBigQuery() {
  return isBigQueryOutboxConfigured() && !bigQueryMirrorDisabledByEnv();
}

function realOutboxDir() {
  const configured = bigQueryOutboxDir();
  if (configured) return configured;
  const root = defaultSharedAppDataRoot();
  return root ? path.join(root, 'bigquery-outbox') : null;
}

/**
 * Make sure this Board's file is on disk before the runtime reads or writes it.
 * In the Job Board app with BigQuery on, the first call opens the Board's
 * record set (rebuilds it from BigQuery, or takes the file left on disk by a
 * crash or a missed push); later calls wait for that open. A failed open
 * throws (the handler fails and the Board tries again on its next call); it
 * never runs on an empty stand-in.
 * Without BigQuery (INFINITE_CANVAS_BIGQUERY=0, the dev runtime, the smoke
 * test) the file is used locally as before, unless a state file shows the
 * Board lives in BigQuery: then this refuses (G0.1), so no fresh file is
 * started in place of the real one.
 * `client`, `guardOutboxDir` and `app` are for tests.
 */
export async function ensureBoardListingStore(storePath, { client = null, guardOutboxDir = undefined, app = 'job-board', pid = undefined, isAlive = undefined } = {}) {
  if (typeof storePath !== 'string' || !storePath) return { source: 'none' };
  const spec = boardListingRecordSetSpec(storePath);
  if (!opensInBigQuery()) {
    const outboxDir = guardOutboxDir === undefined ? realOutboxDir() : guardOutboxDir;
    if (outboxDir && bigQueryRecordSetNeedsOpen(spec, { outboxDir })) {
      throw new Error('This Board\'s listings live in BigQuery, and this run of the app does not open them; nothing was read or saved.');
    }
    return { source: 'local' };
  }
  const known = opens.get(storePath);
  if (known) {
    const result = await known;
    if (!isBigQueryRecordSetOpen(spec)) throw new Error('This Board\'s listings were already saved to BigQuery for this session (the app is quitting, or the Board was removed).');
    return result;
  }
  const open = (async () => {
    const bigQuery = client || (await import('../../../../../shared/electron/bigquery/bigQueryClient.js')).getBigQueryClient();
    // Timed for the bug report: intake and member-box counts wait for this open.
    return timeBigQuery({ kind: 'record-set-open', store: `${spec.store}/${spec.scope}` },
      () => openBigQueryRecordSet(spec, { client: bigQuery, app, ...(pid ? { pid } : {}), ...(isAlive ? { isAlive } : {}) }));
  })();
  opens.set(storePath, open);
  try {
    return await open;
  } catch (error) {
    if (opens.get(storePath) === open) opens.delete(storePath);
    throw error;
  }
}

/**
 * The Board was removed and its file deleted: tombstone every record in
 * BigQuery (nothing there is removed) and record the scope as removed. A no-op
 * when this process does not hold the Board in BigQuery.
 */
export async function releaseRemovedBoardListingStore(storePath, { client = null, log = () => {}, pid = undefined, isAlive = undefined } = {}) {
  if (typeof storePath !== 'string' || !storePath) return null;
  const spec = boardListingRecordSetSpec(storePath);
  if (!isBigQueryRecordSetOpen(spec)) return null;
  if (!opens.has(storePath)) opens.set(storePath, Promise.resolve({ source: 'removed' }));
  try {
    const bigQuery = client || (await import('../../../../../shared/electron/bigquery/bigQueryClient.js')).getBigQueryClient();
    return await releaseBigQueryRecordSet(spec, { client: bigQuery, removed: true, log, ...(pid ? { pid } : {}), ...(isAlive ? { isAlive } : {}) });
  } finally {
    forgetBigQueryRecordSet(spec);
  }
}

/** True when this process holds the Board's record in BigQuery (it can be pushed during the session). */
export function isBoardListingStoreInBigQuery(storePath) {
  return typeof storePath === 'string' && !!storePath && isBigQueryRecordSetOpen(boardListingRecordSetSpec(storePath));
}

/**
 * The job records of this Board that BigQuery is confirmed to hold
 * (hot_board_records, from the record set's own push, read from its state
 * file; no query): Map jobSha → the push time of the confirmed row (its
 * recorded_at, so a restore reads only that day). Rows still in the outbox do
 * not count. Empty when the Board was never pushed.
 */
export async function boardListingConfirmedJobs(storePath, { outboxDir = undefined } = {}) {
  const out = new Map();
  if (typeof storePath !== 'string' || !storePath) return out;
  const confirmed = await readBigQueryRecordSetConfirmed(boardListingRecordSetSpec(storePath), outboxDir === undefined ? {} : { outboxDir });
  const prefix = `${BOARD_JOB_RECORD_TYPE}\n`;
  for (const [id, entry] of confirmed) if (id.startsWith(prefix)) out.set(id.slice(prefix.length), entry.at);
  return out;
}

/**
 * Push the Board's changes to hot_board_records now, keeping it open (the
 * quit's release does the same at the end). Rows pushed and confirmed here can
 * be kept as stubs locally in this same session (boardBodyTrim.js).
 */
export async function checkpointBoardListingStore(storePath, { client = null, log = () => {}, pid = undefined, isAlive = undefined } = {}) {
  if (!isBoardListingStoreInBigQuery(storePath)) return { outcome: 'not-open', pushed: 0 };
  const spec = boardListingRecordSetSpec(storePath);
  const bigQuery = client || (await import('../../../../../shared/electron/bigquery/bigQueryClient.js')).getBigQueryClient();
  return timeBigQuery({ kind: 'record-set-checkpoint', store: `${spec.store}/${spec.scope}` },
    () => checkpointBigQueryRecordSet(spec, { client: bigQuery, log, ...(pid ? { pid } : {}), ...(isAlive ? { isAlive } : {}) }));
}

/** Tests: forget which Boards this process opened. */
export function __resetBoardListingRecordSetsForTests() {
  for (const storePath of opens.keys()) forgetBigQueryRecordSet(boardListingRecordSetSpec(storePath));
  opens.clear();
}
