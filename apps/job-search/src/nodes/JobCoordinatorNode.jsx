/**
 * Job Search Coordinator: runs the Job Searches connected to it as one search.
 * One lane turn, one scrape of the union of their queries, platforms and
 * windows, and the Job Board judges each listing by every member's own brief.
 * It owns the run (source cards, staging, stream, recovery) under its own id and
 * exposes the same owner fields a Job Search card does, so the source cards work
 * unchanged. See docs/job-search-coordinator-design.md.
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { useReactFlow } from '@xyflow/react';
import { Layers } from 'lucide-react';
import { CanvasNavigationContext } from '../../../../shared/src/contexts/CanvasNavigationContext';
import { useModuleRunQueue } from '../../../../shared/src/contexts/useModuleRunQueue';
import { useToast } from '../../../../shared/src/components/ToastProvider';
import { HubContainer } from '../../../../shared/src/components/HubContainer';
import { HubErrorBanner } from '../../../../shared/src/components/HubErrorBanner';
import { useEpochCancellation } from '../../../../shared/src/hooks/useEpochCancellation';
import { useSourceProgress } from '../../../../shared/src/hooks/useSourceProgress';
import { isJobCoordinatorEnabled } from '../../../../shared/src/utils/jobCoordinatorPlan';
import { isJobSourceWarningGating, canAutomaticallyResolveJobSourceWarning } from '../../../../shared/src/utils/jobSourceWarningPolicy';
import { isJobWorkflowDeletionPending, isJobWorkflowRelocationPending } from '../../../../shared/src/utils/nodeDeletionLifecycle';
import { useJobSearchCoordinator } from '../../../../shared/src/contexts/useJobSearchCoordinator';
import { useUnmountEffect } from '../../../../shared/src/hooks/useUnmountEffect';
import { EventLogger } from '../../../../shared/src/utils/EventLogger';
import { useCoordinatorOperation } from './jobcoordinator/useCoordinatorOperation';
import { useCoordinatorRun } from './jobcoordinator/useCoordinatorRun';
import { useCoordinatorSolveAll } from './jobcoordinator/useCoordinatorSolveAll';
import { useCoordinatorSourceCards } from './jobcoordinator/useCoordinatorSourceCards';
import { useCoordinatorSourceEvents } from './jobcoordinator/useCoordinatorSourceEvents';
import { useCoordinatorMembers, useCoordinatorMembershipPublisher } from './jobcoordinator/useCoordinatorMembership';
import { coordinatorLabel } from './jobcoordinator/memberSnapshot';
import { DonePanel, MemberList, PreSearchPanel, ProcessingPanel, ResumePanel, RunButton, SavingsPanel, SourcesReadyPanel } from './jobcoordinator/CoordinatorPanels';
import { preSearchMarkerHasPendingStep, readPreSearchMarker } from './jobcoordinator/preSearchMarker';
import { savingsShouldShow } from './jobcoordinator/savingsView';

const STATE_LABELS = {
  queued: 'Waiting to run...',
  'interpreting-preferences': 'Preparing the Job Searches...',
  querying: 'Planning search strategy...',
  searching: 'Searching for jobs...',
};
const PROCESSING_STATES = Object.keys(STATE_LABELS);

function DisabledCoordinator({ data }) {
  // A saved canvas keeps its Coordinator even while the feature is off; it is
  // shown but never run, changed or deleted by this window.
  return (
    <HubContainer hubState="empty" theme="blue" width={330} minHeight={100} dropsBlocked dropBlockedLabel="Turned off">
      <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
        <Layers size={24} className="text-blue-400/30" />
        <p className="text-sm text-white/40">{coordinatorLabel(data)}</p>
        <p className="text-[10px] text-white/30">Job Search Coordinators are turned off in this build. Its settings are kept.</p>
      </div>
    </HubContainer>
  );
}

export const JobCoordinatorNode = React.memo(function JobCoordinatorNode({ id, data }) {
  if (!isJobCoordinatorEnabled(window.electronAPI?.featureFlags)) return <DisabledCoordinator data={data} />;
  return <EnabledCoordinator id={id} data={data} />;
});

function EnabledCoordinator({ id, data }) {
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
  });
  const { progress: sourceProgress, resume: resumeSourceProgress } = useSourceProgress(window.electronAPI?.onJobSourceProgress, id, { tokenAware: true });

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
      },
    });
    return () => EventLogger.unregisterNodeState(id);
  }, [data.locked, id, preSearchVisible, resumeFinishedWithSaved, resumeFound, resumeStage, resumeVisible]);
  const handleFinishWithSaved = useCallback(() => {
    void resumeRun({ finishWithSavedListings: true, onVerified: resumeSourceProgress });
  }, [resumeRun, resumeSourceProgress]);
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
  const doneSummary = data.lastRunSummary
    ? `${data.lastRunSummary.memberCount} Job Search${data.lastRunSummary.memberCount === 1 ? '' : 'es'}${data.listingsSent != null ? ` · ${data.listingsSent} sent to the Job Board` : ''}`
    : null;

  return (
    <HubContainer
      hubState={hubState}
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
        <HubErrorBanner errorMessage={data.errorMessage} locked={!!data.locked} onRetry={runBlockedReason || (hubState !== 'sources-ready' && resumeOffer) ? null : handleRetry} onDismiss={dismissError} />
      )}
      {data.briefsFrozenNote && (
        <p className="px-3 text-center text-[10px] leading-snug text-amber-200/70" role="status">{data.briefsFrozenNote}</p>
      )}
      <MemberList members={members} preparing={coordinatorRun.prepStatus} />
      {isProcessing && (
        <ProcessingPanel stateLabel={STATE_LABELS[hubState]} detail={processingDetail} onStop={coordinatorRun.stop} />
      )}
      {hubState === 'sources-ready' && (
        <SourcesReadyPanel
          blockedCount={new Set(blockedWarnings.map(warning => warning.sourceId)).size}
          solvableCount={new Set(blockedWarnings.filter(canAutomaticallyResolveJobSourceWarning).map(warning => warning.sourceId)).size}
          jobsAvailable={Array.isArray(data.pendingJobs) ? data.pendingJobs.length : (data.jobCount || 0)}
          locked={!!data.locked}
          solveAll={solveAll}
          onSolveAll={solveAll.solveAll}
          onStopSolveAll={solveAll.stopSolveAll}
          onFinish={handleFinish}
        />
      )}
      {hubState === 'done' && (
        <DonePanel
          resultText={`${data.scrapedCount ?? 0} listing${data.scrapedCount === 1 ? '' : 's'} gathered`}
          summary={doneSummary}
        />
      )}
      {savingsShouldShow({ hubState, savings: data.lastRunSavings, runId: data.lastRunSummary?.runId }) && (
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
          onFinishWithSaved={handleFinishWithSaved}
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
