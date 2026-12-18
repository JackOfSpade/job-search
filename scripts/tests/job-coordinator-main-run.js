// Coordinator runs on the main side (phase 3): pair locations through the
// gather paths, per-member outcomes, title-group page screens, the emitter's
// member records and the manifest inputs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendJobListingStreamRecords, configureJobListingStreamStorage, drainJobListingStreamWrites, jobListingStreamKeyFor, readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';
import { configureSharedAppDataRoot, jobListingStreamRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { claimJobAnalysisOperationAuthority } from '../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { jobsTelemetry } from '../../shared/electron/ipc/jobs/state.js';
import { writeApprovedCareerSnapshotFixture } from './careerSnapshotFixture.mjs';
import { buildCoordinatorSearchPayload, buildMemberSnapshot, coordinatorRunIdentity } from '../../apps/job-search/src/nodes/jobcoordinator/memberSnapshot.js';
import { planMemberCooldowns } from '../../apps/job-search/src/nodes/jobcoordinator/cooldown.js';
import { registerJobsHandlers } from '../../dev/electron/ipc/jobs.js';
import { createListingStreamEmitter as createQueuedListingStreamEmitter, sendListingsToStream } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';
import { buildGeoTermSet, fetchLinkedInJobs, filterWholeFeedJobsByTitleRelevance } from '../../apps/job-search/electron/extractors/apiExtractors.js';
import { sourceJobKey } from '../../shared/src/utils/jobIdentity.js';
import { coordinatorSeenMatcher, memberHistoryKey } from '../../shared/electron/ipc/jobCoordinatorHistory.js';
import { buildJobTasks, indeedNativeLoginResumeState, indeedNativeLoginResumeStateFromManifest, selectIndeedResumePlan, __queryFanOutForTests } from '../../apps/job-search/electron/ipc/jobs/collection.js';
import { createPageTitleScreen, partitionByPageTitleScreen } from '../../shared/electron/ipc/jobs/pageTitleScreen.js';
import {
  anyMemberHasExplicitCap, coordinatorSeenListingMatcher, coordinatorShownElsewhereMatcher,
  applyMemberSettingsDrops, buildCoordinatorContext, coordinatorHistoryHook, coordinatorManifestArgs, createPairProvenanceIndex, foldDuplicateOutcomes,
  foldPairProvenance, memberOutcomeFor, memberStatesForJob, pairSourceEligibility, restrictPlanToEligible, rowKeyOf,
  screenRowsByTitleGroup, stampPairProvenance, suggestMemberQueryRewordings, titleGroupsOf, withoutPairProvenance,
} from '../../apps/job-search/electron/ipc/jobs/coordinatorRun.js';
import { MAX_COORDINATOR_PAIRS } from '../../shared/src/utils/jobCoordinatorPlan.js';
import { sanitizeCoordinatorMembers } from '../../shared/electron/ipc/jobRunStaging.js';
import { ipcMain, readRunState, readStagedJobs, recordSourcePage, startRun } from '../test-dependencies.js';
import { boardListingKey } from '../../shared/src/nodes/jobboard/mergeJobs.js';
import { __registerJobsHandlersForTests } from '../../dev/electron/ipc/jobs.js';

// The emitter queues its writes and returns without waiting for them to land
// (listingStreamEmitter.js). These tests read the stream right after each call,
// so each call here also waits for its write.
const landing = emitter => new Proxy(emitter, {
  get(target, prop) {
    const value = Reflect.get(target, prop);
    if (typeof value !== 'function' || !['runStarted', 'page', 'update', 'memberOutcomes', 'status'].includes(prop)) return value;
    return async (...args) => {
      const result = await value.apply(target, args);
      await target.flush();
      return result;
    };
  },
});
const createListingStreamEmitter = options => landing(createQueuedListingStreamEmitter(options));

const T0 = Date.UTC(2026, 10, 23, 12, 0, 0);
const SNAP_A = 'a'.repeat(64);
const SNAP_B = 'b'.repeat(64);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'job-coordinator-main-run-'));
const job = (n, extra = {}) => ({
  title: `Engineer ${n}`, company: `Co ${n}`, location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, snippet: 'x'.repeat(220), ...extra,
});
const member = (memberId, extra = {}) => ({
  memberId,
  careerSnapshotId: memberId === 'm1' ? SNAP_A : SNAP_B,
  jobPreferences: '',
  jobPreferencePlan: { version: 1, titles: ['Data Analyst'] },
  queries: ['data analyst'],
  canonicalLocation: 'United States',
  countryScope: 'US',
  collectionLimits: { jobsPerPlatform: 5, pagesPerPlatform: 2 },
  enabledSourceIds: ['indeed', 'glassdoor', 'ziprecruiter', 'google', 'linkedin', 'dice'],
  searchWindow: { startTimestamp: T0 - 7 * 86400000, providerLookbackDays: 7 },
  ...extra,
});
const request = (members, extra = {}) => ({
  members,
  queries: ['data analyst', 'data analyst', 'nurse'],
  queryLocations: ['United States', 'Canada', 'United States'],
  queryCountries: ['US', 'CA', 'US'],
  queryMembers: [['m1', 'm2'], ['m2'], ['m1']],
  ...extra,
});

function ctxOf(members = [member('m1'), member('m2', { canonicalLocation: 'Canada', countryScope: 'CA', jobPreferencePlan: { version: 1, titles: ['Nurse'] } })]) {
  const built = buildCoordinatorContext(request(members));
  assert.equal(built.error, undefined);
  return built.ctx;
}

export default [
  {
    // Report 2026-11-28: the solo pipeline's pre-pause seal was never ported, so
    // every Solve on a paused Coordinator run was refused at begin. The seal
    // itself is exercised end to end in job-continuation-authority-contract.js.
    name: 'search-jobs seals a paused run for Solve before it replies, and the Coordinator says when it could not',
    async run() {
      const handlers = fs.readFileSync(path.resolve('apps/job-search/electron/ipc/jobs/searchHandlers.js'), 'utf8');
      const seal = handlers.indexOf('const parentSeal = pausesForSources');
      const reply = handlers.indexOf('return compactSearchResult({ jobs: kept', seal);
      assert.ok(seal > 0 && reply > seal, 'the seal runs before the paused result is returned');
      assert.ok(handlers.slice(seal, seal + 400).includes('careerSnapshotId, operationAuthority: authorityReceipt'), 'sealed under the run authority and its set id');
      assert.ok(handlers.slice(reply, reply + 400).includes('parentSealed: parentSeal ? parentSeal.sealed === true : null'));
      const run = fs.readFileSync(path.resolve('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js'), 'utf8');
      const pause = run.slice(run.indexOf('const solveUnavailable = result.parentSealed === false;'), run.indexOf('cards.ensureBlockedSourceCards(blocking'));
      assert.ok(pause.includes('errorMessage: COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE'), 'an unsealed pause is shown on the Coordinator');
    },
  },
  {
    // Report 2026-12-09: the run-started stream write waited 84 s on a BigQuery
    // fetch of the stream's newest day, the walk waited with it, and ten Stop
    // presses settled only when the fetch did.
    name: 'search-jobs: a stream write stuck behind a slow fetch holds neither the first dispatch nor a Pause',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-stuck-stream-'));
      configureSharedAppDataRoot(path.join(dir, 'shared'));
      let release;
      const fetched = new Promise(resolve => { release = resolve; });
      let ensures = 0;
      configureJobListingStreamStorage({
        root: jobListingStreamRoot(),
        view: async () => ({ remote: new Map(), removed: new Set() }),
        ensure: async () => { ensures += 1; await fetched; },
        markRemoved: async () => {},
        markStreamRemoved: async () => {},
      });
      const coordinatorId = 'coord-stuck';
      let dispatched;
      const firstDispatch = new Promise(resolve => { dispatched = resolve; });
      try {
        const { snapshotId } = await writeApprovedCareerSnapshotFixture();
        const canvasFilePath = path.join(dir, 'canvas.json');
        fs.writeFileSync(canvasFilePath, '{}');
        const now = new Date();
        const data = {
          type: 'jobhub', jobPreferences: 'data analyst roles', resumeFingerprint: 'c'.repeat(64), resumeProfile: { locations: ['Austin, TX'] },
          careerSnapshotId: snapshotId, searchLocation: 'Austin, TX', preferredLocation: 'Austin, TX', enabledSourceIds: ['dice'],
          collectionLimits: { jobsPerPlatform: 6, pagesPerPlatform: 1 },
        };
        const prep = { jobPreferences: 'data analyst roles', plan: { version: 1, titles: ['Data Analyst'] }, flatQueries: ['data analyst'], canonicalLocation: 'Austin, TX', canonicalCountry: 'US' };
        const cooldown = await planMemberCooldowns([{ memberId: 'm1', data }], { now: () => now });
        const built = buildMemberSnapshot({ memberId: 'm1', data, careerSnapshotId: snapshotId, prep, now, sourceIds: cooldown.dueByMember.m1 });
        const payload = await buildCoordinatorSearchPayload({
          coordinatorId, canvasFilePath, manualAiRunId: 'coordinator-run', identity: await coordinatorRunIdentity([built.snapshot]), operationAuthority: null,
          snapshots: [built.snapshot], profileLocations: ['Austin, TX'], initialLookbackDays: built.local.lookbackDays || null, runOrigin: 'initial', carryOvers: [built.carry],
        });
        const authority = await claimJobAnalysisOperationAuthority({
          canvasFilePath, hubId: coordinatorId, operationId: 'op-stuck',
          semanticBase: { kind: 'search', careerSnapshotId: payload.careerSnapshotId, runId: null, fingerprint: 'stuck-stream', analysisRevisionId: null, continuationId: null, sourceArtifactFingerprint: null },
        });
        assert.equal(authority.admitted, true);
        __registerJobsHandlersForTests({
          resolveRequiredPinnedCareerInput: async () => ({ profile: {}, careerData: '', pinned: true }),
          // The first platform's dispatch: it reads nothing and waits for the Stop.
          fetchHttpSources: async (_queries, _sender, signal) => {
            dispatched();
            if (!signal?.aborted) await new Promise(resolve => signal?.addEventListener('abort', resolve, { once: true }));
            return [];
          },
        });
        const sender = { id: 71_950, isDestroyed: () => false, once() {}, on() {}, removeListener() {}, send() {} };
        const search = Promise.resolve(ipcMain.__getInvokeHandler('search-jobs')({ sender }, {
          ...payload, nodeId: coordinatorId, canvasFilePath, careerSnapshotId: payload.careerSnapshotId, operationAuthority: authority.receipt,
        })).then(result => ({ result }), error => ({ error }));
        const within = (promise, ms) => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), ms))]);
        assert.equal(await within(firstDispatch, 10_000), true, 'the first platform is dispatched while the stream write still waits');
        // The append reaches the fetch after its own folder read; give it a moment.
        for (let i = 0; i < 100 && ensures === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 20));
        assert.ok(ensures >= 1, 'the stream write is waiting on the fetch');
        const steps = jobsTelemetry.pipeline?.startSteps || [];
        assert.deepEqual(steps.map(step => step.name), ['manifest-searching', 'history-finalize', 'listing-stream-start', 'first-dispatch']);
        assert.equal(steps.find(step => step.name === 'listing-stream-start').ms, null, 'the stream step is still waiting');
        const { manifest } = await readRunState(canvasFilePath, Date.now(), { nodeId: coordinatorId });
        const startedAt = Date.now();
        const paused = await ipcMain.__getInvokeHandler('pause-job-run-and-cancel')({ sender }, {
          canvasFilePath, nodeId: coordinatorId, runId: manifest.runId, cause: 'user-stopped', operationAuthority: authority.receipt,
        });
        assert.equal(paused.settled, true, JSON.stringify(paused));
        assert.equal(paused.runId, manifest.runId);
        assert.ok(Date.now() - startedAt < 10_000, 'the Pause did not wait for the fetch');
        await search;
        assert.equal((await readRunState(canvasFilePath, Date.now(), { nodeId: coordinatorId })).manifest.recoveryDisposition, 'manual');
        assert.equal(jobsTelemetry.pipeline?.phase, 'paused-by-user');
        assert.equal(jobsTelemetry.pipeline?.startSteps.find(step => step.name === 'listing-stream-start').outcome, 'abandoned-on-pause');
        // Once the fetch returns, the queued lines land in order, the pause last.
        release();
        await drainJobListingStreamWrites();
        const codes = (await readJobListingStream(jobListingStreamRoot(), coordinatorId, null)).records.map(record => record.code || record.type);
        assert.deepEqual([codes[0], codes.at(-1)], ['run-started', 'run-paused']);
      } finally {
        release();
        await drainJobListingStreamWrites();
        configureJobListingStreamStorage(null);
        registerJobsHandlers();
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'search-jobs refuses a request without members, and an invalid Coordinator request, before any I/O',
    async run() {
      __registerJobsHandlersForTests({});
      const searchJobs = ipcMain.__getInvokeHandler('search-jobs');
      const sender = { id: 98_501, isDestroyed: () => false, once() {}, on() {}, removeListener() {}, send() {} };
      const payload = { nodeId: 'coordinator-1', canvasFilePath: '/tmp/none/canvas.json', ...request([member('m1'), member('m2')]) };
      for (const solo of [{ ...payload, members: undefined }, { ...payload, members: null }]) {
        const refused = await searchJobs({ sender }, solo);
        assert.deepEqual([refused.success, refused.error], [false, 'coordinator-required']);
      }
      const bad = await searchJobs({ sender }, { ...payload, queryMembers: [['m1'], [], ['m1']] });
      assert.deepEqual([bad.success, bad.error], [false, 'coordinator-pairs-invalid']);
      const missing = await searchJobs({ sender }, { ...payload, members: [member('m1'), member('m2', { careerSnapshotId: 'x' })] });
      assert.deepEqual([missing.error, missing.memberId], ['coordinator-member-snapshot-missing', 'm2']);
    },
  },
  {
    name: 'a request is normalized once: pairs, snapshot-set id, run limits, per-pair depth and title groups',
    async run() {
      const ctx = ctxOf();
      assert.deepEqual(ctx.queries, ['data analyst', 'data analyst', 'nurse']);
      assert.deepEqual(ctx.locations, ['United States', 'Canada', 'United States']);
      assert.match(ctx.snapshotSetId, /^[a-f0-9]{64}$/u);
      assert.deepEqual(ctx.memberSnapshotIds, [SNAP_A, SNAP_B]);
      assert.deepEqual(ctx.runLimits, { jobsPerPlatform: 10, pagesPerPlatform: 2 });
      assert.deepEqual(ctx.unionSourceIds.slice(0, 2), ['indeed', 'glassdoor']);
      assert.deepEqual(ctx.titleGroups.map(group => group.memberIds), [['m1'], ['m2']]);
      assert.deepEqual(ctx.pairPageLimits, [2, 2, 2]);
    },
  },
  {
    name: 'invalid requests are refused with a stable error, naming the member without a snapshot',
    async run() {
      assert.equal(buildCoordinatorContext({ members: [], queries: ['a'] }).error, 'coordinator-members-invalid');
      const missing = buildCoordinatorContext(request([member('m1'), member('m2', { careerSnapshotId: 'nope' })]));
      assert.deepEqual([missing.error, missing.memberId], ['coordinator-member-snapshot-missing', 'm2']);
      assert.equal(buildCoordinatorContext(request([member('m1')], { queryLocations: ['x'] })).error, 'coordinator-pairs-invalid');
      assert.equal(buildCoordinatorContext(request([member('m1')], { queryMembers: [['m1'], ['ghost'], ['m1']] })).error, 'coordinator-pairs-invalid');
      const many = MAX_COORDINATOR_PAIRS + 1;
      const tooMany = buildCoordinatorContext({ members: [member('m1')], queries: Array(many).fill('a'), queryLocations: Array(many).fill('x'), queryCountries: Array(many).fill('US'), queryMembers: Array(many).fill(['m1']) });
      assert.equal(tooMany.error, 'coordinator-pairs-invalid');
      const atCap = MAX_COORDINATOR_PAIRS;
      assert.equal(buildCoordinatorContext({ members: [member('m1')], queries: Array(atCap).fill('a'), queryLocations: Array(atCap).fill('x'), queryCountries: Array(atCap).fill('US'), queryMembers: Array(atCap).fill(['m1']) }).error, undefined);
      // The resume path calls buildCoordinatorContext, so its import must stay.
      const handlersSource = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      assert.match(handlersSource, /import \{[^}]*\bbuildCoordinatorContext\b[^}]*\} from '\.\/coordinatorRun\.js'/);
      // A Coordinator run never slices at the summed cap.
      assert.match(handlersSource, /const platformCap = capPlatformJobsAfterWindow\(\s*countryEligible,\s*\(sourceId\) => postedSinceFor\(sourceId\),[^;]*?Infinity,\s*\);/);
      assert.equal(buildCoordinatorContext(request(Array.from({ length: 17 }, (_x, i) => member(`m${i}`)))).error, 'coordinator-members-invalid');
    },
  },
  {
    name: 'a pair is deeper than a member only when an Auto member asks for it',
    async run() {
      const ctx = ctxOf([member('m1', { collectionLimits: { jobsPerPlatform: 5, pagesPerPlatform: 3 } }), member('m2', { collectionLimits: { jobsPerPlatform: null, pagesPerPlatform: null } })]);
      assert.deepEqual(ctx.pairPageLimits, [null, null, 3]);
      assert.equal(ctx.runLimits.jobsPerPlatform, null);
    },
  },
  {
    name: 'buildJobTasks without pairs is the single-location task list',
    async run() {
      const withPairs = buildJobTasks(['a', 'b'], 7, {}, 'Austin, TX', null, 'US');
      const again = buildJobTasks(['a', 'b'], 7, {}, 'Austin, TX', null, 'US', null);
      assert.deepEqual(again.map(task => task.url), withPairs.map(task => task.url));
      assert.ok(withPairs.some(task => task.url.includes('location=Austin%2C%20TX') || task.url.includes('location=Austin%2C+TX') || task.url.includes('location=Austin')));
    },
  },
  {
    name: 'buildJobTasks gives each pair its own location, Glassdoor locale, Google keyword and page depth',
    async run() {
      const ctx = ctxOf();
      const pairs = { locations: ctx.locations, countries: ctx.countries, pageLimits: [1, null, 4], eligible: () => true };
      const tasks = buildJobTasks(ctx.queries, 7, {}, '', { jobsPerPlatform: 10, pagesPerPlatform: null }, '', pairs);
      const task = (sourceId, index) => tasks.find(t => t.id === `${sourceId}-${index}`);
      assert.match(task('ziprecruiter', 0).url, /location=United%20States/u);
      assert.match(task('ziprecruiter', 1).url, /location=Canada/u);
      assert.match(task('glassdoor', 0).url, /glassdoor\.com/u);
      assert.match(task('glassdoor', 1).url, /glassdoor\.ca/u);
      assert.equal(task('glassdoor', 1).resolveGlassdoorLocation, 'Canada');
      assert.equal(task('glassdoor', 0).resolveGlassdoorLocation, 'United States');
      assert.match(decodeURIComponent(task('google', 1).url), /data analyst.*Canada/u);
      assert.match(decodeURIComponent(task('google', 2).url), /nurse.*United States/u);
      // Page depth: explicit 1 and 4; the Auto pair takes Auto's share of three queries.
      assert.equal(task('ziprecruiter', 0).options.maxPages, 1);
      assert.equal(task('ziprecruiter', 2).options.maxPages, 4);
      assert.ok(task('ziprecruiter', 1).options.maxPages > 4);
      assert.equal(task('ziprecruiter', 0).options.unlimitedPages, false);
      assert.equal(task('ziprecruiter', 1).options.unlimitedPages, true);
      assert.equal(task('ziprecruiter', 0).options.collectionLimits.pagesPerPlatform, 1);
    },
  },
  {
    name: 'buildJobTasks skips the pairs a source cannot serve',
    async run() {
      const ctx = ctxOf();
      const pairs = { locations: ctx.locations, countries: ctx.countries, pageLimits: ctx.pairPageLimits, eligible: (sourceId, index) => !(sourceId === 'glassdoor' && index === 1) };
      const tasks = buildJobTasks(ctx.queries, 7, {}, '', null, '', pairs);
      assert.deepEqual(tasks.filter(t => t.sourceId === 'glassdoor').map(t => t.id), ['glassdoor-0', 'glassdoor-2']);
      assert.equal(tasks.filter(t => t.sourceId === 'google').length, 3);
    },
  },
  {
    name: 'per-pair source eligibility: U.S.-only sources skip a Canadian pair but still run the run',
    async run() {
      const eligibility = pairSourceEligibility(['dice', 'indeed'], ['United States', 'Canada']);
      assert.equal(eligibility.eligible('dice', 0), true);
      assert.equal(eligibility.eligible('dice', 1), false);
      assert.equal(eligibility.eligible('indeed', 1), true);
      assert.equal(eligibility.runPolicies.find(policy => policy.sourceId === 'dice').include, true);
      const canadaOnly = pairSourceEligibility(['dice'], ['Canada']);
      assert.equal(canadaOnly.runPolicies[0].include, false);
    },
  },
  {
    name: 'Indeed plan keeps its arrays aligned when pairs are dropped, and takes per-pair depth',
    async run() {
      const plan = selectIndeedResumePlan(['a', 'b', 'c'], null, null, [2, null, 5]);
      assert.deepEqual(plan.pageBudgets.slice(0, 1).concat(plan.pageBudgets[2]), [2, 5]);
      const restricted = restrictPlanToEligible(plan, index => index !== 1);
      assert.deepEqual(restricted.indexes, [0, 2]);
      assert.deepEqual(restricted.queries, ['a', 'c']);
      assert.equal(restricted.startPages.length, 2);
      assert.deepEqual(restricted.pageBudgets, [2, 5]);
    },
  },
  {
    name: 'an Indeed login card continues the unfinished queries from their saved pages (bug report 2026-12-06)',
    async run() {
      const plans = [{ startPage: 14, durable: true }, { startPage: 6, durable: true, terminal: true }, { startPage: 1, durable: false }];
      const state = indeedNativeLoginResumeState(['a', 'b', 'c'], plans, null, [null, null, null]);
      assert.equal(state.mode, 'native-login');
      assert.deepEqual(state.queryIndexes, [0, 2], 'a finished query is not walked again');
      assert.deepEqual(state.remainingQueries, ['a', 'c']);
      assert.deepEqual(state.startPages, [13, 0], 'each query restarts after its last saved page');
      assert.equal(state.startPage, 13);
      assert.equal(state.pageBudgets.length, 2);
      assert.deepEqual(indeedNativeLoginResumeState(['a', 'b', 'c'], plans, null, [null, null, null], index => index !== 0).queryIndexes, [2],
        'a pair Indeed does not serve is left out');
      assert.equal(indeedNativeLoginResumeState(['a'], [{ startPage: 3, terminal: true }], null, [null]), null, 'nothing left: no continuation');

      // The same plan from the durable manifest, for a card saved before the warning carried it.
      const manifest = {
        runId: 'run-1',
        inputs: {
          queries: ['a', 'b', 'c'],
          queryLocations: ['Austin, TX', 'Austin, TX', 'Austin, TX'],
          queryCountries: ['US', 'US', 'US'],
          queryMembers: [['m1'], ['m1'], ['m1']],
          members: sanitizeCoordinatorMembers([member('m1')]),
        },
        sources: { indeed: { status: 'blocked', queries: { '#0': { lastPage: 13 }, '#1': { lastPage: 5, terminal: true } } } },
      };
      const fromManifest = indeedNativeLoginResumeStateFromManifest(manifest);
      assert.deepEqual(fromManifest.queryIndexes, [0, 2]);
      assert.deepEqual(fromManifest.startPages, [13, 0]);
      assert.equal(indeedNativeLoginResumeStateFromManifest({ runId: 'x', inputs: { queries: ['a'] } }), null, 'no Coordinator pairs: nothing to rebuild');
    },
  },
  {
    name: 'fan-out sources get the query index and share pair provenance across duplicate rows',
    async run() {
      const seen = [];
      const fetcher = async (query, _signal, index) => {
        seen.push([query, index]);
        return { items: stampPairProvenance([{ title: 'Same', company: 'Co', url: 'https://example.com/1' }], index) };
      };
      const out = await __queryFanOutForTests(['q0', 'q1'], fetcher, null);
      assert.deepEqual(seen.sort(), [['q0', 0], ['q1', 1]]);
      assert.equal(out.items.length, 1);
      assert.deepEqual(out.items[0].pairIndexes, [0, 1]);
    },
  },
  {
    name: 'pair provenance: stamped at stage time, restored from the index, stripped before the stream',
    async run() {
      const stamped = stampPairProvenance([job(1)], 2);
      assert.deepEqual(stamped[0].pairIndexes, [2]);
      assert.equal(stampPairProvenance([job(1)], null)[0].pairIndexes, undefined);
      assert.equal('pairIndexes' in withoutPairProvenance(stamped[0]), false);
      const index = createPairProvenanceIndex();
      index.record('indeed', stampPairProvenance([job(1)], 0));
      index.record('indeed', stampPairProvenance([job(1)], 3));
      const [restored] = index.apply([job(1)]);
      assert.deepEqual(restored.pairIndexes, [0, 3]);
      assert.deepEqual(foldPairProvenance([{ ...job(1), pairIndexes: [1] }, { ...job(1), pairIndexes: [2] }]).map(row => row.pairIndexes), [[1, 2], [1, 2]]);
    },
  },
  {
    name: 'settings outcomes are per member: a row leaves the run only when every member drops it',
    async run() {
      const ctx = ctxOf([
        member('m1', { canonicalLocation: 'United States', enabledSourceIds: ['indeed'] }),
        member('m2', { canonicalLocation: 'Canada', countryScope: 'CA', enabledSourceIds: ['indeed', 'glassdoor'] }),
      ]);
      const rows = [
        job(1, { location: 'Toronto, Canada' }),
        job(2, { location: 'Austin, TX, United States' }),
        job(3, { source: 'glassdoor', location: 'Toronto, Canada' }),
        job(4, { source: 'glassdoor', location: 'Paris, France' }),
      ];
      const pass = applyMemberSettingsDrops(rows, ctx, { now: new Date(T0) });
      const drops = (row) => memberOutcomeFor(row, ctx, pass.outcomes);
      assert.deepEqual(drops(rows[0]), { m1: { drop: 'country' } });
      assert.deepEqual(drops(rows[1]), { m2: { drop: 'country' } });
      assert.deepEqual(drops(rows[2]), { m1: { drop: 'platform' } });
      assert.deepEqual(pass.kept.map(row => row.title), ['Engineer 1', 'Engineer 2', 'Engineer 3', 'Engineer 4']);
    },
  },
  {
    name: 'a member that read a listing earlier drops it as read even when another member opens it; the other member keeps it',
    async run() {
      const base = ctxOf([member('m1', { enabledSourceIds: ['indeed'] }), member('m2', { enabledSourceIds: ['indeed'] })]);
      const rows = [job(1), job(2)];
      const key = sourceJobKey(rows[0]);
      const ctx = { ...base, memberReadKeys: { m1: { indeed: [key] } } };
      const pass = applyMemberSettingsDrops(rows, ctx, { now: new Date(T0) });
      assert.deepEqual(memberOutcomeFor(rows[0], ctx, pass.outcomes), { m1: { drop: 'read' } });
      assert.equal(memberOutcomeFor(rows[1], ctx, pass.outcomes).m1, undefined);
      assert.deepEqual(pass.kept.map(row => row.title), ['Engineer 1', 'Engineer 2'], 'm2 still takes it');
    },
  },
  {
    name: 'a whole-feed row is stamped with the pairs whose query kept it, so a member is handed only its own',
    async run() {
      const feed = [{ title: 'Nurse Manager', url: 'u1' }, { title: 'Software Engineer', url: 'u2' }];
      const none = new Set();
      const out = filterWholeFeedJobsByTitleRelevance(feed, ['software engineer', 'nurse manager'], [none, none]);
      assert.deepEqual(out.items.map(row => [row.title, row.pairIndexes]), [['Nurse Manager', [1]], ['Software Engineer', [0]]]);
      // A single search (one location set) is unchanged: no stamp.
      assert.equal('pairIndexes' in filterWholeFeedJobsByTitleRelevance(feed, ['software engineer']).items[0], false);
      const ctx = ctxOf([member('m1', { enabledSourceIds: ['remoteok'] }), member('m2', { enabledSourceIds: ['remoteok'], collectionLimits: { jobsPerPlatform: 1 } })]);
      const rows = out.items.map(row => ({ ...row, source: 'remoteok', company: 'C', location: '' }));
      const pass = applyMemberSettingsDrops(rows, { ...ctx, pairMembers: [['m1'], ['m2']] }, { now: new Date(T0) });
      // m2's cap of one counts only the row its own pair found.
      assert.equal(memberOutcomeFor(rows[1], { ...ctx, pairMembers: [['m1'], ['m2']] }, pass.outcomes).m2, undefined);
    },
  },
  {
    name: 'a row both members drop is removed from the run but still reported',
    async run() {
      const ctx = ctxOf([member('m1', { enabledSourceIds: ['indeed'] }), member('m2', { enabledSourceIds: ['indeed'] })]);
      const rows = [job(1, { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/1' })];
      const pass = applyMemberSettingsDrops(rows, ctx, { now: new Date(T0) });
      assert.deepEqual(pass.kept, []);
      assert.equal(pass.droppedForAll.length, 1);
      assert.deepEqual(memberOutcomeFor(rows[0], ctx, pass.outcomes), { m1: { drop: 'platform' }, m2: { drop: 'platform' } });
    },
  },
  {
    name: 'window drops use each member own start, and an older member keeps what a newer one drops',
    async run() {
      const ctx = ctxOf([
        member('m1', { searchWindow: { startTimestamp: T0 - 2 * 86400000, providerLookbackDays: 2 } }),
        member('m2', { searchWindow: { startTimestamp: T0 - 30 * 86400000, providerLookbackDays: 30 } }),
      ]);
      const old = job(1, { posted: new Date(T0 - 10 * 86400000).toISOString() });
      const pass = applyMemberSettingsDrops([old], ctx, { now: new Date(T0) });
      assert.deepEqual(pass.kept, [old]);
      assert.deepEqual(memberOutcomeFor(old, ctx, pass.outcomes), { m1: { drop: 'window' } });
    },
  },
  {
    name: 'each member cap counts only rows its own pairs found, in provider order',
    async run() {
      const ctx = ctxOf([
        member('m1', { collectionLimits: { jobsPerPlatform: 2, pagesPerPlatform: 1 }, queries: ['a'] }),
        member('m2', { collectionLimits: { jobsPerPlatform: 2, pagesPerPlatform: 1 }, queries: ['b'] }),
      ]);
      // pair 0 = m1 and m2, pair 1 = m2 only, pair 2 = m1 only (see request()).
      const rows = [
        job(1, { pairIndexes: [1] }), job(2, { pairIndexes: [1] }), job(3, { pairIndexes: [1] }),
        job(4, { pairIndexes: [2] }), job(5, { pairIndexes: [2] }), job(6, { pairIndexes: [2] }),
      ];
      const pass = applyMemberSettingsDrops(rows, ctx, { now: new Date(T0) });
      const state = (n) => memberOutcomeFor(rows[n - 1], ctx, pass.outcomes);
      // m1 owns pair 2 (rows 4-6): the first two count, the third is over its cap. Rows 1-3 are extra coverage for m1.
      assert.deepEqual(state(4), {});
      assert.deepEqual(state(5), {});
      assert.deepEqual(state(6), { m1: { drop: 'cap' } });
      assert.equal(state(1).m1, undefined);
      // m2 owns pair 1 (rows 1-3): the third is over its cap.
      assert.deepEqual(state(3), { m2: { drop: 'cap' } });
      assert.equal(state(6).m2, undefined);
      assert.equal(pass.kept.length, 6);
    },
  },
  {
    name: 'rows with no pair stamp (whole-feed boards) count as every member own',
    async run() {
      const ctx = ctxOf([member('m1', { collectionLimits: { jobsPerPlatform: 1 } }), member('m2', { collectionLimits: { jobsPerPlatform: 1 } })]);
      const rows = [job(1), job(2)];
      const pass = applyMemberSettingsDrops(rows, ctx, { now: new Date(T0) });
      assert.deepEqual(memberOutcomeFor(rows[1], ctx, pass.outcomes), { m1: { drop: 'cap' }, m2: { drop: 'cap' } });
      assert.deepEqual(pass.droppedForAll, [rows[1]]);
    },
  },
  {
    name: 'dedup folding: a member that takes the dropped copy still takes the listing',
    async run() {
      const ctx = ctxOf([member('m1', { enabledSourceIds: ['indeed'] }), member('m2')]);
      const indeed = job(1);
      const glassdoor = job(1, { source: 'glassdoor', url: 'https://www.glassdoor.com/job-listing/x-JV_IC1.htm?jl=111' });
      const pass = applyMemberSettingsDrops([indeed, glassdoor], ctx, { now: new Date(T0) });
      assert.deepEqual(memberOutcomeFor(glassdoor, ctx, pass.outcomes), { m1: { drop: 'platform' } });
      foldDuplicateOutcomes(pass.outcomes, { kept: glassdoor, dropped: indeed }, ctx);
      assert.deepEqual(memberOutcomeFor(glassdoor, ctx, pass.outcomes), {});
    },
  },
  {
    name: 'role screen runs once per title group on rows lacking a verdict, and a row stays while any member wants it',
    async run() {
      const ctx = ctxOf([
        member('m1', { jobPreferencePlan: { version: 1, titles: ['Data Analyst'] } }),
        member('m2', { jobPreferencePlan: { version: 1, titles: ['Nurse'] } }),
        member('m3', { jobPreferencePlan: { version: 1, titles: ['data analyst'] } }),
      ].map((m, i) => ({ ...m, memberId: `m${i + 1}`, careerSnapshotId: ['a', 'b', 'c'][i].repeat(64) })));
      assert.equal(ctx.titleGroups.length, 2);
      const calls = [];
      const rows = [job(1, { title: 'Data Analyst' }), job(2, { title: 'Registered Nurse' }), job(3, { title: 'Carpenter' }), job(4, { title: 'Pre-stamped', roleScreens: { m1: { outcome: 'mismatch' }, m3: { outcome: 'mismatch' } } })];
      const screen = async ({ jobs, titles }) => {
        calls.push({ titles, jobs: jobs.map(row => row.title) });
        const wanted = titles[0].toLowerCase() === 'nurse' ? 'nurse' : 'analyst';
        return { verdictsByIndex: Object.fromEntries(jobs.map((row, at) => [at, row.title.toLowerCase().includes(wanted)
          ? { outcome: 'match', via: 'title' } : { outcome: 'mismatch', reason: 'other kind of job', via: 'title' }])) };
      };
      const outcomes = new Map();
      const result = await screenRowsByTitleGroup(rows, ctx, outcomes, screen);
      assert.equal(calls.length, 2);
      const analystCall = calls.find(call => call.titles[0] === 'Data Analyst');
      // Row 4 already has verdicts for the analyst group's members, so only the nurse group screens it.
      assert.deepEqual(analystCall.jobs, ['Data Analyst', 'Registered Nurse', 'Carpenter']);
      assert.deepEqual(calls.find(call => call.titles[0] === 'Nurse').jobs, ['Data Analyst', 'Registered Nurse', 'Carpenter', 'Pre-stamped']);
      assert.deepEqual(result.kept.map(row => row.title), ['Data Analyst', 'Registered Nurse']);
      assert.deepEqual(result.dropped.map(row => row.title), ['Carpenter', 'Pre-stamped']);
      assert.equal(result.kept[0].roleScreens.m1.outcome, 'match');
      assert.equal(result.kept[0].roleScreens.m3.outcome, 'match');
      assert.equal(result.kept[0].roleScreens.m2.outcome, 'mismatch');
      assert.equal(result.dropped[0].roleScreens.m2.reason, 'other kind of job');
      // The input rows are not mutated.
      assert.equal(rows[0].roleScreens, undefined);
    },
  },
  {
    name: 'a member whose settings dropped the row is not asked to screen it, and cannot keep it alive',
    async run() {
      const ctx = ctxOf([member('m1', { enabledSourceIds: ['indeed'] }), member('m2', { jobPreferencePlan: { version: 1, titles: ['Nurse'] }, careerSnapshotId: 'c'.repeat(64) })]);
      const row = job(1, { source: 'glassdoor', title: 'Carpenter' });
      const outcomes = new Map([[rowKeyOf(row), { m1: { drop: 'platform' } }]]);
      const calls = [];
      const result = await screenRowsByTitleGroup([row], ctx, outcomes, async ({ jobs, titles }) => {
        calls.push(titles[0]);
        return { verdictsByIndex: Object.fromEntries(jobs.map((_r, at) => [at, { outcome: 'mismatch', reason: 'no' }])) };
      });
      assert.deepEqual(calls, ['Nurse']);
      assert.equal(result.kept.length, 0);
    },
  },
  {
    name: 'members with no titles screen nothing and keep every row alive',
    async run() {
      const ctx = ctxOf([member('m1', { jobPreferencePlan: null }), member('m2', { careerSnapshotId: 'c'.repeat(64) })]);
      assert.equal(titleGroupsOf(ctx.members).length, 1);
      const result = await screenRowsByTitleGroup([job(1)], ctx, new Map(), async ({ jobs }) => ({ verdictsByIndex: Object.fromEntries(jobs.map((_r, at) => [at, { outcome: 'mismatch', reason: 'x' }])) }));
      assert.equal(result.kept.length, 1);
    },
  },
  {
    name: 'the legacy history drop stays off under members and says so through its hook',
    async run() {
      const rows = [job(1), job(2)];
      const result = await coordinatorHistoryHook(rows, ctxOf(), '/tmp/none.json');
      assert.deepEqual([result.kept, result.removed], [rows, 0]);
    },
  },
  {
    name: 'off-target rewordings are judged against the titles of the members that asked',
    async run() {
      const ctx = ctxOf();
      const asked = [];
      const out = await suggestMemberQueryRewordings([{ query: 'q0', queryIndex: 0 }, { query: 'q1', queryIndex: 1 }, { query: 'q2', queryIndex: 2 }], ctx, {
        callText: null,
        signal: null,
        suggest: async (entries, { targetTitles }) => { asked.push(targetTitles); return entries.map(entry => ({ ...entry, suggestion: `better ${entry.query}` })); },
      });
      assert.deepEqual(out.map(entry => entry.suggestion), ['better q0', 'better q1', 'better q2']);
      assert.deepEqual(asked.map(titles => titles.join('|')).sort(), ['Data Analyst', 'Data Analyst|Nurse', 'Nurse']);
    },
  },
  {
    name: 'page title screen with title groups: a card opens if any group passes, and each member is stamped',
    async run() {
      const screenFor = (wanted) => async (jobs) => ({
        verdictsByIndex: Object.fromEntries(jobs.map((row, at) => [at, row.title.includes(wanted) ? { outcome: 'match' } : { outcome: 'mismatch', reason: `not ${wanted}` }])),
      });
      const screen = createPageTitleScreen({
        titleGroups: [
          { key: 'a', memberIds: ['m1', 'm3'], screenTitles: screenFor('Analyst') },
          { key: 'b', memberIds: ['m2'], screenTitles: screenFor('Nurse') },
        ],
      });
      const handle = screen.forSource('indeed')([{ title: 'Data Analyst' }, { title: 'Nurse' }, { title: 'Carpenter' }], { query: 'q', queryIndex: 0, page: 1 });
      await handle.settled;
      assert.deepEqual([0, 1, 2].map(i => handle.verdictAt(i)), ['match', 'match', 'mismatch']);
      assert.deepEqual(handle.memberVerdictsAt(0).m3, { outcome: 'match', via: 'page-title' });
      const { open, skipped } = partitionByPageTitleScreen([{ title: 'Data Analyst' }, { title: 'Nurse' }, { title: 'Carpenter' }], handle);
      assert.deepEqual(skipped.map(row => row.title), ['Carpenter']);
      assert.deepEqual(open[0].roleScreens.m1, { outcome: 'match', reason: '', via: 'page-title' });
      assert.equal(open[0].roleScreens.m2.outcome, 'mismatch');
      assert.equal(open[0].roleScreen, undefined);
      const stats = screen.stats().indeed;
      assert.deepEqual([stats.screened, stats.mismatched, stats.matched], [3, 1, 2]);
    },
  },
  {
    name: 'page title screen: a member in no title group wants every listing, so nothing is skipped as a mismatch',
    async run() {
      const allMismatch = async (jobs) => ({ verdictsByIndex: Object.fromEntries(jobs.map((_r, at) => [at, { outcome: 'mismatch' }])) });
      const groups = [{ key: 'a', memberIds: ['m1'], screenTitles: allMismatch }];
      const strict = createPageTitleScreen({ titleGroups: groups }).forSource('indeed')([{ title: 'Barista' }], {});
      await strict.settled;
      assert.equal(strict.verdictAt(0), 'mismatch');
      const lenient = createPageTitleScreen({ titleGroups: groups, wantsAll: true }).forSource('indeed')([{ title: 'Barista' }], {});
      await lenient.settled;
      assert.equal(lenient.verdictAt(0), 'unclear');
      const handlersSource = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      assert.match(handlersSource, /wantsAll: memberCtx\.members\.some/);
    },
  },
  {
    name: 'page title screen: one group failing opens the page unscreened and counts one failed page',
    async run() {
      const screen = createPageTitleScreen({
        titleGroups: [
          { key: 'a', memberIds: ['m1'], screenTitles: async (jobs) => ({ verdictsByIndex: Object.fromEntries(jobs.map((_r, at) => [at, { outcome: 'mismatch' }])) }) },
          { key: 'b', memberIds: ['m2'], screenTitles: async () => { throw new Error('boom'); } },
        ],
      });
      const handle = screen.forSource('glassdoor')([{ title: 'x' }], {});
      await handle.settled;
      assert.equal(handle.verdictAt(0), 'unclear');
      assert.equal(screen.stats().glassdoor.failedPages, 1);
      assert.equal(handle.memberVerdictsAt(0), null);
    },
  },
  {
    name: 'page title screen without groups is unchanged: one stamp, no member field',
    async run() {
      const screen = createPageTitleScreen({ screenTitles: async (jobs) => ({ verdictsByIndex: Object.fromEntries(jobs.map((_r, at) => [at, { outcome: 'match' }])) }) });
      const handle = screen.forSource('indeed')([{ title: 'a' }], {});
      await handle.settled;
      assert.equal(handle.memberVerdictsAt(0), null);
      assert.deepEqual(partitionByPageTitleScreen([{ title: 'a' }], handle).open[0].roleScreen, { outcome: 'match', reason: '', via: 'page-title' });
    },
  },
  {
    name: 'member-outcomes records persist without a job, and a malformed one is skipped',
    async run() {
      const dir = tempDir();
      try {
        const result = await appendJobListingStreamRecords(dir, 's1', [
          { type: 'member-outcomes', key: 'indeed|1', runId: 'r1', sourceId: 'indeed', members: { m1: { drop: 'cap' }, m2: { roleScreen: { outcome: 'mismatch', reason: 'no' }, drop: 'bogus' } } },
          { type: 'member-outcomes', key: 'indeed|2', runId: 'r1', sourceId: 'indeed' },
          { type: 'member-outcomes', runId: 'r1', members: { m1: { drop: 'cap' } } },
        ], { now: T0 });
        assert.deepEqual(result, { appended: 1, skipped: 2 });
        const read = await readJobListingStream(dir, 's1', null);
        assert.equal(read.records.length, 1);
        assert.equal(read.records[0].type, 'member-outcomes');
        assert.equal(read.records[0].job, undefined);
        assert.deepEqual(read.records[0].members, { m1: { drop: 'cap' }, m2: { roleScreen: { outcome: 'mismatch', reason: 'no' } } });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'emitter under members: union country scope, each record says what each member decided, pair stamp stripped',
    async run() {
      const dir = tempDir();
      try {
        const members = [member('m1', { canonicalLocation: 'United States', enabledSourceIds: ['indeed'] }), member('m2', { canonicalLocation: 'Canada', countryScope: 'CA' })];
        const emitter = createListingStreamEmitter({ root: dir, streamId: 's1', runId: 'r1', postedSinceFor: () => T0 - 86400000 * 30, jobsPerPlatform: 10, members, now: () => T0 });
        await emitter.page({ sourceId: 'indeed', queryIndex: 0, queryTotal: 1, page: 1, jobs: [
          job(1, { location: 'Toronto, Canada', pairIndexes: [1], roleScreens: { m1: { outcome: 'mismatch', reason: 'no', via: 'page-title' }, m2: { outcome: 'match', via: 'page-title' } } }),
        ] });
        await emitter.page({ sourceId: 'glassdoor', jobs: [
          job(3, { source: 'glassdoor', location: 'Austin, TX, United States', url: 'https://www.glassdoor.com/job-listing/x-JV_IC1.htm?jl=3' }),
        ] });
        const { records } = await readJobListingStream(dir, 's1', null);
        const listings = records.filter(record => record.type === 'listing');
        // Each row is in some member's country, so neither is dropped.
        assert.equal(emitter.counts().outsideCountry, 0);
        assert.equal(listings.length, 2);
        assert.deepEqual(listings[0].members, { m1: { roleScreen: { outcome: 'mismatch', reason: 'no', via: 'page-title' }, drop: 'country' }, m2: { roleScreen: { outcome: 'match', via: 'page-title' } } });
        assert.equal(listings[0].job.pairIndexes, undefined);
        assert.deepEqual(listings[1].members, { m1: { drop: 'platform' }, m2: { drop: 'country' } });
        // A row outside every member's country is not written at all.
        const both = createListingStreamEmitter({ root: dir, streamId: 's2', runId: 'r1', members: [member('m1'), member('m2')], now: () => T0 });
        await both.page({ sourceId: 'indeed', jobs: [job(1, { location: 'Toronto, Canada' }), job(2)] });
        assert.equal(both.counts().outsideCountry, 1);
        assert.equal(both.counts().listings, 1);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'emitter under a remote member keeps every country, and without members no field is added',
    async run() {
      const dir = tempDir();
      try {
        const remote = createListingStreamEmitter({ root: dir, streamId: 'remote', runId: 'r1', members: [member('m1'), member('m2', { canonicalLocation: '' })], now: () => T0 });
        await remote.page({ sourceId: 'indeed', jobs: [job(1, { location: 'Toronto, Canada' })] });
        assert.equal(remote.counts().outsideCountry, 0);
        const plain = createListingStreamEmitter({ root: dir, streamId: 'plain', runId: 'r1', location: 'United States', now: () => T0 });
        await plain.page({ sourceId: 'indeed', jobs: [job(1), job(2, { location: 'Toronto, Canada' })] });
        const { records } = await readJobListingStream(dir, 'plain', null);
        assert.equal(records.filter(record => record.type === 'listing').length, 1);
        assert.equal(records.some(record => 'members' in record), false);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'emitter memberOutcomes bypasses the mark dedup, covers dropped rows, and skips rows the run never sent',
    async run() {
      const dir = tempDir();
      try {
        const emitter = createListingStreamEmitter({ root: dir, streamId: 's1', runId: 'r1', members: [member('m1'), member('m2')], now: () => T0 });
        await emitter.page({ sourceId: 'indeed', jobs: [job(1)] });
        const entry = { job: job(1), members: { m1: { drop: 'cap' }, m2: { roleScreen: { outcome: 'mismatch', reason: 'no' } } } };
        assert.equal(await emitter.memberOutcomes([entry, entry, { job: job(9), members: { m1: { drop: 'cap' } } }, { job: job(1), members: {} }]), 2);
        const { records } = await readJobListingStream(dir, 's1', null);
        const outcomes = records.filter(record => record.type === 'member-outcomes');
        assert.equal(outcomes.length, 2);
        assert.deepEqual([outcomes[0].runId, outcomes[0].sourceId, outcomes[0].job], ['r1', 'indeed', undefined]);
        assert.equal(emitter.counts().memberOutcomes, 2);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'emitter limit is the summed cap the caller gives',
    async run() {
      const dir = tempDir();
      try {
        const caps = (n) => ({ collectionLimits: { jobsPerPlatform: n, pagesPerPlatform: 2 } });
        const emitter = createListingStreamEmitter({ root: dir, streamId: 's1', runId: 'r1', jobsPerPlatform: 3, members: [member('m1', caps(1)), member('m2', caps(2))], now: () => T0 });
        await emitter.page({ sourceId: 'indeed', jobs: [1, 2, 3, 4, 5].map(n => job(n)) });
        assert.equal(emitter.counts().listings, 3);
        assert.equal(emitter.counts().overLimit, 2);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'emitter summed limit never hides a row a member own allowance admits',
    async run() {
      const dir = tempDir();
      try {
        const caps = { collectionLimits: { jobsPerPlatform: 2, pagesPerPlatform: 2 } };
        const emitter = createListingStreamEmitter({
          root: dir, streamId: 's1', runId: 'r1', jobsPerPlatform: 4, members: [member('m1', caps), member('m2', caps)], pairMembers: [['m1'], ['m2']], now: () => T0,
        });
        // m2's pair fills the summed limit first; m1's later rows are still m1's own first two.
        await emitter.page({ sourceId: 'indeed', jobs: [1, 2, 3, 4].map(n => job(n, { pairIndexes: [1] })) });
        const sent = await emitter.page({ sourceId: 'indeed', jobs: [5, 6, 7].map(n => job(n, { pairIndexes: [0] })) });
        assert.deepEqual(sent.map(row => row.title), ['Engineer 5', 'Engineer 6'], 'm1 keeps the two rows it would have streamed alone; its third is over its allowance');
        assert.equal(emitter.counts().overLimit, 1);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'sendListingsToStream skips member-outcomes records and mirrors members',
    async run() {
      const dir = tempDir();
      try {
        await appendJobListingStreamRecords(dir, 's1', [
          { type: 'listing', key: jobListingStreamKeyFor(job(1)), runId: 'r1', sourceId: 'indeed', job: job(1) },
          { type: 'member-outcomes', key: jobListingStreamKeyFor(job(1)), runId: 'r1', sourceId: 'indeed', members: { m1: { drop: 'cap' } } },
        ], { now: T0 });
        const sent = await sendListingsToStream({ root: dir, streamId: 's1', runId: 'r1', jobs: [job(1), job(2, { pairIndexes: [0], roleScreens: { m1: { outcome: 'match' } } })], members: [member('m1'), member('m2')], now: () => T0 });
        assert.equal(sent.listings, 1);
        const { records } = await readJobListingStream(dir, 's1', null);
        const last = records.filter(record => record.type === 'listing').at(-1);
        assert.deepEqual(last.members, { m1: { roleScreen: { outcome: 'match' } } });
        assert.equal(last.job.pairIndexes, undefined);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'member state of one listing: platform, then country, then window',
    async run() {
      const members = sanitizeCoordinatorMembers([member('m1', { enabledSourceIds: ['indeed'], searchWindow: { startTimestamp: T0 - 86400000, providerLookbackDays: 1 } })]);
      assert.deepEqual(memberStatesForJob(members, job(1, { source: 'linkedin' }), 'linkedin'), { m1: { drop: 'platform' } });
      assert.deepEqual(memberStatesForJob(members, job(1, { location: 'Toronto, Canada' }), 'indeed'), { m1: { drop: 'country' } });
      assert.deepEqual(memberStatesForJob(members, job(1, { posted: new Date(T0 - 5 * 86400000).toISOString() }), 'indeed', new Date(T0)), { m1: { drop: 'window' } });
      assert.equal(memberStatesForJob(members, job(1), 'indeed', new Date(T0)), null);
    },
  },
  {
    name: 'startRun records the frozen members and pairs; a plain run records none',
    async run() {
      const root = tempDir();
      try {
        const ctx = ctxOf();
        const canvas = path.join(root, 'workspace.json');
        const started = await startRun(canvas, {
          runId: 'run-1', startedAt: T0, nodeId: 'coordinator-1', queries: ctx.queries, sourceIds: ['indeed'], profileFingerprint: 'a'.repeat(64),
          ...coordinatorManifestArgs(ctx),
        });
        assert.ok(started);
        const state = await readRunState(canvas, T0, { nodeId: 'coordinator-1' });
        const inputs = state.manifest.inputs;
        assert.deepEqual(inputs.queries, ['data analyst', 'data analyst', 'nurse']);
        assert.deepEqual(inputs.queryLocations, ['United States', 'Canada', 'United States']);
        assert.deepEqual(inputs.queryCountries, ['US', 'CA', 'US']);
        assert.deepEqual(inputs.queryMembers, [['m1', 'm2'], ['m2'], ['m1']]);
        assert.deepEqual(inputs.memberSnapshotIds, [SNAP_A, SNAP_B]);
        assert.deepEqual(inputs.members.map(m => m.memberId), ['m1', 'm2']);
        assert.deepEqual(inputs.members[1].jobPreferencePlan.titles, ['Nurse']);
        // What the manifest keeps is what a resume rebuilds the run from.
        const rebuilt = buildCoordinatorContext({ members: inputs.members, queries: inputs.queries, queryLocations: inputs.queryLocations, queryCountries: inputs.queryCountries, queryMembers: inputs.queryMembers });
        assert.equal(rebuilt.error, undefined);
        assert.equal(rebuilt.ctx.snapshotSetId, ctx.snapshotSetId);
        const plainCanvas = path.join(root, 'plain.json');
        await startRun(plainCanvas, { runId: 'run-2', startedAt: T0, nodeId: 'hub-1', queries: ['a'], sourceIds: ['indeed'], profileFingerprint: 'a'.repeat(64) });
        const plain = (await readRunState(plainCanvas, T0, { nodeId: 'hub-1' })).manifest.inputs;
        assert.equal('members' in plain || 'queryLocations' in plain || 'memberSnapshotIds' in plain, false);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
  {
    name: 'manifest members are bounded and sanitized; a plain run keeps its manifest unchanged',
    async run() {
      const many = Array.from({ length: 20 }, (_x, i) => member(`m${i}`, { careerSnapshotId: String(i % 10).repeat(64) }));
      assert.equal(sanitizeCoordinatorMembers(many).length, 16);
      const [clean] = sanitizeCoordinatorMembers([{ ...member('m1'), queries: ['x'.repeat(900)], extra: 'dropped', collectionLimits: { jobsPerPlatform: '7', pagesPerPlatform: 'many' } }, { memberId: '' }, null]);
      assert.equal(clean.extra, undefined);
      assert.equal(clean.queries[0].length, 300);
      assert.deepEqual(clean.collectionLimits, { jobsPerPlatform: 7, pagesPerPlatform: null });
      assert.equal(sanitizeCoordinatorMembers('nope').length, 0);
    },
  },
  {
    name: 'a resume primes pair provenance from every staged copy, and sightings record the pair a dropped repeat came from',
    async run() {
      const handlersSource = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      // Wiring: the index is primed from all recovered rows, and sightings feed it.
      assert.match(handlersSource, /for \(const row of recoveredStagedRows\) \{\s*if \(row\?\.job && row\.sourceId\) pairProvenance\.record\(row\.sourceId, \[row\.job\]\);/u);
      assert.match(handlersSource, /pairProvenance\.record\(sourceId, stampPairProvenance\(jobs, queryIndex\)\)/u);
      // Behaviour: two staged copies of one listing, one per pair, restore the union.
      const index = createPairProvenanceIndex();
      const copyA = { ...job(7), pairIndexes: [0] };
      const copyB = { ...job(7), pairIndexes: [1] };
      for (const copy of [copyA, copyB]) index.record('indeed', [copy]);
      assert.deepEqual(index.apply([copyB])[0].pairIndexes, [0, 1]);
      // A sighting of a repeat (a bare card) adds the second pair to the kept row.
      const sighted = createPairProvenanceIndex();
      sighted.record('indeed', [{ ...job(8), pairIndexes: [0] }]);
      sighted.record('indeed', stampPairProvenance([job(8)], 1));
      assert.deepEqual(sighted.apply([{ ...job(8), pairIndexes: [0] }])[0].pairIndexes, [0, 1]);
    },
  },
  {
    name: 'LinkedIn reports a card a later query returns again, with that query position, and still keeps only the first copy',
    async run() {
      const card = (id) => `<li><div class="base-card"><a class="base-card__full-link" href="https://www.linkedin.com/jobs/view/${id}?trackingId=x"></a>`
        + `<h3 class="base-search-card__title">Engineer ${id}</h3><h4 class="base-search-card__subtitle"><a>Acme</a></h4>`
        + `<span class="job-search-card__location">Denver, CO</span><time datetime="2026-11-02">2 days ago</time></div></li>`;
      const original = globalThis.fetch;
      const sightings = [];
      try {
        globalThis.fetch = async (url) => new Response(new URL(String(url)).searchParams.get('start') === '0' ? card(4242) : '', { status: 200, headers: { 'content-type': 'text/html' } });
        const result = await fetchLinkedInJobs(['engineer', 'engineer'], null, 7, 'Denver', () => {}, {
          requestPacing: () => ({ delayDue: false }),
          onSighting: entry => sightings.push(entry),
        });
        assert.equal(result.items.length, 1, 'the repeat is still dropped');
        assert.deepEqual(sightings.map(entry => [entry.queryIndex, entry.jobs[0].url, entry.jobs[0].source]), [[1, 'https://www.linkedin.com/jobs/view/4242', 'linkedin']]);
      } finally { globalThis.fetch = original; }
    },
  },
  {
    name: 'the late dedups fold member outcomes and the outcome write for a row some member drops waits for them',
    async run() {
      const ctx = ctxOf();
      const keptRow = job(1, { source: 'indeed' });
      const droppedRow = job(1, { source: 'linkedin', url: 'https://www.linkedin.com/jobs/view/1' });
      const outcomes = new Map([
        [rowKeyOf(keptRow), { m2: { drop: 'platform' } }],
        [rowKeyOf(droppedRow), {}],
      ]);
      // m2 drops the kept copy but takes the removed one: after the fold it takes the listing.
      assert.equal(memberOutcomeFor(keptRow, ctx, outcomes).m2?.drop, 'platform');
      foldDuplicateOutcomes(outcomes, { kept: keptRow, dropped: droppedRow }, ctx);
      assert.equal(memberOutcomeFor(keptRow, ctx, outcomes).m2?.drop, undefined);
      const handlersSource = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      assert.match(handlersSource, /for \(const entry of \[\.\.\.finalDedupDrops, \.\.\.\(officialResolution\.officialDedupDrops \|\| \[\]\)\]\) foldDuplicateOutcomes\(memberDrops, entry, memberCtx\)/u);
      assert.match(handlersSource, /reported\.filter\(job => !heldNow\.has\(job\)\)/u);
    },
  },
  {
    name: 'one member reads G2 history as a solo search of its node does, and several members must all have the listing shown elsewhere',
    async run() {
      const shownRow = (brief, extra = {}) => ({ seen_date: '2026-11-01', source: 'linkedin', company: 'Co 1', title: 'Engineer 1', location: 'Austin, TX', url: 'https://www.linkedin.com/jobs/view/1', ...(brief ? { brief, state: 'shown', briefKey: 'k' } : {}), ...extra });
      const card = job(1); // the same job on Indeed, another URL
      const hit = (ctx, history) => coordinatorShownElsewhereMatcher(ctx, history)(card, 'indeed');
      // A legacy row counts for every member.
      assert.equal(hit({ members: [member('m1')] }, { legacy: [shownRow(null)], v2: [] })?.matched, true);
      // One member: any v2 shown row counts, whatever its brief key says and whichever brief wrote it.
      assert.equal(hit({ members: [member('m1')] }, { legacy: [], v2: [shownRow('m1')] })?.matched, true);
      assert.equal(hit({ members: [member('m1')] }, { legacy: [], v2: [shownRow('m2')] })?.matched, true);
      // Several members: a shown row of any brief counts for each of them.
      const both = { members: [member('m1'), member('m2')] };
      assert.equal(hit(both, { legacy: [], v2: [shownRow('m1')] })?.matched, true);
      assert.equal(hit(both, { legacy: [], v2: [shownRow('other-card')] })?.matched, true);
      assert.equal(hit(both, { legacy: [], v2: [] }), null);
      assert.equal(hit(both, { legacy: [], v2: [shownRow('m1'), shownRow('m2')] })?.matched, true);
      assert.equal(hit(both, { legacy: [shownRow(null)], v2: [] })?.matched, true);
      // A member's claim on a history row is spent only when the card is really dropped (every member matched).
      const twin0 = { ...card, url: 'https://www.indeed.com/viewjob?jk=8888888888888888' };
      const matcher = coordinatorShownElsewhereMatcher(both, { legacy: [], v2: [shownRow('m1')] });
      assert.equal(matcher(card, 'indeed')?.matched, true, 'm1 shown row counts for m2 too');
      assert.equal(matcher(twin0, 'indeed'), null, 'one shown row stands in for one card per platform');
      const twin = { ...card, url: 'https://www.indeed.com/viewjob?jk=9999999999999999' };
      const matcherBoth = coordinatorShownElsewhereMatcher(both, { legacy: [], v2: [shownRow('m1'), shownRow('m2')] });
      assert.equal(matcherBoth(card, 'indeed')?.matched, true);
      assert.equal(matcherBoth(twin, 'indeed'), null, 'one shown row stands in for one card per platform');
      const spent = coordinatorShownElsewhereMatcher(both, { legacy: [], v2: [shownRow('m1'), shownRow('m2', { title: 'Engineer 1' })] });
      assert.equal(spent(card, 'indeed')?.matched, true);
      // Same platform is never "elsewhere".
      assert.equal(coordinatorShownElsewhereMatcher({ members: [member('m1')] }, { legacy: [shownRow(null)], v2: [] })(job(1, { source: 'linkedin' }), 'linkedin'), null);
      const source = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      // Wired for the card hook and for the post-gather drop of API rows; the solo history reads include the node's own shown rows.
      assert.match(source, /shownElsewhere = coordinatorShownElsewhereMatcher\(memberCtx, runHistory\)/u);
      assert.match(source, /if \(canvasFilePath\) \{\s*\/\/ A row is dropped only when every member has it shown elsewhere\.[\s\S]{0,300}dropShownElsewhere\(screenPool, coordinatorShownElsewhereMatcher\(memberCtx/u);
      assert.equal(/\bloadJobsHistory\(/u.test(source), false, 'no solo history read is brief-less any more');
      assert.equal((source.match(/loadSoloSeenHistory\(/gu) || []).length, 0, 'the search handler reads no solo history: every read is per member');
    },
  },
  {
    name: 'the pre-open skip uses judged rows only when no member has an explicit cap, so cap fill matches a solo search',
    async run() {
      const m1 = member('m1');
      const row = { seen_date: '2026-11-01', source: 'indeed', company: 'Co 1', title: 'Engineer 1', location: 'Austin, TX', url: job(1).url, brief: 'm1', state: 'judged', briefKey: memberHistoryKey('role', m1) };
      const history = { legacy: [], v2: [row] };
      const ctx = { members: [m1] };
      assert.equal(await (await coordinatorSeenListingMatcher(ctx, null, { history }))(job(1)), true);
      assert.equal(await (await coordinatorSeenListingMatcher(ctx, null, { history, includeJudged: false }))(job(1)), false);
      assert.equal(anyMemberHasExplicitCap(ctx), true);
      assert.equal(anyMemberHasExplicitCap({ members: [member('m1', { collectionLimits: { jobsPerPlatform: null, pagesPerPlatform: null } })] }), false);
      // A shown row always skips the card.
      const shown = { legacy: [], v2: [{ ...row, state: 'shown' }] };
      assert.equal(await (await coordinatorSeenListingMatcher(ctx, null, { history: shown, includeJudged: false }))(job(1)), true);
    },
  },
  {
    name: 'whole-feed boards read each pair location: one member equals solo, and a row stays when any pair keeps it',
    async run() {
      const rows = [{ title: 'Account Manager Denver', url: 'https://r.test/1', company: 'X' }, { title: 'Account Executive', url: 'https://r.test/2', company: 'Y' }];
      const query = 'Account Executive Denver';
      const denver = buildGeoTermSet(['Denver, CO']);
      const solo = filterWholeFeedJobsByTitleRelevance(rows, [query], denver).items.map(row => row.url);
      assert.deepEqual(solo, ['https://r.test/2'], 'the city word is not role evidence');
      assert.deepEqual(filterWholeFeedJobsByTitleRelevance(rows, [query], [denver]).items.map(row => row.url), solo);
      assert.equal(filterWholeFeedJobsByTitleRelevance(rows, [query], new Set()).items.length, 2, 'the run-level empty set let the city word count');
      // Another member's pair without those location words keeps the row, so it is not excluded for everyone.
      assert.equal(filterWholeFeedJobsByTitleRelevance(rows, [query, query], [denver, new Set()]).items.length, 2);
      const collection = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/collection.js', import.meta.url), 'utf8');
      assert.match(collection, /const wholeFeedGeoTerms = pairs && Array\.isArray\(pairs\.locations\)\s*\? queries\.map\(/u);
    },
  },
  {
    name: 'a cap outcome is not told for a row a member alone would have streamed, and is for one it would not',
    async run() {
      const dir = tempDir();
      try {
        const m1 = member('m1', { collectionLimits: { jobsPerPlatform: 2, pagesPerPlatform: 2 } });
        const m2 = member('m2');
        const ctx = { members: [m1, m2], pairMembers: [['m1'], ['m2']] };
        const emitter = createListingStreamEmitter({ root: dir, streamId: 's1', runId: 'r1', jobsPerPlatform: 7, members: [m1, m2], pairMembers: ctx.pairMembers, now: () => T0 });
        // m2's own pair finds one row first; it takes none of m1's allowance.
        await emitter.page({ sourceId: 'indeed', queryIndex: 1, jobs: [job(9, { pairIndexes: [1] })] });
        await emitter.page({ sourceId: 'indeed', queryIndex: 0, jobs: [1, 2, 3, 4, 5].map(n => job(n, { pairIndexes: [0] })) });
        assert.deepEqual([1, 2, 3, 4, 5, 9].map(n => emitter.admittedFor('m1', job(n))), [true, true, false, false, false, false]);
        assert.equal(emitter.admittedFor('m2', job(9)), true);
        // The final order differs from arrival: 3 and 4 fill the final cap, 1 and 2 fall out of it.
        const finalOrder = [3, 4, 5, 1, 2].map(n => job(n, { pairIndexes: [0] }));
        const { outcomes } = applyMemberSettingsDrops(finalOrder, ctx, { now: new Date(T0) });
        const told = n => memberOutcomeFor(job(n), ctx, outcomes, { admitted: (id, row) => emitter.admittedFor(id, row) }).m1?.drop;
        assert.equal(memberOutcomeFor(job(1), ctx, outcomes).m1?.drop, 'cap', 'without the allowance the cap would be reported');
        assert.deepEqual([1, 2].map(told), [undefined, undefined], 'the Board keeps what the stream admitted, as solo does');
        assert.deepEqual([3, 4].map(told), [undefined, undefined], 'a row inside the final cap is never dropped');
        // A capped row the member alone would never have streamed is still dropped.
        assert.equal(told(5), 'cap');
        const late = applyMemberSettingsDrops([3, 4, 5, 6].map(n => job(n, { pairIndexes: [0] })), ctx, { now: new Date(T0) }).outcomes;
        assert.equal(memberOutcomeFor(job(6), ctx, late, { admitted: (id, row) => emitter.admittedFor(id, row) }).m1?.drop, 'cap');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'member outcomes leave out members that already showed or judged the listing, so a later run cannot demote a card',
    async run() {
      const ctx = ctxOf();
      const row = job(1, { roleScreens: { m1: { outcome: 'mismatch', reason: 'no' }, m2: { outcome: 'match' } } });
      const outcomes = new Map([[rowKeyOf(row), { m1: { drop: 'cap' }, m2: { drop: 'window' } }]]);
      const base = memberOutcomeFor(row, ctx, outcomes);
      assert.deepEqual(Object.keys(base), ['m1', 'm2']);
      const history = (rows) => coordinatorSeenMatcher(ctx.members, rows);
      const shownRow = brief => ({ seen_date: '2026-11-01', source: 'indeed', company: 'Co 1', title: 'Engineer 1', location: 'Austin, TX', url: row.url, ...(brief ? { brief, state: 'shown', briefKey: 'k' } : {}) });
      // m1 showed it: a shown row counts for every member, so nobody hears about it. A judged row counts only for a member with its key.
      assert.deepEqual(memberOutcomeFor(row, ctx, outcomes, { seenBy: history({ legacy: [], v2: [shownRow('m1')] }) }), {});
      const judgedByM1 = { ...shownRow('m1'), state: 'judged', briefKey: memberHistoryKey('role', ctx.members[0]) };
      assert.notEqual(memberHistoryKey('role', ctx.members[0]), memberHistoryKey('role', ctx.members[1]));
      assert.deepEqual(Object.keys(memberOutcomeFor(row, ctx, outcomes, { seenBy: history({ legacy: [], v2: [judgedByM1] }) })), ['m2']);
      // A brief-less (solo) row counts for every member: no record at all, as a solo history drop sends nothing.
      assert.deepEqual(memberOutcomeFor(row, ctx, outcomes, { seenBy: history({ legacy: [shownRow(null)], v2: [] }) }), {});
      assert.deepEqual(Object.keys(memberOutcomeFor(row, ctx, outcomes, { seenBy: history({ legacy: [], v2: [] }) })), ['m1', 'm2']);
      const source = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      assert.equal((source.match(/memberOutcomeFor\(job, memberCtx, memberDrops, memberOutcomeOptions\)/gu) || []).length, 3);
    },
  },
  {
    name: 'recovered rows sent to the stream are judged by the run window only, while page rows keep each platform window',
    async run() {
      const dir = tempDir();
      try {
        const windowed = member('m1', { sourceSearchWindows: { indeed: { startTimestamp: T0 - 86400000 } } });
        const posted = new Date(T0 - 3 * 86400000).toISOString();
        await sendListingsToStream({ root: dir, streamId: 'rec', runId: 'r1', jobs: [job(1, { posted })], members: [windowed], now: () => T0 });
        const recovered = (await readJobListingStream(dir, 'rec', null)).records.find(record => record.type === 'listing');
        assert.equal(recovered.members, undefined, 'solo Solve filters by the run window, which this row passes');
        const emitter = createListingStreamEmitter({ root: dir, streamId: 'page', runId: 'r1', members: [windowed], now: () => T0 });
        await emitter.page({ sourceId: 'indeed', jobs: [job(1, { posted })] });
        const page = (await readJobListingStream(dir, 'page', null)).records.find(record => record.type === 'listing');
        assert.deepEqual(page.members, { m1: { drop: 'window' } });
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'multi-location members: ids with # and searchCountry survive sanitizing, stamp rows per country, drop independently',
    async run() {
      const us = member('card1', { searchCountry: 'US' });
      const ca = member('card1#ca', { searchCountry: 'CA', canonicalLocation: 'Canada', countryScope: 'CA' });
      const clean = sanitizeCoordinatorMembers([us, ca, member('card1#ca'), member('x#y', { searchCountry: 'MX' }), member('z')]);
      assert.deepEqual(clean.map(m => m.memberId), ['card1', 'card1#ca', 'x#y', 'z'], 'duplicate dropped, # kept');
      assert.deepEqual(clean.map(m => m.searchCountry), ['US', 'CA', null, null]);
      const built = buildCoordinatorContext(request([us, ca], { queryMembers: [['card1', 'card1#ca'], ['card1#ca'], ['card1']] }));
      assert.equal(built.error, undefined);
      assert.deepEqual(built.ctx.members.map(m => m.searchCountry), ['US', 'CA']);
      const ctx = built.ctx;
      const both = job(1, { location: '', pairIndexes: [0] });
      const usOnly = job(2, { pairIndexes: [0] });
      const caOnly = job(3, { location: 'Toronto, Canada', pairIndexes: [1] });
      const pass = applyMemberSettingsDrops([both, usOnly, caOnly], ctx, { now: new Date(T0) });
      assert.deepEqual(pass.kept.map(row => [row.title, row.searchCountry]),
        [['Engineer 1', 'US'], ['Engineer 1', 'CA'], ['Engineer 2', 'US'], ['Engineer 3', 'CA']]);
      assert.deepEqual({ ...pass.kept[1], searchCountry: 'US' }, pass.kept[0], 'copies differ only by country');
      assert.deepEqual(pass.outcomes.get(rowKeyOf(usOnly)), { 'card1#ca': { drop: 'country' } });
      assert.equal(pass.outcomes.get(rowKeyOf(caOnly))?.card1?.drop, 'country');
      const plain = buildCoordinatorContext(request([member('m1'), member('m2')])).ctx;
      const unchanged = applyMemberSettingsDrops([job(9, { pairIndexes: [0] })], plain, { now: new Date(T0) }).kept;
      assert.equal(unchanged.length, 1);
      assert.equal('searchCountry' in unchanged[0], false);
    },
  },
  {
    // One cancel stops the whole run: both pass members of a two-location card
    // sit in one run, and what the manifest keeps is what a resume rebuilds.
    name: 'cancelling a run with a two-location card pauses it once and keeps both members, their ids and searchCountry, for a resume',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-two-location-cancel-'));
      configureSharedAppDataRoot(path.join(dir, 'shared'));
      configureJobListingStreamStorage({
        root: jobListingStreamRoot(),
        view: async () => ({ remote: new Map(), removed: new Set() }),
        ensure: async () => {},
        markRemoved: async () => {},
        markStreamRemoved: async () => {},
      });
      const coordinatorId = 'coord-two-location';
      let dispatched;
      const firstDispatch = new Promise(resolve => { dispatched = resolve; });
      try {
        const { snapshotId } = await writeApprovedCareerSnapshotFixture();
        const canvasFilePath = path.join(dir, 'canvas.json');
        fs.writeFileSync(canvasFilePath, '{}');
        const now = new Date();
        const data = {
          type: 'jobhub', jobPreferences: 'data analyst roles', resumeFingerprint: 'c'.repeat(64), resumeProfile: { locations: ['Austin, TX'] },
          careerSnapshotId: snapshotId, searchLocation: 'Austin, TX', preferredLocation: 'Austin, TX', enabledSourceIds: ['dice'],
          collectionLimits: { jobsPerPlatform: 6, pagesPerPlatform: 1 },
        };
        const caData = { ...data, searchLocation: 'Toronto, Canada', preferredLocation: 'Toronto, Canada' };
        const usPrep = { jobPreferences: 'data analyst roles', plan: { version: 1, titles: ['Data Analyst'] }, flatQueries: ['data analyst'], canonicalLocation: 'Austin, TX', canonicalCountry: 'US' };
        const caPrep = { ...usPrep, canonicalLocation: 'Toronto, Canada', canonicalCountry: 'CA' };
        const cooldown = await planMemberCooldowns([{ memberId: 'card1', data }, { memberId: 'card1#ca', data: caData }], { now: () => now });
        const us = buildMemberSnapshot({ memberId: 'card1', data, careerSnapshotId: snapshotId, prep: usPrep, now, sourceIds: cooldown.dueByMember.card1, multiLocation: true });
        const ca = buildMemberSnapshot({ memberId: 'card1#ca', data: caData, careerSnapshotId: snapshotId, prep: caPrep, now, sourceIds: cooldown.dueByMember['card1#ca'], multiLocation: true });
        us.snapshot.searchCountry = 'US';
        ca.snapshot.searchCountry = 'CA';
        const payload = await buildCoordinatorSearchPayload({
          coordinatorId, canvasFilePath, manualAiRunId: 'coordinator-run', identity: await coordinatorRunIdentity([us.snapshot, ca.snapshot]), operationAuthority: null,
          snapshots: [us.snapshot, ca.snapshot], profileLocations: ['Austin, TX'], initialLookbackDays: us.local.lookbackDays || null, runOrigin: 'initial', carryOvers: [us.carry, ca.carry],
        });
        const authority = await claimJobAnalysisOperationAuthority({
          canvasFilePath, hubId: coordinatorId, operationId: 'op-two-location',
          semanticBase: { kind: 'search', careerSnapshotId: payload.careerSnapshotId, runId: null, fingerprint: 'two-location-cancel', analysisRevisionId: null, continuationId: null, sourceArtifactFingerprint: null },
        });
        assert.equal(authority.admitted, true);
        __registerJobsHandlersForTests({
          resolveRequiredPinnedCareerInput: async () => ({ profile: {}, careerData: '', pinned: true }),
          fetchHttpSources: async (_queries, _sender, signal) => {
            dispatched();
            if (!signal?.aborted) await new Promise(resolve => signal?.addEventListener('abort', resolve, { once: true }));
            return [];
          },
        });
        const sender = { id: 71_951, isDestroyed: () => false, once() {}, on() {}, removeListener() {}, send() {} };
        const search = Promise.resolve(ipcMain.__getInvokeHandler('search-jobs')({ sender }, {
          ...payload, nodeId: coordinatorId, canvasFilePath, careerSnapshotId: payload.careerSnapshotId, operationAuthority: authority.receipt,
        })).then(result => ({ result }), error => ({ error }));
        const within = (promise, ms) => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), ms))]);
        assert.equal(await within(firstDispatch, 10_000), true, 'the run dispatched');
        const { manifest } = await readRunState(canvasFilePath, Date.now(), { nodeId: coordinatorId });
        const paused = await ipcMain.__getInvokeHandler('pause-job-run-and-cancel')({ sender }, {
          canvasFilePath, nodeId: coordinatorId, runId: manifest.runId, cause: 'user-stopped', operationAuthority: authority.receipt,
        });
        assert.equal(paused.settled, true, JSON.stringify(paused));
        const outcome = await search;
        assert.equal(outcome.error, undefined, String(outcome.error));
        const after = (await readRunState(canvasFilePath, Date.now(), { nodeId: coordinatorId })).manifest;
        assert.equal(after.runId, manifest.runId, 'the same run is kept for the resume');
        assert.equal(after.recoveryDisposition, 'manual');
        const kept = after.inputs.members;
        assert.deepEqual(kept.map(m => [m.memberId, m.searchCountry]), [['card1', 'US'], ['card1#ca', 'CA']]);
        assert.deepEqual(kept.map(m => m.canonicalLocation), ['Austin, TX', 'Toronto, Canada']);
        const rebuilt = buildCoordinatorContext({
          members: kept, queries: after.inputs.queries, queryLocations: after.inputs.queryLocations,
          queryCountries: after.inputs.queryCountries, queryMembers: after.inputs.queryMembers,
        });
        assert.equal(rebuilt.error, undefined);
        assert.deepEqual(rebuilt.ctx.members.map(m => [m.memberId, m.searchCountry]), [['card1', 'US'], ['card1#ca', 'CA']]);
        assert.deepEqual(after.inputs.memberSnapshotIds, [snapshotId]);
      } finally {
        await drainJobListingStreamWrites();
        configureJobListingStreamStorage(null);
        registerJobsHandlers();
        configureSharedAppDataRoot(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'a row stamped with searchCountry keeps it and its suffixed key through staging and back',
    async run() {
      const root = tempDir();
      try {
        const canvas = path.join(root, 'canvas.json');
        await startRun(canvas, { runId: 'run-cc', startedAt: T0, nodeId: 'coordinator-1', queries: ['a'], sourceIds: ['indeed'], profileFingerprint: 'a'.repeat(64) });
        const ca = job(1, { searchCountry: 'CA' });
        const us = job(1, { searchCountry: 'US' });
        await recordSourcePage(canvas, { sourceId: 'indeed', query: 'a', page: 0, jobs: [ca, us], now: T0 + 1, nodeId: 'coordinator-1' });
        const staged = await readStagedJobs(canvas, { nodeId: 'coordinator-1' });
        assert.deepEqual(staged.map(row => row.job.searchCountry), ['CA', 'US']);
        assert.equal(boardListingKey(staged[0].job), `${boardListingKey(us)}|c:CA`, 'the CA copy keeps its suffix');
        assert.equal(boardListingKey(staged[0].job), boardListingKey(ca), 'the key is the same after the round trip');
        assert.equal(boardListingKey(staged[1].job), boardListingKey(us));
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    },
  },
];
