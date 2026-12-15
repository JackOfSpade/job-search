/**
 * The network side of the permanent BigQuery copy: a loader for the outbox
 * (free batch load jobs, never streaming inserts), table setup, and a read API
 * for batch queries.
 *
 * Credentials are Google application-default credentials
 * (`gcloud auth application-default login`, kept outside the repo in
 * ~/.config/gcloud). No key file is read or written by this code.
 */
import { BIGQUERY_DESTINATION, BIGQUERY_TABLES, BIGQUERY_TABLE_PARTITIONING, bigQuerySchemaVersion, dedupViewSql } from './bigQueryTables.js';
import { bigQueryQueryTag, recordBigQueryTiming } from './bigQueryTimings.js';
import { clearBigQuerySchemaVersions, readBigQuerySchemaVersions, recordBigQuerySchemaVersion } from './bigQueryOutbox.js';

// Per-query guards. BigQuery checks maximumBytesBilled against a query's upper
// bound before cluster and JSON-path pruning, not against what it bills, so a
// cap must sit above every recurring query's dry-run bound
// (scripts/bigquery-dry-run-check.mjs keeps them under half of it).
export const DEFAULT_MAX_BYTES_BILLED = 1.5 * 1024 ** 3; // 1.5 GiB: runtime reads (board rebuild ~1 GiB, needs headroom)
export const MANUAL_MAX_BYTES_BILLED = 5 * 1024 ** 3; // 5 GiB: backfill, moves and other manual scripts pass it explicitly.
// Folder `content` reads: the bound is every folder_files byte in the days read
// (clustering on store and rel_path is not counted), so it grows with the whole
// table, about 100 MB a day, while the bill stays with the files asked for.
export const FOLDER_CONTENTS_MAX_BYTES_BILLED = 50 * 1024 ** 3; // 50 GiB

/**
 * Params for createQueryJob with DATE / TIMESTAMP string values wrapped as
 * BigQuery.date / BigQuery.timestamp: the library binds plain strings typed
 * DATE or TIMESTAMP in a way that matches nothing. Scalar ('DATE') and array
 * (['DATE']) types are handled; non-string values and other types pass through.
 * Returns a new object and never mutates the caller's params or arrays.
 */
export function bindTypedParams(params, types, BigQuery) {
  if (!params || !types) return params;
  const wrappers = { DATE: value => BigQuery.date(value), TIMESTAMP: value => BigQuery.timestamp(value) };
  const wrap = (type, value) => (typeof value === 'string' && wrappers[type] ? wrappers[type](value) : value);
  const bound = { ...params };
  for (const [name, type] of Object.entries(types)) {
    if (!Object.hasOwn(bound, name)) continue;
    const value = bound[name];
    if (Array.isArray(type)) {
      if (type.length === 1 && Array.isArray(value)) bound[name] = value.map(item => wrap(type[0], item));
    } else {
      bound[name] = wrap(type, value);
    }
  }
  return bound;
}

let BigQueryClass = null;
async function bigQueryClass() {
  if (!BigQueryClass) ({ BigQuery: BigQueryClass } = await import('@google-cloud/bigquery'));
  return BigQueryClass;
}

/** Errors that mean BigQuery read the batch and rejected its rows. */
export function isPermanentLoadError(error) {
  const reasons = [
    error?.errors?.[0]?.reason,
    error?.response?.data?.error?.errors?.[0]?.reason,
    error?.errorResult?.reason,
  ].filter(Boolean);
  return reasons.some(reason => reason === 'invalid' || reason === 'invalidQuery');
}

/**
 * Errors that say a table, dataset or column this build expects is missing:
 * the stored schema version is wrong (the tables changed outside this app), so
 * the setup runs again and the work is retried once.
 */
export function isMissingSchemaError(error) {
  const message = String(error?.message || '');
  // A field whose type or mode changed is not missing: the setup only adds
  // NULLABLE columns, so running it again cannot repair that, and clearing the
  // stored versions would only make every app's start pay the full setup.
  if (/Provided Schema does not match/i.test(message)) return !/has changed (type|mode)|changed type|changed mode/i.test(message);
  if (/Unrecognized name|Not found: (Table|Dataset)/i.test(message)) return true;
  const reasons = [
    error?.reason,
    error?.errors?.[0]?.reason,
    error?.response?.data?.error?.errors?.[0]?.reason,
    error?.errorResult?.reason,
  ];
  return reasons.includes('notFound') && !/Not found: Job/i.test(message);
}

const isAlreadyExists = error => (error?.code ?? error?.response?.status) === 409
  || error?.errors?.[0]?.reason === 'duplicate' || /Already Exists/i.test(String(error?.message || ''));

/** A create that another app finished first (409) counts as done. */
async function created(create) {
  try { await create(); } catch (error) { if (!isAlreadyExists(error)) throw error; }
}

/** Where the set-up schema versions are kept: the shared outbox (bigquery-schema.json). */
const OUTBOX_SCHEMA_STORE = Object.freeze({
  read: readBigQuerySchemaVersions,
  record: recordBigQuerySchemaVersion,
  clear: clearBigQuerySchemaVersions,
});

/**
 * A failed load job's message: errorResult first, then errors[] without the
 * entry that repeats it, row-level errors ("... in row starting at position N")
 * ahead of the rest, so a capped log line still shows which row failed.
 */
export function loadFailureMessage(failure, errors = []) {
  const head = String(failure?.message || failure?.reason || 'load failed');
  const seenText = new Set([head]);
  const others = [];
  for (const item of Array.isArray(errors) ? errors : []) {
    const text = String(item?.message || '').trim();
    if (!text || seenText.has(text)) continue;
    seenText.add(text);
    others.push(text);
  }
  const isRowError = text => /\bin row\b|\brow starting at\b/i.test(text);
  const rowErrors = others.filter(isRowError);
  const detail = [...rowErrors, ...others.filter(text => !isRowError(text))].slice(0, 5).join(' | ');
  return { message: `${head}${detail ? ` — ${detail}` : ''}`, rowErrors };
}

function loadError(message, { permanent = false, retryWithNewJobId = false, missingSchema = false, cause = null } = {}) {
  const error = new Error(message);
  error.permanent = permanent;
  error.retryWithNewJobId = retryWithNewJobId;
  if (missingSchema) error.missingSchema = true;
  if (cause) error.cause = cause;
  error.code = cause?.code ?? null;
  return error;
}

/**
 * `schemaStore` keeps the schema versions already set up ({ read, record,
 * clear }; default: the shared outbox, none when it is not configured; null
 * turns the fast path off).
 */
export function createBigQueryClient({ destination = BIGQUERY_DESTINATION, bigquery = null, schemaStore = OUTBOX_SCHEMA_STORE } = {}) {
  const { projectId, datasetId, location } = destination;
  const schemaVersion = bigQuerySchemaVersion({ projectId, datasetId, location });
  let clientPromise = null;
  let ensured = null;

  const client = () => {
    if (bigquery) return Promise.resolve(bigquery);
    if (!clientPromise) clientPromise = bigQueryClass().then(BigQuery => new BigQuery({ projectId, location }));
    return clientPromise;
  };

  /** True when this build's schema version is stored for the destination: the setup already ran. */
  async function schemaStored() {
    try {
      const stored = await schemaStore?.read?.();
      return !!stored && stored.projectId === projectId && stored.datasetId === datasetId
        && Object.prototype.hasOwnProperty.call(stored.versions || {}, schemaVersion);
    } catch { return false; }
  }

  /**
   * The setup calls: the dataset, one list of its tables and views, then the
   * tables in parallel, each a chain (create it, or read its metadata and add
   * missing columns, then clustering), followed by its dedup view (a view over
   * a missing table fails, so the view waits for its own table).
   */
  async function setUp() {
    const bq = await client();
    const dataset = bq.dataset(datasetId);
    const [datasetExists] = await dataset.exists();
    if (!datasetExists) {
      await created(() => bq.createDataset(datasetId, {
        location,
        storageBillingModel: 'PHYSICAL',
        description: 'Job Search permanent append-only store (docs/bigquery-storage-design.md)',
      }));
    }
    const [listed] = await dataset.getTables();
    const present = new Set((listed || []).map(item => item?.id).filter(Boolean));
    const chains = Object.entries(BIGQUERY_TABLES).map(async ([name, spec]) => {
      if (!present.has(name)) {
        await created(() => dataset.createTable(name, {
          schema: { fields: spec.fields },
          timePartitioning: { ...BIGQUERY_TABLE_PARTITIONING },
          clustering: { fields: spec.clustering },
          description: spec.description,
        }));
      } else {
        const table = dataset.table(name);
        const [metadata] = await table.getMetadata();
        const have = new Set((metadata.schema?.fields || []).map(field => field.name));
        const missing = spec.fields.filter(field => !have.has(field.name)).map(field => ({ ...field, mode: 'NULLABLE' }));
        if (missing.length) await table.setMetadata({ schema: { fields: [...(metadata.schema?.fields || []), ...missing] } });
        // Clustering can change in place; it applies to data written afterwards.
        if (JSON.stringify(metadata.clustering?.fields || []) !== JSON.stringify(spec.clustering)) {
          await table.setMetadata({ clustering: { fields: spec.clustering } });
        }
      }
      if (!present.has(`${name}_dedup`)) {
        await created(() => dataset.createTable(`${name}_dedup`, {
          view: { query: dedupViewSql(name, { projectId, datasetId }), useLegacySql: false },
          description: `${name}, one row per dedup_key (the first one loaded).`,
        }));
      }
    });
    // Every chain settles before a failure is thrown, so a retry never races one still running.
    const failed = (await Promise.allSettled(chains)).find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /**
   * Create the dataset, tables and dedup views if missing; add new columns.
   * Idempotent. Skipped (no BigQuery call) when this build's schema version is
   * stored; a successful setup stores it, a failed one stores nothing.
   */
  async function ensureTables() {
    if (ensured) return ensured;
    const setupStarted = performance.now();
    let skipped = false;
    ensured = (async () => {
      if (await schemaStored()) { skipped = true; return; }
      await setUp();
      try {
        await schemaStore?.record?.({ projectId, datasetId, version: schemaVersion, at: Date.now() });
      } catch { /* the next start runs the setup again */ }
    })();
    try { await ensured; } catch (error) {
      ensured = null;
      recordBigQueryTiming({ kind: 'ensure-tables', ms: performance.now() - setupStarted, ok: false });
      throw error;
    }
    // Timed once per client: later calls return the settled promise.
    recordBigQueryTiming({ kind: 'ensure-tables', ms: performance.now() - setupStarted, skipped });
    return ensured;
  }

  /** A table or column was missing: forget the stored version, so the next ensureTables runs the setup. */
  async function resetSchema() {
    ensured = null;
    try { await schemaStore?.clear?.(); } catch { /* the setup still runs in this process */ }
  }

  /** Run `work` again once, after the setup, when it failed on a missing table or column. */
  async function retryOnMissingSchema(work, canRetry = () => true) {
    try {
      return await work();
    } catch (error) {
      if (!isMissingSchemaError(error) || !canRetry()) throw error;
      await resetSchema();
      try { await ensureTables(); } catch { throw error; }
      return work();
    }
  }

  async function jobOutcome(bq, jobId) {
    const [metadata] = await bq.job(jobId, { location }).getMetadata();
    return metadata;
  }

  async function waitForJob(bq, jobId) {
    for (let delay = 1000; ; delay = Math.min(delay * 2, 15000)) {
      const metadata = await jobOutcome(bq, jobId);
      if (metadata?.status?.state === 'DONE') return metadata;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  /**
   * Outbox loader: one sealed NDJSON batch -> one load job with a content-derived id.
   * A job that fails on a missing table or column runs the setup and is tried
   * once more, under a new id (the failed job keeps its own).
   */
  async function load(options) {
    try {
      return await loadOnce(options);
    } catch (error) {
      if (!error?.missingSchema) throw error;
      await resetSchema();
      return loadOnce({ ...options, jobId: `${options.jobId}_schema` });
    }
  }

  async function loadOnce({ table, filePath, jobId, maxBadRecords = 0 }) {
    if (!BIGQUERY_TABLES[table]) throw loadError(`Unknown table ${table}`, { permanent: true });
    try {
      await ensureTables();
    } catch (error) {
      throw loadError(`BigQuery setup failed: ${error?.message || error}`, { cause: error });
    }
    const bq = await client();
    let metadata;
    try {
      const [job] = await bq.dataset(datasetId).table(table).createLoadJob(filePath, {
        jobId,
        location,
        sourceFormat: 'NEWLINE_DELIMITED_JSON',
        writeDisposition: 'WRITE_APPEND',
        createDisposition: 'CREATE_NEVER',
        schema: { fields: BIGQUERY_TABLES[table].fields },
        maxBadRecords: Math.max(0, Math.trunc(Number(maxBadRecords) || 0)),
      });
      metadata = await waitForJob(bq, job.id);
    } catch (error) {
      const status = error?.code ?? error?.response?.status;
      if (status === 409) {
        // This batch's job already exists: an earlier reply was lost.
        metadata = await waitForJob(bq, jobId).catch((inner) => { throw loadError(inner?.message || String(inner), { cause: inner }); });
      } else if (isPermanentLoadError(error)) {
        throw loadError(error?.message || String(error), { permanent: true, missingSchema: isMissingSchemaError(error), cause: error });
      } else {
        throw loadError(error?.message || String(error), { missingSchema: isMissingSchemaError(error), cause: error });
      }
    }
    const failure = metadata?.status?.errorResult;
    if (failure) {
      const { message, rowErrors } = loadFailureMessage(failure, metadata.status.errors);
      const missingSchema = isMissingSchemaError({ message, errorResult: failure });
      if (failure.reason === 'invalid') throw Object.assign(loadError(message, { permanent: true, missingSchema }), { rowErrors });
      // The job ran and failed for another reason: retry under a new id.
      throw loadError(message, { retryWithNewJobId: true, missingSchema });
    }
    return { ok: true, outputRows: Number(metadata?.statistics?.load?.outputRows) || 0, badRecords: Number(metadata?.statistics?.load?.badRecords) || 0 };
  }

  /**
   * Time one query for the bug report (bigQueryTimings.js); returns or throws what `run` does.
   * The store (the folder or record set the query reads, when its params name one) and the wall
   * clock at the start let the report tie a slow query to the run-start step it held up.
   */
  async function timed(sql, run, rowsOf, params, label) {
    const started = performance.now();
    const startedAt = Date.now();
    const store = typeof params?.store === 'string' && params.store ? params.store : null;
    const base = { kind: 'query', tag: bigQueryQueryTag(sql), startedAt, ...(store ? { store } : {}), ...(typeof label === 'string' && label ? { label: label.slice(0, 160) } : {}) };
    try {
      const result = await run();
      recordBigQueryTiming({ ...base, ms: performance.now() - started, bytes: result.bytesProcessed, rows: rowsOf(result) });
      return result;
    } catch (error) {
      recordBigQueryTiming({ ...base, ms: performance.now() - started, ok: false });
      throw error;
    }
  }

  /**
   * Read API for batch work. `query` is GoogleSQL; name tables as
   * tableRef('<table>'). `params` are named @params; `types` gives the type of
   * a param that may be null. String values of params typed DATE / TIMESTAMP
   * (or ['DATE'] / ['TIMESTAMP']) are wrapped by the client with BigQuery.date /
   * BigQuery.timestamp, because the library otherwise binds them so that they
   * match nothing; pass ISO strings and do not wrap them yourself. For one row per record, read the base table filtered on its
   * partition and clustering columns and keep
   * QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1,
   * with filters on columns outside the key after it; never a *_dedup view
   * (a filter cannot reach below the view's window, so it scans the table).
   * A dry run returns the upper bound the cap is checked against, from the
   * job-creation reply (a dry-run job is not stored, so it has no metadata to fetch).
   * Returns { rows, bytesProcessed }.
   */
  async function query({ query: sql, params, types, maximumBytesBilled = DEFAULT_MAX_BYTES_BILLED, dryRun = false, jobTimeoutMs = null, label = null } = {}) {
    if (typeof sql !== 'string' || !sql.trim()) throw new Error('A query is required.');
    const run = async () => {
      const bq = await client();
      const [job] = await bq.createQueryJob({
        query: sql,
        params: bindTypedParams(params, types, await bigQueryClass()),
        ...(types ? { types } : {}),
        location,
        useLegacySql: false,
        dryRun,
        maximumBytesBilled: String(maximumBytesBilled),
        ...(jobTimeoutMs ? { jobTimeoutMs: String(jobTimeoutMs) } : {}),
        labels: { app: 'job-search-store' },
      });
      if (dryRun) return { rows: [], bytesProcessed: Number(job?.metadata?.statistics?.totalBytesProcessed) || 0 };
      const [metadata] = await job.getMetadata();
      const bytesProcessed = Number(metadata?.statistics?.totalBytesProcessed) || 0;
      const [rows] = await job.getQueryResults();
      return { rows, bytesProcessed };
    };
    return retryOnMissingSchema(() => (dryRun ? run() : timed(sql, run, result => result.rows?.length, params, label)));
  }

  /**
   * Like query(), but hands the result to `onPage(rows)` one page of at most
   * `pageRows` rows at a time (getQueryResults with maxResults/pageToken), so
   * a large store is never held whole in memory. Returns { bytesProcessed, rows: count }.
   */
  async function queryPages({ query: sql, params, types, maximumBytesBilled = DEFAULT_MAX_BYTES_BILLED, pageRows = 20000, onPage, jobTimeoutMs = null, label = null } = {}) {
    if (typeof sql !== 'string' || !sql.trim()) throw new Error('A query is required.');
    if (typeof onPage !== 'function') throw new Error('onPage is required.');
    // Retried only while no page has reached onPage, so no row is handed over twice.
    let delivered = 0;
    return retryOnMissingSchema(() => timed(sql, async () => {
      const bq = await client();
      const [job] = await bq.createQueryJob({
        query: sql,
        params: bindTypedParams(params, types, await bigQueryClass()),
        ...(types ? { types } : {}),
        location,
        useLegacySql: false,
        maximumBytesBilled: String(maximumBytesBilled),
        ...(jobTimeoutMs ? { jobTimeoutMs: String(jobTimeoutMs) } : {}),
        labels: { app: 'job-search-store' },
      });
      let pageToken;
      let count = 0;
      do {
        const [rows, next] = await job.getQueryResults({ maxResults: pageRows, autoPaginate: false, ...(pageToken ? { pageToken } : {}) });
        count += rows.length;
        delivered += 1;
        await onPage(rows);
        pageToken = next?.pageToken || null;
      } while (pageToken);
      const [metadata] = await job.getMetadata();
      return { rows: count, bytesProcessed: Number(metadata?.statistics?.totalBytesProcessed) || 0 };
    }, result => result.rows, params, label), () => delivered === 0);
  }

  const tableRef = name => `\`${projectId}.${datasetId}.${name}\``;

  /** A table's metadata (one metadata call; no query, nothing billed), e.g. its partition expiration. */
  async function tableMetadata(name) {
    const bq = await client();
    const [metadata] = await bq.dataset(datasetId).table(name).getMetadata();
    return metadata || {};
  }

  return { ensureTables, load, query, queryPages, tableRef, tableMetadata, destination: { projectId, datasetId, location } };
}

let shared = null;
/** The process-wide client for the configured destination. */
export function getBigQueryClient() {
  if (!shared) shared = createBigQueryClient();
  return shared;
}

/** Read API: one batch query against the permanent copy (see createBigQueryClient().query). */
export function queryBigQuery(options) {
  return getBigQueryClient().query(options);
}
