// One career data per Job Search Coordinator: the copy rule, the saved-canvas
// migration, run admission, the bug report and the redaction.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMemberCareerCopyPatch,
  careerReplacedNote,
  careerSourceNote,
  coordinatorCareerDropVerdict,
  coordinatorCareerOf,
  decideCareerSourceChange,
  resolveCareerSources,
  coordinatorCareerState,
  memberCareerOf,
  migrateCoordinatorCareerInput,
  planCoordinatorCareer,
} from '../../shared/src/utils/jobCoordinatorCareer.js';
import { CURRENT_SCHEMA_VERSION, runNodeMigrations } from '../../shared/src/utils/serializationUtils.js';
import { admitCoordinatorMembers, coordinatorCareerRefusal } from '../../apps/job-search/src/nodes/jobcoordinator/admission.js';
import { careerChangeRefusal, ownCareerMembers } from '../../shared/src/utils/jobCoordinatorCareer.js';
import { buildJobCoordinatorReport, coordinatorCareerLines } from '../../shared/electron/ipc/bugReport/jobCoordinatorSnapshot.js';
import { redactNodeForIssueReport } from '../../shared/src/utils/issueReportRedaction.js';
import { cloneNode, NODE_FACTORIES } from '../../shared/src/utils/nodeFactory.js';
import { reportCorrelationDigest } from '../../shared/electron/ipc/bugReport/helpers.js';
import { buildHubHoverState, fileSupportedByHub } from '../../shared/src/utils/hubNodeDrop.js';
import { careerInputsFingerprint } from '../../shared/electron/ipc/jobs/careerInput.js';
import crypto from 'node:crypto';
import { approvedCareerEvidenceCatalog, buildCareerSourceCorpus, careerDataFromCareerSnapshot, compileAuditedCareerSnapshot, verbatimCareerTranscriptionAuditReceipt } from '../../shared/electron/ipc/careerSnapshot.js';
import { careerProfileContentFingerprint, careerProfileFingerprint, legacyProfileFromApprovedSnapshot } from '../../shared/electron/ipc/jobs/careerInput.js';
import { buildCareerReplacementPatch, holdCareerReplacementPatch, planCoordinatorCareerDrop } from '../../shared/src/utils/jobCoordinatorCareerDrop.js';
import { approvedCareerAfterCompile, careerBindingBeforeRecompile, careerChangeReasonText, careerCompileReuseText } from '../../shared/src/utils/jobCoordinatorCareer.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

function approvedMember(snapshotId, generation, extra = {}) {
  return {
    hubState: 'empty',
    jobPreferences: 'data roles',
    preferredLocation: 'Toronto, ON',
    searchLocation: { kind: 'place', text: 'Toronto, ON' },
    enabledSourceIds: ['linkedin'],
    collectionLimits: { jobsPerPlatform: 50, pagesPerPlatform: 2 },
    inputLocked: true,
    careerSnapshotId: snapshotId,
    careerImportGeneration: generation,
    careerImportCompilation: { version: 1, status: 'approved', generation, careerSnapshotId: snapshotId, attemptId: `x-${generation}` },
    resumeProfile: { skills: [`skill-${generation}`] },
    careerData: `career text ${generation}`,
    resumeFingerprint: `fp-${generation}`,
    careerFilePaths: [`/files/${generation}/resume.md`],
    // Derived from this member's own career: must not survive a replacement.
    queries: ['old query'],
    jobPreferencePlan: { titles: ['Old'] },
    jobAnalysisClearedAt: 123,
    ...extra,
  };
}

function coordinatorCareer(snapshotId, generation = 'gc') {
  return {
    status: 'approved', source: 'drop', sourceMemberId: null, snapshotId, generation,
    compilation: { version: 1, status: 'approved', generation, careerSnapshotId: snapshotId, attemptId: 'ac' },
    profile: { skills: ['coord'] }, careerData: 'coordinator career', summary: 'coord', fingerprint: 'fp-c',
    context: null, filePaths: ['/files/c/resume.md'], fileNames: ['resume.md'], at: 1,
  };
}

const member = (memberId, data) => ({ memberId, data });

export default [
  {
    name: 'coordinator career: a member\'s approved career data is read only with its receipt and profile',
    async run() {
      assert.equal(memberCareerOf(approvedMember(A, 'g1')).snapshotId, A);
      assert.equal(memberCareerOf(approvedMember(A, 'g1', { resumeProfile: null })), null);
      assert.equal(memberCareerOf(approvedMember(A, 'g1', { careerImportGeneration: 'other' })), null);
      assert.equal(memberCareerOf({}), null);
      assert.equal(coordinatorCareerState({}), 'none');
      assert.equal(coordinatorCareerState({ career: null }), 'none');
      assert.equal(coordinatorCareerState({ career: { status: 'compiling' } }), 'compiling');
      assert.equal(coordinatorCareerState({ career: { status: 'failed' } }), 'failed');
      assert.equal(coordinatorCareerState({ career: coordinatorCareer(A) }), 'approved');
      // An approved record whose receipt names another snapshot is not trusted.
      assert.equal(coordinatorCareerOf({ career: { ...coordinatorCareer(A), snapshotId: B } }), null);
    },
  },
  {
    name: 'coordinator career: with none of its own it takes the snapshot most members hold, ties by edge order, and records the replaced ones',
    async run() {
      const plan = planCoordinatorCareer({
        coordinatorId: 'c1',
        coordinatorData: { hubState: 'empty' },
        members: [member('m1', approvedMember(A, 'g1')), member('m2', approvedMember(B, 'g2')), member('m3', approvedMember(B, 'g3'))],
        now: 1000,
      });
      assert.equal(plan.adoptedFromMemberId, 'm2', 'B is held by two members');
      assert.equal(plan.coordinatorPatch.career.snapshotId, B);
      assert.equal(plan.coordinatorPatch.career.source, 'member');
      assert.equal(plan.coordinatorPatch.career.sourceMemberId, 'm2');
      assert.deepEqual(plan.replaced.map(entry => [entry.memberId, entry.replacedSnapshotId, entry.keptSnapshotId, entry.reason]), [['m1', A, B, 'members-differed']]);
      assert.deepEqual(plan.replaced[0].replacedFileNames, ['resume.md']);
      assert.deepEqual(plan.coordinatorPatch.careerReplaced, plan.replaced);
      // m1 gets the full copy: the derived state of its old career is cleared, its analysis watermark is not touched.
      const m1 = plan.memberPatches.m1;
      assert.equal(m1.careerSnapshotId, B);
      assert.equal(m1.careerImportGeneration, 'g2');
      assert.equal(m1.careerData, 'career text g2');
      assert.equal(m1.queries, null);
      assert.equal(m1.jobPreferencePlan, null);
      assert.equal('jobAnalysisClearedAt' in m1, false);
      assert.equal(m1.careerFromCoordinatorId, 'c1');
      // m3 already holds B: it keeps what it derived, only its receipt is re-bound to the Coordinator's.
      assert.deepEqual(Object.keys(plan.memberPatches.m3).sort(), ['careerFromCoordinatorId', 'careerImportCompilation', 'careerImportGeneration', 'inputLocked']);
      assert.equal(plan.memberPatches.m3.careerImportGeneration, 'g2');
      // m2 (the one taken from) is marked as carrying the Coordinator's copy.
      assert.equal(plan.memberPatches.m2.careerFromCoordinatorId, 'c1');

      const tie = planCoordinatorCareer({
        coordinatorId: 'c1', coordinatorData: {},
        members: [member('m1', approvedMember(A, 'g1')), member('m2', approvedMember(B, 'g2'))],
      });
      assert.equal(tie.adoptedFromMemberId, 'm1', 'a tie goes to the first member in edge order');
    },
  },
  {
    name: 'coordinator career: applying the plan converges, and a Coordinator with career data replaces a different member copy',
    async run() {
      const coordinatorData = { hubState: 'done', career: coordinatorCareer(C) };
      const members = { m1: approvedMember(A, 'g1'), m2: approvedMember(C, 'g9') };
      const plan = planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData, members: Object.entries(members).map(([id, data]) => member(id, data)), now: 5 });
      assert.equal(plan.adoptedFromMemberId, null);
      assert.deepEqual(plan.replaced.map(entry => [entry.memberId, entry.reason]), [['m1', 'coordinator-career']]);
      assert.deepEqual(plan.coordinatorPatch, { careerReplaced: plan.replaced });
      for (const [id, patch] of Object.entries(plan.memberPatches)) members[id] = { ...members[id], ...patch };
      const again = planCoordinatorCareer({
        coordinatorId: 'c1', coordinatorData: { ...coordinatorData, ...plan.coordinatorPatch },
        members: Object.entries(members).map(([id, data]) => member(id, data)),
      });
      assert.deepEqual(again.memberPatches, {}, 'nothing left to copy');
      assert.equal(again.coordinatorPatch, null);
      assert.equal(memberCareerOf(members.m1).snapshotId, C);
      assert.equal(memberCareerOf(members.m2).generation, 'gc');
    },
  },
  {
    name: 'coordinator career: nothing is copied while the Coordinator runs or compiles, busy members wait, and a cleared copy is never taken back',
    async run() {
      const members = [member('m1', approvedMember(A, 'g1'))];
      for (const hubState of ['queued', 'interpreting-preferences', 'querying', 'searching']) {
        const plan = planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData: { hubState, career: coordinatorCareer(C) }, members });
        assert.deepEqual(plan.memberPatches, {}, hubState);
      }
      for (const status of ['compiling', 'failed']) {
        const plan = planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData: { career: { status } }, members });
        assert.deepEqual(plan.memberPatches, {}, status);
        assert.equal(plan.coordinatorPatch, null, status);
      }
      const busy = planCoordinatorCareer({
        coordinatorId: 'c1', coordinatorData: { career: coordinatorCareer(C) },
        members: [member('m1', approvedMember(A, 'g1', { hubState: 'parsing' })), member('m2', approvedMember(A, 'g2', { locked: true }))],
      });
      assert.deepEqual(busy.skippedBusy, ['m1', 'm2']);
      assert.deepEqual(busy.memberPatches, {});
      assert.deepEqual(busy.replaced, [], 'nothing is recorded as replaced until it is');
      // A Coordinator that cleared its career data does not take its own old copy back from a member.
      const cleared = planCoordinatorCareer({
        coordinatorId: 'c1', coordinatorData: { career: null },
        members: [member('m1', approvedMember(C, 'gc', { careerFromCoordinatorId: 'c1' }))],
      });
      assert.equal(cleared.adoptedFromMemberId, null);
      assert.deepEqual(cleared.memberPatches, {});
    },
  },
  {
    name: 'coordinator career: the saved-canvas migration (v14) gives each Coordinator one career data, nested levels too, and is idempotent',
    async run() {
      assert.ok(CURRENT_SCHEMA_VERSION >= 14);
      const nodes = [
        { id: 'c1', type: 'jobcoordinator', data: { hubState: 'done', lastRunSummary: { runId: 'r' } } },
        { id: 'm1', type: 'jobhub', data: approvedMember(A, 'g1') },
        { id: 'm2', type: 'jobhub', data: approvedMember(B, 'g2') },
        { id: 'c2', type: 'jobcoordinator', data: { hubState: 'empty' } },
        { id: 'm3', type: 'jobhub', data: { hubState: 'empty' } },
        { id: 'g', type: 'group', data: { canvasData: {
          nodes: [
            { id: 'nc', type: 'jobcoordinator', data: { hubState: 'empty' } },
            { id: 'nm', type: 'jobhub', data: approvedMember(C, 'g5') },
          ],
          edges: [{ id: 'ne', source: 'nm', target: 'nc' }],
        } } },
      ];
      const edges = [
        { id: 'e1', source: 'c1', target: 'm1' },
        { id: 'e2', source: 'm2', target: 'c1' },
        { id: 'e3', source: 'c2', target: 'm3' },
      ];
      const out = runNodeMigrations(nodes, 13, edges);
      const byId = new Map(out.map(node => [node.id, node]));
      const c1 = byId.get('c1').data;
      assert.equal(c1.career.snapshotId, A, 'a tie goes to the first member in edge order');
      assert.equal(c1.career.sourceMemberId, 'm1');
      assert.deepEqual(c1.careerReplaced.map(entry => [entry.memberId, entry.replacedSnapshotId]), [['m2', B]]);
      assert.equal(byId.get('m2').data.careerSnapshotId, A);
      assert.equal(byId.get('m2').data.careerFromCoordinatorId, 'c1');
      assert.equal(byId.get('m1').data.careerFromCoordinatorId, 'c1');
      assert.equal(c1.lastRunSummary.runId, 'r', 'nothing else on the Coordinator changes');
      assert.equal(byId.get('c2').data.career, null, 'no member career data: an explicit none');
      const nested = byId.get('g').data.canvasData.nodes;
      assert.equal(nested.find(node => node.id === 'nc').data.career.snapshotId, C);
      // Idempotent: migrating the result again changes nothing (same ref).
      assert.equal(migrateCoordinatorCareerInput(out, edges), out);
      assert.equal(runNodeMigrations(out, 13, edges), out);
      // A current file runs no step.
      assert.equal(runNodeMigrations(nodes, CURRENT_SCHEMA_VERSION, edges), nodes);
      // The admission the migrated canvas gets: the Coordinator's one snapshot, carried by every member.
      const admitted = admitCoordinatorMembers(['m1', 'm2'], id => byId.get(id), { coordinatorData: c1 });
      assert.equal(admitted.ok, true, JSON.stringify(admitted));
      assert.deepEqual(admitted.members.map(entry => entry.careerSnapshotId), [A, A]);
      assert.equal(admitted.career.snapshotId, A);
    },
  },
  {
    name: 'coordinator career: a run is refused without the Coordinator\'s career data, or while a member does not carry it, and the refusal names who',
    async run() {
      const nodes = { m1: { data: { ...approvedMember(A, 'g1'), resolvedRoles: ['Analyst'] } } };
      const getNode = id => nodes[id];
      const none = admitCoordinatorMembers(['m1'], getNode, { coordinatorData: { label: 'West', career: null } });
      assert.equal(none.ok, false);
      assert.equal(none.memberId, null);
      assert.match(none.error, /^West: has no career data\. Drop career files on the Coordinator first\.$/);
      assert.match(coordinatorCareerRefusal({ career: { status: 'compiling' } }).error, /still compiling/);
      assert.match(coordinatorCareerRefusal({ career: { status: 'failed', error: 'bad file' } }).error, /bad file/);
      const differs = admitCoordinatorMembers(['m1'], getNode, { coordinatorData: { label: 'West', career: coordinatorCareer(C) } });
      assert.equal(differs.ok, false);
      assert.equal(differs.memberId, 'm1');
      assert.match(differs.error, /does not have West's career data yet/);
      // Without the option the member-only admission is unchanged.
      assert.equal(admitCoordinatorMembers(['m1'], getNode).ok, true);
    },
  },
  {
    name: 'coordinator career: drops and Clear are refused while a search runs, is paused, or is saved for resume',
    async run() {
      assert.equal(careerChangeRefusal({ data: { hubState: 'empty' }, isRunning: false, hasSavedRun: false }), null);
      assert.match(careerChangeRefusal({ data: { locked: true }, isRunning: false, hasSavedRun: false }), /Unlock/);
      assert.match(careerChangeRefusal({ data: { hubState: 'searching' }, isRunning: true, hasSavedRun: false }), /Finish or stop/);
      assert.match(careerChangeRefusal({ data: { hubState: 'sources-ready' }, isRunning: false, hasSavedRun: false }), /Finish or stop/);
      assert.match(careerChangeRefusal({ data: { hubState: 'done' }, isRunning: false, hasSavedRun: true }), /saved search/);
      // A member joined to two Coordinators takes its copy from the first only.
      const nodes = [
        { id: 'c1', type: 'jobcoordinator', data: {} }, { id: 'c2', type: 'jobcoordinator', data: {} }, { id: 'm', type: 'jobhub', data: {} },
      ];
      const edges = [{ source: 'm', target: 'c1' }, { source: 'm', target: 'c2' }];
      assert.deepEqual(ownCareerMembers('c1', nodes, edges), ['m']);
      assert.deepEqual(ownCareerMembers('c2', nodes, edges), []);
    },
  },
  {
    name: 'coordinator career: the copy patch carries the Coordinator\'s snapshot and the replaced note names the files',
    async run() {
      const patch = buildMemberCareerCopyPatch(coordinatorCareer(C), 'c1');
      assert.equal(patch.careerSnapshotId, C);
      assert.equal(patch.careerImportCompilation.careerSnapshotId, C);
      assert.deepEqual(patch.careerFilePaths, ['/files/c/resume.md']);
      assert.equal(memberCareerOf({ ...approvedMember(A, 'g1'), ...patch }).snapshotId, C);
      const note = careerReplacedNote([{ memberId: 'm1', replacedFileNames: ['old.md'] }], () => 'Analyst · Toronto');
      assert.match(note, /Analyst · Toronto/);
      assert.match(note, /old\.md/);
      assert.equal(careerReplacedNote([]), '');
    },
  },
  {
    name: 'coordinator career: the bug report names the Coordinator\'s career source, the members that lack it, and replacements, without career text',
    async run() {
      const career = coordinatorCareer(C);
      const data = {
        hubState: 'done', career: { ...career, source: 'member', sourceMemberId: 'm1' },
        careerReplaced: [{ at: 1_700_000_000_000, memberId: 'm2', reason: 'members-differed', replacedSnapshotId: A, keptSnapshotId: C, replacedFileNames: ['secret.md'] }],
      };
      const byId = new Map([['m1', { data: { careerSnapshotId: C } }], ['m2', { data: { careerSnapshotId: A } }]]);
      const text = coordinatorCareerLines(data, ['m1', 'm2'], byId).join('\n');
      assert.match(text, new RegExp(`Career data: \`approved\` · source taken from member \`${reportCorrelationDigest('m1')}\` · snapshot ${reportCorrelationDigest(C)} · files 1`));
      assert.match(text, new RegExp(`Members carrying it: 1 of 2 · not yet: \`${reportCorrelationDigest('m2')}\``));
      assert.match(text, /Replaced member career data: .*members-differed/);
      assert.ok(!text.includes('secret.md') && !text.includes('coordinator career') && !text.includes('resume.md'));
      assert.match(coordinatorCareerLines({}, [], new Map()).join('\n'), /not recorded \(saved before Coordinators held career data\)/);
      assert.match(coordinatorCareerLines({ career: null }, [], new Map()).join('\n'), /none on this Coordinator/);
      // The section includes the lines, and accepts a redacted node.
      const redacted = redactNodeForIssueReport({ id: 'c1', type: 'jobcoordinator', data });
      assert.equal(redacted.data.career.profile, undefined);
      assert.equal(redacted.data.career.careerData, undefined);
      assert.equal(redacted.data.career.fileCount, 1);
      assert.equal(redacted.data.careerReplaced[0].replacedFileNames, undefined);
      assert.equal(redacted.data.careerReplaced[0].replacedFileCount, 1);
      const report = buildJobCoordinatorReport([redacted, { id: 'm1', type: 'jobhub', data: { careerSnapshotId: C } }], [{ source: 'c1', target: 'm1' }]);
      assert.match(report, /Career data: `approved` · source taken from member/);
      assert.match(report, /Members carrying it: 1 of 1\./);
    },
  },
  {
    name: 'coordinator career: a new Coordinator starts with none, and a copy keeps only an approved career data',
    async run() {
      const fresh = NODE_FACTORIES.jobcoordinator({ x: 0, y: 0 });
      assert.equal(fresh.data.career, null);
      const approved = cloneNode({ id: 'c1', type: 'jobcoordinator', position: { x: 0, y: 0 }, data: { hubState: 'empty', career: coordinatorCareer(C), careerReplaced: [{}] } });
      assert.equal(approved.data.career.snapshotId, C);
      assert.equal(approved.data.careerReplaced, undefined);
      const compiling = cloneNode({ id: 'c1', type: 'jobcoordinator', position: { x: 0, y: 0 }, data: { hubState: 'empty', career: { status: 'compiling' } } });
      assert.equal(compiling.data.career, null);
    },
  },
  {
    name: 'coordinator career: the cards are wired (drop on the Coordinator, refused on a member, the run uses the Coordinator\'s career)',
    async run() {
      const coordinator = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(coordinator.includes('onDrop={handleCareerDrop}'));
      assert.ok(coordinator.includes('<CareerPanel'));
      assert.ok(coordinator.includes("career.state !== 'approved' ? 'Drop career files on this Coordinator first.'"));
      const member = fs.readFileSync('apps/job-search/src/nodes/JobSearchNode.jsx', 'utf8');
      assert.ok(member.includes('if (getMemberCoordinatorId(id, getNodes(), getEdges())) {'));
      assert.ok(member.includes("const dropLockReason = coordinatorOwnsCareer ? 'coordinator-career'"));
      const run = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', 'utf8');
      assert.equal((run.match(/getNode, \{ coordinatorData: (live|turn) \}\)/g) || []).length, 2, 'both admissions pass the Coordinator');
      assert.ok(run.includes('{ manualAiRunId, cancelled, career: admission.career || null }'));
      assert.ok(run.includes('profile: career ? career.profile : live.resumeProfile'));
      const persistence = fs.readFileSync('shared/src/hooks/useCanvasPersistence.js', 'utf8');
      assert.ok(persistence.includes('runNodeMigrations(inputNodes, fileVersion, Array.isArray(res.data.edges) ? res.data.edges : [])'));
    },
  },
  {
    name: 'coordinator career drag: a canvas document over a Coordinator gets the Job Search cue rules; over a member it says to drop on the Coordinator',
    async run() {
      const doc = (id, filePath) => ({ id, type: 'document', data: { filePath, filename: path.basename(filePath) } });
      const coordinator = data => ({ id: 'c1', type: 'jobcoordinator', data });
      assert.deepEqual(buildHubHoverState(coordinator({ hubState: 'empty', career: null }), [doc('d1', '/x/resume.md')]), { kind: 'accept', label: 'Use as career data' });
      assert.deepEqual(buildHubHoverState(coordinator({ career: null }), [doc('d1', '/x/resume.md'), doc('d2', '/x/photo.png')]), { kind: 'reject', label: 'Text files only (.txt, .md)' });
      // One drop is the whole career data; a later drop replaces it, and during a search it waits.
      assert.deepEqual(buildHubHoverState(coordinator({ career: null }), [doc('d1', '/x/a.md'), doc('d2', '/x/b.txt'), doc('d3', '/x/c.md')]), { kind: 'accept', label: 'Use 3 files as career data' });
      assert.deepEqual(buildHubHoverState(coordinator({ career: coordinatorCareer(C) }), [doc('d1', '/x/resume.md')]), { kind: 'accept', label: 'Replace career data' });
      assert.deepEqual(buildHubHoverState(coordinator({ career: coordinatorCareer(C) }), [doc('d1', '/x/a.md'), doc('d2', '/x/b.md')]), { kind: 'accept', label: 'Replace career data (2 files)' });
      assert.deepEqual(buildHubHoverState(coordinator({ hubState: 'searching', career: coordinatorCareer(C) }), [doc('d1', '/x/resume.md')]), { kind: 'accept', label: 'Replace career data after this search' });
      assert.deepEqual(buildHubHoverState(coordinator({ hubState: 'sources-ready', career: coordinatorCareer(C) }), [doc('d1', '/x/a.md'), doc('d2', '/x/b.md')]), { kind: 'accept', label: 'Replace career data after this search (2 files)' });
      assert.deepEqual(buildHubHoverState(coordinator({ career: coordinatorCareer(C) }), [doc('d1', '/x/a.md'), doc('d2', '/x/photo.png')]), { kind: 'reject', label: 'Text files only (.txt, .md)' },
        'one non-text file refuses the whole drop, existing career data or not');
      assert.deepEqual(buildHubHoverState(coordinator({ locked: true }), [doc('d1', '/x/resume.md')]), { kind: 'reject', label: 'Locked' });
      assert.equal(coordinatorCareerDropVerdict({ career: { status: 'compiling' } }).label, 'Replace career data');
      assert.equal(fileSupportedByHub('jobcoordinator', { filePath: '/x/a.txt', filename: 'a.txt' }), true);
      assert.equal(fileSupportedByHub('jobcoordinator', { filePath: '/x/a.app', filename: 'a.app' }), false);
      const memberHub = { id: 'm1', type: 'jobhub', data: { hubState: 'empty' } };
      assert.deepEqual(buildHubHoverState(memberHub, [doc('d1', '/x/resume.md')], { memberOfCoordinator: true }), { kind: 'reject', label: 'Drop on the Coordinator' });
      assert.equal(buildHubHoverState(memberHub, [doc('d1', '/x/resume.md')]).kind, 'accept', 'a standalone Job Search still takes the drop');

      const drag = fs.readFileSync('shared/src/hooks/useDragCorrections.js', 'utf8');
      assert.ok(drag.includes("(n.type === 'jobboard' || n.type === 'interviewhelper' || n.type === 'jobcoordinator')"));
      assert.ok(drag.includes("if (targetHub && targetHub.type === 'jobcoordinator' && filePayload.length > 0) {"));
      assert.ok(drag.indexOf("targetHub.type === 'jobhub' && filePayload.length > 0 && getEdges") < drag.indexOf("if (targetHub && filePayload.length > 0) {"),
        'a member is refused before the generic Job Search drop path');
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes("event.detail?.hubId !== id || event.detail?.hubType !== 'jobcoordinator'"));
      assert.ok(node.includes('{ sourceNodeIds: files.map(file => file.nodeId || null) }'));
      assert.ok(node.includes('dragHover={data.dragHover || null}'));
    },
  },
  {
    name: 'coordinator career sources: a canvas document source follows its document; removed, replaced, missing and edited sources are told apart',
    async run() {
      const career = {
        ...coordinatorCareer(C), inputFingerprint: 'f1',
        sources: [{ filePath: '/x/a.md', nodeId: 'd1' }, { filePath: '/x/b.md', nodeId: null }, { filePath: '/x/c.md', nodeId: 'd3' }],
      };
      const nodes = [
        { id: 'd1', type: 'document', data: { filePath: '/x/a2.md' } },
      ];
      const resolved = resolveCareerSources(career, nodes);
      assert.deepEqual(resolved.filePaths, ['/x/a2.md', '/x/b.md']);
      assert.deepEqual(resolved.replaced.map(entry => [entry.filePath, entry.newFilePath]), [['/x/a.md', '/x/a2.md']]);
      assert.deepEqual(resolved.removed.map(entry => entry.filePath), ['/x/c.md']);
      const recompile = decideCareerSourceChange({ career, resolved, fingerprint: { inputFingerprint: 'f2', missing: [] } });
      assert.equal(recompile.action, 'recompile');
      assert.deepEqual(recompile.reasons, ['document-removed', 'document-replaced']);
      assert.deepEqual(recompile.sources, [{ filePath: '/x/a2.md', nodeId: 'd1' }, { filePath: '/x/b.md', nodeId: null }]);

      const steady = resolveCareerSources({ ...career, sources: [{ filePath: '/x/b.md', nodeId: null }] }, []);
      assert.equal(decideCareerSourceChange({ career, resolved: steady, fingerprint: { inputFingerprint: 'f1', missing: [] } }).action, 'none');
      const edited = decideCareerSourceChange({ career, resolved: steady, fingerprint: { inputFingerprint: 'f9', missing: [] } });
      assert.deepEqual([edited.action, edited.reasons], ['recompile', ['content-changed']]);
      const deleted = decideCareerSourceChange({ career, resolved: steady, fingerprint: { inputFingerprint: null, missing: ['/x/b.md'] } });
      assert.equal(deleted.action, 'all-missing', 'nothing left to compile: the card asks for a source and runs are refused');
      const twoFiles = resolveCareerSources({ ...career, sources: [{ filePath: '/x/b.md' }, { filePath: '/x/e.md' }] }, []);
      const oneGone = decideCareerSourceChange({ career, resolved: twoFiles, fingerprint: { inputFingerprint: 'f3', missing: ['/x/e.md'] } });
      assert.deepEqual([oneGone.action, oneGone.filePaths, oneGone.reasons], ['recompile', ['/x/b.md'], ['file-missing']]);
      // A record saved before fingerprints were kept takes the current one as its baseline, with no compile.
      const legacy = { ...coordinatorCareer(C), filePaths: ['/x/b.md'] };
      const baseline = decideCareerSourceChange({ career: legacy, resolved: resolveCareerSources(legacy, []), fingerprint: { inputFingerprint: 'f1', missing: [] } });
      assert.equal(baseline.action, 'baseline');
      assert.match(careerSourceNote({ pendingChange: { at: 1 } }), /recompiled when the search ends/);
      assert.match(careerSourceNote({ sourcesMissing: { at: 1 } }), /needs a source.*Runs are refused until then/);
      assert.match(careerSourceNote({ removedSources: [{ name: 'projects.md' }] }), /Recompiled without projects\.md/);
      assert.match(careerSourceNote({ pendingReplacement: { filePaths: ['/a.md', '/b.md'] }, pendingChange: { at: 1 } }), /new career files \(2 files\) replace/i);
      assert.equal(careerSourceNote({}), '');
    },
  },
  {
    name: 'coordinator career sources: the main-process fingerprint follows file content and names missing files',
    async run() {
      const dir = fs.mkdtempSync(path.join(process.cwd(), '.coord-career-'));
      const stagingRoot = path.join(dir, 'career-input-staging');
      try {
        const file = path.join(dir, 'resume.md');
        fs.writeFileSync(file, 'first version');
        const first = await careerInputsFingerprint([file], { stagingRoot });
        const same = await careerInputsFingerprint([file], { stagingRoot });
        assert.match(first.inputFingerprint, /^[a-f0-9]{64}$/);
        assert.equal(same.inputFingerprint, first.inputFingerprint);
        fs.writeFileSync(file, 'second version');
        const edited = await careerInputsFingerprint([file], { stagingRoot });
        assert.notEqual(edited.inputFingerprint, first.inputFingerprint);
        const gone = path.join(dir, 'gone.md');
        const partial = await careerInputsFingerprint([file, gone], { stagingRoot });
        assert.deepEqual(partial.missing, [gone]);
        assert.equal(partial.inputFingerprint, edited.inputFingerprint, 'the fingerprint covers the files still there');
        assert.deepEqual(await careerInputsFingerprint([gone], { stagingRoot }), { inputFingerprint: null, missing: [gone], present: [] });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'coordinator career sources: a recompile updates member copies without calling them replaced; changes during a search wait, never dropped',
    async run() {
      // Members hold the Coordinator's earlier snapshot A; it recompiled to C.
      const members = [member('m1', { ...approvedMember(A, 'g-old'), careerFromCoordinatorId: 'c1' })];
      const plan = planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData: { career: coordinatorCareer(C) }, members });
      assert.equal(plan.memberPatches.m1.careerSnapshotId, C);
      assert.deepEqual(plan.replaced, []);
      assert.equal(plan.coordinatorPatch, null);

      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js', 'utf8');
      // Held while a search holds the career data, saved on the card, and applied when it ends.
      assert.ok(hook.includes('if (lockedRef.current) {'));
      assert.ok(hook.includes("pendingChange: { at: after.pendingChange?.at || Date.now(), reasons: decision.reasons, trigger }"));
      assert.ok(hook.includes("if (!pendingAt || lockedForChange) return undefined;"));
      // Triggers: file watch (debounced), canvas document changes, opening the canvas, window focus, unlocking.
      for (const trigger of ["checkSources('file-changed')", "checkSources('document-changed')", "checkSources('opened')", "checkSources('focus')", "checkSources('unlocked')", "checkSources('pending-change')"]) {
        assert.ok(hook.includes(trigger), trigger);
      }
      assert.ok(hook.includes('window.electronAPI.startFileWatch(path)') && hook.includes('window.electronAPI.stopFileWatch?.(path)'));
      assert.ok(hook.includes('CAREER_SOURCE_CHECK_DEBOUNCE_MS'));
      // A saved run that the first peek has not answered yet also holds changes.
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes('const hasSavedRun = !!coordinatorRun.resumeOffer || !!data.manualAiPreSearch || !coordinatorRun.resumeOfferChecked;'));
      const preload = fs.readFileSync('shared/electron/preload.js', 'utf8');
      assert.ok(preload.includes("fingerprintCareerInputs: (args) => ipcRenderer.invoke('fingerprint-career-inputs', args)"));
    },
  },
  {
    name: 'coordinator career drop: one drop is the whole career data, and a later single-file drop replaces every source',
    async run() {
      const compilation = gen => ({ version: 1, status: 'compiling', generation: gen, attemptId: `at-${gen}`, careerSnapshotId: null, manualAiRunId: `run-${gen}` });
      const multi = planCoordinatorCareerDrop({
        data: { career: null }, paths: ['/x/resume.md', '/x/projects.md', '/x/notes.txt'], names: [], sourceNodeIds: ['d1', 'd2', null],
      });
      assert.equal(multi.action, 'replace');
      const first = buildCareerReplacementPatch({ career: null }, multi.replacement, { generation: 'g1', compilation: compilation('g1'), at: 10 });
      assert.deepEqual(first.career.sources, [
        { filePath: '/x/resume.md', nodeId: 'd1' }, { filePath: '/x/projects.md', nodeId: 'd2' }, { filePath: '/x/notes.txt', nodeId: null },
      ]);
      assert.deepEqual(first.career.fileNames, ['resume.md', 'projects.md', 'notes.txt']);
      assert.equal(first.careerReplaced, undefined, 'nothing was replaced on an empty Coordinator');
      assert.equal(first.career.lastChange, undefined);

      // The three compiled into snapshot C; a later drop of one document replaces all three.
      const approved = { ...coordinatorCareer(C, 'g1'), filePaths: first.career.filePaths, fileNames: first.career.fileNames, sources: first.career.sources };
      const data = { career: approved, careerReplaced: [] };
      const single = planCoordinatorCareerDrop({ data, paths: ['/y/new-resume.md'], sourceNodeIds: ['d9'] });
      assert.equal(single.action, 'replace', 'no Clear career data is needed first');
      const second = buildCareerReplacementPatch(data, single.replacement, { generation: 'g2', compilation: compilation('g2'), at: 20 });
      assert.deepEqual(second.career.sources, [{ filePath: '/y/new-resume.md', nodeId: 'd9' }]);
      assert.deepEqual(second.career.filePaths, ['/y/new-resume.md']);
      assert.equal(second.career.status, 'compiling');
      assert.equal(second.career.snapshotId, undefined, 'the new career data waits for its own compile');
      assert.deepEqual(second.career.lastChange, { at: 20, trigger: 'drop', reasons: ['replaced-by-drop'] });
      assert.equal(second.careerReplaced.length, 1);
      assert.deepEqual(second.careerReplaced[0], {
        at: 20, memberId: null, reason: 'replaced-by-drop', replacedSnapshotId: C, replacedStatus: 'approved',
        replacedFileNames: ['resume.md', 'projects.md', 'notes.txt'], keptSnapshotId: null,
      });
      assert.equal(careerReplacedNote(second.careerReplaced), '', 'a drop replacing the earlier career data gets no note');

      // One non-text file refuses the whole drop; the career data is not touched.
      const mixed = planCoordinatorCareerDrop({ data, paths: ['/y/a.md', '/y/photo.png'] });
      assert.deepEqual([mixed.action, mixed.refused, mixed.replacement], ['refuse-text', ['photo.png'], null]);
      assert.equal(planCoordinatorCareerDrop({ data: { ...data, locked: true }, paths: ['/y/a.md'] }).action, 'refuse-locked');

      // "Choose files" and Finder drops use the same entry, and the card offers Replace.
      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js', 'utf8');
      assert.ok(hook.includes('planCoordinatorCareerDrop({ data: live, paths, names, sourceNodeIds, isRunning, hasSavedRun })'));
      assert.ok(!hook.includes('Choose Clear career data, then drop'), 'a set career data no longer refuses a drop');
      const panels = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/CoordinatorPanels.jsx', 'utf8');
      assert.ok(panels.includes("{chooseFiles('Replace…', 'px-2.5 py-0.5')}"));
      const node = fs.readFileSync('apps/job-search/src/nodes/JobCoordinatorNode.jsx', 'utf8');
      assert.ok(node.includes('const careerDropsBlocked = !!data.locked;'));
    },
  },
  {
    name: 'coordinator career drop: during a search the drop is held on the card, survives a save, and applies when the search ends',
    async run() {
      const data = { career: { ...coordinatorCareer(C), sources: [{ filePath: '/files/c/resume.md', nodeId: null }] } };
      for (const lock of [{ isRunning: true }, { hasSavedRun: true }, { data: { ...data, hubState: 'sources-ready' } }]) {
        const plan = planCoordinatorCareerDrop({ data, paths: ['/y/a.md', '/y/b.md'], sourceNodeIds: ['d1', null], ...lock });
        assert.equal(plan.action, 'hold', JSON.stringify(Object.keys(lock)));
      }
      const plan = planCoordinatorCareerDrop({ data, paths: ['/y/a.md', '/y/b.md'], sourceNodeIds: ['d1', null], isRunning: true });
      const held = holdCareerReplacementPatch(data, plan.replacement, 50);
      assert.equal(held.career.snapshotId, C, 'the search keeps its career data');
      assert.equal(held.career.status, 'approved');
      assert.deepEqual(held.career.pendingReplacement, {
        at: 50, filePaths: ['/y/a.md', '/y/b.md'], fileNames: ['a.md', 'b.md'],
        sources: [{ filePath: '/y/a.md', nodeId: 'd1' }, { filePath: '/y/b.md', nodeId: null }],
      });
      // Saved with the canvas as plain data, so a restart shows the same note.
      const restored = JSON.parse(JSON.stringify(held.career));
      assert.match(careerSourceNote(restored), /New career files \(2 files\) replace this career data when the search ends/);
      assert.equal(coordinatorCareerRefusal({ career: restored }), null, 'a held drop does not stop the current search');

      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js', 'utf8');
      assert.ok(hook.includes('if (!pendingReplacementAt || lockedForChange || data.locked) return undefined;'));
      assert.ok(hook.includes("}, 'pending-drop');"));
      assert.ok(hook.includes('if (current.pendingReplacement) return;'), 'edits to sources a held drop replaces start no recompile');
      // A saved run keeps its career data even when every source disappears: that waits too.
      assert.ok(hook.includes("if (decision.action === 'all-missing' && lockedRef.current) {"));
    },
  },
  {
    name: 'coordinator career sources: no source left refuses runs; the report names the recompile cause, pages reused and held changes',
    async run() {
      const missing = { career: { ...coordinatorCareer(C), sourcesMissing: { at: 5, reasons: ['file-missing'] } } };
      assert.match(coordinatorCareerRefusal(missing).error, /needs a source/);
      assert.equal(admitCoordinatorMembers([], () => null, { coordinatorData: missing }).ok, false);

      assert.equal(careerChangeReasonText(['content-changed']), 'source edited');
      assert.equal(careerChangeReasonText(['document-removed', 'file-missing']), 'source deleted from the canvas, source file deleted');
      assert.equal(careerCompileReuseText({ incremental: true, recompiledPages: 2, reusedPages: 12 }), '2 of 14 pages recompiled');
      assert.equal(careerCompileReuseText({ incremental: false, recompiledPages: 5, reusedPages: 0 }), 'all 5 pages compiled');
      assert.equal(careerCompileReuseText(null), '');

      const data = {
        career: {
          ...coordinatorCareer(C), filePaths: ['/secret/resume.md'], fileNames: ['resume.md'],
          lastChange: { at: Date.UTC(2026, 11, 10), trigger: 'file-changed', reasons: ['content-changed'] },
          lastCompile: { at: 1, previousSnapshotId: B, reuse: { incremental: true, recompiledPages: 2, reusedPages: 12 } },
          pendingChange: { at: Date.UTC(2026, 11, 10), reasons: ['document-removed'] },
          removedSources: [{ name: 'projects.md', at: 1 }],
        },
        careerReplaced: [{ at: 1, memberId: null, reason: 'replaced-by-drop', replacedSnapshotId: A, replacedStatus: 'approved', replacedFileNames: ['old.md'], keptSnapshotId: null }],
      };
      const redacted = redactNodeForIssueReport({ id: 'c1', type: 'jobcoordinator', data }).data;
      const text = JSON.stringify(redacted);
      assert.ok(!text.includes('resume.md') && !text.includes('projects.md') && !text.includes('old.md') && !text.includes('/secret'), 'no file names in a report');
      const lines = coordinatorCareerLines(redacted, [], new Map()).join('\n');
      assert.match(lines, /Last recompile cause: source edited \(trigger `file-changed`\)/);
      assert.match(lines, /Last compile: 2 of 14 pages recompiled\./);
      assert.match(lines, /Pending recompile \(held while a search holds the career data\): source deleted from the canvas/);
      assert.match(lines, /Last recompile left out 1 deleted or removed source/);
      assert.match(lines, /Career data replaced by a new drop: snapshot \S+ \(approved, kept in the career store\)/);
      const held = coordinatorCareerLines({ career: { ...coordinatorCareer(C), pendingReplacement: { at: 1, filePaths: ['/a.md', '/b.md'] } } }, [], new Map()).join('\n');
      assert.match(held, /Pending replacement drop \(applies when the search ends\): 2 file\(s\)/);
      assert.match(coordinatorCareerLines({ career: { ...coordinatorCareer(C), sourcesMissing: { at: 1 } } }, [], new Map()).join('\n'), /runs are refused until new files are dropped/);
    },
  },
  {
    name: 'coordinator career compile: a deferred node-data update is not read as a supersede',
    async run() {
      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js', 'utf8');
      const start = hook.indexOf('const compile = useCallback(');
      const end = hook.indexOf('const applyReplacement');
      const compileSrc = hook.slice(start, end);
      assert.ok(compileSrc.includes('const priorGeneration = getNode(id)?.data?.career?.generation;'), 'records the generation shown at entry');
      assert.ok(compileSrc.includes('liveGeneration !== generation && liveGeneration !== priorGeneration;'), 'stale only when neither new nor prior');
      assert.ok(!/getNode\(id\)\?\.data\?\.career\?\.generation !== generation;/.test(compileSrc), 'no strict compare against the new generation');
      // Still cancels for a replaced token, a removed node and a pending deletion.
      assert.ok(compileSrc.includes('compileTokenRef.current !== token || !getNode(id) || isJobWorkflowDeletionPending(id)'));
      // Late writes still require the exact generation and attempt.
      assert.ok(compileSrc.includes('current?.generation !== generation || current?.compilation?.attemptId !== receipt.attemptId'));
      assert.ok(compileSrc.includes('Career compilation stopped: superseded, cleared or deleted'));
    },
  },
  {
    name: 'coordinator career sources: a recompile after an edit hands the current snapshot to the compiler for page reuse',
    async run() {
      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js', 'utf8');
      assert.ok(hook.includes('void compile({ filePaths: decision.filePaths, generation, receipt, previousSnapshotId: careerBindingBeforeRecompile(current)?.snapshotId || current.snapshotId || null });'));
      assert.ok(hook.includes('...(previousSnapshotId ? { previousSnapshotId } : {}),'));
      assert.ok(hook.includes('approvedCareerAfterCompile(current, { approved, result, inputFingerprint, previousSnapshotId })'));
      const handler = fs.readFileSync('shared/electron/ipc/jobs/coreHandlers.js', 'utf8');
      assert.ok(handler.includes("handleSafe('parse-career-data', async (event, { filePaths, nodeId, forceRecompile = false, importModule, previousSnapshotId = null }, signal) => {"));
      assert.ok(handler.indexOf("cacheTelemetry.previousSnapshotSource = 'caller';") < handler.indexOf('previousSnapshot = await readPreviousCareerImportSnapshot({'),
        "the caller's snapshot is tried before the import history");
      const panels = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/CoordinatorPanels.jsx', 'utf8');
      assert.ok(panels.includes('<LiveCareerCompilationProgress nodeId={nodeId} runId={compileRunId} />'), 'the card shows live page reuse while compiling');
    },
  },
  {
    name: 'coordinator career recompile: an unchanged profile keeps the binding, so members re-prepare and re-score nothing; a changed one replaces their copy as before',
    async run() {
      const bound = { ...coordinatorCareer(A, 'g1'), contentFingerprint: 'content-same', sources: [{ filePath: '/files/c/resume.md', nodeId: null }] };
      const memberCopy = { ...approvedMember(A, 'g1'), careerImportCompilation: bound.compilation, careerFromCoordinatorId: 'c1' };
      // Before the recompile: no member patch is due.
      assert.deepEqual(planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData: { career: bound }, members: [member('m1', memberCopy)] }).memberPatches, {});

      const binding = careerBindingBeforeRecompile(bound);
      assert.deepEqual(binding, { snapshotId: A, generation: 'g1', compilation: bound.compilation, fingerprint: 'fp-c', contentFingerprint: 'content-same' });
      const compiling = { ...bound, status: 'compiling', generation: 'g2', compilation: { version: 1, status: 'compiling', generation: 'g2', attemptId: 'a2' }, previousBinding: binding };
      assert.deepEqual(careerBindingBeforeRecompile(compiling), binding, 'a superseding recompile keeps the first binding');
      const approvedC = { version: 1, status: 'approved', generation: 'g2', attemptId: 'a2', careerSnapshotId: C };

      const same = approvedCareerAfterCompile(compiling, {
        approved: approvedC, result: { fingerprint: 'fp-other-id', profileContentFingerprint: 'content-same', profile: { skills: ['coord'] }, careerData: 'coordinator career', reuse: { incremental: true, recompiledPages: 1, reusedPages: 3 } },
        inputFingerprint: 'in-2', previousSnapshotId: A, at: 99,
      });
      assert.deepEqual([same.status, same.snapshotId, same.generation, same.compilation], ['approved', A, 'g1', bound.compilation]);
      assert.equal(same.inputFingerprint, 'in-2', 'the new content is the new baseline, so it is not recompiled again');
      assert.deepEqual(same.lastCompile, { at: 99, previousSnapshotId: A, reuse: { incremental: true, recompiledPages: 1, reusedPages: 3 }, profileUnchanged: true, equivalentSnapshotId: C });
      assert.equal('previousBinding' in same, false);
      assert.deepEqual(planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData: { career: same }, members: [member('m1', memberCopy)] }).memberPatches, {},
        'members keep their copy, queries and plans: nothing reruns and nothing is re-scored');
      assert.match(coordinatorCareerLines({ career: same }, [], new Map()).join('\n'), /Last compile: career profile unchanged, scores kept · 1 of 4 pages recompiled\./);

      const changed = approvedCareerAfterCompile(compiling, {
        approved: approvedC, result: { fingerprint: 'fp-new', profileContentFingerprint: 'content-new', profile: { skills: ['new'] }, careerData: 'new career' }, inputFingerprint: 'in-3', at: 100,
      });
      assert.deepEqual([changed.snapshotId, changed.generation, changed.fingerprint, changed.lastCompile.profileUnchanged], [C, 'g2', 'fp-new', false]);
      const patch = planCoordinatorCareer({ coordinatorId: 'c1', coordinatorData: { career: changed }, members: [member('m1', memberCopy)] }).memberPatches.m1;
      assert.equal(patch.careerSnapshotId, C, 'a changed profile is copied to members as today');
      assert.equal(patch.queries, null, 'and their derived queries are cleared, as a new snapshot does today');
    },
  },
  {
    name: 'coordinator career recompile: a newer edit aborts the compile in flight, keeps nothing from it, and compiles only the latest version',
    async run() {
      const hook = fs.readFileSync('apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js', 'utf8');
      // Watched while this session compiles, debounced like any edit.
      assert.ok(hook.includes("(career.status === 'compiling' && compilingHere)"));
      // Compared with what the compile in flight reads; an equal version supersedes nothing.
      assert.ok(hook.includes('const newer = decideCareerSourceChange({ career: { ...after, inputFingerprint: inFlight }, resolved, fingerprint });'));
      assert.ok(hook.includes("if (newer.action !== 'recompile') return;"));
      // Aborted through its signal; its token is dropped first, so no result or failure of it is written.
      const abort = hook.indexOf("window.electronAPI?.cancelNodeTask?.(id, 'career-source-superseded'");
      assert.ok(abort > 0 && hook.lastIndexOf('compileTokenRef.current = null;', abort) > hook.indexOf('const newer = decideCareerSourceChange'));
      assert.ok(hook.includes("const stale = () => compileTokenRef.current !== token"));
      assert.ok(hook.includes('startRecompile(after, newer, trigger, { superseded: true });'));
      assert.ok(hook.includes('supersededCompiles: (Number(current.supersededCompiles) || 0) + 1'));
      // A new hand-off run id per compile, so the card's progress starts clean.
      assert.ok(hook.includes('const receipt = beginCareerImportCompilation({ generation, manualAiRunId: createManualAiRunId(id) });'));
      const lines = coordinatorCareerLines({ career: { ...coordinatorCareer(C), supersededCompiles: 2 } }, [], new Map()).join('\n');
      assert.match(lines, /Superseded compiles: 2 \(a newer source edit arrived mid-compile; nothing from them was kept\)/);
      assert.equal(redactNodeForIssueReport({ id: 'c1', type: 'jobcoordinator', data: { career: { ...coordinatorCareer(C), supersededCompiles: 2 } } }).data.career.supersededCompiles, 2);
    },
  },
  {
    name: 'coordinator career recompile: an equal content fingerprint means identical source text, so the kept snapshot\'s evidence is already the current text',
    async run() {
      // Two compiles whose files differ in bytes (e.g. a byte-order mark the reader drops) but not in text,
      // and one whose text was edited.
      const compileWith = async (text, contentHash) => {
        const sourceFiles = [{ name: 'Resume.md', text, legacyText: text, contentHash, transcriptionAudit: verbatimCareerTranscriptionAuditReceipt() }];
        const evidence = buildCareerSourceCorpus(sourceFiles).segments.map(segment => segment.id);
        return compileAuditedCareerSnapshot({ sourceFiles, callText: async (_prompt, options) => {
          const response = options.task === 'career-profile-compile' ? {
            identity: { name: text.split(/\r?\n/u)[0], contacts: [], evidenceSegmentIds: evidence },
            roles: [], achievements: [], projects: [], skills: [], education: [], certifications: [], otherEvidence: [],
            rolePatches: [], projectPatches: [], continuationState: { roles: { mode: 'inherit', ids: [] }, projects: { mode: 'inherit', ids: [] } },
            segmentCoverage: evidence.map(segmentId => ({ segmentId, disposition: 'context', entityIds: ['identity'] })),
          } : { findings: [] };
          options.responseValidator?.(response);
          return response;
        } });
      };
      const hash = value => crypto.createHash('sha256').update(value).digest('hex');
      const text = 'Synthetic Candidate\nLed weekly reviews.\n';
      const kept = await compileWith(text, hash(text));
      const resaved = await compileWith(text, hash(`\uFEFF${text}`));
      const edited = await compileWith('Synthetic Candidate\nLed weekly design reviews.\n', hash('edited'));
      const fullOf = compiled => careerProfileFingerprint(legacyProfileFromApprovedSnapshot(compiled.snapshot), careerDataFromCareerSnapshot(compiled.snapshot));
      const fingerprintOf = compiled => careerProfileContentFingerprint(legacyProfileFromApprovedSnapshot(compiled.snapshot), careerDataFromCareerSnapshot(compiled.snapshot));
      assert.notEqual(resaved.snapshotId, kept.snapshotId, 'different file bytes publish a new snapshot id');
      assert.notEqual(fullOf(resaved), fullOf(kept), 'the scoring fingerprint carries the snapshot id, so it cannot tell equal content apart');
      assert.equal(fingerprintOf(resaved), fingerprintOf(kept), 'same text and profile: equal content fingerprint, so the binding is kept');
      // What evidence readers (application generation, interview help) read from the kept snapshot is the current text.
      assert.equal(careerDataFromCareerSnapshot(kept.snapshot), careerDataFromCareerSnapshot(resaved.snapshot));
      assert.deepEqual(approvedCareerEvidenceCatalog(kept.snapshot).map(item => item.quote), approvedCareerEvidenceCatalog(resaved.snapshot).map(item => item.quote));
      assert.deepEqual(kept.snapshot.segments.map(segment => segment.text), resaved.snapshot.segments.map(segment => segment.text));
      // Any wording change is in careerData, so the fingerprint differs and members are repointed (and re-prepared) as before.
      assert.notEqual(fingerprintOf(edited), fingerprintOf(kept));
      assert.ok(careerDataFromCareerSnapshot(edited.snapshot).includes('Led weekly design reviews.'));
    },
  },
];
