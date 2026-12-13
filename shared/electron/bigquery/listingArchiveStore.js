/**
 * BigQuery side of the listing archive
 * ("The BigQuery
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
import { bigQueryTimeInRange, buildBigQueryRow, enqueueBigQueryRows, isBigQueryOutboxConfigured } from './bigQueryOutbox.js';
import { getBigQueryClient } from './bigQueryClient.js';

export const LISTING_ARCHIVE_TABLE = 'listing_archive';
export const LISTING_COVERAGE_TABLE = 'listing_coverage';
export const ARCHIVE_APPEND_MAX_RECORDS = 5000;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_ID = /^[A-Za-z0-9_.:-]{8,128}$/;
const text = value => (value === undefined || value === null || value === '' ? null : String(value));
// A value BigQuery's DATE or TIMESTAMP cannot read (2026-13-45, a year past
// 9999) fails the row in the load job, so it is stored as null instead.
const day = (value) => {
  if (typeof value === 'string' && ISO_DAY.test(value)) {
    const time = Date.parse(`${value}T00:00:00Z`);
    return bigQueryTimeInRange(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null;
  }
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return time > 0 && bigQueryTimeInRange(time) ? new Date(time).toISOString().slice(0, 10) : null;
};
const stamp = (value) => {
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return time > 0 && bigQueryTimeInRange(time) ? new Date(time).toISOString() : null;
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
  
  // Validate that record serializes to valid JSON before enqueueing (BUG FIX)
  let recordJson;
  try {
    recordJson = JSON.stringify(record);
    JSON.parse(recordJson); // Verify it round-trips
  } catch (error) {
    // Log the validation failure with safe details (no PII)
    console.error(`[listingArchiveStore] Invalid JSON in ${coverage ? 'coverage' : 'archive'} record:`, {
      recordId,
      kind: record.kind,
      platform: record.platform,
      error: error?.message || String(error),
      hasCircularRef: String(error).includes('circular'),
      recordKeys: Object.keys(record || {}),
    });
    return null;
  }
  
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
    return enqueueBigQueryRows(LISTING_ARCHIVE_TABLE, byTable[LISTING_ARCHIVE_TABLE], { lowPriority: true })
      + enqueueBigQueryRows(LISTING_COVERAGE_TABLE, byTable[LISTING_COVERAGE_TABLE], { lowPriority: true });
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------- reads (manual rehydrate)

const parse = value => { try { return JSON.parse(value); } catch { return null; } };

// Both rehydrate reads run on the base table, not the *_dedup views: a filter on
// a view cannot reach below its window and so scans the whole table. A filter
// may sit before the QUALIFY only when every row of one dedup_key has the same
// value for it, or the dedup could pick a row the view would not:
//   - archive: recorded_at is scrapedAt (rowFor), and scrapedAt is in every
//     archive recordId (listing: key|hash|readAt, tombstone: ...|time), so the
//     time bounds go inside and prune partitions. search_key and record_kind are
//     not in a listing's recordId, so they stay outside, as the view applied them.
//   - coverage: searchKey is in every coverage recordId (claim and sighting), so
//     it goes inside; the covered_* interval depends on the writer's time zone,
//     which is not hashed, so it stays outside.
export const LISTING_ARCHIVE_SQL = table => `-- listing_archive:rehydrate
SELECT record FROM (
  SELECT TO_JSON_STRING(record) AS record, search_key, record_kind, scraped_at
  FROM ${table}
  WHERE (@from IS NULL OR recorded_at >= TIMESTAMP(@from))
    AND (@to IS NULL OR recorded_at < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL 1 DAY))
  QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1)
WHERE search_key = @searchKey
  AND (@from IS NULL OR scraped_at >= TIMESTAMP(@from))
  AND (@to IS NULL OR scraped_at < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL 1 DAY))
  AND (ARRAY_LENGTH(@kinds) = 0 OR record_kind IN UNNEST(@kinds))
ORDER BY scraped_at
LIMIT @limit`;

export const LISTING_COVERAGE_SQL = table => `-- listing_coverage:rehydrate
SELECT record FROM (
  SELECT TO_JSON_STRING(record) AS record, covered_from, covered_to
  FROM ${table}
  WHERE search_key = @searchKey
  QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1)
WHERE (@from IS NULL OR covered_to >= DATE(@from))
  AND (@to IS NULL OR covered_from <= DATE(@to))
ORDER BY covered_from, covered_to`;

/**
 * Archive records of one search key scraped within [from, to] (ISO days or
 * times, either open), one per recordId, oldest first. Returns the original
 * records as published.
 */
export async function queryListingArchive({ searchKey, from = null, to = null, kinds = null, limit = 100000, client = getBigQueryClient() } = {}) {
  if (typeof searchKey !== 'string' || !searchKey) throw new Error('A search key is required.');
  const { rows } = await client.query({
    query: LISTING_ARCHIVE_SQL(client.tableRef(LISTING_ARCHIVE_TABLE)),
    params: { searchKey, from: day(from), to: day(to), kinds: Array.isArray(kinds) ? kinds.map(String) : [], limit: Math.max(1, Math.min(1000000, Math.trunc(limit))) },
    types: { from: 'STRING', to: 'STRING', kinds: ['STRING'] },
  });
  return rows.map(row => parse(row.record)).filter(Boolean);
}

/** Coverage records of one search key whose interval overlaps [from, to], oldest first. */
export async function queryListingCoverage({ searchKey, from = null, to = null, client = getBigQueryClient() } = {}) {
  if (typeof searchKey !== 'string' || !searchKey) throw new Error('A search key is required.');
  const { rows } = await client.query({
    query: LISTING_COVERAGE_SQL(client.tableRef(LISTING_COVERAGE_TABLE)),
    params: { searchKey, from: day(from), to: day(to) },
    types: { from: 'STRING', to: 'STRING' },
  });
  return rows.map(row => parse(row.record)).filter(Boolean);
}

// ---------------------------------------------------------------- run-start snapshot

// The listing snapshot loads in the background from run start; a run waits on it only at its first
// detail page. Per-platform reads measured 10–21 s on a large run (bug report 2026-12-04), so a 10 s
// bound left detail reuse off for most platforms. A 30 s bound was still exceeded (observed query times
// up to 42 s, 2026-12-13), so it is 60 s. The coverage read keeps its own 10 s bound: a walk
// plan waits on it.
export const ARCHIVE_SNAPSHOT_TIMEOUT_MS = 60000;
export const COVERAGE_SNAPSHOT_TIMEOUT_MS = 10000;
export const ARCHIVE_SNAPSHOT_MAX_KEYS = 20000;
export const ARCHIVE_SNAPSHOT_MAX_ROWS = 200000;
const SNAPSHOT_MAX_BYTES_BILLED = 5 * 1024 ** 3;

const emptySnapshot = (error, startedAt) => ({ ok: false, byListingKey: new Map(), rows: 0, error, durationMs: Date.now() - startedAt });

/**
 * The run-start read: the latest archive record per listing key of one
 * platform, for the given listing keys and/or search keys, scraped since
 * `since` (ISO day or time; null = all time). One batched query.
 *
 * Fails open: never throws, and on a timeout (default 10 s), a query error, no
 * credentials or no network it returns { ok: false, byListingKey: empty Map,
 * error } so the run reads everything live. On success { ok: true,
 * byListingKey: Map<listingKey, record>, rows, durationMs }. Records written
 * minutes ago may not be loaded yet; callers treat a miss as "read live".
 */
export async function queryListingArchiveSnapshot({
  platform, listingKeys = [], searchKeys = [], since = null,
  timeoutMs = ARCHIVE_SNAPSHOT_TIMEOUT_MS, client = null,
} = {}) {
  const startedAt = Date.now();
  try {
    const plat = text(platform);
    const keys = [...new Set((Array.isArray(listingKeys) ? listingKeys : []).map(text).filter(Boolean))];
    const searches = [...new Set((Array.isArray(searchKeys) ? searchKeys : []).map(text).filter(Boolean))];
    if (!plat) return emptySnapshot('A platform is required.', startedAt);
    if (!keys.length && !searches.length) return { ok: true, byListingKey: new Map(), rows: 0, durationMs: 0 };
    if (keys.length > ARCHIVE_SNAPSHOT_MAX_KEYS || searches.length > ARCHIVE_SNAPSHOT_MAX_KEYS) return emptySnapshot('Too many keys for one snapshot.', startedAt);
    const bq = client || getBigQueryClient();
    let timer = null;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(1, timeoutMs)); timer.unref?.(); });
    const request = bq.query({
      query: `SELECT listing_key, TO_JSON_STRING(record) AS record
        FROM ${bq.tableRef(LISTING_ARCHIVE_TABLE)}
        WHERE platform = @platform
          AND (@since IS NULL OR recorded_at >= TIMESTAMP(@since))
          AND listing_key IS NOT NULL
          AND (listing_key IN UNNEST(@listingKeys) OR search_key IN UNNEST(@searchKeys))
        QUALIFY ROW_NUMBER() OVER (PARTITION BY listing_key ORDER BY scraped_at DESC, ingested_at DESC) = 1
        LIMIT @maxRows`,
      params: { platform: plat, since: stamp(since) ?? day(since), listingKeys: keys, searchKeys: searches, maxRows: ARCHIVE_SNAPSHOT_MAX_ROWS },
      types: { since: 'STRING', listingKeys: ['STRING'], searchKeys: ['STRING'] },
      maximumBytesBilled: SNAPSHOT_MAX_BYTES_BILLED,
      jobTimeoutMs: Math.max(1000, timeoutMs),
    }).then(result => ({ result }), error => ({ error }));
    const outcome = await Promise.race([request, timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') return emptySnapshot(`Archive snapshot timed out after ${timeoutMs} ms.`, startedAt);
    if (outcome.error) return emptySnapshot(String(outcome.error?.message || outcome.error).slice(0, 500), startedAt);
    const byListingKey = new Map();
    for (const row of outcome.result?.rows || []) {
      const record = parse(row.record);
      if (record && row.listing_key) byListingKey.set(row.listing_key, record);
    }
    return { ok: true, byListingKey, rows: byListingKey.size, durationMs: Date.now() - startedAt };
  } catch (error) {
    return emptySnapshot(String(error?.message || error).slice(0, 500), startedAt);
  }
}

// ---------------------------------------------------------------- run-start coverage read

export const COVERAGE_SNAPSHOT_MAX_ROWS = 200000;

/**
 * The coverage side of the run-start read (gap lowering, off by default): the
 * coverage claims of one platform for the given search keys, and the sightings
 * of the runs that wrote them. Two bounded queries under one time limit.
 *
 * Fails open like queryListingArchiveSnapshot: never throws, and on a timeout,
 * a query error, no credentials or no network it returns { ok: false, claims: [],
 * sightings: [], error } so the run walks everything it would have walked.
 * `truncated` is true when a row limit cut either list; callers must then treat
 * the sightings as incomplete.
 */
export async function queryListingCoverageSnapshot({
  platform, searchKeys = [], coveredSince = null, timeoutMs = COVERAGE_SNAPSHOT_TIMEOUT_MS, client = null,
} = {}) {
  const startedAt = Date.now();
  const fail = error => ({ ok: false, claims: [], sightings: [], truncated: false, error, durationMs: Date.now() - startedAt });
  try {
    const plat = text(platform);
    const searches = [...new Set((Array.isArray(searchKeys) ? searchKeys : []).map(text).filter(Boolean))];
    if (!plat) return fail('A platform is required.');
    if (!searches.length) return { ok: true, claims: [], sightings: [], truncated: false, durationMs: 0 };
    if (searches.length > ARCHIVE_SNAPSHOT_MAX_KEYS) return fail('Too many keys for one snapshot.');
    const bq = client || getBigQueryClient();
    let timer = null;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(1, timeoutMs)); timer.unref?.(); });
    const run = async () => {
      // No recorded_at bound on the claims: covered_to <= DATE(scrapedAt) is not
      // guaranteed for every claim shape, and coverage is off by default.
      // Both reads cap rows with LIMIT and no ORDER BY, so which rows a cut keeps
      // is not fixed; the cap is never reached today and `truncated` reports it.
      const claimRows = (await bq.query({
        query: `SELECT TO_JSON_STRING(record) AS record
          FROM ${bq.tableRef(LISTING_COVERAGE_TABLE)}
          WHERE platform = @platform AND covered_from IS NOT NULL AND search_key IN UNNEST(@searchKeys)
            AND (@coveredSince IS NULL OR covered_to >= DATE(@coveredSince))
          LIMIT @maxRows`,
        params: { platform: plat, searchKeys: searches, coveredSince: day(coveredSince), maxRows: COVERAGE_SNAPSHOT_MAX_ROWS },
        types: { coveredSince: 'STRING', searchKeys: ['STRING'] },
        maximumBytesBilled: SNAPSHOT_MAX_BYTES_BILLED,
        jobTimeoutMs: Math.max(1000, timeoutMs),
      })).rows || [];
      const claims = [...new Map(claimRows.map(row => parse(row.record)).filter(record => record?.recordId).map(record => [record.recordId, record])).values()];
      const starts = [...new Set(claims.map(claim => stamp(claim.walkStartedAt)).filter(Boolean))];
      let sightings = [];
      let truncated = claimRows.length >= COVERAGE_SNAPSHOT_MAX_ROWS;
      if (starts.length > 0) {
        const sightingRows = (await bq.query({
          query: `SELECT TO_JSON_STRING(record) AS record
            FROM ${bq.tableRef(LISTING_COVERAGE_TABLE)}
            WHERE platform = @platform AND covered_from IS NULL AND search_key IN UNNEST(@searchKeys)
              AND scraped_at IN (SELECT TIMESTAMP(start) FROM UNNEST(@starts) AS start)
              AND recorded_at BETWEEN TIMESTAMP(@startLo) AND TIMESTAMP(@startHi)
            LIMIT @maxRows`,
          // recorded_at is scrapedAt (rowFor), so the starts' own span bounds the partitions exactly.
          params: { platform: plat, searchKeys: searches, starts, startLo: starts.reduce((a, b) => (a < b ? a : b)), startHi: starts.reduce((a, b) => (a > b ? a : b)), maxRows: COVERAGE_SNAPSHOT_MAX_ROWS },
          types: { searchKeys: ['STRING'], starts: ['STRING'], startLo: 'STRING', startHi: 'STRING' },
          maximumBytesBilled: SNAPSHOT_MAX_BYTES_BILLED,
          jobTimeoutMs: Math.max(1000, timeoutMs),
        })).rows || [];
        truncated = truncated || sightingRows.length >= COVERAGE_SNAPSHOT_MAX_ROWS;
        sightings = [...new Map(sightingRows.map(row => parse(row.record)).filter(record => record?.recordId).map(record => [record.recordId, record])).values()];
      }
      return { claims, sightings, truncated };
    };
    const outcome = await Promise.race([run().then(result => ({ result }), error => ({ error })), timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') return fail(`Coverage snapshot timed out after ${timeoutMs} ms.`);
    if (outcome.error) return fail(String(outcome.error?.message || outcome.error).slice(0, 500));
    return { ok: true, ...outcome.result, durationMs: Date.now() - startedAt };
  } catch (error) {
    return fail(String(error?.message || error).slice(0, 500));
  }
}
