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
import { boardJobBodyOf, boardJobBodyTrimmed, boardListingMark, boardRestoredJob, boardSameBody } from './boardListingStore.js';
import { BOARD_ARCHIVE_TEXT_KINDS, BOARD_BODY_TRIM_TIMEOUT_MS, boardArchiveBody, boardArchiveContentHash, withBoardTimeout } from './boardBodyTrim.js';
import { FOLDER_FILES_TABLE } from '../../../../../shared/electron/bigquery/bigQueryTables.js';
import { LISTING_ARCHIVE_TABLE } from '../../../../../shared/electron/bigquery/listingArchiveStore.js';
import { folderVersionHeld, lazyFolderView, readBigQueryLazyFiles } from '../../../../../shared/electron/bigquery/bigQueryFolderStore.js';
import { locateJobListingStreamRecords } from '../../../../../shared/electron/ipc/jobListingStream.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Bytes a body query may bill at most (the presence checks read no text; a restore bills whole stream days). */
const BODY_MAX_BYTES_BILLED = 1024 ** 3;
const iso = ms => new Date(Math.max(0, Number(ms) || 0)).toISOString();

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

// The pinned records' text only (recorded_at is the record's scrapedAt, so the bounds prune to its days).
export const BOARD_ARCHIVE_RESTORE_SQL = table => `-- listing_archive:body-restore
SELECT dedup_key, listing_key, content_hash, JSON_VALUE(record, '$.text') AS text
FROM ${table}
WHERE recorded_at >= TIMESTAMP(@lo) AND recorded_at < TIMESTAMP(@hi)
  AND platform IN UNNEST(@platforms)
  AND listing_key IN UNNEST(@keys)
  AND dedup_key IN UNNEST(@ids)
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`;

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
      params: { lo: iso(since), hi: iso(Date.now() + DAY_MS), platforms: ['indeed'], keys: ['indeed:x'], ids: ['x'] },
      types: { lo: 'STRING', hi: 'STRING', platforms: ['STRING'], keys: ['STRING'], ids: ['STRING'] },
    },
    streamPresence: {
      query: BOARD_STREAM_PRESENCE_SQL(client.tableRef(FOLDER_FILES_TABLE)),
      params: { since: iso(since), store, paths: ['x/2026-11-27.jsonl'] },
      types: { since: 'STRING', paths: ['STRING'] },
    },
  };
}

const PRUNABLE_TABLES = [LISTING_ARCHIVE_TABLE, FOLDER_FILES_TABLE];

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
    /** items: [{ key, platform, listingKey, contentHash }] → Map key → { recordId, scrapedAt } */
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
      // The newest record of a key and hash; any one restores the same text.
      const byPair = new Map();
      for (const row of rows || []) {
        const at = Date.parse(row.recorded_at?.value ?? row.recorded_at);
        const pair = `${row.listing_key}\n${row.content_hash}`;
        if (!byPair.has(pair) || at > byPair.get(pair).at) byPair.set(pair, { recordId: row.dedup_key, scrapedAt: Number.isFinite(at) ? new Date(at).toISOString() : null, at });
      }
      for (const item of items) {
        const hit = byPair.get(`${item.listingKey}\n${item.contentHash}`);
        if (hit) out.set(item.key, { recordId: hit.recordId, scrapedAt: hit.scrapedAt });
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

  return {
    ready,
    archive,
    stream,
    restore: rows => restoreBoardRowBodies(rows, { client, streamSpec }),
  };
}

/** A data problem in a stream day's copy (as opposed to a failed query): its rows are unavailable. */
const isCopyProblem = error => /^BigQuery copy of /u.test(String(error?.message || ''));

/**
 * Bring back the text of trimmed rows, in one batched fetch per source: one
 * archive query for every archive row, and one read per stream day file
 * (both rows of one day share it). Throws when a query fails or the whole
 * fetch passes `timeoutMs`; then no row changes. Resolves to
 * { restored: Map key → full job, unavailable: Set key } where a row is
 * unavailable when its source no longer holds a text that reproduces its mark.
 */
export async function restoreBoardRowBodies(rows, { client, streamSpec = null, timeoutMs = BOARD_BODY_TRIM_TIMEOUT_MS } = {}) {
  const restored = new Map();
  const unavailable = new Set();
  const list = (Array.isArray(rows) ? rows : []).filter(row => boardJobBodyTrimmed(row?.job));
  if (list.length === 0) return { restored, unavailable };
  const settle = (row, body) => {
    const job = body ? boardRestoredJob(row.job, body) : null;
    if (job && boardListingMark(job) === row.mark && (!row.job.bodyTrim.contentHash || boardArchiveContentHash(job) === row.job.bodyTrim.contentHash)) restored.set(row.key, job);
    else unavailable.add(row.key);
  };
  const work = async () => {
    const archiveRows = list.filter(row => row.job.bodyTrim.from?.kind === 'archive' && row.job.bodyTrim.from.recordId);
    const streamRows = list.filter(row => row.job.bodyTrim.from?.kind === 'stream' && row.job.bodyTrim.from.relPath && row.job.bodyTrim.from.contentSha256);
    for (const row of list) if (!archiveRows.includes(row) && !streamRows.includes(row)) unavailable.add(row.key);
    if (archiveRows.length > 0) {
      const times = archiveRows.map(row => Date.parse(row.job.bodyTrim.from.scrapedAt)).filter(Number.isFinite);
      const lo = times.length ? Math.min(...times) - DAY_MS : 0;
      const hi = times.length ? Math.max(...times) + DAY_MS : Date.now() + DAY_MS;
      await client.ensureTables?.();
      const { rows: found } = await client.query({
        query: BOARD_ARCHIVE_RESTORE_SQL(client.tableRef(LISTING_ARCHIVE_TABLE)),
        params: {
          lo: iso(lo), hi: iso(hi), platforms: [...new Set(archiveRows.map(row => row.job.bodyTrim.from.platform))],
          keys: [...new Set(archiveRows.map(row => row.job.bodyTrim.from.listingKey))], ids: [...new Set(archiveRows.map(row => row.job.bodyTrim.from.recordId))],
        },
        types: { lo: 'STRING', hi: 'STRING', platforms: ['STRING'], keys: ['STRING'], ids: ['STRING'] },
        maximumBytesBilled: BODY_MAX_BYTES_BILLED,
        jobTimeoutMs: timeoutMs,
      });
      const texts = new Map((found || []).filter(item => typeof item.text === 'string').map(item => [item.dedup_key, item]));
      for (const row of archiveRows) {
        const hit = texts.get(row.job.bodyTrim.from.recordId);
        settle(row, hit && hit.listing_key === row.job.bodyTrim.from.listingKey ? boardArchiveBody(hit.text, { text: row.job.bodyTrim.text, literal: row.job.bodyTrim.literal }) : null);
      }
    }
    if (streamRows.length > 0) {
      if (!streamSpec) { for (const row of streamRows) unavailable.add(row.key); return; }
      // Each day version is read once, straight from folder_files (a pruned or tombstoned day too).
      const byVersion = new Map();
      for (const row of streamRows) {
        const { relPath, contentSha256 } = row.job.bodyTrim.from;
        const id = `${relPath}\n${contentSha256}`;
        if (!byVersion.has(id)) byVersion.set(id, { relPath, sha: contentSha256, rows: [] });
        byVersion.get(id).rows.push(row);
      }
      await Promise.all([...byVersion.values()].map(async ({ relPath, sha, rows: group }) => {
        let data = null;
        try {
          data = (await readBigQueryLazyFiles(streamSpec, [[relPath, sha]], { client })).get(relPath) || null;
        } catch (error) {
          if (!isCopyProblem(error)) throw error;
        }
        for (const row of group) {
          const { offset, end } = row.job.bodyTrim.from;
          let record = null;
          if (data && Number.isSafeInteger(offset) && Number.isSafeInteger(end) && end <= data.length && offset < end) {
            try { record = JSON.parse(data.toString('utf8', offset, end).trim()); } catch { record = null; }
          }
          settle(row, record?.key === row.key && record.job ? boardJobBodyOf(record.job) : null);
        }
      }));
    }
  };
  await withBoardTimeout(work(), timeoutMs, 'Fetching listing text back from BigQuery');
  return { restored, unavailable };
}
