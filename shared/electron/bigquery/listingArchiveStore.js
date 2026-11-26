/**
 * BigQuery side of the listing archive
 * (docs/coordinator-only-scraping-and-listing-archive.md, "The BigQuery
 * interface it needs"). The archive itself — keys, local index, serving
 * rules, eviction — belongs to the Coordinator work and works without this.
 *
 * Write: onArchiveAppend(records[]) after each batched archive write.
 *   - append-only, idempotent (dedup_key = the record's recordId), non-blocking
 *     (rows go to the local outbox; no network), best effort (never throws, a
 *     bad record is skipped) and bounded (per call, and by the outbox size cap).
 *   - a record with kind 'coverage' goes to `listing_coverage`, every other
 *     record to `listing_archive`.
 * Read: queryListingArchive / queryListingCoverage, batch queries for a manual
 * rehydrate after a local wipe. Never on a run's path: rows reach BigQuery
 * only when the outbox flushes (minutes).
 *
 * Record fields read (all others are kept verbatim in the `record` JSON):
 *   recordId       required stable id, e.g. sha256(key + contentHash + scrapedAt)
 *   schemaVersion  integer version of the record shape (default 1)
 *   kind           'card' | 'detail' | 'sighting' | 'tombstone' | 'coverage' | ...
 *   platform, searchKey, listingKey (or key), contentHash, scrapedAt
 *   coveredFrom, coveredTo   ISO days, coverage records only
 */
import { buildBigQueryRow, enqueueBigQueryRows, isBigQueryOutboxConfigured } from './bigQueryOutbox.js';
import { getBigQueryClient } from './bigQueryClient.js';

export const LISTING_ARCHIVE_TABLE = 'listing_archive';
export const LISTING_COVERAGE_TABLE = 'listing_coverage';
export const ARCHIVE_APPEND_MAX_RECORDS = 5000;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_ID = /^[A-Za-z0-9_.:-]{8,128}$/;
const text = value => (value === undefined || value === null || value === '' ? null : String(value));
const day = (value) => {
  if (typeof value === 'string' && ISO_DAY.test(value)) return value;
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString().slice(0, 10) : null;
};
const stamp = (value) => {
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : null;
};

let skipped = 0;
/** Records skipped as malformed or over the per-call bound, since start (diagnostics). */
export function archiveAppendSkipped() { return skipped; }

function rowFor(record) {
  const recordId = typeof record?.recordId === 'string' ? record.recordId.trim() : '';
  if (!RECORD_ID.test(recordId)) return null;
  const version = Number.isInteger(record.schemaVersion) && record.schemaVersion > 0 ? record.schemaVersion : 1;
  const scrapedAt = stamp(record.scrapedAt);
  const coverage = record.kind === 'coverage';
  const table = coverage ? LISTING_COVERAGE_TABLE : LISTING_ARCHIVE_TABLE;
  const columns = coverage
    ? {
      schema_version: version, platform: text(record.platform), search_key: text(record.searchKey),
      covered_from: day(record.coveredFrom), covered_to: day(record.coveredTo), scraped_at: scrapedAt, record,
    }
    : {
      schema_version: version, record_kind: text(record.kind), platform: text(record.platform),
      search_key: text(record.searchKey), listing_key: text(record.listingKey ?? record.key),
      content_hash: text(record.contentHash), scraped_at: scrapedAt, record,
    };
  const row = buildBigQueryRow(table, { identity: recordId, recordedAt: scrapedAt ?? undefined, columns });
  // The archive's own id is the dedup key, so its repeats fold everywhere.
  row.dedup_key = recordId.toLowerCase();
  return { table, row };
}

/**
 * Queue archive records for the permanent copy. Returns how many were queued
 * (0 when the mirror is off). Never throws and never waits.
 */
export function onArchiveAppend(records) {
  if (!isBigQueryOutboxConfigured() || !Array.isArray(records) || !records.length) return 0;
  try {
    const list = records.slice(0, ARCHIVE_APPEND_MAX_RECORDS);
    skipped += records.length - list.length;
    const byTable = { [LISTING_ARCHIVE_TABLE]: [], [LISTING_COVERAGE_TABLE]: [] };
    for (const record of list) {
      let built = null;
      try { built = rowFor(record); } catch { built = null; }
      if (!built) { skipped += 1; continue; }
      byTable[built.table].push(built.row);
    }
    return enqueueBigQueryRows(LISTING_ARCHIVE_TABLE, byTable[LISTING_ARCHIVE_TABLE])
      + enqueueBigQueryRows(LISTING_COVERAGE_TABLE, byTable[LISTING_COVERAGE_TABLE]);
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------- reads (manual rehydrate)

const parse = value => { try { return JSON.parse(value); } catch { return null; } };

/**
 * Archive records of one search key scraped within [from, to] (ISO days or
 * times, either open), one per recordId, oldest first. Returns the original
 * records as published.
 */
export async function queryListingArchive({ searchKey, from = null, to = null, kinds = null, limit = 100000, client = getBigQueryClient() } = {}) {
  if (typeof searchKey !== 'string' || !searchKey) throw new Error('A search key is required.');
  const { rows } = await client.query({
    query: `SELECT TO_JSON_STRING(record) AS record
      FROM ${client.tableRef(`${LISTING_ARCHIVE_TABLE}_dedup`)}
      WHERE search_key = @searchKey
        AND (@from IS NULL OR scraped_at >= TIMESTAMP(@from))
        AND (@to IS NULL OR scraped_at < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL 1 DAY))
        AND (ARRAY_LENGTH(@kinds) = 0 OR record_kind IN UNNEST(@kinds))
      ORDER BY scraped_at
      LIMIT @limit`,
    params: { searchKey, from: day(from), to: day(to), kinds: Array.isArray(kinds) ? kinds.map(String) : [], limit: Math.max(1, Math.min(1000000, Math.trunc(limit))) },
    types: { from: 'STRING', to: 'STRING', kinds: ['STRING'] },
  });
  return rows.map(row => parse(row.record)).filter(Boolean);
}

/** Coverage records of one search key whose interval overlaps [from, to], oldest first. */
export async function queryListingCoverage({ searchKey, from = null, to = null, client = getBigQueryClient() } = {}) {
  if (typeof searchKey !== 'string' || !searchKey) throw new Error('A search key is required.');
  const { rows } = await client.query({
    query: `SELECT TO_JSON_STRING(record) AS record
      FROM ${client.tableRef(`${LISTING_COVERAGE_TABLE}_dedup`)}
      WHERE search_key = @searchKey
        AND (@from IS NULL OR covered_to >= DATE(@from))
        AND (@to IS NULL OR covered_from <= DATE(@to))
      ORDER BY covered_from, covered_to`,
    params: { searchKey, from: day(from), to: day(to) },
    types: { from: 'STRING', to: 'STRING' },
  });
  return rows.map(row => parse(row.record)).filter(Boolean);
}
