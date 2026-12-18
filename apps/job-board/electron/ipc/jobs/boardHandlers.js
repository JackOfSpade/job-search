import { foldAppliedCheckInto } from '../../../../../shared/src/utils/applicationBundleIdentity.js';
import { normalizeBands, normalizeRanges, parseSalaryToNumeric, placeBand, placeRange, salaryRangeAnomaly, salaryRangeMetadata, sanitizeJobTaxonomy } from '../../../../../shared/src/nodes/jobsearch/buildJobTree.js';
import { HANDOFF_CONCURRENCY } from '../../../../../shared/src/utils/handoffScheduler.js';
import { isLegacyUnscoredPlaceholder, isUnscoredPlaceholderCard } from '../../../../../shared/src/utils/jobCardFilters.js';
import { JOB_SCORING_CONTRACT } from '../../../../../shared/src/utils/jobScoringContract.js';
import { JOB_SEARCH_TEST_MODE } from '../../../../../shared/src/utils/jobSourceScope.js';
import { logger } from '../../../../../shared/electron/logger.js';
import { JOB_COMPENSATION_EVIDENCE_BATCH_SCHEMA, JOB_LOCATION_RESOLUTION_SCHEMA, JOB_SCORING_SCHEMA, ROLE_FAMILY_EXPERIENCE_BANDS_BATCH_SCHEMA } from '../../../../../shared/electron/ipc/aiSchemas.js';
import { CAREER_TRANSCRIPTION_POLICY_DIGEST } from '../../../../../shared/electron/ipc/careerSnapshot.js';
import { nodeCancellationError } from '../../../../../shared/electron/ipc/ipcUtils.js';
import { MAX_JOB_ANALYSIS_ARTIFACT_BYTES } from '../../../../../shared/electron/ipc/jobAnalysisArtifactLimits.js';
import { jobAnalysisOperationAuthorityReceipt, withCurrentJobAnalysisOperationAuthority } from '../../../../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { buildScoredJob } from '../../../../../shared/electron/ipc/jobBatchReconcile.js';
import { JOB_GAP_REVIEW_BATCH_SIZE, JOB_GAP_REVIEW_SCHEMA, JOB_GAP_REVIEW_TASK } from '../../../../../shared/electron/ipc/jobGapReview.js';
import { confirmSimilarJobLocationPairs, createLocationPairMemo } from '../jobLocationConsolidation.js';
import { companyResearchStillCurrent } from '../../../../../shared/electron/ipc/companyResearchVersion.js';
import { researchDeferredJobPreferences } from '../../../../../shared/electron/ipc/jobPreferences.js';
import { SOURCE_HEALTH_WARNING_CODE } from '../../../../../shared/electron/ipc/jobSourceHealth.js';
import { dedupAgainstHistory, stageDisplayedJobsHistory } from '../../../../../shared/electron/ipc/jobsHistory.js';
import { createListingLivenessProbe } from '../listingLivenessProbe.js';
import { recheckPendingListings } from '../listingLivenessRecheck.js';
import { createListingLivenessSearchSession } from '../listingLivenessSearch.js';
import { readListingEvidence } from '../../../../../shared/electron/ipc/listingLivenessStore.js';
import { callLLMRaw, callLLMText } from '../../../../../shared/electron/ipc/llm.js';
import { NON_API_AI_TRANSPORT, durableRunHasAnyTask } from '../../../../../shared/electron/ipc/nonApiAi.js';
import { officialPostingOutranksClosedPage } from '../../../../../shared/electron/ipc/officialPostingBoardClosed.js';
import { listingStateRank, normalizeListingLiveness, normalizeOfficialPosting } from '../../../../../shared/electron/ipc/officialPostingFields.js';
import { officialPostingDedup } from '../../../../../shared/electron/ipc/officialPostingService.js';
import { PERSONAL_SALARY_GUIDANCE_PROMPT, PERSONAL_SALARY_METHODOLOGY_VERSION } from '../../../../../shared/electron/ipc/personalSalaryRecommendation.js';
import { RESEARCH_ELIGIBILITY, classifyResearchEligibility, isResearchEligible, summarizeResearchEligibility } from '../../../../../shared/electron/ipc/researchGate.js';
import { JOB_SCORE_CAP, MAX_COMPENSATION_ROWS_PER_ASSESSMENT_COHORT, RESEARCH_MIN_FIT_SCORE } from '../../../../../shared/electron/ipc/resultCaps.js';
import { CANCEL_CAUSE_LABELS, CHECKPOINT_PRESERVING_ABORT_CAUSES, JOB_ANALYSIS_SNAPSHOT_VERSION, JobOperationSupersededError, REANALYZE_SAVED_JOBS_RECOVERY_MODE, analysisPathsForCanvas, authorityReceiptMatches, classifySnapshotExactOwnership, jobAnalysisArtifactDigest, normalizeCareerSnapshotIdentifier, normalizeJobAnalysisIdentifier, readAnalysisArtifact, scopedPublicationMatches, snapshotOperationAuthority } from '../../../../../shared/electron/ipc/jobs/analysisStore.js';
import { MAX_SCORING_CAREER_DATA_CHARS, PINNED_SCORING_EVIDENCE_MARKER } from '../../../../../shared/electron/ipc/jobs/careerInput.js';
import { researchCompensationAssessments } from './compensationResearch.js';
import { JOB_BOARD_GENERATION_CAPABILITY, SCORING_HEARTBEAT_MS, UNSCORED_FALLBACK_SCORE, inspectJobBoardRoleByIndex, invalidJobBoardTaxonomyError, normalizeJobBoardRoleByIndex, officialPostingConsumerJobs, officialPostingConsumerMap, rescoreMaterialOfficialText, restoreOfficialPostingConsumerIdentity, scoreRowsOnCareerRecord, validateJobBoardRoleTaxonomy } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { ACTIVE_SOURCE_IDS, ACTIVE_SOURCE_ID_SET, ALL_SOURCE_IDS, BACKGROUND_PROVIDER_ONLY_SOURCE_IDS, BROWSER_SCRAPE_ORDER, EXACT_RESUME_PROVIDER_ONLY_SOURCE_IDS, JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, JOB_SOURCE_DISPLAY_NAMES, WALK_GUARD_WARNING_CODE, hasResolvedJobDescription } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';
import { JOB_BOARD_TELEMETRY_CAP, RECENT_INDEED_LOGIN_MS, getScopedJobsTelemetry } from '../../../../../shared/electron/ipc/jobs/state.js';
import { recordHistoryWrite, recordJobsBoardScope, roleCoverage, rolesFromRoleByIndex, salaryContextFor } from '../../../../../shared/electron/ipc/jobs/telemetry.js';
import crypto from 'crypto';
import path from 'path';

const HISTORY_TOKEN_TTL_MS = 5 * 60 * 1000;
const pendingHistoryWrites = new Map();

function canonicalHistoryRows(rows) {
  if (!Array.isArray(rows) || rows.length > 10000) return null;
  const normalized = rows.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const out = {};
    for (const key of ['source', 'company', 'title', 'location', 'url']) {
      const value = typeof row[key] === 'string' ? row[key].replace(/\s+/g, ' ').trim() : '';
      if (value.length > 2000) return null;
      out[key] = value;
    }
    return out;
  });
  return normalized.some(row => row == null) ? null : normalized;
}

function historyRowsDigest(rows) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function normalizeHistorySource(value) {
  const hubId = normalizeJobAnalysisIdentifier(value?.hubId || value?.nodeId);
  const runId = normalizeJobAnalysisIdentifier(value?.runId);
  const careerSnapshotId = normalizeCareerSnapshotIdentifier(value?.careerSnapshotId);
  const authority = jobAnalysisOperationAuthorityReceipt(value?.operationAuthority);
  if (!hubId || !runId || !careerSnapshotId || !authority
    || authority.semanticBase?.careerSnapshotId !== careerSnapshotId
    || (authority.semanticBase?.runId != null && authority.semanticBase.runId !== runId)) return null;
  return { hubId, runId, careerSnapshotId, authority };
}

function purgeExpiredHistoryTokens(now = Date.now()) {
  for (const [token, value] of pendingHistoryWrites) {
    if (!value || value.expiresAt <= now) pendingHistoryWrites.delete(token);
  }
}

async function withHistorySourceAuthorities(canvasFilePath, sources, callback, index = 0, records = []) {
  if (index >= sources.length) return callback(records);
  const source = sources[index];
  return withCurrentJobAnalysisOperationAuthority({
    // A clean Job Search terminal receipt intentionally tombstones its write
    // capability after sealing the snapshot. Board history is read-only over
    // those sealed bytes, so admit that exact revoked receipt but still reject
    // any successor/clear record.
    canvasFilePath, hubId: source.hubId, ...source.authority, allowRevoked: true,
  }, async record => {
    const inner = await withHistorySourceAuthorities(canvasFilePath, sources, callback, index + 1, [...records, record]);
    // Each nested durable admission normally wraps its callback value. Carry
    // only that final value outward; a failed inner source becomes null while
    // every already-acquired outer lock remains held until this callback exits.
    return index + 1 < sources.length
      ? { value: inner?.admitted ? inner.value : null }
      : inner;
  });
}

// A continuation claim (resume-saved-scrape and its siblings) rebinds the
// current operation WITHOUT republishing the bytes it resumed: the authority
// claim carries `publications` forward, so the sealed snapshot still embeds the
// earlier operation's receipt. Board display is read-only over those exact
// bytes, so admit that adoption when the continuation, its run, its career, and
// the published generation digest all still agree. These are the same
// continuation kinds the authority store treats as lineage operations.
const BOARD_HISTORY_ADOPTED_KINDS = new Set([
  'resume-saved-scrape', 'crash-resume', 'resolved-source-continuation',
]);

function historyAdoptionEligible(source, snapshotAuthority) {
  const current = source?.authority?.semanticBase;
  const sealedReceipt = snapshotAuthority?.semanticBase;
  return !!current && !!sealedReceipt
    && BOARD_HISTORY_ADOPTED_KINDS.has(current.kind)
    && current.runId != null && current.runId === source.runId
    && current.careerSnapshotId === source.careerSnapshotId
    && sealedReceipt.runId === source.runId
    && sealedReceipt.careerSnapshotId === source.careerSnapshotId;
}

// Fixed kebab-case codes only: a rejection must never leak ids, paths, or job
// content into a log line or support report.
function historySourceRejectionReason({ source, snapshotAuthority, receiptMatches }) {
  if (!snapshotAuthority) return 'snapshot-authority-mismatch';
  if (receiptMatches) return 'publication-mismatch';
  // Adoption stopped somewhere other than the byte check (kind/run/career), so
  // the receipt itself was the mismatch; otherwise the sealed bytes are no
  // longer the generation the record published for this run.
  return historyAdoptionEligible(source, snapshotAuthority) ? 'publication-mismatch' : 'snapshot-authority-mismatch';
}

async function verifySealedHistorySources(canvasFilePath, sources, records, displayedRows = []) {
  const sealed = [];
  const reject = reason => ({ sealed: null, reason });
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    const paths = analysisPathsForCanvas(canvasFilePath, null, source.hubId);
    const read = await readAnalysisArtifact(paths.jsonPath);
    if (read.state !== 'present') return reject('snapshot-absent');
    const snapshot = read.snapshot;
    if (classifySnapshotExactOwnership(snapshot, canvasFilePath, source.hubId) !== 'owned') return reject('snapshot-not-owned');
    if (normalizeJobAnalysisIdentifier(snapshot?.runId) !== source.runId) return reject('run-mismatch');
    if (snapshot?.careerSnapshotId !== source.careerSnapshotId) return reject('career-mismatch');
    const snapshotAuthority = snapshotOperationAuthority(snapshot);
    const receiptMatches = authorityReceiptMatches(snapshotAuthority, source.authority);
    const exact = receiptMatches
      && scopedPublicationMatches(records[index], 'current', read.serialized, source.authority);
    const adopted = !exact && historyAdoptionEligible(source, snapshotAuthority)
      && scopedPublicationMatches(records[index], 'current', read.serialized, snapshotAuthority);
    if (!exact && !adopted) {
      return reject(historySourceRejectionReason({ source, snapshotAuthority, receiptMatches }));
    }
    // The source artifact is saved before scoring, so its rows normally carry
    // no score. It proves a displayed row belongs to this source; the Board
    // sends only rows it has a real score for. Its frozen preference status is
    // ignored: Board preferences can show a row the Search filtered, and what
    // the Board displayed is what limits staging below.
    // One malformed candidate the Board never showed must not block the display.
    const scoredRows = (snapshot.jobs || []).filter(job => job && typeof job === 'object'
      && (job.matchScore == null || (Number.isFinite(job.matchScore) && job.matchScore >= 0 && job.matchScore <= 100))
      && !isUnscoredPlaceholderCard(job) && !isLegacyUnscoredPlaceholder(job)).flatMap(job => (
      Array.isArray(job.postingVariants) && job.postingVariants.length
        ? job.postingVariants.map(variant => ({ source: variant.source || job.source, company: job.company,
          title: job.title, location: variant.location || job.location, url: variant.url || job.url }))
        : [job]
    )).flatMap(row => canonicalHistoryRows([row]) || []);
    const notDisplayed = new Set(dedupAgainstHistory(scoredRows, displayedRows).kept);
    sealed.push({ ...source, artifactFingerprint: jobAnalysisArtifactDigest(read.serialized),
      displayedRows: scoredRows.filter(row => !notDisplayed.has(row)) });
  }
  return { sealed, reason: null };
}

// Multi-source admission nests one `{ value }` wrapper per additional source,
// while a single source returns its value directly. Unwrap both shapes so the
// callers always see the innermost verification/staging object.
function historyAdmissionValue(value) {
  let current = value;
  for (let depth = 0; depth < 16; depth += 1) {
    if (!current || typeof current !== 'object') return null;
    if (current.value !== undefined && !('sealed' in current) && !('historyStage' in current)
      && !('historyFailure' in current)) {
      current = current.value;
      continue;
    }
    return current;
  }
  return null;
}

async function prepareBoardHistoryWrite(event, { canvasFilePath, jobs, sources } = {}) {
  const rows = canonicalHistoryRows(jobs);
  const normalizedSources = Array.isArray(sources) ? sources.map(normalizeHistorySource) : [];
  if (!canvasFilePath || !rows || normalizedSources.length === 0 || normalizedSources.some(source => !source)) {
    return { success: false, operationSuperseded: true, reason: 'missing-authority',
      error: 'Missing exact Board history authority.' };
  }
  normalizedSources.sort((a, b) => a.hubId.localeCompare(b.hubId));
  if (new Set(normalizedSources.map(source => source.hubId)).size !== normalizedSources.length) {
    return { success: false, operationSuperseded: true, reason: 'ambiguous-sources',
      error: 'Ambiguous Board history sources.' };
  }
  const admission = await withHistorySourceAuthorities(canvasFilePath, normalizedSources,
    records => verifySealedHistorySources(canvasFilePath, normalizedSources, records, rows));
  const verified = admission?.admitted && admission.value && typeof admission.value === 'object'
    ? historyAdmissionValue(admission.value)
    : null;
  const sealed = Array.isArray(verified?.sealed) ? verified.sealed : null;
  if (!sealed) {
    return {
      success: false,
      operationSuperseded: true,
      reason: !admission?.admitted || !verified ? 'authority-not-current' : (verified.reason || 'publication-mismatch'),
      error: 'Board inputs were superseded before display commit.',
    };
  }
  purgeExpiredHistoryTokens();
  const token = crypto.randomUUID();
  pendingHistoryWrites.set(token, {
    senderId: event.sender?.id || null,
    canvasFilePath: path.resolve(canvasFilePath),
    rowsDigest: historyRowsDigest(rows),
    sources: sealed,
    expiresAt: Date.now() + HISTORY_TOKEN_TTL_MS,
    inFlight: false,
  });
  return { success: true, historyToken: token, rowsDigest: historyRowsDigest(rows) };
}

async function consumeBoardHistoryWrite(event, { canvasFilePath, jobs, historyToken } = {}) {
  purgeExpiredHistoryTokens();
  const token = typeof historyToken === 'string' ? historyToken : '';
  const entry = pendingHistoryWrites.get(token);
  const rows = canonicalHistoryRows(jobs);
  if (!entry || entry.inFlight || !rows || !canvasFilePath
    || path.resolve(canvasFilePath) !== entry.canvasFilePath
    || entry.senderId !== (event.sender?.id || null)
    || historyRowsDigest(rows) !== entry.rowsDigest) {
    return { success: false, operationSuperseded: true, reason: 'history-token-invalid',
      error: 'Board history commit was not authorized.' };
  }
  entry.inFlight = true;
  try {
    const admission = await withHistorySourceAuthorities(entry.canvasFilePath, entry.sources, async records => {
      const verified = await verifySealedHistorySources(entry.canvasFilePath, entry.sources, records, rows);
      const sealed = Array.isArray(verified?.sealed) ? verified.sealed : null;
      if (!sealed) return { historyFailure: verified?.reason || 'artifact-changed' };
      if (sealed.some((source, index) => source.artifactFingerprint !== entry.sources[index]?.artifactFingerprint)) {
        return { historyFailure: 'artifact-changed' };
      }
      // Stage while the exact source locks are still held. A fresh scrape
      // cannot finalize the old generation and then admit a late display.
      return {
        historyStage: await stageDisplayedJobsHistory(entry.canvasFilePath,
          sealed.map(source => ({ hubId: source.hubId, runId: source.runId, rows: source.displayedRows }))),
      };
    });
    const settled = admission?.admitted && admission.value && typeof admission.value === 'object'
      ? historyAdmissionValue(admission.value)
      : null;
    if (!settled || settled.historyFailure || !settled.historyStage) {
      return {
        success: false,
        operationSuperseded: true,
        reason: admission?.admitted ? (settled?.historyFailure || 'artifact-changed') : 'authority-not-current',
        error: 'Board inputs changed before history commit.',
      };
    }
    const result = settled.historyStage;
    pendingHistoryWrites.delete(token);
    return result;
  } finally {
    // A write error leaves the same exact capability retryable until expiry;
    // staging itself is idempotent at listing-key level.
    if (pendingHistoryWrites.get(token) === entry) entry.inFlight = false;
  }
}

export const __boardHistoryAuthorityForTests = {
  prepare: prepareBoardHistoryWrite,
  consume: consumeBoardHistoryWrite,
  pendingCount: () => pendingHistoryWrites.size,
};

const locationPairMemo = createLocationPairMemo();

const DAY_MS = 24 * 60 * 60 * 1000;
// The report says how many reused research removals were older than this.
const REUSED_REMOVAL_REPORT_DAYS = 7;
const REMOVAL_RULE_CATEGORIES = new Set(['role', 'company', 'perk', 'location', 'employment', 'compensation', 'other']);
// A plan's ids are model-chosen and could spell out the rule, so only the plain
// numbered form (strict-11) is kept; any other id becomes a short opaque digest.
const removalRuleId = id => (/^(?:strict|soft)-\d{1,3}(?:-\d{1,3})?$/u.test(id) ? id : `rule-${crypto.createHash('sha256').update(id).digest('hex').slice(0, 8)}`);
// Board research removals counted by the strict preference that conflicted, so the
// report can name the rule doing the removing. Ids and categories only, never the
// criterion wording; each rule counts once per removed job.
function countRemovalRules(byRule, assessment) {
  const seen = new Set();
  for (const match of Array.isArray(assessment?.matches) ? assessment.matches : []) {
    if (!match?.strict || match.outcome !== 'conflicts' || typeof match.preferenceId !== 'string' || !match.preferenceId) continue;
    const id = removalRuleId(match.preferenceId);
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = byRule[id] || (byRule[id] = { category: REMOVAL_RULE_CATEGORIES.has(match.category) ? match.category : 'other', count: 0 });
    entry.count += 1;
  }
}

export function registerBoardHandlers(ctx) {
  const { dependencies, handleSafe, resolvePinnedScoringInputForHandler, runScoreBatch, runGapReview, runBoardTaxonomy, runBoardTaxonomyInsert, resolveBoardCompensationCareerInputs, callListingLiveness, listingLivenessCalibrationStore, settleBoardClosedRowsForHandler } = ctx;
  // ── Jobs history (60-day rolling CSV next to the canvas JSON) ─────────────
  handleSafe('prepare-board-jobs-history', async (event, args = {}) => prepareBoardHistoryWrite(event, args));


  handleSafe('append-jobs-history', async (event, { canvasFilePath, jobs, nodeId, historyStage, historyToken = null } = {}) => {
    const telemetry = getScopedJobsTelemetry(); // pin this Board before the authority/write awaits
    // A Board may write only after the renderer has committed its cards. The
    // host-issued one-shot token binds those rows to the exact sealed source
    // artifacts it checked before that UI commit; arbitrary renderer rows can
    // no longer stage history ahead of display. Display receipts remain
    // provisional until source deletion or the source's next scrape.
    const result = historyStage === 'boardDisplay'
      ? await consumeBoardHistoryWrite(event, { canvasFilePath, jobs, historyToken })
      : { success: false, operationSuperseded: true, error: 'History writes require a Board display receipt.' };
    // The board caller is deliberately awaited after it has added result cards.
    // Keep board-owned telemetry separate from the source search's identity.
    if (nodeId && nodeId === telemetry.boardNodeId && historyStage === 'boardDisplay') {
      recordHistoryWrite('boardDisplay', jobs, result);
    }
    return result;
  });

  // Board-stage compensation research. Called after successful taxonomy
  // bucketing, so equivalent jobs across all merged search hubs share market
  // cohorts. Failures are represented per job as uncertain assessments rather
  // than discarding the board's scored jobs.
  handleSafe('research-job-compensation', async (event, { jobs, nodeId, requestId = null, salaryCareerSnapshotId } = {}, signal) => {
    if (!Array.isArray(jobs)) throw new Error('Compensation research requires a jobs array.');
    const telemetry = getScopedJobsTelemetry(); // pin this attempt before reading career/model data
    const startedAt = Date.now();
    telemetry.compensation = { ts: startedAt, scoredInput: jobs.length };
    logger.info(`[Jobs][${nodeId}] Board compensation started: ${jobs.length} job(s)`);
    try {
      const careerInputs = await resolveBoardCompensationCareerInputs(jobs, { signal, salaryCareerSnapshotId });
      const enrichedJobs = await researchCompensationAssessments(jobs, {
        event, nodeId, requestId, signal, careerInputs, salaryCareerSnapshotId,
      });
      logger.info(`[Jobs][${nodeId}] Board compensation completed: ${enrichedJobs.length} job(s) in ${Date.now() - startedAt}ms`);
      return { success: true, jobs: enrichedJobs };
    } catch (error) {
      telemetry.compensation = signal?.aborted
        ? { ...telemetry.compensation, ts: Date.now(), stopped: true, stopCause: error?.cancelCause || signal.reason?.cancelCause || null }
        : { ...telemetry.compensation, ts: Date.now(), error: true, errorCode: error?.code || null };
      logger.warn(`[Jobs][${nodeId}] Board compensation ${signal?.aborted ? 'cancelled' : 'failed'} after ${Date.now() - startedAt}ms`);
      throw error;
    } finally {
      // Renderer-injected per-origin residence context must never become card
      // or canvas data after it has served its one board-stage purpose.
      for (const job of jobs) { delete job?.compensationSearchCountry; }
    }
  });

  // Jobs a Board's own preferences pass that their Search never scored. Their
  // scores live on the Board, so the Search's result and scoring snapshot stay.
  handleSafe('score-board-preference-jobs', async (_event, { jobs, careerSnapshotId, nodeId } = {}, signal) => {
    if (!Array.isArray(jobs)) throw new Error('Board preference scoring requires a jobs array.');
    if (jobs.length === 0) return { success: true, scoredJobs: [] };
    const { scored, failed } = await scoreRowsOnCareerRecord({ jobs, careerSnapshotId, nodeId, signal, callScore: runScoreBatch, runGapReview,
      readPinned: resolvePinnedScoringInputForHandler, attemptKind: 'board-preferences' });
    const unscored = failed.map(job => buildScoredJob(job, null, { fallbackScore: UNSCORED_FALLBACK_SCORE, allNull: false }));
    // A new score is for this career version; drop any record of an earlier one.
    return { success: true, scoredJobs: [...scored, ...unscored].map((row) => {
      const next = { ...row, careerSnapshotId };
      delete next.scoredCareerSnapshotId;
      return next;
    }) };
  });

  // ── Board research for jobs at or above the fit threshold ────────────────
  // The Board's official-posting stage has already looked up the eligible rows.
  // This stage finishes what used to run before scoring, for those rows only:
  // listing recheck, official dedup, closed-listing settlement, one rescore when
  // official text materially differs, and deferred company research. Rows below
  // the threshold pass through untouched; a confirmed-closed one is reported for
  // removal. Indexes are into the request, so the renderer can keep protected cards.
  handleSafe('settle-board-research', async (event, { jobs, nodeId, manualAiRunId, officialLookups = 0, researchRemovals = [] } = {}, signal) => {
    if (!Array.isArray(jobs)) throw new Error('Board research requires a jobs array.');
    const telemetry = getScopedJobsTelemetry();
    const rows = jobs.slice();
    const counts = { ...summarizeResearchEligibility(rows), officialLookups: Math.max(0, Number(officialLookups) || 0),
      livenessVisited: 0, livenessRechecked: 0, livenessStillPending: 0, officialDuplicatesDropped: 0, closedDropped: 0,
      belowFitClosedDropped: 0, rescoreAttempted: 0, rescoreChanged: 0, rescoreFellBelow: 0, rescoreFailed: 0,
      preferenceRows: 0, preferenceRequests: 0, preferenceFiltered: 0, preferenceFailed: 0, preferenceReused: 0,
      preferenceReusedOlderThanDays: REUSED_REMOVAL_REPORT_DAYS, preferenceReusedOlder: 0, preferenceByRule: {} };
    telemetry.boardResearch = { ts: Date.now(), ...counts };
    const now = Date.now();
    const dropped = new Map();
    try {
    const eligibleIndexes = () => rows.flatMap((job, index) => (!dropped.has(index) && isResearchEligible(job) ? [index] : []));

    // Company research already removed this job in an earlier build of the same
    // listings: it owes no further check while that research is still current
    // (the company-research cache's age limit). An expired one is researched again.
    const removedEarlier = new Set(Array.isArray(researchRemovals) ? researchRemovals : []);
    for (const index of eligibleIndexes()) {
      const assessment = removedEarlier.has(index) ? rows[index]?.preferenceAssessment : null;
      if (assessment?.status !== 'filtered' || !companyResearchStillCurrent(assessment, now)) continue;
      dropped.set(index, 'preference-filtered');
      counts.preferenceReused += 1;
      if (now - Date.parse(assessment.evaluatedAt) > REUSED_REMOVAL_REPORT_DAYS * DAY_MS) counts.preferenceReusedOlder += 1;
      countRemovalRules(counts.preferenceByRule, assessment);
    }

    if (eligibleIndexes().some(index => normalizeListingLiveness(rows[index]?.listingLiveness)?.verdict === 'pending')) {
      const indexes = eligibleIndexes();
      const recheck = await recheckPendingListings(indexes.map(index => rows[index]), { signal,
        createProbe: dependencies.createListingLivenessProbe || createListingLivenessProbe,
        createSession: () => createListingLivenessSearchSession({
          callText: callListingLiveness, calibrationStore: listingLivenessCalibrationStore, signal, nodeId, manualAiRunId,
          abortError: nodeCancellationError,
        }) });
      indexes.forEach((index, position) => { rows[index] = recheck.rows[position]; });
      counts.livenessVisited = recheck.visited;
      counts.livenessRechecked = recheck.rechecked;
      counts.livenessStillPending = recheck.stillPending;
    }

    // A page on an ATS host is the employer's own listing authority, so its
    // AI-confirmed close needs no further check.
    for (const index of eligibleIndexes()) {
      const row = rows[index];
      const evidence = readListingEvidence(row);
      if (row?.listingLiveness?.verdict === 'closed' && row.listingLiveness.basis === 'ai' && evidence?.finalHostClass === 'ats'
        && !officialPostingOutranksClosedPage(row, evidence?.finalUrl)) {
        dropped.set(index, 'closed');
        counts.closedDropped += 1;
      }
    }

    // First copy wins the official dedup, so the best score goes first.
    const byScore = eligibleIndexes().sort((a, b) => rows[b].matchScore - rows[a].matchScore || a - b);
    const positionOfRow = new Map(byScore.map(index => [rows[index], index]));
    for (const { kept: winner, dropped: row } of officialPostingDedup(byScore.map(index => rows[index])).dropped) {
      dropped.set(positionOfRow.get(row), 'official-duplicate');
      counts.officialDuplicatesDropped += 1;
      // The kept row now stands for the dropped one too, so it takes the
      // earlier applied-listing check (or none). Mutated in place: later
      // stages find rows by identity through positionOfRow.
      foldAppliedCheckInto(winner, [winner, row]);
    }

    const settled = await settleBoardClosedRowsForHandler(eligibleIndexes().map(index => rows[index]), {
      requireSemantic: true, researchDeferred: true, scoreSafe: hasResolvedJobDescription,
    });
    for (const { row } of settled.dropped) {
      dropped.set(positionOfRow.get(row), 'closed');
      counts.closedDropped += 1;
    }
    rows.forEach((job, index) => {
      // A live employer page outranks the board's closed verdict at any score.
      if (classifyResearchEligibility(job) === RESEARCH_ELIGIBILITY.belowThreshold && listingStateRank(job) === 4
        && !['found', 'link-only'].includes(normalizeOfficialPosting(job?.officialPosting)?.outcome)) {
        dropped.set(index, 'below-fit-closed');
        counts.belowFitClosedDropped += 1;
      }
    });

    await rescoreMaterialOfficialText({ rows, indexes: eligibleIndexes(), counts, nodeId, signal,
      callScore: runScoreBatch, runGapReview, readPinned: resolvePinnedScoringInputForHandler });

    const pendingPreference = eligibleIndexes().filter(index => rows[index]?.preferenceAssessment?.companyResearchPending);
    if (pendingPreference.length) {
      counts.preferenceRows = pendingPreference.length;
      try {
        // Criteria are researched against the official employer, not a recruiter that posted the job.
        const researched = await researchDeferredJobPreferences({ jobs: await officialPostingConsumerJobs(pendingPreference.map(index => rows[index])),
          signal, callText: callLLMText, callRaw: callLLMRaw,
          companyResearchPipelineEligible: !(await durableRunHasAnyTask(manualAiRunId, ['job-preference-research-batch-assessment'], { batchTotal: 'present' })) });
        counts.preferenceRequests = researched.requests;
        pendingPreference.forEach((index, position) => {
          rows[index] = restoreOfficialPostingConsumerIdentity(researched.jobs[position]);
          if (rows[index].preferenceAssessment.status === 'filtered') {
            dropped.set(index, 'preference-filtered');
            counts.preferenceFiltered += 1;
            countRemovalRules(counts.preferenceByRule, rows[index].preferenceAssessment);
          }
        });
      } catch (error) {
        if (signal?.aborted) throw signal.reason || error;
        // Unverified stays unverified: the job remains visible and says so.
        counts.preferenceFailed = pendingPreference.length;
        logger.warn(`[Jobs][${nodeId}] Deferred company research failed: ${error?.code || error?.name || 'Error'}`);
      }
    }
    telemetry.boardResearch = { ts: Date.now(), ...counts };
    logger.info(`[Jobs][${nodeId}] Board research: ${counts.eligible}/${counts.total} at or above ${counts.minFitScore}, ${dropped.size} removed`);
    return { success: true, jobs: rows, dropped: [...dropped].map(([index, reason]) => ({ index, reason })), counts };
    } catch (error) {
      telemetry.boardResearch = signal?.aborted
        ? { ts: Date.now(), ...counts, stopped: true, stopCause: error?.cancelCause || signal.reason?.cancelCause || null }
        : { ts: Date.now(), ...counts, error: true, errorCode: error?.code || null };
      throw error;
    }
  }, { captureListingLiveness: true });

  // ── Confirm near-identical multi-location postings ───────────────────────
  // The renderer has already excluded preference-filtered rows before this
  // Board-stage call. The shared helper repeats that gate defensively and
  // queues only deterministic ≥75% wording candidates through the existing
  // automatic handoff pool. A false/unclear verdict leaves both cards intact.
  handleSafe('confirm-job-location-consolidations', async (event, { jobs, nodeId, manualAiRunId } = {}, signal) => {
    if (!Array.isArray(jobs)) throw new Error('Job location consolidation requires a jobs array.');
    const postingJob = await officialPostingConsumerMap(jobs);
    const result = await confirmSimilarJobLocationPairs(jobs, {
      postingJob,
      signal,
      callText: callLLMText,
      memo: locationPairMemo,
      onProgress: ({ completed, total, batch, batchTotal }) => {
        logger.info(`[Jobs][${nodeId}] Location consolidation confirmation ${completed}/${total} pair(s), batch ${batch}/${batchTotal}`);
        try {
          event.sender?.send('job-location-consolidation-progress', {
            nodeId, manualAiRunId, completed, total, batch, batchTotal,
          });
        } catch { /* progress is display-only; the confirmation result owns the operation */ }
      },
    });
    if (result.candidateCount > 0) {
      logger.info(`[Jobs][${nodeId}] Location consolidation confirmed ${result.confirmedPairIds.length}/${result.candidateCount} similar pair(s) across ${result.batchCount} handoff batch(es)${result.reusedCount ? `, ${result.reusedCount} answered earlier` : ''}`);
    }
    return result;
  });

  // ── Bucket scored jobs into the results taxonomy ──────────────────────────
  // Runs after score-jobs. The results hierarchy is THREE levels — fit score →
  // salary range → job role → cards. Fit-score bands are fixed to
  // the scorer's rubric; the model creates salary ranges and consolidates the
  // per-job careerDirection guesses into clean role names. The strict indexed
  // contract and the local backstop both require complete assignments before
  // renderer placement; a partial taxonomy never becomes a plausible board.
  //
  // `insert` adds new jobs to the grouping already on screen instead of
  // planning one: { keptRoles (the shown role per job, null for a new job),
  // roleNames (the role groups still in view), salaryRanges (the saved ones) }.
  // Shown jobs keep their group; only the new ones are classified.
  handleSafe('bucket-jobs', async (event, { jobs, nodeId, insert = null }, signal) => {
    const telemetry = getScopedJobsTelemetry();
    const inserting = Array.isArray(insert?.keptRoles);
    // What the insert did, for the report (counts only); null for a planned taxonomy.
    let insertReceipt = null;
    logger.info(inserting
      ? `[Jobs][${nodeId}] Adding ${insert.keptRoles.filter(role => !role).length} new job(s) to the shown grouping of ${jobs.length} (no re-plan)`
      : `[Jobs][${nodeId}] Bucketing ${jobs.length} jobs into fit-score/salary/role taxonomy`);
    recordJobsBoardScope(nodeId, event.sender?.id ?? null);
    telemetry.bucketing = { ts: Date.now(), input: jobs.length, roleCount: 0,
      placed: 0, missing: jobs.length, duplicated: 0, taxonomyStage: 'planning' };
    // This handler returns a taxonomy only; its local shadows never replace rows.
    const provider = NON_API_AI_TRANSPORT;
    const bucketMeta = {}; // populated with the model that actually served a taxonomy stage
    let taxonomyProgress = { stage: 'planning', completedBatches: 0, batchCount: 0, chunkSize: 0, vocabularySize: 0, representativeCount: 0, plannedAssignments: 0, classifiedAssignments: 0 };
    let result;
    try {
      jobs = await officialPostingConsumerJobs(jobs);
      const taxonomyOptions = {
        signal,
        meta: bucketMeta,
        callText: callLLMText,
        onProgress: (progress) => {
          // Keep only a bounded current-stage receipt; complete taxonomy data
          // remains in the validated final result, never a partial board.
          taxonomyProgress = {
            stage: progress.stage,
            completedBatches: progress.completedBatches,
            batchCount: progress.batchCount,
            chunkSize: progress.chunkSize || 0,
            vocabularySize: progress.vocabularySize || 0,
            representativeCount: progress.representativeCount || 0,
            plannedAssignments: progress.plannedAssignments || 0,
            classifiedAssignments: progress.classifiedAssignments || 0,
          };
          telemetry.bucketing = { ...telemetry.bucketing, ts: Date.now(), taxonomyStage: taxonomyProgress.stage,
            taxonomyChunksCompleted: taxonomyProgress.completedBatches, taxonomyChunkCount: taxonomyProgress.batchCount,
            taxonomyChunkSize: taxonomyProgress.chunkSize, taxonomyVocabularySize: taxonomyProgress.vocabularySize,
            taxonomyRepresentativeCount: taxonomyProgress.representativeCount,
            taxonomyPlannedAssignments: taxonomyProgress.plannedAssignments,
            taxonomyClassifiedAssignments: taxonomyProgress.classifiedAssignments };
          // A plan is always the first manual handoff; classifier chunks are
          // discovered only after it returns.  Label the 0/0 planning receipt
          // explicitly so it cannot look like a zero-job classification run.
          const classifierChunks = `${progress.completedBatches}/${progress.batchCount ?? '?'} classifier chunk(s)`;
          const detail = progress.stage === 'planning'
            ? '; awaiting the global plan to determine whether classifier work is needed'
            : progress.stage === 'planned'
              ? `; all ${progress.processed}/${progress.total} job(s) assigned by the bounded plan — no classifier handoff needed`
              : '';
          logger.info(`[Jobs][${nodeId}] Taxonomy ${progress.stage}: ${classifierChunks}, ${progress.processed}/${progress.total} job(s)${detail}`);
        },
      };
      result = inserting
        ? await runBoardTaxonomyInsert(jobs, { ...taxonomyOptions, keptRoles: insert.keptRoles, roleNames: insert.roleNames, salaryRanges: insert.salaryRanges })
        : await runBoardTaxonomy(jobs, taxonomyOptions);
      if (inserting) {
        const done = result?.insert || {};
        insertReceipt = {
          kept: Number(done.kept) || 0, added: Number(done.added) || 0, belowBar: Number(done.belowBar) || 0,
          joinedShown: Number(done.joinedShown) || 0,
          startedRoleCount: Array.isArray(done.startedRoles) ? done.startedRoles.length : 0,
          shownRoleCount: Array.isArray(insert.roleNames) ? insert.roleNames.length : 0,
        };
        logger.info(`[Jobs][${nodeId}] Added to the shown grouping: ${insertReceipt.added} new job(s), ${insertReceipt.joinedShown} joined a shown group, ${insertReceipt.startedRoleCount} new group(s), ${insertReceipt.belowBar} below the fit bar; ${insertReceipt.kept} kept in place`);
      }
    } catch (err) {
      // A provider failure aborts Combine. Record why it failed, but never
      // manufacture a deterministic taxonomy or let the caller create a board
      // from a failed generation attempt. An ABORT isn't a provider failure —
      // don't stamp a spurious failure; just propagate.
      if (!signal?.aborted) {
        telemetry.bucketing = {
          ts: Date.now(),
          input: jobs.length,
          roleCount: 0,
          placed: 0,
          missing: jobs.length,
          duplicated: 0,
          model: bucketMeta.model || null,
          models: bucketMeta.models || (bucketMeta.model ? [bucketMeta.model] : []),
          fallback: bucketMeta.fallback || null,
          fallbacks: bucketMeta.fallbacks || (bucketMeta.fallback ? [bucketMeta.fallback] : []),
          strategy: 'bounded-plan-chunks',
          ...(inserting ? { strategy: 'insert-shown-groups', insert: insertReceipt } : {}),
          taxonomyStage: taxonomyProgress.stage,
          taxonomyChunksCompleted: taxonomyProgress.completedBatches,
          taxonomyChunkCount: taxonomyProgress.batchCount,
          taxonomyChunkSize: taxonomyProgress.chunkSize,
          taxonomyVocabularySize: taxonomyProgress.vocabularySize,
          taxonomyRepresentativeCount: taxonomyProgress.representativeCount,
          taxonomyPlannedAssignments: taxonomyProgress.plannedAssignments,
          taxonomyClassifiedAssignments: taxonomyProgress.classifiedAssignments,
          blocked: false,
          provider,
          capability: JOB_BOARD_GENERATION_CAPABILITY,
          errorCode: err?.code || null,
          error: err?.message || String(err),
        };
      }
      throw err;
    }

    // The schema enforces positional coverage, but do not let the sanitizer
    // recover a malformed provider response into a board. A Combine is atomic:
    // every selected job needs exactly one usable model-owned role before any
    // salary/label normalization can proceed.
    const rawRoleShape = inspectJobBoardRoleByIndex(result?.roleByIndex, jobs.length);
    const normalizedRoleByIndex = normalizeJobBoardRoleByIndex(result?.roleByIndex, jobs.length);
    const roleTaxonomy = validateJobBoardRoleTaxonomy(normalizedRoleByIndex, jobs.length);
    const modelRoles = rolesFromRoleByIndex(normalizedRoleByIndex, jobs.length);
    const rawRoleCoverage = roleCoverage(modelRoles, jobs.length);
    const malformedRoleShape = rawRoleShape.missingCount > 0
      || rawRoleShape.blankCount > 0
      || rawRoleShape.nonStringCount > 0
      || rawRoleShape.extraCount > 0;
    const incompleteRoleTaxonomy = malformedRoleShape
      || !roleTaxonomy.valid
      || rawRoleCoverage.roleCount === 0
      || rawRoleCoverage.placed !== jobs.length
      || rawRoleCoverage.missing !== 0
      || rawRoleCoverage.duplicated !== 0
      || rawRoleCoverage.invalid !== 0
      || rawRoleCoverage.malformedNames !== 0;
    if (incompleteRoleTaxonomy) {
      let reason;
      if (malformedRoleShape) {
        reason = `roleByIndex ${rawRoleShape.type} supplied ${rawRoleShape.receivedCount}/${jobs.length} required entries (${rawRoleShape.blankCount} blank, ${rawRoleShape.nonStringCount} non-string, ${rawRoleShape.extraCount} extra)`;
      } else if (!roleTaxonomy.valid) {
        reason = roleTaxonomy.reason;
      } else {
        reason = `${rawRoleCoverage.placed}/${jobs.length} usable role assignments`;
      }
      const error = invalidJobBoardTaxonomyError(reason, provider);
      const affectedIndices = [...new Set([
        ...rawRoleShape.missingIndices,
        ...rawRoleShape.blankIndices,
        ...rawRoleShape.nonStringIndices,
        ...rawRoleCoverage.missingIndices,
      ])].slice(0, 5);
      telemetry.bucketing = {
        ts: Date.now(),
        input: jobs.length,
        roleCount: rawRoleCoverage.roleCount,
        placed: rawRoleCoverage.placed,
        missing: rawRoleCoverage.missing,
        duplicated: rawRoleCoverage.duplicated,
        missingIndices: rawRoleCoverage.missingIndices,
        modelRoleCoverage: rawRoleCoverage,
        roleShape: rawRoleShape,
        failureSamples: affectedIndices.map(index => ({
          index,
          title: jobs[index]?.title || '',
          source: jobs[index]?.source || '',
          suggestedDirection: jobs[index]?.careerDirection || '',
        })),
        model: bucketMeta.model || null,
        models: bucketMeta.models || (bucketMeta.model ? [bucketMeta.model] : []),
        fallback: bucketMeta.fallback || null,
        fallbacks: bucketMeta.fallbacks || (bucketMeta.fallback ? [bucketMeta.fallback] : []),
        strategy: 'bounded-plan-chunks',
        ...(inserting ? { strategy: 'insert-shown-groups', insert: insertReceipt } : {}),
        taxonomyStage: taxonomyProgress.stage,
        taxonomyChunksCompleted: taxonomyProgress.completedBatches,
        taxonomyChunkCount: taxonomyProgress.batchCount,
        taxonomyChunkSize: taxonomyProgress.chunkSize,
        taxonomyVocabularySize: taxonomyProgress.vocabularySize,
        taxonomyRepresentativeCount: taxonomyProgress.representativeCount,
        taxonomyPlannedAssignments: taxonomyProgress.plannedAssignments,
        taxonomyClassifiedAssignments: taxonomyProgress.classifiedAssignments,
        blocked: false,
        provider,
        capability: JOB_BOARD_GENERATION_CAPABILITY,
        errorCode: error.code,
        error: error.message,
      };
      logger.warn(`[Jobs][${nodeId}] Job Board generation rejected malformed role taxonomy: ${reason}`);
      throw error;
    }
    // Schema validation guarantees positional coverage, not useful labels or
    // salary semantics. Capture model quality before canonicalization/recovery
    // so salary-bound repairs remain visible in diagnostics.
    const modelRoleCoverage = rawRoleCoverage;
    // With a complete role partition verified above, sanitization is limited to
    // canonical labels and salary ranges; it cannot turn a provider failure
    // into renderer-created role assignments.
    const sanitized = sanitizeJobTaxonomy({ ...result, roles: modelRoles }, jobs.length, jobs.map(j => j.salary), jobs);
    result = sanitized;
    const repairedRoleCoverage = roleCoverage(result?.roles, jobs.length);
    if (sanitized.repairs.length > 0) {
      logger.warn(`[Jobs][${nodeId}] Taxonomy repairs: ${sanitized.repairs.join('; ')}`);
    }
    // `likelihoodBands` is the persisted legacy field name. Its labels and
    // semantics are hiring-fit bands, not likelihood forecasts.
    const bandCount = result.likelihoodBands.length;
    const rangeCount = result.salaryRanges.length;
    const roleCount = result.roles.length;
    logger.info(`[Jobs][${nodeId}] Taxonomy: ${bandCount} hiring-fit band(s), ${rangeCount} salary range(s), ${roleCount} role(s)`);

    // The raw model defect is what needs investigation; the repaired coverage
    // independently verifies that no card was lost while making it renderable.
    if (modelRoleCoverage.missing > 0 || modelRoleCoverage.duplicated > 0 || modelRoleCoverage.invalid > 0 || modelRoleCoverage.malformedNames > 0) {
      logger.warn(
        `[Jobs][${nodeId}] Model role partition defect: ${modelRoleCoverage.placed}/${jobs.length} valid named placement(s) ` +
        `(${modelRoleCoverage.structuralPlaced} structurally claimed); ${modelRoleCoverage.unassigned} omitted, ` +
        `${modelRoleCoverage.malformedNameIndices.length} under malformed name(s), ${modelRoleCoverage.duplicated} duplicated, ` +
        `${modelRoleCoverage.invalid} invalid index(es) ` +
        `→ repaired ${repairedRoleCoverage.placed}/${jobs.length} placed`
      );
    }
    if (repairedRoleCoverage.missing > 0 || repairedRoleCoverage.duplicated > 0 || repairedRoleCoverage.invalid > 0) {
      logger.warn(
        `[Jobs][${nodeId}] Taxonomy repair coverage gap: ${repairedRoleCoverage.placed}/${jobs.length} placed, ` +
        `${repairedRoleCoverage.missing} missing, ${repairedRoleCoverage.duplicated} duplicated, ${repairedRoleCoverage.invalid} invalid`
      );
    }

    // Per-level breakdown so a bug report can judge whether the AI taxonomy is
    // sensible without reconstructing the tree from raw node diagnostics. Band
    // counts are deterministic — placed by THE SAME normalizeBands/placeBand the
    // renderer uses (buildJobTree.js), so this funnel can never silently report
    // different band counts than the canvas shows.
    const bands = normalizeBands(result.likelihoodBands);
    const { real: realRanges, unspecified } = normalizeRanges(result.salaryRanges);
    const bandCounts = new Map();
    if (bands.length) for (const j of jobs) {
      const lbl = placeBand(j.matchScore, bands)?.label || 'Match';
      bandCounts.set(lbl, (bandCounts.get(lbl) || 0) + 1);
    }
    const bandSummary = bands.map(b => ({ label: b.label, count: bandCounts.get(b.label) || 0 }));
    const salaryRangeLabels = (result?.salaryRanges || []).map(r => r.label).filter(Boolean);
    // Deterministic placement counts for the SECOND tree level, mirroring
    // bandSummary above. Bands and roles both reported how many jobs landed in
    // each; salary ranges reported labels only, so the one level whose buckets
    // the model invents had no realized shape in the report — its counts could
    // only be reconstructed from the bounded taxonomy placement audit. Uses the
    // same placeRange the renderer uses, so it can never disagree with the canvas.
    const rangeCounts = new Map();
    for (const j of jobs) {
      const label = placeRange(parseSalaryToNumeric(j.salary), realRanges, unspecified)?.label || 'Unspecified';
      rangeCounts.set(label, (rangeCounts.get(label) || 0) + 1);
    }
    const salaryRangeSummary = salaryRangeLabels.map(label => ({ label, count: rangeCounts.get(label) || 0 }));
    const roleSummary = (result?.roles || []).map((role) => {
      const idxs = (role?.jobIndices || []).filter(i => Number.isInteger(i) && i >= 0 && i < jobs.length);
      return {
        name: role?.name || 'Other',
        count: idxs.length,
        sampleTitles: idxs.slice(0, 3).map(i => jobs[i]?.title).filter(Boolean),
      };
    }).sort((a, b) => b.count - a.count);
    const roleByIndex = new Map();
    for (const role of result.roles) for (const index of role.jobIndices) {
      if (!roleByIndex.has(index)) roleByIndex.set(index, role.name);
    }
    // Keep this bounded trace focused. Reserve space for anomalous salary rows
    // even when they occur late, then fill the remaining slots in original order.
    const taxonomyAuditLimit = 20;
    const anomalyIndices = jobs
      .map((job, index) => salaryRangeAnomaly(job.salary) ? index : -1)
      .filter(index => index >= 0)
      .slice(0, 8);
    const taxonomyAuditIndices = new Set(anomalyIndices);
    for (let index = 0; index < jobs.length && taxonomyAuditIndices.size < taxonomyAuditLimit; index += 1) {
      taxonomyAuditIndices.add(index);
    }
    const taxonomyAudit = [...taxonomyAuditIndices].sort((a, b) => a - b).map((index) => {
      const job = jobs[index];
      const annualSalary = parseSalaryToNumeric(job.salary);
      const salaryAnomaly = salaryRangeAnomaly(job.salary);
      const band = placeBand(job.matchScore, bands);
      const range = placeRange(annualSalary, realRanges, unspecified);
      return {
        index,
        title: String(job.title || '').slice(0, 120),
        source: String(job.source || '').slice(0, 40),
        rawSalary: String(job.salary || '').slice(0, 160),
        annualSalary,
        salaryAnomaly,
        salaryRangeMetadata: salaryRangeMetadata(job.salary),
        // Where in the description that salary text came from. A raw value can be
        // perfectly well-formed and still be the WRONG NUMBER — one run recorded
        // "$346,104.00 per year" for a support role because that was an equity
        // grant ceiling, and the audit had no way to show it: the raw text alone
        // looked like a clean parse. The surrounding prose is what makes that
        // falsifiable without reopening the local scrape snapshot.
        salaryContext: salaryContextFor(job),
        // `likelihood` remains only for report compatibility. New diagnostics
        // consume fitBand so this cannot be read as a hiring forecast.
        fitBand: band?.label || 'Hiring fit',
        likelihood: band?.label || 'Hiring fit',
        salaryRange: range?.label || 'Unspecified',
        role: roleByIndex.get(index) || 'Other',
      };
    });

    telemetry.bucketing = {
      ts: Date.now(),
      input: jobs.length,
      roleCount: repairedRoleCoverage.roleCount,
      placed: repairedRoleCoverage.placed,
      missing: repairedRoleCoverage.missing,
      duplicated: repairedRoleCoverage.duplicated,
      missingIndices: repairedRoleCoverage.missingIndices,
      // Semantic quality of the exact AI response, before deterministic
      // recovery. Kept separately so `missing: 0` never hides a model failure.
      modelRoleCoverage,
      repairedRoleCoverage,
      bandSummary,
      salaryRangeLabels,
      salaryRangeSummary,
      roleSummary,
      taxonomyAudit,
      taxonomyAuditOmitted: Math.max(0, jobs.length - taxonomyAudit.length),
      taxonomyRepairs: sanitized.repairs,
      model: bucketMeta.model || null,
      models: bucketMeta.models || (bucketMeta.model ? [bucketMeta.model] : []),
      fallback: bucketMeta.fallback || null,
      fallbacks: bucketMeta.fallbacks || (bucketMeta.fallback ? [bucketMeta.fallback] : []),
      strategy: 'bounded-plan-chunks',
      ...(inserting ? { strategy: 'insert-shown-groups', insert: insertReceipt } : {}),
      taxonomyStage: 'complete',
      // `sanitizeJobTaxonomy` intentionally returns only the renderer-facing
      // tree, so orchestration metadata must come from the last bounded-run
      // progress receipt. Reading it from `result` after sanitization made a
      // successful 6/6 run report "classification not started" with max ?.
      taxonomyChunksCompleted: taxonomyProgress.completedBatches,
      taxonomyChunkCount: taxonomyProgress.batchCount,
      taxonomyChunkSize: taxonomyProgress.chunkSize,
      taxonomyVocabularySize: taxonomyProgress.vocabularySize,
      taxonomyRepresentativeCount: taxonomyProgress.representativeCount,
      taxonomyPlannedAssignments: taxonomyProgress.plannedAssignments,
      taxonomyClassifiedAssignments: taxonomyProgress.classifiedAssignments,
      blocked: false,
      provider,
      capability: JOB_BOARD_GENERATION_CAPABILITY,
      errorCode: null,
      error: null,
    };
    return {
      // Kept for persisted boards and renderer compatibility; values are
      // hiring-fit bands (see fitBand in the diagnostics above).
      likelihoodBands: result?.likelihoodBands || [],
      salaryRanges: result?.salaryRanges || [],
      roles: result?.roles || [],
    };
  });
}
