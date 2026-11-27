// ensureTables start latency (docs/bigquery-storage-design.md, "Board size and
// start latency (2026-11-27)" section 4): the setup is skipped when this
// build's schema version is stored, otherwise it runs in about three parallel
// round trips instead of 31 serial ones, with the same tables and the same
// results as the old serial setup. A missing table or column resets it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBigQueryClient, isMissingSchemaError } from '../../shared/electron/bigquery/bigQueryClient.js';
import { BIGQUERY_TABLES, BIGQUERY_TABLE_NAMES, bigQuerySchemaVersion, dedupViewSql } from '../../shared/electron/bigquery/bigQueryTables.js';
import { configureBigQueryOutbox, readBigQuerySchemaVersions, recordBigQuerySchemaVersion } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { bigQueryTimings, bigQueryTimingsMarkdown, resetBigQueryTimings } from '../../shared/electron/bigquery/bigQueryTimings.js';
import { readBigQueryRecordSet } from '../../shared/electron/bigquery/bigQueryRecordSet.js';

const DEST = Object.freeze({ projectId: 'p', datasetId: 'd', location: 'US' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * A BigQuery dataset in memory. Every metadata call waits `latency` ms (one
 * round trip). A view over a table that does not exist is refused, as BigQuery
 * refuses it. `log` lists every call; `mutations` the calls that change state.
 */
function fakeDataset({ latency = 0, dataset = true, tables = {}, onCall = null } = {}) {
  const state = { dataset, tables: structuredClone(tables) };
  const log = [];
  const mutations = [];
  const call = async (name, detail, fn) => {
    log.push(detail ? `${name}:${detail}` : name);
    onCall?.(name, detail);
    if (latency) await sleep(latency);
    return fn();
  };
  const notFound = what => Object.assign(new Error(`Not found: ${what}`), { code: 404, errors: [{ reason: 'notFound' }] });
  const exists = what => Object.assign(new Error(`Already Exists: ${what}`), { code: 409 });
  const bigquery = {
    state, log, mutations,
    createDataset: (id, options) => call('createDataset', id, () => {
      if (state.dataset) throw exists(id);
      state.dataset = true;
      mutations.push(['createDataset', id, options.location]);
      return [{}];
    }),
    dataset: () => ({
      exists: () => call('dataset.exists', '', () => [state.dataset]),
      getTables: () => call('dataset.getTables', '', () => {
        if (!state.dataset) throw notFound('Dataset p:d');
        return [Object.keys(state.tables).sort().map(id => ({ id }))];
      }),
      createTable: (name, options) => call('createTable', name, () => {
        if (!state.dataset) throw notFound('Dataset p:d');
        if (state.tables[name]) throw exists(name);
        if (options.view) {
          const base = name.replace(/_dedup$/, '');
          if (!state.tables[base] || state.tables[base].view) throw notFound(`Table p:d.${base}`);
          state.tables[name] = { view: options.view.query };
        } else {
          state.tables[name] = { fields: structuredClone(options.schema.fields), clustering: [...options.clustering.fields], partitioning: { ...options.timePartitioning } };
        }
        mutations.push(['createTable', name, structuredClone(options)]);
        return [{}];
      }),
      table: name => ({
        exists: () => call('table.exists', name, () => [!!state.tables[name]]),
        getMetadata: () => call('table.getMetadata', name, () => {
          const table = state.tables[name];
          if (!table) throw notFound(`Table p:d.${name}`);
          return [{ schema: { fields: structuredClone(table.fields) }, clustering: { fields: [...table.clustering] } }];
        }),
        setMetadata: metadata => call('table.setMetadata', name, () => {
          if (metadata.schema) state.tables[name].fields = structuredClone(metadata.schema.fields);
          if (metadata.clustering) state.tables[name].clustering = [...metadata.clustering.fields];
          mutations.push(['setMetadata', name, structuredClone(metadata)]);
          return [{}];
        }),
      }),
    }),
  };
  return bigquery;
}

/** The setup as it was before this change (serial, one exists() per table and view), kept as the reference. */
async function serialReferenceSetup(bq, { projectId, datasetId, location } = DEST) {
  const dataset = bq.dataset(datasetId);
  const [datasetExists] = await dataset.exists();
  if (!datasetExists) {
    await bq.createDataset(datasetId, { location, storageBillingModel: 'PHYSICAL', description: 'Job Search permanent append-only store (docs/bigquery-storage-design.md)' });
  }
  for (const [name, spec] of Object.entries(BIGQUERY_TABLES)) {
    const table = dataset.table(name);
    const [exists] = await table.exists();
    if (!exists) {
      await dataset.createTable(name, { schema: { fields: spec.fields }, timePartitioning: { type: 'DAY', field: 'recorded_at' }, clustering: { fields: spec.clustering }, description: spec.description });
    } else {
      const [metadata] = await table.getMetadata();
      const have = new Set((metadata.schema?.fields || []).map(field => field.name));
      const missing = spec.fields.filter(field => !have.has(field.name)).map(field => ({ ...field, mode: 'NULLABLE' }));
      if (missing.length) await table.setMetadata({ schema: { fields: [...(metadata.schema?.fields || []), ...missing] } });
      if (JSON.stringify(metadata.clustering?.fields || []) !== JSON.stringify(spec.clustering)) await table.setMetadata({ clustering: { fields: spec.clustering } });
    }
    const view = dataset.table(`${name}_dedup`);
    const [viewExists] = await view.exists();
    if (!viewExists) {
      await dataset.createTable(`${name}_dedup`, { view: { query: dedupViewSql(name, { projectId, datasetId }), useLegacySql: false }, description: `${name}, one row per dedup_key (the first one loaded).` });
    }
  }
}

/** Every table and view as this build sets them up. */
function currentTables() {
  const tables = {};
  for (const [name, spec] of Object.entries(BIGQUERY_TABLES)) {
    tables[name] = { fields: structuredClone(spec.fields), clustering: [...spec.clustering], partitioning: { type: 'DAY', field: 'recorded_at' } };
    tables[`${name}_dedup`] = { view: dedupViewSql(name, DEST) };
  }
  return tables;
}

/** Starting points: a new project, today's dataset, and datasets an older build left behind. */
function startingStates() {
  const full = currentTables();
  const olderColumns = structuredClone(full);
  olderColumns.folder_files.fields = olderColumns.folder_files.fields.filter(field => !['base_sha256', 'segment_offset'].includes(field.name));
  const olderClustering = structuredClone(full);
  olderClustering.listing_events.clustering = ['source_id'];
  const missingTable = structuredClone(full);
  delete missingTable.hot_board_records;
  delete missingTable.hot_board_records_dedup;
  const missingViews = structuredClone(full);
  for (const name of BIGQUERY_TABLE_NAMES.slice(0, 3)) delete missingViews[`${name}_dedup`];
  return {
    'no dataset': { dataset: false, tables: {} },
    'empty dataset': { dataset: true, tables: {} },
    'everything set up': { dataset: true, tables: full },
    'columns from an older build': { dataset: true, tables: olderColumns },
    'clustering from an older build': { dataset: true, tables: olderClustering },
    'a table and its view missing': { dataset: true, tables: missingTable },
    'views missing': { dataset: true, tables: missingViews },
  };
}

const sortedMutations = list => list.map(item => JSON.stringify(item)).sort();

async function withOutbox(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-ensure-'));
  try {
    configureBigQueryOutbox({ root: dir });
    return await fn(dir);
  } finally {
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export default [{
  name: 'bigquery ensureTables: the parallel setup makes the same tables, views, columns and clustering as the serial one, from every starting point',
  async run() {
    for (const [label, start] of Object.entries(startingStates())) {
      const reference = fakeDataset(start);
      await serialReferenceSetup(reference);
      const parallel = fakeDataset(start);
      await createBigQueryClient({ destination: DEST, bigquery: parallel, schemaStore: null }).ensureTables();
      assert.deepEqual(parallel.state, reference.state, `${label}: same end state`);
      assert.deepEqual(sortedMutations(parallel.mutations), sortedMutations(reference.mutations), `${label}: the same creates and updates`);
      assert.equal(parallel.log.filter(item => item.startsWith('table.exists')).length, 0, `${label}: one list call replaces every exists()`);
      assert.equal(parallel.log.filter(item => item === 'dataset.getTables').length, 1, `${label}: one list call`);
    }
    // Run again on the result: nothing more to do, for both.
    const settled = fakeDataset({ dataset: true, tables: currentTables() });
    await createBigQueryClient({ destination: DEST, bigquery: settled, schemaStore: null }).ensureTables();
    assert.deepEqual(settled.mutations, []);
  },
}, {
  name: 'bigquery ensureTables: the slow path takes about three round trips, not 31 serial calls (timing)',
  async run() {
    const latency = 40;
    const reference = fakeDataset({ latency, dataset: true, tables: currentTables() });
    let started = performance.now();
    await serialReferenceSetup(reference);
    const serialMs = performance.now() - started;
    assert.equal(reference.log.length, 31, 'the old setup: 1 + 3 x 10 serial calls');
    assert.ok(serialMs >= 31 * latency * 0.95, `serial setup took ${Math.round(serialMs)} ms`);

    // Today's dataset: exists, list, then the ten getMetadata calls at once.
    const parallel = fakeDataset({ latency, dataset: true, tables: currentTables() });
    started = performance.now();
    await createBigQueryClient({ destination: DEST, bigquery: parallel, schemaStore: null }).ensureTables();
    const parallelMs = performance.now() - started;
    assert.equal(parallel.log.length, 2 + BIGQUERY_TABLE_NAMES.length);
    assert.ok(parallelMs < 3 * latency + 100, `parallel setup took ${Math.round(parallelMs)} ms (3 round trips of ${latency} ms)`);
    assert.ok(parallelMs < serialMs / 5, `parallel ${Math.round(parallelMs)} ms vs serial ${Math.round(serialMs)} ms`);

    // A new project: dataset create, list, table creates in parallel, then the views in parallel.
    const fresh = fakeDataset({ latency, dataset: false, tables: {} });
    started = performance.now();
    await createBigQueryClient({ destination: DEST, bigquery: fresh, schemaStore: null }).ensureTables();
    const freshMs = performance.now() - started;
    assert.equal(Object.keys(fresh.state.tables).length, 2 * BIGQUERY_TABLE_NAMES.length);
    assert.ok(freshMs < 5 * latency + 100, `setup from nothing took ${Math.round(freshMs)} ms (5 round trips)`);
  },
}, {
  name: 'bigquery ensureTables: a stored schema version skips every BigQuery call; a new start after the setup is instant (timing)',
  async run() {
    await withOutbox(async (dir) => {
      resetBigQueryTimings();
      const latency = 40;
      const first = fakeDataset({ latency, dataset: true, tables: currentTables() });
      await createBigQueryClient({ destination: DEST, bigquery: first }).ensureTables();
      const stored = await readBigQuerySchemaVersions();
      const version = bigQuerySchemaVersion(DEST);
      assert.equal(stored.projectId, 'p');
      assert.equal(stored.datasetId, 'd');
      assert.ok(Number.isFinite(stored.versions[version]), 'the version is stored after a successful setup');
      assert.ok(fs.existsSync(path.join(dir, 'bigquery-outbox', 'bigquery-schema.json')));
      assert.deepEqual(fs.readdirSync(path.join(dir, 'bigquery-outbox')).filter(name => name.endsWith('.tmp')), [], 'written by rename, no temp file left');

      // The next start (a new client, as in a new process): no call at all.
      const next = fakeDataset({ latency, dataset: true, tables: currentTables() });
      const client = createBigQueryClient({ destination: DEST, bigquery: next });
      const started = performance.now();
      await client.ensureTables();
      const ms = performance.now() - started;
      assert.deepEqual(next.log, [], 'no BigQuery call on the fast path');
      assert.ok(ms < latency, `fast path took ${Math.round(ms)} ms`);
      await client.ensureTables();
      const setups = bigQueryTimings().events.filter(item => item.kind === 'ensure-tables');
      assert.deepEqual(setups.map(item => item.skipped === true), [false, true], 'timed once per client, the second as skipped');
      assert.match(bigQueryTimingsMarkdown(), /table setup \(ensureTables\): \d+ ms \(skipped: schema version stored\)/);
    });
  },
}, {
  name: 'bigquery ensureTables: another schema runs the setup; every ensured version is kept, so two builds do not reset each other',
  async run() {
    await withOutbox(async () => {
      const other = 'f'.repeat(64);
      await recordBigQuerySchemaVersion({ projectId: 'p', datasetId: 'd', version: other, at: 1 });
      const bq = fakeDataset({ dataset: true, tables: currentTables() });
      await createBigQueryClient({ destination: DEST, bigquery: bq }).ensureTables();
      assert.ok(bq.log.length > 0, 'a version that is not this build\'s does not skip the setup');
      const stored = await readBigQuerySchemaVersions();
      assert.deepEqual(Object.keys(stored.versions).sort(), [bigQuerySchemaVersion(DEST), other].sort(), 'both versions kept');
      const again = fakeDataset({ dataset: true, tables: currentTables() });
      await createBigQueryClient({ destination: DEST, bigquery: again }).ensureTables();
      assert.deepEqual(again.log, []);
      // A different dataset is a different version and never matches this one's file.
      const elsewhere = fakeDataset({ dataset: true, tables: {} });
      await createBigQueryClient({ destination: { ...DEST, datasetId: 'e' }, bigquery: elsewhere }).ensureTables();
      assert.ok(elsewhere.log.length > 0);
      // The version follows the specs: a changed column gives a new one.
      const changed = structuredClone(BIGQUERY_TABLES);
      changed.records = { ...changed.records, fields: [...changed.records.fields, { name: 'extra', type: 'STRING', mode: 'NULLABLE' }] };
      assert.notEqual(bigQuerySchemaVersion(DEST, changed), bigQuerySchemaVersion(DEST));
      assert.equal(bigQuerySchemaVersion(DEST), bigQuerySchemaVersion({ ...DEST }), 'stable');
    });
  },
}, {
  name: 'bigquery ensureTables: a failed setup stores no version and is run again; a create another app finished first counts as done',
  async run() {
    await withOutbox(async () => {
      let failing = true;
      const bq = fakeDataset({ dataset: true, tables: currentTables(), onCall: (name, detail) => { if (failing && name === 'table.getMetadata' && detail === 'records') throw new Error('backend down'); } });
      const client = createBigQueryClient({ destination: DEST, bigquery: bq });
      await assert.rejects(client.ensureTables(), /backend down/);
      assert.equal(await readBigQuerySchemaVersions(), null, 'no version after a failure');
      failing = false;
      await client.ensureTables();
      assert.ok((await readBigQuerySchemaVersions()).versions[bigQuerySchemaVersion(DEST)]);

      // Two apps race: the table appears between the list and the create.
      const raced = fakeDataset({ dataset: true, tables: {} });
      const realDataset = raced.dataset;
      raced.dataset = () => {
        const dataset = realDataset();
        const list = dataset.getTables;
        dataset.getTables = async () => {
          const result = await list();
          raced.state.tables.records = { fields: structuredClone(BIGQUERY_TABLES.records.fields), clustering: [...BIGQUERY_TABLES.records.clustering], partitioning: { type: 'DAY', field: 'recorded_at' } };
          return result;
        };
        return dataset;
      };
      await createBigQueryClient({ destination: DEST, bigquery: raced, schemaStore: null }).ensureTables();
      assert.deepEqual(raced.state, fakeDataset({ dataset: true, tables: currentTables() }).state);
    });
  },
}, {
  name: 'bigquery ensureTables: a query that finds a column missing clears the version, runs the setup and is retried once',
  async run() {
    await withOutbox(async () => {
      const version = bigQuerySchemaVersion(DEST);
      await recordBigQuerySchemaVersion({ projectId: 'p', datasetId: 'd', version });
      // The stored version says set up, but the table lacks the new columns.
      const tables = currentTables();
      tables.folder_files.fields = tables.folder_files.fields.filter(field => field.name !== 'base_sha256');
      const bq = fakeDataset({ dataset: true, tables });
      const queries = [];
      bq.createQueryJob = async (options) => {
        queries.push(options.query);
        if (!bq.state.tables.folder_files.fields.some(field => field.name === 'base_sha256')) {
          throw Object.assign(new Error('Unrecognized name: base_sha256 at [3:5]'), { code: 400, errors: [{ reason: 'invalidQuery' }] });
        }
        return [{ metadata: {}, async getMetadata() { return [{ statistics: { totalBytesProcessed: '10' } }]; }, async getQueryResults() { return [[{ ok: 1 }]]; } }];
      };
      const client = createBigQueryClient({ destination: DEST, bigquery: bq });
      await client.ensureTables();
      assert.deepEqual(bq.log, [], 'the fast path trusted the stored version');
      assert.deepEqual((await client.query({ query: '-- files:versions\nSELECT base_sha256 FROM t' })).rows, [{ ok: 1 }]);
      assert.equal(queries.length, 2, 'retried once');
      assert.ok(bq.state.tables.folder_files.fields.some(field => field.name === 'base_sha256'), 'the setup added the column');
      assert.ok((await readBigQuerySchemaVersions()).versions[version], 'the version is stored again after the setup');

      // An unrelated failure is not retried.
      const plain = fakeDataset({ dataset: true, tables: currentTables() });
      let tries = 0;
      plain.createQueryJob = async () => { tries += 1; throw new Error('no route'); };
      await assert.rejects(createBigQueryClient({ destination: DEST, bigquery: plain }).query({ query: 'SELECT 1' }), /no route/);
      assert.equal(tries, 1);
      assert.equal(isMissingSchemaError({ message: 'Not found: Job p:US.abc' , errors: [{ reason: 'notFound' }] }), false, 'a missing job is not a missing table');
      assert.equal(isMissingSchemaError({ message: 'Not found: Table p:d.hot_board_records was not found in location US' }), true);
      // A missing column in a load is repaired by the setup; a changed type or mode is not, and must not clear the stored versions.
      assert.equal(isMissingSchemaError({ message: 'Provided Schema does not match Table p:d.folder_files. Cannot add fields (field: base_sha256)' }), true);
      assert.equal(isMissingSchemaError({ message: 'Provided Schema does not match Table p:d.folder_files. Field size_bytes has changed type from STRING to INTEGER' }), false);
      assert.equal(isMissingSchemaError({ message: 'Provided Schema does not match Table p:d.records. Field store has changed mode from REQUIRED to NULLABLE' }), false);
    });
  },
}, {
  name: 'bigquery ensureTables: a load that finds its table missing runs the setup and loads once more under a new job id',
  async run() {
    await withOutbox(async () => {
      await recordBigQuerySchemaVersion({ projectId: 'p', datasetId: 'd', version: bigQuerySchemaVersion(DEST) });
      const tables = currentTables();
      delete tables.records;
      delete tables.records_dedup;
      const bq = fakeDataset({ dataset: true, tables });
      const jobs = new Map();
      const loads = [];
      const realDataset = bq.dataset;
      bq.dataset = () => {
        const dataset = realDataset();
        const realTable = dataset.table;
        dataset.table = name => ({
          ...realTable(name),
          createLoadJob: async (_file, metadata) => {
            loads.push(metadata.jobId);
            jobs.set(metadata.jobId, bq.state.tables[name]
              ? { status: { state: 'DONE' }, statistics: { load: { outputRows: '2' } } }
              : { status: { state: 'DONE', errorResult: { reason: 'notFound', message: `Not found: Table p:d.${name}` } } });
            return [{ id: metadata.jobId }];
          },
        });
        return dataset;
      };
      bq.job = id => ({ getMetadata: async () => [jobs.get(id)] });
      const client = createBigQueryClient({ destination: DEST, bigquery: bq });
      assert.deepEqual(await client.load({ table: 'records', filePath: '/x', jobId: 'outbox_records_abc_0' }), { ok: true, outputRows: 2, badRecords: 0 });
      assert.deepEqual(loads, ['outbox_records_abc_0', 'outbox_records_abc_0_schema']);
      assert.ok(bq.state.tables.records && bq.state.tables.records_dedup, 'the setup created the table and its view');
    });
  },
}, {
  name: 'bigquery ensureTables: a record set open sets the tables up before its first read',
  async run() {
    await withOutbox(async () => {
      const order = [];
      const client = {
        tableRef: name => `\`p.d.${name}\``,
        async ensureTables() { order.push('ensureTables'); },
        async query({ query }) { order.push(query.split('\n')[0]); return { rows: [] }; },
        async queryPages({ query, onPage }) { order.push(query.split('\n')[0]); await onPage([]); return { rows: 0, bytesProcessed: 0 }; },
      };
      await readBigQueryRecordSet({ store: 'role-screen-verdicts', scope: '' }, { client });
      assert.equal(order[0], 'ensureTables');
      assert.equal(order[1], '-- hot_records:generations');
    });
  },
}];
