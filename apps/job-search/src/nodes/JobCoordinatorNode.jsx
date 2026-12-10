/**
 * Job Search Coordinator: runs the Job Searches connected to it as one search.
 * One lane turn, one scrape of the union of their queries, platforms and
 * windows, and the Job Board judges each listing by every member's own brief.
 * It owns the run (source cards, staging, stream, recovery) under its own id and
 * exposes the same owner fields a Job Search card does, so the source cards work
 * unchanged. See docs/job-search-coordinator-design.md.
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { useReactFlow, useStore } from '@xyflow/react';
import { Layers } from 'lucide-react';
import { CanvasNavigationContext } from '../../../../shared/src/contexts/CanvasNavigationContext';
import { useModuleRunQueue } from '../../../../shared/src/contexts/useModuleRunQueue';
import { useToast } from '../../../../shared/src/components/ToastProvider';
import { HubContainer } from '../../../../shared/src/components/HubContainer';
import { HubErrorBanner } from '../../../../shared/src/components/HubErrorBanner';
import { useEpochCancellation } from '../../../../shared/src/hooks/useEpochCancellation';
import { useSourceProgress } from '../../../../shared/src/hooks/useSourceProgress';
import { isJobSourceWarningGating, canAutomaticallyResolveJobSourceWarning } from '../../../../shared/src/utils/jobSourceWarningPolicy';
import { isJobWorkflowDeletionPending, isJobWorkflowRelocationPending } from '../../../../shared/src/utils/nodeDeletionLifecycle';
import { useJobSearchCoordinator } from '../../../../shared/src/contexts/useJobSearchCoordinator';
import { useUnmountEffect } from '../../../../shared/src/hooks/useUnmountEffect';
import { EventLogger } from '../../../../shared/src/utils/EventLogger';
import { useCoordinatorOperation } from './jobcoordinator/useCoordinatorOperation';
import { COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE, useCoordinatorRun } from './jobcoordinator/useCoordinatorRun';
import { useCoordinatorSolveAll } from './jobcoordinator/useCoordinatorSolveAll';
import { useCoordinatorAutoSolve } from './jobcoordinator/useCoordinatorAutoSolve';
import { useCoordinatorSourceCards } from './jobcoordinator/useCoordinatorSourceCards';
import { coordinatorRunIsFinished, restingRunCardIds } from './jobcoordinator/finishedRunCards';
import { useCoordinatorSourceEvents } from './jobcoordinator/useCoordinatorSourceEvents';
import { useCoordinatorMembers, useCoordinatorMembershipPublisher } from './jobcoordinator/useCoordinatorMembership';
import { coordinatorLabel } from './jobcoordinator/memberSnapshot';
import { DonePanel, MemberList, PreSearchPanel, ProcessingPanel, ResumePanel, RunButton, SavingsPanel, SourcesReadyPanel } from './jobcoordinator/CoordinatorPanels';
import { preSearchMarkerHasPendingStep, readPreSearchMarker } from './jobcoordinator/preSearchMarker';
import { savingsShouldShow } from './jobcoordinator/savingsView';
import { describeLaneWait, doneSummaryIsFromEarlierRun, laneWaitText } from './jobcoordinator/runStatusView';
import { solveRefusedForRun } from '../../../../shared/src/utils/solveIpcFailure';

const STATE_LABELS = {
  queued: 'Waiting to run...',
  'interpreting-preferences': 'Preparing the Job Searches...',
  querying: 'Planning search strategy...',
  searching: 'Searching for jobs...',
};
const PROCESSING_STATES = Object.keys(STATE_LABELS);
// Mirrors the Job Search card's SOURCE_CARD_DISMISS_GRACE_MS: clean cards keep their counts visible briefly.
const COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS = 10_000;

export const JobCoordinatorNode = React.memo(function JobCoordinatorNode({ id, data }) {
  return <ActiveCoordinator id={id} data={data} />;
});

function ActiveCoordinator({ id, data }) {
  const { updateNodeData, getNode, getNodes, getEdges } = useReactFlow();
  const nav = useContext(CanvasNavigationContext);
  const updateGlobal = nav?.updateNodeDataGlobally || updateNodeData;
  const canvasFilePath = nav?.currentFile || null;
  const moduleRunQueue = useModuleRunQueue();
  const { addToast } = useToast();
  const epoch = useEpochCancellation();
  const hubState = data.hubState || 'empty';
  const isProcessing = PROCESSING_STATES.includes(hubState);

  const members = useCoordinatorMembers(id);
  const memberLabels = useMemo(() => Object.fromEntries(members.map(member => [member.memberId, member.label])), [members]);
  const memberIds = useMemo(() => members.map(member => member.memberId), [members]);
  useCoordinatorMembershipPublisher(id, memberIds);

  const operation = useCoordinatorOperation({ id, canvasFilePath, getNode, updateGlobal });
  const jobRunIdRef = useRef(null);
  const cards = useCoordinatorSourceCards({ id, addElementsGlobally: nav?.addElementsGlobally, jobRunIdRef });
  const coordinatorRun = useCoordinatorRun({
    id, data, canvasFilePath, getNode, getNodes, getEdges, updateGlobal, moduleRunQueue, addToast, cards, operation, epoch, jobRunIdRef,
    startupRecoveryPlan: nav?.startupRecoveryPlan,
  });
  const { refs, guard, finishRunRef } = coordinatorRun;
  const sourceIds = useMemo(() => (Array.isArray(data.enabledSourceIds) ? data.enabledSourceIds : []), [data.enabledSourceIds]);

  useCoordinatorSourceEvents({
    id, getNode, updateGlobal, refs, sendListings: coordinatorRun.sendListings, finishRunRef, guard,
  });
  const solveAll = useCoordinatorSolveAll({
    id, getNode, scrapeWarningsRef: refs.scrapeWarningsRef, sourceIds,
    ensureBlockedSourceCards: cards.ensureBlockedSourceCards, addToast, guard, updateGlobal,
    hubState, jobRunId: data.jobRunId, automaticSolveRunId: data.automaticSolveRunId, scrapeWarnings: data.scrapeWarnings,
    autoSolveRunId: data.autoSolve?.runId || null,
  });
  const autoSolve = useCoordinatorAutoSolve({
    id, getNode, updateGlobal, scrapeWarningsRef: refs.scrapeWarningsRef, sourceIds,
    ensureBlockedSourceCards: cards.ensureBlockedSourceCards, guard,
    hubState, jobRunId: data.jobRunId, record: data.autoSolve || null, manualSolveRunning: solveAll.running,
  });
  const { progress: sourceProgress, resume: resumeSourceProgress } = useSourceProgress(window.electronAPI?.onJobSourceProgress, id, { tokenAware: true });

  // A recorded finish leaves no run for a blocked, failed or in-flight card to act on. Reconcile
  // from the saved state, whatever ended the run, and again after a reload of a finished canvas.
  const { removeFinishedRunCards, dismissCleanFinishedRunCards } = cards;
  const finishedRunId = coordinatorRunIsFinished(data) ? data.jobRunId : null;
  useEffect(() => {
    if (!finishedRunId) return undefined;
    removeFinishedRunCards(getNode(id)?.data);
    // Clean cards dismiss themselves on an event; show their counts briefly first. A run started
    // during the grace changes finishedRunId (cleanup) or the saved run, so it never loses cards.
    const timer = setTimeout(() => {
      const hub = getNode(id)?.data;
      if (coordinatorRunIsFinished(hub) && hub?.jobRunId === finishedRunId) dismissCleanFinishedRunCards();
    }, COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS);
    return () => clearTimeout(timer);
  }, [finishedRunId, getNode, id, removeFinishedRunCards, dismissCleanFinishedRunCards]);

  // At rest without a recorded finish (stopped, failed, or waiting on a blocked platform) no removal
  // above applies, so cards stayed for good. Clean ones, and ones a Stop left without progress, leave
  // after the same grace; blocked, failed, warning and in-flight cards stay. Counted from the store so a
  // card that turns clean later (a Solve while others stay blocked) is picked up too.
  const { clearRestingRunCards } = cards;
  const restingCardCount = useStore(useCallback((store) => {
    const { clean, stale } = restingRunCardIds({ hubId: id, hub: store.nodeLookup.get(id)?.data, nodes: store.nodes });
    return clean.length + stale.length;
  }, [id]));
  const restingRunKey = restingCardCount > 0 ? `${hubState}|${data.jobRunId || ''}|${restingCardCount}` : null;
  useEffect(() => {
    if (!restingRunKey) return undefined;
    const timer = setTimeout(() => {
      const cleared = clearRestingRunCards(getNode(id)?.data);
      if (cleared.clean + cleared.stale > 0) {
        EventLogger.log(`[JobCoordinator][${id}] cleared source cards at rest state=${getNode(id)?.data?.hubState || 'empty'} clean=${cleared.clean} stale=${cleared.stale}`);
      }
    }, COORDINATOR_CLEAN_CARD_DISMISS_GRACE_MS);
    return () => clearTimeout(timer);
  }, [restingRunKey, clearRestingRunCards, getNode, id]);

  // Quitting the app pauses a run this card owns, through the same registry a Job Search card uses.
  const jobSearchCoordinator = useJobSearchCoordinator();
  const { pauseForQuit } = coordinatorRun;
  useEffect(
    () => jobSearchCoordinator.registerSearchModule(id, options => pauseForQuit(options)),
    [id, jobSearchCoordinator, pauseForQuit],
  );

  // The refs are the synchronous truth during a run; after a reload only the saved node has them.
  const { syncRefsFromNode } = coordinatorRun;
  useEffect(() => {
    syncRefsFromNode({
      scrapeWarnings: data.scrapeWarnings, pendingJobs: data.pendingJobs, gatheredCount: data.gatheredCount, jobRunId: data.jobRunId,
    });
  }, [data.scrapeWarnings, data.pendingJobs, data.gatheredCount, data.jobRunId, syncRefsFromNode]);

  useUnmountEffect(() => {
    if (isJobWorkflowDeletionPending(id) || isJobWorkflowRelocationPending(id)) return;
    moduleRunQueue.cancelQueuedRunsForNode(id);
  });

  const runBlockedReason = data.locked ? 'Unlock this Coordinator to run it.'
    : members.length === 0 ? 'Connect at least one Job Search first.'
      : !canvasFilePath ? 'Save the canvas before running.' : null;
  const handleRun = useCallback(() => { void coordinatorRun.run(); }, [coordinatorRun]);
  const handleFinish = useCallback(() => { void coordinatorRun.finishRun({ reason: 'user-finished-partial' }); }, [coordinatorRun]);
  const { resumeRun, resumeOffer, startupOffer } = coordinatorRun;
  const handleResume = useCallback(() => { void resumeRun({ onVerified: resumeSourceProgress }); }, [resumeRun, resumeSourceProgress]);
  // What a bug report can say about this card's recovery offer (fixed codes only; see buildJobRecoveryOfferSnapshot).
  const resumeFound = !!resumeOffer;
  const resumeStage = ['searching', 'gathered'].includes(resumeOffer?.stage) ? resumeOffer.stage : 'unknown';
  const resumeFinishedWithSaved = resumeOffer?.collectionDisposition === 'user-finished-partial';
  const resumeVisible = resumeFound && (hubState === 'empty' || hubState === 'done');
  // A manual AI step left open before the search began (no manifest exists yet).
  const preSearchMarker = readPreSearchMarker(data.manualAiPreSearch, id);
  const preSearchVisible = preSearchMarkerHasPendingStep(preSearchMarker) && !resumeOffer && (hubState === 'empty' || hubState === 'done');
  const handleContinuePreSearch = useCallback(() => { void coordinatorRun.run(); }, [coordinatorRun]);
  const handleDiscardPreSearch = useCallback(async () => {
    const marker = readPreSearchMarker(getNode(id)?.data?.manualAiPreSearch, id);
    if (!marker) { updateGlobal(id, { manualAiPreSearch: null }); return; }
    // The members' open hand-offs belong to the run being let go; close them so none is left holding the AI lane.
    await Promise.allSettled(Object.keys(marker.members).map(memberId => (
      window.electronAPI?.cancelNodeTaskAndWait?.(memberId, 'pre-search-step-discarded', [marker.runId])
    )));
    updateGlobal(id, { manualAiPreSearch: null });
  }, [getNode, id, updateGlobal]);
  useEffect(() => {
    // Why resume/finish are not offered or not enabled, as fixed codes the report allowlists.
    // An offer that is found but not visible is held back only by the hub not being idle.
    const actionBlockedBy = [
      !resumeFound && 'no-offer',
      resumeFound && !resumeVisible && 'hub-not-idle',
      resumeVisible && data.locked && 'controls-locked',
    ].filter(Boolean);
    EventLogger.registerNodeState(id, {
      jobRecoveryOffer: {
        peek: 'resolved',
        found: resumeFound,
        owner: resumeFound ? 'current-hub' : 'none',
        stage: resumeStage,
        finishedWithSavedListings: resumeFinishedWithSaved,
        resumeVisible,
        manualAiPreSearchSaved: preSearchVisible,
        resumeEnabled: resumeVisible && !data.locked,
        finishVisible: resumeVisible,
        finishEnabled: resumeVisible && !data.locked,
        resumeBlockedBy: actionBlockedBy,
        finishBlockedBy: actionBlockedBy,
      },
    });
    return () => EventLogger.unregisterNodeState(id);
  }, [data.locked, id, preSearchVisible, resumeFinishedWithSaved, resumeFound, resumeStage, resumeVisible]);
  // Stop scrape: end the saved search so the next Run starts fresh. Listings it gathered were already
  // streamed to the Board, so the run is finished with them; a run that gathered none is removed.
  const { discardEmptySavedRun } = coordinatorRun;
  const handleStopScrape = useCallback(() => {
    if (Math.max(0, Number(resumeOffer?.gatheredCount) || 0) > 0) {
      void resumeRun({ finishWithSavedListings: true, onVerified: resumeSourceProgress });
    } else {
      void discardEmptySavedRun();
    }
  }, [discardEmptySavedRun, resumeOffer, resumeRun, resumeSourceProgress]);
  // In sources-ready the retry is the finish that failed; a fresh run there would wipe the gathered listings.
  const handleRetry = useCallback(() => {
    if (hubState === 'sources-ready') void coordinatorRun.finishRun({ reason: 'all-blocks-resolved' });
    else handleRun();
  }, [coordinatorRun, handleRun, hubState]);
  const dismissError = useCallback(() => updateGlobal(id, { errorMessage: null }), [id, updateGlobal]);

  const gatheredNow = Object.values(sourceProgress || {}).reduce((total, entry) => total + (Number(entry?.count) || 0), 0);
  const processingDetail = coordinatorRun.prepStatus
    ? `${coordinatorRun.prepStatus.label} (${coordinatorRun.prepStatus.index + 1} of ${coordinatorRun.prepStatus.total})`
    : (hubState === 'searching' && gatheredNow > 0 ? `${gatheredNow} listings read so far` : null);
  const blockedWarnings = (data.scrapeWarnings || []).filter(isJobSourceWarningGating);
  // A queued run names what it waits for, from the live queue (never saved on the node).
  const laneWait = hubState === 'queued' ? describeLaneWait({ snapshot: moduleRunQueue.snapshot, nodeId: id, getNode }) : null;
  const stateLabel = hubState === 'queued' ? laneWaitText(laneWait, STATE_LABELS.queued) : STATE_LABELS[hubState];
  // A Stop left a newer run unfinished: the summary shown is the earlier finished run's.
  const earlierRunShown = doneSummaryIsFromEarlierRun({ hubState, resumeOfferRunId: resumeOffer?.runId, lastRunId: data.lastRunSummary?.runId });
  const doneSummary = data.lastRunSummary
    ? `${data.lastRunSummary.memberCount} Job Search${data.lastRunSummary.memberCount === 1 ? '' : 'es'}${data.listingsSent != null ? ` · ${data.listingsSent} sent to the Job Board` : ''}`
    : null;

  return (
    <HubContainer
      // The earlier run's summary is not this card's result, so it does not get the finished border.
      hubState={earlierRunShown ? 'empty' : hubState}
      theme="blue"
      width={330}
      minHeight={140}
      dropsBlocked
      dropBlockedLabel="Connect Job Searches by edge"
    >
      <div className="flex items-center gap-2 px-3 pt-3 text-sm font-medium text-white/70">
        <Layers size={14} className="text-blue-400/60" />
        <span className="truncate">{coordinatorLabel(data)}</span>
      </div>
      {data.errorMessage && (
        <HubErrorBanner errorMessage={data.errorMessage} locked={!!data.locked} onRetry={runBlockedReason || (hubState !== 'sources-ready' && resumeOffer)
          // In sources-ready "Try again" finishes the run; never offer that for the Solve-unavailable note.
          || data.errorMessage === COORDINATOR_SOLVE_UNAVAILABLE_MESSAGE ? null : handleRetry} onDismiss={dismissError} />
      )}
      {data.briefsFrozenNote && (
        <p className="px-3 text-center text-[10px] leading-snug text-amber-200/70" role="status">{data.briefsFrozenNote}</p>
      )}
      <MemberList members={members} preparing={coordinatorRun.prepStatus} />
      {isProcessing && (
        <ProcessingPanel stateLabel={stateLabel} detail={processingDetail} onStop={coordinatorRun.stop} stopping={coordinatorRun.stopping} />
      )}
      {hubState === 'sources-ready' && (
        <SourcesReadyPanel
          blockedCount={new Set(blockedWarnings.map(warning => warning.sourceId)).size}
          // A run whose Solve was refused offers no Solve all: every press would be refused the same way.
          solvableCount={solveRefusedForRun(data) ? 0 : new Set(blockedWarnings.filter(warning => canAutomaticallyResolveJobSourceWarning(warning)).map(warning => warning.sourceId)).size}
          jobsAvailable={Array.isArray(data.pendingJobs) ? data.pendingJobs.length : (data.jobCount || 0)}
          locked={!!data.locked}
          solveAll={solveAll}
          autoSolve={autoSolve}
          warnings={blockedWarnings}
          onSolveAll={solveAll.solveAll}
          onStopSolveAll={solveAll.stopSolveAll}
          onFinish={handleFinish}
        />
      )}
      {hubState === 'done' && (
        <DonePanel
          resultText={`${data.scrapedCount ?? 0} listing${data.scrapedCount === 1 ? '' : 's'} gathered`}
          summary={doneSummary}
          earlierRun={earlierRunShown}
        />
      )}
      {!earlierRunShown && savingsShouldShow({ hubState, savings: data.lastRunSavings, runId: data.lastRunSummary?.runId }) && (
        <SavingsPanel savings={data.lastRunSavings} memberLabels={memberLabels} />
      )}
      {preSearchVisible && (
        <PreSearchPanel locked={!!data.locked} onContinue={handleContinuePreSearch} onDiscard={handleDiscardPreSearch} />
      )}
      {(hubState === 'empty' || hubState === 'done') && resumeOffer && (
        <ResumePanel
          gatheredCount={Math.max(0, Number(resumeOffer.gatheredCount) || 0)}
          doneSources={Math.max(0, Number(resumeOffer.doneSources) || 0)}
          totalSources={Math.max(0, Number(resumeOffer.totalSources) || 0)}
          finishedWithSaved={resumeOffer.collectionDisposition === 'user-finished-partial'}
          locked={!!data.locked}
          onResume={handleResume}
          onStopScrape={handleStopScrape}
          focusResume={!!startupOffer && startupOffer.runId === resumeOffer.runId}
        />
      )}
      {(hubState === 'empty' || hubState === 'done') && !resumeOffer && !preSearchVisible && (
        <RunButton
          label={hubState === 'done' ? 'Run again' : 'Run'}
          onClick={handleRun}
          disabled={!!runBlockedReason}
          reason={runBlockedReason}
        />
      )}
    </HubContainer>
  );
}
