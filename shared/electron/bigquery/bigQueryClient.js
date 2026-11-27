/**
 * The network side of the permanent BigQuery copy: a loader for the outbox
 * (free batch load jobs, never streaming inserts), table setup, and a read API
 * for batch queries.
 *
 * Credentials are Google application-default credentials
 * (`gcloud auth application-default login`, kept outside the repo in
 * ~/.config/gcloud). No key file is read or written by this code.
 */
import { BIGQUERY_DESTINATION, BIGQUERY_TABLES, dedupViewSql } from './bigQueryTables.js';
import { bigQueryQueryTag, recordBigQueryTiming } from './bigQueryTimings.js';

// Per-query guards. BigQuery checks maximumBytesBilled against a query's upper
// bound before cluster and JSON-path pruning, not against what it bills, so a
// cap must sit above every recurring query's dry-run bound
// (scripts/bigquery-dry-run-check.mjs keeps them under half of it).
export const DEFAULT_MAX_BYTES_BILLED = 2 * 1024 ** 3; // 2 GiB: runtime reads.
export const MANUAL_MAX_BYTES_BILLED = 5 * 1024 ** 3; // 5 GiB: backfill, moves and other manual scripts pass it explicitly.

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

function loadError(message, { permanent = false, retryWithNewJobId = false, cause = null } = {}) {
  const error = new Error(message);
  error.permanent = permanent;
  error.retryWithNewJobId = retryWithNewJobId;
  if (cause) error.cause = cause;
  error.code = cause?.code ?? null;
  return error;
}

export function createBigQueryClient({ destination = BIGQUERY_DESTINATION, bigquery = null } = {}) {
  const { projectId, datasetId, location } = destination;
  let clientPromise = null;
  let ensured = null;

  const client = () => {
    if (bigquery) return Promise.resolve(bigquery);
    if (!clientPromise) clientPromise = bigQueryClass().then(BigQuery => new BigQuery({ projectId, location }));
    return clientPromise;
  };

  /** Create the dataset, tables and dedup views if missing; add new columns. Idempotent. */
  async function ensureTables() {
    if (ensured) return ensured;
    const setupStarted = performance.now();
    ensured = (async () => {
      const bq = await client();
      const dataset = bq.dataset(datasetId);
      const [datasetExists] = await dataset.exists();
      if (!datasetExists) {
        await bq.createDataset(datasetId, {
          location,
          storageBillingModel: 'PHYSICAL',
          description: 'Job Search permanent append-only store (docs/bigquery-storage-design.md)',
        });
      }
      for (const [name, spec] of Object.entries(BIGQUERY_TABLES)) {
        const table = dataset.table(name);
        const [exists] = await table.exists();
        if (!exists) {
          await dataset.createTable(name, {
            schema: { fields: spec.fields },
            timePartitioning: { type: 'DAY', field: 'recorded_at' },
            clustering: { fields: spec.clustering },
            description: spec.description,
          });
        } else {
          const [metadata] = await table.getMetadata();
          const have = new Set((metadata.schema?.fields || []).map(field => field.name));
          const missing = spec.fields.filter(field => !have.has(field.name)).map(field => ({ ...field, mode: 'NULLABLE' }));
          if (missing.length) await table.setMetadata({ schema: { fields: [...(metadata.schema?.fields || []), ...missing] } });
          // Clustering can change in place; it applies to data written afterwards.
          if (JSON.stringify(metadata.clustering?.fields || []) !== JSON.stringify(spec.clustering)) {
            await table.setMetadata({ clustering: { fields: spec.clustering } });
          }
        }
        const view = dataset.table(`${name}_dedup`);
        const [viewExists] = await view.exists();
        if (!viewExists) {
          await dataset.createTable(`${name}_dedup`, {
            view: { query: dedupViewSql(name, { projectId, datasetId }), useLegacySql: false },
            description: `${name}, one row per dedup_key (the first one loaded).`,
          });
        }
      }
    })();
    try { await ensured; } catch (error) {
      ensured = null;
      recordBigQueryTiming({ kind: 'ensure-tables', ms: performance.now() - setupStarted, ok: false });
      throw error;
    }
    // Timed once per client: later calls return the settled promise.
    recordBigQueryTiming({ kind: 'ensure-tables', ms: performance.now() - setupStarted });
    return ensured;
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

  /** Outbox loader: one sealed NDJSON batch -> one load job with a content-derived id. */
  async function load({ table, filePath, jobId, maxBadRecords = 0 }) {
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
        throw loadError(error?.message || String(error), { permanent: true, cause: error });
      } else {
        throw loadError(error?.message || String(error), { cause: error });
      }
    }
    const failure = metadata?.status?.errorResult;
    if (failure) {
      const detail = (metadata.status.errors || []).slice(0, 5).map(item => item.message).join(' | ');
      const message = `${failure.message || failure.reason}${detail ? ` — ${detail}` : ''}`;
      if (failure.reason === 'invalid') throw loadError(message, { permanent: true });
      // The job ran and failed for another reason: retry under a new id.
      throw loadError(message, { retryWithNewJobId: true });
    }
    return { ok: true, outputRows: Number(metadata?.statistics?.load?.outputRows) || 0, badRecords: Number(metadata?.statistics?.load?.badRecords) || 0 };
  }

  /** Time one query for the bug report (bigQueryTimings.js); returns or throws what `run` does. */
  async function timed(sql, run, rowsOf) {
    const started = performance.now();
    try {
      const result = await run();
      recordBigQueryTiming({ kind: 'query', tag: bigQueryQueryTag(sql), ms: performance.now() - started, bytes: result.bytesProcessed, rows: rowsOf(result) });
      return result;
    } catch (error) {
      recordBigQueryTiming({ kind: 'query', tag: bigQueryQueryTag(sql), ms: performance.now() - started, ok: false });
      throw error;
    }
  }

  /**
   * Read API for batch work. `query` is GoogleSQL; name tables as
   * tableRef('<table>'). `params` are named @params; `types` gives the type of
   * a param that may be null. Pass dates as strings typed 'STRING' and cast in
   * SQL (TIMESTAMP(@since)): a string typed 'TIMESTAMP' silently matches
   * nothing. For one row per record, read the base table filtered on its
   * partition and clustering columns and keep
   * QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1,
   * with filters on columns outside the key after it; never a *_dedup view
   * (a filter cannot reach below the view's window, so it scans the table).
   * A dry run returns the upper bound the cap is checked against, from the
   * job-creation reply (a dry-run job is not stored, so it has no metadata to fetch).
   * Returns { rows, bytesProcessed }.
   */
  async function query({ query: sql, params, types, maximumBytesBilled = DEFAULT_MAX_BYTES_BILLED, dryRun = false, jobTimeoutMs = null } = {}) {
    if (typeof sql !== 'string' || !sql.trim()) throw new Error('A query is required.');
    const run = async () => {
      const bq = await client();
      const [job] = await bq.createQueryJob({
        query: sql,
        params,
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
    return dryRun ? run() : timed(sql, run, result => result.rows?.length);
  }

  /**
   * Like query(), but hands the result to `onPage(rows)` one page of at most
   * `pageRows` rows at a time (getQueryResults with maxResults/pageToken), so
   * a large store is never held whole in memory. Returns { bytesProcessed, rows: count }.
   */
  async function queryPages({ query: sql, params, types, maximumBytesBilled = DEFAULT_MAX_BYTES_BILLED, pageRows = 20000, onPage, jobTimeoutMs = null } = {}) {
    if (typeof sql !== 'string' || !sql.trim()) throw new Error('A query is required.');
    if (typeof onPage !== 'function') throw new Error('onPage is required.');
    return timed(sql, async () => {
      const bq = await client();
      const [job] = await bq.createQueryJob({
        query: sql,
        params,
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
        await onPage(rows);
        pageToken = next?.pageToken || null;
      } while (pageToken);
      const [metadata] = await job.getMetadata();
      return { rows: count, bytesProcessed: Number(metadata?.statistics?.totalBytesProcessed) || 0 };
    }, result => result.rows);
  }

  const tableRef = name => `\`${projectId}.${datasetId}.${name}\``;

  return { ensureTables, load, query, queryPages, tableRef, destination: { projectId, datasetId, location } };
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
