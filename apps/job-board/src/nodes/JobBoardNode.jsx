import { usePublishJobRunStatus } from '../../../../shared/src/hooks/usePublishJobRunStatus';
import { useAppPauseActive } from '../../../../shared/src/hooks/useAppPauseActive';
import { isAppPauseActive, registerAppPauseSaver } from '../../../../shared/src/utils/claudePauseFlow';
import { normalizeProgress } from './jobboard/jobBoardProgress';
import { addOfficialClosedRemovals, officialClosedCardsToRemove, officialClosedRemovalToast } from './jobboard/officialClosedCardRemoval';
import { pauseBoardCombine } from './jobboard/boardRecoveryNotice';
import { boardPauseRefusalMessage, boardPauseRestorePatch, classifyBoardPauseOutcome } from './jobboard/boardPauseRefusal';
import { settlePreFenceCanvasBatches } from '../../../../shared/src/utils/quitCommitSettle';
import { jobWorkflowNeedsQuitPause, savedWorkflowQuitPausePatch } from '../../../../shared/src/utils/quitWorkflowPause';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { boardCombinePerModule, describeBoardMergeInputs } from '../../../../shared/src/utils/jobBoardMergeSummary';
import { describeSourceHealthFailures, sourceHealthCaveats, sourceHealthSiteName } from '../../../../shared/src/utils/jobCollectionScopeCaveats';
import { useReactFlow, useStore } from '@xyflow/react';
import { LayoutGrid } from 'lucide-react';

import { HubContainer } from '../../../../shared/src/components/HubContainer';
import { ConfirmDialog } from '../../../../shared/src/components/ConfirmDialog';
import { CanvasNavigationContext } from '../../../../shared/src/contexts/CanvasNavigationContext';
import { useModuleRunQueue } from '../../../../shared/src/contexts/useModuleRunQueue';
import { useJobSearchCoordinator } from '../../../../shared/src/contexts/useJobSearchCoordinator';
import { useToast } from '../../../../shared/src/components/ToastProvider';
import { useUnmountEffect } from '../../../../shared/src/hooks/useUnmountEffect';
import { useEpochCancellation } from '../../../../shared/src/hooks/useEpochCancellation';
import { useBoardOfficialPostingRefresh } from '../hooks/useBoardOfficialPostingRefresh';
import { useBoardStageRerun } from '../hooks/useBoardStageRerun';
import { RESEARCH_MIN_FIT_SCORE } from '../../../../shared/electron/ipc/researchGate.js';
import { boardStageCards, compensationRowsFromCards, taxonomyRowsFromCards, rebuildRowFromCard, stageCardSnapshot, stageCardUnchanged,
  COMPENSATION_FIELDS, LISTING_FIELDS, compensationPatch, listingPatch, listingChangedGrouping, listingChangedSalaryInputs, finalSourceCountsOf, finalCountryCountsOf } from './jobboard/boardStageRerun';
import { carryBoardOfficialPostingResults, countBoardOfficialRetries } from '../../../../shared/src/utils/jobBoardOfficialPostingRefresh';
import { carryBoardDeadSourceUrls } from '../../../../shared/src/utils/jobSourceLinks';
import { beginOfficialPostingPreparation, getOfficialPostingPreparation } from '../../../../shared/src/utils/officialPostingPreparation';
import { EventLogger } from '../../../../shared/src/utils/EventLogger';
import { logJobTreeRelayout } from '../../../../shared/src/utils/jobTreeRelayoutLog';
import { JOB_COMPENSATION_METHOD_VERSION, jobBoardSalaryNeedsRefresh } from '../../../../shared/src/utils/jobCompensationVersion';
import { countBoardCardsBelowFloor, countShowableBoardCards, hubCardFilter, hubCardFilterWithOverrides, isBoardCardShowable, isLegacyUnscoredPlaceholder, isUnscoredPlaceholderCard, jobCardClosedAtMostOfficialSource } from '../../../../shared/src/utils/jobCardFilters';
import { buildJobTreeNodes, computeJobTreeView } from '../../../../shared/src/nodes/jobsearch/buildJobTree';
import {
  createPrefixedManualAiRunId,
  normalizeManualAiCleanupReceipts,
  rememberBoundedRunId,
  removeManualAiCleanupReceipt,
  upsertManualAiCleanupReceipt,
  waitForRendererCommitFrame,
} from '../../../../shared/src/nodes/jobsearch/manualAiRunReceipts';
import { deleteChildrenByHubId } from '../../../../shared/src/nodes/_shared/hubChildCleanup';
import { unionKeys, planDeletionSync, isOrphanOriginCard, mergeKeptCards } from './jobboard/jobBoardSharedMemory.js';
import { addBoardDeletedJobKeys, boardDeletedJobKeys, dropDeletedFromBuild, splitBoardDeletedJobs } from '../../../../shared/src/utils/jobListingIdentity.js';
import { forgetSharedDeletedKeys, permanentBoardDeletedKeys, rememberBoardDeletedKeysAtStart, rememberSharedDeletedKeysAtStart } from '../../../../shared/src/utils/boardDeletionSession.js';
import { JobBoardStreamStatus } from './jobboard/JobBoardStreamStatus.jsx';
import { isJobSearchModuleNode } from '../../../../shared/src/utils/jobModuleLinks.js';
import { holdJobBoardIntake, jobBoardHiddenKeysWithoutCombine, jobBoardIntakeDeletedRowKeys, jobBoardIntakeHasCandidates, jobBoardIntakeModuleInput, jobBoardIntakeSnapshot, jobBoardIntakeVersion, setJobBoardIntakeCandidates, setJobBoardIntakeState, subscribeJobBoardIntake } from '../utils/jobBoardIntakeCache.js';
import { approvedJobBoardCareerOverrideSnapshotId as boardOwnCareerSnapshotId } from '../../../../shared/src/utils/jobBoardCareerOverride.js';
import { carryBoardFilters, carryBoardTreeView, carryLookupsMadeDuringBuild, automaticRebuildGrouping, droppedShownCardReasons, insertedTaxonomy, keepShownTaxonomy, reuseLiveBoardCards, shownGroupingForInsert, splitBoardReserve } from './jobboard/carryBoardView.js';
import { boardPreferenceBaseline, captureBoardPreferenceBaseline, forgetBoardPreferenceBaseline, planBoardPreferenceRestore, rememberBoardPreferenceBaseline } from './jobboard/boardPreferenceBaseline.js';
import { getRunningApplicationDocument } from '../../../../shared/src/utils/applicationDocumentRuns.js';
import { JOB_BOARD_REBUILD_SETTLE_MS, JOB_BOARD_STREAM_RUN_PREFIX, describeJobBoardStreamStatus, isJobBoardStreamRunId, jobBoardAutoFillStep, jobBoardDeletionsAwaitCombine, jobBoardReserveComesIn, jobBoardFullModuleStatus, jobBoardBehindOnlyHidden, jobBoardRebuildDelayMs, jobBoardStreamRunId, nextJobBoardIntakeDelayMs, stripHiddenFingerprintSuffix } from '../utils/jobBoardStreamIntake.js';
import { boardFullToastContent, boardFullToastKey, boardFullToastPlan } from '../utils/boardFullToast.js';
import { ACTIVE_JOB_SEARCH_STATES, attachCompensationSearchCountry, applyLegacySearchCountry, unionScoredJobs, moduleCombineFingerprint, combineSignature, normalizeJobMatchScore, staleReason, isLegacyCombineSignature, emptyReplacementIneligibilityReason, shouldKeepCompletedBoardSnapshotVisible } from '../../../../shared/src/nodes/jobboard/mergeJobs';
import { runBoardResearchStage, removedLookupEntry, MAX_BOARD_REMOVED_LOOKUPS } from './jobboard/jobBoardResearchStage.js';
import { attachProtectedCards, consolidateJobLocations, isProtectedJobCard } from '../../../../shared/src/utils/jobLocationConsolidation';
// Shown only for a restored marker: 'Saved AI handoff ready. Choose Continue saved AI handoff…'
import { SAVED_HANDOFF_READY_MESSAGE, isLiveCombineOwnedMarker, combineCommitMismatchReason } from './jobboard/boardRecoveryNotice';
import { isSavedPauseNotice } from './jobboard/boardRecoveryNotice';
import { JobBoardDoneState } from './jobboard/JobBoardDoneState';
import { JobBoardCareerOverridePanel } from './jobboard/JobBoardCareerOverridePanel';
import { JobBoardPreferenceOverridePanel } from './jobboard/JobBoardPreferenceOverridePanel';
import { runBoardPreferenceOverrideStage } from './jobboard/jobBoardPreferenceOverrideStage';
import { activeJobBoardPreferenceOverride, applyJobBoardPreferences, jobBoardPreferenceOverrideView } from '../../../../shared/src/utils/jobBoardPreferenceOverride';
import { CareerCanvasFileImportDialog } from '../../../../shared/src/components/CareerCanvasFileImportDialog';
import { canvasCareerImportCandidates, reconcileCareerCanvasFileSelections, selectedCareerCanvasFiles, toggleCareerCanvasFileSelection } from '../../../../shared/src/utils/careerCanvasFileImport';
import { filesToDropPayloads } from '../../../../shared/src/utils/fileDropUtils';
import { CAREER_TEXT_ONLY_MESSAGE, isCareerTextFileName } from '../../../../shared/src/utils/careerTextFiles';
import {
  approveJobBoardCareerOverride,
  beginJobBoardCareerOverride,
  clearJobBoardCareerOverride,
  discardJobBoardCareerOverridePending,
  failJobBoardCareerOverride,
  jobBoardCareerOverrideView,
  markJobBoardCareerOverrideRunsRetired,
  queueJobBoardCareerOverrideRetire,
  isBoardIndependentManualAiRunId,
  isBoardCombineManualAiRunId,
  boardIndependentManualAiMarkerCleanup,
  resumeJobBoardCareerOverride,
  resolveSalaryCareerSnapshotId,
} from '../../../../shared/src/utils/jobBoardCareerOverride';
import { replaceBoardDisplayChildren } from './jobboard/replaceBoardDisplayChildren';
import { isJobBoardUserCancellation, isLegacyUnbucketedJobBoard, validateJobBoardTaxonomy } from '../../../../shared/src/utils/jobBoardAiProvider';
import { boundedCombinedSourceRuns, normalizeBoardResultCount } from '../../../../shared/src/utils/jobBoardProvenance';
import {
  getConnectedJobSearchIds,
  getSelectedConnectedJobSearchIds,
  normalizeJobBoardRecoveryTimestamp,
  orderJobSearchIds,
} from '../../../../shared/src/utils/jobBoardSearchSelection';
import { getSearchLocation } from '../../../../shared/src/utils/jobSearchLocations';
import {
  boardHistoryAuthorityAvailable,
  combineSourceRunEntry,
  describeReceiptMismatch,
  jobSearchOutcomeReceiptMatches,
  jobSearchShownRunPatch,
} from '../../../../shared/src/utils/jobBoardSourceAdmission';
import { currentSavedJobsRescoreSkip } from '../../../../shared/src/utils/jobSearchSplitClear';
import {
  getJobWorkflowDeletionLifecycleRevision,
  isJobWorkflowDeletionPending,
  isJobWorkflowRelocationPending,
  subscribeJobWorkflowDeletionLifecycle,
} from '../../../../shared/src/utils/nodeDeletionLifecycle';

const ACTIVE_SEARCH_STATES = ACTIVE_JOB_SEARCH_STATES;

const BOARD_COMBINE_PHASE_LABELS = Object.freeze({
  admission: 'Preparing the Board update…',
  'board-preferences': 'Applying Board preferences…',
  'location-consolidation': 'Grouping listings by location…',
  'official-postings': 'Checking official job postings…',
  taxonomy: 'Organizing Board cards…',
  compensation: 'Researching compensation…',
  'card-build': 'Building Board cards…',
  'history-preflight': 'Saving listing history…',
  commit: 'Updating Board cards…',
  cleanup: 'Finishing the Board update…',
});

function boardCombineProgressLabel({ trace, queuedRun, researchProgress, compensationProgress }) {
  if (queuedRun) {
    const position = Math.max(1, Math.floor(Number(queuedRun.position) || 1));
    return `Waiting for a Job Search slot${position > 1 ? ` · queue position ${position}` : ''}…`;
  }
  if (['board-preferences', 'location-consolidation', 'official-postings'].includes(trace?.phase) && researchProgress?.label) {
    return researchProgress.label;
  }
  const processed = Math.max(0, Math.floor(Number(compensationProgress?.processed) || 0));
  const total = Math.max(0, Math.floor(Number(compensationProgress?.total) || 0));
  if (trace?.phase === 'compensation' && total > 0) {
    return `Researching compensation: ${processed} of ${total} jobs…`;
  }
  return BOARD_COMBINE_PHASE_LABELS[trace?.phase] || 'Updating the Board…';
}

function createManualAiRunId(nodeId) {
  return createPrefixedManualAiRunId('job-board', nodeId);
}

function hasCancellationPendingManualAiCleanup(data) {
  return normalizeManualAiCleanupReceipts(data?.manualAiCleanupReceipts)
    .some(receipt => isBoardCombineManualAiRunId(receipt.runId) && receipt.cancellationPending === true);
}

function hasPendingManualAiRetirement(data) {
  return (isBoardCombineManualAiRunId(data?.manualAiResume?.runId)
    && data.manualAiResume.retirementPending === true)
    || hasCancellationPendingManualAiCleanup(data);
}

function waitForBoardRendererCommitFrame() {
  return waitForRendererCommitFrame();
}






// Human label for a connected Job Search Module, from its search params.
// Phase B removed the standalone Target role box — the Search Preferences (still
// `jobPreferences` on the wire) now carries whatever role signal exists.
// Prefer `resolvedRoles` — the DURABLE, once-locked title list (see ROLE
// LOCKING in JobSearchNode.jsx) — over `pinnedTitles`, which is a PER-RUN
// field reset to [] at the start of every run and only repopulated once that
// run reaches query construction. Reading pinnedTitles alone made a Board's
// label for a connected Search module go blank before the first run and
// after every reload; resolvedRoles survives both because it is written once
// and persisted. Fall back to pinnedTitles only for a hub that has never
// locked (fresh hub mid-run) or an unmigrated/legacy canvas that predates
// resolvedRoles entirely.
function moduleLabel(d) {
  const loc = String(d?.preferredLocation || d?.canonicalLocation || '').trim();
  const resolvedRoles = Array.isArray(d?.resolvedRoles) ? d.resolvedRoles : [];
  const pinnedTitles = Array.isArray(d?.pinnedTitles) ? d.pinnedTitles : [];
  const titles = resolvedRoles.length > 0 ? resolvedRoles : pinnedTitles;
  const role = typeof titles[0] === 'string' ? titles[0].trim() : '';
  return [role, loc].filter(Boolean).join(' · ') || 'Job Search';
}

function boardBuildTouchesPendingDeletion(boardId, manualResume = null) {
  if (isJobWorkflowDeletionPending(boardId)) return true;
  const sourceIds = new Set([
    ...(Array.isArray(manualResume?.combineSourceRuns)
      ? manualResume.combineSourceRuns.map(entry => entry?.sourceId)
      : []),
  ].filter(Boolean));
  return [...sourceIds].some(sourceId => isJobWorkflowDeletionPending(sourceId));
}
















/**
 * Read the Board preference override's pool (every ruled-out listing and
 * every scored one, those below 70 included) from the app process, page by
 * page from one stable saved-store snapshot, and put it on the Board's intake
 * copy. If that snapshot no longer matches the renderer's latest Board state,
 * restart the read briefly while intake catches up. Returns true when kept.
 */
async function loadJobBoardIntakeCandidates(boardId, canvasFilePath) {
  if (!canvasFilePath || !window.electronAPI?.boardIntakeCandidates) return false;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const pool = { revision: null, filtered: [], scored: [] };
    let offset = 0;
    let stale = false;
    let snapshotId = null;
    while (offset !== null) {
      const page = await window.electronAPI.boardIntakeCandidates({ canvasFilePath, nodeId: boardId, offset, snapshotId });
      if (!page?.success) throw new Error(page?.error || 'The Job Board could not read its saved listings.');
      if (page.stale) { stale = true; break; }
      pool.revision = page.revision ?? pool.revision;
      snapshotId = page.snapshotId || null;
      pool.filtered.push(...(page.filtered || []));
      pool.scored.push(...(page.scored || []));
      offset = Number.isSafeInteger(page.next) ? page.next : null;
    }
    if (!stale && setJobBoardIntakeCandidates(boardId, pool)) return true;
    // Intake can advance the live Board cache between snapshot capture and
    // commit. Give its state refresh a moment before taking another snapshot.
    if (attempt < 7) await new Promise(resolve => setTimeout(resolve, 125));
  }
  return false;
}

function liveCombineInputs(boardId, nodes, edges) {
  const connected = new Set(getConnectedJobSearchIds(boardId, nodes, edges));
  // The Board's rows come from the listing streams it reads (already judged
  // and scored on the Board side), never from a Job Search card's own result.
  const intake = jobBoardIntakeSnapshot(boardId);
  // Board preferences can pass a saved job the Search's own rules filtered out.
  const overrideActive = !!activeJobBoardPreferenceOverride((Array.isArray(nodes) ? nodes : []).find(node => node?.id === boardId)?.data);
  const all = (Array.isArray(nodes) ? nodes : [])
    .filter(node => connected.has(node?.id) && isJobSearchModuleNode(node))
    .map(node => {
      const data = node.data || {};
      // Cards below 70 are not sent: only their keys, recorded as seen when the Combine would have shown them.
      const { scoredJobs, preferenceCandidatePool, hiddenKeys, hiddenSignature } = jobBoardIntakeModuleInput(intake, node.id, { overrideActive });
      const careerSnapshotId = typeof data.careerSnapshotId === 'string' ? data.careerSnapshotId.trim() : '';
      // Saved Searches may still carry remote residences; they only feed the
      // fingerprint so existing Boards' signatures stay byte-identical.
      const legacySavedResidences = data.locationSnapshot?.remoteResidences || data.remoteResidences || {};
      const count = scoredJobs.length;
      return {
        id: node.id,
        runId: jobBoardStreamRunId(node.id),
        careerSnapshotId,
        operationAuthority: null,
        resultDisposition: 'scored',
        legacyPositiveResult: false,
        label: moduleLabel(data),
        count,
        fingerprint: `${moduleCombineFingerprint(scoredJobs, legacySavedResidences)}${hiddenSignature ? `.${hiddenSignature}` : ''}`,
        scoredJobs,
        preferenceCandidatePool,
        hiddenKeys,
        jobPreferences: data.jobPreferences || '',
        searchBriefPlan: data.searchBriefPlan || null,
        // The country this Search is for; the pay check reads a bare "$" by it.
        searchCountryCode: String((data.locationSnapshot?.searchLocation || getSearchLocation(data))?.countryCode || '').toUpperCase(),
        legacySearchCountry: ['US', 'CA'].includes(String(data.legacySearchCountry || '').trim().toUpperCase())
          ? String(data.legacySearchCountry).trim().toUpperCase() : '',
        hubState: 'done',
        include: count > 0 || preferenceCandidatePool.length > 0 || hiddenKeys.length > 0,
        settledElsewhere: false,
      };
    });
  const completed = all.filter(module => module.include);
  const settled = all.filter(module => module.include || module.settledElsewhere);
  return { all, completed, settled, ready: completed.filter(module => module.count > 0 || (overrideActive && module.preferenceCandidatePool.length > 0)) };
}

// `cards: true` leaves out the part of each fingerprint that comes from listings kept below 70 (they show no card).
function boardInputSignature(completedModules, connectedModules, { cards = false } = {}) {
  const completedById = new Map(
    (Array.isArray(completedModules) ? completedModules : []).map(module => [module.id, module]),
  );
  return combineSignature((Array.isArray(connectedModules) ? connectedModules : []).map((module) => {
    const completed = completedById.get(module.id);
    if (completed && cards) return { ...completed, fingerprint: stripHiddenFingerprintSuffix(completed.fingerprint) };
    return completed || {
      id: module.id,
      // Nonterminal/unmergeable modules contribute no jobs, but their connected
      // topology and state are still part of the immutable Combine transaction.
      fingerprint: `state:${module.hubState || 'empty'}`,
    };
  }));
}

function combineInputsMatchExpected(modules, expectedSourceRuns) {
  if (!Array.isArray(expectedSourceRuns) || expectedSourceRuns.length === 0) return false;
  const currentById = new Map((Array.isArray(modules) ? modules : []).map(module => [module.id, module]));
  if (currentById.size !== expectedSourceRuns.length) return false;
  return expectedSourceRuns.every((expected) => {
    const current = currentById.get(expected?.sourceId);
    return !!current
      && typeof expected?.fingerprint === 'string'
      && !!expected.fingerprint
      && jobSearchOutcomeReceiptMatches(current, expected);
  });
}



// Request for compiling career data from dropped, picked or canvas files: each
// file is { path, name? }, and a file without a name is shown by its path's last segment.
function careerFileRequest(files) {
  return {
    filePaths: files.map(file => file.path),
    fileNames: files.map(file => file.name || file.path.split(/[\\/]/u).pop() || file.path),
  };
}

/**
 * Job Board Module — reads the listing streams of its connected Job Searches, judges and
 * scores what they send, then runs taxonomy over everything it holds and spawns
 * the band→salary→role→cards cascade. It never starts, continues or stops a
 * search.
 */
export const JobBoardNode = React.memo(function JobBoardNode({ id, data }) {
  const { updateNodeData, setNodes, getNode, getNodes, getEdges, addNodes, addEdges, deleteElements, fitView } = useReactFlow();
  const nav = useContext(CanvasNavigationContext);
  const updateGlobal = nav?.updateNodeDataGlobally || updateNodeData;
  const addElementsGlobally = nav?.addElementsGlobally;
  const canvasFilePath = nav?.currentFile || null;
  const { addToast, removeToastByDedupeKey } = useToast();
  const moduleRunQueue = useModuleRunQueue();
  const jobSearchCoordinator = useJobSearchCoordinator();
  const epoch = useEpochCancellation();
  const deletionLifecycleRevision = useSyncExternalStore(
    subscribeJobWorkflowDeletionLifecycle,
    getJobWorkflowDeletionLifecycleRevision,
    getJobWorkflowDeletionLifecycleRevision,
  );

  const hubState = data.hubState || 'empty';
  // This Board's copy of the listings it has taken from its streams.
  const intakeVersion = useSyncExternalStore(
    subscribeJobBoardIntake,
    () => jobBoardIntakeVersion(id),
    () => jobBoardIntakeVersion(id),
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const intakeSnapshot = useMemo(() => jobBoardIntakeSnapshot(id), [id, intakeVersion]);
  // While Board preferences are on, the Board reads every saved listing, those below 70 included.
  const intakeOverrideActive = !!activeJobBoardPreferenceOverride(data);
  const [combining, setCombining] = useState(false);
  // Pause & save pauses the whole app: from its press until Resume this Board
  // starts nothing by itself (no listing intake, no rebuild).
  const appPaused = useAppPauseActive();
  // True while Board preferences read the saved listings, before the build sets combining.
  const [preferenceListingsReading, setPreferenceListingsReading] = useState(false);
  // Board career override: live run id of this renderer's compile, if any.
  const careerOverrideRunRef = useRef(null);
  const careerOverrideMountRetiredRef = useRef(false);
  const [careerOverrideLocalRunId, setCareerOverrideLocalRunId] = useState(null);
  const [careerOverrideBusy, setCareerOverrideBusy] = useState(false);
  const [careerCanvasOpen, setCareerCanvasOpen] = useState(false);
  const [careerCanvasSelections, setCareerCanvasSelections] = useState([]);
  const [careerCanvasError, setCareerCanvasError] = useState(null);
  // Once the replacement cascade and Board metadata are committed, Cancel can
  // no longer truthfully promise to keep the previous Board. Durable manual-AI
  // retirement may still take a few frames, so keep that short finalization
  // boundary distinct from the cancellable Combine phase in both the imperative
  // handler and the rendered controls.
  const [finalizingCommittedCombine, setFinalizingCommittedCombine] = useState(false);
  const [recoveryError, setRecoveryError] = useState(null);
  // Counts Board pause attempts, so a refused attempt takes back only the
  // paused marks that no later attempt has claimed.
  const boardPauseAttemptRef = useRef(0);
  // The text of the last "pause not confirmed" statement. While the Board's
  // recovery message is still exactly this text, the recovery effects leave it
  // alone. Any newer message ends the hold.
  const pauseRefusalMessageRef = useRef(null);
  const cancellationInFlightRef = useRef(null);
  // `setCombining(true)` is not synchronous. A rapid double click (or an
  // imperative duplicate call before React has rendered) would otherwise let
  // two combines start from the same stale closure, race their LLM work, and
  // let the later settlement replace the other cascade. Keep the active run
  // token in a ref so the admission check takes effect within this call stack.
  const combineRunRef = useRef(null);
  const refreshNodes = nav?.enumerateAllNodes || getNodes;
  const refreshEdges = nav?.enumerateAllEdges || getEdges;
  // A card whose source module is truly gone (absent from every canvas level). Without the
  // all-levels enumeration nothing is called deleted, so a moved module never counts.
  const isDeletedOriginCard = card => !!nav?.enumerateAllNodes && isOrphanOriginCard(card, nav.enumerateAllNodes(), id);
  const refreshNode = nodeId => refreshNodes().find(node => node.id === nodeId);
  const { runRef: officialPostingRefreshRunRef, refreshing: officialPostingRefreshing,
    progress: officialPostingProgress, start: refreshOfficialPostings, retryIncomplete: retryIncompleteOfficialPostings,
    cancel: cancelOfficialPostingRefresh } = useBoardOfficialPostingRefresh({
    nodeId: id, canvasFilePath, getNode: refreshNode, getNodes: refreshNodes,
    getCurrentFile: nav?.getCurrentFile, updateGlobal, moduleRunQueue, addToast,
    canStart: () => {
      const live = refreshNode(id)?.data;
      return !!live && live.hubState === 'done' && !live.locked && !live.boardCancellation
        && !hasPendingManualAiRetirement(live) && !combineRunRef.current
        && !cancellationInFlightRef.current
        && !isBoardCombineManualAiRunId(live.manualAiResume?.runId);
    },
    getScopeKey: () => {
      const inputs = liveCombineInputs(id, refreshNodes(), refreshEdges());
      return JSON.stringify([refreshNode(id)?.data?.combineSignature, boardInputSignature(inputs.completed, inputs.all),
        inputs.completed.map(combineSourceRunEntry)]);
    },
  });
  const committedCombineRef = useRef(null);
  // Progress events need a request-level identity too. Node ids alone cannot
  // distinguish a newly started Combine from an older cancelled IPC call that
  // is still unwinding and emitting its final progress events.
  const compensationRequestIdRef = useRef(null);
  const compensationRequestSequenceRef = useRef(0);
  // The persisted manualAiResume marker is published asynchronously. Retain
  // the exact active combine token/run synchronously too, so Cancel in that
  // commit gap can still retire the durable handoff without touching a newer
  // combine that reused this Board node.
  const activeCombineManualAiRunRef = useRef(null);
  const combineInputSignaturesRef = useRef(new Map());
  const combineSourceRunsRef = useRef(new Map());
  const pendingCombineManualAiRunIdsRef = useRef(new Set());
  // A Combine run crosses an irreversible boundary when its new cascade and
  // Board metadata are published. Keep that run id as a mount-local tombstone
  // even after the short finalization await ends: a main-process pending/cancel
  // event can already be queued and arrive after the active token is cleared.
  // Such an event may retry exact cleanup, but it must never cancel/roll back a
  // Board result that is already visible.
  const committedCombineManualAiRunIdsRef = useRef(new Set());
  // Pending notifications are delivered asynchronously from the main process.
  // Remember every retired run so a notification already queued before
  // Cancel/Clear cannot recreate manualAiResume and restart the combine.
  const retiredCombineManualAiRunIdsRef = useRef(new Set());
  // One durable manual-AI run is replayed at most once. A replay whose inputs
  // disappeared is explicitly retired below rather than leaving this latch
  // stuck forever on a marker that can no longer be safely resumed.
  const autoResumedManualAiRunRef = useRef(null);
  const autoRetriedBoardCancellationRef = useRef(null);
  const attemptedSupersededCleanupRunIdsRef = useRef(new Set());
  const visibleSnapshotRefreshLogKeyRef = useRef(null);
  // The compensation stage begins only after global taxonomy validation. Its
  // progress uses the same main-process event as a Job Search node, but the
  // node id below keeps concurrent boards/searches completely isolated.
  const [compensationProgress, setCompensationProgress] = useState(null);
  const [combineResearchProgress, setCombineResearchProgress] = useState(null);
  const [combineTrace, setCombineTrace] = useState(null);
  const combineTraceRef = useRef(null);
  const combineAttemptRef = useRef(0);
  const recordCombineStage = useCallback((phase, status = 'running', details = {}) => {
    const now = Date.now();
    const previous = combineTraceRef.current;
    const next = {
      attempt: previous?.attempt || combineAttemptRef.current,
      startedAt: previous?.startedAt || now,
      phase,
      phaseAt: now,
      status,
      ...details,
    };
    combineTraceRef.current = next;
    setCombineResearchProgress(null);
    setCompensationProgress(null);
    setCombineTrace(next);
  }, []);
  const [emptyReplacementPrompt, setEmptyReplacementPrompt] = useState(null);

  useEffect(() => {
    if (!window.electronAPI?.onCompensationProgress) return undefined;
    return window.electronAPI.onCompensationProgress((payload) => {
      // Board work is always scoped. Do not accept legacy/unscoped events here:
      // an unrelated search's progress is worse than no cosmetic indicator.
      const activeRequestId = compensationRequestIdRef.current;
      if (!activeRequestId || payload?.nodeId !== id || payload?.requestId !== activeRequestId) return;
      setCompensationProgress({ processed: payload.processed ?? 0, total: payload.total ?? 0 });
    });
  }, [id]);

  useEffect(() => {
    if (!window.electronAPI?.onLocationConsolidationProgress) return undefined;
    return window.electronAPI.onLocationConsolidationProgress((payload) => {
      const active = activeCombineManualAiRunRef.current;
      if (!active?.runId || payload?.nodeId !== id || payload?.manualAiRunId !== active.runId) return;
      const completed = Math.max(0, Math.floor(Number(payload.completed) || 0));
      const total = Math.max(0, Math.floor(Number(payload.total) || 0));
      const batch = Math.max(0, Math.floor(Number(payload.batch) || 0));
      const batchTotal = Math.max(0, Math.floor(Number(payload.batchTotal) || 0));
      setCombineResearchProgress({
        label: `Checking listing locations: ${completed} of ${total} pairs${batchTotal > 0 ? ` · batch ${batch} of ${batchTotal}` : ''}…`,
      });
    });
  }, [id]);

  // Reactively track which Job Search Modules are wired into this board (either
  // edge direction — ConnectionMode.Loose). Returns a STRING signature so the
  // selector is stable (re-renders only when a connection or a module's job count
  // changes), then we derive the rich list via getNodes() keyed on that.
  // Read from each search's saved result, so a broken scraper stays visible on the Board after a restart.
  const brokenSourceNotices = useStore(useCallback(store => {
    const connected = store.edges.filter(edge => edge.source === id || edge.target === id).flatMap(edge => [edge.source, edge.target]);
    const selected = new Set(getSelectedConnectedJobSearchIds(data.selectedSearchModuleIds, connected));
    const seen = new Set();
    for (const node of store.nodes) {
      if (node.type !== 'jobhub' || !selected.has(node.id)) continue;
      for (const item of sourceHealthCaveats(node.data?.collectionScopeCaveats)) seen.add(`${sourceHealthSiteName(item.sourceId)}: ${describeSourceHealthFailures(item.failures)}`);
    }
    return [...seen].join('\n');
  }, [id, data.selectedSearchModuleIds]));
  const incompleteOfficialLookups = useStore(useCallback(store => countBoardOfficialRetries(store.nodes, id), [id]));
  // Every path that writes a lookup result (Board refresh, a card's own lookup, Generate) changes this.
  const closedCardIds = useStore(useCallback(store => store.nodes
    .filter(node => node.type === 'jobcard' && node.data?.hubId === id && jobCardClosedAtMostOfficialSource(node.data))
    .map(node => `${node.id}\t${node.data?.source || ''}`).join('\n'), [id]));
  const closedCardCount = closedCardIds ? closedCardIds.split('\n').length : 0;
  const belowFloorCardCount = useStore(useCallback(store => countBoardCardsBelowFloor(store.nodes, id), [id]));
  const connectedSig = useStore(
    useCallback((s) => {
      const ids = new Set();
      s.edges.forEach((e) => {
        if (e.source === id) ids.add(e.target);
        else if (e.target === id) ids.add(e.source);
      });
      // The legacy/default execution order is the connected Job Search order
      // in the canvas. Track only its relative source rank so reordering two
      // connected sources refreshes the selector, while unrelated nodes moving
      // or being inserted ahead of them do not create signature churn.
      const sourceCanvasOrder = new Map();
      (Array.isArray(s.nodes) ? s.nodes : []).forEach((node) => {
        if (!isJobSearchModuleNode(node) || !ids.has(node.id)) return;
        sourceCanvasOrder.set(node.id, sourceCanvasOrder.size);
      });
      const parts = [];
      ids.forEach((nid) => {
        const n = s.nodeLookup.get(nid);
        if (n && isJobSearchModuleNode(n)) {
          parts.push(JSON.stringify({
            id: nid,
            sourceCanvasOrder: sourceCanvasOrder.get(nid) ?? null,
            label: moduleLabel(n.data),
          }));
        }
      });
      parts.sort();
      return parts.join('|');
    }, [id])
  );

  const connectedModules = useMemo(() => {
    const edges = getEdges();
    const nodes = getNodes();
    const nodeIds = new Set(getConnectedJobSearchIds(id, nodes, edges));
    return nodes
      .filter((n) => nodeIds.has(n.id) && isJobSearchModuleNode(n))
      .map((n) => {
        return {
          id: n.id,
          label: moduleLabel(n.data),
          // The Board reads this Search's listing stream. What it holds from
          // that stream is its input; the card's own state no longer gates it.
          ...(() => {
            // The same input a Combine reads (liveCombineInputs), so the two fingerprints agree.
            const { scoredJobs: streamRows, preferenceCandidatePool, hiddenKeys, hiddenSignature, screened } = jobBoardIntakeModuleInput(intakeSnapshot, n.id, { overrideActive: intakeOverrideActive });
            const streamStatus = describeJobBoardStreamStatus(intakeSnapshot.statuses?.[n.id], { held: streamRows.length + hiddenKeys.length - screened });
            return {
              runId: jobBoardStreamRunId(n.id),
              count: streamRows.length,
              candidatePoolCount: preferenceCandidatePool.length,
              fingerprint: `${moduleCombineFingerprint(streamRows, n.data?.locationSnapshot?.remoteResidences || n.data?.remoteResidences || {})}${hiddenSignature ? `.${hiddenSignature}` : ''}`,
              hubState: 'done',
              isScored: true,
              resultDisposition: 'scored',
              shownElsewhere: false,
              ready: true,
              boardAction: 'reuse',
              statusLabel: streamStatus.label,
              readinessReason: streamStatus.detail,
              streamActive: streamStatus.active,
            };
          })(),
        };
      });
    // connectedSig is the real reactive trigger; getEdges/getNodes are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectedSig, id, intakeSnapshot, intakeOverrideActive]);

  const connectedModuleIds = useMemo(() => connectedModules.map((module) => module.id), [connectedModules]);
  // Execution preference is deliberately independent from selection: old
  // Boards (and newly connected Searches) retain this canvas-order fallback.
  const executionOrderedConnectedIds = useMemo(
    () => orderJobSearchIds(data.searchExecutionOrder, connectedModuleIds),
    [data.searchExecutionOrder, connectedModuleIds],
  );
  const executionOrderedModules = useMemo(() => {
    const modulesById = new Map(connectedModules.map(module => [module.id, module]));
    return executionOrderedConnectedIds.map(moduleId => modulesById.get(moduleId)).filter(Boolean);
  }, [connectedModules, executionOrderedConnectedIds]);

  useEffect(() => {
    EventLogger.registerNodeState(id, {
      jobBoardCombine: {
        ...combineTrace,
        combining,
        activeCombineOwner: !!combineRunRef.current,
        compensationProcessed: compensationProgress?.processed ?? null,
        compensationTotal: compensationProgress?.total ?? null,
        finalizingCommittedCombine,
      },
    });
  }, [id, combineTrace, combining, compensationProgress, finalizingCommittedCombine]);

  useEffect(() => () => EventLogger.unregisterNodeState(id), [id]);

  // Positive scored jobs always remain mergeable, even from an older canvas
  // that predates resultDisposition. An empty module is mergeable only when
  // Job Search explicitly recorded a terminal zero: either no score-ready jobs
  // existed (`empty-complete`) or Job Preferences deliberately filtered every
  // score-ready candidate (`preference-filtered`). Recovery/error branches can
  // also end in `done` with an empty array but must never erase a board.
  // Collection-only/test completions are likewise never empty inputs.
  const mergeableModules = useMemo(
    () => connectedModules.map((m) => ({
      ...m,
      hasPositiveResults: m.count > 0,
      isAuthoritativeEmpty: m.isScored
        && (m.resultDisposition === 'empty-complete' || m.resultDisposition === 'preference-filtered'),
    })),
    [connectedModules],
  );

  // Keep every valid terminal input in the staleness signature, INCLUDING a
  // genuinely completed zero-result re-run. Only positive-result modules
  // contribute jobs to the actual merge.
  const preferenceOverrideActive = !!activeJobBoardPreferenceOverride(data);
  const completedModules = useMemo(
    () => mergeableModules.filter((m) => m.hubState === 'done' && (m.hasPositiveResults || m.isAuthoritativeEmpty || (m.candidatePoolCount || 0) > 0) && !m.shownElsewhere),
    [mergeableModules],
  );
  // Finished Searches this Board leaves out because another Board showed them
  // are settled here, so they never hold the Board in an unfinished state.
  const settledElsewhereCount = useMemo(
    () => mergeableModules.filter((m) => m.hubState === 'done' && (m.hasPositiveResults || m.isAuthoritativeEmpty) && m.shownElsewhere).length,
    [mergeableModules],
  );
  const readyModules = useMemo(
    () => completedModules.filter((m) => m.count > 0 || (preferenceOverrideActive && (m.candidatePoolCount || 0) > 0)),
    [completedModules, preferenceOverrideActive],
  );
  const allConnectedModulesDone = connectedModules.length > 0
    && completedModules.length + settledElsewhereCount === connectedModules.length;
  // Signature of every terminal module (id + data fingerprint). Compared against
  // the signature captured at the last Combine to tell whether the cached board
  // is still valid, including a terminal zero-result re-run.
  const liveSignature = useMemo(
    () => boardInputSignature(completedModules, connectedModules),
    [completedModules, connectedModules],
  );
  // The same without the listings kept below 70: a change in those alone shows no new card.
  const liveCardsSignature = useMemo(
    () => boardInputSignature(completedModules, connectedModules, { cards: true }),
    [completedModules, connectedModules],
  );
  const behindOnlyHidden = hubState === 'done' && jobBoardBehindOnlyHidden({
    savedCardsSignature: data.combineCardsSignature,
    liveCardsSignature,
    savedSignature: data.combineSignature,
    liveSignature,
  });
  const salaryCareerKey = useStore(useCallback(store => {
    const connected = new Set(getConnectedJobSearchIds(id, store.nodes, store.edges));
    const selected = resolveSalaryCareerSnapshotId({
      boardData: store.nodeLookup.get(id)?.data,
      searchModules: store.nodes.filter(node => isJobSearchModuleNode(node) && connected.has(node.id)),
    });
    return selected.blocked ? 'pending' : selected.careerSnapshotId || '';
  }, [id]));
  const salaryNeedsRefresh = jobBoardSalaryNeedsRefresh(data, salaryCareerKey);
  const stale = hubState === 'done' && !!data.stale;
  const staleReasonText = useMemo(
    () => (stale ? (data.staleReason || staleReason(data.combineSignature, completedModules, connectedModules)) : ''),
    [stale, data.staleReason, data.combineSignature, completedModules, connectedModules]
  );
  const emptyReplacementBlockReason = emptyReplacementIneligibilityReason({
    stale,
    allConnectedModulesDone,
    readyModuleCount: readyModules.length,
  });
  const canReplaceWithEmpty = emptyReplacementBlockReason === null;

  // ── Cascade filters (score slider + per-source), scoped to THIS board's cards.
  // computeJobTreeView REMOVES non-matching cards and any branch with no matching
  // descendant (vs. just dimming) and reflows, composing with expand/collapse.
  const applyCardFilters = useCallback(({ sourceFilter: sf, countryFilter: cf, scoreThreshold: st, showReviewCards: rc } = {}) => {
    const filter = hubCardFilterWithOverrides(
      { sourceFilter: data.sourceFilter, countryFilter: data.countryFilter, scoreThreshold: data.scoreThreshold, showReviewCards: data.showReviewCards },
      { sourceFilter: sf, countryFilter: cf, scoreThreshold: st, showReviewCards: rc },
    );
    setNodes((nodes) => {
      const next = computeJobTreeView(nodes, id, filter);
      logJobTreeRelayout({ before: nodes, after: next, hubId: id, reason: 'filter-changed' });
      return next;
    });
  }, [data.sourceFilter, data.countryFilter, data.scoreThreshold, data.showReviewCards, id, setNodes]);

  const toggleCountryFilter = useCallback((country) => {
    const newFilter = (data.countryFilter || null) === country ? null : country;
    updateGlobal(id, { countryFilter: newFilter });
    applyCardFilters({ countryFilter: newFilter });
    EventLogger.log(`[JobBoard] country filter ${newFilter || 'cleared'} id=${id}`);
  }, [data.countryFilter, id, updateGlobal, applyCardFilters]);

  const toggleSourceFilter = useCallback((sourceId) => {
    const newFilter = (data.sourceFilter || null) === sourceId ? null : sourceId;
    updateGlobal(id, { sourceFilter: newFilter });
    applyCardFilters({ sourceFilter: newFilter });
    EventLogger.log(`[JobBoard] source filter ${newFilter || 'cleared'} id=${id}`);
  }, [data.sourceFilter, id, updateGlobal, applyCardFilters]);

  const setScoreThreshold = useCallback((val) => {
    updateGlobal(id, { scoreThreshold: val });
    applyCardFilters({ scoreThreshold: val });
    EventLogger.log(`[JobBoard] hiring-fit filter ≥${val}/100 id=${id}`);
  }, [id, updateGlobal, applyCardFilters]);

  // Review cards (unscored placeholders, and scores the evidence-gap rule
  // pulled from above the slider to below it) stay visible under the slider
  // by default; this switch hides them. Persisted like the other two knobs.
  const setShowReviewCards = useCallback((val) => {
    const show = val !== false;
    updateGlobal(id, { showReviewCards: show });
    applyCardFilters({ showReviewCards: show });
    EventLogger.log(`[JobBoard] review cards ${show ? 'shown' : 'hidden'} below the hiring-fit filter id=${id}`);
  }, [id, updateGlobal, applyCardFilters]);

  // Re-apply filters on mount — card opacities are stripped from save files — and whenever a card's official posting
  // turns closed or open again. Starts empty so a saved Board with closed cards applies the rule on load.
  const appliedClosedCardIds = useRef('');
  // Source pills count what they can show. The selected source keeps its pill so the filter can always be cleared.
  const openSourceCounts = useMemo(() => {
    const counts = { ...(data.finalSourceCounts || {}) };
    for (const [, source] of closedCardIds ? closedCardIds.split('\n').map(line => line.split('\t')) : []) {
      if (!Object.hasOwn(counts, source)) continue;
      counts[source] -= 1;
      if (counts[source] <= 0 && source !== data.sourceFilter) delete counts[source];
    }
    return counts;
  }, [closedCardIds, data.finalSourceCounts, data.sourceFilter]);
  const openCountryCounts = data.finalCountryCounts || {};
  useEffect(() => {
    if (data.stale) return; // stale → cascade is hidden; don't reveal it here
    const min = data.scoreRangeMin ?? 0;
    const hasFilter = data.sourceFilter || data.countryFilter || (data.scoreThreshold ?? min) > min || data.showReviewCards === false;
    const closedCardsChanged = closedCardIds !== appliedClosedCardIds.current;
    appliedClosedCardIds.current = closedCardIds;
    if (hasFilter) applyCardFilters({});
    else if (closedCardsChanged) {
      const filter = hubCardFilter({ sourceFilter: data.sourceFilter, countryFilter: data.countryFilter, scoreThreshold: data.scoreThreshold, showReviewCards: data.showReviewCards });
      setNodes((nodes) => {
        const next = computeJobTreeView(nodes, id, filter, undefined, false, { keepUserLayout: true });
        logJobTreeRelayout({ before: nodes, after: next, hubId: id, reason: 'closed-cards-changed' });
        return next;
      });
    }
  }, [applyCardFilters, closedCardIds, data.scoreThreshold, data.scoreRangeMin, data.sourceFilter, data.countryFilter, data.showReviewCards, data.stale, id, setNodes]);

  // Hide every spawned card/group (results "disappear") without touching their
  // expand/collapse state, so the exact view can be restored later.
  const hideBoardChildren = useCallback(() => {
    setNodes((nodes) => {
      let changed = false;
      const next = nodes.map((n) => {
        if ((n.type === 'jobcard' || n.type === 'jobgroup') && n.data?.hubId === id && !n.hidden) {
          changed = true;
          return { ...n, hidden: true };
        }
        return n;
      });
      return changed ? next : nodes;
    });
  }, [id, setNodes]);

  // Re-reveal the cascade exactly as it was: computeJobTreeView derives `hidden`
  // from each group's preserved `data.expanded` × the active filter, so the prior
  // expand/collapse + filter view comes back intact.
  const showBoardChildren = useCallback(() => {
    setNodes((nodes) => {
      const next = computeJobTreeView(nodes, id, hubCardFilter({ sourceFilter: data.sourceFilter, countryFilter: data.countryFilter, scoreThreshold: data.scoreThreshold, showReviewCards: data.showReviewCards }));
      logJobTreeRelayout({ before: nodes, after: next, hubId: id, reason: 'board-shown' });
      return next;
    });
  }, [id, setNodes, data.sourceFilter, data.countryFilter, data.scoreThreshold, data.showReviewCards]);

  // Use one guarded path for every place a changing connected Search can
  // supersede a prior Combine. This is deliberately imperative too: Combine
  // admission/pre-commit fences read the live canvas, not render-time inputs.
  const keepCompletedSnapshotDuringActiveSearch = useCallback(({
    boardData = {},
    completedModules: liveCompletedModules = [],
    connectedModules: liveConnectedModules = [],
  } = {}) => {
    if (!shouldKeepCompletedBoardSnapshotVisible({
      boardHubState: boardData.hubState,
      boardStale: !!boardData.stale,
      boardLocked: !!boardData.locked,
      combineSignature: boardData.combineSignature,
      completedModules: liveCompletedModules,
      connectedModules: liveConnectedModules,
    })) {
      visibleSnapshotRefreshLogKeyRef.current = null;
      return false;
    }
    const activeSearchIds = liveConnectedModules
      .filter(module => ACTIVE_SEARCH_STATES.has(module.hubState))
      .map(module => module.id)
      .sort()
      .join(',');
    const refreshLogKey = `${boardData.combineSignature}|${activeSearchIds}`;
    if (visibleSnapshotRefreshLogKeyRef.current !== refreshLogKey) {
      visibleSnapshotRefreshLogKeyRef.current = refreshLogKey;
      EventLogger.log(`[JobBoard] previous completed results remain visible while connected Search updates id=${id} sources=${activeSearchIds}`);
    }
    return true;
  }, [id]);

  // Detect connection/data drift vs. the last Combine. Topology changes and
  // terminal output changes make the cached board stale → hide results + prompt
  // re-combine. A connected Search that is still actively re-running keeps the
  // prior cascade visible until it reaches a terminal changed input. Restoring
  // the exact connections+data (e.g. re-adding the same edge with unchanged
  // jobs) clears staleness → results reappear, no re-combine or LLM call needed.
  // Old boards (no stored signature) adopt the current connections as their
  // baseline instead of falsely going stale.
  useEffect(() => {
    if (hubState !== 'done' || data.locked) return; // locked = frozen snapshot
    // A released flat-board build persisted direct cards with no taxonomy.
    // They were never successfully bucketed, so hide them after upgrade and
    // require one successful API-backed Re-combine to restore board results.
    // (Locked boards remain historical snapshots by design.)
    if (isLegacyUnbucketedJobBoard(data, getNodes(), id)) {
      const legacyReason = 'This legacy board was never taxonomized — re-combine successfully to restore results';
      hideBoardChildren();
      if (!data.stale || data.staleReason !== legacyReason) {
        updateGlobal(id, { stale: true, staleReason: legacyReason });
        EventLogger.log(`[JobBoard] hid legacy unbucketed results id=${id}`);
      }
      return;
    }
    // No stored signature (pre-staleness boards) OR a signature in the legacy
    // pre-versioned fingerprint format (its math can't be compared against
    // live fingerprints) → adopt the current connections as the baseline
    // instead of falsely going stale.
    if (data.combineSignature == null || isLegacyCombineSignature(data.combineSignature)) {
      updateGlobal(id, { combineSignature: liveSignature, stale: false, staleReason: null });
      return;
    }
    // Listings arrive all the time while a search runs, so a Board is often a
    // little behind what it holds. That is not a reason to hide its cards: it
    // rebuilds itself (see the intake effects) and the cards stay on screen.
    if (JOB_BOARD_STREAM_RUN_PREFIX) {
      if (data.stale) {
        updateGlobal(id, { stale: false, staleReason: null });
        showBoardChildren();
        EventLogger.log(`[JobBoard] results kept visible while new listings arrive id=${id}`);
      }
      return;
    }
    if (keepCompletedSnapshotDuringActiveSearch({
      boardData: data,
      completedModules,
      connectedModules,
    })) {
      return;
    }
    const nextStale = liveSignature !== data.combineSignature;
    const nextStaleReason = nextStale ? staleReason(data.combineSignature, completedModules, connectedModules) : null;
    if (nextStale === !!data.stale) {
      // A stale marker can be persisted independently from a child `hidden`
      // update (or arrive from an older file). Reconcile it on mount too. The
      // helper returns the original nodes array when every child is already
      // hidden, so this is idempotent and does not churn the canvas store.
      if (nextStale) hideBoardChildren();
      // A re-run first leaves `done`, then returns to it. Keep the persisted
      // reason current when that terminal result arrives (especially zero),
      // rather than preserving an earlier transient "updating" label.
      if (nextStale && data.staleReason !== nextStaleReason) {
        updateGlobal(id, { staleReason: nextStaleReason });
        EventLogger.log(`[JobBoard] stale inputs updated id=${id} reason=${nextStaleReason}`);
      }
      return;
    }
    updateGlobal(id, { stale: nextStale, staleReason: nextStaleReason });
    if (nextStale) {
      hideBoardChildren();
      // Do not read staleReasonText here: state has not yet committed, so that
      // render intentionally sees stale=false and would log a blank reason.
      EventLogger.log(`[JobBoard] results hidden as stale id=${id} reason=${nextStaleReason}`);
    } else {
      showBoardChildren();
      EventLogger.log(`[JobBoard] results restored after stale state cleared id=${id}`);
    }
  }, [hubState, data, data.locked, liveSignature, data.combineSignature, data.stale, data.staleReason, completedModules, connectedModules, id, getNodes, updateGlobal, hideBoardChildren, showBoardChildren, keepCompletedSnapshotDuringActiveSearch]);

  // Cascade-delete the board's spawned cards/groups (re-combine, clear, unmount).
  const clearBoardChildren = useCallback(({ preserveNodeIds = [] } = {}) => {
    return deleteChildrenByHubId({
      getNodes, getEdges, deleteElements, hubId: id, childTypes: ['jobcard', 'jobgroup'],
      displayReplacement: true,
      preserveNodeIds,
      // The compact row is registered before React Flow settles deletion, so
      // describe the exact requested scope rather than claiming every removal
      // succeeded. Ordinary deletions remain itemized by EventLogger.
      removalLogSummary: `[JobBoard] child cascade requested id=${id}`,
    });
  }, [id, getNodes, getEdges, deleteElements]);

  const requestEmptyReplacement = useCallback(() => {
    const owned = getNodes().filter((node) =>
      (node.type === 'jobcard' || node.type === 'jobgroup') && node.data?.hubId === id
    );
    const resultCardCount = owned.filter((node) => node.type === 'jobcard').length;
    const resultGroupCount = owned.filter((node) => node.type === 'jobgroup').length;
    setEmptyReplacementPrompt({ resultCardCount, resultGroupCount });
    EventLogger.log(`[JobBoard] empty replacement confirmation requested id=${id} cards=${resultCardCount} groups=${resultGroupCount}`);
  }, [getNodes, id]);

  const cancelEmptyReplacement = useCallback(() => {
    const prompt = emptyReplacementPrompt;
    EventLogger.log(`[JobBoard] empty replacement cancelled id=${id} cards=${prompt?.resultCardCount ?? 0} groups=${prompt?.resultGroupCount ?? 0}`);
    setEmptyReplacementPrompt(null);
  }, [emptyReplacementPrompt, id]);

  const confirmEmptyReplacement = useCallback(() => {
    setEmptyReplacementPrompt(null);
    // The Board or its inputs may have changed while the modal was open. Read
    // the imperative graph at the click boundary: a stale render must never
    // mutate a newly locked/running snapshot or clear results after a Search
    // became positive/nonterminal again.
    const liveBoard = getNode(id);
    const liveBoardData = liveBoard?.data || {};
    if (
      !liveBoard
      || liveBoardData.locked
      || isJobWorkflowDeletionPending(id)
      || combineRunRef.current
      || liveBoardData.manualAiResume
      || liveBoardData.boardCancellation
    ) {
      EventLogger.log(`[JobBoard] empty replacement confirmation ignored because the Board is no longer mutable id=${id}`);
      return;
    }
    const liveInputs = liveCombineInputs(id, getNodes(), getEdges());
    const liveAllConnectedDone = liveInputs.all.length > 0
      && liveInputs.settled.length === liveInputs.all.length;
    const liveInputSignature = boardInputSignature(liveInputs.completed, liveInputs.all);
    const liveStale = liveBoardData.hubState === 'done' && (
      isLegacyUnbucketedJobBoard(liveBoardData, getNodes(), id)
      || (
        typeof liveBoardData.combineSignature === 'string'
        && liveBoardData.combineSignature !== liveInputSignature
      )
    );
    const liveBlockReason = emptyReplacementIneligibilityReason({
      stale: liveStale,
      allConnectedModulesDone: liveAllConnectedDone,
      readyModuleCount: liveInputs.ready.length,
    });
    if (liveBlockReason) {
      EventLogger.log(`[JobBoard] empty replacement confirmation ignored id=${id} reason=${liveBlockReason}`);
      return;
    }
    document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
    // A card tied to an application outlives its listing, as it does in Combine.
    const applicationCardIds = getNodes().filter(node => node?.data?.hubId === id && (isProtectedJobCard(node) || isDeletedOriginCard(node))).map(node => node.id);
    clearBoardChildren({ preserveNodeIds: applicationCardIds });
    const perModule = liveInputs.completed.map((m) => ({ label: m.label, count: 0, sourceCount: m.count }));
    updateGlobal(id, {
      hubState: 'done', resultCount: applicationCardIds.length, moduleCount: liveInputs.completed.length,
      scoreThreshold: 0, scoreRangeMin: 0, scoreRangeMax: 100,
      sourceFilter: null, countryFilter: null, jobTaxonomy: null, finalSourceCounts: {}, finalCountryCounts: {},
      reserveJobCount: 0, reserveSignature: null, reserveUnreadable: null, autoFill: null,
      mergeStats: {
        totalIncoming: 0, unique: 0, duplicatesRemoved: 0,
        collisions: 0, collisionUpgrades: 0, collisionAssessmentUpgrades: 0, modules: liveInputs.completed.length, perModule,
      },
      combineSignature: liveInputSignature,
      combineCardsSignature: boardInputSignature(liveInputs.completed, liveInputs.all, { cards: true }),
      combineSourceRuns: boundedCombinedSourceRuns(liveInputs.completed),
      stale: false, staleReason: null,
      clearProvenance: null,
    });
    EventLogger.log(`[JobBoard] confirmed empty replacement id=${id} modules=${liveInputs.completed.length}`);
    addToast({ title: 'Board updated', description: 'No current jobs; old results cleared.', type: 'info' });
  }, [addToast, clearBoardChildren, getEdges, getNode, getNodes, id, updateGlobal]);

  const persistBoardCancellationIntent = useCallback(async (reason) => {
    const liveData = getNode(id)?.data || data || {};
    const existing = liveData.boardCancellation;
    const activeCombineRunId = activeCombineManualAiRunRef.current?.runId || null;
    const manualAiRunIds = [...new Set([
      ...(Array.isArray(existing?.manualAiRunIds) ? existing.manualAiRunIds : []),
      activeCombineRunId,
      liveData.manualAiResume?.runId,
    ].filter(isBoardCombineManualAiRunId))];
    const boardRunId = [existing?.boardRunId, activeCombineRunId, liveData.manualAiResume?.runId]
      .find(isBoardCombineManualAiRunId) || null;
    if (!boardRunId && manualAiRunIds.length === 0) return null;

    const operationId = existing?.operationId
      || createPrefixedManualAiRunId('job-board-cancel', id);
    // Do not coerce a malformed/null persisted timestamp to epoch zero: that
    // would make this cancellation artificially outrank every real legacy
    // transaction in timestamp-based recovery arbitration.
    const existingStartedAt = normalizeJobBoardRecoveryTimestamp(existing?.startedAt);
    const receipt = {
      version: 1,
      operationId,
      boardRunId,
      manualAiRunIds,
      reason: reason || existing?.reason || 'board-run-cancelled',
      startedAt: existingStartedAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    updateGlobal(id, { boardCancellation: receipt });

    // The cancellation receipt is what prevents reload from resuming work the
    // user explicitly stopped. Make it observable before the first abort await.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await waitForBoardRendererCommitFrame();
      const current = getNode(id);
      if (!current || current.data?.boardCancellation?.operationId === operationId) return receipt;
    }
    throw new Error('The Job Board cancellation intent was not committed to the canvas.');
  }, [data, getNode, id, updateGlobal]);

  const retireActiveCombineManualAiRun = useCallback(async (
    expectedRunId = null,
    retirementReason = 'cancelled',
    receiptOverride = null,
  ) => {
    if (expectedRunId && !isBoardCombineManualAiRunId(expectedRunId)) return true;
    const active = activeCombineManualAiRunRef.current;
    const liveDataAtRetirement = getNode(id)?.data || {};
    const persistedRunId = liveDataAtRetirement.manualAiResume?.runId || null;
    const cancellationRunIds = new Set(
      Array.isArray(liveDataAtRetirement.boardCancellation?.manualAiRunIds)
        ? liveDataAtRetirement.boardCancellation.manualAiRunIds
        : [],
    );
    // A dialog cancellation is correlated to the exact run that owned its
    // request. If an older notification arrives after a new Combine starts on
    // this same Board, retire only the old run and leave the new owner intact.
    const runIds = expectedRunId
      ? new Set([expectedRunId])
      : new Set([active?.runId, persistedRunId].filter(isBoardCombineManualAiRunId));
    const persistedMarker = liveDataAtRetirement.manualAiResume || null;
    const cleanupReceiptsByRunId = new Map(
      normalizeManualAiCleanupReceipts(liveDataAtRetirement.manualAiCleanupReceipts)
        .map(receipt => [receipt.runId, receipt]),
    );
    const retirementReceipts = new Map([...runIds].map((runId) => {
      const activeMatches = active?.runId === runId;
      const persistedMatches = persistedMarker?.runId === runId;
      const cleanupReceipt = cleanupReceiptsByRunId.get(runId) || null;
      const suppliedReceipt = receiptOverride?.runId === runId ? receiptOverride : null;
      return [runId, {
        ...(cleanupReceipt || {}),
        ...(suppliedReceipt || {}),
        runId,
        task: persistedMatches ? persistedMarker.task || null : suppliedReceipt?.task || cleanupReceipt?.task || null,
        stepKey: persistedMatches ? persistedMarker.stepKey || null : suppliedReceipt?.stepKey || cleanupReceipt?.stepKey || null,
        recoveryMode: persistedMatches
          ? persistedMarker.recoveryMode || null
          : suppliedReceipt?.recoveryMode || cleanupReceipt?.recoveryMode || null,
        combineInputSignature: activeMatches
          ? active.combineInputSignature || combineInputSignaturesRef.current.get(runId) || null
          : persistedMatches
            ? persistedMarker.combineInputSignature || null
            : combineInputSignaturesRef.current.get(runId) || null,
        combineSourceRuns: activeMatches
          ? active.combineSourceRuns || combineSourceRunsRef.current.get(runId) || null
          : persistedMatches
            ? persistedMarker.combineSourceRuns || null
            : combineSourceRunsRef.current.get(runId) || null,
        startedAt: activeMatches
          ? active.startedAt || null
          : persistedMatches
            ? persistedMarker.startedAt ?? persistedMarker.updatedAt ?? null
            : null,
      }];
    }));
    if (!expectedRunId || active?.runId === expectedRunId) {
      activeCombineManualAiRunRef.current = null;
    }
    const retirements = [...runIds].map(async (runId) => {
      const belongsToCurrentTransaction = cancellationRunIds.has(runId)
        || (active?.runId
          ? active.runId === runId
          : (persistedRunId === runId));
      const storeAsSupersededCleanup = !!expectedRunId && !belongsToCurrentTransaction;
      try {
        if (!window.electronAPI?.completeNonApiAiRun) {
          throw new Error('Durable manual-AI cleanup is unavailable.');
        }
        const result = await window.electronAPI.completeNonApiAiRun(runId);
        if (result?.cleared !== true && result?.absent !== true) {
          throw new Error('The saved manual-AI handoff could not be retired.');
        }
        updateGlobal(id, (node) => {
          const nextReceipts = removeManualAiCleanupReceipt(
            node?.data?.manualAiCleanupReceipts,
            runId,
          );
          const clearsMarker = node?.data?.manualAiResume?.runId === runId;
          if (!clearsMarker
            && nextReceipts.length === normalizeManualAiCleanupReceipts(
              node?.data?.manualAiCleanupReceipts,
            ).length) return null;
          return {
            ...(clearsMarker ? { manualAiResume: null } : {}),
            manualAiCleanupReceipts: nextReceipts.length > 0 ? nextReceipts : null,
          };
        });
        // A pending event can commit in the same turn as durable retirement.
        // Do not release cancellation/completion ownership until the exact old
        // marker is visibly absent; the mount-local tombstone handles any event
        // delivered after this point.
        let cleanupRemovalCommitted = false;
        for (let attempt = 0; attempt < 4; attempt += 1) {
          await waitForBoardRendererCommitFrame();
          const currentData = getNode(id)?.data || {};
          const markerRemoved = currentData.manualAiResume?.runId !== runId;
          const receiptRemoved = !normalizeManualAiCleanupReceipts(
            currentData.manualAiCleanupReceipts,
          ).some(receipt => receipt.runId === runId);
          if (markerRemoved && receiptRemoved) {
            cleanupRemovalCommitted = true;
            break;
          }
        }
        if (!cleanupRemovalCommitted) {
          throw new Error('The Job Board manual-AI cleanup result was not committed to the canvas.');
        }
        // Publish the mount-local tombstone only after the durable canvas no
        // longer contains a replayable marker. If renderer reconciliation is
        // delayed, the catch path restores a cleanup-only receipt and a reload
        // can safely retry the already-idempotent backend completion.
        rememberBoundedRunId(retiredCombineManualAiRunIdsRef.current, runId);
        combineInputSignaturesRef.current.delete(runId);
        combineSourceRunsRef.current.delete(runId);
        pendingCombineManualAiRunIdsRef.current.delete(runId);
      } catch (error) {
        updateGlobal(id, (node) => {
          const marker = node?.data?.manualAiResume;
          const receipt = retirementReceipts.get(runId) || { runId };
          const retryReceipt = {
            ...receipt,
            runId,
            retirementPending: true,
            retirementReason,
            updatedAt: Date.now(),
          };
          if (storeAsSupersededCleanup || (marker?.runId && marker.runId !== runId)) {
            return {
              ...(marker?.runId === runId ? { manualAiResume: null } : {}),
              manualAiCleanupReceipts: upsertManualAiCleanupReceipt(
                node?.data?.manualAiCleanupReceipts,
                retryReceipt,
              ),
            };
          }
          return {
            manualAiResume: {
              ...receipt,
              ...(marker || {}),
              runId,
              retirementPending: true,
              retirementReason,
              updatedAt: Date.now(),
            },
          };
        });
        // Keep the owning queue turn until the failed cleanup's exact receipt
        // is observable. Otherwise a newer Combine can replace the single
        // marker before this rejection is recorded.
        for (let attempt = 0; attempt < 4; attempt += 1) {
          await waitForBoardRendererCommitFrame();
          const liveData = getNode(id)?.data || {};
          const marker = liveData.manualAiResume;
          const cleanupReceipt = normalizeManualAiCleanupReceipts(
            liveData.manualAiCleanupReceipts,
          ).find(receipt => receipt.runId === runId);
          if (
            (marker?.runId === runId && marker.retirementPending)
            || cleanupReceipt?.retirementPending
          ) break;
        }
        throw error;
      }
    });
    await Promise.all(retirements);
    return true;
  }, [getNode, id, updateGlobal]);

  const persistAcknowledgedBoardManualAiRunIds = useCallback(async (
    discoveredRunIds,
    retirementReason,
  ) => {
    const runIds = [...new Set(
      (Array.isArray(discoveredRunIds) ? discoveredRunIds : [])
        .filter(isBoardCombineManualAiRunId),
    )];
    if (runIds.length === 0) return true;
    for (const runId of runIds) {
      attemptedSupersededCleanupRunIdsRef.current.add(runId);
    }
    updateGlobal(id, (node) => {
      const cancellation = node?.data?.boardCancellation || null;
      if (cancellation?.operationId) {
        return {
          boardCancellation: {
            ...cancellation,
            manualAiRunIds: [...new Set([
              ...(Array.isArray(cancellation.manualAiRunIds)
                ? cancellation.manualAiRunIds
                : []),
              ...runIds,
            ])],
            updatedAt: Date.now(),
          },
        };
      }
      let nextMarker = node?.data?.manualAiResume || null;
      let nextReceipts = normalizeManualAiCleanupReceipts(
        node?.data?.manualAiCleanupReceipts,
      );
      for (const runId of runIds) {
        const existingDescriptor = nextMarker?.runId === runId
          ? nextMarker
          : nextReceipts.find(receipt => receipt.runId === runId) || {};
        const receipt = {
          ...existingDescriptor,
          runId,
          retirementPending: true,
          retirementReason,
          cancellationPending: false,
          cancellationReason: retirementReason,
          updatedAt: Date.now(),
        };
        if (nextMarker?.runId === runId) {
          nextMarker = receipt;
          nextReceipts = removeManualAiCleanupReceipt(nextReceipts, runId);
        } else {
          nextReceipts = upsertManualAiCleanupReceipt(nextReceipts, receipt);
        }
      }
      return {
        manualAiResume: nextMarker,
        manualAiCleanupReceipts: nextReceipts.length > 0 ? nextReceipts : null,
      };
    });

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await waitForBoardRendererCommitFrame();
      const liveData = getNode(id)?.data || {};
      const cancellationRunIds = new Set(
        Array.isArray(liveData.boardCancellation?.manualAiRunIds)
          ? liveData.boardCancellation.manualAiRunIds
          : [],
      );
      const cleanupReceipts = normalizeManualAiCleanupReceipts(
        liveData.manualAiCleanupReceipts,
      );
      const allCommitted = runIds.every(runId => (
        cancellationRunIds.has(runId)
        || (liveData.manualAiResume?.runId === runId
          && liveData.manualAiResume.retirementPending)
        || cleanupReceipts.some(receipt => (
          receipt.runId === runId && receipt.retirementPending
        ))
      ));
      if (allCommitted) return true;
    }
    throw new Error('The acknowledged Job Board manual-AI cleanup receipts were not committed.');
  }, [getNode, id, updateGlobal]);

  const retireBoardCleanupReceipt = useCallback(async (receipt) => {
    if (!isBoardCombineManualAiRunId(receipt?.runId)) return true;
    const retirementReason = receipt.retirementReason || 'superseded-cleanup';
    const runIds = new Set([receipt.runId]);
    if (receipt.cancellationPending === true) {
      if (!window.electronAPI?.cancelNodeTaskAndWait) {
        window.electronAPI?.cancelNodeTask?.(
          id,
          receipt.cancellationReason || retirementReason,
        );
        throw new Error('Acknowledged Job Board cancellation is unavailable.');
      }
      const acknowledgement = await window.electronAPI.cancelNodeTaskAndWait(
        id,
        receipt.cancellationReason || retirementReason,
      );
      if (acknowledgement?.settled !== true) {
        throw new Error('The Job Board did not finish cancelling before the safety timeout.');
      }
      for (const runId of acknowledgement?.manualAiRunIds || []) {
        if (isBoardCombineManualAiRunId(runId)) runIds.add(runId);
      }
      await persistAcknowledgedBoardManualAiRunIds(
        [...runIds],
        receipt.cancellationReason || retirementReason,
      );
    }
    await Promise.all([...runIds].map(runId => retireActiveCombineManualAiRun(
      runId,
      retirementReason,
      runId === receipt.runId
        ? receipt
        : { runId, retirementPending: true, retirementReason },
    )));
    return true;
  }, [id, persistAcknowledgedBoardManualAiRunIds, retireActiveCombineManualAiRun]);

  const cancelBoardTaskAndRetireManualAi = useCallback(async (reason) => {
    const liveData = getNode(id)?.data || {};
    const runIds = new Set([
      activeCombineManualAiRunRef.current?.runId,
      liveData.manualAiResume?.runId,
      ...(Array.isArray(liveData.boardCancellation?.manualAiRunIds)
        ? liveData.boardCancellation.manualAiRunIds
        : []),
      ...normalizeManualAiCleanupReceipts(liveData.manualAiCleanupReceipts)
        .map(receipt => receipt.runId),
    ].filter(isBoardCombineManualAiRunId));
    if (!window.electronAPI?.cancelNodeTaskAndWait) {
      window.electronAPI?.cancelNodeTask?.(id, reason);
      throw new Error('Acknowledged Job Board cancellation is unavailable.');
    }
    const acknowledgement = await window.electronAPI.cancelNodeTaskAndWait(id, reason);
    if (acknowledgement?.settled !== true) {
      throw new Error('The Job Board did not finish cancelling before the safety timeout.');
    }
    for (const runId of acknowledgement?.manualAiRunIds || []) {
      if (isBoardCombineManualAiRunId(runId)) runIds.add(runId);
    }
    await persistAcknowledgedBoardManualAiRunIds([...runIds], reason);
    await Promise.all([...runIds].map(runId => (
      retireActiveCombineManualAiRun(runId, reason)
    )));
    return acknowledgement;
  }, [getNode, id, persistAcknowledgedBoardManualAiRunIds, retireActiveCombineManualAiRun]);

  const cleanupBoard = useCallback(() => {
    if (isJobWorkflowDeletionPending(id)) {
      EventLogger.log(`[JobBoard] Unmount cleanup deferred to pending deletion transaction id=${id}`);
      return;
    }
    if (isJobWorkflowRelocationPending(id)) {
      EventLogger.log(`[JobBoard] Unmount cleanup deferred to pending relocation transaction id=${id}`);
      return;
    }
    if ((officialPostingRefreshRunRef.current || getOfficialPostingPreparation(canvasFilePath, id)?.owner === 'board-refresh')
      && nav?.getCurrentFile?.() === canvasFilePath
      && nav?.enumerateAllNodes?.().some(node => node.id === id && node.type === 'jobboard')) {
      EventLogger.log(`[JobBoard] Unmount keeps official-posting refresh on retained canvas id=${id}`);
      return;
    }
    const cancellationIntentPromise = persistBoardCancellationIntent('board-unmounted');
    epoch.bump();
    combineRunRef.current = null;
    committedCombineRef.current = null;
    compensationRequestIdRef.current = null;
    moduleRunQueue.cancelQueuedRunsForNode(id, 'Job Board unmounted');
    // Navigation stores the canvas we are leaving in a hidden stack before
    // React unmounts these nodes. The cancellation receipt is cleared only after
    // cancellation is verified; a failed unmount cleanup must remain retryable
    // when the user returns to this canvas.
    updateGlobal(id, { queuedModuleRun: null });
    void cancellationIntentPromise.then(async (intent) => {
      await cancelBoardTaskAndRetireManualAi('board-unmounted');
      updateGlobal(id, (node) => {
        if (
          intent?.operationId
          && node?.data?.boardCancellation?.operationId !== intent.operationId
        ) return null;
        return {
          boardCancellation: null,
          ...(intent?.manualAiRunIds?.includes(node?.data?.manualAiResume?.runId)
            ? { manualAiResume: null }
            : {}),
        };
      });
    }).catch((error) => {
      EventLogger.error(`[JobBoard] build cancellation during unmount failed; recovery receipt retained id=${id}:`, error);
    });
    // Leaving a sub-canvas unmounts this Board AFTER the shared store already
    // holds the parent level, so a blind hubId sweep deleted any card of this
    // Board that had been pasted (or moved) up there. Only cascade when this
    // Board's own tree is on the current level; its cards in the canvas being
    // left were already stashed with that level.
    const ownTreeOnThisLevel = getNodes().some(n => (
      n.data?.hubId === id && n.type === 'jobgroup'
    ));
    if (ownTreeOnThisLevel) clearBoardChildren();
    else EventLogger.log(`[JobBoard] unmount cascade skipped: Board tree not on this level id=${id}`);
  }, [getNodes, cancelBoardTaskAndRetireManualAi, clearBoardChildren, epoch, id, moduleRunQueue, persistBoardCancellationIntent, updateGlobal, officialPostingRefreshRunRef, canvasFilePath, nav]);

  useUnmountEffect(cleanupBoard);

  const boardClearCountRef = useRef(0);
  const handleClear = useCallback(async () => {
    if (officialPostingRefreshRunRef.current || getOfficialPostingPreparation(canvasFilePath, id)?.owner === 'board-refresh') return;
    if (cancellationInFlightRef.current) return;
    if (getNode(id)?.data?.locked) {
      EventLogger.log(`[JobBoard] clear ignored because Board is locked id=${id}`);
      return;
    }
    const cancellationToken = Symbol('job-board-clear');
    cancellationInFlightRef.current = cancellationToken;
    // A rebuild this Clear stops is not one the person stopped: listings that
    // arrive or finish after the Clear must still be built.
    boardClearCountRef.current += 1;
    setStoppedBuildSignature(null);
    const cancellationIntentPromise = persistBoardCancellationIntent('board-cleared');
    epoch.bump();
    moduleRunQueue.cancelQueuedRunsForNode(id, 'Job Board cleared');
    setCombining(false);
    setFinalizingCommittedCombine(false);
    setCompensationProgress(null);
    setCombineResearchProgress(null);
    setRecoveryError(null);
    let cancellationIntent = null;
    try {
      cancellationIntent = await cancellationIntentPromise;
      if (cancellationIntent?.operationId) {
        autoRetriedBoardCancellationRef.current = cancellationIntent.operationId;
      }
      combineRunRef.current = null;
      committedCombineRef.current = null;
      compensationRequestIdRef.current = null;
      await cancelBoardTaskAndRetireManualAi('board-cleared');
    } catch (error) {
      EventLogger.error(`[JobBoard] clear could not cancel its build id=${id}:`, error);
      setRecoveryError('The Board could not stop what it was building. Try Clear again.');
      addToast({
        title: 'Board clear paused',
        description: 'The Board could not stop what it was building. Existing results were kept.',
        type: 'error',
      });
      if (cancellationInFlightRef.current === cancellationToken) cancellationInFlightRef.current = null;
      return;
    }
    if (cancellationInFlightRef.current === cancellationToken) cancellationInFlightRef.current = null;
    if (!getNode(id)) return;
    // Read the live store immediately before snapshotting. `data` can be one
    // render behind a just-finished Combine, and this receipt is only useful if
    // it names the exact cascade the user chose to remove.
    const currentData = getNode(id)?.data || data;
    const priorCombineSignature = typeof currentData.combineSignature === 'string'
      ? currentData.combineSignature.slice(0, 4_000)
      : null;
    const priorResultCount = normalizeBoardResultCount(currentData.resultCount);
    const priorSourceRuns = boundedCombinedSourceRuns(currentData.combineSourceRuns);
    // Undo must restore the board exactly as it looked before the user cleared
    // it, including the absence of this post-clear receipt.
    document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
    // Clear removes what the Board shows now, not the searches feeding it: the
    // cleared cards' listings are kept as deleted from this Board, as a deleted
    // card's are, so the next build (the automatic one when new listings finish
    // included) shows only listings that were not on it, in fresh categories.
    const clearedCards = (getNodes() || []).filter(node => node?.type === 'jobcard' && node?.data?.hubId === id);
    const dismissedJobKeys = addBoardDeletedJobKeys(currentData.dismissedJobKeys, clearedCards);
    const clearProvenance = {
      clearedAt: Date.now(),
      priorCombineSignature,
      priorResultCount,
      priorSourceRuns,
      clearedCardCount: clearedCards.length,
    };
    clearBoardChildren();
    updateGlobal(id, {
      hubState: 'empty',
      resultCount: 0, moduleCount: 0,
      scoreThreshold: 0, scoreRangeMin: 0, scoreRangeMax: 100,
      sourceFilter: null, countryFilter: null, jobTaxonomy: null, finalSourceCounts: {}, finalCountryCounts: {}, mergeStats: null,
      reserveJobCount: 0, reserveSignature: null, reserveUnreadable: null, autoFill: null,
      combineSignature: null, combineCardsSignature: null, combineSourceRuns: null, researchRemovedLookups: null, stale: false, staleReason: null,
      dismissedJobKeys,
      clearProvenance,
      manualAiResume: null,
      boardCancellation: null,
      manualAiCleanupReceipts: null,
      queuedModuleRun: null,
    });
    EventLogger.log(`[JobBoard] cleared id=${id}`);
  }, [addToast, id, data, getNode, getNodes, cancelBoardTaskAndRetireManualAi, clearBoardChildren, updateGlobal, epoch, moduleRunQueue, persistBoardCancellationIntent, officialPostingRefreshRunRef, canvasFilePath]);

  const completeManualAiRun = useCallback(async (runId) => {
    if (!runId) return true;
    try {
      await retireActiveCombineManualAiRun(
        runId,
        'completed',
      );
      if (getNode(id)?.data?.manualAiResume?.runId === runId) {
        updateGlobal(id, { manualAiResume: null });
      }
      return true;
    } catch (error) {
      EventLogger.error(`[JobBoard] completed manual-AI handoff cleanup failed id=${id} run=${runId}:`, error);
      setRecoveryError(error?.message || 'Saved manual-AI cleanup did not finish.');
      return false;
    }
  }, [getNode, id, retireActiveCombineManualAiRun, updateGlobal]);

  const handleCancelRun = useCallback(async ({
    expectedBoardRunId = null,
    reason = 'board-run-cancelled',
    suppressToast = false,
  } = {}) => {
    if (expectedBoardRunId && !isBoardCombineManualAiRunId(expectedBoardRunId)) return { status: 'stale', cancelled: false };
    const liveData = getNode(id)?.data || data;
    const committedCombine = committedCombineRef.current;
    const persistedCommittedCleanup = liveData.manualAiResume?.retirementPending === true
      && liveData.manualAiResume?.committedResult === true;
    const committedResultAlreadyVisible = (
      committedCombine?.token && combineRunRef.current === committedCombine.token
    ) || persistedCommittedCleanup;
    const committedCleanupMustSettle = !!liveData.boardCancellation || reason === 'node-deleted';
    if (committedResultAlreadyVisible && !committedCleanupMustSettle) {
      // The new Board is already visible. Only idempotent recovery-ledger
      // retirement remains, so treating a click/event in this render gap as a
      // rollback would report a cancellation that did not (and cannot) occur.
      if (!suppressToast) {
        addToast({
          title: 'Board already updated',
          description: 'Finishing cleanup.',
          type: 'info',
        });
      }
      return { status: 'completed', cancelled: false };
    }
    const liveBoardRunIds = new Set([
      liveData.manualAiResume?.runId,
      liveData.boardCancellation?.boardRunId,
    ].filter(Boolean));
    if (expectedBoardRunId && !liveBoardRunIds.has(expectedBoardRunId)) {
      return { status: 'stale', cancelled: false };
    }
    const hadActiveRun = !!combineRunRef.current
      || isBoardCombineManualAiRunId(liveData.manualAiResume?.runId)
      || (!!liveData.boardCancellation && boardIndependentManualAiMarkerCleanup(liveData)?.boardCancellation !== null);
    if (!hadActiveRun) return { status: 'none', cancelled: false };
    if (cancellationInFlightRef.current) return { status: 'busy', cancelled: false };
    const cancellationToken = Symbol('job-board-cancel');
    cancellationInFlightRef.current = cancellationToken;

    const cancellationIntentPromise = persistBoardCancellationIntent(reason);
    epoch.bump();
    moduleRunQueue.cancelQueuedRunsForNode(id, 'Job Board run cancelled');
    setCombining(false);
    setFinalizingCommittedCombine(false);
    setCompensationProgress(null);
    setCombineResearchProgress(null);
    setRecoveryError(null);
    let cancellationIntent = null;
    try {
      cancellationIntent = await cancellationIntentPromise;
      if (cancellationIntent?.operationId) {
        autoRetriedBoardCancellationRef.current = cancellationIntent.operationId;
      }
      combineRunRef.current = null;
      committedCombineRef.current = null;
      compensationRequestIdRef.current = null;
      await cancelBoardTaskAndRetireManualAi(reason);
    } catch (error) {
      EventLogger.error(`[JobBoard] build cancellation failed id=${id}:`, error);
      setRecoveryError('The Board could not stop what it was building. Try Stop again.');
      addToast({
        title: 'Cancellation not finished',
        description: 'Recovery receipt kept; retry.',
        type: 'error',
      });
      if (cancellationInFlightRef.current === cancellationToken) cancellationInFlightRef.current = null;
      return { status: 'failed', cancelled: false, error: error?.message || String(error) };
    }
    if (cancellationInFlightRef.current === cancellationToken) cancellationInFlightRef.current = null;
    if (!getNode(id)) return { status: 'cancelled', cancelled: true };
    const retiredRunIds = new Set(cancellationIntent?.manualAiRunIds || []);
    updateGlobal(id, (node) => {
      if (
        cancellationIntent?.operationId
        && node?.data?.boardCancellation?.operationId !== cancellationIntent.operationId
      ) return null;
      const markerOwned = !!node?.data?.manualAiResume?.runId
        && retiredRunIds.has(node.data.manualAiResume.runId);
      const remainingCleanupReceipts = normalizeManualAiCleanupReceipts(
        node?.data?.manualAiCleanupReceipts,
      ).filter(receipt => !retiredRunIds.has(receipt.runId));
      return {
        queuedModuleRun: null,
        boardCancellation: null,
        ...(markerOwned ? { manualAiResume: null } : {}),
        manualAiCleanupReceipts: remainingCleanupReceipts.length > 0
          ? remainingCleanupReceipts
          : null,
      };
    });
    if (committedResultAlreadyVisible) {
      EventLogger.log(`[JobBoard] committed-run cleanup completed without rollback id=${id}`);
      if (reason === 'node-deleted') {
        return { status: 'cancelled', cancelled: true };
      }
      if (!suppressToast) {
        addToast({
          title: 'Board cleanup finished',
          description: 'Updated board kept.',
          type: 'info',
        });
      }
      return { status: 'completed', cancelled: false };
    }
    EventLogger.log(`[JobBoard] active run cancelled by user id=${id}`);
    if (!suppressToast) {
      addToast({
        title: 'Stopped',
        description: 'Shown cards kept.',
        type: 'info',
      });
    }
    return { status: 'cancelled', cancelled: true };
  }, [addToast, cancelBoardTaskAndRetireManualAi, data, epoch, getNode, id, moduleRunQueue, persistBoardCancellationIntent, updateGlobal]);

  // Stop this Board's work and keep it for later: when the app quits, and
  // (cause 'user-paused-board') when the person presses Pause & save.
  const pauseBoardForQuit = useCallback(async ({ isQuitPauseCurrent = () => true, cause = 'app-quit' } = {}) => {
    const live = getNode(id)?.data || data;
    const byPerson = cause !== 'app-quit';
    if (!isQuitPauseCurrent()) return { success: false, status: 'stale', error: 'This search run is no longer current.' };
    if (!jobWorkflowNeedsQuitPause({ type: 'jobboard', data: live }) && !combineRunRef.current && !activeCombineManualAiRunRef.current) {
      if (!byPerson) return { success: true, settled: true, idle: true };
      // No build to save, but Pause & save still stops whatever else this Board
      // runs in the app process: a listing intake step, a posting recheck.
      let stopped = null;
      try {
        stopped = await window.electronAPI?.pauseJobRunAndCancel?.({ canvasFilePath, nodeId: id, cause });
      } catch (error) {
        EventLogger.log(`[JobBoard] pause not confirmed id=${id} run=none backend=failed reason=${String(error?.message || error).slice(0, 120)}`);
        return { success: false, error: 'A Job Board could not be stopped. Retry Pause & save.' };
      }
      if (stopped?.settled !== true || stopped?.ok === false) {
        EventLogger.log(`[JobBoard] pause not confirmed id=${id} run=none backend=not-settled reason=${stopped?.reason || 'none'}`);
        return { success: false, error: 'A Job Board did not confirm that its work stopped. Retry Pause & save.' };
      }
      EventLogger.log(`[JobBoard] paused id=${id} run=none (no build was running; its other work was stopped)`);
      return { success: true, settled: true, idle: true };
    }
    const activeCombine = activeCombineManualAiRunRef.current;
    const marker = live.manualAiResume || (activeCombine?.runId ? {
      runId: activeCombine.runId, startedAt: activeCombine.startedAt,
      combineInputSignature: combineInputSignaturesRef.current.get(activeCombine.runId) || null,
      combineSourceRuns: combineSourceRunsRef.current.get(activeCombine.runId) || null,
    } : null);
    let pauseCommitted = false;
    // What this attempt changed, so an unconfirmed pause can take back exactly
    // its own marks (see jobboard/boardPauseRefusal.js).
    const pauseAttempt = ++boardPauseAttemptRef.current;
    let appliedMarks = null;
    updateGlobal(id, node => {
      if (!isQuitPauseCurrent()) return null;
      if (live.manualAiResume?.runId && node?.data?.manualAiResume?.runId !== live.manualAiResume.runId) return null;
      pauseCommitted = true;
      const priorMarker = node.data.manualAiResume;
      appliedMarks = {
        marker: marker ? { runId: priorMarker?.runId || marker.runId, existed: !!priorMarker, priorValue: priorMarker,
          prior: { pausedByUser: priorMarker?.pausedByUser, autoResumeEligible: priorMarker?.autoResumeEligible } } : null,
      };
      return {
        queuedModuleRun: null,
        ...(marker ? { manualAiResume: { ...marker, ...node.data.manualAiResume, autoResumeEligible: false, pausedByUser: true, updatedAt: Date.now() } } : {}),
      };
    });
    epoch.bump();
    moduleRunQueue.cancelQueuedRunsOwnedByNode(id, byPerson ? 'Paused by the person' : 'App paused for quit');
    let acknowledgement = null;
    let backendError = null;
    try {
      acknowledgement = await window.electronAPI?.pauseJobRunAndCancel?.({
        canvasFilePath, nodeId: id, cause,
      });
    } catch (error) {
      backendError = error;
    }
    if (!isQuitPauseCurrent()) return { success: false, error: 'This quit request was released.' };
    if (backendError || acknowledgement?.settled !== true || acknowledgement?.ok === false) {
      // The app process refused or did not confirm. The paused marks
      // written above would now show "paused" for work that was never proven
      // stopped, so take back this attempt's own marks. The epoch bump and the
      // cancelled queued runs cannot be undone.
      // Only a quit drains this card's tasks before the app process answers.
      const outcome = classifyBoardPauseOutcome({ acknowledgement, backendError, drainedBeforeAnswer: !byPerson });
      const mayRestore = outcome.restoreMarks && pauseCommitted && boardPauseAttemptRef.current === pauseAttempt;
      const marksRestored = mayRestore && !!boardPauseRestorePatch(getNode(id)?.data, appliedMarks);
      if (marksRestored) updateGlobal(id, node => boardPauseRestorePatch(node?.data, appliedMarks));
      const message = boardPauseRefusalMessage(outcome, { marksRestored });
      EventLogger.log(`[JobBoard] pause not confirmed id=${id} run=${marker?.runId || 'none'} backend=${outcome.backend} reason=${outcome.reason || 'none'} marks=${marksRestored ? 'restored' : outcome.restoreMarks ? 'left-changed' : 'kept'}`);
      // Held (see pauseRefusalMessageRef) until a newer message replaces it.
      pauseRefusalMessageRef.current = message;
      setRecoveryError(message);
      throw new Error(message);
    }
    combineRunRef.current = null;
    activeCombineManualAiRunRef.current = null;
    compensationRequestIdRef.current = null;
    setCombining(false);
    setCompensationProgress(null);
    setCombineResearchProgress(null);
    setRecoveryError(SAVED_HANDOFF_READY_MESSAGE);
    updateGlobal(id, node => isQuitPauseCurrent() ? savedWorkflowQuitPausePatch(node, acknowledgement) : null);
    await settlePreFenceCanvasBatches();
    const committed = getNode(id)?.data;
    if (!pauseCommitted
      || (committed?.manualAiResume && committed.manualAiResume.pausedByUser !== true)) throw new Error('The Job Board pause was not committed.');
    if (byPerson) EventLogger.log(`[JobBoard] paused id=${id} run=${marker?.runId || 'none'} (build stopped and saved)`);
    return { success: true, settled: true };
  }, [canvasFilePath, data, epoch, getNode, id, moduleRunQueue, updateGlobal]);

  // The app's one Pause & save asks every mounted Board to stop and save.
  const pauseBoardForQuitRef = useRef(pauseBoardForQuit);
  pauseBoardForQuitRef.current = pauseBoardForQuit;
  useEffect(() => registerAppPauseSaver(id, () => pauseBoardForQuitRef.current({ cause: 'user-paused-board' })), [id]);

  useEffect(() => jobSearchCoordinator.registerBoardModule(id, async (options = {}) => {
    const result = await handleCancelRun({
      expectedBoardRunId: options.boardRunId || null,
      reason: options.reason || 'board-run-cancelled',
      suppressToast: options.suppressToast === true,
    });
    return result;
  }, pauseBoardForQuit), [handleCancelRun, id, jobSearchCoordinator, pauseBoardForQuit]);

  useEffect(() => {
    const receipt = data.boardCancellation;
    if (!receipt?.operationId || cancellationInFlightRef.current) return;
    if (autoRetriedBoardCancellationRef.current === receipt.operationId) return;
    autoRetriedBoardCancellationRef.current = receipt.operationId;
    EventLogger.log(`[JobBoard] Retrying durable cancellation id=${id} operation=${receipt.operationId}`);
    void handleCancelRun({
      expectedBoardRunId: receipt.boardRunId || null,
      reason: receipt.reason || 'board-run-cancelled',
      suppressToast: true,
    });
  }, [data.boardCancellation, handleCancelRun, id]);

  // A Board that was saved while it was running searches itself (before the
  // listing stream) still carries that plan. Nothing can continue it from
  // here any more: the Job Search card resumes its own run. Retire the plan
  // once so the Board is not held in a recovery state for ever.
  useEffect(() => {
    if (!data.boardScanResume || data.locked) return;
    EventLogger.log(`[JobBoard] retired a saved Board-run search plan id=${id}: searches now belong to their Job Search cards`);
    updateGlobal(id, { boardScanResume: null });
  }, [data.boardScanResume, data.locked, id, updateGlobal]);

  // ── Listing streams ────────────────────────────────────────────────────────
  // The Board takes listings from the streams of its connected Job Searches,
  // a small batch at a time, for as long as it is on screen. It never starts,
  // pauses or steers a search.
  const intakeHoldReleaseRef = useRef(null);
  const intakeRefreshRef = useRef(null);
  const intakeOverrideActiveRef = useRef(intakeOverrideActive);
  const [intakeNotice, setIntakeNotice] = useState(null);
  const [intakeChecking, setIntakeChecking] = useState(false);
  // Saved listings are left to read: more jobs are on their way even if the search has stopped.
  const [intakeBacklog, setIntakeBacklog] = useState(false);
  // A hidden listing that now lists a location of a shown card is getting its text back from BigQuery: the Board waits for it before it builds on its own.
  const [intakeSiblingTextPending, setIntakeSiblingTextPending] = useState(false);
  // How full the Board's live record is (host: boardLiveCap.js); the full toast and member boxes follow it.
  const [intakeCapacity, setIntakeCapacityState] = useState(null);
  const setIntakeCapacity = useCallback((next) => {
    if (!next || typeof next !== 'object') return;
    const shown = value => (value ? `${value.full}|${value.fullSince}|${value.stopped}|${value.stoppedSince}|${value.stopAtCap}` : '');
    setIntakeCapacityState(previous => (shown(previous) === shown(next) ? previous : next));
  }, []);
  const intakeStreamKey = connectedModuleIds.join('\n');
  const boardCareerSnapshotIdForIntake = boardOwnCareerSnapshotId(data) || null;
  const dismissedKeysRef = useRef(data.dismissedJobKeys);
  dismissedKeysRef.current = data.dismissedJobKeys;
  // The deleted keys the Board starts this app run with are the baseline whose deletion is already permanent.
  useEffect(() => { rememberBoardDeletedKeysAtStart(id, dismissedKeysRef.current); }, [id]);
  // The canvas-level deleted-listing list shared by every Board (survives deleting a Board).
  const sharedDeletedKeysRef = useRef([]);
  const sharedDeletionsLoadRef = useRef(null);
  const loadSharedDeletions = useCallback(() => {
    if (!sharedDeletionsLoadRef.current) {
      sharedDeletionsLoadRef.current = (async () => {
        try {
          const res = await window.electronAPI?.jobBoardDeletions?.({ canvasFilePath, op: 'load' });
          sharedDeletedKeysRef.current = unionKeys(sharedDeletedKeysRef.current, res?.keys);
          // A listing this Board still holds a card for is never treated as deleted.
          rememberSharedDeletedKeysAtStart(id, boardDeletedJobKeys(res?.keys, getNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id)));
        } catch (err) {
          EventLogger.log(`[JobBoard] shared deleted list load failed id=${id}: ${err?.message || err}`);
        }
      })();
    }
    return sharedDeletionsLoadRef.current;
  }, [canvasFilePath, getNodes, id]);
  useEffect(() => { sharedDeletionsLoadRef.current = null; void loadSharedDeletions(); }, [loadSharedDeletions]);
  const allDeletedKeys = useCallback((own) => unionKeys(sharedDeletedKeysRef.current, own), []);
  // Own list changes go to the shared list; first mount only publishes.
  const prevDismissedRef = useRef({ first: true, keys: undefined });
  useEffect(() => {
    const prev = prevDismissedRef.current;
    const plan = planDeletionSync(prev.keys, data.dismissedJobKeys, prev.first);
    prevDismissedRef.current = { first: false, keys: data.dismissedJobKeys };
    if (plan.add.length === 0 && plan.remove.length === 0) return;
    const api = window.electronAPI?.jobBoardDeletions;
    if (!api) return;
    const send = async () => {
      try {
        // Load first, so a late load result cannot bring a removed key back.
        await loadSharedDeletions();
        forgetSharedDeletedKeys(id, plan.remove);
        const removedSet = new Set(plan.remove);
        sharedDeletedKeysRef.current = unionKeys(sharedDeletedKeysRef.current.filter(k => !removedSet.has(k)), plan.add);
        if (plan.add.length > 0) await api({ canvasFilePath, op: 'add', keys: plan.add });
        if (plan.remove.length > 0) await api({ canvasFilePath, op: 'remove', keys: plan.remove });
      } catch (err) {
        EventLogger.log(`[JobBoard] shared deleted list update failed id=${id}: ${err?.message || err}`);
      }
    };
    void send();
  }, [data.dismissedJobKeys, canvasFilePath, id, loadSharedDeletions]);
  // The deleted keys the last finished Combine started with (set by the Combine).
  const deletedThroughCombineRef = useRef([]);
  // The listings the last build held in reserve (its shown grouping could not be read): the host expires them after 14 days. Null until a build in this window.
  const reserveListingKeysRef = useRef(null);
  // A stopped Board with deleted cards whose rows wait for a Combine: it combines on its own (nothing else would start one).
  const [deletionsAwaitCombine, setDeletionsAwaitCombine] = useState(false);
  const deletedNotHeldByCards = useCallback(() => boardDeletedJobKeys(allDeletedKeys(dismissedKeysRef.current), getNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id)), [allDeletedKeys, getNodes, id]);
  // An empty Board brings in any reserve on the next rebuild and frees space if it is full.
  const autoFillUrgentTrimRef = useRef(false);
  // Read from the store so the effect below runs again when a card stops showing without a deletion (a rescore below 70, a posting found closed).
  const showableCardCount = useStore(useCallback(store => countShowableBoardCards(store.nodes, id), [id]));
  useEffect(() => {
    const live = getNode(id)?.data;
    if (!live) return;
    // Cards the Board can show. One kept below 70, or closed, is still a node
    // but shows nothing: counted, it left a Board that looked empty holding
    // its new cards in reserve for good.
    const boardCards = countShowableBoardCards(getNodes(), id);
    // The refill state belongs to an empty Board only: once any card shows,
    // new listings are added to the grouping on screen and the flag is cleared.
    if (live.autoFill && boardCards > 0) {
      autoFillUrgentTrimRef.current = false;
      updateGlobal(id, { autoFill: null });
      return;
    }
    const step = jobBoardAutoFillStep({
      autoFill: live.autoFill || null, visibleCards: boardCards, reserve: Number(live.reserveJobCount) || 0,
      stopped: intakeCapacity?.stopped === true,
      settled: live.hubState === 'done' && !combining && !live.locked && !live.boardCancellation,
    });
    autoFillUrgentTrimRef.current = step.urgentTrim;
    if (!step.changed) return;
    updateGlobal(id, { autoFill: step.autoFill });
    if (!live.autoFill && step.autoFill) EventLogger.log(`[JobBoard] emptied: refilling id=${id} reserve=${Number(live.reserveJobCount) || 0} full=${intakeCapacity?.stopped === true} cardsNotShown=${getNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id).length}`);
    else if (live.autoFill && !step.autoFill) EventLogger.log(`[JobBoard] refill ended: the Board is full again id=${id}`);
  }, [combining, data.autoFill, data.dismissedJobKeys, data.hubState, data.reserveJobCount, data.resultCount, getNode, getNodes, id, intakeCapacity, showableCardCount, updateGlobal]);
  useEffect(() => {
    if (!combining) {
      intakeHoldReleaseRef.current?.();
      intakeHoldReleaseRef.current = null;
    }
  }, [combining]);
  useEffect(() => () => { intakeHoldReleaseRef.current?.(); intakeHoldReleaseRef.current = null; }, []);
  useEffect(() => {
    // Paused: no step starts. A step already running is stopped by the pause itself, and its answer is dropped here.
    if (!canvasFilePath || data.locked || appPaused || !window.electronAPI?.boardIntakeStep) return undefined;
    const streamIds = intakeStreamKey ? intakeStreamKey.split('\n') : [];
    let stopped = false;
    let timer = null;
    let failures = 0;
    let asked = 0;
    let applied = 0;
    // The host sends rows only when the Board's record changed since `known`.
    let known = null;
    const refresh = async () => {
      const order = ++asked;
      const state = await window.electronAPI.boardIntakeState({ canvasFilePath, nodeId: id, includeRows: true, known, overrideActive: intakeOverrideActiveRef.current === true });
      // An answer overtaken by a newer one is dropped.
      if (stopped || !state?.success || order < applied) return;
      applied = order;
      // Coordinator members' match-tab colours, kept on the Board so its cards
      // read them and a restart shows the same tabs before the first answer.
      if (state.matchTabMembers && typeof state.matchTabMembers === 'object') {
        const nextTabs = JSON.stringify(state.matchTabMembers);
        if (JSON.stringify(getNode(id)?.data?.matchTabMembers || {}) !== nextTabs) updateGlobal(id, { matchTabMembers: state.matchTabMembers });
      }
      setIntakeCapacity(state.capacity);
      setIntakeSiblingTextPending(state.siblingTextPending === true);
      if (!state.unchanged) {
        known = state.revision ?? null;
        setJobBoardIntakeState(id, state);
      }
      // A prior Combine may have committed the canvas but crashed before its
      // intake acknowledgment. Retry only when the current card carries the
      // exact listing version still pending in the durable Board store.
      if (Array.isArray(state.pendingDisplayKeys) && window.electronAPI?.recordBoardShownListings) {
        const pending = new Map(state.pendingDisplayKeys.map(row => [row.key, row.mark]));
        const shown = getNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id
          && pending.get(node.data.listingStreamKey) === node.data.listingStreamMark)
          .map(node => ({ key: node.data.listingStreamKey, mark: node.data.listingStreamMark, rows: Array.isArray(node.data.postingVariants) && node.data.postingVariants.length > 0
            ? node.data.postingVariants.map(variant => ({ source: variant.source || node.data.source, company: node.data.company, title: node.data.title, location: variant.location || node.data.location, url: variant.url || node.data.url }))
            : [{ source: node.data.source, company: node.data.company, title: node.data.title, location: node.data.location, url: node.data.url }] }));
        if (shown.length > 0) {
          const deletedKeys = Array.isArray(getNode(id)?.data?.dismissedJobKeys) ? getNode(id).data.dismissedJobKeys : [];
          void window.electronAPI.recordBoardShownListings({ canvasFilePath, nodeId: id, shown, deletedKeys }).catch(() => {});
        }
      }
      // Board preferences read every saved listing; without them only the cards' listings are held.
      if (intakeOverrideActiveRef.current && !jobBoardIntakeHasCandidates(jobBoardIntakeSnapshot(id))) {
        await loadJobBoardIntakeCandidates(id, canvasFilePath).catch(() => false);
      }
    };
    let polling = false;
    const poll = () => {
      if (polling) return;
      polling = true;
      refresh().catch(() => {}).finally(() => { polling = false; });
    };
    intakeRefreshRef.current = poll;
    // Listings held without a score (scoring failed, or no career data then)
    // are judged again: once after each start, then at most every half hour.
    let nextUnscoredAt = 0;
    const retryUnscored = async (summary) => {
      if (!(summary?.unscored > 0) || Date.now() < nextUnscoredAt) return;
      nextUnscoredAt = Date.now() + 30 * 60 * 1000;
      for (let left = summary.unscored; left > 0 && !stopped;) {
        const result = await window.electronAPI.boardIntakeStep({
          canvasFilePath, nodeId: id, streamIds, reevaluate: 'unscored',
          // This session's deletions stay undoable until the app closes.
          deletedKeys: permanentBoardDeletedKeys(id, Array.isArray(dismissedKeysRef.current) ? dismissedKeysRef.current : []),
          careerSnapshotId: boardCareerSnapshotIdForIntake,
        });
        if (stopped) return;
        if (!result?.success) throw new Error(result?.error || 'The Job Board could not score its waiting listings.');
        const read = result.counts?.read || 0;
        if (read === 0) return;
        left -= read;
        await refresh();
      }
    };
    const tick = async () => {
      if (stopped) return;
      let done = true;
      let full = false;
      // A batch of new listings can take minutes to judge: say so, and keep the
      // search's own status current meanwhile.
      const slow = setInterval(() => { if (!stopped) { setIntakeChecking(true); poll(); } }, 8_000);
      try {
        if (streamIds.length > 0) {
          const result = await window.electronAPI.boardIntakeStep({
            canvasFilePath, nodeId: id, streamIds,
            // This session's deletions stay undoable until the app closes.
            deletedKeys: permanentBoardDeletedKeys(id, Array.isArray(dismissedKeysRef.current) ? dismissedKeysRef.current : []),
            careerSnapshotId: boardCareerSnapshotIdForIntake,
            // Deleted through a whole Combine and still deleted (no live card holds them): their rows are
            // dropped, which frees the space they take (an Undo before then still finds its row).
            deletedSettledKeys: (() => {
              const still = new Set(deletedNotHeldByCards());
              return permanentBoardDeletedKeys(id, (Array.isArray(deletedThroughCombineRef.current) ? deletedThroughCombineRef.current : []).filter(key => still.has(key)));
            })(),
            // A listing with a card on this Board, and the preference override's pool while it is on,
            // keep their text on disk; the host trims only hidden rows BigQuery is confirmed to hold.
            trim: {
              protectedKeys: getNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id && typeof node.data?.listingStreamKey === 'string')
                .map(node => node.data.listingStreamKey),
              ...(Array.isArray(reserveListingKeysRef.current) ? { reserveKeys: reserveListingKeysRef.current } : {}),
              overrideActive: intakeOverrideActiveRef.current === true,
              // An emptied, full Board frees its hidden rows' space now, not within the hour.
              ...(autoFillUrgentTrimRef.current ? { urgent: true } : {}),
            },
          });
          if (stopped) return;
          if (!result?.success) throw new Error(result?.error || 'The Job Board could not take new listings.');
          done = result.done === true;
          // Full: nothing was read, and the listings wait in the stream; it is not a backlog being judged.
          full = !!result.full;
          setIntakeCapacity(result.capacity);
          setDeletionsAwaitCombine(jobBoardDeletionsAwaitCombine({
            stopped: full || result.capacity?.stopped === true, deletedKeys: deletedNotHeldByCards(), settledKeys: deletedThroughCombineRef.current,
          }));
          setIntakeBacklog(!done && !full);
          failures = 0;
          setIntakeNotice(null);
          const changed = Object.entries(result.counts || {}).some(([key, value]) => key !== 'unchanged' && key !== 'read' && value > 0);
          if (changed || Object.keys(result.streams || {}).length > 0) await refresh();
          // Listings it already holds are still judged while it is full.
          if ((done || full) && !stopped) await retryUnscored(result.summary);
        }
      } catch (error) {
        if (stopped) return;
        failures += 1;
        done = true;
        setIntakeBacklog(false);
        setIntakeNotice(String(error?.message || error).slice(0, 240));
        EventLogger.log(`[JobBoard] listing intake step failed id=${id} failures=${failures}`);
      } finally {
        clearInterval(slow);
        if (!stopped) setIntakeChecking(false);
      }
      if (!stopped) timer = setTimeout(tick, nextJobBoardIntakeDelayMs({ done, failures, full }));
    };
    refresh().catch(() => {}).finally(() => { if (!stopped) tick(); });
    return () => {
      stopped = true; if (timer) clearTimeout(timer); setIntakeBacklog(false); setIntakeChecking(false); setIntakeSiblingTextPending(false);
      if (intakeRefreshRef.current === poll) intakeRefreshRef.current = null;
    };
  }, [appPaused, boardCareerSnapshotIdForIntake, canvasFilePath, data.locked, deletedNotHeldByCards, getNode, getNodes, id, intakeStreamKey, setIntakeCapacity, updateGlobal]);
  // While the Board reads nothing, its member boxes say their listings wait, not where the search is.
  const intakeStopped = intakeCapacity?.stopped === true;
  const streamStatusModules = useMemo(
    () => (intakeStopped ? executionOrderedModules.map(jobBoardFullModuleStatus) : executionOrderedModules),
    [executionOrderedModules, intakeStopped],
  );
  // The sticky "Board is full" toast: one per episode in which new listings wait, kept dismissed across a restart (boardFullToast.js).
  const savedFullToast = data.boardFullToast;
  // Bumped when a new episode held back by the once-a-day rule may show, so it shows then, as after a restart.
  const [fullToastRecheck, setFullToastRecheck] = useState(0);
  useEffect(() => {
    const key = boardFullToastKey(id);
    const plan = boardFullToastPlan({ capacity: intakeCapacity, saved: savedFullToast, now: Date.now() });
    if (!plan.show) {
      removeToastByDedupeKey?.(key);
      if (!Number.isFinite(plan.recheckAt)) return undefined;
      const timer = setTimeout(() => setFullToastRecheck(value => value + 1), Math.min(2 ** 31 - 1, Math.max(1000, plan.recheckAt - Date.now() + 1000)));
      return () => clearTimeout(timer);
    }
    if (plan.markShown) {
      updateGlobal(id, node => ({ boardFullToast: { ...(node?.data?.boardFullToast || {}), episode: plan.episode, shownAt: Date.now() } }));
    }
    addToast({
      ...boardFullToastContent({ overrideActive: intakeOverrideActive }),
      dedupeKey: key,
      onDismiss: () => updateGlobal(id, node => ({ boardFullToast: { ...(node?.data?.boardFullToast || {}), dismissedAt: Date.now() } })),
    });
    return undefined;
  }, [addToast, fullToastRecheck, id, intakeCapacity, intakeOverrideActive, removeToastByDedupeKey, savedFullToast, updateGlobal]);
  // Board preferences just turned on: read the listings below 70 and those ruled out now, not at the next change.
  useEffect(() => {
    intakeOverrideActiveRef.current = intakeOverrideActive;
    if (intakeOverrideActive) intakeRefreshRef.current?.();
  }, [intakeOverrideActive]);

  const handleCombine = useCallback(async (options = {}) => {
    if (officialPostingRefreshRunRef.current || getOfficialPostingPreparation(canvasFilePath, id)?.owner === 'board-refresh') return { status: 'busy' };
    if (isJobWorkflowDeletionPending(id)) return { status: 'cancelled' };
    // Paused: nothing is built, whoever asks. The person resumes first.
    if (isAppPauseActive()) {
      if (!options?.fromListingStream) addToast({ title: 'Paused', description: 'Resume first.', type: 'info' });
      return { status: 'busy' };
    }
    const liveBoardDataAtAdmission = getNode(id)?.data || {};
    if (
      liveBoardDataAtAdmission.boardCancellation
      || hasPendingManualAiRetirement(liveBoardDataAtAdmission)
      || liveBoardDataAtAdmission.locked
    ) return { status: 'busy' };
    // State alone cannot make this atomic: React applies setState after the
    // handler returns, so two calls in one event turn both see combining=false.
    if (combineRunRef.current) return { status: 'busy' };
    // This render's module list predates the preferences just applied; admission re-reads the live graph.
    const preferencesJustApplied = options?.preferencesJustApplied === true;
    if (!preferencesJustApplied && readyModules.length === 0 && allConnectedModulesDone) {
      // A source may legitimately complete with no matching/new jobs. Replace
      // the hidden previous cascade only after an explicit confirmation. The
      // prompt makes the affected board-owned node count visible and defaults to
      // retaining the stale results.
      if (canReplaceWithEmpty) {
        requestEmptyReplacement();
      } else {
        addToast({
          title: 'Board already current',
          description: 'No jobs; board already reflects that.',
          type: 'info',
        });
      }
      return { status: 'not-ready' };
    }
    if (!preferencesJustApplied && readyModules.length === 0) {
      addToast({ title: 'Nothing to combine', description: 'No finished, scored Job Searches connected.', type: 'error' });
      return { status: 'not-ready' };
    }
    const manualAiRunId = createManualAiRunId(id);
    const combineToken = Symbol('job-board-combine');
    // UUID makes this safe across an unmount/remount of the same board id;
    // the counter keeps the fallback unique within one mounted component.
    const entropy = globalThis.crypto?.randomUUID?.()
      || `${Date.now().toString(36)}-${++compensationRequestSequenceRef.current}-${Math.random().toString(36).slice(2)}`;
    const compensationRequestId = `board-compensation:${id}:${entropy}`;
    const combineStartedAt = Date.now();
    combineRunRef.current = combineToken;
    // Claim cancellation before the potentially long saved-listings read too,
    // so Cancel can retire the run before AI preference checks begin.
    const cancelled = epoch.start();
    // Board preferences judge every saved listing, those below 70 included: read them before the build holds its input.
    if (activeJobBoardPreferenceOverride(getNode(id)?.data) && !jobBoardIntakeHasCandidates(jobBoardIntakeSnapshot(id))) {
      let loaded = false;
      setPreferenceListingsReading(true);
      const readStartedAt = Date.now();
      EventLogger.log(`[JobBoard] preferences saved listings read started id=${id}`);
      try {
        try { loaded = await loadJobBoardIntakeCandidates(id, canvasFilePath); } catch (error) {
          EventLogger.log(`[JobBoard] saved listings for Board preferences could not be read id=${id}: ${String(error?.message || error).slice(0, 200)}`);
        }
      } finally {
        setPreferenceListingsReading(false);
      }
      if (cancelled() || combineRunRef.current !== combineToken) return { status: 'cancelled' };
      {
        const candidates = jobBoardIntakeSnapshot(id).candidates;
        const count = byStream => [...(byStream?.values?.() || [])].reduce((sum, rows) => sum + rows.length, 0);
        EventLogger.log(`[JobBoard] preferences saved listings read id=${id} ms=${Date.now() - readStartedAt} kept=${loaded} scored=${count(candidates?.scoredByStream)} filtered=${count(candidates?.filteredByStream)}`);
      }
      if (!loaded) {
        combineRunRef.current = null;
        addToast({ title: 'Saved listings not read yet', description: 'The Board could not read its saved listings for your Board preferences. Try again in a moment.', type: 'error' });
        return { status: 'not-ready' };
      }
    }
    // Build from the listings held now; what arrives meanwhile waits for the next build.
    intakeHoldReleaseRef.current?.();
    intakeHoldReleaseRef.current = holdJobBoardIntake(id);
    activeCombineManualAiRunRef.current = {
      token: combineToken,
      runId: manualAiRunId,
      startedAt: combineStartedAt,
    };
    compensationRequestIdRef.current = compensationRequestId;
    setCombining(true);
    EventLogger.log(`[JobBoard] combine started id=${id} trigger=${options?.fromDeletions ? 'deleted-cards' : options?.fromListingStream ? 'new-listings' : 'person'}`);
    setCompensationProgress(null);
    setCombineResearchProgress(null);
    const traceStartedAt = Date.now();
    const initialTrace = {
      attempt: ++combineAttemptRef.current,
      startedAt: traceStartedAt,
      phase: 'admission',
      phaseAt: traceStartedAt,
      status: 'running',
    };
    combineTraceRef.current = initialTrace;
    setCombineTrace(initialTrace);
    // A dock "Cancel task" aborts the in-flight request before its DOM event
    // reaches this Board. Every user-cancellation exit therefore starts this
    // Board's own exact cancellation while combineRunRef still owns this run,
    // so the finally block cannot leave a cancelled Board ownerless and let it
    // be offered as a resumable "Saved AI handoff".
    const cancelledOutsideBoard = (stage) => {
      if (!cancelled()) void handleCancelRun();
      // Each stage keeps a literal log line so diagnostics stay greppable.
      const stageLog = {
        taxonomy: `[JobBoard] combine cancelled by user id=${id} stage=taxonomy`,
        compensation: `[JobBoard] combine cancelled by user id=${id} stage=compensation`,
        'location-consolidation': `[JobBoard] combine cancelled by user id=${id} stage=location-consolidation`,
        'official-postings': `[JobBoard] combine cancelled by user id=${id} stage=official-postings`,
        pipeline: `[JobBoard] combine cancelled by user id=${id} stage=pipeline`,
      };
      EventLogger.log(stageLog[stage] || `[JobBoard] combine cancelled by user id=${id} stage=${stage}`);
      return { status: 'cancelled' };
    };
    let lease = null;
    let postingClaim = null;
    try {
      // A build owns one job-domain turn.
      lease = await moduleRunQueue.acquireModuleRun({
        nodeId: id,
        kind: 'job-board-combine',
        lane: 'job-search',
        label: 'Combine Job Board',
        onQueued: ({ position }) => updateGlobal(id, { queuedModuleRun: { label: 'Combine Job Board', position } }),
        onQueueUpdate: ({ position }) => updateGlobal(id, { queuedModuleRun: { label: 'Combine Job Board', position } }),
        onStart: () => {
          updateGlobal(id, { queuedModuleRun: null });
          if (cancelled() || isJobWorkflowDeletionPending(id)) {
            const error = new Error('Job Board combine cancelled');
            error.code = 'JOB_WORKFLOW_DELETION_PENDING';
            throw error;
          }
        },
      });
      if (cancelled() || !getNode(id)) return { status: 'cancelled' };
      // The Board may have been locked while this turn waited in the shared
      // lane. Locked means a frozen snapshot, so do not even start provider
      // work from the click-time unlocked render.
      if (getNode(id)?.data?.locked) return { status: 'not-ready', error: 'Unlock this Job Board first.' };
      const pendingCardLookup = getNodes().some(node => node?.type === 'jobcard' && node.data?.hubId === id
        && getOfficialPostingPreparation(canvasFilePath, node.id));
      if (pendingCardLookup) {
        if (!options?.fromListingStream) addToast({ title: 'Official posting lookup running', description: 'Finish or cancel the card lookup before combining this board.', type: 'info' });
        return { status: 'busy' };
      }
      postingClaim = beginOfficialPostingPreparation({ canvasFilePath, nodeId: id, purpose: 'lookup', owner: 'board-build' });
      if (!postingClaim) return { status: 'busy' };
      // Take the input snapshot only after the shared lane starts. A search
      // ahead of this board can complete while it is queued; using the click-
      // time closure would waste a manual run and could misstate provenance.
      const inputsAtCombine = liveCombineInputs(id, getNodes(), getEdges());
      const completedAtCombine = inputsAtCombine.completed;
      const readyAtCombine = inputsAtCombine.ready;
      // Listings kept below 70 are recorded as seen by the Combine that would
      // have shown them as cards, as those cards were; one the user deleted is left out.
      // Listings held in reserve are not seen yet: they are neither shown nor hidden.
      const recordBoardListingsSeen = async (shown, modules, reserveKeys = new Set()) => {
        const shownKeys = new Set(shown.map(entry => entry.key));
        const hiddenKeys = [...new Set(modules.flatMap(module => module.hiddenKeys || []))].filter(key => !shownKeys.has(key) && !reserveKeys.has(key));
        if (shown.length === 0 && hiddenKeys.length === 0) return;
        try {
          const deletedKeys = Array.isArray(getNode(id)?.data?.dismissedJobKeys) ? getNode(id).data.dismissedJobKeys : [];
          const recorded = await window.electronAPI?.recordBoardShownListings?.({ canvasFilePath, nodeId: id, shown, hiddenKeys, deletedKeys });
          EventLogger.log(`[JobBoard] shown listings recorded as seen id=${id} sent=${shown.length} hidden=${hiddenKeys.length} alreadyRecorded=${recorded?.hiddenAlready ?? '?'} stamped=${recorded?.acknowledged ?? '?'} written=${recorded?.written ?? '?'} refused=${recorded?.refused ?? '?'}`);
        } catch (error) {
          EventLogger.error('[JobBoard] Shown listings could not be recorded as seen:', error);
        }
      };
      const salarySources = new Set(getConnectedJobSearchIds(id, getNodes(), getEdges()));
      const salaryCareerAtCombine = resolveSalaryCareerSnapshotId({
        boardData: getNode(id)?.data,
        searchModules: getNodes().filter(node => isJobSearchModuleNode(node) && salarySources.has(node.id)),
      });
      if (salaryCareerAtCombine.blocked) {
        return { status: 'not-ready', error: 'Finish or discard the career-data import first.' };
      }
      if (inputsAtCombine.all.some(module => isJobWorkflowDeletionPending(module.id))) {
        return { status: 'cancelled' };
      }
      const sigAtCombine = boardInputSignature(completedAtCombine, inputsAtCombine.all);
      // The same without the listings kept below 70, so a later change in those alone is told from a change in cards.
      const cardsSigAtCombine = boardInputSignature(completedAtCombine, inputsAtCombine.all, { cards: true });
      if (readyAtCombine.length === 0) {
        addToast({ title: 'No current jobs to combine', description: 'Job Search results changed while queued.', type: 'info' });
        return { status: 'superseded' };
      }
      const exactSourceRunsAtCombine = completedAtCombine.map(combineSourceRunEntry);
      const sourceRunsAtCombine = boundedCombinedSourceRuns(completedAtCombine);
      if (activeCombineManualAiRunRef.current?.token === combineToken) {
        activeCombineManualAiRunRef.current = {
          ...activeCombineManualAiRunRef.current,
          combineInputSignature: sigAtCombine,
          combineSourceRuns: exactSourceRunsAtCombine,
        };
      }
      combineInputSignaturesRef.current.set(manualAiRunId, sigAtCombine);
      combineSourceRunsRef.current.set(manualAiRunId, exactSourceRunsAtCombine);
      while (combineInputSignaturesRef.current.size > 32) {
        const oldestRunId = combineInputSignaturesRef.current.keys().next().value;
        combineInputSignaturesRef.current.delete(oldestRunId);
        combineSourceRunsRef.current.delete(oldestRunId);
      }
      // Gather each positive-result module's scored jobs, tagging each with its ORIGIN
      // module id so a merged card's "Generate Résumé" reads career data from
      // the right search module (a string per card, not a deep résumé copy —
      // the old per-job resumeProfile clone persisted N identical profile
      // objects into the canvas file and was read by nothing).
      let jobArrays = readyAtCombine.map((m) =>
        m.scoredJobs
          .map((j) => ({ ...j, originHubId: j.originHubId || m.id }))
      );
      const preferenceOverrideAtCombine = activeJobBoardPreferenceOverride(getNode(id)?.data);
      let preferenceOverrideCounts = null;
      if (preferenceOverrideAtCombine) {
        recordCombineStage('board-preferences');
        const applied = await runBoardPreferenceOverrideStage(readyAtCombine, {
          override: preferenceOverrideAtCombine, nodeId: id, manualAiRunId,
          cancelled: () => cancelled() || !getNode(id) || !!getNode(id)?.data?.locked,
          onProgress: progress => { if (!cancelled()) setCombineResearchProgress(progress); },
          persist: record => updateGlobal(id, { jobBoardPreferenceOverride: record }),
          interpret: args => window.electronAPI.interpretJobPreferences(args),
          reapply: args => window.electronAPI.reapplyJobPreferences(args),
          evaluate: args => window.electronAPI.evaluateJobPreferences(args),
          score: args => window.electronAPI.scoreBoardPreferenceJobs(args),
          log: message => EventLogger.log(message),
        });
        if (applied.cancelled) return { status: 'cancelled' };
        jobArrays = applied.jobArrays;
        preferenceOverrideCounts = applied.counts;
      }
      // The Board's rows no longer come only from the Search's own result.
      // A build on the searches' own rules is the Board's own again: the copy kept for clearing preferences no longer applies.
      const markBoardPreferencesCombined = () => {
        if (preferenceOverrideAtCombine) updateGlobal(id, node => ({ jobBoardPreferenceOverride: { ...activeJobBoardPreferenceOverride(node?.data), combinedAt: Date.now() } }));
        else forgetBoardPreferenceBaseline(canvasFilePath, id);
      };
      // A card that gained extra locations: its untagged rows are the country it
      // searched before, so they key like their new tagged twins and merge.
      const legacyByOrigin = {};
      for (const m of readyAtCombine) {
        // A card that ever had several locations tags every run, so any
        // untagged row predates the conversion: stamp it whatever the card's
        // current locations are.
        if (m.legacySearchCountry) {
          legacyByOrigin[m.id] = m.legacySearchCountry;
        }
      }
      if (Object.keys(legacyByOrigin).length > 0) {
        jobArrays = jobArrays.map(rows => applyLegacySearchCountry(rows, legacyByOrigin));
      }
      const mergeStats = {};
      let union = unionScoredJobs(jobArrays, mergeStats);
      if (preferenceOverrideCounts) {
        mergeStats.overrideChecked = preferenceOverrideCounts.checked;
        mergeStats.overrideRemoved = preferenceOverrideCounts.removed;
        mergeStats.overrideCheckedRows = preferenceOverrideCounts.checkedRows;
        mergeStats.overrideRemovedRows = preferenceOverrideCounts.removedRows;
      }
      // Location consolidation runs BEFORE taxonomy so a four-location
      // posting becomes one "Multiple locations" row. Exact descriptions are
      // deterministic; non-identical ≥75%-similar descriptions receive an AI
      // same-requisition confirmation before they may merge. Existing board
      // cards are snapshotted as protected anchors: their ids/state are reused
      // and application-linked cards are never dropped.
      const existingBoardCards = (getNodes() || []).filter(
        n => n?.type === 'jobcard' && n?.data?.hubId === id,
      );
      // A card brought back (Undo) after the host dropped its deleted listing's row keeps its own
      // canvas data, as a protected card does: nothing rebuilds the row or scores it again.
      const droppedRowKeys = jobBoardIntakeDeletedRowKeys(id);
      // Cards of a deleted module are kept the same way: own data, never rebuilt or scored again.
      const protectedBoardCards = mergeKeptCards(existingBoardCards.filter(card => isProtectedJobCard(card)
        || (typeof card?.data?.listingStreamKey === 'string' && droppedRowKeys.has(card.data.listingStreamKey))),
      existingBoardCards.filter(card => isDeletedOriginCard(card)));
      const candidateCountBeforeDismissal = union.length;
      // A card the user deleted from this Board stays deleted: its listing
      // keys are saved on the Board and matching rows are left out here. A
      // listing that still has a card on the Board is never left out.
      await loadSharedDeletions();
      // Own deleted keys plus the shared list, each through the live-card filter.
      const dismissedJobKeysAtCombine = unionKeys(
        boardDeletedJobKeys(getNode(id)?.data?.dismissedJobKeys, existingBoardCards),
        boardDeletedJobKeys(sharedDeletedKeysRef.current, existingBoardCards),
      );
      const deletedSplit = splitBoardDeletedJobs(union, dismissedJobKeysAtCombine);
      union = deletedSplit.kept;
      mergeStats.deletedRemoved = deletedSplit.removed.length;
      // These rows were shown on this Board before the user deleted them, so
      // their Searches still count as shown here.
      let deletedOriginIdsAtCombine = [...new Set(deletedSplit.removed.map(job => job?.originHubId).filter(Boolean))];
      if (deletedSplit.removed.length > 0) {
        EventLogger.log(`[JobBoard] combine left out ${deletedSplit.removed.length} job(s) the user deleted from this Board id=${id} savedKeys=${dismissedJobKeysAtCombine.length}`);
      }
      let locationStats = {
        candidateGroups: 0, postingsCollapsed: 0, protectedRetained: 0,
        representedPostings: 0, alreadyConsolidated: 0,
      };
      if (union.length > 0 || protectedBoardCards.length > 0) {
        recordCombineStage('location-consolidation');
        const attached = attachProtectedCards(union, protectedBoardCards);
        const confirmation = await window.electronAPI.confirmJobLocationConsolidations({
          jobs: attached.jobs,
          nodeId: id,
          manualAiRunId,
        });
        if (cancelled() || !getNode(id)) {
          EventLogger.log(`[JobBoard] combine cancelled during location confirmation id=${id}`);
          return { status: 'cancelled' };
        }
        // A cancelled confirmation used to be rethrown as a generic error and
        // shown as "Combine failed".
        if (isJobBoardUserCancellation(confirmation)) return cancelledOutsideBoard('location-consolidation');
        if (!confirmation?.success) {
          throw new Error(confirmation?.error || 'Job-location consolidation confirmation failed.');
        }
        const consolidated = consolidateJobLocations(attached.jobs, {
          protectedIds: new Set(protectedBoardCards.map(card => card.id)),
          confirmedSimilarPairIds: new Set(confirmation.confirmedPairIds || []),
        });
        // Protected cards with no union counterpart must still render: append
        // them so an application-linked card is never lost to a Combine.
        union = consolidated.jobs.concat(attached.unmatchedProtected);
        locationStats = consolidated.stats;
        if (locationStats.candidateGroups > 0) {
          EventLogger.log(
            `[JobBoard] location consolidation id=${id} groups=${locationStats.candidateGroups} `
            + `postingsCollapsed=${locationStats.postingsCollapsed} protected=${locationStats.protectedRetained} `
            + `similarPairsConfirmed=${confirmation.confirmedPairIds?.length || 0}/${confirmation.candidateCount || 0}`,
          );
        }
      }
      // Bind lookups to the final card shape: location consolidation can change
      // the semantic source. Keep exact current card receipts, then retry legacy
      // and incomplete rows without changing the source-run artifacts.
      union = carryBoardOfficialPostingResults(union, existingBoardCards);
      recordCombineStage('official-postings');
      const savedRemovals = getNode(id)?.data?.researchRemovedLookups;
      // Kept to tell which shown cards Board research removed (a reference, not a copy).
      const rowsBeforeResearch = union;
      const boardResearch = await runBoardResearchStage(union, {
        nodeId: id, manualAiRunId, existingCards: existingBoardCards,
        // A new Search run can change why a row left, so only the same runs reuse its lookup.
        removedLookups: JSON.stringify(savedRemovals?.sourceRuns) === JSON.stringify(sourceRunsAtCombine) ? savedRemovals.entries : null,
        protectedIds: new Set(protectedBoardCards.map(card => card.id)),
        cancelled: () => cancelled() || !getNode(id) || !!getNode(id)?.data?.locked,
        // Every eligible row crosses the host proof check. Only the host can reuse
        // an exact current cache receipt; renderer freshness is display-only.
        refresh: args => window.electronAPI.refreshOfficialPostings({ ...args, force: false }),
        settle: args => window.electronAPI.settleBoardResearch(args),
        onProgress: progress => { if (!cancelled()) setCombineResearchProgress(progress); },
      });
      if (boardResearch.cancelled) return cancelledOutsideBoard('official-postings');
      union = boardResearch.jobs;
      // Rows only get their employer posting from the research stage, so a row that
      // shares a deleted card's employer posting can be left out only now.
      const officialDeletedSplit = splitBoardDeletedJobs(union, dismissedJobKeysAtCombine);
      if (officialDeletedSplit.removed.length > 0) {
        union = officialDeletedSplit.kept;
        mergeStats.deletedRemoved = (mergeStats.deletedRemoved || 0) + officialDeletedSplit.removed.length;
        deletedOriginIdsAtCombine = [...new Set([
          ...deletedOriginIdsAtCombine,
          ...officialDeletedSplit.removed.map(job => job?.originHubId).filter(Boolean),
        ])];
        EventLogger.log(`[JobBoard] combine left out ${officialDeletedSplit.removed.length} job(s) sharing a deleted card's employer posting id=${id}`);
      }
      const researchRemovedLookups = boardResearch.removedLookups?.length
        ? { sourceRuns: sourceRunsAtCombine, entries: boardResearch.removedLookups } : null;
      if (boardResearch.reusedRemovals) EventLogger.log(`[JobBoard] combine reused ${boardResearch.reusedRemovals} official lookup(s) from rows the previous Combine removed id=${id}`);
      if (boardResearch.pausedRetries) EventLogger.log(`[JobBoard] combine skipped ${boardResearch.pausedRetries} exhausted official lookup(s) id=${id}`);
      if (cancelled() || !getNode(id)) return { status: 'cancelled' };
      const perModule = boardCombinePerModule(completedAtCombine, readyAtCombine, jobArrays);
      EventLogger.log(`[JobBoard] combine merged id=${id} signature=${sigAtCombine} mergedUnique=${mergeStats.unique} locationCollapsed=${locationStats.postingsCollapsed} afterResearch=${union.length}`);
      EventLogger.log(
        `[JobBoard] Combined ${completedAtCombine.length} completed module(s): ` +
        `${describeBoardMergeInputs({ ...mergeStats, perModule })} → ` +
        `${mergeStats.unique} unique (${mergeStats.duplicatesRemoved} dup removed, ` +
        // Without this term the printed equation silently stops balancing:
        // incoming − duplicates ≠ unique whenever preference-filtered rows were
        // skipped, and the missing count appeared in no other line.
        `${mergeStats.preferenceFilteredSkipped || 0} preference-filtered skipped, ` +
        `${mergeStats.collisionUpgrades} score-upgrade(s), ` +
        `${mergeStats.collisionAssessmentUpgrades} assessment-upgrade(s))`
      );
      // Earlier rows a Board re-scan kept on its Searches (they are in the
      // union but not in the latest run's own count).
      const carriedJobsAtCombine = () => completedAtCombine.reduce((sum, module) => {
        const sourceData = getNode(module.id)?.data;
        return sum + (sourceData?.jobRunId === module.runId && Number.isSafeInteger(sourceData?.carriedJobCount)
          ? Math.max(0, sourceData.carriedJobCount)
          : 0);
      }, 0);
      if (union.length === 0) {
        if (candidateCountBeforeDismissal > 0 || preferenceOverrideAtCombine) {
          // The user deleted every saved candidate from this Board, or the
          // Board's own preferences removed them. Commit an empty, current Board instead of treating
          // either as missing data.
          if (getNode(id)?.data?.locked) {
            autoResumedManualAiRunRef.current = null;
            await completeManualAiRun(manualAiRunId);
            return { status: 'not-ready', error: 'Unlock this Job Board first.' };
          }
          // The re-check can take minutes; a card that gained an application meanwhile stays.
          const liveApplicationCardIds = getNodes().filter(node => node?.data?.hubId === id && (isProtectedJobCard(node) || isDeletedOriginCard(node))).map(node => node.id);
          document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
          clearBoardChildren({ preserveNodeIds: liveApplicationCardIds });
          updateGlobal(id, {
            hubState: 'done', resultCount: liveApplicationCardIds.length, moduleCount: completedAtCombine.length,
            scoreRangeMin: 0, scoreRangeMax: 100, scoreThreshold: 0,
            sourceFilter: null, countryFilter: null, finalSourceCounts: {}, finalCountryCounts: {}, jobTaxonomy: null,
            // The same receipt a Combine with cards keeps, so a report can tell
            // every candidate was left out as deleted (after a Clear, say).
            mergeStats: {
              ...mergeStats,
              resultCount: 0,
              modules: completedAtCombine.length,
              perModule,
              locationVariantGroups: 0,
              locationVariantPostingsCollapsed: 0,
              locationVariantProtectedRetained: 0,
              researchRemoved: 0,
              carriedJobs: carriedJobsAtCombine(),
            },
            combineSignature: sigAtCombine,
            combineCardsSignature: cardsSigAtCombine,
            combineSourceRuns: sourceRunsAtCombine,
            researchRemovedLookups,
            stale: false, staleReason: null,
            manualAiResume: null,
          });
          markBoardPreferencesCombined();
          if (canvasFilePath) await recordBoardListingsSeen([], completedAtCombine);
          autoResumedManualAiRunRef.current = null;
          // Keys deleted through a whole Combine: the host may now drop their rows (an Undo before then still finds its row).
          deletedThroughCombineRef.current = dismissedJobKeysAtCombine;
          await completeManualAiRun(manualAiRunId);
          return { status: 'completed' };
        }
        // Legacy/corrupt sources can claim scored rows whose preference status
        // removes every row from the merge. Any pending manual response describes
        // a now-empty input and must not survive as an ownerless recovery marker.
        autoResumedManualAiRunRef.current = null;
        await completeManualAiRun(manualAiRunId);
        addToast({ title: 'No jobs to combine', description: 'The connected modules have no mergeable scored jobs.', type: 'error' });
        return { status: 'superseded' };
      }

      // Re-bucket over the union. Ship only the projection the taxonomy needs
      // (the handler strips to exactly these fields anyway) — the full union
      // carries snippets/reasoning and used to serialize hundreds of KB over
      // IPC for nothing. Index alignment with `union` is what matters.
      let bucketTree;
      let reserveRows = [];
      try {
        recordCombineStage('taxonomy');
        // An automatic rebuild never regroups a card that is on screen. Listings
        // with no card yet are added to the shown grouping: a role group in view,
        // or a new one when none fits. Only a Combine the person presses, or a
        // Board with no card in view, plans the grouping again.
        const liveCardsForTaxonomy = getNodes().filter(node => node?.type === 'jobcard' && node?.data?.hubId === id);
        let keptTaxonomy = null;
        let insertInto = null;
        // Only cards the Board can show count: with none in view there is no shown order to keep.
        const grouping = automaticRebuildGrouping({ fromListingStream: !!options?.fromListingStream, liveCardCount: liveCardsForTaxonomy.filter(node => isBoardCardShowable(node.data)).length });
        if (grouping.keepShown) {
          const rows = reuseLiveBoardCards(union, liveCardsForTaxonomy);
          const shownNow = { rows, liveNodes: getNodes(), hubId: id, savedTaxonomy: getNode(id)?.data?.jobTaxonomy };
          keptTaxonomy = keepShownTaxonomy(shownNow);
          if (!keptTaxonomy) insertInto = shownGroupingForInsert({ ...shownNow, isShowable: isBoardCardShowable });
          if (keptTaxonomy || insertInto) {
            union = rows;
          } else {
            // The shown grouping cannot be read, so nothing can be added to it
            // safely: the display stays as it is and the new listings wait
            // until the person presses Re-combine (a full Combine).
            const split = splitBoardReserve(rows);
            reserveRows = split.reserveRows;
            if (reserveRows.length > 0) {
              EventLogger.log(`[JobBoard] combine held ${reserveRows.length} new card(s) in reserve id=${id} reason=shown-grouping-unreadable`);
              reserveListingKeysRef.current = reserveRows.map(job => job?.listingStreamKey).filter(key => typeof key === 'string' && key);
              updateGlobal(id, {
                reserveJobCount: reserveRows.length,
                reserveSignature: sigAtCombine,
                // Held for the person: another automatic rebuild would hold them again.
                reserveUnreadable: true,
                combineSignature: sigAtCombine,
                combineCardsSignature: cardsSigAtCombine,
                combineSourceRuns: sourceRunsAtCombine,
                stale: false, staleReason: null,
              });
              recordCombineStage('cleanup', 'completed');
              await completeManualAiRun(manualAiRunId);
              return { status: 'completed' };
            }
          }
        }
        if (keptTaxonomy) {
          bucketTree = keptTaxonomy;
          EventLogger.log(`[JobBoard] combine kept the shown grouping id=${id} cards=${union.length} reason=no-new-cards`);
        } else {
          const compactJobs = union.map((j) => ({
            careerDirection: j.careerDirection || '',
            matchScore: normalizeJobMatchScore(j.matchScore),
            salary: j.salary || '',
            title: j.title || '',
            source: j.source || '',
          }));
          const res = await window.electronAPI.bucketJobs({
            jobs: compactJobs, nodeId: id, manualAiRunId,
            ...(insertInto ? { insert: { keptRoles: insertInto.keptRoles, roleNames: insertInto.roleNames, salaryRanges: insertInto.salaryRanges } } : {}),
          });
          if (cancelled() || !getNode(id)) {
            EventLogger.log(`[JobBoard] combine cancelled before spawn id=${id}`);
            return { status: 'cancelled' };
          }
          if (!res?.success) {
            if (isJobBoardUserCancellation(res)) return cancelledOutsideBoard('taxonomy');
            const error = new Error(res?.error || 'Job Board taxonomy generation failed.');
            error.code = res?.errorCode;
            throw error;
          }
          if (insertInto) {
            // Shown cards stay in their groups whatever came back; an answer that would move one is refused.
            bucketTree = insertedTaxonomy(insertInto, res.roles);
            if (!bucketTree) throw new Error('Adding new cards to the Job Board would have moved a card that is on screen, so nothing was changed.');
            const added = insertInto.keptRoles.filter(role => role === null).length;
            EventLogger.log(`[JobBoard] combine added new cards to the shown grouping id=${id} added=${added} kept=${union.length - added} shownRoleGroups=${insertInto.roleNames.length} roleGroupsAfter=${bucketTree.roles.length}`);
          } else {
            bucketTree = {
              likelihoodBands: res.likelihoodBands,
              salaryRanges: res.salaryRanges,
              roles: res.roles,
            };
          }
        }
        const taxonomyCheck = validateJobBoardTaxonomy(bucketTree, union.length);
        if (!taxonomyCheck.valid) throw new Error(`Job Board taxonomy was invalid: ${taxonomyCheck.reason}`);
      } catch (err) {
        if (cancelled() || !getNode(id)) return { status: 'cancelled' };
        if (isJobBoardUserCancellation(err)) return cancelledOutsideBoard('taxonomy');
        // Do not replace the existing board when its required taxonomy could
        // not be generated. Clearing only happens after this whole try block.
        EventLogger.error('[JobBoard] Bucketing failed; preserving prior board:', err);
        throw err;
      }

      if (cancelled() || !getNode(id)) return { status: 'cancelled' };

      // Compensation has to run while `union` still carries the scorer-only
      // context (especially compensationContext). Job cards intentionally do
      // not persist that internal prompt material, so researching after spawn
      // would fragment or skip the cohort work. The main-process cache makes a
      // repeat Combine reuse unchanged cohorts when the provider supports it.
      try {
        recordCombineStage('compensation', 'running', { compensationInput: union.length });
        // Transient routing input on the full union; the card builder's
        // explicit whitelist omits it after research is complete.
        const searchCountryByOrigin = Object.fromEntries(readyAtCombine.map((module) => [module.id, module.searchCountryCode]));
        union = attachCompensationSearchCountry(union, searchCountryByOrigin);
        const compensationResult = await window.electronAPI?.researchJobCompensation?.({
          jobs: union,
          nodeId: id,
          requestId: compensationRequestId,
          manualAiRunId,
          salaryCareerSnapshotId: salaryCareerAtCombine.careerSnapshotId,
        });
        if (cancelled() || !getNode(id)) {
          EventLogger.log(`[JobBoard] combine cancelled during compensation research id=${id}`);
          return { status: 'cancelled' };
        }
        if (!compensationResult?.success || !Array.isArray(compensationResult.jobs)) {
          if (isJobBoardUserCancellation(compensationResult)) return cancelledOutsideBoard('compensation');
          const error = new Error(compensationResult?.error || 'Job Board compensation research failed.');
          error.code = compensationResult?.errorCode;
          throw error;
        }
        union = compensationResult.jobs;
        recordCombineStage('card-build', 'running', { compensationInput: union.length });
      } catch (err) {
        if (cancelled() || !getNode(id)) return { status: 'cancelled' };
        if (isJobBoardUserCancellation(err)) return cancelledOutsideBoard('compensation');
        // Like failed taxonomy, a failed research invocation must leave the
        // previously displayed board intact rather than replacing it with a
        // partial set of cards.
        EventLogger.error('[JobBoard] Compensation research failed; preserving prior board:', err);
        throw err;
      }

      // Prepare, but do not consume, the durable seen-history capability
      // before this Board's visible cascade is committed. The host binds it to
      // the exact source receipts/current artifacts; a later source change or
      // cancellation makes the pending token unusable rather than recording
      // listings that were never displayed.
      const historyRows = union.filter(j => !isUnscoredPlaceholderCard(j) && !isLegacyUnscoredPlaceholder(j)).flatMap((j) => {
        if (Array.isArray(j.postingVariants) && j.postingVariants.length > 0) {
          return j.postingVariants.map((variant) => ({
            source: variant.source || j.source,
            company: j.company,
            title: j.title,
            location: variant.location || j.location,
            url: variant.url || j.url,
          }));
        }
        return [{ source: j.source, company: j.company, title: j.title, location: j.location, url: j.url }];
      });
      let historyToken = null;
      // A card whose saved scores were kept under nearly unchanged career data
      // has no receipt until its next search (Clear Career Data retired it).
      // Its jobs were recorded as seen when they were first shown, so it sits
      // out of this write instead of cancelling the write for every other
      // Search on the Board.
      const keptScoreSourceIds = new Set(completedAtCombine
        .filter(module => !module.operationAuthority && currentSavedJobsRescoreSkip(getNode(module.id)?.data))
        .map(module => module.id));
      const historySources = completedAtCombine.filter(module => !keptScoreSourceIds.has(module.id));
      const historyAuthorityAvailable = boardHistoryAuthorityAvailable(historySources);
      if (union.length > 0 && canvasFilePath && historyAuthorityAvailable) {
        recordCombineStage('history-preflight');
        const prepared = await window.electronAPI?.prepareBoardJobsHistory?.({
          canvasFilePath,
          jobs: historyRows,
          sources: historySources.map((module) => ({
            hubId: module.id,
            runId: module.runId,
            careerSnapshotId: module.careerSnapshotId,
            operationAuthority: module.operationAuthority,
          })),
        });
        if (cancelled() || !getNode(id)) return { status: 'cancelled' };
        if (prepared?.success !== true || !prepared.historyToken) {
          EventLogger.log(`[JobBoard] history preflight rejected id=${id} outcome=${prepared?.operationSuperseded ? 'superseded' : 'unavailable'} reason=${/^[a-z-]+$/.test(prepared?.reason || '') ? prepared.reason : 'unknown'}`);
          if (prepared?.operationSuperseded === true) {
            autoResumedManualAiRunRef.current = null;
            await completeManualAiRun(manualAiRunId);
            return { status: 'superseded', error: prepared?.error || 'Board inputs changed before display commit.' };
          }
          throw new Error(prepared?.error || 'Board history preflight did not finish.');
        }
        historyToken = prepared.historyToken;
      } else if (union.length > 0 && canvasFilePath) {
        EventLogger.log(`[JobBoard] history preflight skipped id=${id} reason=${historySources.length > 0 ? (historySources.every(module => isJobBoardStreamRunId(module.runId)) ? 'stream-listings-recorded-when-shown' : 'legacy-source-authority-unavailable') : 'kept-scores-sources-only'} sources=${completedAtCombine.length}`);
      }

      // A source can finish, reset, or be reconnected during any provider or
      // history-preflight await. Keep this fence after the final await before
      // building/replacing the visible cascade. Never replace cards,
      // write provenance, or append seen-history for that obsolete union.
      if (getNode(id)?.data?.locked) {
        autoResumedManualAiRunRef.current = null;
        await completeManualAiRun(manualAiRunId);
        EventLogger.log(`[JobBoard] combine stopped before commit because Board was locked id=${id}`);
        return { status: 'not-ready', error: 'Unlock this Job Board first.' };
      }
      const liveStateBeforeCommit = liveCombineInputs(id, getNodes(), getEdges());
      const liveInputsBeforeCommit = liveStateBeforeCommit.completed;
      const boardDeletionPending = isJobWorkflowDeletionPending(id);
      if (
        boardDeletionPending
        || liveStateBeforeCommit.all.some(module => isJobWorkflowDeletionPending(module.id))
      ) {
        autoResumedManualAiRunRef.current = null;
        await completeManualAiRun(manualAiRunId);
        EventLogger.log(
          `[JobBoard] combine stopped before commit because ${boardDeletionPending ? 'the Board' : 'a Search'} is being deleted id=${id}`,
        );
        return { status: 'cancelled' };
      }
      const salarySourcesAtCommit = new Set(getConnectedJobSearchIds(id, getNodes(), getEdges()));
      const salaryCareerAtCommit = resolveSalaryCareerSnapshotId({
        boardData: getNode(id)?.data,
        searchModules: getNodes().filter(node => isJobSearchModuleNode(node) && salarySourcesAtCommit.has(node.id)),
      });
      const signatureMatches = (
        !salaryCareerAtCommit.blocked && salaryCareerAtCommit.careerSnapshotId === salaryCareerAtCombine.careerSnapshotId &&
        boardInputSignature(
          liveInputsBeforeCommit,
          liveStateBeforeCommit.all,
        ) === sigAtCombine
      );
      const exactSourceRunsMatch = combineInputsMatchExpected(liveInputsBeforeCommit, exactSourceRunsAtCombine);
      const mismatchReason = combineCommitMismatchReason({
        signatureMatches,
        exactSourceRunsMatch,
      });
      if (mismatchReason !== null) {
        const reason = 'Connected Job Search results changed while Combine was running';
        const preserveCompletedSnapshot = keepCompletedSnapshotDuringActiveSearch({
          boardData: getNode(id)?.data || {},
          completedModules: liveInputsBeforeCommit,
          connectedModules: liveStateBeforeCommit.all,
        });
        if (!preserveCompletedSnapshot) {
          hideBoardChildren();
          updateGlobal(id, { stale: true, staleReason: reason });
        }
        // A manual taxonomy/compensation handoff belongs to the immutable input
        // signature captured above. Once that signature changes, this response
        // can never be resumed safely. Retire its exact marker now so it cannot
        // strand the Board in "Recovering" or revive the obsolete union later.
        autoResumedManualAiRunRef.current = null;
        await completeManualAiRun(manualAiRunId);
        // Name the receipt SHAPE that failed per input (fixed codes, no ids) so
        // a report can tell real input drift from a receipt-normalization bug.
        const liveById = new Map(liveInputsBeforeCommit.map(module => [module.id, module]));
        const receiptDetail = exactSourceRunsAtCombine
          .map((expected, index) => `#${index + 1}=${describeReceiptMismatch(liveById.get(expected.sourceId), expected) || 'match'}`)
          .join(',');
        EventLogger.log(`[JobBoard] combine superseded before commit id=${id} signature=${sigAtCombine} reason=${mismatchReason} receipts=${receiptDetail}`);
        addToast({ title: 'Combine discarded', description: 'Job Search results changed during Combine; build dropped.', type: 'info' });
        return { status: 'superseded' };
      }

      // An application can be queued on an existing card while the Board is
      // awaiting taxonomy/history. Its newly protected identity was not part
      // of the consolidation plan; rebuilding that plan would invalidate the
      // already validated taxonomy indices. Retry rather than delete its card.
      // A Generate still checking its posting has no pointer on the card yet.
      const liveProtectedBoardCards = getNodes().filter(
        node => node?.data?.hubId === id && node.type === 'jobcard' && (isProtectedJobCard(node)
          || protectedBoardCards.some(card => card.id === node.id)
          // Its Search may have been deleted while this Combine ran.
          || (typeof isDeletedOriginCard === 'function' && isDeletedOriginCard(node))
          || getRunningApplicationDocument(node.id)),
      );
      // A card that already shows one of these rows is kept, so an application
      // started on it meanwhile is kept too. Only one with no row to belong to
      // (or a planned card that is gone) makes this plan unusable.
      const liveCardsAtFence = getNodes().filter(node => node?.type === 'jobcard' && node?.data?.hubId === id);
      // A card the user deleted while this build ran must not be made again.
      const deletedDuringBuild = dropDeletedFromBuild(union, bucketTree, boardDeletedJobKeys(typeof allDeletedKeys === 'function' ? allDeletedKeys(getNode(id)?.data?.dismissedJobKeys) : getNode(id)?.data?.dismissedJobKeys, liveCardsAtFence));
      if (!deletedDuringBuild.usable) {
        autoResumedManualAiRunRef.current = null;
        await completeManualAiRun(manualAiRunId);
        EventLogger.log(`[JobBoard] combine superseded before commit id=${id} reason=cards-deleted-during-build rows=${deletedDuringBuild.removed.length}`);
        return { status: 'superseded' };
      }
      if (deletedDuringBuild.removed.length > 0) {
        union = deletedDuringBuild.rows;
        bucketTree = deletedDuringBuild.bucketTree;
        mergeStats.deletedRemoved = (mergeStats.deletedRemoved || 0) + deletedDuringBuild.removed.length;
        deletedOriginIdsAtCombine.push(...deletedDuringBuild.removed.map(job => job?.originHubId).filter(Boolean));
        EventLogger.log(`[JobBoard] combine left out ${deletedDuringBuild.removed.length} job(s) deleted while it ran id=${id}`);
      }
      union = carryLookupsMadeDuringBuild(reuseLiveBoardCards(union, liveCardsAtFence), existingBoardCards, liveCardsAtFence);
      const liveBoardCardIds = new Set(liveCardsAtFence.map(card => card.id));
      const reusedCardIds = new Set(union.map(job => job?.reuseCardId).filter(Boolean));
      if (protectedBoardCards.some(card => !liveBoardCardIds.has(card.id))
        || liveProtectedBoardCards.some(card => !reusedCardIds.has(card.id))) {
        autoResumedManualAiRunRef.current = null;
        await completeManualAiRun(manualAiRunId);
        EventLogger.log(`[JobBoard] combine superseded before commit id=${id} reason=protected-cards-changed`);
        addToast({ title: 'Combine paused', description: 'Application cards changed during Combine.', type: 'info' });
        return { status: 'superseded' };
      }

      // Links a card marked as no longer showing the job stay marked on the
      // rebuilt rows. Read from the live cards right before the build: cards
      // stay editable while Combine runs, so a mark or Restore made after the
      // Combine snapshot must not be lost or undone.
      const liveBoardCards = getNodes().filter(node => node?.type === 'jobcard' && node?.data?.hubId === id);
      union = carryBoardDeadSourceUrls(union, liveBoardCards);

      const originalPos = getNode(id)?.position || { x: 0, y: 0 };
      const baseNodeId = `board-${id}-${Date.now()}`;
      const { newNodes: builtNodes, newEdges, scoreRangeMin, scoreRangeMax, taxonomy } = buildJobTreeNodes({
        displayedJobs: union,
        bucketTree,
        originalPos,
        hubId: id,
        baseNodeId,
        // Reuse card ids/state so a card keeps its application, notes and marks
        // through a rebuild (same node id, its own data preserved).
        protectedCards: liveBoardCards,
      });
      // A rebuild runs on its own while the person is reading: it keeps the
      // groups they opened, their filters and what they placed by hand.
      const finalSourceCounts = finalSourceCountsOf(union);
      const finalCountryCounts = finalCountryCountsOf(union);
      const keptFilters = carryBoardFilters(getNode(id)?.data, { scoreRangeMin, scoreRangeMax, finalSourceCounts, finalCountryCounts });
      const replacesShownCards = liveBoardCards.length > 0;
      const newNodes = carryBoardTreeView({
        liveNodes: getNodes(), newNodes: builtNodes, hubId: id, hubPosition: originalPos, filter: hubCardFilter(keptFilters),
      });

      // An automatic rebuild that leaves out cards on screen says why, by fixed
      // reason only (no listing text or card ids). Which cards are kept is not changed here.
      if (options?.fromListingStream) {
        const droppedShownCards = liveCardsAtFence.filter(card => !reusedCardIds.has(card.id));
        if (droppedShownCards.length > 0) {
          const { dropped, counts } = droppedShownCardReasons(droppedShownCards, {
            deleted: [...deletedSplit.removed, ...officialDeletedSplit.removed, ...deletedDuringBuild.removed, ...droppedRowKeys],
            belowThreshold: completedAtCombine.flatMap(module => module.hiddenKeys || []),
            read: readyAtCombine.flatMap(module => [...(module.scoredJobs || []), ...(module.preferenceCandidatePool || [])]),
            passed: jobArrays.flat().filter(job => job?.preferenceAssessment?.status !== 'filtered'),
            researchIn: rowsBeforeResearch,
            researchOut: boardResearch.jobs,
          });
          EventLogger.log(`[JobBoard] combine dropped ${dropped} shown card(s) id=${id} belowThreshold=${counts.belowThreshold} filtered=${counts.filtered} withdrawnOrNotInRecord=${counts.notInRecord} researchRemoved=${counts.researchRemoved} deleted=${counts.deleted} merged=${counts.merged}`);
        }
      }
      // Replace only after the complete cascade and its authority checks are
      // ready. Reused application card ids stay live while the older groups and
      // unprotected cards pass through the normal asynchronous deletion path.
      // Snapshot before asking ReactFlow to delete anything. `deleteElements`
      // currently yields internally, but undo correctness must not depend on
      // that implementation detail or a future synchronous deletion path.
      if (newNodes.length > 0) {
        document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
      }
      if (newNodes.length > 0) {
        replaceBoardDisplayChildren({
          hubId: id, newNodes, newEdges, getNodes,
          clearChildren: clearBoardChildren,
          setNodes,
          addElements: (addedNodes, addedEdges) => {
            if (addElementsGlobally) addElementsGlobally(id, addedNodes, addedEdges, 'sibling');
            else { addNodes(addedNodes); addEdges(addedEdges); }
          },
        });
        // Only the first results bring the view to them; a rebuild leaves it where the person has it.
        if (!replacesShownCards) requestAnimationFrame(() => fitView({ duration: 600, padding: 0.2 }));
      } else {
        clearBoardChildren();
      }

      // Publish a durable cleanup-only receipt in the same node update as the
      // visible Board metadata. If the renderer/app is torn down before the
      // following completion acknowledgement returns, reload must retire this
      // exact manual run instead of replaying a Combine whose cascade already
      // replaced the prior result.
      committedCombineRef.current = { token: combineToken, manualAiRunId };
      recordCombineStage('commit');
      if (manualAiRunId) {
        rememberBoundedRunId(committedCombineManualAiRunIdsRef.current, manualAiRunId);
      }
      setFinalizingCommittedCombine(true);
      reserveListingKeysRef.current = reserveRows.map(job => job?.listingStreamKey).filter(key => typeof key === 'string' && key);
      updateGlobal(id, (node) => {
        const existingManualResume = node?.data?.manualAiResume;
        const sameManualRun = existingManualResume?.runId === manualAiRunId;
        const persistedStartedAt = normalizeJobBoardRecoveryTimestamp(existingManualResume?.startedAt);
        return {
          hubState: 'done',
          resultCount: union.length,
          moduleCount: completedAtCombine.length,
          scoreRangeMin,
          scoreRangeMax,
          scoreThreshold: keptFilters.scoreThreshold,
          sourceFilter: keptFilters.sourceFilter,
          countryFilter: keptFilters.countryFilter ?? null,
          // Only a validated API taxonomy reaches this point, so diagnostics and
          // reload state describe the hierarchy the provider actually generated.
          jobTaxonomy: { likelihoodBands: taxonomy.likelihoodBands, salaryRanges: taxonomy.salaryRanges },
          finalSourceCounts,
          finalCountryCounts,
          // Merge provenance for the bug report — the dedup is otherwise
          // invisible. Location consolidation is reported separately from the
          // cross-source dedup so neither count is silently folded into the
          // other: one removed identical postings, the other collapsed exact
          // multi-location duplicates.
          mergeStats: {
            ...mergeStats,
            resultCount: union.length,
            modules: completedAtCombine.length,
            perModule,
            locationVariantGroups: locationStats.candidateGroups,
            locationVariantPostingsCollapsed: locationStats.postingsCollapsed,
            locationVariantProtectedRetained: locationStats.protectedRetained,
            researchRemoved: boardResearch.removed || 0,
            carriedJobs: carriedJobsAtCombine(),
          },
          // Baseline for staleness detection (connection/data drift vs. this combine).
          combineSignature: sigAtCombine,
          combineCardsSignature: cardsSigAtCombine,
          combineSourceRuns: sourceRunsAtCombine,
          reserveJobCount: reserveRows.length,
          reserveSignature: reserveRows.length > 0 ? sigAtCombine : null,
          reserveUnreadable: null,
          researchRemovedLookups,
          salaryCareerSnapshotId: salaryCareerAtCombine.careerSnapshotId,
          salaryMethodVersion: JOB_COMPENSATION_METHOD_VERSION,
          stale: false, staleReason: null,
          clearProvenance: null,
          manualAiResume: manualAiRunId ? {
            ...(sameManualRun ? existingManualResume : {}),
            runId: manualAiRunId,
            combineInputSignature: sigAtCombine,
            combineSourceRuns: exactSourceRunsAtCombine,
            startedAt: sameManualRun && persistedStartedAt != null
              ? persistedStartedAt
              : combineStartedAt,
            retirementPending: true,
            retirementReason: 'completed',
            committedResult: true,
            updatedAt: Date.now(),
          } : null,
        };
      });

      // A scored job becomes "seen" only after this Combine/Re-combine has
      // completed and displayed its cards. Search/scoring completion — even
      // while connected to this board — is intentionally not enough.
      if (newNodes.length > 0 && canvasFilePath && historyToken) {
        // The visible Board is already committed and cannot be rolled back by
        // Cancel. Do not keep the run in its cancellable UI state merely while a
        // diagnostic/history write drains; finish the transaction synchronously
        // and report any persistence failure out-of-band.
        try {
          const historyWrite = window.electronAPI?.appendJobsHistory?.({
            canvasFilePath, jobs: historyRows, nodeId: id, historyStage: 'boardDisplay', historyToken,
          });
          void Promise.resolve(historyWrite).then((historyResult) => {
            if (!historyResult?.success || historyResult?.error) {
              EventLogger.error('[JobBoard] Displayed-results history append failed:', historyResult?.error || 'unknown error');
            }
          }).catch((error) => {
            EventLogger.error('[JobBoard] Displayed-results history append failed:', error);
          });
        } catch (error) {
          EventLogger.error('[JobBoard] Displayed-results history append failed:', error);
        }
      }
      // Record on each Search which Board first showed its run. That record is
      // what later lets a Board search replace these jobs with new ones, and
      // keeps any other Board (including one made after this Board is
      // deleted) from showing them a second time.
      // Only a Search with at least one row in the displayed set counts:
      // research, dedup or Board preferences can remove every row of one, and
      // rows shown through a Board preference override count too.
      if (newNodes.length > 0) {
        const shownAt = Date.now();
        const displayedOriginIds = new Set([...union.map(job => job?.originHubId).filter(Boolean), ...deletedOriginIdsAtCombine]);
        for (const module of completedAtCombine) {
          if (!module.runId || !displayedOriginIds.has(module.id)) continue;
          // A stream has no run to mark as shown: what was shown is recorded per listing.
          if (isJobBoardStreamRunId(module.runId)) continue;
          updateGlobal(module.id, node => jobSearchShownRunPatch(node?.data, {
            boardId: id,
            runId: module.runId,
            now: shownAt,
          }));
        }
      }
      markBoardPreferencesCombined();
      EventLogger.log(`[JobBoard] combine completed id=${id} signature=${sigAtCombine} results=${union.length} children=${newNodes.length} keptCards=${union.filter(job => liveBoardCardIds.has(job?.reuseCardId)).length} openGroups=${newNodes.filter(node => node.data?.expanded).length} locationGroups=${locationStats.candidateGroups} locationCollapsed=${locationStats.postingsCollapsed}`);
      if (canvasFilePath) {
        // The cards are on screen: record their listings as seen, so no later
        // Board shows them again. Each is named by its stream key; the app
        // process writes only those this Board's own record holds.
        const shown = newNodes.length === 0 ? [] : union.filter(job => typeof job?.listingStreamKey === 'string' && job.listingStreamKey
          && !isUnscoredPlaceholderCard(job) && !isLegacyUnscoredPlaceholder(job)).map(job => ({
          key: job.listingStreamKey,
          mark: job.listingStreamMark,
          rows: Array.isArray(job.postingVariants) && job.postingVariants.length > 0
            ? job.postingVariants.map(variant => ({ source: variant.source || job.source, company: job.company, title: job.title, location: variant.location || job.location, url: variant.url || job.url }))
            : [{ source: job.source, company: job.company, title: job.title, location: job.location, url: job.url }],
        }));
        const reserveKeys = new Set(reserveRows.map(job => job?.listingStreamKey).filter(key => typeof key === 'string' && key));
        await recordBoardListingsSeen(shown, completedAtCombine, reserveKeys);
      }
      recordCombineStage('cleanup', 'completed');
      // Keys deleted through a whole Combine: the host may now drop their rows (an Undo before then still finds its row).
      deletedThroughCombineRef.current = dismissedJobKeysAtCombine;
      await completeManualAiRun(manualAiRunId);
      return { status: 'completed' };
    } catch (err) {
      if (err?.code === 'APP_QUIT_PAUSED' || err?.message === 'App paused for quit') {
        return { status: 'paused', reason: 'awaiting-explicit-ai-continue' };
      }
      if (err?.pausedForQuit === true) return { status: 'paused', reason: 'awaiting-explicit-ai-continue' };
      if (
        cancelled()
        || !getNode(id)
        || isJobWorkflowDeletionPending(id)
        || err?.code === 'JOB_WORKFLOW_DELETION_PENDING'
      ) return { status: 'cancelled' };
      if (isJobBoardUserCancellation(err)) return cancelledOutsideBoard('pipeline');
      EventLogger.error('[JobBoard] Combine failed:', err);
      recordCombineStage(combineTraceRef.current?.phase || 'unknown', 'failed');
      addToast({ title: 'Combine failed', description: err?.message || String(err), type: 'error' });
      return { status: 'failed', error: err?.message || String(err) };
    } finally {
      postingClaim?.finish();
      lease?.release();
      if (committedCombineRef.current?.token === combineToken) {
        committedCombineRef.current = null;
        setFinalizingCommittedCombine(false);
      }
      // Clear only the run that acquired this token. A Clear/unmount releases
      // the lock synchronously; a late former run must never unlock, clear
      // progress, or otherwise alter a newer Combine.
      if (combineRunRef.current === combineToken) {
        const lastTrace = combineTraceRef.current;
        recordCombineStage('settled', lastTrace?.status === 'running' ? 'stopped' : lastTrace?.status || 'stopped', {
          lastPhase: lastTrace?.phase || 'unknown',
          endedAt: Date.now(),
        });
        combineRunRef.current = null;
        if (activeCombineManualAiRunRef.current?.token === combineToken) {
          activeCombineManualAiRunRef.current = null;
        }
        compensationRequestIdRef.current = null;
        setCompensationProgress(null);
    setCombineResearchProgress(null);
        if (!cancelled() && getNode(id)) setCombining(false);
      }
    }
  }, [readyModules, allConnectedModulesDone, canReplaceWithEmpty, getNodes, getEdges, getNode, id, clearBoardChildren, hideBoardChildren, requestEmptyReplacement, addElementsGlobally, addNodes, addEdges, fitView, updateGlobal, setNodes, addToast, epoch, canvasFilePath, completeManualAiRun, moduleRunQueue, keepCompletedSnapshotDuringActiveSearch, recordCombineStage, officialPostingRefreshRunRef, handleCancelRun]);

  // A Board that is behind the listings it holds rebuilds its cards on its own.
  // Nobody presses Combine for it: the cards on screen stay until the new set
  // is ready. Each listing reaches the Board as a card soon after it is scored:
  // added to the grouping on screen, or in a newly planned one on a Board with
  // no card in view. Only when the shown grouping cannot be read do new
  // listings wait in the reserve count, for the person's Re-combine.
  const lastBuildEndedAtRef = useRef(0);
  const rebuildFailuresRef = useRef(0);
  const handleCombineRef = useRef(handleCombine);
  handleCombineRef.current = handleCombine;
  // Behind: it holds listings its cards do not show yet, or the pay method changed since they were built.
  const boardBehindListings = readyModules.length > 0
    && (hubState !== 'done' || (data.combineSignature !== liveSignature && !behindOnlyHidden) || salaryNeedsRefresh);
  // A reserve comes in on its own (an emptied Board refilling, or one an older build held), unless
  // the build that held it could not read the shown grouping (jobBoardReserveComesIn).
  const autoFillBringIn = readyModules.length > 0 && jobBoardReserveComesIn({ reserve: data.reserveJobCount, refilling: !!data.autoFill, unreadable: data.reserveUnreadable === true });
  const [stoppedBuildSignature, setStoppedBuildSignature] = useState(null);
  const boardCanBuildNow = !!canvasFilePath && salaryCareerKey !== 'pending' && stoppedBuildSignature !== liveSignature && !combining && !data.locked && !data.boardCancellation
    && !appPaused && !intakeSiblingTextPending
    && !officialPostingRefreshRunRef.current && !careerOverrideRunRef.current;
  const anyStreamActive = connectedModules.some(module => module.streamActive === true);
  // Resume continues everything: a build the pause stopped is built again
  // without waiting for a new listing, and without a failure's back-off.
  const wasAppPausedRef = useRef(false);
  useEffect(() => {
    if (appPaused) { wasAppPausedRef.current = true; return; }
    if (!wasAppPausedRef.current) return;
    wasAppPausedRef.current = false;
    rebuildFailuresRef.current = 0;
    setStoppedBuildSignature(null);
  }, [appPaused]);
  useEffect(() => {
    // Read again here: the flag is from the last intake tick, and the Combine that settled the keys may have just ended.
    const deletionsWait = deletionsAwaitCombine && readyModules.length > 0 && jobBoardDeletionsAwaitCombine({
      stopped: true, deletedKeys: deletedNotHeldByCards(), settledKeys: deletedThroughCombineRef.current,
    });
    const delay = jobBoardRebuildDelayMs({
      behind: boardBehindListings || deletionsWait || autoFillBringIn,
      canBuild: boardCanBuildNow,
      // Listings still being judged arrive like a live search's: those scored
      // together share one rebuild (a short gap, not a wait of minutes).
      streamActive: anyStreamActive || intakeChecking || intakeBacklog,
      lastBuildEndedAt: lastBuildEndedAtRef.current,
      failures: rebuildFailuresRef.current,
    });
    if (delay == null) return undefined;
    const timer = setTimeout(async () => {
      const signature = liveSignature;
      const clearsBefore = boardClearCountRef.current;
      const outcome = await handleCombineRef.current({ fromListingStream: true, ...(deletionsWait && !boardBehindListings ? { fromDeletions: true } : {}) }).catch(error => ({ status: 'failed', error: error?.message }));
      lastBuildEndedAtRef.current = Date.now();
      if (outcome?.status === 'completed') rebuildFailuresRef.current = 0;
      else if (outcome?.status === 'failed') rebuildFailuresRef.current += 1;
      // Something else is in the way (a card lookup, an import): look again in a minute, not every few seconds.
      else if (outcome?.status === 'busy' || outcome?.status === 'not-ready') rebuildFailuresRef.current = Math.max(1, rebuildFailuresRef.current);
      // Stopped by the person: the same listings are not built again on their own.
      // A Clear cancels the build too, but keeps the Board building new listings.
      else if (outcome?.status === 'cancelled' && boardClearCountRef.current === clearsBefore) setStoppedBuildSignature(signature);
    }, delay);
    return () => clearTimeout(timer);
    // intakeVersion restarts the quiet period each time a listing arrives.
  }, [anyStreamActive, autoFillBringIn, boardBehindListings, boardCanBuildNow, deletedNotHeldByCards, deletionsAwaitCombine, intakeBacklog, intakeChecking, intakeVersion, liveSignature, readyModules.length]);

  // Listings kept below 70 are recorded as seen by the Combine that would have
  // shown them as cards. A Board whose every listing scored below 70 has no
  // card to build, so no Combine runs: they are recorded here instead, once
  // per set of listings (the set is part of liveSignature), as such a Combine
  // would have; one the user deleted is left out.
  // When only the listings below 70 changed since the last Combine, no card
  // would change, so no Combine runs (it would redo location, posting, research,
  // pay and taxonomy work for nothing): the new keys are recorded as seen and
  // the Board's baseline moves on.
  const hiddenOnlyDoneSignatureRef = useRef(null);
  useEffect(() => {
    if (!behindOnlyHidden || !canvasFilePath || readyModules.length === 0 || combining || data.locked || data.boardCancellation || salaryNeedsRefresh || appPaused) return undefined;
    if (hiddenOnlyDoneSignatureRef.current === liveSignature) return undefined;
    const savedSignature = data.combineSignature;
    const timer = setTimeout(() => {
      const inputs = liveCombineInputs(id, getNodes(), getEdges());
      const sig = boardInputSignature(inputs.completed, inputs.all);
      const cardsSig = boardInputSignature(inputs.completed, inputs.all, { cards: true });
      // The inputs moved on again (or a card changed) since this was decided: the next pass decides afresh.
      if (sig !== liveSignature || cardsSig !== liveCardsSignature) return;
      hiddenOnlyDoneSignatureRef.current = liveSignature;
      const hiddenKeys = [...new Set(inputs.all.flatMap(module => module.hiddenKeys || []))];
      const deletedKeys = Array.isArray(getNode(id)?.data?.dismissedJobKeys) ? getNode(id).data.dismissedJobKeys : [];
      const finish = (recorded) => {
        const current = getNode(id)?.data;
        // A Combine that ran meanwhile has already set its own baseline.
        if (!current || current.combineSignature !== savedSignature) return;
        updateGlobal(id, { combineSignature: sig, combineCardsSignature: cardsSig, stale: false, staleReason: null });
        EventLogger.log(`[JobBoard] new listings below 70 recorded as seen without a rebuild id=${id} hidden=${hiddenKeys.length} alreadyRecorded=${recorded?.hiddenAlready ?? '?'} stamped=${recorded?.acknowledged ?? '?'} written=${recorded?.written ?? '?'}`);
      };
      if (hiddenKeys.length === 0 || !window.electronAPI?.recordBoardShownListings) {
        finish(null);
        return;
      }
      window.electronAPI.recordBoardShownListings({ canvasFilePath, nodeId: id, shown: [], hiddenKeys, deletedKeys }).then((recorded) => {
        if (recorded?.success === false) {
          hiddenOnlyDoneSignatureRef.current = null;
          return;
        }
        finish(recorded);
      }, (error) => {
        hiddenOnlyDoneSignatureRef.current = null;
        EventLogger.error('[JobBoard] Listings below 70 could not be recorded as seen:', error);
      });
    }, JOB_BOARD_REBUILD_SETTLE_MS);
    return () => clearTimeout(timer);
    // intakeVersion restarts the quiet period each time a listing arrives.
  }, [appPaused, behindOnlyHidden, canvasFilePath, combining, data.boardCancellation, data.combineSignature, data.locked, getEdges, getNode, getNodes, id, intakeVersion, liveCardsSignature, liveSignature, readyModules.length, salaryNeedsRefresh, updateGlobal]);

  const hiddenSeenSignatureRef = useRef(null);
  useEffect(() => {
    if (!canvasFilePath || readyModules.length > 0 || combining || data.locked || !window.electronAPI?.recordBoardShownListings) return;
    if (hiddenSeenSignatureRef.current === liveSignature) return;
    const hiddenKeys = jobBoardHiddenKeysWithoutCombine(liveCombineInputs(id, getNodes(), getEdges()));
    if (hiddenKeys.length === 0) return;
    hiddenSeenSignatureRef.current = liveSignature;
    const deletedKeys = Array.isArray(getNode(id)?.data?.dismissedJobKeys) ? getNode(id).data.dismissedJobKeys : [];
    window.electronAPI.recordBoardShownListings({ canvasFilePath, nodeId: id, shown: [], hiddenKeys, deletedKeys }).then((recorded) => {
      EventLogger.log(`[JobBoard] listings below 70 recorded as seen without a Combine id=${id} hidden=${hiddenKeys.length} alreadyRecorded=${recorded?.hiddenAlready ?? '?'} stamped=${recorded?.acknowledged ?? '?'} written=${recorded?.written ?? '?'} refused=${recorded?.refused ?? '?'}`);
      if (recorded?.success === false) hiddenSeenSignatureRef.current = null;
    }, (error) => {
      hiddenSeenSignatureRef.current = null;
      EventLogger.error('[JobBoard] Listings below 70 could not be recorded as seen:', error);
    });
  }, [canvasFilePath, combining, data.locked, getEdges, getNode, getNodes, id, liveSignature, readyModules.length]);


  // ── Single-stage reruns ─────────────────────────────────────────────────
  // Combine stays the do-everything action. These redo ONE of its stages on
  // the cards already shown, so a salary-only change does not repay official
  // lookups, listing checks and grouping. Each stage uses the same IPC
  // Combine uses, and writes back only its own card fields, skipping any card
  // that changed meanwhile.
  const stageTaxonomy = async (rows, manualAiRunId, current) => {
    const res = await window.electronAPI.bucketJobs({ jobs: taxonomyRowsFromCards(rows), nodeId: id, manualAiRunId });
    if (!current()) return null;
    if (!res?.success) {
      if (isJobBoardUserCancellation(res)) return null;
      throw new Error(res?.error || 'Job Board grouping failed.');
    }
    const bucketTree = { likelihoodBands: res.likelihoodBands, salaryRanges: res.salaryRanges, roles: res.roles };
    const check = validateJobBoardTaxonomy(bucketTree, rows.length);
    if (!check.valid) throw new Error(`Job Board grouping was invalid: ${check.reason}`);
    return bucketTree;
  };

  // Rebuild the group tree in the given card order. Each entry names a card to
  // keep plus the fields this stage changed on it; everything else is read
  // from the LIVE card right now, so a note, application or link Restore made
  // while the stage ran is kept. A card with no entry is deleted.
  const stageRebuildTree = (entries, bucketTree, { removedCount = 0 } = {}) => {
    // useReactFlow is scoped to the canvas level on screen. Only rebuild when
    // this Board is on it; otherwise the tree would land on another level.
    if (!getNode(id)) throw new Error('Return to this board’s canvas and run the step again.');
    const liveCards = getNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id);
    const liveById = new Map(liveCards.map(card => [card.id, card]));
    const displayedJobs = entries.map(({ cardId, changes = {} }) => {
      const live = liveById.get(cardId);
      if (!live) throw new Error('A card was removed while this step ran. Run it again.');
      return { ...live.data, ...changes, reuseCardId: cardId };
    });
    const { newNodes: builtNodes, newEdges, scoreRangeMin, scoreRangeMax, taxonomy } = buildJobTreeNodes({
      displayedJobs, bucketTree, originalPos: getNode(id)?.position || { x: 0, y: 0 }, hubId: id,
      baseNodeId: `board-${id}-${Date.now()}`, protectedCards: liveCards,
    });
    const finalSourceCounts = finalSourceCountsOf(displayedJobs);
    const finalCountryCounts = finalCountryCountsOf(displayedJobs);
    const filter = carryBoardFilters(getNode(id)?.data, { scoreRangeMin, scoreRangeMax, finalSourceCounts, finalCountryCounts });
    const newNodes = carryBoardTreeView({
      liveNodes: getNodes(), newNodes: builtNodes, hubId: id,
      hubPosition: getNode(id)?.position || { x: 0, y: 0 }, filter: hubCardFilter(filter),
    });
    document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
    if (newNodes.length > 0) {
      replaceBoardDisplayChildren({
        hubId: id, newNodes, newEdges, getNodes, clearChildren: clearBoardChildren, setNodes,
        addElements: (addedNodes, addedEdges) => {
          if (addElementsGlobally) addElementsGlobally(id, addedNodes, addedEdges, 'sibling');
          else { addNodes(addedNodes); addEdges(addedEdges); }
        },
      });
    } else {
      clearBoardChildren();
    }
    updateGlobal(id, node => ({
      resultCount: displayedJobs.length, scoreRangeMin, scoreRangeMax, finalSourceCounts, finalCountryCounts,
      sourceFilter: filter.sourceFilter, countryFilter: filter.countryFilter ?? null, scoreThreshold: filter.scoreThreshold,
      jobTaxonomy: { likelihoodBands: taxonomy.likelihoodBands, salaryRanges: taxonomy.salaryRanges },
      ...(removedCount ? { mergeStats: { ...(node?.data?.mergeStats || {}), researchRemoved: (node?.data?.mergeStats?.researchRemoved || 0) + removedCount } } : {}),
    }));
  };

  const runSalaryStage = async ({ manualAiRunId, current, stillOwned, setProgress }) => {
    const nodes = refreshNodes();
    const edges = refreshEdges();
    const cards = boardStageCards(nodes, id);
    const lockedCount = nodes.filter(node => node?.type === 'jobcard' && node.data?.hubId === id).length - cards.length;
    if (!cards.length) {
      addToast({ title: 'No job cards to update', description: 'This board has no unlocked job cards.', type: 'info' });
      return;
    }
    const salarySources = new Set(getConnectedJobSearchIds(id, nodes, edges));
    const salaryCareer = resolveSalaryCareerSnapshotId({
      boardData: refreshNode(id)?.data,
      searchModules: nodes.filter(node => isJobSearchModuleNode(node) && salarySources.has(node.id)),
    });
    if (salaryCareer.blocked) {
      addToast({ title: 'Career data import pending', description: 'Finish or discard the career-data import first.', type: 'info' });
      return;
    }
    const { rows, matched } = compensationRowsFromCards(cards, liveCombineInputs(id, nodes, edges).all);
    const snapshots = cards.map(card => stageCardSnapshot(card, COMPENSATION_FIELDS));
    const requestId = `board-stage-compensation:${id}:${globalThis.crypto.randomUUID()}`;
    setProgress({ completed: 0, total: 0 });
    const unsubscribe = window.electronAPI.onCompensationProgress?.(payload => {
      if (payload?.nodeId === id && payload.requestId === requestId) setProgress({ completed: payload.processed ?? 0, total: payload.total ?? 0 });
    });
    let result;
    try {
      result = await window.electronAPI.researchJobCompensation({
        jobs: rows, nodeId: id, requestId, manualAiRunId, salaryCareerSnapshotId: salaryCareer.careerSnapshotId,
      });
    } finally { unsubscribe?.(); }
    if (!current()) return;
    if (!result?.success || !Array.isArray(result.jobs) || result.jobs.length !== rows.length) {
      if (isJobBoardUserCancellation(result)) return;
      throw new Error(result?.error || 'Salary research failed. The board kept its previous salary results.');
    }
    // Node updaters apply in order, so the Board updater below sees every
    // card's outcome. A skipped card keeps the Board marked out of date.
    let skipped = lockedCount;
    result.jobs.forEach((row, index) => {
      const snapshot = snapshots[index];
      updateGlobal(snapshot.id, node => {
        if (stillOwned() && stageCardUnchanged(node, snapshot, id, COMPENSATION_FIELDS)) return compensationPatch(row);
        skipped++;
        return null;
      });
    });
    updateGlobal(id, () => (stillOwned() && skipped === 0
      ? { salaryCareerSnapshotId: salaryCareer.careerSnapshotId, salaryMethodVersion: JOB_COMPENSATION_METHOD_VERSION } : null));
    const researched = result.jobs.filter(row => !['below_fit_threshold', 'fit_score_unavailable'].includes(row.compensationAssessment?.reasonCode)).length;
    EventLogger.log(`[JobBoard] salary rerun finished id=${id} cards=${cards.length} researched=${researched} sourceRows=${matched} locked=${lockedCount}`);
    requestAnimationFrame(() => addToast({
      title: skipped ? 'Salary analysis partly updated' : 'Salary analysis updated',
      description: `${researched} card${researched === 1 ? '' : 's'} researched again.`
        + (skipped ? ` ${skipped} card${skipped === 1 ? ' was' : 's were'} locked or changed meanwhile and kept the old result, so the board still shows salary as out of date.` : '')
        + (matched < cards.length ? ` ${cards.length - matched} card${cards.length - matched === 1 ? '' : 's'} no longer had a saved search row, so their salary context came from the card itself.` : ''),
      type: skipped ? 'info' : 'success',
    }));
  };

  const runRegroupStage = async ({ manualAiRunId, current, stillOwned, setProgress }) => {
    const cards = boardStageCards(refreshNodes(), id);
    if (!cards.length) {
      addToast({ title: 'No job cards to sort', description: 'This board has no unlocked job cards.', type: 'info' });
      return;
    }
    if (cards.length !== refreshNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id).length) {
      addToast({ title: 'Locked cards on this board', description: 'Re-sorting would move locked cards. Unlock them or use Re-combine.', type: 'info' });
      return;
    }
    setProgress({ label: 'Grouping jobs' });
    const bucketTree = await stageTaxonomy(cards.map(rebuildRowFromCard), manualAiRunId, current);
    if (!bucketTree || !stillOwned()) return;
    const liveIds = boardStageCards(refreshNodes(), id).map(card => card.id).sort().join('\u0000');
    if (liveIds !== cards.map(card => card.id).sort().join('\u0000')) {
      throw new Error('Cards were added or removed while sorting. Run the grouping step again.');
    }
    const live = new Map(refreshNodes().map(node => [node.id, node]));
    const groupingFields = ['matchScore', 'careerDirection', 'title', 'salary', 'source', 'officialPosting'];
    if (cards.some(card => !stageCardUnchanged(live.get(card.id), stageCardSnapshot(card, groupingFields), id, groupingFields))) {
      throw new Error('A card’s fit, role or pay changed while sorting. Run the grouping step again.');
    }
    stageRebuildTree(cards.map(card => ({ cardId: card.id })), bucketTree);
    addToast({ title: 'Board re-sorted', description: `${cards.length} card${cards.length === 1 ? '' : 's'} regrouped.`, type: 'success' });
  };

  const runListingStage = async ({ manualAiRunId, current, stillOwned, setProgress }) => {
    const allCards = refreshNodes().filter(node => node?.type === 'jobcard' && node.data?.hubId === id);
    const cards = boardStageCards(refreshNodes(), id);
    if (!cards.length) {
      addToast({ title: 'No job cards to check', description: 'This board has no unlocked job cards.', type: 'info' });
      return;
    }
    if (cards.length !== allCards.length) {
      addToast({ title: 'Locked cards on this board', description: 'A listing check can remove or regroup cards. Unlock them or use Re-combine.', type: 'info' });
      return;
    }
    setProgress({ label: `Checking ${cards.length} listing${cards.length === 1 ? '' : 's'}` });
    const snapshots = cards.map(card => stageCardSnapshot(card, LISTING_FIELDS));
    const settled = await window.electronAPI.settleBoardResearch({
      jobs: cards.map(card => ({ ...card.data, cardId: card.id })), nodeId: id, manualAiRunId, officialLookups: 0,
    });
    if (!current()) return;
    if (!settled?.success || !Array.isArray(settled.jobs) || settled.jobs.length !== cards.length) {
      if (isJobBoardUserCancellation(settled) || settled?.cancelled) return;
      throw new Error(settled?.error || 'The listing check failed. The board kept its previous results.');
    }
    // Application-linked cards are never removed, exactly as in Combine.
    const removed = new Set((settled.dropped || []).map(entry => entry?.index)
      .filter(index => Number.isSafeInteger(index) && !cards[index]?.data?.localApplication));
    const keptIndexes = cards.map((_card, index) => index).filter(index => !removed.has(index));
    const keptRows = keptIndexes.map(index => settled.jobs[index]);
    const keptCards = keptIndexes.map(index => cards[index]);
    const regroup = removed.size > 0 || listingChangedGrouping(keptRows, keptCards);
    const salaryInputsChanged = listingChangedSalaryInputs(keptRows, keptCards);
    if (!regroup) {
      keptIndexes.forEach((index, position) => {
        const patch = listingPatch(keptRows[position], cards[index]);
        if (!Object.keys(patch).length) return;
        updateGlobal(snapshots[index].id, node => (stillOwned() && stageCardUnchanged(node, snapshots[index], id, LISTING_FIELDS) ? patch : null));
      });
    } else {
      setProgress({ label: 'Regrouping changed cards' });
      const bucketTree = await stageTaxonomy(keptRows, manualAiRunId, current);
      if (!bucketTree || !stillOwned()) return;
      // A concurrent edit to any listing field, or a card that gained an
      // application meanwhile and is due for removal, cancels the rebuild.
      const live = new Map(refreshNodes().map(node => [node.id, node]));
      if (snapshots.some(snapshot => !stageCardUnchanged(live.get(snapshot.id), snapshot, id, LISTING_FIELDS))
        || [...removed].some(index => isProtectedJobCard(live.get(cards[index].id)))) {
        throw new Error('A card changed while its listing was checked. Run the listings step again.');
      }
      stageRebuildTree(keptIndexes.map((index, position) => ({ cardId: cards[index].id, changes: listingPatch(keptRows[position], cards[index]) })),
        bucketTree, { removedCount: removed.size });
      // Let the next Combine reuse the finished lookups of the removed rows,
      // which still exist in the Searches, instead of researching them again.
      const entries = (await Promise.all([...removed].map(index => removedLookupEntry(settled.jobs[index])))).filter(Boolean);
      if (entries.length) {
        updateGlobal(id, node => {
          const sourceRuns = node?.data?.combineSourceRuns ?? null;
          const saved = node?.data?.researchRemovedLookups;
          const prior = JSON.stringify(saved?.sourceRuns) === JSON.stringify(sourceRuns) && Array.isArray(saved?.entries) ? saved.entries : [];
          const keys = new Set(entries.map(entry => entry.key));
          return { researchRemovedLookups: { sourceRuns, entries: [...prior.filter(entry => !keys.has(entry?.key)), ...entries].slice(-MAX_BOARD_REMOVED_LOOKUPS) } };
        });
      }
    }
    // A rescore changes what salary analysis read; flag it rather than keep
    // a salary answer computed from the old fit audit.
    if (salaryInputsChanged) updateGlobal(id, () => (stillOwned() ? { salaryMethodVersion: null } : null));
    const counts = settled.counts || {};
    const parts = [
      [removed.size, 'removed (closed or duplicate)'], [counts.rescoreChanged, 'rescored'], [counts.livenessRechecked, 'listing status rechecked'],
    ].filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
    addToast({
      title: 'Listings re-checked',
      description: `${parts.length ? parts.join(', ') : 'No changes'}. Official postings were not looked up again${regroup ? '; the board was regrouped' : ''}.`
        + (salaryInputsChanged ? ' Scores changed, so salary analysis is now marked out of date: redo the Salary step.' : ''),
      type: 'success',
    });
  };

  const { running: stageRerunning, progress: stageRerunProgress, start: startStageRerun, cancel: cancelStageRerun } = useBoardStageRerun({
    nodeId: id, canvasFilePath, getNode: refreshNode, getNodes: refreshNodes,
    getCurrentFile: nav?.getCurrentFile, moduleRunQueue, addToast,
    canStart: () => {
      const live = refreshNode(id)?.data;
      return !!live && live.hubState === 'done' && !live.stale && !live.locked && !live.boardCancellation
        && !hasPendingManualAiRetirement(live) && !combineRunRef.current
        && !cancellationInFlightRef.current
        && !officialPostingRefreshRunRef.current && !careerOverrideRunRef.current
        && !isBoardCombineManualAiRunId(live.manualAiResume?.runId);
    },
    getScopeKey: () => {
      const inputs = liveCombineInputs(id, refreshNodes(), refreshEdges());
      return JSON.stringify([refreshNode(id)?.data?.combineSignature, boardInputSignature(inputs.completed, inputs.all),
        inputs.completed.map(combineSourceRunEntry)]);
    },
    stages: { compensation: runSalaryStage, listings: runListingStage, regroup: runRegroupStage },
  });

  // A card whose official posting is confirmed closed leaves the Board, by the
  // same deletion a person's delete uses: its listing keys join
  // dismissedJobKeys, so a refill or Combine does not bring it back. Every
  // path that writes a lookup result (Generate, a card's Check again, the
  // Board's refresh) lands here. Waits while a build or stage rerun owns the cards.
  const officialClosedCardIds = useStore(useCallback(store => officialClosedCardsToRemove(store.nodes, id)
    .map(node => node.id).join('\n'), [id]));
  const officialClosedRemovalPendingRef = useRef(new Set());
  useEffect(() => {
    if (!officialClosedCardIds || combining || stageRerunning || data.locked) return;
    const pending = officialClosedRemovalPendingRef.current;
    const cards = officialClosedCardsToRemove(getNodes(), id).filter(card => !pending.has(card.id));
    if (!cards.length) return;
    cards.forEach(card => {
      pending.add(card.id);
      EventLogger.noteJobCardDismissalSource(card.id, 'official-posting-closed');
    });
    void (async () => {
      let removed = [];
      try {
        const result = await deleteElements({ nodes: cards.map(card => ({ id: card.id })) });
        const deletedIds = new Set((result?.deletedNodes || []).map(node => node?.id));
        removed = cards.filter(card => deletedIds.has(card.id));
      } catch (error) {
        EventLogger.error(`[JobBoard] closed-posting card removal failed id=${id}:`, error);
      } finally {
        cards.forEach(card => pending.delete(card.id));
      }
      EventLogger.log(`[JobBoard] removed ${removed.length}/${cards.length} card(s) with a closed official posting id=${id}`);
      if (!removed.length) return;
      updateGlobal(id, node => ({ officialClosedRemovals: addOfficialClosedRemovals(node?.data?.officialClosedRemovals, removed) }));
      const toast = officialClosedRemovalToast(removed);
      if (toast) addToast({ ...toast, type: 'info' });
    })();
  }, [addToast, combining, data.locked, deleteElements, getNodes, id, officialClosedCardIds, stageRerunning, updateGlobal]);

  useEffect(() => {
    let pausing = false;
    const onPause = (event) => {
      const detail = event?.detail || {};
      if (detail.nodeId !== id) return;
      const active = activeCombineManualAiRunRef.current;
      if (pausing || !active?.runId || active.runId !== detail.runId
        || active.token !== combineRunRef.current) return;
      detail.accept?.();
      pausing = true;
      void pauseBoardCombine({
        runId: detail.runId,
        getMarker: () => getNode(id)?.data?.manualAiResume,
        saveMarker: marker => updateGlobal(id, { manualAiResume: marker }),
        waitForCommit: async () => {
          for (let attempt = 0; attempt < 4; attempt++) {
            await waitForBoardRendererCommitFrame();
            if (getNode(id)?.data?.manualAiResume?.pausedByUser === true) return;
          }
        },
        fence: () => { epoch.bump(); },
        pauseBackend: () => window.electronAPI?.pauseJobRunAndCancel?.({
          canvasFilePath, nodeId: id, cause: 'user-paused-board',
        }),
        settle: () => {
          if (combineRunRef.current === active.token) combineRunRef.current = null;
          if (activeCombineManualAiRunRef.current === active) activeCombineManualAiRunRef.current = null;
          compensationRequestIdRef.current = null;
          setCompensationProgress(null);
          setCombineResearchProgress(null);
          setCombining(false);
          setRecoveryError(SAVED_HANDOFF_READY_MESSAGE);
          EventLogger.log(`[JobBoard] Pause & save acknowledged id=${id} run=${detail.runId}`);
        },
      }).then(detail.acknowledge, error => {
        // pauseBoardCombine took its paused mark back when the app process did
        // not confirm. Say so on the Board; the set error also holds automatic
        // re-entry of this Combine until the person chooses Retry.
        if (error?.pauseMarkRestored) {
          EventLogger.log(`[JobBoard] Pause & save not confirmed id=${id} run=${detail.runId} reason=${error.pauseRefusalReason || 'none'} marks=restored`);
          // The fence above already made this window's Combine let go, and its
          // own exit does not clear the busy state once fenced. Release it here
          // (as a confirmed pause does) so the statement and Retry can show.
          if (combineRunRef.current === active.token) combineRunRef.current = null;
          if (activeCombineManualAiRunRef.current === active) activeCombineManualAiRunRef.current = null;
          compensationRequestIdRef.current = null;
          setCompensationProgress(null);
          setCombineResearchProgress(null);
          setCombining(false);
          pauseRefusalMessageRef.current = error.message;
          setRecoveryError(error.message);
        }
        detail.acknowledge?.({ success: false, error: error?.message || 'The Job Board could not pause.' });
      }).finally(() => { pausing = false; });
    };
    document.addEventListener('job-search-pause-and-save', onPause);
    return () => document.removeEventListener('job-search-pause-and-save', onPause);
  }, [canvasFilePath, epoch, getNode, id, updateGlobal]);

  useEffect(() => {
    const onManualAiNodeCancelled = (event) => {
      // Career imports and card research own their own cancellation, even when
      // they use this Board as their handoff hub.
      if (!isBoardCombineManualAiRunId(event.detail?.runId)) return;
      const cancelledNodeId = event.detail?.nodeId || null;
      if (cancelledNodeId !== id) return;
      const cancelledRunId = event.detail?.runId || null;
      // Modern notifications always identify the exact request. A legacy or
      // malformed node-only event has no authority to cancel whichever newer
      // Board transaction happens to be active when it arrives.
      if (!cancelledRunId) {
        EventLogger.log(`[JobBoard] ignored manual-AI cancellation without a run id=${id}`);
        return;
      }
      const liveData = getNode(id)?.data || {};
      const persistedCommittedRun = liveData.manualAiResume?.retirementPending === true
        && liveData.manualAiResume?.committedResult === true
        && liveData.manualAiResume?.runId === cancelledRunId;
      if (
        cancelledRunId
        && (
          committedCombineManualAiRunIdsRef.current.has(cancelledRunId)
          || persistedCommittedRun
        )
      ) {
        // Completion/cancellation notifications share the same renderer event
        // channel. Once this exact run committed the new Board, the only legal
        // continuation is idempotent durable retirement; routing it through
        // handleCancelRun would falsely claim the committed cascade rolled back.
        void retireActiveCombineManualAiRun(cancelledRunId, 'post-commit-cleanup').catch((error) => {
          EventLogger.error(`[JobBoard] committed manual-AI handoff cleanup failed id=${id} run=${cancelledRunId}:`, error);
        });
        return;
      }
      const persistedRunId = liveData.manualAiResume?.runId || null;
      const activeRunId = activeCombineManualAiRunRef.current?.runId || null;
      const cancellationOwnsRun = Array.isArray(liveData.boardCancellation?.manualAiRunIds)
        && liveData.boardCancellation.manualAiRunIds.includes(cancelledRunId);
      const belongsToCurrentTransaction = cancellationOwnsRun
        || (activeRunId
          ? activeRunId === cancelledRunId
          : (persistedRunId === cancelledRunId));
      // Current renderers include runId. A stale exact event may retire its old
      // backend handoff, but it must not cancel the newer Board transaction.
      if (
        cancelledRunId
        && !belongsToCurrentTransaction
      ) {
        void retireActiveCombineManualAiRun(cancelledRunId).catch((error) => {
          EventLogger.error(`[JobBoard] stale manual-AI handoff cleanup failed id=${id} run=${cancelledRunId}:`, error);
        });
        return;
      }
      // Cancel the complete transaction, including a recovered Combine that is
      // still queued. Merely clearing the marker lets that queued callback
      // recreate the same prompt after the user has cancelled it.
      handleCancelRun();
    };
    document.addEventListener('non-api-ai-node-cancelled', onManualAiNodeCancelled);
    return () => document.removeEventListener('non-api-ai-node-cancelled', onManualAiNodeCancelled);
  }, [getNode, handleCancelRun, id, retireActiveCombineManualAiRun]);

  useEffect(() => {
    const onPending = (event) => {
      const detail = event.detail || {};
      if (!detail.runId) return;
      // Card research and career imports share the handoff hub, but never own
      // Combine recovery or superseded-Combine retirement.
      if (!isBoardCombineManualAiRunId(detail.runId)) return;
      const liveData = getNode(id)?.data || {};
      if (detail.nodeId !== id) return;
      if (retiredCombineManualAiRunIdsRef.current.has(detail.runId)) return;
      const persistedCommittedRun = liveData.manualAiResume?.retirementPending === true
        && liveData.manualAiResume?.committedResult === true
        && liveData.manualAiResume?.runId === detail.runId;
      if (
        committedCombineManualAiRunIdsRef.current.has(detail.runId)
        || persistedCommittedRun
      ) {
        // The provider can post its last pending notification in the same turn
        // the renderer commits. Never recreate a resumable Combine marker for
        // an already displayed result; retry only the exact cleanup ledger.
        void retireActiveCombineManualAiRun(detail.runId, 'post-commit-cleanup').catch((error) => {
          EventLogger.error(`[JobBoard] late committed manual-AI pending cleanup failed id=${id} run=${detail.runId}:`, error);
        });
        return;
      }
      const active = activeCombineManualAiRunRef.current;
      if (active?.runId && active.runId !== detail.runId) {
        EventLogger.log(`[JobBoard] Retiring stale manual-AI pending notification id=${id} run=${detail.runId}`);
        void retireActiveCombineManualAiRun(detail.runId, 'superseded-by-newer-combine').catch((error) => {
          EventLogger.error(`[JobBoard] Failed to retire stale manual-AI run id=${id} run=${detail.runId}:`, error);
        });
        return;
      }
      rememberBoundedRunId(pendingCombineManualAiRunIdsRef.current, detail.runId);
      const capturedSignature = active?.runId === detail.runId
        ? active.combineInputSignature
        : combineInputSignaturesRef.current.get(detail.runId);
      const capturedSourceRuns = active?.runId === detail.runId
        ? active.combineSourceRuns
        : combineSourceRunsRef.current.get(detail.runId);
      updateGlobal(id, (node) => {
        const existing = node?.data?.manualAiResume;
        if (
          existing?.runId
          && existing.runId !== detail.runId
          && active?.runId !== detail.runId
        ) return null;
        const sameRun = existing?.runId === detail.runId;
        const startedAt = (sameRun
          ? normalizeJobBoardRecoveryTimestamp(existing?.startedAt)
          : null)
          ?? (active?.runId === detail.runId
            ? normalizeJobBoardRecoveryTimestamp(active.startedAt)
            : null)
          ?? Date.now();
        return { manualAiResume: {
          ...(sameRun ? existing : {}),
          runId: detail.runId,
          task: detail.task || null,
          stepKey: detail.stepKey || null,
          recoveryMode: detail.recoveryMode || null,
          combineInputSignature: capturedSignature ?? (sameRun ? existing.combineInputSignature : null) ?? null,
          combineSourceRuns: capturedSourceRuns ?? (sameRun ? existing.combineSourceRuns : null) ?? null,
          // Recovery arbitration must use admission order, not the time of the
          // latest prompt in a multi-step manual run. Preserve this for every
          // subsequent pending event carrying the same run token.
          startedAt,
          updatedAt: Date.now(),
        } };
      });
    };
    document.addEventListener('non-api-ai-node-pending', onPending);
    return () => {
      document.removeEventListener('non-api-ai-node-pending', onPending);
    };
  }, [getNode, id, retireActiveCombineManualAiRun, updateGlobal]);

  useEffect(() => {
    // Independent workflows retire through their actual owner's lifecycle.
    const receipts = normalizeManualAiCleanupReceipts(data.manualAiCleanupReceipts)
      .filter(receipt => isBoardCombineManualAiRunId(receipt?.runId));
    if (receipts.length === 0) return;
    // The interactive deletion boundary owns acknowledged retirement while it
    // is pending. Starting a second recovery attempt here can race that exact
    // snapshot/receipt transaction; lifecycle settlement will rerun this effect
    // if deletion is aborted and the Board is retained.
    if (isJobWorkflowDeletionPending(id)) return;
    const liveData = getNode(id)?.data || data;
    const hasCurrentRecovery = !!liveData.boardCancellation
      || isBoardCombineManualAiRunId(liveData.manualAiResume?.runId);
    if (liveData.boardCancellation) return;
    const next = receipts.find(receipt => (
      !attemptedSupersededCleanupRunIdsRef.current.has(receipt.runId)
    ));
    if (!next) {
      if (!hasCurrentRecovery) {
        setRecoveryError('An older saved manual-AI handoff still needs cleanup. Retry recovery.');
      }
      return;
    }
    attemptedSupersededCleanupRunIdsRef.current.add(next.runId);
    void retireBoardCleanupReceipt(next).then(() => {
      const after = getNode(id)?.data || {};
      if (
        normalizeManualAiCleanupReceipts(after.manualAiCleanupReceipts).length === 0
        && !after.boardCancellation
        && !after.manualAiResume
      ) setRecoveryError(null);
    }).catch((error) => {
      EventLogger.error(`[JobBoard] Superseded manual-AI cleanup retry failed id=${id} run=${next.runId}:`, error);
      const after = getNode(id)?.data || {};
      if (!after.boardCancellation && !after.manualAiResume) {
        setRecoveryError(error?.message || 'An older saved manual-AI handoff still needs cleanup.');
      }
    });
  }, [data, deletionLifecycleRevision, getNode, id, retireBoardCleanupReceipt]);

  // Self-heal canvases saved while an independent handoff was wrongly adopted
  // as Board recovery. Its actual owner retains the backend run lifecycle.
  useEffect(() => {
    const liveData = getNode(id)?.data || data;
    const patch = boardIndependentManualAiMarkerCleanup(liveData);
    if (!patch) return;
    const runIds = [
      ...(patch.manualAiResume === null ? [liveData.manualAiResume?.runId] : []),
      ...(Array.isArray(liveData.manualAiCleanupReceipts)
        ? liveData.manualAiCleanupReceipts.map(receipt => receipt?.runId)
        : []),
      ...(Array.isArray(liveData.boardCancellation?.manualAiRunIds)
        ? liveData.boardCancellation.manualAiRunIds
        : []),
    ].filter(isBoardIndependentManualAiRunId);
    updateGlobal(id, node => boardIndependentManualAiMarkerCleanup(node?.data));
    EventLogger.log(`[JobBoard] cleared independent run from Board recovery state id=${id} run=${[...new Set(runIds)].join(',')}`);
  }, [data, getNode, id, updateGlobal]);

  useEffect(() => {
    const resume = data.manualAiResume;
    if (!isBoardCombineManualAiRunId(resume?.runId)) return;
    if (boardBuildTouchesPendingDeletion(id, resume)) {
      autoResumedManualAiRunRef.current = null;
      return;
    }
    if (recoveryError && recoveryError === pauseRefusalMessageRef.current) return;
    if (autoResumedManualAiRunRef.current === resume.runId) return;
    if (retiredCombineManualAiRunIdsRef.current.has(resume.runId)) {
      updateGlobal(id, (node) => (
        node?.data?.manualAiResume?.runId === resume.runId
          ? { manualAiResume: null }
          : null
      ));
      return;
    }
    if (!canvasFilePath) return;
    // The durable marker is legitimate while THIS mount's own combine is
    // running; only a marker restored from disk (no live owner) is an
    // interruption that needs the resume notice. Do not flag or claim it here.
    if (isLiveCombineOwnedMarker(resume.runId, activeCombineManualAiRunRef.current?.runId)) return;
    // A cancellation is in progress for this exact run. Offering "Saved AI
    // handoff ready … Continue" here would present the run the user just
    // cancelled as resumable half-done work.
    if (data.boardCancellation || cancellationInFlightRef.current) return;
    if (resume.retirementPending !== true) {
      const message = SAVED_HANDOFF_READY_MESSAGE;
      autoResumedManualAiRunRef.current = null;
      if (recoveryError !== message) {
        EventLogger.log(`[JobBoard] recovery notice set: saved-handoff-ready id=${id} run=${resume.runId} liveCombine=${!!combineRunRef.current}`);
        setRecoveryError(message);
      }
      return;
    }
    if (combineRunRef.current || data.boardCancellation || data.locked || recoveryError) return;
    if (resume.retirementPending) {
      // A failed durable retirement rewrites this marker with a new updatedAt.
      // Claim the exact run once per mount so that render cannot turn one
      // recovery attempt into an unbounded completeNonApiAiRun retry loop.
      if (attemptedSupersededCleanupRunIdsRef.current.has(resume.runId)) return;
      attemptedSupersededCleanupRunIdsRef.current.add(resume.runId);
      autoResumedManualAiRunRef.current = resume.runId;
      void retireBoardCleanupReceipt(resume).then(() => {
        updateGlobal(id, (node) => {
          const markerOwned = node?.data?.manualAiResume?.runId === resume.runId;
          if (!markerOwned) return null;
          return {
            manualAiResume: null,
          };
        });
      }).catch((error) => {
        autoResumedManualAiRunRef.current = null;
        setRecoveryError(error?.message || 'Saved manual-AI cleanup did not finish.');
      });
      return;
    }
  }, [canvasFilePath, combining, data.boardCancellation, data.manualAiResume, data.locked, deletionLifecycleRevision, handleCombine, id, readyModules.length, recoveryError, retireBoardCleanupReceipt, updateGlobal]);

  // Once the marker that produced the "Saved AI handoff ready" notice is
  // retired (no marker, and no live combine left to own it), the selector
  // must not stay disabled behind a stale recoveryError forever. Recheck when
  // either executor settles: marker retirement can render before finally
  // releases the imperative combine owner.
  useEffect(() => {
    if (!isSavedPauseNotice(recoveryError)) return;
    // An independent handoff never justifies this notice; clear it.
    if (isBoardCombineManualAiRunId(data.manualAiResume?.runId)) return;
    if (combineRunRef.current) return;
    setRecoveryError(null);
  }, [combining, data.manualAiResume?.runId, recoveryError]);



  // An independent handoff is never Board-run recovery (self-healed above).
  const durableRecoveryActive = !!data.boardCancellation
    || isBoardCombineManualAiRunId(data.manualAiResume?.runId);
  const cancellationCleanupActive = hasPendingManualAiRetirement(data);
  // --- Board career override (career data for applications) ---------------
  // Independent of Board runs: it never writes combine/scan markers and uses
  // its own `job-board-career:` run ids. Cards only read the approved id.
  const retireCareerOverrideRuns = useCallback(async () => {
    const live = getNode(id)?.data;
    const record = live?.jobBoardCareerOverride;
    const runIds = Array.isArray(record?.retirePending) ? [...record.retirePending] : [];
    if (runIds.length === 0 || !window.electronAPI?.completeNonApiAiRun) return;
    const retired = [];
    for (const runId of runIds) {
      try {
        const result = await window.electronAPI.completeNonApiAiRun(runId);
        if (result?.cleared === true || result?.absent === true) retired.push(runId);
      } catch {
        // Stays queued; retried on the next mount or compile.
      }
    }
    if (retired.length === 0) return;
    updateGlobal(id, node => ({
      jobBoardCareerOverride: markJobBoardCareerOverrideRunsRetired(node?.data, retired),
    }));
  }, [getNode, id, updateGlobal]);

  useEffect(() => {
    // Once per mount: later retries happen before each compile/discard/clear.
    if (careerOverrideMountRetiredRef.current) return;
    careerOverrideMountRetiredRef.current = true;
    void retireCareerOverrideRuns();
  }, [retireCareerOverrideRuns]);

  const compileCareerOverride = useCallback(async ({ filePaths = [], fileNames = [], resume = false } = {}) => {
    if (data.locked || !window.electronAPI?.parseCareerData) return;
    if (careerOverrideRunRef.current || careerOverrideBusy) return;
    if (!resume) {
      const refused = filePaths.length === 0
        || filePaths.some(path => typeof path !== 'string'
          || /\.app[\\/]*$/iu.test(path)
          || !isCareerTextFileName(path));
      if (refused) {
        addToast({ title: 'Only .txt or .md files', description: CAREER_TEXT_ONLY_MESSAGE, type: 'error' });
        return;
      }
    }
    await retireCareerOverrideRuns();
    const live = getNode(id)?.data;
    let record = null;
    let manualAiRunId = null;
    if (resume) {
      const resumed = resumeJobBoardCareerOverride(live);
      if (resumed) {
        record = resumed.record;
        manualAiRunId = resumed.manualAiRunId;
        filePaths = resumed.filePaths;
        fileNames = resumed.fileNames;
      }
    } else {
      record = beginJobBoardCareerOverride(live, { nodeId: id, filePaths, fileNames });
      manualAiRunId = record?.pending?.manualAiRunId || null;
    }
    if (!record || !manualAiRunId) {
      addToast({ title: 'Career data is busy', description: 'Finish or discard the current compilation first.', type: 'info' });
      return;
    }
    updateGlobal(id, { jobBoardCareerOverride: record });
    careerOverrideRunRef.current = manualAiRunId;
    setCareerOverrideLocalRunId(manualAiRunId);
    setCareerOverrideBusy(true);
    EventLogger.log(`[JobBoard][${id}] Career override compile ${resume ? 'resumed' : 'started'}: ${fileNames.length} file(s)`);
    try {
      const reply = await window.electronAPI.parseCareerData({ filePaths, nodeId: id, manualAiRunId, importModule: 'job-board' });
      if (!reply?.success) {
        throw new Error(reply?.error || 'Career compilation did not return an approved snapshot.');
      }
      // Only the exact live run approves; a superseded completion is stale.
      const approvedNow = !!approveJobBoardCareerOverride(getNode(id)?.data, {
        careerSnapshotId: reply.careerSnapshotId,
        profileFingerprint: reply.fingerprint,
        manualAiRunId,
      });
      updateGlobal(id, node => {
        const next = approveJobBoardCareerOverride(node?.data, {
          careerSnapshotId: reply.careerSnapshotId,
          profileFingerprint: reply.fingerprint,
          manualAiRunId,
        });
        return next ? { jobBoardCareerOverride: next } : null;
      });
      if (approvedNow) {
        addToast({ title: 'Career data ready for applications and salary guidance', description: fileNames.join(', '), type: 'success' });
      } else {
        EventLogger.log(`[JobBoard][${id}] Career override result superseded; not approved`);
      }
      let retiredRun = false;
      try {
        const result = await window.electronAPI.completeNonApiAiRun?.(manualAiRunId);
        retiredRun = result?.cleared === true || result?.absent === true;
      } catch {
        retiredRun = false;
      }
      if (!retiredRun) {
        updateGlobal(id, node => ({
          jobBoardCareerOverride: queueJobBoardCareerOverrideRetire(node?.data, manualAiRunId),
        }));
      }
    } catch (error) {
      const message = error?.message || String(error || 'Failed to compile career files');
      if (message !== 'Node deleted') {
        updateGlobal(id, node => {
          const next = failJobBoardCareerOverride(node?.data, { manualAiRunId, error: message });
          return next ? { jobBoardCareerOverride: next } : null;
        });
        addToast({ title: 'Career data failed', description: message, type: 'error' });
        EventLogger.error(`[JobBoard][${id}] Career override compile failed: ${message}`);
      }
    } finally {
      if (careerOverrideRunRef.current === manualAiRunId) {
        careerOverrideRunRef.current = null;
        setCareerOverrideLocalRunId(current => (current === manualAiRunId ? null : current));
      }
      setCareerOverrideBusy(false);
    }
  }, [addToast, careerOverrideBusy, data.locked, getNode, id, retireCareerOverrideRuns, updateGlobal]);

  const handleCareerOverrideDrop = useCallback((event) => {
    const files = filesToDropPayloads(event?.dataTransfer?.files);
    void compileCareerOverride(careerFileRequest(files));
  }, [compileCareerOverride]);

  const handleCareerOverridePick = useCallback((event) => {
    const input = event?.target;
    const files = filesToDropPayloads(input?.files);
    if (input) input.value = '';
    if (files.length === 0) return;
    void compileCareerOverride(careerFileRequest(files));
  }, [compileCareerOverride]);

  const handleCareerOverrideOpenCanvasFiles = useCallback((event) => {
    event?.stopPropagation?.();
    setCareerCanvasSelections([]);
    setCareerCanvasError(null);
    setCareerCanvasOpen(true);
  }, []);

  const handleCareerOverrideToggleCanvasFile = useCallback((file) => {
    if (!file?.nodeId || !file?.filePath) return;
    setCareerCanvasSelections(current => toggleCareerCanvasFileSelection(current, file));
  }, []);

  const handleCareerOverrideImportCanvasFiles = useCallback(() => {
    // Resolve from the live canvas level at confirmation time.
    const liveFiles = canvasCareerImportCandidates(getNodes());
    const selected = selectedCareerCanvasFiles(liveFiles, careerCanvasSelections);
    if (selected.length === 0) {
      setCareerCanvasError('Select one or more .txt or .md file cards from this canvas.');
      return;
    }
    const filePaths = selected.map(file => file.filePath);
    if (filePaths.some(path => /\.app[\\/]*$/iu.test(path) || !isCareerTextFileName(path))) {
      setCareerCanvasError(CAREER_TEXT_ONLY_MESSAGE);
      return;
    }
    setCareerCanvasOpen(false);
    setCareerCanvasError(null);
    void compileCareerOverride(careerFileRequest(filePaths.map(path => ({ path }))));
  }, [careerCanvasSelections, compileCareerOverride, getNodes]);

  // A canvas document node dragged onto this Board (resolved and gated in
  // useDragCorrections) sets its career data, like the canvas-file picker.
  useEffect(() => {
    const handler = (e) => {
      if (e.detail?.hubId !== id || e.detail?.hubType !== 'jobboard') return;
      const files = (e.detail?.files || []).filter(file => typeof file?.filePath === 'string' && file.filePath);
      if (files.length === 0) return;
      void compileCareerOverride(careerFileRequest(files.map(file => ({ path: file.filePath, name: file.filename }))));
    };
    document.addEventListener('canvas-file-nodes-dropped-on-hub', handler);
    return () => document.removeEventListener('canvas-file-nodes-dropped-on-hub', handler);
  }, [compileCareerOverride, id]);

  const handleCareerOverrideResume = useCallback(() => {
    void compileCareerOverride({ resume: true });
  }, [compileCareerOverride]);

  const handleCareerOverrideDiscard = useCallback(() => {
    if (data.locked || careerOverrideRunRef.current) return;
    updateGlobal(id, node => ({ jobBoardCareerOverride: discardJobBoardCareerOverridePending(node?.data) }));
    void retireCareerOverrideRuns();
  }, [data.locked, id, retireCareerOverrideRuns, updateGlobal]);

  const handleCareerOverrideClear = useCallback(() => {
    if (data.locked || careerOverrideRunRef.current) return;
    updateGlobal(id, node => {
      const data = node?.data;
      const view = jobBoardCareerOverrideView(data, { localRunId: careerOverrideRunRef.current, locked: !!data?.locked });
      if (view.state === 'compiling') return null;
      // clear refuses while pending is 'compiling'; an interrupted compile is
      // discarded first so Clear really clears.
      const base = view.state === 'interrupted'
        ? { ...data, jobBoardCareerOverride: discardJobBoardCareerOverridePending(data) }
        : data;
      return { jobBoardCareerOverride: clearJobBoardCareerOverride(base) };
    });
    void retireCareerOverrideRuns();
    addToast({ title: 'Career data for applications cleared', description: 'Cards use their Job Search career data.', type: 'info' });
  }, [addToast, data.locked, id, retireCareerOverrideRuns, updateGlobal]);

  // Clearing Board preferences puts back the Board kept when they were first applied (boardPreferenceBaseline.js):
  // no grouping, official-posting or pay step runs again. False when it cannot, so the caller rebuilds in full.
  const restorePreferenceBaseline = useCallback(() => {
    const baseline = boardPreferenceBaseline(canvasFilePath, id);
    forgetBoardPreferenceBaseline(canvasFilePath, id);
    if (!baseline) return false;
    const boardNode = getNode(id);
    if (!boardNode || boardNode.data?.locked || combineRunRef.current) return false;
    const startedAt = Date.now();
    const liveNodes = getNodes();
    const plan = planBoardPreferenceRestore({
      baseline, liveNodes, hubId: id, deletedKeys: allDeletedKeys(boardNode.data?.dismissedJobKeys),
      isProtected: card => isProtectedJobCard(card) || isDeletedOriginCard(card) || !!getRunningApplicationDocument(card.id),
    });
    if (plan.fallback) {
      EventLogger.log(`[JobBoard] preferences cleared, kept Board not restored id=${id} reason=${plan.fallback}`);
      return false;
    }
    try {
      const originalPos = boardNode.position || { x: 0, y: 0 };
      const { newNodes: builtNodes, newEdges, scoreRangeMin, scoreRangeMax, taxonomy } = buildJobTreeNodes({
        displayedJobs: plan.rows, bucketTree: plan.bucketTree, originalPos, hubId: id,
        baseNodeId: `board-${id}-${Date.now()}`, protectedCards: plan.protectedCards,
      });
      const finalSourceCounts = finalSourceCountsOf(plan.rows);
      const finalCountryCounts = finalCountryCountsOf(plan.rows);
      const keptFilters = carryBoardFilters(boardNode.data, { scoreRangeMin, scoreRangeMax, finalSourceCounts, finalCountryCounts });
      // The kept groups give the view back: which were open, and what was placed by hand.
      const newNodes = carryBoardTreeView({ liveNodes: baseline.nodes, newNodes: builtNodes, hubId: id, hubPosition: originalPos, filter: hubCardFilter(keptFilters) });
      document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
      replaceBoardDisplayChildren({
        hubId: id, newNodes, newEdges, getNodes, clearChildren: clearBoardChildren, setNodes,
        addElements: (addedNodes, addedEdges) => {
          if (addElementsGlobally) addElementsGlobally(id, addedNodes, addedEdges, 'sibling');
          else { addNodes(addedNodes); addEdges(addedEdges); }
        },
      });
      const kept = baseline.data;
      updateGlobal(id, {
        ...kept,
        hubState: 'done',
        resultCount: plan.rows.length,
        scoreRangeMin, scoreRangeMax,
        scoreThreshold: keptFilters.scoreThreshold, sourceFilter: keptFilters.sourceFilter, countryFilter: keptFilters.countryFilter ?? null,
        jobTaxonomy: { likelihoodBands: taxonomy.likelihoodBands, salaryRanges: taxonomy.salaryRanges },
        finalSourceCounts,
        finalCountryCounts,
        mergeStats: kept.mergeStats ? { ...kept.mergeStats, resultCount: plan.rows.length } : kept.mergeStats,
        stale: false, staleReason: null, clearProvenance: null,
      });
      EventLogger.log(`[JobBoard] preferences cleared, kept Board restored id=${id} cards=${plan.rows.length} deletedLeftOut=${plan.deletedLeftOut} ms=${Date.now() - startedAt}`);
      return true;
    } catch (error) {
      EventLogger.log(`[JobBoard] preferences cleared, kept Board not restored id=${id} reason=build-failed ${String(error?.message || error).slice(0, 200)}`);
      return false;
    }
  }, [addEdges, addElementsGlobally, addNodes, canvasFilePath, clearBoardChildren, getNode, getNodes, id, setNodes, updateGlobal]);

  const preferenceOverrideView = jobBoardPreferenceOverrideView(data);
  const preferenceCheckCancellable = !data.locked && !finalizingCommittedCombine
    && (preferenceListingsReading
      || (combining && combineTrace?.phase === 'board-preferences')
      || (preferenceOverrideView.state === 'pending' && durableRecoveryActive));
  const handlePreferenceOverrideApply = useCallback(async (preferences) => {
    // The first preferences keep a copy of the Board as the searches built it, so clearing them puts it back fast.
    const boardData = getNode(id)?.data;
    if (!activeJobBoardPreferenceOverride(boardData)) {
      const baseline = captureBoardPreferenceBaseline({ hubId: id, nodes: getNodes(), data: boardData });
      if (baseline) {
        rememberBoardPreferenceBaseline(canvasFilePath, id, baseline);
        EventLogger.log(`[JobBoard] preferences kept the Board before them id=${id} cards=${baseline.nodes.filter(node => node.type === 'jobcard').length}`);
      } else forgetBoardPreferenceBaseline(canvasFilePath, id);
    }
    updateGlobal(id, node => ({ jobBoardPreferenceOverride: applyJobBoardPreferences(node?.data, preferences) }));
    await waitForRendererCommitFrame();
    return handleCombine({ preferencesJustApplied: true });
  }, [canvasFilePath, getNode, getNodes, handleCombine, id, updateGlobal]);
  const handlePreferenceOverrideClear = useCallback(async () => {
    updateGlobal(id, { jobBoardPreferenceOverride: null });
    addToast({ title: 'Board preferences cleared', description: 'Using each search’s own rules.', type: 'info' });
    await waitForRendererCommitFrame();
    const live = liveCombineInputs(id, getNodes(), getEdges());
    if (live.completed.length === 0) return { status: 'not-ready' };
    if (live.ready.length > 0 && restorePreferenceBaseline()) return { status: 'completed' };
    if (live.ready.length > 0) return handleCombine({ preferencesJustApplied: true });
    // The searches' own rules pass nothing, so the override's cards have no source left.
    document.dispatchEvent(new CustomEvent('canvas-take-snapshot'));
    const applicationCardIds = getNodes().filter(node => node?.data?.hubId === id && (isProtectedJobCard(node) || isDeletedOriginCard(node))).map(node => node.id);
    clearBoardChildren({ preserveNodeIds: applicationCardIds });
    updateGlobal(id, {
      hubState: 'done', resultCount: applicationCardIds.length, moduleCount: live.completed.length,
      scoreThreshold: 0, scoreRangeMin: 0, scoreRangeMax: 100, sourceFilter: null, countryFilter: null, jobTaxonomy: null, finalSourceCounts: {}, finalCountryCounts: {},
      combineSignature: boardInputSignature(live.completed, live.all), combineCardsSignature: boardInputSignature(live.completed, live.all, { cards: true }), combineSourceRuns: boundedCombinedSourceRuns(live.completed),
      stale: false, staleReason: null, clearProvenance: null,
    });
    return { status: 'completed' };
  }, [addToast, clearBoardChildren, getEdges, getNodes, handleCombine, id, restorePreferenceBaseline, updateGlobal]);
  const handlePreferenceOverrideCancel = useCallback(async () => {
    // Remove the trigger before stopping the run: new intake arriving during
    // cancellation must not immediately start the same preference evaluation.
    updateGlobal(id, { jobBoardPreferenceOverride: null });
    const stopped = await handleCancelRun({ suppressToast: true });
    if (stopped.status === 'failed') return stopped;
    await waitForRendererCommitFrame();
    const live = liveCombineInputs(id, getNodes(), getEdges());
    if (live.completed.length > 0 && restorePreferenceBaseline()) {
      addToast({ title: 'Preferences cleared', description: 'Board restored without dismissed cards.', type: 'info' });
      return { status: 'completed' };
    }
    // A baseline exists only for the current app session. After a restart,
    // clearing the override keeps the exact current card set instead of doing
    // a fallback rebuild that could change what is on screen.
    EventLogger.log(`[JobBoard] preference check cancelled; current Board kept id=${id} completedSources=${live.completed.length}`);
    addToast({ title: 'Preferences cleared', description: 'Check stopped; Board cards kept.', type: 'info' });
    return { status: 'completed' };
  }, [addToast, getEdges, getNodes, handleCancelRun, id, restorePreferenceBaseline, updateGlobal]);

  const careerOverrideView = jobBoardCareerOverrideView(data, { localRunId: careerOverrideLocalRunId, locked: !!data.locked });
  const careerCanvasFiles = careerCanvasOpen ? canvasCareerImportCandidates(getNodes()) : [];
  const careerCanvasFileKey = careerCanvasFiles.map(file => `${file.nodeId}\u0000${file.filePath}`).join('\u0001');

  // Keep the chooser open across harmless canvas updates, but never leave a
  // checked selection that no longer names a compatible file on this level.
  useEffect(() => {
    if (!careerCanvasOpen) return;
    const liveFiles = canvasCareerImportCandidates(getNodes());
    setCareerCanvasSelections(current => {
      const next = reconcileCareerCanvasFileSelections(current, liveFiles);
      return next.length === current.length ? current : next;
    });
  }, [careerCanvasOpen, careerCanvasFileKey, getNodes]);

  const boardRunVisible = combining || durableRecoveryActive || cancellationCleanupActive;
  // The side panel lists work in progress. A saved run waiting for its Continue
  // or Retry button runs nothing, and the Board itself says so.
  const savedRunAwaitsContinue = !combining && (!!recoveryError
    || data.manualAiResume?.pausedByUser === true || data.manualAiResume?.autoResumeEligible === false);
  const boardWorkRunning = boardRunVisible && !savedRunAwaitsContinue;
  // Status lives in the side panel, with every other module's.
  const boardProgress = normalizeProgress(finalizingCommittedCombine
    ? { label: 'Board updated — finalizing saved recovery cleanup…' }
    : combining
      ? { label: boardCombineProgressLabel({
        trace: combineTrace,
        queuedRun: data.queuedModuleRun,
        researchProgress: combineResearchProgress,
        compensationProgress,
      }) }
      : durableRecoveryActive ? { label: 'Finishing the stopped Board build…' } : null, connectedModuleIds.length);
  usePublishJobRunStatus(id, boardWorkRunning ? {
    label: 'Job Board',
    headline: boardProgress?.label || 'Processing',
    lines: [],
    pauseKeys: [`node:${id}`],
  } : null);

  return (
    <>
      {/* No OS-lane drops on the Board body (the career panel's own drop zone takes those), but a canvas-node career-file accept verdict must be allowed to paint. */}
      <HubContainer hubState={hubState} theme="blue" width={260} minHeight={hubState === 'empty' ? 150 : 100} dragHover={data.dragHover || null} dropsBlocked={data.dragHover?.kind !== 'accept'}>
      {/* Header */}
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <div className="w-7 h-7 rounded-lg bg-indigo-500/15 flex items-center justify-center shrink-0">
          <LayoutGrid size={15} className="text-indigo-300/80" />
        </div>
        <div className="min-w-0">
          <p className="text-white/80 text-xs font-semibold leading-tight">Job Board</p>
          <p className="text-white/30 text-[9px] leading-tight">Scores and shows listings as connected Job Searches send them</p>
        </div>
      </div>

      <JobBoardStreamStatus
        modules={streamStatusModules}
        summary={intakeSnapshot.summary}
        // A build that stopped on a problem says so here; nothing else shows it now.
        // Paused: the one thing to say is how to continue.
        notice={appPaused ? 'Paused.' : intakeNotice || (combining ? null : recoveryError)}
        checking={intakeChecking}
        building={combining}
        buildingLabel={boardProgress?.label || 'Updating the Board…'}
        behind={boardBehindListings && !appPaused}
        // Stopping a build keeps the cards already on screen; the new set is not finished.
        onStopBuilding={combining && !finalizingCommittedCombine && !data.locked ? () => { void handleCancelRun(); } : null}
      />

      {combining && compensationProgress?.total > 0 && (
        <p className="px-3 pb-2 text-center text-blue-300/70 text-[10px]">
          Researching pay for {compensationProgress.processed} / {compensationProgress.total} jobs…
        </p>
      )}

      <div className="px-3 pb-3">
        <JobBoardCareerOverridePanel
          nodeId={id}
          view={careerOverrideView}
          busy={careerOverrideBusy}
          onDropFiles={handleCareerOverrideDrop}
          onPickFiles={handleCareerOverridePick}
          onOpenCanvasFiles={handleCareerOverrideOpenCanvasFiles}
          onResume={handleCareerOverrideResume}
          onDiscard={handleCareerOverrideDiscard}
          onClear={handleCareerOverrideClear}
        />
        <JobBoardPreferenceOverridePanel
          view={preferenceOverrideView}
          busy={!!data.locked || boardRunVisible || preferenceListingsReading}
          applying={boardRunVisible || preferenceListingsReading}
          cancellable={preferenceCheckCancellable}
          hasSavedJobs={completedModules.length > 0}
          onApply={handlePreferenceOverrideApply}
          onClear={handlePreferenceOverrideClear}
          onCancel={() => { void handlePreferenceOverrideCancel(); }}
        />
      </div>

      {hubState === 'done' && (
        <JobBoardDoneState
          brokenSourceNotices={brokenSourceNotices ? brokenSourceNotices.split('\n') : []}
          resultCount={data.resultCount}
          closedCardCount={closedCardCount}
          belowFloorCardCount={belowFloorCardCount}
          moduleCount={data.moduleCount}
          totalIncoming={data.mergeStats?.totalIncoming || 0}
          duplicatesRemoved={data.mergeStats?.duplicatesRemoved || 0}
          preferenceFilteredSkipped={data.mergeStats?.preferenceFilteredSkipped}
          boardPreferenceChecked={data.mergeStats?.overrideChecked}
          boardPreferenceRemoved={data.mergeStats?.overrideRemoved}
          researchRemoved={data.mergeStats?.researchRemoved}
          locationPostingsCollapsed={data.mergeStats?.locationVariantPostingsCollapsed}
          locationVariantGroups={data.mergeStats?.locationVariantGroups}
          stale={stale}
          staleReason={staleReasonText}
          canReplaceWithEmpty={canReplaceWithEmpty}
          locked={!!data.locked}
          scoreThreshold={data.scoreThreshold ?? (data.scoreRangeMin ?? 0)}
          setScoreThreshold={setScoreThreshold}
          scoreRangeMin={data.scoreRangeMin ?? 0}
          scoreRangeMax={data.scoreRangeMax ?? 100}
          sourceFilter={data.sourceFilter || null}
          toggleSourceFilter={toggleSourceFilter}
          countryFilter={data.countryFilter || null}
          toggleCountryFilter={toggleCountryFilter}
          countryCounts={openCountryCounts}
          sourceCounts={openSourceCounts}
          showReviewCards={data.showReviewCards !== false}
          setShowReviewCards={setShowReviewCards}
          onRecombine={() => handleCombine()}
          // A reserve that comes in on the next automatic rebuild needs no notice.
          reserveCount={Number(data.reserveJobCount) > 0 && !autoFillBringIn ? Number(data.reserveJobCount) : 0}
          recombineBlockedReason={combining ? 'combining' : durableRecoveryActive ? 'recovery' : cancellationCleanupActive ? 'stopping' : null}
          onClear={handleClear}
          combining={combining}
          officialPostingRefreshing={officialPostingRefreshing}
          officialPostingProgress={officialPostingProgress}
          onRefreshOfficialPostings={boardRunVisible ? null : refreshOfficialPostings}
          onRetryIncompleteOfficialPostings={boardRunVisible ? null : retryIncompleteOfficialPostings}
          incompleteOfficialLookups={incompleteOfficialLookups}
          onCancelOfficialPostingRefresh={cancelOfficialPostingRefresh}
          onRerunStage={boardRunVisible ? null : startStageRerun}
          onCancelStageRerun={cancelStageRerun}
          stageRerunning={stageRerunning}
          stageRerunProgress={stageRerunProgress}
          salaryNeedsRefresh={salaryNeedsRefresh}
        />
      )}
      </HubContainer>

      {careerCanvasOpen && (
        <CareerCanvasFileImportDialog
          files={careerCanvasFiles}
          selectedSelections={careerCanvasSelections}
          onToggle={handleCareerOverrideToggleCanvasFile}
          onClose={() => setCareerCanvasOpen(false)}
          onImport={handleCareerOverrideImportCanvasFiles}
          importDisabled={careerCanvasSelections.length === 0 || !careerOverrideView.canImport || careerOverrideBusy}
          title="Career data for applications"
          description="Select .txt or .md career files on this canvas. They are compiled for this board's application bundles only."
          importLabel="Compile for applications"
          errorMessage={careerCanvasError}
        />
      )}

      {emptyReplacementPrompt && (
        <ConfirmDialog
          title="Clear stale board results?"
          message={`The completed scored searches have no current jobs. This will remove ${emptyReplacementPrompt.resultCardCount} board-owned result card${emptyReplacementPrompt.resultCardCount === 1 ? '' : 's'} and ${emptyReplacementPrompt.resultGroupCount} board-owned group${emptyReplacementPrompt.resultGroupCount === 1 ? '' : 's'}. Undo restores them.`}
          confirmLabel="Clear stale results"
          cancelLabel="Keep stale results"
          variant="warning"
          onConfirm={confirmEmptyReplacement}
          onCancel={cancelEmptyReplacement}
        />
      )}
    </>
  );
});
