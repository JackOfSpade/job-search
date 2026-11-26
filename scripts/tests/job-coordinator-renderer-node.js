import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  careerDerivedStateMatches,
  createManualAiRunId,
  deriveSearchTitles,
  hasResolvedRoleLock,
  initialJobSearchLookbackDays,
  normalizeResumeProfileFingerprint,
  prepareMemberRun,
  roleLockMatchesBrief,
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
  changedBriefMemberIds,
  COORDINATOR_BRIEF_CHANGED_NOTE,
  coordinatorQuitDisposition,
  frozenResumeMembers,
  isOwnIncompleteOffer,
} from '../../apps/job-search/src/nodes/jobcoordinator/recovery.js';
import { sanitizeNodesForSave } from '../../shared/src/utils/serializationUtils.js';
import { jobWorkflowNeedsQuitPause, savedWorkflowQuitPausePatch } from '../../shared/src/utils/quitWorkflowPause.js';
import { buildSourceCardElements } from '../../apps/job-search/src/nodes/jobcoordinator/spawnCards.js';
import { admitCoordinatorMembers } from '../../apps/job-search/src/nodes/jobcoordinator/admission.js';
import {
  buildSavingsView, formatMinutes, savingsShouldShow, SAVINGS_HINT_TEXT,
} from '../../apps/job-search/src/nodes/jobcoordinator/savingsView.js';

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
    generateJobQueries: async (args) => { calls.push(['generateJobQueries', args]); return { success: true, queries: { targetRoleQueries: ['Analyst'] }, queryModel: { m: 1 }, canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' }; },
    ...overrides,
  };
  return api;
}

const prepArgs = (data, api, extra = {}) => ({
  data, nodeId: 'm1', careerSnapshotId: A, profile: { locations: [] }, careerData: 'career', resumeFingerprint: FP,
  preferredLocation: 'Toronto', manualAiRunId: 'run', api, ...extra,
});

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
      assert.equal(roleLockMatchesBrief(locked, A), true);
      assert.equal(roleLockMatchesBrief(locked, B), false);
      assert.equal(roleLockMatchesBrief({ ...locked, jobPreferences: 'other' }, A), false);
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
      for (const name of ['deriveSearchTitles', 'roleLockMatchesBrief', 'careerDerivedStateMatches', 'hasResolvedRoleLock',
        'initialJobSearchLookbackDays', 'nextJobSearchWindow', 'createManualAiRunId', 'normalizeResumeProfileFingerprint',
        'terminalFinalizationError', 'terminalResultDisposition']) {
        assert.ok(!source.includes(`function ${name}(`), `${name} must live in jobSearchRunPrep.js`);
      }
    },
  },
  {
    name: 'member prep: an unlocked brief resolves roles under the MEMBER id, then searches the titles with no query-generation call',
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
    name: 'member prep: a plan with no titles generates queries, and cancellation or a replaced snapshot stops it',
    async run() {
      const api = fakeApi({ resolveSearchRoles: async () => ({ success: true, plan: { titles: [] }, roleAudit: null }) });
      const out = await prepareMemberRun(prepArgs(memberData(), api));
      assert.equal(out.titles.length, 0);
      assert.deepEqual(out.flatQueries, ['Analyst']);
      const cancelled = await prepareMemberRun(prepArgs(memberData(), fakeApi(), { isCancelled: () => true }));
      assert.deepEqual(cancelled, { cancelled: true });
      const superseded = await prepareMemberRun(prepArgs(memberData(), fakeApi(), { isCurrent: () => false }));
      assert.deepEqual(superseded, { superseded: true });
      await assert.rejects(prepareMemberRun(prepArgs(memberData(), fakeApi({ resolveSearchRoles: async () => ({ success: false, error: 'nope' }) }))), /nope/);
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
    name: 'job search card: Run is disabled with the reason "Runs through <Coordinator>" while attached, behind the gate',
    async run() {
      const source = fs.readFileSync('apps/job-search/src/nodes/JobSearchNode.jsx', 'utf8');
      assert.ok(source.includes('isJobCoordinatorEnabled(window.electronAPI?.featureFlags)'));
      assert.ok(source.includes('getMemberCoordinatorId(id, state.nodes, state.edges)'));
      assert.ok(source.includes('`Runs through ${attachedCoordinatorLabel}`'));
      assert.ok(source.includes('disabled={!!runsThroughCoordinatorReason}'));
      assert.ok(source.includes('controlsLocked || runsThroughCoordinatorReason ? null'));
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
      assert.ok(node.includes('isJobCoordinatorEnabled(window.electronAPI?.featureFlags)'));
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
    name: 'recovery: a member brief that moved since the run began is reported, and the note text is the design\'s',
    async run() {
      const snapshots = [{ memberId: 'm1', jobPreferences: 'data roles' }, { memberId: 'm2', jobPreferences: 'nurse' }, { memberId: 'm3', jobPreferences: '' }];
      const live = { m1: { jobPreferences: ' data roles ' }, m2: { jobPreferences: 'nurse, night shift' }, m3: { jobPreferences: undefined } };
      assert.deepEqual(changedBriefMemberIds(snapshots, id => live[id]), ['m2']);
      assert.deepEqual(changedBriefMemberIds([{ memberId: 'gone', jobPreferences: 'x' }], () => undefined), ['gone']);
      assert.equal(COORDINATOR_BRIEF_CHANGED_NOTE, 'Resumed with the briefs from when this run started.');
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
      assert.ok(node.includes('Finish with saved') || read('CoordinatorPanels.jsx').includes('Finish with saved listings'));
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
      assert.deepEqual(view.extraCoverageLines, ["Analyst · Toronto: 3 extra matches from the other briefs' queries"]);
      assert.equal(view.overlapLine, '25% of matched listings matched two or more briefs');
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
];
