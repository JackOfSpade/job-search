import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  coordinatorLastCompletedRunAt,
  coordinatorRunLimits,
  coordinatorSnapshotSetId,
  coordinatorUnionSources,
  memberRunInputs,
  mergeCoordinatorQueries,
  pairPageLimit,
} from '../../shared/src/utils/jobCoordinatorPlan.js';
import { getCoordinatorMembers, getMemberCoordinatorId } from '../../shared/src/utils/jobCoordinatorTopology.js';
import { isJobSearchRunOwnerType } from '../../shared/src/utils/jobRunOwner.js';
import { withCrossProcessLock } from '../../shared/electron/utils/crossProcessLock.js';
import { coordinatorSeenLookup, coordinatorSeenMatcher, loadCoordinatorHistory, loadSoloSeenHistory, partitionCoordinatorSeen, recordCoordinatorJudged, recordCoordinatorShown, soloSeenRows } from '../../shared/electron/ipc/jobCoordinatorHistory.js';
import { appendJobsHistory, dedupAgainstHistory, historyPathV2ForCanvas } from '../../shared/electron/ipc/jobsHistory.js';
import { createCoordinatorSavingsRecorder } from '../../apps/job-search/electron/ipc/jobs/coordinatorSavings.js';

const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

export default [
  {
    name: 'coordinator plan: queries merge only when text and location both match, keeping who asked',
    async run() {
      const merged = mergeCoordinatorQueries([
        { memberId: 'm1', canonicalLocation: 'Toronto, ON', countryScope: 'Canada', queries: ['Data Analyst', 'Sr. Data Analyst'] },
        { memberId: 'm2', canonicalLocation: 'toronto, on', countryScope: 'Canada', queries: ['data  analyst', 'Senior Data Analyst'] },
        { memberId: 'm3', canonicalLocation: '', countryScope: '', queries: ['Data Analyst'] },
      ]);
      assert.deepEqual(merged.queries, ['Data Analyst', 'Sr. Data Analyst', 'Senior Data Analyst', 'Data Analyst']);
      assert.deepEqual(merged.queryMembers, [['m1', 'm2'], ['m1'], ['m2'], ['m3']]);
      assert.deepEqual(merged.queryLocations, ['Toronto, ON', 'Toronto, ON', 'toronto, on', '']);
    },
  },
  {
    name: 'coordinator plan: limits sum rows, take the deepest pages, and any Auto member makes it Auto',
    async run() {
      const a = { memberId: 'a', collectionLimits: { jobsPerPlatform: 100, pagesPerPlatform: 3 } };
      const b = { memberId: 'b', collectionLimits: { jobsPerPlatform: 50, pagesPerPlatform: 5 } };
      const auto = { memberId: 'c', collectionLimits: { jobsPerPlatform: null, pagesPerPlatform: null } };
      assert.deepEqual(coordinatorRunLimits([a, b]), { jobsPerPlatform: 150, pagesPerPlatform: 5 });
      assert.deepEqual(coordinatorRunLimits([a, auto]), { jobsPerPlatform: null, pagesPerPlatform: null });
      assert.equal(pairPageLimit([a, b], ['a']), 3);
      assert.equal(pairPageLimit([a, b], ['a', 'b']), 5);
      assert.equal(pairPageLimit([a, auto], ['a', 'c']), null);
    },
  },
  {
    name: 'coordinator plan: snapshot-set id, union sources, earliest anchor and Board run inputs',
    async run() {
      const members = [
        { memberId: 'x', careerSnapshotId: B, enabledSourceIds: ['indeed', 'dice'], lastCompletedRunAt: 200, jobPreferences: 'p' },
        { memberId: 'y', careerSnapshotId: A, enabledSourceIds: ['dice', 'linkedin'], lastCompletedRunAt: 100 },
        { memberId: 'z', careerSnapshotId: A, enabledSourceIds: [], lastCompletedRunAt: 300 },
      ];
      assert.equal(coordinatorSnapshotSetId(members, sha), sha(`${A}\n${B}`));
      assert.deepEqual(coordinatorUnionSources(members), ['indeed', 'dice', 'linkedin']);
      assert.equal(coordinatorLastCompletedRunAt(members), 100);
      assert.equal(coordinatorLastCompletedRunAt([...members, { memberId: 'w' }]), null, 'a first-run member means a full lookback');
      assert.equal(memberRunInputs(members).x.jobPreferences, 'p');
    },
  },
  {
    name: 'coordinator topology: members are Job Searches joined by an edge either way; owners include the Coordinator',
    async run() {
      const nodes = [
        { id: 'c', type: 'jobcoordinator' }, { id: 'h1', type: 'jobhub' }, { id: 'h2', type: 'jobhub' },
        { id: 'b', type: 'jobboardlink' },
      ];
      const edges = [{ source: 'c', target: 'h1' }, { source: 'h2', target: 'c' }, { source: 'c', target: 'b' }, { source: 'h1', target: 'c' }];
      assert.deepEqual(getCoordinatorMembers('c', nodes, edges), ['h1', 'h2']);
      assert.equal(getMemberCoordinatorId('h2', nodes, edges), 'c');
      assert.equal(getMemberCoordinatorId('b', nodes, edges), null);
      assert.equal(isJobSearchRunOwnerType('jobcoordinator'), true);
      assert.equal(isJobSearchRunOwnerType('jobboard'), false);
    },
  },
  {
    name: 'cross-process lock: one holder at a time, and a dead owner\'s lock is taken over',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xproc-lock-'));
      const lock = path.join(dir, 'x.lock');
      try {
        const order = [];
        await Promise.all([1, 2, 3].map(n => withCrossProcessLock(lock, async () => {
          order.push(`in${n}`);
          await new Promise(r => setTimeout(r, 20));
          order.push(`out${n}`);
        }, { pollMs: 5 })));
        for (let i = 0; i < order.length; i += 2) assert.equal(order[i].slice(2), order[i + 1].slice(3), `holders must not overlap: ${order}`);
        assert.equal(fs.existsSync(lock), false, 'the lock is released');
        fs.writeFileSync(lock, JSON.stringify({ pid: 999999999, t: Date.now(), token: 'dead' }));
        assert.equal(await withCrossProcessLock(lock, async () => 'ran', { pollMs: 5, timeoutMs: 500 }), 'ran');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },

  {
    name: 'coordinator history: a shown listing is skipped for every member; a judged one for any member whose current key matches the judging key',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-history-'));
      const canvas = path.join(dir, 'canvas.json');
      fs.writeFileSync(canvas, '{}');
      try {
        const listing = { source: 'indeed', company: 'Acme', title: 'Data Analyst', location: 'Austin, TX', url: 'https://www.indeed.com/viewjob?jk=1' };
        const other = { ...listing, title: 'Carpenter', url: 'https://www.indeed.com/viewjob?jk=2' };
        const a = { memberId: 'A', jobPreferences: 'a', jobPreferencePlan: { titles: ['Data Analyst'] }, countryScope: 'US', canonicalLocation: '' };
        const b = { memberId: 'B', jobPreferences: 'b', jobPreferencePlan: { titles: ['Carpenter'] }, countryScope: 'US', canonicalLocation: '' };
        const shownByA = { ...listing, title: 'Welder', url: 'https://www.indeed.com/viewjob?jk=3' };
        await recordCoordinatorJudged(canvas, [{ job: listing, member: b, kind: 'role' }]);
        await recordCoordinatorShown(canvas, [{ job: shownByA, member: a }]);
        let history = await loadCoordinatorHistory(canvas);
        // B's judged row counts only for a member whose current key equals B's; A's key differs.
        assert.deepEqual(coordinatorSeenMatcher([a, b], history)(listing), { seen: false, unseenMembers: ['A'] });
        assert.deepEqual(coordinatorSeenMatcher([b], history)(listing), { seen: true, unseenMembers: [] });
        assert.deepEqual(coordinatorSeenMatcher([a], history)(listing), { seen: false, unseenMembers: ['A'] });
        const bTwin = { ...b, memberId: 'B2' };
        assert.deepEqual(coordinatorSeenMatcher([b, bTwin], history)(listing), { seen: true, unseenMembers: [] }, 'same criteria, another card: same verdict');
        // A's shown row counts for every member, A's own brief or not.
        assert.deepEqual(coordinatorSeenMatcher([a, b], history)(shownByA), { seen: true, unseenMembers: [] });
        assert.deepEqual(coordinatorSeenMatcher([b], history)(shownByA), { seen: true, unseenMembers: [] });
        const extraLocation = { ...b, memberId: 'C#ca', countryScope: 'CA', canonicalLocation: 'Toronto, ON' };
        assert.deepEqual(coordinatorSeenMatcher([extraLocation], history)(shownByA), { seen: true, unseenMembers: [] }, 'a card#ca member sees another card\'s shown row');
        assert.deepEqual(coordinatorSeenMatcher([extraLocation], history)(listing), { seen: true, unseenMembers: [] }, 'same role criteria on a card#ca member: same verdict');
        const otherCriteria = { ...extraLocation, jobPreferencePlan: { titles: ['Welder'] } };
        assert.deepEqual(coordinatorSeenMatcher([otherCriteria], history)(listing), { seen: false, unseenMembers: ['C#ca'] }, 'different criteria: B\'s judged row does not count');
        assert.deepEqual(coordinatorSeenMatcher([a, b], history)(other).unseenMembers.sort(), ['A', 'B']);
        // B edits its titles: its old role verdict no longer counts.
        const bEdited = { ...b, jobPreferencePlan: { titles: ['Carpenter', 'Data Analyst'] } };
        assert.deepEqual(coordinatorSeenMatcher([a, bEdited], history)(listing).unseenMembers.sort(), ['A', 'B']);
        const parts = partitionCoordinatorSeen([listing, other], [a, bEdited], history);
        assert.equal(parts.removed.length, 0, 'a listing one member has not seen stays in the run');
        // A legacy brief-less row counts for every member.
        await appendJobsHistory(canvas, [other]);
        history = await loadCoordinatorHistory(canvas);
        assert.equal(coordinatorSeenMatcher([a, bEdited], history)(other).seen, true);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },

  {
    name: 'coordinator history: one lookup over a loaded history answers every listing as a fresh matcher would, whoever is asked and however',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-history-lookup-'));
      const canvas = path.join(dir, 'canvas.json');
      fs.writeFileSync(canvas, '{}');
      try {
        const shown = { source: 'indeed', company: 'Acme', title: 'Data Analyst', location: 'Austin, TX', url: 'https://www.indeed.com/viewjob?jk=21' };
        const judged = { ...shown, title: 'Carpenter', url: 'https://www.indeed.com/viewjob?jk=22' };
        const legacy = { ...shown, title: 'Welder', url: 'https://www.indeed.com/viewjob?jk=23' };
        const fresh = { ...shown, title: 'Plumber', url: 'https://www.indeed.com/viewjob?jk=24' };
        const a = { memberId: 'A', jobPreferences: 'a', jobPreferencePlan: { titles: ['Data Analyst'] }, countryScope: 'US', canonicalLocation: '' };
        const b = { memberId: 'B', jobPreferences: 'b', jobPreferencePlan: { titles: ['Carpenter'] }, countryScope: 'US', canonicalLocation: '' };
        const aEdited = { ...a, jobPreferencePlan: { titles: ['Data Analyst', 'Carpenter'] } };
        await recordCoordinatorShown(canvas, [{ job: shown, member: a }]);
        await recordCoordinatorJudged(canvas, [{ job: judged, member: a, kind: 'role' }, { job: judged, member: b, kind: 'preference' }]);
        await appendJobsHistory(canvas, [legacy]);
        const history = await loadCoordinatorHistory(canvas);
        const lookup = coordinatorSeenLookup(history);
        const questions = [
          [[a, b], undefined], [[a, b], { shownOnly: true }], [[a, b], { judgedKinds: ['role'] }],
          [[aEdited, b], undefined], [[aEdited], { judgedKinds: ['role'] }], [[b], { shownOnly: true }], [[], undefined],
        ];
        // Asked twice over, in an order that makes each question reuse what an earlier one built.
        for (let round = 0; round < 2; round += 1) {
          for (const [members, options] of questions) {
            for (const job of [shown, judged, legacy, fresh]) {
              assert.deepEqual(lookup(job, members, options), coordinatorSeenMatcher(members, history, options)(job).unseenMembers,
                `${members.map(member => member.memberId).join('+')} ${JSON.stringify(options || {})} ${job.title}`);
            }
          }
        }
        // The cases the reuse must keep apart: the same member under edited preferences, and the same members asked differently.
        assert.deepEqual(lookup(judged, [a], { judgedKinds: ['role'] }), []);
        assert.deepEqual(lookup(judged, [aEdited], { judgedKinds: ['role'] }), ['A']);
        assert.deepEqual(lookup(judged, [a, b], { shownOnly: true }).sort(), ['A', 'B']);
        assert.deepEqual(lookup(judged, [a, b]), []);
        assert.deepEqual(lookup(legacy, [a, b], { shownOnly: true }), [], 'a legacy row counts for every member');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },

  {
    name: 'coordinator history: shown rows count for every member whatever its preferences say now; judged rows stay key-matched; a solo run reads every shown row',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-history-solo-'));
      const canvas = path.join(dir, 'canvas.json');
      fs.writeFileSync(canvas, '{}');
      try {
        const shown = { source: 'indeed', company: 'Acme', title: 'Data Analyst', location: 'Austin, TX', url: 'https://www.indeed.com/viewjob?jk=11' };
        const judged = { ...shown, title: 'Carpenter', url: 'https://www.indeed.com/viewjob?jk=12' };
        const a = { memberId: 'A', jobPreferences: 'a', jobPreferencePlan: { titles: ['Data Analyst'] }, countryScope: 'US', canonicalLocation: '' };
        const b = { memberId: 'B', jobPreferences: 'b', jobPreferencePlan: { titles: ['Carpenter'] }, countryScope: 'US', canonicalLocation: '' };
        await recordCoordinatorShown(canvas, [{ job: shown, member: a }]);
        await recordCoordinatorJudged(canvas, [{ job: judged, member: a, kind: 'role' }]);
        const history = await loadCoordinatorHistory(canvas);
        const aEdited = { ...a, jobPreferences: 'a, now different', jobPreferencePlan: { titles: ['Data Analyst', 'Analyst'], summary: 'new' } };
        assert.equal(coordinatorSeenMatcher([aEdited], history)(shown).seen, true, 'a preferences edit does not re-show it');
        assert.equal(coordinatorSeenMatcher([aEdited], history)(judged).seen, false, 'a judged row follows its key');
        assert.equal(coordinatorSeenMatcher([a], history)(judged).seen, true);
        assert.equal(coordinatorSeenMatcher([aEdited, b], history)(shown).seen, true, 'another brief\'s shown row counts for every member');
        assert.equal(coordinatorSeenMatcher([b], history)(judged).seen, false, 'a judged row of another brief with a different key does not count');
        // A solo run of any node sees every shown row (not the judged one).
        const soloA = await loadSoloSeenHistory(canvas, 'A');
        assert.deepEqual(dedupAgainstHistory([shown, judged], soloA).kept, [judged]);
        assert.deepEqual(dedupAgainstHistory([shown, judged], await loadSoloSeenHistory(canvas, 'B')).kept, [judged]);
        assert.deepEqual(soloSeenRows(history, 'A').length, 1);
        assert.deepEqual(soloSeenRows(history, ''), history.legacy);
        await appendJobsHistory(canvas, [judged]);
        assert.equal((await loadSoloSeenHistory(canvas, 'B')).length, 2, 'legacy rows and every shown row are included');
        assert.equal(soloSeenRows(history, 'zzz').length, 1, 'a node that wrote nothing still gets every shown row');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'a solo history read with no v2 file takes no v2 lock and writes no lock files',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-history-nov2-'));
      const canvas = path.join(dir, 'canvas.json');
      fs.writeFileSync(canvas, '{}');
      try {
        const row = { source: 'indeed', company: 'Acme', title: 'Data Analyst', location: 'Austin, TX', url: 'https://www.indeed.com/viewjob?jk=21' };
        await appendJobsHistory(canvas, [row]);
        const v2Path = historyPathV2ForCanvas(canvas);
        assert.equal(fs.existsSync(v2Path), false);
        // Another process holds the v2 lock: a read that took it would wait; this one must not.
        fs.writeFileSync(`${v2Path}.lock`, JSON.stringify({ pid: process.pid, t: Date.now(), token: 'held' }));
        const started = Date.now();
        const rows = await loadSoloSeenHistory(canvas, 'A');
        assert.ok(Date.now() - started < 2000, 'no wait on the v2 lock');
        assert.equal(rows.length, 1);
        assert.equal(fs.existsSync(v2Path), false, 'no v2 file is created by a read');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'coordinator plan: a valid empty member plan reaches the Board as an empty plan, not null',
    async run() {
      const out = memberRunInputs([
        { memberId: 'e', jobPreferences: 'x', jobPreferencePlan: null, jobPreferencesInterpretation: null },
        { memberId: 'f', jobPreferences: 'x', jobPreferencePlan: null, jobPreferencesInterpretation: { titles: ['T'] } },
        { memberId: 'g', jobPreferences: 'x', jobPreferencePlan: { titles: ['U'] } },
      ]);
      assert.deepEqual(out.e.jobPreferencePlan, { version: 1, summary: '', direction: { summary: '', roleDirections: [], avoidDirections: [], explorationEnabled: false }, softPreferences: [], strictRequirements: [], warnings: [], settingConflicts: [], titles: [] });
      assert.deepEqual(out.f.jobPreferencePlan.titles, ['T']);
      assert.deepEqual(out.g.jobPreferencePlan.titles, ['U']);
    },
  },
  {
    name: 'coordinator savings: shared opens count once, each member is credited only its own reach, extras and overlap are reported',
    async run() {
      // Pair 0: both members asked. Pair 1: only A. Pair 2: only B.
      const ctx = {
        members: [
          { memberId: 'A', collectionLimits: { jobsPerPlatform: null, pagesPerPlatform: null } },
          { memberId: 'B', collectionLimits: { jobsPerPlatform: 1, pagesPerPlatform: 1 } },
        ],
        pairMembers: [['A', 'B'], ['A'], ['B']],
        titleGroups: [{ key: 'ga', memberIds: ['A'] }, { key: 'gb', memberIds: ['B'] }],
      };
      const row = (n, pairs, roleScreens = {}) => ({ title: `T${n}`, company: 'C', location: 'L', url: `https://www.glassdoor.com/job-listing/x?jl=${n}`, pairIndexes: pairs, roleScreens });
      const rec = createCoordinatorSavingsRecorder(ctx);
      rec.recordPage({ sourceId: 'glassdoor', page: 1, jobs: [row(1, [0]), row(2, [0], { B: { outcome: 'mismatch' } })] });
      rec.recordPage({ sourceId: 'glassdoor', page: 2, jobs: [row(3, [0])] });
      rec.recordPage({ sourceId: 'glassdoor', page: 1, jobs: [row(4, [1], { A: { outcome: 'mismatch' } })] });
      const g = rec.summary({ complete: true }).platforms.glassdoor;
      assert.equal(g.detailActual, 4);
      // A alone: rows 1, 2, 3 (its pairs, not rejected) = 3. B alone: rows 1, 3 but capped at 1 = 1.
      assert.equal(g.detailSolo, 4);
      // Row 4 was opened only for B (A rejected it), and B never asked for pair 1.
      assert.equal(g.extraDetail, 1);
      // Pages: pair 0 returned 2, pair 1 returned 1. A alone: 2 + 1. B alone: min(1, 2).
      assert.equal(g.resultsPagesActual, 3);
      assert.equal(g.resultsPagesSolo, 4);
      rec.recordScreened([
        { ...row(1, [0]), source: 'glassdoor', roleScreens: { A: { outcome: 'match' }, B: { outcome: 'match' } } },
        { ...row(4, [1]), source: 'glassdoor', roleScreens: { A: { outcome: 'mismatch' }, B: { outcome: 'match' } } },
      ]);
      const sum = rec.summary({ complete: true });
      assert.deepEqual(sum.extraCoverage, { A: 0, B: 1 });
      assert.deepEqual(sum.overlap, { passedListings: 2, multiMember: 1, share: 0.5 });
      assert.equal(sum.hint, false);
      assert.ok(sum.extraAiLines >= 1);
      assert.equal(sum.complete, true);
    },
  },

  {
    name: 'coordinator savings: a pair whose copy the dedup dropped still gets its page and its stake; a title-less member passes',
    async run() {
      const ctx = {
        members: [{ memberId: 'A', collectionLimits: {} }, { memberId: 'B', collectionLimits: {} }],
        pairMembers: [['A'], ['B']],
        titleGroups: [{ key: 'ga', memberIds: ['A'] }],
      };
      const card = { title: 'Engineer', company: 'C', location: 'L', url: 'https://www.indeed.com/viewjob?jk=0000000000000001' };
      const rec = createCoordinatorSavingsRecorder(ctx);
      rec.recordSighting({ sourceId: 'indeed', queryIndex: 0, page: 1, jobs: [card] });
      rec.recordPage({ sourceId: 'indeed', page: 1, jobs: [{ ...card, pairIndexes: [0] }] });
      // Pair 1 showed the same card; the dedup kept it from staging there.
      rec.recordSighting({ sourceId: 'indeed', queryIndex: 1, page: 1, jobs: [card] });
      const g = rec.summary({ complete: true }).platforms.indeed;
      assert.equal(g.resultsPagesActual, 2);
      assert.equal(g.detailActual, 1);
      assert.equal(g.detailSolo, 2, 'A and B alone would each have opened it');
      assert.equal(g.extraDetail, 0);
      // B has no titles: no verdict, not dropped, so it passed.
      rec.recordScreened([{ ...card, source: 'indeed', pairIndexes: [0], roleScreens: { A: { outcome: 'match' } } }]);
      const sum = rec.summary({ complete: true });
      assert.equal(sum.overlap.multiMember, 1);
      // A member whose settings dropped the row did not pass it.
      const rec2 = createCoordinatorSavingsRecorder(ctx);
      rec2.recordScreened([{ ...card, source: 'indeed', pairIndexes: [0], roleScreens: { A: { outcome: 'match' } } }], (_job, memberId) => memberId === 'B');
      assert.equal(rec2.summary().overlap.multiMember, 0);
    },
  },
  {
    name: 'soloSeenRows returns every shown row for any member id, including a card#ca pass, and legacy only without a node id',
    async run() {
      const row = (brief, url) => ({ brief, state: 'shown', seen_date: '2024-01-01', source: 'indeed', company: 'Acme', title: 'T', location: 'L', url });
      const history = { legacy: [], v2: [row('card', 'u0'), row('card#ca', 'u1')] };
      assert.deepEqual(soloSeenRows(history, 'card#ca').map(r => r.url), ['u0', 'u1']);
      assert.deepEqual(soloSeenRows(history, 'card').map(r => r.url), ['u0', 'u1']);
      assert.deepEqual(soloSeenRows({ legacy: [], v2: [{ ...history.v2[0], state: 'judged', briefKey: 'k' }] }, 'card'), [], 'judged rows stay out');
      assert.deepEqual(soloSeenRows(history), []);
    },
  },
  {
    // A resume rebuilds the members from the manifest, never from the card:
    // both passes of a two-location card keep their own location and country.
    name: 'a resume rebuilds both passes of a two-location card with their own location and searchCountry',
    async run() {
      const { buildResumePayload, frozenResumeMembers, changedPreferencesMemberIds } = await import('../../apps/job-search/src/nodes/jobcoordinator/recovery.js');
      const base = { careerSnapshotId: A, jobPreferences: '', jobPreferencePlan: null, queries: ['data analyst'], collectionLimits: { jobsPerPlatform: 5, pagesPerPlatform: 2 }, enabledSourceIds: ['indeed'], profileFingerprint: null };
      const members = [
        { ...base, memberId: 'card1', canonicalLocation: 'Austin, TX', countryScope: 'US', rawLocation: 'Austin, TX', searchCountry: 'US' },
        { ...base, memberId: 'card1#ca', canonicalLocation: 'Toronto, Canada', countryScope: 'CA', rawLocation: 'Toronto, Canada', searchCountry: 'CA' },
      ];
      const offer = { runId: 'run-1', members };
      const snapshots = frozenResumeMembers(offer, { memberSnapshots: [] });
      assert.deepEqual(snapshots, members);
      const { payload } = await buildResumePayload({ coordinatorId: 'coord', canvasFilePath: '/x', manualAiRunId: 'ai', offer, snapshots });
      assert.deepEqual(payload.members.map(m => [m.memberId, m.canonicalLocation, m.searchCountry]),
        [['card1', 'Austin, TX', 'US'], ['card1#ca', 'Toronto, Canada', 'CA']]);
      assert.deepEqual(payload.queryLocations, ['Austin, TX', 'Toronto, Canada']);
      assert.deepEqual(payload.queryCountries, ['US', 'CA']);
      assert.deepEqual(payload.queryMembers, [['card1'], ['card1#ca']]);
      // Preference changes are looked up on the card, not on the composite id.
      const looked = [];
      assert.deepEqual(changedPreferencesMemberIds(members, (id) => { looked.push(id); return { jobPreferences: '' }; }), []);
      assert.deepEqual(looked, ['card1', 'card1']);
    },
  },
];
