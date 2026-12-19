import { filterAppliedListings } from '../../../../../shared/src/utils/applicationBundleIdentity.js';
import { describeJobCollectionLimits, normalizeJobCollectionLimits, resolveJobsPerPlatform } from '../../../../../shared/src/utils/jobCollectionLimits.js';
import { collectionScopeCaveatsFromCompletedManifestSources, collectionScopeCaveatsFromSourceResults, hydrateCollectionScopeCaveatsIntoSourceResults } from '../../../../../shared/src/utils/jobCollectionScopeCaveats.js';
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { splitPassMemberId } from '../../../../../shared/src/utils/jobSearchPasses.js';
import { resumedFinishedSourceProgressEvents } from './resumedSourceProgress.js';
import { filterNonEnglishJobsInSlices, summarizeJobLanguages } from '../../../../../shared/src/utils/jobLanguage.js';
import { noteMainStep } from '../../../../../shared/electron/ipc/perfDiagnostics.js';
import { describeLocationTreatment, filterProvablyOutsideCountryScope, normalizeLocationInput, summarizeLocationAdherence, summarizeLocationAdherenceByPlace } from '../../../../../shared/src/utils/jobLocation.js';
import { getEnabledJobSourceIds, getRunnableJobSourceIds } from '../../../../../shared/src/utils/jobPlatformSelection.js';
import { reconcileGlassdoorSalaryFromDescription } from '../../../src/utils/jobSalaryReconciliation.js';
import { normalizeJobSearchInitialLookbackDays } from '../../../../../shared/src/utils/jobSearchDateWindow.js';
import { getJobSourceCountryPolicy } from '../../../../../shared/src/utils/jobSourceCountryScope.js';
import { JOB_SEARCH_TEST_MODE } from '../../../../../shared/src/utils/jobSourceScope.js';
import { normalizeJobsMarkup, repairJobsMojibake } from '../../../../../shared/src/utils/textEncoding.js';
import { dicePostedBucket, enrichDiceDescriptions, jobRelevanceEvidence } from '../../extractors/apiExtractors.js';
import { diceRowsToRead } from '../diceTeaserRefresh.js';
import { fetchIndeedListingsBrowser as fetchIndeedListingsBrowserForRun, indeedHostForLocation } from '../../extractors/indeedBrowser.js';
import { logger } from '../../../../../shared/electron/logger.js';
import { ensurePlatformProfileWaiting, profileLabel, withProfileLock } from '../../../../../shared/electron/ipc/platformProfiles.js';
import { httpSourceSlotKey, siteWaitProgress, withScrapeSlot } from '../../../../../shared/electron/ipc/scrapeSlots.js';
import { runInScrapeCall } from '../../../../../shared/electron/ipc/browser/manualScraper/scrapeState.js';
import { createSiteGroupRunner, groupIndeedPlanByHost, groupTasksByHost, mergeIndeedHostResults } from './browserSiteGroups.js';
import { sealCoordinatorPausedRunParent } from './coordinatorPauseSeal.js';
import { invalidatePlatformSessionStatus, readStatusCache, runPlatformLoginFlow, waitForPendingPlatformVerification } from '../../../../../shared/electron/ipc/accounts.js';
import { openCaptchaResolveWindow, openNativeIndeedChallengeWindow } from '../../../../../shared/electron/ipc/browser/authWindows.js';
import { createInRunSolveGate, requestInRunSolve } from '../../../../../shared/electron/ipc/jobs/inRunSolve.js';
import { solveSiteFor } from './solveSiteFolder.js';
import { manualSourceProfileBusyResult, scrapeManualSources } from '../browser/manualScraper.js';
import { acquireCanvasRecoveryRead } from '../../../../../shared/electron/ipc/canvasRecoveryPaths.js';
import { currentJobAnalysisOperationAuthority, jobAnalysisOperationAuthorityReceipt, withCurrentJobAnalysisOperationAuthority } from '../../../../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { parsePostedDate } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { normalizeJobPreferencePlan, screenJobRolesByTitle } from '../../../../../shared/electron/ipc/jobPreferences.js';
import { createListingStreamEmitter, sendListingsToStream } from './listingStreamEmitter.js';
import { createCoordinatorSavingsRecorder, withWalkWindowHours } from './coordinatorSavings.js';
import { compactSearchResult } from './searchResultPayload.js';
import { createSearchResultTransfer, takeSearchResultJobsChunk } from './searchResultTransfer.js';
import { archiveDetailReusePlatforms, createListingArchiveRun } from './listingArchive.js';
import { archiveCoveragePlatforms, createCoverageRun } from './listingCoverage.js';
import { admitCoordinatorRequest, admitCoordinatorSnapshots, buildCoordinatorContext, rowKeyOf, applyMemberSettingsDrops, coordinatorHistoryHook, coordinatorManifestArgs, anyMemberKeepsCountry, coordinatorSeenListingMatcher, coordinatorShownElsewhereMatcher, anyMemberHasExplicitCap, memberStatesForJob, recordCoordinatorRunVerdicts, coordinatorRefusal, foldDuplicateOutcomes, memberOutcomeFor, pairSourceEligibility, restrictPlanToEligible, createPairProvenanceIndex, screenRowsByTitleGroup, stampPairProvenance, suggestMemberQueryRewordings } from './coordinatorRun.js';
import { createStagedRowCombiner } from './stagedRepeats.js';
import { memberRunInputs } from '../../../../../shared/src/utils/jobCoordinatorPlan.js';
import { sanitizeCoordinatorMembers } from '../../../../../shared/electron/ipc/jobRunStaging.js';
import { jobListingStreamRoot } from '../../../../../shared/electron/ipc/sharedAppData.js';
import { runJobListingStreamMaintenance } from '../../../../../shared/electron/ipc/jobListingStream.js';
import { PAGE_TITLE_SCREEN_SOURCE_IDS, createPageTitleScreen, offTargetQueries, offTargetQueryLogLine, offTargetQueryWarning, suggestQueryRewordings } from '../../../../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { getJobRoleScreenVerdictStore } from '../../../../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { activateRunForResume, clearRunWithResult, collectionCompletedAtForManifest, computeResumeStartPagesByQuery, finishRunWithSavedListings, isJobRunAutomaticRecoveryEligible, isRunCollectionFinishedWithSavedListings, markProviderGathered, markSourceStatus, normalizeJobRunProfileFingerprint, pauseRunForManualResume, readRunManifest, readRunState, readRunSummary, rebindRunOperationAuthority, recordSourcePage, setStage as setJobRunStage, startRun as startJobRun } from '../../../../../shared/electron/ipc/jobRunStaging.js';
import { SOURCE_HEALTH_WARNING_CODE, assessSourceHealth, descriptionsNotFetchedWarning, sourceHealthWarning } from '../../../../../shared/electron/ipc/jobSourceHealth.js';
import { finalizeDisplayedJobsHistory } from '../../../../../shared/electron/ipc/jobsHistory.js';
import { coordinatorSeenMatcher, loadCoordinatorHistory } from '../../../../../shared/electron/ipc/jobCoordinatorHistory.js';
import { callLLMText } from '../../../../../shared/electron/ipc/llm.js';
import { loadAppliedListingKeys } from '../../../../../shared/electron/ipc/savedApplicationReceipts.js';
import { findOfficialPostingTextForCard } from '../../../../../shared/electron/ipc/officialPostingStore.js';
import { boardClosedSetAside } from '../../../../../shared/electron/ipc/officialPostingBoardClosed.js';
import { getVerificationSnapshot, markManualSolveRequired, orderBrowserSources, recordVerificationOutcome, resetManualSolveTracking, wasManualSolveRequired } from '../../../../../shared/electron/ipc/scrapeVerification.js';
import { CANCEL_CAUSE_LABELS, CHECKPOINT_PRESERVING_ABORT_CAUSES, JobOperationSupersededError, claimExactJobRunExecution, isJobOperationSupersededError, normalizeCareerSnapshotIdentifier, requireSavedJobRecoveryCanvas, shouldDiscardJobRunAfterAbort } from '../../../../../shared/electron/ipc/jobs/analysisStore.js';
import { describeSearchRequestContext } from './searchRequestParameters.js';
import { abortableDelay, authoritativeFreshJobSearchWindow, buildAlreadyReadHook, buildJobTasks, completedJobSourceIds, effectiveJobSearchWindow, enrichLinkedInDescriptionsLocked, getEgressIp, glassdoorPostedBucket, indeedNativeLoginResumeState, listWalkStoppedByPageError, listWalkStoppedByProviderBlock, manualAiPreSearchRecoveryWindow, narrowJobSearchSourceWindows, narrowKnownQueryWindows, queryWalkWindow, runCooldownProbe, selectIndeedResumePlan, walkerAlreadyReadTest, withFreshManualScraperTelemetry } from './collection.js';
import { reconcileSearchFunnel, validateExactResumeRun } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { ACTIVE_SOURCE_IDS, ACTIVE_SOURCE_ID_SET, BROWSER_SCRAPE_ORDER, EXACT_RESUME_PROVIDER_ONLY_SOURCE_IDS, JOB_SOURCE_DISPLAY_NAMES, WALK_GUARD_WARNING_CODE, acceptProviderSearchResults, boundedDedupProvenance, boundedRecoveryBlockedUrls, canRecoverGatheredRunDirectly, capPlatformJobsAfterWindow, dedupByTitleCompany, extractExecutedGoogleQueryStrings, filterJobsByDescriptionEvidence, filterJobsByDescriptionEvidenceInSlices, planRunCarryOver, browserQueryProgress, getCompletedQueriesFromDetail, getEffectiveSourceWarning, getQueryProgressTotal, hasResolvedJobDescription, stagedReadKeysForResume, createReadElsewhereRegistry, glassdoorCardSalaryCarryover, preferDescribedRows, jobSourceAuthPreflightScope, jobSourceRecoveryDisposition, linkedInBrowserUnavailableWarning, linkedInShortDescriptionWarning, linkedInWalkComplete, listingReadProgress, listingsReadElsewhere, stagedUnreadQueryIndexes, mergeJobSourceCollectionCap, orderedBlockedManualSourceUrls, reconcileTitleRelevanceFunnel, refreshManualSourceUrlIndex, sanitizeWalkGuards, synthScrapeWarning, walkGuardWarning } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';
import { clearLinkedInCeiling, jobsTelemetry, linkedinCeiling, rememberLinkedInCeiling, stampIndeedLoginConfirmed } from '../../../../../shared/electron/ipc/jobs/state.js';
import { canWriteJobResolveTelemetry, nativeChallengeTerminalDisposition, indeedPreflightObservationNote, indeedWarningRequiresManualVerification, recordHistoryWrite, recordJobSourceDispatch, recordJobSourceProgress, recordJobsSourceScope, recordLinkedinEnrichPass, restoreJobsTelemetryIfCurrentRun, syncIndeedSessionStatusFromScrape } from '../../../../../shared/electron/ipc/jobs/telemetry.js';
import { startRunTelemetry } from '../../../../../shared/electron/bigquery/runTelemetry.js';
import electronPkg from 'electron';

const { shell } = electronPkg;

// One results page asks the saved-posting store about its cards at most this
// many at a time, and the whole page's lookup is abandoned after this long.
const PREFILL_CONCURRENCY = 4;
const PREFILL_TIMEOUT_MS = 2500;

/**
 * Saved employer posting text for the cards of one results page (S9):
 * Map(card index → { text, record }) for the cards whose own posting is already
 * in the store at a full-text level and whose text is long enough to score.
 * Read-only. A slow store ends the lookup after PREFILL_TIMEOUT_MS with nothing
 * prefilled for that page, so it can never stall a walk.
 */
export async function prefillCardsFromOfficialPostings(cards, sourceId, { store, find = findOfficialPostingTextForCard, timeoutMs = PREFILL_TIMEOUT_MS, concurrency = PREFILL_CONCURRENCY } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const found = new Map();
  if (list.length === 0) return found;
  let expired = false;
  let timedOut = false;
  let timer = null;
  const lookup = (async () => {
    let next = 0;
    const worker = async () => {
      while (!expired) {
        const index = next++;
        if (index >= list.length) return;
        const card = list[index]?.source ? list[index] : { ...list[index], source: sourceId };
        try {
          const hit = await find(card, store ? { store } : {});
          if (!hit || expired) continue;
          const candidate = { ...card, snippet: hit.text, descriptionSource: 'employer-posting' };
          if (hasResolvedJobDescription(candidate)) found.set(index, hit);
        } catch { /* a lookup fault is no prefill for that card */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), list.length) }, worker));
  })();
  const timeout = new Promise(resolve => { timer = setTimeout(() => { expired = true; timedOut = true; resolve(); }, timeoutMs); });
  try { await Promise.race([lookup, timeout]); } finally { clearTimeout(timer); expired = true; }
  return timedOut ? new Map() : found;
}

// "Finish with saved listings" note for one deliberately-unfinished source.
// A source whose manifest already said `blocked` had stopped on a block or an
// extractor error earlier in the run, which is a different fact from a source
// that was simply still pending. Never `block` severity: the person chose to
// finish, so neither note may gate the run or the card.
export function finishedWithSavedSourceWarning(priorStatus) {
  if (priorStatus === 'blocked') {
    return {
      code: 'collection-finished-after-source-failure',
      severity: 'warn',
      evidence: 'This source had already stopped on a block or error earlier in this run; collection was then deliberately finished with saved listings, so it was not retried.',
      suggestion: 'Solve or retry this source in a later Job Search to collect its listings.',
    };
  }
  return {
    code: 'collection-finished-with-saved-listings',
    severity: 'info',
    evidence: 'Provider collection was deliberately stopped; this source was not resumed.',
    suggestion: 'Run a later full Job Search to collect the remaining source coverage.',
  };
}

export function registerSearchHandlers(ctx) {
  const { handleSafe, resolveRequiredPinnedCareerInputForHandler, runHttpSources, beforeSearchStageWrite, afterSearchProviderResult, settleScrapedRowsForScoring } = ctx;
  handleSafe('get-search-result-jobs-chunk', async (event, { token, offset } = {}) => (
    takeSearchResultJobsChunk(event.sender?.id, token, offset)
  ));
  // In-run Solve: hands a Solve click to a blocked source waiting inside a
  // still-running gather. Separate from the post-gather resolve/resume handlers.
  handleSafe('solve-job-source-in-run', async (_event, { canvasFilePath, nodeId, jobRunId, sourceId, autoSolve = false } = {}) => {
    const text = value => typeof value === 'string' && value.trim() !== '';
    if (!text(canvasFilePath) || !text(nodeId) || !text(jobRunId) || !text(sourceId)) return { accepted: false, reason: 'invalid' };
    logger.info(`[Jobs][${nodeId}] in-run solve requested for ${sourceId}`);
    const outcome = await requestInRunSolve({ nodeId, runId: jobRunId, sourceId, autoSolve });
    logger.info(`[Jobs][${nodeId}] in-run solve for ${sourceId}: ${outcome?.accepted ? (outcome.outcome || 'settled') : (outcome?.reason || 'refused')}`);
    return outcome;
  });
  // ── Search Jobs (Multi-Source Phase 2) ────────────────────────────────────
  handleSafe('search-jobs', async (event, { queries: rawQueries, nodeId, careerSnapshotId, operationAuthority = null, lastCompletedRunAt = null, initialLookbackDays = null, searchWindow: requestedSearchWindow = null, sourceSearchWindows = null, sourceKnownQueryWindows = null, canvasFilePath, preferredLocation, rawLocation, collectionLimits, enabledSourceIds, jobPreferences = '', jobPreferencePlan = null, jobPreferencesInterpretation = null, countryScope = '', resume = false, resumeRunId = null, finishWithStaged = false, providerPhaseOnly: requestedProviderPhaseOnly = false, profileFingerprint = null, manualAiPreSearchRecovery = null, sourceFinishedQueries = null, sourceReadKeys = null, sourceOwedKeys = null, memberReadKeys = null, runOrigin, profileInputMode, members = null, queryLocations = null, queryCountries = null, queryMembers = null, compactResult = false }, signal) => {
    // Every scrape is a Coordinator run (coordinatorRun.js): a request without `members` is refused.
    const coordinator = admitCoordinatorRequest({ members, queries: rawQueries, queryLocations, queryCountries, queryMembers });
    if (coordinator.refusal) {
      // A resume or finish from a card that is not a Coordinator cannot be served here. Its checkpoint and saved
      // listings are untouched; say so instead of reading like a failed scrape.
      if ((resume || finishWithStaged) && coordinator.refusal.error === 'coordinator-required') {
        return { ...coordinator.refusal, checkpointKept: true, message: 'Searches now start from a Job Search Coordinator. This saved search was not changed and its saved listings were kept.' };
      }
      return coordinator.refusal;
    }
    let memberCtx = coordinator.ctx;
    ({ preferredLocation, countryScope, jobPreferences, jobPreferencePlan, jobPreferencesInterpretation, collectionLimits, enabledSourceIds } = coordinator.overrides);
    // Provider collection deliberately has no raw profile argument.  Still
    // validate the pinned approved snapshot at this final admission boundary:
    // a deleted/replaced snapshot cannot keep an old query bundle running.
    // Every state-changing provider admission, including Resume, must carry
    // an approved v5 snapshot. Legacy sidecars remain readable for migration
    // diagnostics but cannot be resumed or replaced through preload IPC.
    requireSavedJobRecoveryCanvas(canvasFilePath);
    const authorityReceipt = jobAnalysisOperationAuthorityReceipt(operationAuthority);
    if (!authorityReceipt || authorityReceipt.semanticBase.careerSnapshotId !== careerSnapshotId
      || !await currentJobAnalysisOperationAuthority({ canvasFilePath, hubId: nodeId, ...authorityReceipt })) {
      return { success: false, operationSuperseded: true, jobs: [] };
    }
    // The career read is deliberately after the first receipt admission. A
    // stale caller must not even start snapshot I/O, and a replacement while
    // reading the pin is rechecked before diagnostics or staging are touched.
    const refused = await admitCoordinatorSnapshots(memberCtx, resolveRequiredPinnedCareerInputForHandler, careerSnapshotId);
    if (refused) return coordinatorRefusal(refused);
    let searchSuperseded = false;
    let ownPipelineStartedAt = null;
    let pipelineFailure = null;
    // One counts-only BigQuery row for this call, queued in the finally (runTelemetry.js).
    const runTelemetry = startRunTelemetry({ logger });
    const searchIsCurrent = async () => currentJobAnalysisOperationAuthority({
      canvasFilePath,
      hubId: nodeId,
      ...authorityReceipt,
    });
    const assertSearchCurrent = async () => {
      if (await searchIsCurrent()) return;
      searchSuperseded = true;
      throw new JobOperationSupersededError();
    };
    const searchSupersededResult = () => ({ success: false, operationSuperseded: true, jobs: [] });
    if (!await searchIsCurrent()) return searchSupersededResult();
    const recoveryLease = await acquireCanvasRecoveryRead(canvasFilePath);
    canvasFilePath = recoveryLease.canvasFilePath || canvasFilePath;
    const exactExecution = resume === true && typeof resumeRunId === 'string' && resumeRunId
      ? claimExactJobRunExecution(canvasFilePath, nodeId, resumeRunId)
      : null;
    if (exactExecution && exactExecution.ok !== true) {
      recoveryLease.release();
      return {
        success: false,
        recoveryInProgress: true,
        error: 'This exact saved Job Search is already resuming in another window.',
      };
    }
    let flushHeldMemberOutcomes = null; // Coordinator outcomes held for the late dedups; see the finally.
    // Writes the run's last listing-stream status once the stream exists; see the outer catch.
    let endListingStream = null;
    let listingStreamEnded = false;
    // Closes the run-start steps still waiting when the call ends; see the finally.
    let closeStartSteps = null;
    try {
    if (!await searchIsCurrent()) return searchSupersededResult();
    if (ACTIVE_SOURCE_IDS.length === 0) {
      return { success: false, error: 'No active job sources configured for job search test mode.' };
    }
    // A Coordinator run's pairs stay index-aligned to its queries; a resume replaces them.
    let queries = memberCtx.queries;
    // A zero-length bundle is never a runnable search, and failing here is the
    // only place that catches it for every source at once. The whole-feed
    // sources (RemoteOK, WeWorkRemotely) are not keyword-queried server-side —
    // they fetch the entire feed and admit rows by matching them against these
    // queries — so with no queries their admission guard is false for every row
    // and ~190 arbitrary postings would flow into dedup, seen-history and LLM
    // scoring. The browser sources would meanwhile scrape a blank query. The
    // permissive default inside the feed filter is correct for its other
    // callers, so the boundary is fixed here rather than there.
    if (queries.length === 0) {
      const error = 'No search queries were produced for this run. Set a target role, or re-run query generation, then search again.';
      return { success: false, noQueries: true, error };
    }
    // Avoid repainting global diagnostics for any unfinished run. `startRun`
    // below remains the authoritative, locked check; this is only a read-only
    // fast path. A same-hub checkpoint is just as protected as a foreign one:
    // a fresh scan would otherwise truncate its staged ledger and make Resume
    // indistinguishable from a restart.
    const recoveredPreSearchWindow = runOrigin === 'manual-ai-resume'
      ? manualAiPreSearchRecoveryWindow(manualAiPreSearchRecovery, requestedSearchWindow)
      : null;
    if (runOrigin === 'manual-ai-resume' && !recoveredPreSearchWindow) {
      return {
        success: false,
        manualAiRecoveryInvalid: true,
        error: 'This saved job-search recovery could not verify its original search window. It was kept; use Clear career data before choosing a new window.',
      };
    }
    if (!resume && canvasFilePath) {
      const existing = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
      if (existing?.incomplete) {
        const ownerNodeId = existing.manifest?.inputs?.nodeId || null;
        const ownerLabel = ownerNodeId
          ? `Job Search hub ${ownerNodeId}`
          : 'an older Job Search run with an unknown owner';
        const sameHub = ownerNodeId === nodeId;
        // A Coordinator run met a checkpoint a single Job Search saved on its own: that one can only
        // be finished with its saved listings or discarded, on its own card.
        const orphanSoloOwner = !sameHub && !!ownerNodeId
          && !(Array.isArray(existing.manifest?.inputs?.members) && existing.manifest.inputs.members.length > 0);
        const error = sameHub
          ? 'This Job Search has an unfinished saved checkpoint. Resume it or finish with its saved listings; use Clear career data only if you intentionally want to remove it.'
          : orphanSoloOwner
            ? `${ownerLabel} has an unfinished checkpoint from before Coordinators. Finish it with its saved listings or discard it on its own card before running this Coordinator.`
            : `${ownerLabel} has unfinished recovery data. Resume it from its owning card before starting another search here.`;
        logger.warn(`[Jobs][${nodeId}] ${error}`);
        return {
          success: false,
          stagingConflict: true,
          ...(recoveredPreSearchWindow ? { manualAiRecoveryConflict: true } : {}),
          sameHub,
          ownerNodeId,
          ownerUnknown: !ownerNodeId,
          error,
        };
      }
    }
    // Fresh searches validate the renderer-frozen boundary against the same
    // server-side policy. Keeping the prior local day's exact result handles a
    // run whose preparation crossed midnight without accepting an arbitrary
    // widened window. stale maxAgeDays remains legacy-resume compatibility.
    const normalizedInitialLookbackDays = normalizeJobSearchInitialLookbackDays(initialLookbackDays);
    let activeSearchWindow = recoveredPreSearchWindow
      || authoritativeFreshJobSearchWindow(
        lastCompletedRunAt,
        normalizedInitialLookbackDays,
        requestedSearchWindow,
      );
    const appliedInitialLookbackDays = !resume
      && !recoveredPreSearchWindow
      && activeSearchWindow.completionTimestamp == null
      ? normalizedInitialLookbackDays
      : null;
    let ageDays = activeSearchWindow.providerLookbackDays;
    // Per-platform windows may only NARROW the run window. A recovered run's members froze
    // their per-platform windows with the run, and narrowing never widens the recovered window.
    let activeSourceSearchWindows = narrowJobSearchSourceWindows(sourceSearchWindows, activeSearchWindow);
    // Queries already searched on a platform walk their own narrower window (collection.js
    // only ever shortens a walk with it); not persisted, a resume may walk wider.
    const knownQueryWindowsBySource = narrowKnownQueryWindows(sourceKnownQueryWindows, activeSearchWindow);
    const sourceWindowFor = (sourceId) => (
      activeSourceSearchWindows && Object.hasOwn(activeSourceSearchWindows, sourceId)
        ? activeSourceSearchWindows[sourceId]
        : activeSearchWindow
    );
    const ageDaysFor = (sourceId) => {
      const sourceDays = Number(sourceWindowFor(sourceId)?.providerLookbackDays);
      return Number.isFinite(sourceDays) && sourceDays > 0 ? sourceDays : activeSearchWindow.providerLookbackDays;
    };
    const postedSinceFor = (sourceId) => {
      const boundary = Number(sourceWindowFor(sourceId)?.startTimestamp);
      return Number.isFinite(boundary) ? boundary : activeSearchWindow.startTimestamp;
    };
    // Plain-object maps for the per-platform option builders (empty when the run
    // has no per-source windows, which restores the historic single window).
    const ageDaysBySource = () => Object.fromEntries(
      Object.entries(activeSourceSearchWindows || {}).map(([id, window]) => [id, window.providerLookbackDays]),
    );
    const postedSinceBySource = () => Object.fromEntries(
      Object.entries(activeSourceSearchWindows || {}).map(([id, window]) => [id, window.startTimestamp]),
    );
    // Coverage gap lowering (listingCoverage.js, every platform off by default): the days a platform's walk actually
    // covers. It only ever shortens the walk; every member-facing window above stays the request's own.
    let coverageWalk = { horizonBySource: {}, postedSinceBySource: {} };
    const walkAgeDaysFor = (sourceId) => coverageWalk.horizonBySource[sourceId] ?? ageDaysFor(sourceId);
    const walkPostedSinceFor = (sourceId) => coverageWalk.postedSinceBySource[sourceId] ?? postedSinceFor(sourceId);
    // One request for several queries (Indeed's launcher takes one lookback) uses the widest of
    // their own windows, and the source walk when any of them is new: it never widens.
    const walkAgeDaysForQueries = (sourceId, queryTexts) => {
      const platform = walkAgeDaysFor(sourceId);
      const texts = Array.isArray(queryTexts) ? queryTexts : [];
      if (texts.length === 0) return platform;
      return Math.max(...texts.map(text => queryWalkWindow(knownQueryWindowsBySource, sourceId, text, platform, null).days));
    };
    const walkAgeDaysBySource = () => ({ ...ageDaysBySource(), ...coverageWalk.horizonBySource });
    const walkPostedSinceBySource = () => ({ ...postedSinceBySource(), ...coverageWalk.postedSinceBySource });
    let activeJobPreferences = typeof jobPreferences === 'string' ? jobPreferences.slice(0, 4000) : '';
    let activeJobPreferencePlan = normalizeJobPreferencePlan(jobPreferencePlan || jobPreferencesInterpretation);
    const normalizedRunOrigin = resume
      ? 'crash-resume'
      : (['initial', 'manual-ai-resume'].includes(runOrigin) ? runOrigin : 'unknown');
    const normalizedProfileInputMode = ['fresh-files', 'stored-profile'].includes(profileInputMode)
      ? profileInputMode
      : 'unknown';
    const normalizedProfileFingerprint = normalizeJobRunProfileFingerprint(profileFingerprint);
    let normalizedCollectionLimits = normalizeJobCollectionLimits(collectionLimits);
    // Hub-level source selection is an allow-list. Intersect it with the
    // environment's test scope; server-side normalization makes a renderer
    // bypass unable to query a platform the user disabled. Unsafe platforms
    // remain persisted as a preference but are excluded until their settings
    // become safe again.
    // Do not derive the current UI's source breadth until an explicit recovery
    // token has been checked below. Its manifest owns the only legal breadth;
    // a missing token must return before the fresh-selection path is even
    // considered.
    let activeSourceIds = null;
    const location = String(preferredLocation || '').trim();
    // A fresh request can still lose the durable-manifest ownership race below.
    // Keep the incumbent telemetry intact until that claim succeeds: otherwise
    // a rejected hub B would make a still-valid hub A's Solve look stale.
    const priorJobsTelemetry = { ...jobsTelemetry };
    recordJobsSourceScope(nodeId, event.sender?.id ?? null);
    // Reset per-run state at search START, not at search end — a paste or captcha
    // resolve can arrive mid-run (before the search result returns), and resetting
    // at the end would wipe those records before the bug report reads them.
    // Search/scoring are process-global too. Leaving their prior values in place
    // until the new run reaches those stages lets a mid-run report combine the
    // current pipeline token with the previous funnel, and a terminal zero run
    // never reaches scoring to overwrite the old record at all.
    jobsTelemetry.search = null;
    jobsTelemetry.searchIntent = null; // re-stamped below once this run's inputs are resolved
    jobsTelemetry.scoring = null;
    jobsTelemetry.preferences = null; // scoped to this run, same reasoning as resolves below
    jobsTelemetry.scoringHeartbeat = null;
    jobsTelemetry.resolves = {};
    jobsTelemetry.resumeAttempts = {}; // scoped to this run, same reasoning as resolves above
    jobsTelemetry.compensation = null; // scoped to this run, same reasoning as resolves above
    jobsTelemetry.sourceBlockedUrls = {}; // sourceId → [url, ...] for blocked-source solve
    // Fresh per-source event trail for this run (survives source-card deletion).
    jobsTelemetry.sourceEvents = {};
    jobsTelemetry.sourceEventsT0 = Date.now();
    // Allocate a correlation token before any preflight can emit progress. A
    // crash-resume replaces this with its durable manifest token below.
    const initialRunStartedAt = Date.now();
    let activeRunId = `${nodeId || 'job'}-${initialRunStartedAt}`;
    jobsTelemetry.pipeline = {
      phase: 'preparing-sources',
      startedAt: jobsTelemetry.sourceEventsT0,
      ts: jobsTelemetry.sourceEventsT0,
      active: true,
      pendingSources: [],
      lastSource: null,
      runOrigin: normalizedRunOrigin,
      profileInputMode: normalizedProfileInputMode,
      runId: activeRunId,
    };
    ownPipelineStartedAt = jobsTelemetry.pipeline.startedAt;
    jobsTelemetry.linkedinEnrich = []; // fresh egress-IP trail per run (see definition)
    jobsTelemetry.linkedinCooldown = null; // fresh cooldown-probe result per run
    jobsTelemetry.history = null;
    // The stamp above marks a run live from its first instruction, so every exit
    // that happens BEFORE the gather's own catch (line ~2321) has to retire it —
    // otherwise a bug report taken afterwards renders a phantom '🔄 active'
    // preparing-sources stage for a search that never ran. `reason` is the
    // verbatim message handed back to the renderer (an observation, not a cause).
    const retirePipeline = (phase, reason) => {
      jobsTelemetry.pipeline = {
        ...(jobsTelemetry.pipeline || {}),
        phase,
        ts: Date.now(),
        active: false,
        pendingSources: [],
        error: String(reason ?? '').slice(0, 240),
      };
    };
    // Preflight I/O runs before the gather's guarded block; a throw here would
    // otherwise escape through handleSafe with the pipeline still marked active.
    const preflight = async (label, fn) => {
      try {
        return await fn();
      } catch (error) {
        retirePipeline('preflight-failed', `${label}: ${error?.message || error}`);
        throw error;
      }
    };
    // The internal signal stops/drains the sibling branch when a fatal shared
    // durability failure occurs. It also guarantees a real AbortSignal when
    // the caller did not provide one. Set up before any pre-dispatch wait, so a
    // Pause during one is heard there (a stream write once held a run 87 s
    // before its first platform, and Stop could not interrupt it).
    const pipelineAbort = new AbortController();
    const combinedSignal = AbortSignal.any([pipelineAbort.signal, signal].filter(s => s instanceof AbortSignal));
    // Whether this run's checkpoint is on disk yet (a resume found one; a fresh
    // run made one). Before that, an abort has no checkpoint of its own to
    // pause or remove, and must not touch another run's.
    let checkpointOwned = false;
    // Resolves (to undefined) as soon as the run is aborted, whichever comes
    // first. Only for side reads and writes the run can abandon: never an
    // authority transaction. The caller checks throwIfSearchAborted() next.
    let abortHeard = null;
    const untilAborted = (promise) => {
      Promise.resolve(promise).catch(() => {});
      abortHeard ||= new Promise(resolve => {
        if (combinedSignal.aborted) resolve();
        else combinedSignal.addEventListener('abort', () => resolve(), { once: true });
      });
      return Promise.race([promise, abortHeard.then(() => undefined)]);
    };
    // What the run waited on before its first platform started, in order (the
    // bug report shows it): fixed step codes, when each began, and how long it
    // took (null while still waiting).
    const startSteps = [];
    const stampStartSteps = () => {
      const pipeline = jobsTelemetry.pipeline;
      // In place: the stamps that follow copy the pipeline forward, and the
      // final stamp in the finally compares the object it read.
      if (pipeline && ownPipelineStartedAt != null && pipeline.startedAt === ownPipelineStartedAt) {
        pipeline.startSteps = startSteps.map(step => ({ ...step }));
      }
    };
    const startStep = (name) => {
      if (startSteps.length >= 16) return null;
      const step = { name, at: Date.now(), ms: null };
      startSteps.push(step);
      stampStartSteps();
      return step;
    };
    const endStep = (step, outcome = 'done') => {
      if (!step || step.ms != null) return;
      step.ms = Math.max(0, Date.now() - step.at);
      step.outcome = outcome;
      stampStartSteps();
    };
    const endOpenStartSteps = (outcome) => {
      for (const step of startSteps) {
        if (step.ms != null) continue;
        step.ms = Math.max(0, Date.now() - step.at);
        if (outcome) step.outcome = outcome;
      }
      stampStartSteps();
    };
    closeStartSteps = endOpenStartSteps;
    const isCheckpointPreservingPause = reason => reason?.message === 'Node deleted'
      && CHECKPOINT_PRESERVING_ABORT_CAUSES.has(reason?.cancelCause);
    // A user's Stop keeps the checkpoint for Resume: it is a pause, not a
    // cancellation, and says which phase it stopped. Reset and delete discard
    // the run: 'aborted'.
    const abortedPhaseStamp = (reason) => {
      // Before this run's manifest exists nothing was kept to resume.
      if (!isCheckpointPreservingPause(reason) || !checkpointOwned) return { phase: 'aborted' };
      const previous = jobsTelemetry.pipeline || {};
      return {
        phase: 'paused-by-user',
        stoppedInPhase: previous.phase === 'paused-by-user' ? previous.stoppedInPhase ?? null : previous.phase || null,
      };
    };
    const throwIfSearchAborted = async () => {
      if (!combinedSignal.aborted) return;
      const reason = combinedSignal.reason instanceof Error
        ? combinedSignal.reason
        : Object.assign(new Error('Search aborted'), { name: 'AbortError' });
      // Reset or hub deletion uses the explicit "Node deleted" sentinel. Those
      // are intentional abandonment and remove only this run's sidecars. A
      // user-stopped run is different: it deliberately retains its checkpoint
      // for Resume, while a destroyed renderer/window also keeps crash
      // recovery available on the next launch.
      const checkpointPausedByUser = isCheckpointPreservingPause(reason);
      endOpenStartSteps(checkpointPausedByUser ? 'abandoned-on-pause' : 'failed');
      if (checkpointPausedByUser && activeRunId && checkpointOwned) {
        // Commit the user's Stop before the acknowledged cancellation can
        // settle. Otherwise closing/reopening in that small window would look
        // indistinguishable from a crash and the new startup auto-resumer
        // would immediately restart work the user explicitly paused.
        await pauseRunForManualResume(canvasFilePath, {
          expectedRunId: activeRunId,
          nodeId,
          expectedOperationAuthority: authorityReceipt,
          now: Date.now(),
        });
      } else if (shouldDiscardJobRunAfterAbort(reason) && activeRunId && checkpointOwned) {
        const abortCleanup = await clearRunWithResult(canvasFilePath, {
          trashItem: (p) => shell.trashItem(p),
          expectedRunId: activeRunId,
          expectedNodeId: nodeId,
        });
        if (abortCleanup?.ok !== true || (
          abortCleanup.cleared !== true
          && abortCleanup.absent !== true
        )) {
          throw new Error('The cancelled Job Search recovery files could not be removed safely.');
        }
      }
      jobsTelemetry.pipeline = {
        ...(jobsTelemetry.pipeline || {}),
        ...abortedPhaseStamp(reason),
        ts: Date.now(), active: false, pendingSources: [],
        // Prefer the renderer's stated cause. The sentinel's message is
        // "Node deleted" for EVERY node-scoped cancel, so reporting it verbatim
        // told a user who clicked Reset that their hub had been deleted.
        error: CANCEL_CAUSE_LABELS[reason?.cancelCause] || String(reason.message || reason).slice(0, 240),
      };
      throw reason;
    };
    // Record every job-source-progress we send, then send it. The trail is what
    // lets the bug report explain a "blocked source lost its resolve card" — it
    // shows whether the source ever emitted a clean 'done' (which auto-dismisses
    // the card) vs. only 'error', and how long after a failure the block warning
    // actually landed (the window the card spent failed-but-unflagged).
    const emitProgress = (payload) => {
      if (searchSuperseded) return;
      const correlatedPayload = activeRunId && payload?.nodeId === nodeId && !payload.jobRunId
        ? { ...payload, jobRunId: activeRunId }
        : payload;
      recordJobSourceProgress(correlatedPayload);
      if (!event.sender.isDestroyed()) event.sender.send('job-source-progress', correlatedPayload);
    };

    // ── Resume mode ─────────────────────────────────────────────────────────
    // Re-scrape ONLY the sources that didn't finish, each from its last completed
    // page, and seed the gathered set with the staged jobs from already-'done'
    // sources (so finished work isn't re-scraped). A fully gathered run is the
    // one exception: it has no remaining scrape work, so it resumes directly
    // from staging into the normal finalization/scoring path. Falls back to a
    // normal fresh search if there's no incomplete prior run.
    let resumedPriorSourceStatuses = {}; // saved manifest status per source, resume only
    let resumeScope = null;       // Set<sourceId> to re-scrape (null = all = fresh run)
    let resumeStartPages = null;  // { [sourceId]: [{ startPage, durable }] }, aligned with exact queries
    let recoveredStaged = [];     // jobs recovered from the prior (crashed) run's staging
    let recoveredStagedRows = []; // one row per saved listing, naming the queries it came from (stagedRepeats.js)
    let recoveredStagedRowCount = 0; // ledger rows those were combined from
    let priorRunStartedAt = null; // crashed run's start — scopes the history exemption below
    let resumedCarriedInputs = null; // what this run's first launch carried in from earlier blocked runs
    // Durable, trusted source facts from providers that have already completed
    // and therefore must not be fetched again during this recovery.
    let resumedCollectionScopeCaveats = [];
    let resumedPageShapeFailures = {};
    let resumedWindowDropped = {};
    let resumedTitleScreenSkipped = {};
    let resumedReadEarlierSkipped = {};
    // compare-and-clear token returned to the renderer (allocated above so
    // preflight source progress remains correlated).
    let resumeSourceIds = null;   // persisted source breadth; never take it from a changed UI selection
    // A crash after gathering but before/during renderer-driven manual scoring
    // has no remaining scrape work. Do not make already-staged jobs depend on
    // a fresh browser/login preflight at restart: that can fail even though the
    // gather is complete and a network retry would only re-find seen listings.
    // This is deliberately narrower than general resume: any incomplete or
    // blocked source stays on the ordinary re-scrape recovery path below.
    let resumeGatheredOnly = false;
    // An explicit Finish action has the same downstream local processing as a
    // clean gathered recovery, but it preserves the truthful unfinished source
    // states and never advances full-coverage history.
    let skipProviderCollection = false;
    let collectionDisposition = null;
    let intentionallyUnfinishedSourceIds = [];
    // Each deliberately-unfinished source's manifest status from BEFORE the
    // finish, so a source that had already stopped on a block/error is not
    // described as merely "not resumed" (see finishedWithSavedSourceWarning).
    let intentionallyUnfinishedPriorStatuses = {};
    // A gathered-only recovery must report the original provider-settled
    // boundary, not the later time at which staged rows are resumed/scored.
    // Otherwise a midnight-crossing resume could advance the next scan past
    // jobs posted after the original gather.
    let resumedCollectionCompletedAt = null;
    const hasExactResumeToken = resume === true
      && typeof resumeRunId === 'string'
      && resumeRunId.length > 0;
    const finishSavedRecoveryRequested = finishWithStaged === true;
    // Re-read the durable manifest at every ownership boundary. `setStage` and
    // the page writers already compare their expected token, but their boolean
    // result alone cannot protect a provider call that happens after another
    // run has replaced the sidecar. This helper is intentionally local to the
    // explicit-token path: legacy `resume: true` callers retain their historical
    // fallback semantics.
    const inspectExactResumeOwnership = async () => {
      if (!hasExactResumeToken) return null;
      // Ownership needs only the manifest; never re-parse the staging ledger
      // at every source dispatch fence.
      const current = await preflight('verify exact recovery ownership', () => (
        readRunManifest(canvasFilePath, Date.now(), { nodeId })
      ));
      const failure = validateExactResumeRun(
        current,
        resumeRunId,
        normalizedProfileFingerprint,
        careerSnapshotId,
      );
      if (failure) return failure;
      if (current?.manifest?.inputs?.nodeId !== nodeId) {
        return {
          resumeRunMismatch: true,
          error: 'This recovery request belongs to a different Job Search card. Reload the recovery banner before continuing.',
        };
      }
      return null;
    };
    const exactResumeStageFailure = async () => {
      const observed = await inspectExactResumeOwnership();
      return observed || {
        resumeRunMismatch: true,
        error: 'This recovery checkpoint could not confirm ownership of the saved run. Reload the recovery banner before continuing.',
      };
    };
    const throwIfExactResumeSuperseded = async () => {
      const failure = await inspectExactResumeOwnership();
      if (!failure) return;
      const error = new Error(failure.error);
      Object.assign(error, failure, { exactResumeOwnershipFailure: true });
      throw error;
    };
    if (finishSavedRecoveryRequested && !hasExactResumeToken) {
      const error = 'Finishing with saved listings requires the exact saved Job Search checkpoint. Reload the Job Search card and try again.';
      retirePipeline('preflight-rejected', error);
      return { success: false, finishWithStagedInvalid: true, error };
    }
    const providerPhaseOnly = requestedProviderPhaseOnly === true;
    if (resume) {
      const combiner = createStagedRowCombiner();
      const prior = await preflight('read prior run state', () => readRunState(canvasFilePath, Date.now(), { nodeId, combiner }));
      // A token-bearing recovery must never degrade into a fresh search if its
      // manifest disappeared after the renderer peeked it.  Reject before
      // source derivation, durable staging, or any provider preflight; only
      // legacy resume callers with no explicit token retain the old fallback.
      const exactResumeFailure = validateExactResumeRun(
        prior,
        resumeRunId,
        normalizedProfileFingerprint,
        careerSnapshotId,
      );
      if (exactResumeFailure) {
        retirePipeline('preflight-rejected', exactResumeFailure.error);
        return { success: false, ...exactResumeFailure };
      }
      if (prior?.incomplete) {
        if (providerPhaseOnly && !isJobRunAutomaticRecoveryEligible(prior.manifest)) {
          const error = 'Background provider-only recovery requires an auto-resume-eligible saved run; manual or human-required sources stay paused.';
          retirePipeline('preflight-rejected', error);
          return { success: false, providerPhaseOnlyRejected: true, error };
        }
        const priorInputs = prior.manifest?.inputs || {};
        // A resume reuses staged provider rows, so it must be bound to the
        // same approved immutable corpus as the manifest that created them.
        // Do this before deriving sources, marking a partial finish, or any
        // provider preflight.  In particular, an old/legacy manifest with no
        // pin must not be revived under a newer renderer snapshot.
        const suppliedResumeCareerSnapshotId = normalizeCareerSnapshotIdentifier(careerSnapshotId);
        const manifestResumeCareerSnapshotId = normalizeCareerSnapshotIdentifier(priorInputs.careerSnapshotId);
        if (!suppliedResumeCareerSnapshotId
          || !manifestResumeCareerSnapshotId
          || suppliedResumeCareerSnapshotId !== manifestResumeCareerSnapshotId) {
          const error = 'This saved search belongs to a different or legacy career snapshot. Its checkpoint was kept; start a new search only after deliberately clearing it.';
          retirePipeline('preflight-rejected', error);
          return { success: false, resumeCareerSnapshotMismatch: true, error };
        }
        // A resume continues with the run's frozen members and pairs, never the request's. A
        // checkpoint without members is a pre-Coordinator solo run: it cannot be resumed here.
        const priorIsCoordinatorRun = Array.isArray(priorInputs.members) && priorInputs.members.length > 0;
        const frozen = priorIsCoordinatorRun
          ? buildCoordinatorContext({
            members: priorInputs.members,
            queries: priorInputs.queries,
            queryLocations: priorInputs.queryLocations,
            queryCountries: priorInputs.queryCountries,
            queryMembers: priorInputs.queryMembers,
          })
          : { error: 'coordinator-run-mismatch' };
        if (frozen.error || frozen.ctx.snapshotSetId !== manifestResumeCareerSnapshotId) {
          const error = priorIsCoordinatorRun
            ? 'This saved search and this resume request disagree about its members. Its checkpoint was kept.'
            : 'This saved search was started by a single Job Search before Coordinators and cannot be resumed here. Nothing was changed and its saved listings were kept.';
          retirePipeline('preflight-rejected', error);
          return { success: false, resumeQueryMismatch: true, error };
        }
        memberCtx = frozen.ctx;
        queries = memberCtx.queries;
        // A recovery owns the exact inclusive boundary captured when it began.
        // Legacy manifests predate `searchWindow`; upgrade their old rolling
        // setting once from the original run date rather than silently adopting
        // the current hub's newly-derived completion boundary.
        activeSearchWindow = effectiveJobSearchWindow(
          priorInputs.searchWindow,
          priorInputs.maxAgeDays,
          prior.manifest?.startedAt,
        );
        ageDays = activeSearchWindow.providerLookbackDays;
        // Restore the per-platform boundaries this run persisted. They were
        // already narrowed before being written, but narrow again against the
        // restored run window so a tampered/legacy manifest cannot widen it.
        activeSourceSearchWindows = narrowJobSearchSourceWindows(
          priorInputs.sourceSearchWindows,
          activeSearchWindow,
        );
        // A recovery continues the exact preferences that governed the
        // interrupted search. Editing the hub does not silently reinterpret
        // staged rows; the next explicit search uses the edit.
        if (Object.hasOwn(priorInputs, 'jobPreferences')) activeJobPreferences = String(priorInputs.jobPreferences || '').slice(0, 4000);
        if (Object.hasOwn(priorInputs, 'jobPreferencePlan')) activeJobPreferencePlan = normalizeJobPreferencePlan(priorInputs.jobPreferencePlan);
        const priorRunId = prior.manifest?.runId || null;
        if (!priorInputs.nodeId || priorInputs.nodeId !== nodeId) {
          const error = 'This unfinished search belongs to a different Job Search card. Recover it from its owning card, or use Clear career data there before intentionally starting a new search.';
          retirePipeline('preflight-rejected', error);
          return { success: false, resumeNodeMismatch: true, error };
        }
        // `rebindRunOperationAuthority` owns the authority -> checkpoint ->
        // manifest transaction. Do not acquire this lock here: re-entering the
        // same per-hub lock would deadlock the durable S1->S2 adoption.
        await assertSearchCurrent();
        const rebindAdmission = await rebindRunOperationAuthority(canvasFilePath, {
          expectedRunId: prior.manifest.runId,
          expectedNodeId: nodeId,
          careerSnapshotId: suppliedResumeCareerSnapshotId,
          currentAuthority: authorityReceipt,
        });
        if (rebindAdmission?.ok !== true) {
          const error = 'This saved search cannot be adopted by the current resume operation. Its checkpoint was kept.';
          retirePipeline('preflight-rejected', error);
          return { success: false, resumeOperationAuthorityMismatch: true, error };
        }
        const hasRecordedLocation = Object.hasOwn(priorInputs, 'canonicalLocation');
        const priorLocation = normalizeLocationInput(priorInputs.canonicalLocation).boardReady;
        const currentLocation = normalizeLocationInput(location).boardReady;
        if (!hasRecordedLocation || priorLocation !== currentLocation) {
          const error = hasRecordedLocation
            ? `This unfinished search targeted "${priorLocation || 'no location'}", but the hub now targets "${currentLocation || 'no location'}". Its checkpoint was kept; use Clear career data before deliberately starting a new location search.`
            : 'This unfinished search predates location-safe resume metadata. Its checkpoint was kept; use Clear career data before deliberately starting a new location search.';
          retirePipeline('preflight-rejected', error);
          return { success: false, resumeLocationMismatch: true, error };
        }
        if (JSON.stringify(priorInputs.queries || []) !== JSON.stringify(queries)) {
          const error = 'This unfinished search used different queries. Its checkpoint was kept; use Clear career data before deliberately starting with changed queries.';
          retirePipeline('preflight-rejected', error);
          return { success: false, resumeQueryMismatch: true, error };
        }
        // The interrupted run owns both breadth and collection limits. Current
        // platform toggles must never add/remove sources from a recovery, and a
        // saved null is meaningful (unlimited under the then-current policy).
        if (Object.hasOwn(priorInputs, 'collectionLimits')) {
          normalizedCollectionLimits = normalizeJobCollectionLimits(prior.manifest.inputs.collectionLimits);
        }
        const priorSources = prior.manifest.sources || {};
        resumedCollectionScopeCaveats = collectionScopeCaveatsFromCompletedManifestSources(priorSources);
        // A finished source isn't fetched again, so its unreadable-page count comes from the manifest.
        resumedPageShapeFailures = Object.fromEntries(Object.entries(priorSources)
          .filter(([sid, source]) => ACTIVE_SOURCE_ID_SET.has(sid) && source?.status === 'done' && Number.isSafeInteger(source.pageShapeFailures) && source.pageShapeFailures > 0)
          .map(([sid, source]) => [sid, source.pageShapeFailures]));
        // A finished source's window-dropped dated cards also come from the
        // manifest: they keep the posted-date check's denominator honest.
        resumedWindowDropped = Object.fromEntries(Object.entries(priorSources)
          .filter(([sid, source]) => ACTIVE_SOURCE_ID_SET.has(sid) && source?.status === 'done' && Number.isSafeInteger(source.windowDropped) && source.windowDropped > 0)
          .map(([sid, source]) => [sid, source.windowDropped]));
        resumedTitleScreenSkipped = Object.fromEntries(Object.entries(priorSources)
          .filter(([sid, source]) => ACTIVE_SOURCE_ID_SET.has(sid) && source?.status === 'done' && Number.isSafeInteger(source.titleScreenSkipped) && source.titleScreenSkipped > 0)
          .map(([sid, source]) => [sid, source.titleScreenSkipped]));
        // A finished source's cards read by an earlier blocked run widen every
        // field check's denominator; without them a resumed run judged the
        // site on the opened cards alone.
        resumedReadEarlierSkipped = Object.fromEntries(Object.entries(priorSources)
          .filter(([sid, source]) => ACTIVE_SOURCE_ID_SET.has(sid) && source?.status === 'done' && Number.isSafeInteger(source.readEarlierSkipped) && source.readEarlierSkipped > 0)
          .map(([sid, source]) => [sid, source.readEarlierSkipped]));
        resumedPriorSourceStatuses = Object.fromEntries(Object.entries(priorSources).map(([sid, source]) => [sid, source?.status || null]));
        resumeSourceIds = Object.keys(priorSources).filter(sourceId => ACTIVE_SOURCE_ID_SET.has(sourceId));
        recoveredStaged = prior.stagedJobs.map(s => ({ ...s.job, source: s.sourceId }));
        recoveredStagedRows = prior.stagedJobs;
        recoveredStagedRowCount = combiner.rowCount;
        if (finishSavedRecoveryRequested && recoveredStaged.length === 0) {
          const error = 'There are no saved listings to finish. Resume the remaining sources instead.';
          retirePipeline('preflight-rejected', error);
          return { success: false, noSavedListings: true, error };
        }
        // Finish is allowed to score a durable ledger even when every original
        // provider has since been removed from this app version. It dispatches
        // no providers and retains the exact staged rows; ordinary Resume still
        // needs at least one supported source to continue collection.
        if (resumeSourceIds.length === 0 && !finishSavedRecoveryRequested) {
          const error = 'None of this unfinished search’s original job platforms are available in this app version. The checkpoint was kept; use Clear career data before deliberately using the current platform selection.';
          retirePipeline('preflight-rejected', error);
          return { success: false, noResumablePlatforms: true, error };
        }
        activeSourceIds = resumeSourceIds;
        activeRunId = priorRunId;
        checkpointOwned = true;
        jobsTelemetry.pipeline = { ...(jobsTelemetry.pipeline || {}), runId: activeRunId, ts: Date.now() };
        priorRunStartedAt = prior.manifest.startedAt ?? null;
        resumedCarriedInputs = prior.manifest.inputs?.carriedInputs || null;
        const alreadyFinishedWithSavedListings = isRunCollectionFinishedWithSavedListings(prior.manifest);
        if (finishSavedRecoveryRequested) {
          // Persist the voluntary early-finish decision BEFORE any role screen,
          // preference evaluation, or renderer-side scoring. A crash after this
          // point therefore resumes the same saved listings without re-opening
          // a provider, and leaves pending/blocked source status truthful.
          await assertSearchCurrent();
          const finishReceipt = await preflight('mark saved-listing finish', () => (
            finishRunWithSavedListings(canvasFilePath, {
              expectedRunId: activeRunId,
              nodeId,
              expectedOperationAuthority: authorityReceipt,
              now: Date.now(),
            })
          ));
          if (finishReceipt?.ok !== true) {
            const error = finishReceipt?.tokenMismatch
              ? 'This saved checkpoint changed before it could be finished. Reload the Job Search card and try again.'
              : 'Could not safely mark this saved checkpoint as finished. No provider was contacted.';
            retirePipeline('preflight-rejected', error);
            return {
              success: false,
              ...(finishReceipt?.tokenMismatch ? { resumeRunMismatch: true } : {}),
              finishWithStagedFailed: true,
              error,
            };
          }
          collectionDisposition = finishReceipt.collectionDisposition || null;
          resumedCollectionCompletedAt = finishReceipt.collectionCompletedAt ?? null;
          intentionallyUnfinishedSourceIds = Array.isArray(finishReceipt.unfinishedSourceIds)
            ? finishReceipt.unfinishedSourceIds
            : [];
          intentionallyUnfinishedPriorStatuses = Object.fromEntries(intentionallyUnfinishedSourceIds
            .map(sourceId => [sourceId, priorSources[sourceId]?.status || null]));
        } else if (alreadyFinishedWithSavedListings) {
          collectionDisposition = prior.manifest.collectionDisposition;
          resumedCollectionCompletedAt = collectionCompletedAtForManifest(prior.manifest);
          intentionallyUnfinishedSourceIds = Object.entries(priorSources)
            .filter(([, source]) => source?.status !== 'done' && source?.status !== 'skipped')
            .map(([sourceId]) => sourceId);
          intentionallyUnfinishedPriorStatuses = Object.fromEntries(intentionallyUnfinishedSourceIds
            .map(sourceId => [sourceId, priorSources[sourceId]?.status || null]));
        }
        // Keep this narrowly tied to a naturally clean gathered checkpoint.
        // Forced partial finish uses the same local/no-network branch below,
        // but still appends its score-safe final rows to the durable ledger.
        resumeGatheredOnly = !finishSavedRecoveryRequested
          && canRecoverGatheredRunDirectly(prior.manifest, queries);
        skipProviderCollection = finishSavedRecoveryRequested || resumeGatheredOnly;
        if (resumeGatheredOnly && resumedCollectionCompletedAt == null) {
          resumedCollectionCompletedAt = collectionCompletedAtForManifest(prior.manifest);
        }
        resumeScope = new Set();
        resumeStartPages = {};
        if (!skipProviderCollection) {
          for (const sid of activeSourceIds) {
            if (priorSources[sid]?.status === 'done' || priorSources[sid]?.status === 'skipped') continue; // complete — reuse its staged jobs
            resumeScope.add(sid);
            // Each query resumes from its own durable cursor. Only the exact
            // query without a cursor falls back to page 1.
            resumeStartPages[sid] = computeResumeStartPagesByQuery(priorSources[sid], queries);
          }
        }
        const recoveryPlan = finishSavedRecoveryRequested
          ? 'finish with saved listings without network'
          : resumeGatheredOnly
            ? 'recover gathered jobs without network'
            : `re-scrape [${[...resumeScope].join(',') || 'none'}] from ${JSON.stringify(resumeStartPages)}`;
        logger.info(`[Jobs][${nodeId}] Resume: ${recoveryPlan}; recovered ${recoveredStaged.length} staged job(s) from ${recoveredStagedRowCount} saved row(s)`);
      } else {
        logger.info(`[Jobs][${nodeId}] Resume requested but no incomplete prior run — running a fresh search.`);
      }
    }

    if (hasExactResumeToken && resumeScope !== null) {
      // Resume itself is the user's/automatic recovery claim. Re-arm this
      // exact manifest before any login wait, provider dispatch, or gathered-
      // only scoring work so a second crash continues automatically too. A
      // manually paused checkpoint reaches here only after its explicit Resume
      // action supplied the exact token.
      await assertSearchCurrent();
      const activation = await preflight('activate exact recovery', () => (
        activateRunForResume(canvasFilePath, {
          expectedRunId: activeRunId,
          nodeId,
          expectedOperationAuthority: authorityReceipt,
          now: Date.now(),
        })
      ));
      if (activation?.ok !== true || activation?.activated !== true) {
        const failure = await exactResumeStageFailure();
        retirePipeline('recovery-superseded', failure.error);
        return { success: false, ...failure };
      }
    }

    // Evaluate platform safety only after resume has restored its saved breadth.
    // This is also the main-process enforcement boundary for renderer bypasses.
    activeSourceIds = resumeSourceIds || getRunnableJobSourceIds(
      getEnabledJobSourceIds(enabledSourceIds, ACTIVE_SOURCE_IDS),
      ACTIVE_SOURCE_IDS,
      normalizedCollectionLimits,
    );
    const providerPhaseSourceIds = resumeScope;
    const providerPhaseAllowedSourceIds = EXACT_RESUME_PROVIDER_ONLY_SOURCE_IDS;
    if (providerPhaseOnly && (
      !hasExactResumeToken
      || finishSavedRecoveryRequested
      || !(providerPhaseSourceIds instanceof Set)
      || providerPhaseSourceIds.size === 0
      || [...providerPhaseSourceIds].some(sourceId => !providerPhaseAllowedSourceIds.has(sourceId))
    )) {
      const error = 'Background provider-only recovery requires an exact saved run whose unfinished sources are supported for that recovery mode.';
      retirePipeline('preflight-rejected', error);
      return { success: false, providerPhaseOnlyRejected: true, error };
    }
    if (activeSourceIds.length === 0 && !(skipProviderCollection && recoveredStaged.length > 0)) {
      const error = 'Select at least one enabled job platform before running the search.';
      retirePipeline('preflight-rejected', error);
      return { success: false, noPlatformsSelected: true, error };
    }
    // A source is skipped for the run only when no pair's location can use it;
    // `pairEligibility.eligible` answers per pair.
    const pairEligibility = pairSourceEligibility(activeSourceIds, memberCtx.locations);
    const sourceCountryPolicies = [...pairEligibility.runPolicies];
    const sourceCountryPolicyById = Object.fromEntries(sourceCountryPolicies.map(policy => [policy.sourceId, policy]));
    // A saved-ledger-only continuation does not contact providers, so present
    // country/app-version policy must not discard rows that were validly
    // collected under this run's original, already-verified location.
    const countryApplicableSourceIds = skipProviderCollection
      ? new Set(activeSourceIds)
      : new Set(sourceCountryPolicies.filter(policy => policy.include).map(policy => policy.sourceId));
    // A non-empty selection is not necessarily a runnable search. For example,
    // Dice is a valid enabled platform but this integration is intentionally
    // excluded from Canada-scoped hubs. Letting an all-inapplicable selection
    // continue produces zero tasks, marks the source "done", and returns a
    // successful empty run — the renderer then replaces a prior populated board
    // and last-good snapshot even though no query was attempted. Reject before
    // login checks, run staging, or snapshot work, while still giving every
    // selected source a visible skipped card with the exact policy reason.
    if (!skipProviderCollection && countryApplicableSourceIds.size === 0) {
      for (const policy of sourceCountryPolicies) {
        const warning = {
          code: 'country-source-skipped',
          severity: 'info',
          evidence: policy.reason,
          suggestion: `Choose a platform that supports ${policy.location.boardReady || policy.location.country || 'this target'}, or run a separate United States hub for U.S.-only sources.`,
        };
        emitProgress({
          nodeId,
          sourceId: policy.sourceId,
          status: 'skipped',
          count: 0,
          warning,
          completed: 1,
          total: 1,
        });
      }
      const selected = sourceCountryPolicies.map(policy => policy.sourceId).join(', ');
      const target = sourceCountryPolicies[0]?.location?.boardReady || location || 'the selected location';
      const error = `None of the selected job platforms (${selected}) can run for ${target}. Choose at least one location-compatible platform; no prior results were changed.`;
      retirePipeline('preflight-rejected', error);
      return {
        success: false,
        noCountryApplicablePlatforms: true,
        sourcePolicies: sourceCountryPolicies,
        error,
      };
    }
    const browserJobPlatforms = activeSourceIds
      .filter(sourceId => ['indeed', 'glassdoor', 'ziprecruiter'].includes(sourceId))
      .filter(sourceId => countryApplicableSourceIds.has(sourceId));
    // Completed sources are recovered from the ledger and are never contacted
    // by this resume. Their current login state must not manufacture a new
    // block or prevent another unfinished provider from continuing.
    const authPreflightSourceIds = jobSourceAuthPreflightScope(browserJobPlatforms, resumeScope);
    // A gathered-only recovery has no browser/API work left. In particular, do
    // not turn a stale startup verifier result into an auth gate for data that
    // is already durably staged and about to be scored locally/manual-AI.
    if (!skipProviderCollection) {
      await preflight('await pending startup session verification', () => (
        waitForPendingPlatformVerification(authPreflightSourceIds)
      ));
    }
    const cache = skipProviderCollection ? {} : await preflight('read session status cache', () => readStatusCache());
    // LinkedIn's public listing feed is still guest-accessible, but description
    // enrichment can use a positively verified profile session. Pass this as a
    // preference rather than an assumption: the extractor falls back to the
    // guest SEO representation if the cached session no longer renders a JD.
    const preferLinkedInAuthenticated = cache.linkedin?.connected === true;
    const notLoggedIn = authPreflightSourceIds.filter(sourceId => !cache[sourceId]?.connected);
    // A fresh search intentionally remains all-or-nothing at this boundary: it
    // has no durable work yet, and beginning a new collection while one of its
    // required authenticated providers is unavailable would make its coverage
    // ambiguous. A crash-resume is different. It already owns a checkpoint and
    // may have thousands of staged rows plus other unfinished sources that can
    // safely continue. Treat each missing login as that source's durable block,
    // rather than rejecting the whole recovery before it can reuse any work.
    const loginBlockedSourceIds = new Set(
      !skipProviderCollection && resumeScope !== null ? notLoggedIn : [],
    );
    if (!skipProviderCollection && notLoggedIn.length > 0 && loginBlockedSourceIds.size === 0) {
      const error = `Not logged in to: ${notLoggedIn.join(', ')}. ${indeedPreflightObservationNote(notLoggedIn)}Open Settings → Job Platforms to connect.`;
      retirePipeline('preflight-rejected', error);
      return { success: false, notLoggedIn, error };
    }
    if (loginBlockedSourceIds.size > 0) {
      logger.info(`[Jobs][${nodeId}] Resume continuing without logged-out source(s): ${[...loginBlockedSourceIds].join(', ')}`);
    }
    const limitsDescription = describeJobCollectionLimits(normalizedCollectionLimits);
    logger.info(`[Jobs][${nodeId}] Searching with`, queries.length, `queries across ${activeSourceIds.length} selected source(s) (origin=${normalizedRunOrigin}, careerInput=${normalizedProfileInputMode}, windowStart=${new Date(activeSearchWindow.startTimestamp).toISOString()}, providerLookback=${ageDays}d, jobs/platform=${limitsDescription.jobs}, browser pages/query=${limitsDescription.pages}, location=${location || 'none'})`);
    // `jobsTelemetry.search` is only stamped once the funnel finishes, so an
    // aborted or crashed gather left the report saying "no search recorded this
    // session" for a run whose own log proves it launched — the exact case
    // where the inputs matter most. Record the INTENT under its own key: it
    // must not be `search`, because that key means "the funnel produced these
    // counts" and is a run-correlation token everywhere downstream.
    // The discrete request parameters (radius, remote, job type, sort, country) per place and platform, as data.
    const runRequestContext = describeSearchRequestContext({
      sourceIds: activeSourceIds,
      places: memberCtx.locations.map((pairLocation, index) => ({ location: pairLocation, country: memberCtx.countries?.[index] || '' })),
    });
    jobsTelemetry.searchIntent = {
      ts: Date.now(),
      runId: activeRunId,
      nodeId,
      runOrigin: normalizedRunOrigin,
      profileInputMode: normalizedProfileInputMode,
      queries: queries.length,
      queryStrings: Array.isArray(queries) ? queries.slice(0, 12) : [],
      selectedSourceIds: activeSourceIds.slice(0, 25),
      searchWindow: activeSearchWindow,
      sourceSearchWindows: activeSourceSearchWindows,
      appliedInitialLookbackDays,
      maxAgeDays: ageDays,
      collectionLimits: normalizedCollectionLimits,
      location: location || '',
      requestContext: runRequestContext,
      ...(collectionDisposition ? { collectionDisposition } : {}),
    };

    // Country applicability is enforced before any source request. On resume,
    // intersect it with the unfinished-source scope so an older staged run cannot
    // reintroduce a now-inapplicable source (for example Dice on a Canada hub).
    const requestedSourceScope = resumeScope || new Set(activeSourceIds);
    const requestedRunnableSourceScope = new Set(
      [...requestedSourceScope].filter(sourceId => countryApplicableSourceIds.has(sourceId)),
    );
    // This is the actual dispatch scope. Keep the broader requested scope
    // above solely to retain a first URL for each login-blocked source card.
    const runnableSourceScope = new Set(
      [...requestedRunnableSourceScope].filter(sourceId => !loginBlockedSourceIds.has(sourceId)),
    );
    // Keep the blocked source's first provider URL even though it receives no
    // task. Its card can then offer a privacy-safe "Open sign-in page" action
    // without guessing an account URL or retaining any session detail.
    // Queries a platform already finished in an earlier run that was blocked
    // part-way (the card sends them only while that platform's date has not
    // moved). A fresh run leaves them out and starts at the first query that
    // never finished, so a block on query 1 cannot keep the later queries from
    // ever running. The run's staging ledger only knows the pages this run
    // walked, not the work it chose to skip, so a fresh run saves what it
    // carried (carriedInputs in its manifest) and a Resume of the same run
    // applies it again on top of the ledger's own per-page plan. A Resume of a
    // run saved before this existed carries nothing, as before.
    const carryOver = planRunCarryOver({
      queries, activeSourceIds, fresh: !resume && !resumeStartPages,
      resumeStartPages, savedCarry: resumedCarriedInputs,
      carryBlocked: recoveredPreSearchWindow, skipProviderCollection,
      incoming: { sourceFinishedQueries, sourceReadKeys, sourceOwedKeys, memberReadKeys },
    });
    if (carryOver.fromSaved) resumeStartPages = carryOver.resumeStartPages;
    if (carryOver.savedTruncated) {
      logger.info(`[Jobs][${nodeId}] The work this run carried in was saved only in part (size limit); listings left out of the saved copy may be opened again`);
    }
    const { carriedQueriesBySource, carriedQueryPlans } = carryOver;
    for (const [sourceId, skipped] of Object.entries(carryOver.skippedQueryCounts)) {
      logger.info(`[Jobs][${nodeId}] ${sourceId}: skipping ${skipped} of ${queries.length} queries an earlier blocked run already finished`);
    }
    const queryPlans = resumeStartPages || carriedQueryPlans;
    // Listings the browser platforms need not open again: the ones already
    // shown on an earlier run (the history step drops those in any case) and
    // the ones an earlier blocked run of the same platform already read. The
    // read list is honoured under the same conditions as the finished queries
    // above; the shown list applies to every run.
    const alreadyReadBySource = {};
    // Coordinator runs: both history files as the run started, read once. The
    // pre-open skip, the cross-platform check and the member outcomes all judge
    // against it, so a listing this very run shows is never "seen earlier".
    let runHistoryLoad = null;
    const coordinatorRunHistory = () => (runHistoryLoad ||= loadCoordinatorHistory(canvasFilePath));
    // Coordinator runs: what the member-outcomes records leave out (see memberOutcomeFor).
    let memberOutcomeOptions = {};
    // The reason-returning form of the same tests: what each skipped card was
    // skipped for, including the two cross-platform reasons the walkers only see
    // as 'saved' (alreadyReadBySource hands them walkerAlreadyReadTest's form).
    const alreadyReadReasonBySource = {};
    // Same job already read, with its text, on an earlier platform of this run
    // (G1). Fed as each platform's rows are staged; a card that matches is not
    // opened. Counted per platform, and the match is kept so a Glassdoor card's
    // results-page salary can be carried onto the copy that stays.
    const readElsewhere = createReadElsewhereRegistry();
    const crossPlatformSkips = {};
    const readElsewhereMatches = [];
    const crossPlatformSkipSeen = new Set();
    const noteCrossPlatformSkip = (reason, card, hit) => {
      const key = `${reason}|${card.source}|${sourceJobKey(card)}`;
      if (crossPlatformSkipSeen.has(key)) return;
      crossPlatformSkipSeen.add(key);
      const counts = crossPlatformSkips[card.source] || (crossPlatformSkips[card.source] = { readElsewhere: 0, shownElsewhere: 0 });
      if (reason === 'read-on-another-platform') {
        counts.readElsewhere += 1;
        readElsewhereMatches.push({ card, kept: hit.kept });
      } else {
        counts.shownElsewhere += 1;
      }
    };
    // A card may be skipped for a copy on another platform only when that copy
    // would survive the run's own window and scope. A Coordinator run asks each
    // member: one that takes the card must also take the copy (platform, country
    // and window), so a listing never leaves the run unless every member drops it.
    const keptStandsInForCard = (card, kept) => {
      const keptSource = String(kept?.source || '');
      if (!keptSource) return false;
      return memberCtx.members.every(member => {
        if (memberStatesForJob([member], card, card.source)?.[member.memberId]?.drop) return true;
        return !memberStatesForJob([member], kept, keptSource)?.[member.memberId]?.drop;
      });
    };
    if (!skipProviderCollection) {
      let seenListing = null;
      // G2: the same job shown on an earlier run from another platform.
      let shownElsewhere = null;
      if (canvasFilePath) {
        try {
          // G2 too: a listing is left unopened only when every member's own history
          // (legacy rows plus its shown rows) has it, as each would alone. Judged
          // rows skip a card only when no member has an explicit cap (see the matcher).
          // A Pause during the lookup is heard at once (the lookup is only a
          // read; an abandoned one that finishes later changes nothing used).
          await untilAborted((async () => {
            const runHistory = await coordinatorRunHistory();
            seenListing = await coordinatorSeenListingMatcher(memberCtx, canvasFilePath, { includeJudged: !anyMemberHasExplicitCap(memberCtx), history: runHistory });
            shownElsewhere = coordinatorShownElsewhereMatcher(memberCtx, runHistory);
          })());
        } catch (error) {
          logger.warn(`[Jobs][${nodeId}] Seen-listing lookup unavailable; every listing will be opened: ${error?.message || error}`);
        }
        await throwIfSearchAborted();
        await assertSearchCurrent();
      }
      // Coordinator runs: a member that read a listing earlier is not handed it again
      // just because another member opens it (see applyMemberSettingsDrops).
      if (carryOver.memberReadKeys) {
        memberCtx = { ...memberCtx, memberReadKeys: carryOver.memberReadKeys };
      }
      // A resumed run starts the walk's in-run "seen" set empty, so a listing
      // this same run already saved (with its description) before the pause or
      // quit would be opened again wherever it reappears: in the query that is
      // replayed from page 1 (Glassdoor's load-more view cannot jump to a page)
      // and in every later query it overlaps. Its saved copy is already put back
      // into the run's results below, so it need not be opened again. A saved
      // row without a description is still opened.
      const stagedReadKeysBySource = resumeScope ? stagedReadKeysForResume(recoveredStaged) : {};
      for (const sourceId of activeSourceIds) {
        if (!BROWSER_SCRAPE_ORDER.includes(sourceId)) continue;
        const readKeys = carryOver.readKeysBySource[sourceId] || null;
        const stagedKeys = resumeScope?.has(sourceId) ? stagedReadKeysBySource[sourceId] || null : null;
        const reasonHook = buildAlreadyReadHook({
          sourceId, keyOf: sourceJobKey, readKeys, stagedKeys, seenListing, readElsewhere, shownElsewhere,
          allowReadElsewhere: keptStandsInForCard, onSkip: noteCrossPlatformSkip,
        });
        alreadyReadReasonBySource[sourceId] = reasonHook;
        alreadyReadBySource[sourceId] = walkerAlreadyReadTest(reasonHook);
        if (readKeys?.size > 0) {
          logger.info(`[Jobs][${nodeId}] ${sourceId}: ${readKeys.size} listing(s) an earlier blocked run already read will not be opened again`);
        }
        if (stagedKeys?.size > 0) {
          logger.info(`[Jobs][${nodeId}] ${sourceId}: ${stagedKeys.size} listing(s) this run already saved before it stopped will not be opened again`);
        }
      }
    }
    // Listings a platform still owes from before its date moved (see
    // applySourceSkipToPendingCoverage). Their cards are opened whatever their
    // date, so a card that turns up again is not lost to the window.
    const owedBySource = {};
    // A Resume applies the owed list its first launch saved (see planRunCarryOver).
    for (const [sourceId, owedKeys] of Object.entries(carryOver.owedKeysBySource)) {
      owedBySource[sourceId] = job => owedKeys.has(sourceJobKey(job?.source ? job : { ...job, source: sourceId }));
      logger.info(`[Jobs][${nodeId}] ${sourceId}: ${owedKeys.size} listing(s) still owed from an earlier scan will be opened if they turn up`);
    }
    // AI title screen on each results page before its details are opened
    // (pageTitleScreen.js). The same judgement as the post-gather title pass
    // below, so it changes when an off-target job is dropped, not which. It
    // needs the run's target titles; an exploratory run without any opens
    // every card as before.
    let pageTitleScreenSignal = null;
    const screenPageTitles = (titles) => (jobs, { signal: callSignal }) => screenJobRolesByTitle({
      jobs,
      titles,
      signal: callSignal,
      callText: callLLMText,
      verdictStore: getJobRoleScreenVerdictStore(),
      titleTask: 'job-role-screen-page',
      snippetPass: false,
      meta: {},
    });
    // Coordinator runs screen once per distinct title list, in parallel; a
    // card opens if any group passes it (pageTitleScreen.js).
    const pageTitleScreen = !skipProviderCollection && memberCtx.titleGroups.length > 0
      ? createPageTitleScreen({
        signal: () => pageTitleScreenSignal,
        titleGroups: memberCtx.titleGroups.map(group => ({ key: group.key, memberIds: group.memberIds, screenTitles: screenPageTitles(group.titles) })),
        wantsAll: memberCtx.members.some(member => !memberCtx.titleGroups.some(group => group.memberIds.includes(member.memberId))),
      })
      : null;
    // The listing archive (BigQuery only): the run-start read starts now. The walk waits for it only inside the
    // detail-reuse lookup, and only as long as the read's own time limit; writes happen after settle. Any failure
    // reads live; results never depend on it.
    const archiveEvidenceOn = process.env.INFINITE_CANVAS_ARCHIVE_EVIDENCE === '1';
    const archiveServePlatforms = skipProviderCollection ? new Set() : new Set([...archiveDetailReusePlatforms()].filter(id => activeSourceIds.includes(id)));
    const archiveRun = createListingArchiveRun({
      runId: activeRunId,
      startedAt: initialRunStartedAt,
      sourceIds: activeSourceIds,
      queries,
      pairs: { locations: memberCtx.locations, countries: memberCtx.countries, eligible: pairEligibility.eligible },
      parametersFor: (sourceId, place) => describeSearchRequestContext({ sourceIds: [sourceId], places: [place] }).places[0]?.sources?.[sourceId] || {},
      hostFor: (sourceId, place) => (sourceId === 'indeed' ? indeedHostForLocation(place.location)
        : sourceId === 'glassdoor' ? (normalizeLocationInput(place.location || place.country).countryCode === 'CA' ? 'www.glassdoor.ca' : 'www.glassdoor.com') : null),
      windowDaysFor: ageDaysFor,
      logger,
      // Claims need every pair walked from page 1 in this process: never on a resume or carried start pages.
      claimsAllowed: !resume && !queryPlans,
      // Detail reuse: the run-start read covers the platforms that serve. Reading the others too is opt-in evidence
      // gathering (E1/E2), because every run-start read is a billed BigQuery query.
      servePlatforms: archiveServePlatforms,
      snapshotEnabled: archiveServePlatforms.size > 0 || archiveEvidenceOn,
      snapshotPlatforms: archiveEvidenceOn ? null : archiveServePlatforms,
    });
    archiveRun.noteSavedReads(recoveredStagedRows);
    if (!skipProviderCollection) void archiveRun.startSnapshot();
    // Coverage claims (off per platform until E1/E2 pass). A platform whose switch is on waits for the plan (bounded),
    // because its walk depends on it; with every switch off the plan is only evidence and runs beside the walk.
    // A resume or carried start pages never lower a walk, and any failure leaves the request whole.
    const coverageEnabled = new Set([...archiveCoveragePlatforms()].filter(id => activeSourceIds.includes(id)));
    const coverageRun = createCoverageRun({
      archiveRun,
      sourceIds: activeSourceIds,
      queries,
      pairs: { eligible: pairEligibility.eligible },
      runId: activeRunId,
      startedAt: initialRunStartedAt,
      windowDaysFor: ageDaysFor,
      postedSinceFor,
      cappedFor: (_sourceId, index) => normalizedCollectionLimits.jobsPerPlatform != null
        || normalizedCollectionLimits.pagesPerPlatform != null || memberCtx.pairPageLimits?.[index] != null,
      enabled: (skipProviderCollection || resume || queryPlans) ? new Set() : coverageEnabled,
      evidence: archiveEvidenceOn && !skipProviderCollection && !resume && !queryPlans,
      logger,
    });
    const coveragePlanPromise = coverageRun.plan().catch(() => null);
    const coveragePlan = coverageEnabled.size > 0 && coverageRun.considered.length > 0 ? (await untilAborted(coveragePlanPromise)) || null : null;
    await throwIfSearchAborted();
    if (coveragePlan) {
      coverageWalk = { horizonBySource: coveragePlan.horizonBySource, postedSinceBySource: coveragePlan.postedSinceBySource };
      archiveRun.setWalkPlan({ horizonBySource: coveragePlan.horizonBySource, skipped: coveragePlan.skipped });
      for (const [sourceId, days] of Object.entries(coveragePlan.horizonBySource)) {
        logger.info(`[Jobs][${nodeId}] ${sourceId}: earlier complete walks cover the older days, so this search reads the last ${days} day(s) and takes the rest from the archive`);
      }
    }
    // Saved employer posting text for a page's cards (S9). One lookup per page,
    // a few cards at a time, and the whole call is abandoned after a short wait:
    // a slow store means no prefill for that page, never a stalled walk. The
    // lookup only reads; nothing is fetched or written.
    const prefillBySource = {};
    if (!skipProviderCollection) {
      for (const sourceId of activeSourceIds) {
        // The saved employer posting first, then the listing archive for the cards it did not answer (fail-open).
        if (BROWSER_SCRAPE_ORDER.includes(sourceId)) prefillBySource[sourceId] = async cards => archiveRun.prefillFromArchive(cards, sourceId, await prefillCardsFromOfficialPostings(cards, sourceId));
      }
    }
    const titleScreenBySource = {};
    if (pageTitleScreen) {
      for (const sourceId of PAGE_TITLE_SCREEN_SOURCE_IDS) {
        const screen = pageTitleScreen.forSource(sourceId);
        if (screen) titleScreenBySource[sourceId] = screen;
      }
    }
    // The run's task options; an in-run Solve re-walk rebuilds one source's tasks with them.
    const taskBuildOptions = ({ onlySources = requestedRunnableSourceScope, startPageBySourceQuery = queryPlans } = {}) => ({
      onlySources,
      alreadyReadBySource,
      owedBySource,
      titleScreenBySource,
      prefillBySource,
      ...(startPageBySourceQuery ? { startPageBySourceQuery } : {}),
      collectionStartTimestamp: activeSearchWindow.startTimestamp,
      maxAgeDaysBySource: walkAgeDaysBySource(),
      collectionStartTimestampBySource: walkPostedSinceBySource(),
      knownQueryWindowsBySource,
      onSightings: (...args) => recordSightings(...args),
    });
    const taskBuildPairs = {
      locations: memberCtx.locations,
      countries: memberCtx.countries,
      pageLimits: memberCtx.pairPageLimits,
      eligible: pairEligibility.eligible,
    };
    const candidateTasks = buildJobTasks(queries, ageDays, taskBuildOptions(), location, normalizedCollectionLimits, countryScope, taskBuildPairs);
    const buildCandidateTasks = overrides => buildJobTasks(queries, ageDays, taskBuildOptions(overrides), location, normalizedCollectionLimits, countryScope, taskBuildPairs);
    const tasks = candidateTasks.filter(task => runnableSourceScope.has(task.sourceId));

    // Group tasks by source for per-source progress tracking
    const sourceTaskIds = {};
    // First scrape URL per source — sent on completion events so the source
    // card's Solve button has a target to open in the cookie-sharing browser
    // (it carries the source's `progress.url`).
    const sourceFirstUrl = {};
    const sourceBlockedUrls = {}; // sourceId → [url, ...] in task order
    const taskUrlById = {};       // task id → its scrape URL (for sequential solve)
    for (const t of candidateTasks) {
      if (!sourceFirstUrl[t.sourceId]) sourceFirstUrl[t.sourceId] = t.url;
    }
    for (const t of tasks) {
      if (!sourceTaskIds[t.sourceId]) sourceTaskIds[t.sourceId] = [];
      sourceTaskIds[t.sourceId].push(t.id);
      taskUrlById[t.id] = t.url;
    }

    // Notify frontend that sources are starting. Include `url` from the
    // first task per source so the JobSourceCardNode's `progress.url` is
    // populated from event #1 — without this, a captcha that hits mid-scrape
    // delivers its warning event BEFORE the per-source completion loop fires
    // (which is the only path that previously carried url), so the card's
    // Solve button stayed hidden until every other source had finished.
    for (const sourceId of Object.keys(sourceTaskIds)) {
      emitProgress({
        // The source is scheduled, but may still be queued for its site slot.
        // The slot runner emits `searching` only when it dispatches the scrape.
        nodeId, sourceId, status: 'pending', count: 0,
        completed: 0,
        total: sourceTaskIds[sourceId]?.length || 1,
        url: sourceFirstUrl[sourceId] || null,
      });
    }

    const allJobs = [];
    const sourceResults = {};
    for (const sourceId of loginBlockedSourceIds) {
      const sourceName = JOB_SOURCE_DISPLAY_NAMES[sourceId] || sourceId;
      // Indeed's sign-in has a continuation: the card's "Log in" opens the
      // native window and then walks the queries this run still owes, from
      // their saved pages. A bare login action only signed in; nothing offered
      // the retry its text promised, so the source stayed blocked for good.
      const indeedResumeState = sourceId === 'indeed'
        ? indeedNativeLoginResumeState(queries, queryPlans?.indeed, normalizedCollectionLimits, memberCtx.pairPageLimits,
          index => pairEligibility.eligible('indeed', index))
        : null;
      const warning = indeedResumeState ? {
        code: 'needs-login',
        severity: 'block',
        evidence: `${sourceName} is not connected in Job Platform Logins.`,
        suggestion: `Click "Log in" on this card to sign in to ${sourceName} in a real Chrome window. The search then continues ${sourceName} from where it stopped. Other staged and eligible-source results were kept.`,
        actionLabel: 'Log in',
        actionTitle: `Opens a real Chrome window to sign in to ${sourceName}, then resumes this search automatically`,
        resumeState: indeedResumeState,
      } : {
        code: 'login-required',
        severity: 'block',
        // Do not expose cache values, cookies, account identifiers, or the
        // verifier's raw failure. The actionable fact is enough for recovery.
        evidence: `${sourceName} is not connected in Job Platform Logins.`,
        // Only Indeed can be continued inside this run (above). Say what a
        // sign-in does here: the next run reads what this source missed, since
        // an unfinished source never advances its scan date.
        suggestion: `Log in to ${sourceName} with this card's "Log in" button. This run cannot read ${sourceName} again after the sign-in: Skip it here, or finish with the listings gathered, and the next run reads what ${sourceName} missed. Other staged and eligible-source results were kept.`,
        action: 'login-platform',
        platformId: sourceId,
        actionLabel: 'Log in',
        actionTitle: `Open ${sourceName}'s verified Job Platform Login window. The next run reads what this run missed.`,
      };
      // Match every other resumable source-results entry: recovered staged
      // rows may be appended below, then flow through the normal page/stop
      // merge without a special login-only shape.
      sourceResults[sourceId] = {
        jobs: [], errors: 0, warnings: [warning], pagesWalked: 0, stopReasons: new Set(),
      };
      emitProgress({
        nodeId,
        sourceId,
        status: 'error',
        count: 0,
        completed: 0,
        total: getQueryProgressTotal(queries),
        url: sourceFirstUrl[sourceId] || null,
        warning,
      });
    }
    for (const policy of sourceCountryPolicies) {
      if (policy.include || skipProviderCollection) continue;
      sourceResults[policy.sourceId] = {
        jobs: [],
        errors: 0,
        warnings: [{
          code: 'country-source-skipped',
          severity: 'info',
          evidence: policy.reason,
          suggestion: `This source is intentionally not queried for ${policy.location.boardReady || policy.location.country || 'this target'}. Run a separate United States hub to include U.S.-only sources.`,
        }],
      };
    }
    hydrateCollectionScopeCaveatsIntoSourceResults(sourceResults, resumedCollectionScopeCaveats);
    for (const [sid, pages] of Object.entries(resumedPageShapeFailures)) {
      const result = sourceResults[sid] || (sourceResults[sid] = { jobs: [], errors: 0, warnings: [], pagesWalked: 0, stopReasons: new Set() });
      result.pageShapeFailures = (result.pageShapeFailures || 0) + pages;
    }
    for (const [sid, dropped] of Object.entries(resumedWindowDropped)) {
      const result = sourceResults[sid] || (sourceResults[sid] = { jobs: [], errors: 0, warnings: [], pagesWalked: 0, stopReasons: new Set() });
      result.windowDropped = (result.windowDropped || 0) + dropped;
    }
    for (const [sid, skipped] of Object.entries(resumedTitleScreenSkipped)) {
      const result = sourceResults[sid] || (sourceResults[sid] = { jobs: [], errors: 0, warnings: [], pagesWalked: 0, stopReasons: new Set() });
      result.titleScreenSkipped = (result.titleScreenSkipped || 0) + skipped;
    }
    for (const [sid, readEarlier] of Object.entries(resumedReadEarlierSkipped)) {
      const result = sourceResults[sid] || (sourceResults[sid] = { jobs: [], errors: 0, warnings: [], pagesWalked: 0, stopReasons: new Set() });
      result.readEarlierSkipped = (result.readEarlierSkipped || 0) + readEarlier;
    }

    // Resume: seed the gathered set with jobs recovered from the prior run's
    // staging so 'done' sources aren't re-scraped and incomplete sources keep the
    // pages already captured before the interruption (re-scraping only adds deeper pages).
    // The staging file is append-only chronological, so when the same job appears
    // twice the LAST copy wins — post-enrichment re-stages (LinkedIn descriptions)
    // append after the bare gather-time rows, and the enriched copy is the one
    // worth recovering. First-seen order is preserved (Map insertion semantics).
    const recoveredByKey = new Map();
    for (const j of recoveredStaged) {
      if (!skipProviderCollection && !countryApplicableSourceIds.has(j.source)) continue;
      // Google now replaces its brittle internal card route with the chosen
      // Apply-on URL after enrichment.  That public URL is intentionally free
      // to change between provider mirrors; sourceJobKey retains Google’s
      // htidocid so a resumed run still replaces the older staged copy instead
      // of reintroducing the same listing as a second job.
      recoveredByKey.set(`${j.source || '?'}|${sourceJobKey(j)}`, j);
    }
    for (const j of recoveredByKey.values()) {
      const sid = j.source || '?';
      // Seed the full shape the manual-result loop below assumes: a resumed
      // source is re-scraped, so its entry reaches the pagesWalked/stopReasons
      // merge and must already carry both fields.
      if (!sourceResults[sid]) sourceResults[sid] = { jobs: [], errors: 0, warnings: [], pagesWalked: 0, stopReasons: new Set() };
      sourceResults[sid].jobs.push(j);
      // Rows restored from the crashed attempt are not this attempt's traversal;
      // the report needs both numbers to avoid a "0 traversed -> 371 retained" funnel.
      sourceResults[sid].restoredRows = (sourceResults[sid].restoredRows || 0) + 1;
      allJobs.push(j);
    }
    // Resume: sources the saved run already finished are not fetched again, so
    // announce them now instead of leaving their cards on "Waiting to start".
    if (resumeScope) {
      for (const event of resumedFinishedSourceProgressEvents({
        nodeId,
        selectedSourceIds: activeSourceIds,
        priorStatuses: resumedPriorSourceStatuses,
        resumeScope: skipProviderCollection ? new Set() : resumeScope,
        loginBlockedSourceIds: [...loginBlockedSourceIds],
        sourceResults,
      })) emitProgress(event);
    }

    // ── Crash/quit recovery staging ───────────────────────────────────────────
    // A FRESH run writes a new manifest + truncates staging; a RESUME keeps the
    // existing manifest/staging and appends the newly-scraped pages. All calls
    // no-op without a canvas path. stageOnPage flushes each page as it completes;
    // HTTP sources are flushed per-source after they finish (below).
    const runStartedAt = initialRunStartedAt;
    let stagingStarted = false;
    const manifestStep = startStep('manifest-searching');
    if (resumeScope) {
      // Keep the recovered manifest/staging and its original run token intact.
      // A gathered-only recovery has no page work to record; changing its stage
      // or starting a fresh run here would truncate the very rows it must score.
      if (!skipProviderCollection) {
        // `setJobRunStage` owns the single authority→manifest transaction.
        // Wrapping it here would queue a second non-reentrant authority lock.
        await assertSearchCurrent();
        const stageAdvanced = await setJobRunStage(canvasFilePath, 'searching', runStartedAt, {
          expectedRunId: activeRunId, nodeId, expectedOperationAuthority: authorityReceipt,
        });
        // Do not ignore a failed compare-and-set. If the manifest vanished or
        // was replaced between the renderer peek and this checkpoint, a
        // recovery must stop here rather than dispatching a provider under an
        // old token.
        if (stageAdvanced !== true) {
          if (!await searchIsCurrent()) return searchSupersededResult();
          if (!hasExactResumeToken) return searchSupersededResult();
          const failure = await exactResumeStageFailure();
          retirePipeline('recovery-superseded', failure.error);
          return { success: false, ...failure };
        }
      }
      // A resume reached this branch only after readRunState found its manifest.
      stagingStarted = !!canvasFilePath;
    } else {
      // Manifest creation is a durable provider admission. Keep it inside the
      // same host authority transaction as the exact receipt check; S2 cannot
      // acknowledge between S1 validation and the manifest rename.
      const manifestAdmission = await withCurrentJobAnalysisOperationAuthority({
        canvasFilePath, hubId: nodeId, ...authorityReceipt,
      }, () => startJobRun(canvasFilePath, {
        runId: activeRunId,
        startedAt: runStartedAt,
        queries,
        careerSnapshotId: careerSnapshotId || null,
        profileFingerprint: normalizedProfileFingerprint || null,
        jobPreferences: activeJobPreferences,
        jobPreferencePlan: activeJobPreferencePlan,
        searchWindow: activeSearchWindow,
        sourceSearchWindows: activeSourceSearchWindows,
        // Compatibility for app versions that can read this manifest but do
        // not yet understand its exact searchWindow object.
        maxAgeDays: ageDays,
        canonicalLocation: location,
        collectionLimits: normalizedCollectionLimits,
        nodeId,
        sourceIds: activeSourceIds,
        requireCareerSnapshot: true,
        operationAuthority: authorityReceipt,
        // The frozen members and pairs (contract section 5).
        ...coordinatorManifestArgs(memberCtx),
        // What this run carried in from earlier blocked runs, for its Resume.
        carriedInputs: carryOver.toSave,
      }));
      const startedRun = manifestAdmission.admitted
        ? manifestAdmission.value
        : { rejected: true, operationSuperseded: true };
      stagingStarted = startedRun?.runId === activeRunId;
      // A saved canvas must have a durable manifest before any source request.
      // Continuing after a failed start used to allow an un-recoverable search to
      // paint a terminal zero and replace prior board results with no forensic
      // record. Unsaved canvases intentionally retain the no-sidecar behavior.
      if (startedRun?.conflict) {
        const ownerLabel = startedRun.ownerNodeId
          ? `Job Search hub ${startedRun.ownerNodeId}`
          : 'an older Job Search run with an unknown owner';
        const error = `${ownerLabel} has unfinished recovery data. Resume it or finish with its saved listings; use Clear career data only if you intentionally want to remove it.`;
        // `startRun` rejected this request under the manifest lock. Restore the
        // previous process-global owner rather than publishing B's short-lived
        // preparing token over A's valid Solve/recovery diagnostics.
        restoreJobsTelemetryIfCurrentRun(nodeId, activeRunId, priorJobsTelemetry);
        logger.warn(`[Jobs][${nodeId}] ${error}`);
        return {
          success: false,
          stagingConflict: true,
          ownerNodeId: startedRun.ownerNodeId || null,
          ownerUnknown: startedRun.ownerUnknown === true,
          error,
        };
      }
      if (startedRun?.rejected === true) {
        const error = 'An approved immutable career snapshot is required before a Job Search recovery manifest can be created.';
        restoreJobsTelemetryIfCurrentRun(nodeId, activeRunId, priorJobsTelemetry);
        logger.warn(`[Jobs][${nodeId}] ${error}`);
        return { success: false, careerSnapshotMissing: true, error };
      }
      if (canvasFilePath && !startedRun) {
        const error = 'Could not initialize durable job-run recovery for this saved canvas. No job sources were queried and existing results were left unchanged.';
        restoreJobsTelemetryIfCurrentRun(nodeId, activeRunId, priorJobsTelemetry);
        logger.warn(`[Jobs][${nodeId}] ${error}`);
        return { success: false, stagingStartFailed: true, error };
      }
      // The run ID is also the correlation token for the in-memory funnel and
      // saved analysis snapshot. It deliberately survives a missing/failed
      // crash-recovery manifest: diagnostics still need to distinguish this
      // search from the prior one even when staging is unavailable.
      if (stagingStarted) checkpointOwned = true;
    }
    endStep(manifestStep);
    // The manifest transaction above is never abandoned midway; a Stop that
    // arrived during it is acted on here, before anything else waits.
    await throwIfSearchAborted();
    const historyStep = startStep('history-finalize');
    // A fresh provider run closes the previous displayed generation. Resume
    // can retry a failed boundary write, but never marks its own displayed
    // rows seen. Re-scoring/combining saved jobs never enters this path.
    const historyAdmission = await withCurrentJobAnalysisOperationAuthority({
      canvasFilePath, hubId: nodeId, ...authorityReceipt,
    }, async () => {
      const finalized = await finalizeDisplayedJobsHistory(canvasFilePath, nodeId, { excludeRunId: activeRunId });
      // A Coordinator's members cannot run on their own while attached, so their
      // own earlier receipts are finalized here. Receipts from Coordinator runs
      // (any run id that is not the member's own) are dropped, not written.
      // Displayed-run history is keyed by the card's node id; pass members share their card's.
      const finalizedCardIds = new Set();
      for (const member of memberCtx.members) {
        const memberCardId = splitPassMemberId(member.memberId).cardId;
        if (finalizedCardIds.has(memberCardId)) continue;
        finalizedCardIds.add(memberCardId);
        await finalizeDisplayedJobsHistory(canvasFilePath, memberCardId, {
          excludeRunId: null,
          // Run ids are `${nodeId}-${startedAt}`: the card's own runs keep its id as prefix.
          discardRun: runId => !String(runId || '').startsWith(`${memberCardId}-`),
        });
      }
      return finalized;
    });
    endStep(historyStep, historyAdmission.admitted ? 'done' : 'failed');
    if (!historyAdmission.admitted) return searchSupersededResult();
    await throwIfSearchAborted();
    jobsTelemetry.pipeline = {
      ...(jobsTelemetry.pipeline || {}),
      runId: activeRunId,
      stagingStarted,
      ts: Date.now(),
    };
    // The manual-browser telemetry is started for this run at the browser phase
    // (withFreshManualScraperTelemetry); it clears only this run's own entries
    // while another Coordinator is scraping, never that run's diagnostics.
    // Rows a query returned without a readable description. Such a query has
    // been walked but not fully read, so it is not reported as finished.
    const unreadRowsByQuery = {};
    // Coordinator runs: rows whose member-outcomes record waits for the late dedups.
    let heldMemberOutcomeRows = [];
    // Coordinator runs: pair indexes of the rows each (source, listing) was saved with.
    const pairProvenance = createPairProvenanceIndex();
    // Coordinator runs: what the shared scrape opened, against each member alone.
    // A resume rebuilds it from the rows its earlier attempt saved.
    const savings = createCoordinatorSavingsRecorder(memberCtx);
    // Sightings fire before a walker's cross-query dedup, so a listing a second
    // pair found again is recorded here even though its repeat card is dropped
    // and never reaches stageOnPage. Row choice is untouched; only the pairs that
    // asked for the listing are remembered.
    const recordSightings = ({ sourceId, queryIndex, page, jobs, rankOffset = 0 }) => {
      if (Number.isSafeInteger(queryIndex) && sourceId) pairProvenance.record(sourceId, stampPairProvenance(jobs, queryIndex));
      savings.recordSighting({ sourceId, queryIndex, page, jobs });
      // Only a load-more page past the first carries an offset (the cards before it were noted on earlier passes).
      if (rankOffset > 0) archiveRun.noteSighting({ sourceId, queryIndex, page, jobs, rankOffset });
      else archiveRun.noteSighting({ sourceId, queryIndex, page, jobs });
    };
    // A resume keeps only the last staged copy of a listing, so its pairIndexes
    // are one pair's. Every staged copy carries the pair that saved it: priming
    // the index with all of them lets apply() restore the union.
    for (const row of recoveredStagedRows) {
      if (row?.job && row.sourceId) pairProvenance.record(row.sourceId, [row.job]);
    }
    for (const row of recoveredStagedRows) {
      if (!row?.job || !row.sourceId) continue;
      // Each page and pair a copy of the listing was saved from, as it was saved.
      for (const { page, pairIndexes, roleScreens } of row.sightings) {
        savings.recordPage({ sourceId: row.sourceId, page, jobs: [{ ...row.job, pairIndexes, roleScreens }] });
      }
    }
    // The saved listing stream: each page's listings are written for the Job
    // Board side as soon as the page is saved, so results do not wait for the
    // rest of the scrape (listingStreamEmitter.js).
    const listingStream = createListingStreamEmitter({
      root: canvasFilePath ? jobListingStreamRoot() : null,
      streamId: nodeId,
      runId: activeRunId,
      location,
      postedSinceFor,
      // Coordinator runs: the summed cap, and each member's own scope.
      jobsPerPlatform: resolveJobsPerPlatform(normalizedCollectionLimits),
      members: memberCtx.members,
      pairMembers: memberCtx.pairMembers,
      logger,
      savedRowCount: recoveredStagedRows.length,
    });
    // A status line is for the reader's display only; failing to write one
    // must never fail the search.
    const listingStreamStatus = (code, detail) => listingStream.status(code, detail)
      .catch(error => logger.warn(`[Jobs][${nodeId}] listing stream status ${code} not written: ${error?.message || error}`));
    // Stream writes run beside the walk (listingStreamEmitter.js): a listing
    // write that failed fails the run at the next page, as it did when each
    // write was awaited.
    const throwIfListingStreamFailed = () => {
      if (listingStream.failed) throw listingStream.failed;
    };
    // The run's last status line ('run-paused' or 'run-failed'), once. Never
    // waited for: a Pause must not wait behind a slow stream write. It still
    // lands after every earlier write of this run.
    endListingStream = (code) => {
      if (listingStreamEnded) return;
      listingStreamEnded = true;
      listingStream.end(code, {}).catch(error => logger.warn(`[Jobs][${nodeId}] listing stream ${code} not written: ${error?.message || error}`));
    };
    // From here the call is a run: its telemetry row reads these parts as they stand when it ends.
    runTelemetry.attach({
      runId: () => activeRunId,
      runOrigin: () => normalizedRunOrigin,
      // The funnel receipt only once this call stamped it.
      search: () => (jobsTelemetry.search?.runId === activeRunId && Number(jobsTelemetry.search?.ts) >= runTelemetry.startedAt ? jobsTelemetry.search : null),
      members: () => memberCtx.members.length,
      queries: () => queries.length,
      platformIds: () => activeSourceIds,
      savings: () => savings.summary(),
      archive: () => archiveRun.summary(),
      coverage: () => coverageRun.summary(),
      stream: () => listingStream.counts(),
    });
    const streamStartStep = startStep('listing-stream-start');
    await listingStream.runStarted({
      queries,
      sourceIds: activeSourceIds,
      canonicalLocation: location,
      rawLocation: typeof rawLocation === 'string' ? rawLocation : '',
      countryScope: typeof countryScope === 'string' ? countryScope : '',
      searchWindow: activeSearchWindow,
      sourceSearchWindows: activeSourceSearchWindows || null,
      careerSnapshotId: careerSnapshotId || null,
      // A resumed run continues the preferences its manifest restored above, not
      // what this request carried.
      jobPreferences: activeJobPreferences,
      jobPreferencePlan: activeJobPreferencePlan || null,
      resumed: resume === true,
      // Coordinator runs: what the Board judges each member's listings by.
      members: memberRunInputs(memberCtx.members),
    });
    // The run starts without waiting for this line to land; the step records
    // how long it took (an append can wait on a BigQuery fetch of the stream's
    // newest day).
    listingStream.flush().then(() => endStep(streamStartStep), () => endStep(streamStartStep, 'failed'));
    // A resumed run sends the listings its earlier attempt saved that the stream
    // does not already hold from this run (the earlier attempt predates the
    // stream, or its write did not land). The rest are only counted as sent:
    // writing them all again grew the stream by 76 MB on every Resume of a
    // 10,000-listing run (`saved`, listingStreamEmitter.js).
    if (recoveredStagedRows.length > 0) {
      const recoveredBySource = new Map();
      for (const row of recoveredStagedRows) {
        if (!row?.job || !row.sourceId) continue;
        const rows = recoveredBySource.get(row.sourceId) || [];
        rows.push({ ...row.job, source: row.sourceId });
        recoveredBySource.set(row.sourceId, rows);
      }
      const replayStep = startStep('listing-stream-replay');
      // The replay reads the stream's send index, so this run's earlier writes
      // land first. A Pause stops the wait; whatever was queued still lands.
      await untilAborted(listingStream.flush());
      await throwIfSearchAborted();
      for (const [sourceId, jobs] of recoveredBySource) {
        readElsewhere.add(sourceId, jobs);
        await untilAborted(listingStream.page({ sourceId, jobs, saved: true }));
        await throwIfSearchAborted();
        throwIfListingStreamFailed();
      }
      endStep(replayStep);
    }
    const stageOnPage = async ({ sourceId, query, queryIndex = null, page, jobs: pageJobs, terminal = false, nextStart = null }) => {
      // Step marks name the stretch an app-process stall fell in (bug report, PERF).
      noteMainStep('search:stage-page');
      // Coordinator runs: the row says which pair found it, saved with the row
      // (a resume reads it back) and remembered here for the post-gather
      // per-member cap. The stream strips it before writing.
      const jobs = stampPairProvenance(pageJobs, queryIndex);
      if (Number.isSafeInteger(queryIndex)) pairProvenance.record(sourceId, jobs);
      savings.recordPage({ sourceId, page, jobs });
      archiveRun.noteRead(sourceId, jobs);
      if (Number.isSafeInteger(queryIndex) && Array.isArray(jobs)) {
        const unread = jobs.filter(job => job?.descriptionDeferredReason || !hasResolvedJobDescription(job)).length;
        if (unread > 0) {
          const key = `${sourceId}#${queryIndex}`;
          unreadRowsByQuery[key] = (unreadRowsByQuery[key] || 0) + unread;
        }
      }
      await assertSearchCurrent();
      await beforeSearchStageWrite({ phase: 'before-page-stage', sourceId, nodeId, runId: activeRunId });
      await assertSearchCurrent();
      const saved = await recordSourcePage(canvasFilePath, {
        sourceId, query, queryIndex, page, jobs, terminal, nextStart, now: Date.now(), expectedRunId: activeRunId, nodeId,
        expectedOperationAuthority: authorityReceipt,
      });
      await assertSearchCurrent();
      // Unsaved canvases deliberately have no sidecar, so recordSourcePage is
      // a no-op there. A saved canvas must never continue past a failed write.
      if (canvasFilePath && saved !== true) throw new Error(`Could not durably checkpoint ${sourceId} query page ${page}.`);
      // A job read here is not opened again on a later platform (G1): only after the save, so a row that never became durable is never skipped for.
      readElsewhere.add(sourceId, jobs);
      // Saved first, then sent: a listing the reader has is always one a resume can also recover.
      // The write is queued, not waited for; a failed earlier write fails the run here.
      throwIfListingStreamFailed();
      await listingStream.page({ sourceId, query, queryIndex, queryTotal: queries.length, page, jobs });
    };

    // Close the interval after the searching-stage compare-and-set and before
    // either browser or HTTP work is scheduled. Individual source dispatches
    // repeat this fence because a source can wait for its site (another
    // Coordinator scraping it) while another run changes the durable manifest.
    if (hasExactResumeToken) {
      const ownershipStep = startStep('resume-ownership');
      const failure = await inspectExactResumeOwnership();
      endStep(ownershipStep, failure ? 'failed' : 'done');
      if (failure) {
        retirePipeline('recovery-superseded', failure.error);
        return { success: false, ...failure };
      }
    }
    await throwIfSearchAborted();

    // 1. Run browser collection (manual) and API sources concurrently.
    // Individual API source failures (e.g. Dice 500) are source-level errors —
    // they return 0 jobs with a warning and do NOT abort the pipeline.
    // (The run's abort signal is set up near the top of this handler.)
    pageTitleScreenSignal = combinedSignal;

    // ── Browser sources: one group per SITE, run at the same time ───────────────
    // Owner rule (2026-12-10): every
    // Coordinator runs at once, and at most one scrape of a site (the host the
    // scrape opens) runs at a time across the app. So the browser phase is one
    // group per (source, host): Indeed per country host, Glassdoor per host,
    // ZipRecruiter and Google on their one host. Each group takes its site slot,
    // then its own browser folder's lock (site slot -> folder lock, the one lock
    // order), prepares that folder, and scrapes. Groups run concurrently with
    // sibling abort; INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES=1 runs them one
    // after another in BROWSER_SCRAPE_ORDER. The pure-HTTP sources run
    // concurrently via fetchHttpSources, each under its own site slot.
    const queryTotal = getQueryProgressTotal(queries);

    // Data-driven scrape order: sources that recently forced the user to manually
    // solve a challenge (captcha / login wall) run FIRST, so the user clears them
    // up front and can walk away while the rest finish unattended. No source is
    // pinned — Indeed auto-handles its CF (never waits for the user) so it sinks
    // unless its history says otherwise; Google/Glassdoor, which DO wait via
    // waitForReady, rise. First run / clean history = the default order.
    const activeBrowserSources = BROWSER_SCRAPE_ORDER.filter(
      sid => ACTIVE_SOURCE_ID_SET.has(sid) && runnableSourceScope.has(sid),
    );
    const browserOrder = orderBrowserSources(activeBrowserSources);
    if (browserOrder.length) {
      logger.info(`[Jobs] Browser scrape order (manual-verification-first): ${browserOrder.join(' → ')}`);
    }

    // Indeed runs via its OWN driver (separate from the manual trio's
    // scrapeManualSources), one call per Indeed host, each in that host's own
    // browser folder (browser-data-indeed for www.indeed.com, a seeded copy per
    // regional host) under that folder's lock.
    // Coordinator runs hand Indeed each query's own location (and so its Indeed
    // site) and the savings sightings in their own argument slots below.
    const fetchIndeedListingsBrowser = fetchIndeedListingsBrowserForRun;
    // The Indeed walk this run owes: unfinished queries of pairs Indeed serves.
    const indeedRunPlan = () => restrictPlanToEligible(
      selectIndeedResumePlan(queries, queryPlans?.indeed, normalizedCollectionLimits, memberCtx.pairPageLimits),
      index => pairEligibility.eligible('indeed', index),
    );
    // The Indeed host a query searches on, chosen exactly as the driver chooses
    // it: the query's own (pair) location when the run carries one, else the
    // run's location.
    const indeedHostOfQuery = (index) => {
      const own = Array.isArray(memberCtx.locations) && typeof memberCtx.locations[index] === 'string'
        ? memberCtx.locations[index].trim() : null;
      return indeedHostForLocation(own == null ? location : own);
    };
    // One Indeed host's walk. Emits no terminal card event: a run with two
    // Indeed hosts reports the source once, after both (see runIndeedBranch).
    const runIndeed = async (indeedPlan, { host, profileId = 'indeed', userDataDir = null } = {}) => {
      await assertSearchCurrent();
      const activeIndeedIndexes = indeedPlan.indexes;
      let indeedResult;
      try {
        // The walk's telemetry is kept under this run and host, so another
        // Coordinator's Indeed (or this run's other Indeed host) never resets it.
        const r = await runInScrapeCall({
          runId: activeRunId, nodeId, sourceId: 'indeed', hostKey: `indeed@${host}`, visitedSourceIds: ['indeed'],
        }, () => fetchIndeedListingsBrowser(indeedPlan.queries, combinedSignal, walkAgeDaysForQueries('indeed', indeedPlan.queries), userDataDir, (detail) => {
          emitProgress({ nodeId, sourceId: 'indeed', status: 'searching', count: 0, detail, completed: getCompletedQueriesFromDetail(detail, queryTotal), total: queryTotal });
        }, indeedPlan.startPages, stageOnPage, location, normalizedCollectionLimits, indeedPlan.pageBudgets, true, activeIndeedIndexes, walkPostedSinceFor('indeed'), alreadyReadBySource.indeed || null,
          // Listings still owed from before Indeed's date moved are opened whatever their date.
          owedBySource.indeed || null,
          titleScreenBySource.indeed || null,
          memberCtx.locations,
          recordSightings,
          prefillBySource.indeed || null,
          profileId));
        await afterSearchProviderResult('indeed', r);
        await assertSearchCurrent();
        // Observation of the session the scrape actually ran with — survives
        // regardless of whether the scrape found any jobs (see BUG 3/4). Kept
        // per folder: a regional folder's needs-login is that folder's only.
        await syncIndeedSessionStatusFromScrape(r?.sessionDiagnostics, r?.warning, { profileId });
        const rawJobs = Array.isArray(r?.items) ? r.items : [];
        const gathered = r?.gathered ?? rawJobs.length;
        // Do not reapply a pre-window aggregate slice here.  The source-wide
        // admission cap below is deliberately after exact date/source-identity
        // filtering, so eligible later rows can fill slots occupied above by
        // stale or duplicate cards.
        const jobs = rawJobs;
        indeedResult = {
          sourceId: 'indeed', jobs, warning: r?.warning || null, gathered,
          providerGathered: r?.providerGathered,
          relevanceDropped: r?.relevanceDropped,
          preCapRelevanceDropped: r?.preCapRelevanceDropped,
          relevanceRejected: r?.relevanceRejected,
          enrichment: r?.enrichment || null,
          pagesFetched: r?.pagesFetched,
          stopReasons: r?.stopReasons,
          truncated: r?.truncated === true,
          cap: r?.cap || null,
          ...(Number.isSafeInteger(r?.pageShapeFailures) && r.pageShapeFailures > 0 ? { pageShapeFailures: r.pageShapeFailures } : {}),
          // Dated cards outside the posted window (see selectIndeedPageRows).
          ...(Number.isSafeInteger(r?.windowDropped) && r.windowDropped >= 0 ? { windowDropped: r.windowDropped } : {}),
          ...(Number(r?.alreadyReadSkipped) > 0 ? { alreadyReadSkipped: r.alreadyReadSkipped, readEarlierSkipped: r.readEarlierSkipped || 0 } : {}),
          ...(Number(r?.officialPostingSkipped) > 0 ? { officialPostingSkipped: r.officialPostingSkipped } : {}),
        };
      } catch (error) {
        if (isJobOperationSupersededError(error)) throw error;
        indeedResult = { sourceId: 'indeed', jobs: [], error: error?.message || String(error) };
      }
      return indeedResult;
    };
    const emitIndeedTerminal = (indeedResult) => {
      emitProgress({
        nodeId, sourceId: 'indeed',
        status: (indeedResult.error || indeedResult.warning?.severity === 'block') ? 'error' : 'done',
        count: indeedResult.jobs.length,
        warning: indeedResult.warning || null,
        completed: queryTotal, total: queryTotal,
      });
    };

    // A source result is terminal from the renderer's perspective. Normally
    // manualScraper emits no overlay paints after onResult, but keep that
    // ordering invariant at the IPC boundary too: a future teardown/retry paint
    // must never turn a finished source card back into "Searching…".
    const terminalManualSourceIds = new Set();
    const onManualResult = (res) => {
      const sourceId = res.id.replace(/-\d+$/, '');
      const count = Array.isArray(res.data) ? res.data.length : 0;
      const total = sourceTaskIds[sourceId]?.length || 1;
      const blocked = res.warning?.severity === 'block';
      emitManualSourceTerminal(sourceId, [{ result: res, tasks }], { count, total, blocked });
    };
    // The one terminal card event of a manual source. A source split over two
    // hosts (Glassdoor .com and .ca) reports once, after both: blocked when
    // either was, with every row counted and the blocked host's URLs to reopen.
    // `entries` are { result, tasks } with the tasks that result's walk had (the
    // scraper's query indexes count within those).
    const emitManualSourceTerminal = (sourceId, entries, summary = null) => {
      const list = entries.filter(entry => entry?.result);
      const count = summary?.count ?? list.reduce((total, entry) => total + (Array.isArray(entry.result.data) ? entry.result.data.length : 0), 0);
      const total = summary?.total ?? (sourceTaskIds[sourceId]?.length || 1);
      const blocked = summary?.blocked ?? list.some(entry => entry.result.warning?.severity === 'block');
      const res = list.find(entry => entry.result.warning?.severity === 'block')?.result
        || list.find(entry => entry.result.warning)?.result
        || list[0]?.result
        || { id: `${sourceId}-0`, warning: null };
      // manualScraper resolves Glassdoor's textual location in-browser and
      // mutates task.url to append locId/locT immediately before navigation.
      // sourceFirstUrl/taskUrlById were initially copied before that mutation,
      // so a later Solve reopened the locKeyword-only (effectively nationwide)
      // URL rather than the exact page that was scraped. Refresh this small
      // telemetry/index from the live task objects before emitting the warning.
      refreshManualSourceUrlIndex(tasks, sourceId, sourceFirstUrl, taskUrlById, res.id);
      if (blocked) {
        const blockedUrls = list
          .filter(entry => entry.result.warning?.severity === 'block')
          .flatMap(entry => orderedBlockedManualSourceUrls(
            entry.tasks, sourceId, entry.result.executedQueries, entry.result.detailBlock?.firstQuery, entry.result.detailBlock?.firstQueryIndex,
          ));
        // The source card must open the actual blocked q2/q3 route, not q1.
        if (blockedUrls[0]) sourceFirstUrl[sourceId] = blockedUrls[0];
        sourceBlockedUrls[sourceId] = blockedUrls;
      }
      emitProgress({
        nodeId, sourceId,
        status: blocked ? 'error' : 'done',
        count, completed: total, total,
        warning: res.warning || null,
        url: sourceFirstUrl[sourceId] || null,
      });
      terminalManualSourceIds.add(sourceId);
    };

    // Record a browser source's terminal status the MOMENT it finishes, instead
    // of waiting for the post-gather loop far below. Every browser source runs
    // in its own folder beside the others (and may first wait for its site while
    // another Coordinator scrapes it); a single source can hold its site for a
    // very long time (a challenge wait is unbounded by design),
    // so a run that dies during
    // the gather used to leave every already-finished source at 'pending' — and
    // resume re-scrapes anything not marked 'done', discarding rows that are
    // already staged on disk. A clean completion is terminal even when it found
    // zero rows; cancellation, abort, and block-severity outcomes stay retryable.
    const markGatheredSourceTerminal = async (sourceId, results) => {
      if (!canvasFilePath) return;
      const rows = Array.isArray(results) ? results : [];
      // A returned partial envelope after cancellation is not a completion.
      // Keep this source pending so startup recovery retries its unfinished
      // provider work; only a clean, non-interrupted zero is terminal.
      if (combinedSignal.aborted || rows.some(row => row?.cancelled === true || row?.stopReason === 'aborted')) return;
      // manualScraper results carry `data`; the Indeed driver carries `jobs`.
      // A source that yielded some rows but then throttled (for example
      // RemoteOK's base feed succeeded while a bounded tag feed failed) is
      // recoverable partial work, not a clean staged completion. Preserve its
      // rows, but keep the manifest retryable so resume does not silently
      // declare the missing provider scope complete.
      const blocked = rows.some(r => ['block', 'throttle'].includes(r?.warning?.severity) || r?.error || r?.retryablePartial === true);
      // A clean provider completion with zero matching rows is still terminal.
      // Leaving it pending made a later app restart re-dispatch an already
      // completed source merely because it had nothing to stage.
      const terminalWarnings = rows.map(row => row?.warning).filter(Boolean);
      await assertSearchCurrent();
      await beforeSearchStageWrite({ phase: 'before-source-status', sourceId, nodeId, runId: activeRunId });
      await assertSearchCurrent();
      const marked = await markSourceStatus(
        canvasFilePath,
        sourceId,
        blocked ? 'blocked' : 'done',
        Date.now(),
        {
          expectedRunId: activeRunId,
          nodeId,
          expectedOperationAuthority: authorityReceipt,
          recoveryDisposition: blocked
            ? jobSourceRecoveryDisposition(sourceId, terminalWarnings)
            : null,
          collectionScopeCaveats: collectionScopeCaveatsFromSourceResults({
            [sourceId]: { locationScopeUnenforced: rows.some(row => row?.locationScopeUnenforced === true) },
          }),
          pageShapeFailures: rows.reduce((sum, row) => sum + (Number.isSafeInteger(row?.pageShapeFailures) && row.pageShapeFailures > 0 ? row.pageShapeFailures : 0), 0),
          titleScreenSkipped: Math.max(0, Math.floor(Number(pageTitleScreen?.stats?.()?.[sourceId]?.mismatched) || 0)),
          // Dated cards the walker dropped for being outside the window. Saved
          // here, when the source finishes, because a segment paused after
          // this point never reaches the post-gather status write, and every
          // later segment reads this count back from the manifest only. Without
          // it a resumed Google run measured only its mostly undated survivors
          // and raised a false "posted date missing" alarm (2026-12-09).
          // Rows that report no count (the jobs-shaped results) leave the saved
          // value alone.
          windowDropped: rows.some(row => row && Object.hasOwn(row, 'windowDropped'))
            ? rows.reduce((sum, row) => sum + (Number.isSafeInteger(row?.windowDropped) && row.windowDropped > 0 ? row.windowDropped : 0), 0)
            : undefined,
          // Cards an earlier blocked run read and this walk left unopened.
          // Saved for the same reason: a later segment restores it from the
          // manifest, or the field checks lose that part of their denominator.
          // Indeed omits the count when it is 0, so rows without it leave the
          // saved value alone.
          readEarlierSkipped: rows.some(row => row && Object.hasOwn(row, 'readEarlierSkipped'))
            ? rows.reduce((sum, row) => sum + (Number.isSafeInteger(row?.readEarlierSkipped) && row.readEarlierSkipped > 0 ? row.readEarlierSkipped : 0), 0)
            : undefined,
        },
      );
      await assertSearchCurrent();
      if (marked !== true) throw new Error(`Could not durably record ${sourceId} completion.`);
      void listingStreamStatus(blocked ? 'source-stopped' : 'source-finished', { sourceId });
    };

    const runBrowserSourcesInOrder = async () => {
      noteMainStep('search:browser-phase');
      let indeedResult = null;
      const manualResultsBySource = {};
      // Fresh manual-solve flags for THIS run only: another Coordinator's run
      // keeps its own (scrapeVerification.js keys them by run).
      resetManualSolveTracking(activeRunId);
      const sequentialBrowserSources = process.env.INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES === '1';
      const trioOrder = browserOrder.filter(sid => sid !== 'indeed');
      // One group per site: site slot, then the site's own folder (prepared,
      // then locked). Groups run at once with sibling abort (one branch failing
      // stops the rest, like the outer gather), or one after another under the
      // sequential setting. See createSiteGroupRunner.
      const { runBranches, runIndeedHostGroups, withSiteSlotAndFolder } = createSiteGroupRunner({
        signal: combinedSignal,
        nodeId,
        sequential: sequentialBrowserSources,
        // Who holds a site slot, for the bug report and for another run's
        // "Waiting for <site>" text. Ids only.
        owner: () => ({ nodeId, runId: activeRunId, kind: 'coordinator' }),
        onBranchFailure: (error) => {
          if (!signal?.aborted && !pipelineAbort.signal.aborted) pipelineAbort.abort(error);
        },
        emitProgress,
        prepareFolder: ensurePlatformProfileWaiting,
        withFolderLock: withProfileLock,
        sourceLabel: sourceId => JOB_SOURCE_DISPLAY_NAMES[sourceId] || sourceId,
        logger,
      });

      const runIndeedBranch = async (unit) => {
        const sid = 'indeed';
        if (combinedSignal.aborted) return;
        await assertSearchCurrent();
        // Keep the dispatch ledger truthful too: an all-terminal Indeed
        // recovery has no provider work and must not look like it launched.
        const allIndeedQueriesTerminal = queries.length > 0
          && queries.every((_query, index) => queryPlans?.indeed?.[index]?.terminal === true);
        const plan = indeedRunPlan();
        if (plan.indexes.length === 0) {
          // An interrupted source can contain only already-terminal query slots.
          // Do not wait for a site or launch Chrome just to rediscover them.
          await throwIfExactResumeSuperseded();
          if (!allIndeedQueriesTerminal) recordJobSourceDispatch(sid, activeRunId);
          indeedResult = { sourceId: 'indeed', jobs: [], gathered: 0, terminalQueriesSkipped: true };
          await assertSearchCurrent();
          await markGatheredSourceTerminal('indeed', [indeedResult]);
        } else {
          let dispatched = false;
          // One walk of a plan per Indeed host, each on its own site slot and
          // folder; the first walk and an in-run Solve re-walk share it.
          const walkIndeedPlan = async (plan) => {
          const hostGroups = groupIndeedPlanByHost(plan, indeedHostOfQuery);
          if (hostGroups.length > 1) {
            logger.info(`[Jobs][${nodeId}] Indeed: ${hostGroups.map(group => `${group.host} (${group.plan.indexes.length} quer${group.plan.indexes.length === 1 ? 'y' : 'ies'})`).join(', ')}`);
          }
          emitProgress({ nodeId, sourceId: 'indeed', status: 'pending', count: 0, completed: 0, total: queryTotal });
          // By default the hosts share one site slot and Cloudflare zone, so a
          // block or throttle on one host leaves the rest to Continue instead
          // of walking them (runIndeedHostGroups).
          const hostResults = await runIndeedHostGroups(hostGroups, group => withSiteSlotAndFolder(
            { sourceId: sid, host: group.host },
            async ({ profileId, userDataDir }) => {
              if (combinedSignal.aborted) return null;
              await assertSearchCurrent();
              await throwIfExactResumeSuperseded();
              if (!dispatched) {
                dispatched = true;
                if (!allIndeedQueriesTerminal) recordJobSourceDispatch(sid, activeRunId);
              }
              // A folder that could not be prepared is passed as no folder: the
              // driver then tries once more and returns its own retryable warning.
              return runIndeed(group.plan, { host: group.host, profileId, userDataDir });
            },
          ));
          return hostResults.filter(Boolean);
          };
          // The person's check: login or challenge window on the folder lock only (no site slot).
          const openIndeedSolveWindow = async (warning) => {
            const state = warning.resumeState;
            const challengeUrl = String(state.challengeUrl || '');
            const firstIndex = Number.isSafeInteger(state.queryIndexes?.[0]) ? state.queryIndexes[0] : 0;
            const site = solveSiteFor('indeed', challengeUrl || `https://${indeedHostOfQuery(firstIndex)}/`);
            const notCleared = (code, evidence, suggestion, extra = {}) => ({
              cleared: false,
              warning: { code, severity: 'block', evidence, suggestion, resumeState: state, ...extra },
            });
            try {
              if (state.mode === 'native-login') {
                const login = await runPlatformLoginFlow('indeed', event.sender, { signal: combinedSignal, host: site.host });
                if (!login?.connected || login?.inconclusive) {
                  return notCleared('needs-login', login?.reason || 'Indeed login window closed without a confirmed connection.', 'Complete the sign-in in the Chrome window, then click Log in again.', { actionLabel: 'Log in' });
                }
                stampIndeedLoginConfirmed(site.profileId);
                return { cleared: true };
              }
              if (!challengeUrl) return { cleared: false, warning };
              await ensurePlatformProfileWaiting(site.profileId, combinedSignal, 'job Indeed native challenge folder seed');
              const nativeResult = await withProfileLock(site.profileId, () => openNativeIndeedChallengeWindow(challengeUrl, event.sender, { challengeObserved: true, signal: combinedSignal, profileId: site.profileId }), combinedSignal, 'job Indeed native challenge');
              const nativeOutcome = String(nativeResult?.result || '');
              const disposition = nativeChallengeTerminalDisposition(nativeOutcome);
              if (disposition === 'blocked') {
                return notCleared('scrape-failed', `Native Indeed verification ended ${nativeOutcome}.`, nativeOutcome === 'hard-block'
                  ? 'Indeed returned a non-interactive block. Wait before retrying, or use a different network/session.'
                  : 'Complete the check in the real Chrome window, then click Solve again.');
              }
              // Inconclusive is not negative: the re-walk probes and decides.
              return { cleared: true, inconclusive: disposition !== 'cleared' };
            } catch (error) {
              return notCleared('scrape-failed', `Could not open native Indeed verification: ${error?.message || error}`, 'Close other Chrome login windows and click Solve again.');
            }
          };
          // The walk a blocked Indeed result still owes, in the shape indeedRunPlan returns.
          const indeedPlanFromResumeState = (state) => {
            const remaining = Array.isArray(state?.remainingQueries) ? state.remainingQueries : [];
            if (remaining.length === 0) return null;
            const sameLength = list => Array.isArray(list) && list.length === remaining.length;
            const indexes = sameLength(state.queryIndexes) && state.queryIndexes.every(index => Number.isSafeInteger(index) && index >= 0)
              ? state.queryIndexes.slice() : remaining.map((_query, index) => index);
            const startPages = sameLength(state.startPages)
              ? state.startPages.map(page => Math.max(0, Math.floor(Number(page) || 0)))
              : remaining.map((_query, index) => (index === 0 ? Math.max(0, Math.floor(Number(state.startPage) || 0)) : 0));
            const originalBudget = new Map(plan.indexes.map((index, at) => [index, plan.pageBudgets[at]]));
            const pageBudgets = sameLength(state.pageBudgets) && state.pageBudgets.every(value => Number.isSafeInteger(value) && value >= 0)
              ? state.pageBudgets.slice() : indexes.map(index => originalBudget.get(index));
            return { indexes, queries: remaining.slice(), startPages, pageBudgets };
          };
          const isIndeedSolveBlock = (warning) => warning?.severity === 'block'
            && (warning?.resumeState?.mode === 'native-challenge' || warning?.resumeState?.mode === 'native-login');
          const first = await walkIndeedPlan(plan);
          // A run stopped before any Indeed host started has nothing to record.
          if (first.length === 0) return;
          indeedResult = mergeIndeedHostResults(first);
          emitIndeedTerminal(indeedResult);
          // A blocked walk waits for a Solve while other sources still run; the
          // source is marked terminal only once the wait ends (quiet or clean).
          let aborted = false;
          while (isIndeedSolveBlock(indeedResult.warning)) {
            const waited = await unit.waitForSolve({ sourceId: sid, warning: indeedResult.warning, signal: combinedSignal });
            if (waited.kind === 'aborted') { aborted = true; break; }
            if (waited.kind !== 'solve') break;
            const { request } = waited;
            logger.info(`[Jobs][${nodeId}] in-run solve: indeed request (${indeedResult.warning.resumeState.mode})`);
            try {
              const opened = await openIndeedSolveWindow(indeedResult.warning);
              if (!opened.cleared) {
                logger.info(`[Jobs][${nodeId}] in-run solve: indeed not-cleared`);
                indeedResult = { ...indeedResult, warning: opened.warning };
                request.settle({ outcome: 'not-cleared', warning: opened.warning });
                emitIndeedTerminal(indeedResult);
                continue;
              }
              logger.info(`[Jobs][${nodeId}] in-run solve: indeed cleared${opened.inconclusive ? ' (inconclusive)' : ''}`);
              request.settle({ outcome: 'cleared' });
              // Progress merging keeps the last warning unless an event clears it.
              emitProgress({ nodeId, sourceId: 'indeed', status: 'searching', count: indeedResult.jobs.length, completed: 0, total: queryTotal, warning: null });
              const rewalkPlan = indeedPlanFromResumeState(indeedResult.warning.resumeState);
              if (!rewalkPlan) break;
              const again = await walkIndeedPlan(rewalkPlan);
              if (again.length === 0) { aborted = true; break; }
              // Rows add up; the warning and status come from the new walk only.
              indeedResult = mergeIndeedHostResults([{ ...indeedResult, warning: null, error: undefined }, ...again]);
              emitIndeedTerminal(indeedResult);
            } finally {
              request.settle({ outcome: 'not-cleared' });
            }
          }
          if (aborted) return;
          await assertSearchCurrent();
          await markGatheredSourceTerminal('indeed', [indeedResult]);
        }
        // Record this source's outcome for the NEXT run's order: did it require
        // user-operated verification? Indeed returns its native challenge for a
        // later Continue click, so mark that required handoff here before the
        // one per-run sample is persisted.
        if (indeedWarningRequiresManualVerification(indeedResult?.warning)) {
          markManualSolveRequired(sid, activeRunId);
        }
        recordVerificationOutcome(sid, wasManualSolveRequired(sid, activeRunId));
      };

      // One manual source (ZipRecruiter, Google, Glassdoor): one walk per host it
      // opens, each on its own site slot and its own browser folder.
      const runManualSourceBranch = async (sid, orderIndex, unit) => {
        if (combinedSignal.aborted) return;
        const sourceTasks = tasks.filter(t => t.sourceId === sid);
        if (!sourceTasks.length) return;
        let dispatched = false;
        // One walk of some of the source's tasks, per host; the first walk and
        // an in-run Solve re-walk share it.
        const walkManualTasks = async (sourceTasks, { rewalk = false } = {}) => {
        const hostGroups = groupTasksByHost(sid, sourceTasks);
        const split = hostGroups.length > 1;
        const groupResults = await runBranches(hostGroups.map(group => () => withSiteSlotAndFolder(
          { sourceId: sid, host: group.host, url: group.tasks[0]?.url || null },
          async ({ profileId, userDataDir, profileError }) => {
            if (combinedSignal.aborted) return null;
            await assertSearchCurrent();
            await throwIfExactResumeSuperseded();
            if (!dispatched) {
              dispatched = true;
              recordJobSourceDispatch(sid, activeRunId);
            }
            // A split source reports its card once, after every host (below).
            // A re-walk reports its card once, from the merged results.
            const onResult = (split || rewalk) ? null : onManualResult;
            if (profileError) {
              // The folder could not be prepared: a retryable block for this
              // source, never a failure of the whole run.
              const busy = manualSourceProfileBusyResult(sid, `${profileLabel(profileId) || profileId} browser folder could not be prepared: ${profileError?.message || profileError}`);
              onResult?.(busy);
              return { tasks: group.tasks, results: [busy] };
            }
            const results = await scrapeManualSources(group.tasks, onResult, combinedSignal, stageOnPage, {
              sourceIndexBase: orderIndex, sourceTotal: trioOrder.length,
              // This walk's telemetry belongs to this run and site, and it
              // scrapes in the site's own folder (prepared and locked above).
              runId: activeRunId, nodeId, hostKey: `${sid}@${group.host}`, profileId, userDataDir,
              // The manual browser sources were the only ones with no mid-flight
              // progress channel: onManualResult fires once per finished task and
              // stageOnPage only writes the crash-recovery sidecar, so a
              // multi-minute Glassdoor walk delivered exactly one 'searching'
              // event and then nothing. Indeed and LinkedIn already report this
              // way; this closes the gap for the rest, and because emitProgress
              // also restamps jobsTelemetry.pipeline.ts, it is what keeps the
              // report's liveness clock ticking during a browser walk.
              onActivity: (beat) => {
                const activitySourceId = beat.sourceId || sid;
                if (terminalManualSourceIds.has(activitySourceId)) return;
                emitProgress({
                  nodeId,
                  sourceId: activitySourceId,
                  status: 'searching',
                  // Omitted (not zeroed) when the beat carries no total, so
                  // mergeSourceProgress keeps the last known count instead of
                  // blanking a card that already showed one.
                  ...(beat.count != null ? { count: beat.count } : {}),
                  // Finished queries: without this the card's "Search tasks"
                  // stayed at 0 of N until the whole source ended — a day-long
                  // Glassdoor walk read "0 of 8" with six queries done.
                  ...browserQueryProgress(beat, sourceTaskIds[activitySourceId]?.length),
                  detail: beat.status || null,
                  url: sourceFirstUrl[activitySourceId] || null,
                });
              },
            });
            return { tasks: group.tasks, results };
          },
        )));
        const ran = groupResults.filter(Boolean);
        const entries = ran.flatMap(entry => entry.results.map(result => ({ result, tasks: entry.tasks })));
        if (split && !rewalk) emitManualSourceTerminal(sid, entries);
        return { ran, entries };
        };
        const afterManualWalk = async (r) => {
        await afterSearchProviderResult(sid, r);
        // The saved status can outlive the cookies it describes; the walk
        // just proved this profile is signed out.
        const signInWall = r.find(row => row?.warning?.code === 'login-required')?.warning;
        if (signInWall) await invalidatePlatformSessionStatus(sid, signInWall.evidence).catch(error => logger.warn(`[Jobs] Could not record ${sid} as signed out: ${error?.message || error}`));
        await assertSearchCurrent();
        };
        // The person's check on the blocked URL, under the source's site slot and folder.
        const openManualSolveWindow = async () => {
          const url = sourceBlockedUrls[sid]?.[0] || sourceFirstUrl[sid] || null;
          if (!url) return false;
          try {
            const site = solveSiteFor(sid, url);
            const solved = await withSiteSlotAndFolder(
              { sourceId: sid, host: site.host, url },
              async ({ profileId, userDataDir, profileError }) => {
                if (profileError || combinedSignal.aborted) return null;
                return openCaptchaResolveWindow(url, event.sender, combinedSignal, null, null, null, { profileId, userDataDir });
              },
            );
            return solved?.resolved === true;
          } catch (error) {
            logger.warn(`[Jobs][${nodeId}] in-run solve: ${sid} window failed: ${error?.name || 'error'}`);
            return false;
          }
        };
        // Only the queries the manifest says are unfinished, from their saved pages.
        const rebuildUnfinishedManualTasks = async () => {
          let ledger = null;
          try {
            const state = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
            ledger = state?.manifest?.sources?.[sid] || null;
          } catch (error) {
            logger.warn(`[Jobs][${nodeId}] in-run solve: ${sid} manifest unreadable (${error?.name || 'error'}); walking all queries`);
          }
          const cursors = computeResumeStartPagesByQuery(ledger, queries);
          return buildCandidateTasks({
            onlySources: new Set([sid]),
            startPageBySourceQuery: { ...(queryPlans || {}), [sid]: cursors },
          }).filter(task => task.sourceId === sid && runnableSourceScope.has(task.sourceId));
        };
        const first = await walkManualTasks(sourceTasks);
        // A run stopped before this source started has nothing to record.
        if (!dispatched || first.ran.length === 0) return;
        let entries = first.entries;
        await afterManualWalk(entries.map(entry => entry.result));
        // A blocked walk waits for a Solve while other sources still run; the
        // source is marked terminal only once the wait ends (quiet or clean).
        let aborted = false;
        for (;;) {
          const blockedResult = entries.find(entry => entry.result?.warning?.severity === 'block')?.result;
          if (!blockedResult) break;
          const waited = await unit.waitForSolve({ sourceId: sid, warning: blockedResult.warning, signal: combinedSignal });
          if (waited.kind === 'aborted') { aborted = true; break; }
          if (waited.kind !== 'solve') break;
          const { request } = waited;
          logger.info(`[Jobs][${nodeId}] in-run solve: ${sid} request`);
          try {
            if (!await openManualSolveWindow()) {
              logger.info(`[Jobs][${nodeId}] in-run solve: ${sid} not-cleared`);
              request.settle({ outcome: 'not-cleared' });
              continue;
            }
            logger.info(`[Jobs][${nodeId}] in-run solve: ${sid} cleared`);
            request.settle({ outcome: 'cleared' });
            terminalManualSourceIds.delete(sid);
            emitProgress({ nodeId, sourceId: sid, status: 'pending', count: 0, completed: 0, total: sourceTaskIds[sid]?.length || 1, url: sourceFirstUrl[sid] || null, warning: null });
            const rewalkTasks = await rebuildUnfinishedManualTasks();
            // Earlier rows stay; a result that had stopped on the block no longer carries it.
            const kept = entries.map(entry => (entry.result?.warning?.severity === 'block'
              ? { ...entry, result: { ...entry.result, warning: null, error: undefined, retryablePartial: undefined } }
              : entry));
            let fresh = [];
            if (rewalkTasks.length > 0) {
              const again = await walkManualTasks(rewalkTasks, { rewalk: true });
              if (again.ran.length === 0) { aborted = true; break; }
              fresh = again.entries;
              await afterManualWalk(fresh.map(entry => entry.result));
            }
            entries = [...kept, ...fresh];
            emitManualSourceTerminal(sid, entries);
          } finally {
            request.settle({ outcome: 'not-cleared' });
          }
        }
        if (aborted) return;
        const r = entries.map(entry => entry.result);
        manualResultsBySource[sid] = r;
        await markGatheredSourceTerminal(sid, r);
        // Record this source's outcome for the NEXT run's order: did it
        // require user-operated verification? Manual drivers mark while waiting.
        recordVerificationOutcome(sid, wasManualSolveRequired(sid, activeRunId));
      };

      const hasIndeed = browserOrder.includes('indeed');
      // Sources in BROWSER_SCRAPE_ORDER (manual-verification-first); in the
      // sequential setting this is the order they run in.
      // Every branch is an active unit of the in-run Solve gate, entered here
      // (before any branch starts) and left when the branch ends, even on throw.
      const branchUnits = [];
      const gatedBranch = (run) => {
        const unit = inRunSolveGate.enter();
        branchUnits.push(unit);
        return async () => {
          try {
            return await run(unit);
          } finally {
            unit.leave();
          }
        };
      };
      const sourceBranches = browserOrder.map(sid => (sid === 'indeed'
        ? (hasIndeed ? runIndeedBranch : null)
        : unit => runManualSourceBranch(sid, trioOrder.indexOf(sid), unit))).filter(Boolean).map(gatedBranch);
      logger.info(sequentialBrowserSources
        ? `[Jobs] Browser sources: sequential (INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES=1): ${browserOrder.join(' → ') || 'none'}`
        : `[Jobs] Browser sources: ${browserOrder.join(', ') || 'none'} at once, one scrape per site across the app`);
      try {
        await runBranches(sourceBranches);
      } finally {
        // A branch that never started must not keep the gate active.
        for (const unit of branchUnits) unit.leave();
      }
      // Manual results in the order the sources were planned, whatever order they finished in.
      const manualResults = trioOrder.flatMap(sid => manualResultsBySource[sid] || []);
      return { manualResults, indeedResult };
    };

    // Pure-HTTP sources stage themselves per-source the moment each finishes
    // (they don't paginate through the page hook); browser sources stage
    // per-page via stageOnPage. So a crash anywhere in the long browser phase
    // already has every finished HTTP source's jobs on disk.
    // Dice's full text is a plain public page read, so it starts as soon as Dice
    // is done instead of after the slowest platform. Only listings worth opening
    // are read: not already shown, and the right kind of role. The
    // end-of-run pass reuses what was read here and reads whatever is missing.
    let diceFullText = null;
    // Coordinator runs: one screen per title group; a listing is read if any
    // member still wants it (a member with no titles wants everything). Every
    // answer is stamped for the group's members and handed back in `verdicts`
    // (url -> { roleScreens }), so the end-of-run screen does not judge them
    // again and drops a row only when every member said mismatch (S3a). An
    // unclear answer is stamped too, marked titlePassDone so the later screen
    // runs only its snippet pass on it.
    const earlyRoleVerdict = (verdict) => {
      const outcome = verdict?.outcome;
      if (outcome === 'match' || outcome === 'mismatch') {
        return { outcome, reason: outcome === 'mismatch' ? String(verdict.reason || '').trim().slice(0, 300) : '', via: 'dice-early' };
      }
      return outcome === 'unclear' ? { outcome: 'unclear', reason: '', via: 'dice-early', titlePassDone: true } : null;
    };
    const screenDiceRowsByTitleGroup = async (open) => {
      const verdicts = new Map();
      if (memberCtx.titleGroups.length === 0 || open.length === 0) return { rows: open, verdicts };
      const answers = await Promise.all(memberCtx.titleGroups.map(group => screenJobRolesByTitle({
        // Read the group's own member stamp, not a single-search one.
        memberId: group.memberIds[0],
        jobs: open, titles: group.titles, signal: combinedSignal, callText: callLLMText, verdictStore: getJobRoleScreenVerdictStore(), meta: {},
      })));
      const wantsAll = memberCtx.members.some(member => !memberCtx.titleGroups.some(group => group.memberIds.includes(member.memberId)));
      const rows = open.flatMap((job, at) => {
        const roleScreens = { ...(job.roleScreens || {}) };
        const stamps = {};
        let wanted = wantsAll;
        memberCtx.titleGroups.forEach((group, groupAt) => {
          const verdict = answers[groupAt]?.verdictsByIndex?.[at];
          if (verdict?.outcome !== 'mismatch') wanted = true;
          const stamp = earlyRoleVerdict(verdict);
          if (!stamp) return;
          for (const memberId of group.memberIds) {
            roleScreens[memberId] = stamp;
            stamps[memberId] = stamp;
          }
        });
        if (job.url && Object.keys(stamps).length > 0) verdicts.set(job.url, { roleScreens: stamps });
        return wanted ? [{ ...job, roleScreens }] : [];
      });
      return { rows, verdicts };
    };
    // Dice's detail page read, with archived text standing in where every serving rule holds (a fault reads live).
    const enrichDiceWithArchive = async (rows) => {
      const { served, rest } = await archiveRun.serveHttpRows(rows, 'dice');
      // Dice's detail pages are the same site as its search API for the
      // one-scrape-per-site rule (one key, one request-rate window), so the read
      // holds Dice's site slot: two Coordinators never read Dice at once. Taken
      // here, outside any other slot or folder lock.
      const read = rest.length > 0
        ? await withScrapeSlot(httpSourceSlotKey('dice'), () => enrichDiceDescriptions(rest, combinedSignal), {
          signal: combinedSignal,
          label: `job dice detail read (${nodeId || 'job'})`,
          owner: { nodeId, runId: activeRunId, kind: 'coordinator' },
          onWait: ({ holderOwner }) => logger.info(`[Jobs][${nodeId}] dice: detail read waiting for its site (held by ${holderOwner?.nodeId || 'another run'})`),
        }).catch((error) => {
          // Stopped while waiting: nothing was read, the same as a read the
          // stop cut short before its first request.
          if (combinedSignal.aborted && error?.name === 'AbortError') return [];
          throw error;
        })
        : [];
      // Mark the step: Dice runs beside the browser walk, and without its own
      // mark a stall in the work below was reported after the last page save.
      noteMainStep('search:dice-enrich');
      await archiveRun.noteHttpRead('dice', rest, read);
      const out = [...served, ...read];
      Object.defineProperty(out, 'structurallyDroppedUrls', { value: [...(read.structurallyDroppedUrls || [])] });
      return out;
    };
    const readDiceFullText = async (rows) => {
      const found = { byUrl: new Map(), closedUrls: new Set(), verdictsByUrl: new Map() };
      try {
        // Only rows the run could keep are read (S7). The run applies the union window and
        // drops a row for country only when it is outside every member's scope; each member's
        // own window, cap and scope stay verdict data for the post-gather pass.
        let candidates = anyMemberKeepsCountry(memberCtx.members, rows);
        candidates = capPlatformJobsAfterWindow(candidates, (sourceId) => postedSinceFor(sourceId), Infinity).jobs;
        // The brief-less history stays OFF (the per-brief skip takes its place).
        let open = (await coordinatorHistoryHook(candidates, memberCtx, canvasFilePath)).kept;
        const screened = await screenDiceRowsByTitleGroup(open);
        open = screened.rows;
        found.verdictsByUrl = screened.verdicts;
        const enriched = open.length > 0 ? await enrichDiceWithArchive(open) : [];
        noteMainStep('search:dice-stage');
        found.closedUrls = new Set(enriched.structurallyDroppedUrls || []);
        for (const job of enriched) if (job?.url) found.byUrl.set(job.url, job);
        if (!combinedSignal.aborted) {
          await listingStream.update(enriched);
          throwIfListingStreamFailed();
        }
        // Saved the moment they are read (S7), so a resume reuses the text instead of
        // reading it again, and a later platform's copy of the same job is not opened (G1).
        // In slices with a yield between them: one Dice read returns thousands of rows.
        const described = (await filterJobsByDescriptionEvidenceInSlices(enriched)).jobs;
        if (canvasFilePath && described.length > 0 && !combinedSignal.aborted) {
          try {
            await assertSearchCurrent();
            await beforeSearchStageWrite({ phase: 'before-dice-early-stage', sourceId: 'dice', nodeId, runId: activeRunId });
            await assertSearchCurrent();
            const saved = await recordSourcePage(canvasFilePath, {
              sourceId: 'dice', query: '', page: 1, jobs: described,
              now: Date.now(), expectedRunId: activeRunId, nodeId, expectedOperationAuthority: authorityReceipt,
            });
            if (saved !== true) logger.warn(`[Jobs][${nodeId}] Early Dice descriptions were not saved; the end-of-run pass saves them`);
          } catch (error) {
            if (!combinedSignal.aborted) logger.warn(`[Jobs][${nodeId}] Early Dice descriptions not saved: ${error?.message || error}`);
          }
        }
        readElsewhere.add('dice', described);
      } catch (error) {
        if (!combinedSignal.aborted) logger.warn(`[Jobs][${nodeId}] Early Dice descriptions stopped (read at the end of the run instead): ${error?.message || error}`);
      }
      return found;
    };
    const stageHttpSource = async ({ sourceId, jobs, warning = null, retryablePartial = false }) => {
      await assertSearchCurrent();
      await beforeSearchStageWrite({ phase: 'before-http-stage', sourceId, nodeId, runId: activeRunId });
      await assertSearchCurrent();
      const saved = await recordSourcePage(canvasFilePath, {
        sourceId, query: '', page: 0, jobs, now: Date.now(), expectedRunId: activeRunId, nodeId,
        expectedOperationAuthority: authorityReceipt,
      });
      await assertSearchCurrent();
      if (canvasFilePath && saved !== true) throw new Error(`Could not durably checkpoint ${sourceId}.`);
      // Dice's list gives only a short teaser; its full text is fetched later. A
      // listing scored on a teaser would be scored twice, so it waits on the
      // Board without text until the update brings it. The stream writer does
      // that for every unread Dice row (streamableDiceRow), here and on a
      // Resume's replay of these same saved rows.
      const written = await listingStream.page({ sourceId, jobs });
      throwIfListingStreamFailed();
      if (sourceId === 'dice' && listingStream.enabled && written.length > 0) {
        const keys = new Set(written.map(sourceJobKey));
        diceFullText = readDiceFullText(jobs.filter(job => keys.has(sourceJobKey(job))));
      }
      // Same durability gap as the browser sources: an HTTP source finishes
      // early and then waits out the whole browser phase before the post-gather
      // loop records that it is done. Mark it here so a run that never reaches
      // that loop can still resume without re-fetching it.
      await markGatheredSourceTerminal(sourceId, [{ jobs, warning, retryablePartial }]);
    };

    jobsTelemetry.pipeline = {
      ...(jobsTelemetry.pipeline || {}),
      phase: 'gathering-sources',
      ts: Date.now(),
      active: true,
      pendingSources: [...runnableSourceScope],
    };
    // In-run Solve gate: a blocked browser source waits for a Solve while any
    // other gather unit is still active. Unsaved canvases (no manifest to
    // re-walk from) and the sequential browser setting never wait.
    const inRunSolveGate = createInRunSolveGate({
      nodeId,
      runId: activeRunId,
      enabled: !!canvasFilePath && process.env.INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES !== '1',
      logger,
    });
    let browserOut;
    let httpResults;
    let gatherBranches = null;
    try {
      // Covered days a lowered platform no longer walks: the archived listings of each pair, staged like a page of results.
      if (coveragePlan && !skipProviderCollection) {
        for (const [name, served] of coveragePlan.servedByPair) {
          if (!served.rows.length) continue;
          noteMainStep('search:coverage-staging');
          const sourceId = name.slice(0, name.indexOf('#'));
          await stageOnPage({ sourceId, query: queries[served.queryIndex], queryIndex: served.queryIndex, page: 0, jobs: served.rows, terminal: false });
        }
      }
      // This branch deliberately does no browser work and does not acquire the
      // profile lock merely to reset diagnostics: a gathered recovery must
      // remain independent of an unrelated hub's browser lifetime.
      noteMainStep('search:gather-start');
      // From the call's start to the first platform's dispatch, all the waits above included.
      if (!skipProviderCollection && startSteps.length < 16) {
        startSteps.push({ name: 'first-dispatch', at: initialRunStartedAt, ms: Math.max(0, Date.now() - initialRunStartedAt), outcome: 'done' });
        stampStartSteps();
      }
      if (skipProviderCollection) {
        [browserOut, httpResults] = [{ manualResults: [], indeedResult: null }, []];
      } else {
        // The HTTP branch is an active gate unit until it ends, even on throw.
        const httpUnit = inRunSolveGate.enter();
        gatherBranches = [
          withFreshManualScraperTelemetry(runBrowserSourcesInOrder, combinedSignal, { runId: activeRunId, nodeId }),
          (async () => { try { return await runHttpSources(queries, event.sender, combinedSignal, nodeId, ageDays, location, runnableSourceScope, emitProgress, stageHttpSource, normalizedCollectionLimits, async () => {
            await assertSearchCurrent();
            await throwIfExactResumeSuperseded();
            await assertSearchCurrent();
          }, async (sourceId, result) => {
            await afterSearchProviderResult(sourceId, result);
            await assertSearchCurrent();
          }, walkAgeDaysBySource(), carriedQueriesBySource, {
            knownQueryWindowsBySource,
            // LinkedIn checkpoints each finished query through the browser
            // sources' page ledger, and a resume skips the ones already terminal.
            queryPlansBySource: resumeStartPages,
            stageQuery: stageOnPage,
            // Each query's own location, eligibility and depth.
            pairs: { locations: memberCtx.locations, eligible: pairEligibility.eligible, pageLimits: memberCtx.pairPageLimits },
            onSightings: recordSightings,
            // Each HTTP source fetches under its site slot, owned by this run.
            slotOwner: { nodeId, runId: activeRunId, kind: 'coordinator' },
          }); } finally { httpUnit.leave(); } })(),
        ];
        [browserOut, httpResults] = await Promise.all(gatherBranches);
      }
      await throwIfSearchAborted();
      await assertSearchCurrent();
    } catch (error) {
      // Promise.all rejects on the first fatal branch error. Abort the other
      // branch and wait for both to settle before exposing the failure, so no
      // provider keeps scraping or staging after this IPC has returned. A
      // caller abort already owns its signal/reason; do not overwrite it.
      if (!signal?.aborted && !pipelineAbort.signal.aborted) pipelineAbort.abort(error);
      if (gatherBranches) await Promise.allSettled(gatherBranches);
      endListingStream(signal?.aborted ? 'run-paused' : 'run-failed');
      if (isJobOperationSupersededError(error)) {
        return searchSupersededResult();
      }
      if (error?.exactResumeOwnershipFailure) {
        const failure = {
          ...(error.resumeRunMissing ? { resumeRunMissing: true } : {}),
          ...(error.resumeRunMismatch ? { resumeRunMismatch: true } : {}),
          error: error.message,
        };
        retirePipeline('recovery-superseded', failure.error);
        return { success: false, ...failure };
      }
      jobsTelemetry.pipeline = {
        ...(jobsTelemetry.pipeline || {}),
        ...(combinedSignal.aborted ? abortedPhaseStamp(combinedSignal.reason) : { phase: 'source-gather-failed' }),
        ts: Date.now(),
        active: false,
        pendingSources: [],
        error: String(error?.message || error).slice(0, 240),
      };
      throw error;
    }
    await assertSearchCurrent();
    jobsTelemetry.pipeline = {
      ...(jobsTelemetry.pipeline || {}),
      phase: 'processing-source-results',
      ts: Date.now(),
      active: true,
      pendingSources: [],
    };
    const results = browserOut.manualResults;
    // Indeed (browser) is appended to the API-shaped results so all downstream
    // processing (per-source funnel, gathered/warning handling) stays unchanged.
    const apiResults = browserOut.indeedResult ? [...httpResults, browserOut.indeedResult] : [...httpResults];

    // Process Scraper Results
    for (const result of results) {
      const sourceId = result.id.replace(/-\d+$/, '');
      if (!sourceResults[sourceId]) sourceResults[sourceId] = { jobs: [], errors: 0, warnings: [], pagesWalked: 0, stopReasons: new Set() };

      // Capture anti-bot warning per source even on success — a "success
      // with 0 items" usually means a soft block returned a skeleton page.
      if (result.warning) {
        sourceResults[sourceId].warnings.push(result.warning);
      }
      // Manual browser walkers report one aggregate source result after their
      // per-query tasks finish. Preserve the same whitelisted cap envelope as
      // API sources before the result is reduced into telemetry/receipt data;
      // otherwise an Auto page-budget stop became a bare `page-cap` and looked
      // like an unqualified, possibly exhaustive walk after restart.
      mergeJobSourceCollectionCap(sourceResults[sourceId], result.cap);
      // A detail-enrichment block does not stop the walk, so it never reaches
      // stopReason. Carry it separately (merged across a source's query
      // variants) or the run reports `completed` while most of its rows were
      // gathered with no description and dropped by the evidence gate.
      if (result.detailBlock) {
        const prior = sourceResults[sourceId].detailBlock;
        sourceResults[sourceId].detailBlock = prior
          ? {
            code: result.detailBlock.code || prior.code,
            active: Boolean(prior.active || result.detailBlock.active),
            firstPage: prior.firstPage ?? result.detailBlock.firstPage,
            arms: (prior.arms || 0) + (result.detailBlock.arms || 0),
            reprobes: (prior.reprobes || 0) + (result.detailBlock.reprobes || 0),
            recovered: (prior.recovered || 0) + (result.detailBlock.recovered || 0),
            skippedCards: (prior.skippedCards || 0) + (result.detailBlock.skippedCards || 0),
            // Recovery-surviving fields: the scraper resets firstPage/reprobes
            // when a re-probe succeeds, and skippedCards never counted the page
            // that TRIGGERED the block, so without these a recovered episode
            // reported zero cost.
            everBlockedPage: prior.everBlockedPage ?? result.detailBlock.everBlockedPage,
            reprobesTotal: (prior.reprobesTotal || 0) + (result.detailBlock.reprobesTotal || 0),
            unenrichedRows: (prior.unenrichedRows || 0) + (result.detailBlock.unenrichedRows || 0),
          }
          : { ...result.detailBlock };
      }
      // Physical cards this source dropped as same-source duplicates BEFORE the
      // funnel's "Found (raw)" was computed from what it returned.
      if (result.providerDuplicatesDropped != null) {
        sourceResults[sourceId].providerDuplicatesDropped =
          (sourceResults[sourceId].providerDuplicatesDropped || 0) + Number(result.providerDuplicatesDropped || 0);
      }
      // `providerGathered` is the number of distinct source-card identities
      // traversed. A detail page can subsequently prove an identity unavailable
      // and remove it from result.data, so preserve that bounded difference
      // rather than relabelling the candidate count as returned usable rows.
      if (result.unavailableDetailDropped != null) {
        sourceResults[sourceId].unavailableDetailDropped =
          (sourceResults[sourceId].unavailableDetailDropped || 0) + Math.max(0, Number(result.unavailableDetailDropped) || 0);
      }
      // Rows an aggregator board reported closed stay in `jobs`, flagged for the
      // official-posting resolver; they are NOT part of unavailableDetailDropped.
      if (result.boardClosedDetailKept > 0) {
        sourceResults[sourceId].boardClosedDetailKept =
          (sourceResults[sourceId].boardClosedDetailKept || 0) + Math.max(0, Number(result.boardClosedDetailKept) || 0);
      }
      // A nation-tier Glassdoor location can be accepted and echoed without
      // actually filtering rows. It is a source-level scope fact, not a source
      // warning: warning severity drives card state and must not hide real
      // scraper failures that occur later in the walk.
      if (result.locationScopeUnenforced === true) {
        sourceResults[sourceId].locationScopeUnenforced = true;
      }
      if (result.success && Array.isArray(result.data)) {
        const tagged = result.data.map(j => ({ ...j, source: sourceId }));
        sourceResults[sourceId].jobs.push(...tagged);
        allJobs.push(...tagged);
        // How deep the same-session walk went, and why it stopped (paginating
        // sources only; one-shot sources leave pagesWalked at 0). Aggregated
        // across a source's query variants: deepest walk + the set of reasons.
        // Board-advertised total, where the board publishes a trustworthy one.
        // It makes under-collection legible ("141 of ~587 advertised"). The
        // manual scraper may also use it for ZipRecruiter's bounded hidden-page
        // continuation; it never filters rows or drives another source.
        if (result.claimedTotal != null && sourceResults[sourceId].claimedTotal == null) {
          sourceResults[sourceId].claimedTotal = result.claimedTotal;
        }
        if (result.directContinuation) {
          sourceResults[sourceId].directContinuation = { ...result.directContinuation };
        }
        if (result.pagesWalked != null) {
          sourceResults[sourceId].pagesWalked = Math.max(sourceResults[sourceId].pagesWalked, result.pagesWalked);
          if (result.stopReason) sourceResults[sourceId].stopReasons.add(result.stopReason);
        }
        // A source walked on two hosts (Glassdoor .com and .ca) returns one
        // result per host; their queries and outcomes add up.
        if (Array.isArray(result.executedQueries)) {
          sourceResults[sourceId].executedQueries = [...(sourceResults[sourceId].executedQueries || []), ...result.executedQueries].slice(0, 20);
        }
        if (Array.isArray(result.revealOutcomes)) {
          sourceResults[sourceId].revealOutcomes = [...(sourceResults[sourceId].revealOutcomes || []), ...result.revealOutcomes].slice(0, 20);
        }
        if (Array.isArray(result.walkGuards)) {
          sourceResults[sourceId].walkGuards = sanitizeWalkGuards([
            ...(sourceResults[sourceId].walkGuards || []),
            ...result.walkGuards,
          ], 20);
        }
        if (result.googleApplyCapture) sourceResults[sourceId].googleApplyCapture = result.googleApplyCapture;
        if (result.pageShapeFailures > 0) sourceResults[sourceId].pageShapeFailures = (sourceResults[sourceId].pageShapeFailures || 0) + result.pageShapeFailures;
        if (result.providerGathered != null) sourceResults[sourceId].providerGathered = (sourceResults[sourceId].providerGathered || 0) + result.providerGathered;
        // Dated cards the walker dropped for being outside the collection
        // window. They had a posted date, so the health check counts them.
        if (result.windowDropped != null) {
          sourceResults[sourceId].windowDropped =
            (sourceResults[sourceId].windowDropped || 0) + Math.max(0, Number(result.windowDropped) || 0);
        }
        if (Number(result.alreadyReadSkipped) > 0) {
          sourceResults[sourceId].alreadyReadSkipped =
            (sourceResults[sourceId].alreadyReadSkipped || 0) + Math.floor(Number(result.alreadyReadSkipped));
          sourceResults[sourceId].readEarlierSkipped =
            (sourceResults[sourceId].readEarlierSkipped || 0) + Math.max(0, Math.floor(Number(result.readEarlierSkipped) || 0));
          logger.info(`[Jobs][${nodeId}] ${sourceId}: left ${Math.floor(Number(result.alreadyReadSkipped))} listing(s) unopened because an earlier run already read or showed them`);
        }
        if (Number(result.officialPostingSkipped) > 0) {
          sourceResults[sourceId].officialPostingSkipped =
            (sourceResults[sourceId].officialPostingSkipped || 0) + Math.floor(Number(result.officialPostingSkipped));
          logger.info(`[Jobs][${nodeId}] ${sourceId}: kept ${Math.floor(Number(result.officialPostingSkipped))} listing(s) without opening them because the employer's posting text was already saved`);
        }
        if (result.truncated === true) sourceResults[sourceId].truncated = true;
        if (result.relevanceDropped != null) {
          sourceResults[sourceId].relevanceDropped = result.relevanceDropped;
          sourceResults[sourceId].admissionRelevanceDropped = result.relevanceDropped;
        }
        if (result.preCapRelevanceDropped != null) {
          sourceResults[sourceId].preCapRelevanceDropped = result.preCapRelevanceDropped;
        }
        if (Array.isArray(result.relevanceRejected) && result.relevanceRejected.length > 0) {
          sourceResults[sourceId].relevanceRejected = result.relevanceRejected.slice(0, 8);
        }
      } else {
        sourceResults[sourceId].errors++;
        logger.warn(`[Jobs] Source ${result.id} failed:`, result.error);
        // Synthesize a warning from the error message so the source card can
        // render a reason instead of a bare "Failed" (same warning the per-task
        // progress event now sends live).
        sourceResults[sourceId].warnings.push(synthScrapeWarning(result.error));
      }
    }

    // Glassdoor behavioral contribution-gate detection. The body-text soft gate in
    // antiBotDetector.js already has the right pattern, but Glassdoor's 775KB HTML
    // buries "To restore your access" far past the HTML_SCAN_CHARS=5000 window, so
    // it never fires during the headless scrape. Behavioral signal is more reliable:
    // a logged-in session that extracts ≤10 jobs then hits an empty "Show more" is
    // almost certainly gated (Glassdoor caps free-account results at ~5), not sparse.
    // Inject a block-severity warning so the card shows a Solve button — the user
    // opens the two-tab resolve window, submits a review/salary in Tab 2, then
    // Tab 1 auto-extracts the full ungated result set.
    //
    // Limit-aware: a deliberately small per-platform job allowance must not look
    // like Glassdoor's contribution gate. A finite allowance of ten or fewer
    // can legitimately produce this small result; otherwise it is suspicious.
    const gdData = sourceResults.glassdoor;
    const gdLimitCanExplainResult = normalizedCollectionLimits.jobsPerPlatform != null
      && normalizedCollectionLimits.jobsPerPlatform <= 10;
    if (gdData && gdData.jobs.length > 0 && gdData.jobs.length <= 10 &&
        !gdLimitCanExplainResult &&
        gdData.pagesWalked <= 1 &&
        !gdData.warnings.some(w => w?.severity === 'block')) {
      gdData.warnings.push({
        code: 'glassdoor-review-gate',
        severity: 'block',
        evidence: `Glassdoor returned only ${gdData.jobs.length} job(s) before its first reveal/page ended — consistent with the contribution gate.`,
        openSecondTab: true,
        suggestion: 'Glassdoor limited the automated fetch. Click Solve — a browser opens on the Glassdoor results and USUALLY loads the full list on its own, then closes; you don\'t need to do anything. ONLY if you see a "write a review / add a salary to continue" wall, use Tab 2 to satisfy it, then switch to Tab 1 and refresh.',
      });
    }

    // Persist blocked URLs for the resolve handler to use post-search.
    jobsTelemetry.sourceBlockedUrls = sourceBlockedUrls;

    // Process API Results
    for (const res of apiResults) {
      if (!sourceResults[res.sourceId]) sourceResults[res.sourceId] = { jobs: [], errors: 0, warnings: [] };
      // Pre-cap match count (one fetch per API source). The collected source
      // result is already bounded by the persisted limit.
      if (res.gathered != null) sourceResults[res.sourceId].gathered = res.gathered;
      if (res.providerGathered != null) sourceResults[res.sourceId].providerGathered = res.providerGathered;
      if (res.relevanceDropped != null) sourceResults[res.sourceId].relevanceDropped = res.relevanceDropped;
      if (res.relevanceDropped != null) sourceResults[res.sourceId].admissionRelevanceDropped = res.relevanceDropped;
      if (res.sponsoredDropped != null) sourceResults[res.sourceId].sponsoredDropped = res.sponsoredDropped;
      if (res.preCapRelevanceDropped != null) sourceResults[res.sourceId].preCapRelevanceDropped = res.preCapRelevanceDropped;
      // Truncation evidence for API sources. `providerTotal` is the provider's
      // OWN count for the query, so "gathered 150 of 973" becomes legible where
      // previously a truncated walk and a genuinely small corpus were identical.
      if (res.providerTotal != null) sourceResults[res.sourceId].providerTotal = res.providerTotal;
      if (res.capDropped != null) sourceResults[res.sourceId].capDropped = res.capDropped;
      if (res.crossQueryDuplicates) sourceResults[res.sourceId].crossQueryDuplicates = res.crossQueryDuplicates;
      if (Array.isArray(res.walkGuards)) {
        sourceResults[res.sourceId].walkGuards = sanitizeWalkGuards([
          ...(sourceResults[res.sourceId].walkGuards || []),
          ...res.walkGuards,
        ], 20);
      }
      if (res.truncated) sourceResults[res.sourceId].truncated = true;
      if (res.pageShapeFailures > 0) sourceResults[res.sourceId].pageShapeFailures = (sourceResults[res.sourceId].pageShapeFailures || 0) + res.pageShapeFailures;
      // Indeed's dated cards outside the posted window: they had a date, so
      // the posted check counts them (same as the browser walkers' count).
      if (Number(res.windowDropped) > 0) {
        sourceResults[res.sourceId].windowDropped =
          (sourceResults[res.sourceId].windowDropped || 0) + Math.floor(Number(res.windowDropped));
      }
      if (Number(res.alreadyReadSkipped) > 0) {
        sourceResults[res.sourceId].alreadyReadSkipped =
          (sourceResults[res.sourceId].alreadyReadSkipped || 0) + Math.floor(Number(res.alreadyReadSkipped));
        sourceResults[res.sourceId].readEarlierSkipped =
          (sourceResults[res.sourceId].readEarlierSkipped || 0) + Math.max(0, Math.floor(Number(res.readEarlierSkipped) || 0));
        logger.info(`[Jobs][${nodeId}] ${res.sourceId}: left ${Math.floor(Number(res.alreadyReadSkipped))} listing(s) unopened because an earlier run already read or showed them`);
      }
      if (Number(res.officialPostingSkipped) > 0) {
        sourceResults[res.sourceId].officialPostingSkipped =
          (sourceResults[res.sourceId].officialPostingSkipped || 0) + Math.floor(Number(res.officialPostingSkipped));
      }
      if (Array.isArray(res.stopReasons) && res.stopReasons.length > 0) {
        // Manual walkers keep this as a Set; API fan-out returns an array.
        // Merge rather than replace so a recovery/second API pass cannot erase
        // an already observed stop condition.
        if (!(sourceResults[res.sourceId].stopReasons instanceof Set)) {
          sourceResults[res.sourceId].stopReasons = new Set(sourceResults[res.sourceId].stopReasons || []);
        }
        for (const stopReason of res.stopReasons) sourceResults[res.sourceId].stopReasons.add(stopReason);
      }
      // An internal per-source ceiling (LinkedIn's offset budget) is a real cap
      // and must not be reported as an exhausted source.
      if (res.sourceCap && !sourceResults[res.sourceId].cap) {
        sourceResults[res.sourceId].cap = res.sourceCap;
      }
      if (Array.isArray(res.sourceCaps) && res.sourceCaps.length > 0) {
        if (!Array.isArray(sourceResults[res.sourceId].caps)) sourceResults[res.sourceId].caps = [];
        for (const cap of res.sourceCaps) {
          if (!['jobs-per-platform', 'pages-per-platform', 'auto-jobs-per-platform', 'auto-pages-per-platform'].includes(cap?.type)
              || !Number.isSafeInteger(cap.limit) || cap.limit <= 0
              || sourceResults[res.sourceId].caps.some(existing => existing.type === cap.type && existing.limit === cap.limit)) continue;
          sourceResults[res.sourceId].caps.push({ type: cap.type, limit: cap.limit });
        }
      }
      if (res.enrichment) sourceResults[res.sourceId].enrichment = res.enrichment;
      if (res.pagesFetched != null) {
        sourceResults[res.sourceId].pagesWalked = Math.max(
          Number(sourceResults[res.sourceId].pagesWalked) || 0,
          Math.max(0, Number(res.pagesFetched) || 0),
        );
      }
      if (Array.isArray(res.relevanceRejected) && res.relevanceRejected.length > 0) {
        sourceResults[res.sourceId].relevanceRejected = res.relevanceRejected;
      }
      if (Array.isArray(res.remoteFeedProvenance) && res.remoteFeedProvenance.length > 0) {
        sourceResults[res.sourceId].remoteFeedProvenance = res.remoteFeedProvenance;
      }
      if (Array.isArray(res.relevanceTrace) && res.relevanceTrace.length > 0) {
        sourceResults[res.sourceId].relevanceTrace = res.relevanceTrace;
      }
      // Each API fetcher now returns { items, warning }; the wrapper above
      // also passes warning through. Capture it so blocks/throttles on
      // API-based sources surface in the same UI panel as scraped sources.
      if (res.warning) {
        sourceResults[res.sourceId].warnings.push(res.warning);
      }
      if (res.jobs.length > 0) {
        const tagged = res.jobs.map(j => ({ ...j, source: res.sourceId }));
        sourceResults[res.sourceId].jobs.push(...tagged);
        allJobs.push(...tagged);
      } else if (res.error) {
        sourceResults[res.sourceId].errors++;
        // Same as scrape path: turn the raw error into a visible warning.
        sourceResults[res.sourceId].warnings.push({
          code: 'api-failed',
          // Not every source dispatched from here has an API — Indeed is a
          // BROWSER scraper that happens to live in this group, so a Chrome
          // launch failure used to be reported as "API call failed. Check logs
          // for the full response" and sent the user hunting for a response
          // that never existed. Indeed now returns its own structured warning
          // instead of throwing (see indeedBrowser.js), but this generic
          // fallback must still not assert a transport it cannot know.
          severity: 'block',
          evidence: String(res.error).slice(0, 240),
          suggestion: 'The source failed before returning any results — see the evidence above and the main-process log for the full error.',
        });
      }
    }

    // Rows the AI page title screen left unopened (pageTitleScreen.js) never
    // reached allJobs. They count as relevance drops before the cap, so the
    // funnel's raw total is still what the platforms returned.
    const pageTitleScreenStats = pageTitleScreen ? pageTitleScreen.stats() : {};
    for (const [sourceId, stats] of Object.entries(pageTitleScreenStats)) {
      const result = sourceResults[sourceId];
      if (!result) continue;
      const mismatched = Math.max(0, Number(stats?.mismatched) || 0);
      result.pageTitleScreen = {
        pages: stats.pages, screened: stats.screened, mismatched, matched: stats.matched,
        unclear: stats.unclear, pendingAtOpen: stats.pendingAtOpen, failedPages: stats.failedPages,
      };
      if (mismatched > 0) {
        result.titleScreenSkipped = (Number(result.titleScreenSkipped) || 0) + mismatched;
        result.preCapRelevanceDropped = (Number(result.preCapRelevanceDropped) || 0) + mismatched;
      }
      logger.info(`[Jobs][${nodeId}] ${sourceId}: page title screen checked ${stats.screened} title(s) on ${stats.pages} page(s) before opening them: skipped ${mismatched}, opened ${stats.matched} match(es) and ${stats.unclear} unsure${stats.failedPages ? `; ${stats.failedPages} page(s) failed and were opened unscreened` : ''}`);
    }
    // Cards left unopened because the same job was read on an earlier platform of
    // this run (G1) or shown earlier from another platform (G2), each with its
    // own count; they never reached allJobs and are not relevance drops.
    for (const [sourceId, counts] of Object.entries(crossPlatformSkips)) {
      const result = sourceResults[sourceId];
      if (!result) continue;
      if (counts.readElsewhere > 0) result.readElsewhereSkipped = (Number(result.readElsewhereSkipped) || 0) + counts.readElsewhere;
      if (counts.shownElsewhere > 0) result.shownElsewhereDropped = (Number(result.shownElsewhereDropped) || 0) + counts.shownElsewhere;
      logger.info(`[Jobs][${nodeId}] ${sourceId}: left ${counts.readElsewhere} card(s) unopened because the same job was read on another platform this run, and ${counts.shownElsewhere} because it was shown earlier on another platform`);
    }
    // A skipped Glassdoor card's results-page salary goes onto the copy that
    // stays (the Glassdoor copy used to supply it after the post-gather dedup).
    // Applied to the run's own copy of the row, in the result set and on the Board.
    const salaryCarriedRows = [];
    // First index of each (source, listing) in allJobs, built once on the first
    // Glassdoor match. A carried salary never changes a row's identity key.
    let allJobsIndexByKey = null;
    for (const { card, kept: stagedCopy } of readElsewhereMatches) {
      if (card?.source !== 'glassdoor' || !stagedCopy) continue;
      if (!allJobsIndexByKey) {
        allJobsIndexByKey = new Map();
        allJobs.forEach((job, index) => {
          const key = `${job?.source}|${sourceJobKey(job)}`;
          if (!allJobsIndexByKey.has(key)) allJobsIndexByKey.set(key, index);
        });
      }
      const copyKey = `${stagedCopy.source}|${sourceJobKey(stagedCopy)}`;
      const at = allJobsIndexByKey.get(copyKey) ?? -1;
      if (at < 0) continue;
      const carried = glassdoorCardSalaryCarryover(card, allJobs[at]);
      if (carried === allJobs[at]) continue;
      const staying = sourceResults[allJobs[at].source]?.jobs;
      const stayingAt = Array.isArray(staying) ? staying.indexOf(allJobs[at]) : -1;
      if (stayingAt >= 0) staying[stayingAt] = carried;
      allJobs[at] = carried;
      salaryCarriedRows.push(carried);
    }
    if (salaryCarriedRows.length > 0) {
      logger.info(`[Jobs][${nodeId}] Carried ${salaryCarriedRows.length} Glassdoor results-page salary(ies) onto the copy read on another platform`);
      try { await listingStream.update(salaryCarriedRows, { fatal: false }); } catch (error) { logger.warn(`[Jobs][${nodeId}] Carried salaries not sent to the Board: ${error?.message || error}`); }
    }
    // A query whose screened titles were mostly a different kind of job: say
    // so on its source card, with an AI-suggested rewording for that site.
    const offTarget = offTargetQueries(pageTitleScreenStats);
    if (offTarget.length > 0) {
      await assertSearchCurrent();
      // A query is judged against the titles of the members that asked for it,
      // so each distinct title set gets its own rewording call.
      const withSuggestions = await suggestMemberQueryRewordings(offTarget, memberCtx, { callText: callLLMText, signal: combinedSignal, suggest: suggestQueryRewordings });
      await assertSearchCurrent();
      for (const entry of withSuggestions) {
        const result = sourceResults[entry.sourceId];
        if (!result) continue;
        (result.warnings ||= []).push(offTargetQueryWarning(entry));
        // Counts go to the receipt; the text goes to a warn-level log line,
        // which the bug report's log section keeps through a long scrape.
        if (result.pageTitleScreen) {
          (result.pageTitleScreen.offTargetQueries ||= []).push({
            queryIndex: entry.queryIndex, screened: entry.screened, mismatched: entry.mismatched, suggested: !!entry.suggestion,
          });
        }
        logger.warn(`[Jobs][${nodeId}] ${offTargetQueryLogLine(entry)}`);
      }
    }

    // Preserve provider-ranked search results except for a conservative
    // country-level backstop: never score a listing that affirmatively names a
    // different country. Ambiguous, remote, and city/province-target rows stay.
    const finalAdmission = acceptProviderSearchResults(allJobs);
    const runCountryAdmission = filterProvablyOutsideCountryScope(pairProvenance.apply(finalAdmission), location);
    // The run has no location, so the country, window,
    // platform and cap drops are each member's own verdict data. A row leaves
    // the run only when every member drops it. `memberDrops` holds each row's
    // per-member outcome for the member-outcomes records below.
    const memberPass = applyMemberSettingsDrops(runCountryAdmission.jobs, memberCtx);
    const countryScopeAdmission = {
      jobs: memberPass.kept,
      dropped: runCountryAdmission.dropped + memberPass.droppedForAll.length,
      droppedBySource: memberPass.droppedForAll.reduce((bySource, job) => {
        const sourceId = String(job?.source || '?');
        bySource[sourceId] = (bySource[sourceId] || 0) + 1;
        return bySource;
      }, { ...runCountryAdmission.droppedBySource }),
    };
    const memberDrops = memberPass.outcomes;
    const countryEligible = countryScopeAdmission.jobs;
    for (const [sourceId, count] of Object.entries(countryScopeAdmission.droppedBySource)) {
      if (sourceResults[sourceId]) sourceResults[sourceId].countryScopeDropped = count;
    }
    // Enforce the persisted *platform* allowance only after the exact client
    // date boundary and same-platform identity collapse.  The old per-walker
    // slices were not a platform boundary: 16 query tasks could each contribute
    // their own allowance, while old cards and repeated query rows spent slots
    // before the central date/dedup funnel ever saw them.
    const platformCap = capPlatformJobsAfterWindow(
      countryEligible,
      (sourceId) => postedSinceFor(sourceId),
      // The summed cap is only an outer backstop: each member's own
      // cap was applied in applyMemberSettingsDrops, so slicing here would cut
      // another member's rows.
      Infinity,
    );
    const autoJobsPerPlatform = normalizedCollectionLimits.jobsPerPlatform == null;
    const cappedJobsBySource = new Map();
    for (const job of platformCap.jobs) {
      const sourceId = String(job?.source || '?');
      const rows = cappedJobsBySource.get(sourceId) || [];
      rows.push(job);
      cappedJobsBySource.set(sourceId, rows);
    }
    for (const [sourceId, data] of Object.entries(sourceResults)) {
      data.jobs = cappedJobsBySource.get(sourceId) || [];
    }
    for (const [sourceId, stats] of Object.entries(platformCap.sourceStats)) {
      const data = sourceResults[sourceId];
      if (!data) continue;
      // From here forward the source result is the collection contract exposed
      // to cards, receipts and later pipeline stages; raw traversal counts stay
      // in providerGathered/gathered for coverage diagnostics.
      if (stats.duplicateDropped > 0) data.platformDuplicateDropped = stats.duplicateDropped;
      if (stats.ageDropped > 0) data.collectionAgeDropped = stats.ageDropped;
      if (stats.capDropped <= 0) continue;
      data.capDropped = Math.max(0, Number(data.capDropped) || 0) + stats.capDropped;
      if (!(data.stopReasons instanceof Set)) data.stopReasons = new Set(data.stopReasons || []);
      data.stopReasons.add(autoJobsPerPlatform ? 'auto-jobs-per-platform' : 'jobs-per-platform');
      const cap = {
        type: autoJobsPerPlatform ? 'auto-jobs-per-platform' : 'jobs-per-platform',
        limit: resolveJobsPerPlatform(normalizedCollectionLimits),
      };
      data.cap = cap;
      const caps = Array.isArray(data.caps) ? data.caps : [];
      if (!caps.some(existing => existing?.type === cap.type && existing?.limit === cap.limit)) caps.unshift(cap);
      data.caps = caps.slice(0, 3);
    }
    // Whole-feed admission filtering remains outside this funnel and can contain
    // cross-query counts; provider-ranked sources contribute zero title drops.
    const relevanceFunnel = reconcileTitleRelevanceFunnel(allJobs.length, finalAdmission.length, sourceResults);

    // Send per-source completion events — include the strongest warning for
    // that source so the card UI keeps showing it even after the final
    // event lands (otherwise the per-source completion event clobbers the
    // earlier scrape-progress event that carried the warning).
    //
    // Status semantics (was: "0 jobs + 0 errors → idle", which was wrong —
    // a source that ran and got 0 isn't idle, it's done with no results):
    //   - 'done'    → ran successfully (count may be 0)
    //   - 'skipped' → pre-skipped without running (config-missing info warning)
    //   - 'error'   → fetched but every attempt failed (errors > 0 OR every
    //                 attempt produced a block warning and no jobs)
    //   - 'idle'    → reserved for "never got a progress event" (renderer fallback)
    // A voluntary saved-listing finish leaves pending/blocked sources truthful
    // in the manifest. Do not synthesize "done" events/statuses merely because
    // no provider work was scheduled in this local-only continuation.
    if (collectionDisposition !== 'user-finished-partial') {
      for (const sourceId of activeSourceIds) {
        const data = sourceResults[sourceId] || { jobs: [], errors: 0, warnings: [] };
      const progressTotal = sourceTaskIds[sourceId]?.length || getQueryProgressTotal(queries);
      const effectiveWarnings = (data.warnings || []).map(w => getEffectiveSourceWarning(w, data.jobs.length));
      // Block > info > throttle > nothing. Block wins for visual urgency;
      // info wins over throttle so a config-missing reason isn't hidden by
      // a soft warning.
      const strongest =
        effectiveWarnings.find(w => w?.severity === 'block') ||
        effectiveWarnings.find(w => w?.severity === 'info')  ||
        effectiveWarnings[0] ||
        null;

      const hadBlock = effectiveWarnings.some(w => w?.severity === 'block');
      const hadInfoSkip = effectiveWarnings.some(w => w?.severity === 'info');
      const allFailed = data.errors > 0 && data.jobs.length === 0;
      // RemoteOK's base feed can be useful even when a later optional tag
      // scope is throttled. Keep the card non-fatal/done so those rows proceed,
      // but do not mark the recovery manifest clean: the provenance explicitly
      // says fan-out stopped and a future resume may fill the missing scope.
      // A list walk the provider cut short (LinkedIn's 429) is the same case.
      const retryablePartialProviderFailure = sourceId === 'remoteok'
        && Array.isArray(data.remoteFeedProvenance)
        && data.remoteFeedProvenance.some(entry => entry?.fanoutStopped === true)
        && effectiveWarnings.some(w => w?.severity === 'throttle')
        || listWalkStoppedByProviderBlock(data, effectiveWarnings);

      let status;
      if (hadInfoSkip)          status = 'skipped';
      else if (hadBlock)        status = 'error';
      else if (data.jobs.length > 0) status = 'done';
      else if (allFailed)       status = 'error';
      else                      status = 'done';   // ran cleanly, 0 results

      emitProgress({
        nodeId,
        sourceId,
        status,
        count: data.jobs.length,
        completed: progressTotal,
        total: progressTotal,
        warning: strongest,
        // Failed scrape URL (browser-pool sources only). Empty for API
        // sources — their Solve button won't render, which is correct
        // since opening a login URL doesn't help an extractor that
        // doesn't share cookies anyway.
        url: sourceFirstUrl[sourceId] || null,
      });
      // Record terminal status in the run manifest so resume knows which sources
      // completed vs. need re-running. 'skipped' counts as done (it ran its course).
        await assertSearchCurrent();
        await beforeSearchStageWrite({ phase: 'before-result-source-status', sourceId, nodeId, runId: activeRunId });
        await assertSearchCurrent();
        const marked = await markSourceStatus(
          canvasFilePath,
          sourceId,
          status === 'error' || retryablePartialProviderFailure ? 'blocked' : status,
          Date.now(),
          {
          expectedRunId: activeRunId,
          nodeId,
          expectedOperationAuthority: authorityReceipt,
            recoveryDisposition: status === 'error' || retryablePartialProviderFailure
              ? jobSourceRecoveryDisposition(sourceId, effectiveWarnings)
              : null,
            collectionScopeCaveats: collectionScopeCaveatsFromSourceResults({ [sourceId]: data }),
            pageShapeFailures: data?.pageShapeFailures || 0,
            windowDropped: data?.windowDropped || 0,
            titleScreenSkipped: data?.titleScreenSkipped || 0,
            readEarlierSkipped: data?.readEarlierSkipped || 0,
          },
        );
        await assertSearchCurrent();
        if (marked !== true) return searchSupersededResult();
        void listingStreamStatus(status === 'error' || retryablePartialProviderFailure ? 'source-stopped' : 'source-finished', {
          sourceId,
          // A fixed code only; the wording a person reads belongs to the reader.
          reason: (effectiveWarnings || []).map(warning => warning?.code).find(code => typeof code === 'string' && code) || null,
        });
      }
    }

    // Flat per-source warning list returned with the response so the Job Search Module
    // done state can render a copy-able "Scrape Warnings" panel. Carry each
    // source's scrape `url` so the block gate can re-seed a Solve target if the
    // blocked source's card was lost during the run (see ensureBlockedSourceCards).
    const scrapeWarnings = [];
    runTelemetry.attach({ warnings: () => scrapeWarnings });
    for (const [sourceId, data] of Object.entries(sourceResults)) {
      for (const w of data.warnings || []) {
        const effectiveWarning = getEffectiveSourceWarning(w, data.jobs.length) || w;
        scrapeWarnings.push({
          sourceId,
          url: sourceFirstUrl[sourceId] || null,
          ...effectiveWarning,
        });
      }
    }
    // Telemetry-only copy of each unfinished source's finish note. It is kept
    // OUT of sourceResults[sid].warnings on purpose: those drive card status,
    // effective-warning selection and the source-health gate, and a deliberate
    // finish must not change any of them.
    const finishedWithSavedWarningsBySource = {};
    if (collectionDisposition === 'user-finished-partial') {
      for (const sourceId of intentionallyUnfinishedSourceIds) {
        const warning = finishedWithSavedSourceWarning(intentionallyUnfinishedPriorStatuses[sourceId]);
        finishedWithSavedWarningsBySource[sourceId] = warning;
        scrapeWarnings.push({ sourceId, url: null, ...warning });
      }
    }

    // All provider tasks have now emitted a terminal status and their source
    // ledgers are committed. This is intentionally before the potentially long
    // renderer-side role-screen handoff. The marker admits a click to that
    // same shared lane, where it waits until the regular final checkpoint is
    // written. It is deliberately *not* a recovery snapshot: raw provider
    // rows have not yet crossed the deterministic age/history/preference
    // boundary and must never be fed to a strict description resolver.
    //
    // providerPhaseOnly has no renderer continuation holding that lane and no
    // post-filter checkpoint. Do not advertise its terminal provider ledger as
    // Solve-ready; its explicit Resume builds the normal gathered checkpoint.
    // Unsaved canvases likewise have no durable resolver path.
    if (canvasFilePath && !providerPhaseOnly) {
      await assertSearchCurrent();
      await beforeSearchStageWrite({ phase: 'before-provider-gathered', nodeId, runId: activeRunId });
      await assertSearchCurrent();
      const providerGathered = await markProviderGathered(canvasFilePath, Date.now(), {
        expectedRunId: activeRunId,
        nodeId,
        expectedOperationAuthority: authorityReceipt,
        requiredSourceIds: activeSourceIds,
      });
      await assertSearchCurrent();
      if (!providerGathered) {
        throw new Error('Could not commit the completed provider-gather boundary.');
      }
    }

    if (providerPhaseOnly) {
      // The durable page ledger and every source terminal disposition were
      // committed above. Stop before the semantic role screen: it may require
      // an AI handoff and therefore belongs to the mounted card, not a hidden
      // startup coordinator. Keeping the manifest at `searching`
      // makes the next exact Resume rebuild from staged rows without contacting
      // any now-done source.
      await throwIfSearchAborted();
      const ownershipFailure = await inspectExactResumeOwnership();
      if (ownershipFailure) {
        retirePipeline('recovery-superseded', ownershipFailure.error);
        return { success: false, ...ownershipFailure };
      }
      // Only the manifest and the staged row count are used here; the summary
      // reader counts rows without building every row object.
      const providerState = await readRunSummary(canvasFilePath, Date.now(), { nodeId });
      if (
        providerState?.manifest?.runId !== activeRunId
        || providerState.manifest.inputs?.nodeId !== nodeId
      ) {
        const failure = await exactResumeStageFailure();
        retirePipeline('recovery-superseded', failure.error);
        return { success: false, ...failure };
      }
      const unfinishedSourceIds = Object.entries(providerState.manifest.sources || {})
        .filter(([, source]) => source?.status !== 'done' && source?.status !== 'skipped')
        .map(([sourceId]) => sourceId);
      jobsTelemetry.pipeline = {
        ...(jobsTelemetry.pipeline || {}),
        phase: 'awaiting-role-screen',
        ts: Date.now(),
        active: false,
        pendingSources: unfinishedSourceIds,
      };
      return {
        success: true,
        providerPhaseOnly: true,
        runId: activeRunId,
        gatheredCount: providerState.stagedJobCount,
        scrapeWarnings,
        unfinishedSourceIds,
        hasUnfinishedSources: unfinishedSourceIds.length > 0,
      };
    }

    // Providers deliberately receive a broad whole-day lookback. Enforce the
    // exact inclusive local-calendar boundary BEFORE first-wins cross-source
    // dedup: an old mirror must not evict a newer in-window copy and then be
    // dropped itself. Unparseable dates remain visible.
    //
    // Cross-source de-dup provenance is bounded but durable in the funnel: a
    // count alone cannot tell a legitimate board copy from an over-broad
    // identity rule after the original cards have gone away.
    const dedupDrops = [];
    const windowEligible = platformCap.windowEligible;
    const ageDropped = platformCap.ageDropped;
    // Source quotas are independent.  Only after each platform has its
    // date-valid, source-unique allowance do we reconcile copies returned by
    // different providers.
    // A board-closed copy loses every first-wins tie to an open copy of the same
    // posting, and within a tie a copy that already carries full text beats one
    // that needs a page read (preferDescribedRows is the identity function when
    // nothing is flagged and no copy is the only one described).
    const deduped = dedupByTitleCompany(preferDescribedRows(platformCap.jobs), {
      onDuplicate: (entry) => {
        dedupDrops.push(entry);
        // A member that takes the dropped copy still takes the listing.
        foldDuplicateOutcomes(memberDrops, entry, memberCtx);
      },
    });
    // Per-source unique survivors of the dedup — lets the funnel tell a genuine
    // page-ceiling ("50 gathered, 50 unique → may be more") apart from a CLAMPING
    // source that re-served the same page across the walk ("50 gathered, 5 unique
    // → not more, the page param is repeating"). The removed duplicate-page stop
    // used to make this call implicitly; now the funnel shows the raw↔unique gap.
    const uniqueBySource = {};
    for (const j of deduped) { const s = j.source || '?'; uniqueBySource[s] = (uniqueBySource[s] || 0) + 1; }

    // Per-source age accounting for the bug report. The global `ageDropped`
    // above can't answer "did the N-day window actually bind platform X?" —
    // and filterJobsByPostedSince KEEPS any job whose `posted` is unparseable, so a
    // source with no server-side date param AND no parseable per-job date is
    // silently un-bounded by this pass (only its source-side query limits it).
    // Record, per source: how many it contributed to the drop, how many
    // survived, the oldest surviving posting (raw + parsed age), and how many
    // survivors had no parseable date (the client-side filter was blind to
    // them). The renderer turns this into a per-platform verdict; an oldest
    // survivor older than the window is a real leak (flagged 🔥).
    const ageBySource = {};
    const keptRefs = new Set(windowEligible);
    for (const j of countryEligible) {
      const sid = j.source || '?';
      const a = ageBySource[sid] || (ageBySource[sid] = { dropped: 0, kept: 0, oldestKeptDays: null, oldestKeptRaw: null, unparseableKept: 0 });
      if (!keptRefs.has(j)) { a.dropped++; continue; }
      a.kept++;
      const d = parsePostedDate(j.posted);
      if (d) {
        const days = Math.floor((Date.now() - d.getTime()) / 86400000);
        if (a.oldestKeptDays == null || days > a.oldestKeptDays) { a.oldestKeptDays = days; a.oldestKeptRaw = String(j.posted || '').trim() || null; }
      } else {
        a.unparseableKept++;
      }
    }

    // The role screen is one pass per title group over the rows that lack a verdict
    // for a member of that group (below). A run where no member has titles screens nothing.
    // Dice's early full-text read already judged the rows it read (S3a): put
    // those verdicts on the Dice rows so no later screen asks again. Awaited
    // here, where the end-of-run Dice pass would wait for it anyway.
    let screenPool = deduped;
    if (!skipProviderCollection && diceFullText && screenPool.some(job => job?.source === 'dice')) {
      await assertSearchCurrent();
      const early = (await diceFullText) || null;
      await assertSearchCurrent();
      if (early?.verdictsByUrl?.size > 0) {
        screenPool = screenPool.map(job => {
          const verdict = job?.source === 'dice' ? early.verdictsByUrl.get(job.url) : null;
          if (!verdict) return job;
          return { ...job, roleScreens: { ...verdict.roleScreens, ...(job.roleScreens || {}) } };
        });
      }
    }
    // Seen history and the applied list are applied per member after the per-member screens
    // (the per-brief history), so a listing one member judged is not hidden from the others.
    let historyDropped = 0;
    let historyDropSamples = [];
    // G2 over an API source's rows (Dice, LinkedIn and the like): a job an earlier
    // run showed from another platform leaves the pool, which still saves its score.
    // Browser sources were left unopened before their panels were read (see the hooks above).
    const dropShownElsewhere = (pool, shownOn) => {
      const shownBySource = {};
      const rows = pool.filter(job => {
        const sourceId = String(job?.source || '');
        if (!sourceId || BROWSER_SCRAPE_ORDER.includes(sourceId)) return true;
        if (shownOn(job, sourceId)?.matched !== true) return true;
        shownBySource[sourceId] = (shownBySource[sourceId] || 0) + 1;
        return false;
      });
      let dropped = 0;
      for (const [sourceId, count] of Object.entries(shownBySource)) {
        dropped += count;
        if (sourceResults[sourceId]) sourceResults[sourceId].shownElsewhereDropped = (Number(sourceResults[sourceId].shownElsewhereDropped) || 0) + count;
        logger.info(`[Jobs][${nodeId}] ${sourceId}: dropped ${count} listing(s) an earlier run showed from another platform`);
      }
      return { rows, dropped };
    };
    let memberShownElsewhereDropped = 0;
    if (canvasFilePath) {
      // A row is dropped only when every member has it shown elsewhere.
      try {
        const shown = dropShownElsewhere(screenPool, coordinatorShownElsewhereMatcher(memberCtx, await coordinatorRunHistory()));
        screenPool = shown.rows;
        memberShownElsewhereDropped = shown.dropped;
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] Cross-platform shown check unavailable: ${error?.message || error}`);
      }
    }
    let roleScreened = screenPool;
    let roleDropped = 0;
    const roleDroppedBySource = {};
    let roleDroppedSamples = [];

    // The same screen once per title group over the rows that
    // lack a verdict for a member of that group. A row stays while any member
    // still wants it, and every screened row (dropped ones included) is reported
    // to the Board as a member-outcomes record, which it needs because a verdict
    // is not listing content and so never reaches it through an update.
    let screenedDropped = [];
    if (memberCtx.titleGroups.length > 0 && screenPool.length > 0) {
      await assertSearchCurrent();
      const memberScreen = await screenRowsByTitleGroup(screenPool, memberCtx, memberDrops, ({ jobs, titles, memberId }) => screenJobRolesByTitle({
        jobs, titles, memberId, signal: combinedSignal, callText: callLLMText, verdictStore: getJobRoleScreenVerdictStore(), meta: {},
      }));
      await assertSearchCurrent();
      roleScreened = memberScreen.kept;
      screenedDropped = memberScreen.dropped;
      roleDropped = screenedDropped.length;
      for (const job of screenedDropped) {
        const sid = job?.source || '?';
        roleDroppedBySource[sid] = (roleDroppedBySource[sid] || 0) + 1;
      }
      roleDroppedSamples = screenedDropped.slice(0, 8).map(job => ({
        title: job?.title || '',
        source: job?.source || '?',
        reason: Object.values(job?.roleScreens || {}).find(verdict => verdict?.outcome === 'mismatch')?.reason || '',
      }));
      logger.info(`[Jobs][${nodeId}] AI role screen over ${memberCtx.titleGroups.length} title group(s) for ${memberCtx.members.length} member(s): kept ${roleScreened.length}, dropped ${roleDropped}`);
    }
    // A listing a member already showed or judged tells that member nothing: a
    // single search drops it by history before it screens, so it never reaches
    // the Board again and never demotes a card the Board already holds.
    memberOutcomeOptions = {
      seenBy: canvasFilePath ? coordinatorSeenMatcher(memberCtx.members, await coordinatorRunHistory()) : null,
      admitted: (memberId, job) => listingStream.admittedFor(memberId, job),
    };
    if (listingStream.enabled) {
      // The Board applies a drop and never lifts one, so a drop written for a
      // surviving row cannot be corrected by a later record. A row some member
      // drops is held until the enrichment and official-posting dedups have
      // folded in the copies they remove (a member who takes the removed copy
      // still takes the listing); everything else is written now.
      const reported = [...roleScreened, ...screenedDropped, ...memberPass.droppedForAll];
      const hasMemberDrop = (job) => Object.values(memberDrops?.get?.(rowKeyOf(job)) || {}).some(state => state?.drop);
      const heldNow = new Set(roleScreened.filter(hasMemberDrop));
      heldMemberOutcomeRows = [...heldNow];
      flushHeldMemberOutcomes = heldNow.size > 0
        ? () => listingStream.memberOutcomes(heldMemberOutcomeRows.map(job => ({ job, members: memberOutcomeFor(job, memberCtx, memberDrops, memberOutcomeOptions) })))
        : null;
      await listingStream.memberOutcomes(reported.filter(job => !heldNow.has(job)).map(job => ({ job, members: memberOutcomeFor(job, memberCtx, memberDrops, memberOutcomeOptions) })))
        .catch(error => logger.warn(`[Jobs][${nodeId}] member outcomes not written: ${error?.message || error}`));
    }
    savings.recordScreened(roleScreened, (job, memberId) => !!memberDrops?.get?.(rowKeyOf(job))?.[memberId]?.drop);
    if (canvasFilePath) {
      await recordCoordinatorRunVerdicts([...screenedDropped, ...memberPass.droppedForAll, ...roleScreened], memberCtx, memberDrops, canvasFilePath, { seenBy: memberOutcomeOptions.seenBy })
        .catch(error => logger.warn(`[Jobs][${nodeId}] member verdicts not recorded in seen history: ${error?.message || error}`));
    }

    // Drop anything we've already shown the user on a previous run.
    let kept = roleScreened;
    if (canvasFilePath) {
      await assertSearchCurrent();
      // Current-run display receipts never enter this CSV. Resume must retain
      // suppression from finalized earlier generations, even on the same day.
      // The brief-less drop stays OFF: it would hide a listing one member judged from
      // every other member (per-brief history).
      const result = await coordinatorHistoryHook(roleScreened, memberCtx, canvasFilePath);
      kept = result.kept;
      historyDropped = result.removed + memberShownElsewhereDropped;
      historyDropSamples = result.samples || [];
      try {
        const applied = filterAppliedListings(kept, await loadAppliedListingKeys(canvasFilePath));
        kept = applied.kept;
        if (applied.removed > 0) {
          historyDropped += applied.removed;
          logger.info(`[Jobs][${nodeId}] Applied-listing filter: dropped ${applied.removed} listing(s) already applied to`);
        }
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] Applied-listing filter unavailable: ${error?.message || error}`);
      }
    }

    // Enrich Dice jobs with full descriptions — runs after all filtering so we
    // only fetch detail pages for jobs that will actually be scored/shown.
    // This runs in EVERY run, including a local-only continuation
    // (finish-from-saved, or a resume of an already gathered checkpoint) that
    // sets skipProviderCollection: the detail fetch is a PUBLIC dice.com page
    // read — no API key, no login, no browser — not provider collection, and it
    // keeps the list summary on any failure. Skipping it there left Dice rows
    // scored on the list API's ~500-char `summary` (usually company boilerplate),
    // so the scorer had no real requirement to cite and the evidence validator
    // rejected the row in an endless correction loop.
    const diceKept = kept.filter(j => j.source === 'dice');
    if (diceKept.length > 0) {
      jobsTelemetry.pipeline = { ...(jobsTelemetry.pipeline || {}), phase: 'enriching-dice', ts: Date.now(), active: true, pendingSources: ['dice'] };
      // Longest text the row already carried (list summary/snippet), so the
      // re-stage below can tell a genuinely lengthened row from a fallback that
      // kept the teaser.
      const diceTextLength = job => Math.max(String(job?.description || '').length, String(job?.snippet || '').length);
      const diceTextLengthBefore = new Map(diceKept.map(j => [j.url, diceTextLength(j)]));
      await assertSearchCurrent();
      const early = (await diceFullText) || { byUrl: new Map(), closedUrls: new Set() };
      await assertSearchCurrent();
      // A row that already holds its full text is not read again (diceRowsToRead); it
      // keeps the open/closed check of its first read.
      const { toRead: diceToRead, alreadyFull: diceAlreadyFull } = diceRowsToRead(diceKept, early);
      if (diceAlreadyFull > 0) {
        logger.info(`[Jobs][${nodeId}] Dice: ${diceAlreadyFull} listing(s) already hold their full text and are not read again; ${diceToRead.length} to read`);
      }
      const diceReadAnnounced = diceToRead.length > 0;
      if (diceReadAnnounced) {
        emitProgress({
          nodeId,
          sourceId: 'dice',
          status: 'searching',
          count: diceKept.length,
          detail: 'reading full descriptions',
          activity: 'description-enrichment',
          activityCompleted: 0,
          activityTotal: diceToRead.length,
        });
      }
      const read = diceToRead.length > 0 ? await enrichDiceWithArchive(diceToRead) : [];
      // The early read's row says what was read; the list row's internal `_diceId`
      // (which marks a row never read, streamableDiceRow) does not survive the merge.
      const enriched = [...diceKept.filter(job => early.byUrl.has(job.url)).map(job => { const merged = { ...job, ...early.byUrl.get(job.url) }; delete merged._diceId; return merged; }), ...read];
      Object.defineProperty(enriched, 'structurallyDroppedUrls', { value: [...early.closedUrls, ...(read.structurallyDroppedUrls || [])] });
      await assertSearchCurrent();
      const enrichedByUrl = new Map(enriched.map(j => [j.url, j]));
      // A Dice row confirmed closed on an ATS host is dropped, as LinkedIn does,
      // not restored from its unenriched copy.
      const diceClosedUrls = new Set(enriched.structurallyDroppedUrls || []);
      // Every kept Dice row has now had its read: a row that was not read again
      // (diceRowsToRead's "already full") is scored on the text it holds, so it
      // loses the "never read" `_diceId` too, or streamableDiceRow would send it
      // to the Board without text for good.
      kept = kept
        .filter(j => !(j.source === 'dice' && diceClosedUrls.has(j.url)))
        .map(j => {
          if (j.source !== 'dice') return j;
          if (enrichedByUrl.has(j.url)) return enrichedByUrl.get(j.url);
          if (!Object.prototype.hasOwnProperty.call(j, '_diceId')) return j;
          const { _diceId: _kept, ...rest } = j;
          return rest;
        });
      if (diceReadAnnounced) {
        emitProgress({
          nodeId,
          sourceId: 'dice',
          status: 'done',
          count: kept.filter(j => j.source === 'dice').length,
          completed: 1,
          total: 1,
        });
      }

      // Re-stage the enriched Dice rows. The page-level rows staged at gather
      // time carry only the ~500-char list teaser, so a crash AFTER this point —
      // the long renderer-driven scoring/bucketing window — would resume and
      // score those teasers again (re-fetching every detail page, or worse,
      // failing the evidence validator with nothing to cite). The recovery seed
      // keeps the LAST staged copy per job, so these supersede the teaser rows.
      // Best-effort, like all staging.
      // In slices with a yield between them, like the read itself (thousands of rows).
      const diceEnrichedRows = (await filterJobsByDescriptionEvidenceInSlices(kept.filter(j => j.source === 'dice')))
        .jobs.filter(job => (diceTextLengthBefore.get(job.url) ?? 0) < diceTextLength(job));
      // An unsaved canvas has no staging sidecar (recordSourcePage is a no-op
      // there and returns nothing), so only a saved canvas re-stages.
      if (canvasFilePath && diceEnrichedRows.length > 0) {
        await assertSearchCurrent();
        await beforeSearchStageWrite({ phase: 'before-dice-enrichment-stage', sourceId: 'dice', nodeId, runId: activeRunId });
        await assertSearchCurrent();
        const saved = await recordSourcePage(canvasFilePath, {
          sourceId: 'dice', query: '', page: 1, jobs: diceEnrichedRows,
          now: Date.now(), expectedRunId: activeRunId, nodeId, expectedOperationAuthority: authorityReceipt,
        });
        await assertSearchCurrent();
        if (saved !== true) return searchSupersededResult();
        await listingStream.update(diceEnrichedRows);
        throwIfListingStreamFailed();
      }
    }

    // Enrich LinkedIn jobs with full descriptions via the shared stealth browser.
    // Plain fetch() returns HTTP 999; the browser bypasses that wall.
    // One tab is opened on the already-running browser, navigated through each
    // job URL sequentially, then closed. Stops early on a login wall.
    const linkedinKept = kept.filter(j => j.source === 'linkedin');
    if (!skipProviderCollection && linkedinKept.length > 0) {
      jobsTelemetry.pipeline = { ...(jobsTelemetry.pipeline || {}), phase: 'enriching-linkedin', ts: Date.now(), active: true, pendingSources: ['linkedin'] };
      // Re-enter 'searching' before browser enrichment so the source card stays
      // visible and its dismiss timer is cancelled. Without this, the card gets
      // its 'done' event when the API fetch finishes (10+ min ago), then the
      // 10 s grace fires and the card disappears while the hub is still running.
      emitProgress({
        nodeId,
        sourceId: 'linkedin',
        status: 'searching',
        count: linkedinKept.length,
        detail: 'enriching descriptions',
        // Provider collection already settled this source. These fields name
        // the distinct, post-gather description walk so the renderer does not
        // call it another source scan or overload the source/query counters.
        activity: 'description-enrichment',
        activityCompleted: 0,
        activityTotal: linkedinKept.length,
        completed: 0,
        total: 1,
      });

      if (JOB_SEARCH_TEST_MODE.enabled && !JOB_SEARCH_TEST_MODE.probeCooldown) {
        // Continuous enrichment: loop with 1m cooldown pauses until all jobs have descriptions.
        // Uses the measured cooldown from a prior probe run (same session) if available, else 1m default.
        const cooldownMs = jobsTelemetry.linkedinCooldown?.foundMs ?? 60_000;
        const cooldownMins = Math.round(cooldownMs / 60_000);
        const MAX_PASSES = 40;
        let lkPool = linkedinKept.slice();
        const lkStructuralDropped = new Set();
        // Consecutive zero-yield passes. A walled/soft-blocked pass that enriches
        // NOTHING even after a cooldown wait means the limit isn't clearing — stop
        // spinning rather than burn all MAX_PASSES on 0-yield retries.
        let noProgressStreak = 0;
        let lkBrowserUnavailableResult = null;

        // LinkedIn's site slot is shared with every other run's LinkedIn walk and
        // enrichment; while another one holds it, the card says so.
        const linkedInSlotOptions = {
          slotOwner: { nodeId, runId: activeRunId, kind: 'coordinator' },
          onSlotWait: ({ holderOwner }) => emitProgress(siteWaitProgress({ nodeId, sourceId: 'linkedin', host: 'www.linkedin.com', holderOwner })),
          onSlotGranted: () => emitProgress({ nodeId, sourceId: 'linkedin', status: 'searching', count: lkPool.length, warning: null }),
        };
        for (let pass = 0; pass < MAX_PASSES; pass++) {
          const remaining = filterJobsByDescriptionEvidence(lkPool).dropped;
          if (remaining.length === 0) break;

          if (pass > 0) {
            emitProgress({ nodeId, sourceId: 'linkedin', status: 'searching', count: lkPool.length, detail: `enriching pass ${pass + 1}: ${remaining.length} remaining`, warning: null });
          }

          const passStartedAt = Date.now();
          await assertSearchCurrent();
          const { jobs: enriched, structuralDroppedKeys = [], loginWall, cancelled: lkCancelled = false, successCount = 0, attempted = remaining.length, contextRotations = 0, browserGen = null, browserAgeMs = null, noDesc = 0, noDescSoftBlock = 0, noDescGenuine = 0, evalErrors = 0, navErrors = 0, navErrorWall = false, navErrorClasses = {}, firstNavErrorNote = null, browserUnavailable = false, profileReserved = false, browserError = null, usedAuthenticated = false, authenticatedFallback = false } =
            await enrichLinkedInDescriptionsLocked(remaining, combinedSignal, { preferAuthenticated: preferLinkedInAuthenticated, ...linkedInSlotOptions });
          await assertSearchCurrent();
          if (lkCancelled || combinedSignal.aborted) await throwIfSearchAborted();

          const byUrl = new Map(enriched.map(j => [j.url, j]));
          for (const key of structuralDroppedKeys) lkStructuralDropped.add(key);
          lkPool = lkPool.filter(j => !lkStructuralDropped.has(sourceJobKey(j)))
            .map(j => byUrl.has(j.url) ? byUrl.get(j.url) : j);
          const stillEmpty = filterJobsByDescriptionEvidence(lkPool).dropped.length;

          // The limit bites two ways: the URL-redirect wall (loginWall), and gutted
          // soft-block pages that come back as no-desc (title="" + 0 JSON-LD). The
          // latter does NOT trip the wall detector, but it's the same rate limit —
          // treat it as rate-limited so the loop waits and retries instead of
          // declaring a false "clean finish" and stranding recoverable jobs.
          const rateLimited = loginWall || noDescSoftBlock > 0;
          const ip = rateLimited ? await getEgressIp() : null;
          recordLinkedinEnrichPass({
            kind: 'search', ip, ipOk: rateLimited ? !!ip : null,
            walled: loginWall, browserUnavailable, attempted, remainingBefore: remaining.length, enriched: successCount, stillEmpty,
            noDesc, noDescSoftBlock, noDescGenuine, evalErrors, navErrors, navErrorWall, navErrorClasses, firstNavErrorNote,
            contextRotations, browserGen, browserAgeMs, usedAuthenticated, authenticatedFallback, startedAt: passStartedAt,
          });

          if (browserUnavailable) {
            lkBrowserUnavailableResult = { profileReserved, browserError };
            logger.info(`[Jobs][${nodeId}] LinkedIn enrichment paused: shared browser unavailable (${browserError || 'unknown error'})`);
            break;
          }

          noProgressStreak = successCount > 0 ? 0 : noProgressStreak + 1;

          // Done when: nothing left; OR the residual is NOT recoverable (no wall and
          // no soft-blocks ⇒ only genuine no-desc / permanent failures remain); OR
          // repeated waits yield nothing (cooldown isn't clearing the limit).
          if (stillEmpty === 0 || !rateLimited || noProgressStreak >= 3) break;

          rememberLinkedInCeiling(ip);
          const reason = loginWall ? 'walled' : `${noDescSoftBlock} soft-block(s)`;
          logger.info(`[Jobs][${nodeId}] LinkedIn: ${reason} +${successCount}, ${stillEmpty} still empty — waiting ${cooldownMins}m`);
          emitProgress({ nodeId, sourceId: 'linkedin', status: 'searching', count: lkPool.length, detail: `rate-limited: waiting ${cooldownMins}m (${stillEmpty} still empty)`, warning: null });
          try {
            await abortableDelay(cooldownMs, combinedSignal);
          } catch {
            break; // signal fired during wait — exit loop cleanly
          }
        }

        const lkByUrl = new Map(lkPool.map(j => [j.url, j]));
        kept = kept.filter(j => !lkStructuralDropped.has(sourceJobKey(j)))
          .map(j => j.source === 'linkedin' ? (lkByUrl.get(j.url) || j) : j);
        clearLinkedInCeiling();
        if (lkBrowserUnavailableResult) {
          const warning = linkedInBrowserUnavailableWarning(lkBrowserUnavailableResult);
          emitProgress({ nodeId, sourceId: 'linkedin', count: lkPool.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning, completed: 1, total: 1 });
          scrapeWarnings.push({ sourceId: 'linkedin', url: 'https://www.linkedin.com/jobs', ...warning });
        } else {
          const shortWarning = linkedInShortDescriptionWarning(lkPool);
          emitProgress({ nodeId, sourceId: 'linkedin', count: lkPool.length, status: 'done', warning: shortWarning, completed: 1, total: 1 });
          if (shortWarning) scrapeWarnings.push({ sourceId: 'linkedin', url: null, ...shortWarning });
        }

      } else {
        // Single-pass enrichment. In probe mode: arms the cooldown probe on wall.
        // In production: emits a wait-or-switch warning and leaves Solve available.
        const lkPassStartedAt = Date.now();
        // Only rows still lacking text are opened (G4): a resumed run recovers rows
        // the earlier attempt already read, and each page load costs guest budget.
        // The results merge back by url below.
        const linkedinNeedingText = filterJobsByDescriptionEvidence(linkedinKept).dropped;
        // Archived text stands in for the read where every serving rule holds; the rest is read live.
        const { served: linkedinServed, rest: linkedinToRead } = await archiveRun.serveHttpRows(linkedinNeedingText, 'linkedin');
        // Stage each batch of descriptions as it is read (G5), under the same
        // authority checks as every other stage write, so a Stop, a removed
        // source card or a crash keeps what was read. A failed write is logged by
        // the enrichment and never stops it.
        const stageLinkedInDescriptions = async (rows) => {
          const described = filterJobsByDescriptionEvidence(rows).jobs;
          if (!canvasFilePath || described.length === 0) return;
          await assertSearchCurrent();
          await beforeSearchStageWrite({ phase: 'before-linkedin-checkpoint-stage', sourceId: 'linkedin', nodeId, runId: activeRunId });
          await assertSearchCurrent();
          const saved = await recordSourcePage(canvasFilePath, {
            sourceId: 'linkedin', query: '', page: 1, jobs: described,
            now: Date.now(), expectedRunId: activeRunId, nodeId, expectedOperationAuthority: authorityReceipt,
          });
          await assertSearchCurrent();
          if (saved !== true) throw new Error('Could not durably checkpoint LinkedIn descriptions.');
        };
        const readLinkedInRows = linkedinToRead.length > 0 ? enrichLinkedInDescriptionsLocked : async () => ({ jobs: [] });
        await assertSearchCurrent();
        // Served rows are saved like read ones, so a stop or crash keeps them.
        if (linkedinServed.length > 0) {
          try { await stageLinkedInDescriptions(linkedinServed); } catch (error) {
            if (error instanceof JobOperationSupersededError) throw error;
            logger?.warn?.(`[LinkedIn] could not checkpoint archive-served descriptions: ${error?.message || error}`);
          }
        }
        const lkResult = await readLinkedInRows(linkedinToRead, combinedSignal, {
          preferAuthenticated: preferLinkedInAuthenticated,
          // LinkedIn's site slot is shared with every other run's LinkedIn walk.
          slotOwner: { nodeId, runId: activeRunId, kind: 'coordinator' },
          onSlotWait: ({ holderOwner }) => emitProgress(siteWaitProgress({ nodeId, sourceId: 'linkedin', host: 'www.linkedin.com', holderOwner })),
          onSlotGranted: () => emitProgress({ nodeId, sourceId: 'linkedin', status: 'searching', activity: 'description-enrichment' }),
          onCheckpoint: stageLinkedInDescriptions,
          // Per-item beat so the card stops reading as a hang. Keep the
          // source/query counters at the one-source denominator stamped above;
          // `activityCompleted`/`activityTotal` are the truthful description
          // walk counters for the processing view.
          onProgress: ({ completed, total, detail }) => emitProgress({
            nodeId,
            sourceId: 'linkedin',
            status: 'searching',
            detail,
            activity: 'description-enrichment',
            activityCompleted: completed,
            activityTotal: total,
          }),
        });
        const { jobs: enriched, structuralDroppedKeys = [], loginWall, cancelled: lkCancelled = false, successCount: lkSuccess = 0, attempted: lkAttempted = linkedinToRead.length, contextRotations: lkRotations = 0, browserGen: lkBrowserGen = null, browserAgeMs: lkBrowserAgeMs = null, noDesc: lkNoDesc = 0, noDescSoftBlock: lkNoDescSoft = 0, noDescGenuine: lkNoDescGenuine = 0, evalErrors: lkEvalErrors = 0, navErrors: lkNavErrors = 0, noInternet: lkNoInternet = false, browserUnavailable: lkBrowserUnavailable = false, profileReserved: lkProfileReserved = false, browserError: lkBrowserError = null, usedAuthenticated: lkUsedAuthenticated = false, authenticatedFallback: lkAuthenticatedFallback = false, navErrorWall: lkNavErrorWall = false, navErrorClasses: lkNavErrorClasses = {}, firstNavErrorNote: lkFirstNavErrorNote = null } = lkResult;
        await assertSearchCurrent();
        // A Stop leaves the rows read since the last checkpoint: stage them (G5).
        if ((lkCancelled || combinedSignal.aborted) && Array.isArray(lkResult.uncheckpointedJobs) && lkResult.uncheckpointedJobs.length > 0) {
          try { await stageLinkedInDescriptions(lkResult.uncheckpointedJobs); } catch (error) { logger.warn(`[Jobs][${nodeId}] LinkedIn descriptions read before the stop were not saved: ${error?.message || error}`); }
        }
        if (lkCancelled || combinedSignal.aborted) await throwIfSearchAborted();
        noteMainStep('search:linkedin-enrich');
        await archiveRun.noteHttpRead('linkedin', linkedinToRead, enriched);
        const enrichedByUrl = new Map([...linkedinServed, ...enriched].map(j => [j.url, j]));
        const structurallyDropped = new Set(structuralDroppedKeys);
        kept = kept.filter(j => !structurallyDropped.has(sourceJobKey(j)))
          .map(j => j.source === 'linkedin' && enrichedByUrl.has(j.url) ? enrichedByUrl.get(j.url) : j);

        const lkStillEmpty = filterJobsByDescriptionEvidence(kept.filter(j => j.source === 'linkedin')).dropped.length;
        // The guest limit bites two ways: the hard URL-redirect wall (loginWall)
        // and gutted soft-block pages (noDescSoftBlock) that come back empty
        // without tripping the wall detector. Both signal the same guest-limit
        // condition, whose key may be IP, guest context, or fingerprint/session.
        // Either one, with descriptions STILL missing, gates the pipeline (the
        // user waits briefly or switches VPN, then Solve retries) rather than
        // scoring empties. (Mirrors the test-mode continuous loop above; a
        // soft-block-only pass used to fall through to a clean 'done' and score
        // the gutted residual.)
        if (lkBrowserUnavailable) {
          clearLinkedInCeiling();
          const browserWarning = linkedInBrowserUnavailableWarning({ profileReserved: lkProfileReserved, browserError: lkBrowserError });
          recordLinkedinEnrichPass({
            kind: 'search', ip: null, ipOk: null, walled: false, browserUnavailable: true,
            attempted: lkAttempted, remainingBefore: linkedinToRead.length, enriched: lkSuccess, stillEmpty: lkStillEmpty, contextRotations: lkRotations,
            noDesc: lkNoDesc, noDescSoftBlock: lkNoDescSoft, noDescGenuine: lkNoDescGenuine, evalErrors: lkEvalErrors, navErrors: lkNavErrors, navErrorWall: lkNavErrorWall, navErrorClasses: lkNavErrorClasses, firstNavErrorNote: lkFirstNavErrorNote,
            browserGen: lkBrowserGen, browserAgeMs: lkBrowserAgeMs, usedAuthenticated: lkUsedAuthenticated, authenticatedFallback: lkAuthenticatedFallback, startedAt: lkPassStartedAt,
          });
          emitProgress({ nodeId, sourceId: 'linkedin', count: linkedinKept.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: browserWarning, completed: 1, total: 1 });
          scrapeWarnings.push({ sourceId: 'linkedin', url: 'https://www.linkedin.com/jobs', ...browserWarning });
        } else if (lkNoInternet) {
          // Dead VPN egress during the initial search — descriptions failed at the
          // network layer (not a wall). Gate the pipeline with a "switch to a
          // working VPN server" prompt instead of scoring empty jobs. Reuses the
          // gating code so the Solve button + sources-ready pause behave the same;
          // NOT a rate-limit ceiling (the probe re-detects regardless of IP).
          clearLinkedInCeiling();
          const offlineIp = await getEgressIp();
          const offlineIpNote = offlineIp ? ` (IP ${offlineIp})` : '';
          recordLinkedinEnrichPass({
            kind: 'search', ip: offlineIp, ipOk: !!offlineIp, walled: false, noInternet: true,
            attempted: lkAttempted, remainingBefore: linkedinToRead.length, enriched: lkSuccess, stillEmpty: lkStillEmpty, contextRotations: lkRotations,
            noDesc: lkNoDesc, noDescSoftBlock: lkNoDescSoft, noDescGenuine: lkNoDescGenuine, evalErrors: lkEvalErrors, navErrors: lkNavErrors, navErrorWall: lkNavErrorWall, navErrorClasses: lkNavErrorClasses, firstNavErrorNote: lkFirstNavErrorNote,
            browserGen: lkBrowserGen, browserAgeMs: lkBrowserAgeMs, usedAuthenticated: lkUsedAuthenticated, authenticatedFallback: lkAuthenticatedFallback, startedAt: lkPassStartedAt,
          });
          const offlineWarning = {
            code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: 'No internet',
            evidence: `This VPN IP has no working internet${offlineIpNote} — LinkedIn description fetches failed at the network layer${lkSuccess > 0 ? ` after +${lkSuccess}` : ''}. ${lkStillEmpty} job(s) still without one.`,
            suggestion: 'The VPN server you are on has no connection. Switch to a DIFFERENT VPN location (confirm a web page loads), then click Solve to continue.',
          };
          emitProgress({ nodeId, sourceId: 'linkedin', count: linkedinKept.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: offlineWarning, completed: 1, total: 1 });
          scrapeWarnings.push({ sourceId: 'linkedin', url: 'https://www.linkedin.com/jobs', ...offlineWarning });
        } else if ((loginWall || lkNoDescSoft > 0) && lkStillEmpty > 0) {
          rememberLinkedInCeiling(await getEgressIp());
          const ipNote = linkedinCeiling.ip ? ` (IP ${linkedinCeiling.ip})` : '';
          recordLinkedinEnrichPass({
            kind: 'search', ip: linkedinCeiling.ip, ipOk: !!linkedinCeiling.ip,
            walled: loginWall, attempted: lkAttempted, remainingBefore: linkedinToRead.length, enriched: lkSuccess, stillEmpty: lkStillEmpty, contextRotations: lkRotations,
            noDesc: lkNoDesc, noDescSoftBlock: lkNoDescSoft, noDescGenuine: lkNoDescGenuine, evalErrors: lkEvalErrors, navErrors: lkNavErrors, navErrorWall: lkNavErrorWall, navErrorClasses: lkNavErrorClasses, firstNavErrorNote: lkFirstNavErrorNote,
            browserGen: lkBrowserGen, browserAgeMs: lkBrowserAgeMs, usedAuthenticated: lkUsedAuthenticated, authenticatedFallback: lkAuthenticatedFallback, startedAt: lkPassStartedAt,
          });

          if (loginWall && JOB_SEARCH_TEST_MODE.probeCooldown) {
            // Probe mode: auto-run the cooldown measurement without a Solve click.
            const waitsMs = JOB_SEARCH_TEST_MODE.probeCooldownWaitsMin.map(m => Math.round(m * 60_000));
            const lkPool = kept.filter(j => j.source === 'linkedin');
            const { pool: probedPool, foundMs, attempt, browserUnavailable, profileReserved, browserError } =
              await runCooldownProbe(nodeId, waitsMs, lkPool, combinedSignal, emitProgress, null, {
                ownership: { nodeId, jobRunId: activeRunId },
                canWriteTelemetry: () => canWriteJobResolveTelemetry(nodeId, activeRunId),
                lockLinkedInEnrichment: true,
              });
            const probedByUrl = new Map(probedPool.map(j => [j.url, j]));
            kept = kept.map(j => j.source === 'linkedin' ? (probedByUrl.get(j.url) || j) : j);
            const probeStillEmpty = filterJobsByDescriptionEvidence(probedPool).dropped.length;
            if (browserUnavailable) {
              const browserWarning = linkedInBrowserUnavailableWarning({ profileReserved, browserError });
              emitProgress({ nodeId, sourceId: 'linkedin', count: probedPool.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: browserWarning, completed: 1, total: 1 });
              scrapeWarnings.push({ sourceId: 'linkedin', url: 'https://www.linkedin.com/jobs', ...browserWarning });
            } else if (foundMs != null && probeStillEmpty === 0) {
              clearLinkedInCeiling();
              emitProgress({ nodeId, sourceId: 'linkedin', count: probedPool.length, status: 'done', completed: 1, total: 1 });
            } else {
              const maxMin = foundMs != null
                ? Math.round(foundMs / 60000)
                : Math.round(Math.max(...waitsMs) / 60000);
              const probeWarning = foundMs != null
                ? {
                    code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: 'Wait or switch VPN',
                    evidence: `Cooldown confirmed: ~${maxMin}m on this IP/browser. ${probeStillEmpty} job(s) still without description.`,
                    suggestion: `Wait ~${maxMin}m, then click Solve to resume enrichment. (Or switch VPN to a different working egress and retry.)`,
                  }
                : {
                    code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: `Cooldown > ${maxMin}m`,
                    evidence: `Cooldown probe exhausted (${attempt} attempt(s), up to ${maxMin}m idle). ${probeStillEmpty} still without description.`,
                    suggestion: `The cooldown is longer than ${maxMin}m, or idle alone won't clear it. Extend JOB_SEARCH_PROBE_WAITS_MIN, Reset browser session, or try a residential IP.`,
                  };
              emitProgress({ nodeId, sourceId: 'linkedin', count: probedPool.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: probeWarning, completed: 1, total: 1 });
              scrapeWarnings.push({ sourceId: 'linkedin', url: null, ...probeWarning });
            }
          } else {
            // Normal: emit a wait-or-switch warning and leave Solve available.
            const reason = lkNavErrorWall
              ? `LinkedIn stopped answering description requests (navigations kept failing with internet up; ${lkNavErrors} failed this pass)`
              : loginWall
              ? "LinkedIn temporarily limited description enrichment"
              : `LinkedIn served ${lkNoDescSoft} gutted (soft-blocked) page(s)`;
            const rateWarning = {
              code: 'linkedin-rate-limited',
              severity: 'throttle',
              shortLabel: 'Wait or switch VPN',
              evidence: `${reason} after ${lkSuccess} description(s)${ipNote} — ${lkStillEmpty} job(s) still without one.`,
              suggestion: 'Wait 1 minute, then click Solve to retry this IP; or switch VPN to a new working location and Solve now. A verified LinkedIn session is tried first when available.',
            };
            emitProgress({
              nodeId,
              sourceId: 'linkedin',
              count: linkedinKept.length,
              status: 'error',
              url: 'https://www.linkedin.com/jobs',
              warning: rateWarning,
              completed: 1,
              total: 1,
            });
            // Carry the Solve target on the persisted warning too (not just the
            // live progress event): the rate-limit now gates the pipeline in
            // 'sources-ready', and if the LinkedIn card was lost during the long
            // run, ensureBlockedSourceCards re-spawns it from this warning — it
            // needs the url to render the Solve button (else the user is stuck
            // with only Skip).
            scrapeWarnings.push({ sourceId: 'linkedin', url: 'https://www.linkedin.com/jobs', ...rateWarning });
          }
        } else {
          clearLinkedInCeiling();
          const finalLinkedIn = kept.filter(job => job.source === 'linkedin');
          const shortWarning = linkedInShortDescriptionWarning(finalLinkedIn);
          emitProgress({ nodeId, sourceId: 'linkedin', count: linkedinKept.length, status: 'done', warning: shortWarning, completed: 1, total: 1 });
          if (shortWarning) scrapeWarnings.push({ sourceId: 'linkedin', url: null, ...shortWarning });
          recordLinkedinEnrichPass({ kind: 'search', ip: null, ipOk: null, walled: false, attempted: lkAttempted, remainingBefore: linkedinToRead.length, enriched: lkSuccess, stillEmpty: lkStillEmpty, contextRotations: lkRotations, noDesc: lkNoDesc, noDescSoftBlock: lkNoDescSoft, noDescGenuine: lkNoDescGenuine, evalErrors: lkEvalErrors, navErrors: lkNavErrors, navErrorWall: lkNavErrorWall, navErrorClasses: lkNavErrorClasses, firstNavErrorNote: lkFirstNavErrorNote, browserGen: lkBrowserGen, browserAgeMs: lkBrowserAgeMs, usedAuthenticated: lkUsedAuthenticated, authenticatedFallback: lkAuthenticatedFallback, startedAt: lkPassStartedAt });
        }
      }

      // Re-stage the enriched LinkedIn rows. The page-level rows staged at
      // gather time have no descriptions, so a crash AFTER this point — the
      // long renderer-driven scoring/bucketing window, including a ≤24h pending
      // Batch run — would resume and re-burn the guest enrichment budget (the
      // pipeline's scarcest resource) on descriptions already fetched. The
      // recovery seed keeps the LAST staged copy per job, so these supersede
      // the bare gather-time rows. Best-effort, like all staging.
      const lkEnrichedRows = filterJobsByDescriptionEvidence(kept.filter(j => j.source === 'linkedin')).jobs;
      if (canvasFilePath && lkEnrichedRows.length > 0) {
        await assertSearchCurrent();
        await beforeSearchStageWrite({ phase: 'before-linkedin-enrichment-stage', sourceId: 'linkedin', nodeId, runId: activeRunId });
        await assertSearchCurrent();
        const saved = await recordSourcePage(canvasFilePath, {
          sourceId: 'linkedin', query: '', page: 1, jobs: lkEnrichedRows,
          now: Date.now(), expectedRunId: activeRunId, nodeId, expectedOperationAuthority: authorityReceipt,
        });
        await assertSearchCurrent();
        if (saved !== true) return searchSupersededResult();
        await listingStream.update(lkEnrichedRows);
        throwIfListingStreamFailed();
      }
    }

    // Newest posted first. Deep pagination gathers across many pages and several
    // sources, so order the pool by recency before it reaches the fair per-source
    // scoring cap (which preserves each source's order) — that way the best slice
    // we score/surface is the most-recent, per the run's intent. Unparseable
    // dates sort last (kept, not dropped); the sort is stable so same-date ties
    // keep gather order (≈ platform relevance).
    const postedMsCache = new WeakMap();
    const postedMs = (j) => {
      if (j && typeof j === 'object' && postedMsCache.has(j)) return postedMsCache.get(j);
      const d = parsePostedDate(j?.posted);
      const ms = d ? d.getTime() : -Infinity;
      if (j && typeof j === 'object') postedMsCache.set(j, ms);
      return ms;
    };
    kept.sort((a, b) => postedMs(b) - postedMs(a));

    // Repair mojibake (UTF-8 mis-decoded as Latin-1) BEFORE anything reads the
    // text — some sources (RemoteOK's API) serve already-corrupted descriptions
    // ("we’d" → "weâ\x80\x99d"). Done here, on the final kept set, so the cleaned
    // text flows into language detection, scoring, the saved snapshot, the cards,
    // and the generated résumé alike. No-op on clean text and real accents.
    repairJobsMojibake(kept);

    // Strip HTML markup / decode entities the non-DOM extraction paths leave in.
    // WeWorkRemotely (regex over raw RSS XML) and LinkedIn (raw `description`
    // HTML) shipped "<p> <strong>Headquarters:</strong> …" bodies and
    // "Customer Support &amp; Product Demo Specialist" titles straight into the
    // scoring prompt, the cards and the résumé generator. Runs right after the
    // mojibake repair and before language filtering/scoring for the same reason
    // that one does: one chokepoint on the final kept set, so every consumer
    // sees the cleaned text and a new source inherits the fix.
    normalizeJobsMarkup(kept);

    // Glassdoor's list badge can lose cadence even when the full description we
    // already recovered states a pay-labelled cadence. Reconcile only that
    // grounded same-job evidence before salary bucketing/scoring; the helper is
    // source-scoped and leaves blank or already-usable salaries untouched.
    kept = kept.map(reconcileGlassdoorSalaryFromDescription);

    // Do not score or display blank/list-card-only/abnormally brief listings.
    // Crucially, this runs before the renderer receives `jobs`, so the Job Board
    // never writes these rows to durable seen history. They remain eligible to
    // return when a later scrape sees the employer's completed posting.
    // Preserve the post-admission source universe before the scoring-evidence
    // gate. In particular, LinkedIn Solve must be able to revisit rows stranded
    // by a guest wall; `jobs` below intentionally contains only score-safe rows.
    // Measured here because the gate below is exactly what hides a broken site: blank rows just vanish.
    // A site that already reported a wall, rate limit or sign-in problem has its own loud warning and Solve path, and no
    // fresh collection means an empty site is a choice the person made, not silence.
    const sourceHealthKnownStopped = sid => (sourceResults[sid]?.warnings || []).some(item => ['block', 'paste', 'throttle'].includes(item?.severity) || item?.code === 'linkedin-rate-limited');
    const sourceHealthFailures = assessSourceHealth(kept, {
      // A site whose every card was left unopened (already read or shown on an
      // earlier run) returned rows; it is not silent.
      silentlyEmptySourceIds: skipProviderCollection ? [] : activeSourceIds.filter(sid => countryApplicableSourceIds.has(sid)
        && !(sourceResults[sid]?.jobs?.length) && !(sourceResults[sid]?.warnings?.length)
        && !(Number(sourceResults[sid]?.alreadyReadSkipped) > 0)
        && !(Number(sourceResults[sid]?.readElsewhereSkipped) > 0)
        && !(Number(sourceResults[sid]?.shownElsewhereDropped) > 0)
        // Every card left unopened by the page title screen is not silence either.
        && !(Number(sourceResults[sid]?.titleScreenSkipped) > 0)),
      // Cards an earlier blocked run of the same platform read. They passed
      // this check then, so they still count as measured rows; without them a
      // re-walk would be judged on the few cards it had to open, which are the
      // ones most likely to be incomplete.
      measuredEarlierBySource: Object.fromEntries(Object.keys(sourceResults).map(sid => [sid,
        Math.max(0, Number(sourceResults[sid]?.readEarlierSkipped) || 0)])),
      pageShapeFailures: Object.fromEntries(Object.entries(sourceResults).map(([sid, data]) => [sid, data?.pageShapeFailures || 0])),
      // Both the walker's window drop and the central age filter kept rows with
      // no parseable date and dropped dated ones, so the survivors skew undated.
      datedOutsideWindowBySource: Object.fromEntries(Object.keys(sourceResults).map(sid => [sid,
        Math.max(0, Number(sourceResults[sid]?.windowDropped) || 0) + Math.max(0, Number(ageBySource[sid]?.dropped) || 0)])),
      // A local-only continuation never runs the LinkedIn browser description
      // walk below, so LinkedIn rows carry no description by design and a
      // missing description there is not evidence the site changed. Dice is
      // absent on purpose: its detail enrichment is a public page read (not
      // provider collection) and still runs in a continuation, so a
      // description-less Dice row is real evidence again.
      descriptionNotFetchedSourceIds: skipProviderCollection ? ['linkedin'] : [],
    }).filter(item => !sourceHealthKnownStopped(item.source));
    for (const sid of new Set(sourceHealthFailures.map(item => item.source))) {
      const warning = sourceHealthWarning(sid, sourceHealthFailures);
      // What the check counted besides this run's rows, so a report can tell a
      // site that changed from a denominator that lost its window drops.
      const healthInputs = `counted besides kept rows: ${Math.max(0, Number(sourceResults[sid]?.windowDropped) || 0)} dated card(s) dropped by the walk window, `
        + `${Math.max(0, Number(ageBySource[sid]?.dropped) || 0)} by the age filter, `
        + `${Math.max(0, Number(sourceResults[sid]?.readEarlierSkipped) || 0)} read by an earlier blocked run`;
      logger.error(`[Jobs][${nodeId}] Scrape health failed for ${sid}: ${warning.evidence} (${healthInputs})`);
      const result = sourceResults[sid] || (sourceResults[sid] = { jobs: [], warnings: [], errors: 0, pagesWalked: 0, stopReasons: new Set() });
      result.warnings = [...(result.warnings || []), warning];
      result.healthFailures = sourceHealthFailures.filter(item => item.source === sid).map(({ field, rows, missing }) => ({ field, rows, missing }));
      scrapeWarnings.push({ sourceId: sid, url: sourceFirstUrl[sid] || null, ...warning });
      emitProgress({ nodeId, sourceId: sid, status: 'done', count: result.jobs?.length || 0, warning, completed: 1, total: 1 });
    }
    // A local-only continuation ("Finish with saved listings", or a resume of an
    // already gathered/finished checkpoint) deliberately skips the scraped
    // collection and, with it, the LinkedIn browser description walk, so every
    // un-enriched LinkedIn row is description-less by design. That is not a site
    // change: those rows were deferred by the description gate and stay
    // recoverable by Solve, so this gets a calm notice on the scrape warnings
    // only — no source warning, no progress event and no error log that would
    // read as a broken site. Dice is NOT covered here: its detail enrichment is
    // a public page read, not provider collection, and still runs in a
    // continuation, so a description-less Dice row is real evidence again.
    if (skipProviderCollection) {
      const warning = descriptionsNotFetchedWarning('linkedin', kept);
      if (warning) {
        logger.info(`[Jobs][${nodeId}] linkedin: ${warning.evidence}`);
        scrapeWarnings.push({ sourceId: 'linkedin', url: sourceFirstUrl.linkedin || null, ...warning });
      }
    }
    // A walk guard means a walker stopped a walk for lack of real progress or
    // at a safety backstop. Surface it per source as a non-gating 'warn' so
    // scoring of the rows already gathered continues. Never change the source
    // manifest status here.
    for (const sid of Object.keys(sourceResults)) {
      const result = sourceResults[sid];
      const warning = walkGuardWarning(sid, result?.walkGuards);
      if (!warning) continue;
      logger.error(`[Jobs][${nodeId}] Scrape walk stopped early for ${sid}: ${warning.evidence}`);
      result.warnings = [...(result.warnings || []), warning];
      scrapeWarnings.push({ sourceId: sid, url: sourceFirstUrl[sid] || null, ...warning });
      emitProgress({ nodeId, sourceId: sid, status: 'done', count: result.jobs?.length || 0, warning, completed: 1, total: 1 });
    }
    const descriptionRecoveryJobs = kept.slice();
    const descriptionEvidence = filterJobsByDescriptionEvidence(kept);
    kept = descriptionEvidence.jobs;
    if (descriptionEvidence.dropped.length > 0) {
      logger.info(`[Jobs] Deferred ${descriptionEvidence.dropped.length} description-incomplete listing(s) (explicit=${descriptionEvidence.quality.deferred}, empty=${descriptionEvidence.quality.empty}, short=${descriptionEvidence.quality.short}; threshold=400 chars) — not scored or marked seen`);
    }
    // A job board reporting a listing closed is not the last word: the employer's
    // own posting may still be live. Board-closed rows this gate dropped are set
    // aside (they stay in descriptionEvidence.dropped for every existing
    // bookkeeping use) and rejoin the final dedup and the official-posting
    // resolver; the keep/drop rule runs after resolution.
    const boardClosedAside = boardClosedSetAside(descriptionEvidence);

    // Descriptions obtained during enrichment can turn two formerly
    // incomparable board cards into an exact cross-source match. Run the same
    // conservative identity rule one final time on score-safe rows so the
    // scorer, staging checkpoint, cards, and seen-history writer share one
    // duplicate-free universe. This is deliberately AFTER the evidence gate:
    // an incomplete listing remains recoverable instead of being hidden merely
    // because a better-described board copy happened to arrive first.
    const finalDedupDrops = [];
    // Set-aside board-closed rows join the dedup. preferDescribedRows (the
    // official-tier and liveness order of preferOpenRows, then described copies
    // first): first-wins dedup must never let a closed copy beat an open copy of
    // the same posting.
    const livenessOrderInput = [...kept, ...boardClosedAside];
    const preferredLivenessOrder = preferDescribedRows(livenessOrderInput);
    const livenessReordered = preferredLivenessOrder !== livenessOrderInput;
    kept = preferredLivenessOrder;
    const finalDeduped = dedupByTitleCompany(kept, {
      onDuplicate: (entry) => { finalDedupDrops.push(entry); },
    });
    const finalDedupDropped = finalDedupDrops.length;
    if (finalDedupDropped > 0) {
      logger.info(`[Jobs] Final enrichment-ready dedup removed ${finalDedupDropped} duplicate score-safe listing(s)`);
    }
    kept = finalDeduped;
    await assertSearchCurrent();
    const officialResolution = await settleScrapedRowsForScoring(kept, {
      signal: combinedSignal,
      alternateReceipts: { admissionDrops: dedupDrops, finalDrops: finalDedupDrops },
    });
    await assertSearchCurrent();
    kept = officialResolution.jobs;
    // Listings and tombstones go to the BigQuery outbox (never throws, never waits on the network).
    await archiveRun.writeSettled({ rows: officialResolution.jobs, drops: officialResolution.boardClosedDrops });
    // The later dedups fold member outcomes like the first,
    // then the rows held back from the early write go out with the final state.
    for (const entry of [...finalDedupDrops, ...(officialResolution.officialDedupDrops || [])]) foldDuplicateOutcomes(memberDrops, entry, memberCtx);
    if (listingStream.enabled && heldMemberOutcomeRows.length > 0) {
      await listingStream.memberOutcomes(heldMemberOutcomeRows.map(job => ({ job, members: memberOutcomeFor(job, memberCtx, memberDrops, memberOutcomeOptions) })))
        .catch(error => logger.warn(`[Jobs][${nodeId}] member outcomes not written: ${error?.message || error}`));
    }
    heldMemberOutcomeRows = [];
    flushHeldMemberOutcomes = null;
    const officialDedupDropped = officialResolution.officialDedupDropped;
    const boardClosedDropped = Math.max(0, Number(officialResolution.boardClosedDropped) || 0);
    const officialResolutionChanged = officialDedupDropped > 0 || boardClosedDropped > 0 || kept.some((job, index) =>
      JSON.stringify([job?.source, job?.url, job?.googleCardUrl, job?.jobkey,
        job?.postedBy, job?.officialPosting, job?.boardClosed, job?.listingLiveness])
        !== JSON.stringify([finalDeduped[index]?.source, finalDeduped[index]?.url,
          finalDeduped[index]?.googleCardUrl, finalDeduped[index]?.jobkey,
          finalDeduped[index]?.postedBy, finalDeduped[index]?.officialPosting,
          finalDeduped[index]?.boardClosed, finalDeduped[index]?.listingLiveness]));
    // preferDescribedRows moved board-closed rows behind the open ones for dedup; put
    // the survivors back in recency order.
    if (livenessReordered) kept.sort((a, b) => postedMs(b) - postedMs(a));
    // Keep bounded provenance for BOTH passes. The final-pass count is also a
    // first-class funnel stage below, so it cannot silently look like an AI or
    // renderer loss.
    const dedupProvenance = boundedDedupProvenance([
      ...dedupDrops.map(entry => ({ ...entry, stage: 'admission' })),
      ...finalDedupDrops.map(entry => ({ ...entry, stage: 'final-enrichment' })),
      ...officialResolution.officialDedupDrops.map(entry => ({ ...entry, stage: 'official-posting' })),
    ]);

    // Filter by the English share of the scraped description. Keep English-majority bilingual jobs; dropped rows never reach
    // scoring or seen-history. Tally the pre-filter list after the helper tags
    // only the dropped rows, so diagnostics retain their languages and samples.
    noteMainStep('search:language');
    const languageFilter = await filterNonEnglishJobsInSlices(kept);
    noteMainStep('search:language:done');
    const languageTelemetry = summarizeJobLanguages(kept);
    kept = languageFilter.jobs;
    if (languageFilter.dropped.length > 0) {
      logger.info(`[Jobs] Dropped ${languageFilter.dropped.length} listing(s) whose descriptions are not primarily English — not scored or marked seen`);
    }

    // Do NOT write even the eligible rows to seen-history yet. The Job Board is
    // the single authoritative writer after it displays cards; leaving the
    // low-evidence and non-English rows out of this telemetry confirms a future
    // run cannot hide them merely because this scrape encountered them first.
    recordHistoryWrite('preScoring', kept, {
      written: 0,
      pruned: 0,
      skipped: canvasFilePath ? 'deferred until results are visible' : 'no-canvas-path',
    });

    logger.info(
      `[Jobs] ${kept.length} new jobs (raw=${relevanceFunnel.raw}, relevanceDropped=${relevanceFunnel.relevanceDropped}, windowEligible=${windowEligible.length}, ageDropped=${ageDropped}, afterDedup=${deduped.length}, dedupDropped=${Math.max(0, windowEligible.length - deduped.length)}, roleDropped=${roleDropped}, historyDropped=${historyDropped}, finalDedupDropped=${finalDedupDropped}, languageDropped=${languageFilter.dropped.length})`
    );
    // Per-source raw gathered counts (+ strongest warning), for active sources so a
    // 0 is visible — answers "was this source silently not gathered?". A 0 WITH a warning is a real miss to investigate; a
    // clean 0 is genuinely-empty / off-category (e.g. a cinematographer on USAJobs).
    const bySource = {};
    for (const sid of activeSourceIds) {
      const data = sourceResults[sid] || { jobs: [], warnings: [] };
      const w = (data.warnings || []).find(x => x?.severity === 'block')
        || (data.warnings || []).find(x => x?.code === SOURCE_HEALTH_WARNING_CODE)
        || (data.warnings || []).find(x => x?.code === WALK_GUARD_WARNING_CODE)
        || (data.warnings || []).find(x => x?.severity === 'info')
        || (data.warnings || [])[0]
        || finishedWithSavedWarningsBySource[sid] || null;
      bySource[sid] = {
        count: data.jobs.length,
        unique: uniqueBySource[sid] || 0,
        ...(data.restoredRows > 0 ? { restoredRows: data.restoredRows } : {}),
        ...(data.enrichment ? { enrichment: data.enrichment } : {}),
        warning: w ? {
          code: w.code,
          severity: w.severity,
          evidence: w.evidence ? String(w.evidence).slice(0, 700) : null,
        } : null,
      };
      // How deep the date-bounded walk went + why it stopped — only for the
      // paginating browser sources (one-shot / API sources leave it unset).
      if (data.claimedTotal != null) bySource[sid].claimedTotal = data.claimedTotal;
      if (data.directContinuation) bySource[sid].directContinuation = data.directContinuation;
      if (Array.isArray(data.revealOutcomes) && data.revealOutcomes.length > 0) {
        bySource[sid].revealOutcomes = data.revealOutcomes.slice(0, 20);
      }
      if (data.googleApplyCapture) bySource[sid].googleApplyCapture = data.googleApplyCapture;
      // Dated cards this source's page selection dropped for being outside the
      // collection window, and what the health check flagged. Fixed contract:
      // the bug report reads these names.
      if (Number(data.windowDropped) > 0) {
        bySource[sid].windowDropped = Math.max(0, Math.floor(Number(data.windowDropped)));
      }
      if (Number(data.alreadyReadSkipped) > 0) {
        bySource[sid].alreadyReadSkipped = Math.max(0, Math.floor(Number(data.alreadyReadSkipped)));
      }
      // Cards left unopened, or rows dropped, because the same job was already
      // read or shown on another platform (own counts, see the readers' labels).
      for (const field of ['readElsewhereSkipped', 'shownElsewhereDropped', 'officialPostingSkipped']) {
        if (Number(data[field]) > 0) bySource[sid][field] = Math.max(0, Math.floor(Number(data[field])));
      }
      if (data.pageTitleScreen && typeof data.pageTitleScreen === 'object') {
        bySource[sid].pageTitleScreen = { ...data.pageTitleScreen };
      }
      if (Array.isArray(data.healthFailures) && data.healthFailures.length > 0) {
        bySource[sid].healthFailures = data.healthFailures
          .slice(0, 8)
          .map(({ field, rows, missing }) => ({ field, rows, missing }));
      }
      if (data.pagesWalked > 0) {
        bySource[sid].pagesWalked = data.pagesWalked;
      }
      if (Array.isArray(data.walkGuards) && data.walkGuards.length > 0) {
        bySource[sid].walkGuards = sanitizeWalkGuards(data.walkGuards, 8)
          .map(({ kind, query, page, pages, newRows, detail }) => ({ kind, query, page, pages, newRows, detail }));
      }
      // API walkers can hit their finite request limit exactly, so their outer
      // merge has no post-fetch cap overflow to expose. Preserve the walker's
      // own compact cap fact before a restart loses in-memory sourceResults.
      // 'source-internal' is the source's OWN result ceiling (LinkedIn stops at
      // 150), not a user setting. It was excluded here, so a run that stopped at
      // that ceiling reported the bare stop reason `result-ceiling` with no
      // number — leaving a reader unable to tell whether 150 or 1000 rows were
      // left behind. Persist it; the report labels it distinctly from the
      // user-configured caps and it is still rejected as configured-cap PROOF.
      if (data.cap && typeof data.cap === 'object'
          && ['per-platform', 'jobs-per-platform', 'pages-per-platform', 'auto-jobs-per-platform', 'auto-pages-per-platform', 'source-internal'].includes(data.cap.type)
          && data.cap.limit != null && data.cap.limit !== ''
          && Number.isFinite(Number(data.cap.limit)) && Number(data.cap.limit) > 0) {
        bySource[sid].cap = { type: data.cap.type, limit: Math.floor(Number(data.cap.limit)) };
      }
      if (Array.isArray(data.caps)) {
        const caps = data.caps
          .filter(cap => ['per-platform', 'jobs-per-platform', 'pages-per-platform', 'auto-jobs-per-platform', 'auto-pages-per-platform', 'source-internal'].includes(cap?.type)
            && Number.isSafeInteger(cap.limit) && cap.limit > 0)
          .filter((cap, index, values) => values.findIndex(other => other.type === cap.type && other.limit === cap.limit) === index)
          .slice(0, 3)
          .map(cap => ({ type: cap.type, limit: cap.limit }));
        if (caps.length > 0) bySource[sid].caps = caps;
      }
      // Manual walkers use a Set while API fan-out now returns an array. The
      // normalized Set lets either source surface its stop reason, including
      // one-shot/API sources that have no pagesWalked counter.
      const stopReasons = data.stopReasons instanceof Set
        ? data.stopReasons
        : new Set(data.stopReasons || []);
      if (stopReasons.size > 0) {
        bySource[sid].stopReason = [...stopReasons]
          .map(r => (typeof r === 'string' ? r : r?.stopReason))
          .filter(Boolean)
          .join('/') || null;
        if (stopReasons.has('per-source-cap')) {
          // Browser sources cannot know how many additional matches exist without
          // issuing more pages. Preserve the actual enforced aggregate cap so the
          // report never calls this a clean/exhausted search.
          bySource[sid].cap = {
            type: normalizedCollectionLimits.jobsPerPlatform == null ? 'auto-jobs-per-platform' : 'per-platform',
            limit: resolveJobsPerPlatform(normalizedCollectionLimits),
          };
        }
      }
      // Pre-limit match count for API sources — surface an explicit user-set
      // platform limit rather than silently hiding extra in-window matches.
      if (data.gathered != null) {
        bySource[sid].gathered = data.gathered;
        // Prefer the measured cap drop; fall back to the old derivation only for
        // a source that did not report one, and keep the two distinguishable.
        const capOverflow = Number.isFinite(Number(data.capDropped))
          ? Math.max(0, Number(data.capDropped))
          : Math.max(0, Number(data.gathered) - data.jobs.length);
        bySource[sid].capOverflow = capOverflow;
        if (data.crossQueryDuplicates > 0) bySource[sid].crossQueryDuplicates = data.crossQueryDuplicates;
        // Anything the measured cap and the measured dedup together cannot
        // account for stays explicitly UNATTRIBUTED rather than being folded
        // into whichever bucket happens to be adjacent.
        const unattributed = Math.max(
          0,
          Number(data.gathered) - data.jobs.length - capOverflow
            - Number(data.crossQueryDuplicates || 0)
            - Number(data.collectionAgeDropped || 0)
            - Number(data.platformDuplicateDropped || 0)
            // Listings that name another country are removed before the
            // platform allowance, so they are missing from `data.jobs` too.
            - Number(data.countryScopeDropped || 0),
        );
        if (unattributed > 0) bySource[sid].unattributedShortfall = unattributed;
        if (capOverflow > 0) {
          // HTTP fan-out applies the user-facing aggregate Jobs-per-platform
          // limit only after individual query walks are merged. This outer
          // slice is the fact that bounded the source result delivered to the
          // board, so preserve the SAME public cap type and stop token. The
          // diagnostic contract deliberately rejects a structured cap without
          // evidence that its corresponding limit actually fired.
          if (!(data.stopReasons instanceof Set)) {
            data.stopReasons = new Set(data.stopReasons || []);
          }
          const autoJobs = normalizedCollectionLimits.jobsPerPlatform == null;
          data.stopReasons.add(autoJobs ? 'auto-jobs-per-platform' : 'jobs-per-platform');
          bySource[sid].cap = {
            type: autoJobs ? 'auto-jobs-per-platform' : 'jobs-per-platform',
            limit: resolveJobsPerPlatform(normalizedCollectionLimits),
          };
          if (bySource[sid].cap) {
            const caps = Array.isArray(bySource[sid].caps) ? bySource[sid].caps : [];
            if (!caps.some(cap => cap.type === bySource[sid].cap.type && cap.limit === bySource[sid].cap.limit)) {
              caps.unshift(bySource[sid].cap);
            }
            bySource[sid].caps = caps.slice(0, 3);
          }
          // `bySource.stopReason` was serialized above, before the aggregate
          // overflow was measurable. Re-serialize it here so the durable
          // receipt and live completion assessment see the same evidence.
          bySource[sid].stopReason = [...data.stopReasons]
            .map(r => (typeof r === 'string' ? r : r?.stopReason))
            .filter(Boolean)
            .join('/') || null;
        }
      }
      if (data.detailBlock) bySource[sid].detailBlock = data.detailBlock;
      if (data.providerDuplicatesDropped) bySource[sid].providerDuplicatesDropped = data.providerDuplicatesDropped;
      if (data.platformDuplicateDropped) bySource[sid].platformDuplicateDropped = data.platformDuplicateDropped;
      if (data.collectionAgeDropped) bySource[sid].collectionAgeDropped = data.collectionAgeDropped;
      if (data.unavailableDetailDropped) bySource[sid].unavailableDetailDropped = data.unavailableDetailDropped;
      if (data.boardClosedDetailKept) bySource[sid].boardClosedDetailKept = data.boardClosedDetailKept;
      if (data.locationScopeUnenforced === true) bySource[sid].locationScopeUnenforced = true;
      if (data.providerGathered != null) bySource[sid].providerGathered = data.providerGathered;
      // The API-side twin of `claimedTotal` above. Without it a source that
      // walked 44 of 973 and one whose whole corpus IS 44 render identically —
      // the extractors compute this precisely so those two cannot be confused,
      // and dropping it here was where that distinction died.
      if (data.providerTotal != null) bySource[sid].providerTotal = data.providerTotal;
      if (data.truncated) bySource[sid].truncated = true;
      if (data.relevanceDropped > 0) bySource[sid].relevanceDropped = data.relevanceDropped;
      if (data.sponsoredDropped > 0) bySource[sid].sponsoredDropped = data.sponsoredDropped;
      if (data.admissionRelevanceDropped > 0) bySource[sid].admissionRelevanceDropped = data.admissionRelevanceDropped;
      if (data.countryScopeDropped > 0) bySource[sid].countryScopeDropped = data.countryScopeDropped;
      if (Array.isArray(data.remoteFeedProvenance) && data.remoteFeedProvenance.length > 0) {
        bySource[sid].remoteFeedProvenance = data.remoteFeedProvenance;
      }
      if (Array.isArray(data.relevanceRejected) && data.relevanceRejected.length > 0) {
        bySource[sid].relevanceRejected = data.relevanceRejected;
      }
    }
    // Per-source date-bound truth. Bucketed APIs round up rather than silently
    // narrowing the requested window; sources without a usable server filter
    // say so explicitly. The merged client filter remains the final backstop.
    const diceBucket = dicePostedBucket(ageDays);
    const glassdoorBucket = glassdoorPostedBucket(ageDays);
    // Dice sizes every API request to a finite Jobs-per-platform setting. The
    // date-bound diagnostic must show that effective request size rather than
    // its usual 400/1000 default, or a bounded run falsely looks like it
    // over-pulled a full page.
    const dateBounds = Object.fromEntries(activeSourceIds.map((id) => {
      // Each platform reports the horizon/boundary IT was dispatched with; a
      // source without its own window is byte-identical to the run-level text.
      const sourceAgeDays = ageDaysFor(id);
      const sourceDateBoundary = new Date(postedSinceFor(id)).toISOString();
      const sourceDiceBucket = sourceAgeDays === ageDays ? diceBucket : dicePostedBucket(sourceAgeDays);
      const sourceGlassdoorBucket = sourceAgeDays === ageDays
        ? glassdoorBucket
        : glassdoorPostedBucket(sourceAgeDays);
      const sourceDiceEffectivePageSize = sourceDiceBucket ? 400 : 1000;
      const sourceDicePageSizeFact = `pageSize ${normalizedCollectionLimits.jobsPerPlatform == null
        ? sourceDiceEffectivePageSize
        : Math.min(sourceDiceEffectivePageSize, normalizedCollectionLimits.jobsPerPlatform)}${normalizedCollectionLimits.jobsPerPlatform != null ? ' (limited by Jobs per platform)' : ''}`;
      let detail = `client exact ≥ ${sourceDateBoundary}`;
      if (id === 'dice') detail = sourceDiceBucket
        ? `filters.postedDate=${sourceDiceBucket} (server-side; ${sourceDicePageSizeFact}); client exact ≥ ${sourceDateBoundary}`
        : `client exact ≥ ${sourceDateBoundary} (${sourceAgeDays}d provider request ∉ Dice's 1/3/7-day buckets; ${sourceDicePageSizeFact})`;
      else if (id === 'glassdoor') detail = sourceGlassdoorBucket
        ? `fromAge=${sourceGlassdoorBucket} (server bucket rounded up); client exact ≥ ${sourceDateBoundary}`
        : `client exact ≥ ${sourceDateBoundary} (${sourceAgeDays}d provider request exceeds Glassdoor's 30-day server bucket)`;
      else if (id === 'ziprecruiter') detail = `days=${sourceAgeDays}; client exact ≥ ${sourceDateBoundary}`;
      else if (id === 'indeed') detail = `fromage=${sourceAgeDays}; client exact ≥ ${sourceDateBoundary}`;
      else if (id === 'linkedin') detail = `f_TPR=r${sourceAgeDays * 86400}; client exact ≥ ${sourceDateBoundary}`;
      else if (id === 'usajobs') detail = sourceAgeDays <= 60
        ? `DatePosted=${sourceAgeDays}; client exact ≥ ${sourceDateBoundary}`
        : `client exact ≥ ${sourceDateBoundary} (${sourceAgeDays}d provider request exceeds USAJobs' 60-day DatePosted limit)`;
      return [id, detail];
    }));
    // Location observability: the raw user input ("denvr"), the corrected param
    // actually sent ("Denver, CO"), how each active source applied it, and an
    // adherence tally over the KEPT jobs — so "did the typo get corrected?" and
    // "was location adhered to per platform?" are answerable from the report.
    const describeSourceTreatment = (id, policy, placeLocation, placeCountry) => {
      if (!policy.include) return [id, `Skipped — ${policy.reason}`];
      const mechanism = describeLocationTreatment(id, placeLocation, placeCountry);
      if (policy.filterStrength === 'global-remote') return [id, `${policy.label} — no country filter; eligibility remains listing-specific`];
      if (policy.filterStrength === 'best-effort') return [id, `${policy.label} — ${mechanism}`];
      if (policy.requiresResolvedLocation) return [id, `${policy.label} — ${mechanism}; skipped unless exact resolution succeeds`];
      return [id, `${policy.label} — ${mechanism}`];
    };
    // A Coordinator run sends no run-level location (each pair carries its own),
    // so the run-level tally below is null. Tally each place over the kept rows
    // its pairs found instead, numbered like the request-parameters places.
    const placeAdherence = summarizeLocationAdherenceByPlace(kept, { locations: memberCtx.locations, countries: memberCtx.countries });
    const locationTelemetry = {
      rawInput: String(rawLocation || '').trim() || null,
      canonical: location || null,
      corrected: !!(rawLocation && location && String(rawLocation).trim().toLowerCase() !== location.toLowerCase()),
      inferredFromCareerData: !String(rawLocation || '').trim() && !!location,
      target: normalizeLocationInput(location),
      perSource: Object.fromEntries(activeSourceIds.map(id => describeSourceTreatment(id, sourceCountryPolicyById[id] || getJobSourceCountryPolicy(id, location), location, countryScope))),
      adherence: summarizeLocationAdherence(kept, location),
      places: placeAdherence.places.map(place => ({
        ...place,
        perSource: Object.fromEntries(activeSourceIds.map(id => describeSourceTreatment(id, getJobSourceCountryPolicy(id, place.location), place.location, place.country))),
      })),
      placesOmitted: placeAdherence.placesOmitted,
      unattributedKept: placeAdherence.unattributed,
    };
    // Compact all-source relevance audit over the final kept set. Exact source
    // admission evidence is retained for keyword-less feeds. For provider-ranked
    // searches, the post-hoc title audit is diagnostic only: no local title
    // mismatch is allowed to remove a platform-approved result.
    const relevanceAudit = {};
    // This retrospective audit uses the keyword-less feed matcher (exact/synonym
    // vocabulary against the search queries actually sent). There is no more
    // pinned-title evidence to merge in alongside it: the deterministic gate
    // that used to supply it is gone, and role fit is now judged semantically
    // (not by substring) later in the pipeline by the AI role screen — see
    // jobPreferences.js.
    for (const sourceId of activeSourceIds) {
      const trace = sourceResults[sourceId]?.relevanceTrace;
      const keptUrls = new Set(kept.filter(job => job.source === sourceId).map(job => job.url).filter(Boolean));
      const exactRows = Array.isArray(trace)
        ? trace.filter(row => !row?.url || keptUrls.has(row.url)).slice(0, 20)
        : [];
      if (exactRows.length > 0) {
        relevanceAudit[sourceId] = { mode: 'admission', rows: exactRows };
        continue;
      }
      const sourceJobs = kept.filter(job => job.source === sourceId).slice(0, 20);
      if (sourceJobs.length === 0) continue;
      relevanceAudit[sourceId] = {
        mode: 'post-hoc-title-audit',
        rows: sourceJobs.map(job => {
          const matched = (Array.isArray(queries) ? queries : [])
            .map(query => jobRelevanceEvidence(job.title, query))
            .filter(Boolean);
          return {
            url: job.url,
            title: job.title,
            company: job.company,
            matched,
            // A provider-ranked source can legitimately return a row without
            // local keyword-matcher evidence — that is expected, not a leak,
            // when the search trusts the board's own ranking.
            providerAcceptedWithoutLocalTitleMatch: matched.length === 0,
          };
        }),
      };
    }
    jobsTelemetry.pipeline = { ...(jobsTelemetry.pipeline || {}), phase: 'finalizing-search', ts: Date.now(), active: true, pendingSources: [] };
    const platformDuplicateDropped = Object.values(platformCap.sourceStats)
      .reduce((sum, stats) => sum + Math.max(0, Number(stats?.duplicateDropped) || 0), 0);
    jobsTelemetry.search = {
      ts: Date.now(),
      requestContext: runRequestContext,
      runId: activeRunId,
      runOrigin: normalizedRunOrigin,
      profileInputMode: normalizedProfileInputMode,
      queries: queries.length,
      // Role queries are shared raw input for every source. Google has no location
      // param, so its actual keyword query may append the canonical location; keep
      // that expanded form separately so a bug report never claims the raw string
      // was sent unchanged to Google.
      queryStrings: Array.isArray(queries) ? queries.slice(0, 12) : [],
      googleQueryStrings: extractExecutedGoogleQueryStrings(sourceResults),
      raw: relevanceFunnel.raw,
      relevanceDropped: relevanceFunnel.relevanceDropped,
      countryScopeDropped: countryScopeAdmission.dropped,
      countryScopeDroppedBySource: countryScopeAdmission.droppedBySource,
      // New-order marker: exact-window eligibility precedes first-wins dedup so
      // an old duplicate can never evict a valid newer row. Receipts without
      // this field use the historical dedup→age funnel interpretation.
      windowEligible: windowEligible.length,
      // The explicit cap stage makes the conservation equation truthful: the
      // old report called every post-window loss a cross-platform dedup even
      // when a configured platform allowance was what removed the rows.
      platformDuplicateDropped,
      platformCapDropped: Object.values(platformCap.sourceStats)
        .reduce((sum, stats) => sum + Math.max(0, Number(stats?.capDropped) || 0), 0),
      platformUnique: windowEligible.length - platformDuplicateDropped,
      platformCapped: platformCap.jobs.length,
      deduped: deduped.length,
      dedupProvenance,
      searchWindow: activeSearchWindow,
      appliedInitialLookbackDays,
      // Backward-compatible diagnostic alias for the intentionally broad
      // provider request, not a user-configured date-window setting.
      maxAgeDays: ageDays,
      collectionLimits: normalizedCollectionLimits,
      ageDropped,
      ageBySource, // per-source: { dropped, kept, oldestKeptDays, oldestKeptRaw, unparseableKept }
      dateBounds,
      // AI role screen (0 on a run with no resolved titles). `roleDroppedSamples`
      // carries the actual dropped job {title, source} pairs so the report shows
      // what the screen did rather than asserting why a board returned them.
      // No `roleTokens` field: this is a semantic AI judgment against the full
      // resolved title list, not a word-match, so there is no token set to show.
      roleDropped,
      roleDroppedBySource,
      roleDroppedSamples,
      historyDropped,
      historyDropSamples,
      kept: kept.length,
      finalDedupDropped,
      officialDedupDropped,
      // Funnel stages for board-closed rows: rescued from the evidence gate for the
      // official-posting pass, and removed by it when no official source kept them.
      ...(boardClosedAside.length > 0 || boardClosedDropped > 0
        ? { boardClosedSetAside: boardClosedAside.length, boardClosedDropped } : {}),
      officialPosting: officialResolution.officialPosting,
      descriptionEvidenceDropped: {
        total: descriptionEvidence.dropped.length,
        deferred: descriptionEvidence.quality.deferred,
        empty: descriptionEvidence.quality.empty,
        short: descriptionEvidence.quality.short,
        bySource: descriptionEvidence.quality.bySource,
        samples: descriptionEvidence.quality.samples,
      },
      bySource,
      location: locationTelemetry,
      languages: languageTelemetry,
      languageDropped: languageFilter.dropped.length,
      relevanceAudit,
      // Data-driven browser-scrape order this run + the per-source manual-solve
      // history that produced it — so "why did Google scrape first?" is answerable.
      browserOrder,
      verification: getVerificationSnapshot(),
    };
    const funnelReconciliation = reconcileSearchFunnel(jobsTelemetry.search);
    jobsTelemetry.search.reconciliation = funnelReconciliation;
    if (funnelReconciliation && !funnelReconciliation.reconciled) {
      const warning = {
        sourceId: 'search-pipeline',
        url: null,
        code: 'job-funnel-accounting-mismatch',
        severity: 'warn',
        evidence: `Search accounting did not reconcile: expected ${funnelReconciliation.expectedKept} kept job(s), observed ${funnelReconciliation.kept} (delta ${funnelReconciliation.unexplainedDelta}).`,
        suggestion: 'Do not treat this run as complete until the FULL/JOBS report identifies the unaccounted stage.',
      };
      scrapeWarnings.push(warning);
      logger.warn(`[Jobs][${nodeId}] ${warning.evidence}`);
    }
    // Search (gather) phase done — mark the manifest so a crash during the
    // RENDERER-driven scoring/bucketing that follows resumes from scoring (the
    // gathered jobs are recovered from staging) rather than re-scraping.
    // The stream writes queued during the walk land before the run's final
    // rows; one that failed fails the run here. A Pause stops the wait.
    await untilAborted(listingStream.flush());
    await throwIfSearchAborted();
    await assertSearchCurrent();
    // Per-source terminal states were first recorded immediately after the
    // scrape. Description enrichment runs later and can introduce a renderer
    // gating warning (notably LinkedIn's throttle), so repair the manifest
    // before allowing gathered-only recovery to trust its all-done predicate.
    // Keep this aligned with isJobSourceWarningGating without importing a
    // renderer utility into the main process.
    const finalGatingSourceIds = new Set(
      scrapeWarnings
        .filter(warning => activeSourceIds.includes(warning?.sourceId)
          && (warning?.severity === 'block'
            || warning?.severity === 'paste'
            || warning?.code === 'linkedin-rate-limited'))
        .map(warning => warning.sourceId),
    );
    for (const sourceId of finalGatingSourceIds) {
      const sourceWarnings = scrapeWarnings.filter(warning => warning?.sourceId === sourceId);
      await beforeSearchStageWrite({ phase: 'before-final-source-status', sourceId, nodeId, runId: activeRunId });
      await assertSearchCurrent();
      const marked = await markSourceStatus(canvasFilePath, sourceId, 'blocked', Date.now(), {
        expectedRunId: activeRunId,
        nodeId,
        expectedOperationAuthority: authorityReceipt,
        recoveryDisposition: jobSourceRecoveryDisposition(sourceId, sourceWarnings),
      });
      await assertSearchCurrent();
      if (marked !== true) return searchSupersededResult();
    }
    // The page-level ledger is raw collection data. Before declaring the gather
    // complete, append the final score-safe universe too: Dice detail
    // enrichment, text repair, markup normalization, salary reconciliation, and
    // the evidence gate all happen after the original page flushes. Recovery is
    // last-wins per source/job, so these rows make a gathered-only restart
    // reproduce the same eligible inputs without re-opening any network path.
    // A gathered-only recovery needs another checkpoint only when old staged
    // rows acquired resolution metadata or the official dedup changed its set.
    if (!resumeGatheredOnly || officialResolutionChanged) {
      const finalScoreSafeBySource = new Map();
      for (const job of kept) {
        const sourceId = String(job?.source || '').trim();
        if (!sourceId) continue;
        const rows = finalScoreSafeBySource.get(sourceId) || [];
        rows.push(job);
        finalScoreSafeBySource.set(sourceId, rows);
      }
      for (const [sourceId, jobs] of finalScoreSafeBySource) {
        await beforeSearchStageWrite({ phase: 'before-final-stage', sourceId, nodeId, runId: activeRunId });
        await assertSearchCurrent();
        const saved = await recordSourcePage(canvasFilePath, {
          sourceId, query: '', page: 0, jobs,
          now: Date.now(), expectedRunId: activeRunId, nodeId, expectedOperationAuthority: authorityReceipt,
        });
        await assertSearchCurrent();
        if (saved !== true) return searchSupersededResult();
        // Whatever changed on these rows since their page was read, and any the
        // stream does not have yet: every listing the run ends with is sent.
        await listingStream.page({ sourceId, jobs, final: true });
      }
      // The final rows land before the manifest says gathered.
      await untilAborted(listingStream.flush());
    }
    // This is the exact collection boundary: every selected platform has
    // settled and its score-safe rows are checkpointed. Downstream scoring and
    // taxonomy work happen in the renderer after this response, so they must
    // never alter the Job Search module's "Last scraped" timestamp.
    // The final checkpoint above is asynchronous. Check again immediately
    // before advancing the manifest so a Reset cannot label an abandoned run
    // as gathered after it has cleared its token-scoped sidecars.
    await throwIfSearchAborted();
    await assertSearchCurrent();
    const gatheredStageUpdatedAt = Date.now();
    const collectionCompletedAt = collectionDisposition === 'user-finished-partial'
      ? (resumedCollectionCompletedAt ?? gatheredStageUpdatedAt)
      : resumeGatheredOnly
      ? (resumedCollectionCompletedAt ?? gatheredStageUpdatedAt)
      : gatheredStageUpdatedAt;
    // The next successful scan uses this run's original start as its
    // conservative coverage watermark. A partial recovery can reuse providers
    // that finished before midnight; anchoring on the later overall completion
    // would otherwise skip their unobserved remainder of the prior day.
    const persistedRunStartedAt = Number(priorRunStartedAt);
    const collectionStartedAt = Number.isSafeInteger(persistedRunStartedAt)
      && persistedRunStartedAt > 0
      ? persistedRunStartedAt
      : (resumeScope ? activeSearchWindow.startTimestamp : runStartedAt);
    // Platforms whose collection genuinely finished, read from THIS run's
    // manifest so a "done" that only ever reached disk still counts. A missing or
    // mismatched manifest yields no completions — the next run then keeps the run
    // window for every platform rather than trusting an unproven boundary.
    let completedSourceIds = [];
    // For a platform that did NOT finish: the queries it did finish, so the
    // next run can skip them. Only a run that walked its providers in this
    // process knows which queries were fully read.
    const sourceQueryProgress = {};
    // Every listing each card-reading platform read this run, finished or not,
    // for the lasting read list.
    const sourceReadKeysReported = {};
    // Unfinished platforms whose every result list was walked to its end, so
    // all they are missing is the descriptions of known listings.
    const sourceWalkCompleteIds = [];
    if (canvasFilePath) {
      try {
        const finalState = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
        if (finalState?.manifest?.runId === activeRunId) {
          const sourceStatuses = {};
          for (const [id, source] of Object.entries(finalState.manifest.sources || {})) {
            sourceStatuses[id] = source?.status || 'pending';
          }
          completedSourceIds = completedJobSourceIds({
            activeSourceIds,
            sourceStatuses,
            gatingSourceIds: finalGatingSourceIds,
            intentionallyUnfinishedSourceIds,
            loginBlockedSourceIds,
            countryApplicableSourceIds,
            // A walk that ended on a failed page left results unread; keep
            // the bookmark so the next run re-reads the window.
            pageErrorSourceIds: activeSourceIds.filter(id => id === 'dice' && listWalkStoppedByPageError(sourceResults?.[id])),
          });
          // A resumed run reports this too. "Finish with saved listings" after
          // Pause & save scrapes nothing, so without it the platform it stopped
          // lost the queries it had finished and the listings it had read.
          {
            const jobsBySource = Object.fromEntries(Object.entries(sourceResults || {})
              .map(([sourceId, result]) => [sourceId, result?.jobs]));
            for (const sourceId of activeSourceIds) {
              // LinkedIn's result lists carry no descriptions: its listings are
              // read one by one afterwards, and only the rows that reached that
              // step need reading, so its read and unread listings come from
              // that pool rather than from the raw result rows.
              const isLinkedIn = sourceId === 'linkedin';
              // A resume that scrapes nothing builds no tasks; its browser
              // platforms read cards all the same.
              const readsCards = isLinkedIn || sourceId === 'indeed' || tasks.some(task => task?.sourceId === sourceId)
                || (resume && BROWSER_SCRAPE_ORDER.includes(sourceId));
              const cardRows = isLinkedIn
                ? descriptionRecoveryJobs.filter(job => job?.source === 'linkedin')
                : sourceResults[sourceId]?.jobs;
              // Unread here but read on another platform this scan: not owed.
              const readElsewhere = readsCards && !isLinkedIn ? listingsReadElsewhere(sourceId, jobsBySource) : null;
              if (readElsewhere?.size > 0) logger.info(`[Jobs][${sourceId}] ${readElsewhere.size} unread listing(s) were read on another platform this scan and count as read`);
              if (readsCards) {
                const readKeys = listingReadProgress(cardRows, readElsewhere).readKeys;
                if (readKeys.length > 0) sourceReadKeysReported[sourceId] = readKeys;
              }
              if (completedSourceIds.includes(sourceId)) continue;
              const linkedIn = isLinkedIn
                ? (Array.isArray(httpResults) ? httpResults : []).find(result => result?.sourceId === 'linkedin')
                : null;
              if (isLinkedIn) {
                if (linkedInWalkComplete(queries, linkedIn?.finishedQueries, carriedQueriesBySource.linkedin)) {
                  sourceWalkCompleteIds.push(sourceId);
                }
              } else if (readsCards) {
                const ledger = finalState.manifest.sources?.[sourceId]?.queries || {};
                const walked = queries.every((_query, index) => ledger[`#${index}`]?.terminal === true
                  || carriedQueryPlans?.[sourceId]?.[index]?.terminal === true);
                if (queries.length > 0 && walked) sourceWalkCompleteIds.push(sourceId);
              }
              let finished = [];
              if (isLinkedIn) {
                finished = Array.isArray(linkedIn?.finishedQueries) ? linkedIn.finishedQueries : [];
              } else if (BROWSER_SCRAPE_ORDER.includes(sourceId)) {
                const ledger = finalState.manifest.sources?.[sourceId]?.queries || {};
                // Rows saved before a resume are not in this run's own tally.
                const savedUnread = resume
                  ? stagedUnreadQueryIndexes(sourceId, queries, recoveredStagedRows, cardRows)
                  : null;
                finished = queries.filter((_query, index) => ledger[`#${index}`]?.terminal === true
                  && !(unreadRowsByQuery[`${sourceId}#${index}`] > 0)
                  && !savedUnread?.has(index));
              }
              finished = finished.filter(query => typeof query === 'string' && query);
              // Listing-level progress for a platform read card by card: what
              // this run read (not opened again next time) and what came back
              // unread (the work still owed).
              const listingProgress = readsCards ? listingReadProgress(cardRows, readElsewhere) : null;
              if (finished.length > 0 || listingProgress?.unreadListings.length > 0) {
                sourceQueryProgress[sourceId] = {
                  finishedQueries: finished,
                  ...(listingProgress?.unreadListings.length > 0 ? { unreadListings: listingProgress.unreadListings } : {}),
                };
              }
            }
          }
        }
      } catch {
        completedSourceIds = [];
        for (const sourceId of Object.keys(sourceQueryProgress)) delete sourceQueryProgress[sourceId];
        for (const sourceId of Object.keys(sourceReadKeysReported)) delete sourceReadKeysReported[sourceId];
        sourceWalkCompleteIds.length = 0;
      }
    }
    // `setJobRunStage` owns the exact authority→manifest transaction.
    await beforeSearchStageWrite({ phase: 'before-gathered-stage', nodeId, runId: activeRunId });
    await assertSearchCurrent();
    const gatheredStageAdvanced = await setJobRunStage(canvasFilePath, 'gathered', gatheredStageUpdatedAt, {
      expectedRunId: activeRunId,
      nodeId,
      expectedOperationAuthority: authorityReceipt,
      collectionCompletedAt,
      collectionDiagnostics: {
        disposition: collectionDisposition === 'user-finished-partial'
          ? 'user-finished-partial'
          : finalGatingSourceIds.size > 0 ? 'unfinished-sources' : 'full',
        startedAt: collectionStartedAt,
        completedAt: collectionCompletedAt,
        unfinishedSourceCount: finalGatingSourceIds.size,
        // Durable per-platform completion: the saved scrape copies this, so a
        // run whose card never recorded its completion can still move each
        // finished platform's date when its rows are shown.
        completedSourceIds,
      },
    });
    await assertSearchCurrent();
    if (gatheredStageAdvanced !== true) return searchSupersededResult();
    // The user may have started a fresh run while this recovered result was
    // being finalized. Re-check the manifest token immediately before returning
    // so old staged jobs can never be painted onto its successor.
    if (hasExactResumeToken) {
      const failure = await inspectExactResumeOwnership();
      if (failure) {
        retirePipeline('recovery-superseded', failure.error);
        return { success: false, ...failure };
      }
    }
    await assertSearchCurrent();
    // Sightings, and coverage claims for complete natural-stop walks only; then the archive's own summary.
    await archiveRun.finish({ completedSourceIds, sourceResults, collectionDisposition, hasUnfinishedSources: finalGatingSourceIds.size > 0 });
    await archiveRun.settleSnapshot(1500);
    await Promise.race([coveragePlanPromise, new Promise((resolve) => { const timer = setTimeout(resolve, 1500); timer.unref?.(); })]);
    const archiveSummary = { ...archiveRun.summary(), coverage: coverageRun.summary() };
    archiveRun.close();
    runTelemetry.note({ archive: archiveSummary, coverage: archiveSummary.coverage, completedSourceIds, unfinishedSourceIds: [...finalGatingSourceIds] });
    const completedAt = Date.now();
    const pausedSourceIds = [...finalGatingSourceIds];
    jobsTelemetry.pipeline = {
      ...(jobsTelemetry.pipeline || {}),
      // A source-level gate is a settled partial gather, not a completed
      // pipeline. Keep the report honest while the renderer waits at
      // sources-ready for a Login/Solve/Skip decision.
      phase: pausedSourceIds.length > 0 ? 'sources-blocked' : 'completed',
      ts: completedAt,
      active: false,
      pendingSources: pausedSourceIds,
      durationMs: Math.max(0, completedAt - (Number(jobsTelemetry.pipeline?.startedAt) || runStartedAt)),
    };

    // `rawCount` is diagnostics-only provider volume, including rows rejected at
    // whole-feed title admission. `gatheredCount` is the sum of the source-card
    // counts before cross-source dedup/age/history filtering, so the renderer's
    // visible "N scraped" total reconciles with the platform cards.
    const descriptionRecoveryState = Object.fromEntries(
      Object.entries(sourceBlockedUrls)
        .map(([sourceId, urls]) => [sourceId, { blockedUrls: boundedRecoveryBlockedUrls(urls) }])
        .filter(([, state]) => state.blockedUrls.length > 0),
    );
    if (!await searchIsCurrent()) {
      searchSuperseded = true;
      return searchSupersededResult();
    }
    // A run that pauses for a source decision must leave a sealed parent
    // artifact, or every Solve on its source cards is refused at begin.
    const pausesForSources = collectionDisposition !== 'user-finished-partial'
      // Same predicate as finalGatingSourceIds, over every warning the
      // renderer will gate on (it does not filter by active source).
      && (pausedSourceIds.length > 0 || scrapeWarnings.some(warning => warning?.severity === 'block'
        || warning?.severity === 'paste' || warning?.code === 'linkedin-rate-limited'));
    const parentSeal = pausesForSources
      ? await sealCoordinatorPausedRunParent({
        canvasFilePath, nodeId, runId: activeRunId, careerSnapshotId, operationAuthority: authorityReceipt,
        jobs: kept, descriptionRecoveryJobs, descriptionRecoveryState, sourceGatheredCount: allJobs.length,
      })
      : null;
    listingStreamEnded = true;
    await untilAborted(listingStreamStatus(finalGatingSourceIds.size > 0 ? 'run-paused' : 'run-finished', {
      sent: listingStream.counts(),
      unfinishedSourceIds: [...finalGatingSourceIds],
    }));
    return compactSearchResult({ jobs: kept,
      descriptionRecoveryJobs,
      descriptionRecoveryState,
      // null when the run did not pause; false names why Solve cannot start.
      parentSealed: parentSeal ? parentSeal.sealed === true : null,
      parentSealReason: parentSeal?.reason || null,
      rawCount: relevanceFunnel.raw,
      gatheredCount: allJobs.length,
      sourceResults,
      // Unlike scrapeWarnings, this remains non-gating: retained rows are still
      // useful, but the result UI must not imply a country boundary Glassdoor
      // cannot enforce at its nation-tier location level.
      collectionScopeCaveats: collectionScopeCaveatsFromSourceResults(sourceResults),
      scrapeWarnings,
      runId: activeRunId,
      searchWindow: activeSearchWindow,
      collectionStartedAt,
      collectionCompletedAt,
      collectionDisposition,
      // A paused source gate is a partial collection even when it was caused
      // by a captcha/verification wall rather than the resume auth preflight.
      // The renderer may subsequently let the person score the listings now;
      // that explicit partial choice must never advance the next scan's
      // full-coverage watermark past the source that was not proven complete.
      // `finalGatingSourceIds` is assembled after every post-search recovery
      // pass (including description enrichment), making it the authoritative
      // set rather than the narrower loginBlockedSourceIds preflight subset.
      hasUnfinishedSources: finalGatingSourceIds.size > 0,
      // Shown on the Coordinator only once every source finished.
      coordinatorSavings: withWalkWindowHours(
        { ...savings.summary({ complete: finalGatingSourceIds.size === 0 && collectionDisposition !== 'user-finished-partial' }), archive: archiveSummary },
        postedSinceFor, collectionStartedAt,
      ),
      intentionallyUnfinishedSourceIds,
      sourceSearchWindows: activeSourceSearchWindows,
      completedSourceIds,
      sourceQueryProgress,
      sourceReadKeysReported,
      sourceWalkCompleteIds,
    }, {
      compact: compactResult === true,
      stashJobs: compactResult === true ? jobs => createSearchResultTransfer(event.sender?.id, jobs) : null,
      log: message => logger.info(`[Jobs][${nodeId}] ${message}`),
    });
    } catch (error) {
      // A Stop outside the gather (before the first platform, or after it)
      // still tells the reader the run paused, and a failure there (a stream
      // write that failed is now often heard only at a collection-boundary
      // flush) that it failed, as the gather catch does. Not waited for.
      if (signal?.aborted) endListingStream?.('run-paused');
      else if (!isJobOperationSupersededError(error)) endListingStream?.('run-failed');
      if (isJobOperationSupersededError(error)) return searchSupersededResult();
      pipelineFailure = error;
      throw error;
    } finally {
      // A Coordinator run that stopped before its late dedups still writes the
      // member outcomes it held back, as they stand (a drop is never lifted
      // later, so that is safe); otherwise the Board would show those listings
      // to members whose settings drop them.
      if (flushHeldMemberOutcomes) {
        await flushHeldMemberOutcomes().catch(error => logger.warn(`[Jobs][${nodeId}] held member outcomes not written: ${error?.message || error}`));
        flushHeldMemberOutcomes = null;
      }
      // Nothing of this search runs after this point. A pause revokes its
      // authority first, so it leaves through the superseded exits, which
      // stamp nothing: without this the report kept a paused run "active".
      closeStartSteps?.(signal?.reason?.message === 'Node deleted' && CHECKPOINT_PRESERVING_ABORT_CAUSES.has(signal?.reason?.cancelCause) ? 'abandoned-on-pause' : pipelineFailure ? 'failed' : null);
      const left = jobsTelemetry.pipeline;
      if (left?.active === true && ownPipelineStartedAt != null && left.startedAt === ownPipelineStartedAt) {
        // A pause saves the run as manual before it aborts this task, so the
        // abort may not have arrived yet; the saved run says which it was.
        const pausedByUser = CHECKPOINT_PRESERVING_ABORT_CAUSES.has(signal?.reason?.cancelCause)
          || (!pipelineFailure && !signal?.aborted && canvasFilePath
            && (await readRunManifest(canvasFilePath, Date.now(), { nodeId }).catch(() => null))?.manifest?.recoveryDisposition === 'manual');
        if (jobsTelemetry.pipeline === left) jobsTelemetry.pipeline = {
          ...left,
          phase: pausedByUser ? 'paused-by-user' : signal?.aborted ? 'aborted' : pipelineFailure ? 'failed' : 'superseded',
          ...(pipelineFailure && !signal?.aborted ? { error: String(pipelineFailure.message || pipelineFailure).slice(0, 240) } : {}),
          stoppedInPhase: left.phase || null,
          ts: Date.now(),
          active: false,
        };
      }
      // The run's telemetry row, once, as the call ends (a no-op with the mirror off).
      {
        const own = ownPipelineStartedAt != null && jobsTelemetry.pipeline?.startedAt === ownPipelineStartedAt;
        runTelemetry.finish({
          resume: resume === true,
          endPhase: own ? jobsTelemetry.pipeline?.phase : 'superseded',
          failed: pipelineFailure != null && !signal?.aborted,
          sourceEvents: own ? jobsTelemetry.sourceEvents : null,
        });
      }
      exactExecution?.release?.();
      recoveryLease.release();
      // Streams are kept small after every run (age, then the byte cap); a failure is never a run failure.
      if (canvasFilePath) void runJobListingStreamMaintenance(jobListingStreamRoot(), { now: Date.now() }).catch(() => {});
    }
  }, { captureListingLiveness: true });


  // Listings a Job Search card holds that did not come through a run's own
  // pages: recovered by Solve or Resume, or what a run ends with.
  handleSafe('send-search-listings', async (_event, { canvasFilePath, nodeId, runId, jobs, withdrawKeys = null, withdrawReason = null, run = null, finished = false, members = null } = {}) => {
    // The frozen member snapshots, so recovered listings carry the same per-member `members` field the run's own pages did.
    const memberSnapshots = members != null ? sanitizeCoordinatorMembers(members) : null;
    const root = canvasFilePath ? jobListingStreamRoot() : null;
    if (!root || typeof nodeId !== 'string' || !nodeId || typeof runId !== 'string' || !runId) return { success: true, sent: null };
    // Keys a Solve took back from this run (only strings; the emitter withdraws only keys this run sent).
    const withdraw = Array.isArray(withdrawKeys) ? withdrawKeys.filter(key => typeof key === 'string' && key && key.length <= 2048).slice(0, 5000) : [];
    const reason = typeof withdrawReason === 'string' ? withdrawReason.slice(0, 60) : null;
    return { success: true, ...await sendListingsToStream({ root, streamId: nodeId, runId, jobs, withdrawKeys: withdraw, withdrawReason: reason, run, finished: finished === true, members: memberSnapshots }) };
  });
}
