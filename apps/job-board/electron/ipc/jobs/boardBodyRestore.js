/**
 * BigQuery side of Board body trimming (boardBodyTrim.js;
 * docs/bigquery-storage-design.md, "Board size and start latency", section 2):
 * the presence checks a trim pass runs, and the batched fetch that brings
 * trimmed text back when a row must be judged again or read in full.
 *
 * Every query reads the base table with
 * QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1,
 * never a *_dedup view. A filter sits before the QUALIFY only when every row
 * of one dedup_key has the same value for it (archive: the record's own
 * columns, hashed into its recordId; folder_files: store, rel_path).
 *
 * Restored text is held in memory for the call only, never written to a file
 * unless the row it belongs to is then shown.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { boardJobBodyOf, boardJobBodyTrimmed, boardListingMark, boardRestoredJob, boardRestoredStubRowDetail, boardSameBody, boardStubFetchedMark, boardJobNestedTrimmed } from './boardListingStore.js';
import { BOARD_ARCHIVE_TEXT_KINDS, BOARD_BODY_TRIM_TIMEOUT_MS, boardArchiveBody, boardArchiveContentHash, withBoardTimeout } from './boardBodyTrim.js';
import { FOLDER_FILES_TABLE } from '../../../../../shared/electron/bigquery/bigQueryTables.js';
import { HOT_BOARD_RECORDS_TABLE } from '../../../../../shared/electron/bigquery/bigQueryRecordSet.js';
import { BIGQUERY_STORES } from '../../../../../shared/electron/bigquery/bigQueryStoreHooks.js';
import { BOARD_JOB_RECORD_TYPE, boardListingConfirmedJobs } from './boardListingRecordSet.js';
import { boardMemberStubRestoredJob } from './boardIntake.js';
import { LISTING_ARCHIVE_TABLE } from '../../../../../shared/electron/bigquery/listingArchiveStore.js';
import { folderVersionHeld, lazyFolderView, readBigQueryLazyFiles } from '../../../../../shared/electron/bigquery/bigQueryFolderStore.js';
import { locateJobListingStreamRecords } from '../../../../../shared/electron/ipc/jobListingStream.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Bytes a body query may bill at most (the presence checks read no text; a restore bills whole stream days). */
const BODY_MAX_BYTES_BILLED = 1024 ** 3;
const iso = ms => new Date(Math.max(0, Number(ms) || 0)).toISOString();
const isoDay = ms => iso(ms).slice(0, 10);
const ARCHIVE_TEXT_TYPES = Object.freeze({ days: ['DATE'], platforms: ['STRING'], keys: ['STRING'], ids: ['STRING'] });

/** A query BigQuery refused because its bound passed maximumBytesBilled (nothing was billed). */
const isBytesLimitError = error => [error?.reason, error?.errors?.[0]?.reason, error?.response?.data?.error?.errors?.[0]?.reason].includes('bytesBilledLimitExceeded')
  || /bytesBilledLimitExceeded|exceeded limit for bytes billed/iu.test(String(error?.message || ''));

/**
 * Archive records' text, in one query over the days that hold them. Should
 * those days together pass the bytes limit, the days are halved and each half
 * asked alone (a refused query bills nothing), so a long span still comes back.
 * `wanted`: [{ recordId, platform, listingKey, days }]. Resolves to Map recordId → row.
 */
async function archiveTexts(client, wanted, { timeoutMs }) {
  const out = new Map();
  if (wanted.length === 0) return out;
  const run = async (days) => {
    const inDays = new Set(days);
    const part = wanted.filter(item => item.days.some(day => inDays.has(day)));
    if (part.length === 0) return;
    try {
      const { rows } = await client.query({
        query: BOARD_ARCHIVE_RESTORE_SQL(client.tableRef(LISTING_ARCHIVE_TABLE)),
        params: {
          days, platforms: [...new Set(part.map(item => item.platform))], keys: [...new Set(part.map(item => item.listingKey))], ids: [...new Set(part.map(item => item.recordId))],
        },
        types: ARCHIVE_TEXT_TYPES,
        maximumBytesBilled: BODY_MAX_BYTES_BILLED,
        jobTimeoutMs: timeoutMs,
      });
      for (const row of rows || []) if (typeof row.text === 'string') out.set(row.dedup_key, row);
    } catch (error) {
      if (!isBytesLimitError(error) || days.length < 2) throw error;
      const half = Math.ceil(days.length / 2);
      await Promise.all([run(days.slice(0, half)), run(days.slice(half))]);
    }
  };
  await client.ensureTables?.();
  await run([...new Set(wanted.flatMap(item => item.days))].sort());
  return out;
}

/** The days an archive row's record can sit in: its scrapedAt's day, or (none pinned) every day the trim could have confirmed. */
function archiveRowDays(from, trimmedAt) {
  const at = Date.parse(from?.scrapedAt);
  if (Number.isFinite(at)) return [isoDay(at)];
  const end = Number(trimmedAt) || Date.now();
  const days = [];
  for (let day = end - ARCHIVE_FALLBACK_DAYS * DAY_MS; day <= end + DAY_MS; day += DAY_MS) days.push(isoDay(day));
  return days;
}
/** A row's judgement is at most 46 days after its record (boardBodyTrim.js BOARD_ARCHIVE_LOOKBACK_MS), and its row older than the trim. */
const ARCHIVE_FALLBACK_DAYS = 47;

// clustered platform, listing_key; the `record` column is not read.
export const BOARD_ARCHIVE_PRESENCE_SQL = table => `-- listing_archive:body-presence
SELECT dedup_key, listing_key, content_hash, recorded_at
FROM ${table}
WHERE recorded_at >= TIMESTAMP(@since)
  AND platform IN UNNEST(@platforms)
  AND listing_key IN UNNEST(@keys)
  AND content_hash IN UNNEST(@hashes)
  AND record_kind IN UNNEST(@kinds)
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`;

// The pinned records' text only. recorded_at is the record's scrapedAt, so the
// days listed are exactly the partitions read (an array of DATEs prunes; a
// lo..hi range across a batch's whole span would not be bounded).
export const BOARD_ARCHIVE_RESTORE_SQL = table => `-- listing_archive:body-restore
SELECT dedup_key, listing_key, content_hash, JSON_VALUE(record, '$.text') AS text
FROM ${table}
WHERE DATE(recorded_at) IN UNNEST(@days)
  AND platform IN UNNEST(@platforms)
  AND listing_key IN UNNEST(@keys)
  AND dedup_key IN UNNEST(@ids)
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`;

// A stub's whole job (owner decision T2): its job record by id (the sha256 of
// its text) on the day it was pushed. Clustered store, scope, record_type,
// record_id; the day list prunes to the pushes' partitions. Every column
// filtered before the QUALIFY is part of the row's identity (and so of its
// dedup_key): a tombstone is its own row with its own rev.
export const BOARD_JOB_RESTORE_SQL = table => `-- hot_board_records:job-restore
SELECT record_id, text
FROM ${table}
WHERE DATE(recorded_at) IN UNNEST(@days)
  AND store = @store
  AND scope = @scope
  AND record_type = '${BOARD_JOB_RECORD_TYPE}'
  AND record_id IN UNNEST(@ids)
  AND deleted IS NOT TRUE
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`;
const BOARD_JOB_TYPES = Object.freeze({ days: ['DATE'], ids: ['STRING'] });

/**
 * Stubbed jobs' text from hot_board_records, one query per Board over the
 * days their pushes sit in (halved like the archive's when the days pass the
 * bytes limit). `wanted`: [{ jobSha, day }]. Resolves to Map jobSha → text,
 * only for a text whose sha256 is its id.
 */
async function boardJobTexts(client, { store, scope }, wanted, { timeoutMs }) {
  const out = new Map();
  if (wanted.length === 0) return out;
  const run = async (days) => {
    const inDays = new Set(days);
    const ids = [...new Set(wanted.filter(item => inDays.has(item.day)).map(item => item.jobSha))];
    if (ids.length === 0) return;
    try {
      const { rows } = await client.query({
        query: BOARD_JOB_RESTORE_SQL(client.tableRef(HOT_BOARD_RECORDS_TABLE)),
        params: { days, store, scope, ids },
        types: BOARD_JOB_TYPES,
        maximumBytesBilled: BODY_MAX_BYTES_BILLED,
        jobTimeoutMs: timeoutMs,
      });
      for (const row of rows || []) {
        if (typeof row.text !== 'string' || typeof row.record_id !== 'string') continue;
        if (crypto.createHash('sha256').update(row.text).digest('hex') === row.record_id) out.set(row.record_id, row.text);
      }
    } catch (error) {
      if (!isBytesLimitError(error) || days.length < 2) throw error;
      const half = Math.ceil(days.length / 2);
      await Promise.all([run(days.slice(0, half)), run(days.slice(half))]);
    }
  };
  await client.ensureTables?.();
  await run([...new Set(wanted.map(item => item.day))].sort());
  return out;
}

// clustered store, rel_path; the `content` column is not read. The columns are
// those of the folder store's version read, so folderVersionHeld can follow a chain.
export const BOARD_STREAM_PRESENCE_SQL = table => `-- folder_files:body-presence
SELECT rel_path, chunk_index, chunk_count, encoding, content_sha256, size_bytes, base_sha256, segment_offset, ingested_at, recorded_at
FROM ${table}
WHERE recorded_at >= TIMESTAMP(@since)
  AND store = @store
  AND rel_path IN UNNEST(@paths)
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`;

/** The recurring queries, for dry runs (scripts/bigquery-dry-run-check.mjs). */
export function boardBodyQueries(client, { store = 'folder:infinite-canvas-shared/job-streams', since = Date.now() - 46 * DAY_MS } = {}) {
  return {
    archivePresence: {
      query: BOARD_ARCHIVE_PRESENCE_SQL(client.tableRef(LISTING_ARCHIVE_TABLE)),
      params: { since: iso(since), platforms: ['indeed'], keys: ['indeed:x'], hashes: ['x'], kinds: [...BOARD_ARCHIVE_TEXT_KINDS] },
      types: { since: 'STRING', platforms: ['STRING'], keys: ['STRING'], hashes: ['STRING'], kinds: ['STRING'] },
    },
    archiveRestore: {
      query: BOARD_ARCHIVE_RESTORE_SQL(client.tableRef(LISTING_ARCHIVE_TABLE)),
      params: { days: [isoDay(Date.now())], platforms: ['indeed'], keys: ['indeed:x'], ids: ['x'] },
      types: ARCHIVE_TEXT_TYPES,
    },
    streamPresence: {
      query: BOARD_STREAM_PRESENCE_SQL(client.tableRef(FOLDER_FILES_TABLE)),
      params: { since: iso(since), store, paths: ['x/2026-11-27.jsonl'] },
      types: { since: 'STRING', paths: ['STRING'] },
    },
    boardJobRestore: {
      query: BOARD_JOB_RESTORE_SQL(client.tableRef(HOT_BOARD_RECORDS_TABLE)),
      params: { days: [isoDay(Date.now())], store: BIGQUERY_STORES.boardListings, scope: 'job-board.board-listings.x.jsonl', ids: ['x'] },
      types: BOARD_JOB_TYPES,
    },
  };
}

const PRUNABLE_TABLES = [LISTING_ARCHIVE_TABLE, FOLDER_FILES_TABLE, HOT_BOARD_RECORDS_TABLE];

/**
 * The BigQuery sources of a trim pass and the restore, for one process.
 *   client      a BigQuery client (bigQueryClient.js), with tableMetadata()
 *   streamRoot  the job streams' folder (jobListingStreamRoot())
 *   streamSpec  the lazy job-streams folder spec, or null when the streams are plain local files
 * `ready()` checks once per process that neither source table has a partition
 * expiration (the app never deletes rows, so a confirmed text stays); a failed
 * check is tried again at the next pass.
 */
export function createBoardBodySources({ client, streamRoot = null, streamSpec = null } = {}) {
  let expirationChecked = false;
  const ready = async () => {
    if (expirationChecked) return true;
    if (typeof client?.tableMetadata !== 'function') return false;
    for (const table of PRUNABLE_TABLES) {
      const metadata = await client.tableMetadata(table);
      if (metadata?.timePartitioning?.expirationMs || metadata?.expirationTime) return false;
    }
    expirationChecked = true;
    return true;
  };

  const archive = {
    /**
     * items: [{ key, platform, listingKey, contentHash, text }] → Map key → { recordId, scrapedAt }.
     * The content hash only finds candidates (it is taken on collapsed, lower-cased
     * text); a record confirms a row only when its own text is the row's text exactly.
     */
    async confirm(items, { since }) {
      const out = new Map();
      if (!items.length) return out;
      await client.ensureTables?.();
      const { rows } = await client.query({
        query: BOARD_ARCHIVE_PRESENCE_SQL(client.tableRef(LISTING_ARCHIVE_TABLE)),
        params: {
          since: iso(since), platforms: [...new Set(items.map(item => item.platform))], keys: [...new Set(items.map(item => item.listingKey))],
          hashes: [...new Set(items.map(item => item.contentHash))], kinds: [...BOARD_ARCHIVE_TEXT_KINDS],
        },
        types: { since: 'STRING', platforms: ['STRING'], keys: ['STRING'], hashes: ['STRING'], kinds: ['STRING'] },
        maximumBytesBilled: BODY_MAX_BYTES_BILLED,
        jobTimeoutMs: BOARD_BODY_TRIM_TIMEOUT_MS,
      });
      // Every record of a key and hash, newest first.
      const byPair = new Map();
      for (const row of rows || []) {
        const at = Date.parse(row.recorded_at?.value ?? row.recorded_at);
        if (!Number.isFinite(at)) continue;
        const pair = `${row.listing_key}\n${row.content_hash}`;
        if (!byPair.has(pair)) byPair.set(pair, []);
        byPair.get(pair).push({ recordId: row.dedup_key, listingKey: row.listing_key, at });
      }
      const candidates = new Map();
      for (const item of items) {
        const records = byPair.get(`${item.listingKey}\n${item.contentHash}`);
        if (records) candidates.set(item.key, records.slice().sort((a, b) => b.at - a.at));
      }
      if (candidates.size === 0) return out;
      const platformOf = new Map(items.map(item => [item.listingKey, item.platform]));
      const wanted = [...new Map([...candidates.values()].flat().map(record => [record.recordId, {
        recordId: record.recordId, platform: platformOf.get(record.listingKey), listingKey: record.listingKey, days: [isoDay(record.at)],
      }])).values()];
      const texts = await archiveTexts(client, wanted, { timeoutMs: BOARD_BODY_TRIM_TIMEOUT_MS });
      for (const item of items) {
        const hit = (candidates.get(item.key) || []).find(record => {
          const found = texts.get(record.recordId);
          return found && found.listing_key === item.listingKey && found.text === item.text;
        });
        if (hit) out.set(item.key, { recordId: hit.recordId, scrapedAt: new Date(hit.at).toISOString() });
      }
      return out;
    },
  };

  const stream = streamSpec && streamRoot ? {
    /** rows → Map key → from: the stream record with the same mark and text sits in a day version BigQuery holds whole. */
    async confirm(rows) {
      const out = new Map();
      const view = await lazyFolderView(streamSpec);
      const located = new Map();
      const byStream = new Map();
      for (const row of rows) {
        if (!row.streamId) continue;
        if (!byStream.has(row.streamId)) byStream.set(row.streamId, []);
        byStream.get(row.streamId).push(row);
      }
      for (const [streamId, list] of byStream) {
        const wanted = new Map(list.map(row => [row.key, row]));
        const found = await locateJobListingStreamRecords(streamRoot, streamId, [...wanted.keys()], {
          accept: (key, job) => boardListingMark(job) === wanted.get(key).mark && boardSameBody(wanted.get(key).job, boardJobBodyOf(job)),
        });
        for (const [key, at] of found || []) located.set(key, at);
      }
      // Only a day whose version BigQuery holds covers the record, and only when the local bytes are that version.
      const held = new Map();
      for (const [key, at] of located) {
        const sha = view.manifest[at.relPath];
        const size = Number(view.sizes[at.relPath]);
        if (!sha || !(size >= at.end)) { located.delete(key); continue; }
        held.set(at.relPath, { sha, size, day: at.day });
      }
      if (located.size === 0) return out;
      for (const [relPath, version] of held) {
        let bytes = null;
        try { bytes = await fs.promises.readFile(path.join(streamSpec.dir, ...relPath.split('/'))); } catch { bytes = null; }
        const sha = bytes && bytes.length >= version.size ? crypto.createHash('sha256').update(bytes.subarray(0, version.size)).digest('hex') : null;
        if (sha !== version.sha) held.delete(relPath);
      }
      if (held.size === 0) return out;
      await client.ensureTables?.();
      const since = Math.min(...[...held.values()].map(version => Date.parse(`${version.day}T00:00:00Z`))) - 2 * DAY_MS;
      const { rows: meta } = await client.query({
        query: BOARD_STREAM_PRESENCE_SQL(client.tableRef(FOLDER_FILES_TABLE)),
        params: { since: iso(since), store: streamSpec.store, paths: [...held.keys()] },
        types: { since: 'STRING', paths: ['STRING'] },
        maximumBytesBilled: BODY_MAX_BYTES_BILLED,
        jobTimeoutMs: BOARD_BODY_TRIM_TIMEOUT_MS,
      });
      for (const [key, at] of located) {
        const version = held.get(at.relPath);
        if (!version) continue;
        const size = folderVersionHeld(meta, at.relPath, version.sha);
        if (size !== version.size || size < at.end) continue;
        out.set(key, { kind: 'stream', store: streamSpec.store, relPath: at.relPath, contentSha256: version.sha, size, offset: at.offset, end: at.end });
      }
      return out;
    },
  } : null;

  // The Board's own push (hot_board_records): confirmed by the record set's manifest, no query.
  const board = {
    store: BIGQUERY_STORES.boardListings,
    scopeOf: storePath => path.basename(storePath),
    confirmed: storePath => boardListingConfirmedJobs(storePath),
    /** stub rows → Map key → the whole job as pushed (sha verified), for slimming a fat stub (boardBodyTrim.js). */
    wholeJobs: (rows, { timeoutMs } = {}) => fetchBoardStubWholeJobs(rows, { client, ...(Number.isFinite(timeoutMs) ? { timeoutMs } : {}) }),
  };

  return {
    ready,
    board,
    archive,
    stream,
    restore: (rows, { timeoutMs, detailsOnly } = {}) => restoreBoardRowBodies(rows, { client, streamSpec, ...(Number.isFinite(timeoutMs) ? { timeoutMs } : {}), ...(detailsOnly ? { detailsOnly: true } : {}) }),
  };
}

/** A data problem in a stream day's copy (as opposed to a failed query): its rows are unavailable. */
const isCopyProblem = error => /^BigQuery copy of /u.test(String(error?.message || ''));

/** The day a stream day file is for (`<stream>/<YYYY-MM-DD>.jsonl`), as ms; null when the path names none. */
const streamFileDay = (relPath) => {
  const match = /(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(String(relPath || ''));
  const at = match ? Date.parse(`${match[1]}T00:00:00Z`) : NaN;
  return Number.isFinite(at) ? at : null;
};

/**
 * Stream day versions from folder_files, batched: one metadata query (pruned
 * to the days the files are for, as the trim's own check was) and one
 * contents query for every version that BigQuery holds. Resolves to
 * Map `${relPath}\n${sha}` → Buffer, or null for a version whose copy is
 * missing or broken (its rows are unavailable). Throws when a query fails.
 * The folder need not be open in this process: only its store name is read.
 */
async function streamVersions(client, store, versions, { timeoutMs }) {
  const out = new Map();
  const spec = { store };
  const days = versions.map(version => streamFileDay(version.relPath));
  const since = days.every(Number.isFinite) ? Math.min(...days) - 2 * DAY_MS : 0;
  await client.ensureTables?.();
  const { rows: meta } = await client.query({
    query: BOARD_STREAM_PRESENCE_SQL(client.tableRef(FOLDER_FILES_TABLE)),
    params: { since: iso(since), store, paths: [...new Set(versions.map(version => version.relPath))] },
    types: { since: 'STRING', paths: ['STRING'] },
    maximumBytesBilled: BODY_MAX_BYTES_BILLED,
    jobTimeoutMs: timeoutMs,
  });
  const held = [];
  for (const version of versions) {
    const id = `${version.relPath}\n${version.sha}`;
    if (folderVersionHeld(meta, version.relPath, version.sha) === null) out.set(id, null);
    else held.push(version);
  }
  // One read per round; a round names each file once (two versions of one day go in two rounds).
  const rounds = [];
  for (const version of held) {
    let round = rounds.find(list => !list.some(item => item.relPath === version.relPath));
    if (!round) rounds.push(round = []);
    round.push(version);
  }
  const read = async list => readBigQueryLazyFiles(spec, list.map(version => [version.relPath, version.sha]), { client, meta });
  for (const round of rounds) {
    let data = null;
    try { data = await read(round); } catch (error) {
      if (!isCopyProblem(error)) throw error;
      data = null;
    }
    if (data) { for (const version of round) out.set(`${version.relPath}\n${version.sha}`, data.get(version.relPath) || null); continue; }
    // A broken copy in the round: each version alone, so only its own rows are unavailable.
    for (const version of round) {
      try {
        out.set(`${version.relPath}\n${version.sha}`, (await read([version])).get(version.relPath) || null);
      } catch (error) {
        if (!isCopyProblem(error)) throw error;
        out.set(`${version.relPath}\n${version.sha}`, null);
      }
    }
  }
  return out;
}

/**
 * Bring back the text of trimmed rows, in one batched fetch per source: one
 * archive query for every archive row (over the days its records sit in), and
 * one metadata and one contents query for every stream day version. Throws when
 * a query fails or the whole fetch passes `timeoutMs`; then no row changes.
 * Resolves to { restored: Map key → full job, unavailable: Set key } where a
 * row is unavailable when its source no longer holds a text that reproduces
 * its mark. `streamSpec` names the stream store for a row that pins none.
 */
export async function restoreBoardRowBodies(rows, { client, streamSpec = null, timeoutMs = BOARD_BODY_TRIM_TIMEOUT_MS, detailsOnly = false } = {}) {
  const restored = new Map();
  // key → { verdicts, scores }: a stub's verdicts and scores as they were before they were slimmed.
  const details = new Map();
  const unavailable = new Set();
  const list = (Array.isArray(rows) ? rows : []).filter(row => boardJobBodyTrimmed(row?.job));
  if (list.length === 0) return { restored, unavailable, details };
  const settle = (row, body) => {
    const job = body ? boardRestoredJob(row.job, body) : null;
    if (job && boardListingMark(job) === row.mark && (!row.job.bodyTrim.contentHash || boardArchiveContentHash(job) === row.job.bodyTrim.contentHash)) restored.set(row.key, job);
    else { unavailable.add(row.key); details.delete(row.key); }
  };
  const textRows = [];
  const work = async () => {
    const boardRows = list.filter(row => row.job.bodyTrim.from?.kind === 'board' && typeof row.job.bodyTrim.from.jobSha === 'string'
      && row.job.bodyTrim.from.store && row.job.bodyTrim.from.scope && Number.isFinite(row.job.bodyTrim.from.pushedAt));
    if (boardRows.length > 0) {
      // One query per Board, over the days its stubs' jobs were pushed.
      const byScope = new Map();
      for (const row of boardRows) {
        const { store, scope } = row.job.bodyTrim.from;
        const id = `${store}\n${scope}`;
        if (!byScope.has(id)) byScope.set(id, { store, scope, rows: [] });
        byScope.get(id).rows.push(row);
      }
      await Promise.all([...byScope.values()].map(async (group) => {
        const texts = await boardJobTexts(client, group, group.rows.map(row => ({ jobSha: row.job.bodyTrim.from.jobSha, day: isoDay(row.job.bodyTrim.from.pushedAt) })), { timeoutMs });
        for (const row of group.rows) {
          let job = null;
          try { job = texts.has(row.job.bodyTrim.from.jobSha) ? JSON.parse(texts.get(row.job.bodyTrim.from.jobSha)) : null; } catch { job = null; }
          // The whole job as it was pushed: its sha is its id, and it still gives the row's mark. A member
          // outcome applied to the stub since then (bodyTrim.overlay) goes over it, as it would have on the whole row.
          // Verdicts and scores slimmed to the whole job (bodyTrim.rowDetail) are rebuilt from the pushed job first.
          // A nested stub's pushed job is itself text-trimmed (archive or stream): its text comes back in the step below.
          const nested = row.job.bodyTrim.nested === true;
          const usable = job && typeof job === 'object' && !Array.isArray(job)
            && (nested ? boardJobNestedTrimmed(job) : !boardJobBodyTrimmed(job));
          const whole0 = usable && boardListingMark(job) === boardStubFetchedMark(row) ? job : null;
          const rebuilt = whole0 ? boardRestoredStubRowDetail(row, whole0) : null;
          const whole = rebuilt ? boardMemberStubRestoredJob({ ...row, scores: rebuilt.scores, verdicts: rebuilt.verdicts }, whole0) : null;
          if (whole && boardListingMark(whole) === boardStubFetchedMark(row)) {
            details.set(row.key, { verdicts: rebuilt.verdicts, scores: rebuilt.scores });
            if (nested) { if (!detailsOnly) textRows.push({ ...row, job: whole }); }
            else restored.set(row.key, whole);
          } else unavailable.add(row.key);
        }
      }));
    }
    // Details only: the Board step above is all that runs; no archive or stream query, nothing marked unavailable here.
    if (detailsOnly) return;
    const archiveOf = rows => rows.filter(row => row.job.bodyTrim.from?.kind === 'archive' && row.job.bodyTrim.from.recordId);
    const streamOf = rows => rows.filter(row => row.job.bodyTrim.from?.kind === 'stream' && row.job.bodyTrim.from.relPath && row.job.bodyTrim.from.contentSha256
      && (row.job.bodyTrim.from.store || streamSpec?.store));
    const fetchable = new Set([...boardRows, ...archiveOf(list), ...streamOf(list)]);
    for (const row of list) if (!fetchable.has(row)) unavailable.add(row.key);
    // Nested stubs, now their text-trimmed job: fetched with the rows trimmed that way all along.
    for (const row of textRows) if (!archiveOf([row]).length && !streamOf([row]).length) { unavailable.add(row.key); details.delete(row.key); }
    const archiveRows = archiveOf([...list, ...textRows]);
    const streamRows = streamOf([...list, ...textRows]);
    if (archiveRows.length > 0) {
      const texts = await archiveTexts(client, archiveRows.map(row => ({
        recordId: row.job.bodyTrim.from.recordId, platform: row.job.bodyTrim.from.platform, listingKey: row.job.bodyTrim.from.listingKey,
        days: archiveRowDays(row.job.bodyTrim.from, row.job.bodyTrim.at),
      })), { timeoutMs });
      for (const row of archiveRows) {
        const hit = texts.get(row.job.bodyTrim.from.recordId);
        settle(row, hit && hit.listing_key === row.job.bodyTrim.from.listingKey ? boardArchiveBody(hit.text, { text: row.job.bodyTrim.text, literal: row.job.bodyTrim.literal }) : null);
      }
    }
    if (streamRows.length > 0) {
      // Each day version is read once, straight from folder_files (a pruned or tombstoned day too).
      const byStore = new Map();
      for (const row of streamRows) {
        const { relPath, contentSha256 } = row.job.bodyTrim.from;
        const store = row.job.bodyTrim.from.store || streamSpec.store;
        if (!byStore.has(store)) byStore.set(store, new Map());
        const versions = byStore.get(store);
        const id = `${relPath}\n${contentSha256}`;
        if (!versions.has(id)) versions.set(id, { relPath, sha: contentSha256, rows: [] });
        versions.get(id).rows.push(row);
      }
      await Promise.all([...byStore].map(async ([store, versions]) => {
        const data = await streamVersions(client, store, [...versions.values()], { timeoutMs });
        for (const [id, { rows: group }] of versions) {
          const bytes = data.get(id) || null;
          for (const row of group) {
            const { offset, end } = row.job.bodyTrim.from;
            let record = null;
            if (bytes && Number.isSafeInteger(offset) && Number.isSafeInteger(end) && end <= bytes.length && offset < end) {
              try { record = JSON.parse(bytes.toString('utf8', offset, end).trim()); } catch { record = null; }
            }
            settle(row, record?.key === row.key && record.job ? boardJobBodyOf(record.job) : null);
          }
        }
      }));
    }
  };
  await withBoardTimeout(work(), timeoutMs, 'Fetching listing text back from BigQuery');
  return { restored, unavailable, details };
}

/**
 * The whole jobs of stub rows, as the Board pushed them: Map key → job. A job counts only when its text's sha256 is
 * the id the stub pins (boardJobTexts checks it), it parses and is itself not trimmed. A row whose job is not held is
 * left out. Throws when a query fails or the fetch passes `timeoutMs`.
 */
export async function fetchBoardStubWholeJobs(rows, { client, timeoutMs = BOARD_BODY_TRIM_TIMEOUT_MS } = {}) {
  const out = new Map();
  const list = (Array.isArray(rows) ? rows : []).filter(row => row?.job?.bodyTrim?.stub === true && row.job.bodyTrim.from?.kind === 'board'
    && typeof row.job.bodyTrim.from.jobSha === 'string' && row.job.bodyTrim.from.store && row.job.bodyTrim.from.scope
    && Number.isFinite(row.job.bodyTrim.from.pushedAt));
  if (list.length === 0) return out;
  const work = async () => {
    const byScope = new Map();
    for (const row of list) {
      const { store, scope } = row.job.bodyTrim.from;
      const id = `${store}\n${scope}`;
      if (!byScope.has(id)) byScope.set(id, { store, scope, rows: [] });
      byScope.get(id).rows.push(row);
    }
    await Promise.all([...byScope.values()].map(async (group) => {
      const texts = await boardJobTexts(client, group, group.rows.map(row => ({ jobSha: row.job.bodyTrim.from.jobSha, day: isoDay(row.job.bodyTrim.from.pushedAt) })), { timeoutMs });
      for (const row of group.rows) {
        let job = null;
        try { job = texts.has(row.job.bodyTrim.from.jobSha) ? JSON.parse(texts.get(row.job.bodyTrim.from.jobSha)) : null; } catch { job = null; }
        const usable = row.job.bodyTrim.nested === true ? boardJobNestedTrimmed(job) : !boardJobBodyTrimmed(job);
        if (job && typeof job === 'object' && !Array.isArray(job) && usable) out.set(row.key, job);
      }
    }));
  };
  await withBoardTimeout(work(), timeoutMs, 'Fetching whole jobs back from BigQuery');
  return out;
}
