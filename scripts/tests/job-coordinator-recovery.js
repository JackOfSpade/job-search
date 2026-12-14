import assert from 'node:assert/strict';
import {
  applyMemberVerdicts,
  carryUnrunGroups,
  coordinatorRecoveryContextFromInputs,
  groupResumeByLocation,
  indeedGroupEndsResume,
  memberVerdictStamps,
  mergeIndeedGroupResults,
  readCoordinatorRecoveryContext,
  restampMemberVerdicts,
} from '../../apps/job-search/electron/ipc/jobs/coordinatorRecovery.js';

import { resumedFinishedSourceProgressEvents } from '../../apps/job-search/electron/ipc/jobs/resumedSourceProgress.js';

const row = (n, location = 'Austin, TX', extra = {}) => ({ title: `Role ${n}`, company: 'Co', location, source: 'indeed', url: `https://x.test/${n}`, ...extra });
const keyOf = job => job.url;
const us = { memberId: 'm-us', canonicalLocation: 'United States', collectionLimits: { jobsPerPlatform: null } };
const uk = { memberId: 'm-uk', canonicalLocation: 'United Kingdom', collectionLimits: { jobsPerPlatform: null } };

export default [
  {
    name: 'resume: only finished, not-refetched, unblocked sources get an early terminal progress event',
    async run() {
      const caveat = { code: 'scope-caveat', severity: 'info' };
      const events = resumedFinishedSourceProgressEvents({
        nodeId: 'n1',
        selectedSourceIds: ['a', 'b', 'c', 'd', 'e', 'f'],
        priorStatuses: { a: 'done', b: 'skipped', c: 'done', d: 'searching', e: 'done', f: 'done' },
        resumeScope: new Set(['c', 'd']),
        loginBlockedSourceIds: ['e'],
        sourceResults: {
          a: { jobs: [{}, {}, {}], warnings: [caveat] },
          b: { jobs: [] },
          f: { jobs: [{}], warnings: [{ code: 'country-source-skipped' }] },
        },
      });
      assert.deepEqual(events, [
        { nodeId: 'n1', sourceId: 'a', status: 'done', count: 3, warning: caveat, completed: 1, total: 1 },
        { nodeId: 'n1', sourceId: 'b', status: 'skipped', count: 0, completed: 1, total: 1 },
      ]);
    },
  },
  {
    name: 'coordinator recovery: platform and member window apply, and unattributed rows go only to members on that platform',
    async run() {
      const a = { memberId: 'a', canonicalLocation: '', enabledSourceIds: ['linkedin'], collectionLimits: { jobsPerPlatform: 1 } };
      const b = { memberId: 'b', canonicalLocation: '', enabledSourceIds: ['indeed'], collectionLimits: { jobsPerPlatform: null } };
      const out = applyMemberVerdicts([row(1), row(2)], [a, b], { sourceId: 'linkedin' });
      // b never runs LinkedIn: it is no candidate and takes no verdict or cap slot.
      assert.deepEqual(out.jobs[0].members, { a: {} });
      assert.equal(out.jobs.length, 1);
      assert.equal(out.droppedByMember.b, undefined);
      // With attribution, an attributed member that disabled the platform records a platform drop.
      const attributed = applyMemberVerdicts([row(1)], [a, b], { sourceId: 'linkedin', queryMembers: [['a', 'b']], pairIndexesOf: () => [0] });
      assert.deepEqual(attributed.jobs[0].members, { a: {}, b: { drop: 'platform' } });
      // A member's own window drops rows older than it.
      const now = new Date('2026-06-10T00:00:00Z');
      const win = { memberId: 'w', canonicalLocation: '', enabledSourceIds: [], searchWindow: { startTimestamp: Date.parse('2026-06-08T00:00:00Z') } };
      const open = { memberId: 'o', canonicalLocation: '', enabledSourceIds: [] };
      const old = row(3, 'Austin, TX', { posted: '2026-05-01T00:00:00Z' });
      const windowed = applyMemberVerdicts([old], [win, open], { sourceId: 'indeed', now });
      assert.equal(windowed.jobs[0].members.w.drop, 'window');
      assert.deepEqual(windowed.jobs[0].members.o, {});
    },
  },
  {
    name: 'coordinator recovery: a listing returned by two location groups keeps both groups pairs',
    async run() {
      const { readFileSync } = await import('node:fs');
      const src = readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js', import.meta.url), 'utf8');
      assert.match(src, /rowPairs\.set\(pairKey, \[\.\.\.new Set\(\[\.\.\.\(rowPairs\.get\(pairKey\) \|\| \[\]\), \.\.\.group\.queryIndexes\]\)\]\)/);
    },
  },
  {
    name: 'coordinator recovery: no members means no context',
    async run() {
      assert.equal(coordinatorRecoveryContextFromInputs({}), null);
      assert.equal(coordinatorRecoveryContextFromInputs({ members: [] }), null);
      assert.equal(await readCoordinatorRecoveryContext(async () => ({}), '', 'n', 'r'), null);
      const state = { manifest: { runId: 'r1', inputs: { members: [us], queryMembers: [['m-us']], queryLocations: ['United States'] } } };
      assert.equal(await readCoordinatorRecoveryContext(async () => state, '/c.json', 'n', 'other'), null);
      const ctx = await readCoordinatorRecoveryContext(async () => state, '/c.json', 'n', 'r1');
      assert.equal(ctx.members.length, 1);
      assert.deepEqual(ctx.queryLocations, ['United States']);
      assert.equal(await readCoordinatorRecoveryContext(async () => { throw new Error('x'); }, '/c.json', 'n', 'r1'), null);
    },
  },
  {
    name: 'coordinator recovery: a row leaves only when every member drops it',
    async run() {
      const rows = [row(1, 'Toronto, Canada'), row(2, 'Austin, TX')];
      const out = applyMemberVerdicts(rows, [us, uk]);
      assert.equal(out.jobs.length, 1);
      // Toronto is outside both members' countries, Austin outside only the UK one.
      assert.equal(out.jobs.length, 1);
      assert.deepEqual(out.jobs[0].members['m-us'], {});
      assert.equal(out.jobs[0].members['m-uk'].drop, 'country');
      assert.equal(out.jobs[0].url, 'https://x.test/2');
      const onlyUs = applyMemberVerdicts([row(3, 'Toronto, Canada')], [us]);
      assert.equal(onlyUs.jobs.length, 0);
      assert.equal(onlyUs.dropped, 1);
      assert.deepEqual(onlyUs.droppedByMember, { 'm-us': 1 });
    },
  },
  {
    name: 'coordinator recovery: cap counts each member over its own pairs',
    async run() {
      const a = { memberId: 'a', canonicalLocation: '', collectionLimits: { jobsPerPlatform: 1 } };
      const b = { memberId: 'b', canonicalLocation: '', collectionLimits: { jobsPerPlatform: 3 } };
      const rows = [row(1), row(2), row(3)];
      const pairs = { 1: [0], 2: [0], 3: [1] };
      const out = applyMemberVerdicts(rows, [a, b], {
        queryMembers: [['a', 'b'], ['b']],
        pairIndexesOf: r => pairs[r.url.slice(-1)],
      });
      assert.equal(out.jobs.length, 3);
      assert.deepEqual(out.jobs[0].members, { a: {}, b: {} });
      assert.deepEqual(out.jobs[1].members, { a: { drop: 'cap' }, b: {} });
      assert.deepEqual(out.jobs[2].members, { b: {} });
      // Without attribution every member counts as having asked, so a is full after one row.
      const unattributed = applyMemberVerdicts([row(1), row(2), row(3)], [a]);
      assert.equal(unattributed.jobs.length, 1);
    },
  },
  {
    name: 'coordinator recovery: history is a named hook and drops nothing by default',
    async run() {
      const seen = new Set(['https://x.test/1']);
      const rows = [row(1), row(2)];
      assert.equal(applyMemberVerdicts(rows, [us]).jobs.length, 2);
      const hooked = applyMemberVerdicts(rows, [us, uk], { memberHistoryDrop: (r, m) => m.memberId === 'm-us' && seen.has(r.url) });
      // Row 1: us drops by history, uk by country, so it leaves. Row 2: us keeps it.
      assert.equal(hooked.jobs.length, 1);
      assert.equal(hooked.jobs[0].url, 'https://x.test/2');
      const historyOnly = applyMemberVerdicts(rows, [us], { memberHistoryDrop: r => seen.has(r.url) });
      assert.equal(historyOnly.jobs.length, 1);
    },
  },
  {
    name: 'coordinator recovery: stamps survive rebuilt rows',
    async run() {
      const out = applyMemberVerdicts([row(1, 'Austin, TX')], [us]);
      const stamps = memberVerdictStamps(out.jobs, keyOf);
      const rebuilt = [{ ...row(1), title: 'Rewritten' }];
      assert.equal(rebuilt[0].members, undefined);
      assert.deepEqual(restampMemberVerdicts(rebuilt, stamps, keyOf)[0].members, { 'm-us': {} });
      assert.equal(restampMemberVerdicts(rebuilt, null, keyOf), rebuilt);
    },
  },
  {
    name: 'coordinator recovery: Indeed resume walks one run per pair location',
    async run() {
      const resume = {
        queries: ['a', 'b', 'c'], startPages: [0, 2, 0], pageBudgets: [3, 4, 5], queryIndexes: [4, 5, 6],
      };
      const groups = groupResumeByLocation(resume, [undefined, undefined, undefined, undefined, 'Austin', 'Paris', 'Austin']);
      assert.equal(groups.length, 2);
      assert.deepEqual(groups[0], { location: 'Austin', queries: ['a', 'c'], startPages: [0, 0], pageBudgets: [3, 5], queryIndexes: [4, 6] });
      assert.equal(groups[1].location, 'Paris');
      const noBudgets = groupResumeByLocation({ ...resume, pageBudgets: null }, []);
      assert.equal(noBudgets.length, 1);
      assert.equal(noBudgets[0].pageBudgets, null);
    },
  },
  {
    name: 'coordinator recovery: merged group results keep the blocking warning and carry unrun groups',
    async run() {
      const ok = { items: [row(1)], terminalQueryIndexes: [4] };
      const blocked = { items: [row(2)], terminalQueryIndexes: [], warning: { severity: 'block', resumeState: { remainingQueries: ['b'], startPages: [1], queryIndexes: [5] } } };
      const merged = mergeIndeedGroupResults([ok, blocked]);
      assert.equal(merged.items.length, 2);
      assert.equal(merged.warning.severity, 'block');
      assert.deepEqual(merged.terminalQueryIndexes, [4]);
      assert.equal(mergeIndeedGroupResults([ok]), ok);
      assert.equal(indeedGroupEndsResume(blocked), true);
      assert.equal(indeedGroupEndsResume(ok), false);
      const carried = carryUnrunGroups(blocked.warning, [{ queries: ['c'], startPages: [0], pageBudgets: null, queryIndexes: [6] }]);
      assert.deepEqual(carried.resumeState.remainingQueries, ['b', 'c']);
      assert.deepEqual(carried.resumeState.queryIndexes, [5, 6]);
      assert.equal(carryUnrunGroups(blocked.warning, []), blocked.warning);
    },
  },
  {
    name: 'recovery scoring set drops the cross-source duplicate the search dropped, keeping the described copy',
    async run() {
      const { dedupScoringRows } = await import('../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js');
      const text = 'Build and run services for our platform team. '.repeat(20);
      const undescribed = row(1, 'Austin, TX', { source: 'indeed', description: '', url: 'https://x.test/indeed-1' });
      const described = row(1, 'Austin, TX', { source: 'linkedin', description: text, url: 'https://x.test/li-1' });
      const other = row(2);
      const pool = [undescribed, other, described];
      const { jobs, drops } = dedupScoringRows(pool);
      assert.equal(pool.length, 3, 'the input pool is not mutated');
      assert.equal(jobs.length, 2);
      assert.deepEqual(jobs.map(j => j.url).sort(), ['https://x.test/2', 'https://x.test/li-1']);
      assert.equal(drops.length, 1);
    },
  },
  {
    name: 'coordinator Solve and Resume filter by the run window only, as a single search does',
    async run() {
      const now = new Date('2026-06-10T00:00:00Z');
      const run = Date.parse('2026-06-05T00:00:00Z');
      const own = Date.parse('2026-06-09T00:00:00Z');
      const windowed = { memberId: 'w', canonicalLocation: '', enabledSourceIds: [], searchWindow: { startTimestamp: run }, sourceSearchWindows: { google: { startTimestamp: own } } };
      const between = row(5, 'Austin, TX', { source: 'google', posted: '2026-06-07T00:00:00Z' });
      // The platform's own narrower bookmark does not drop it; the member's run window still would.
      assert.deepEqual(applyMemberVerdicts([between], [windowed], { sourceId: 'google', now }).jobs[0].members, { w: {} });
      const older = row(6, 'Austin, TX', { source: 'google', posted: '2026-06-01T00:00:00Z' });
      assert.equal(applyMemberVerdicts([older], [windowed], { sourceId: 'google', now }).jobs.length, 0);
    },
  },
];
