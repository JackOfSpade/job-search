// BigQuery query shape (docs/bigquery-storage-design.md, "Schema review
// 2026-11-27"; docs/bigquery-free-tier-report.md 4.3): readers dedup on the
// base table with QUALIFY instead of reading a *_dedup view, folder stores live
// in folder_files, the client's caps and dry runs, and one confirmation query
// per normal push. The reference evaluator below gives the old view semantics
// (dedup every row by key, first ingested wins, then filter) and the new ones
// (filter on what the SQL puts before the QUALIFY, dedup, then filter on what
// it puts after), reading which column sits where from the real SQL text.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBigQueryRow, configureBigQueryOutbox, enqueueBigQueryRows, flushBigQueryBuffer, flushBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { fileRows } from '../../shared/electron/bigquery/bigQueryMirror.js';
import { BIGQUERY_TABLES, FOLDER_FILES_TABLE, bigQueryTableForRow } from '../../shared/electron/bigquery/bigQueryTables.js';
import { BigQuery, BigQueryDate, BigQueryTimestamp } from '@google-cloud/bigquery';
import { bindTypedParams, createBigQueryClient, DEFAULT_MAX_BYTES_BILLED, FOLDER_CONTENTS_MAX_BYTES_BILLED, MANUAL_MAX_BYTES_BILLED } from '../../shared/electron/bigquery/bigQueryClient.js';
import { LISTING_ARCHIVE_SQL, LISTING_COVERAGE_SQL, onArchiveAppend, queryListingArchive, queryListingCoverage, queryListingCoverageSnapshot } from '../../shared/electron/bigquery/listingArchiveStore.js';
import { openBigQueryFolder, releaseBigQueryFolder, folderQueries, lazyFolderQueries } from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { forgetBigQueryRecordSet, openBigQueryRecordSet, releaseBigQueryRecordSet } from '../../shared/electron/bigquery/bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from '../../shared/electron/bigquery/roleScreenVerdictRecordSet.js';
import { ROLE_SCREEN_VERDICT_FILE_VERSION } from '../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { buildListingRecord, buildTombstoneRecord } from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';
import { fakeHotBigQuery } from './bigquery-record-set.js';
import { USAGE_ROWS_SQL, parseJsonl, readBigQueryUsageRows, summarizeAiSpend } from '../ai-spend-report.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-query-shape-'));
const ms = value => Date.parse(value);

// ---------------------------------------------------------------- reference evaluator

/** One row per dedup_key: the first ingested (fixtures never tie within a key). */
function dedupFirst(rows) {
  const best = new Map();
  for (const row of rows) {
    const current = best.get(row.dedup_key);
    if (!current || ms(row.ingested_at) < ms(current.ingested_at)) best.set(row.dedup_key, row);
  }
  return [...best.values()];
}

/** The SQL's predicate text before the QUALIFY (inner WHERE) and after it (outer WHERE). */
function predicateSides(sql) {
  const at = sql.indexOf('QUALIFY');
  assert.ok(at > 0, 'the query dedups with QUALIFY');
  const before = sql.slice(0, at);
  const inner = before.slice(before.lastIndexOf('WHERE'));
  const after = sql.slice(at);
  const outerAt = after.indexOf('WHERE');
  const outer = outerAt < 0 ? '' : after.slice(outerAt, after.search(/\bORDER BY\b/) > outerAt ? after.search(/\bORDER BY\b/) : undefined);
  return { inner: before.lastIndexOf('WHERE') < 0 ? '' : inner, outer };
}

/**
 * `predicates`: column -> (row, params) => boolean, one per filtered column.
 * Old: dedup all rows, then every predicate. New: the predicates whose column
 * the SQL names before the QUALIFY, dedup, then the rest. Each column must be
 * named on exactly one side.
 */
function evaluate(sql, rows, predicates, params, order) {
  const { inner, outer } = predicateSides(sql);
  const named = (text, column) => new RegExp(`\\b${column}\\b`).test(text);
  const innerCols = Object.keys(predicates).filter(column => named(inner, column));
  const outerCols = Object.keys(predicates).filter(column => named(outer, column));
  for (const column of Object.keys(predicates)) assert.ok(innerCols.includes(column) || outerCols.includes(column), `${column} is filtered somewhere`);
  const all = (row, columns) => columns.every(column => predicates[column](row, params));
  const sorted = list => [...list].sort(order).map(row => row.dedup_key);
  const oldRows = dedupFirst(rows).filter(row => all(row, Object.keys(predicates)));
  const newRows = dedupFirst(rows.filter(row => all(row, innerCols))).filter(row => all(row, outerCols));
  return { old: sorted(oldRows), new: sorted(newRows), innerCols, outerCols };
}

const iso = n => new Date(Date.UTC(2026, 10, 1) + n * 3600000).toISOString();
const DAY = n => new Date(Date.UTC(2026, 10, n)).toISOString().slice(0, 10);

// The usage log in `records`: duplicates in both ingest orders by two apps, another store, a key re-mirrored on two days.
const usageFixture = () => {
  const row = (key, ingested, extra) => ({ dedup_key: key, ingested_at: iso(ingested), recorded_at: iso(extra.recorded ?? 0), store: 'claude-task-usage', app: 'job-search', ...extra });
  return [
    row('u1', 10, { app: 'job-search', recorded: 1, payload: { at: iso(1), task: 'screen', model: 'opus', effort: 'low', costUsd: 0.5 } }),
    row('u1', 11, { app: 'job-board', recorded: 1, payload: { at: iso(1), task: 'screen', model: 'opus', effort: 'low', costUsd: 0.5 } }),
    row('u2', 21, { app: 'job-search', recorded: 2, payload: { at: iso(2), task: 'research', stage: 'read', model: 'sonnet', costUsd: null } }),
    row('u2', 20, { app: 'job-board', recorded: 2, payload: { at: iso(2), task: 'research', stage: 'read', model: 'sonnet', costUsd: null } }),
    // Re-mirrored on a later day: the first load wins, with its own recorded_at.
    row('u3', 30, { app: 'job-search', recorded: 3, payload: { at: iso(3), task: 5, stage: 7, model: { m: null }, effort: 'high', costUsd: '1' } }),
    row('u3', 30 + 48, { app: 'job-search', recorded: 3 + 48, payload: { at: iso(3), task: 5, stage: 7, model: { m: null }, effort: 'high', costUsd: '1' } }),
    row('u4', 40, { app: 'job-board', recorded: 4, payload: { at: 'not a time', task: 'answer', costUsd: 2 } }),
    row('u5', 50, { app: 'job-search', recorded: 5, payload: 'not an object' }),
    row('o1', 5, { store: 'records-other', app: 'job-search', recorded: 0, payload: { at: iso(0), task: 'other-store', costUsd: 9 } }),
  ];
};

// Archive rows as rowFor writes them (recorded_at = scraped_at). a1 is one recordId published under two search keys.
const archiveFixture = () => {
  const row = (key, ingested, scraped, extra) => ({ dedup_key: key, ingested_at: iso(ingested), scraped_at: iso(scraped), recorded_at: iso(scraped), record_kind: 'card', search_key: 'A', record: { recordId: key }, ...extra });
  return [
    row('a1', 100, 24, { search_key: 'A' }),
    row('a1', 101, 24, { search_key: 'B' }),
    row('a2', 102, 30, { record_kind: 'tombstone' }),
    row('a3', 104, 60, { record_kind: 'detail' }),
    row('a3', 103, 60, { record_kind: 'detail' }),
    row('a4', 105, 24 * 40, {}),
    row('a5', 106, 31, { search_key: 'B' }),
    row('a6', 108, 33, { record_kind: 'card' }),
    row('a6', 107, 33, { record_kind: 'detail' }),
  ];
};

const archivePredicates = {
  search_key: (row, p) => row.search_key === p.searchKey,
  scraped_at: (row, p) => (!p.from || ms(row.scraped_at) >= ms(p.from)) && (!p.to || ms(row.scraped_at) < ms(p.to) + 86400000),
  recorded_at: (row, p) => (!p.from || ms(row.recorded_at) >= ms(p.from)) && (!p.to || ms(row.recorded_at) < ms(p.to) + 86400000),
  record_kind: (row, p) => !p.kinds.length || p.kinds.includes(row.record_kind),
};

// Coverage claims and sightings: a claim loaded twice by writers in two time zones (different covered_to, one recordId).
const coverageFixture = () => {
  const row = (key, ingested, extra) => ({ dedup_key: key, ingested_at: iso(ingested), search_key: 'A', covered_from: null, covered_to: null, record: { recordId: key }, ...extra });
  return [
    row('c1', 200, { covered_from: DAY(1), covered_to: DAY(7) }),
    row('c1', 201, { covered_from: DAY(1), covered_to: DAY(8) }),
    row('c2', 203, { covered_from: DAY(10), covered_to: DAY(12) }),
    row('c2', 202, { covered_from: DAY(9), covered_to: DAY(12) }),
    row('c3', 204, { search_key: 'B', covered_from: DAY(1), covered_to: DAY(30) }),
    row('s1', 205, { recordType: 'sighting' }),
  ];
};

const coveragePredicates = {
  search_key: (row, p) => row.search_key === p.searchKey,
  covered_to: (row, p) => !p.from || (row.covered_to !== null && row.covered_to >= p.from),
  covered_from: (row, p) => !p.to || (row.covered_from !== null && row.covered_from <= p.to),
};

const byTime = column => (a, b) => ms(a[column]) - ms(b[column]) || (a.dedup_key < b.dedup_key ? -1 : 1);

// The usage-read projection: JSON_OBJECT of the six paths, then JSON_STRIP_NULLS (a SQL NULL path and a JSON null both go).
function stripNulls(value) {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return value.map(stripNulls).filter(item => item !== undefined);
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) { const kept = stripNulls(item); if (kept !== undefined) out[key] = kept; }
    return out;
  }
  return value;
}
const projectUsage = (payload) => {
  const at = key => (payload && typeof payload === 'object' && !Array.isArray(payload) ? payload[key] : undefined);
  return JSON.stringify(stripNulls({ at: at('at'), task: at('task'), stage: at('stage'), model: at('model'), effort: at('effort'), costUsd: at('costUsd') }) ?? {});
};

// ---------------------------------------------------------------- source scans

const CODE_DIRS = ['shared', 'apps', 'scripts'];
function codeFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'dist' || entry.name === 'build' || entry.name === 'release') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(c|m)?js$/.test(entry.name)) out.push(full);
    }
  };
  for (const dir of CODE_DIRS) walk(path.join(REPO, dir));
  return out.filter(file => !file.includes(`${path.sep}scripts${path.sep}tests${path.sep}`) && !/\.test\.m?js$/.test(file));
}
const BIGQUERY_CODE = /bigQuery|bigquery|ai-spend-report|listingArchive|boardListing/;

// ---------------------------------------------------------------- folder fake

function fakeFolderBigQuery() {
  const rows = [];
  const queries = [];
  return {
    rows,
    queries,
    tableRef: table => `\`${table}\``,
    async load({ table, filePath }) {
      rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => ({ ...JSON.parse(line), _table: table })));
      return { ok: true };
    },
    async query({ query, params }) {
      queries.push({ kind: query.split('\n')[0], query });
      const mine = rows.filter(row => row._table === FOLDER_FILES_TABLE && row.store === params.store);
      if (query.includes('UNNEST(@keys)')) return { rows: mine.filter(row => params.keys.includes(row.dedup_key)).map(row => ({ dedup_key: row.dedup_key })) };
      if (query.startsWith('-- files:contents')) return { rows: mine.filter(row => params.shas.includes(row.content_sha256)) };
      return { rows: mine.map(row => { const meta = { ...row }; delete meta.content; return meta; }) };
    },
  };
}

async function withOutbox(fn) {
  const dir = scratch();
  let clock = 1800000000000;
  try {
    configureBigQueryOutbox({ root: path.join(dir, 'shared'), app: 'test', now: () => (clock += 1000) });
    return await fn(dir, () => (clock += 1000));
  } finally {
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export default [{
  name: 'query shape: the usage read returns the rows the records_dedup view returned, for every app filter',
  async run() {
    const rows = usageFixture();
    const predicates = { store: row => row.store === 'claude-task-usage', app: (row, p) => p.app === null || row.app === p.app };
    for (const app of [null, 'job-search', 'job-board', 'nobody']) {
      const result = evaluate(USAGE_ROWS_SQL('`records`'), rows, predicates, { app }, byTime('recorded_at'));
      assert.deepEqual(result.innerCols, ['store']);
      assert.deepEqual(result.outerCols, ['app'], 'app is not in dedup_key, so it filters after the dedup');
      assert.deepEqual(result.new, result.old, `app ${app}`);
    }
    // The fixture does tell the shapes apart: app before the QUALIFY would return u1 for job-board.
    const wrong = dedupFirst(rows.filter(row => row.store === 'claude-task-usage' && row.app === 'job-board')).map(row => row.dedup_key).sort();
    const right = dedupFirst(rows).filter(row => row.store === 'claude-task-usage' && row.app === 'job-board').map(row => row.dedup_key).sort();
    assert.notDeepEqual(wrong, right);
  },
}, {
  name: 'query shape: summarizeAiSpend gives the same summary over the projected usage rows as over whole payloads',
  async run() {
    const winners = dedupFirst(usageFixture()).filter(row => row.store === 'claude-task-usage').sort(byTime('recorded_at'));
    const now = Date.UTC(2026, 10, 27);
    const whole = parseJsonl(winners.map(row => JSON.stringify(row.payload)).join('\n'));
    const projected = parseJsonl(winners.map(row => projectUsage(row.payload)).join('\n'));
    assert.equal(projected.length, winners.length, 'every winner is an object row, even a non-object payload');
    assert.deepEqual(summarizeAiSpend({ usageRows: projected, now }), summarizeAiSpend({ usageRows: whole, now }));
    // And through readBigQueryUsageRows, with the client answering the projected rows.
    const seen = [];
    const client = { tableRef: name => `\`p.d.${name}\``, async query(options) { seen.push(options); return { rows: winners.map(row => ({ row: projectUsage(row.payload) })) }; } };
    const read = await readBigQueryUsageRows({ app: 'job-board', client });
    assert.deepEqual(summarizeAiSpend({ usageRows: read, now }), summarizeAiSpend({ usageRows: whole, now }));
    assert.match(seen[0].query, /FROM `p\.d\.records`/);
    assert.deepEqual(seen[0].params, { app: 'job-board' });
    assert.equal(seen[0].maximumBytesBilled, undefined, 'the default 2 GiB cap');
  },
}, {
  name: 'query shape: the archive and coverage rehydrates return the rows the *_dedup views returned',
  async run() {
    const archive = archiveFixture();
    for (const params of [
      { searchKey: 'A', from: null, to: null, kinds: [] },
      { searchKey: 'B', from: null, to: null, kinds: [] },
      { searchKey: 'A', from: DAY(2), to: DAY(3), kinds: [] },
      { searchKey: 'A', from: DAY(1), to: DAY(2), kinds: ['detail'] },
      { searchKey: 'A', from: DAY(1), to: null, kinds: ['card', 'tombstone'] },
    ]) {
      const result = evaluate(LISTING_ARCHIVE_SQL('`listing_archive`'), archive, archivePredicates, params, byTime('scraped_at'));
      assert.deepEqual(result.innerCols, ['recorded_at'], 'only the hashed time bounds sit before the dedup');
      assert.deepEqual(result.new, result.old, JSON.stringify(params));
    }
    const coverage = coverageFixture();
    const coverageOrder = (a, b) => String(a.covered_from).localeCompare(String(b.covered_from)) || String(a.covered_to).localeCompare(String(b.covered_to)) || a.dedup_key.localeCompare(b.dedup_key);
    for (const params of [
      { searchKey: 'A', from: null, to: null },
      { searchKey: 'A', from: DAY(8), to: null },
      { searchKey: 'A', from: null, to: DAY(9) },
      { searchKey: 'B', from: DAY(2), to: DAY(3) },
    ]) {
      const result = evaluate(LISTING_COVERAGE_SQL('`listing_coverage`'), coverage, coveragePredicates, params, coverageOrder);
      assert.deepEqual(result.innerCols, ['search_key']);
      assert.deepEqual(result.new, result.old, JSON.stringify(params));
    }
    // The fixtures tell the shapes apart: covered_to before the dedup would return c1 for from=DAY(8).
    const wrong = dedupFirst(coverage.filter(row => row.search_key === 'A' && row.covered_to >= DAY(8))).map(row => row.dedup_key);
    assert.ok(wrong.includes('c1'));
    // Through the module: base table, no view, exact params.
    const seen = [];
    const client = { tableRef: name => `\`p.d.${name}\``, async query(options) { seen.push(options); return { rows: [] }; } };
    await queryListingArchive({ searchKey: 'A', from: '2026-11-01', to: '2026-11-02', client });
    await queryListingCoverage({ searchKey: 'A', client });
    assert.match(seen[0].query, /FROM `p\.d\.listing_archive`\n/);
    assert.match(seen[1].query, /FROM `p\.d\.listing_coverage`\n/);
  },
}, {
  name: 'query shape: the facts behind the pushed-down filters hold (recorded_at is scraped_at; a listing id holds its read time, not its search key)',
  async run() {
    await withOutbox(async (dir) => {
      const records = [
        { recordId: 'rec-aaaaaaaa', kind: 'card', platform: 'indeed', searchKey: 'A', listingKey: 'k', scrapedAt: '2026-11-03T04:05:06.789Z' },
        { recordId: 'rec-bbbbbbbb', kind: 'coverage', recordType: 'sighting', platform: 'indeed', searchKey: 'A', listingKey: 'k', scrapedAt: '2026-11-03T00:00:00.000Z' },
        { recordId: 'rec-cccccccc', kind: 'coverage', recordType: 'claim', platform: 'indeed', searchKey: 'A', coveredFrom: '2026-10-27', coveredTo: '2026-11-02', scrapedAt: '2026-11-03T00:00:00.000Z' },
      ];
      assert.equal(onArchiveAppend(records), 3);
      await flushBigQueryBuffer();
      for (const table of ['listing_archive', 'listing_coverage']) {
        for (const line of fs.readFileSync(path.join(dir, 'shared', 'bigquery-outbox', 'open', `${table}.ndjson`), 'utf8').split('\n').filter(Boolean)) {
          const row = JSON.parse(line);
          assert.equal(row.recorded_at, row.scraped_at, `${table} rows are partitioned by their scrape time`);
        }
      }
    });
    const job = { source: 'indeed', jobkey: 'abc123', title: 'Welder', company: 'Acme', url: 'https://www.indeed.com/viewjob?jk=abc123', snippet: 'x' };
    const at = Date.UTC(2026, 10, 3, 4, 5, 6);
    const one = buildListingRecord(job, { searchKey: 'A', readAt: at });
    assert.ok(one, 'the fixture job is archivable');
    assert.notEqual(buildListingRecord(job, { searchKey: 'A', readAt: at + 1 }).recordId, one.recordId, 'the read time is in the id');
    assert.equal(buildListingRecord(job, { searchKey: 'B', readAt: at }).recordId, one.recordId, 'the search key is not, so it filters after the dedup');
    const tomb = buildTombstoneRecord(job, { reason: 'official-closed-ats', at });
    assert.notEqual(buildTombstoneRecord(job, { reason: 'official-closed-ats', at: at + 1 }).recordId, tomb.recordId);
  },
}, {
  name: 'query shape: the coverage sightings read is bounded by its starts’ own days',
  async run() {
    const seen = [];
    const claims = [
      { recordId: 'claim-1', walkStartedAt: '2026-11-05T10:00:00.000Z' },
      { recordId: 'claim-2', walkStartedAt: '2026-11-02T08:00:00.000Z' },
      { recordId: 'claim-3', walkStartedAt: '2026-11-09T23:59:59.999Z' },
    ];
    const client = {
      tableRef: name => `\`p.d.${name}\``,
      async query(options) { seen.push(options); return { rows: options.query.includes('covered_from IS NOT NULL') ? claims.map(claim => ({ record: JSON.stringify(claim) })) : [] }; },
    };
    const result = await queryListingCoverageSnapshot({ platform: 'indeed', searchKeys: ['A'], client });
    assert.equal(result.ok, true);
    const sightings = seen[1];
    assert.match(sightings.query, /AND recorded_at BETWEEN TIMESTAMP\(@startLo\) AND TIMESTAMP\(@startHi\)/);
    assert.deepEqual([sightings.params.startLo, sightings.params.startHi], ['2026-11-02T08:00:00.000Z', '2026-11-09T23:59:59.999Z']);
    // recorded_at = scraped_at, so the bound keeps exactly the rows `scraped_at IN starts` keeps.
    const starts = sightings.params.starts;
    for (const scraped of [...starts, '2026-11-01T00:00:00.000Z', '2026-11-10T00:00:00.000Z']) {
      const inStarts = starts.includes(scraped);
      const inBounds = scraped >= sightings.params.startLo && scraped <= sightings.params.startHi;
      assert.ok(!inStarts || inBounds, `${scraped} kept by IN is kept by the bound`);
    }
    assert.equal(sightings.maximumBytesBilled, 5 * 1024 ** 3, 'the snapshot keeps its own 5 GiB cap');
  },
}, {
  name: 'query shape: no runtime query reads a *_dedup view; the usage app filter sits after the QUALIFY; listing reads carry recorded_at',
  async run() {
    const offenders = [];
    for (const file of codeFiles()) {
      const rel = path.relative(REPO, file);
      if (rel === path.join('shared', 'electron', 'bigquery', 'bigQueryClient.js') || rel === path.join('shared', 'electron', 'bigquery', 'bigQueryTables.js')) continue; // they create the views
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(/[A-Za-z}`]_dedup(?![A-Za-z0-9])/g)) offenders.push(`${rel}: ${text.slice(Math.max(0, match.index - 30), match.index + 10).replace(/\s+/g, ' ')}`);
    }
    assert.deepEqual(offenders, [], 'readers dedup on the base table with QUALIFY');
    const usage = USAGE_ROWS_SQL('`records`');
    assert.ok(usage.indexOf("store = 'claude-task-usage'") < usage.indexOf('QUALIFY'), 'the store filter prunes before the window');
    assert.ok(usage.indexOf('@app') > usage.indexOf('QUALIFY'), 'the app filter comes after it');
    assert.match(usage, /payload\.at AS j_at[\s\S]*QUALIFY/, 'JSON paths are read in the QUALIFY SELECT');
    assert.doesNotMatch(usage, /TO_JSON_STRING\(payload\)/, 'never the whole payload');
    assert.ok(LISTING_ARCHIVE_SQL('t').indexOf('recorded_at') < LISTING_ARCHIVE_SQL('t').indexOf('QUALIFY'));
    const store = fs.readFileSync(path.join(REPO, 'shared/electron/bigquery/listingArchiveStore.js'), 'utf8');
    const snapshot = store.slice(store.indexOf('export async function queryListingArchiveSnapshot'), store.indexOf('export const COVERAGE_SNAPSHOT_MAX_ROWS'));
    assert.match(snapshot, /AND \(@since IS NULL OR recorded_at >= TIMESTAMP\(@since\)\)/);
    const coverage = store.slice(store.indexOf('export async function queryListingCoverageSnapshot'));
    assert.match(coverage, /recorded_at BETWEEN TIMESTAMP\(@startLo\) AND TIMESTAMP\(@startHi\)/);
  },
}, {
  name: 'query shape: no BigQuery code deletes, truncates, drops or replaces a table',
  async run() {
    const offenders = [];
    const sql = /\bDELETE\s+FROM\b|\bTRUNCATE\s+TABLE\b|\bDROP\s+(TABLE|VIEW|SCHEMA|MATERIALIZED)\b|\bCREATE\s+OR\s+REPLACE\s+(TABLE|VIEW)\b|\bWHEN\s+MATCHED\s+THEN\s+DELETE\b/i;
    const api = /\b(table|dataset|view)\b[^;\n]*\.delete\(\s*\)|\.(deleteTable|deleteDataset)\(/;
    for (const file of codeFiles()) {
      if (!BIGQUERY_CODE.test(path.basename(file)) && !fs.readFileSync(file, 'utf8').includes('bigQueryClient')) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (sql.test(text) || api.test(text)) offenders.push(path.relative(REPO, file));
    }
    assert.deepEqual(offenders, [], 'BigQuery data is append-only');
  },
}, {
  name: 'query shape: folder rows go to folder_files with the keys they had in files; queued files rows are moved before load',
  async run() {
    const identity = { identity: { store: 'folder:x/y', relPath: 'a.txt', sha: 's', index: 0 }, recordedAt: 1800000000000, columns: { store: 'folder:x/y', rel_path: 'a.txt' } };
    assert.equal(buildBigQueryRow(FOLDER_FILES_TABLE, identity).dedup_key, buildBigQueryRow('files', identity).dedup_key);
    assert.deepEqual(BIGQUERY_TABLES.folder_files.fields, BIGQUERY_TABLES.files.fields, 'the same columns as files');
    assert.deepEqual(BIGQUERY_TABLES.folder_files.clustering, ['store', 'rel_path']);
    assert.equal(bigQueryTableForRow('files', { store: 'folder:x/y' }), FOLDER_FILES_TABLE);
    assert.equal(bigQueryTableForRow('files', { store: 'ai-test-runs' }), 'files');
    assert.equal(bigQueryTableForRow('records', { store: 'folder:x/y' }), 'records');
    await withOutbox(async (dir) => {
      const outbox = path.join(dir, 'shared', 'bigquery-outbox');
      const folderRow = fileRows('folder:x/y', 'a.txt', 'hello')[0];
      const mirrorRow = fileRows('ai-test-runs', 'run.jsonl', 'line')[0];
      enqueueBigQueryRows('files', [folderRow, mirrorRow]);
      await flushBigQueryBuffer();
      const lines = table => fs.readFileSync(path.join(outbox, 'open', `${table}.ndjson`), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line).dedup_key);
      assert.deepEqual(lines(FOLDER_FILES_TABLE), [folderRow.dedup_key], 'a folder row offered for files is queued for folder_files');
      assert.deepEqual(lines('files'), [mirrorRow.dedup_key]);
      // An older build's sealed files batch holding both kinds.
      const older = fileRows('folder:x/z', 'b.txt', 'old build')[0];
      fs.mkdirSync(path.join(outbox, 'sealed'), { recursive: true });
      fs.writeFileSync(path.join(outbox, 'sealed', 'files__2026-01-01T00-00-00-000Z__abcd.ndjson'), `${JSON.stringify(older)}\n${JSON.stringify(fileRows('ai-test-runs', 'c.jsonl', 'c')[0])}\n`);
      const loads = [];
      const result = await flushBigQueryOutbox({ force: true, loader: { async load({ table, filePath }) { loads.push({ table, keys: fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) }); return { ok: true }; } } });
      assert.equal(result.failedBatches, 0);
      const loaded = table => loads.filter(load => load.table === table).flatMap(load => load.keys);
      assert.deepEqual(loaded(FOLDER_FILES_TABLE).map(row => row.store).sort(), ['folder:x/y', 'folder:x/z']);
      assert.ok(loaded(FOLDER_FILES_TABLE).some(row => row.dedup_key === older.dedup_key), 'the moved row keeps its key');
      assert.deepEqual(loaded('files').map(row => row.store), ['ai-test-runs', 'ai-test-runs']);
      assert.deepEqual(fs.readdirSync(path.join(outbox, 'sealed')).filter(name => !name.startsWith('.')), [], 'nothing left behind');
    });
  },
}, {
  name: 'query shape: folder content reads carry their own cap (their bound grows with the whole table)',
  async run() {
    const client = { tableRef: name => name };
    const spec = { store: 'folder:x/y' };
    assert.ok(FOLDER_CONTENTS_MAX_BYTES_BILLED > MANUAL_MAX_BYTES_BILLED);
    assert.equal(folderQueries(client, spec).contents.maximumBytesBilled, FOLDER_CONTENTS_MAX_BYTES_BILLED);
    assert.equal(lazyFolderQueries(client, spec).contents.maximumBytesBilled, FOLDER_CONTENTS_MAX_BYTES_BILLED);
    assert.equal(folderQueries(client, spec).versions.maximumBytesBilled, undefined, 'metadata reads keep the default');
  },
}, {
  name: 'query shape: the client caps runtime reads at 1.5 GiB and a dry run returns its bytes without fetching job metadata',
  async run() {
    assert.equal(DEFAULT_MAX_BYTES_BILLED, 1.5 * 1024 ** 3);
    assert.equal(MANUAL_MAX_BYTES_BILLED, 5 * 1024 ** 3);
    const jobs = [];
    const bigquery = {
      async createQueryJob(options) {
        jobs.push(options);
        return [{
          metadata: { statistics: { totalBytesProcessed: options.dryRun ? '273557171' : null } },
          async getMetadata() {
            if (options.dryRun) throw Object.assign(new Error('Not found: Job'), { code: 404 });
            return [{ statistics: { totalBytesProcessed: '3329098' } }];
          },
          async getQueryResults() { return [[{ row: '{}' }]]; },
        }];
      },
    };
    const client = createBigQueryClient({ bigquery });
    assert.deepEqual(await client.query({ query: 'SELECT 1', dryRun: true }), { rows: [], bytesProcessed: 273557171 });
    assert.deepEqual(await client.query({ query: 'SELECT 1' }), { rows: [{ row: '{}' }], bytesProcessed: 3329098 });
    assert.equal(jobs[1].maximumBytesBilled, String(1.5 * 1024 ** 3));
    await client.query({ query: 'SELECT 1', maximumBytesBilled: MANUAL_MAX_BYTES_BILLED });
    assert.equal(jobs[2].maximumBytesBilled, String(5 * 1024 ** 3));
    // Manual paths pass the 5 GiB cap explicitly.
    for (const rel of ['shared/electron/bigquery/bigQueryColdMove.js', 'shared/electron/bigquery/bigQueryHotMove.js']) {
      const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
      assert.equal((text.match(/client\.query\(\{/g) || []).length, (text.match(/maximumBytesBilled: MANUAL_MAX_BYTES_BILLED/g) || []).length, `${rel}: every direct query is capped`);
    }
  },
}, {
  name: 'query shape: query() and queryPages() wrap DATE and TIMESTAMP string params, which the library otherwise binds so they match nothing',
  async run() {
    const jobs = [];
    const bigquery = {
      async createQueryJob(options) {
        jobs.push(options);
        return [{
          async getMetadata() { return [{ statistics: { totalBytesProcessed: '1' } }]; },
          async getQueryResults() { return [[{ row: '{}' }], null]; },
        }];
      },
    };
    const client = createBigQueryClient({ bigquery });
    const sql = 'SELECT 1 FROM t WHERE DATE(recorded_at) IN UNNEST(@days) AND id IN UNNEST(@ids)';
    const assertBound = (options, days) => {
      const bound = options.params.days[0];
      assert.notEqual(typeof bound, 'string');
      assert.ok(bound instanceof BigQueryDate, 'the day reaches createQueryJob as a BigQueryDate');
      assert.equal(bound.value, '2026-11-30');
      assert.deepEqual(options.params.ids, ['a']);
      assert.deepEqual(options.types, { days: ['DATE'], ids: ['STRING'] });
      assert.deepEqual(days, ['2026-11-30'], 'the caller\'s array still holds the string');
    };
    const days = ['2026-11-30'];
    const params = { days, ids: ['a'] };
    await client.query({ query: sql, params, types: { days: ['DATE'], ids: ['STRING'] } });
    assertBound(jobs[0], days);
    assert.equal(params.days, days, 'the caller\'s params object is not rewritten');
    assert.equal(typeof params.days[0], 'string');

    const pagesDays = ['2026-11-30'];
    await client.queryPages({ query: sql, params: { days: pagesDays, ids: ['a'] }, types: { days: ['DATE'], ids: ['STRING'] }, onPage: async () => {} });
    assertBound(jobs[1], pagesDays);

    const since = '2026-11-30T12:00:00.000Z';
    await client.query({ query: 'SELECT @since', params: { since, other: '2026-11-30' }, types: { since: 'TIMESTAMP', other: 'STRING' } });
    assert.ok(jobs[2].params.since instanceof BigQueryTimestamp, 'a scalar TIMESTAMP string is wrapped');
    assert.equal(jobs[2].params.since.value, since);
    assert.equal(jobs[2].params.other, '2026-11-30', 'a STRING param is untouched');

    // The helper alone: untyped params, other types, non-strings and wrapped values pass through.
    const wrapped = BigQuery.date('2026-11-30');
    const input = { untyped: '2026-11-30', wrapped, none: null, count: 3, list: [wrapped, '2026-12-01'], text: '2026-11-30' };
    const types = { wrapped: 'DATE', none: 'DATE', count: 'INT64', list: ['DATE'], text: 'STRING' };
    const output = bindTypedParams(input, types, BigQuery);
    assert.notEqual(output, input);
    assert.equal(output.untyped, '2026-11-30');
    assert.equal(output.wrapped, wrapped);
    assert.equal(output.none, null);
    assert.equal(output.count, 3);
    assert.equal(output.text, '2026-11-30');
    assert.equal(output.list[0], wrapped);
    assert.ok(output.list[1] instanceof BigQueryDate);
    assert.equal(output.list[1].value, '2026-12-01');
    assert.equal(input.list[1], '2026-12-01', 'the input array is not mutated');
    assert.equal(bindTypedParams(input, undefined, BigQuery), input, 'no types: params returned as-is');
  },
}, {
  name: 'query shape: a normal folder release and a normal record-set release each send exactly one confirmation query',
  async run() {
    await withOutbox(async (dir) => {
      const client = fakeFolderBigQuery();
      const spec = { store: 'folder:test/official-postings', dir: path.join(dir, 'Job Board', 'official-postings') };
      const options = { client, pid: 7, isAlive: () => true };
      await openBigQueryFolder(spec, options);
      fs.mkdirSync(spec.dir, { recursive: true });
      fs.writeFileSync(path.join(spec.dir, 'a.json'), '{"a":1}');
      fs.writeFileSync(path.join(spec.dir, 'b.json'), '{"b":1}');
      client.queries.length = 0;
      assert.equal((await releaseBigQueryFolder(spec, options)).outcome, 'pushed');
      assert.deepEqual(client.queries.map(query => query.kind), ['-- files:present'], 'one confirmation for the whole push');
      assert.match(client.queries[0].query, /FROM `folder_files`/);
      assert.ok(client.rows.every(row => row._table === FOLDER_FILES_TABLE));
      // The next start rebuilds from folder_files.
      await openBigQueryFolder(spec, options);
      assert.equal(fs.readFileSync(path.join(spec.dir, 'a.json'), 'utf8'), '{"a":1}');
    });
    await withOutbox(async (dir, now) => {
      const sharedRoot = path.join(dir, 'shared');
      const spec = roleScreenVerdictRecordSetSpec({ sharedRoot });
      try {
        const client = fakeHotBigQuery();
        const options = { client, pid: 8, isAlive: () => true, now };
        await openBigQueryRecordSet(spec, options);
        fs.writeFileSync(spec.file, `${JSON.stringify({ version: ROLE_SCREEN_VERDICT_FILE_VERSION, entries: [['t\u0001a', 'match', '', 5, []], ['t\u0001b', 'mismatch', '', 5, []]] })}\n`);
        client.queries.length = 0;
        assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'pushed');
        assert.deepEqual(client.queries.map(query => query.kind), ['-- hot_records:present']);
      } finally {
        forgetBigQueryRecordSet(spec);
      }
    });
  },
}];
