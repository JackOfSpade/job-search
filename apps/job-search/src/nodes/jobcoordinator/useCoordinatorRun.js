/**
 * The Coordinator's run: one lane turn for preparation, every member prepared
 * under it, one search-jobs call for the union outside the lane, and a
 * collection-only end (the Board does the judging).
 *
 *   gate -> admit members -> lane lease -> re-admit at the turn -> claim
 *   authority -> prepare members one at a time -> merge -> commit 'searching'
 *   -> release the lane -> source cards -> search-jobs (other Coordinators run
 *   at the same time; main allows one scrape per site) -> stage coverage ->
 *   (blocked? pause in sources-ready) -> finishRun: send listings, complete the
 *   run, commit each member's coverage.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { waitForJobRendererCommit } from '../../utils/jobRendererCommit';
import { clearPauseRequested, consumePauseRequested, markResumeOnStartPatch, quitResumePatch, wasRunningAtPause } from '../../../../../shared/src/utils/resumeOnStart';
import { getJobAuthPreflightSourceIds } from '../../utils/jobAuthPreflight';
import { JOB_SOURCE_BY_ID } from '../../../../../shared/src/utils/constants';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';
import { waitForRendererCommitFrame } from '../../../../../shared/src/nodes/jobsearch/manualAiRunReceipts';
import { careerSnapshotBindingMatches, canClaimJobRunCollectionCompletion, normalizedJobCareerSnapshotId } from '../../../../../shared/src/utils/jobCareerSnapshotBinding';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';
import { isJobSourceWarningGating, reconcileJobSourceWarnings } from '../../../../../shared/src/utils/jobSourceWarningPolicy';
import { normalizeCollectionScopeCaveats } from '../../../../../shared/src/utils/jobCollectionScopeCaveats';
import { getCoordinatorMembers } from '../../../../../shared/src/utils/jobCoordinatorTopology';
import { coordinatorRunLimits, coordinatorUnionSources, memberRunInputs } from '../../../../../shared/src/utils/jobCoordinatorPlan';
import { createManualAiRunId, normalizeResumeProfileFingerprint, prepareMemberRun, terminalFinalizationError } from '../../../../../shared/src/utils/jobSearchRunPrep';
import { isNodeDeletedAbort } from '../../../../../shared/src/hooks/useEpochCancellation';
import { applySourceSkipToPendingCoverage, sourceReadContextKey } from '../../../../../shared/src/utils/jobSearchSourceCoverage';
import { createRunOwnershipGuard } from '../../utils/runOwnership';
import { nextPendingWithdraws, withdrawsToSend } from '../../utils/jobSourceResolveMerge';
import { admitCoordinatorMembers } from './admission';
import { buildResumePayload, changedPreferencesMemberIds, COORDINATOR_PREFERENCES_CHANGED_NOTE, coordinatorQuitDisposition, frozenResumeMembers, isOwnIncompleteOffer } from './recovery';
import { buildStagedCollectionPatch, commitMemberCoverage, countJobsBySource, isScanDateStallUnexpected, splitStalledSources, stalledMemberSources } from './coverage';
import { planMemberCooldowns, describeCooldownPlan } from './cooldown';
import { adoptScanMemory } from '../jobsearch/useScanMemory.js';
import { buildCoordinatorSearchPayload, buildMemberSnapshot, coordinatorRunIdentity, memberLabel, memberRunSettings, memberSearchWindows, unionSourceWindows } from './memberSnapshot';
import { buildPassMemberData, passPatchToCardPatch, splitPassMemberId } from '../../../../../shared/src/utils/jobSearchPasses';
import { applyFrozenMemberWindows, buildPreSearchMarker, countMemberCards, markerHasCardMember, notePendingStep, preSearchProfileMismatch, readPreSearchMarker, resolvePreSearchRecovery, settlePendingStep } from './preSearchMarker';
import { coordinatorStartupOfferFor } from './startupOffer';
import { joinOrStart, laneHolderForLog } from './runStatusView';

const outcome = (status, extra = {}) => ({ status, ...extra });
const secondsSince = at => (at == null ? 0 : Math.round((Date.now() - at) / 1000));
// Shown when search-jobs paused the run but could not seal its listings for Solve.
export const COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE = 'This search paused, but its listings could not be saved for Solve, so Solve will not work on its blocked sources. Use "Finish with listings gathered", or Skip the blocked sources.';

async function hydrateTransferredSearchJobs(result, shouldStop = () => false) {
  const transfer = result?.jobTransfer;
  if (!transfer) return result;
  const fetchChunk = window.electronAPI?.getSearchResultJobsChunk;
  if (typeof fetchChunk !== 'function') throw new Error('The search result transfer is unavailable. Restart Job Search before retrying.');
  const jobs = [];
  let offset = 0;
  let chunks = 0;
  while (offset < transfer.total && !shouldStop()) {
    const chunk = await fetchChunk({ token: transfer.token, offset });
    if (!chunk?.ok || !Array.isArray(chunk.jobs) || chunk.nextOffset <= offset) {
      throw new Error('The search result could not be fully transferred to the Coordinator.');
    }
    jobs.push(...chunk.jobs);
    offset = chunk.nextOffset;
    chunks += 1;
    if (chunk.done) break;
  }
  EventLogger.log(`[JobCoordinator] received ${jobs.length}/${transfer.total} search-result rows in ${chunks} chunk(s)`);
  return { ...result, jobs, jobTransfer: null };
}

export function useCoordinatorRun({
  id, data, canvasFilePath, getNode, getNodes, getEdges, updateGlobal, moduleRunQueue, addToast, cards, operation, epoch, jobRunIdRef, startupRecoveryPlan = null,
}) {
  const [guard] = useState(createRunOwnershipGuard);
  const admissionRef = useRef(false);
  const finishingRef = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const [prepStatus, setPrepStatus] = useState(null);
  const [resumeOffer, setResumeOffer] = useState(null);
  // Whether the saved-run peek has answered once: until then a saved run may exist unseen.
  const [resumeOfferChecked, setResumeOfferChecked] = useState(false);
  const [recoveryPeekSucceeded, setRecoveryPeekSucceeded] = useState(false);
  // Synchronous sources of truth for a Solve or Skip that lands before React commits.
  const scrapeWarningsRef = useRef([]);
  const pendingJobsRef = useRef(null);
  const gatheredCountRef = useRef(0);
  const hubStateRef = useRef('empty');
  useEffect(() => { hubStateRef.current = data.hubState || 'empty'; }, [data.hubState]);
  const warningOverridesRef = useRef(new Map());
  const skippedDuringSearchRef = useRef({ runId: null, sourceIds: new Set() });
  const finishRunRef = useRef(null);
  // Member preparation runs under each member's own id, so Stop has to name them.
  const preparingRef = useRef({ memberIds: [], manualAiRunId: null });
  // What the running run froze for its members before preparation, for the pre-search marker below.
  const frozenRunRef = useRef(null);
  // The Stop on its way, so a second press joins it instead of starting another pause.
  const stopInFlightRef = useRef(null);
  const [stopping, setStopping] = useState(false);
  useEffect(() => () => { stopInFlightRef.current = null; }, []);
  // When this Coordinator joined the lane's line, for the wait the log reports.
  const queuedAtRef = useRef(null);

  const write = useCallback((patch) => {
    if (patch && typeof patch === 'object' && patch.hubState) hubStateRef.current = patch.hubState;
    updateGlobal(id, patch);
  }, [id, updateGlobal]);

  // A queued run said only "Waiting to run…" and logged nothing, so a run stuck behind another
  // one looked like nothing was happening. Name the holder once, and the wait when the turn comes.
  // The turn is the preparation turn only; the scrape never waits here for another Coordinator.
  const queueReporter = useCallback(label => ({ position }) => {
    if (queuedAtRef.current == null) {
      queuedAtRef.current = Date.now();
      EventLogger.log(`[JobCoordinator][${id}] Queued for the preparation turn behind ${laneHolderForLog(moduleRunQueue.getSnapshot?.(), id, getNode)} (position ${position})`);
    }
    write({ hubState: 'queued', queuedModuleRun: { label, position } });
  }, [getNode, id, moduleRunQueue, write]);
  const noteLaneGranted = useCallback(() => {
    if (queuedAtRef.current == null) return;
    EventLogger.log(`[JobCoordinator][${id}] Lane granted after ${secondsSince(queuedAtRef.current)}s`);
    queuedAtRef.current = null;
  }, [id]);
  // Coordinators run at the same time (owner rule 2026-12-10). The shared
  // 'job-search' lane covers only admission, the cooldown plan, the sign-in
  // check and member preparation: preparation may open a manual AI hand-off,
  // and those stay one at a time; it also keeps two Coordinators that share a
  // Job Search from preparing that member at once. The lane is released once
  // 'searching' is committed, before search-jobs, so the scrape itself runs
  // outside it. The main process allows one scrape per site at a time
  // (shared/electron/ipc/scrapeSlots.js). This Coordinator still cannot run
  // twice: admissionRef and the run guard stay set until the run's finally.
  // The finally releases the lease again, which is safe (the queue ignores a
  // second release).
  const releaseLaneForScrape = useCallback((lease, what) => {
    if (!lease) return;
    lease.release?.();
    EventLogger.log(`[JobCoordinator][${id}] Lane released for the scrape (${what}); other Coordinators may prepare and scrape now`);
  }, [id]);
  // A queued turn that was cancelled rejects with the cancel reason. "Node deleted" is also what
  // an unmount (reload, canvas switch) or a Stop in the admission window reports; only a real
  // deletion is logged elsewhere.
  const noteQueueCancellation = useCallback((error) => {
    const reason = error?.message;
    const queueCancel = reason === 'Queued Job Search Coordinator cancelled'
      || (reason === 'Node deleted' && !isJobWorkflowDeletionPending(id));
    // Only a turn that actually waited in the queue; a Stop of a queued card already logged it.
    if (queueCancel && queuedAtRef.current != null) EventLogger.log(`[JobCoordinator][${id}] Lane turn cancelled before start reason="${reason}" waited=${secondsSince(queuedAtRef.current)}s`);
    queuedAtRef.current = null;
  }, [id]);

  /** Everything this Coordinator ends up with reaches the stream, however it got there. */
  // A run that ends before every platform finished (Stop, or stopping a saved search) leaves the
  // unfinished platforms' cards on "Searching…". Clear only those; finished platforms keep their counts.
  const resetInFlightSourceCards = useCallback(() => {
    document.dispatchEvent(new CustomEvent('job-source-progress-reset', {
      detail: { hubId: id, clearPersistedProgress: true, onlyInFlight: true },
    }));
  }, [id]);

  const sendListings = useCallback(async ({ jobs, jobRunId, finished = false, withdrawKeys = null, withdrawReason = null }) => {
    if (!canvasFilePath || !jobRunId || !window.electronAPI?.sendSearchListings) return null;
    const live = getNode(id)?.data || {};
    const members = Array.isArray(live.memberSnapshots) ? live.memberSnapshots : [];
    // Withdraws an earlier send could not deliver go out with this one.
    const withdraws = withdrawsToSend(live.pendingWithdraws, jobRunId, withdrawKeys, withdrawReason);
    const settleWithdraws = (patch) => {
      if (withdraws.keys.length === 0) return;
      updateGlobal(id, (node) => {
        const saved = node?.data?.pendingWithdraws || null;
        const next = nextPendingWithdraws(saved, jobRunId, patch);
        if (!saved && !next) return null;
        return { pendingWithdraws: next };
      });
    };
    let result;
    try {
      result = await window.electronAPI.sendSearchListings({
        canvasFilePath, nodeId: id, runId: jobRunId, jobs, finished,
        ...(withdraws.keys.length > 0 ? { withdrawKeys: withdraws.keys, withdrawReason: withdraws.reason } : {}),
        members,
        run: {
          careerSnapshotId: live.careerSnapshotId || null,
          jobPreferences: '',
          jobPreferencePlan: null,
          canonicalLocation: '',
          locationSnapshot: null,
          members: memberRunInputs(members),
        },
      });
      if (result?.success === false) throw new Error(result.error || 'The listings could not be sent to the Job Board.');
    } catch (error) {
      settleWithdraws({ failedReasons: withdraws.reasons });
      throw error;
    }
    settleWithdraws({ sentKeys: withdraws.keys });
    EventLogger.log(`[JobCoordinator][${id}] listings sent run=${jobRunId} new=${result?.listings ?? '?'} updated=${result?.updates ?? '?'}${result?.withdrawn ? ` withdrawn=${result.withdrawn}` : ''} total=${result?.sent ?? '?'}`);
    return result;
  }, [canvasFilePath, getNode, id, updateGlobal]);

  /**
   * The end of a run. Reads everything from the node and the refs, so the same
   * function finishes a run that collected cleanly and one that sat in
   * sources-ready until the last block cleared.
   */
  const finishRun = useCallback(async ({ reason = 'collected' } = {}) => {
    if (finishingRef.current) return null;
    finishingRef.current = true;
    setFinishing(true);
    try {
      const node = getNode(id)?.data || {};
      const runId = typeof node.jobRunId === 'string' ? node.jobRunId : '';
      const snapshotSetId = normalizedJobCareerSnapshotId(node.careerSnapshotId);
      if (!runId || !snapshotSetId) return outcome('superseded', { runId: runId || null });
      const jobs = Array.isArray(pendingJobsRef.current) ? pendingJobsRef.current : (Array.isArray(node.pendingJobs) ? node.pendingJobs : []);
      const warnings = scrapeWarningsRef.current || node.scrapeWarnings || [];
      const authority = operation.authorityFor();
      let sent = null;
      try {
        sent = await sendListings({ jobs, jobRunId: runId, finished: true });
      } catch (error) {
        // A run whose listings did not reach the Board must not look finished.
        EventLogger.error(`[JobCoordinator][${id}] Listings were not sent:`, error);
        // Straight after a collection the caller's own failure path restores the
        // card; a run waiting in sources-ready stays there with the reason shown.
        if (reason === 'collected') throw error;
        write({ errorMessage: error?.message || 'The listings could not be sent to the Job Board.' });
        return outcome('failed', { runId, error: error?.message });
      }
      const completion = canvasFilePath ? await window.electronAPI?.completeJobRun?.({
        canvasFilePath, nodeId: id, runId, terminalStatus: 'completed', terminalOutcome: 'collection-only',
        scoreReadyCount: 0, careerSnapshotId: snapshotSetId, operationAuthority: authority,
      }) : null;
      const finalizationError = terminalFinalizationError(runId, canvasFilePath, completion);
      const receiptRecorded = !canvasFilePath || (completion?.ok === true && completion?.cleared === true);
      const live = getNode(id)?.data || {};
      const fullCollection = reason !== 'user-finished-partial'
        && live.pendingCollectionCompletion?.runId === runId
        && live.partialCollectionRunId !== runId
        && !warnings.some(isJobSourceWarningGating);
      if (receiptRecorded) {
        // Read before the commit moves the dates: a platform whose date will not move re-reads the
        // same days on every scan, so say so in a popup the person must dismiss.
        const stalled = stalledMemberSources({
          snapshots: live.memberSnapshots,
          locals: live.runMembers,
          pending: live.pendingSourceCoverage?.runId === runId ? live.pendingSourceCoverage : null,
          getMemberData: (memberId) => getNode(memberId)?.data || null,
        });
        const stalledDetail = (entries) => entries.map(entry => `${entry.sourceId} resumes ${entry.resumesFrom == null ? 'unset' : new Date(entry.resumesFrom).toISOString()}`
          + ` (${entry.walkComplete ? 'fully walked' : 'not fully walked'}, ${entry.unreadListings} listing(s) unread)`).join(', ');
        // Platforms skipped in THIS run (by the person or Auto-Solve) before they were fully walked
        // keep their dates by design, exactly like a Finish.
        const skippedThisRun = skippedDuringSearchRef.current?.runId === runId
          ? skippedDuringSearchRef.current.sourceIds
          : new Set();
        if (stalled.length > 0 && !isScanDateStallUnexpected(reason)) {
          // The person pressed Finish: the platforms they did not wait for keep their dates, by design.
          EventLogger.log(`[JobCoordinator][${id}] Scan date kept for unfinished platforms run=${runId} reason=${reason}: ${stalledDetail(stalled)}`);
        } else if (stalled.length > 0) {
          const { expected, unexpected } = splitStalledSources(stalled, { reason, skippedSourceIds: skippedThisRun });
          if (expected.length > 0) {
            // Skipped in this run before it was fully walked: the days it never read keep their dates, by design.
            EventLogger.log(`[JobCoordinator][${id}] Scan date kept for unfinished platforms run=${runId} reason=${reason} (skipped before it was fully walked): ${stalledDetail(expected)}`);
          }
          if (unexpected.length > 0) {
            const names = [...new Set(unexpected.map(entry => JOB_SOURCE_BY_ID[entry.sourceId]?.name || entry.sourceId))];
            EventLogger.error(`[JobCoordinator][${id}] Scan date did not move run=${runId} reason=${reason}: ${stalledDetail(unexpected)}`);
            addToast({
              title: `Scan date did not move: ${names.join(', ')}`,
              description: `${names.length === 1 ? 'This platform' : 'These platforms'} did not finish for ${unexpected.length === 1 ? 'a Job Search' : 'some Job Searches'}, so the next scan reads the same days again.`,
              type: 'error',
              duration: 0,
              dedupeKey: `job-scan-date-stalled:${id}:${runId}`,
            });
          }
        }
        // Each frozen member gets the commit a solo run would have made.
        commitMemberCoverage({
          snapshots: live.memberSnapshots,
          locals: live.runMembers,
          pending: live.pendingSourceCoverage?.runId === runId ? live.pendingSourceCoverage : null,
          completion: live.pendingCollectionCompletion?.runId === runId ? live.pendingCollectionCompletion : null,
          fullCollection,
          applyPatch: updateGlobal,
        });
      }
      // The manifest is gone once the receipt is recorded; a resume offer read
      // while the run waited in sources-ready would otherwise outlive it.
      if (receiptRecorded) setResumeOffer(null);
      write({
        hubState: 'done',
        ...(receiptRecorded ? { savedRunId: null } : {}),
        jobRunId: runId,
        scoredJobs: [],
        pendingJobs: null,
        finalSourceCounts: countJobsBySource(jobs),
        resultCount: 0,
        totalScoredCount: 0,
        scrapedCount: jobs.length,
        gatheredCount: Number.isFinite(Number(gatheredCountRef.current)) ? gatheredCountRef.current : jobs.length,
        collectionOnly: true,
        aiSkipped: false,
        listingsSent: sent?.sent ?? null,
        resultDisposition: 'collection-only',
        scrapeWarnings: warnings,
        pendingCareerSnapshotId: null,
        ...(receiptRecorded ? { pendingCollectionCompletion: null, pendingSourceCoverage: null, partialCollectionRunId: null } : {}),
        lastRunSummary: {
          runId, completedAt: Date.now(), memberCount: countMemberCards(live.memberSnapshots),
          gatheredCount: jobs.length, listingsSent: sent?.sent ?? null, fullCollection,
        },
        rerunOutcome: null,
        errorMessage: finalizationError,
      });
      return finalizationError
        ? outcome('recovery-finalization-failed', { runId, resultDisposition: 'collection-only', error: finalizationError })
        : outcome('completed', { runId, resultDisposition: 'collection-only' });
    } finally {
      finishingRef.current = false;
      setFinishing(false);
    }
  }, [addToast, canvasFilePath, getNode, id, operation, sendListings, updateGlobal, write]);
  useEffect(() => { finishRunRef.current = finishRun; }, [finishRun]);

  const failRun = useCallback((message, priorState) => {
    write({
      hubState: priorState, queuedModuleRun: null, errorMessage: message,
    });
    addToast({ title: 'Job Search Coordinator', description: message, type: 'error' });
  }, [addToast, write]);

  // A run that returns early after it was queued or began preparing (nothing due, a newer
  // claim, a commit that never landed) must not leave the card showing a wait it no longer has.
  // A cancelled run is left alone: Stop and quit write the card's state themselves.
  const releaseTransientState = useCallback((priorState, cancelled) => {
    if (cancelled() || !['queued', 'interpreting-preferences'].includes(hubStateRef.current)) return;
    write({ hubState: priorState, queuedModuleRun: null });
  }, [write]);

  /** Prepare each member in turn: a member's AI step may be a manual hand-off, one at a time. */
  const prepareMembers = useCallback(async (admitted, { manualAiRunId, cancelled, career = null }) => {
    const prepared = [];
    const cardIdOf = (member) => splitPassMemberId(member.memberId).cardId;
    preparingRef.current = { memberIds: [...new Set(admitted.map(cardIdOf))], manualAiRunId };
    // A pause note left by an earlier run must not mark this one.
    for (const staleId of preparingRef.current.memberIds) clearPauseRequested(staleId);
    for (let index = 0; index < admitted.length; index += 1) {
      const member = admitted[index];
      const { cardId, passKey } = splitPassMemberId(member.memberId);
      preparingRef.current.currentMemberId = member.memberId;
      // A pass view is rebuilt from the card's live data, after the earlier passes' patches landed.
      const liveCard = getNode(cardId)?.data;
      const live = (liveCard ? buildPassMemberData(liveCard, passKey) : null) || member.data;
      setPrepStatus({ index, total: admitted.length, label: memberLabel(live) });
      write({ hubState: 'interpreting-preferences' });
      const prep = await prepareMemberRun({
        data: live,
        nodeId: cardId,
        careerSnapshotId: member.careerSnapshotId,
        // The Coordinator's one career data, for every member (admission proved each member carries it).
        profile: career ? career.profile : live.resumeProfile,
        careerData: career ? (career.careerData || '') : (live.careerData || ''),
        resumeFingerprint: career ? (career.fingerprint || '') : (live.resumeFingerprint || ''),
        preferredLocation: member.preferredLocation,
        manualAiRunId,
        api: window.electronAPI,
        isCancelled: cancelled,
        isCurrent: () => careerSnapshotBindingMatches({ careerSnapshotId: getNode(cardId)?.data?.careerSnapshotId }, member.careerSnapshotId),
        log: line => EventLogger.log(line),
      });
      // The member's step is answered (or it never needed one): its hand-off is no longer open, so a
      // run that ends before search-jobs commits must not leave it saved as paused. A cancelled
      // preparation keeps its marker: Stop and quit pause a genuinely open hand-off.
      if (!prep.cancelled) {
        updateGlobal(id, (node) => {
          const existing = readPreSearchMarker(node?.data?.manualAiPreSearch, id);
          if (!existing || existing.runId !== manualAiRunId) return null;
          return { manualAiPreSearch: settlePendingStep(existing, { runId: manualAiRunId, memberId: member.memberId }) };
        });
      }
      if (prep.cancelled) {
        // A person's "Pause & save" on this member cancelled the hand-off (not the Coordinator's Stop/quit).
        if (!cancelled() && consumePauseRequested(cardId)) write(markResumeOnStartPatch(id));
        return { cancelled: true };
      }
      if (prep.superseded) return { superseded: true, memberId: member.memberId };
      // The member's own card shows the role lock and queries a solo run would leave.
      updateGlobal(cardId, (node) => (
        careerSnapshotBindingMatches({ careerSnapshotId: node?.data?.careerSnapshotId }, member.careerSnapshotId)
          ? passPatchToCardPatch(node.data, passKey, prep.memberPatch) : null));
      prepared.push({ member, prep, data: { ...live, ...prep.memberPatch } });
    }
    return { prepared };
  }, [getNode, id, updateGlobal, write]);

  /** The Coordinator's own unfinished saved run, if any. Null when there is none or it is not ours. */
  const refreshResumeOffer = useCallback(async () => {
    if (!canvasFilePath || !window.electronAPI?.peekJobRun) {
      setResumeOffer(null);
      setResumeOfferChecked(true);
      setRecoveryPeekSucceeded(false);
      return null;
    }
    try {
      const info = await window.electronAPI.peekJobRun({ canvasFilePath, nodeId: id });
      const own = isOwnIncompleteOffer(info, id) ? info : null;
      setResumeOffer(own);
      setResumeOfferChecked(true);
      setRecoveryPeekSucceeded(true);
      // Source cards are separate nodes and cannot read this hook's offer.
      // Publish the manual pause as transient UI state so their Solve controls
      // stay fenced until Resume clears the manifest disposition.
      const needsExplicitResume = own?.recoveryDisposition === 'manual';
      if (getNode(id)?.data?.providerPhaseAwaitingResume !== needsExplicitResume) {
        write({ providerPhaseAwaitingResume: needsExplicitResume });
      }
      // Persisted so attach/detach and Undo stay refused while a saved run exists.
      // Written only on a change, so opening a canvas does not mark it edited.
      const savedRunId = own?.runId || null;
      if ((getNode(id)?.data?.savedRunId || null) !== savedRunId) write({ savedRunId });
      return own;
    } catch (error) {
      EventLogger.error(`[JobCoordinator][${id}] Could not inspect the saved run:`, error);
      // Not left unchecked: that would hold career changes until the next peek.
      setResumeOfferChecked(true);
      setRecoveryPeekSucceeded(false);
      return null;
    }
  }, [canvasFilePath, getNode, id, write]);

  // A restart, or a run that ended without finishing, leaves its manifest on disk
  // and the card at rest. Looking when the card mounts is what makes that run reachable.
  // (The workspace startup hook plans a Coordinator manifest as awaiting-mounted-recovery
  // but exposes that state to no node, so this peek is the whole recovery trigger.)
  useEffect(() => {
    // Deferred a tick so the peek never sets state inside the effect itself.
    const timer = setTimeout(() => { void refreshResumeOffer(); }, 0);
    return () => clearTimeout(timer);
  }, [refreshResumeOffer]);

  // The workspace's startup scan found this Coordinator's saved run (it plans a Coordinator
  // manifest as awaiting-mounted-recovery for exactly this card). It only looks again and asks
  // the panel to focus Resume: nothing is started, Resume stays an explicit click.
  const startupOffer = coordinatorStartupOfferFor(startupRecoveryPlan, id);
  const startupOfferRunId = startupOffer?.runId || null;
  useEffect(() => {
    if (!startupOfferRunId) return undefined;
    const timer = setTimeout(() => { void refreshResumeOffer(); }, 0);
    return () => clearTimeout(timer);
  }, [refreshResumeOffer, startupOfferRunId]);

  // A manual AI hand-off opened by one of this run's members before search-jobs was called leaves
  // no manifest. Note it on the node so a later Run can continue the same run with its frozen window.
  useEffect(() => {
    const onPending = (event) => {
      const detail = event.detail || {};
      const preparing = preparingRef.current;
      const frozen = frozenRunRef.current;
      if (!detail.runId || detail.runId !== preparing.manualAiRunId || !preparing.memberIds.includes(detail.nodeId) || !frozen) return;
      updateGlobal(id, (node) => {
        const existing = readPreSearchMarker(node?.data?.manualAiPreSearch, id);
        if (node?.data?.manualAiPreSearch && !existing) return null;
        const marker = existing?.runId === detail.runId ? existing : buildPreSearchMarker({
          coordinatorId: id, runId: detail.runId, startedAt: frozen.startedAt, profileFingerprint: frozen.profileFingerprint, members: frozen.members,
        });
        if (!marker) return null;
        return {
          manualAiPreSearch: notePendingStep(marker, {
            runId: detail.runId, memberId: preparing.currentMemberId || detail.nodeId, task: detail.task || null, stepKey: detail.stepKey || null,
          }),
        };
      });
    };
    // The person cancelled the hand-off itself: there is nothing left to continue.
    const onCancelled = (event) => {
      const detail = event.detail || {};
      updateGlobal(id, (node) => {
        const marker = node?.data?.manualAiPreSearch;
        return marker?.runId && marker.runId === detail.runId && markerHasCardMember(marker, detail.nodeId) ? { manualAiPreSearch: null } : null;
      });
    };
    document.addEventListener('non-api-ai-node-pending', onPending);
    document.addEventListener('non-api-ai-node-cancelled', onCancelled);
    return () => {
      document.removeEventListener('non-api-ai-node-pending', onPending);
      document.removeEventListener('non-api-ai-node-cancelled', onCancelled);
    };
  }, [getNode, id, updateGlobal]);

  /**
   * Everything after search-jobs answers, for a fresh run and a resumed one:
   * stage the coverage, pause in sources-ready on a block, otherwise finish.
   */
  const settleSearch = useCallback(async ({ result, careerSnapshotId, enabledSourceIds, cancelled, finishReason = 'collected' }) => {
    const runId = typeof result.runId === 'string' ? result.runId : '';
    jobRunIdRef.current = runId || null;

    // Stage the collection's coverage. The run token is claimed in the same
    // write, and only while the node is still the searching one that began it.
    const staged = buildStagedCollectionPatch(result, {
      runId, careerSnapshotId, participatingSourceIds: enabledSourceIds,
    });
    // A source skipped while the search was still running had no staged
    // coverage to change then; apply it now. The ref's run id is null during
    // the search, because the run's id arrives only with the result.
    const early = skippedDuringSearchRef.current;
    const skippedEarly = early.runId == null || early.runId === runId ? [...early.sourceIds] : [];
    const stagedWithSkips = skippedEarly.length > 0 && staged.pendingSourceCoverage
      ? { ...staged, pendingSourceCoverage: skippedEarly.reduce(applySourceSkipToPendingCoverage, staged.pendingSourceCoverage) }
      : staged;
    updateGlobal(id, (node) => (cancelled() || !runId || !canClaimJobRunCollectionCompletion(node?.data, {
      runId, careerSnapshotId, hubState: 'searching',
    }) ? null : stagedWithSkips));
    const warnings = reconcileJobSourceWarnings(Array.isArray(result.scrapeWarnings) ? result.scrapeWarnings : [], warningOverridesRef.current);
    const blocking = warnings.filter(isJobSourceWarningGating);
    const foundJobs = Array.isArray(result.jobs) ? result.jobs : [];
    const gatheredCount = result.gatheredCount ?? result.rawCount ?? foundJobs.length;
    scrapeWarningsRef.current = warnings;
    pendingJobsRef.current = foundJobs;
    gatheredCountRef.current = gatheredCount;
    const caveats = normalizeCollectionScopeCaveats(result.collectionScopeCaveats);
    const savings = result.coordinatorSavings && typeof result.coordinatorSavings === 'object' ? result.coordinatorSavings : null;
    const stagedWrite = {
      ...(savings ? { lastRunSavings: { ...savings, runId } } : {}),
      scrapeWarnings: warnings, collectionScopeCaveats: caveats, jobRunId: runId, jobCount: foundJobs.length, gatheredCount,
    };
    if (blocking.length > 0 && finishReason !== 'user-finished-partial') {
      // Main seals the paused run's listings for Solve; when it could not,
      // every Solve would be refused, so say so once here instead.
      const solveUnavailable = result.parentSealed === false;
      if (solveUnavailable) {
        EventLogger.error(`[JobCoordinator][${id}] Paused run ${runId} has no sealed listings for Solve: ${result.parentSealReason || 'unknown'}`);
      }
      // Recorded per run so Auto-Solve does not press Solve on a run whose
      // every Solve would be refused, and so the bug report can name the
      // failed seal instead of showing it as a no-progress stall.
      const sealReason = typeof result.parentSealReason === 'string' && /^[a-z0-9-]{1,64}$/.test(result.parentSealReason)
        ? result.parentSealReason : 'unknown';
      const solveParentSeal = result.parentSealed === true ? { runId, sealed: true }
        : solveUnavailable ? { runId, sealed: false, reason: sealReason } : null;
      write({
        ...stagedWrite, hubState: 'sources-ready', pendingJobs: foundJobs, pendingCareerSnapshotId: careerSnapshotId,
        solveParentSeal,
        ...(solveUnavailable ? { errorMessage: COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE } : {}),
      });
      cards.ensureBlockedSourceCards(blocking, enabledSourceIds);
      return outcome('paused', { runId, error: 'Resolve or skip the blocked job sources before this search can finish.' });
    }
    write(stagedWrite);
    // The staged write above must be observable before the end of the run reads it back.
    if (!await waitForJobRendererCommit({
      isCurrent: () => !cancelled(),
      isCommitted: () => getNode(id)?.data?.jobRunId === runId
        && (getNode(id)?.data?.pendingCollectionCompletion != null || getNode(id)?.data?.partialCollectionRunId === runId),
      waitForFrame: waitForRendererCommitFrame,
    })) return outcome('superseded', { runId });
    return await finishRun({ reason: finishReason });
  }, [cards, finishRun, getNode, id, updateGlobal, write, jobRunIdRef]);

  const run = useCallback(async ({ runOrigin = 'initial' } = {}) => {
    if (!window.electronAPI?.searchJobs) return outcome('failed', { error: 'Job Search processing is unavailable.' });
    if (isJobWorkflowDeletionPending(id)) return outcome('cancelled', { error: 'This Coordinator is pending deletion.' });
    const live = getNode(id)?.data || data;
    if (live.locked) return outcome('not-ready', { error: 'Unlock this Coordinator to run it.' });
    // A run paused in sources-ready owns the gathered listings; a fresh run would wipe them.
    if (live.hubState === 'sources-ready' || hubStateRef.current === 'sources-ready') {
      return outcome('not-ready', { error: 'Finish or stop the paused search before starting another.' });
    }
    if (guard.active || admissionRef.current) return outcome('busy', { error: 'This Coordinator is already running.' });
    if (!canvasFilePath) return outcome('not-ready', { error: 'Save the canvas before running a Coordinator.' });
    const priorState = live.hubState === 'done' ? 'done' : 'empty';
    const early = admitCoordinatorMembers(getCoordinatorMembers(id, getNodes(), getEdges()), getNode, { coordinatorData: live });
    if (!early.ok) {
      failRun(early.error, priorState);
      return outcome('not-ready', { error: early.error, memberId: early.memberId });
    }
    EventLogger.log(`[JobCoordinator][${id}] Run requested`);
    const cancelled = epoch.start();
    admissionRef.current = true;
    let lease = null;
    let token = null;
    try {
      const showQueue = queueReporter('Job search');
      lease = await moduleRunQueue.acquireModuleRun({
        nodeId: id, kind: 'jobsearch', lane: 'job-search', label: 'Job search',
        onQueued: showQueue,
        onQueueUpdate: showQueue,
        onStart: () => { if (cancelled() || isJobWorkflowDeletionPending(id)) throw new Error('Node deleted'); },
      });
      noteLaneGranted();
      write({ queuedModuleRun: null, resumeOnStart: false });
      const turn = getNode(id)?.data;
      if (!turn || turn.locked || isJobWorkflowDeletionPending(id)) {
        failRun('This Coordinator became unavailable while it was queued.', priorState);
        return outcome('not-ready');
      }
      // Adopt newer shared scan memory into every member before windows and queries are computed.
      const adoptedMemberIds = [];
      for (const memberId of getCoordinatorMembers(id, getNodes(), getEdges())) {
        const before = getNode(memberId)?.data;
        if (await adoptScanMemory({ canvasFilePath, nodeId: memberId, getNode, updateGlobal, careerSnapshotId: turn.careerSnapshotId })) {
          adoptedMemberIds.push({ memberId, before });
        }
      }
      if (adoptedMemberIds.length > 0 && !cancelled()) {
        // Admission and windows must read the adopted data, not a stale render.
        await waitForJobRendererCommit({
          isCurrent: () => !cancelled(),
          isCommitted: () => adoptedMemberIds.every(({ memberId, before }) => getNode(memberId)?.data !== before),
          waitForFrame: waitForRendererCommitFrame,
        });
      }
      if (cancelled()) return outcome('cancelled');
      // Members are frozen here, at the turn, and every one is checked again.
      const admission = admitCoordinatorMembers(getCoordinatorMembers(id, getNodes(), getEdges()), getNode, { coordinatorData: turn });
      if (!admission.ok) {
        failRun(admission.error, priorState);
        return outcome('not-ready', { error: admission.error, memberId: admission.memberId });
      }
      // A manual AI step left open before the search began continues that same run: the saved
      // window, due platforms and run id replace today's (a recovery never consults the cooldown).
      let recovered = null;
      if (turn.manualAiPreSearch) {
        recovered = resolvePreSearchRecovery(turn.manualAiPreSearch, { coordinatorId: id, memberIds: admission.members.map(member => member.memberId),
          currentByMember: Object.fromEntries(admission.members.map(member => [member.memberId, {
            locationText: memberRunSettings(member.data).locationText,
            preferencesKey: sourceReadContextKey(member.data.jobPreferences),
          }])),
        });
        if (!recovered.ok) {
          failRun(recovered.error, priorState);
          return outcome('not-ready', { error: recovered.error });
        }
        EventLogger.log(`[JobCoordinator][${id}] Continuing the saved pre-search step with its original window`);
      }
      // The 24-hour per-platform cooldown, member by member as a solo click
      // decides it. A member with nothing due sits the run out; nothing due
      // anywhere refuses the run like a solo click would.
      const cooldown = recovered
        ? {
          dueByMember: recovered.dueByMember,
          unionDue: [...new Set(Object.values(recovered.dueByMember).flat())],
          earliestNextEligibleAt: null,
          careerChangeNote: '',
        }
        : await planMemberCooldowns(admission.members, {
          compareCareerSnapshots: window.electronAPI?.compareCareerSnapshots
            ? (args) => window.electronAPI.compareCareerSnapshots(args)
            : null,
          isCurrent: (memberId, memberData) => getNode(splitPassMemberId(memberId).cardId)?.data?.careerSnapshotId === memberData.careerSnapshotId,
          log: line => EventLogger.log(line),
        });
      if (cancelled()) return outcome('cancelled');
      if (!recovered) {
        for (const line of describeCooldownPlan(cooldown, admission.members.map(member => member.memberId))) {
          EventLogger.log(`[JobCoordinator][${id}] ${line}`);
        }
      }
      if (cooldown.unionDue.length === 0) {
        // A saved pre-search step records no next-eligible time, so it names none.
        const nextAtSentence = Number.isFinite(cooldown.earliestNextEligibleAt)
          ? ` The next one can run after ${new Date(cooldown.earliestNextEligibleAt).toLocaleString()}.`
          : '';
        const careerChangeNote = cooldown.careerChangeNote || '';
        addToast({
          title: 'Already searched in the last 24 hours',
          description: `Every selected job site finished a search in the last 24 hours.${nextAtSentence}${careerChangeNote}`,
          type: 'info',
        });
        EventLogger.log(`[JobCoordinator][${id}] Every member's platforms were scraped in the last 24 hours — nothing scraped`);
        return outcome('not-ready', {
          reason: 'platforms-recently-scraped',
          error: `Every selected job platform finished a scrape in the last 24 hours.${nextAtSentence}${careerChangeNote}`,
        });
      }
      const admitted = admission.members.filter(member => (cooldown.dueByMember[member.memberId] || []).length > 0);
      const unionIds = coordinatorUnionSources(admitted.map(member => ({
        enabledSourceIds: cooldown.dueByMember[member.memberId],
      })));

      // Sign-in checks come before anything is spent or claimed.
      const loginIds = getJobAuthPreflightSourceIds(ids => ids.filter(platformId => unionIds.includes(platformId)));
      const notLoggedIn = (await Promise.all(loginIds.map(async (platformId) => {
        const res = await window.electronAPI.checkJobPlatformAuth?.({ platformId });
        return res?.connected ? null : (JOB_SOURCE_BY_ID[platformId]?.name || platformId);
      }))).filter(Boolean);
      if (cancelled()) return outcome('cancelled');
      if (notLoggedIn.length > 0) {
        throw new Error(`Log in to ${notLoggedIn.join(', ')} first (Settings → Job Platform Logins)`);
      }

      token = guard.start();
      if (!token) return outcome('busy');
      const identity = await coordinatorRunIdentity(admitted.map(member => ({
        memberId: member.memberId,
        careerSnapshotId: member.careerSnapshotId,
        profileFingerprint: normalizeResumeProfileFingerprint(member.data.resumeFingerprint),
      })));
      if (recovered && preSearchProfileMismatch(recovered, identity.profileFingerprint)) {
        const message = 'This saved step belongs to different career data. Discard it before starting a new search.';
        failRun(message, priorState);
        return outcome('not-ready', { error: message });
      }
      const effectiveRunOrigin = recovered ? 'manual-ai-resume' : runOrigin;
      const capability = await operation.claim(effectiveRunOrigin, identity.careerSnapshotId);
      if (!capability) return outcome('superseded', { error: 'A newer Job Search operation was admitted first.' });
      if (cancelled()) return outcome('cancelled');

      // A fresh run starts clean: the previous run's staging and results go.
      scrapeWarningsRef.current = [];
      pendingJobsRef.current = null;
      gatheredCountRef.current = 0;
      jobRunIdRef.current = null;
      warningOverridesRef.current.clear();
      skippedDuringSearchRef.current = { runId: null, sourceIds: new Set() };
      document.dispatchEvent(new CustomEvent('job-source-progress-reset', { detail: { hubId: id } }));
      write({
        hubState: 'interpreting-preferences',
        errorMessage: null, rerunOutcome: null, rerunNotice: null, resultDisposition: null,
        briefsFrozenNote: null, lastRunSavings: null,
        jobRunId: null, scoredJobs: [], pendingJobs: null, pendingCollectionCompletion: null,
        pendingSourceCoverage: null, partialCollectionRunId: null, scrapeWarnings: [],
        finalSourceCounts: {}, collectionScopeCaveats: [], providerPhaseAwaitingResume: false,
        careerSnapshotId: identity.careerSnapshotId,
        resumeFingerprint: identity.profileFingerprint,
        canonicalLocation: '',
      });
      const manualAiRunId = recovered ? recovered.runId : createManualAiRunId(id);
      // Each member's window is frozen now, before any AI step can pause the run, and a pause
      // keeps exactly these values. The same instant builds the snapshots below.
      const windowNow = recovered ? new Date(recovered.recovery.startedAt) : new Date();
      frozenRunRef.current = {
        startedAt: recovered ? recovered.recovery.startedAt : windowNow.getTime(),
        profileFingerprint: identity.profileFingerprint,
        members: recovered
          ? Object.entries(recovered.marker.members).map(([memberId, frozen]) => ({ memberId, ...frozen }))
          : admitted.map(member => ({
            memberId: member.memberId,
            ...memberSearchWindows({ memberId: member.memberId, data: member.data, now: windowNow, sourceIds: cooldown.dueByMember[member.memberId] }),
            locationText: memberRunSettings(member.data).locationText,
            preferencesKey: sourceReadContextKey(member.data.jobPreferences),
          })),
      };
      const prepared = await prepareMembers(
        admitted.map(member => ({ ...member, preferredLocation: memberRunSettings(member.data).locationText })),
        { manualAiRunId, cancelled, career: admission.career || null },
      );
      if (prepared.cancelled || cancelled()) return outcome('cancelled');
      if (prepared.superseded) {
        const message = 'A member\'s career data changed while the run was being prepared.';
        failRun(message, priorState);
        return outcome('superseded', { error: message, memberId: prepared.memberId });
      }

      const built = prepared.prepared.map(({ member, prep, data: memberData }) => buildMemberSnapshot({
        memberId: member.memberId, data: memberData, careerSnapshotId: member.careerSnapshotId, prep,
        sourceIds: cooldown.dueByMember[member.memberId], now: windowNow, multiLocation: member.multiLocation === true,
      }));
      const snapshots = recovered ? applyFrozenMemberWindows(built.map(entry => entry.snapshot), recovered.marker) : built.map(entry => entry.snapshot);
      const locals = built.map(entry => entry.local);
      const finalIdentity = await coordinatorRunIdentity(snapshots);
      if (finalIdentity.careerSnapshotId !== identity.careerSnapshotId) {
        failRun('A member\'s career data changed while the run was being prepared.', priorState);
        return outcome('superseded');
      }
      const payload = buildCoordinatorSearchPayload({
        coordinatorId: id, canvasFilePath, manualAiRunId, identity: finalIdentity,
        operationAuthority: operation.authorityFor(capability), snapshots,
        profileLocations: [...new Set(admitted.flatMap(member => member.data.resumeProfile?.locations || []))],
        initialLookbackDays: Math.max(...locals.map(local => local.lookbackDays || 0)) || null,
        runOrigin: effectiveRunOrigin,
        // A recovery replays its frozen window and carries nothing from earlier runs.
        carryOvers: recovered ? null : built.map(entry => entry.carry),
        manualAiPreSearchRecovery: recovered ? recovered.recovery : null,
      });
      if (payload.queries.length === 0) {
        failRun('None of the connected Job Searches produced a search query.', priorState);
        return outcome('not-ready');
      }
      let searchingCommitted = false;
      const runLimits = coordinatorRunLimits(snapshots);
      updateGlobal(id, (node) => {
        if (cancelled() || !careerSnapshotBindingMatches({ careerSnapshotId: node?.data?.careerSnapshotId }, identity.careerSnapshotId)) return null;
        searchingCommitted = true;
        hubStateRef.current = 'searching';
        return {
          hubState: 'searching',
          memberSnapshots: snapshots,
          runMembers: locals,
          queryCount: payload.queries.length,
          queries: payload.queries,
          enabledSourceIds: payload.enabledSourceIds,
          collectionLimits: runLimits,
          searchWindow: unionSourceWindows(snapshots).searchWindow,
          collectionScopeCaveats: [],
          // Preparation is over and a manifest now carries the run: the pre-search step is spent.
          manualAiPreSearch: null,
        };
      });
      setPrepStatus(null);
      if (!await waitForJobRendererCommit({
        isCurrent: () => !cancelled(),
        isCommitted: () => searchingCommitted && getNode(id)?.data?.hubState === 'searching',
        waitForFrame: waitForRendererCommitFrame,
      })) return outcome('superseded');

      // Preparation is over: let the next Coordinator prepare while this one scrapes.
      releaseLaneForScrape(lease, 'run');
      cards.ensureSourceCards({ sourceIds: payload.enabledSourceIds, frameSourceCards: true });
      const result = await window.electronAPI.searchJobs({ ...payload, compactResult: true });
      if (cancelled()) return outcome('cancelled', { runId: jobRunIdRef.current });
      if (result?.operationSuperseded === true) return outcome('superseded', { runId: jobRunIdRef.current });
      if (!result?.success) {
        if (Array.isArray(result?.notLoggedIn) && result.notLoggedIn.length > 0) {
          throw new Error(`Log in to ${result.notLoggedIn.map(loginId => JOB_SOURCE_BY_ID[loginId]?.name || loginId).join(', ')} first (Settings → Job Platform Logins)`);
        }
        throw new Error(result?.error || 'Job search failed');
      }
      const completeResult = await hydrateTransferredSearchJobs(result, cancelled);
      if (cancelled()) return outcome('cancelled', { runId: jobRunIdRef.current });
      return await settleSearch({ result: completeResult, careerSnapshotId: identity.careerSnapshotId, enabledSourceIds: payload.enabledSourceIds, cancelled });
    } catch (error) {
      if (!lease) noteQueueCancellation(error);
      if (cancelled() || isNodeDeletedAbort(error)) return outcome('cancelled');
      EventLogger.error(`[JobCoordinator][${id}] Run failed:`, error);
      failRun(error?.message || 'The Coordinator run failed.', priorState);
      return outcome('failed', { error: error?.message || String(error) });
    } finally {
      setPrepStatus(null);
      preparingRef.current = { memberIds: [], manualAiRunId: null };
      frozenRunRef.current = null;
      admissionRef.current = false;
      if (token) guard.finish(token);
      lease?.release?.();
      releaseTransientState(priorState, cancelled);
      // A run that ended unfinished (or was refused for a saved one) leaves a checkpoint to offer.
      void refreshResumeOffer();
    }
  }, [addToast, canvasFilePath, cards, data, epoch, failRun, refreshResumeOffer, releaseTransientState, settleSearch, getEdges, getNode, getNodes, id, moduleRunQueue, operation, prepareMembers, updateGlobal, write, guard, jobRunIdRef, queueReporter, noteLaneGranted, noteQueueCancellation, releaseLaneForScrape]);

  /**
   * Continue the saved run with the preferences it started with, or finish it with
   * the listings already saved. Members come from the manifest's frozen set,
   * never from the member nodes as they are now.
   */
  const resumeRun = useCallback(async ({ offer: requested = null, finishWithSavedListings = false, onVerified = null } = {}) => {
    if (!window.electronAPI?.searchJobs || !window.electronAPI?.peekJobRun) return outcome('failed', { error: 'Job Search processing is unavailable.' });
    if (isJobWorkflowDeletionPending(id)) return outcome('cancelled', { error: 'This Coordinator is pending deletion.' });
    const live = getNode(id)?.data || data;
    if (live.locked) return outcome('not-ready', { error: 'Unlock this Coordinator to resume it.' });
    if (guard.active || admissionRef.current) return outcome('busy', { error: 'This Coordinator is already running.' });
    if (!canvasFilePath) return outcome('not-ready', { error: 'Save the canvas before resuming a Coordinator.' });
    const offered = requested || resumeOffer;
    if (!isOwnIncompleteOffer(offered, id)) return outcome('not-found');
    if (!finishWithSavedListings) {
      const frozen = frozenResumeMembers(offered, live);
      const selected = coordinatorUnionSources(frozen);
      const loginIds = getJobAuthPreflightSourceIds(ids => ids.filter(platformId => selected.includes(platformId)));
      const notLoggedIn = (await Promise.all(loginIds.map(async platformId => {
        try {
          const status = await window.electronAPI.checkJobPlatformAuth?.({ platformId });
          return status?.connected ? null : (JOB_SOURCE_BY_ID[platformId]?.name || platformId);
        } catch { return JOB_SOURCE_BY_ID[platformId]?.name || platformId; }
      }))).filter(Boolean);
      if (notLoggedIn.length > 0) {
        const error = `Sign in to ${notLoggedIn.join(', ')} in Settings → Job Platform Logins before resuming. The saved search was kept and nothing was started.`;
        addToast({ title: 'Log In Before Resume', description: error, type: 'warning' });
        return outcome('not-ready', { error, reason: 'platform-login-required' });
      }
    }
    EventLogger.log(`[JobCoordinator][${id}] Resume requested run=${offered.runId} finishWithSavedListings=${finishWithSavedListings === true}`);
    const priorState = live.hubState === 'done' ? 'done' : 'empty';
    const cancelled = epoch.start();
    admissionRef.current = true;
    let lease = null;
    let token = null;
    try {
      const showQueue = queueReporter('Resume job search');
      lease = await moduleRunQueue.acquireModuleRun({
        nodeId: id, kind: 'jobsearch', lane: 'job-search', label: 'Resume job search',
        onQueued: showQueue,
        onQueueUpdate: showQueue,
        onStart: () => { if (cancelled() || isJobWorkflowDeletionPending(id)) throw new Error('Node deleted'); },
      });
      noteLaneGranted();
      write({ queuedModuleRun: null, resumeOnStart: false });
      // The offer can be replaced while this waits its turn; bind to the saved run as it is now.
      const offer = await window.electronAPI.peekJobRun({ canvasFilePath, nodeId: id });
      if (cancelled()) return outcome('cancelled');
      if (!isOwnIncompleteOffer(offer, id) || offer.runId !== offered.runId) {
        failRun('The saved search changed while it was waiting. Look at it again before resuming.', priorState);
        return outcome('not-ready', { error: 'The saved search changed.' });
      }
      const turn = getNode(id)?.data || {};
      const snapshots = frozenResumeMembers(offer, turn);
      if (snapshots.length === 0) {
        failRun('This saved search has no saved Job Searches to resume with. Its checkpoint was kept.', priorState);
        return outcome('not-ready', { error: 'No frozen members.' });
      }
      token = guard.start();
      if (!token) return outcome('busy');
      const manualAiRunId = createManualAiRunId(id);
      const { identity, payload: base } = await buildResumePayload({
        coordinatorId: id, canvasFilePath, manualAiRunId, offer, snapshots, operationAuthority: null, finishWithSavedListings,
      });
      if (!finishWithSavedListings && base.enabledSourceIds?.length) {
        const loginIds = getJobAuthPreflightSourceIds(ids => ids.filter(platformId => base.enabledSourceIds.includes(platformId)));
        const notLoggedIn = (await Promise.all(loginIds.map(async platformId => {
          try {
            const status = await window.electronAPI.checkJobPlatformAuth?.({ platformId });
            return status?.connected ? null : (JOB_SOURCE_BY_ID[platformId]?.name || platformId);
          } catch { return JOB_SOURCE_BY_ID[platformId]?.name || platformId; }
        }))).filter(Boolean);
        if (notLoggedIn.length > 0) {
          const error = `Sign in to ${notLoggedIn.join(', ')} in Settings → Job Platform Logins before resuming. The saved search was kept and nothing was started.`;
          addToast({ title: 'Log In Before Resume', description: error, type: 'warning' });
          return outcome('not-ready', { error, reason: 'platform-login-required' });
        }
      }
      if (identity.careerSnapshotId !== offer.careerSnapshotId) {
        failRun('This saved search belongs to different career data than its saved Job Searches. Its checkpoint was kept.', priorState);
        return outcome('superseded', { error: 'Snapshot set mismatch.' });
      }
      const capability = await operation.claim('crash-resume', identity.careerSnapshotId, {
        runId: offer.runId, predecessor: offer.operationAuthority || null,
      });
      if (!capability) {
        failRun('The saved search could not claim its recovery receipt. Its listings were kept; try Resume again.', priorState);
        return outcome('superseded', { error: 'A newer Job Search operation was admitted first.' });
      }
      if (cancelled()) return outcome('cancelled');
      const payload = { ...base, operationAuthority: operation.authorityFor(capability) };
      const changed = changedPreferencesMemberIds(snapshots, memberId => getNode(memberId)?.data);
      onVerified?.(offer.runId);
      const finishReason = finishWithSavedListings || offer.collectionDisposition === 'user-finished-partial' ? 'user-finished-partial' : 'collected';
      const unfinished = new Set(offer.unfinishedSourceIds || []);
      if (finishReason !== 'user-finished-partial' && unfinished.size > 0) {
        document.dispatchEvent(new CustomEvent('job-source-progress-reset', {
          detail: { hubId: id, sourceIds: [...unfinished], clearPersistedProgress: true, preserveRunGeneration: true },
        }));
      }
      scrapeWarningsRef.current = [];
      pendingJobsRef.current = null;
      gatheredCountRef.current = 0;
      jobRunIdRef.current = offer.runId;
      warningOverridesRef.current.clear();
      skippedDuringSearchRef.current = { runId: null, sourceIds: new Set() };
      let searchingCommitted = false;
      updateGlobal(id, (node) => {
        if (cancelled()) return null;
        searchingCommitted = true;
        hubStateRef.current = 'searching';
        const showsEarlierRun = typeof node?.data?.jobRunId === 'string' && node.data.jobRunId && node.data.jobRunId !== offer.runId;
        return {
          hubState: 'searching',
          errorMessage: null,
          providerPhaseAwaitingResume: false,
          careerSnapshotId: identity.careerSnapshotId,
          resumeFingerprint: identity.profileFingerprint,
          memberSnapshots: snapshots,
          queryCount: payload.queries.length,
          queries: payload.queries,
          enabledSourceIds: payload.enabledSourceIds,
          collectionLimits: payload.collectionLimits,
          searchWindow: payload.searchWindow,
          briefsFrozenNote: changed.length > 0 ? COORDINATOR_PREFERENCES_CHANGED_NOTE : null,
          savedRunId: null,
          ...(showsEarlierRun ? { jobRunId: null } : {}),
        };
      });
      setResumeOffer(null);
      if (!await waitForJobRendererCommit({
        isCurrent: () => !cancelled(),
        isCommitted: () => searchingCommitted && getNode(id)?.data?.hubState === 'searching',
        waitForFrame: waitForRendererCommitFrame,
      })) return outcome('superseded', { runId: offer.runId });
      // A resume prepares nothing with AI: the lane is only its admission turn.
      releaseLaneForScrape(lease, 'resume');
      if (finishReason !== 'user-finished-partial') cards.ensureSourceCards({ sourceIds: payload.enabledSourceIds, frameSourceCards: false });
      const result = await window.electronAPI.searchJobs({ ...payload, compactResult: true });
      if (cancelled()) return outcome('cancelled', { runId: offer.runId });
      if (result?.operationSuperseded === true) return outcome('superseded', { runId: offer.runId });
      if (!result?.success) {
        if (Array.isArray(result?.notLoggedIn) && result.notLoggedIn.length > 0) {
          throw new Error(`Log in to ${result.notLoggedIn.map(loginId => JOB_SOURCE_BY_ID[loginId]?.name || loginId).join(', ')} first (Settings → Job Platform Logins)`);
        }
        throw new Error(result?.error || 'Resuming the saved search failed');
      }
      const completeResult = await hydrateTransferredSearchJobs(result, cancelled);
      if (cancelled()) return outcome('cancelled', { runId: offer.runId });
      const settled = await settleSearch({
        result: completeResult, careerSnapshotId: identity.careerSnapshotId, enabledSourceIds: payload.enabledSourceIds, cancelled, finishReason,
      });
      // Stopping a saved search ends it here: platforms it never finished must not keep showing "Searching…".
      if (finishReason === 'user-finished-partial' && !cancelled()) resetInFlightSourceCards();
      return settled;
    } catch (error) {
      if (!lease) noteQueueCancellation(error);
      if (cancelled() || isNodeDeletedAbort(error)) return outcome('cancelled');
      EventLogger.error(`[JobCoordinator][${id}] Resume failed:`, error);
      failRun(error?.message || 'Resuming the saved search failed.', priorState);
      return outcome('failed', { error: error?.message || String(error) });
    } finally {
      admissionRef.current = false;
      if (token) guard.finish(token);
      lease?.release?.();
      releaseTransientState(priorState, cancelled);
      void refreshResumeOffer();
    }
  }, [addToast, canvasFilePath, cards, data, epoch, failRun, getNode, guard, id, jobRunIdRef, moduleRunQueue, operation, refreshResumeOffer, releaseTransientState, resetInFlightSourceCards, resumeOffer, settleSearch, updateGlobal, write, queueReporter, noteLaneGranted, noteQueueCancellation, releaseLaneForScrape]);

  /**
   * Stop a saved run that gathered no listings. There is nothing to finish with, so its checkpoint
   * is removed under a destructive clear receipt and the next Run starts fresh. Scan dates are not
   * moved: no platform's coverage was committed.
   */
  const discardEmptySavedRun = useCallback(async () => {
    const offer = resumeOffer;
    if (!offer?.runId || !canvasFilePath || admissionRef.current) return { success: false };
    admissionRef.current = true;
    try {
      const clear = await window.electronAPI?.clearJobAnalysisOperation?.({ canvasFilePath, hubId: id });
      const authority = clear?.cleared === true && clear?.receipt ? clear.receipt : null;
      const discarded = authority
        ? await window.electronAPI?.discardJobRun?.({ canvasFilePath, nodeId: id, runId: offer.runId, operationAuthority: authority })
        : null;
      if (discarded?.ok !== true) {
        addToast({ title: 'Stop was not completed', description: 'The saved search could not be removed safely, so it was kept.', type: 'error' });
        return { success: false };
      }
      EventLogger.log(`[JobCoordinator][${id}] Stopped the saved run ${offer.runId}, which had gathered no listings`);
      resetInFlightSourceCards();
      write({ savedRunId: null, resumeOnStart: false });
      return { success: true };
    } catch (error) {
      EventLogger.error(`[JobCoordinator][${id}] Stopping the saved run failed:`, error);
      addToast({ title: 'Stop was not completed', description: error?.message || 'The saved search was kept.', type: 'error' });
      return { success: false, error: error?.message };
    } finally {
      admissionRef.current = false;
      void refreshResumeOffer();
    }
  }, [addToast, canvasFilePath, id, refreshResumeOffer, resetInFlightSourceCards, resumeOffer, write]);

  /**
   * Stop: durable pause on the backend, then back to rest. The saved run stays on disk.
   * One Stop at a time: a press while one is pending joins it and starts nothing (no epoch
   * bump, member cancel, authority or IPC), so pressing again while main is slow to answer
   * does not queue up more pauses behind the first. The slot clears however the Stop ends,
   * so Stop can be tried again after a refusal.
   */
  const stop = useCallback(({ cause = 'user-stopped' } = {}) => {
    const { promise, joined } = joinOrStart(stopInFlightRef, async () => {
      const live = getNode(id)?.data || {};
      // Read before anything below changes it: a quit keeps a paused run's state.
      const wasSourcesReady = live.hubState === 'sources-ready' || hubStateRef.current === 'sources-ready';
      // Whether the queue entry under this id is the Coordinator's OWN run turn.
      // Its source cards' Solves also wait under this id (in their per-site
      // lanes), so cancelling something here does not by itself mean the run
      // never started: a paused (sources-ready) run with a waiting Solve must
      // still be paused durably below, not overwritten as "stopped while queued".
      const ownTurnQueued = live.hubState === 'queued' || hubStateRef.current === 'queued' || queuedAtRef.current != null;
      epoch.bump();
      const cancelledQueued = moduleRunQueue.cancelQueuedRunsOwnedByNode?.(id, 'Queued Job Search Coordinator cancelled') || 0;
      if (cancelledQueued && ownTurnQueued) {
        EventLogger.log(`[JobCoordinator][${id}] Stopped while queued cause=${cause} waited=${secondsSince(queuedAtRef.current)}s`);
        queuedAtRef.current = null;
        write({ queuedModuleRun: null, hubState: live.lastRunSummary ? 'done' : 'empty', ...(cause === 'app-quit' ? {} : { resumeOnStart: false }) });
        return { success: true };
      }
      if (cancelledQueued) EventLogger.log(`[JobCoordinator][${id}] Stop cancelled ${cancelledQueued} waiting Solve(s) cause=${cause}; pausing the run`);
      // Member preparation runs under each member's own id, which the pause below
      // does not reach: a manual hand-off there would stay open and hold the AI lane.
      // A run past preparation holds no lane at all (search-jobs runs outside it),
      // so the pause below is what stops it; quit reaches every Coordinator the
      // same way, through pauseForQuit, whether or not it holds the lane.
      const preparing = preparingRef.current;
      if (preparing.memberIds.length > 0 && window.electronAPI?.cancelNodeTaskAndWait) {
        await Promise.allSettled(preparing.memberIds.map(memberId => (
          window.electronAPI.cancelNodeTaskAndWait(memberId, cause, preparing.manualAiRunId ? [preparing.manualAiRunId] : [])
        )));
      }
      const authority = operation.authorityFor();
      let acknowledgement = null;
      try {
        acknowledgement = await window.electronAPI?.pauseJobRunAndCancel?.({
          canvasFilePath, nodeId: id, runId: jobRunIdRef.current || null, cause, operationAuthority: authority,
        });
        if (acknowledgement?.settled !== true) throw new Error('The Coordinator did not confirm that its saved work had stopped. Try Stop again.');
      } catch (error) {
        EventLogger.error(`[JobCoordinator][${id}] Stop not acknowledged run=${acknowledgement?.runId || jobRunIdRef.current || 'not-yet-assigned'} cause=${cause}:`, error);
        addToast({ title: 'Stop not confirmed', description: error?.message || 'Try Stop again.', type: 'error' });
        return { success: false, error: error?.message };
      }
      operation.revoke();
      // The run main paused, as it acknowledged it: a Stop before the run id reached this card still names it.
      EventLogger.log(`[JobCoordinator][${id}] Stopped run=${acknowledgement?.runId || jobRunIdRef.current || 'not-yet-assigned'} cause=${cause}`);
      setPrepStatus(null);
      // A quit pauses a sources-ready run as it was, so after restart it still
      // shows its Solve/Finish panel (the saved-workflow quit patch keeps it too).
      // A person's Stop ends it as before.
      const keepPausedRun = cause === 'app-quit' && wasSourcesReady;
      // The pause just saved a run, but the resume offer is only re-read below. Until that
      // answers, count a saved run as possible, so a career drop held during the search is
      // not applied under the saved run in that gap (2026-12-10 report).
      setResumeOfferChecked(false);
      const stoppedRunId = acknowledgement?.runId || jobRunIdRef.current || null;
      // Only an acknowledged quit pause resumes by itself after restart; any Stop clears the marker.
      const resumeMark = cause === 'app-quit' ? quitResumePatch(id, wasRunningAtPause(live.hubState, hubStateRef.current)) : { resumeOnStart: false };
      write(keepPausedRun
        ? { queuedModuleRun: null, errorMessage: null, ...resumeMark, ...(stoppedRunId ? { savedRunId: stoppedRunId } : {}) }
        : {
          hubState: live.lastRunSummary ? 'done' : 'empty', queuedModuleRun: null, errorMessage: null, ...resumeMark,
          ...(stoppedRunId ? { savedRunId: stoppedRunId } : {}),
        });
      resetInFlightSourceCards();
      // The stopped run is now a saved one: offer to continue it.
      void refreshResumeOffer();
      return { success: true };
    }, () => { if (!stopInFlightRef.current) setStopping(false); });
    if (joined) EventLogger.log(`[JobCoordinator][${id}] Stop already in progress; joined it cause=${cause}`);
    else setStopping(true);
    return promise;
  }, [addToast, canvasFilePath, epoch, getNode, id, moduleRunQueue, operation, refreshResumeOffer, resetInFlightSourceCards, write, jobRunIdRef]);

  /**
   * Quit: a Coordinator holding a run pauses it durably, like a Job Search card does.
   * A quit during a user's Stop joins that same pause rather than racing a second one
   * against it. If the joined Stop was not acknowledged, quit tries its own once, so a
   * refused user Stop does not by itself fail the quit.
   */
  const pauseForQuit = useCallback(async (options = {}) => {
    const disposition = coordinatorQuitDisposition({
      active: guard.active || admissionRef.current,
      hubState: hubStateRef.current,
      forceSavedRecovery: options?.forceSavedRecovery === true,
    });
    if (disposition === 'idle') return { success: true, idle: true };
    const joined = stopInFlightRef.current != null;
    let result = await stop({ cause: 'app-quit' });
    if (joined && result?.success !== true) result = await stop({ cause: 'app-quit' });
    return result?.success === true ? { success: true } : { success: false, error: result?.error };
  }, [guard, stop]);

  /** After a reload, or whenever no run is active, the saved node is the truth the refs mirror. */
  const syncRefsFromNode = useCallback((node) => {
    if (guard.active) return;
    scrapeWarningsRef.current = Array.isArray(node.scrapeWarnings) ? node.scrapeWarnings : [];
    pendingJobsRef.current = Array.isArray(node.pendingJobs) ? node.pendingJobs : null;
    gatheredCountRef.current = node.gatheredCount || 0;
    jobRunIdRef.current = node.jobRunId || null;
  }, [guard, jobRunIdRef]);

  return {
    syncRefsFromNode,
    run, stop, stopping, resumeRun, discardEmptySavedRun, pauseForQuit, resumeOffer, resumeOfferChecked, recoveryPeekSucceeded, startupOffer, refreshResumeOffer, finishRun, finishRunRef, finishing, guard, prepStatus,
    refs: { scrapeWarningsRef, pendingJobsRef, gatheredCountRef, jobRunIdRef, hubStateRef, warningOverridesRef, skippedDuringSearchRef },
    sendListings,
  };
}
