// Hot record sets (shared/electron/bigquery/bigQueryRecordSet.js) and the
// role-screen verdict store on top of them (docs/bigquery-storage-design.md,
// "Hot stores: BigQuery only", G0, G2 and Store 1).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureBigQueryOutbox, flushBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import {
  bigQueryRecordSetNeedsOpen,
  forgetBigQueryRecordSet,
  GENERATION_MARKER_TYPE,
  HOT_BOARD_RECORDS_TABLE,
  HOT_RECORDS_TABLE,
  isBigQueryRecordSetOpen,
  openBigQueryRecordSet,
  readBigQueryRecordSet,
  recordSetQueries,
  recordSetStateFile,
  releaseBigQueryRecordSet,
} from '../../shared/electron/bigquery/bigQueryRecordSet.js';
import { roleScreenVerdictCodec, roleScreenVerdictRecordSetSpec } from '../../shared/electron/bigquery/roleScreenVerdictRecordSet.js';
import { jobAppBigQueryFolders, jobAppBigQueryRecordSets, openBigQueryFolder, releaseBigQueryFolders } from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import { moveRoleScreenVerdictsToBigQuery } from '../../shared/electron/bigquery/bigQueryHotMove.js';
import { bigQueryMirrorDisabledByEnv } from '../../shared/electron/bigquery/bigQueryMirror.js';
import {
  __setJobRoleScreenVerdictStoreForTests,
  createJobRoleScreenVerdictStore,
  getJobRoleScreenVerdictStore,
  mergeRoleScreenVerdictDocs,
  roleScreenTargetsKey,
} from '../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { ROLE_SCREEN_VERDICT_FILE_VERSION } from '../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { BIGQUERY_TABLES } from '../../shared/electron/bigquery/bigQueryTables.js';

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-record-set-'));
const ms = value => Date.parse(value?.value ?? value);

// An in-memory `hot_records` (and `records`) table. Each query is recognised
// by its leading comment and answered the way the SQL would.
export function fakeHotBigQuery({ frozenVerdictKeys = [] } = {}) {
  const rows = [];
  const queries = [];
  const fake = {
    rows,
    queries,
    failLoad: null,
    failPresent: null,
    tableRef: table => `\`${table}\``,
    async load({ table, filePath }) {
      if (fake.failLoad) throw fake.failLoad();
      if (table === 'hot_records' || table === 'hot_board_records') rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => ({ ...JSON.parse(line), _table: table })));
      return { ok: true };
    },
    async query({ query, params }) {
      queries.push({ kind: query.split('\n')[0], params });
      // Each table answers only for its own rows.
      const table = /FROM `(\w+)`/.exec(query)?.[1];
      const mine = rows.filter(row => (row._table ?? 'hot_records') === table && row.store === params.store && (row.scope ?? '') === params.scope);
      const op = /^-- \w+:(present|generations|rebuild|newer)\b/.exec(query)?.[1];
      if (op === 'newer') {
        return { rows: [{ newer: mine.filter(row => ms(row.recorded_at) >= params.since && (row.rev > params.revMax || ms(row.recorded_at) > params.after)).length }] };
      }
      if (op === 'present') {
        if (fake.failPresent) throw fake.failPresent();
        const keys = new Set(params.keys);
        return { rows: [...new Set(mine.filter(row => keys.has(row.dedup_key) && ms(row.recorded_at) >= params.lo && ms(row.recorded_at) <= params.hi).map(row => row.dedup_key))].map(dedup_key => ({ dedup_key })) };
      }
      if (op === 'generations') {
        // As the SQL: marker columns only (no `text`), from @since on.
        assert.ok(!/\btext\b/.test(query), 'the generations query reads no text');
        const byGen = new Map();
        for (const row of mine.filter(item => item.record_type === GENERATION_MARKER_TYPE && ms(item.recorded_at) >= params.since)) {
          const current = byGen.get(row.generation);
          byGen.set(row.generation, { generation: row.generation, started_ms: Math.min(current?.started_ms ?? Infinity, row.gen_started_ms), live: Math.min(current?.live ?? Infinity, row.gen_count) });
        }
        return { rows: [...byGen.values()].sort((a, b) => b.generation - a.generation) };
      }
      if (op === 'rebuild') {
        const since = mine.filter(row => row.record_type !== GENERATION_MARKER_TYPE && ms(row.recorded_at) >= params.since);
        const groups = new Map();
        for (const row of since) {
          const key = `${row.record_type}\n${row.record_id}`;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(row);
        }
        const maxOf = field => Math.max(0, ...since.map(row => row[field] ?? 0));
        return {
          rows: [...groups.values()].map((group) => {
            const best = [...group].sort((a, b) => b.rev - a.rev || b.generation - a.generation)[0];
            return { ...best, in_gen: group.some(row => row.generation === params.gen), max_rev: maxOf('rev'), max_seq: maxOf('seq'), max_gen: maxOf('generation') };
          }),
        };
      }
      if (query.startsWith('-- records:verdict-keys')) return { rows: params.ids.filter(id => frozenVerdictKeys.includes(id)).map(record_id => ({ record_id })) };
      throw new Error(`unexpected query: ${query.split('\n')[0]}`);
    },
  };
  return fake;
}

async function withShared(fn) {
  const dir = scratch();
  const sharedRoot = path.join(dir, 'shared');
  fs.mkdirSync(sharedRoot, { recursive: true });
  let clock = 1800000000000;
  try {
    configureBigQueryOutbox({ root: sharedRoot, app: 'test', now: () => (clock += 1000) });
    return await fn({ dir, sharedRoot, spec: roleScreenVerdictRecordSetSpec({ sharedRoot }), now: () => (clock += 1000) });
  } finally {
    forgetBigQueryRecordSet(roleScreenVerdictRecordSetSpec({ sharedRoot }));
    configureBigQueryOutbox({ root: null });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const readState = spec => JSON.parse(fs.readFileSync(recordSetStateFile(spec), 'utf8'));
const writeState = (spec, mutate) => fs.writeFileSync(recordSetStateFile(spec), JSON.stringify(mutate(readState(spec))));
const keysAreUnique = rows => new Set(rows.map(row => row.dedup_key)).size === rows.length;
const dataRows = client => client.rows.filter(row => row.record_type !== GENERATION_MARKER_TYPE);

// Real screen traffic: a batch with one `now` (ties), a forgotten title, a pending mismatch.
// A replay refreshes a verdict's use time only when it is a day old (jobRoleScreenVerdicts USED_AT_REFRESH_MS).
const DAY_MS = 24 * 60 * 60 * 1000;

async function screen(store, targets, now) {
  const targetsKey = roleScreenTargetsKey(targets);
  await store.record(targetsKey, [
    { title: 'carpenter', outcome: 'mismatch', reason: 'trade', company: 'A' },
    { title: 'carpenter', outcome: 'mismatch', reason: 'trade', company: 'B' },
    { title: 'designer', outcome: 'match' },
    { title: 'nurse', outcome: 'mismatch', reason: 'clinical', company: 'C' },
    { title: 'analyst', outcome: 'match' },
  ], { now });
  return targetsKey;
}

async function lookups(store, targetsKey) {
  return [...(await store.lookup(targetsKey, ['carpenter', 'designer', 'nurse', 'analyst', 'welder'], { now: 2 * DAY_MS })).entries()];
}


// A verdict file written directly: [[id, outcome], ...] in file order.
const writeVerdicts = (spec, entries) => fs.writeFileSync(spec.file, `${JSON.stringify({ version: ROLE_SCREEN_VERDICT_FILE_VERSION, entries: entries.map(([id, outcome]) => [`t\u0001${id}`, outcome, '', 5, []]) })}\n`);
const verdictsOnDisk = spec => JSON.parse(fs.readFileSync(spec.file, 'utf8')).entries.map(row => [row[0].split('\u0001')[1], row[1]]);
const fillers = Array.from({ length: 40 }, (_, n) => [`filler-${n}`, 'match']);

export const reviewFixTests = [{
  name: 'record set: an earlier unconfirmed row stays named in pending when a release sends nothing, so a later quit writes over it',
  async run() {
    await withShared(async ({ spec, now }) => {
      const client = fakeHotBigQuery();
      const at = pid => ({ client, pid, isAlive: other => other === pid, now });
      await openBigQueryRecordSet(spec, at(1));
      writeVerdicts(spec, [...fillers, ['k', 'match']]);
      assert.equal((await releaseBigQueryRecordSet(spec, at(1))).outcome, 'pushed');
      // Session 1: k changes; the quit's load fails, so its row waits in the outbox.
      assert.equal((await openBigQueryRecordSet(spec, at(2))).source, 'bigquery');
      writeVerdicts(spec, [...fillers, ['k', 'mismatch']]);
      client.failLoad = () => new Error('network down');
      assert.equal((await releaseBigQueryRecordSet(spec, at(2))).outcome, 'kept');
      const r1 = readState(spec).pending.rows['verdict\nt\u0001k'];
      assert.ok(r1?.key);
      client.failLoad = null;
      // Session 2: k changes back; the shared quit deadline has already passed.
      assert.equal((await openBigQueryRecordSet(spec, at(3))).source, 'disk');
      writeVerdicts(spec, [...fillers, ['k', 'match']]);
      assert.equal((await releaseBigQueryRecordSet(spec, { ...at(3), deadline: Date.now() - 1 })).outcome, 'kept');
      assert.equal(readState(spec).pending.rows['verdict\nt\u0001k']?.key, r1.key, 'the queued row is still named');
      // The start-up retry loads the stale row.
      await flushBigQueryOutbox({ loader: client, force: true });
      assert.ok(client.rows.some(row => row.dedup_key === r1.key));
      // Session 3 changes nothing: the newer value is still pushed over the stale row.
      assert.equal((await openBigQueryRecordSet(spec, at(4))).source, 'disk');
      assert.equal((await releaseBigQueryRecordSet(spec, at(4))).outcome, 'pushed');
      assert.equal(fs.existsSync(spec.file), false);
      assert.equal((await openBigQueryRecordSet(spec, at(5))).source, 'bigquery');
      assert.deepEqual(verdictsOnDisk(spec), [...fillers, ['k', 'match']], 'the restart shows what the user had');
      await releaseBigQueryRecordSet(spec, at(5));
    });
  },
}, {
  name: 'record set: a record added unconfirmed and removed in a quit that sent nothing gets its tombstone later',
  async run() {
    await withShared(async ({ spec, now }) => {
      const client = fakeHotBigQuery();
      const at = pid => ({ client, pid, isAlive: other => other === pid, now });
      await openBigQueryRecordSet(spec, at(1));
      writeVerdicts(spec, fillers);
      await releaseBigQueryRecordSet(spec, at(1));
      await openBigQueryRecordSet(spec, at(2));
      writeVerdicts(spec, [...fillers, ['j', 'match']]);
      client.failLoad = () => new Error('network down');
      assert.equal((await releaseBigQueryRecordSet(spec, at(2))).outcome, 'kept');
      client.failLoad = null;
      await openBigQueryRecordSet(spec, at(3));
      writeVerdicts(spec, fillers);
      assert.equal((await releaseBigQueryRecordSet(spec, { ...at(3), deadline: Date.now() - 1 })).outcome, 'kept');
      await flushBigQueryOutbox({ loader: client, force: true });
      await openBigQueryRecordSet(spec, at(4));
      assert.equal((await releaseBigQueryRecordSet(spec, at(4))).outcome, 'pushed');
      assert.equal(client.rows.filter(row => row.deleted && row.record_id === 't\u0001j').length, 1, 'j is tombstoned');
      await openBigQueryRecordSet(spec, at(5));
      assert.deepEqual(verdictsOnDisk(spec), fillers, 'j does not come back after restart');
      await releaseBigQueryRecordSet(spec, at(5));
    });
  },
}, {
  name: 'record set (G0.2): a file kept by an in-use release is not taken as stray by the next open',
  async run() {
    await withShared(async ({ spec, now }) => {
      const client = fakeHotBigQuery();
      const isAlive = () => true;
      await openBigQueryRecordSet(spec, { client, pid: 1, isAlive, now });
      writeVerdicts(spec, [['k', 'match']]);
      await releaseBigQueryRecordSet(spec, { client, pid: 1, isAlive, now });
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 2, isAlive, now })).source, 'bigquery');
      writeVerdicts(spec, [['j', 'match']]);
      // The other job app is starting: presence, but no lease yet.
      assert.equal((await releaseBigQueryRecordSet(spec, { client, pid: 2, isAlive, now, otherAppRunning: () => true })).outcome, 'in-use');
      assert.deepEqual(readState(spec).leases, []);
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 3, isAlive, now })).source, 'disk');
      assert.deepEqual(verdictsOnDisk(spec), [['j', 'match']], 'the forgotten verdict stays forgotten');
      await releaseBigQueryRecordSet(spec, { client, pid: 3, isAlive, now });
    });
  },
}, {
  name: 'record set (G0.2): a crash during the stray merge, before or after the merged file is written, keeps the stray records',
  async run() {
    for (const crashAfterWrite of [false, true]) {
      await withShared(async ({ spec, now }) => {
        const client = fakeHotBigQuery();
        const options = { client, pid: 51, isAlive: () => true, now };
        await openBigQueryRecordSet(spec, options);
        writeVerdicts(spec, [['a', 'match'], ['b', 'match']]);
        await releaseBigQueryRecordSet(spec, options);
        // A lease-less writer leaves a stray file.
        writeVerdicts(spec, [['welder', 'match']]);
        // The open dies at its write of the merged file (the second file step).
        let steps = 0;
        const crashing = { ...spec, fileLock: undefined, withFile: async (fn) => {
          steps += 1;
          if (steps < 2) return fn();
          if (crashAfterWrite) await fn();
          throw new Error('killed');
        } };
        await assert.rejects(openBigQueryRecordSet(crashing, options), /killed/);
        forgetBigQueryRecordSet(spec);
        assert.equal(readState(spec).hydrating?.stray, true);
        const reopened = await openBigQueryRecordSet(spec, { ...options, pid: 52 });
        assert.equal(reopened.source, 'bigquery+stray');
        assert.deepEqual(verdictsOnDisk(spec), [['a', 'match'], ['b', 'match'], ['welder', 'match']], `crash ${crashAfterWrite ? 'after' : 'before'} the write`);
        assert.equal(readState(spec).hydrating, undefined);
        await releaseBigQueryRecordSet(spec, { ...options, pid: 52 });
      });
    }
  },
}, {
  name: 'record set: the generations query reads no text and starts at the newest generation the state knows; Boards have their own table',
  async run() {
    await withShared(async ({ spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 71, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      writeVerdicts(spec, [['a', 'match'], ['b', 'match']]);
      await releaseBigQueryRecordSet(spec, { ...options, forceGeneration: true });
      const state = readState(spec);
      assert.equal(state.generation, 1);
      assert.ok(state.genStartedAt > 0);
      const marker = client.rows.find(row => row.record_type === GENERATION_MARKER_TYPE);
      assert.equal(marker.gen_started_ms, state.genStartedAt);
      assert.equal(marker.gen_count, 2);
      client.queries.length = 0;
      await openBigQueryRecordSet(spec, options);
      const generations = client.queries.find(query => query.kind === '-- hot_records:generations');
      assert.equal(generations.params.since, state.genStartedAt, 'older partitions are not read');
      assert.equal(client.queries.find(query => query.kind === '-- hot_records:rebuild').params.gen, 1);
      assert.deepEqual(verdictsOnDisk(spec), [['a', 'match'], ['b', 'match']]);
      await releaseBigQueryRecordSet(spec, options);
      // Verdicts and Boards query different tables; both tables carry the marker columns.
      const verdictQueries = recordSetQueries(client, spec);
      assert.ok(Object.values(verdictQueries).every(query => query.query.includes(`\`${HOT_RECORDS_TABLE}\``)));
      const boardQueries = recordSetQueries(client, { store: 'board-listings', scope: 'x.jsonl', table: HOT_BOARD_RECORDS_TABLE });
      assert.ok(Object.values(boardQueries).every(query => query.query.includes(`\`${HOT_BOARD_RECORDS_TABLE}\``)));
      for (const table of [HOT_RECORDS_TABLE, HOT_BOARD_RECORDS_TABLE]) {
        assert.ok(['gen_started_ms', 'gen_count'].every(name => BIGQUERY_TABLES[table].fields.some(field => field.name === name)));
      }
      assert.ok(!/JSON_VALUE\(text/.test(verdictQueries.generations.query));
      assert.match(verdictQueries.generations.query, /recorded_at >= TIMESTAMP_MILLIS\(@since\)/);
    });
  },
}];

export default [{
  name: 'record set: the verdict codec round-trips the runtime file byte for byte',
  async run() {
    await withShared(async ({ sharedRoot }) => {
      const store = createJobRoleScreenVerdictStore(sharedRoot);
      await screen(store, ['Designer'], 5);
      const text = fs.readFileSync(store.file, 'utf8');
      const records = roleScreenVerdictCodec.decode(text);
      assert.equal(records.length, 4);
      assert.equal(roleScreenVerdictCodec.encode(records), text);
      assert.equal(roleScreenVerdictCodec.encode([]), null, 'an empty set has no file');
      assert.throws(() => roleScreenVerdictCodec.decode('{"version":2,"entries":[]}'), /version 2/);
    });
  },
}, {
  name: 'record set: verdicts survive release and rebuild exactly (order, ties, use times); the file is gone in between',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 11, isAlive: () => true, now };
      assert.equal((await openBigQueryRecordSet(spec, options)).source, 'bigquery');
      assert.equal(fs.existsSync(spec.file), false, 'an empty store has no file');
      const store = createJobRoleScreenVerdictStore(sharedRoot, { maxEntries: 6 });
      const first = await screen(store, ['Designer'], 100);
      const second = await screen(store, ['Nurse'], 100);
      await store.lookup(first, ['designer'], { now: DAY_MS + 200 });
      // Past the cap: the LRU sort with its tie-breaks reorders and evicts.
      await screen(store, ['Analyst'], 150);
      const before = fs.readFileSync(spec.file, 'utf8');
      const expected = [await lookups(store, first), await lookups(store, second)];
      const after = fs.readFileSync(spec.file, 'utf8');

      const pushed = await releaseBigQueryRecordSet(spec, options);
      assert.equal(pushed.outcome, 'pushed');
      assert.equal(fs.existsSync(spec.file), false, 'deleted once BigQuery holds every row');
      assert.ok(keysAreUnique(client.rows));

      assert.equal((await openBigQueryRecordSet(spec, options)).source, 'bigquery');
      assert.equal(fs.readFileSync(spec.file, 'utf8'), after, 'rebuilt byte for byte');
      assert.notEqual(before, after);
      const reopened = createJobRoleScreenVerdictStore(sharedRoot, { maxEntries: 6 });
      assert.deepEqual([await lookups(reopened, first), await lookups(reopened, second)], expected);
      // Nothing changed since: no rows, the file goes.
      const rowsBefore = client.rows.length;
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'unchanged');
      assert.equal(client.rows.length, rowsBefore);
      assert.equal(fs.existsSync(spec.file), false);
    });
  },
}, {
  name: 'record set: only changed entries are pushed; a forgotten entry is a tombstone; delete-then-re-add keeps file order',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 12, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      const store = createJobRoleScreenVerdictStore(sharedRoot);
      const key = await screen(store, ['Designer'], 100);
      await releaseBigQueryRecordSet(spec, options);
      const firstPush = client.rows.length;
      assert.equal(firstPush, 4);

      await openBigQueryRecordSet(spec, options);
      const reopened = createJobRoleScreenVerdictStore(sharedRoot);
      // 'designer' disagrees -> forgotten; then saved again -> moves to the end.
      await reopened.record(key, [{ title: 'designer', outcome: 'match' }, { title: 'designer', outcome: 'mismatch', company: 'X' }], { now: 300 });
      await reopened.record(key, [{ title: 'designer', outcome: 'match' }], { now: 301 });
      await reopened.lookup(key, ['analyst'], { now: DAY_MS + 302 });
      const text = fs.readFileSync(spec.file, 'utf8');
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'pushed');
      const delta = client.rows.slice(firstPush);
      assert.deepEqual(delta.map(row => row.record_id.split('\u0001')[1]).sort(), ['analyst', 'designer'], 'the use-time touch and the moved entry only');
      assert.ok(delta.every(row => !row.deleted));

      await openBigQueryRecordSet(spec, options);
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
      await createJobRoleScreenVerdictStore(sharedRoot).record(key, [{ title: 'nurse', outcome: 'unclear' }], { now: 400 });
      await releaseBigQueryRecordSet(spec, options);
      const tombstones = client.rows.filter(row => row.deleted);
      assert.equal(tombstones.length, 1);
      assert.equal(tombstones[0].text, null);
      await openBigQueryRecordSet(spec, options);
      assert.equal(JSON.parse(fs.readFileSync(spec.file, 'utf8')).entries.some(row => row[0].endsWith('\u0001nurse')), false);
      await releaseBigQueryRecordSet(spec, options);
    });
  },
}, {
  name: 'record set: a crash mid-run reopens from disk; a missed push keeps the file and re-sends the same keys',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      await openBigQueryRecordSet(spec, { client, pid: 21, isAlive: () => true, now });
      const store = createJobRoleScreenVerdictStore(sharedRoot);
      await screen(store, ['Designer'], 100);
      const text = fs.readFileSync(spec.file, 'utf8');
      // pid 21 crashed: its dead lease is not a stray-file sign; the file is used as it is.
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 22, isAlive: pid => pid === 22, now })).source, 'disk');
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);

      // The quit's load fails: nothing is deleted.
      client.failLoad = () => new Error('network down');
      const kept = await releaseBigQueryRecordSet(spec, { client, pid: 22, isAlive: () => true, now });
      assert.equal(kept.outcome, 'kept');
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
      const pending = readState(spec).pending.rows;
      assert.equal(Object.keys(pending).length, 4, 'pending names what was queued');
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 23, isAlive: pid => pid === 23, now })).source, 'disk', 'pending is not a stray-file sign');

      // The next quit re-sends the same rows with the same keys: stored once.
      client.failLoad = null;
      assert.equal((await releaseBigQueryRecordSet(spec, { client, pid: 23, isAlive: () => true, now })).outcome, 'pushed');
      assert.equal(client.rows.length, 4);
      assert.deepEqual(client.rows.map(row => row.dedup_key).sort(), Object.values(pending).map(entry => entry.key).sort());
      assert.equal(fs.existsSync(spec.file), false);
      await openBigQueryRecordSet(spec, { client, pid: 24, isAlive: () => true, now });
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
    });
  },
}, {
  name: 'record set: rows that loaded after an unconfirmed push are adopted, not pushed again',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 31, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      await screen(createJobRoleScreenVerdictStore(sharedRoot), ['Designer'], 100);
      client.failPresent = () => new Error('query timed out');
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'kept', 'loaded but not confirmed');
      assert.equal(client.rows.length, 4);
      client.failPresent = null;
      await openBigQueryRecordSet(spec, options);
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'unchanged');
      assert.equal(client.rows.length, 4);
      assert.equal(fs.existsSync(spec.file), false);
    });
  },
}, {
  name: 'record set: rows still in the outbox win over BigQuery at a rebuild',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 41, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      const store = createJobRoleScreenVerdictStore(sharedRoot);
      const key = await screen(store, ['Designer'], 100);
      await releaseBigQueryRecordSet(spec, options);
      await openBigQueryRecordSet(spec, options);
      await createJobRoleScreenVerdictStore(sharedRoot).record(key, [{ title: 'welder', outcome: 'match' }], { now: 500 });
      const newest = fs.readFileSync(spec.file, 'utf8');
      client.failLoad = () => new Error('offline');
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'kept');
      // The file is lost (not by the app); the newest rows exist only in the outbox.
      fs.rmSync(spec.file);
      client.failLoad = null;
      assert.equal((await openBigQueryRecordSet(spec, { ...options, pid: 42 })).source, 'bigquery');
      assert.equal(fs.readFileSync(spec.file, 'utf8'), newest);
      await flushBigQueryOutbox({ loader: client, force: true });
      assert.equal((await releaseBigQueryRecordSet(spec, { ...options, pid: 42 })).outcome, 'unchanged', 'the outbox rows loaded and were adopted');
      assert.ok(keysAreUnique(client.rows));
    });
  },
}, {
  name: 'record set: both apps open; only the last one out pushes, and a shared store waits for the other job app',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const isAlive = () => true;
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 1, isAlive, now, app: 'job-search' })).source, 'bigquery');
      await screen(createJobRoleScreenVerdictStore(sharedRoot), ['Designer'], 100);
      assert.equal((await openBigQueryRecordSet(spec, { client, pid: 2, isAlive, now, app: 'job-board' })).source, 'shared');
      await screen(createJobRoleScreenVerdictStore(sharedRoot), ['Nurse'], 110);
      const text = fs.readFileSync(spec.file, 'utf8');
      assert.equal((await releaseBigQueryRecordSet(spec, { client, pid: 1, isAlive, now })).outcome, 'in-use');
      assert.equal(client.rows.length, 0);
      assert.equal((await releaseBigQueryRecordSet(spec, { client, pid: 2, isAlive, now, otherAppRunning: () => true })).outcome, 'in-use', 'an older build of the other app takes no lease');
      assert.ok(fs.existsSync(spec.file));
      await openBigQueryRecordSet(spec, { client, pid: 2, isAlive, now });
      assert.equal((await releaseBigQueryRecordSet(spec, { client, pid: 2, isAlive, now })).outcome, 'pushed');
      assert.deepEqual(readState(spec).openedBy, { 'job-search': 1, 'job-board': 1 });
      await openBigQueryRecordSet(spec, { client, pid: 3, isAlive, now });
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
    });
  },
}, {
  name: 'record set (G0.2): a file written without a lease is folded into the rebuilt store, never taken as the store',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 51, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      const key = await screen(createJobRoleScreenVerdictStore(sharedRoot), ['Designer'], 100);
      await releaseBigQueryRecordSet(spec, options);
      // A lease-less writer starts from nothing and saves one verdict.
      await createJobRoleScreenVerdictStore(sharedRoot).record(key, [{ title: 'welder', outcome: 'match' }], { now: 600 });
      assert.equal(JSON.parse(fs.readFileSync(spec.file, 'utf8')).entries.length, 1);
      assert.equal((await openBigQueryRecordSet(spec, options)).source, 'bigquery+stray');
      const merged = JSON.parse(fs.readFileSync(spec.file, 'utf8')).entries.map(row => row[0].split('\u0001')[1]);
      assert.deepEqual(merged, ['carpenter', 'designer', 'nurse', 'analyst', 'welder']);
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'pushed');
      assert.equal(client.rows.filter(row => row.deleted).length, 0, 'the stray file caused no tombstones');
    });
  },
}, {
  name: 'record set: a crash during a rebuild or during the delete is recovered at the next open',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 61, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      await screen(createJobRoleScreenVerdictStore(sharedRoot), ['Designer'], 100);
      const text = fs.readFileSync(spec.file, 'utf8');
      await releaseBigQueryRecordSet(spec, options);
      // Crash during a rebuild: half a file and `hydrating`, with a dead lease.
      fs.writeFileSync(spec.file, '{"version":3,"entries":[["half');
      writeState(spec, state => ({ ...state, hydrating: { files: [spec.file] }, leases: [{ pid: 99999, at: 1 }] }));
      assert.equal((await openBigQueryRecordSet(spec, { ...options, isAlive: pid => pid === 61 })).source, 'bigquery');
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
      assert.equal(readState(spec).hydrating, undefined);
      // Crash during the delete: `deleting` with the pushed file still there.
      writeState(spec, state => ({ ...state, deleting: true, leases: [{ pid: 99999, at: 1 }], pushedAt: 5 }));
      assert.equal((await openBigQueryRecordSet(spec, { ...options, pid: 62, isAlive: pid => pid === 62 })).source, 'bigquery');
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
      assert.equal(readState(spec).deleting, undefined);
    });
  },
}, {
  name: 'record set: a generation rewrites the live records, spans quits with the same keys, and later rebuilds start at it',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const options = { client, pid: 71, isAlive: () => true, now };
      await openBigQueryRecordSet(spec, options);
      const key = await screen(createJobRoleScreenVerdictStore(sharedRoot), ['Designer'], 100);
      await releaseBigQueryRecordSet(spec, options);
      // Use-time touches until the pushed bytes pass twice the live size.
      let session = 0;
      while (!readState(spec).genInProgress && !readState(spec).generation && session < 20) {
        session += 1;
        await openBigQueryRecordSet(spec, options);
        await createJobRoleScreenVerdictStore(sharedRoot).lookup(key, ['carpenter', 'designer', 'analyst'], { now: DAY_MS * session + 1000 });
        // The generation's first quit loads its rows but cannot confirm them.
        const liveBytes = roleScreenVerdictCodec.decode(fs.readFileSync(spec.file, 'utf8')).reduce((sum, record) => sum + Buffer.byteLength(record.text), 0);
        client.failPresent = readState(spec).deltaBytesSinceGen > 2 * liveBytes ? () => new Error('timeout') : null;
        await releaseBigQueryRecordSet(spec, options);
      }
      const state = readState(spec);
      assert.equal(state.genInProgress?.generation, 1, 'generation 1 started and is not finished');
      assert.ok(fs.existsSync(spec.file), 'an unfinished generation keeps the file');
      const text = fs.readFileSync(spec.file, 'utf8');
      const rowsBefore = client.rows.length;
      client.failPresent = null;
      await openBigQueryRecordSet(spec, options);
      assert.equal((await releaseBigQueryRecordSet(spec, options)).outcome, 'unchanged', 'the loaded generation rows are adopted, not re-sent');
      assert.equal(client.rows.length, rowsBefore + 1, 'only the marker is added');
      const marker = client.rows.at(-1);
      assert.equal(marker.record_type, GENERATION_MARKER_TYPE);
      assert.deepEqual({ ...JSON.parse(marker.text), startedAt: 0 }, { generation: 1, startedAt: 0, count: 4 });
      assert.equal(readState(spec).generation, 1);
      assert.equal(readState(spec).genInProgress, undefined);
      assert.ok(keysAreUnique(client.rows));
      assert.equal(dataRows(client).filter(row => row.generation === 1).length, 4);

      client.queries.length = 0;
      await openBigQueryRecordSet(spec, options);
      assert.equal(fs.readFileSync(spec.file, 'utf8'), text);
      const rebuild = client.queries.find(query => query.kind === '-- hot_records:rebuild');
      assert.equal(rebuild.params.since, JSON.parse(marker.text).startedAt, 'reads only from the generation start');
      assert.equal(rebuild.params.gen, 1);
      // An incomplete marker (rows missing) is not trusted: the rebuild falls back to the start.
      const built = await readBigQueryRecordSet({ ...spec }, { client: { ...client, query: async (options_) => {
        const result = await client.query(options_);
        if (options_.query.startsWith('-- hot_records:generations')) return { rows: result.rows.map(row => ({ ...row, live: 99 })) };
        return result;
      } } });
      assert.equal(built.since, 0);
      assert.equal(roleScreenVerdictCodec.encode(built.records), text);
      await releaseBigQueryRecordSet(spec, options);
    });
  },
}, {
  name: 'record set: verdicts are released before the folders at quit (G1.8)',
  async run() {
    await withShared(async ({ dir, sharedRoot, spec, now }) => {
      const client = fakeHotBigQuery();
      const [folder] = jobAppBigQueryFolders({ sharedRoot, userData: path.join(dir, 'Job Board') });
      const folderClient = { ...client, query: async options_ => (options_.query.startsWith('-- hot_records') ? client.query(options_) : { rows: [] }) };
      await openBigQueryFolder(folder, { client: folderClient });
      await openBigQueryRecordSet(spec, { client, now });
      assert.equal(isBigQueryRecordSetOpen(spec), true);
      assert.deepEqual(jobAppBigQueryRecordSets({ sharedRoot }).map(item => item.store), ['role-screen-verdicts']);
      const results = await releaseBigQueryFolders({ client: folderClient, budgetMs: 5000 });
      // Other tests in this process may leave folders open; the verdicts still go first.
      assert.equal(results[0].store, 'role-screen-verdicts');
      assert.ok(results.some(result => result.store === folder.store));
      assert.equal(isBigQueryRecordSetOpen(spec), false);
    });
  },
}, {
  name: 'quit progress: a record set reports each row sent and confirmed, the marker included',
  async run() {
    await withShared(async ({ spec, now }) => {
      const client = fakeHotBigQuery();
      await openBigQueryRecordSet(spec, { client, now });
      writeVerdicts(spec, [['a', 'match'], ['b', 'mismatch'], ...fillers]);
      const snapshots = [];
      const results = await releaseBigQueryFolders({ client, now, onProgress: snapshot => snapshots.push(snapshot) });
      const result = results.find(item => item.store === spec.store);
      const mine = snapshots.map(snapshot => snapshot.stores.find(store => store.store === spec.store));
      const last = mine.at(-1);
      assert.equal(last.phase, 'done');
      assert.equal(last.outcome, result.outcome);
      assert.equal(last.label, 'role-screen-verdicts');
      assert.ok(last.rows > 40, 'the verdicts were pushed');
      assert.equal(last.rows, client.rows.filter(row => row.store === spec.store).length, 'every row it pushed (and the generation marker) is counted');
      assert.equal(last.confirmedRows, last.rows);
      assert.equal(last.sentBytes, last.bytes);
      assert.ok(mine.some(store => store.phase === 'confirming'), 'the confirmation step is shown');
      assert.ok(snapshots.at(-1).overall.rows >= last.rows);
    });
  },
}, {
  name: 'record set (G0.1): the production verdict getter refuses to write a store this process has not opened',
  async run() {
    await withShared(async ({ sharedRoot, spec, now }) => {
      const restore = __setJobRoleScreenVerdictStoreForTests(null);
      configureSharedAppDataRoot(sharedRoot);
      try {
        assert.equal(bigQueryRecordSetNeedsOpen(spec), false, 'no state file: the store was never moved');
        const client = fakeHotBigQuery();
        await openBigQueryRecordSet(spec, { client, now });
        await releaseBigQueryRecordSet(spec, { client, now });
        forgetBigQueryRecordSet(spec);
        assert.equal(bigQueryRecordSetNeedsOpen(spec), true);
        const unopened = getJobRoleScreenVerdictStore();
        assert.equal(unopened.file, null);
        assert.deepEqual(await unopened.record('k', [{ title: 'x', outcome: 'match' }]), { saved: 0, forgotten: 0 });
        assert.equal((await unopened.lookup('k', ['x'])).size, 0);
        assert.equal(fs.existsSync(spec.file), false, 'nothing written in the real root');
        await openBigQueryRecordSet(spec, { client, now });
        assert.equal(getJobRoleScreenVerdictStore().file, spec.file, 'once opened, the real store');
      } finally {
        configureSharedAppDataRoot(null);
        restore();
      }
      // The app's switch for running without BigQuery (tests, INFINITE_CANVAS_BIGQUERY=0).
      assert.equal(bigQueryMirrorDisabledByEnv({ INFINITE_CANVAS_BIGQUERY: '0' }), true);
      const main = fs.readFileSync(path.resolve('shared/electron/main.js'), 'utf8');
      assert.match(main, /if \(isBackgroundE2E \|\| bigQueryMirrorDisabledByEnv\(\)\) \{\s+const unleasedRoot = path\.join\(os\.tmpdir\(\), 'infinite-canvas-shared-unleased'\);\s+configureSharedAppDataRoot\(unleasedRoot\);/);
    });
  },
}, {
  name: 'record set: with BigQuery off (no outbox) the verdict store works on disk exactly as before',
  async run() {
    const dir = scratch();
    try {
      configureBigQueryOutbox({ root: null });
      const spec = roleScreenVerdictRecordSetSpec({ sharedRoot: dir });
      assert.equal(bigQueryRecordSetNeedsOpen(spec), false);
      const store = createJobRoleScreenVerdictStore(dir);
      const key = await screen(store, ['Designer'], 100);
      assert.deepEqual((await lookups(createJobRoleScreenVerdictStore(dir), key)).map(([title]) => title), ['carpenter', 'designer', 'analyst']);
      await assert.rejects(openBigQueryRecordSet(spec, { client: fakeHotBigQuery() }), /outbox is not configured/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'record set migration: refuses until safe, unions the per-app files, verifies, then deletes',
  async run() {
    await withShared(async ({ dir, sharedRoot, spec, now }) => {
      const appDirs = ['Job Search', 'Job Board', 'infinite-canvas'].map(name => path.join(dir, name));
      for (const appDir of appDirs) fs.mkdirSync(appDir, { recursive: true });
      const client = fakeHotBigQuery({ frozenVerdictKeys: ['t\u0001forgotten'] });
      const move = options_ => moveRoleScreenVerdictsToBigQuery({ sharedRoot, userDataDirs: appDirs, client, log: () => {}, ...options_ });
      // The shared file left by the old build, one unmerged per-app file, one merged copy.
      fs.writeFileSync(spec.file, `${JSON.stringify({ version: 3, entries: [['t\u0001a', 'match', '', 5, []], ['t\u0001b', 'mismatch', 'no', 6, ['x', 'y']]] })}\n`);
      fs.writeFileSync(path.join(appDirs[2], 'job-role-screen-verdicts.json'), JSON.stringify({ version: 3, entries: [['t\u0001b', 'mismatch', 'no', 9, ['z']], ['t\u0001c', 'match', '', 7, []]] }));
      fs.writeFileSync(path.join(appDirs[0], 'job-role-screen-verdicts.json.merged-into-shared'), JSON.stringify({ version: 3, entries: [['t\u0001a', 'match', '', 1, []], ['t\u0001forgotten', 'match', '', 1, []]] }));

      assert.match((await move({ appsRunning: () => ['Job Board'] })).reason, /close Job Board/);
      assert.match((await move({})).reason, /start job-search and job-board once/);
      for (const app of ['job-search', 'job-board']) {
        await openBigQueryRecordSet(spec, { client, pid: 81, isAlive: () => true, now, app });
      }
      writeState(spec, state => ({ ...state, leases: [] }));
      forgetBigQueryRecordSet(spec);
      const dry = await move({ dryRun: true });
      assert.equal(dry.reason, 'dry run');
      assert.equal(dry.kept.length, 3);
      assert.equal(client.rows.length, 0);

      const result = await move({ pid: 82 });
      assert.equal(result.moved, true, result.reason);
      assert.equal(result.keys, 3);
      assert.equal(fs.existsSync(spec.file), false);
      assert.equal(fs.existsSync(path.join(appDirs[2], 'job-role-screen-verdicts.json')), false);
      assert.equal(fs.existsSync(path.join(appDirs[0], 'job-role-screen-verdicts.json.merged-into-shared')), false, 'its keys are held (one in the frozen copy)');
      assert.equal(readState(spec).generation, 1, 'pushed as a generation; the state file is written');
      assert.ok(readState(spec).revMax >= 3);
      const built = await readBigQueryRecordSet(spec, { client });
      const expected = mergeRoleScreenVerdictDocs([
        { version: 3, entries: [['t\u0001a', 'match', '', 5, []], ['t\u0001b', 'mismatch', 'no', 6, ['x', 'y']]] },
        { version: 3, entries: [['t\u0001b', 'mismatch', 'no', 9, ['z']], ['t\u0001c', 'match', '', 7, []]] },
      ]);
      assert.deepEqual(built.records.map(record => JSON.parse(record.text)), expected.entries);
      assert.equal(built.records.some(record => record.id === 't\u0001forgotten'), false, 'a merged copy is not merged again');
      // Repeating it moves nothing and deletes nothing more.
      const again = await move({ pid: 83 });
      assert.equal(again.moved, true);
      assert.deepEqual(again.deleted, []);
    });
  },
}, {
  name: 'record set migration: a merged copy with keys in no BigQuery table is kept',
  async run() {
    await withShared(async ({ dir, sharedRoot, spec, now }) => {
      const appDir = path.join(dir, 'Job Search');
      fs.mkdirSync(appDir, { recursive: true });
      const client = fakeHotBigQuery();
      for (const app of ['job-search', 'job-board']) await openBigQueryRecordSet(spec, { client, pid: 91, isAlive: () => true, now, app });
      writeState(spec, state => ({ ...state, leases: [] }));
      forgetBigQueryRecordSet(spec);
      const copy = path.join(appDir, 'job-role-screen-verdicts.json.merged-into-shared');
      fs.writeFileSync(copy, JSON.stringify({ version: 3, entries: [['t\u0001lost', 'match', '', 1, []]] }));
      const result = await moveRoleScreenVerdictsToBigQuery({ sharedRoot, userDataDirs: [appDir], client, pid: 92 });
      assert.deepEqual(result.kept, [copy]);
      assert.ok(fs.existsSync(copy));
    });
  },
}, ...reviewFixTests];
