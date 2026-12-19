// Phase 8: coverage claims and gap lowering. Every platform switch is OFF by default; these tests pin the proofs a
// lowering needs (and that any missing proof walks the whole request), the claim-writing rules, the fail-open modes,
// the day arithmetic (DST, zone), and the passive E1/E2/E6 evidence. Nothing here calls a provider.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ARCHIVE_ADAPTER_VERSIONS, buildCoverageClaim, buildListingRecord, buildSearchKey, buildSightingRecord, createListingArchiveRun,
  startOfLocalDay,
} from '../../apps/job-search/electron/ipc/jobs/listingArchive.js';
import {
  ARCHIVE_COVERAGE_DEFAULTS, archiveCoveragePlatforms, createCoverageRun, planCoverageGap, roundHorizonDays, servedRowsForPlan,
  subtractLocalDays, usableClaims,
} from '../../apps/job-search/electron/ipc/jobs/listingCoverage.js';
import { queryListingCoverageSnapshot } from '../../shared/electron/bigquery/listingArchiveStore.js';
import { buildJobCoordinatorReport } from '../../shared/electron/ipc/bugReport/jobCoordinatorSnapshot.js';

const read = relative => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const LONG = 'The role owns data pipelines end to end and works with analysts. '.repeat(20);
const T = new Date(2026, 10, 25, 15, 0, 0).getTime();   // this run
const TC = new Date(2026, 10, 23, 15, 0, 0).getTime();  // the earlier run that wrote the claim
const SEARCH = { platform: 'linkedin', host: 'www.linkedin.com', query: 'data engineer', location: 'United States', parameters: { country: 'US' } };
const KEY = buildSearchKey(SEARCH).key;

const linkedinJob = (n, extra = {}) => ({
  source: 'linkedin', title: `Data Engineer ${n}`, company: 'Acme', location: 'Remote', url: `https://www.linkedin.com/jobs/view/${1000 + n}`,
  posted: '5 days ago', salary: '', descriptionSource: 'linkedin-detail', snippet: LONG, description: LONG, ...extra,
});
const recordOf = (job, readAt = TC) => buildListingRecord(job, { searchKey: KEY, searchKeys: [KEY], readAt, runId: 'old-run' });
const sighting = (job, posted, runId = 'old-run', rank = 1) => buildSightingRecord({
  searchKey: KEY, runId, runStartedAt: TC, platform: 'linkedin', listingKey: recordOf(job).listingKey, page: 1, rank, posted,
});
const claimOf = (extra = {}) => buildCoverageClaim({
  platform: 'linkedin', searchKey: KEY, runId: 'old-run', runStartedAt: TC, horizonDays: 10, stopReasons: ['age-window'],
  pagesWalked: 4, rowsRead: 4, sightingCount: 4, ...extra,
}).claim;

// Four sightings: l1 posted Nov 18 (served), l2 Nov 21 and l3 Nov 22 (inside the days the new walk re-reads), l4 Nov 11 (before the claim's span).
const JOBS = [1, 2, 3, 4].map(n => linkedinJob(n));
const LABELS = ['5 days ago', '2 days ago', '1 day ago', '12 days ago'];
const SIGHTINGS = JOBS.map((job, index) => sighting(job, LABELS[index], 'old-run', index + 1));
const RECORDS = new Map(JOBS.map(job => [recordOf(job).listingKey, recordOf(job)]));

const planFor = (overrides = {}) => planCoverageGap({
  platform: 'linkedin', searchKey: KEY, claims: [claimOf()], requestStartMs: subtractLocalDays(T, 10), startedAt: T, horizonDays: 10, ...overrides,
});

const makeArchiveRun = (overrides = {}) => createListingArchiveRun({
  runId: 'run-new', startedAt: T, sourceIds: ['linkedin'], queries: ['data engineer'],
  pairs: { locations: ['United States'], countries: ['US'], eligible: () => true },
  parametersFor: () => ({ country: 'US' }), windowDaysFor: () => 10, now: () => T, mirrorActive: () => true,
  append: batch => batch.length, load: async () => ({ ok: true, byListingKey: new Map(), rows: 0, durationMs: 1 }),
  servePlatforms: new Set(), auditEvery: 0, ...overrides,
});
const makeCoverage = (overrides = {}) => {
  const archiveRun = overrides.archiveRun || makeArchiveRun();
  const coverage = createCoverageRun({
    archiveRun, sourceIds: ['linkedin'], queries: ['data engineer'], pairs: { eligible: () => true }, runId: 'run-new', startedAt: T,
    windowDaysFor: () => 10, postedSinceFor: () => subtractLocalDays(T, 10), enabled: new Set(['linkedin']), now: () => T, mirrorActive: () => true,
    loadCoverage: async () => ({ ok: true, claims: [claimOf()], sightings: SIGHTINGS, truncated: false, durationMs: 1 }),
    loadRecords: async () => ({ ok: true, byListingKey: RECORDS, rows: RECORDS.size, durationMs: 1 }),
    ...overrides,
  });
  return { archiveRun, coverage };
};
const finishWith = async (run, sourceResult, extra = {}) => {
  await run.finish({ completedSourceIds: ['linkedin'], sourceResults: { linkedin: { stopReasons: ['age-window'], pagesWalked: 3, jobs: [], errors: 0, ...sourceResult } }, ...extra });
};
const captureRun = (overrides = {}) => {
  const appended = [];
  const run = makeArchiveRun({ append: batch => { appended.push(...batch); return batch.length; }, ...overrides });
  return { run, appended, claims: () => appended.filter(record => record.recordType === 'claim') };
};

const multiRun = (overrides = {}) => captureRun({
  sourceIds: ['linkedin', 'indeed', 'glassdoor'], windowDaysFor: () => 10,
  parametersFor: () => ({ country: 'US' }),
  hostFor: id => ({ linkedin: 'www.linkedin.com', indeed: 'www.indeed.com', glassdoor: 'www.glassdoor.com' })[id],
  ...overrides,
});
const jobsOf = (source, host, count, from = 0) => Array.from({ length: count }, (_, n) => (
  { source, title: `Role ${n + from}`, company: 'Acme', location: 'Remote', url: `https://${host}/jobs/view/${5000 + n + from}`, posted: '2 days ago' }));
const finishMulti = (run, ids) => run.finish({
  completedSourceIds: ids,
  sourceResults: Object.fromEntries(ids.map(id => [id, { stopReasons: ['age-window'], pagesWalked: 2, jobs: [], errors: 0 }])),
});

export default [
  {
    name: 'coverage: an oversize Glassdoor run records no sightings and still lets other platforms claim',
    async run() {
      const capture = multiRun({ maxSightingsPerPlatform: 3 });
      capture.run.noteSighting({ sourceId: 'glassdoor', queryIndex: 0, page: 1, jobs: jobsOf('glassdoor', 'www.glassdoor.com', 20) });
      capture.run.noteSighting({ sourceId: 'google', queryIndex: 0, page: 1, jobs: jobsOf('google', 'www.google.com', 20) });
      capture.run.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: jobsOf('linkedin', 'www.linkedin.com', 2) });
      capture.run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: jobsOf('indeed', 'www.indeed.com', 2) });
      await finishMulti(capture.run, ['linkedin', 'indeed', 'glassdoor']);
      const sightings = capture.appended.filter(record => record.recordType === 'sighting');
      assert.equal(sightings.length, 4);
      assert.deepEqual([...new Set(sightings.map(record => record.platform))].sort(), ['indeed', 'linkedin']);
      assert.deepEqual(capture.claims().map(claim => claim.platform).sort(), ['indeed', 'linkedin']);
      assert.equal(capture.run.summary().written.sightingsDropped, 0);
    },
  },
  {
    name: 'coverage: a platform that overflows its own sighting cap gets no claim, and only it reports sightings-dropped',
    async run() {
      const capture = multiRun({ maxSightingsPerPlatform: 3 });
      capture.run.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: jobsOf('linkedin', 'www.linkedin.com', 5) });
      capture.run.noteSighting({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: jobsOf('indeed', 'www.indeed.com', 3) });
      await finishMulti(capture.run, ['linkedin', 'indeed']);
      assert.deepEqual(capture.claims().map(claim => claim.platform), ['indeed']);
      const summary = capture.run.summary();
      assert.equal(summary.written.sightingsDropped, 2);
      assert.deepEqual(summary.sightingsDroppedByPlatform, { linkedin: 2 });
      assert.deepEqual(summary.claimsSkipped, { linkedin: { 'sightings-dropped': 1 } });
      assert.equal(capture.appended.filter(record => record.recordType === 'sighting' && record.platform === 'linkedin').length, 3);
    },
  },
  {
    name: 'coverage: the five claim platforms are on by default, Glassdoor and Google never, and the env switch works',
    run() {
      const five = ['dice', 'indeed', 'linkedin', 'usajobs', 'ziprecruiter'];
      assert.deepEqual(Object.entries(ARCHIVE_COVERAGE_DEFAULTS).filter(([, on]) => on).map(([id]) => id).sort(), five);
      assert.deepEqual([...archiveCoveragePlatforms({})].sort(), five);
      for (const off of ['0', 'off', 'false', 'none', ' OFF ']) assert.equal(archiveCoveragePlatforms({ INFINITE_CANVAS_ARCHIVE_COVERAGE: off }).size, 0, off);
      const listed = archiveCoveragePlatforms({ INFINITE_CANVAS_ARCHIVE_COVERAGE: 'linkedin, indeed, glassdoor, google' });
      assert.deepEqual([...listed].sort(), five);
      assert.ok(!listed.has('glassdoor') && !listed.has('google'));
      assert.ok(archiveCoveragePlatforms({ INFINITE_CANVAS_ARCHIVE_COVERAGE: 'all' }).has('dice'));
      assert.ok(!archiveCoveragePlatforms({ INFINITE_CANVAS_ARCHIVE_COVERAGE: 'all' }).has('glassdoor'), 'Glassdoor never claims');
    },
  },
  {
    name: 'coverage: a claim is written only for a complete natural-stop walk, with its sighting count',
    async run() {
      const job = linkedinJob(1);
      const sight = run => run.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: [job, linkedinJob(2), job] });
      // Natural stop: one claim, counting unique listings.
      const natural = captureRun();
      sight(natural.run);
      await finishWith(natural.run, {});
      assert.equal(natural.claims().length, 1);
      assert.equal(natural.claims()[0].sightingCount, 2);
      assert.equal(natural.claims()[0].cap, null);
      // Capped, blocked, errored, unfinished, user-finished and resumed walks write none.
      for (const [label, result, extra, overrides] of [
        ['capped', { stopReasons: ['per-source-cap'] }, {}, {}],
        ['not natural', { stopReasons: ['block'] }, {}, {}],
        ['errors', { errors: 1 }, {}, {}],
        ['blocked', {}, { completedSourceIds: [] }, {}],
        ['unfinished', {}, { hasUnfinishedSources: true }, {}],
        ['user finished', {}, { collectionDisposition: 'user-finished-partial' }, {}],
        ['resumed', {}, {}, { claimsAllowed: false }],
      ]) {
        const capture = captureRun(overrides);
        sight(capture.run);
        await capture.run.finish({ completedSourceIds: ['linkedin'], sourceResults: { linkedin: { stopReasons: ['age-window'], pagesWalked: 3, jobs: [], errors: 0, ...result } }, ...extra });
        assert.equal(capture.claims().length, 0, label);
      }
      // A card without a usable key (title/company/location only) cannot be named by a claim.
      const weak = captureRun();
      weak.run.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: [{ source: 'linkedin', title: 'No id', company: 'Acme', location: 'Remote' }] });
      await finishWith(weak.run, {});
      assert.equal(weak.claims().length, 0);
      assert.equal(weak.run.summary().claimsSkipped['weak-key-sighting'], 1);
    },
  },
  {
    name: 'coverage: a Glassdoor claim is never written, and a landed page that dropped the date filter is not date-bounded',
    run() {
      const glassdoor = buildCoverageClaim({ platform: 'glassdoor', searchKey: 'k', runId: 'r', runStartedAt: TC, horizonDays: 7, stopReasons: ['age-window'], sentDateParameter: 7, landedDateParameter: 7 });
      assert.equal(glassdoor.claim, null);
      assert.equal(glassdoor.skipped, 'no-span');
      for (const landed of [null, 14]) {
        const result = buildCoverageClaim({ platform: 'indeed', searchKey: 'k', runId: 'r', runStartedAt: TC, horizonDays: 7, stopReasons: ['age-window'], sentDateParameter: 7, landedDateParameter: landed });
        assert.equal(result.claim, null);
        assert.equal(result.skipped, 'landed-filter-mismatch');
      }
      const ok = buildCoverageClaim({ platform: 'indeed', searchKey: 'k', runId: 'r', runStartedAt: TC, horizonDays: 7, stopReasons: ['age-window'], sentDateParameter: 7, landedDateParameter: 7 });
      assert.ok(ok.claim);
    },
  },
  {
    name: 'coverage: the plan lowers the horizon to the uncovered days with one day of overlap, and today is always re-read',
    run() {
      const plan = planFor();
      assert.equal(plan.lower, true);
      // The claim trusts Nov 14 .. Nov 22 (exclusive of the day it ran); the walk starts the day before its end.
      assert.equal(plan.gapStartMs, new Date(2026, 10, 23).getTime());
      assert.equal(plan.walkStartMs, new Date(2026, 10, 22).getTime());
      assert.equal(plan.horizonDays, 4);
      assert.ok(subtractLocalDays(T, plan.horizonDays) <= plan.walkStartMs && subtractLocalDays(T, plan.horizonDays - 1) > plan.walkStartMs, 'the horizon is the smallest that reaches the walk start');
      assert.equal(plan.servedToMs, new Date(2026, 10, 21).getTime(), 'what the walk reads is never taken from the archive');
      assert.ok(plan.horizonDays >= 1 && plan.servedToMs <= startOfLocalDay(T), 'the local day holding T is never claimed');
      // A claim only shortens: a request that is not longer than the uncovered part has no saving.
      assert.equal(planFor({ horizonDays: 4 }).reason, 'no-saving');
    },
  },
  {
    name: 'coverage: the day arithmetic holds across DST changes for every start day',
    run() {
      let checked = 0;
      for (let offset = 0; offset < 400; offset += 1) {
        const startedAt = new Date(2026, 0, 1 + offset, 15, 0, 0).getTime();
        const claimedAt = subtractLocalDays(startedAt, 2);
        const claim = buildCoverageClaim({ platform: 'linkedin', searchKey: KEY, runId: 'old', runStartedAt: claimedAt, horizonDays: 14, stopReasons: ['age-window'], sightingCount: 0 }).claim;
        const plan = planCoverageGap({ platform: 'linkedin', searchKey: KEY, claims: [claim], requestStartMs: subtractLocalDays(startedAt, 14), startedAt, horizonDays: 14 });
        assert.equal(plan.lower, true, `day ${offset}`);
        assert.ok(plan.horizonDays < 14 && plan.horizonDays >= 1);
        assert.ok(subtractLocalDays(startedAt, plan.horizonDays) <= plan.walkStartMs, `reaches the walk start on day ${offset}`);
        assert.ok(plan.horizonDays === 1 || subtractLocalDays(startedAt, plan.horizonDays - 1) > plan.walkStartMs, `smallest on day ${offset}`);
        assert.ok(plan.walkStartMs < startOfLocalDay(startedAt), 'one day before today at least');
        checked += 1;
      }
      assert.equal(checked, 400);
    },
  },
  {
    name: 'coverage: a claim from another zone drops one day on each side, so less is skipped',
    run() {
      const sameZone = planFor();
      const other = planFor({ claims: [{ ...claimOf(), timeZone: 'Pacific/Auckland-not-this-one' }] });
      assert.equal(other.lower, true);
      assert.ok(other.horizonDays >= sameZone.horizonDays);
      assert.ok(other.gapStartMs < sameZone.gapStartMs, 'the claim end moved one day earlier');
      assert.equal(startOfLocalDay(other.gapStartMs, 1), sameZone.gapStartMs);
    },
  },
  {
    name: 'coverage: a different host, location, request parameter, date kind, query or adapter version is a miss',
    run() {
      const variants = [
        { host: 'uk.linkedin.com' }, { location: 'Canada' }, { query: 'data scientist' }, { parameters: { country: 'CA' } }, { parameters: { country: 'US', radius: '30' } },
      ];
      for (const variant of variants) {
        const other = buildSearchKey({ ...SEARCH, ...variant }).key;
        assert.notEqual(other, KEY);
        const plan = planFor({ searchKey: other });
        assert.equal(plan.lower, false);
        assert.equal(plan.rejected['search-key'], 1);
      }
      assert.notEqual(buildSearchKey({ ...SEARCH, adapterVersion: ARCHIVE_ADAPTER_VERSIONS.linkedin + 1 }).key, KEY);
      assert.equal(planFor({ claims: [{ ...claimOf(), adapterVersion: ARCHIVE_ADAPTER_VERSIONS.linkedin + 1 }] }).rejected['adapter-version'], 1);
      // The date kind is part of the key: the same request on a platform that filters by days is another key.
      assert.notEqual(buildSearchKey({ ...SEARCH, platform: 'indeed' }).key, KEY);
      assert.equal(planFor({ claims: [{ ...claimOf(), platform: 'indeed' }] }).lower, false);
    },
  },
  {
    name: 'coverage: a capped claim is not reused for a larger cap, and a claim with no sighting count or one too fresh is not used at all',
    run() {
      const capped = { ...claimOf(), cap: 5 };
      assert.equal(planFor({ claims: [capped] }).rejected.cap, 1, 'no cap on the request is larger than any cap');
      assert.equal(planFor({ claims: [capped], requestCap: 10 }).rejected.cap, 1);
      assert.equal(planFor({ claims: [capped], requestCap: 5 }).lower, true);
      assert.equal(planFor({ claims: [capped], requestCap: 3 }).lower, true);
      const { sightingCount: _omitted, ...old } = claimOf();
      assert.equal(planFor({ claims: [old] }).rejected['no-sighting-count'], 1, 'a claim written before sighting counts existed');
      const fresh = buildCoverageClaim({ platform: 'linkedin', searchKey: KEY, runId: 'old-run', runStartedAt: T - 5 * 60_000, horizonDays: 10, stopReasons: ['age-window'], sightingCount: 0 }).claim;
      assert.equal(planFor({ claims: [fresh] }).rejected['too-fresh'], 1, 'its sightings may not have loaded yet');
      assert.equal(planFor({ claims: [claimOf()], runId: 'old-run' }).rejected['own-run'], 1);
    },
  },
  {
    name: 'coverage: a gap that is not a suffix is requested from its earliest uncovered instant',
    run() {
      const early = buildCoverageClaim({ platform: 'linkedin', searchKey: KEY, runId: 'a', runStartedAt: new Date(2026, 10, 12, 15).getTime(), horizonDays: 6, stopReasons: ['age-window'], sightingCount: 0 }).claim; // trusts Nov 7 .. Nov 11
      const late = buildCoverageClaim({ platform: 'linkedin', searchKey: KEY, runId: 'b', runStartedAt: TC, horizonDays: 6, stopReasons: ['age-window'], sightingCount: 0 }).claim; // trusts Nov 18 .. Nov 22
      // Nov 12 .. Nov 17 is uncovered in the middle: the request needs everything from Nov 12 on.
      const plan = planFor({ claims: [early, late], requestStartMs: new Date(2026, 10, 8, 9).getTime(), horizonDays: 17 });
      assert.equal(plan.lower, true);
      assert.equal(plan.gapStartMs, new Date(2026, 10, 12).getTime());
      assert.ok(subtractLocalDays(T, plan.horizonDays) <= new Date(2026, 10, 11).getTime());
      // A claim that starts after the request start leaves the prefix uncovered: nothing is skipped.
      assert.equal(planFor({ claims: [late], requestStartMs: new Date(2026, 10, 10, 9).getTime(), horizonDays: 15 }).reason, 'no-covered-prefix');
    },
  },
  {
    name: 'coverage: two members with different bookmarks on a duplicated pair share one plan that equals the deeper one alone',
    run() {
      // Member B bookmarked 3 days back, member C 20 days back, both on this pair: the run's window starts at C's.
      const claims = [buildCoverageClaim({ platform: 'linkedin', searchKey: KEY, runId: 'old-run', runStartedAt: TC, horizonDays: 25, stopReasons: ['age-window'], sightingCount: 0 }).claim];
      const union = planFor({ claims, requestStartMs: subtractLocalDays(T, 20), horizonDays: 20 });
      const bAlone = planFor({ claims, requestStartMs: subtractLocalDays(T, 3), horizonDays: 3 });
      assert.equal(union.lower, true);
      assert.equal(bAlone.lower, false, 'B alone has nothing to save: its whole window is the re-read days');
      assert.equal(bAlone.reason, 'no-saving');
      // C's window is what decides the horizon; B's rows are a subset of what the same walk returns.
      assert.equal(union.horizonDays, planFor({ claims, requestStartMs: subtractLocalDays(T, 20), horizonDays: 20 }).horizonDays);
      assert.ok(union.horizonDays <= 4);
    },
  },
  {
    name: 'coverage: Dice and USAJobs horizons stay expressible, and a claim with no valid shorter horizon saves nothing',
    run() {
      assert.equal(roundHorizonDays('dice', 2), 3);
      assert.equal(roundHorizonDays('dice', 4), 7);
      assert.equal(roundHorizonDays('dice', 8), null);
      assert.equal(roundHorizonDays('usajobs', 61), null);
      assert.equal(roundHorizonDays('indeed', 4), 4);
      const diceKey = buildSearchKey({ ...SEARCH, platform: 'dice', host: 'www.dice.com' }).key;
      const claim = buildCoverageClaim({ platform: 'dice', searchKey: diceKey, runId: 'old', runStartedAt: TC, horizonDays: 7, stopReasons: ['age-window'], sightingCount: 0 }).claim;
      assert.ok(claim);
      // Dice's 7-day bucket proves six days; a 7-day request needs more than 3 days of walking, which rounds up to 7: no saving.
      const plan = planCoverageGap({ platform: 'dice', searchKey: diceKey, claims: [claim], requestStartMs: subtractLocalDays(T, 7), startedAt: T, horizonDays: 7 });
      assert.equal(plan.lower, false);
      assert.ok(['no-saving', 'horizon-not-expressible', 'no-covered-prefix'].includes(plan.reason));
      // A 14-day Dice request has no filter bucket at all, so it never claims.
      assert.equal(buildCoverageClaim({ platform: 'dice', searchKey: diceKey, runId: 'x', runStartedAt: TC, horizonDays: 14, stopReasons: ['age-window'] }).claim, null);
    },
  },
  {
    name: 'coverage: served rows come from the claim run sightings through the detail serving rules, dated against that run',
    run() {
      const plan = planFor();
      const served = servedRowsForPlan({ plan, sightings: SIGHTINGS, records: RECORDS, platform: 'linkedin', now: T });
      assert.equal(served.ok, true);
      assert.equal(served.rows.length, 1, 'only the listing posted before the days the walk re-reads');
      const [row] = served.rows;
      assert.equal(row.title, 'Data Engineer 1');
      assert.equal(row.descriptionSource, 'archive');
      assert.equal(row.posted, '2026-11-18', 'resolved against the claim run, not now');
      assert.equal(row.snippet, LONG);
      assert.equal(row.salaryRecovered, undefined);
      // Replayed two days later the same rows come back with the same posted day.
      const later = servedRowsForPlan({ plan, sightings: SIGHTINGS, records: RECORDS, platform: 'linkedin', now: T + 2 * DAY });
      assert.equal(later.rows[0].posted, '2026-11-18');
    },
  },
  {
    name: 'coverage: any missing proof walks the whole request (sighting count, undated, no record, closed, tombstone, stale text)',
    run() {
      const plan = planFor();
      const serve = (overrides = {}) => servedRowsForPlan({ plan, sightings: SIGHTINGS, records: RECORDS, platform: 'linkedin', now: T, ...overrides });
      assert.equal(serve({ sightings: SIGHTINGS.slice(1) }).reason, 'sighting-mismatch', 'a sighting that has not loaded');
      const undated = SIGHTINGS.map((record, index) => (index === 3 ? { ...record, posted: null } : record));
      assert.equal(serve({ sightings: undated }).reason, 'undated-sighting');
      const missing = new Map(RECORDS);
      missing.delete(recordOf(JOBS[0]).listingKey);
      assert.equal(serve({ records: missing }).reason, 'no-record');
      const closedRecord = { ...recordOf(JOBS[0]), boardClosed: { at: new Date(TC).toISOString() } };
      assert.equal(serve({ records: new Map([[closedRecord.listingKey, closedRecord]]) }).reason, 'record-closed');
      const tomb = { kind: 'tombstone', platform: 'linkedin', listingKey: recordOf(JOBS[0]).listingKey };
      assert.equal(serve({ records: new Map([[tomb.listingKey, tomb]]) }).reason, 'record-tombstone');
      const stale = recordOf(JOBS[0], T - 15 * DAY);
      assert.equal(serve({ records: new Map([[stale.listingKey, stale]]) }).reason, 'record-stale');
      const card = recordOf(linkedinJob(1, { snippet: 'short', description: 'short' }));
      assert.equal(serve({ records: new Map([[card.listingKey, card]]) }).reason, 'record-no-text');
      assert.equal(servedRowsForPlan({ plan: { lower: false }, sightings: [], records: new Map() }).ok, false);
    },
  },
  {
    name: 'coverage: the run applies a lowering only with every proof, stages nothing it cannot prove and records what it did',
    async run() {
      const { archiveRun, coverage } = makeCoverage();
      const applied = await coverage.plan();
      assert.deepEqual(applied.horizonBySource, { linkedin: 4 });
      assert.equal(applied.postedSinceBySource.linkedin, new Date(2026, 10, 21).getTime());
      assert.equal(applied.servedByPair.get('linkedin#0').rows.length, 1);
      archiveRun.setWalkPlan({ horizonBySource: applied.horizonBySource });
      assert.equal(archiveRun.walkHorizonFor('linkedin'), 4);
      const summary = coverage.summary();
      assert.equal(summary.platforms.linkedin.lowered, true);
      assert.equal(summary.platforms.linkedin.wouldLowerDays, 6);
      assert.equal(summary.platforms.linkedin.servedRows, 1);
      // A claim written by this run describes the days it actually walked.
      const capture = captureRun();
      capture.run.setWalkPlan({ horizonBySource: { linkedin: 4 } });
      capture.run.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: [linkedinJob(1)] });
      await finishWith(capture.run, {});
      assert.equal(capture.claims()[0].horizonDays, 4);
    },
  },
  {
    name: 'coverage: a source has one horizon, so a pair without a proof keeps the request whole',
    async run() {
      const second = makeArchiveRun({ queries: ['data engineer', 'platform engineer'], pairs: { locations: ['United States', 'United States'], countries: ['US', 'US'], eligible: () => true } });
      const { coverage } = makeCoverage({ archiveRun: second, queries: ['data engineer', 'platform engineer'] });
      const applied = await coverage.plan();
      assert.deepEqual(applied.horizonBySource, {});
      assert.equal(coverage.summary().platforms.linkedin.reason, 'pair-without-proof');
      assert.equal(coverage.summary().platforms.linkedin.pairsWithClaim, 1);
    },
  },
  {
    name: 'coverage: every failure mode reads the whole request (mirror off, errors, timeout, truncated, hung, records failing)',
    async run() {
      const cases = {
        'mirror off': { mirrorActive: () => false },
        'coverage error': { loadCoverage: async () => ({ ok: false, error: 'boom', claims: [], sightings: [] }) },
        'coverage throws': { loadCoverage: async () => { throw new Error('socket hang up'); } },
        truncated: { loadCoverage: async () => ({ ok: true, claims: [claimOf()], sightings: SIGHTINGS, truncated: true }) },
        'records fail': { loadRecords: async () => ({ ok: false, error: 'permission denied', byListingKey: new Map() }) },
        'records throw': { loadRecords: async () => { throw new Error('nope'); } },
        'no claims': { loadCoverage: async () => ({ ok: true, claims: [], sightings: [], truncated: false }) },
      };
      for (const [label, overrides] of Object.entries(cases)) {
        const { coverage } = makeCoverage(overrides);
        const applied = await coverage.plan();
        assert.deepEqual(applied.horizonBySource, {}, label);
        assert.equal(applied.servedByPair.size, 0, label);
      }
      const { coverage: hung } = makeCoverage({ timeoutMs: 30, loadCoverage: () => new Promise(() => {}) });
      const started = Date.now();
      const applied = await hung.plan();
      assert.deepEqual(applied.horizonBySource, {});
      assert.ok(Date.now() - started < 2000, 'a hung read is abandoned at the time limit');
      assert.equal(hung.summary().unavailableReason, 'timeout');
      // A plan abandoned at the deadline that finishes later never reports a lowering it did not apply.
      let releaseRecords;
      const late = new Promise((resolve) => { releaseRecords = resolve; });
      const { coverage: slow } = makeCoverage({ timeoutMs: 30, loadRecords: () => late });
      assert.deepEqual((await slow.plan()).horizonBySource, {});
      releaseRecords({ ok: true, byListingKey: RECORDS, rows: RECORDS.size, durationMs: 1 });
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(slow.summary().unavailableReason, 'timeout');
      assert.equal(slow.summary().platforms.linkedin?.lowered, false, 'the late plan does not rewrite the saved summary');
      assert.equal(makeCoverage({ mirrorActive: () => false }).coverage.summary().unavailableReason, null, 'before planning there is nothing to report');
    },
  },
  {
    name: 'coverage: a pair without a search key, or a request with a page or row cap, keeps the whole request walked',
    async run() {
      const base = makeArchiveRun();
      const keyless = { ...base, hasPairKey: (sourceId, index) => index === 0, pairKey: (sourceId) => base.pairKey(sourceId, 0), walkHorizonFor: base.walkHorizonFor, sightingsView: base.sightingsView };
      const twoQueries = makeCoverage({ archiveRun: keyless, queries: ['data engineer', 'analyst'] });
      const applied = await twoQueries.coverage.plan();
      assert.deepEqual(applied.horizonBySource, {});
      assert.equal(twoQueries.coverage.summary().platforms.linkedin.reason, 'pair-without-key');
      const capped = makeCoverage({ cappedFor: () => true });
      const cappedApplied = await capped.coverage.plan();
      assert.deepEqual(cappedApplied.horizonBySource, {});
      assert.equal(cappedApplied.servedByPair.size, 0);
      assert.equal(capped.coverage.summary().platforms.linkedin.reason, 'request-capped');
      const uncapped = await makeCoverage({ cappedFor: () => false }).coverage.plan();
      assert.equal(uncapped.horizonBySource.linkedin, 4);
    },
  },
  {
    name: 'coverage: a platform whose switch is off is planned only as evidence and applies nothing',
    async run() {
      const { coverage } = makeCoverage({ enabled: new Set(), evidence: true });
      const applied = await coverage.plan();
      assert.deepEqual(applied.horizonBySource, {});
      assert.equal(applied.servedByPair.size, 0);
      const entry = coverage.summary().platforms.linkedin;
      assert.equal(entry.applied, false);
      assert.equal(entry.lowered, true, 'the shadow plan still says what it would have saved');
      assert.equal(entry.wouldLowerDays, 6);
      const idle = createCoverageRun({ archiveRun: makeArchiveRun(), sourceIds: ['linkedin'], queries: ['data engineer'], enabled: new Set(), evidence: false, mirrorActive: () => true });
      assert.deepEqual(idle.considered, []);
      assert.equal((await idle.plan()).servedByPair.size, 0);
    },
  },
  {
    name: 'coverage: passive E2 compares an earlier claim with this walk (missing now, late indexed) without a provider call',
    async run() {
      const archiveRun = makeArchiveRun();
      const { coverage } = makeCoverage({ archiveRun, enabled: new Set(), evidence: true });
      await coverage.plan();
      // This walk (4 days back) saw l1's twin as "5 days ago" and a new listing the claim did not have; it did not see l1... l2 stays absent.
      const found = linkedinJob(1);
      const lateJob = linkedinJob(9, { posted: '4 days ago' });
      archiveRun.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: [found, lateJob] });
      const entries = Object.values(coverage.summary().evidence.claims);
      assert.equal(entries.length, 1);
      assert.equal(entries[0].claimed, 3, 'listings the claim saw inside the overlap (Nov 18, Nov 21, Nov 22)');
      assert.equal(entries[0].lateIndexed, 1);
      assert.equal(entries[0].missingNow, 2);
    },
  },
  {
    name: 'coverage: the coverage read is bounded, joins sightings to claims and fails open',
    async run() {
      const calls = [];
      const client = {
        tableRef: name => `t.${name}`,
        query: async (request) => {
          calls.push(request);
          if (/covered_from IS NOT NULL/.test(request.query)) return { rows: [{ record: JSON.stringify(claimOf()) }, { record: JSON.stringify(claimOf()) }] };
          return { rows: SIGHTINGS.map(record => ({ record: JSON.stringify(record) })) };
        },
      };
      const ok = await queryListingCoverageSnapshot({ platform: 'linkedin', searchKeys: [KEY, KEY], coveredSince: '2026-11-01', client });
      assert.equal(ok.ok, true);
      assert.equal(ok.claims.length, 1, 'repeats fold by record id');
      assert.equal(ok.sightings.length, 4);
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0].params.searchKeys, [KEY]);
      assert.ok(calls.every(call => call.maximumBytesBilled > 0));
      const failing = await queryListingCoverageSnapshot({ platform: 'linkedin', searchKeys: [KEY], client: { tableRef: () => 't', query: async () => { throw new Error('credentials missing'); } } });
      assert.equal(failing.ok, false);
      assert.deepEqual(failing.claims, []);
      const hung = await queryListingCoverageSnapshot({ platform: 'linkedin', searchKeys: [KEY], timeoutMs: 20, client: { tableRef: () => 't', query: () => new Promise(() => {}) } });
      assert.equal(hung.ok, false);
      assert.match(hung.error, /timed out/);
      assert.equal((await queryListingCoverageSnapshot({ platform: 'linkedin', searchKeys: [], client })).ok, true);
    },
  },
  {
    name: 'coverage: usableClaims reports why each claim was refused',
    run() {
      const { usable, rejected } = usableClaims({
        claims: [claimOf(), { ...claimOf(), searchKey: 'other' }, { recordType: 'sighting', kind: 'coverage' }, { ...claimOf(), windowFromMs: 'x' }],
        platform: 'linkedin', searchKey: KEY, startedAt: T,
      });
      assert.equal(usable.length, 1);
      assert.deepEqual(rejected, { 'search-key': 1, 'not-a-claim': 1, malformed: 1 });
      assert.ok(usable[0].toMs <= startOfLocalDay(T));
    },
  },
  {
    name: 'coverage: the report names the lowering, its reasons and the E2 comparison without listing text',
    async run() {
      const { archiveRun, coverage } = makeCoverage({ enabled: new Set(), evidence: true });
      await coverage.plan();
      archiveRun.noteSighting({ sourceId: 'linkedin', queryIndex: 0, page: 1, jobs: [linkedinJob(1)] });
      const savings = { archive: { ...archiveRun.summary(), coverage: coverage.summary() } };
      const node = { id: 'coord-1', type: 'jobcoordinator', data: { lastRunSavings: savings, members: [] } };
      const text = buildJobCoordinatorReport([node], [], null, { now: T });
      assert.match(text, /coverage claims: gap lowering on for no platform · evidence only/);
      assert.match(text, /`linkedin`: shadow · pairs 1 \(with a proof 1\)/);
      assert.match(text, /lowered by 6 day\(s\)/);
      assert.match(text, /E2 claim/);
      assert.ok(!text.includes('Data Engineer'), 'no listing text');
    },
  },
  {
    name: 'coverage: wiring pins (switch, plan before the tasks, overlays only on the walk, served rows staged, claims describe the walk)',
    run() {
      const handler = read('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert.match(handler, /createCoverageRun\(\{/);
      assert.match(handler, /enabled: \(skipProviderCollection \|\| resume \|\| queryPlans\) \? new Set\(\) : coverageEnabled/);
      assert.ok(handler.indexOf('await coveragePlanPromise') < handler.indexOf('const candidateTasks = buildJobTasks('), 'the plan is known before the tasks');
      assert.match(handler, /maxAgeDaysBySource: walkAgeDaysBySource\(\),/);
      assert.match(handler, /collectionStartTimestampBySource: walkPostedSinceBySource\(\),/);
      assert.match(handler, /walkAgeDaysForQueries\('indeed', indeedPlan\.queries\)/);
      assert.match(handler, /const walkAgeDaysForQueries = \(sourceId, queryTexts\) => \{\s*const platform = walkAgeDaysFor\(sourceId\);/);
      assert.match(handler, /walkPostedSinceFor\('indeed'\)/);
      assert.match(handler, /\}, walkAgeDaysBySource\(\), carriedQueriesBySource,/);
      assert.match(handler, /archiveRun\.setWalkPlan\(\{ horizonBySource: coveragePlan\.horizonBySource/);
      assert.match(handler, /for \(const \[name, served\] of coveragePlan\.servedByPair\)/);
      assert.match(handler, /coverage: coverageRun\.summary\(\)/);
      // The member-facing windows stay the request's own.
      assert.match(handler, /const postedSinceFor = \(sourceId\) =>/);
      assert.match(handler, /windowDaysFor: ageDaysFor,/);
      const archive = read('apps/job-search/electron/ipc/jobs/listingArchive.js');
      assert.match(archive, /const horizonDays = walkHorizonFor\(sourceId\);/);
      assert.match(archive, /skippedPairs\.has\(name\)/);
    },
  },
];
