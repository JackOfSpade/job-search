// Shared imports for the deterministic test groups. Keep application imports here so
// individual area files declare only the bindings their tests actually exercise.
export { default as fs } from 'node:fs';
// Shared authority seams keep the registered continuation contract in the
// normal dependency audit rather than letting it bypass host boundaries.
export {
  claimJobAnalysisOperationAuthority,
  withCurrentJobAnalysisOperationAuthority,
} from '../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { claimJobAnalysisOperationAuthority as claimFixtureJobAnalysisOperationAuthority } from '../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
export {
  beginJobContinuation,
  claimJobContinuation,
  releaseJobContinuationExecution,
} from '../shared/electron/ipc/jobContinuation.js';
export { default as path } from 'node:path';
// Snapshot-authority persistence and workflow primitives are shared test
// dependencies.  Keeping these exports here makes the runner's dependency
// graph explicit rather than letting the two focused suites bypass it with
// private production-module imports.
export {
  __setAuthorityLedgerStoreFaultHookForTests,
  __setAuthorityLedgerProcessIdentityHookForTests,
  createAuthorityLedgerStore,
  openAuthorityLedgerStore,
} from '../apps/job-board/electron/ipc/applicationAuthorityLedgerStore.js';
export { runJobApiProbe } from './run-api-tests.js';
export { __discardJobAnalysisSnapshotForTests, __getJobAnalysisRetirementStateForTests, buildResolvedDescriptionWarning, buildRoleFamilyBatchResearchPrompt, getJobSourceResolveConfig, mergeRecoveredScoreRows, packCompensationAssessmentBatches, packCompensationResearchBatches, planPartialScoreRecovery, planRoleFamilyAssessmentBatches, planRoleFamilyResearchBatches, reconcileSearchFunnel, validateJobScoringSubmission, __analysisPathsForCurrentRequestForTests, __canPerformJobSourceActionForTests, __canWriteJobResolveTelemetryForTests, __consumeRecoveryBlockedUrlForTests, __createDescriptionRecoveryCheckpointForTests, __discardOwnedJobRunForTests, __formatJobAnalysisPromptForTests, __getJobsTelemetryForReportForTests, __loadDescriptionRecoveryCheckpointForTests, __loadJobAnalysisSnapshotForTests, __queryFanOutForTests, __recordJobSourceResolvePassForTests, __recordResumeAttemptForTests, __removeDescriptionRecoveryCheckpointForTests, __resetJobsTelemetryForTests, __restoreJobsTelemetryIfCurrentRunForTests, __saveDescriptionRecoverySnapshotIfCurrentForTests, applyFinalJobTitleRelevanceGate, assessDescriptionRecoverySnapshotOwnership, authenticatedIndeedScrapeStatus, buildJobAnalysisSnapshot, buildJobRunCompletionReceipt, buildJobTasks, calibratedScoreForJob, UNSCORED_FALLBACK_SCORE, canRecoverGatheredRunDirectly, careerInputFingerprint, careerProfileFingerprint, chunkScoringBatches, compensationAssessmentCacheMatchesResearch, compensationResearchFingerprint, createDescriptionRecoveryMutex, extractExecutedGoogleQueryStrings, getJobsTelemetry, glassdoorPostedBucket, indeedWarningRequiresManualVerification, inspectJobBoardRoleByIndex, isLiveDescriptionRecoveryRun, jobSourceAuthPreflightScope, JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, linkedInBrowserUnavailableWarning, linkedInSameIpRetryDecision, listDescriptionRecoveryCheckpointsSync, mergeDescriptionRecoverySourceJobs, mergeJobSourceCollectionCap, mergeResolvedDescriptionRecoveryCandidate, nativeChallengeTerminalDisposition, nextDescriptionRecoveryGuidance, normalizeJobBoardRoleByIndex, orderedBlockedManualSourceUrls, parseCompensationResearchSections, partitionResolvedDescriptionRecoveryCandidates, prepareLiveScoringResults, reconcileResolvedDescriptionRecovery, reconcileTitleRelevanceFunnel, recordJobSourceProgress, recordJobsBoardScope, recordJobsSourceScope, recordLinkedinResolveAttempt, recordResolveMergeOutcome, refreshManualSourceUrlIndex, snapshotDescriptionRecoveryJobs, summarizeScoringInputQuality, validateCompensationEvidenceBatchSubmission, validateCompensationEvidenceSubmission, validateExactResumeRun, validateJobBoardRoleTaxonomy, validateRoleFamilyExperienceBandsBatchSubmission, validateRoleFamilyExperienceBandsSubmission, selectIndeedResumePlan, filterJobsByDescriptionEvidence } from '../dev/electron/ipc/jobs.js';
import { __saveJobAnalysisSnapshotForTests as saveJobAnalysisSnapshotFixture } from '../dev/electron/ipc/jobs.js';
// Historical fixtures are deliberately marked at their shared test-only
// boundary. The production-shaped seam itself rejects a missing receipt, so
// direct authority tests cannot accidentally exercise an obsolete upgrade.
export const __saveJobAnalysisSnapshotForTests = snapshot => (
  saveJobAnalysisSnapshotFixture(snapshot, { allowLegacyFixtureUpgrade: true })
);
export { JSDOM } from 'jsdom';
export * as PDFLib from 'pdf-lib';
export { PDFDocument } from 'pdf-lib';
export { EBAY_ACTIVE_EXTRACTOR, EBAY_SOLD_EXTRACTOR, MERCARI_SOLD_EXTRACTOR, POSHMARK_SOLD_EXTRACTOR, SWAPPA_SOLD_EXTRACTOR, priceChartingQuery } from '../shared/electron/extractors/marketplace.js';
export { GLASSDOOR_EXTRACTOR, GOOGLE_JOBS_EXTRACTOR } from '../apps/job-search/electron/extractors/jobs.js';
export { getJobSearchTransientKeysForSave, JOBBOARD_TRANSIENT_KEYS, SELLHUB_TRANSIENT_KEYS, TRANSIENT_PROCESSING_HUB_STATES } from '../shared/src/utils/persistenceTransientState.js';
export { jobTitleCompanyKey, jobTitleCompanyUrlKey, jobTitleCompanyLocationKey, sourceJobKey, dedupeJobsByKey, uniqueJobsNotIn, dedupJobsAcrossSources, uniqueJobsAcrossSources } from '../shared/src/utils/jobIdentity.js';
export { createSourceProgressRunGuard, mergeSourceProgress, isTerminalSourceStatus } from '../shared/src/utils/sourceProgress.js';
export { buildPinnedTitleQueryBundle, flattenJobSearchQueries } from '../shared/src/utils/jobSearchQueries.js';
export { canAttemptJobSourceResolve, canAutomaticallyResolveJobSourceWarning, descriptionRecoveryCheckpointWriteFailureWarning, filterHandledJobSourceWarnings, isDescriptionRecoverySourceWarning, isDescriptionRecoveryWarningCode, isJobSourceResolveBusyHubState, isJobSourceWarningGating, jobSourceWarningAction, reconcileTerminalJobSourceWarningProjection, reconcileJobSourceWarnings } from '../shared/src/utils/jobSourceWarningPolicy.js';
export { createRunOwnershipGuard } from '../apps/job-search/src/utils/runOwnership.js';
export { MANUAL_AI_PRE_SEARCH_RECOVERY_VERSION, STALE_MANUAL_AI_RESUME_MS, createManualAiPreSearchRecovery, exactStagedOfferSupersedesPreSearchManualAiResume, isSavedScrapeManualAiResume, isStaleOrdinaryManualAiResume, manualAiPreSearchRecoveryForResume, staleOrdinaryManualAiResumeBlocksAdmission } from '../shared/src/utils/manualAiRecovery.js';
export { applyManualAiRetirementReceiptsToNodes, collectDeletedJobAnalysisDiscards, collectDeletedJobRunDiscards, isSafeJobAnalysisCleanupNoop } from '../shared/src/utils/canvasInteractions.js';
export { hubCardFilter, isCappedAcrossThreshold, isJobCardVisible, isLegacyUnscoredPlaceholder, isUnscoredPlaceholderCard, jobCardReviewReason, LEGACY_UNSCORED_PLACEHOLDER_REASONS, LEGACY_UNSCORED_PLACEHOLDER_SCORE, UNSCORED_SCORE_STATUS } from '../shared/src/utils/jobCardFilters.js';
export { explicitSalaryCurrency, inferSalaryCurrency, formatSalaryCurrencyLabel } from '../shared/src/utils/salaryCurrency.js';
export { buildScoredJob, UNSCORED_PLACEHOLDER_REASONS, UNSCORED_SCORE_STATUS as SCORER_UNSCORED_SCORE_STATUS } from '../shared/electron/ipc/jobBatchReconcile.js';
export { calculateDatedTenure, summarizeFitCalibration, validateAndNormalizeFitAssessment } from '../shared/electron/ipc/jobFitAssessment.js';
export { buildScoringAudit, scoringAuditRowsFromBatches } from '../shared/electron/ipc/scoringAudit.js';
export { buildJobScoringRequestParts } from '../shared/electron/ipc/jobScoringCache.js';
export { isProfileLockCollision, recordLaunchCollision, getLaunchCollisions, _resetLaunchCollisions } from '../shared/electron/ipc/browserLaunchTelemetry.js';
export { detectAntiBotSignal, matchesNoResultsSentinel, detectApiAntiBotSignal, safeApiFetch } from '../shared/electron/ipc/antiBotDetector.js';
export { cancellationError, nodeCancellationError } from '../shared/electron/ipc/ipcUtils.js';
export { getStats, getStatsSignature } from '../shared/src/utils/dashboardStats.js';
export { resolveNodePresence } from '../shared/src/utils/nodePresence.js';
export { ALL_COMP_SOURCE_IDS, CANVAS_ZOOM_LIMITS, getNodeDims, getNodesBounds, SELL_PLATFORMS, SELL_PLATFORM_BY_ID } from '../shared/src/utils/constants.js';
export { mergeSourceIntoComps, retryWarningRequiringAction, updateResolvedSourceWarning } from '../shared/src/utils/compsMerge.js';
export { mergeResolvedSourceItems } from '../apps/job-search/src/utils/jobSourceResolveMerge.js';
export { collectMarketplaceListings, marketplaceListingsSignature } from '../shared/src/utils/marketplaceStatusScan.js';
export { bestMarketplaceStatusColumnCount, MARKETPLACE_STATUS_GRID, marketplaceStatusNodeWidth } from '../shared/src/utils/marketplaceStatusLayout.js';
export { normalizeMarketplaceWatchUrls } from '../shared/src/utils/marketplaceWatchUrls.js';
export { deepUpdateNode, deepAddElements, getCanvasData } from '../shared/src/utils/navigationUtils.js';
export { buildCustomizationDialogData, filterNodeCustomizationUpdates, nodeSupportsCustomization } from '../shared/src/utils/nodeCustomization.js';
export { buildJobTreeNodes, clearRestoredJobTreeLayout, computeLayoutPositions, computeJobTreeView, countMatchingDescendantCards, COL_X, canonicalSalaryRangeLabel, normalizeBandsWithRepairs, normalizeRangesWithRepairs, parseSalaryToNumeric, salaryRangeAnomaly, salaryRangeMetadata, sanitizeJobTaxonomy, shouldReflowMeasuredJobCard } from '../shared/src/nodes/jobsearch/buildJobTree.js';
export { unionScoredJobs, moduleFingerprint, combineSignature, staleReason, isLegacyCombineSignature, deriveBoardCardStats } from '../shared/src/nodes/jobboard/mergeJobs.js';
export { planJobCardDeletionCleanup } from '../shared/src/utils/jobCardDeletionCleanup.js';
export { buildGeoTermSet, extractIndeedJobsFromHtml, extractSalaryFromText, filterWholeFeedJobsByTitleRelevance, jobRelevanceMatch, jobRelevanceEvidence, jobRelevanceRejection, reverbListingsToComps, parsePriceChartingHtml, filterPriceChartingByRelevance, dicePostedBucket, fetchDiceListings, extractJobPostingDescription, extractJobPostingBaseSalary, formatDiceBaseSalary, extractDiceSalaryBadge, formatUSAJobsSalary, formatRemoteOkSalary, fetchLinkedInJobs, fetchRemoteOKJobs, linkedInApiRequestPacing, linkedInDescriptionPacing, linkedInPacingWaitMs, linkedInPageStopReason, remoteOkTagsFromQueries, runApiTransportRetry, shouldRetryApiTransportFailure, wwrCategoriesFromQueries, parseAptDecoComps, extractAlgoliaHits, linkedInBrowserUnavailableResult, isRemoteOkSponsoredPlacement, isPlaceholderIndeedJobKey } from '../apps/job-search/electron/extractors/apiExtractors.js';
export { isPriceChartingApplicable, isAptDecoApplicable } from '../shared/src/utils/compSourceScope.js';
export { assertCandidateDashPunctuation, buildResumeDocument, buildCoverLetterDocument, embedApplicationSyncConfig, extractVariantAttrs, getDesignSystemDir, isDualMode, decodeTextEscapes, normaliseResumeDownloadBundle, sanitizeDocumentMainHtml, webFontFacesReadyExpression } from '../apps/job-board/electron/ipc/resumeHtml.js';
export { enDashIsRange } from '../apps/job-board/electron/ipc/dashRanges.js';
export { applyDualPdf, atsSafePdfFontExpression, pageTextMeasurementExpression, renderedPageLayoutIssues } from '../apps/job-board/electron/ipc/resumeRender.js';
export { __applicationSyncStatePathForTests, __captureApplicationSyncWorkspaceIdentityForTests, __loadApplicationSyncWorkspacesForTests, __normaliseApplicationSyncWorkspaceForTests, __readApplicationSyncWorkspaceHtmlForTests, __reconcileApplicationSyncWorkspaceForTests, __resetApplicationSyncWorkspacesForTests, __syncApplicationSyncWorkspaceForTests, __verifyApplicationSyncWorkspaceIdentityForTests, __withApplicationSyncWorkspaceLockForTests, __withSyncedGenerationAuditSavedArtifactsForTests, applicationSyncConfig, getApplicationSyncTelemetry, inspectApplicationSyncRevision, mergeSelectedApplicationPanel, recordApplicationSyncTelemetry, registerApplicationSyncWorkspace } from '../apps/job-board/electron/ipc/applicationSync.js';
export { formatOriginalJobListingMarkdown, sanitizeApplicationBundlePart } from '../apps/job-board/electron/ipc/applicationBundle.js';
export { APPLICATION_PDF_PAGINATION_GEOMETRY_REVISION, GENERATION_AUDIT_VERSION, RESUME_ROLE_BULLET_CEILING, applicationVariantAttrsForJob, assertRetainedResumeRoleBullets, checkResumeBulletFocus, checkResumeBulletLength, checkResumeBulletOpeningVariety, checkResumeRoleBulletBudget, careerDataRoleLocation, evaluateResumeProseChecks, extractResumeEvidence, formatTypeAreaUtilization, inspectApplicationExport, inspectGeneratedApplicationPdf, isPendingApplicationWorkspaceSaveInFlight, normalizeApplicationAdditionalNotes, readRegisteredApplicationArtifact, registerJobApplicationHandlers, registerPendingApplicationWorkspace, resumeProjectProvenanceFailures, resumeRoleBlockSample, resumeRoleLocationFailures, retainedResumeRolesWithoutBullets, getApplicationTelemetry, recordApplicationTelemetry, resolvePendingApplicationWorkspaceForOwner, targetPageCountForJob, resumeTypeAreaUtilization, withUnregisteredApplicationWorkspacePruneClaim } from '../apps/job-board/electron/ipc/jobApplication.js';
export { projectContactChannels, projectTrustedIdentity, renderStructuredApplicationResume, ROLE_BULLET_EVIDENCE_EXCLUSIVITY_RULE, STRUCTURED_RESUME_SCHEMA_VERSION, validateStructuredApplicationResume } from '../shared/electron/ipc/structuredResume.js';
export { LOCAL_AI_APPLICATION_VERSION, assertSourceQuoteLinksFinalText, pasteAttributionScopeErrors, sanitizeQualityReview, buildLocalGenerationAuditArtifact, getLocalApplicationHandoff, discardLocalApplicationJob, discoverLocalApplicationJobs, localApplicationStatus, importLocalApplicationJob, registerLocalAiApplicationHandlers, resolveLocalOutputBundleRoot, submitLocalApplicationHandoff, validateLocalApplicationResult, withLocalAiJobPruneClaim, __writeVerifyRenderPhaseForTests, __holdWriteVerifyRenderForTests, __readWriteVerifyRenderHoldForTests, __setLocalAiRenderPdfForTests, __pasteFailedCheckErrorsForTests, __pasteUnitGroundingErrorsForTests, __validateAuthorityResumeArtifactsForTests, __setApplicationV2PagePngForTests } from '../apps/job-board/electron/ipc/localAiApplication.js';
import { __queueLegacyLocalApplicationFixtureForTests } from '../apps/job-board/electron/ipc/localAiApplication.js';

// Legacy recovery tests construct pre-snapshot folders intentionally. Keep
// that fixture-only path out of IPC while production callers exercise the
// strict current-snapshot queue export directly.
export const queueLocalApplicationJob = __queueLegacyLocalApplicationFixtureForTests;
export { LOCAL_AI_FALLBACK_IDLE_STATUSES, LOCAL_AI_CARD_POLL_IDLE_STATUSES, LOCAL_AI_JOB_INTEGRITY_ERROR_CODE, brokenLocalAiJobDriveState, jobIntegrityFailureMessage, registerMountedJobCard, unregisterMountedJobCard, isJobCardMounted, selectFallbackLocalAiJobs, selectOrphanedLocalAiJobs, failedOrphanRetireDecision, LOCAL_AI_FAILED_ORPHAN_RETIRE_MS } from '../shared/src/utils/localAiFallback.js';
export { canRegenerateLocalApplication, canSaveImportedLocalApplication, queuedLocalApplicationSettlement, replacedLocalApplicationForCleanup } from '../shared/src/utils/localAiApplicationLifecycle.js';
export { collectNodesDeep } from '../shared/src/utils/navigationUtils.js';
export { backgroundJobResumeRequest, collectNestedStartupRecoveryGraph, createWorkspaceStartupRecoveryCoordinator, isNestedStartupRecoveryCandidate, terminalMarketplaceReplayDisposition } from '../shared/src/utils/workspaceStartupRecovery.js';
export { replaceApplicationBundleAtomically } from '../apps/job-board/electron/ipc/applicationFileTransaction.js';
export { LEDGER_CAP, MINING_TARGET, splitCareerDataByFile, normalizeQuoteText, computeLedger, applyRefuteVerdicts, ledgerById, derivationTooltip } from '../apps/job-board/src/utils/achievementLedger.js';
export { createEmptySkillOpportunityHistogram, normalizeOpportunityName, assertValidSkillOpportunityHistogram, migrateSkillOpportunityHistogram, mergeSkillOpportunityAnalysis, replaceSkillOpportunityAnalysis } from '../shared/src/utils/skillOpportunityHistogram.js';
export { skillOpportunityHistogramFilePath, loadSkillOpportunityHistogram, recordSkillOpportunityAnalysis, __resetSkillOpportunityHistogramCacheForTests } from '../shared/electron/ipc/skillOpportunityStore.js';
export { fingerprint, persistenceContentFingerprint, migrateGroupNodes, migrateLegacyJobHubResults, migrateMarketplaceCardCreatedAt, migrateJobHubPageCeiling, migrateStaleJobHubInputLock, migrateInterruptedJobHubResults, migrateRetiredBatchScoringState, migrateMergedTargetRoleIntoBrief, migrateJobHubTitleSourceSingleMode, migrateUnscoredPlaceholderStatus, runNodeMigrations, CURRENT_SCHEMA_VERSION, sanitizeEdgesForSave, sanitizeNodesForSave } from '../shared/src/utils/serializationUtils.js';
export { calculatePriceDropSuggestion, createdAtMsFromCardId, isPriceDropReminderDue, MS_PER_WEEK, normalizePriceDropMustSellDate, normalizePriceDropReminderWeeks, normalizePriceDropStartingPrice, normalizePriceDropStartingTier, normalizePriceDropTargetPrice, oldestPriceDropCardCreatedAtIso, priceDropDeadlineReminderDelayMs, priceDropStartingPrice, priceDropReminderDelayMs, priceDropReminderCountThroughMustSell, priceDropMustSellDateMs, priceDropMustSellDayEndMs, resolvePriceDropStartingTier } from '../shared/src/utils/priceDropReminder.js';
export { matchesQuery, nextSearchMatchIndex } from '../shared/src/utils/searchMatch.js';
export { cancelTimeout, replaceTimeout } from '../shared/src/utils/latestTimeout.js';
export { hasActiveExternalRunState, mergeNonRestorableEdgesFromLive, mergeNonRestorableNodeDataFromLive } from '../shared/src/utils/undoNonRestorableState.js';
export { collectOrphanTextDocumentPaths, collectRemainingTextDocumentPaths, collectSurvivingRepresentedPaths, collectTrashEligiblePaths } from '../shared/src/utils/osDeletionPaths.js';
export { cloneNode, reassignCanvasDataIDs } from '../shared/src/utils/nodeFactory.js';
export {
  createTextDocumentSessionRegistry,
  textDocumentFromTextarea,
  textDocumentNewlineStyle,
  textDocumentToTextarea,
} from '../shared/src/utils/textDocumentSessions.js';
export { BACKGROUND_E2E_DISABLED_CODE, BACKGROUND_E2E_SHUTDOWN_TIMEOUT_MS, backgroundE2EDisabledError, isBackgroundE2E, runBackgroundE2EShutdownCleanup } from '../shared/electron/utils/backgroundE2e.js';
export { redactNodeForIssueReport } from '../shared/src/utils/issueReportRedaction.js';
export { buildHubHoverState, filePayloadFromDraggedNodes } from '../shared/src/utils/hubNodeDrop.js';
export { resolveHubDropCue } from '../shared/src/utils/hubDropCue.js';
export { distToSegment, pixelEraseStroke, segmentCircleIntersections, strokePoints } from '../shared/src/utils/geometry.js';
export { edgeZoneForRadius, fitViewDuration, gridSpacing, panDuration, radialRadius, spiralStep, viewportForZoomAtScreenPoint } from '../shared/src/utils/layoutGeometry.js';
export { computeTidiedNodes, findNonOverlappingPlacement } from '../shared/src/utils/layoutUtils.js';
export { FILE_CATEGORIES, getFileCategoryInfo, toLocalFileUrl } from '../shared/src/utils/fileDisplayUtils.js';
export { isProductImageExtension } from '../shared/src/utils/fileExtensions.js';
export { parsePostedDate, filterJobsByAge, filterJobsByPostedSince, POSTED_DATE_PATTERN } from '../shared/electron/ipc/jobDateFilter.js';
export {
  JOB_SEARCH_DEFAULT_INITIAL_LOOKBACK_DAYS,
  JOB_SEARCH_MIN_INITIAL_LOOKBACK_DAYS,
  JOB_SEARCH_MAX_INITIAL_LOOKBACK_DAYS,
  JOB_SEARCH_MAX_AUTOMATIC_HISTORY_LOOKBACK_DAYS,
  JOB_SEARCH_MAX_PROVIDER_LOOKBACK_DAYS,
  resolveJobSearchDateWindow,
  legacyJobRunStartedAt,
  jobSearchCompletionAnchor,
  jobSearchHistoricalAnchor,
  jobSearchNextAnchor,
  normalizeJobSearchInitialLookbackDays,
} from '../shared/src/utils/jobSearchDateWindow.js';
export {
  compensationCohortAssessmentFits,
  compensationCohortAssessmentMaxTokens,
  roleFamilyAssessmentMaxTokens,
  jobPreferenceResearchAssessmentMaxTokens,
  jobPreferenceResearchMaxTokens,
  jobScoringBatchFits,
  jobScoringBatchSize,
  jobScoringEstimatedTokens,
  jobScoringMaxTokens,
  listingEvaluationBatchSize,
  listingEvaluationMaxTokens,
  marketplaceHubScanBatchEstimatedTokens,
  marketplaceHubScanBatchFits,
  marketplaceHubScanMaxPagesForPlatform,
  priceSynthesisBatchEstimatedTokens,
  priceSynthesisBatchFits,
  priceSynthesisBatchMaxComps,
  priceSynthesisBatchMaxTokens,
  RESEARCH_MIN_FIT_SCORE,
} from '../shared/electron/ipc/resultCaps.js';
export { JOB_COLLECTION_LIMITS_DEFAULT, JOB_COLLECTION_LIMITS_MAX, JOB_COLLECTION_AUTO_LIMITS, JOB_COLLECTION_PAGE_CEILING, normalizeJobCollectionLimits, isUnlimitedPages, isAutoJobCollection, resolveJobsPerPlatform, resolvePageCeiling, resolveBrowserPageBudgets, describeJobCollectionLimits } from '../shared/src/utils/jobCollectionLimits.js';
export { normalizeEnabledJobSourceIds, getEnabledJobSourceIds, getJobPlatformSelectionStatus, getRunnableJobSourceIds } from '../shared/src/utils/jobPlatformSelection.js';
export { getJobCollectionSafetyForMode, getJobPlatformSafety, getUnsafeJobPlatformIds } from '../shared/src/utils/jobPlatformSafety.js';
export { makeJobPageStop, STOP_STREAK, MIN_DATED_EVIDENCE } from '../apps/job-search/electron/ipc/jobPageStop.js';
export { parseAiJson } from '../shared/electron/ipc/jsonRepair.js';
export { assertResponseMatchesSchema, assertResponseSchemaVocabularySupported, auditResponseSchemaVocabulary, canonicalizeResponseSchemaEnums, describeSchemaErrors, validateResponseSchema } from '../shared/electron/ipc/schemaValidation.js';
export { selectCorrectionDetails, validationFailure, validationFailureCollector, VALIDATION_DETAIL_LIMIT, VALIDATION_RULE_ID_RE, VALIDATION_SUMMARY_RULE_ID } from '../shared/electron/ipc/validationFailure.js';
export { applyProfileEditsWithRules, checkFindingAgainstLedgerWithForwardedDetails } from '../shared/electron/ipc/careerProfileEdits.js';
export { __careerPageValidationDiagnosticForTests } from '../shared/electron/ipc/careerSnapshot.js';
export { JOB_GAP_REVIEW_SCHEMA, validateGapReviewSubmission } from '../shared/electron/ipc/jobGapReview.js';
export * as w4Jobs from '../dev/electron/ipc/jobs.js';
export * as w4Preferences from '../shared/electron/ipc/jobPreferences.js';
export * as w4Taxonomy from '../shared/electron/ipc/jobTaxonomy.js';
export * as w4Location from '../apps/job-board/electron/ipc/jobLocationLookup.js';
export * as w4Consolidation from '../apps/job-board/electron/ipc/jobLocationConsolidation.js';
export * as w4Marketplace from '../shared/electron/ipc/marketplace.js';
export * as w4Hub from '../shared/electron/ipc/listingStatusCheck.js';
export { withSharedProfileLock, getSharedProfileLockSnapshot } from '../shared/electron/ipc/sharedProfileLock.js';
export { withStatusCheckLock, getStatusCheckQueueDepth } from '../shared/electron/ipc/statusCheckLock.js';
export { withMarketplaceBrowserLock, getMarketplaceBrowserQueueDepth } from '../shared/electron/ipc/marketplaceBrowserLock.js';
export { createAggregatingProgress } from '../shared/electron/ipc/compProgressAggregator.js';
export { buildFinalListingTitle, buildRefreshResearchItems, buildResearchItems, computeBundleTotal, recoverRefreshExtraItems, selectBundleHeadline, selectListingPriceTiers, buildItemQuery, bundleSynergyForPrices, deriveBundlePricingResult, normalizeBundlePricingResult } from '../shared/src/utils/bundlePricing.js';
export { clearMissingPreviewRelinkCache, clearMissingPreviewRelinkDiagnostics, clearMissingPreviewSearchRoots, findExactFilenameBelow, getMissingPreviewRelinkDiagnostics, rememberMissingPreviewSearchRoot, resolveMissingPreviewPath } from '../shared/electron/ipc/missingPreviewRelink.js';
export { __recoveryRebindJournalForTests, assertDeleteTargetNotRepresented, cleanupStaleOwnedTempFiles, createFileWatchRegistry, readValidatedTextFile, inspectAllowedOpenFilePath, registerFilesystemHandlers, resolvePortableFilePaths, resolvePortableImagePath, isAllowedOpenFileExt, syncTextParentDirectory, validateMutablePath, writeValidatedTextFile } from '../shared/electron/ipc/filesystem.js';
export { __compactErrorStackForTests, __runWithIpcRequestContextForTests, abortNodeTasks, abortNodeTasksAndWait, handleSafe, snapshotActiveNodeTasks } from '../shared/electron/ipc/ipcUtils.js';
export { isTrustedCanvasNavigation } from '../shared/electron/canvasNavigation.js';
export { decodeLocalFileRequestPath } from '../shared/electron/localFileProtocol.js';
export { getBrowserPoolQueueState, pauseBrowserPool, queueScrape, readPageContentBounded } from '../shared/electron/ipc/browserPool.js';
export { buildTrustedNativeLoginVerdict, getSoftLoginWallMatch, getStatusCacheSync, isConfirmedDisconnectedVerdict, clearAllSessionStatusCache, selectRestorableStatuses, isTrustedNativeLoginResult, writeStatusCache } from '../shared/electron/ipc/accounts.js';
export { withBrowserSigninOffArgs, BROWSER_SIGNIN_OFF_ARGS, closeOwnedBrowserProcess, getIndeedSessionResetOrigins, getJobLoginConfig, getJobLoginPlatforms, getSellMonitorConfig, isIndeedCookieDomain, reserveSharedProfile, toPuppeteerExtraAbortSignal } from '../shared/electron/ipc/stealthBrowser.js';
export { default as os } from 'node:os';
// Legacy staging fixtures intentionally predate immutable career authority.
// Keep their compatibility path explicit and test-only; production code never
// imports this adapter and cannot pass the private option through IPC.
import {
  startRun as startRunRaw,
  recordSourcePage as recordSourcePageRaw,
  markSourceStatus as markSourceStatusRaw,
  setStage as setStageRaw,
  markProviderGathered as markProviderGatheredRaw,
  readStagedJobs, readRunState, clearRunWithResult,
  completeRunWithReceipt as completeRunWithReceiptRaw,
  computeResumeStartPagesByQuery, jobRunPathScopeForCanvas,
  lastRunReceiptPathForCanvas, readLastRunReceipt, normalizeJobRunProfileFingerprint,
  sanitizeJobPreferencePlan, sanitizeJobPreferences, sanitizeLastRunReceipt,
  writeLastRunReceipt, pauseRunForManualResume,
  activateRunForResume as activateRunForResumeRaw,
  isJobRunAutomaticRecoveryEligible, RESUMABLE_MAX_AGE_MS,
} from '../shared/electron/ipc/jobRunStaging.js';

const legacyStagingFixtureOption = value => ({ ...(value || {}), __testOnlyAllowUnpinned: true });
async function admittedStagingFixtureOption(canvasFilePath, value = {}) {
  // Historical unit fixtures predate career pins.  Upgrade their in-memory
  // setup through the real durable claim, rather than letting production
  // staging accept an unpinned manifest.  This module is test-only and no IPC
  // path can set the private option below.
  if (value.operationAuthority && value.careerSnapshotId) return value;
  const nodeId = typeof value.nodeId === 'string' && value.nodeId.trim() ? value.nodeId.trim() : null;
  const runId = typeof value.runId === 'string' && value.runId.trim() ? value.runId.trim() : null;
  if (!canvasFilePath || !nodeId || !runId) return legacyStagingFixtureOption(value);
  const careerSnapshotId = typeof value.careerSnapshotId === 'string' && /^[a-f0-9]{64}$/.test(value.careerSnapshotId)
    ? value.careerSnapshotId
    : 'a'.repeat(64);
  const claimed = await claimFixtureJobAnalysisOperationAuthority({
    canvasFilePath,
    hubId: nodeId,
    operationId: `test-staging-${runId}`,
    semanticBase: {
      kind: 'test-staging', careerSnapshotId, runId,
      analysisRevisionId: null, fingerprint: null, continuationId: null, sourceArtifactFingerprint: null,
    },
  });
  return claimed.admitted
    ? { ...value, careerSnapshotId, operationAuthority: claimed.receipt }
    : legacyStagingFixtureOption(value);
}
async function stagedFixtureOption(canvasFilePath, options = {}) {
  if (options.expectedOperationAuthority) return options;
  const state = await readRunState(canvasFilePath, Date.now(), { nodeId: options.nodeId ?? null });
  const authority = state?.manifest?.inputs?.operationAuthority;
  // Pinned test fixtures take the same exact receipt route as production.
  if (authority) return { ...options, expectedOperationAuthority: authority };
  return legacyStagingFixtureOption(options);
}
export const startRun = async (canvasFilePath, options) => startRunRaw(
  canvasFilePath,
  await admittedStagingFixtureOption(canvasFilePath, options),
);
export const recordSourcePage = async (canvasFilePath, options) => recordSourcePageRaw(canvasFilePath, await stagedFixtureOption(canvasFilePath, options));
export const markSourceStatus = async (canvasFilePath, sourceId, status, now, options) => markSourceStatusRaw(canvasFilePath, sourceId, status, now, await stagedFixtureOption(canvasFilePath, options));
export const setStage = async (canvasFilePath, stage, now, options) => setStageRaw(canvasFilePath, stage, now, await stagedFixtureOption(canvasFilePath, options));
export const markProviderGathered = async (canvasFilePath, now, options) => markProviderGatheredRaw(canvasFilePath, now, await stagedFixtureOption(canvasFilePath, options));
export const activateRunForResume = async (canvasFilePath, options) => activateRunForResumeRaw(canvasFilePath, await stagedFixtureOption(canvasFilePath, options));
export const completeRunWithReceipt = async (canvasFilePath, receipt, options = {}) => {
  // Terminal cleanup is a state-changing transition too. Modern fixtures use
  // the same exact immutable pin as production; only genuinely legacy,
  // unpinned fixtures take the private compatibility branch.
  const nodeId = options.expectedNodeId || receipt?.nodeId || null;
  const state = await readRunState(canvasFilePath, Date.now(), { nodeId });
  const manifestPin = state?.manifest?.inputs?.careerSnapshotId;
  if (manifestPin) {
    return completeRunWithReceiptRaw(canvasFilePath, receipt, {
      ...options,
      expectedCareerSnapshotId: manifestPin,
    });
  }
  const priorReceipt = await readLastRunReceipt(canvasFilePath, { nodeId });
  const receiptPin = priorReceipt?.careerSnapshotId;
  return completeRunWithReceiptRaw(canvasFilePath, receipt, receiptPin
    ? { ...options, expectedCareerSnapshotId: receiptPin }
    : legacyStagingFixtureOption(options));
};
export { readStagedJobs, readRunState, clearRunWithResult, computeResumeStartPagesByQuery, jobRunPathScopeForCanvas, lastRunReceiptPathForCanvas, readLastRunReceipt, normalizeJobRunProfileFingerprint, sanitizeJobPreferencePlan, sanitizeJobPreferences, sanitizeLastRunReceipt, writeLastRunReceipt, pauseRunForManualResume, isJobRunAutomaticRecoveryEligible, RESUMABLE_MAX_AGE_MS };
export { blankJobPreferencePlan, evaluateJobPreferences, hasJobPreferences, interpretJobPreferences, isValidJobPreferencePlanSubmission, listingIdsForRootBatch, normalizeJobPreferencePlan, resolveSearchRoles, screenJobRolesByTitle, validateJobPreferenceListingSubmission, validateJobPreferencePlanSubmission, validateJobRoleAuditSubmission } from '../shared/electron/ipc/jobPreferences.js';
export { dedupAgainstHistory, dedupKeysFor, appendJobsHistory, loadJobsHistory } from '../shared/electron/ipc/jobsHistory.js';
export { clipReportText, modelTag, overPricedSoldFlag, redactReportEventHistoryLine, redactReportUrlsInText, renderSessionTraceBlocks, visitCanvasNodes } from '../shared/electron/ipc/bugReport/helpers.js';
export { looksLikeMoney, classifyUnparseableSalary, mojibakeExcerpt } from '../shared/electron/ipc/bugReport/jobQualityChecks.js';
export { buildMarketplacePipelineSnapshot } from '../shared/electron/ipc/bugReport/marketplaceSnapshot.js';
export { buildJobCompletionAssessment, buildJobRecoverySnapshot, buildJobsPipelineSnapshot, buildNonApiAiHandoffLifecycleMarkdown, collapseConsecutiveIdentical, formatChallengeTextEvidence, formatSourceEvent, formatGlassdoorCacheProvenance, formatPipelineState, postPipelineRecoveryAttemptCount } from '../shared/electron/ipc/bugReport/jobsSnapshot.js';
export { getJobAnalysisPaths } from '../shared/electron/ipc/jobAnalysisPaths.js';
export { buildNativeChallengeHistoryEvidence, generateMarkdown, registerBugReportHandlers } from '../shared/electron/ipc/bugReport.js';
export { formatJsonLdSalary, extractZipRecruiterDomSalaryText, glassdoorRequestedCountry, glassdoorUrlHasLocationId, glassdoorLocationProof, glassdoorDateFilterReapplyUrl, isGlassdoorCanonicalResultsUrl, parseClaimedResultTotal, zipRecruiterSearchPageNumber, shouldTryZipRecruiterDirectContinuation, REVEAL_STABLE_PASSES, validateGlassdoorLocationPick, glassdoorCachedLocationUsable, upgradeGlassdoorCountryRootCache, glassdoorLookupAttemptIsTransient, classifyGlassdoorLookupFailure, summarizeGlassdoorLookupAttempts, describeGlassdoorLocationFailure, reconcileZipRecruiterDomSalary, mergeExpandedJobDetail, extractGlassdoorPanelResponseDetail, mergeGlassdoorPanelDetail, glassdoorPanelResponseIdentity, normalizeDetailNavigationUrl, pinGlassdoorDetailUrlToListHost, ADVANCE_CONTROL_LABEL_PATTERNS, isDetachedDetailFrameError, hasManualVerificationText, hasManualHardBlockText, classifyManualChallengeSignals, CHALLENGE_INTERSTITIAL_MAX_CHARS, challengeHeartbeatIntervalMs, resolveManualChallengeTransition, resolveManualDetailChallengeDisposition, shouldNavigateForDescription, descriptionNavigationDecision, isZipRecruiterClosedDetailRedirect, isUnavailableDetailPage, zipRecruiterRetryAfterMs, isAppcastTemporaryRestriction, zipRecruiterAppcastRestrictionBackoffMs, isZipRecruiterDetailErrorShell, zipRecruiterDetailErrorShellBackoffMs, resolveManualSourceStopReason, browserClosedWarning, manualPageCapForTasks, didDetailBlockReprobeRecover, composeDetailBlockReprobeResult, recordIssuedManualQuery, recordManualScraperTelemetry, recordChallengeDetectedTelemetry, getManualScraperTelemetry, resetManualScraperTelemetry, recordActivityBeat, setActivitySink, scrapeManualSources, isIgnorableManualBrowserTelemetry, mergeDescriptionDetailMissWarning, extractGoogleApplyCandidatesFromDocument, buildDescriptionCardTargets, buildPhysicalCardWalkPlan, descriptionExpansionStrategy, descriptionPanelPacing, descriptionPanelRetryAllowed, selectGoogleApplyUrl, inspectDescriptionCardTargetAvailability, readDescriptionCardDomKey, readDescriptionPanelText, assessDetailSelection, assessDescriptionPanelUpdate, isGlassdoorPanelRateLimitResponse, isGoogleDescriptionPanelRateLimitResponse, readActiveGoogleDetailTitle, inspectGlassdoorOpportunityModal } from '../apps/job-search/electron/ipc/browser/manualScraper.js';
export { buildOverlayScript } from '../shared/electron/ipc/browser/scraperOverlay.js';
export { acceptIndeedScoreSafeDescription, classifyIndeedSessionPreflight, describeIndeedQueryOutcomes, indeedHostForLocation, indeedQueryPageEnd, isIndeedScoreSafeDescription, needsIndeedDescriptionRetry, recordIndeedEnrichmentAttempt, resolveIndeedPageBudgets, shouldHandoffIndeedChallengeToNative } from '../apps/job-search/electron/extractors/indeedBrowser.js';
export { classifyCompScrapeFailure, computeMissingLogins, getMarketplaceTelemetry, normalizePricingNotes } from '../shared/electron/ipc/marketplace.js';
export { deriveHubScanStatus, resolveAttentionSourceUrls, prepareHubPages, annotateReadState, summarizeReadState, stripHtmlForAnalysis, stripReadStateTokens, READ_STATE_READ_TOKEN, READ_STATE_UNREAD_TOKEN } from '../shared/electron/ipc/listingStatusCheck.js';
export { nativeLoginAppleScriptTarget, canAuthCookieBypassLoginUrl, classifyNativeIndeedChallengeTab, classifyVisibleWindowNavigation, createNonOverlappingRunner, getLoginAutoCloseWaitReason, isAuthChallengeUrl, isBrowserProcessExited, isNativeIndeedChallengeCleared, isNativeIndeedChallengeHardBlock, isNativeIndeedChallengePending, nativeIndeedChallengeIsStalled, isPostLoginInterstitialUrl, isStrictIndeedHttpsUrl, nativeIndeedChallengeExitDisposition, nativeIndeedChallengeTabIdentity, selectNativeIndeedChallengeTab, shouldAutoCloseCaptchaResolveWithoutExtractor, validateVisibleWindowUrl, visibleWindowLaunchOptions, waitForBrowserProcessExit, PLATFORM_AUTH_COOKIES, PLATFORM_COOKIE_DOMAINS, PLATFORM_AUTH_GATED_URLS, PLATFORM_LOGIN_URLS, PUPPETEER_OSCRYPT_PARITY_ARGS, CAPTCHA_RESOLVE_CHALLENGE_SELECTORS, cookieListHasAuth, isNativeLoginSuccess, isLoggedOutTitleForPlatform, isInlineLoginPlatform, NATIVE_LOGIN_PLATFORMS, unwrapInlineExtractorItems, areCaptchaResolveHostsEquivalent, captchaResolveHostMismatchDiagnostic, buildAuthAttemptRecord, isLoginUrlPath, profileCookieStorePaths, hasProfileCookieCommitAdvanced, waitForNativeProfileCookieCommit } from '../shared/electron/ipc/browser/authWindows.js';
export { APPLICATION_COVER_LETTER_SCHEMA, APPLICATION_DIRECT_COVER_LETTER_SCHEMA, JOB_TAXONOMY_CLASSIFY_SCHEMA, JOB_TAXONOMY_PLAN_SCHEMA, JOB_SCORING_SCHEMA, LETTER_GROUNDING_AUDIT_SCHEMA, LETTER_NEEDS_SCHEMA, LETTER_PLAN_SCHEMA, PRICE_SYNTHESIS_SCHEMA } from '../shared/electron/ipc/aiSchemas.js';
export { JOB_TAXONOMY_CHUNK_SIZE, buildJobTaxonomyPlanSummary, inspectJobTaxonomyRoleIndexes, normalizeJobTaxonomyPlan, validateJobTaxonomyPlan, runBoundedJobTaxonomy } from '../shared/electron/ipc/jobTaxonomy.js';
export { deriveLocationParam, summarizeLocationAdherence, filterProvablyOutsideCountryScope, pickGlassdoorLocation, describeLocationTreatment, LOCATION_TREATMENT } from '../shared/src/utils/jobLocation.js';
export { detectLanguage, englishShare, filterNonEnglishJobs, summarizeJobLanguages } from '../shared/src/utils/jobLanguage.js';
export { reconcileGlassdoorSalaryFromDescription } from '../apps/job-search/src/utils/jobSalaryReconciliation.js';
export { repairMojibake, hasMojibake, repairJobsMojibake, normalizeJobMarkup, normalizeJobsMarkup, decodeHtmlEntities, stripHtmlToText } from '../shared/src/utils/textEncoding.js';
export { foldVerificationSample, orderByVerification, verificationScore } from '../shared/src/utils/scrapeOrder.js';
export { JOBHUB_CAREER_IDENTITY_FIELDS, buildJobHubCareerClearPatch, canHubAcceptInitialDrop, canSellHubAcceptDisplayPhotoDrop, canSellHubReplaceFailedInitialPhotos, getHubDropRejectLabel, getHubFileDropMode, hubHasAcceptedInitialDrop } from '../shared/src/utils/hubDropEligibility.js';
export { applyBugReportCode, previewBugReportCode } from '../shared/src/utils/bugReportCodes.js';
export { buildFilterSummaryMarkdown, codeIncludesFull } from '../shared/electron/ipc/bugReport/filterSummary.js';
export { buildMainProcessLogsMarkdown, newestFirstLogLines, timestampedLogLines } from '../shared/electron/ipc/bugReport/clipboardCap.js';
export { buildSellHubPriceDropRollup } from '../shared/electron/ipc/bugReport/sellHubPriceDropRollup.js';
export { buildSellHubResolveRollup, buildSellHubResolveSnapshot } from '../shared/src/utils/sellHubResolveSnapshot.js';
export { createJobSearchTestMode, parseJobSearchEnvBoolean } from '../shared/src/utils/jobSourceScope.js';
export { createMarketplaceTestMode, parseMarketplaceEnvBoolean, getScopedCompSourceIds, isCompSourceEnabledInScope, normalizeCompWarnings } from '../shared/src/utils/compSourceScope.js';
export { isMarketplaceSourceLifecycleAbort } from '../shared/electron/ipc/marketplace.js';
export { getJobAuthPreflightSourceIds, JOB_AUTH_PREFLIGHT_SOURCE_IDS } from '../apps/job-search/src/utils/jobAuthPreflight.js';
export { getMarketplaceHubStatusLabel } from '../shared/src/components/monitorStatusLabels.js';
export { appendPhotoFiles, appendPhotoPaths, normalizePhotoPathList, removePhotoPathAt } from '../shared/src/utils/photoPathList.js';
export { filesToDropPayloads, filesToProductImagePaths, getLocalFilePath, summarizeFileExtensions } from '../shared/src/utils/fileDropUtils.js';
export { buildMarketplaceModuleRollup } from '../shared/electron/ipc/bugReport/marketplaceModuleRollup.js';
export { NATIVE_READ_PLATFORMS, shouldUseNativeRead, isAppleEventsJsDisabledError, nativeReadLooksChallenged, nativeReadLooksLoggedOut, parseNativeReadOutput, nativeReadToFetchResult, nativeReadLoginState, withAppleEventsJsEnabled, ensureAppleEventsJsEnabled } from '../shared/electron/ipc/browser/nativeChromeReader.js';
export { shouldUseNativeTextUndo } from '../shared/src/utils/nativeTextUndo.js';
export { matchesRedoShortcut } from '../shared/src/utils/keyboardShortcuts.js';
export { syncUncontrolledTextValue } from '../shared/src/utils/uncontrolledTextValue.js';
export { enqueueUniqueSourceResolve } from '../shared/src/utils/sourceResolveQueue.js';
export { getRequiredCompLoginPlatformIds } from '../shared/src/utils/marketplaceLoginPreflight.js';
export { createModuleRunQueue } from '../shared/src/utils/moduleRunQueue.js';
export { deleteChildrenByHubId } from '../shared/src/nodes/_shared/hubChildCleanup.js';
export { getConnectedHubCards } from '../shared/src/utils/connectedHubCards.js';
export { getCanonicalDomain, extractDomain, effectiveConcurrency, isCoolingDown, recordOutcome, getRateLimiterSnapshot, _resetRateLimiter } from '../shared/electron/ipc/rateLimiter.js';
export { encryptSecret, decryptSecret, getRoleFamilyExperienceBandCache, normalizeRoleFamilyExperienceBandCache, roleFamilyExperienceBandCacheEntry, saveRoleFamilyExperienceBandsBatch, mergeSettingsSection, mergeRendererJobsSettingsUpdate, rendererJobsSettingsSnapshot, rendererJobsSettingsUpdate, rendererStoreSnapshot, getGlassdoorLocIdCache, saveGlassdoorLocId, tryGetStore } from '../shared/electron/ipc/settings.js';
export { callLLMText, callLLMRaw, callLLMVision, createHostStagedVisionCaller, checkPromptFits, getKnownTaskIds, taskMaxTokensFor, taskModelRoutingSnapshot } from '../shared/electron/ipc/llm.js';
export { returnHandoffToPerson, __promptForRetryForTests, __defaultSafeValidationDiagnosticForTests, NON_API_AI_TRANSPORT, HANDOFF_CODE_ALPHABET, SAFE_NON_API_AI_LOG_ERROR_CODES, SAFE_VALIDATION_DIAGNOSTIC_REASONS, __durableStepKeysForTests, __reloadDurableStateForTests, __selectDurableStepForTests, __nonApiAiProgressScopeSnapshotForTests, __pruneInactiveEphemeralProgressScopesForTests, canonicalizeGeneratedUntrustedBoundaryNonces, deriveHandoffCode, durableRunHasAnyTask, durableRunSettlementSummary, hardenStructuredTaskPrompt, NonApiAiCodeMismatchError, _resetNonApiAiHandoffLifecycle, getNonApiAiHandoffLifecycle, materializeNonApiPrompt, registerNonApiAiHandlers, requestNonApiAi, validateNonApiAiSubmission } from '../shared/electron/ipc/nonApiAi.js';
export { default as electronPkg, ipcMain } from 'electron';
export { wrapUntrustedText } from '../shared/electron/ipc/promptSafety.js';
export { PRODUCT_CONDITIONS, CONDITION_VALUES, DEFAULT_CONDITION, getConditionDef, formatConditionForPricingPrompt, formatConditionGuideForPrompt, stripConditionFromGeneratedTitle } from '../shared/src/utils/productConditions.js';
export { beginMarketplaceStatusRun, completeMarketplaceStatusPlatform, finishMarketplaceStatusRun, getMarketplaceStatusActiveRuns, marketplaceStatusCheckingIds, mergeMarketplaceStatusResults, publishMarketplaceStatusCheckingIds, subscribeMarketplaceStatusCheckingIds } from '../shared/src/utils/marketplaceStatusProgress.js';
export { marketplaceResearchInput, marketplaceResearchInputKey, marketplaceResearchInputMatches, marketplaceStatusInputMatches, mergeMarketplaceSourceCheckpoint, mergeMarketplaceStatusPrepared, newMarketplaceRecovery, newMarketplaceStatusRecovery, recordMarketplaceStatusResult } from '../shared/src/utils/marketplaceRunRecovery.js';
export { __marketplaceRecoveryStoreForTests, abandonMarketplaceRecovery, acknowledgeMarketplaceRecovery, acquireMarketplaceRecoveryClaim, beginMarketplaceRecovery, checkpointMarketplaceRecovery, peekMarketplaceRecovery } from '../shared/electron/ipc/marketplaceRecoveryStore.js';
export { TIMINGS, autosaveDebounceMs, docSaveDebounceMs, maxUndoHistory } from '../shared/src/utils/timings.js';
export { generateId } from '../shared/src/utils/idGenerator.js';
export { clamp } from '../shared/src/utils/mathUtils.js';
export { LANGUAGE_LABELS, languageLabel } from '../apps/job-board/src/utils/jobLanguageLabels.js';
export { getEnvValue, parseScopeEnvBoolean } from '../shared/src/utils/sourceScopeShared.js';
export { pickEdgeHandles, structuralEdge } from '../shared/src/nodes/_shared/edgeHelpers.js';
export { readPlainTextDocumentWithReason } from '../shared/electron/ipc/docUtils.js';
export { CODE_EXT_RE, PRODUCT_IMAGE_EXT_RE } from '../shared/src/utils/fileExtensions.js';
export { cancelNodeTasksRecursively } from '../shared/src/utils/canvasInteractions.js';
export { deriveTimeoutBudget } from '../shared/electron/ipc/scrapeBudget.js';
export { FINGERPRINT_PROFILES, getSessionProfile, getRandomUA } from '../shared/electron/ipc/browser/antiDetectProfiles.js';
export { ensureDirectoryWithinRoot, isWithinDirectory, isExistingFile, isSensitivePath } from '../shared/electron/utils/pathSafety.js';
export { resetManualSolveTracking, markManualSolveRequired, wasManualSolveRequired } from '../shared/electron/ipc/scrapeVerification.js';
export { BANNED_GENERIC_PHRASES, BANNED_GENERIC_PATTERNS, COMPOUND_HYPHENATION_RULES, MAX_HYPHENATION_OBSERVATIONS, MAX_LETTER_FIGURES, MAX_LOGISTICS_CONTAINMENT_OBSERVATIONS, MAX_SENTENCE_WORDS, MIN_ANCHOR_RELEVANCE_CORPUS_WORDS, STACK_TOOL_LEXICON, authorCoverLetterEnvelope, checkAnchorRelevance, checkClaimedEquivalence, checkCandidateAgency, checkCompoundHyphenation, checkContainerizationTechnologyRoles, checkEvidenceGrounding, checkFigureDiscipline, checkGenericPhrases, checkInterestFraming, checkLogisticsExclusion, checkModifierAttachment, checkNamedArtifactIntroduction, checkOpeningArtifactContext, checkOpeningJobSummaryScaffolding, checkOpeningPostingRestatement, ARGUMENT_MAPPING_REQUIRED_RULE, checkParagraphArgumentLinks, paragraphHasCandidatePastProof, checkParallelStructure, checkPostingReference, checkPriorEmployerOpening, checkPunctuationStyle, checkProspectiveContributionTense, checkRedundancy, checkReferenceClarity, checkRepeatedPhrase, MIN_SAME_PARAGRAPH_REPEAT_WORDS, MIN_CROSS_PARAGRAPH_REPEAT_WORDS, checkRoleThesis, checkSentenceLength, checkShape, checkTargetClaimScope, checkTargetCompanyBinding, evaluateCoverLetterChecks, formatCoverLetterDate, sentences } from '../apps/job-board/electron/ipc/coverLetterChecks.js';
export { assert, runExtractorFixtureTest, runZeroResultFixtureTest } from './tests/testHelpers.js';
export { ABSORB_EXCLUDED_TYPES, buildGroupHoverState, collectAbsorptionClosure, findSeveredRelations, getAbsorptionRejection, partitionEdgesForMove } from '../shared/src/utils/nestedCanvasAbsorption.js';
export { isJobWorkflowDeletionPending, isJobWorkflowRelocationPending, markJobWorkflowDeletionPending, markJobWorkflowRelocationPending, settleJobWorkflowDeletion, settleJobWorkflowRelocation } from '../shared/src/utils/nodeDeletionLifecycle.js';
export { MINIMAP_NODE_COLORS } from '../shared/src/utils/constants.js';
export {
  SAME_RULE_STOP_LIMIT, 
  canonicalAnswerSha256, cleanRuleTally, clearRuleTallyFamily, clearRuleTallyStep, emptyRuleTally,
  normalizedObservationFingerprint, recordRuleRejection, ruleTallyEscalationRuns, ruleTallyFamily,
  ruleTallyLastRoundIds, runBudgetTerminal, sameRuleStopTerminal, summarizeRuleTally, terminalStopSummary, unchangedNotice,
} from '../apps/job-board/electron/ipc/applicationRuleTally.js';

export { classifyRenderFaults, renderDocumentsWithHostRetry, fitRejectionMessage, hostOwnedPunctuationFaults, hostOwnedPunctuationMessage, fitMeasurement, sameFitMeasurement } from '../apps/job-board/electron/ipc/applicationV2HostFaults.js';
export { recordPasteHandoffDiagnostic, getPasteHandoffDiagnosticsSnapshot, buildPasteHandoffDiagnosticsMarkdown, _resetPasteHandoffDiagnostics } from '../shared/electron/ipc/pasteHandoffDiagnostics.js';

export * as w4Lines from '../shared/electron/ipc/validationLines.js';
export { __rejectionCauseKeysForTests } from '../shared/electron/ipc/nonApiAi.js';
export { diagnoseCompensationExperienceBandLadder, isValidCompensationExperienceBandLadder } from '../shared/electron/ipc/jobCompensation.js';

export { __crossPageRulingForTests } from '../shared/electron/ipc/careerSnapshot.js';
export { consideredEvidenceForTarget, settledStateDigest } from '../shared/electron/ipc/careerProfileEdits.js';

export { currentAuthorityFlowKit } from './tests/local-ai-application.js';

export * as w5Findings from '../apps/job-board/electron/ipc/applicationGateFindings.js';
export * as w5CoverChecks from '../apps/job-board/electron/ipc/coverLetterChecks.js';
export { CAREERS as w5Careers, unitResume as w5UnitResume, authorityKit as w5AuthorityKit } from './tests/gapfix-host-owned-fields.js';

export * as w5Policy from '../apps/job-board/electron/ipc/applicationWriteVerify.js';
export { APPLICATION_V2_LIMITS as w5Limits } from '../apps/job-board/electron/ipc/applicationV2Limits.js';

// A test convenience over clearRunWithResult: true only when the sidecars were removed.
export const clearRun = async (canvasFilePath, options = {}) => (await clearRunWithResult(canvasFilePath, options)).cleared === true;
