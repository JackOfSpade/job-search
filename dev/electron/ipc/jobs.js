import { JOB_SCORING_CONTRACT } from '../../../shared/src/utils/jobScoringContract.js';
import { MAX_JOB_ANALYSIS_ARTIFACT_BYTES } from '../../../shared/electron/ipc/jobAnalysisArtifactLimits.js';
/**
 * Jobs IPC handlers — resume parsing, multi-source job search, AI scoring.
 * 9 Sources: Google, Indeed, LinkedIn, RemoteOK, WeWorkRemotely,
 *            ZipRecruiter, Glassdoor, Dice, USAJobs
 */
import { NON_API_AI_TRANSPORT } from '../../../shared/electron/ipc/nonApiAi.js';
import { CAREER_TRANSCRIPTION_POLICY_DIGEST } from '../../../shared/electron/ipc/careerSnapshot.js';
import {
  JOB_GAP_REVIEW_BATCH_SIZE, JOB_GAP_REVIEW_SCHEMA, JOB_GAP_REVIEW_TASK,
} from '../../../shared/electron/ipc/jobGapReview.js';
export { planRoleFamilyResearchBatches, planRoleFamilyAssessmentBatches, packCompensationAssessmentBatches, packCompensationResearchBatches } from '../../../apps/job-board/electron/ipc/jobCompensationPlanning.js';
import { JOB_SCORING_SCHEMA, JOB_COMPENSATION_EVIDENCE_BATCH_SCHEMA, ROLE_FAMILY_EXPERIENCE_BANDS_BATCH_SCHEMA, JOB_QUERY_GENERATION_SCHEMA, JOB_LOCATION_RESOLUTION_SCHEMA } from '../../../shared/electron/ipc/aiSchemas.js';
import { GOOGLE_APPLY_LINKS_RATE_LIMITED_CODE } from '../../../apps/job-search/electron/ipc/browser/manualScraper.js';
import { JOB_SCORE_CAP, RESEARCH_MIN_FIT_SCORE, MAX_COMPENSATION_ROWS_PER_ASSESSMENT_COHORT } from '../../../shared/electron/ipc/resultCaps.js';
import { JOB_BOARD_TELEMETRY_CAP, RECENT_INDEED_LOGIN_MS } from '../../../shared/electron/ipc/jobs/state.js';
export { linkedInSameIpRetryDecision, __resetJobsTelemetryForTests } from '../../../shared/electron/ipc/jobs/state.js';
export { applyGoogleApplyLinkRetryResults } from '../../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js';
export { __boardHistoryAuthorityForTests } from '../../../apps/job-board/electron/ipc/jobs/boardHandlers.js';
export { COMPENSATION_SECTION_FORMAT_SUFFIX, ROLE_FAMILY_LADDER_SUFFIX, COHORT_PROVENANCE_SUFFIX, buildRoleFamilyBatchResearchPrompt, compensationContextForSalary, compensationResearchFingerprint, compensationAssessmentCacheMatchesResearch, compensationPersonalizationSignature, buildCompensationAssessmentListings, resolveCompensationCareerInput, resolveCompensationCareerInputs, buildCompensationPersonalSalaryEvidence, researchCompensationAssessments, parseCompensationResearchSections, validateRoleFamilyExperienceBandsSubmission, validateCompensationEvidenceSubmission, validateCompensationEvidenceBatchSubmission, validateRoleFamilyExperienceBandsBatchSubmission, COMPENSATION_RESEARCH_PROMPT_VERSION, compensationResearchCacheKey, buildCompensationResearchPrompt, compensationCohortResearchIds, compensationRoleFamilyResearchIds } from '../../../apps/job-board/electron/ipc/jobs/compensationResearch.js';
import { WALK_GUARD_WARNING_CODE, ALL_SOURCE_IDS, ACTIVE_SOURCE_IDS, ACTIVE_SOURCE_ID_SET, EXACT_RESUME_PROVIDER_ONLY_SOURCE_IDS, BACKGROUND_PROVIDER_ONLY_SOURCE_IDS, JOB_SOURCE_DISPLAY_NAMES, BROWSER_SCRAPE_ORDER } from '../../../shared/electron/ipc/jobs/sourceRules.js';
export { WALK_GUARD_WARNING_CODE, sanitizeWalkGuards, walkGuardWarning, JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, canRecoverGatheredRunDirectly, __consumeRecoveryBlockedUrlForTests, extractExecutedGoogleQueryStrings, reconcileTitleRelevanceFunnel, mergeRoleScreenedJobs, applyFinalJobTitleRelevanceGate, listingReadProgress, resolveSourceLabel, buildResolvedDescriptionWarning, summarizeScoringInputQuality, filterJobsByDescriptionEvidence, retiredListingKeys, snapshotDescriptionRecoveryJobs, mergeDescriptionRecoverySourceJobs, reconcileResolvedDescriptionRecovery, mergeResolvedDescriptionRecoveryCandidate, partitionResolvedDescriptionRecoveryCandidates, nextDescriptionRecoveryGuidance, linkedInBrowserUnavailableWarning, jobSourceAuthPreflightScope, jobSourceRecoveryDisposition, mergeJobSourceCollectionCap, refreshManualSourceUrlIndex, orderedBlockedManualSourceUrls, filterAndDedupJobsByPostedSince, capPlatformJobsAfterWindow } from '../../../shared/electron/ipc/jobs/sourceRules.js';
import { MAX_SCORING_CAREER_DATA_CHARS, PINNED_SCORING_EVIDENCE_MARKER } from '../../../shared/electron/ipc/jobs/careerInput.js';
export { configureCareerSnapshotDataRoot, __resolvePinnedScoringInputForTests, registerCareerConvertedInputRoot, __isWithinCareerConvertedInputRootForTests, __careerCompileResumeStatusForTests, __bindCareerCompileRunForTests, __stageCareerInputFilesForTests, __assertOwnedStagedCareerAttachmentForTests, __readOwnedStagedCareerAttachmentForTests, __pruneStaleCareerInputStagesForTests, __assertCareerInputDescriptorsStillMatchForTests, careerInputFingerprint, careerProfileFingerprint, __extractCareerFileSectionsForTests } from '../../../shared/electron/ipc/jobs/careerInput.js';
export { __fetchHttpSourcesForTests, __queryFanOutForTests, __withLockedLinkedInEnrichmentForTests, authoritativeFreshJobSearchWindow, buildJobTasks, completedJobSourceIds, effectiveJobSearchWindow, freshJobSearchWindow, glassdoorPostedBucket, legacyJobSearchWindow, listWalkStoppedByProviderBlock, manualAiPreSearchRecoveryWindow, narrowJobSearchSourceWindows, selectIndeedResumePlan, withFreshManualScraperTelemetry } from '../../../apps/job-search/electron/ipc/jobs/collection.js';
import {
  ZIPRECRUITER_EXTRACTOR, ZIPRECRUITER_CONFIG,
  GLASSDOOR_EXTRACTOR, GLASSDOOR_CONFIG,
  GOOGLE_JOBS_EXTRACTOR, GOOGLE_JOBS_CONFIG,
} from '../../../apps/job-search/electron/extractors/jobs.js';
import { SOURCE_HEALTH_WARNING_CODE } from '../../../shared/electron/ipc/jobSourceHealth.js';
import { JOB_SEARCH_TEST_MODE } from '../../../shared/src/utils/jobSourceScope.js';
import { } from '../../../apps/job-search/electron/ipc/jobPageStop.js';
import { PERSONAL_SALARY_GUIDANCE_PROMPT, PERSONAL_SALARY_METHODOLOGY_VERSION } from '../../../shared/electron/ipc/personalSalaryRecommendation.js';
import { RESEARCH_ELIGIBILITY } from '../../../shared/electron/ipc/researchGate.js';
import { HANDOFF_CONCURRENCY } from '../../../shared/src/utils/handoffScheduler.js';
import { REANALYZE_SAVED_JOBS_RECOVERY_MODE, JobOperationSupersededError, JOB_ANALYSIS_SNAPSHOT_VERSION, CANCEL_CAUSE_LABELS, CHECKPOINT_PRESERVING_ABORT_CAUSES } from '../../../shared/electron/ipc/jobs/analysisStore.js';
export { claimExactJobRunExecution, __analysisPathsForCurrentRequestForTests, getCurrentRequestJobAnalysisPaths, collectionEvidenceForSnapshot, __discardJobAnalysisSnapshotForTests, __saveJobAnalysisSnapshotForTests, __getJobAnalysisRetirementStateForTests, listDescriptionRecoveryCheckpointsSync, __saveDescriptionRecoverySnapshotIfCurrentForTests, __createDescriptionRecoveryCheckpointForTests, __removeDescriptionRecoveryCheckpointForTests, __pruneSupersededDescriptionRecoveryCheckpointsForTests, __loadDescriptionRecoveryCheckpointForTests, __listDescriptionRecoveryCheckpointsForTests, __discardOwnedJobRunForTests, __loadJobAnalysisSnapshotForTests, assessDescriptionRecoverySnapshotOwnership, isLiveDescriptionRecoveryRun, createDescriptionRecoveryMutex, __formatJobAnalysisPromptForTests, __prepareJobAnalysisSnapshotForWriteForTests, shouldDiscardJobRunAfterAbort } from '../../../shared/electron/ipc/jobs/analysisStore.js';
export { getJobsTelemetry, getJobsTelemetryForReport, __getJobsTelemetryForReportForTests, getJobsBoardTelemetryForReport, getJobsSourceRunHistoryForReport, CAREER_CONVERGENCE_CATEGORIES, sanitizeCareerConvergenceRound, appendCareerConvergenceRound, getJobsCareerCompilationForReport, getJobsTelemetryHubCountForReport, getJobsResumeAttributionForReport, buildJobRunCompletionReceipt, __recordJobSourceDispatchForTests, recordJobSourceProgress, __canWriteJobResolveTelemetryForTests, __recordJobSourceResolvePassForTests, recordRunCompletedWithUnfinishedSources, __recordJobSourceResumeAttemptForTests, __restoreJobsTelemetryIfCurrentRunForTests, __canPerformJobSourceActionForTests, __jobSourceActionAuthorizationForTests, recordLinkedinResolveAttempt, recordResolveMergeOutcome, __recordResumeAttemptForTests, nativeChallengeTerminalDisposition, indeedWarningRequiresManualVerification, authenticatedIndeedScrapeStatus, recordJobsSourceScope, recordJobsBoardScope } from '../../../shared/electron/ipc/jobs/telemetry.js';
import { UNSCORED_FALLBACK_SCORE, SCORING_HEARTBEAT_MS, JOB_BOARD_GENERATION_CAPABILITY } from '../../../shared/electron/ipc/jobs/scoring.js';
import { registerJobsHandlersWithDependencies } from '../../../shared/electron/ipc/jobs/registration.js';
export { SCORING_CORRECTION_TEMPLATES, UNSCORED_FALLBACK_SCORE, validateExactResumeRun, chunkScoringBatches, scoringPromptFitsEnvelope, officialPostingConsumerJobs, restoreOfficialPostingConsumerIdentity, prepareLiveScoringResults, planPartialScoreRecovery, mergeRecoveredScoreRows, reconcileSearchFunnel, buildJobAnalysisSnapshot, validateJobBoardRoleTaxonomy, normalizeJobBoardRoleByIndex, inspectJobBoardRoleByIndex, explainScoreRow, calibratedScoreForJob, validateJobScoringSubmission, scoreRowsOnCareerRecord as __scoreRowsOnCareerRecordForReplay } from '../../../shared/electron/ipc/jobs/scoring.js';
import { registerBoardHandlers } from '../../../apps/job-board/electron/ipc/jobs/boardHandlers.js';
import { registerBoardIntakeHandlers } from '../../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import { registerSavedJobHandlers } from '../../../apps/job-search/electron/ipc/jobs/savedJobHandlers.js';
import { registerSearchHandlers } from '../../../apps/job-search/electron/ipc/jobs/searchHandlers.js';
import { registerRecoveryHandlers } from '../../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js';
import { resolveCompensationCareerInputs } from '../../../apps/job-board/electron/ipc/jobs/compensationResearch.js';
import { fetchHttpSources } from '../../../apps/job-search/electron/ipc/jobs/collection.js';
import { retryIndeedJobDescriptions } from '../../../apps/job-search/electron/extractors/indeedBrowser.js';
import { followGoogleApplyRedirects } from '../../../apps/job-search/electron/ipc/browser/manualScraper.js';

const everyAppGroup = () => ({
  groups: [registerBoardHandlers, registerBoardIntakeHandlers, registerSavedJobHandlers, registerSearchHandlers, registerRecoveryHandlers],
  defaults: { resolveCompensationCareerInputs, fetchHttpSources, retryIndeedJobDescriptions, retryGoogleApplyLinks: followGoogleApplyRedirects },
});

/**
 * Register all Jobs IPC handlers.
 */
export function registerJobsHandlers() {
  return registerJobsHandlersWithDependencies({}, everyAppGroup());
}
// Registration is the only test seam. Nothing supplied here is reachable from
// preload IPC, and production always receives the native implementations.
// Keeping the pause points at operation boundaries lets race regressions avoid
// module-loader monkey patches and, importantly, exercise the real authority
// ledger and durable staging code.
export function __registerJobsHandlersForTests(dependencies = {}) {
  return registerJobsHandlersWithDependencies(dependencies, everyAppGroup());
}
export { getJobSourceResolveConfig } from '../../../apps/job-search/electron/ipc/jobs/sourceResolveConfig.js';
