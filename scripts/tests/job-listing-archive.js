// Phase 5: the listing archive write path and run-start read (BigQuery only), and the stream maintenance pass (D9).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ARCHIVE_ADAPTER_VERSIONS, ARCHIVE_TEXT_MAX_CHARS, absolutePostedAt, archiveContentHash, archiveListingKey, buildCoverageClaim, buildListingRecord,
  buildSearchKey, buildSightingRecord, buildTombstoneRecord, classifySnapshotFailure, coverageSpan, createListingArchiveRun, loadArchiveSnapshot,
  localIsoDay, normalizeArchiveQuery, startOfLocalDay, structuralDropReason,
} from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';
import {
  JOB_LISTING_STREAM_RETENTION_MS, appendJobListingStreamRecords, jobListingStreamDay, runJobListingStreamMaintenance,
} from '../../shared/electron/ipc/jobListingStream.js';
import { buildJobCoordinatorReport } from '../../shared/electron/ipc/bugReport/jobCoordinatorSnapshot.js';
import { ARCHIVE_SNAPSHOT_TIMEOUT_MS, COVERAGE_SNAPSHOT_TIMEOUT_MS, onArchiveAppend } from '../../shared/electron/bigquery/listingArchiveStore.js';

const read = relative => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 10, 25, 15, 0, 0).getTime();
const LONG = 'A day-to-day description of the role. '.repeat(30);

const job = (n, extra = {}) => ({
  source: 'linkedin', jobkey: `li-${n}`, title: `Engineer ${n}`, company: 'Acme', location: 'Remote', url: `https://www.linkedin.com/jobs/view/${n}`,
  posted: '2026-11-24', snippet: LONG, pairIndexes: [0], score: 91, roleScreens: { m: { outcome: 'match' } }, applyOptions: [{ url: 'x' }], ...extra,
});
const baseKey = overrides => buildSearchKey({ platform: 'linkedin', query: 'Data  Engineer', location: 'United States', parameters: { sort: 'R', country: 'US' }, ...overrides });
const tempRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'archive-'));
const makeRun = (overrides = {}) => {
  const appended = [];
  const run = createListingArchiveRun({
    runId: 'run-1', startedAt: T0, sourceIds: ['linkedin', 'indeed'], queries: ['data engineer'],
    pairs: { locations: ['United States'], countries: ['US'], eligible: () => true },
    parametersFor: () => ({ sort: 'R', country: 'US' }), windowDaysFor: () => 5, now: () => T0 + 1000,
    append: records => { appended.push(...records); return records.length; }, mirrorActive: () => true,
    load: async () => ({ ok: true, byListingKey: new Map(), rows: 0, durationMs: 1 }), ...overrides,
  });
  return { run, appended };
};

export default [
  {
    name: 'archive keys: search keys fold case and spacing, differ by every request part, and bypass on an unknown parameter',
    run() {
      const a = baseKey();
      assert.equal(a.key, baseKey({ query: ' data engineer ' }).key, 'case and whitespace fold');
      assert.equal(normalizeArchiveQuery('Data  Engineer'), 'data engineer');
      for (const change of [{ query: 'data scientist' }, { location: 'Canada' }, { host: 'www.linkedin.ca' }, { parameters: { sort: 'DD', country: 'US' } },
        { parameters: { sort: 'R', country: 'CA' } }, { adapterVersion: ARCHIVE_ADAPTER_VERSIONS.linkedin + 1 }]) {
        assert.notEqual(baseKey(change).key, a.key, JSON.stringify(change));
      }
      assert.notEqual(buildSearchKey({ platform: 'dice', query: 'q', parameters: { radius: 30 } }).key, buildSearchKey({ platform: 'dice', query: 'q', parameters: { radius: 50 } }).key);
      assert.equal(baseKey({ parameters: { sort: 'R', somethingNew: 1 } }), null, 'a parameter outside the schema bypasses the archive');
      assert.equal(buildSearchKey({ platform: 'nowhere', query: 'q' }), null);
      assert.equal(baseKey().parts.dateKind, 'seconds');
      assert.equal(archiveListingKey(job(1)), 'linkedin:li-1');
      assert.equal(archiveListingKey({ source: 'google', title: 'T', company: 'C', location: 'L' }), null, 'a title, company and location identity is not a listing key');
      assert.equal(archiveContentHash(job(1)), archiveContentHash(job(1, { score: 5 })), 'scores are not part of the content');
      assert.notEqual(archiveContentHash(job(1)), archiveContentHash(job(1, { snippet: `${LONG} changed` })));
    },
  },
  {
    name: 'archive records: stable ids, only facts as read, absolute dates only from date labels, stamps verbatim, text bounded',
    run() {
      const stamp = { verdict: 'open', basis: 'page', at: T0 - 1000, board: 'linkedin' };
      const readAt = T0 - 5000;
      const rec = buildListingRecord(job(1, { listingLiveness: stamp, boardClosed: { at: 5 } }), { searchKey: 'sk', readAt, runId: 'r' });
      assert.equal(rec.recordId, buildListingRecord(job(1, { listingLiveness: stamp, boardClosed: { at: 5 } }), { searchKey: 'sk', readAt, runId: 'other' }).recordId, 'the id folds repeats of the same read');
      assert.notEqual(rec.recordId, buildListingRecord(job(1), { readAt: readAt + 1 }).recordId);
      assert.match(rec.recordId, /^[0-9a-f]{64}$/);
      assert.equal(rec.kind, 'detail');
      assert.equal(rec.scrapedAt, new Date(readAt).toISOString());
      assert.deepEqual(rec.listingLiveness, stamp);
      assert.deepEqual(rec.boardClosed, { at: 5 });
      for (const forbidden of ['score', 'roleScreens', 'applyOptions', 'members', 'pairIndexes']) assert.equal(JSON.stringify(rec).includes(`"${forbidden}"`), false, forbidden);
      assert.equal(rec.postedAbsolute, new Date(2026, 10, 24).toISOString());
      assert.equal(buildListingRecord(job(2, { posted: '3 days ago' }), { readAt }).postedAbsolute, null, 'a relative label is never resolved against now');
      assert.equal(absolutePostedAt('2026-11-24', 'dice'), null, 'Dice dates are not trusted');
      assert.equal(buildListingRecord(job(3, { snippet: 'too short' }), { readAt }).kind, 'card', 'no usable text is a card, never served as text');
      assert.equal(buildListingRecord(job(4, { descriptionDeferredReason: 'description-rate-limited' }), { readAt }).kind, 'card');
      const huge = buildListingRecord(job(5, { snippet: 'x'.repeat(ARCHIVE_TEXT_MAX_CHARS + 50) }), { readAt });
      assert.equal(huge.text.length, ARCHIVE_TEXT_MAX_CHARS);
      assert.equal(huge.textTruncated, true);
      assert.equal(buildListingRecord(job(6), { readAt: 0 }), null, 'a row without a read time is not archived');
      assert.equal(buildListingRecord({ source: 'google', title: 'T' }, { readAt }), null);
      const tomb = buildTombstoneRecord(job(7), { reason: 'official-closed-ats', at: readAt });
      assert.equal(tomb.kind, 'tombstone');
      assert.equal(tomb.listingKey, 'linkedin:li-7');
      assert.equal(buildTombstoneRecord(job(7), { reason: '', at: readAt }), null);
      const sighting = buildSightingRecord({ searchKey: 'sk', runId: 'r', runStartedAt: T0, platform: 'linkedin', listingKey: 'linkedin:li-1', page: 2, rank: 3, posted: '1 day ago' });
      assert.equal(sighting.kind, 'coverage', 'a sighting goes to the coverage table so it never hides a listing record');
      assert.equal(sighting.recordId, buildSightingRecord({ searchKey: 'sk', runId: 'r', runStartedAt: T0 + 5, platform: 'linkedin', listingKey: 'linkedin:li-1', page: 2, rank: 9 }).recordId);
    },
  },
  {
    name: 'archive tombstones: only a structural close, never a held 404 burst or a plain board closed stamp',
    run() {
      const ats = job(1, { listingLiveness: { verdict: 'closed', basis: 'ai' }, officialPosting: {} });
      assert.equal(structuralDropReason(job(2, { descriptionDeferredReason: 'indeed-job-unavailable' }), { reason: 'dropped-settled' }), 'indeed-job-unavailable');
      assert.equal(structuralDropReason(job(3), { reason: 'dropped-settled' }), null, 'a board closed stamp alone is not structural');
      assert.equal(structuralDropReason(job(4, { listingLiveness: { verdict: 'pending', basis: 'http-404-burst-held' } }), { reason: 'deferred-unchecked' }), null);
      assert.equal(structuralDropReason(ats, { reason: 'dropped-official-closed' }), null, 'no ATS evidence on the row, no tombstone');
    },
  },
  {
    name: 'archive coverage: today is never claimed, the first day is unknown, and only complete natural-stop walks write a claim',
    run() {
      const span = coverageSpan({ platform: 'indeed', startedAt: T0, horizonDays: 5 });
      assert.equal(span.coveredTo, '2026-11-24', 'the local day holding the walk start is excluded');
      assert.equal(span.coveredFrom, '2026-11-21', 'start of (T - 5 days) plus one day');
      assert.equal(coverageSpan({ platform: 'indeed', startedAt: T0, horizonDays: 1 }), null, 'nothing is left of a one day horizon');
      assert.equal(coverageSpan({ platform: 'glassdoor', startedAt: T0, horizonDays: 7 }), null, 'Glassdoor never claims');
      assert.equal(coverageSpan({ platform: 'google', startedAt: T0, horizonDays: 7 }), null);
      assert.equal(coverageSpan({ platform: 'dice', startedAt: T0, horizonDays: 21 }), null, 'Dice sends no date filter above one week');
      assert.equal(coverageSpan({ platform: 'dice', startedAt: T0, horizonDays: 7 }).coveredFrom, '2026-11-20', 'Dice SEVEN bounds to six days');
      assert.equal(coverageSpan({ platform: 'usajobs', startedAt: T0, horizonDays: 90 }), null, 'USAJobs sends a date only up to 60 days');
      const ok = { platform: 'indeed', searchKey: 'sk', runId: 'r', runStartedAt: T0, horizonDays: 5, stopReasons: new Set(['age-window']), sentDateParameter: 5 };
      const { claim } = buildCoverageClaim(ok);
      assert.equal(claim.recordType, 'claim');
      assert.equal(claim.coveredFrom, '2026-11-21');
      assert.equal(claim.cap, null);
      assert.equal(claim.recordId, buildCoverageClaim(ok).claim.recordId);
      const skipped = overrides => buildCoverageClaim({ ...ok, ...overrides });
      assert.equal(skipped({ stopReasons: ['page-cap'] }).skipped, 'not-natural-stop');
      assert.equal(skipped({ stopReasons: ['age-window', 'blocked'] }).skipped, 'not-natural-stop');
      assert.equal(skipped({ stopReasons: [] }).skipped, 'not-natural-stop');
      assert.equal(skipped({ cap: 40 }).skipped, 'capped');
      assert.equal(skipped({ blocked: true }).skipped, 'blocked');
      assert.equal(skipped({ complete: false }).skipped, 'incomplete');
      assert.equal(skipped({ landedDateParameter: null }).skipped, 'landed-filter-mismatch');
      assert.equal(skipped({ landedDateParameter: 3 }).skipped, 'landed-filter-mismatch');
      assert.ok(skipped({ landedDateParameter: 5 }).claim);
    },
  },
  {
    name: 'archive coverage: day arithmetic uses calendar fields across a DST change',
    run() {
      const before = process.env.TZ;
      try {
        process.env.TZ = 'America/New_York';
        const start = new Date(2026, 2, 10, 15, 0, 0).getTime(); // after the 2026-03-08 spring-forward
        const span = coverageSpan({ platform: 'indeed', startedAt: start, horizonDays: 7 });
        assert.equal(span.coveredFrom, '2026-03-04');
        assert.equal(span.coveredTo, '2026-03-09');
        assert.equal(span.timeZone, 'America/New_York');
        assert.equal(localIsoDay(startOfLocalDay(start, 1)), '2026-03-11');
        assert.equal(new Date(startOfLocalDay(start)).getHours(), 0);
      } finally {
        if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
      }
    },
  },
  {
    name: 'archive run: settled rows become records; derived, weak-key and unread-time rows are skipped; the run never fails on a write error',
    async run() {
      const { run, appended } = makeRun();
      const rows = [job(1), job(2), job(3, { descriptionSource: 'employer-posting' }), { source: 'google', title: 'No key', company: 'C', location: 'L', snippet: LONG }, job(9)];
      run.noteRead('linkedin', [job(1), job(2), job(3)]);
      // LinkedIn text comes from an HTTP detail read; the run confirms the rows that read gave text for.
      const teaser = n => ({ ...job(n), snippet: '', description: '' });
      run.noteHttpRead('linkedin', [teaser(1), teaser(2)], [job(1), job(2)]);
      await run.writeSettled({ rows, drops: [{ dropped: job(5, { descriptionDeferredReason: 'indeed-page-unavailable' }), reason: 'dropped-settled' }, { dropped: job(6), reason: 'dropped-settled' }] });
      const kinds = appended.map(record => `${record.kind}:${record.listingKey}`).sort();
      assert.deepEqual(kinds, ['detail:linkedin:li-1', 'detail:linkedin:li-2', 'tombstone:linkedin:li-5'].sort());
      assert.ok(appended.find(record => record.listingKey === 'linkedin:li-1').searchKey, 'the record names its search key');
      const summary = run.summary();
      assert.equal(summary.written.listings, 2);
      assert.equal(summary.written.tombstones, 1);
      assert.equal(summary.written.skippedDerived, 1);
      assert.equal(summary.written.skippedWeakKey, 1);
      assert.equal(summary.written.skippedNoReadTime, 1, 'a row with no read time (job 9) is skipped');
      const throwing = makeRun({ append: () => { throw new Error('outbox exploded'); } });
      throwing.run.noteRead('linkedin', [job(1)]);
      await throwing.run.writeSettled({ rows: [job(1)] });
      await throwing.run.finish({});
      assert.equal(throwing.run.summary().written.queued, 0);
      // The real store with the mirror off queues nothing and never throws.
      assert.equal(onArchiveAppend([buildListingRecord(job(1), { readAt: T0 })]), 0);
      const offline = createListingArchiveRun({ runId: 'r', startedAt: T0, sourceIds: ['linkedin'], queries: ['q'], pairs: { locations: [''], countries: [''], eligible: () => true } });
      offline.noteRead('linkedin', [job(1)]);
      await offline.writeSettled({ rows: [job(1)] });
      assert.equal(offline.summary().written.queued, 0);
    },
  },
  {
    name: 'archive run: sightings and claims are written at the end, and only an unfinished or capped walk writes no claim',
    async run() {
      const natural = makeRun();
      natural.run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [{ source: 'indeed', jobkey: 'a', posted: '1 day ago' }, { source: 'indeed', jobkey: 'b' }] });
      await natural.run.finish({ completedSourceIds: ['indeed'], sourceResults: { indeed: { stopReasons: new Set(['age-window']), pagesWalked: 3, jobs: [1, 2] } } });
      assert.equal(natural.appended.filter(record => record.recordType === 'sighting').length, 2);
      const claims = natural.appended.filter(record => record.recordType === 'claim');
      assert.deepEqual(claims.map(claim => claim.platform), ['indeed'], 'linkedin has no walk result and is not completed');
      assert.equal(claims[0].horizonDays, 5);
      for (const [name, args] of [
        ['blocked', { completedSourceIds: [], sourceResults: { indeed: { stopReasons: ['age-window'] } } }],
        ['user finish', { completedSourceIds: ['indeed'], collectionDisposition: 'user-finished-partial', sourceResults: { indeed: { stopReasons: ['age-window'] } } }],
        ['unfinished source', { completedSourceIds: ['indeed'], hasUnfinishedSources: true, sourceResults: { indeed: { stopReasons: ['age-window'] } } }],
        ['page cap', { completedSourceIds: ['indeed'], sourceResults: { indeed: { stopReasons: ['page-cap'] } } }],
      ]) {
        const other = makeRun();
        await other.run.finish(args);
        assert.equal(other.appended.filter(record => record.recordType === 'claim').length, 0, name);
      }
    },
  },
  {
    name: 'archive run: a sighting rank is rankOffset plus position, and a load-more list is noted once per card across passes',
    async run() {
      const cards = Array.from({ length: 5 }, (_, n) => ({ source: 'indeed', jobkey: `lm-${n}` }));
      const { run, appended } = makeRun();
      // Pass 1 shows cards 0-1; pass 2 re-extracts the list but only the three new cards are reported.
      run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: cards.slice(0, 2) });
      run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 2, jobs: cards.slice(2), rankOffset: 2 });
      run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 3, jobs: [{ source: 'indeed', jobkey: 'bad-offset' }], rankOffset: -4 });
      await run.finish({});
      const sightings = appended.filter(record => record.recordType === 'sighting');
      assert.deepEqual(Object.fromEntries(sightings.map(record => [record.listingKey, record.rank])), {
        'indeed:lm-0': 1, 'indeed:lm-1': 2, 'indeed:lm-2': 3, 'indeed:lm-3': 4, 'indeed:lm-4': 5, 'indeed:bad-offset': 1,
      });
      assert.equal(sightings.length, 6, 'each card is one sighting, not one per pass');
      const scraper = read('apps/job-search/electron/ipc/browser/manualScraper.js');
      assert.match(scraper, /jobs: loadMoreSelector \? extracted\.slice\(loadMorePrevCount\) : extracted,/);
      assert.match(scraper, /rankOffset: loadMoreSelector \? Math\.min\(loadMorePrevCount, extracted\.length\) : 0,/);
    },
  },
  {
    name: 'archive run: bounded sightings and read times, never a local file',
    run() {
      const source = read('apps/job-search/electron/ipc/jobs/listingArchive.js');
      assert.equal(/from 'node:(fs|os)'|node:fs|writeFile|appendFile|mkdir/.test(source), false, 'the archive stores nothing locally');
      assert.match(source, /ARCHIVE_MAX_SIGHTINGS/);
      assert.match(source, /ARCHIVE_MAX_READ_TIMES/);
    },
  },
  {
    name: 'archive snapshot: every failure mode leaves an empty snapshot and a reason, and a miss reads live',
    async run() {
      const keysByPlatform = { linkedin: ['k1'], indeed: ['k2'] };
      const rec = (key, extra = {}) => ({ listingKey: key, kind: 'detail', text: 'x'.repeat(100), ...extra });
      const ok = await loadArchiveSnapshot({ keysByPlatform, mirrorActive: () => true, load: async ({ platform }) => ({ ok: true, byListingKey: new Map([[`${platform}:a`, rec(`${platform}:a`)]]), rows: 1 }) });
      assert.equal(ok.ok, true);
      assert.equal(ok.rows, 2);
      assert.equal(ok.byPlatform.get('linkedin').get('linkedin:a').kind, 'detail');
      const failure = async (opts) => loadArchiveSnapshot({ keysByPlatform, mirrorActive: () => true, ...opts });
      assert.equal((await failure({ mirrorActive: () => false })).unavailableReason, 'mirror-off');
      assert.equal((await failure({ keysByPlatform: {} })).unavailableReason, 'no-search-keys');
      assert.equal((await failure({ load: async () => ({ ok: false, error: 'Could not load the default credentials' }) })).unavailableReason, 'no-credentials');
      assert.equal((await failure({ load: async () => ({ ok: false, error: 'getaddrinfo ENOTFOUND bigquery.googleapis.com' }) })).unavailableReason, 'offline');
      assert.equal((await failure({ load: async () => ({ ok: false, error: 'Archive snapshot timed out after 10000 ms.' }) })).unavailableReason, 'timeout');
      assert.equal((await failure({ load: async () => ({ ok: false, error: 'Invalid query' }) })).unavailableReason, 'error');
      assert.equal((await failure({ load: async () => { throw new Error('boom'); } })).unavailableReason, 'error');
      const started = Date.now();
      const hung = await failure({ timeoutMs: 20, load: () => new Promise(() => {}) });
      assert.equal(hung.unavailableReason, 'timeout', 'a read that never answers is given up on');
      assert.ok(Date.now() - started < 3000);
      assert.equal(hung.byPlatform.size, 0);
      const partial = await failure({ load: async ({ platform }) => (platform === 'linkedin' ? { ok: true, byListingKey: new Map([['linkedin:a', rec('linkedin:a')]]) } : { ok: false, error: 'x' }) });
      assert.equal(partial.ok, true, 'one platform failing leaves the others usable');
      assert.deepEqual(partial.platformsFailed, ['indeed']);
      assert.deepEqual(partial.platformFailureReasons, { indeed: 'error' }, 'each failed platform keeps its own reason for the report');
      const slowOne = await failure({ load: async ({ platform }) => (platform === 'linkedin' ? { ok: true, byListingKey: new Map() } : { ok: false, error: 'Archive snapshot timed out after 10000 ms.' }) });
      assert.deepEqual(slowOne.platformFailureReasons, { indeed: 'timeout' });
      // Bug report 2026-12-04: per-platform reads took 10–21 s, and a 30 s bound was still exceeded (2026-12-13), so the listing snapshot allows 60 s; the walk-plan coverage read stays at 10 s.
      assert.equal(ARCHIVE_SNAPSHOT_TIMEOUT_MS, 60000);
      assert.equal(COVERAGE_SNAPSHOT_TIMEOUT_MS, 10000);
      const bounded = await failure({ maxRows: 1, load: async ({ platform }) => ({ ok: true, byListingKey: new Map([[`${platform}:a`, rec('a')], [`${platform}:b`, rec('b')]]) }) });
      assert.equal(bounded.rows, 1, 'the row bound holds across the whole snapshot');
      assert.equal(bounded.truncated, true);
      const byBytes = await failure({ maxBytes: 100, load: async () => ({ ok: true, byListingKey: new Map([['a', rec('a')]]) }) });
      assert.equal(byBytes.rows, 0);
      assert.equal(byBytes.truncated, true);
      assert.equal(classifySnapshotFailure('Access Denied: permission bigquery.jobs.create'), 'no-credentials');
    },
  },
  {
    name: 'archive run: the snapshot is per run, never awaited by the walk, summarized, and dropped at the end',
    async run() {
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      const { run } = makeRun({ load: async () => { await gate; return { ok: true, byListingKey: new Map([['linkedin:li-1', { listingKey: 'linkedin:li-1', kind: 'detail', text: 'x' }]]) }; } });
      assert.equal(run.summary().unavailableReason, 'not-started');
      void run.startSnapshot();
      assert.equal(run.lookup('linkedin', 'linkedin:li-1'), null, 'a lookup before the read finishes is a miss');
      assert.equal(run.summary().unavailableReason, 'pending');
      const started = Date.now();
      await run.settleSnapshot(30);
      assert.ok(Date.now() - started < 1000, 'the end of a run waits only a short grace');
      release();
      await run.settleSnapshot(1000);
      assert.equal(run.lookup('linkedin', 'linkedin:li-1').kind, 'detail');
      const summary = run.summary();
      assert.equal(summary.available, true);
      assert.equal(summary.snapshotRows, 2, 'one row per platform answered');
      assert.deepEqual(summary.searchKeys, { linkedin: 1, indeed: 1 });
      run.close();
      assert.equal(run.lookup('linkedin', 'linkedin:li-1'), null, 'the snapshot is dropped with the run');
      const off = makeRun({ mirrorActive: () => false });
      await off.run.startSnapshot();
      assert.equal(off.run.summary().unavailableReason, 'mirror-off');
      assert.equal(off.run.summary().available, false);
    },
  },
  {
    name: 'archive evidence (E1, E2, E6): counted passively from sightings against the snapshot',
    async run() {
      const closed = { listingKey: 'indeed:gone', kind: 'tombstone', platform: 'indeed' };
      const stillOpen = { listingKey: 'indeed:seen', kind: 'detail', platform: 'indeed', postedAbsolute: new Date(T0 - 2 * DAY).toISOString() };
      const missing = { listingKey: 'indeed:lost', kind: 'detail', platform: 'indeed', postedAbsolute: new Date(T0 - 2 * DAY).toISOString() };
      const { run } = makeRun({
        load: async ({ platform, searchKeys }) => ({ ok: true, byListingKey: new Map(platform === 'indeed'
          ? [closed, stillOpen, missing].map(record => [record.listingKey, { ...record, searchKey: searchKeys[0] }]) : []) }),
      });
      await run.startSnapshot();
      run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [{ source: 'indeed', jobkey: 'gone' }, { source: 'indeed', jobkey: 'seen' }] });
      const evidence = run.summary({ endedAt: T0 + 2 * DAY }).evidence;
      assert.deepEqual(evidence.e1.indeed, { sighted: 2, knownClosed: 1, knownClosedStillListed: 1 });
      const e2 = Object.values(evidence.e2)[0];
      assert.deepEqual(e2, { archived: 2, missingNow: 1 });
      assert.equal(evidence.e6.crossedLocalMidnight, true);
      assert.equal(typeof evidence.e6.timeZone === 'string' || evidence.e6.timeZone === null, true);
    },
  },
  {
    name: 'stream maintenance: old days go by age, then the oldest by a total byte cap, never the newest day of a stream',
    async run() {
      const root = tempRoot();
      try {
        const rec = n => ({ type: 'listing', key: `k${n}`, runId: 'r', sourceId: 'linkedin', job: { title: `T${n}`, company: 'C', url: `https://x/${n}`, source: 'linkedin', snippet: 'y'.repeat(200) } });
        for (let d = 0; d < 4; d += 1) {
          await appendJobListingStreamRecords(root, 'a', [rec(d), rec(d + 10)], { now: T0 + d * DAY });
          await appendJobListingStreamRecords(root, 'b', [rec(d + 20)], { now: T0 + d * DAY });
        }
        const files = () => { const dirs = fs.readdirSync(root); return dirs.flatMap(dir => fs.readdirSync(path.join(root, dir)).filter(name => name.endsWith('.jsonl')).map(name => `${dir}/${name}`)); };
        assert.equal(files().length, 8);
        const none = await runJobListingStreamMaintenance(root, { now: T0 + 3 * DAY });
        assert.equal(none.ageRemoved + none.capRemoved, 0);
        assert.equal(none.streams, 2);
        const capped = await runJobListingStreamMaintenance(root, { now: T0 + 3 * DAY, maxBytes: 1 });
        assert.equal(capped.ageRemoved, 0);
        assert.equal(capped.capRemoved, 6, 'everything but the newest day file of each stream');
        assert.equal(files().length, 2);
        for (const dir of fs.readdirSync(root)) assert.deepEqual(fs.readdirSync(path.join(root, dir)).filter(name => name.endsWith('.jsonl')), [`${jobListingStreamDay(T0 + 3 * DAY)}.jsonl`]);
        const aged = await runJobListingStreamMaintenance(root, { now: T0 + 3 * DAY + JOB_LISTING_STREAM_RETENTION_MS + 2 * DAY });
        assert.equal(aged.ageRemoved, 2);
        assert.equal(files().length, 0);
        // Missing root, bad time: best effort, never a throw.
        assert.deepEqual((await runJobListingStreamMaintenance('/nonexistent/path', { now: T0 })).streams, 0);
        assert.equal((await runJobListingStreamMaintenance(root, { now: 'x' })).ageRemoved, 0);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'archive wiring: written after settle, summarized into the saved savings, and streams are maintained at startup and after each run',
    run() {
      const handler = read('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert.match(handler, /await settleScrapedRowsForScoring\(kept[\s\S]{0,400}kept = officialResolution\.jobs;\s*[^\n]*\n[^\n]*\n\s*await archiveRun\.writeSettled\(\{ rows: officialResolution\.jobs, drops: officialResolution\.boardClosedDrops \}\)/);
      assert.match(handler, /void archiveRun\.startSnapshot\(\)/, 'the read is started, never awaited by the walk');
      assert.match(handler, /archiveRun\.noteRead\(sourceId, jobs\)/);
      assert.match(handler, /archiveRun\.noteSighting\(\{ sourceId, queryIndex, page, jobs \}\)/);
      assert.match(handler, /coordinatorSavings: withWalkWindowHours\(\s*\{ \.\.\.savings\.summary\([^\n]*archive: archiveSummary \}/);
      assert.match(handler, /runJobListingStreamMaintenance\(jobListingStreamRoot\(\)/);
      assert.match(read('shared/electron/main.js'), /runJobListingStreamMaintenance\(jobListingStreamRoot\(\)/);
      assert.match(read('shared/electron/ipc/bugReport/jobCoordinatorSnapshot.js'), /listing archive \(BigQuery\)/);
    },
  },
  {
    name: 'archive report: the Coordinator section prints the archive summary as counts and fixed codes',
    run() {
      const archive = { available: false, unavailableReason: 'mirror-off', snapshotRows: 0, snapshotMs: 3, written: { listings: 4, tombstones: 1, sightings: 9, claims: 2, skippedNoReadTime: 5 },
        evidence: { e1: { indeed: { sighted: 7, knownClosed: 2, knownClosedStillListed: 1 } }, e2: { 'indeed:abcd1234': { archived: 6, missingNow: 2 } }, e6: { crossedLocalMidnight: true, utcOffsetChangedDuringRun: false } } };
      const text = buildJobCoordinatorReport([{ id: 'c', type: 'jobcoordinator', data: { lastRunSavings: { complete: true, runId: 'r', archive } } }], [], null, { now: T0 });
      assert.match(text, /listing archive \(BigQuery\): unavailable \(mirror-off\)/);
      assert.match(text, /queued listings 4 · tombstones 1 · sightings 9 · claims 2/);
      assert.match(text, /E1 `indeed`: sighted 7 · known closed 2 · still listed 1/);
      assert.match(text, /E2 `indeed:abcd1234`: archived in window 6 · missing now 2/);
      assert.match(text, /E6: crossed local midnight yes/);
    },
  },
  {
    name: 'archive review fixes: no claim on a resumed run, with source errors or after a post-walk cap; the stream byte cap is opt-in; the snapshot is opt-in',
    async run() {
      const claimsOf = async (runOverrides, sourceResult) => {
        const { run, appended } = makeRun(runOverrides);
        await run.finish({ completedSourceIds: ['indeed'], sourceResults: { indeed: { stopReasons: new Set(['age-window']), pagesWalked: 3, jobs: [], ...sourceResult } } });
        return appended.filter(record => record.recordType === 'claim').length;
      };
      assert.equal(await claimsOf({}, {}), 1);
      assert.equal(await claimsOf({ claimsAllowed: false }, {}), 0, 'resumed run');
      assert.equal(await claimsOf({}, { errors: 2 }), 0, 'source errors');
      assert.equal(await claimsOf({}, { stopReasons: new Set(['age-window', 'jobs-per-platform']) }), 0, 'cap added after the walk');
      let loads = 0;
      const off = makeRun({ snapshotEnabled: false, load: async () => { loads += 1; return { ok: true, byListingKey: new Map() }; } });
      await off.run.startSnapshot();
      assert.equal(loads, 0, 'no billed read unless opted in');
      const root = tempRoot();
      try {
        for (let d = 0; d < 3; d += 1) await appendJobListingStreamRecords(root, 'a', [{ type: 'listing', key: `k${d}`, runId: 'r', sourceId: 'linkedin', job: { title: 'T', company: 'C', url: `https://x/${d}`, source: 'linkedin' } }], { now: T0 + d * DAY });
        const result = await runJobListingStreamMaintenance(root, { now: T0 + 3 * DAY });
        assert.equal(result.capRemoved, 0, 'default maintenance never deletes unread days by size');
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
];
