/**
 * The permanent BigQuery copy of the apps' job-search data: where it lives and
 * the shape of every table. Local disk stays the runtime store; these tables are
 * an append-only archive that is never deleted (docs/bigquery-storage-design.md).
 *
 * Every table shares one envelope:
 *   dedup_key    128-bit hex digest of the record's identity and content. The
 *                same record loaded twice has the same key; the *_dedup views
 *                keep one row per key.
 *   recorded_at  when the record happened (the store's own timestamp), else
 *                when it was mirrored. Tables are partitioned by its day.
 *   ingested_at  when the record entered the local outbox.
 *   app          'job-search' | 'job-board' | 'backfill' | another writer name.
 */

export const BIGQUERY_DESTINATION = Object.freeze({
  projectId: 'job-search-store-57140e',
  datasetId: 'job_search',
  location: 'US',
});

const ENVELOPE = [
  { name: 'dedup_key', type: 'STRING', mode: 'REQUIRED' },
  { name: 'recorded_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
  { name: 'ingested_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
  { name: 'app', type: 'STRING', mode: 'NULLABLE' },
];

const col = (name, type = 'STRING', mode = 'NULLABLE') => ({ name, type, mode });

export const BIGQUERY_TABLES = Object.freeze({
  // One row per job-stream event (listing / update / status) as written to
  // <shared>/job-streams/<stream>/<day>.jsonl. `payload` is the whole event.
  listing_events: {
    description: 'Job-stream events: every listing, update and status line a scrape wrote.',
    clustering: ['source_id', 'event_type'],
    fields: [
      ...ENVELOPE,
      col('stream_id'), col('run_id'), col('event_type'), col('source_id'),
      col('listing_key'), col('query'), col('query_index', 'INT64'), col('page', 'INT64'),
      col('title'), col('company'), col('location'), col('url'),
      col('payload', 'JSON'),
    ],
  },
  // One row per jobs-history CSV row (the de-duplication history of listings seen).
  jobs_history: {
    description: 'Jobs-history CSV rows: the first day each listing was seen, by source.',
    clustering: ['source'],
    fields: [
      ...ENVELOPE,
      col('history_file'), col('seen_date', 'DATE'), col('source'), col('company'),
      col('title'), col('location'), col('url'), col('payload', 'JSON'),
    ],
  },
  // Structured records of every other mirrored store, one row per record:
  // role-screen verdicts, coordinator history, run manifests, Board listings,
  // research results, usage logs, JSONL lines of test runs, and so on.
  records: {
    description: 'Structured records of every other mirrored store; `store` names the source.',
    clustering: ['store', 'record_type'],
    fields: [
      ...ENVELOPE,
      col('store', 'STRING', 'REQUIRED'), col('record_type'), col('record_id'),
      col('source_path'), col('payload', 'JSON'),
    ],
  },
  // Whole files of file-shaped stores (career snapshots, bug reports, posting
  // texts, AI replay samples, test-run outputs). A file over the cell limit is
  // split into ordered chunks; concatenate `content` by chunk_index to rebuild it.
  // An append segment (job-stream day files, bigQueryFolderStore.js) holds only
  // the bytes appended after `segment_offset` to the version `base_sha256`;
  // `content_sha256` and `size_bytes` are those of the whole file after it.
  files: {
    description: 'Whole-file copies of file-shaped stores; large files split into ordered chunks.',
    clustering: ['store'],
    fields: [
      ...ENVELOPE,
      col('store', 'STRING', 'REQUIRED'), col('rel_path', 'STRING', 'REQUIRED'),
      col('content_sha256'), col('size_bytes', 'INT64'), col('modified_at', 'TIMESTAMP'),
      col('encoding'), col('chunk_index', 'INT64'), col('chunk_count', 'INT64'), col('content'),
      col('base_sha256'), col('segment_offset', 'INT64'),
    ],
  },
  // Hot record sets (bigQueryRecordSet.js; docs/bigquery-storage-design.md,
  // "Hot stores: BigQuery only"): one row per changed record of a store the
  // apps keep on disk only while open. `text` is the record's exact JSON text
  // (STRING, not JSON, so key order survives); `rev` orders versions of one
  // record; `seq` is its place in the file; `deleted` rows are tombstones;
  // record_type '__gen' rows mark a complete generation. recorded_at is the
  // push time.
  hot_records: {
    description: 'Hot record sets kept only in BigQuery between app sessions: one row per changed record.',
    clustering: ['store', 'scope', 'record_type', 'record_id'],
    fields: [
      ...ENVELOPE,
      col('store', 'STRING', 'REQUIRED'), col('scope'), col('record_type'), col('record_id'),
      col('seq', 'INT64'), col('rev', 'INT64'), col('generation', 'INT64'), col('deleted', 'BOOL'),
      col('text'),
      // Generation markers only (record_type '__gen'): read without `text`.
      col('gen_started_ms', 'INT64'), col('gen_count', 'INT64'),
    ],
  },
  // The same rows for the Boards' listing state (Store 4), kept apart so their
  // large, daily-growing job bodies never share a partition with the verdicts.
  hot_board_records: {
    description: 'Board listing state kept only in BigQuery between app sessions: one row per changed record.',
    clustering: ['store', 'scope', 'record_type', 'record_id'],
    fields: [
      ...ENVELOPE,
      col('store', 'STRING', 'REQUIRED'), col('scope'), col('record_type'), col('record_id'),
      col('seq', 'INT64'), col('rev', 'INT64'), col('generation', 'INT64'), col('deleted', 'BOOL'),
      col('text'),
      col('gen_started_ms', 'INT64'), col('gen_count', 'INT64'),
    ],
  },
  // Listing archive (docs/coordinator-only-scraping-and-listing-archive.md).
  // The archive itself is built by the Coordinator work; it publishes here
  // through listingArchiveStore.onArchiveAppend and never reads back at
  // runtime. Tables named listing_archive* / listing_coverage* are reserved
  // for it. dedup_key is the archive's own recordId
  // (sha256(key + contentHash + scrapedAt)); `record` is the full record.
  listing_archive: {
    description: 'Listing archive records (cards, details, sightings, tombstones), one row per recordId.',
    // Clustered for the run-start snapshot: platform, then listing key.
    clustering: ['platform', 'listing_key', 'search_key', 'record_kind'],
    fields: [
      ...ENVELOPE,
      col('schema_version', 'INT64', 'REQUIRED'), col('record_kind'), col('platform'),
      col('search_key'), col('listing_key'), col('content_hash'), col('scraped_at', 'TIMESTAMP'),
      col('record', 'JSON'),
    ],
  },
  listing_coverage: {
    description: 'Listing archive coverage claims: a search key fully walked over a date interval.',
    clustering: ['platform', 'search_key'],
    fields: [
      ...ENVELOPE,
      col('schema_version', 'INT64', 'REQUIRED'), col('platform'), col('search_key'),
      col('covered_from', 'DATE'), col('covered_to', 'DATE'), col('scraped_at', 'TIMESTAMP'),
      col('record', 'JSON'),
    ],
  },
});

export const BIGQUERY_TABLE_NAMES = Object.freeze(Object.keys(BIGQUERY_TABLES));

export function isBigQueryTable(name) {
  return Object.prototype.hasOwnProperty.call(BIGQUERY_TABLES, name);
}

/** `CREATE VIEW` text for a table's one-row-per-dedup_key view. */
export function dedupViewSql(table, { projectId, datasetId } = BIGQUERY_DESTINATION) {
  return `SELECT * EXCEPT(_rank) FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) AS _rank FROM \`${projectId}.${datasetId}.${table}\`) WHERE _rank = 1`;
}
