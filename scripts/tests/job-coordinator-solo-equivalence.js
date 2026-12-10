// STANDING GOLDEN-RESULTS TEST: a Job Search Coordinator with exactly ONE member must give
// exactly the results a Job Search module gave when it scraped alone: the same cards and card
// content, the same drops, and the same history/cache effects on later runs. The solo route no
// longer exists; its results were frozen as checked-in JSON (fixtures/job-coordinator-solo-golden)
// before it was deleted, and this file compares the one-member Coordinator with those goldens.
// A golden changes only by an explicit written decision in a commit message.
//
//   (a) PAYLOAD   the search payload a one-member Coordinator builds equals the frozen payload.
//   (b) MAIN      the search handler over a stubbed network: listings delivered, drops, and the
//                 seen-history the run leaves for the next one.
//   (c) LATER     a second run (different clock, cooldown, edited preferences) on the history the first left.
//   (d) BOARD     the stream feeds the real Board intake: cards, scores, verdicts, member box.
//
// Seams (what is real, what is stubbed):
//   - Real: search-jobs handler, the real fetchHttpSources with the real LinkedIn and RemoteOK
//     fetchers, listing-stream emitter, history files, the Board intake state machine
//     (runBoardIntakeStep), the Board's own record-board-shown-listings handler.
//   - Stubbed: the network (globalThis.fetch, per host), the AI role screen (its verdict store), the
//     Board's AI evaluation and scoring (deterministic functions), the career-snapshot pin.
//   - Not reachable: a browser source (Indeed, Glassdoor, ...) launches a real browser through
//     scrapeManualSources with no injection seam, so no handler run can include one. A browser
//     source is covered on the payload side (a) and by the emitter-level tests in
//     job-coordinator-main-run.js (pair-stamped rows, per-member outcomes).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import electronPkg, { ipcMain } from 'electron';
import { __registerJobsHandlersForTests, registerJobsHandlers } from '../../dev/electron/ipc/jobs.js';
import { __fetchHttpSourcesForTests } from '../../apps/job-search/electron/ipc/jobs/collection.js';
import { claimJobAnalysisOperationAuthority } from '../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { configureSharedAppDataRoot, jobListingStreamRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';
import { __setJobRoleScreenVerdictStoreForTests } from '../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { screenJobRolesByTitle } from '../../shared/electron/ipc/jobPreferences.js';
import { needsRoleScreen } from '../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { appendJobsHistory } from '../../shared/electron/ipc/jobsHistory.js';
import { loadCoordinatorHistory, recordCoordinatorJudged, recordCoordinatorShown, soloSeenRows } from '../../shared/electron/ipc/jobCoordinatorHistory.js';
import { hasResolvedJobDescription } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { filterNonEnglishJobs } from '../../shared/src/utils/jobLanguage.js';
import { createListingStreamEmitter } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';
import { appendBoardListingRecords, boardListingStorePath, loadBoardListingState } from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { runBoardIntakeStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { boardSeenLoaders, registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import { writeApprovedCareerSnapshotFixture } from './careerSnapshotFixture.mjs';
import { ACTIVE_JOB_SOURCES } from '../../shared/src/utils/constants.js';
import { getSearchLocation, locationToLegacyText } from '../../shared/src/utils/jobSearchLocations.js';
import { sourceReadContextKey } from '../../shared/src/utils/jobSearchSourceCoverage.js';
import { anyMemberHasExplicitCap, applyMemberSettingsDrops, buildCoordinatorContext, coordinatorSeenListingMatcher, rowKeyOf } from '../../apps/job-search/electron/ipc/jobs/coordinatorRun.js';
import { buildCoordinatorSearchPayload, buildMemberSnapshot, coordinatorRunIdentity } from '../../apps/job-search/src/nodes/jobcoordinator/memberSnapshot.js';
import { planMemberCooldowns } from '../../apps/job-search/src/nodes/jobcoordinator/cooldown.js';
import { applicationListingKeys, filterAppliedListings } from '../../shared/src/utils/applicationBundleIdentity.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const FP = 'c'.repeat(64);
const NODE = 'm1'; // The Job Search node; as a Coordinator member its id is the same.
const COORDINATOR = 'coord-1';
const BOARD = 'board-1';

// ───────────────────────── FROZEN SOLO GOLDENS ─────────────────────────
// The goldens are the results the removed solo route gave, frozen as JSON. The one-member Coordinator is
// compared with them. A golden changes only by an explicit written decision in the commit message; it is
// never regenerated to make a failing test pass.
const GOLDEN_DIR = new URL('./fixtures/job-coordinator-solo-golden/', import.meta.url);
const ISO_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

/** Clock-dependent values become offsets from a base instant, so the fixture is stable across runs, days and time zones. */
function canonicalize(value, base = clock) {
  if (typeof value === 'string' && ISO_STAMP.test(value)) return `@base${Date.parse(value) - base >= 0 ? '+' : ''}${Date.parse(value) - base}`;
  if (typeof value === 'number' && value > 1e12 && value < 4e12) {
    // A window start is a local midnight: name it by whole calendar days before the base day (stable across days and DST).
    const midnight = new Date(value);
    if (midnight.getHours() === 0 && midnight.getMinutes() === 0 && midnight.getSeconds() === 0 && midnight.getMilliseconds() === 0) {
      const today = new Date(base); today.setHours(0, 0, 0, 0);
      return { localMidnightDaysBeforeBaseDay: Math.round((today.getTime() - value) / DAY) };
    }
    return { baseOffsetMs: value - base };
  }
  if (Array.isArray(value)) return value.map(entry => canonicalize(entry, base));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, canonicalize(entry, base)]));
  return value;
}

function readGolden(name) {
  const file = new URL(`${name}.json`, GOLDEN_DIR);
  assert.ok(fs.existsSync(file), `golden ${name}.json is missing; goldens are frozen results of the removed solo route and are never regenerated`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const read = (relative) => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

// ───────────────────────── (a) PAYLOAD ─────────────────────────

const RENDER_NOW = new Date(Date.UTC(2026, 10, 23, 12, 0, 0));
const rnow = RENDER_NOW.getTime();

/** What a Job Search node's saved data looks like at a click. */
const nodeData = (careerSnapshotId, extra = {}) => ({
  type: 'jobhub',
  jobPreferences: 'data and business analyst roles',
  resumeFingerprint: FP,
  resumeProfile: { locations: ['Austin, TX'] },
  careerSnapshotId,
  searchLocation: 'Austin, TX',
  preferredLocation: 'Austin, TX',
  enabledSourceIds: ['dice', 'remoteok', 'linkedin', 'indeed', 'google'], // saved order differs from the app's
  collectionLimits: { jobsPerPlatform: 6, pagesPerPlatform: 2 },
  ...extra,
});

const prepFor = (data, extra = {}) => ({
  jobPreferences: String(data.jobPreferences || '').trim(),
  plan: { version: 1, titles: ['Data Analyst', 'Business Analyst'] },
  flatQueries: ['data analyst', 'business analyst'],
  canonicalLocation: 'Austin, TX',
  canonicalCountry: 'US',
  ...extra,
});

/** What useCoordinatorRun.js sends for a Coordinator with this one member, in the hook's own order. */
async function coordinatorSearchPayload({ data, memberId, prep, now, canvasFilePath = '/tmp/none/canvas.json', compareCareerSnapshots = null }) {
  const cooldown = await planMemberCooldowns([{ memberId, data }], { now: () => now, compareCareerSnapshots });
  if (cooldown.unionDue.length === 0) return { refused: 'platforms-recently-scraped' };
  const built = buildMemberSnapshot({ memberId, data, careerSnapshotId: data.careerSnapshotId, prep, now, sourceIds: cooldown.dueByMember[memberId] });
  const snapshots = [built.snapshot];
  const identity = await coordinatorRunIdentity(snapshots);
  return buildCoordinatorSearchPayload({
    coordinatorId: COORDINATOR, canvasFilePath, manualAiRunId: 'coordinator-run', identity, operationAuthority: null, snapshots,
    profileLocations: [...new Set(data.resumeProfile?.locations || [])],
    initialLookbackDays: built.local.lookbackDays || null,
    runOrigin: 'initial', carryOvers: [built.carry],
  });
}

function coordinatorComparable(payload) {
  const [member] = payload.members;
  assert.equal(payload.members.length, 1);
  assert.equal(member.memberId, NODE, 'the member id is the node id');
  // The envelope: the pairs carry the member's own place, in the member's own query order.
  assert.deepEqual(payload.queryLocations, payload.queries.map(() => member.canonicalLocation));
  assert.deepEqual(payload.queryCountries, payload.queries.map(() => member.countryScope));
  assert.deepEqual(payload.queryMembers, payload.queries.map(() => [NODE]));
  // The values a Coordinator run leaves blank at run level and keeps per member.
  assert.equal(payload.preferredLocation, '');
  assert.equal(payload.countryScope, '');
  assert.equal(payload.jobPreferences, '');
  assert.equal(payload.jobPreferencePlan, null);
  // The member's own copies of the run-level values must agree with the run-level ones.
  assert.deepEqual(member.searchWindow, payload.searchWindow);
  assert.deepEqual(member.collectionLimits, payload.collectionLimits);
  assert.deepEqual(member.enabledSourceIds, payload.enabledSourceIds);
  assert.deepEqual(member.sourceSearchWindows, payload.sourceSearchWindows);
  assert.equal(member.lastCompletedRunAt, payload.lastCompletedRunAt);
  return {
    queries: payload.queries,
    lastCompletedRunAt: payload.lastCompletedRunAt,
    initialLookbackDays: payload.initialLookbackDays,
    searchWindow: payload.searchWindow,
    collectionLimits: payload.collectionLimits,
    enabledSourceIds: payload.enabledSourceIds,
    profileLocations: payload.profileLocations,
    sourceSearchWindows: payload.sourceSearchWindows,
    sourceFinishedQueries: payload.sourceFinishedQueries,
    sourceReadKeys: payload.sourceReadKeys,
    sourceOwedKeys: payload.sourceOwedKeys,
    runOrigin: payload.runOrigin,
    profileInputMode: payload.profileInputMode,
    // From the member snapshot (where a Coordinator keeps per-member values).
    careerSnapshotId: member.careerSnapshotId,
    profileFingerprint: member.profileFingerprint,
    jobPreferences: member.jobPreferences,
    jobPreferencePlan: member.jobPreferencePlan,
    jobPreferencesInterpretation: member.jobPreferencesInterpretation,
    preferredLocation: member.canonicalLocation,
    rawLocation: member.rawLocation,
    countryScope: member.countryScope,
  };
}

const sortedIds = ids => [...ids].sort();

/** What a one-member Coordinator sends for this node's data, compared with the frozen payload of the removed solo route. */
async function assertPayloadGolden(name, data, prep, goldenName = null) {
  const coordinator = await coordinatorSearchPayload({ data, memberId: NODE, prep, now: RENDER_NOW });
  if (coordinator.refused) return { refused: coordinator.refused };
  const right = coordinatorComparable(coordinator);
  if (goldenName) {
    assert.deepEqual(canonicalize({ ...right, enabledSourceIds: sortedIds(right.enabledSourceIds) }, rnow), readGolden(goldenName), `${name}: the Coordinator payload differs from the frozen solo golden`);
  }
  return { payload: right };
}

// What the card's saved progress is keyed by: its structured place as legacy text.
const LOCATION_KEY = locationToLegacyText(getSearchLocation(nodeData('a'.repeat(64))));

const second = () => ({
  sourceCoverage: {
    linkedin: { coverageStartedAt: rnow - 3 * DAY, completedAt: rnow - 2 * DAY, runId: 'r1' },
    dice: { coverageStartedAt: rnow - 3 * DAY, completedAt: rnow - 30 * HOUR, runId: 'r1' },
    remoteok: { coverageStartedAt: rnow - 3 * HOUR, completedAt: rnow - 2 * HOUR, runId: 'r1' }, // fresh: cooled down
  },
  lastCompletedRunAt: rnow - 2 * DAY,
  sourceQueryProgress: {
    indeed: { finishedQueries: ['data analyst'], oldestStartedAt: rnow - 4 * DAY, bookmarkAt: null, locationKey: LOCATION_KEY, readKeys: ['indeed:1', 'indeed:2'], readContextKey: sourceReadContextKey('data and business analyst roles') },
  },
  sourceReadLedger: { dice: { keys: ['dice:9', 'dice:10'], readContextKey: sourceReadContextKey('data and business analyst roles'), locationKey: LOCATION_KEY } },
  sourceOwedListings: { google: { listings: [{ key: 'google:7', title: 'x', company: 'y', url: 'https://g.test/7', attempts: 0 }], locationKey: LOCATION_KEY } },
});

// ───────────────────────── (b)-(d) WORLD ─────────────────────────

const LONG = (title, company) => `${title} at ${company}. You will build and maintain reporting, dashboards and recurring analyses for the business, working with stakeholders to define metrics, clean and join data sets, and explain the results in plain language. Strong SQL and spreadsheet skills are expected, along with curiosity about how the numbers connect to decisions. `.repeat(2);

const clock = Date.now();
const iso = (ago) => new Date(clock - ago).toISOString();

/** One LinkedIn guest-API card. */
function linkedinCard({ id, title, company, location, ago }) {
  return `<li><div class="base-card"><a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/${id}?trackingId=x"></a>`
    + `<h3 class="base-search-card__title">${title}</h3><h4 class="base-search-card__subtitle"><a>${company}</a></h4>`
    + `<span class="job-search-card__location">${location}</span><p class="job-search-card__snippet">${LONG(title, company)}</p>`
    + `<time datetime="${iso(ago)}"></time></div></li>`;
}

const AUSTIN = 'Austin, TX';
const PLACE = 'United States'; // a country-only search: the one place the stream can drop a foreign listing by country
// Provider order matters (the cap fills in it). Two queries, both run for Austin.
const LINKEDIN_BY_QUERY = {
  'data analyst': [
    { id: 101, title: 'Data Analyst', company: 'Acme', location: AUSTIN, ago: 1 * DAY },
    { id: 102, title: 'Registered Nurse', company: 'Bayside Health', location: AUSTIN, ago: 1 * DAY }, // fails the role screen
    { id: 103, title: 'Data Analyst II', company: 'Cobalt', location: 'Toronto, ON, Canada', ago: 1 * DAY }, // fails the country
    { id: 104, title: 'Data Analyst III', company: 'Delta', location: AUSTIN, ago: 60 * DAY }, // outside the window
    { id: 105, title: 'Data Reporting Analyst', company: 'Ember', location: AUSTIN, ago: 2 * DAY },
    { id: 106, title: 'Data Analyst Lead', company: 'Falcon', location: AUSTIN, ago: 2 * DAY },
    { id: 107, title: 'Data Insights Analyst', company: 'Granite', location: AUSTIN, ago: 3 * DAY },
    { id: 108, title: 'Data Analyst G', company: 'Harbor', location: AUSTIN, ago: 3 * DAY }, // already shown (history, from Dice)
  ],
  'business analyst': [
    { id: 101, title: 'Data Analyst', company: 'Acme', location: AUSTIN, ago: 1 * DAY }, // repeat across queries
    { id: 109, title: 'Business Analyst', company: 'Ion Labs', location: AUSTIN, ago: 1 * DAY }, // over the cap in run 1
    { id: 114, title: 'Business Analyst Denver', company: 'Slate', location: 'Remote', ago: 2 * DAY }, // run 2: shown on RemoteOK by run 1 (another platform)
    { id: 102, title: 'Registered Nurse', company: 'Bayside Health', location: AUSTIN, ago: 1 * DAY }, // run 2: the listing run 1 judged a wrong role
    { id: 110, title: 'Senior Business Analyst', company: 'Jasper', location: AUSTIN, ago: 4 * HOUR },
    { id: 111, title: 'Business Analyst II', company: 'Kestrel', location: AUSTIN, ago: 5 * HOUR },
    { id: 112, title: 'Business Analyst Intern', company: 'Lumen', location: AUSTIN, ago: 6 * HOUR },
    { id: 113, title: 'Business Analyst', company: 'Ion Labs', location: AUSTIN, ago: 5 * DAY }, // run 2: outside that run's window
  ],
};

const REMOTEOK_FEED = [
  { legal: 'feed' },
  { id: 'r1', position: 'Data Analyst (Remote)', company: 'Orbit', location: 'Remote', date: iso(1 * DAY), url: '/remote-jobs/r1', description: `<p>${LONG('Data Analyst (Remote)', 'Orbit')}</p>`, tags: ['data'] },
  { id: 'r2', position: 'Data Analyst', company: 'Acme', location: AUSTIN, date: iso(1 * DAY), url: '/remote-jobs/r2', description: `<p>${LONG('Data Analyst', 'Acme')}</p>`, tags: ['data'] }, // the same job as LinkedIn 101
  { id: 'r3', position: 'Registered Nurse (Remote)', company: 'Quill', location: 'Remote', date: iso(1 * DAY), url: '/remote-jobs/r3', description: '<p>Nursing.</p>', tags: ['health'] }, // not a match for the queries
  { id: 'r4', position: 'Business Analyst', company: 'Rivet', location: 'Remote', date: iso(60 * DAY), url: '/remote-jobs/r4', description: `<p>${LONG('Business Analyst', 'Rivet')}</p>`, tags: ['business'] }, // outside the window
  { id: 'r5', position: 'Business Analyst Denver', company: 'Slate', location: 'Remote', date: iso(2 * DAY), url: '/remote-jobs/r5', description: `<p>${LONG('Business Analyst Denver', 'Slate')}</p>`, tags: ['business'] },
];

// Dice's search API (JSON). Its detail pages are unavailable (500): a row keeps the list summary as its text.
const DICE_BY_QUERY = {
  'data analyst': [
    { guid: 'd1', title: 'Data Analyst', companyName: 'Acme', location: AUSTIN, ago: 1 * DAY }, // the same job as LinkedIn 101 and RemoteOK r2
    { guid: 'd2', title: 'Clinical Nurse', companyName: 'Bayside Health', location: AUSTIN, ago: 1 * DAY }, // fails the role screen
    { guid: 'd3', title: 'Data Quality Analyst', companyName: 'Mica', location: AUSTIN, ago: 2 * DAY },
    { guid: 'd4', title: 'Data Analyst IV', companyName: 'Opal', location: AUSTIN, ago: 60 * DAY }, // outside the window
  ],
  'business analyst': [
    { guid: 'd5', title: 'Business Analyst', companyName: 'Pearl', location: AUSTIN, ago: 1 * DAY },
  ],
};

function diceRow({ guid, title, companyName, location, ago }) {
  return { guid, title, companyName, jobLocation: { displayName: location }, detailsPageUrl: `https://www.dice.com/job-detail/${guid}`, postedDate: iso(ago), summary: LONG(title, companyName), workFromHomeAvailability: 'FALSE' };
}

function installNetwork() {
  const original = globalThis.fetch;
  const hits = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input?.url || input));
    hits.push(url.href);
    if (url.hostname === 'www.linkedin.com' && url.pathname.includes('/seeMoreJobPostings/search')) {
      assert.equal(url.searchParams.get('location'), PLACE, 'the pair carries the member own place');
      const cards = url.searchParams.get('start') === '0' ? (LINKEDIN_BY_QUERY[url.searchParams.get('keywords')] || []) : [];
      return new Response(cards.map(linkedinCard).join('\n'), { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (url.hostname === 'remoteok.com' && url.pathname === '/api') {
      return new Response(JSON.stringify(REMOTEOK_FEED), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.hostname === 'job-search-api.svc.dhigroupinc.com') {
      assert.equal(url.searchParams.get('location'), PLACE, 'the pair carries the member own place');
      const rows = url.searchParams.get('page') === '1' ? (DICE_BY_QUERY[url.searchParams.get('q')] || []).map(diceRow) : [];
      return new Response(JSON.stringify({ data: rows }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.hostname.endsWith('dice.com')) return new Response('unavailable', { status: 500 });
    return new Response('not found', { status: 404 });
  };
  return { hits, restore: () => { globalThis.fetch = original; } };
}

/** The AI role screen, deterministic: a title matches when it shares its first word with a target title. */
function roleVerdictStore(titles) {
  const words = titles.map(title => title.toLowerCase().split(/\s+/u)[0]);
  const verdict = title => (words.some(word => title.toLowerCase().includes(word)) ? { outcome: 'match', reason: '' } : { outcome: 'mismatch', reason: 'a different kind of job' });
  return {
    lookup: async (_targets, rows) => new Map(rows.map(title => [title, verdict(title)])),
    record: async () => {}, lookupSnippets: async () => new Map(), recordSnippets: async () => {},
  };
}

const RUNS = [
  { // the first run
    brief: 'data and business analyst roles',
    titles: ['Data Analyst', 'Business Analyst'],
    queries: ['data analyst', 'business analyst'],
    data: (snapshotId) => nodeData(snapshotId, { jobPreferences: 'data and business analyst roles', enabledSourceIds: ['dice', 'remoteok', 'linkedin'], searchLocation: PLACE, preferredLocation: PLACE }),
  },
  { // the second run: due again for LinkedIn only, the preferences edited
    brief: 'business analyst roles, no senior',
    titles: ['Business Analyst'],
    queries: ['business analyst'],
    data: (snapshotId) => nodeData(snapshotId, {
      jobPreferences: 'business analyst roles, no senior',
      enabledSourceIds: ['dice', 'remoteok', 'linkedin'], searchLocation: PLACE, preferredLocation: PLACE,
      sourceCoverage: {
        dice: { coverageStartedAt: clock - 2 * DAY, completedAt: clock - 2 * DAY + HOUR, runId: 'r1' },
        linkedin: { coverageStartedAt: clock - 2 * DAY, completedAt: clock - 2 * DAY + HOUR, runId: 'r1' },
        remoteok: { coverageStartedAt: clock - 3 * HOUR, completedAt: clock - 2 * HOUR, runId: 'r1' }, // inside the 24 hours: not scraped again
      },
      lastCompletedRunAt: clock - 2 * DAY,
    }),
  },
];
// A third run with the second run's brief: what the second run judged and showed is already known.
RUNS.push({ ...RUNS[1] });

// Rows each run's search keeps (url tail), as the frozen solo goldens kept them. Run 1: LinkedIn 101 (its RemoteOK and Dice copies fold into it), 105, 106, 107
// (102 wrong role, 103 foreign, 104 and r4 and d4 old, 108 and later ones over the cap or shown on Dice, r3 not a match);
// run 2: the new business analyst rows (101 is shown, 114 is shown on RemoteOK, 112 is over the cap, 113 is old).
const EXPECTED_KEPT = [['101', 'r1', 'd5', '105', '106', 'r5', 'd3', '107'], ['110', '111', '109'], ['110']];

const PRESEEDED_SHOWN = [{ source: 'dice', company: 'Harbor', title: 'Data Analyst G', location: AUSTIN, url: 'https://www.dice.com/job-detail/harbor-g' }];

async function createWorld() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'solo-equivalence-'));
  configureSharedAppDataRoot(path.join(dir, 'shared'));
  const { snapshotId } = await writeApprovedCareerSnapshotFixture();
  const network = installNetwork();
  // The terminal cleanup trashes the staged run; the stub trashes nothing, so really remove it.
  const originalTrash = electronPkg.shell.trashItem;
  electronPkg.shell.trashItem = async (target) => { await fsp.rm(target, { recursive: true, force: true }); };
  const routes = {};
  for (const route of ['coordinator']) {
    const canvasFilePath = path.join(dir, route, 'canvas.json');
    await fsp.mkdir(path.dirname(canvasFilePath), { recursive: true });
    await fsp.writeFile(canvasFilePath, '{}');
    await appendJobsHistory(canvasFilePath, PRESEEDED_SHOWN);
    routes[route] = { canvasFilePath, streamId: COORDINATOR };
  }
  const handlers = new Map();
  registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
  return {
    dir, snapshotId, routes, handlers, network,
    cleanup: async () => {
      network.restore();
      electronPkg.shell.trashItem = originalTrash;
      registerJobsHandlers(); // the stubs above were only for this test
      configureSharedAppDataRoot(null);
      await fsp.rm(dir, { recursive: true, force: true });
    },
  };
}

/** One search-jobs call through a one-member Coordinator over the stubbed network. */
async function runSearch(world, route, runNumber) {
  const run = RUNS[runNumber];
  const { canvasFilePath, streamId } = world.routes[route];
  const data = run.data(world.snapshotId);
  const prep = prepFor(data, { jobPreferences: run.brief, plan: { version: 1, titles: run.titles }, flatQueries: run.queries, canonicalLocation: PLACE });
  const now = new Date();
  const payload = await coordinatorSearchPayload({ data, memberId: NODE, prep, now, canvasFilePath });
  assert.equal(payload.refused, undefined, `${route} run ${runNumber + 1} must not be refused`);
  const careerSnapshotId = payload.careerSnapshotId;
  const authority = await claimJobAnalysisOperationAuthority({
    canvasFilePath, hubId: streamId, operationId: `op-${route}-${runNumber}`,
    semanticBase: { kind: 'search', careerSnapshotId, runId: null, fingerprint: `equivalence-${route}-${runNumber}`, analysisRevisionId: null, continuationId: null, sourceArtifactFingerprint: null },
  });
  assert.equal(authority.admitted, true);
  const restoreStore = __setJobRoleScreenVerdictStoreForTests(roleVerdictStore(run.titles));
  __registerJobsHandlersForTests({
    resolveRequiredPinnedCareerInput: async () => ({ profile: {}, careerData: '', pinned: true }),
    // The real HTTP gather and fetchers; only request pacing is relaxed, as the unit suite does.
    fetchHttpSources: (...args) => {
      const options = { ...(args[14] || {}), linkedInFetchOptions: { requestPacing: () => ({ delayDue: false }) } };
      return __fetchHttpSourcesForTests(...args.slice(0, 14), options);
    },
    resolveOfficialPostings: async jobs => ({ jobs, expiryCandidates: jobs.map(() => []), telemetry: { total: jobs.length } }),
    getOfficialPostingView: async row => ({ description: '', officialPosting: row.officialPosting }),
  });
  const sender = { id: 71949, isDestroyed: () => false, once() {}, on() {}, removeListener() {}, send() {} };
  try {
    const result = await ipcMain.__getInvokeHandler('search-jobs')({ sender }, {
      ...payload, nodeId: streamId, canvasFilePath, careerSnapshotId, operationAuthority: authority.receipt,
    });
    assert.equal(result?.success, true, `${route} run ${runNumber + 1}: ${JSON.stringify(result)?.slice(0, 300)}`);
    // The renderer ends a run with this call (the staged collection has served its purpose).
    const completion = await ipcMain.__getInvokeHandler('complete-job-run')({ sender }, {
      canvasFilePath, nodeId: streamId, runId: result.runId, terminalStatus: 'completed', terminalOutcome: 'collection-only',
      scoreReadyCount: 0, careerSnapshotId, operationAuthority: authority.receipt,
    });
    assert.equal(completion?.ok, true, `${route} run ${runNumber + 1} completion: ${JSON.stringify({ ...completion, receipt: completion?.receipt ? { cleanup: completion.receipt.cleanup } : null })}`);
    return { result, payload };
  } finally { restoreStore(); }
}

// The Board: the real state machine over the real stream, with the AI steps replaced by functions
// that read exactly what the production steps read (the run's preferences and plan). The seen-history
// loaders are the real ones (boardSeenLoaders); only recordJudged is mirrored (see the pinned fragment).
function boardDeps(world, route) {
  const { canvasFilePath } = world.routes[route];
  const storePath = boardListingStorePath(canvasFilePath, BOARD);
  return {
    storePath,
    deps: {
      readStream: (streamId, position, options) => readJobListingStream(jobListingStreamRoot(), streamId, position, options),
      ...boardSeenLoaders({ canvasFilePath, nodeId: BOARD }),
      recordJudged: entries => recordCoordinatorJudged(canvasFilePath, entries),
      hasDescription: hasResolvedJobDescription,
      filterLanguage: jobs => filterNonEnglishJobs(jobs).jobs,
      evaluate: async ({ jobs, run }) => {
        const plan = run?.jobPreferencePlan || null;
        const titles = Array.isArray(plan?.titles) ? plan.titles : [];
        const wrongRole = new Set();
        const unscreened = [];
        jobs.forEach((job, at) => { if (needsRoleScreen(job)) unscreened.push({ job, at }); });
        let pool = jobs;
        if (titles.length > 0 && unscreened.length > 0) {
          const screen = await screenJobRolesByTitle({ jobs: unscreened.map(entry => entry.job), titles, callText: async () => { throw new Error('no AI'); }, verdictStore: roleVerdictStore(titles), meta: {} });
          const next = pool.slice();
          unscreened.forEach((entry, index) => {
            const verdict = screen?.verdictsByIndex?.[index] || { outcome: 'unclear', reason: '' };
            next[entry.at] = { ...entry.job, roleScreen: verdict };
            if (verdict.outcome === 'mismatch') wrongRole.add(entry.at);
          });
          pool = next;
        }
        const accepted = []; const filtered = [];
        pool.forEach((job, index) => {
          if (wrongRole.has(index)) return;
          const isFiltered = /no senior/iu.test(run?.jobPreferences || '') && /senior/iu.test(job.title);
          (isFiltered ? filtered : accepted).push({ index, job: { ...job, preferenceAssessment: { status: isFiltered ? 'filtered' : 'accepted' } } });
        });
        return { accepted, filtered, wrongRole: [...wrongRole] };
      },
      score: async ({ jobs, careerSnapshotId }) => jobs.map(job => ({ ...job, matchScore: 55 + (String(job.title).length % 40), careerSnapshotId })),
      save: records => appendBoardListingRecords(storePath, records, { now: Date.now() }),
    },
  };
}

async function feedBoard(world, route) {
  const { deps, storePath } = boardDeps(world, route);
  const { streamId } = world.routes[route];
  for (let step = 0; step < 20; step += 1) {
    const result = await runBoardIntakeStep({
      streamIds: [streamId], state: await loadBoardListingState(storePath), deps,
      ...(route === 'coordinator' ? { connectedMembers: [NODE], coordinatorMembers: { [streamId]: [NODE] } } : {}),
    });
    if (result.done) return;
  }
  throw new Error('the Board never caught up');
}

/** The cards a Board shows (state 'scored') are marked shown through its own handler, as the Board window does. */
async function markShown(world, route) {
  const { canvasFilePath } = world.routes[route];
  const state = await loadBoardListingState(boardListingStorePath(canvasFilePath, BOARD));
  const shown = [...state.rows.values()].filter(row => row.state === 'scored' && row.job).map(row => ({
    key: row.key,
    rows: [{ source: row.job.source, company: row.job.company, title: row.job.title, location: row.job.location, url: row.job.url }],
  }));
  const result = await world.handlers.get('record-board-shown-listings')({}, { canvasFilePath, nodeId: BOARD, shown });
  assert.equal(result.success, true);
  assert.equal(result.refused, 0);
  return shown.length;
}

/** What the search handler itself returns, as one comparable object; the member's role verdict is read from its own map. */
function resultView(result) {
  const roleOf = job => { const stamp = job.roleScreen || job.roleScreens?.[NODE] || null; return stamp ? { outcome: stamp.outcome, reason: stamp.reason || '' } : null; };
  const rows = list => (Array.isArray(list) ? list : []).map(job => ({ ...jobContent(job), roleScreen: roleOf(job) }));
  return {
    jobs: rows(result.jobs),
    descriptionRecoveryJobs: rows(result.descriptionRecoveryJobs),
    rawCount: result.rawCount,
    gatheredCount: result.gatheredCount,
    completedSourceIds: [...(result.completedSourceIds || [])].sort(),
    intentionallyUnfinishedSourceIds: [...(result.intentionallyUnfinishedSourceIds || [])].sort(),
    hasUnfinishedSources: result.hasUnfinishedSources,
    collectionDisposition: result.collectionDisposition ?? null,
    scrapeWarnings: result.scrapeWarnings,
    collectionScopeCaveats: result.collectionScopeCaveats,
    searchWindow: { startTimestamp: result.searchWindow?.startTimestamp, capped: result.searchWindow?.capped, capReason: result.searchWindow?.capReason },
    sourceSearchWindows: Object.fromEntries(Object.entries(result.sourceSearchWindows || {}).map(([id, window]) => [id, window?.startTimestamp])),
    sourceReadKeysReported: Object.fromEntries(Object.entries(result.sourceReadKeysReported || {}).map(([id, keys]) => [id, [...keys].sort()])),
    sourceResults: Object.fromEntries(Object.entries(result.sourceResults || {}).map(([id, entry]) => [id, { jobs: (entry.jobs || []).map(job => job.url).sort(), warning: entry.warning ?? null, gathered: entry.gathered ?? null }])),
  };
}

const jobContent = job => ({ source: job.source, title: job.title, company: job.company, location: job.location, url: job.url, posted: job.posted, salary: job.salary || '', description: job.description || '', snippet: job.snippet || '' });

/** What each route delivered to the Board for the one member, from the stream. */
async function deliveredFor(world, route) {
  const { streamId } = world.routes[route];
  const out = new Map();
  const records = [];
  let position = null;
  for (let atEnd = false; !atEnd;) {
    const batch = await readJobListingStream(jobListingStreamRoot(), streamId, position, { limit: 5000 });
    records.push(...batch.records);
    position = batch.position;
    atEnd = batch.atEnd || batch.records.length === 0;
  }
  // Only the latest run's records: what that run offered the Board.
  const latestRunId = records.filter(record => record.type === 'status' && record.code === 'run-started').at(-1)?.runId;
  {
    for (const record of records.filter(entry => entry.runId === latestRunId)) {
      if (record.type === 'listing' || record.type === 'update') {
        const memberDrop = route === 'coordinator' ? record.members?.[NODE]?.drop || null : null;
        const previous = out.get(record.key);
        out.set(record.key, { key: record.key, job: jobContent(record.job), drop: memberDrop || previous?.drop || null, roleScreen: record.members?.[NODE]?.roleScreen || previous?.roleScreen || null });
      } else if (record.type === 'member-outcomes') {
        const drop = record.members?.[NODE]?.drop || null;
        const roleScreen = record.members?.[NODE]?.roleScreen || null;
        if (out.has(record.key)) out.set(record.key, { ...out.get(record.key), drop: drop || out.get(record.key).drop, roleScreen: roleScreen || out.get(record.key).roleScreen });
      }
    }
  }
  return out;
}

/** A Board row as one card view; the Coordinator's row is read through its member's verdict. */
function cardView(row, route) {
  const verdict = route === 'coordinator' ? row.verdicts?.[NODE] : null;
  const state = route === 'coordinator' ? verdict?.state : row.state;
  const reason = route === 'coordinator' ? verdict?.reason : row.reason;
  return {
    state, reason: reason || null,
    ...(route === 'coordinator' && verdict?.settingsKey ? { settingsKey: verdict.settingsKey } : {}),
    job: row.job ? { ...jobContent(row.job), matchScore: row.job.matchScore ?? null } : null,
  };
}

async function boardCards(world, route) {
  const state = await loadBoardListingState(boardListingStorePath(world.routes[route].canvasFilePath, BOARD));
  return new Map([...state.rows.entries()].map(([key, row]) => [key, cardView(row, route)]));
}

/** The seen-history a later run of this node reads, as comparable rows. */
async function seenHistory(world, route) {
  const history = await loadCoordinatorHistory(world.routes[route].canvasFilePath);
  return soloSeenRows(history, NODE).map(row => `${row.source}|${row.company}|${row.title}|${row.location}|${row.url}`).sort();
}

// Drops the Coordinator reports itself that the solo golden never held: the stream applies them
// before anything is written (settings of the run, not judgements of the listing).
const PRE_BOARD_DROPS = new Set(['cap', 'window', 'country', 'platform']);

function compareBoards(label, golden, coordinator, roleMismatchKeys) {
  const solo = golden;
  const keys = [...new Set([...solo.keys(), ...coordinator.keys()])].sort();
  for (const key of keys) {
    const s = solo.get(key);
    const c = coordinator.get(key);
    if (!s) {
      // Only a drop a solo run never sends may exist on the Coordinator side alone.
      assert.ok(c && c.state === 'dropped' && c.reason === 'settings' && PRE_BOARD_DROPS.has(c.settingsKey), `${label}: ${key} reaches the Board only on the Coordinator route: ${JSON.stringify(c)}`);
      continue;
    }
    assert.ok(c, `${label}: ${key} (${s.job?.title}) is on the solo Board but missing from the Coordinator Board: ${JSON.stringify(s)}`);
    // Contract section 0, item 4: a wrong-role Dice listing the early read skipped has no text and is no card on
    // either Board; solo leaves it 'waiting', the Coordinator names it a role drop. Accepted only when the stream
    // itself carries the role mismatch.
    const roleDropWaitingOnSolo = s.state === 'waiting' && !s.job?.description && !s.job?.snippet
      && c.state === 'dropped' && c.reason === 'role' && roleMismatchKeys.has(key);
    if (roleDropWaitingOnSolo) continue;
    assert.deepEqual(c, s, `${label}: ${key} differs`);
  }
}

/**
 * One verified application bundle on a canvas: a saved receipt for a listing, the way a finished
 * application leaves it. Applied listings are canvas-wide (a receipt names no Job Search), which is
 * why a listing applied to leaves every member alike.
 */
async function seedAppliedReceipt(canvasFilePath, listingUrl) {
  const root = await fsp.realpath(path.dirname(canvasFilePath));
  const canonicalCanvas = path.join(root, path.basename(canvasFilePath));
  const jobId = '123e4567-e89b-42d3-a456-426614174999';
  const out = path.join(root, 'Applied Jobs', 'Applied One');
  const receipts = path.join(root, '.local-ai', 'handoff-receipts');
  await fsp.mkdir(out, { recursive: true });
  await fsp.mkdir(receipts, { recursive: true });
  const receipt = {
    version: 2, jobId, canvasFilePath: canonicalCanvas, status: 'imported', resultSha256: 'b'.repeat(64), outputDir: out,
    importedAt: new Date().toISOString(), listingKeys: applicationListingKeys({ url: listingUrl }),
  };
  await fsp.writeFile(path.join(receipts, `${jobId}.json`), JSON.stringify(receipt));
  await fsp.writeFile(path.join(out, 'Generation Audit.json'), JSON.stringify({
    jobId, job: { company: 'Ember', title: 'Data Reporting Analyst', location: AUSTIN }, finalArtifacts: { resultSha256: receipt.resultSha256 },
  }));
}

export default [
  // ───────── (a) RENDERER ─────────
  {
    name: 'solo equivalence (a): the fragments of the Coordinator hook the payload helper composes still exist, in that order',
    async run() {
      const hook = read('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js');
      let hookFrom = 0;
      for (const fragment of ['planMemberCooldowns(admission.members', 'buildMemberSnapshot({', 'buildCoordinatorSearchPayload({', 'built.map(entry => entry.carry)']) {
        const at = hook.indexOf(fragment, hookFrom);
        assert.ok(at >= 0, `useCoordinatorRun.js no longer has, in order: ${fragment} (update coordinatorSearchPayload to follow it)`);
        hookFrom = at;
      }
      // The Board loaders the test mirrors.
      const handlers = read('apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js');
      for (const fragment of ['recordCoordinatorJudged(canvasFilePath, entries)', '...boardSeenLoaders({ canvasFilePath, nodeId })']) {
        assert.ok(handlers.includes(fragment), `boardIntakeHandlers.js no longer has ${fragment} (update boardDeps to follow it)`);
      }
    },
  },
  {
    name: 'solo equivalence (a): a one-member Coordinator builds the frozen search payload, first run',
    async run() {
      const snapshot = 'a'.repeat(64);
      const { payload } = await assertPayloadGolden('first run', nodeData(snapshot), prepFor(nodeData(snapshot)), 'payload-first-run');
      assert.deepEqual(sortedIds(payload.enabledSourceIds), ['dice', 'google', 'indeed', 'linkedin', 'remoteok']);
      assert.deepEqual(payload.sourceFinishedQueries, {});
      assert.deepEqual(payload.sourceOwedKeys, {});
    },
  },
  {
    name: 'solo equivalence (a): second run with cooldown, carried-over state and unchanged preferences',
    async run() {
      const snapshot = 'a'.repeat(64);
      const data = nodeData(snapshot, second());
      const { payload } = await assertPayloadGolden('second run, same preferences', data, prepFor(data), 'payload-second-run-same-brief');
      // The platform finished 2 hours ago is out of the run; what blocked runs left is carried; reads survive the same preferences.
      assert.equal(payload.enabledSourceIds.includes('remoteok'), false);
      assert.deepEqual(payload.sourceOwedKeys.google, ['google:7']);
      assert.deepEqual(payload.sourceReadKeys.dice, ['dice:9', 'dice:10']);
      assert.deepEqual(payload.sourceFinishedQueries.indeed, ['data analyst']);
    },
  },
  {
    name: 'solo equivalence (a): second run after the preferences are edited drops the reads judged under the old preferences',
    async run() {
      const snapshot = 'a'.repeat(64);
      const data = nodeData(snapshot, { ...second(), jobPreferences: 'business analyst roles, no senior' });
      const { payload } = await assertPayloadGolden('second run, edited preferences', data, prepFor(data, { plan: { version: 1, titles: ['Business Analyst'] }, flatQueries: ['business analyst'] }), 'payload-second-run-edited-brief');
      assert.equal(payload.sourceReadKeys.dice, undefined, 'reads are reused only under the preferences that judged them');
      assert.equal(payload.sourceReadKeys.indeed, undefined);
    },
  },
  {
    name: 'solo equivalence (a): every platform inside its 24 hours is refused, and a platform the country cannot serve is out of the run',
    async run() {
      const snapshot = 'a'.repeat(64);
      const allFresh = nodeData(snapshot, { enabledSourceIds: ['linkedin', 'remoteok'], sourceCoverage: {
        linkedin: { coverageStartedAt: rnow - 3 * HOUR, completedAt: rnow - 2 * HOUR, runId: 'r' },
        remoteok: { coverageStartedAt: rnow - 3 * HOUR, completedAt: rnow - 2 * HOUR, runId: 'r' },
      } });
      assert.deepEqual(await assertPayloadGolden('all fresh', allFresh, prepFor(allFresh)), { refused: 'platforms-recently-scraped' });
      const canada = nodeData(snapshot, { searchLocation: 'Toronto, ON, Canada', preferredLocation: 'Toronto, ON, Canada', enabledSourceIds: ['dice', 'linkedin'] });
      const { payload } = await assertPayloadGolden('canada', canada, prepFor(canada, { canonicalLocation: 'Toronto, ON, Canada', canonicalCountry: 'CA' }), 'payload-canada');
      assert.equal(payload.enabledSourceIds.includes('dice'), false);
    },
  },
  // ───────── (b) (c) (d) MAIN, LATER RUNS, BOARD ─────────
  {
    name: 'solo equivalence (b)(c)(d): the stubbed sources through the real handler give the golden Board, three runs, each on the history the one before left',
    async run() {
      const world = await createWorld();
      const roleMismatchKeys = new Set(); // the stream said wrong role for the member (any run so far)
      try {
        for (let runNumber = 0; runNumber < RUNS.length; runNumber += 1) {
          const label = `run ${runNumber + 1}`;
          const golden = readGolden(`world-run-${runNumber + 1}`);
          const handlerResult = (await runSearch(world, 'coordinator', runNumber)).result;
          await feedBoard(world, 'coordinator');
          // (b) what the handler returned: the same rows, in the same order, and the same coverage facts, as the frozen solo run.
          assert.deepEqual(canonicalize(resultView(handlerResult)), golden.handler, `${label}: the Coordinator handler result differs from the frozen solo golden`);
          // The fixtures must keep exercising what they were written for: the rows each run keeps (the others
          // fall to the window, the country, the cap, the role screen, a cross-platform duplicate, history).
          assert.deepEqual(handlerResult.jobs.map(job => job.url.split('/').pop()).sort(), EXPECTED_KEPT[runNumber].slice().sort(), `${label}: fixture drift`);
          assert.ok(handlerResult.coordinatorSavings, 'the run really is a Coordinator run');
          // (b) what the run delivered: the golden stream is the set the Board is offered; the Coordinator's, once its
          // own member drops are mapped, must be the same set.
          const coordinatorDelivered = await deliveredFor(world, 'coordinator');
          const goldenDelivered = new Map(golden.delivered.map(entry => [entry.key, entry]));
          const mapped = new Map([...coordinatorDelivered].filter(([, entry]) => !entry.drop).map(([key, entry]) => [key, canonicalize(entry.job)]));
          for (const [key, entry] of goldenDelivered) {
            assert.ok(mapped.has(key), `${label}: ${entry.job.title} was delivered by solo (golden) and not by the Coordinator`);
            assert.deepEqual(mapped.get(key), entry.job, `${label}: ${entry.job.title} content differs`);
          }
          for (const [key] of mapped) assert.ok(goldenDelivered.has(key), `${label}: ${coordinatorDelivered.get(key).job.title} was delivered by the Coordinator and never by the solo golden`);
          // (d) the cards, scores, verdicts.
          for (const [key, entry] of coordinatorDelivered) if (entry.roleScreen?.outcome === 'mismatch') roleMismatchKeys.add(key);
          const coordinatorBoard = await boardCards(world, 'coordinator');
          compareBoards(label, new Map(golden.board), new Map([...coordinatorBoard].map(([key, card]) => [key, canonicalize(card)])), roleMismatchKeys);
          // The history the run leaves for the next one.
          const shownCoordinator = await markShown(world, 'coordinator');
          assert.equal(shownCoordinator, golden.shown, `${label}: the same number of cards is shown`);
          assert.deepEqual(await seenHistory(world, 'coordinator'), golden.seenHistory, `${label}: the seen history the next run reads differs`);
          assert.ok(golden.shown > 0, `${label}: the fixtures must show some cards`);
        }
        // The frozen solo Board ends holding what the fixtures were written to produce (each run's cards were compared above).
        const cards = new Map(readGolden(`world-run-${RUNS.length}`).board);
        const stateOf = state => [...cards].filter(([, card]) => card.state === state).map(([key]) => key.split('/').pop()).sort();
        assert.deepEqual(stateOf('scored'), ['101', '105', '106', '107', '108', '109', '111', '114', 'd1', 'd3', 'd5', 'r1', 'r2', 'r5'].sort());
        assert.deepEqual(stateOf('filtered'), ['110'], 'the second preferences rules out the senior role');
        assert.deepEqual(stateOf('dropped'), ['102'], 'the wrong role');
      } finally { await world.cleanup(); }
    },
  },
  {
    name: 'solo equivalence (b): a browser source\'s pages stream to the Board through a one-member Coordinator emitter as they did through a solo one',
    async run() {
      // A browser source (Indeed here) cannot be run through the handler (it needs a real browser), so its page hook
      // is checked at the emitter: country, date window, repeats and the platform limit, row by row, against the rows the solo emitter delivered.
      const snapshot = 'a'.repeat(64);
      const data = nodeData(snapshot, { searchLocation: PLACE, preferredLocation: PLACE, collectionLimits: { jobsPerPlatform: 3, pagesPerPlatform: 2 } });
      const prep = prepFor(data, { canonicalLocation: PLACE });
      const built = buildMemberSnapshot({ memberId: NODE, data, careerSnapshotId: snapshot, prep, now: new Date(clock), sourceIds: ['indeed'] });
      const windowStart = built.snapshot.searchWindow.startTimestamp;
      const row = (n, extra = {}) => ({ source: 'indeed', title: `Analyst ${n}`, company: `Co ${n}`, location: 'Dallas, TX', url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: LONG(`Analyst ${n}`, `Co ${n}`), posted: iso(1 * DAY), ...extra });
      const pages = [
        [row(1), row(2, { location: 'Toronto, ON, Canada' }), row(3, { posted: iso(90 * DAY) }), row(4), row(1)],
        [row(5), row(6), row(7)],
      ];
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solo-equivalence-emitter-'));
      try {
        const streamId = 'coordinator-indeed';
        const emitter = createListingStreamEmitter({
          root: dir, streamId, runId: 'run-coordinator', location: PLACE, postedSinceFor: () => windowStart, jobsPerPlatform: 3,
          members: [built.snapshot], pairMembers: [[NODE]], now: () => clock,
        });
        for (const [index, page] of pages.entries()) {
          await emitter.page({ sourceId: 'indeed', query: 'analyst', queryIndex: 0, queryTotal: 1, page: index + 1, jobs: page.map(job => ({ ...job, pairIndexes: [0] })) });
        }
        // The emitter queues its writes; they have all landed once flush() settles.
        await emitter.flush();
        const { records } = await readJobListingStream(dir, streamId, null, { limit: 5000 });
        const delivered = records.filter(record => record.type === 'listing').filter(record => !record.members?.[NODE]?.drop).map(record => jobContent(record.job));
        // Frozen from the solo emitter: the foreign and the old row are out, the repeat folded, the platform limit of 3 reached.
        assert.deepEqual(delivered.map(job => job.title), ['Analyst 1', 'Analyst 4', 'Analyst 5']);
        assert.deepEqual(delivered, [row(1), row(4), row(5)].map(jobContent));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'solo equivalence (b): the pre-open check of a browser source skips the cards a solo run skipped, with an explicit cap and a judged row',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solo-eq-preopen-'));
      try {
        const canvasFilePath = path.join(dir, 'canvas.json');
        const card = (n, source = 'indeed') => ({ source, company: `Pre Co ${n}`, title: `Pre Title ${n}`, location: 'Austin, TX', url: `https://www.${source}.com/viewjob?jk=${String(n).padStart(16, '0')}` });
        const legacy = card(1); const shown = card(2); const judged = card(3); const fresh = card(4);
        await appendJobsHistory(canvasFilePath, [legacy]);
        const member = { memberId: NODE, jobPreferences: '', jobPreferencePlan: { version: 1, titles: ['Nurse'] }, canonicalLocation: 'United States', countryScope: 'US' };
        await recordCoordinatorShown(canvasFilePath, [{ job: shown, member }]);
        await recordCoordinatorJudged(canvasFilePath, [{ job: judged, member, kind: 'role' }]);
        const history = await loadCoordinatorHistory(canvasFilePath);
        for (const collectionLimits of [{ jobsPerPlatform: 3 }, { jobsPerPlatform: null }]) {
          const ctx = { members: [{ ...member, collectionLimits }] };
          // The handler's own choice: judged rows skip a card only when no member has an explicit cap.
          const coordinator = await coordinatorSeenListingMatcher(ctx, canvasFilePath, { includeJudged: !anyMemberHasExplicitCap(ctx), history });
          const explicit = collectionLimits.jobsPerPlatform != null;
          // Frozen from the solo run: its legacy and its own shown rows are skipped, a judged-only card never was, and a fresh one is read.
          // With no explicit cap a judged row is skipped too (a solo run keeps re-collecting it only to fill its cap).
          const expected = { legacy: true, shown: true, judged: !explicit, fresh: false };
          for (const [name, row] of [['legacy', legacy], ['shown', shown], ['judged', judged], ['fresh', fresh]]) {
            assert.equal(coordinator(row) === true, expected[name], `${name} card, cap ${JSON.stringify(collectionLimits)}`);
          }
        }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'solo equivalence (b)(d): a listing the user already applied to leaves a one-member Coordinator as it left a solo search',
    async run() {
      const world = await createWorld();
      try {
        const appliedUrl = 'https://www.linkedin.com/jobs/view/105';
        await seedAppliedReceipt(world.routes.coordinator.canvasFilePath, appliedUrl);
        const result = (await runSearch(world, 'coordinator', 0)).result;
        await feedBoard(world, 'coordinator');
        // The frozen first run, without the applied listing: the same rows, in the same order, and the same coverage facts.
        const golden = readGolden('world-run-1').handler;
        const view = canonicalize(resultView(result));
        assert.deepEqual(view.jobs, golden.jobs.filter(job => job.url !== appliedUrl), 'the rows differ from the frozen solo run minus the applied listing');
        // The applied filter runs after the per-source results are taken, so those equal the frozen run's.
        assert.deepEqual(view.sourceResults, golden.sourceResults);
        const kept = result.jobs.map(job => job.url.split('/').pop()).sort();
        assert.deepEqual(kept, EXPECTED_KEPT[0].filter(tail => tail !== '105').sort(), 'only the applied listing leaves the first run (fixture drift)');
        assert.ok(!result.jobs.some(job => job.url === appliedUrl), 'the applied listing is not handed to the Board');
        // And the Board never shows it as a card.
        const coordinatorBoard = await boardCards(world, 'coordinator');
        const appliedKey = [...coordinatorBoard.keys()].find(key => key.endsWith('/105'));
        assert.notEqual(appliedKey && coordinatorBoard.get(appliedKey).state, 'scored', 'the Board never shows the applied listing');
      } finally { await world.cleanup(); }
    },
  },
  {
    name: 'solo equivalence: with two members, a listing applied to leaves for both, and each member\'s own drops, caps and rows equal what it gets alone',
    async run() {
      // A receipt names no Job Search, so "member A applied, member B did not" is one fact about the canvas: the
      // listing is gone for every member, exactly as each member alone (on the same canvas) would drop it.
      const SNAP_A = 'a'.repeat(64);
      const SNAP_B = 'b'.repeat(64);
      const member = (memberId, snapshot, titles, queries, extra = {}) => ({
        memberId, careerSnapshotId: snapshot, jobPreferences: '', jobPreferencePlan: { version: 1, titles }, queries,
        canonicalLocation: 'United States', countryScope: 'US', collectionLimits: { jobsPerPlatform: 3, pagesPerPlatform: 2 },
        enabledSourceIds: ['linkedin'], searchWindow: { startTimestamp: Date.now() - 7 * DAY, providerLookbackDays: 7 }, ...extra,
      });
      const a = member('mA', SNAP_A, ['Data Analyst'], ['data analyst']);
      const b = member('mB', SNAP_B, ['Nurse'], ['nurse']);
      const row = (n, pairIndexes, extra = {}) => ({
        title: `Role ${n}`, company: `Co ${n}`, location: 'Austin, TX', source: 'linkedin', url: `https://www.linkedin.com/jobs/view/${n}`, snippet: 'x'.repeat(220), pairIndexes, ...extra,
      });
      const request = (members) => ({
        members, queries: members.flatMap(entry => entry.queries), queryLocations: members.map(() => 'United States'), queryCountries: members.map(() => 'US'),
        queryMembers: members.map(entry => [entry.memberId]),
      });
      const rows = [row(1, [0]), row(2, [0]), row(3, [0]), row(4, [0]), row(5, [1]), row(6, [1])];
      const applied = new Set(applicationListingKeys({ url: 'https://www.linkedin.com/jobs/view/2' }));
      // What one member takes: its own pair's rows that it does not drop, once the applied listings are removed.
      const takenBy = (members, list, memberId) => {
        const built = buildCoordinatorContext(request(members));
        assert.equal(built.error, undefined);
        const pass = applyMemberSettingsDrops(list.map(entry => ({ ...entry })), built.ctx);
        const survivors = filterAppliedListings(pass.kept, applied).kept;
        const own = new Set(built.ctx.pairMembers.map((ids, index) => (ids.includes(memberId) ? index : -1)).filter(index => index >= 0));
        return survivors
          .filter(entry => entry.pairIndexes.some(index => own.has(index)) && !pass.outcomes.get(rowKeyOf(entry))?.[memberId]?.drop)
          .map(entry => entry.url.split('/').pop());
      };
      // Together, and each alone on the rows its own pair found (its pair is pair 0 when alone).
      const reindexed = (pair) => rows.filter(entry => entry.pairIndexes[0] === pair).map(entry => ({ ...entry, pairIndexes: [0] }));
      const together = { a: takenBy([a, b], rows, 'mA'), b: takenBy([a, b], rows, 'mB') };
      const alone = { a: takenBy([a], reindexed(0), 'mA'), b: takenBy([b], reindexed(1), 'mB') };
      assert.deepEqual(together.a, alone.a, 'member A beside B takes what A alone takes');
      assert.deepEqual(together.b, alone.b, 'member B beside A takes what B alone takes, whatever A applied to');
      // Solo order: the cap counts the applied row (rows 1, 2, 3 fill A\'s cap of 3), then the filter removes it.
      assert.deepEqual(alone.a, ['1', '3'], 'cap first, applied listing after');
      assert.deepEqual(alone.b, ['5', '6']);
      assert.ok(!together.a.includes('2') && !together.b.includes('2'), 'the applied listing is gone for both members');
    },
  },
];
