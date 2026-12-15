// Members with different last-finished dates per platform.
// These pin what the run does with mixed bookmarks: one walk per platform from the earliest start any due member
// needs, a fresh member sitting out, a first-run member (no anchor) never changing another platform's window, and each
// member's own start trimming the shared rows afterwards, so every member equals what it would get alone.
import assert from 'node:assert/strict';
import { applyMemberSettingsDrops, buildCoordinatorContext, memberOutcomeFor } from '../../apps/job-search/electron/ipc/jobs/coordinatorRun.js';
import { authoritativeFreshJobSearchWindow, narrowJobSearchSourceWindows } from '../../apps/job-search/electron/ipc/jobs/collection.js';
import { planMemberCooldowns } from '../../apps/job-search/src/nodes/jobcoordinator/cooldown.js';
import { buildMemberCoveragePatch } from '../../apps/job-search/src/nodes/jobcoordinator/coverage.js';
import { buildCoordinatorSearchPayload, buildMemberSnapshot } from '../../apps/job-search/src/nodes/jobcoordinator/memberSnapshot.js';

const NOW = new Date(2026, 10, 25, 12, 0, 0);
const DAY = 86400000;
const HOUR = 3600000;
const daysAgo = (days) => NOW.getTime() - days * DAY;
const localMidnight = (days) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - days).getTime();
const SNAP = (memberId) => ({ A: 'a', B: 'b', C: 'c', D: 'd', E: 'e', F: 'f', G: '9' }[memberId] || '1').repeat(64);
const PREP = { jobPreferences: '', plan: { version: 1, titles: ['Data Analyst'] }, flatQueries: ['data analyst'], canonicalLocation: 'United States', canonicalCountry: 'US' };

/** Saved member data as a finished solo run leaves it: per-platform bookmarks plus the hub date. */
const bookmarked = (coverage, extra = {}) => {
  const entries = Object.entries(coverage);
  const earliestStart = entries.length ? Math.min(...entries.map(([, entry]) => entry.coverageStartedAt)) : null;
  return {
    preferredLocation: 'Austin, TX',
    canonicalLocation: 'Austin, TX',
    enabledSourceIds: ['linkedin'],
    sourceCoverage: Object.fromEntries(entries.map(([sourceId, entry]) => [sourceId, { runId: 'r0', ...entry }])),
    ...(earliestStart == null ? {} : { lastSearchCoverageStartedAt: earliestStart }),
    ...extra,
  };
};
const mark = (startedDaysAgo, completedDaysAgo) => ({ coverageStartedAt: daysAgo(startedDaysAgo), completedAt: daysAgo(completedDaysAgo) });

async function plan(memberData) {
  const members = Object.entries(memberData).map(([memberId, data]) => ({ memberId, data: { careerSnapshotId: SNAP(memberId), ...data } }));
  return { members, cooldown: await planMemberCooldowns(members, { now: () => NOW }) };
}

/** The Coordinator's run payload for the members that are due on something, as useCoordinatorRun builds it. */
function runPayload({ members, cooldown }) {
  const admitted = members.filter(member => (cooldown.dueByMember[member.memberId] || []).length > 0);
  const built = admitted.map(member => buildMemberSnapshot({
    memberId: member.memberId, data: member.data, careerSnapshotId: SNAP(member.memberId), prep: PREP, now: NOW,
    sourceIds: cooldown.dueByMember[member.memberId],
  }));
  const snapshots = built.map(entry => entry.snapshot);
  const payload = buildCoordinatorSearchPayload({
    coordinatorId: 'coordinator-1', canvasFilePath: '/tmp/none/canvas.json', manualAiRunId: 'run-1',
    identity: { careerSnapshotId: null, profileFingerprint: null }, operationAuthority: null, snapshots,
    initialLookbackDays: Math.max(...built.map(entry => entry.local.lookbackDays || 0)) || null,
  });
  return { payload, snapshots, built };
}

/** What the search-jobs handler turns the request into: the run window and each platform's start. */
function handlerView(payload) {
  const active = authoritativeFreshJobSearchWindow(payload.lastCompletedRunAt, payload.initialLookbackDays, payload.searchWindow, NOW);
  const narrowed = narrowJobSearchSourceWindows(payload.sourceSearchWindows, active, NOW);
  const startFor = (sourceId) => (Object.hasOwn(narrowed, sourceId) ? narrowed[sourceId] : active).startTimestamp;
  return { active, startFor };
}

const row = (n, daysOld, source = 'linkedin') => ({
  title: `Engineer ${n}`, company: `Co ${n}`, location: 'Austin, TX, United States', source,
  url: `https://www.linkedin.com/jobs/view/${1000 + n}`, snippet: 'x'.repeat(220),
  posted: new Date(daysAgo(daysOld)).toISOString(),
});
const ctxFor = (snapshots) => {
  const built = buildCoordinatorContext({
    members: snapshots.map(snapshot => ({ ...snapshot, collectionLimits: { jobsPerPlatform: 50, pagesPerPlatform: 2 } })),
    queries: ['data analyst'], queryLocations: ['Austin, TX'], queryCountries: ['US'], queryMembers: [snapshots.map(snapshot => snapshot.memberId)],
  });
  assert.equal(built.error, undefined);
  return built.ctx;
};

export default [
  {
    name: 'mixed dates: fresh A sits out, B (3 days) and C (20 days) share one linkedin walk from C start',
    async run() {
      const planned = await plan({
        A: bookmarked({ linkedin: mark(1, 0.04) }), // finished an hour ago: inside the 24-hour cooldown
        B: bookmarked({ linkedin: mark(4, 3) }),
        C: bookmarked({ linkedin: mark(21, 20) }),
      });
      assert.deepEqual(planned.cooldown.dueByMember, { A: [], B: ['linkedin'], C: ['linkedin'] });
      assert.deepEqual(planned.cooldown.freshByMember.A.map(entry => entry.sourceId), ['linkedin']);

      const { payload, snapshots } = runPayload(planned);
      assert.deepEqual(snapshots.map(snapshot => snapshot.memberId), ['B', 'C'], 'the fresh member is not in the run');
      assert.deepEqual(payload.enabledSourceIds, ['linkedin']);

      const own = (id) => snapshots.find(snapshot => snapshot.memberId === id).sourceSearchWindows.linkedin.startTimestamp;
      assert.equal(own('B'), localMidnight(4));
      assert.equal(own('C'), localMidnight(21));
      assert.equal(payload.sourceSearchWindows.linkedin.startTimestamp, own('C'), 'one walk, from the earliest start any due member needs');
      assert.equal(payload.searchWindow.startTimestamp, own('C'));
      const view = handlerView(payload);
      assert.equal(view.startFor('linkedin'), own('C'), 'the handler walks linkedin from C start, not wider and not narrower');

      // Rows the shared walk returns; each member's own start decides what it keeps.
      const rows = [row(1, 1), row(2, 3.5), row(3, 10), row(4, 19.5), row(5, 30)];
      const shared = applyMemberSettingsDrops(rows, ctxFor(snapshots), { now: NOW });
      const ctx = ctxFor(snapshots);
      const byMember = (memberId) => rows
        .filter(candidate => !memberOutcomeFor(candidate, ctx, shared.outcomes)[memberId]?.drop)
        .map(candidate => candidate.url);
      const alone = (memberId) => {
        const one = snapshots.filter(snapshot => snapshot.memberId === memberId);
        const result = applyMemberSettingsDrops(rows, ctxFor(one), { now: NOW });
        return result.kept.map(candidate => candidate.url);
      };
      assert.deepEqual(byMember('B'), alone('B'), 'B beside C keeps exactly what B alone keeps');
      assert.deepEqual(byMember('C'), alone('C'), 'C beside B keeps exactly what C alone keeps');
      assert.deepEqual(alone('B'), [rows[0].url, rows[1].url], 'B drops what is older than its own start');
      assert.deepEqual(alone('C'), [rows[0].url, rows[1].url, rows[2].url, rows[3].url]);

      // Commit: each member's bookmark moves only for what it was due on and the run finished.
      const pending = {
        runId: 'run-1', collectionStartedAt: NOW.getTime() - HOUR, collectionCompletedAt: NOW.getTime(), completedSourceIds: ['linkedin'],
        sourceQueryProgress: {}, readKeysBySource: {}, walkCompleteSourceIds: ['linkedin'],
      };
      const patchOf = (memberId) => {
        const data = planned.members.find(member => member.memberId === memberId).data;
        const snapshot = snapshots.find(entry => entry.memberId === memberId);
        return buildMemberCoveragePatch({ memberData: data, memberId, snapshot, local: { locationKey: 'Austin, TX', readContextKey: '' }, pending, completion: { collectionCompletedAt: NOW.getTime(), collectionStartedAt: NOW.getTime() - HOUR }, fullCollection: true });
      };
      for (const memberId of ['B', 'C']) {
        assert.equal(patchOf(memberId).sourceCoverage.linkedin.completedAt, NOW.getTime(), `${memberId} bookmark moved`);
      }
      // A was never a member of the run, so nothing commits for it: its bookmark is unchanged by construction.
      assert.equal(snapshots.some(snapshot => snapshot.memberId === 'A'), false);
    },
  },
  {
    name: 'mixed dates: a due member does not pull a platform it is not due on into the older window, and a fresh platform stays out of its snapshot',
    async run() {
      // B is due on linkedin only (dice is fresh); C is due on both. dice must walk from C alone, linkedin from the older of B and C.
      const planned = await plan({
        B: bookmarked({ linkedin: mark(11, 10), dice: mark(1, 0.04) }, { enabledSourceIds: ['linkedin', 'dice'] }),
        C: bookmarked({ linkedin: mark(4, 3), dice: mark(6, 5) }, { enabledSourceIds: ['linkedin', 'dice'] }),
      });
      assert.deepEqual(planned.cooldown.dueByMember, { B: ['linkedin'], C: ['linkedin', 'dice'] });
      const { payload, snapshots } = runPayload(planned);
      const view = handlerView(payload);
      assert.equal(view.startFor('linkedin'), localMidnight(11));
      assert.equal(view.startFor('dice'), localMidnight(6), 'B fresh dice bookmark (1 day) never shortens or widens dice');
      assert.equal(snapshots.find(snapshot => snapshot.memberId === 'B').sourceSearchWindows.dice, undefined);
    },
  },
  {
    name: 'null anchor: a first-run member does not widen the platforms it is not due on',
    async run() {
      // D has never searched (no bookmarks) and only uses dice; E is bookmarked on linkedin 3 days ago.
      const planned = await plan({
        D: bookmarked({}, { enabledSourceIds: ['dice'] }),
        E: bookmarked({ linkedin: mark(4, 3) }, { enabledSourceIds: ['linkedin'] }),
      });
      const { payload, snapshots } = runPayload(planned);
      assert.equal(snapshots.find(snapshot => snapshot.memberId === 'D').lastCompletedRunAt, null, 'D is a first run');
      assert.equal(payload.lastCompletedRunAt, null, 'the run-level anchor is null while any member has none');
      const view = handlerView(payload);
      assert.equal(view.startFor('dice'), localMidnight(21), 'the first-run member gets its initial lookback');
      assert.equal(view.startFor('linkedin'), localMidnight(4), 'E linkedin is not widened to the first-run lookback');
    },
  },
  {
    name: 'null anchor: a first-run member never shortens an older bookmark either (no days lost for the bookmarked member)',
    async run() {
      // E is 40 days behind on linkedin; D is a first run with a 21-day lookback on dice.
      const planned = await plan({
        D: bookmarked({}, { enabledSourceIds: ['dice'] }),
        E: bookmarked({ linkedin: mark(41, 40) }, { enabledSourceIds: ['linkedin'] }),
      });
      const { payload, snapshots } = runPayload(planned);
      const ownStart = snapshots.find(snapshot => snapshot.memberId === 'E').sourceSearchWindows.linkedin.startTimestamp;
      assert.equal(ownStart, localMidnight(41));
      assert.equal(payload.lastCompletedRunAt, daysAgo(41), 'the run anchor is the bookmarked member anchor when its start is earlier than the first-run lookback');
      const view = handlerView(payload);
      assert.ok(view.startFor('linkedin') <= ownStart, 'E would read from its own start alone, so the run must not start later');
      assert.equal(view.startFor('linkedin'), ownStart);
      assert.equal(view.startFor('dice'), localMidnight(21), 'dice is not widened by E');
    },
  },
  {
    name: 'due plus fresh sharing a pair: the fresh member is not in the run, and the due member result equals its solo result',
    async run() {
      const planned = await plan({
        F: bookmarked({ linkedin: mark(1, 0.04) }, { enabledSourceIds: ['linkedin', 'dice'] }), // linkedin fresh, dice due (never searched)
        G: bookmarked({ linkedin: mark(7, 6) }, { enabledSourceIds: ['linkedin', 'dice'] }), // linkedin due, dice due (never searched)
      });
      assert.deepEqual(planned.cooldown.dueByMember, { F: ['dice'], G: ['linkedin', 'dice'] });
      const { payload, snapshots } = runPayload(planned);
      const byId = Object.fromEntries(snapshots.map(snapshot => [snapshot.memberId, snapshot]));
      assert.deepEqual(byId.F.enabledSourceIds, ['dice'], 'F keeps only the platform it is due on');
      assert.deepEqual(byId.G.enabledSourceIds, ['linkedin', 'dice']);
      // They share the pair (same query and place): one pair, both members.
      assert.deepEqual(payload.queryMembers, [['F', 'G']]);
      const view = handlerView(payload);
      assert.equal(view.startFor('linkedin'), localMidnight(7), 'linkedin walks for G only, from G own start');

      const rows = [row(1, 2, 'linkedin'), row(2, 20, 'linkedin'), row(3, 0.2, 'dice')];
      rows[2].url = 'https://www.dice.com/job-detail/abc-3';
      const ctx = ctxFor(snapshots);
      const together = applyMemberSettingsDrops(rows, ctx, { now: NOW });
      const aloneG = applyMemberSettingsDrops(rows, ctxFor([byId.G]), { now: NOW });
      const dropsOf = (result, memberId, context) => rows.map(candidate => !!memberOutcomeFor(candidate, context, result.outcomes)[memberId]?.drop);
      assert.deepEqual(dropsOf(together, 'G', ctx), dropsOf(aloneG, 'G', ctxFor([byId.G])), 'G beside F drops exactly what G alone drops');
      // F is not due on linkedin: it never takes a linkedin row, as its solo run (cooldown) would not search it.
      assert.equal(dropsOf(together, 'F', ctx)[0], true);
      assert.equal(dropsOf(together, 'F', ctx)[1], true);
      assert.equal(dropsOf(together, 'F', ctx)[2], false, JSON.stringify(memberOutcomeFor(rows[2], ctx, together.outcomes)));
    },
  },
  {
    name: 'hub anchors: a full collection with every participating platform completed advances lastCompletedRunAt',
    async run() {
      const data = { careerSnapshotId: SNAP('B'), ...bookmarked({ linkedin: mark(4, 3), dice: mark(4, 3) }, { enabledSourceIds: ['linkedin', 'dice'], lastCompletedRunAt: daysAgo(3) }) };
      const snapshot = { memberId: 'B', careerSnapshotId: SNAP('B'), enabledSourceIds: ['linkedin', 'dice'], queries: ['data analyst'], searchWindow: { startTimestamp: NOW.getTime() - HOUR } };
      const pending = { runId: 'run-2', collectionStartedAt: NOW.getTime() - HOUR, collectionCompletedAt: NOW.getTime(), completedSourceIds: ['linkedin', 'dice'], sourceQueryProgress: {}, readKeysBySource: {}, walkCompleteSourceIds: ['linkedin', 'dice'] };
      const patch = buildMemberCoveragePatch({ memberData: data, memberId: 'B', snapshot, local: { locationKey: 'Austin, TX', readContextKey: '' }, pending, completion: { collectionCompletedAt: NOW.getTime(), collectionStartedAt: NOW.getTime() - HOUR }, fullCollection: true });
      assert.equal(patch.lastCompletedRunAt, NOW.getTime());
      assert.equal(patch.lastSearchCoverageStartedAt, NOW.getTime() - HOUR);
      assert.deepEqual(patch.searchWindow, snapshot.searchWindow);
      const last = patch.jobSearchDateDiagnostics.at(-1);
      assert.equal(last.reason, 'completion-committed');
    },
  },
  {
    name: 'hub anchors: a participating platform neither completed nor skipped holds the hub anchors, completed bookmarks still advance',
    async run() {
      const data = { careerSnapshotId: SNAP('B'), ...bookmarked({ linkedin: mark(4, 3), dice: mark(4, 3) }, { enabledSourceIds: ['linkedin', 'dice'], lastCompletedRunAt: daysAgo(3), searchWindow: { startTimestamp: daysAgo(4) } }) };
      const snapshot = { memberId: 'B', careerSnapshotId: SNAP('B'), enabledSourceIds: ['linkedin', 'dice'], queries: ['data analyst'], searchWindow: { startTimestamp: NOW.getTime() - HOUR } };
      const pending = { runId: 'run-3', collectionStartedAt: NOW.getTime() - HOUR, collectionCompletedAt: NOW.getTime(), completedSourceIds: ['linkedin'], sourceQueryProgress: {}, readKeysBySource: {}, walkCompleteSourceIds: ['linkedin'] };
      const patch = buildMemberCoveragePatch({ memberData: data, memberId: 'B', snapshot, local: { locationKey: 'Austin, TX', readContextKey: '' }, pending, completion: { collectionCompletedAt: NOW.getTime(), collectionStartedAt: NOW.getTime() - HOUR }, fullCollection: true });
      assert.equal(Object.hasOwn(patch, 'lastCompletedRunAt'), false);
      assert.equal(Object.hasOwn(patch, 'lastSearchCoverageStartedAt'), false);
      assert.equal(Object.hasOwn(patch, 'searchWindow'), false);
      assert.equal(patch.sourceCoverage.linkedin.completedAt, NOW.getTime(), 'completed platform bookmark advances');
      const last = patch.jobSearchDateDiagnostics.at(-1);
      assert.equal(last.reason, 'partial-collection');
      assert.equal(last.collectionDisposition, 'unfinished-sources');
    },
  },
];
