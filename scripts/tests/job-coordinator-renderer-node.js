import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { coordinatorRunIsFinished, restingRunCardIds, staleFinishedRunCardIds } from '../../apps/job-search/src/nodes/jobcoordinator/finishedRunCards.js';
import {
  careerDerivedStateMatches,
  createManualAiRunId,
  deriveSearchTitles,
  hasResolvedRoleLock,
  initialJobSearchLookbackDays,
  needsAiSearchPreferences,
  normalizeResumeProfileFingerprint,
  prepareMemberRun,
  roleLockMatchesPreferences,
  searchPreferencesAuthor,
  terminalFinalizationError,
  terminalResultDisposition,
} from '../../shared/src/utils/jobSearchRunPrep.js';
import { buildJobCareerQueryCacheKey } from '../../shared/src/utils/jobCareerSnapshotBinding.js';
import { mergeCoordinatorQueries } from '../../shared/src/utils/jobCoordinatorPlan.js';
import {
  buildCoordinatorSearchPayload,
  buildMemberSnapshot,
  coordinatorRunIdentity,
  memberLabel,
  memberSearchWindows,
  unionSourceWindows,
} from '../../apps/job-search/src/nodes/jobcoordinator/memberSnapshot.js';
import {
  buildMemberCoveragePatch,
  buildStagedCollectionPatch,
  commitMemberCoverage,
  countJobsBySource,
  memberPendingCoverage,
} from '../../apps/job-search/src/nodes/jobcoordinator/coverage.js';
import {
  buildResumePayload,
  changedPreferencesMemberIds,
  COORDINATOR_PREFERENCES_CHANGED_NOTE,
  coordinatorQuitDisposition,
  frozenResumeMembers,
  isOwnIncompleteOffer,
} from '../../apps/job-search/src/nodes/jobcoordinator/recovery.js';
import { buildPreSearchMarker, countMemberCards, markerHasCardMember, notePendingStep, resolvePreSearchRecovery, settlePendingStep } from '../../apps/job-search/src/nodes/jobcoordinator/preSearchMarker.js';
import { planMemberCooldowns } from '../../apps/job-search/src/nodes/jobcoordinator/cooldown.js';
import {
  buildSourceCoverageCommitPatch,
  partitionSourcesByRescrapeAge,
  sourceFinishedQueriesForRun,
  sourceOwedKeysForRun,
  sourceReadContextKey,
  sourceReadKeysForRun,
} from '../../shared/src/utils/jobSearchSourceCoverage.js';
import { getSearchLocation } from '../../shared/src/utils/jobSearchLocations.js';
import { cardTagsSearchCountry, listCardPasses, multiLocationSearchCountry } from '../../shared/src/utils/jobSearchPasses.js';
import { sanitizeNodesForSave } from '../../shared/src/utils/serializationUtils.js';
import { jobWorkflowNeedsQuitPause, savedWorkflowQuitPausePatch } from '../../shared/src/utils/quitWorkflowPause.js';
import { notePauseRequested, clearPauseRequested, consumePauseRequested, markResumeOnStartPatch, quitResumePatch, wasRunningAtPause, resetResumeOnStartForTests, shouldAutoResumeOnStart } from '../../shared/src/utils/resumeOnStart.js';
import { buildSourceCardElements } from '../../apps/job-search/src/nodes/jobcoordinator/spawnCards.js';
import { admitCoordinatorMembers } from '../../apps/job-search/src/nodes/jobcoordinator/admission.js';
import {
  buildSavingsView, formatMinutes, savingsShouldShow, SAVINGS_HINT_TEXT,
} from '../../apps/job-search/src/nodes/jobcoordinator/savingsView.js';
import {
  COORDINATOR_LANE, describeLaneWait, doneSummaryIsFromEarlierRun, joinOrStart, laneHolderForLog, laneWaitText, siteWaitText, activityStatusText, allSourcesFinishedText,
} from '../../apps/job-search/src/nodes/jobcoordinator/runStatusView.js';
import { createModuleRunQueue } from '../../shared/src/utils/moduleRunQueue.js';
import {
  JOB_SOURCE_DEFAULT_SITE_HOSTS, jobSourceSiteHost, jobSourceSiteKey, jobSourceSiteWait, jobSourceSolveLane,
} from '../../shared/src/utils/jobSourceSite.js';
import { mergeSourceProgress } from '../../shared/src/utils/sourceProgress.js';
import { createJobSearchCoordinatorRegistry } from '../../shared/src/utils/jobSearchCoordinatorRegistry.js';
import { createQuitWorkflowPauseCoordinator } from '../../shared/src/utils/quitWorkflowPause.js';

const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const FP = 'c'.repeat(64);

function fakeApi(overrides = {}) {
  const calls = [];
  const api = {
    calls,
    resolveSearchRoles: async (args) => { calls.push(['resolveSearchRoles', args]); return { success: true, plan: { titles: ['Data Analyst', 'BI Analyst'] }, roleAudit: { ok: 1 } }; },
    resolveJobSearchLocation: async (args) => { calls.push(['resolveJobSearchLocation', args]); return { success: true, canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' }; },
    draftSearchPreferences: async (args) => { calls.push(['draftSearchPreferences', args]); return { success: true, jobPreferences: 'Senior data analyst roles in healthcare.' }; },
    ...overrides,
  };
  return api;
}

const prepArgs = (data, api, extra = {}) => ({
  data, nodeId: 'm1', careerSnapshotId: A, profile: { locations: [] }, careerData: 'career', resumeFingerprint: FP,
  preferredLocation: 'Toronto', manualAiRunId: 'run', api, ...extra,
});

const BOISE = { city: 'Boise', subdivision: 'Idaho', country: 'United States', countryCode: 'US' };
const memberData = (extra = {}) => ({
  type: 'jobhub',
  jobPreferences: 'data roles',
  resumeProfile: { locations: [] },
  careerData: 'career',
  resumeFingerprint: FP,
  careerSnapshotId: A,
  careerImportGeneration: 'g1',
  careerImportCompilation: { version: 1, status: 'approved', generation: 'g1', careerSnapshotId: A, attemptId: 'x', profileFingerprint: FP },
  searchLocation: { kind: 'place', text: 'Toronto, ON' },
  preferredLocation: 'Toronto, ON',
  enabledSourceIds: ['linkedin', 'indeed'],
  collectionLimits: { jobsPerPlatform: 50, pagesPerPlatform: 2 },
  ...extra,
});

export default [
  {
    name: 'run prep: the helpers moved out of JobSearchNode behave as they did there',
    async run() {
      assert.deepEqual(deriveSearchTitles({ titles: ['PM', '', '  ', 7, 'APM'] }), ['PM', 'APM']);
      assert.deepEqual(deriveSearchTitles(null), []);
      assert.equal(hasResolvedRoleLock({ resolvedRolesMeta: {} }), true);
      assert.equal(hasResolvedRoleLock({ resolvedRoles: [] }), false);
      const locked = { jobPreferences: ' brief ', resolvedRolesMeta: { briefFingerprint: 'brief', careerSnapshotId: A } };
      assert.equal(roleLockMatchesPreferences(locked, A), true);
      assert.equal(roleLockMatchesPreferences(locked, B), false);
      assert.equal(roleLockMatchesPreferences({ ...locked, jobPreferences: 'other' }, A), false);
      assert.equal(careerDerivedStateMatches({ careerDerivedSnapshotId: A }, A), true);
      assert.equal(normalizeResumeProfileFingerprint(` ${FP} `), FP);
      assert.equal(normalizeResumeProfileFingerprint('short'), '');
      assert.match(createManualAiRunId('n1'), /^job-search/);
      assert.equal(initialJobSearchLookbackDays({ maxAgeDays: 14 }), initialJobSearchLookbackDays({ initialLookbackDays: 14 }));
      assert.equal(terminalFinalizationError('r', '/c', { ok: true, cleared: true }), null);
      assert.ok(terminalFinalizationError('r', '/c', { ok: true, cleared: false }));
      assert.equal(terminalFinalizationError('r', null, null), null);
      assert.equal(terminalResultDisposition('zero'), 'empty-complete');
    },
  },
  {
    name: 'run prep: JobSearchNode imports the moved helpers back and no longer defines them',
    async run() {
      const source = fs.readFileSync('apps/job-search/src/nodes/JobSearchNode.jsx', 'utf8');
      assert.ok(source.includes("shared/src/utils/jobSearchRunPrep'"));
      for (const name of ['deriveSearchTitles', 'roleLockMatchesPreferences', 'careerDerivedStateMatches', 'hasResolvedRoleLock',
        'initialJobSearchLookbackDays', 'nextJobSearchWindow', 'createManualAiRunId', 'normalizeResumeProfileFingerprint',
        'terminalFinalizationError', 'terminalResultDisposition']) {
        assert.ok(!source.includes(`function ${name}(`), `${name} must live in jobSearchRunPrep.js`);
      }
    },
  },
  {
    name: 'member prep: an unlocked preferences resolve roles under the MEMBER id, then searches the titles with no query-generation call',
    async run() {
      const api = fakeApi();
      const out = await prepareMemberRun(prepArgs(memberData(), api));
      assert.deepEqual(api.calls.map(call => call[0]), ['resolveSearchRoles', 'resolveJobSearchLocation']);
      assert.equal(api.calls[0][1].nodeId, 'm1');
      assert.deepEqual(out.flatQueries, ['Data Analyst', 'BI Analyst']);
      assert.equal(out.canonicalLocation, 'Toronto, ON');
      assert.equal(out.canonicalCountry, 'Canada');
      assert.equal(out.memberPatch.resolvedRolesMeta.briefFingerprint, 'data roles');
      assert.equal(out.memberPatch.resolvedRolesMeta.careerSnapshotId, A);
      assert.deepEqual(out.memberPatch.resolvedRoles, ['Data Analyst', 'BI Analyst']);
      assert.equal(out.memberPatch.queryCareerSnapshotId, A);
      assert.equal(out.reusedQueries, false);
    },
  },
  {
    name: 'member prep: a matching role lock and query cache spend no AI call and reuse the member\'s own queries',
    async run() {
      const plan = { titles: ['Data Analyst'] };
      const key = buildJobCareerQueryCacheKey({ careerSnapshotId: A, resumeFingerprint: FP, jobPreferences: 'data roles', preferredLocation: 'Toronto', titles: ['Data Analyst'] });
      const data = memberData({
        searchBriefPlan: plan, resolvedRolesMeta: { briefFingerprint: 'data roles', careerSnapshotId: A },
        careerDerivedSnapshotId: A, queryCareerSnapshotId: A, queries: { targetRoleQueries: ['Data Analyst'] },
        queryCacheKey: key, canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada',
      });
      const api = fakeApi();
      const out = await prepareMemberRun(prepArgs(data, api));
      assert.equal(api.calls.length, 0);
      assert.equal(out.reusedQueries, true);
      assert.deepEqual(out.flatQueries, ['Data Analyst']);
      assert.equal(out.canonicalLocation, 'Toronto, ON');
      assert.equal(out.freshRoleLockPatch, null);
    },
  },
  {
    name: 'member prep: a plan with no titles fails loudly, and cancellation or a replaced snapshot stops it',
    async run() {
      const api = fakeApi({ resolveSearchRoles: async () => ({ success: true, plan: { titles: [] }, roleAudit: null }) });
      await assert.rejects(prepareMemberRun(prepArgs(memberData(), api)), /No roles were resolved/);
      assert.ok(!api.calls.some(([name]) => name === 'generateJobQueries'), 'there is no exploratory query call');
      const cancelled = await prepareMemberRun(prepArgs(memberData(), fakeApi(), { isCancelled: () => true }));
      assert.deepEqual(cancelled, { cancelled: true });
      const superseded = await prepareMemberRun(prepArgs(memberData(), fakeApi(), { isCurrent: () => false }));
      assert.deepEqual(superseded, { superseded: true });
      await assert.rejects(prepareMemberRun(prepArgs(memberData(), fakeApi({ resolveSearchRoles: async () => ({ success: false, error: 'nope' }) }))), /nope/);
    },
  },
  {
    name: 'member prep: empty Search Preferences are written by the AI, put in the box, and resolved as AI-written',
    async run() {
      const api = fakeApi();
      const out = await prepareMemberRun(prepArgs(memberData({ jobPreferences: '' }), api));
      const names = api.calls.map(([name]) => name);
      assert.ok(names.indexOf('draftSearchPreferences') >= 0 && names.indexOf('draftSearchPreferences') < names.indexOf('resolveSearchRoles'));
      const resolveArgs = api.calls.find(([name]) => name === 'resolveSearchRoles')[1];
      assert.equal(resolveArgs.jobPreferences, 'Senior data analyst roles in healthcare.');
      assert.equal(resolveArgs.preferencesAuthor, 'ai');
      assert.equal(out.memberPatch.jobPreferences, 'Senior data analyst roles in healthcare.');
      assert.deepEqual(
        { text: out.memberPatch.aiSearchPreferences.text, careerSnapshotId: out.memberPatch.aiSearchPreferences.careerSnapshotId },
        { text: 'Senior data analyst roles in healthcare.', careerSnapshotId: A },
      );
      assert.equal(out.memberPatch.resolvedRolesMeta.briefFingerprint, 'Senior data analyst roles in healthcare.');
      assert.equal(searchPreferencesAuthor(out.memberPatch), 'ai');
      assert.deepEqual(out.titles, ['Data Analyst', 'BI Analyst']);

      // Typed preferences never call the writer and resolve as the user's.
      const typed = fakeApi();
      await prepareMemberRun(prepArgs(memberData(), typed));
      assert.ok(!typed.calls.some(([name]) => name === 'draftSearchPreferences'));
      assert.equal(typed.calls.find(([name]) => name === 'resolveSearchRoles')[1].preferencesAuthor, 'user');

      await assert.rejects(prepareMemberRun(prepArgs(memberData({ jobPreferences: '' }), fakeApi({ draftSearchPreferences: undefined }))), /Restart the app/);
      await assert.rejects(prepareMemberRun(prepArgs(memberData({ jobPreferences: '' }), fakeApi({ draftSearchPreferences: async () => ({ success: false, error: 'draft failed' }) }))), /draft failed/);
    },
  },
  {
    name: 'AI-written Search Preferences: an edit makes them the user\'s; untouched text is rewritten for new career data',
    async run() {
      const ai = { jobPreferences: 'Data roles.', aiSearchPreferences: { text: 'Data roles.', careerSnapshotId: A } };
      assert.equal(searchPreferencesAuthor(ai), 'ai');
      assert.equal(searchPreferencesAuthor({ ...ai, jobPreferences: '  Data roles.  ' }), 'ai', 'surrounding whitespace is not an edit');
      assert.equal(searchPreferencesAuthor({ ...ai, jobPreferences: 'Data roles. Remote.' }), 'user');
      assert.equal(searchPreferencesAuthor({ jobPreferences: 'Data roles.' }), 'user');
      assert.equal(searchPreferencesAuthor({ ...ai, jobPreferences: '' }), 'user');
      assert.equal(needsAiSearchPreferences({ jobPreferences: '' }, A), true);
      assert.equal(needsAiSearchPreferences(ai, A), false);
      assert.equal(needsAiSearchPreferences(ai, B), true, 'untouched AI text from older career data is rewritten');
      assert.equal(needsAiSearchPreferences({ ...ai, jobPreferences: 'Data roles. Remote.' }, B), false, 'edited text is never replaced');

      const api = fakeApi();
      const out = await prepareMemberRun(prepArgs(memberData({ ...ai, careerSnapshotId: B }), api, { careerSnapshotId: B }));
      assert.ok(api.calls.some(([name]) => name === 'draftSearchPreferences'));
      assert.equal(out.memberPatch.aiSearchPreferences.careerSnapshotId, B);
    },
  },
  {
    name: 'member snapshot: carries the contract fields and the member\'s own windows',
    async run() {
      const prep = { jobPreferences: 'data roles', plan: { titles: ['X'] }, flatQueries: ['X'], canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' };
      const { snapshot, local } = buildMemberSnapshot({ memberId: 'm1', data: memberData(), careerSnapshotId: A, prep, now: new Date('2026-11-26T12:00:00Z') });
      for (const key of ['memberId', 'careerSnapshotId', 'jobPreferences', 'jobPreferencePlan', 'jobPreferencesInterpretation', 'queries',
        'canonicalLocation', 'countryScope', 'rawLocation', 'collectionLimits', 'enabledSourceIds', 'searchWindow', 'sourceSearchWindows',
        'lastCompletedRunAt', 'profileFingerprint']) assert.ok(key in snapshot, key);
      assert.equal(snapshot.careerSnapshotId, A);
      assert.equal(snapshot.profileFingerprint, FP);
      assert.deepEqual(snapshot.queries, ['X']);
      assert.ok(snapshot.enabledSourceIds.includes('linkedin'));
      assert.ok(Number.isFinite(snapshot.searchWindow.startTimestamp));
      assert.equal(snapshot.lastCompletedRunAt, null, 'a never-run member has no anchor');
      assert.equal(local.memberId, 'm1');
      assert.equal(typeof local.locationKey, 'string');
      assert.equal(memberLabel({ resolvedRoles: ['PM'], preferredLocation: 'Denver' }), 'PM · Denver');
      assert.equal(memberLabel({}), 'Job Search');
    },
  },
  {
    name: 'coordinator payload: run-level values, the merged pairs and the union window follow the contract',
    async run() {
      const mk = (memberId, snap, extra) => ({
        memberId, careerSnapshotId: snap, jobPreferences: 'b', jobPreferencePlan: null, queries: ['Data Analyst'], canonicalLocation: 'Toronto',
        countryScope: 'Canada', collectionLimits: { jobsPerPlatform: 10, pagesPerPlatform: 2 }, enabledSourceIds: ['linkedin'],
        searchWindow: { startTimestamp: 2000 }, sourceSearchWindows: { linkedin: { startTimestamp: 2000 } }, lastCompletedRunAt: 5000, profileFingerprint: FP, ...extra,
      });
      const snapshots = [
        mk('m1', A, {}),
        mk('m2', A, { queries: ['data analyst', 'BI'], collectionLimits: { jobsPerPlatform: 5, pagesPerPlatform: 4 }, enabledSourceIds: ['indeed'], searchWindow: { startTimestamp: 1000 }, sourceSearchWindows: { indeed: { startTimestamp: 1000 }, linkedin: { startTimestamp: 1500 } }, lastCompletedRunAt: 4000 }),
      ];
      const identity = await coordinatorRunIdentity(snapshots, async text => sha(text));
      assert.equal(identity.careerSnapshotId, sha(A), 'two members on one snapshot share one id');
      const payload = buildCoordinatorSearchPayload({
        coordinatorId: 'c1', canvasFilePath: '/c.json', manualAiRunId: 'r', identity, operationAuthority: { operationId: 'o' }, snapshots,
      });
      assert.deepEqual(payload.queries, ['Data Analyst', 'BI']);
      assert.deepEqual(payload.queryMembers, [['m1', 'm2'], ['m2']]);
      assert.deepEqual(payload.queryLocations, ['Toronto', 'Toronto']);
      assert.equal(payload.nodeId, 'c1');
      assert.equal(payload.careerSnapshotId, sha(A));
      assert.deepEqual(payload.collectionLimits, { jobsPerPlatform: 15, pagesPerPlatform: 4 });
      assert.deepEqual(payload.enabledSourceIds, ['linkedin', 'indeed']);
      assert.equal(payload.preferredLocation, '');
      assert.equal(payload.countryScope, '');
      assert.equal(payload.jobPreferences, '');
      assert.equal(payload.jobPreferencePlan, null);
      assert.equal(payload.lastCompletedRunAt, 4000);
      assert.equal(payload.searchWindow.startTimestamp, 1000);
      assert.deepEqual(payload.sourceSearchWindows, { linkedin: { startTimestamp: 1500 }, indeed: { startTimestamp: 1000 } });
      assert.equal(payload.members.length, 2);
      assert.deepEqual(unionSourceWindows([]), { searchWindow: null, sourceSearchWindows: {} });
      assert.deepEqual(mergeCoordinatorQueries(snapshots).queries, payload.queries);
    },
  },
  {
    name: 'coverage: a member\'s slice keeps only its platforms and queries, and its dates only ever move forward',
    async run() {
      const snapshot = { memberId: 'm1', careerSnapshotId: A, queries: ['Data Analyst'], enabledSourceIds: ['linkedin'], searchWindow: { startTimestamp: 1000 } };
      const local = { memberId: 'm1', locationKey: 'Toronto', readContextKey: 'ctx' };
      const pending = {
        runId: 'r1', careerSnapshotId: 'z', collectionStartedAt: 1000, collectionCompletedAt: 3000,
        completedSourceIds: ['linkedin', 'indeed'],
        sourceQueryProgress: { indeed: { finishedQueries: ['x'] }, linkedin: { finishedQueries: ['data  analyst', 'other'] } },
        walkCompleteSourceIds: ['indeed'], readKeysBySource: { indeed: ['k'], linkedin: ['j'] },
      };
      const slice = memberPendingCoverage(pending, snapshot, local);
      assert.deepEqual(slice.completedSourceIds, ['linkedin']);
      assert.deepEqual(Object.keys(slice.sourceQueryProgress), ['linkedin']);
      assert.deepEqual(slice.sourceQueryProgress.linkedin.finishedQueries, ['data  analyst']);
      assert.equal(slice.locationKey, 'Toronto');
      assert.equal(slice.careerSnapshotId, A);
      assert.deepEqual(slice.participatingSourceIds, ['linkedin']);
      const completion = { collectionStartedAt: 1000, collectionCompletedAt: 3000 };
      const full = buildMemberCoveragePatch({ memberData: { lastCompletedRunAt: 9000 }, memberId: 'm1', snapshot, local, pending, completion, fullCollection: true });
      assert.equal(full.lastCompletedRunAt, 9000, 'an older run never moves a newer anchor back');
      assert.equal(full.sourceCoverage.linkedin.completedAt, 9000, 'a platform bookmark is monotonic too');
      const fresh = buildMemberCoveragePatch({ memberData: {}, memberId: 'm1', snapshot, local, pending, completion, fullCollection: true });
      assert.equal(fresh.lastCompletedRunAt, 3000);
      assert.equal(fresh.searchWindow.startTimestamp, 1000);
      const partial = buildMemberCoveragePatch({ memberData: {}, memberId: 'm1', snapshot, local, pending, completion, fullCollection: false });
      assert.ok(partial.sourceCoverage.linkedin, 'a partial run still advances the platforms that finished');
      assert.equal('lastCompletedRunAt' in partial, false, 'but never the date anchors');
    },
  },
  {
    name: 'coverage: the commit fans out per member and skips one whose career snapshot was replaced',
    async run() {
      const snapshots = [
        { memberId: 'm1', careerSnapshotId: A, queries: ['q'], enabledSourceIds: ['linkedin'] },
        { memberId: 'm2', careerSnapshotId: B, queries: ['q'], enabledSourceIds: ['linkedin'] },
      ];
      const nodes = { m1: { data: { careerSnapshotId: A } }, m2: { data: { careerSnapshotId: 'f'.repeat(64) } } };
      const written = {};
      const committed = commitMemberCoverage({
        snapshots, locals: [], completion: { collectionStartedAt: 1, collectionCompletedAt: 2 }, fullCollection: true,
        pending: { runId: 'r', collectionStartedAt: 1, collectionCompletedAt: 2, completedSourceIds: ['linkedin'] },
        applyPatch: (memberId, fn) => { const patch = fn(nodes[memberId]); if (patch) written[memberId] = patch; },
      });
      assert.deepEqual(committed, ['m1']);
      assert.deepEqual(Object.keys(written), ['m1']);
      assert.equal(written.m1.lastCompletedRunAt, 2);
    },
  },
  {
    name: 'coverage: staged collection is full or partial exactly as a solo run stages it',
    async run() {
      const result = { collectionStartedAt: 10, collectionCompletedAt: 20, completedSourceIds: ['linkedin'], sourceQueryProgress: {} };
      const full = buildStagedCollectionPatch(result, { runId: 'r', careerSnapshotId: A, participatingSourceIds: ['linkedin'] });
      assert.equal(full.pendingCollectionCompletion.collectionCompletedAt, 20);
      assert.equal(full.partialCollectionRunId, null);
      assert.equal(full.jobRunId, 'r');
      const partial = buildStagedCollectionPatch({ ...result, hasUnfinishedSources: true }, { runId: 'r', careerSnapshotId: A });
      assert.equal(partial.pendingCollectionCompletion, null);
      assert.equal(partial.partialCollectionRunId, 'r');
      assert.ok(partial.pendingSourceCoverage);
      assert.deepEqual(countJobsBySource([{ source: 'a' }, { source: 'a' }, { source: 'b' }, {}]), { a: 2, b: 1 });
    },
  },
  {
    name: 'source cards: spawned around the Coordinator with data.hubId set and an edge from it',
    async run() {
      const items = [{ source: { id: 'linkedin', name: 'LinkedIn', letter: 'L', color: '#00f', domain: 'linkedin.com' } }, { source: { id: 'indeed', name: 'Indeed', letter: 'I', color: '#00f', domain: 'indeed.com' } }];
      const { nodes, edges, total } = buildSourceCardElements({ hubId: 'c1', hubPosition: { x: 100, y: 100 }, items, edgeColor: 'x', stamp: 7 });
      assert.equal(total, 2);
      assert.deepEqual(nodes.map(node => node.id), ['js-c1-linkedin-7', 'js-c1-indeed-7']);
      assert.ok(nodes.every(node => node.type === 'jobsourcecard' && node.data.hubId === 'c1'));
      assert.ok(edges.every(edge => edge.source === 'c1' && nodes.some(node => node.id === edge.target)));
      const bigger = buildSourceCardElements({ hubId: 'c1', hubPosition: { x: 0, y: 0 }, hubSize: { width: 900, height: 600 }, items, edgeColor: 'x' });
      const dist = node => Math.hypot(node.position.x - 450, node.position.y - 300);
      assert.ok(dist(bigger.nodes[0]) > 400, 'a larger hub pushes the ring out');
    },
  },
  {
    name: 'source cards: cards added after partial removal never overlap existing cards, the hub or each other',
    async run() {
      const mk = id => ({ source: { id, name: id, letter: id[0], color: '#00f', domain: `${id}.com` } });
      const hubPosition = { x: 0, y: 0 };
      const hub = { x: 0, y: 0, width: 330, height: 200 };
      const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      const first = buildSourceCardElements({ hubId: 'c1', hubPosition, items: ['a', 'b', 'c', 'd', 'e'].map(mk), edgeColor: 'x', stamp: 1 });
      // b and d were removed; a, c, e keep their original positions.
      const kept = [0, 2, 4].map(i => ({ x: first.nodes[i].position.x, y: first.nodes[i].position.y, width: 140, height: 150 }));
      const added = buildSourceCardElements({
        hubId: 'c1', hubPosition, existingCount: 3, existingRects: kept, items: ['f', 'g'].map(mk), edgeColor: 'x', stamp: 2,
      });
      const newRects = added.nodes.map(node => ({ x: node.position.x, y: node.position.y, width: 140, height: 150 }));
      const all = [hub, ...kept, ...newRects];
      for (let i = 0; i < all.length; i += 1) {
        for (let j = i + 1; j < all.length; j += 1) assert.equal(hit(all[i], all[j]), false, `rects ${i} and ${j} overlap`);
      }
    },
  },
  {
    name: 'source cards: a tall existing card is not covered by new cards',
    async run() {
      const mk = id => ({ source: { id, name: id, letter: id[0], color: '#00f', domain: `${id}.com` } });
      const hubPosition = { x: 0, y: 0 };
      const hub = { x: 0, y: 0, width: 330, height: 200 };
      const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      // A 340 px warning card sitting at the top slot, where the first new card would go.
      const tall = { x: 95, y: -360, width: 140, height: 340 };
      const added = buildSourceCardElements({
        hubId: 'c1', hubPosition, existingCount: 1, existingRects: [tall], items: ['a', 'b', 'c'].map(mk), edgeColor: 'x', stamp: 3,
      });
      const newRects = added.nodes.map(node => ({ x: node.position.x, y: node.position.y, width: 140, height: 150 }));
      const all = [hub, tall, ...newRects];
      for (let i = 0; i < all.length; i += 1) {
        for (let j = i + 1; j < all.length; j += 1) assert.equal(hit(all[i], all[j]), false, `rects ${i} and ${j} overlap`);
      }
    },
  },
  {
    name: 'admission: a member a solo run would refuse refuses the whole run and is named',
    async run() {
      const good = memberData();
      const nodes = {
        m1: { data: good },
        m2: { data: { ...good, resolvedRoles: ['Nurse'], preferredLocation: 'Boise', careerImportCompilation: null, careerSnapshotId: null } },
      };
      const getNode = id => nodes[id];
      const ok = admitCoordinatorMembers(['m1'], getNode);
      assert.equal(ok.ok, true, JSON.stringify(ok));
      assert.equal(ok.members[0].careerSnapshotId, A);
      const refused = admitCoordinatorMembers(['m1', 'm2'], getNode);
      assert.equal(refused.ok, false);
      assert.equal(refused.memberId, 'm2');
      assert.match(refused.error, /^Nurse · Boise: /);
      assert.equal(admitCoordinatorMembers([], getNode).ok, false);
      assert.equal(admitCoordinatorMembers(['gone'], getNode).ok, false);
    },
  },
  {
    name: 'job search card: no scrape controls; it says which Coordinator runs it, or warns that none does, and never adds one',
    async run() {
      const source = fs.readFileSync('apps/job-search/src/nodes/JobSearchNode.jsx', 'utf8');
      assert.ok(source.includes('getMemberCoordinatorId(id, state.nodes, state.edges)'));
      const slot = fs.readFileSync('apps/job-search/src/nodes/jobsearch/JobSearchCoordinatorSlot.jsx', 'utf8');
      assert.ok(slot.includes('`Runs through ${coordinatorLabel}`'));
      assert.ok(slot.includes('This Job Search needs a Job Search Coordinator to scrape. Add one from the Jobs palette and connect it.'));
      assert.equal(/<button|onClick/.test(slot), false, 'the slot has no button');
      // Both idle states say how to search: the empty (career files ready) state and the done (results shown) state.
      assert.ok(source.includes('<JobSearchCoordinatorSlot coordinatorLabel={attachedCoordinatorLabel} />'));
      assert.ok(source.includes('coordinatorLabel={attachedCoordinatorLabel}\n              onClearCareerFiles={handleClearCareerData}'));
      const done = fs.readFileSync('apps/job-search/src/nodes/jobsearch/JobSearchDoneState.jsx', 'utf8');
      assert.ok(done.includes('{!careerCleared && <JobSearchCoordinatorSlot coordinatorLabel={coordinatorLabel} />}'));
      assert.equal(done.includes('onSearchAgain'), false);
      // The warning replaces the Run Search slot: no button, no disabled button, and no add action.
      for (const gone of ['>Run Search<', 'Search Again', 'onSearchAgain', 'const runPipeline', 'const handleRerun', 'const handleResumeRun',
        'const handleSolveAllBlockedSources', 'const startProcessing', 'triggerUSAJobsBackgroundSearch', 'electronAPI.searchJobs']) {
        assert.equal(source.includes(gone), false, `${gone} must be gone from the Job Search card`);
      }
      for (const mutation of ['createJobCoordinatorNode', "NODE_FACTORIES.jobcoordinator", "type: 'jobcoordinator'", 'addNodes(', 'addEdges(']) {
        assert.equal(source.includes(mutation), false, `the card must not insert a Coordinator (${mutation})`);
      }
    },
  },
  {
    name: 'coordinator node: publishes membership, holds no lane lease in Solve all, and claims authority for the snapshot SET',
    async run() {
      const read = file => fs.readFileSync(`apps/job-search/src/nodes/jobcoordinator/${file}`, 'utf8');
      assert.ok(read('useCoordinatorMembership.js').includes('{ coordinatorId: id, members: null }'));
      assert.ok(!read('useCoordinatorSolveAll.js').includes('acquireModuleRun'), 'the Solve-all driver must own no lease');
      assert.ok(read('useCoordinatorRun.js').includes("kind: 'jobsearch', lane: 'job-search'"));
      assert.ok(read('useCoordinatorOperation.js').includes('careerSnapshotId: normalizedJobCareerSnapshotId(snapshotSetId)'));
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.equal(node.includes('isJobCoordinatorEnabled'), false, 'the gate is removed');
      assert.ok(node.split('\n').length < 900);
    },
  },
  {
    name: 'recovery: only the Coordinator\'s own unfinished run is offered, with the frozen members',
    async run() {
      assert.equal(isOwnIncompleteOffer({ found: true, incomplete: true, nodeId: 'c1', runId: 'r1' }, 'c1'), true);
      assert.equal(isOwnIncompleteOffer({ found: true, incomplete: true, nodeId: 'other', runId: 'r1' }, 'c1'), false);
      assert.equal(isOwnIncompleteOffer({ found: true, incomplete: false, nodeId: 'c1', runId: 'r1' }, 'c1'), false);
      assert.equal(isOwnIncompleteOffer({ found: false }, 'c1'), false);
      assert.deepEqual(frozenResumeMembers({ members: [{ memberId: 'a' }] }, { memberSnapshots: [{ memberId: 'z' }] }), [{ memberId: 'a' }]);
      assert.deepEqual(frozenResumeMembers({}, { memberSnapshots: [{ memberId: 'z' }] }), [{ memberId: 'z' }]);
      assert.deepEqual(frozenResumeMembers({}, {}), []);
    },
  },
  {
    name: 'recovery: a member whose Search Preferences changed since the run began is reported, and the note text is the design\'s',
    async run() {
      const snapshots = [{ memberId: 'm1', jobPreferences: 'data roles' }, { memberId: 'm2', jobPreferences: 'nurse' }, { memberId: 'm3', jobPreferences: '' }];
      const live = { m1: { jobPreferences: ' data roles ' }, m2: { jobPreferences: 'nurse, night shift' }, m3: { jobPreferences: undefined } };
      assert.deepEqual(changedPreferencesMemberIds(snapshots, id => live[id]), ['m2']);
      assert.deepEqual(changedPreferencesMemberIds([{ memberId: 'gone', jobPreferences: 'x' }], () => undefined), ['gone']);
      assert.equal(COORDINATOR_PREFERENCES_CHANGED_NOTE, 'Resumed with the Search Preferences from when this run started.');
    },
  },
  {
    name: 'recovery: the resume payload carries the frozen members, the manifest token and the explicit finish choice',
    async run() {
      const mk = (memberId, query) => buildMemberSnapshot({
        memberId, careerSnapshotId: A, data: memberData(),
        prep: { jobPreferences: 'data roles', plan: null, flatQueries: [query], canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' },
      }).snapshot;
      const snapshots = [mk('m1', 'analyst'), mk('m2', 'engineer')];
      const offer = { runId: 'r1', searchWindow: { startTimestamp: 5 } };
      const { identity, payload } = await buildResumePayload({
        coordinatorId: 'c1', canvasFilePath: '/x.canvas', manualAiRunId: 'ai', offer, snapshots, operationAuthority: { a: 1 }, finishWithSavedListings: true,
      });
      assert.equal(payload.resume, true);
      assert.equal(payload.resumeRunId, 'r1');
      assert.equal(payload.finishWithStaged, true);
      assert.equal(payload.runOrigin, 'crash-resume');
      assert.equal(payload.members, snapshots);
      assert.equal(payload.careerSnapshotId, identity.careerSnapshotId);
      assert.deepEqual(payload.searchWindow, { startTimestamp: 5 });
      assert.equal((await buildResumePayload({ coordinatorId: 'c1', canvasFilePath: '/x', manualAiRunId: 'ai', offer, snapshots })).payload.finishWithStaged, false);
    },
  },
  {
    name: 'quit: a Coordinator holding a run pauses, an idle one acknowledges, and the quit planner knows its type',
    async run() {
      assert.equal(coordinatorQuitDisposition({ active: true, hubState: 'empty' }), 'pause');
      assert.equal(coordinatorQuitDisposition({ active: false, hubState: 'searching' }), 'pause');
      assert.equal(coordinatorQuitDisposition({ active: false, hubState: 'sources-ready' }), 'pause');
      assert.equal(coordinatorQuitDisposition({ active: false, hubState: 'done' }), 'idle');
      assert.equal(coordinatorQuitDisposition({ active: false, hubState: 'empty', forceSavedRecovery: true }), 'pause');
      assert.equal(jobWorkflowNeedsQuitPause({ type: 'jobcoordinator', data: { hubState: 'searching' } }), true);
      assert.equal(jobWorkflowNeedsQuitPause({ type: 'jobcoordinator', data: { hubState: 'sources-ready' } }), true);
      assert.equal(jobWorkflowNeedsQuitPause({ type: 'jobcoordinator', data: { hubState: 'empty' } }), false);
      const patch = savedWorkflowQuitPausePatch({ id: 'c1', type: 'jobcoordinator', data: { hubState: 'searching', lastRunSummary: { runId: 'old' } } }, { paused: true });
      assert.equal(patch.hubState, 'done');
      assert.equal(savedWorkflowQuitPausePatch({ id: 'c1', type: 'jobcoordinator', data: { hubState: 'searching' } }, {}).hubState, 'empty');
      assert.equal(savedWorkflowQuitPausePatch({ id: 'h', type: 'jobhub', data: { hubState: 'searching', lastRunSummary: {} } }, {}).hubState, 'empty', 'a Job Search card is unchanged');
      const quit = fs.readFileSync('shared/src/utils/quitWorkflowPause.js', 'utf8');
      assert.ok(quit.includes("['jobhub', 'jobcoordinator', 'jobboard']"));
    },
  },
  {
    name: 'resume on start: marked in this process never auto resumes, a previous process marker does; quit patch and stop() mark correctly',
    async run() {
      resetResumeOnStartForTests();
      // A marker persisted by an earlier process resumes; one set in this process does not.
      assert.equal(shouldAutoResumeOnStart('c-old', { resumeOnStart: true }), true);
      assert.equal(shouldAutoResumeOnStart('c-old', { resumeOnStart: false }), false);
      assert.equal(shouldAutoResumeOnStart('c-old', {}), false);
      assert.deepEqual(markResumeOnStartPatch('c-new'), { resumeOnStart: true });
      assert.equal(shouldAutoResumeOnStart('c-new', { resumeOnStart: true }), false, 'same-process pause never auto resumes');
      assert.equal(shouldAutoResumeOnStart('c-old', { resumeOnStart: true }), true, 'other cards are unaffected');
      resetResumeOnStartForTests();
      assert.equal(shouldAutoResumeOnStart('c-new', { resumeOnStart: true }), true);
      // The hidden-node quit fallback marks search-run owners only.
      const coordinatorPatch = savedWorkflowQuitPausePatch({ id: 'qc', type: 'jobcoordinator', data: { hubState: 'searching' } }, { paused: true });
      assert.equal(coordinatorPatch.resumeOnStart, true);
      assert.equal(savedWorkflowQuitPausePatch({ id: 'qh', type: 'jobhub', data: { hubState: 'searching' } }, { paused: true }).resumeOnStart, true);
      // A quit after a person's Stop interrupted nothing: no resumeOnStart key at all.
      const stoppedData = { hubState: 'done', resumeOnStart: false, manualAiResume: { runId: 'r', pausedByUser: true } };
      for (const type of ['jobhub', 'jobcoordinator']) {
        assert.equal('resumeOnStart' in savedWorkflowQuitPausePatch({ id: 'qs', type, data: stoppedData }, { paused: true }), false, `stopped ${type}`);
      }
      assert.deepEqual(quitResumePatch('qx', false), {});
      assert.deepEqual(quitResumePatch('qx', true), { resumeOnStart: true });
      assert.equal(wasRunningAtPause('done', 'searching'), true);
      assert.equal(wasRunningAtPause('done', undefined), false);
      assert.equal('resumeOnStart' in savedWorkflowQuitPausePatch({ id: 'qb', type: 'jobboard', data: { boardScanResume: { boardRunId: 'b' } } }, { paused: true }), false);
      assert.equal(shouldAutoResumeOnStart('qc', { resumeOnStart: true }), false, 'the quit fallback records the node in this process');
      resetResumeOnStartForTests();
      // A member's Pause & save note is consumed once and cleared by a person's cancel.
      assert.equal(consumePauseRequested('pm'), false, 'no note yet');
      notePauseRequested('pm');
      assert.equal(consumePauseRequested('pm'), true);
      assert.equal(consumePauseRequested('pm'), false, 'consumed only once');
      notePauseRequested('pm');
      clearPauseRequested('pm');
      assert.equal(consumePauseRequested('pm'), false, 'clear removes the note');
      notePauseRequested('pm2');
      resetResumeOnStartForTests();
      assert.equal(consumePauseRequested('pm2'), false, 'reset clears notes');
      const prepSrc = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      assert.ok(prepSrc.includes('if (!cancelled() && consumePauseRequested(cardId)) write(markResumeOnStartPatch(id));'), 'prepareMembers marks on a consumed pause request');
      // stop(): only an app-quit marks; every other cause clears.
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      const stopFn = run.slice(run.indexOf('const stop = useCallback('), run.indexOf('const pauseForQuit = useCallback('));
      assert.ok(stopFn.includes("const resumeMark = cause === 'app-quit' ? quitResumePatch(id, wasRunningAtPause(live.hubState, hubStateRef.current)) : { resumeOnStart: false };"));
      assert.equal(stopFn.split('...resumeMark').length - 1, 2, 'both acknowledged-stop writes carry the mark or the clear');
      assert.ok(stopFn.includes("...(cause === 'app-quit' ? {} : { resumeOnStart: false })"), 'a Stop while queued clears');
    },
  },
  {
    name: 'coordinator node: resume surface, quit registration, paused-run guard, member Stop, early-skip coverage',
    async run() {
      const read = file => fs.readFileSync(`apps/job-search/src/nodes/jobcoordinator/${file}`, 'utf8');
      const run = read('useCoordinatorRun.js');
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      // Resume: peek on mount and after Stop, frozen members, exact manifest token.
      assert.ok(run.includes('window.electronAPI.peekJobRun({ canvasFilePath, nodeId: id })'));
      assert.ok(run.includes("operation.claim('crash-resume'"));
      assert.ok(run.includes('frozenResumeMembers(offer, turn)'));
      assert.ok(node.includes('<ResumePanel'));
      // Stop scrape ends a saved search so the next Run starts fresh: with its streamed listings, or by removing an empty run.
      assert.ok(read('CoordinatorPanels.jsx').includes('<Square size={10} />Stop scrape'));
      assert.ok(!read('CoordinatorPanels.jsx').includes('Finish with saved listings'));
      assert.ok(node.includes('void resumeRun({ finishWithSavedListings: true, onVerified: resumeSourceProgress });'));
      assert.ok(node.includes('void discardEmptySavedRun();'));
      assert.ok(run.includes("detail: { hubId: id, clearPersistedProgress: true, onlyInFlight: true },"));
      assert.ok(run.includes("if (finishReason === 'user-finished-partial' && !cancelled()) resetInFlightSourceCards();"));
      const stopFn = run.slice(run.indexOf('const stop = useCallback('), run.indexOf('const pauseForQuit = useCallback('));
      assert.ok(stopFn.includes('resetInFlightSourceCards();'), 'Stop clears platforms left on Searching');
      const card = fs.readFileSync('apps/job-search/src/nodes/JobSourceCardNode.jsx', 'utf8');
      assert.ok(card.includes("if (event.detail?.onlyInFlight === true && !['searching', 'pending', 'queued'].includes(progressRef.current?.status)) return;"));
      assert.ok(node.includes('data.briefsFrozenNote'));
      // The paused run's Try again finishes it; Run cannot wipe it.
      assert.ok(node.includes("coordinatorRun.finishRun({ reason: 'all-blocks-resolved' })"));
      assert.ok(run.includes("live.hubState === 'sources-ready' || hubStateRef.current === 'sources-ready'"));
      // Quit registration under the same registry a Job Search card uses.
      assert.ok(node.includes('jobSearchCoordinator.registerSearchModule(id, options => pauseForQuit(options))'));
      assert.ok(run.includes("stop({ cause: 'app-quit' })"));
      // Stop reaches the members' own tasks.
      assert.ok(run.includes('window.electronAPI.cancelNodeTaskAndWait(memberId, cause,'));
      // A skip made during the search reaches the staged coverage.
      assert.ok(run.includes('skippedEarly.reduce(applySourceSkipToPendingCoverage'));
    },
  },
  {
    name: 'savings view: lines, negatives, totals, zero platforms, overlap, hint, gating',
    async run() {
      assert.equal(formatMinutes(20), 'under 1 min');
      assert.equal(formatMinutes(-4200), '70 min');
      const view = buildSavingsView({
        version: 1, complete: true,
        platforms: {
          glassdoor: { resultsPagesActual: 10, resultsPagesSolo: 20, detailActual: 60, detailSolo: 190, extraDetail: 5, secondsPerPage: 30, secondsPerDetail: 30 },
          indeed: { resultsPagesActual: 10, resultsPagesSolo: 10, detailActual: 90, detailSolo: 50, extraDetail: 0, secondsPerPage: 5, secondsPerDetail: 30 },
          dice: { resultsPagesActual: 0, resultsPagesSolo: 0, detailActual: 0, detailSolo: 0, extraDetail: 0, secondsPerPage: 1, secondsPerDetail: 1 },
          mystery: { resultsPagesActual: 1, resultsPagesSolo: 2, detailActual: 0, detailSolo: 0, extraDetail: 0, secondsPerPage: 10, secondsPerDetail: 10 },
        },
        extraAiLines: 12, extraCoverage: { m1: 3, m2: 0 },
        overlap: { passedListings: 40, multiMember: 10, share: 0.25 }, hint: true, caveats: ['Estimate only.'],
      }, { m1: 'Analyst · Toronto' });
      assert.deepEqual(view.platformLines, [
        'Glassdoor: 140 panels saved ≈ 70 min',
        'Indeed: 40 extra pages ≈ 20 min',
        'mystery: 1 page saved ≈ under 1 min',
      ]);
      assert.equal(view.totalLine, 'Total: ≈ 50 min saved');
      assert.deepEqual(view.extraDetailLines, ['Glassdoor: 5 extra detail panels ≈ 3 min']);
      assert.equal(view.extraAiLine, 'Up to 12 extra title checks');
      assert.deepEqual(view.extraCoverageLines, ["Analyst · Toronto: 3 extra matches from the other searches' queries"]);
      assert.equal(view.overlapLine, '25% of matched listings matched two or more searches');
      assert.equal(view.hint, SAVINGS_HINT_TEXT);
      assert.deepEqual(view.caveats, ['Estimate only.']);
      const net = buildSavingsView({ platforms: { indeed: { resultsPagesActual: 0, resultsPagesSolo: 0, detailActual: 10, detailSolo: 0, secondsPerDetail: 60 } } });
      assert.equal(net.totalLine, 'Total: ≈ 10 min extra');
      assert.equal(net.hint, null);
      const empty = buildSavingsView({ platforms: { dice: {} }, overlap: { passedListings: 0 } });
      assert.equal(empty.totalLine, null);
      assert.equal(empty.overlapLine, null);
      assert.equal(buildSavingsView(null), null);
      const base = { hubState: 'done', savings: { complete: true, runId: 'r1' }, runId: 'r1' };
      assert.equal(savingsShouldShow(base), true);
      assert.equal(savingsShouldShow({ ...base, hubState: 'searching' }), false);
      assert.equal(savingsShouldShow({ ...base, runId: 'r2' }), false);
      assert.equal(savingsShouldShow({ ...base, savings: { complete: false, runId: 'r1' } }), false);
      assert.equal(savingsShouldShow({ ...base, savings: null }), false);
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      assert.ok(run.includes('lastRunSavings: { ...savings, runId }'));
      assert.ok(run.includes('lastRunSavings: null'));
    },
  },
  {
    name: 'coordinator: finish clears the resume offer, placeholder names its owner, save keeps a finished run as done',
    async run() {
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      const finish = run.slice(run.indexOf('const finishRun = useCallback'), run.indexOf('finishRunRef.current = finishRun'));
      assert.ok(/if \(receiptRecorded\) setResumeOffer\(null\);\s+write\(\{\s+hubState: 'done'/.test(finish), 'a finished run drops its stale resume offer');
      const other = fs.readFileSync('shared/src/nodes/OtherAppNode.jsx', 'utf8');
      assert.ok(other.includes("jobcoordinator: 'Job Search'"));
      const save = data => sanitizeNodesForSave([{ id: 'c', type: 'jobcoordinator', position: { x: 0, y: 0 }, data }])[0].data.hubState;
      assert.equal(save({ hubState: 'searching', scoredJobs: [], lastRunSummary: { runId: 'old' } }), 'done');
      assert.equal(save({ hubState: 'searching', scoredJobs: [] }), 'empty');
    },
  },
  {
    name: 'carry-over: a one-member Coordinator sends exactly the owed keys, read keys and finished queries a solo run computes',
    async run() {
      const ctx = sourceReadContextKey('data roles');
      const base = memberData({ enabledSourceIds: ['linkedin', 'indeed'] });
      // A run that was blocked part-way: linkedin finished one query and read two listings, indeed was skipped with one listing unread.
      const runPending = {
        runId: 'r1', collectionStartedAt: Date.parse('2026-11-20T00:00:00Z'), collectionCompletedAt: Date.parse('2026-11-20T01:00:00Z'),
        completedSourceIds: ['indeed'], skippedSourceIds: ['indeed', 'other'], walkCompleteSourceIds: ['indeed'],
        sourceQueryProgress: {
          linkedin: { finishedQueries: ['Data Analyst'], unreadListings: [] },
          indeed: { finishedQueries: ['Data Analyst'], unreadListings: [{ key: 'o1', title: 't', company: 'c', url: 'u' }] },
        },
        readKeysBySource: { linkedin: ['k1', 'k2'] },
      };
      const snapshot0 = { memberId: 'm1', careerSnapshotId: A, queries: ['Data Analyst'], enabledSourceIds: ['linkedin', 'indeed'] };
      const local0 = { memberId: 'm1', locationKey: 'Toronto, Ontario, Canada', readContextKey: ctx };
      const slice = memberPendingCoverage(runPending, snapshot0, local0);
      assert.deepEqual(slice.skippedSourceIds, ['indeed'], 'a Skip is carried, for the member\'s own platforms only');
      const soloPatch = buildSourceCoverageCommitPatch(base, { ...slice, knownSourceIds: ['linkedin', 'indeed'] }, 'm1');
      const data = { ...base, ...soloPatch };
      const prep = { jobPreferences: 'data roles', plan: null, flatQueries: ['Data Analyst'], canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' };
      const { snapshot, local, carry } = buildMemberSnapshot({ memberId: 'm1', data, careerSnapshotId: A, prep, now: new Date('2026-11-26T12:00:00Z') });
      const payload = buildCoordinatorSearchPayload({
        coordinatorId: 'c1', canvasFilePath: '/c.json', manualAiRunId: 'r', identity: { careerSnapshotId: A, profileFingerprint: FP },
        operationAuthority: {}, snapshots: [snapshot], carryOvers: [carry],
      });
      const loc = snapshot.rawLocation;
      assert.equal(loc, local.locationKey);
      const soloOwed = sourceOwedKeysForRun(data, snapshot.enabledSourceIds, loc);
      const soloRead = sourceReadKeysForRun(data, snapshot.enabledSourceIds, loc, local.readContextKey);
      const soloFinished = sourceFinishedQueriesForRun(data, snapshot.enabledSourceIds, loc);
      assert.deepEqual(soloOwed, { indeed: ['o1'] });
      assert.deepEqual(soloRead, { linkedin: ['k1', 'k2'] });
      assert.deepEqual(soloFinished, { linkedin: ['Data Analyst'] });
      assert.deepEqual(payload.sourceOwedKeys, soloOwed);
      assert.deepEqual(payload.sourceReadKeys, soloRead);
      assert.deepEqual(payload.sourceFinishedQueries, soloFinished);
      // A resume replays its saved ledger and carries nothing.
      const resume = buildCoordinatorSearchPayload({
        coordinatorId: 'c1', canvasFilePath: '/c.json', manualAiRunId: 'r', identity: { careerSnapshotId: A, profileFingerprint: FP },
        operationAuthority: {}, snapshots: [snapshot], runOrigin: 'crash-resume',
      });
      assert.equal(resume.sourceOwedKeys, null);
      assert.equal(resume.sourceReadKeys, null);
      assert.equal(resume.sourceFinishedQueries, null);
    },
  },
  {
    name: 'carry-over: several members union owed keys but share read keys and finished queries only where every asking member holds them',
    async run() {
      const mk = (memberId, enabledSourceIds, queries, location = 'Toronto') => ({
        memberId, careerSnapshotId: A, queries, canonicalLocation: location, countryScope: 'Canada', enabledSourceIds,
        collectionLimits: null, searchWindow: { startTimestamp: 1 }, sourceSearchWindows: {}, lastCompletedRunAt: null, profileFingerprint: FP,
      });
      const snapshots = [
        mk('a', ['linkedin', 'indeed'], ['Analyst', 'BI']),
        mk('b', ['linkedin'], ['Analyst']),
        mk('c', ['indeed'], ['BI'], 'Denver'),
      ];
      const carries = [
        { memberId: 'a', owedKeys: { linkedin: ['o1'], indeed: ['o9'] }, readKeys: { linkedin: ['r1', 'r2'], indeed: ['x1'] }, finishedQueries: { linkedin: ['Analyst', 'BI'], indeed: ['Analyst', 'BI'] } },
        { memberId: 'b', owedKeys: { linkedin: ['o2'] }, readKeys: { linkedin: ['r2', 'r3'] }, finishedQueries: { linkedin: ['Analyst'] } },
        { memberId: 'c', owedKeys: {}, readKeys: {}, finishedQueries: { indeed: ['BI'] } },
      ];
      const payload = buildCoordinatorSearchPayload({
        coordinatorId: 'k', canvasFilePath: '/c.json', manualAiRunId: 'r', identity: { careerSnapshotId: A, profileFingerprint: FP },
        operationAuthority: {}, snapshots, carryOvers: carries,
      });
      assert.deepEqual(payload.sourceOwedKeys, { linkedin: ['o1', 'o2'], indeed: ['o9'] }, 'an owed listing is opened for whoever owes it');
      // linkedin: a and b hold r2 in common. indeed: member c holds none, so nothing is skipped.
      assert.deepEqual(payload.sourceReadKeys, { linkedin: ['r2'] });
      // Each member also keeps its own read keys (less what it owes), so a listing another member opens is not handed to it again.
      assert.deepEqual(payload.memberReadKeys, { a: { linkedin: ['r1', 'r2'], indeed: ['x1'] }, b: { linkedin: ['r2', 'r3'] } });
      // linkedin: Analyst is finished by both a and b; BI only has a asking (b has no BI pair) and a holds it.
      // indeed: the BI text has two pairs (Toronto: a, Denver: c); a does not hold... a does, c does; Analyst has only a asking and a holds it.
      assert.deepEqual(payload.sourceFinishedQueries.linkedin.sort(), ['Analyst', 'BI']);
      assert.deepEqual(payload.sourceFinishedQueries.indeed.sort(), ['Analyst', 'BI']);
      // A member that has not finished the text keeps it walked for everyone.
      carries[2].finishedQueries = {};
      const withoutC = buildCoordinatorSearchPayload({
        coordinatorId: 'k', canvasFilePath: '/c.json', manualAiRunId: 'r', identity: { careerSnapshotId: A, profileFingerprint: FP },
        operationAuthority: {}, snapshots, carryOvers: carries,
      });
      assert.deepEqual(withoutC.sourceFinishedQueries.indeed, ['Analyst']);
      assert.deepEqual(withoutC.sourceFinishedQueries.linkedin.sort(), ['Analyst', 'BI']);
    },
  },
  {
    name: 'cooldown: each member keeps only the platforms a solo click would scrape; nothing due anywhere refuses the run',
    async run() {
      const now = new Date('2026-11-26T12:00:00Z');
      const threeHoursAgo = now.getTime() - 3 * 3600 * 1000;
      const coverage = { linkedin: { coverageStartedAt: threeHoursAgo - 1000, completedAt: threeHoursAgo, runId: 'r0', careerSnapshotId: A } };
      const fresh = memberData({ sourceCoverage: coverage });
      const stale = memberData();
      const members = [{ memberId: 'a', data: fresh }, { memberId: 'b', data: stale }];
      const plan = await planMemberCooldowns(members, { now: () => now });
      const solo = partitionSourcesByRescrapeAge(fresh, ['linkedin', 'indeed'], now);
      assert.deepEqual(plan.dueByMember.a, solo.due);
      assert.deepEqual(plan.dueByMember.a, ['indeed']);
      assert.deepEqual([...plan.dueByMember.b].sort(), ['indeed', 'linkedin']);
      assert.deepEqual(plan.unionDue.sort(), ['indeed', 'linkedin']);
      // The member snapshot drops the fresh platform from its run and windows.
      const prep = { jobPreferences: 'data roles', plan: null, flatQueries: ['X'], canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' };
      const built = buildMemberSnapshot({ memberId: 'a', data: fresh, careerSnapshotId: A, prep, now, sourceIds: plan.dueByMember.a });
      assert.deepEqual(built.snapshot.enabledSourceIds, ['indeed']);
      assert.deepEqual(Object.keys(built.snapshot.sourceSearchWindows), ['indeed']);
      // Both platforms fresh for the only member: nothing due, like a solo refusal.
      const bothFresh = memberData({ sourceCoverage: { ...coverage, indeed: { ...coverage.linkedin } } });
      const refused = await planMemberCooldowns([{ memberId: 'a', data: bothFresh }], { now: () => now });
      assert.deepEqual(refused.unionDue, []);
      assert.equal(refused.earliestNextEligibleAt, threeHoursAgo + 24 * 3600 * 1000);
      // A career change lifts it through the same comparison a solo run asks for.
      const older = 'd'.repeat(64);
      const changed = memberData({ sourceCoverage: { linkedin: { ...coverage.linkedin, careerSnapshotId: older } } });
      const lifted = await planMemberCooldowns([{ memberId: 'a', data: changed }], {
        now: () => now, compareCareerSnapshots: async () => ({ differences: { [older]: 0.9 } }),
      });
      assert.deepEqual([...lifted.dueByMember.a].sort(), ['indeed', 'linkedin']);
      assert.equal(lifted.careerChangedByMember.a.length, 1);
    },
  },
  {
    name: 'member prep: the member\'s locationSnapshot is refreshed from its live data at run start, as a solo run does',
    async run() {
      const data = memberData({ locationSnapshot: { searchLocation: { kind: 'place', text: 'Old' } } });
      const out = await prepareMemberRun(prepArgs(data, fakeApi()));
      assert.deepEqual(out.memberPatch.locationSnapshot, { searchLocation: getSearchLocation(data) });
      assert.notDeepEqual(out.memberPatch.locationSnapshot.searchLocation, data.locationSnapshot.searchLocation);
    },
  },
  {
    // The Board fingerprint folds the saved residence map in; a card saved before the
    // residence inputs were removed must keep refreshing the very same bytes.
    name: 'member prep: a legacy card that carries remote residences keeps its snapshot residences byte-identical',
    async run() {
      const data = memberData({ remoteResidences: { usa: { city: 'Denver', subdivision: 'Colorado' } }, locationSnapshot: { searchLocation: { kind: 'place', text: 'Old' }, remoteResidences: {} } });
      const out = await prepareMemberRun(prepArgs(data, fakeApi()));
      const saved = out.memberPatch.locationSnapshot.remoteResidences;
      assert.equal(saved.usa.city, 'Denver');
      assert.equal(saved.usa.country, 'United States');
      assert.equal(saved.canada.countryCode, 'CA');
    },
  },
  {
    // Reported 2026-11-28: after "Finish with listings gathered" the blocked LinkedIn and
    // ZipRecruiter cards stayed on the canvas offering a Solve that had no run left.
    name: 'coordinator: a recorded finish removes every card left with nothing to do, from saved state, whatever ended the run',
    async run() {
      const gate = { sourceId: 'linkedin', code: 'linkedin-rate-limited', severity: 'throttle', url: 'https://www.linkedin.com/' };
      const card = (sourceId, persistedProgress, hubId = 'c') => ({ id: `card-${sourceId}-${hubId}`, type: 'jobsourcecard', data: { hubId, sourceId, persistedProgress } });
      const nodes = [
        card('linkedin', { status: 'error', warning: gate, jobRunId: 'r2' }),
        card('ziprecruiter', { status: 'error', warning: { ...gate, sourceId: 'ziprecruiter', code: 'session-blocked', severity: 'block' }, jobRunId: 'r2' }),
        card('indeed', { status: 'searching', jobRunId: 'r2' }),
        card('dice', null),
        card('google', { status: 'done', count: 4, jobRunId: 'r2' }),
        card('glassdoor', { status: 'done', count: 9, jobRunId: 'r2', warning: { sourceId: 'glassdoor', code: 'description-panel-http-error', severity: 'warn' } }),
        card('linkedin', { status: 'error', warning: gate }, 'other-hub'),
        { id: 'c', type: 'jobcoordinator', data: {} },
      ];
      const finished = { hubState: 'done', jobRunId: 'r2', lastRunSummary: { runId: 'r2' }, errorMessage: null };
      assert.deepEqual(staleFinishedRunCardIds({ hubId: 'c', hub: finished, nodes }).sort(),
        ['card-dice-c', 'card-indeed-c', 'card-linkedin-c', 'card-ziprecruiter-c'],
        'blocked, failed, in-flight and never-started cards go; a clean card and a non-blocking warning stay; another hub is untouched');
      // Anything short of a recorded finish keeps every card: the run may still resume or be solved.
      for (const hub of [
        { ...finished, hubState: 'sources-ready' },
        { ...finished, lastRunSummary: { runId: 'r1' } },
        { ...finished, errorMessage: 'The run could not be finalized.' },
        { ...finished, jobRunId: null },
        { hubState: 'searching', jobRunId: 'r2' },
      ]) {
        assert.equal(coordinatorRunIsFinished(hub), false, JSON.stringify(hub));
        assert.deepEqual(staleFinishedRunCardIds({ hubId: 'c', hub, nodes }), []);
      }
      // Wired from saved state, not from one exit path.
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes('const finishedRunId = coordinatorRunIsFinished(data) ? data.jobRunId : null;'));
      assert.ok(node.includes('removeFinishedRunCards(getNode(id)?.data);'));
      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorSourceCards.js', 'utf8');
      assert.ok(hook.includes('staleFinishedRunCardIds({ hubId: id, hub, nodes: getNodes() })'));
      // Clean cards only dismiss on 'job-source-dismiss-clean', which the Coordinator must dispatch.
      assert.match(hook, /new CustomEvent\('job-source-dismiss-clean', \{\s*detail: \{ hubId: id, reason: 'coordinator-run-finished' \},?\s*\}\)/);
      assert.match(hook, /return \{[^}]*dismissCleanFinishedRunCards[^}]*\};/);
      assert.match(node, /const COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS = 10_000;/);
      const effectStart = node.indexOf('const finishedRunId = coordinatorRunIsFinished(data)');
      const effectEnd = node.indexOf('}, [finishedRunId,', effectStart);
      assert.ok(effectStart >= 0 && effectEnd > effectStart, 'finishedRunId effect found');
      const effect = node.slice(effectStart, effectEnd);
      const removeAt = effect.indexOf('removeFinishedRunCards(getNode(id)?.data);');
      const timerAt = effect.indexOf('setTimeout(');
      assert.ok(removeAt >= 0 && timerAt > removeAt, 'cards are removed immediately, then the dismissal is scheduled');
      assert.ok(effect.includes('}, COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS);'));
      assert.ok(effect.includes('return () => clearTimeout(timer);'));
      const timerBody = effect.slice(timerAt, effect.indexOf('}, COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS);'));
      const recheckAt = timerBody.indexOf('coordinatorRunIsFinished(hub) && hub?.jobRunId === finishedRunId');
      const dispatchAt = timerBody.indexOf('dismissCleanFinishedRunCards()');
      assert.ok(recheckAt >= 0 && dispatchAt > recheckAt, 'the dismissal re-checks the same finished run first');
    },
  },
  {
    // Report 2026-12-08: a stopped Coordinator kept nine cards and one waiting on a blocked platform kept
    // its clean ones, because every removal waited for a recorded finish.
    name: 'Coordinator at rest without a recorded finish: clean cards and cards a Stop left without progress go; blocked, failed, warning and in-flight cards stay',
    run() {
      const card = (sourceId, persistedProgress, hubId = 'c') => ({ id: `card-${sourceId}-${hubId}`, type: 'jobsourcecard', data: { hubId, sourceId, persistedProgress } });
      const gating = { code: 'scrape-failed', failureType: 'block', sourceId: 'indeed' };
      const nodes = [
        card('ziprecruiter', { status: 'done', count: 40 }),
        card('usajobs', { status: 'skipped' }),
        card('glassdoor', { status: 'done', count: 3, warning: { code: 'query-off-target', sourceId: 'glassdoor' } }),
        card('indeed', { status: 'error', warning: gating }),
        card('dice', { status: 'done', warning: gating }),
        card('linkedin', null),
        card('google', { status: 'searching' }),
        card('remoteok', { status: 'done', count: 9 }, 'other'),
        { id: 'c', type: 'jobcoordinator', data: {} },
      ];
      const sorted = ({ clean, stale }) => ({ clean: [...clean].sort(), stale: [...stale].sort() });
      // Stopped: the hub shows 'done' from an earlier run's summary, or 'empty' when it never finished one.
      for (const hub of [
        { hubState: 'done', jobRunId: 'r2', lastRunSummary: { runId: 'r1' } },
        { hubState: 'empty', jobRunId: 'r2' },
        { jobRunId: null },
        { hubState: 'done', jobRunId: 'r2', lastRunSummary: { runId: 'r2' }, errorMessage: 'The run could not be finalized.' },
      ]) {
        assert.deepEqual(sorted(restingRunCardIds({ hubId: 'c', hub, nodes })),
          { clean: ['card-usajobs-c', 'card-ziprecruiter-c'], stale: ['card-linkedin-c'] }, JSON.stringify(hub));
      }
      // Waiting on a blocked platform: only the clean cards go. A card without progress may be about to start.
      assert.deepEqual(sorted(restingRunCardIds({ hubId: 'c', hub: { hubState: 'sources-ready', jobRunId: 'r2' }, nodes })),
        { clean: ['card-usajobs-c', 'card-ziprecruiter-c'], stale: [] });
      // A running search, and a recorded finish (which has its own removal), are left alone.
      for (const hub of [
        { hubState: 'searching', jobRunId: 'r2' }, { hubState: 'queued' }, { hubState: 'querying' }, { hubState: 'interpreting-preferences' },
        { hubState: 'done', jobRunId: 'r2', lastRunSummary: { runId: 'r2' }, errorMessage: null },
      ]) {
        assert.deepEqual(restingRunCardIds({ hubId: 'c', hub, nodes }), { clean: [], stale: [] }, JSON.stringify(hub));
      }
      assert.deepEqual(restingRunCardIds({ hubId: 'c', hub: null, nodes }), { clean: [], stale: [] });
      assert.deepEqual(restingRunCardIds({ hubId: '', hub: { hubState: 'done' }, nodes }), { clean: [], stale: [] });
      assert.deepEqual(restingRunCardIds({ hubId: 'c', hub: { hubState: 'done' }, nodes: null }), { clean: [], stale: [] });

      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorSourceCards.js', 'utf8');
      // The clean ones leave through the card's own check, after the same grace as after a finish.
      assert.match(hook, /new CustomEvent\('job-source-dismiss-clean', \{\s*detail: \{ hubId: id, reason: 'coordinator-at-rest' \},?\s*\}\)/);
      const effectStart = node.indexOf('const restingRunKey =');
      const effectEnd = node.indexOf('}, [restingRunKey,', effectStart);
      assert.ok(effectStart >= 0 && effectEnd > effectStart, 'resting-cards effect found');
      const effect = node.slice(effectStart, effectEnd);
      assert.ok(effect.includes('clearRestingRunCards(getNode(id)?.data)') && effect.includes('}, COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS);') && effect.includes('return () => clearTimeout(timer);'),
        'the saved state is read again when the grace ends, and a state change cancels it');
    },
  },
  // ───────── bug report 2026-12-09: Stop pressed ten times, a silent queued run, an old summary over a paused run ─────────
  {
    name: 'stop single-flight: presses while a Stop is pending join it and start nothing; the slot clears on success, refusal and throw',
    async run() {
      const ref = { current: null };
      let starts = 0;
      let settles = 0;
      let release;
      const start = () => { starts += 1; return new Promise((resolve) => { release = resolve; }); };
      const first = joinOrStart(ref, start, () => { settles += 1; });
      const presses = Array.from({ length: 9 }, () => joinOrStart(ref, start));
      assert.equal(starts, 1, 'the work runs once');
      assert.equal(first.joined, false);
      assert.ok(presses.every(press => press.joined && press.promise === first.promise), 'every later press gets the same promise');
      release({ success: true });
      assert.deepEqual(await Promise.all(presses.map(press => press.promise)), Array(9).fill({ success: true }));
      assert.equal(ref.current, null, 'cleared once settled');
      assert.equal(settles, 1);
      // A refused Stop (settled:false comes back as success:false) clears too, so Stop can be retried.
      const refused = joinOrStart(ref, async () => ({ success: false }));
      assert.deepEqual(await refused.promise, { success: false });
      assert.equal(ref.current, null);
      // A thrown start (sync or async) rejects every joined caller and still clears.
      const thrown = joinOrStart(ref, () => { throw new Error('boom'); });
      await assert.rejects(thrown.promise, /boom/);
      assert.equal(ref.current, null);
      const rejected = joinOrStart(ref, async () => { throw new Error('later'); });
      const joined = joinOrStart(ref, start);
      assert.equal(joined.promise, rejected.promise);
      await assert.rejects(joined.promise, /later/);
      assert.equal(ref.current, null);
      const retry = joinOrStart(ref, async () => 'again');
      assert.equal(retry.joined, false);
      assert.equal(await retry.promise, 'again');
    },
  },
  {
    name: 'stop: the hook joins before any work and logs the acknowledged run id; pauseForQuit shares a pending Stop and retries once',
    async run() {
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      const stopFn = run.slice(run.indexOf('const stop = useCallback('), run.indexOf('const pauseForQuit = useCallback('));
      const joinAt = stopFn.indexOf('joinOrStart(stopInFlightRef, async () => {');
      assert.ok(joinAt > 0, 'stop goes through the single-flight slot');
      for (const work of ['epoch.bump()', 'cancelQueuedRunsOwnedByNode', 'cancelNodeTaskAndWait', 'operation.authorityFor()', 'pauseJobRunAndCancel']) {
        assert.ok(stopFn.indexOf(work) > joinAt, `${work} runs only inside the single-flight start`);
      }
      assert.ok(stopFn.includes('Stopped while queued cause=${cause} waited='));
      const quit = run.slice(run.indexOf('const pauseForQuit = useCallback('), run.indexOf('const syncRefsFromNode'));
      assert.ok(quit.includes('const joined = stopInFlightRef.current != null;'));
      assert.ok(quit.includes("if (joined && result?.success !== true) result = await stop({ cause: 'app-quit' });"));
    },
  },
  {
    name: 'stop: a waiting Solve under the Coordinator id is not its own queued run; quit keeps a paused sources-ready run (review finding 6)',
    async run() {
      const source = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      const stopFn = source.slice(source.indexOf('const stop = useCallback('), source.indexOf('const pauseForQuit = useCallback('));
      const head = 'joinOrStart(stopInFlightRef, async () => {';
      const start = stopFn.indexOf(head) + head.length - '() => {'.length - 'async '.length;
      const end = stopFn.indexOf('}, () => { if (!stopInFlightRef.current) setStopping(false); });') + 1;
      assert.ok(start > 0 && end > start, 'the Stop body is found');
      const body = stopFn.slice(start, end);
      const ref = current => ({ current });
      const build = ({ live, hubState = live.hubState, queue, cause = 'app-quit' }) => {
        const state = { live, writes: [], pauses: [], revokes: 0, resets: 0, logs: [] };
        state.stop = new Function('scope', `with (scope) { return (${body}); }`)({
          id: 'B', cause, canvasFilePath: '/c.canvas', quitResumePatch, wasRunningAtPause,
          getNode: () => ({ data: state.live }),
          hubStateRef: ref(hubState), queuedAtRef: ref(null), jobRunIdRef: ref('run-b'),
          preparingRef: ref({ memberIds: [], manualAiRunId: null }),
          epoch: { bump() {} }, moduleRunQueue: queue,
          operation: { authorityFor: () => 'auth', revoke: () => { state.revokes += 1; } },
          window: { electronAPI: { pauseJobRunAndCancel: async (payload) => { state.pauses.push(payload); return { settled: true, runId: 'run-b' }; } } },
          write: (patch) => { state.writes.push(patch); state.live = { ...state.live, ...patch }; },
          setPrepStatus() {}, resetInFlightSourceCards: () => { state.resets += 1; }, refreshResumeOffer: async () => {},
          // A stopped run counts as a possible saved run until the peek answers (2026-12-10: a held career drop slipped into that gap).
          setResumeOfferChecked: (value) => { state.offerChecked = value; state.offerCheckedBeforeWrite = state.writes.length === 0; },
          addToast() {}, secondsSince: () => 0,
          EventLogger: { log: line => state.logs.push(line), error: line => state.logs.push(line) },
        });
        return state;
      };
      const sourcesReady = { hubState: 'sources-ready', jobRunId: 'run-b', pendingJobs: [{ id: 'j' }], lastRunSummary: { runId: 'old' } };

      // A's Glassdoor Solve holds the site lane; B's Solve waits behind it under B's id.
      let queue = createModuleRunQueue();
      const aSolve = await queue.acquireModuleRun({ nodeId: 'A', kind: 'job-source-resolve', lane: 'job-source:glassdoor@www.glassdoor.com' });
      let bSolve = queue.acquireModuleRun({ nodeId: 'B', kind: 'job-source-resolve', lane: 'job-source:glassdoor@www.glassdoor.com' });
      let state = build({ live: { ...sourcesReady }, queue });
      assert.deepEqual(await state.stop(), { success: true });
      await assert.rejects(bSolve, /Queued Job Search Coordinator cancelled/, 'the waiting Solve is cancelled');
      assert.equal(state.pauses.length, 1, 'the paused run is still paused durably in main (its other Solves stop too)');
      assert.equal(state.pauses[0].cause, 'app-quit');
      assert.equal(state.revokes, 1);
      assert.equal(state.live.hubState, 'sources-ready', 'quit keeps the paused run as it was');
      assert.equal(state.live.pendingJobs.length, 1);
      assert.ok(!state.logs.some(line => line.includes('Stopped while queued')));

      // A person's Stop of the same paused run still ends it, through the durable pause.
      bSolve = queue.acquireModuleRun({ nodeId: 'B', kind: 'job-source-resolve', lane: 'job-source:glassdoor@www.glassdoor.com' });
      state = build({ live: { ...sourcesReady }, queue, cause: 'user-stopped' });
      assert.deepEqual(await state.stop(), { success: true });
      assert.equal(state.pauses.length, 1);
      assert.equal(state.live.hubState, 'done', 'a user Stop ends the paused run as before');
      assert.equal(state.offerChecked, false, 'until the peek answers, the stopped run counts as saved');
      assert.equal(state.offerCheckedBeforeWrite, true, 'set before hubState leaves the running states');
      await bSolve.catch(() => {});
      aSolve.release();

      // Quit of a sources-ready run with nothing queued: also kept as it was.
      queue = createModuleRunQueue();
      state = build({ live: { ...sourcesReady }, queue });
      assert.deepEqual(await state.stop(), { success: true });
      assert.equal(state.pauses.length, 1);
      assert.equal(state.live.hubState, 'sources-ready');

      // The Coordinator's own queued run turn keeps the old shortcut: cancelled, no pause call.
      queue = createModuleRunQueue();
      const holder = await queue.acquireModuleRun({ nodeId: 'A', kind: 'jobsearch', lane: 'job-search' });
      const ownTurn = queue.acquireModuleRun({ nodeId: 'B', kind: 'jobsearch', lane: 'job-search' });
      state = build({ live: { hubState: 'queued', lastRunSummary: null }, queue });
      assert.deepEqual(await state.stop(), { success: true });
      await assert.rejects(ownTurn, /Queued Job Search Coordinator cancelled/);
      assert.equal(state.pauses.length, 0, 'a run that never started needs no pause');
      assert.equal(state.live.hubState, 'empty');
      assert.ok(state.logs.some(line => line.includes('Stopped while queued cause=app-quit')));
      holder.release();
    },
  },
  {
    name: 'queued Coordinator: the card names the lane holder and position from the live queue, and the log names the holder',
    async run() {
      const queue = createModuleRunQueue();
      const nodes = {
        c1: { id: 'c1', type: 'jobcoordinator', data: { label: 'Toronto analysts' } },
        c2: { id: 'c2', type: 'jobcoordinator', data: {} },
        h1: { id: 'h1', type: 'jobhub', data: { resolvedRoles: ['Nurse'], preferredLocation: 'Ottawa' } },
      };
      const getNode = nodeId => nodes[nodeId];
      const holder = await queue.acquireModuleRun({ nodeId: 'c1', kind: 'jobsearch', lane: 'job-search', label: 'Job search' });
      const positions = [];
      const waiting = queue.acquireModuleRun({ nodeId: 'c2', kind: 'jobsearch', lane: 'job-search', label: 'Job search', onQueued: ({ position }) => positions.push(position) });
      assert.deepEqual(positions, [1]);
      const wait = describeLaneWait({ snapshot: queue.getSnapshot(), nodeId: 'c2', getNode });
      assert.deepEqual(wait, { position: 1, holderNodeId: 'c1', holderLabel: 'Toronto analysts', holderIsCoordinator: true });
      // Another Coordinator holds the lane only while it prepares, never through its scrape.
      assert.equal(laneWaitText(wait), 'Waiting for Toronto analysts to finish preparing · position 1');
      assert.equal(laneWaitText({ ...wait, holderIsCoordinator: false }), 'Waiting for Toronto analysts to finish · position 1');
      assert.equal(laneHolderForLog(queue.getSnapshot(), 'c2', getNode), 'Toronto analysts (c1)');
      assert.equal(describeLaneWait({ snapshot: queue.getSnapshot(), nodeId: 'c1', getNode }), null, 'the holder is not waiting');
      assert.equal(laneWaitText(null), 'Waiting to run...');
      assert.equal(laneWaitText({ position: 2, holderLabel: null }), 'Waiting to run · position 2');
      // A Job Search holder is named by its preferences; an unknown node by the queue entry's own label.
      const jobSearchHolder = describeLaneWait({ snapshot: { lanes: { 'job-search': { active: { nodeId: 'h1', label: 'Scan' }, queued: [{ nodeId: 'c2', position: 3 }] } } }, nodeId: 'c2', getNode });
      assert.equal(jobSearchHolder.holderLabel, 'Nurse · Ottawa');
      assert.equal(jobSearchHolder.holderIsCoordinator, false);
      assert.equal(laneWaitText(jobSearchHolder), 'Waiting for Nurse · Ottawa to finish · position 3');
      assert.equal(describeLaneWait({ snapshot: { lanes: { 'job-search': { active: { nodeId: 'gone', label: 'Scan Job Search' }, queued: [{ nodeId: 'c2', position: 1 }] } } }, nodeId: 'c2', getNode }).holderLabel, 'Scan Job Search');
      // Stop while queued: the run is rejected with the cancel reason and the lane moves on.
      assert.equal(queue.cancelQueuedRunsOwnedByNode('c2', 'Queued Job Search Coordinator cancelled'), 1);
      await assert.rejects(waiting, /Queued Job Search Coordinator cancelled/);
      assert.equal(describeLaneWait({ snapshot: queue.getSnapshot(), nodeId: 'c2', getNode }), null);
      holder.release();
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      assert.equal(run.split('noteLaneGranted();').length - 1, 2, 'run and resume both log the granted turn');
      assert.equal(run.split('if (!lease) noteQueueCancellation(error);').length - 1, 2, 'run and resume both log a cancelled turn');
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes('describeLaneWait({ snapshot: moduleRunQueue.snapshot, nodeId: id, getNode })'));
      assert.ok(!/queuedModuleRun: \{[^}]*holder/.test(run), 'the holder is never saved on the node');
    },
  },
  {
    name: 'paused over done: the earlier finished run is relabelled only when the offer is a different run',
    async run() {
      assert.equal(doneSummaryIsFromEarlierRun({ hubState: 'done', resumeOfferRunId: 'r2', lastRunId: 'r1' }), true);
      assert.equal(doneSummaryIsFromEarlierRun({ hubState: 'done', resumeOfferRunId: 'r1', lastRunId: 'r1' }), false, 'a partial finish of the same run keeps its summary');
      assert.equal(doneSummaryIsFromEarlierRun({ hubState: 'done', resumeOfferRunId: null, lastRunId: 'r1' }), false);
      assert.equal(doneSummaryIsFromEarlierRun({ hubState: 'empty', resumeOfferRunId: 'r2', lastRunId: 'r1' }), false);
      assert.equal(doneSummaryIsFromEarlierRun({ hubState: 'done', resumeOfferRunId: 'r2', lastRunId: undefined }), true);
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes('!earlierRunShown && savingsShouldShow('), 'the earlier run\'s savings are not shown as this one\'s');
      assert.ok(node.includes('earlierRun={earlierRunShown}'));
      const panels = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/CoordinatorPanels.jsx', 'utf8');
      assert.ok(panels.includes('`Last finished run: ${resultText}`'));
      assert.ok(panels.includes("{stopping ? 'Stopping…' : 'Stop'}") && panels.includes('disabled={stopping}'));
    },
  },
  {
    name: 'parallel Coordinators: the lane covers preparation only and is released after the searching commit, before search-jobs',
    async run() {
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      assert.equal(COORDINATOR_LANE, 'job-search');
      const runFn = run.slice(run.indexOf('const run = useCallback('), run.indexOf('const resumeRun = useCallback('));
      const resumeFn = run.slice(run.indexOf('const resumeRun = useCallback('), run.indexOf('const discardEmptySavedRun = useCallback('));
      for (const [label, fn, tag] of [['run', runFn, "'run'"], ['resume', resumeFn, "'resume'"]]) {
        const acquire = fn.indexOf("lane: 'job-search'");
        const committed = fn.indexOf("getNode(id)?.data?.hubState === 'searching'");
        const release = fn.indexOf(`releaseLaneForScrape(lease, ${tag});`);
        const search = fn.indexOf('window.electronAPI.searchJobs(');
        const finallyRelease = fn.lastIndexOf('lease?.release?.();');
        assert.ok(acquire > 0 && committed > acquire && release > committed && search > release,
          `${label}: lane taken, searching committed, lane released, then search-jobs`);
        assert.ok(finallyRelease > search, `${label}: the finally still releases (a second release is a no-op)`);
        // The same Coordinator can never run twice: admission stays set until the finally.
        assert.ok(fn.includes('admissionRef.current = true;') && fn.lastIndexOf('admissionRef.current = false;') > search);
      }
      // Preparation happens before the release, inside the lane: two Coordinators that share a
      // Job Search can never prepare it at the same time.
      assert.ok(runFn.indexOf('await prepareMembers(') < runFn.indexOf("releaseLaneForScrape(lease, 'run');"));
      assert.ok(runFn.indexOf("if (guard.active || admissionRef.current) return outcome('busy'") < runFn.indexOf('acquireModuleRun('));
      assert.ok(resumeFn.indexOf("if (guard.active || admissionRef.current) return outcome('busy'") < resumeFn.indexOf('acquireModuleRun('));
    },
  },
  {
    name: 'parallel Coordinators: a second Coordinator waits only for the first one\'s preparation; a shared member is prepared by one at a time',
    async run() {
      const queue = createModuleRunQueue();
      const events = [];
      const prepare = async (coordinator, member, until) => {
        const lease = await queue.acquireModuleRun({ nodeId: coordinator, kind: 'jobsearch', lane: COORDINATOR_LANE, label: 'Job search' });
        events.push(`${coordinator}:prepare-start:${member}`);
        await until;
        events.push(`${coordinator}:prepare-end:${member}`);
        // The searching commit, then the release before search-jobs.
        lease.release();
        events.push(`${coordinator}:scrape-start`);
        return lease;
      };
      let finishA;
      const aPrepared = new Promise(resolve => { finishA = resolve; });
      const a = prepare('c1', 'shared-member', aPrepared);
      const b = prepare('c2', 'shared-member', Promise.resolve());
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(events, ['c1:prepare-start:shared-member'], 'B waits while A prepares the shared member');
      finishA();
      const [leaseA] = await Promise.all([a, b]);
      assert.deepEqual(events, [
        'c1:prepare-start:shared-member', 'c1:prepare-end:shared-member', 'c1:scrape-start',
        'c2:prepare-start:shared-member', 'c2:prepare-end:shared-member', 'c2:scrape-start',
      ], 'B prepares after A has prepared, and both scrape at once: A never holds the lane through its scrape');
      leaseA.release();
      assert.equal(queue.getSnapshot().lanes?.[COORDINATOR_LANE]?.active || null, null, 'releasing twice is safe and frees nothing extra');
    },
  },
  {
    name: 'parallel Coordinators: quit pauses every Coordinator that is scraping, though none holds a lane',
    async run() {
      const queue = createModuleRunQueue();
      const registry = createJobSearchCoordinatorRegistry();
      const paused = [];
      for (const nodeId of ['c1', 'c2']) {
        registry.registerSearchModule(nodeId, async () => { paused.push(nodeId); return { success: true }; });
      }
      const nodes = [
        { id: 'c1', type: 'jobcoordinator', data: { hubState: 'searching' } },
        { id: 'c2', type: 'jobcoordinator', data: { hubState: 'searching' } },
      ];
      const quit = createQuitWorkflowPauseCoordinator({
        enumerateNodes: () => nodes, updateNode() {}, currentFile: () => null, queue, registry, api: {}, waitForCommit: async () => {},
      });
      assert.equal((queue.getSnapshot().activeRuns || []).length, 0, 'both scrapes run outside the lane');
      const result = await quit.pause();
      assert.equal(result.success, true);
      assert.deepEqual(paused.sort(), ['c1', 'c2'], 'each scraping Coordinator is asked to pause');
      quit.release();
    },
  },
  {
    name: 'site lanes: a Coordinator Solve waits only behind Solves of the same site (all Indeed hosts are one); a Job Search card keeps its lanes',
    async run() {
      assert.equal(JOB_SOURCE_DEFAULT_SITE_HOSTS.indeed, 'www.indeed.com');
      assert.equal(jobSourceSiteHost('indeed', 'https://ca.indeed.com/jobs?q=nurse'), 'ca.indeed.com');
      assert.equal(jobSourceSiteHost('indeed', null), 'www.indeed.com', 'no URL: the platform default');
      assert.equal(jobSourceSiteHost('indeed', 'https://indeed.com/jobs'), 'www.indeed.com', 'the bare domain is the www site');
      assert.equal(jobSourceSiteHost('indeed', 'https://accounts.google.com/x'), 'www.indeed.com', 'a URL on another site never decides it');
      assert.equal(jobSourceSiteHost('glassdoor', 'https://www.glassdoor.ca/Job/x'), 'www.glassdoor.ca');
      // A sign-in, mobile or tracking host of the platform is not a search site:
      // a blocked Indeed login (secure.indeed.com) still waits in the www lane.
      for (const host of ['https://secure.indeed.com/auth', 'https://m.indeed.com/x', 'https://t.indeed.com/x', 'https://itad.indeed.com/x']) {
        assert.equal(jobSourceSiteHost('indeed', host), 'www.indeed.com', host);
      }
      assert.equal(jobSourceSiteHost('google', 'https://accounts.google.com/signin'), 'www.google.com');
      assert.equal(jobSourceSiteHost('indeed', 'https://secure.indeed.com/auth', 'https://ca.indeed.com/jobs'), 'ca.indeed.com', 'a later search URL still decides it');
      assert.equal(jobSourceSiteHost('indeed', 'uk.indeed.com'), 'uk.indeed.com', 'a bare host works too');
      // Indeed: main shares one slot ('indeed@*') and one folder for every
      // country site by default, so the renderer key and lane are shared too
      // (review finding 7: www and ca Solves used to start together and wait
      // unexplained in main).
      assert.equal(jobSourceSiteKey('indeed', 'https://ca.indeed.com/x'), 'indeed@*');
      assert.equal(jobSourceSiteKey('indeed'), 'indeed@*');
      // Glassdoor .com and .ca share one lane too (owner 2026-12-10: a Canadian
      // connection is redirected from .com to .ca, so main shares one slot).
      assert.equal(jobSourceSiteKey('glassdoor', 'https://www.glassdoor.ca/Job/x'), 'glassdoor@*');
      assert.equal(jobSourceSiteKey('glassdoor', 'https://www.glassdoor.com/Job/x'), 'glassdoor@*');
      assert.equal(jobSourceSiteKey('ziprecruiter', 'https://www.ziprecruiter.com/jobs'), 'ziprecruiter@www.ziprecruiter.com', 'other platforms stay per host');
      assert.deepEqual(jobSourceSolveLane({ sourceId: 'indeed', hubType: 'jobcoordinator', urls: ['https://ca.indeed.com/jobs'] }),
        { lane: 'job-source:indeed@*', site: 'Indeed' });
      assert.deepEqual(jobSourceSolveLane({ sourceId: 'indeed', hubType: 'jobcoordinator', urls: ['https://www.indeed.com/jobs'] }),
        { lane: 'job-source:indeed@*', site: 'Indeed' });
      assert.deepEqual(jobSourceSolveLane({ sourceId: 'glassdoor', hubType: 'jobcoordinator', urls: ['https://www.glassdoor.ca/Job/x'] }),
        { lane: 'job-source:glassdoor@*', site: 'Glassdoor' });
      assert.deepEqual(jobSourceSolveLane({ sourceId: 'google', hubType: 'jobcoordinator', urls: [undefined] }),
        { lane: 'job-source:google@www.google.com', site: 'www.google.com' });
      // A plain Job Search card's Solve can continue into AI scoring: it keeps the shared lanes.
      assert.deepEqual(jobSourceSolveLane({ sourceId: 'google', hubType: 'jobhub' }), { lane: 'job-search', site: null });
      assert.deepEqual(jobSourceSolveLane({ sourceId: 'indeed', hubType: 'jobhub' }), { lane: 'job-search-indeed', site: null });
      // Two Coordinators: www.indeed.com and ca.indeed.com Solves take turns in
      // the renderer (one Indeed lane), and the waiter is told why; Solves of
      // different platforms run together.
      const queue = createModuleRunQueue();
      const www = jobSourceSolveLane({ sourceId: 'indeed', hubType: 'jobcoordinator', urls: ['https://www.indeed.com/jobs'] }).lane;
      const ca = jobSourceSolveLane({ sourceId: 'indeed', hubType: 'jobcoordinator', urls: ['https://ca.indeed.com/jobs'] }).lane;
      const glassdoor = jobSourceSolveLane({ sourceId: 'glassdoor', hubType: 'jobcoordinator', urls: [] }).lane;
      const first = await queue.acquireModuleRun({ nodeId: 'c1', kind: 'job-source-resolve', lane: www });
      const other = await queue.acquireModuleRun({ nodeId: 'c2', kind: 'job-source-resolve', lane: glassdoor });
      const queued = [];
      const second = queue.acquireModuleRun({ nodeId: 'c2', kind: 'job-source-resolve', lane: ca, onQueued: ({ position }) => queued.push(position) });
      assert.deepEqual(queued, [1], 'the ca Indeed Solve waits behind the www one');
      first.release();
      (await second).release();
      other.release();
      const card = fs.readFileSync('apps/job-search/src/nodes/JobSourceCardNode.jsx', 'utf8');
      assert.ok(card.includes('lane: solveLane.lane,') && card.includes('const solveLane = jobSourceSolveLane({'));
      assert.ok(card.includes("hubType: getNode(data.hubId)?.type || null,"));
    },
  },
  {
    name: 'site wait: a source waiting for a site another Coordinator scrapes shows it, as a wait and never an error',
    async run() {
      const beat = mergeSourceProgress({ status: 'searching', count: 4 }, {
        status: 'queued', detail: 'Waiting for www.indeed.com — in use by another Coordinator', siteWait: { site: 'www.indeed.com' },
      });
      assert.equal(beat.count, 4, 'the count stays');
      assert.deepEqual(jobSourceSiteWait(beat), { site: 'www.indeed.com', text: 'Waiting for www.indeed.com — in use by another Coordinator' });
      assert.deepEqual(jobSourceSiteWait({ status: 'queued', detail: 'Waiting for ca.indeed.com — in use by another Coordinator' }).site, 'ca.indeed.com');
      const after = mergeSourceProgress(beat, { status: 'searching', detail: 'page 1' });
      assert.equal(after.siteWait, undefined, 'the wait is not sticky');
      assert.equal(jobSourceSiteWait(after), null);
      assert.equal(jobSourceSiteWait({ status: 'error', detail: 'Waiting for x' }), null);
      // A stale siteWait carried by a renderer-side spread never outlives the source's end.
      for (const status of ['done', 'error', 'skipped']) {
        assert.equal(jobSourceSiteWait({ ...beat, status }), null, status);
      }
      assert.equal(siteWaitText({ indeed: beat, google: { status: 'searching' } }), 'Waiting for www.indeed.com — in use by another Coordinator');
      assert.equal(siteWaitText({ google: { status: 'searching' } }), null);
      const card = fs.readFileSync('apps/job-search/src/nodes/JobSourceCardNode.jsx', 'utf8');
      assert.ok(card.includes('const siteWait = jobSourceSiteWait(liveProgress);'));
      assert.ok(card.includes("const isSearching = status === 'searching' || !!siteWait;"), 'a waiting source spins like a searching one');
      assert.ok(card.includes("['searching', 'pending', 'queued'].includes(progressRef.current?.status)"), 'Stop clears a waiting card too');
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes("hubState === 'searching' ? siteWaitText(sourceProgress) : null"));
    },
  },
  {
    name: 'activity status: post-gather description reads are named on the Coordinator card',
    async run() {
      const reading = { status: 'searching', activity: 'description-enrichment', activityCompleted: 120, activityTotal: 450 };
      assert.equal(activityStatusText({ linkedin: reading }), 'Reading full descriptions — LinkedIn 120 of 450');
      assert.equal(activityStatusText({ linkedin: { ...reading, status: 'done' } }), null);
      assert.equal(activityStatusText({ linkedin: { ...reading, status: 'error' } }), null);
      assert.equal(activityStatusText({
        linkedin: { ...reading, status: 'queued', detail: 'Waiting for www.linkedin.com — in use by another Coordinator', siteWait: { site: 'www.linkedin.com' } },
      }), null);
      assert.equal(activityStatusText({ linkedin: { status: 'searching' } }), null);
      assert.equal(activityStatusText({}), null);
      assert.equal(activityStatusText({
        dice: { status: 'searching', activity: 'description-enrichment', activityCompleted: 0, activityTotal: 539 },
        linkedin: reading,
      }), 'Reading full descriptions — Dice 0 of 539, LinkedIn 120 of 450');
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes('activityStatusText(sourceProgress)'));
      assert.equal(allSourcesFinishedText({}), null);
      assert.equal(allSourcesFinishedText(undefined), null);
      assert.equal(allSourcesFinishedText({ dice: { status: 'searching' } }), null);
      assert.equal(allSourcesFinishedText({ dice: { status: 'done' }, linkedin: { status: 'error' }, indeed: { status: 'skipped' } }), 'Processing the jobs found...');
      assert.equal(allSourcesFinishedText({ dice: { status: 'done' }, linkedin: { status: 'pending' } }), null);
      assert.equal(allSourcesFinishedText({ dice: { status: 'done' }, linkedin: { status: 'searching' } }), null);
      assert.ok(node.includes('allSourcesFinishedText(sourceProgress)'));
    },
  },
  {
    name: 'multi-location revert: a card that ever had several locations keeps tagging searchCountry; a never-converted card does not',
    async run() {
      const revertPrep = { jobPreferences: 'x', plan: { titles: ['X'] }, flatQueries: ['X'], canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' };
      // Converted, then reverted to one location (extras empty, legacy code recorded).
      for (const legacy of ['CA', 'US', '']) {
        const reverted = memberData({
          searchLocation: { city: 'Toronto', subdivision: 'ON', country: 'Canada', countryCode: 'CA' },
          searchLocations: [], legacySearchCountry: legacy,
        });
        assert.equal(listCardPasses(reverted).length, 1);
        assert.equal(cardTagsSearchCountry(reverted, 1), true, `legacy ${JSON.stringify(legacy)}`);
        const admitted = admitCoordinatorMembers(['r1'], () => ({ data: reverted }));
        assert.equal(admitted.ok, true, JSON.stringify(admitted));
        assert.deepEqual(admitted.members.map(member => member.multiLocation), [true]);
        const snapshot = buildMemberSnapshot({
          memberId: 'r1', data: reverted, careerSnapshotId: A, prep: revertPrep, multiLocation: admitted.members[0].multiLocation,
        }).snapshot;
        assert.equal(snapshot.searchCountry, 'CA', 'the single remaining location is still tagged with its country');
      }
      // Never converted: untouched.
      const never = memberData();
      assert.equal(Object.hasOwn(never, 'legacySearchCountry'), false);
      assert.equal(cardTagsSearchCountry(never, 1), false);
      assert.equal(cardTagsSearchCountry(memberData({ legacySearchCountry: undefined }), 1), false);
      assert.deepEqual(admitCoordinatorMembers(['n1'], () => ({ data: never })).members.map(member => member.multiLocation), [false]);
      assert.equal(buildMemberSnapshot({ memberId: 'n1', data: never, careerSnapshotId: A, prep: revertPrep, multiLocation: false }).snapshot.searchCountry, null);
    },
  },
  {
    name: 'multi-location: admission expands a card into one member per location, single-location cards are unchanged',
    async run() {
      const extra = BOISE;
      const multi = memberData({ searchLocations: [extra] });
      const passes = listCardPasses(multi);
      assert.equal(passes.length, 2);
      const extraKey = passes[1].passKey;
      const nodes = { c1: { data: multi }, s1: { data: memberData() } };
      const admitted = admitCoordinatorMembers(['c1', 's1'], id => nodes[id]);
      assert.equal(admitted.ok, true, JSON.stringify(admitted));
      assert.deepEqual(admitted.members.map(member => member.memberId), ['c1', `c1#${extraKey}`, 's1']);
      assert.deepEqual(admitted.members.map(member => member.multiLocation), [true, true, false]);
      assert.deepEqual(admitted.members.map(member => member.passKey), [null, extraKey, null]);
      assert.deepEqual(admitted.members.map(member => member.cardId), ['c1', 'c1', 's1']);
      assert.deepEqual(admitted.members[2], {
        memberId: 's1', cardId: 's1', passKey: null, data: nodes.s1.data, careerSnapshotId: A, multiLocation: false,
      });
      assert.equal(admitted.members[1].data.searchLocation.city, 'Boise');
      assert.match(memberLabel(admitted.members[1].data), /Boise/);
      assert.doesNotMatch(memberLabel(admitted.members[0].data), /Boise/);
    },
  },
  {
    name: 'multi-location: a pass with no runnable platform is skipped only while another pass is runnable',
    async run() {
      const multi = memberData({ searchLocations: [BOISE], enabledSourceIds: ['linkedin'] });
      const ok = admitCoordinatorMembers(['c1'], () => ({ data: multi }));
      assert.equal(ok.ok, true, JSON.stringify(ok));
      assert.ok(ok.members.length >= 1);
      const none = admitCoordinatorMembers(['c1'], () => ({ data: memberData({ searchLocations: [BOISE], enabledSourceIds: [] }) }));
      assert.equal(none.ok, false);
      assert.match(none.error, /has no job platform selected/);
    },
  },
  {
    name: 'multi-location: searchCountry is set only for multi-location members',
    async run() {
      const prep = { jobPreferences: 'x', plan: { titles: ['X'] }, flatQueries: ['X'], canonicalLocation: 'Boise, ID', canonicalCountry: 'United States' };
      const usData = memberData({ searchLocation: { kind: 'place', text: 'Boise, ID' }, preferredLocation: 'Boise, ID' });
      const solo = buildMemberSnapshot({ memberId: 'm1', data: usData, careerSnapshotId: A, prep });
      assert.equal(solo.snapshot.searchCountry, null);
      const multi = buildMemberSnapshot({ memberId: 'm1', data: usData, careerSnapshotId: A, prep, multiLocation: true });
      assert.equal(multi.snapshot.searchCountry, multiLocationSearchCountry(getSearchLocation(usData)));
    },
  },
  {
    name: 'multi-location: a pass commit lands under passStates and the primary commit stays top-level, independently',
    async run() {
      const multi = memberData({ searchLocations: [BOISE] });
      const extraKey = listCardPasses(multi)[1].passKey;
      const nodes = { c1: { data: multi } };
      const snapshots = [
        { memberId: 'c1', careerSnapshotId: A, queries: ['q'], enabledSourceIds: ['linkedin'] },
        { memberId: `c1#${extraKey}`, careerSnapshotId: A, queries: ['q'], enabledSourceIds: ['linkedin'] },
      ];
      const written = [];
      const commit = (subset, completedAt) => commitMemberCoverage({
        snapshots: subset, locals: [], completion: { collectionStartedAt: 1, collectionCompletedAt: completedAt }, fullCollection: true,
        pending: { runId: 'r', collectionStartedAt: 1, collectionCompletedAt: completedAt, completedSourceIds: ['linkedin'] },
        applyPatch: (cardId, fn) => {
          assert.equal(cardId, 'c1', 'writes go through the card id');
          const patch = fn(nodes[cardId]);
          if (patch) { written.push(patch); nodes[cardId] = { data: { ...nodes[cardId].data, ...patch } }; }
        },
      });
      assert.deepEqual(commit([snapshots[1]], 20), [`c1#${extraKey}`]);
      assert.equal(written[0].lastCompletedRunAt, undefined, 'the pass commit never touches the card\'s top-level anchor');
      assert.equal(written[0].passStates[extraKey].lastCompletedRunAt, 20);
      assert.equal(nodes.c1.data.lastCompletedRunAt, undefined);
      assert.deepEqual(commit([snapshots[0]], 10), ['c1']);
      assert.equal(written[1].lastCompletedRunAt, 10);
      assert.equal(written[1].passStates, undefined, 'the primary commit adds no pass state');
      assert.equal(nodes.c1.data.passStates[extraKey].lastCompletedRunAt, 20, 'the pass keeps its own coverage');
      assert.equal(nodes.c1.data.lastCompletedRunAt, 10);
    },
  },
  {
    name: 'multi-location: preference changes dedupe to card ids and old snapshots without searchCountry still resume',
    async run() {
      const snapshots = [
        { memberId: 'c1', jobPreferences: 'a' },
        { memberId: 'c1#us', jobPreferences: 'a' },
        { memberId: 'c2', jobPreferences: 'b' },
      ];
      const seen = [];
      const changed = changedPreferencesMemberIds(snapshots, (cardId) => { seen.push(cardId); return { jobPreferences: cardId === 'c2' ? 'b' : 'z' }; });
      assert.deepEqual(changed, ['c1']);
      assert.ok(seen.every(cardId => !cardId.includes('#')));
      assert.deepEqual(frozenResumeMembers({ members: snapshots }, null), snapshots);
      assert.equal('searchCountry' in snapshots[0], false);
    },
  },
  {
    name: 'multi-location: a pass hand-off is noted and settled on its own member, never on pass 0',
    async run() {
      const windowsFor = memberId => ({ memberId, ...memberSearchWindows({ memberId, data: { enabledSourceIds: ['linkedin'], preferredLocation: 'Austin, TX', canonicalLocation: 'Austin, TX' }, now: new Date('2026-06-10T15:00:00Z'), sourceIds: ['linkedin'] }) });
      const frozen = ['card', 'card#ca', 'solo'].map(windowsFor);
      const marker = buildPreSearchMarker({ coordinatorId: 'co', runId: 'job-search-1', startedAt: 1781103600000, profileFingerprint: FP, members: frozen });
      assert.ok(marker);
      const noted = notePendingStep(marker, { runId: 'job-search-1', memberId: 'card#ca', task: 'job-preferences', stepKey: 'k' });
      assert.deepEqual(noted.members['card#ca'].pending, { task: 'job-preferences', stepKey: 'k' });
      assert.equal(noted.members.card.pending, null, 'pass 0 keeps no hand-off');
      const both = notePendingStep(noted, { runId: 'job-search-1', memberId: 'card', task: 't', stepKey: 's' });
      const settled = settlePendingStep(both, { runId: 'job-search-1', memberId: 'card#ca' });
      assert.equal(settled.members['card#ca'].pending, null);
      assert.deepEqual(settled.members.card.pending, { task: 't', stepKey: 's' }, 'settling the pass leaves pass 0 pending');
      assert.equal(settlePendingStep(settled, { runId: 'job-search-1', memberId: 'card' }), null);
    },
  },
  {
    name: 'multi-location: a cancel by card id finds composite members; a different card does not',
    async run() {
      const marker = buildPreSearchMarker({
        coordinatorId: 'co', runId: 'r', startedAt: 1781103600000,
        members: [{ memberId: 'card#ca', ...memberSearchWindows({ memberId: 'card#ca', data: { enabledSourceIds: ['linkedin'], preferredLocation: 'Austin, TX', canonicalLocation: 'Austin, TX' }, now: new Date('2026-06-10T15:00:00Z'), sourceIds: ['linkedin'] }) }],
      });
      assert.equal(markerHasCardMember(marker, 'card'), true);
      assert.equal(markerHasCardMember(marker, 'other'), false);
      assert.equal(markerHasCardMember(marker, 'card#ca'), false);
      assert.equal(markerHasCardMember(null, 'card'), false);
    },
  },
  {
    name: 'multi-location: the run summary counts cards, not members',
    async run() {
      assert.equal(countMemberCards([{ memberId: 'card' }, { memberId: 'card#ca' }, { memberId: 'solo' }]), 2);
      assert.equal(countMemberCards([{ memberId: 'solo' }]), 1);
      assert.equal(countMemberCards(undefined), 0);
    },
  },
  {
    name: 'multi-location: resume helpers never look a composite id up as a node',
    async run() {
      const members = [{ memberId: 'c1', jobPreferences: 'a' }, { memberId: 'c1#ca', jobPreferences: 'a' }];
      const lookup = (cardId) => {
        if (cardId.includes('#')) throw new Error(`getNode called with ${cardId}`);
        return { jobPreferences: 'a' };
      };
      assert.deepEqual(changedPreferencesMemberIds(members, lookup), []);
      assert.deepEqual(frozenResumeMembers({ members }, null), members);
    },
  },
  {
    name: 'edited settings: a new query widens its platform and the payload lists the already-searched queries',
    async run() {
      const now = new Date('2026-12-05T12:00:00Z');
      const t = Date.parse('2026-12-04T12:00:00Z');
      const entry = { coverageStartedAt: t, completedAt: t, runId: null, locationKey: 'Toronto, Ontario, Canada', queryKeys: ['x'] };
      const data = memberData({ sourceCoverage: { linkedin: entry, indeed: { ...entry, queryKeys: ['x', 'y'] } } });
      const prep = { jobPreferences: 'data roles', plan: null, flatQueries: ['X', 'Y'], canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' };
      const { snapshot, local, carry } = buildMemberSnapshot({ memberId: 'm1', data, careerSnapshotId: A, prep, now });
      // linkedin never searched 'Y': first-scan lookback; indeed knows both: bookmark window.
      const dayStart = new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();
      assert.equal(snapshot.sourceSearchWindows.indeed.startTimestamp, dayStart);
      assert.ok(snapshot.sourceSearchWindows.linkedin.startTimestamp < dayStart);
      assert.equal(snapshot.sourceSearchWindows.linkedin.anchorSource, 'initial-lookback');
      assert.deepEqual(local.knownQueryWindows.linkedin.queries, ['X']);
      assert.equal(local.knownQueryWindows.linkedin.window.startTimestamp, dayStart);
      assert.equal(local.knownQueryWindows.indeed, undefined);
      const payload = buildCoordinatorSearchPayload({
        coordinatorId: 'c1', canvasFilePath: '/c.json', manualAiRunId: 'r', identity: { careerSnapshotId: A, profileFingerprint: FP },
        operationAuthority: {}, snapshots: [snapshot], carryOvers: [carry],
      });
      assert.deepEqual(payload.sourceKnownQueryWindows.linkedin.map(item => item.query), ['X']);
      assert.equal(payload.sourceKnownQueryWindows.linkedin[0].window.startTimestamp, dayStart);
      assert.equal(payload.sourceKnownQueryWindows.indeed, undefined);

      // The commit records the queries the member searched.
      const pending = { runId: 'r1', collectionStartedAt: t, collectionCompletedAt: t, completedSourceIds: ['linkedin'], sourceQueryProgress: {} };
      const slice = memberPendingCoverage(pending, snapshot, local);
      assert.deepEqual(slice.queryTexts, ['X', 'Y']);
      const patch = buildSourceCoverageCommitPatch(data, slice, 'm1');
      assert.deepEqual(patch.sourceCoverage.linkedin.queryKeys, ['x', 'y']);
    },
  },
  {
    name: 'resume commit: the frozen snapshot, not a missing or stale local, names the location and preferences searched',
    async run() {
      const t = 1781103600000;
      const snapshot = { memberId: 'm1', enabledSourceIds: ['linkedin'], queries: ['X'], rawLocation: 'Austin, TX', jobPreferences: 'remote only' };
      const pending = { runId: 'r1', collectionStartedAt: t, collectionCompletedAt: t, completedSourceIds: ['linkedin'], sourceQueryProgress: {} };
      const stale = { memberId: 'm1', locationKey: 'Toronto', readContextKey: sourceReadContextKey('old prefs') };
      for (const local of [null, stale]) {
        const slice = memberPendingCoverage(pending, snapshot, local);
        assert.equal(slice.locationKey, 'Austin, TX');
        assert.equal(slice.readContextKey, sourceReadContextKey('remote only'));
      }
      const legacy = memberPendingCoverage(pending, { memberId: 'm1', enabledSourceIds: ['linkedin'] }, stale);
      assert.equal(legacy.locationKey, 'Toronto', 'a snapshot without the fields falls back to local');
      assert.equal(legacy.readContextKey, stale.readContextKey);
      const edited = { enabledSourceIds: ['linkedin'], preferredLocation: 'Berlin', canonicalLocation: 'Berlin' };
      const emptyKey = buildSourceCoverageCommitPatch(edited, { ...slice0(pending), locationKey: '', knownSourceIds: ['linkedin'] }, 'm1');
      assert.equal(emptyKey.sourceCoverage.linkedin.locationKey, undefined, 'an empty provided key never becomes the edited card location');
      function slice0(p) { return { ...p, readContextKey: '' }; }
    },
  },
  {
    name: 'pre-search recovery: refused after a location or preferences edit, allowed when unchanged or unfrozen',
    async run() {
      const data = { enabledSourceIds: ['linkedin'], preferredLocation: 'Austin, TX', canonicalLocation: 'Austin, TX' };
      const frozen = memberId => ({
        memberId, ...memberSearchWindows({ memberId, data, now: new Date('2026-06-10T15:00:00Z'), sourceIds: ['linkedin'] }),
        locationText: 'Austin, TX', preferencesKey: sourceReadContextKey('remote'),
      });
      const open = marker => notePendingStep(marker, { runId: 'r', memberId: 'card#ca', task: 't', stepKey: 's' });
      const marker = open(buildPreSearchMarker({ coordinatorId: 'co', runId: 'r', startedAt: 1781103600000, profileFingerprint: FP, members: [frozen('card#ca')] }));
      assert.equal(marker.members['card#ca'].locationText, 'Austin, TX');
      assert.equal(marker.members['card#ca'].preferencesKey, sourceReadContextKey('remote'));
      const same = { 'card#ca': { locationText: 'Austin, TX', preferencesKey: sourceReadContextKey('remote') } };
      assert.equal(resolvePreSearchRecovery(marker, { coordinatorId: 'co', memberIds: ['card#ca'], currentByMember: same }).ok, true);
      const moved = resolvePreSearchRecovery(marker, { coordinatorId: 'co', memberIds: ['card#ca'], currentByMember: { 'card#ca': { ...same['card#ca'], locationText: 'Berlin' } } });
      assert.equal(moved.ok, false);
      assert.equal(moved.error, 'The location or Search Preferences changed since this step was saved. Discard it before starting a new search.');
      const prefs = resolvePreSearchRecovery(marker, { coordinatorId: 'co', memberIds: ['card#ca'], currentByMember: { 'card#ca': { ...same['card#ca'], preferencesKey: sourceReadContextKey('onsite') } } });
      assert.equal(prefs.ok, false);
      const { locationText: _l, preferencesKey: _p, ...old } = frozen('card#ca');
      const legacy = open(buildPreSearchMarker({ coordinatorId: 'co', runId: 'r', startedAt: 1781103600000, profileFingerprint: FP, members: [old] }));
      assert.equal('locationText' in legacy.members['card#ca'], false);
      assert.equal(resolvePreSearchRecovery(legacy, { coordinatorId: 'co', memberIds: ['card#ca'], currentByMember: { 'card#ca': { locationText: 'Berlin', preferencesKey: 'x' } } }).ok, true);
    },
  },
];
