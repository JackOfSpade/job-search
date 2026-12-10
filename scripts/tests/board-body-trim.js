// Board body trimming (docs/bigquery-storage-design.md, "Board size and start
// latency", section 2): a hidden row gives its text back to BigQuery only once
// a query shows BigQuery holds a record that restores it exactly; the batched
// fetch brings it back when the row must be judged again or read in full; and
// the owner's scenario: a listing ruled out (or below 70) for member A is
// judged for a member B connected later on the stream's full copy, without
// any fetch and in the same number of steps as without trimming.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { configureBigQueryOutbox } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { jobStreamsFolderSpec, openBigQueryFolder, releaseBigQueryFolder, releaseBigQueryFolders } from '../../shared/electron/bigquery/bigQueryFolderStore.js';
import {
  appendJobListingStreamRecords, configureJobListingStreamStorage, jobListingStreamKey, readJobListingStream, runJobListingStreamMaintenance,
} from '../../shared/electron/ipc/jobListingStream.js';
import { archiveContentHash, archiveListingKey } from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';
import {
  appendBoardListingRecords, boardJobBodyTrimmed, boardListingMark, boardListingStorePath, boardRowShown, boardTrimmedJob, boardTrimmedJobMark, loadBoardListingState, summarizeBoardListingState,
} from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { runBoardIntakeStep, runBoardReevaluationStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import {
  boardArchiveContentHash, boardArchiveListingKey, boardBodyTrimCandidates, boardBodyTrimExclusions, runBoardBodyTrimPass,
} from '../../apps/job-board/electron/ipc/jobs/boardBodyTrim.js';
import { createBoardBodySources, restoreBoardRowBodies } from '../../apps/job-board/electron/ipc/jobs/boardBodyRestore.js';
import { boardBodyTrimRunning, boardShownRows, boardSiblingRestoreRunning, registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';

const DAY = 24 * 60 * 60 * 1000;
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const T0 = Date.UTC(2026, 10, 20, 12, 0, 0);
const CAREER_A = 'a'.repeat(64);
const CAREER_B = 'b'.repeat(64);
const LONG = 'Builds customer-facing product features end to end with the data team. '.repeat(12);
const ms = value => Date.parse(value?.value ?? value);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'board-body-trim-'));
const isAlive = () => true;

const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: 'Example Co', location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: LONG, ...extra,
});
const soloRow = (n, state, score = null, extra = {}) => {
  const base = job(n, extra.job || {});
  return {
    t: 'row', key: `k${n}`, streamId: 'search-1', runId: extra.runId === undefined ? 'r1' : extra.runId, state, mark: boardListingMark(base),
    ...(extra.planKey ? { planKey: extra.planKey } : {}),
    job: { ...base, ...(score !== null ? { matchScore: score, careerSnapshotId: CAREER_A } : {}), preferenceAssessment: { status: state === 'filtered' ? 'filtered' : 'accepted' } },
  };
};

/** An archive source that confirms what it is asked, as a query returning each record would. */
function confirmingArchive({ refuse = new Set(), during = null } = {}) {
  const asked = [];
  return {
    asked,
    ready: async () => true,
    archive: {
      async confirm(items, { since }) {
        asked.push({ keys: items.map(item => item.key), since });
        if (during) await during();
        return new Map(items.filter(item => !refuse.has(item.key)).map(item => [item.key, { recordId: `rec-${item.key}-0123456789`, scrapedAt: new Date(T0).toISOString() }]));
      },
    },
  };
}

/**
 * An in-memory BigQuery for both sources: `listing_archive` rows, and the
 * `folder_files` table the job streams push to. Queries are recognised by their
 * leading comment and answered as the SQL would, partition bounds included.
 */
function fakeBigQuery({ expiration = null } = {}) {
  const rows = [];
  const queries = [];
  const fake = {
    rows, queries, failQuery: null, hang: false,
    tableRef: table => `\`${table}\``,
    async ensureTables() {},
    async tableMetadata() { return { timePartitioning: { type: 'DAY', field: 'recorded_at', ...(expiration ? { expirationMs: expiration } : {}) } }; },
    async load({ table, filePath }) {
      rows.push(...fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map(line => ({ ...JSON.parse(line), _table: table })));
      return { ok: true };
    },
    async query({ query, params }) {
      const kind = query.split('\n')[0];
      queries.push({ kind, params });
      if (fake.hang) return new Promise(() => {});
      if (fake.failQuery) throw fake.failQuery();
      const archive = rows.filter(row => row._table === 'listing_archive');
      const files = rows.filter(row => row._table === 'folder_files' && row.store === params.store);
      const meta = row => Object.fromEntries(Object.entries(row).filter(([key]) => !['content', '_table', 'dedup_key'].includes(key)));
      if (kind === '-- listing_archive:body-presence') {
        return { rows: archive.filter(row => ms(row.recorded_at) >= ms(params.since) && params.platforms.includes(row.platform) && params.keys.includes(row.listing_key)
          && params.hashes.includes(row.content_hash) && params.kinds.includes(row.record_kind)).map(row => ({ dedup_key: row.dedup_key, listing_key: row.listing_key, content_hash: row.content_hash, recorded_at: row.recorded_at })) };
      }
      if (kind === '-- listing_archive:body-restore') {
        return { rows: archive.filter(row => params.days.includes(new Date(ms(row.recorded_at)).toISOString().slice(0, 10)) && params.ids.includes(row.dedup_key) && params.keys.includes(row.listing_key))
          .map(row => ({ dedup_key: row.dedup_key, listing_key: row.listing_key, content_hash: row.content_hash, text: row.record?.text ?? null })) };
      }
      if (kind === '-- folder_files:body-presence') {
        return { rows: files.filter(row => ms(row.recorded_at) >= ms(params.since) && params.paths.includes(row.rel_path)).map(meta) };
      }
      if (kind === '-- files:versions') {
        const rels = params.rels ? new Set(params.rels) : null;
        return { rows: files.filter(row => !rels || rels.has(row.rel_path)).map(meta) };
      }
      if (kind === '-- files:contents') {
        const ranges = Object.keys(params).filter(key => /^lo\d+$/.test(key)).map(key => [params[key], params[`hi${key.slice(2)}`]]);
        const shas = new Set(params.shas);
        const grouped = new Map();
        for (const row of files.filter(item => shas.has(item.content_sha256) && ranges.some(([lo, hi]) => ms(item.recorded_at) >= lo && ms(item.recorded_at) <= hi))) {
          grouped.set([row.rel_path, row.chunk_index, row.content_sha256, row.base_sha256 ?? '', row.segment_offset ?? ''].join('\n'), row);
        }
        return { rows: [...grouped.values()].map(row => ({ rel_path: row.rel_path, chunk_index: row.chunk_index, content_sha256: row.content_sha256, base_sha256: row.base_sha256 ?? null, segment_offset: row.segment_offset ?? null, content: row.content })) };
      }
      if (kind === '-- files:present') {
        const keys = new Set(params.keys);
        return { rows: [...new Set(files.filter(row => keys.has(row.dedup_key)).map(row => row.dedup_key))].map(dedup_key => ({ dedup_key })) };
      }
      if (kind.startsWith('-- hot_records')) return { rows: [] };
      throw new Error(`unexpected query ${kind}`);
    },
  };
  return fake;
}

/** An archive record of a listing as listingArchive.js writes it, loaded into the fake table. */
function archiveRow(fake, jobValue, { at = T0, kind = 'detail', text = jobValue.snippet || jobValue.description } = {}) {
  const dedup = `${archiveListingKey(jobValue)}|${archiveContentHash(jobValue)}|${at}`.replace(/[^A-Za-z0-9]/gu, '').slice(0, 60).toLowerCase();
  fake.rows.push({
    _table: 'listing_archive', dedup_key: dedup, platform: jobValue.source, listing_key: archiveListingKey(jobValue), content_hash: archiveContentHash(jobValue),
    record_kind: kind, recorded_at: new Date(at).toISOString(), ingested_at: new Date(at).toISOString(), record: kind === 'detail' ? { text } : {},
  });
  return dedup;
}

async function store(dir, rows) {
  const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
  if (rows.length) await appendBoardListingRecords(storePath, rows, { now: T0 });
  return storePath;
}

/** A Board on a Coordinator stream with members A and B (job-coordinator-board.js's harness, two careers). */
function coordinatorBoard({ streamRoot, storePath, filterFor = {}, restoreBodies = undefined }) {
  const calls = { evaluate: 0, score: 0 };
  let clock = T0;
  const deps = {
    readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
    loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
    hasDescription: j => String(j.snippet || '').length >= 200,
    filterLanguage: jobs => jobs,
    evaluate: async ({ jobs, run }) => {
      calls.evaluate += 1;
      const accepted = []; const filtered = [];
      jobs.forEach((j, index) => {
        const isFiltered = (filterFor[run.jobPreferences] || []).includes(j.title);
        const out = { ...j, roleScreen: { outcome: 'match' }, preferenceAssessment: { status: isFiltered ? 'filtered' : 'accepted', by: run.jobPreferences } };
        (isFiltered ? filtered : accepted).push({ index, job: out });
      });
      return { accepted, filtered, wrongRole: [] };
    },
    // A scores every listing 60, B 82.
    score: async ({ jobs, careerSnapshotId }) => { calls.score += 1; return jobs.map(j => ({ ...j, matchScore: careerSnapshotId === CAREER_B ? 82 : 60, careerSnapshotId })); },
    save: async (records) => { await appendBoardListingRecords(storePath, records, { now: (clock += 1) }); },
    ...(restoreBodies ? { restoreBodies } : {}),
  };
  const run = { members: { A: { jobPreferences: 'a', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER_A }, B: { jobPreferences: 'b', jobPreferencePlan: { titles: ['Engineer'] }, careerSnapshotId: CAREER_B } } };
  const step = async connectedMembers => runBoardIntakeStep({ streamIds: ['coord-1'], connectedMembers, state: await loadBoardListingState(storePath), deps });
  const untilDone = async (connectedMembers) => {
    let steps = 0;
    for (let last = null; !last?.done; steps += 1) { last = await step(connectedMembers); if (steps > 20) throw new Error('never caught up'); }
    return steps;
  };
  const append = (records, at = T0) => appendJobListingStreamRecords(streamRoot, 'coord-1', records, { now: at });
  return { deps, calls, run, step, untilDone, append, load: () => loadBoardListingState(storePath) };
}

const stripAt = row => JSON.stringify({ ...row, at: undefined });

export default [
  {
    name: 'board body trim: the archive key and content hash are the archive\'s own',
    run() {
      for (const value of [job(1), job(2, { snippet: '', description: '  Two\tspaces  ' }), job(3, { jobkey: 'abc', source: 'linkedin' }), { title: 'X', company: 'Y', location: 'Z', source: 'indeed' }]) {
        assert.equal(boardArchiveListingKey(value), archiveListingKey(value));
        assert.equal(boardArchiveContentHash(value), archiveContentHash(value));
      }
    },
  },
  {
    name: 'board body trim: only hidden rows a source confirms are trimmed; shown, protected, sibling, other-plan, override and unconfirmed rows keep their text',
    async run() {
      const dir = tempDir();
      try {
        const plan = { titles: ['Engineer'], softPreferences: [{ criterion: 'remote' }] };
        const rows = [
          soloRow(1, 'filtered'),
          soloRow(2, 'scored', 60),
          soloRow(3, 'scored', 80), // shown
          soloRow(4, 'scored', 55), // protected: a card on the canvas
          soloRow(5, 'scored', 65, { runId: null }), // pre-stream, and the archive does not confirm it
          { ...soloRow(6, 'filtered', null, { runId: 'r-old' }), job: { ...soloRow(6, 'filtered').job, preferenceAssessment: { matches: [{ criterion: 'not in the plan' }] } } },
          { ...soloRow(7, 'scored', 50), job: { ...soloRow(7, 'scored', 50).job, title: 'Engineer 3' } }, // a location sibling of row 3
          { ...soloRow(8, 'filtered'), job: { ...soloRow(8, 'filtered').job, snippet: `${LONG} edited` } }, // its own job no longer gives its mark
          { ...soloRow(9, 'filtered'), job: { ...soloRow(9, 'filtered').job, snippet: 'One text', description: 'Another text' } },
        ];
        rows[6].mark = boardListingMark(rows[6].job);
        rows[8].mark = boardListingMark(rows[8].job);
        const storePath = await store(dir, [{ t: 'run', streamId: 'search-1', runId: 'r-old', run: { jobPreferencePlan: plan } }, ...rows]);
        // A copy: the folded record in memory is the one later appends update.
        const before = structuredClone(await loadBoardListingState(storePath));
        // k8's job no longer gives its mark: it is a candidate only to become a stub (the archive pass below skips it).
        assert.deepEqual(boardBodyTrimCandidates(before, { protectedKeys: ['k4'] }).map(row => row.key).sort(), ['k1', 'k2', 'k5', 'k8', 'k9']);
        assert.deepEqual(boardBodyTrimCandidates(before, { protectedKeys: ['k4'], overrideActive: true }), [], 'the override pool keeps its text');
        // The bug report's breakdown of the hidden rows that are not candidates (k1, k2, k5, k8, k9 are).
        assert.deepEqual(boardBodyTrimExclusions(before, { protectedKeys: ['k4'] }),
          { inTrimSet: 8, override: 0, protectedCard: 1, locationSibling: 1, otherPlan: 1 });
        assert.equal(boardBodyTrimExclusions(before, { protectedKeys: ['k4'], overrideActive: true }).override, 8);

        const sources = confirmingArchive({ refuse: new Set(['k5']) });
        const result = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: ['k4'], now: () => T0 + 5000 });
        assert.deepEqual(sources.asked[0].keys.sort(), ['k1', 'k2', 'k5'], 'two different texts cannot come back from the archive\'s one text, so k9 is not asked');
        assert.equal(sources.asked[0].since, T0 - 46 * DAY, 'the window reaches back from the oldest row\'s judgement');
        assert.deepEqual({ candidates: result.candidates, confirmed: result.confirmed, trimmed: result.trimmed }, { candidates: 4, confirmed: 2, trimmed: 2 });
        const after = await loadBoardListingState(storePath);
        for (const key of ['k1', 'k2']) {
          const row = after.rows.get(key);
          assert.equal(boardJobBodyTrimmed(row.job), true);
          assert.equal(row.job.snippet, undefined);
          assert.equal(row.mark, before.rows.get(key).mark, 'the mark is still the full text\'s');
          assert.equal(row.at, before.rows.get(key).at, 'a trim is not a new judgement');
          assert.equal(row.job.bodyTrim.mark, row.mark);
          assert.equal(row.job.bodyTrim.contentHash, archiveContentHash(before.rows.get(key).job));
          assert.deepEqual(row.job.bodyTrim.from, { kind: 'archive', platform: 'indeed', listingKey: archiveListingKey(before.rows.get(key).job), recordId: `rec-${key}-0123456789`, scrapedAt: new Date(T0).toISOString() });
          assert.deepEqual(row.job.bodyTrim.text, ['snippet']);
          assert.equal(row.job.preferenceAssessment.status, before.rows.get(key).job.preferenceAssessment.status, 'judgement stays');
          assert.equal(row.job.matchScore, before.rows.get(key).job.matchScore);
        }
        for (const key of ['k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9']) assert.deepEqual(after.rows.get(key), before.rows.get(key), `${key} keeps its text`);
        assert.equal(summarizeBoardListingState(after).bodyTrimmed, 2);
        assert.equal(summarizeBoardListingState(after).hiddenBelowThreshold, summarizeBoardListingState(before).hiddenBelowThreshold, 'visibility does not change');
        // A second pass asks nothing about rows already trimmed.
        const again = confirmingArchive({ refuse: new Set(['k5']) });
        await runBoardBodyTrimPass({ storePath, sources: again, protectedKeys: ['k4'], now: () => T0 + 6000 });
        assert.deepEqual(again.asked[0].keys, ['k5']);
        // No protected keys named (an older Board window): nothing is trimmed.
        assert.equal((await runBoardBodyTrimPass({ storePath, sources: confirmingArchive(), protectedKeys: null })).candidates, 0);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: a row text-trimmed to the archive before stubs existed becomes a nested stub; its job comes back from BigQuery, then its text from the archive, exactly',
    async run() {
      const dir = tempDir();
      try {
        const rows = [soloRow(1, 'filtered'), soloRow(2, 'scored', 40)];
        const storePath = await store(dir, rows);
        const client = fakeBigQuery();
        archiveRow(client, rows[0].job);
        archiveRow(client, rows[1].job);
        // 1. The archive trims them, as it did before stubs (no board source).
        assert.equal((await runBoardBodyTrimPass({ storePath, sources: createBoardBodySources({ client }), protectedKeys: [], now: () => T0 + 1000 })).trimmed, 2);
        const trimmedState = structuredClone(await loadBoardListingState(storePath));
        // 2. BigQuery holds their trimmed jobs (the Board's push): they become nested stubs.
        const pushed = new Map();
        for (const row of trimmedState.rows.values()) { const text = JSON.stringify(row.job); pushed.set(sha256(text), { text, at: T0 + 2000 }); }
        const query = client.query;
        client.query = async (options) => {
          if (!options.query.startsWith('-- hot_board_records:job-restore')) return query(options);
          client.queries.push({ kind: '-- hot_board_records:job-restore', params: options.params });
          return { rows: options.params.ids.filter(id => pushed.has(id)).map(id => ({ record_id: id, text: pushed.get(id).text })) };
        };
        const sources = { ...createBoardBodySources({ client }), board: { store: 'board-listings', scopeOf: () => 'scope-1', confirmed: async () => new Map([...pushed].map(([sha, value]) => [sha, value.at])) } };
        assert.deepEqual(boardBodyTrimExclusions(trimmedState, { protectedKeys: [] }).inTrimSet, 2, 'text-trimmed rows can become stubs');
        const result = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 3000 });
        assert.deepEqual([result.trimmed, result.stubbed], [2, 2], result.failures.join('; '));
        const after = await loadBoardListingState(storePath);
        for (const key of ['k1', 'k2']) {
          const stub = after.rows.get(key);
          assert.equal(stub.job.bodyTrim.stub, true);
          assert.equal(stub.job.bodyTrim.nested, true);
          assert.equal(stub.job.bodyTrim.from.jobSha, sha256(JSON.stringify(trimmedState.rows.get(key).job)));
          assert.equal(stub.mark, trimmedState.rows.get(key).mark);
          assert.ok(JSON.stringify(stub).length < JSON.stringify(trimmedState.rows.get(key)).length);
        }
        // 3. A restore gives back the original whole job: the trimmed job from BigQuery, then its text from the archive.
        client.queries.length = 0;
        const back = await restoreBoardRowBodies(['k1', 'k2'].map(key => after.rows.get(key)), { client });
        assert.deepEqual([...back.unavailable], []);
        assert.deepEqual(client.queries.map(item => item.kind), ['-- hot_board_records:job-restore', '-- listing_archive:body-restore']);
        for (const [index, key] of ['k1', 'k2'].entries()) {
          assert.deepEqual(back.restored.get(key), rows[index].job, 'the whole job, exactly');
          assert.equal(boardTrimmedJobMark(after.rows.get(key)), rows[index].mark);
        }
        // An archive that no longer holds the text: unavailable, with no rebuilt detail left behind.
        client.rows.find(row => row.listing_key === archiveListingKey(rows[0].job)).record.text = 'Something else entirely';
        const gone = await restoreBoardRowBodies([after.rows.get('k1')], { client });
        assert.deepEqual([...gone.unavailable], ['k1']);
        assert.equal(gone.details.has('k1'), false);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: compare and set skips a row an intake step changed during the query',
    async run() {
      const dir = tempDir();
      try {
        const storePath = await store(dir, [soloRow(1, 'filtered'), soloRow(2, 'filtered')]);
        const changed = { ...soloRow(2, 'filtered'), job: { ...soloRow(2, 'filtered').job, snippet: `${LONG} now remote` } };
        changed.mark = boardListingMark(changed.job);
        const sources = confirmingArchive({ during: () => appendBoardListingRecords(storePath, [changed], { now: T0 + 1 }) });
        const result = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 10 });
        assert.equal(result.confirmed, 2);
        assert.equal(result.trimmed, 1);
        const state = await loadBoardListingState(storePath);
        assert.equal(boardJobBodyTrimmed(state.rows.get('k1').job), true);
        assert.equal(state.rows.get('k2').job.snippet, `${LONG} now remote`, 'the new judgement stands, whole');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: the archive presence check and restore against BigQuery, exact text only, and no trim while a source table could expire rows',
    async run() {
      const dir = tempDir();
      try {
        const rows = [soloRow(1, 'filtered'), soloRow(2, 'scored', 40), soloRow(3, 'filtered'), soloRow(4, 'filtered')];
        const storePath = await store(dir, rows);
        const client = fakeBigQuery();
        archiveRow(client, rows[0].job);
        archiveRow(client, rows[1].job, { at: T0 - 10 * DAY });
        archiveRow(client, rows[2].job, { kind: 'card' }); // a card record carries no text
        archiveRow(client, rows[3].job, { at: T0 - 60 * DAY }); // outside the window
        // An archive that may expire rows confirms nothing.
        const expiring = fakeBigQuery({ expiration: 30 * DAY });
        expiring.rows.push(...client.rows);
        assert.equal((await runBoardBodyTrimPass({ storePath, sources: createBoardBodySources({ client: expiring }), protectedKeys: [] })).confirmed, 0);
        assert.equal(expiring.queries.length, 0, 'nothing is even asked');

        const sources = createBoardBodySources({ client });
        const result = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 1000 });
        assert.equal(result.trimmed, 2);
        // The hash finds the candidates; their own text is then read and compared exactly.
        assert.deepEqual(client.queries.map(query => query.kind), ['-- listing_archive:body-presence', '-- listing_archive:body-restore']);
        const state = await loadBoardListingState(storePath);
        assert.deepEqual(['k1', 'k2', 'k3', 'k4'].map(key => boardJobBodyTrimmed(state.rows.get(key).job)), [true, true, false, false]);

        const trimmed = ['k1', 'k2'].map(key => state.rows.get(key));
        client.queries.length = 0;
        const back = await restoreBoardRowBodies(trimmed, { client });
        assert.equal(client.queries.filter(query => query.kind === '-- listing_archive:body-restore').length, 1, 'one batched query');
        assert.deepEqual([...back.unavailable], []);
        for (const [index, row] of trimmed.entries()) {
          const full = back.restored.get(row.key);
          assert.equal(full.snippet, LONG);
          assert.equal(full.bodyTrim, undefined);
          assert.equal(boardListingMark(full), row.mark);
          assert.deepEqual(Object.keys(full).sort(), Object.keys(rows[index].job).sort());
          for (const key of Object.keys(rows[index].job)) assert.deepEqual(full[key], rows[index].job[key]);
        }
        // A record whose text is not the trimmed text does not restore it.
        client.rows.find(row => row.listing_key === archiveListingKey(rows[0].job)).record.text = 'Something else entirely';
        const wrong = await restoreBoardRowBodies(trimmed, { client });
        assert.deepEqual([...wrong.unavailable], ['k1']);
        assert.equal(wrong.restored.has('k2'), true);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: a text-less re-read of a trimmed row is "saying less", and a judgement never runs on a trimmed job',
    async run() {
      const dir = tempDir();
      try {
        const storePath = await store(dir, [soloRow(1, 'scored', 50)]);
        await runBoardBodyTrimPass({ storePath, sources: confirmingArchive(), protectedKeys: [], now: () => T0 + 1 });
        const trimmed = (await loadBoardListingState(storePath)).rows.get('k1');
        assert.equal(boardJobBodyTrimmed(trimmed.job), true);
        const judged = [];
        const deps = {
          readStream: async () => ({ records: [{ type: 'listing', key: 'k1', runId: 'r1', job: job(1, { snippet: '' }), next: { day: '2026-11-20', offset: 10 } }], position: { day: '2026-11-20', offset: 10 }, atEnd: true }),
          loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
          hasDescription: () => true, filterLanguage: jobs => jobs,
          evaluate: async ({ jobs }) => { judged.push(...jobs); return { accepted: jobs.map((j, index) => ({ index, job: j })), filtered: [], wrongRole: [] }; },
          score: async ({ jobs }) => jobs.map(j => ({ ...j, matchScore: 90 })),
          save: records => appendBoardListingRecords(storePath, records, { now: T0 + 2 }),
        };
        const result = await runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps });
        assert.equal(result.counts.unchanged, 1);
        assert.equal(judged.length, 0);
        assert.deepEqual((await loadBoardListingState(storePath)).rows.get('k1'), trimmed, 'the trimmed row is not taken back to waiting');
        // A record that somehow carries a trimmed job is refused before any judge sees it.
        deps.readStream = async () => ({ records: [{ type: 'listing', key: 'k9', runId: 'r1', job: { ...trimmed.job, title: 'Other' }, next: { day: '2026-11-20', offset: 20 } }], position: { day: '2026-11-20', offset: 20 }, atEnd: true });
        await assert.rejects(runBoardIntakeStep({ streamIds: ['search-1'], state: await loadBoardListingState(storePath), deps }), error => error.code === 'BODY_TRIMMED');
        assert.equal(judged.length, 0);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: a re-judge fetches trimmed text in one batch; hidden results go back trimmed, shown ones keep the text; a failed fetch changes nothing; a gone text is marked and not picked again',
    async run() {
      const dir = tempDir();
      try {
        const storePath = await store(dir, [soloRow(1, 'filtered'), soloRow(2, 'filtered'), soloRow(3, 'filtered')]);
        await runBoardBodyTrimPass({ storePath, sources: confirmingArchive(), protectedKeys: [], now: () => T0 + 1 });
        const trimmedState = structuredClone(await loadBoardListingState(storePath));
        const originals = new Map([1, 2, 3].map(n => [`k${n}`, soloRow(n, 'filtered').job]));
        const fetches = [];
        const deps = {
          loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
          hasDescription: j => String(j.snippet || '').length >= 200, filterLanguage: jobs => jobs,
          // The new preferences take Engineer 1 (scored 90: shown) and Engineer 2 (scored 40: hidden), and rule out 3 again.
          evaluate: async ({ jobs }) => {
            const accepted = []; const filtered = [];
            jobs.forEach((j, index) => { assert.equal(j.snippet, LONG, 'judged on the full text'); (j.title === 'Engineer 3' ? filtered : accepted).push({ index, job: { ...j, preferenceAssessment: { status: 'new' } } }); });
            return { accepted, filtered, wrongRole: [] };
          },
          score: async ({ jobs, careerSnapshotId }) => jobs.map(j => ({ ...j, matchScore: j.title === 'Engineer 1' ? 90 : 40, careerSnapshotId })),
          save: records => appendBoardListingRecords(storePath, records, { now: T0 + 100 }),
        };
        // A failed fetch: the step throws and no row changes.
        const fileBefore = fs.readFileSync(storePath, 'utf8');
        await assert.rejects(runBoardReevaluationStep({ state: trimmedState, select: row => row.state === 'filtered', careerSnapshotId: CAREER_A,
          deps: { ...deps, restoreBodies: async () => { throw new Error('network'); } } }), /network/);
        assert.equal(fs.readFileSync(storePath, 'utf8'), fileBefore);

        const result = await runBoardReevaluationStep({ state: trimmedState, select: row => row.state === 'filtered', careerSnapshotId: CAREER_A, deps: { ...deps,
          restoreBodies: async (rows) => {
            fetches.push(rows.map(row => row.key));
            return { restored: new Map(rows.map(row => [row.key, { ...originals.get(row.key), preferenceAssessment: row.job.preferenceAssessment }])), unavailable: new Set() };
          } } });
        assert.deepEqual(fetches, [['k1', 'k2', 'k3']], 'one batched fetch');
        assert.equal(result.counts.read, 3);
        const after = await loadBoardListingState(storePath);
        assert.equal(after.rows.get('k1').state, 'scored');
        assert.equal(boardRowShown(after.rows.get('k1')), true);
        assert.equal(after.rows.get('k1').job.snippet, LONG, 'a shown card keeps its text');
        for (const key of ['k2', 'k3']) {
          assert.equal(boardJobBodyTrimmed(after.rows.get(key).job), true, `${key} stays hidden and goes back trimmed`);
          assert.deepEqual(after.rows.get(key).job.bodyTrim, trimmedState.rows.get(key).job.bodyTrim);
        }
        assert.equal(after.rows.get('k2').job.matchScore, 40);
        assert.equal(after.rows.get('k3').job.preferenceAssessment.status, 'new');

        // A text BigQuery no longer has: marked, never judged, and never picked again.
        let asked = 0;
        const gone = { ...deps, restoreBodies: async (rows) => { asked += rows.length; return { restored: new Map(), unavailable: new Set(rows.map(row => row.key)) }; } };
        const first = await runBoardReevaluationStep({ state: after, select: row => row.state === 'filtered', careerSnapshotId: CAREER_A, deps: gone });
        assert.equal(first.counts.read, 0);
        const marked = (await loadBoardListingState(storePath)).rows.get('k3');
        assert.ok(marked.job.bodyTrim.unavailable?.at > 0);
        assert.equal(summarizeBoardListingState(await loadBoardListingState(storePath)).bodyUnavailable, 1);
        const second = await runBoardReevaluationStep({ state: await loadBoardListingState(storePath), select: row => row.state === 'filtered', careerSnapshotId: CAREER_A, deps: gone });
        assert.equal(second.done, true);
        assert.equal(asked, 1, 'the marked row is not fetched again');
        // Without a way to fetch text, trimmed rows are left alone rather than judged without it.
        const none = await runBoardReevaluationStep({ state: await loadBoardListingState(storePath), select: row => ['filtered', 'scored'].includes(row.state), careerSnapshotId: CAREER_A, deps });
        assert.equal(none.counts.read, 1, 'only the shown row with its text');
        // BigQuery unreachable (off, offline): the rows that hold their text are still judged, the trimmed ones wait.
        let tried = 0;
        const down = { ...deps, restoreBodies: async () => { tried += 1; throw Object.assign(new Error('BigQuery is off'), { code: 'BODY_UNREACHABLE' }); } };
        const before = await loadBoardListingState(storePath);
        const partial = await runBoardReevaluationStep({ state: before, select: row => ['filtered', 'scored'].includes(row.state), careerSnapshotId: CAREER_A, deps: down });
        assert.equal(tried, 1);
        assert.equal(partial.counts.read, 1, 'the row with its text was judged');
        assert.equal(partial.done, false, 'the trimmed rows are left for later');
        const still = await loadBoardListingState(storePath);
        assert.deepEqual(still.rows.get('k2').job.bodyTrim, before.rows.get('k2').job.bodyTrim, 'a trimmed row is unchanged, not marked');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: a timed-out fetch rejects and restores nothing',
    async run() {
      const client = fakeBigQuery();
      client.hang = true;
      const row = { ...soloRow(1, 'filtered'), job: { ...soloRow(1, 'filtered').job, snippet: undefined, bodyTrim: { v: 1, mark: 'x', from: { kind: 'archive', platform: 'indeed', listingKey: 'indeed:x', recordId: 'rec-1234567890', scrapedAt: new Date(T0).toISOString() }, text: ['snippet'], literal: {} } } };
      delete row.job.snippet;
      await assert.rejects(restoreBoardRowBodies([row], { client, timeoutMs: 20 }), error => error.code === 'BODY_TIMEOUT');
    },
  },
  {
    name: 'board body trim: the handlers trim in the background after an idle caught-up step, at most hourly, and the override pool comes back whole',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = await store(dir, [soloRow(1, 'filtered'), soloRow(2, 'scored', 30), soloRow(3, 'scored', 90)]);
        const originals = new Map([['k1', soloRow(1, 'filtered').job], ['k2', soloRow(2, 'scored', 30).job]]);
        const sources = confirmingArchive();
        let restoreFails = false;
        let restoreCalls = 0;
        sources.restore = async (rows) => {
          restoreCalls += 1;
          if (restoreFails) throw new Error('offline');
          return { restored: new Map(rows.filter(row => row.key === 'k1').map(row => [row.key, originals.get(row.key)])), unavailable: new Set(rows.filter(row => row.key !== 'k1').map(row => row.key)) };
        };
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null, boardBodySources: () => sources,
          boardUnshownMaxAgeMs: null /* fixed past dates: no 7-day expiry (board-listing-expiry.js) */ });
        const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });
        // A window that names no cards starts no pass.
        await call('board-intake-step', { streamIds: [] });
        assert.equal(boardBodyTrimRunning(storePath), null);
        await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
        const pass = boardBodyTrimRunning(storePath);
        assert.ok(pass, 'the pass runs in the background');
        assert.equal((await pass).trimmed, 2);
        await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
        assert.equal(boardBodyTrimRunning(storePath), null, 'not again within the hour');
        assert.equal(sources.asked.length, 1);
        // An emptied, full Board asks for its space now: not within two minutes of the last pass, then at once.
        await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false, urgent: true } });
        assert.equal(boardBodyTrimRunning(storePath), null, 'an urgent pass still waits two minutes');
        const realNow = Date.now;
        try {
          Date.now = () => realNow() + 3 * 60 * 1000;
          await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false, urgent: true } });
          const urgent = boardBodyTrimRunning(storePath);
          assert.ok(urgent, 'an urgent pass skips the hourly wait');
          await urgent;
          await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
          assert.equal(boardBodyTrimRunning(storePath), null, 'an ordinary step waits the hour again');
        } finally { Date.now = realNow; }
        // Board preferences on, then cleared: the pool kept whole for them is trimmed at once, not after the hour.
        await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: true } });
        assert.equal(boardBodyTrimRunning(storePath), null);
        await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
        const cleared = boardBodyTrimRunning(storePath);
        assert.ok(cleared, 'cleared preferences start a pass');
        await cleared;
        const shown = boardShownRows(await loadBoardListingState(storePath));
        assert.deepEqual(shown.rows.map(row => row.listingStreamKey), ['k3']);
        assert.equal(shown.rows[0].snippet, LONG);

        // The preference override reads the pool: k1 comes back whole, k2 is gone from BigQuery and left out (and marked).
        const page = await call('board-intake-candidates', {});
        assert.equal(page.success, true);
        assert.deepEqual(page.filtered.map(row => [row.listingStreamKey, row.snippet, row.bodyTrim]), [['k1', LONG, undefined]]);
        assert.deepEqual(page.scored.map(row => row.listingStreamKey), ['k3']);
        assert.equal(page.bodyUnavailable, 1);
        assert.ok((await loadBoardListingState(storePath)).rows.get('k2').job.bodyTrim.unavailable);
        const written = (await loadBoardListingState(storePath)).rows.get('k1').job;
        assert.deepEqual(written, originals.get('k1'), 'the fetched text is written back whole, once, while the override is on');
        assert.equal(page.revision.rows, (await loadBoardListingState(storePath)).rowsRevision, 'the page is of the rows after the write');
        assert.equal(restoreCalls, 1);
        // Every later read of the pool is local: nothing is fetched again when the rows change.
        await appendBoardListingRecords(storePath, [soloRow(4, 'filtered')], { now: T0 + 5000 });
        const again = await call('board-intake-candidates', {});
        assert.deepEqual(again.filtered.map(row => row.listingStreamKey), ['k1', 'k4']);
        assert.equal(restoreCalls, 1, 'no second fetch');
        // While the override is on the pool is not trimmed again.
        assert.equal(boardBodyTrimCandidates(await loadBoardListingState(storePath), { protectedKeys: [], overrideActive: true }).length, 0);
        // A row trimmed before the override began whose fetch fails: the read fails, the cards are kept, and the next
        // read within a few minutes does not ask BigQuery again.
        const k5 = soloRow(5, 'filtered');
        await appendBoardListingRecords(storePath, [{ ...k5, job: boardTrimmedJob(k5.job, { v: 1, mark: k5.mark, chars: 1, at: T0, from: { kind: 'archive', platform: 'indeed', listingKey: 'indeed:5', recordId: 'rec-5' } }) }], { now: T0 + 6000 });
        restoreFails = true;
        const failed = await call('board-intake-candidates', {});
        assert.equal(failed.success, false);
        assert.equal(failed.code, 'BODY_RESTORE_FAILED');
        assert.equal(restoreCalls, 2);
        assert.equal((await call('board-intake-candidates', {})).code, 'BODY_RESTORE_FAILED');
        assert.equal(restoreCalls, 2, 'a failed fetch waits before the next');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim (owner scenario): a listing ruled out or below 70 for A is trimmed; B, connected later, is judged on the stream copy with its full text, gets its own verdict, and no fetch runs',
    async run() {
      for (const variant of ['ruled out', 'below 70']) {
        const dir = tempDir();
        try {
          const outcome = async (trim) => {
            const root = path.join(dir, trim ? 'trim' : 'plain');
            const storePath = boardListingStorePath(path.join(root, 'canvas.json'), 'board-1');
            fs.mkdirSync(root, { recursive: true });
            let restoreCalls = 0;
            const b = coordinatorBoard({
              streamRoot: path.join(root, 'streams'), storePath,
              filterFor: variant === 'ruled out' ? { a: ['Engineer 1'] } : {},
              // Hangs forever: B must never wait on it.
              restoreBodies: () => { restoreCalls += 1; return new Promise(() => {}); },
            });
            await b.append([
              { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
              { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
            ]);
            await b.untilDone(['A']);
            const forA = [...(await b.load()).rows.values()][0];
            assert.equal(forA.state, variant === 'ruled out' ? 'filtered' : 'scored');
            assert.equal(boardRowShown(forA), false);
            if (trim) {
              const result = await runBoardBodyTrimPass({ storePath, sources: confirmingArchive(), protectedKeys: [], now: () => T0 + 50 });
              assert.equal(result.trimmed, 1);
              assert.equal(boardJobBodyTrimmed([...(await b.load()).rows.values()][0].job), true);
            }
            const steps = await b.untilDone(['A', 'B']);
            const row = [...(await b.load()).rows.values()][0];
            return { steps, row, restoreCalls, calls: b.calls };
          };
          const plain = await outcome(false);
          const trimmed = await outcome(true);
          assert.equal(trimmed.restoreCalls, 0, 'no fetch from BigQuery');
          assert.equal(trimmed.steps, plain.steps, 'the same number of steps');
          assert.deepEqual(trimmed.calls, plain.calls, 'the same judging work');
          assert.equal(trimmed.row.verdicts.B.state, 'scored');
          assert.equal(trimmed.row.scores[CAREER_B].matchScore, 82);
          assert.equal(trimmed.row.verdicts.A.state, variant === 'ruled out' ? 'filtered' : 'scored', 'A keeps its own verdict');
          assert.equal(boardRowShown(trimmed.row), true);
          assert.equal(trimmed.row.job.snippet, LONG, 'the card has its full text');
          assert.equal(trimmed.row.job.bodyTrim, undefined);
          assert.equal(stripAt(trimmed.row), stripAt(plain.row), 'the row is what it is without trimming');
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      }
    },
  },
  {
    name: 'board body trim (owner scenario, lazy streams): trimmed by the stream folder copy, B reads the day back from folder_files, and a pruned, tombstoned day still restores',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-body-trim-lazy-'));
      const sharedRoot = path.join(dir, 'infinite-canvas-shared');
      fs.mkdirSync(sharedRoot, { recursive: true });
      let clock = T0;
      try {
        configureBigQueryOutbox({ root: sharedRoot, app: 'test', now: () => (clock += 1000) });
        const spec = jobStreamsFolderSpec({ sharedRoot });
        const client = fakeBigQuery();
        const options = { client, pid: 61, isAlive };
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        let restoreCalls = 0;
        const b = coordinatorBoard({ streamRoot: spec.dir, storePath, filterFor: { a: ['Engineer 1', 'Engineer 2'], b: ['Engineer 2'] }, restoreBodies: () => { restoreCalls += 1; return new Promise(() => {}); } });
        const sources = createBoardBodySources({ client, streamRoot: spec.dir, streamSpec: spec });

        await openBigQueryFolder(spec, options);
        await b.append([
          { type: 'status', code: 'run-started', runId: 'run-c', run: b.run },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(1), members: { A: {}, B: {} } },
          { type: 'listing', runId: 'run-c', sourceId: 'indeed', job: job(2), members: { A: {}, B: {} } },
        ]);
        await b.untilDone(['A']);
        // Before the push BigQuery holds nothing: nothing is trimmed.
        assert.equal((await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [] })).trimmed, 0);
        await releaseBigQueryFolder(spec, options);
        await openBigQueryFolder(spec, options);
        // A reader brings the day back; its local bytes are the version BigQuery holds.
        for (let position = null, atEnd = false; !atEnd;) ({ position, atEnd } = await readJobListingStream(spec.dir, 'coord-1', position, { limit: 50 }));
        const pass = await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 99 });
        assert.equal(pass.trimmed, 2, pass.failures.join('; '));
        const rel = `${jobListingStreamKey('coord-1')}/${new Date(T0).toISOString().slice(0, 10)}.jsonl`;
        for (const row of (await b.load()).rows.values()) assert.equal(row.job.bodyTrim.from.relPath, rel);
        assert.ok(client.queries.some(query => query.kind === '-- folder_files:body-presence'));

        // The day leaves the disk again (only BigQuery holds it); B is connected and the day is read lazily.
        await releaseBigQueryFolder(spec, options);
        await openBigQueryFolder(spec, options);
        assert.equal(fs.existsSync(path.join(spec.dir, ...rel.split('/'))), false);
        client.queries.length = 0;
        await b.untilDone(['A', 'B']);
        assert.ok(client.queries.some(query => query.kind === '-- files:contents'), 'the day came from folder_files');
        assert.equal(restoreCalls, 0);
        const one = [...(await b.load()).rows.values()].find(row => row.job?.title === 'Engineer 1');
        assert.deepEqual([one.verdicts.A.state, one.verdicts.B.state, one.scores[CAREER_B].matchScore], ['filtered', 'scored', 82]);
        assert.equal(boardRowShown(one), true);
        assert.equal(one.job.snippet, LONG);
        // Engineer 2 is ruled out for B too, judged on the stream copy and saved whole; the next pass trims it again.
        assert.equal((await runBoardBodyTrimPass({ storePath, sources, protectedKeys: [], now: () => T0 + 200 })).trimmed, 1);
        const two = [...(await b.load()).rows.values()].find(row => row.job?.title === 'Engineer 2');
        assert.equal(boardJobBodyTrimmed(two.job), true);

        // Forty days on the day is pruned and tombstoned; the text still comes back from its chunks.
        await b.append([{ type: 'status', code: 'run-finished', runId: 'run-c' }], T0 + 40 * DAY);
        assert.equal((await runJobListingStreamMaintenance(spec.dir, { now: T0 + 40 * DAY })).ageRemoved, 1);
        await releaseBigQueryFolder(spec, options);
        assert.ok(client.rows.some(row => row.rel_path === rel && row.encoding === 'deleted'), 'the day is tombstoned');
        await openBigQueryFolder(spec, options);
        const back = await restoreBoardRowBodies([two], { client, streamSpec: spec });
        assert.deepEqual([...back.unavailable], []);
        assert.equal(back.restored.get(two.key).snippet, LONG);
        assert.equal(boardListingMark(back.restored.get(two.key)), two.mark);
        // The stream folder need not be open in this process (a cold start, a release, a move):
        // the row pins its store, so the text still comes back, in one metadata and one contents query.
        await releaseBigQueryFolder(spec, options);
        client.queries.length = 0;
        const closed = await restoreBoardRowBodies([two], { client });
        assert.deepEqual([...closed.unavailable], []);
        assert.equal(closed.restored.get(two.key).snippet, LONG);
        assert.deepEqual(client.queries.map(query => query.kind), ['-- folder_files:body-presence', '-- files:contents']);
        assert.ok(ms(client.queries[0].params.since) >= T0 - 3 * DAY, 'the metadata read is pruned to the file\'s days');
      } finally {
        await releaseBigQueryFolders({ client: { tableRef: t => t, query: async () => ({ rows: [] }) }, budgetMs: 1 }).catch(() => {});
        configureJobListingStreamStorage(null);
        configureBigQueryOutbox({ root: null });
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'board body trim: an archive record with the same content hash but other text (case, NFC, spacing, clipped) never confirms a trim',
    async run() {
      const dir = tempDir();
      try {
        const rows = [soloRow(1, 'filtered'), soloRow(2, 'filtered'), soloRow(3, 'filtered'), soloRow(4, 'filtered')];
        const storePath = await store(dir, rows);
        const client = fakeBigQuery();
        // Same collapsed, lower-cased hash, different exact text.
        archiveRow(client, rows[0].job, { text: LONG.toUpperCase() });
        archiveRow(client, rows[1].job, { text: LONG.replace(/ /gu, '  ') });
        archiveRow(client, rows[2].job, { text: LONG.slice(0, 100) });
        // Two records of one hash: the older one holds the exact text, the newer one a case variant.
        archiveRow(client, rows[3].job, { at: T0 - 2 * DAY });
        archiveRow(client, rows[3].job, { at: T0 - DAY, text: LONG.toUpperCase() });
        client.rows[client.rows.length - 1].dedup_key = 'newer-case-variant';
        const result = await runBoardBodyTrimPass({ storePath, sources: createBoardBodySources({ client }), protectedKeys: [], now: () => T0 + 1000 });
        assert.equal(result.trimmed, 1, result.failures.join('; '));
        const state = await loadBoardListingState(storePath);
        assert.deepEqual(['k1', 'k2', 'k3', 'k4'].map(key => boardJobBodyTrimmed(state.rows.get(key).job)), [false, false, false, true]);
        const four = state.rows.get('k4');
        assert.equal(four.job.bodyTrim.from.scrapedAt, new Date(T0 - 2 * DAY).toISOString(), 'pinned to the record that holds the exact text');
        const back = await restoreBoardRowBodies([four], { client });
        assert.equal(back.restored.get('k4').snippet, LONG);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: the archive restore reads only the days its records sit in, and halves the days when they pass the bytes limit',
    async run() {
      const dir = tempDir();
      try {
        const rows = [soloRow(1, 'filtered'), soloRow(2, 'filtered'), soloRow(3, 'filtered')];
        const storePath = await store(dir, rows);
        const client = fakeBigQuery();
        archiveRow(client, rows[0].job, { at: T0 - 40 * DAY });
        archiveRow(client, rows[1].job, { at: T0 - 20 * DAY });
        archiveRow(client, rows[2].job, { at: T0 });
        assert.equal((await runBoardBodyTrimPass({ storePath, sources: createBoardBodySources({ client }), protectedKeys: [], now: () => T0 + 1000 })).trimmed, 3);
        const trimmed = [...(await loadBoardListingState(storePath)).rows.values()];
        client.queries.length = 0;
        const query = client.query;
        // More than one day passes the limit; one day alone does not.
        client.query = async (options) => {
          if (options.query.startsWith('-- listing_archive:body-restore') && options.params.days.length > 1) {
            client.queries.push({ kind: 'refused', params: options.params });
            throw Object.assign(new Error('Query exceeded limit for bytes billed: 1073741824. 2147483648 or higher required.'), { errors: [{ reason: 'bytesBilledLimitExceeded' }] });
          }
          return query(options);
        };
        const back = await restoreBoardRowBodies(trimmed, { client });
        assert.deepEqual([...back.unavailable], []);
        assert.equal(back.restored.size, 3);
        const asked = client.queries.filter(item => item.kind === '-- listing_archive:body-restore').map(item => item.params.days);
        assert.deepEqual(asked.flat().sort(), [T0 - 40 * DAY, T0 - 20 * DAY, T0].map(at => new Date(at).toISOString().slice(0, 10)));
        assert.ok(asked.every(days => days.length === 1), 'each day alone once the batch was refused');
        // Another failure is not split: it throws, and no row changes.
        client.query = async () => { throw new Error('backend error'); };
        await assert.rejects(restoreBoardRowBodies(trimmed, { client }), /backend error/u);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: a listing text-trimmed in the first pass and stubbed in the second (after a push) is counted once',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = await store(dir, [soloRow(1, 'filtered'), soloRow(2, 'scored', 30), soloRow(3, 'scored', 90)]);
        // The archive confirms both hidden rows in the first pass; nothing is pushed yet, so the handler pushes
        // (the checkpoint holds every job as it is then, text-trimmed ones included) and runs a second pass that stubs them.
        const pushed = new Map();
        const sources = { ...confirmingArchive(), board: { store: 'board-listings', scopeOf: () => 'scope-1', confirmed: async () => new Map(pushed) } };
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null, boardBodySources: () => sources,
          boardCheckpoint: async (target) => {
            for (const row of (await loadBoardListingState(target)).rows.values()) if (row.job) pushed.set(sha256(JSON.stringify(row.job)), T0 + 1000);
            return { outcome: 'checkpointed' };
          },
          boardCheckpointMinChars: 1, boardUnshownMaxAgeMs: null });
        const logged = [];
        const { logger } = await import('../../shared/electron/logger.js');
        const info = logger.info;
        logger.info = (line, ...rest) => { logged.push(String(line)); return info.call(logger, line, ...rest); };
        let result;
        try {
          await handlers.get('board-intake-step')({}, { canvasFilePath, nodeId: 'board-1', streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
          result = await boardBodyTrimRunning(storePath);
        } finally { logger.info = info; }
        assert.ok(result.checkpoint, 'the second pass ran after the push');
        const after = await loadBoardListingState(storePath);
        assert.equal(after.rows.get('k1').job.bodyTrim.stub, true);
        assert.equal(after.rows.get('k2').job.bodyTrim.stub, true);
        assert.equal(result.trimmed, 2, 'two listings, not four writes');
        assert.equal(result.stubbed, 2);
        const line = logged.find(text => text.includes('hidden listing(s) only in BigQuery'));
        assert.match(line, /kept 2 hidden listing\(s\) only in BigQuery \(2 as stubs;/u);
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board body trim: a trimmed hidden row that becomes a location sibling of a newly shown card gets its text back, in the background',
    async run() {
      const dir = tempDir();
      try {
        configureSharedAppDataRoot(dir);
        const canvasFilePath = path.join(dir, 'canvas.json');
        const storePath = await store(dir, [soloRow(2, 'scored', 60)]);
        const original = soloRow(2, 'scored', 60).job;
        const sources = confirmingArchive();
        const restored = [];
        sources.restore = async (rows) => { restored.push(rows.map(row => row.key)); return { restored: new Map(rows.map(row => [row.key, original])), unavailable: new Set() }; };
        const handlers = new Map();
        registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null, boardBodySources: () => sources,
          boardUnshownMaxAgeMs: null /* fixed past dates: no 7-day expiry (board-listing-expiry.js) */ });
        const call = (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args });
        await call('board-intake-step', { streamIds: [], trim: { protectedKeys: [], overrideActive: false } });
        assert.equal((await boardBodyTrimRunning(storePath)).trimmed, 1);
        assert.equal(boardSiblingRestoreRunning(storePath), null, 'not a sibling yet: nothing to bring back');
        // The same posting in Denver scores 80 and is shown: the Austin row is now its location sibling.
        await appendBoardListingRecords(storePath, [soloRow(5, 'scored', 80, { job: { title: 'Engineer 2', location: 'Denver, CO' } })], { now: T0 + 5000 });
        const sent = boardShownRows(await loadBoardListingState(storePath));
        assert.equal(sent.rows.find(row => row.listingStreamKey === 'k2').snippet, undefined, 'without its text the sibling could not be merged');
        // The window learns that the text is on its way, and waits for it before building on its own.
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        const restoreNow = sources.restore;
        sources.restore = async (rows) => { await gate; return restoreNow(rows); };
        const waiting = await call('board-intake-state', { includeRows: true });
        assert.equal(waiting.siblingTextPending, true);
        const run = boardSiblingRestoreRunning(storePath);
        assert.ok(run, 'the state asks for the fetch, in the background');
        assert.equal((await call('board-intake-state', { includeRows: true, known: waiting.revision })).siblingTextPending, true, 'still on its way');
        release();
        assert.equal(await run, 1);
        assert.equal((await call('board-intake-state', { includeRows: true })).siblingTextPending, false, 'back: the Board builds');
        assert.deepEqual(restored, [['k2']]);
        const after = await loadBoardListingState(storePath);
        assert.equal(boardJobBodyTrimmed(after.rows.get('k2').job), false);
        assert.deepEqual(after.rows.get('k2').job, original, 'the row is whole again, as it was');
        const now = boardShownRows(after);
        assert.equal(now.rows.find(row => row.listingStreamKey === 'k2').snippet, LONG);
        // A sibling is never trimmed again.
        assert.deepEqual(boardBodyTrimCandidates(after, { protectedKeys: [] }).map(row => row.key), []);
        // BigQuery cannot be read: after the failed fetch the Board builds without the text (it is fetched again later).
        sources.restore = async () => { throw new Error('offline'); };
        const sixth = soloRow(6, 'scored', 60, { job: { title: 'Engineer 2', location: 'Boston, MA' } });
        await appendBoardListingRecords(storePath, [{ ...sixth, job: boardTrimmedJob(sixth.job, { v: 1, mark: sixth.mark, chars: 1, at: T0, from: { kind: 'archive', platform: 'indeed', listingKey: 'indeed:6', recordId: 'rec-6' } }) }], { now: T0 + 7000 });
        assert.equal(boardJobBodyTrimmed((await loadBoardListingState(storePath)).rows.get('k6').job), true);
        assert.equal((await call('board-intake-state', { includeRows: true })).siblingTextPending, true);
        await boardSiblingRestoreRunning(storePath);
        assert.equal((await call('board-intake-state', { includeRows: true })).siblingTextPending, false, 'after a failure it does not wait');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
