// Coordinator gaps that only a single Job Search had (phase 1 of docs/coordinator-only-scraping-and-listing-archive.md):
// the startup offer of a saved run, the automatic Solve, the pre-search manual-AI marker, orphan runs of a
// single Job Search, and the applied-listing filter (its world fixtures live in job-coordinator-solo-equivalence.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __jobContinuationPathForTests, discardLegacySoloContinuations, listJobContinuations } from '../../shared/electron/ipc/jobContinuation.js';
import { createWorkspaceStartupRecoveryCoordinator } from '../../shared/src/utils/workspaceStartupRecovery.js';
import { coordinatorStartupOfferFor } from '../../apps/job-search/src/nodes/jobcoordinator/startupOffer.js';
import { buildCoordinatorSearchPayload, memberSearchWindows, unionSourceWindows } from '../../apps/job-search/src/nodes/jobcoordinator/memberSnapshot.js';
import {
  applyFrozenMemberWindows, buildPreSearchMarker, notePendingStep, preSearchMarkerHasPendingStep, preSearchProfileMismatch,
  readPreSearchMarker, resolvePreSearchRecovery, settlePendingStep,
} from '../../apps/job-search/src/nodes/jobcoordinator/preSearchMarker.js';
import { manualAiPreSearchRecoveryWindow } from '../../apps/job-search/electron/ipc/jobs/collection.js';
import { orphanSoloRunRefusal } from '../../apps/job-search/electron/ipc/jobs/coordinatorRecovery.js';
import { isOrphanSoloManifest, orphanSoloManifestMessage } from '../../shared/src/utils/jobOrphanSoloManifest.js';
import { solveIpcFailureMessage } from '../../shared/src/utils/solveIpcFailure.js';

const read = file => fs.readFileSync(file, 'utf8');
const NOW = new Date('2026-06-10T15:00:00Z');
const FP = 'a'.repeat(64);
const memberData = (extra = {}) => ({ enabledSourceIds: ['linkedin', 'dice'], preferredLocation: 'Austin, TX', canonicalLocation: 'Austin, TX', ...extra });
const frozen = (memberId, data = memberData(), sourceIds = ['linkedin']) => ({ memberId, ...memberSearchWindows({ memberId, data, now: NOW, sourceIds }) });
const slice = (source, from, to) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `fragment ${from} .. ${to} not found`);
  return source.slice(start, end);
};

export default [
  // ───────── resume auto-offer ─────────
  {
    name: 'startup offer: the scan plans a nested Coordinator manifest as awaiting-mounted-recovery and the card reads only its own entry',
    async run() {
      const peeked = [];
      const coordinator = createWorkspaceStartupRecoveryCoordinator({
        peekJobRun: async ({ nodeId }) => { peeked.push(nodeId); return { found: true, incomplete: true, nodeId, runId: `run-${nodeId}`, autoResumeEligible: nodeId !== 'stopped' }; },
      });
      const nest = (id) => ({ id, type: 'jobcoordinator', data: { jobRunId: `run-${id}` } });
      const rootNodes = [{ id: 'group', type: 'group', data: { canvasData: { nodes: [nest('c1'), nest('stopped')], edges: [] } } }];
      const plan = await coordinator.discover({ canvasFilePath: '/tmp/x.canvas', rootNodes });
      assert.deepEqual(plan.map(entry => [entry.nodeId, entry.state]), [['c1', 'awaiting-mounted-recovery']], 'an explicitly stopped run is not planned');
      assert.ok(plan.every(entry => entry.request === undefined), 'a hidden canvas never carries a request for a Coordinator');
      assert.deepEqual(coordinatorStartupOfferFor(plan, 'c1'), { runId: 'run-c1', offer: plan[0].offer });
      assert.equal(coordinatorStartupOfferFor(plan, 'other'), null);
      assert.equal(coordinatorStartupOfferFor(null, 'c1'), null);
      assert.equal(coordinatorStartupOfferFor([{ kind: 'jobhub', nodeId: 'c1', runId: 'r', state: 'ready' }], 'c1'), null, 'only the mounted-recovery state counts');
      assert.equal(coordinatorStartupOfferFor([{ kind: 'jobhub', nodeId: 'c1', runId: 'r', state: 'awaiting-mounted-recovery', offer: { autoResumeEligible: false } }], 'c1'), null);
    },
  },
  {
    name: 'startup offer: the Coordinator only looks again and focuses Resume; no provider call starts without a click',
    async run() {
      const run = read('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js');
      const effect = slice(run, 'const startupOffer = coordinatorStartupOfferFor(', '// A manual AI hand-off opened');
      assert.ok(effect.includes('refreshResumeOffer()'));
      for (const forbidden of ['searchJobs', 'resumeRun(', 'run(', 'operation.claim', 'acquireModuleRun']) {
        assert.ok(!effect.includes(forbidden), `the startup effect must not call ${forbidden}`);
      }
      const node = read('apps/job-search/src/nodes/JobCoordinatorNode.jsx');
      assert.ok(node.includes('startupRecoveryPlan: nav?.startupRecoveryPlan'));
      assert.ok(node.includes('focusResume={!!startupOffer && startupOffer.runId === resumeOffer.runId}'));
      assert.ok(node.includes('onResume={handleResume}'), 'Resume stays an explicit click');
      const panels = read('apps/job-search/src/nodes/jobcoordinator/CoordinatorPanels.jsx');
      const focus = slice(panels, 'const focusedRef = useRef(false);', '[focusResume, locked]');
      assert.ok(focus.includes('.focus('), 'focus moves to Resume');
      assert.ok(!focus.includes('onResume'), 'focusing never presses Resume');
      assert.ok(focus.includes('document.activeElement') && focus.includes('document.body'), 'focus is never taken from where the person is typing');
    },
  },
  // ───────── automatic Solve ─────────
  {
    name: 'automatic Solve: the Coordinator presses Solve once per run after the same rest, for refused descriptions only, and silently when nothing is left',
    async run() {
      const hook = read('apps/job-search/src/nodes/jobcoordinator/useCoordinatorSolveAll.js');
      assert.ok(hook.includes('automaticDescriptionSolveDue({'));
      assert.ok(hook.includes('AUTOMATIC_DESCRIPTION_SOLVE_WAIT_MS'));
      assert.ok(hook.includes('drive(AUTOMATIC_DESCRIPTION_SOLVE_CODES)'));
      assert.ok(hook.includes('automaticRunRef.current === jobRunId'), 'once per run in this session');
      assert.ok(hook.includes('updateGlobal?.(id, { automaticSolveRunId: jobRunId })'), 'saved, so a restart does not repeat it');
      assert.ok(hook.includes('automaticCodes.has(w.code)'));
      assert.ok(hook.includes('if (automaticCodes) return;'), 'nothing to retry is not a toast');
      assert.ok(hook.includes('const solveAll = useCallback(() => drive(null), [drive]);'), 'a press drives every blocked source');
      assert.ok(!hook.includes('acquireModuleRun'), 'still no lease held across the awaits');
      const node = read('apps/job-search/src/nodes/JobCoordinatorNode.jsx');
      assert.ok(node.includes('automaticSolveRunId: data.automaticSolveRunId'));
      assert.ok(node.includes('scrapeWarnings: data.scrapeWarnings'));
    },
  },
  // ───────── pre-search manual-AI marker ─────────
  {
    name: 'pre-search marker: built from the members\' frozen windows, a hand-off noted per member, and read back only as this Coordinator\'s own',
    async run() {
      const members = [frozen('m1'), frozen('m2', memberData({ sourceCoverage: { linkedin: { coverageStartedAt: NOW.getTime() - 6 * 864e5, completedAt: NOW.getTime() - 5 * 864e5, runId: 'r0' } } }))];
      const marker = buildPreSearchMarker({ coordinatorId: 'c1', runId: 'job-search-1', startedAt: NOW.getTime(), profileFingerprint: FP, members });
      assert.ok(marker);
      assert.deepEqual(Object.keys(marker.members).sort(), ['m1', 'm2']);
      // The checkpoint's window is the union, the earliest start any member needs.
      assert.equal(marker.preSearchRecovery.searchWindow.startTimestamp, unionSourceWindows(members).searchWindow.startTimestamp);
      assert.equal(marker.preSearchRecovery.manualAiRunId, 'job-search-1');
      assert.equal(marker.preSearchRecovery.nodeId, 'c1');
      assert.equal(preSearchMarkerHasPendingStep(marker), false, 'a frozen run with no open hand-off is not offered');
      const noted = notePendingStep(marker, { runId: 'job-search-1', memberId: 'm2', task: 'job-preferences', stepKey: 'a' });
      assert.deepEqual(noted.members.m2.pending, { task: 'job-preferences', stepKey: 'a' });
      assert.equal(noted.members.m1.pending, null);
      assert.equal(preSearchMarkerHasPendingStep(noted), true);
      assert.equal(notePendingStep(marker, { runId: 'another-run', memberId: 'm1' }), marker, 'a step of another run changes nothing');
      assert.equal(notePendingStep(marker, { runId: 'job-search-1', memberId: 'stranger' }), marker);
      assert.ok(readPreSearchMarker(noted, 'c1'));
      // An answered hand-off is no longer pending; the last one spends the marker.
      const both = notePendingStep(noted, { runId: 'job-search-1', memberId: 'm1' });
      const oneLeft = settlePendingStep(both, { runId: 'job-search-1', memberId: 'm2' });
      assert.equal(oneLeft.members.m2.pending, null);
      assert.equal(preSearchMarkerHasPendingStep(oneLeft), true, 'another member is still open');
      assert.equal(settlePendingStep(oneLeft, { runId: 'job-search-1', memberId: 'm1' }), null, 'no open hand-off left spends the marker');
      assert.equal(settlePendingStep(noted, { runId: 'another-run', memberId: 'm2' }), noted, 'a step of another run changes nothing');
      assert.equal(readPreSearchMarker(noted, 'c2'), null, 'another Coordinator\'s marker is not ours');
      assert.equal(readPreSearchMarker({ ...noted, preSearchRecovery: { ...noted.preSearchRecovery, startedAt: 0 } }, 'c1'), null, 'a damaged checkpoint is not read');
      assert.equal(readPreSearchMarker('nope', 'c1'), null);
      assert.equal(buildPreSearchMarker({ coordinatorId: 'c1', runId: 'r', startedAt: NOW.getTime(), members: [] }), null);
    },
  },
  {
    name: 'pre-search marker: a resume freezes the same windows, accepts only the exact window in main, and fails closed for a departed member or other career data',
    async run() {
      const members = [frozen('m1'), frozen('m2', memberData(), ['linkedin', 'dice'])];
      const marker = notePendingStep(buildPreSearchMarker({ coordinatorId: 'c1', runId: 'job-search-1', startedAt: NOW.getTime(), profileFingerprint: FP, members }), { runId: 'job-search-1', memberId: 'm1' });
      const resolved = resolvePreSearchRecovery(marker, { coordinatorId: 'c1', memberIds: ['m1', 'm2', 'm3'] });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.runId, 'job-search-1', 'the same manual-AI run id continues');
      assert.deepEqual(resolved.dueByMember, { m1: ['linkedin'], m2: ['linkedin', 'dice'] }, 'the due platforms are the frozen ones, not today\'s cooldown');
      // A member connected since the run began is not part of it.
      assert.equal(Object.hasOwn(resolved.dueByMember, 'm3'), false);
      assert.equal(resolvePreSearchRecovery(marker, { coordinatorId: 'c1', memberIds: ['m1'] }).ok, false, 'a member that left fails closed');
      assert.equal(resolvePreSearchRecovery({ ...marker, nodeId: 'c9' }, { coordinatorId: 'c1', memberIds: ['m1', 'm2'] }).ok, false);
      assert.equal(preSearchProfileMismatch(resolved, FP), false);
      assert.equal(preSearchProfileMismatch(resolved, 'b'.repeat(64)), true);
      // Snapshots built today are put back to the frozen windows, member by member.
      const later = new Date(NOW.getTime() + 3 * 864e5);
      const todays = ['m1', 'm2'].map(memberId => ({ memberId, ...memberSearchWindows({ memberId, data: memberData(), now: later }), searchWindow: memberSearchWindows({ memberId, data: memberData(), now: later }).searchWindow }));
      const restored = applyFrozenMemberWindows(todays, marker);
      assert.deepEqual(restored.map(snapshot => snapshot.searchWindow), members.map(member => member.searchWindow));
      assert.notEqual(todays[0].searchWindow.startTimestamp, restored[0].searchWindow.startTimestamp, 'today\'s window really differed');
      // Main takes the checkpoint only against exactly the union window these snapshots send, and not against another.
      const union = unionSourceWindows(restored).searchWindow;
      assert.ok(manualAiPreSearchRecoveryWindow(resolved.recovery, union, later), 'the frozen window is accepted');
      assert.equal(manualAiPreSearchRecoveryWindow(resolved.recovery, unionSourceWindows(todays).searchWindow, later), null, 'today\'s window is refused');
    },
  },
  {
    name: 'pre-search marker: the payload carries the checkpoint and the run wires the marker through the hook',
    async run() {
      const snapshots = [{
        memberId: 'm1', careerSnapshotId: 'a'.repeat(64), jobPreferences: '', jobPreferencePlan: null, queries: ['data analyst'], canonicalLocation: 'Austin, TX',
        countryScope: 'US', collectionLimits: { jobsPerPlatform: 5 }, enabledSourceIds: ['linkedin'], searchWindow: { startTimestamp: 1 }, sourceSearchWindows: {}, profileFingerprint: FP,
      }];
      const recovery = { version: 1 };
      const base = { coordinatorId: 'c1', canvasFilePath: '/x', manualAiRunId: 'ai', identity: { careerSnapshotId: 'a'.repeat(64), profileFingerprint: FP }, operationAuthority: null, snapshots };
      assert.equal(buildCoordinatorSearchPayload(base).manualAiPreSearchRecovery, null, 'a fresh run carries none');
      const recovered = buildCoordinatorSearchPayload({ ...base, runOrigin: 'manual-ai-resume', manualAiPreSearchRecovery: recovery });
      assert.equal(recovered.manualAiPreSearchRecovery, recovery);
      assert.equal(recovered.runOrigin, 'manual-ai-resume');
      const run = read('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js');
      assert.ok(run.includes("resolvePreSearchRecovery(turn.manualAiPreSearch, {"), 'run reads the marker');
      assert.ok(run.includes("const effectiveRunOrigin = recovered ? 'manual-ai-resume' : runOrigin;"));
      assert.ok(run.includes('const manualAiRunId = recovered ? recovered.runId : createManualAiRunId(id);'));
      assert.ok(run.includes('manualAiPreSearchRecovery: recovered ? recovered.recovery : null'));
      assert.ok(run.includes('carryOvers: recovered ? null : built.map(entry => entry.carry)'), 'a recovery carries nothing from earlier runs');
      assert.ok(run.includes('applyFrozenMemberWindows('));
      assert.ok(run.includes('manualAiPreSearch: null,'), 'the marker is spent once a manifest carries the run');
      const recoveredBranch = slice(run, 'const cooldown = recovered', 'if (cancelled()) return outcome');
      assert.ok(recoveredBranch.includes('recovered.dueByMember'), 'a recovery never consults the cooldown');
      assert.ok(run.includes("document.addEventListener('non-api-ai-node-pending', onPending)"));
      assert.ok(run.includes("document.addEventListener('non-api-ai-node-cancelled', onCancelled)"));
      const node = read('apps/job-search/src/nodes/JobCoordinatorNode.jsx');
      assert.ok(node.includes('<PreSearchPanel'));
      assert.ok(node.includes("cancelNodeTaskAndWait?.(memberId, 'pre-search-step-discarded', [marker.runId])"));
    },
  },
  // ───────── orphan solo manifests ─────────
  {
    name: 'orphan run: a single Job Search\'s own unfinished run is recognised, and offers only a local discard, never a continuation',
    async run() {
      const offer = { found: true, incomplete: true, nodeId: 'hub', runId: 'r1', memberCount: 0, gatheredCount: 12 };
      assert.equal(isOrphanSoloManifest(offer, 'hub'), true);
      assert.equal(isOrphanSoloManifest({ ...offer, memberCount: 2 }, 'hub'), false, 'a Coordinator run is not an orphan');
      assert.equal(isOrphanSoloManifest({ ...offer, memberCount: undefined }, 'hub'), false, 'unknown is not an orphan');
      assert.equal(isOrphanSoloManifest({ ...offer, nodeId: 'other' }, 'hub'), false);
      assert.equal(isOrphanSoloManifest({ ...offer, incomplete: false }, 'hub'), false);
      assert.equal(isOrphanSoloManifest(null, 'hub'), false);
      assert.match(orphanSoloManifestMessage(offer), /12 listings.*You can discard it/u);
      assert.match(orphanSoloManifestMessage({ ...offer, gatheredCount: 1 }), /1 listing\./u);
      assert.match(orphanSoloManifestMessage({ ...offer, gatheredCount: 0 }), /no listings.*discard it/u);
      const peek = read('shared/electron/ipc/jobs/coreHandlers.js');
      assert.ok(peek.includes('memberCount: Array.isArray(state.manifest.inputs?.members) ? state.manifest.inputs.members.length : 0'));
    },
  },
  {
    name: 'orphan run: main refuses to continue any manifest without a Coordinator run, and the card says why',
    async run() {
      const refusal = orphanSoloRunRefusal(null);
      assert.equal(refusal.error, 'coordinator-run-mismatch');
      assert.equal(refusal.success, false);
      assert.equal(refusal.resolved, false);
      assert.equal(orphanSoloRunRefusal({ members: [{ memberId: 'a' }] }), null, 'a Coordinator run continues');
      assert.match(solveIpcFailureMessage(refusal), /Job Search Coordinator/u);
      const handlers = read('apps/job-search/electron/ipc/jobs/recoveryHandlers.js');
      const unreadable = orphanSoloRunRefusal(null, false);
      assert.equal(unreadable.error, 'run-state-unreadable', 'an unreadable manifest is not a solo verdict');
      assert.equal(unreadable.retryable, true);
      assert.equal((handlers.match(/orphanSoloRunRefusal\(coordinatorRun, manifestRead\)/gu) || []).length, 2, 'resolve-job-source and resume-job-source');
      assert.equal(handlers.includes('ownerIsCoordinatorMember'), false, 'no flag decides it: every run is a Coordinator run');
      const search = read('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert.equal(search.includes('recoveredPreSearchWindow && !memberCtx'), false, 'a recovery keeps its per-platform windows');
      assert.ok(search.includes('has an unfinished checkpoint from before Coordinators'), 'a Coordinator run says how to clear a solo checkpoint');
    },
  },
  {
    name: 'orphan run: a Job Search card offers only the confirmed local discard, and never resumes, finishes or continues a provider',
    async run() {
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      assert.ok(node.includes('const orphanSoloRun = isOrphanSoloManifest(resumeOffer, id);'));
      for (const gone of ['const handleResumeRun', 'const handleFinishWithSavedListings', 'resumeRunActionable', 'canFinishWithSavedListings', 'Finish with saved listings']) {
        assert.ok(!node.includes(gone), `${gone} is gone from the card`);
      }
      const banner = slice(node, 'const resumeBanner = showUnfinishedRunBanner', ') : null;');
      assert.ok(banner.includes('<TwoStepConfirmButton'), 'discard needs a second click');
      assert.ok(banner.includes('orphanSoloRun &&'), 'only a run this card started on its own can be discarded here');
      assert.ok(!banner.includes('>Resume<') && !banner.includes('Finish with saved'));
      const discard = slice(node, 'const handleDiscardOrphanRun = useCallback', '[addToast, canvasFilePath, clearAnalysisAuthorityForDestructiveDiscard');
      assert.ok(discard.includes('discardJobRun'));
      for (const forbidden of ['searchJobs', 'resumeJobSource', 'resolveJobSource', 'handleResumeRun']) assert.ok(!discard.includes(forbidden), `discard must not call ${forbidden}`);
    },
  },
  {
    // Reported 2026-11-27: Solve on an orphan run's blocked source cards failed with
    // "restart checkpoint could not be committed (operation-superseded)" because the run's
    // authority was revoked and it can never contact a provider again.
    name: 'orphan run: its source cards refuse Solve with a reason before any checkpoint, and keep Skip',
    async run() {
      const card = read('apps/job-search/src/nodes/JobSourceCardNode.jsx');
      assert.ok(card.includes("import { isOrphanSoloManifest } from '../../../../shared/src/utils/jobOrphanSoloManifest';"));
      const inspect = slice(card, 'const inspect = async () => {', 'publishReadiness(\'pending\');');
      assert.ok(inspect.includes("publishReadiness(savedReady && isOrphanSoloManifest(run, data.hubId)\n          ? 'orphan'"), 'only a gathered orphan run is marked; an ungathered one stays fenced');
      assert.ok(card.includes('if (!orphanSoloRunFence && employerPostingReadOnSkip(data.sourceId, warning)'), 'Skip does not start an employer read that Solve would refuse');
      const fences = slice(card, 'const savedRecoveryFence = needsSavedRecoveryProof', 'const sourceOwnershipBlocked');
      assert.ok(fences.includes("!['ready', 'orphan'].includes(providerRecoveryReadiness.status)"), 'an orphan run does not fence Skip');
      assert.ok(fences.includes("providerRecoveryReadiness.status === 'orphan'"));
      assert.ok(fences.includes('const resolverActionDisabled = resolving || hubLocked || hubCleanupBlocked || orphanSoloRunFence'), 'Solve is disabled');
      const solve = slice(card, 'const handleSolve = async', 'const continuationOperation =');
      const fence = solve.indexOf('if (orphanSoloRunFence) {');
      assert.ok(fence > 0, 'a stale click is refused too');
      assert.ok(fence < solve.indexOf('acquireModuleRun('), 'before the lane, the browser or the checkpoint');
      assert.ok(solve.slice(fence, fence + 400).includes("finishSolveRequest('orphan-solo-run')"), 'a Solve-all driver is released');
      assert.match(card, /const ORPHAN_SOLO_SOLVE_NOTE = '[^']*Job Search Coordinator[^']*Skip[^']*';/u);
      assert.ok(card.includes('note={orphanSoloRunFence\n          ? ORPHAN_SOLO_SOLVE_NOTE'), 'the card says why');
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      assert.ok(slice(node, 'jobRecoveryOffer: {', '});').includes('orphanSoloRun,'), 'the bug report sees the orphan run');
    },
  },
  {
    // Reported 2026-11-27: "Score current results" sent 9321 listings to the Board with the card
    // unchanged, so it looked dead and could be pressed again; a refusal was dropped silently.
    name: 'finishing a paused search hides Score current results, says what it is doing, and reports a refusal',
    async run() {
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      const helper = slice(node, 'const withFinishingStatus = useCallback', '}, []);');
      assert.ok(helper.includes("if (finishingDepthRef.current === 1) setFinishingStatus('Finishing this search…');"), 'set before the first await');
      assert.ok(helper.includes('if (finishingDepthRef.current === 0) setFinishingStatus(null);'), 'a busy second press cannot clear the first');
      assert.ok(helper.includes('return result.finally(settle);'));
      assert.equal((node.match(/withFinishingStatus\(\(\) => resumeScoringRef\.current\?\.\(\{/gu) || []).length, 2, 'last Skip and last Solve');
      const score = slice(node, 'const handleScoreCurrentResults = useCallback', 'scheduleCleanSourceCardDismiss, withFinishingStatus]);');
      assert.ok(score.includes('void withFinishingStatus(() => resumeScoring()).then((outcome) => {'));
      assert.ok(score.includes("['completed', 'busy', 'cancelled'].includes(outcome.status)"), 'only a real refusal is shown');
      assert.ok(score.includes("title: 'Search Not Finished', description: outcome.error"));
      assert.ok(node.includes("setFinishingStatus(`Sending ${jobs.length} listing${jobs.length === 1 ? '' : 's'} to the Job Board…`);"));
      assert.ok(node.includes('finishingStatus={finishingStatus}'));
      const view = read('apps/job-search/src/nodes/jobsearch/JobSearchSourcesReadyState.jsx');
      assert.ok(view.includes('&& !finishingStatus\n'), 'the button is gone while it runs');
      assert.ok(view.includes('role="status" aria-live="polite">\n          {finishingStatus}'));
    },
  },
  {
    name: 'a discarded legacy solo continuation is announced once on the card that lists it',
    async run() {
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      assert.ok(node.includes('Number(listed.discardedLegacySolo) > 0'));
      assert.ok(node.includes("dedupeKey: `job-search-legacy-continuation-dropped:${id}`"), 'one notice, not one per render');
    },
  },
  {
    name: 'member leftovers: a queue marker and a pre-search hand-off of a search the card used to run are cleared once on load, with one notice',
    async run() {
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      const effect = slice(node, '// Leftovers of a search this card ran on its own', '// Listen for individual job-source skips');
      assert.ok(node.includes("const MOVED_SEARCH_QUEUE_LABELS = new Set(['Job search', 'Resuming job search', 'Resuming saved job search', 'Refreshing USAJobs']);"));
      assert.ok(effect.includes("retirementReason: 'search-moved-to-coordinator', requireCancellationAck: true"), 'the ledger acknowledges the cancellation first');
      assert.ok(effect.includes('Old search leftover cleared'), 'one notice');
      // Coverage and history stay; a saved run keeps its own Discard.
      for (const kept of ['sourceCoverage', 'lastCompletedRunAt', 'discardJobRun', 'soloSeenRows']) assert.ok(!effect.includes(kept), `${kept} is not touched by the leftover clear`);
    },
  },
  {
    name: 'leftover cleanup runs once per mount and forgets an old copy of a Coordinator hand-off without retiring it; paused re-analysis markers are never leftovers',
    async run() {
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      const effect = slice(node, '// Leftovers of a search this card ran on its own', '// Listen for individual job-source skips');
      assert.ok(effect.includes('const coordinatorCopy = isCoordinatorOwnedManualAiRun(marker?.runId, id);'));
      assert.ok(effect.includes('if (stalePreSearch && !coordinatorCopy) {'), 'the Coordinator keeps its live step');
      assert.ok(effect.includes('const leftoverCleanupDoneRef = useRef(false);'));
      assert.ok(effect.includes('if (leftoverCleanupDoneRef.current) return undefined;'), 'a later marker write never re-runs the cleanup');
      assert.ok(effect.includes('leftoverCleanupDoneRef.current = true;'));
      assert.ok(!effect.includes('cancelled = true'), 'a dependency change must not abort the in-flight cleanup');
      const gate = slice(node, 'function isMovedPreSearchManualAiResume', 'function isExactStagedPreSearchReconciliation');
      assert.ok(gate.includes('pausedByUser === true'));
      assert.ok(gate.includes("['job-preference-evaluation', 'job-scoring']"));
      assert.ok(gate.includes('isLegacyPausedSavedJobReanalysis(resume, data)'));
    },
  },
  {
    name: "a member never mirrors, cancels or discards a Coordinator's AI hand-off as its own",
    async run() {
      const { isManualAiRunOwnedByOtherNode } = await import('../../shared/src/nodes/jobsearch/manualAiRunReceipts.js');
      assert.equal(isManualAiRunOwnedByOtherNode('job-search:coord-1:abc', 'job-search', 'member-1'), true);
      assert.equal(isManualAiRunOwnedByOtherNode('job-search:member-1:abc', 'job-search', 'member-1'), false);
      assert.equal(isManualAiRunOwnedByOtherNode('job-board:coord-1:abc', 'job-search', 'member-1'), false);
      assert.equal(isManualAiRunOwnedByOtherNode(null, 'job-search', 'member-1'), false);
      const node = read('apps/job-search/src/nodes/JobSearchNode.jsx');
      const pending = slice(node, "const onPending = (event) => {", "activeManualAiRunIdRef.current = detail.runId;");
      const guard = pending.indexOf('if (isCoordinatorOwnedManualAiRun(detail.runId, id)) return;');
      assert.ok(guard > 0 && guard < pending.indexOf('settleManualAiRetirement'), 'guard runs before any retirement');
      const cancelled = slice(node, 'const onManualAiNodeCancelled = (event) => {', 'stopHandler();');
      assert.ok(cancelled.includes('if (isCoordinatorOwnedManualAiRun(detail.runId, id)) return;'));
      const discard = slice(node, 'const handleDiscardManualAiRecovery = useCallback(', 'User discarded paused manual-AI handoff');
      assert.ok(discard.includes('if (!isCoordinatorOwnedManualAiRun(runId, id)) {'), "Discard never cancels the Coordinator's step");
    },
  },
  // ───────── removed single-source continuation ─────────
  {
    name: 'search-jobs-single-source is gone, and a saved solo continuation is discarded on load, never replayed',
    async run() {
      for (const file of ['apps/job-search/electron/ipc/jobs/searchHandlers.js', 'shared/electron/preload.js', 'shared/electron/ipc/ipcUtils.js', 'apps/job-board/electron/otherApp.js',
        'shared/src/hooks/useWorkspaceStartupRecovery.js', 'shared/src/utils/workspaceStartupRecovery.js']) {
        assert.equal(/search-jobs-single-source|searchJobsSingleSource/u.test(read(file)), false, `${file} no longer knows the single-source search`);
      }
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-solo-continuation-'));
      try {
        const canvas = path.join(dir, 'canvas.json');
        fs.writeFileSync(canvas, '{}');
        const file = __jobContinuationPathForTests(canvas, 'hub');
        const write = intents => fs.writeFileSync(file, JSON.stringify({ version: 1, nodeId: 'hub', intents }));
        const legacy = { intentId: 'a'.repeat(32), operation: 'search-jobs-single-source', sourceId: 'usajobs', parentRunId: 'run-1' };
        // Only legacy intents: the sidecar goes away and nothing is listed.
        write([legacy]);
        assert.equal(await discardLegacySoloContinuations(canvas, 'hub'), 1);
        assert.equal(fs.existsSync(file), false);
        assert.deepEqual(await listJobContinuations(canvas, 'hub'), []);
        assert.equal(await discardLegacySoloContinuations(canvas, 'hub'), 0, 'nothing left to discard');
        // A mixed sidecar keeps every other intent byte for byte.
        const keep = { intentId: 'b'.repeat(32), operation: 'resume-job-source', sourceId: 'indeed', parentRunId: 'run-1' };
        write([legacy, keep]);
        assert.equal(await discardLegacySoloContinuations(canvas, 'hub'), 1);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).intents, [keep]);
        // A legacy intent that already holds a fetched result is kept, not deleted.
        const fetched = { ...legacy, intentId: 'c'.repeat(32), terminalResult: { completedAt: 1, resultKey: 'k', result: { jobs: [] } } };
        write([fetched]);
        assert.equal(await discardLegacySoloContinuations(canvas, 'hub'), 0, 'a fetched result is not discarded');
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).intents.length, 1);
        // The list handler reports the discard once, as the notice.
        const core = read('shared/electron/ipc/jobs/coreHandlers.js');
        assert.ok(core.includes('discardedLegacySolo'), 'the list handler returns the discard count');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
