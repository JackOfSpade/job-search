// What the Job Search card does with jobs it already holds: re-scoring them, and
// closing their history when the card is deleted.
import { HANDOFF_CONCURRENCY, mapAutomaticHandoffs } from '../../../../../shared/src/utils/handoffScheduler.js';
import { JOB_SCORING_CONTRACT } from '../../../../../shared/src/utils/jobScoringContract.js';
import { JOB_SEARCH_TEST_MODE } from '../../../../../shared/src/utils/jobSourceScope.js';
import { enrichDiceDescriptions } from '../../extractors/apiExtractors.js';
import { logger } from '../../../../../shared/electron/logger.js';
import { JOB_COMPENSATION_EVIDENCE_BATCH_SCHEMA, JOB_LOCATION_RESOLUTION_SCHEMA, JOB_QUERY_GENERATION_SCHEMA, JOB_SCORING_SCHEMA, ROLE_FAMILY_EXPERIENCE_BANDS_BATCH_SCHEMA } from '../../../../../shared/electron/ipc/aiSchemas.js';
import { CAREER_TRANSCRIPTION_POLICY_DIGEST } from '../../../../../shared/electron/ipc/careerSnapshot.js';
import { refreshDiceTeaserRows } from '../diceTeaserRefresh.js';
import { getCurrentIpcRequestContext } from '../../../../../shared/electron/ipc/ipcUtils.js';
import { MAX_JOB_ANALYSIS_ARTIFACT_BYTES } from '../../../../../shared/electron/ipc/jobAnalysisArtifactLimits.js';
import { currentJobAnalysisOperationAuthority, jobAnalysisOperationAuthorityReceipt } from '../../../../../shared/electron/ipc/jobAnalysisOperationAuthorityStore.js';
import { buildScoredJob } from '../../../../../shared/electron/ipc/jobBatchReconcile.js';
import { summarizeFitCalibration } from '../../../../../shared/electron/ipc/jobFitAssessment.js';
import { JOB_GAP_REVIEW_BATCH_SIZE, JOB_GAP_REVIEW_SCHEMA, JOB_GAP_REVIEW_TASK, summarizeGapReviews } from '../../../../../shared/electron/ipc/jobGapReview.js';
import { createJobScoreReuseStore, jobScoreReuseFingerprint, mergeReusedAndScored, partitionBatchForReuse } from '../jobScoreReuse.js';
import { buildJobScoringRequestParts } from '../../../../../shared/electron/ipc/jobScoringCache.js';
import { SOURCE_HEALTH_WARNING_CODE } from '../../../../../shared/electron/ipc/jobSourceHealth.js';
import { finalizeDisplayedJobsHistory } from '../../../../../shared/electron/ipc/jobsHistory.js';
import { checkPromptFits } from '../../../../../shared/electron/ipc/llm.js';
import { NON_API_AI_TRANSPORT } from '../../../../../shared/electron/ipc/nonApiAi.js';
import { officialPostingLookupStatus } from '../../../../../shared/electron/ipc/officialPostingFields.js';
import { PERSONAL_SALARY_GUIDANCE_PROMPT, PERSONAL_SALARY_METHODOLOGY_VERSION } from '../../../../../shared/electron/ipc/personalSalaryRecommendation.js';
import { RESEARCH_ELIGIBILITY } from '../../../../../shared/electron/ipc/researchGate.js';
import { JOB_SCORE_CAP, MAX_COMPENSATION_ROWS_PER_ASSESSMENT_COHORT, RESEARCH_MIN_FIT_SCORE } from '../../../../../shared/electron/ipc/resultCaps.js';
import { buildScoringAudit, scoringAuditRowsFromBatches } from '../../../../../shared/electron/ipc/scoringAudit.js';
import { CANCEL_CAUSE_LABELS, CHECKPOINT_PRESERVING_ABORT_CAUSES, JOB_ANALYSIS_SNAPSHOT_VERSION, JobOperationSupersededError, REANALYZE_SAVED_JOBS_RECOVERY_MODE, isJobOperationSupersededError, jobAnalysisSnapshotOwner, normalizeJobAnalysisIdentifier, recordAnalysisRecoveryLifecycle, saveJobAnalysisSnapshot, snapshotCreatedAtMs } from '../../../../../shared/electron/ipc/jobs/analysisStore.js';
import { MAX_SCORING_CAREER_DATA_CHARS, PINNED_SCORING_EVIDENCE_MARKER, createScoringAttemptSignal, materializeScoringCareerEvidence } from '../../../../../shared/electron/ipc/jobs/careerInput.js';
import { JOB_BOARD_GENERATION_CAPABILITY, SCORING_HEARTBEAT_MS, UNSCORED_FALLBACK_SCORE, buildJobAnalysisSnapshot, mergeRecoveredScoreRows, officialPostingConsumerMap, planPartialScoreRecovery, prepareLiveScoringResults, runGapReviewPass, scoringPromptEnvelopeError, scoringPromptFitsEnvelope, validateJobScoringSubmission } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { ACTIVE_SOURCE_IDS, ACTIVE_SOURCE_ID_SET, ALL_SOURCE_IDS, BACKGROUND_PROVIDER_ONLY_SOURCE_IDS, BROWSER_SCRAPE_ORDER, EXACT_RESUME_PROVIDER_ONLY_SOURCE_IDS, JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, JOB_SOURCE_DISPLAY_NAMES, WALK_GUARD_WARNING_CODE, summarizeScoringInputQuality } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';
import { JOB_BOARD_TELEMETRY_CAP, RECENT_INDEED_LOGIN_MS, jobsTelemetry } from '../../../../../shared/electron/ipc/jobs/state.js';
import { recordJobsSourceScope } from '../../../../../shared/electron/ipc/jobs/telemetry.js';
import crypto from 'crypto';

export function registerSavedJobHandlers(ctx) {
  const { handleSafe, resolvePinnedScoringInputForHandler, beforeScoreSideEffect, runScoreBatch, reuseStoreDeps, runGapReview } = ctx;
  // Called only by the committed Job Search deletion path. Board/tree/card
  // removal never crosses this boundary, and callers cannot supply rows.
  handleSafe('finalize-displayed-job-history', async (_event, { canvasFilePath, nodeId } = {}) => {
    if (!canvasFilePath || !normalizeJobAnalysisIdentifier(nodeId)) return { success: false, error: 'Missing Job Search history owner.' };
    return finalizeDisplayedJobsHistory(canvasFilePath, nodeId, { deleted: true });
  });

  // ── Score Jobs Against Resume ─────────────────────────────────────────────
  handleSafe('score-jobs', async (event, { jobs, profile, careerData, careerSnapshotId, nodeId, jobPreferences, jobPreferencePlan, preferenceEvaluation, preferenceCandidatePool, operationAuthority, snapshotContext, manualAiRecoveryMode, manualAiRunId } = {}, signal) => {
    const analysisRevisionId = manualAiRecoveryMode === REANALYZE_SAVED_JOBS_RECOVERY_MODE
      ? normalizeJobAnalysisIdentifier(snapshotContext?.analysisRevisionId)
        || normalizeJobAnalysisIdentifier(manualAiRunId)
      : null;
    const scoringAuthority = jobAnalysisOperationAuthorityReceipt(operationAuthority);
    // No scorer/handoff may start on a renderer-only or superseded capability.
    // A later save check is necessary too, but it cannot undo an expensive
    // manual task already dispatched under stale career evidence.
    if (!scoringAuthority || scoringAuthority.semanticBase.careerSnapshotId !== careerSnapshotId
      || !nodeId || !await currentJobAnalysisOperationAuthority({ canvasFilePath: snapshotContext?.canvasFilePath, hubId: nodeId, ...scoringAuthority })) {
      return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before scoring started.' };
    }
    // A snapshot id is an authority boundary, not display metadata.  Never
    // score a renderer-provided raw upload after that id exists: re-read the
    // immutable approved record and use only its approved projection.  Legacy
    // calls without an id keep the historical bounded raw-text path below.
    const pinnedScoringInput = await resolvePinnedScoringInputForHandler({ careerSnapshotId, profile, careerData });
    const scoringIsCurrent = async () => currentJobAnalysisOperationAuthority({
      canvasFilePath: snapshotContext?.canvasFilePath,
      hubId: nodeId,
      ...scoringAuthority,
    });
    let scoringSuperseded = false;
    const assertScoringCurrent = async () => {
      if (await scoringIsCurrent()) return;
      scoringSuperseded = true;
      throw new JobOperationSupersededError();
    };
    // The immutable projection read is an await boundary.  A newer operation
    // may claim the hub while it is being read, so do not even paint telemetry
    // or build a recoverable snapshot from the old projection afterwards.
    if (!await scoringIsCurrent()) {
      return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded while its pinned snapshot was being read.' };
    }
    await beforeScoreSideEffect({ phase: 'after-pinned-scoring-input', nodeId, careerSnapshotId, operationAuthority: scoringAuthority });
    if (!await scoringIsCurrent()) {
      return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before scoring side effects.' };
    }
    const scoringProfile = pinnedScoringInput.profile;
    const scoringCareerData = pinnedScoringInput.careerData;
    // Scoring reads the scraped listing. A row already holding an official
    // posting from an older run keeps that view, so its accepted batches replay.
    // Older retryable lookups and pending listings wait for the Board's research
    // stage, which takes them only at or above the threshold.
    const rawScoringJobs = Array.isArray(jobs) ? jobs : [];
    // A direct re-score (e.g. the Board's saved-job scoring) skips the search
    // pipeline, so Dice rows still carry the list API's short teaser. Refresh
    // them before the official-posting map and scoring run.
    const diceRefresh = await refreshDiceTeaserRows(rawScoringJobs, { enrich: enrichDiceDescriptions, signal });
    const scoringJobs = diceRefresh.jobs;
    if (diceRefresh.attempted > 0) {
      logger.info(`[Jobs][${nodeId}] Refreshed ${diceRefresh.attempted} Dice teaser description(s) before scoring: ${diceRefresh.lengthened} lengthened`);
    }
    await assertScoringCurrent();
    if (jobsTelemetry.search?.runId === snapshotContext?.runId) {
      jobsTelemetry.search.officialLookupsIncomplete = scoringJobs.filter(job => job?.officialPosting
        && officialPostingLookupStatus(job.officialPosting).retryable).length;
    }
    const postingJob = await officialPostingConsumerMap(scoringJobs);
    await assertScoringCurrent();
    const { role, gathered, toScore, cappedForBudget, scoringBatches, slimBatch, cachedPrefix: snapshotCachedPrefix, snapshot } =
      buildJobAnalysisSnapshot({
        jobs: scoringJobs, postingJob, profile: scoringProfile, careerData: scoringCareerData, careerSnapshotId, approvedScoringSnapshot: pinnedScoringInput.pinned, nodeId, jobPreferences, jobPreferencePlan, preferenceEvaluation, preferenceCandidatePool, operationAuthority,
        snapshotContext: manualAiRecoveryMode
          ? {
            ...(snapshotContext || {}),
            recoveryMode: manualAiRecoveryMode,
            ...(analysisRevisionId ? { analysisRevisionId } : {}),
          }
          : snapshotContext,
      });
    // Use the same bounded primary evidence sent to the model, with the
    // structured profile retained as a legacy fallback. This lets the
    // deterministic auditor reject citations that were not actually available
    // to the scorer, while preserving direct profile-only score requests.
    const candidateFitText = snapshot.careerData || JSON.stringify(scoringProfile || {});
    const candidateRoles = Array.isArray(scoringProfile?.workHistory) ? scoringProfile.workHistory : [];
    // Score each job against the entire approved record. Splitting jobs handles
    // batch breadth; a singleton that cannot fit stays visibly unscored.
    const cachedPrefix = materializeScoringCareerEvidence(snapshotCachedPrefix, snapshot.careerData);
    // A resumed run (same manualAiRunId) reuses the saved score rows of jobs
    // whose scoring input is byte-identical and scores only the rest (see
    // jobScoreReuse.js). Without a run id there is no scope to save rows under,
    // so every job scores exactly as before.
    const reuseRunId = getCurrentIpcRequestContext()?.manualAiRunId
      || (typeof manualAiRunId === 'string' && manualAiRunId.trim())
      || null;
    const reuseStore = createJobScoreReuseStore({
      runId: reuseRunId,
      recall: reuseStoreDeps.recall,
      remember: reuseStoreDeps.remember,
    });
    await reuseStore.load();

    const inputQuality = summarizeScoringInputQuality(toScore);
    logger.info(`[Jobs][${nodeId}] Scoring`, gathered.length, 'jobs', role ? `(target: ${role})` : '');
    // A direct re-score can enter without a fresh search-jobs call. Do not let
    // another hub's durable-history outcome ride along with that new telemetry.
    if (nodeId && jobsTelemetry.nodeId && jobsTelemetry.nodeId !== nodeId) jobsTelemetry.history = null;
    recordJobsSourceScope(nodeId, event.sender?.id ?? null);
    jobsTelemetry.scoringHeartbeat = {
      ts: Date.now(),
      active: true,
      // Job scoring is unconditionally the manual copy/paste handoff now — this
      // label is a fixed constant, not a per-run resolution. (bugReport's
      // jobsSnapshot.js keys off this exact string for its cancellation report.)
      transport: 'manual-ai-handoff',
      phase: 'preparing',
      scored: 0,
      total: toScore.length,
      batch: 0,
      batchTotal: scoringBatches.length,
      attemptSize: null,
      recoveryMode: manualAiRecoveryMode || null,
      analysisRevisionId,
      snapshotCreatedAtMs: snapshotCreatedAtMs(snapshot),
    };
    if (cappedForBudget > 0) {
      logger.info(`[Jobs][${nodeId}] Pre-rank cap: ${gathered.length} gathered → scoring top ${toScore.length} across sources (${cappedForBudget} lower-priority overflow not scored)`);
    }

    const scoredJobs = [];
    // Telemetry: a job is a "placeholder" when it was emitted with a default
    // matchScore (50) because its batch's LLM call failed or its one-shot
    // unresolved-row recovery still could not return an evidence-valid score —
    // i.e. the job was NOT genuinely analyzed. Tracking
    // this lets the bug report distinguish "15 real scores" from "15 scored,
    // 4 of them filler", which the `Scored N jobs` log line alone hides.
    let placeholderCount = 0;
    // Fresh provider rows that pass JSON Schema but omit meaningful grounded
    // requirement coverage are deliberately converted into placeholders.
    // Keep this separate from transport failures for diagnostics.
    let ungroundedScoreCount = 0;
    // Saved rows this resumed run reused instead of spending a handoff on the
    // jobs they already describe (see jobScoreReuse.js).
    let reusedScoreCount = 0;
    let failedBatches = 0;
    let batches = 0;
    // Top-level batches can wait on independent manual handoffs together.
    // `scoredJobs` remains assembled in source order after they settle, so
    // progress needs its own completed-job counter.
    let completedScoringJobCount = 0;
    // `batches` counts top-level UI work units. A structurally partial response
    // can trigger one targeted provider call for only its unresolved rows, so
    // provider-call accounting must be separate or diagnostics misleadingly
    // imply the run was one-call-per-batch.
    let providerCalls = 0;
    let partialRecoveryCalls = 0;
    let partialRecoveryRowAttempts = 0;
    // One accepted-progress scope for the whole scoring pass. Recursive
    // split/recovery attempts retain their top-level batch unit below, so a
    // single accepted batch cannot advance the display more than once.
    const scoringProgressScopeId = crypto.randomUUID();
    // Count only rows that pass the same calibration used for live cards.
    // The first scoring submission is deliberately permissive: an indexed but
    // evidence-invalid row will be retried in the targeted recovery, so it is
    // not progress yet. Split children and that recovery share their parent
    // progress unit; the transport caps their summed contributions at it.
    const measureUsableScoreProgressUnits = (value, batch) => {
      const submittedScores = Array.isArray(value?.scores)
        ? value.scores
        : Array.isArray(value)
          ? value
          : null;
      const responsePlan = planPartialScoreRecovery(submittedScores, batch.length);
      if (!responsePlan.usable) return 0;
      return prepareLiveScoringResults(responsePlan.alignedScores, batch.map(postingJob), {
        candidateText: candidateFitText,
        candidateRoles,
      }).scores.filter(Boolean).length;
    };
    // First batch-failure reason (e.g. "AI prompt too large (…chars)"), persisted
    // into telemetry so the bug report shows WHY a batch failed even after the raw
    // log line has scrolled out of the main-process ring buffer.
    let lastFailureReason = null;
    const scoringModels = new Set(); // distinct models that served the score batches
    // Always stays empty on the manual-handoff transport (there is no model
    // cascade to fall back through), kept only so the FULL report's rendering
    // shape doesn't have to special-case an absent field.
    const scoringFallbacks = [];
    try {
      if (!await scoringIsCurrent()) {
        scoringSuperseded = true;
        return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before recovery telemetry could be recorded.' };
      }
      const paths = await saveJobAnalysisSnapshot(snapshot);
      await assertScoringCurrent();
      if (paths.retired) {
        // Clear career files may arrive after this IPC started but before its
        // snapshot write acquired the lock. The renderer cancellation epoch
        // owns stopping the corresponding UI work; do not claim this stale
        // scorer durably saved career evidence in the meantime.
        logger.info(`[Jobs][${nodeId}] Ignored AI prompt snapshot for retired run ${snapshot.runId || 'unknown'}`);
        return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before scoring could be committed.' };
      } else {
        logger.info(`[Jobs][${nodeId}] Saved AI prompt snapshot to ${paths.jsonPath}`);
      }
    } catch (err) {
      if (isJobOperationSupersededError(err)) {
        return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before scoring could be committed.' };
      }
      logger.warn(`[Jobs][${nodeId}] Failed to save AI prompt snapshot:`, err);
    }

    // Score one batch → array aligned 1:1 with `batch`, each entry the job's
    // score object or null if it couldn't be scored. On a HARD batch failure
    // (transient provider error, or a pathologically large single job) we SPLIT
    // the batch and retry the halves rather than letting one bad job sink all of
    // them into filler scores — only a single job that still fails ends up null.
    // With the model's full input window available this split path is a
    // rarely-needed safety net (transient errors), not the norm.
    const scoreBatch = async (batch, context = {}) => {
      const activeCandidateText = context.candidateText ?? candidateFitText;
      const activeCachedPrefix = context.cachedPrefix ?? cachedPrefix;
      // Decide the prefix split from the normal top-level batch count, not
      // this attempt's (possibly split/recovery) size. A single-batch run
      // merges the rubric into one paste; a multi-batch run keeps it split so
      // every batch's handoff repeats the identical boilerplate a human can
      // recognize (see jobScoringCache.js) — not to protect a provider cache,
      // since every scoring call is a manual copy/paste handoff now.
      const requestParts = buildJobScoringRequestParts(
        `JOBS TO SCORE (array, indexed):\n${JSON.stringify(slimBatch(batch))}`,
        activeCachedPrefix,
        scoringBatches.length,
      );
      const envelope = scoringPromptFitsEnvelope(requestParts);
      // PROACTIVE context-window preflight: if this batch's prompt won't fit
      // what Claude can accept, split it in HALF and score the halves
      // independently BEFORE spending a doomed call. The recursion bottoms out
      // at one job.
      // Run the preflight for EVERY batch size, including a single-job batch
      // that could never be split by it. This await is the ONLY suspension
      // point between the Promise.all dispatch below and the handoff actually
      // being issued (requestNonApiAi is synchronous — it sends its IPC inside
      // the Promise executor). Gating it on `batch.length > 1` therefore let a
      // 1-job batch skip a microtask turn and jump the manual-handoff queue:
      // a historical 61-job run presented as 5, 1, 2, 3, 4. Keeping it
      // unconditional makes every batch reach the renderer after the same
      // number of turns, so the queue stays in batch order.
      let fit = null;
      try {
        await assertScoringCurrent();
        fit = await checkPromptFits(requestParts.prompt, { signal, task: 'job-scoring', hints: { itemCount: batch.length }, responseSchema: JOB_SCORING_SCHEMA, cachedPrefix: requestParts.cachedPrefix });
        await assertScoringCurrent();
      } catch (error) {
        if (isJobOperationSupersededError(error)) throw error;
        // Best-effort: a preflight hiccup must not block scoring — the reactive
        // split below still catches a real overflow.
      }
      // The local envelope is an independent hard safety check. It follows the
      // unconditional preflight so every scoring batch takes the same initial
      // async turn before it can issue a manual handoff. Split children must be
      // serial: one root slot must never fan into two concurrent handoffs.
      if (!envelope.fits) {
        if (batch.length > 1) {
          const mid = Math.ceil(batch.length / 2);
          const left = await scoreBatch(batch.slice(0, mid), context);
          const right = await scoreBatch(batch.slice(mid), context);
          return [...left, ...right];
        }
        // A single pathological listing cannot be made safe by dropping
        // approved career evidence or silently truncating the job. Keep its
        // normal unscored placeholder while every other job/page continues.
        const tooLarge = scoringPromptEnvelopeError(envelope.bytes).message;
        logger.warn(`[Jobs] ${tooLarge} Leaving this one job unscored.`);
        lastFailureReason = tooLarge;
        return [null];
      }
      // Splitting still requires more than one job. At length 1 `mid` is 1, the
      // right half is empty, and scoreBatch would recurse on the identical
      // batch forever. A single job that genuinely cannot fit must fall through
      // to the call, which refuses it with a clear error before any request.
      if (fit && !fit.fits && batch.length > 1) {
        logger.info(`[Jobs][${nodeId}] Window preflight: batch of ${batch.length} = ~${fit.tokens} tok > ${fit.budget} budget — splitting`);
        emitScoringProgress(completedScoringJobCount, {
          phase: 'splitting', batch: context.topLevelBatch, attemptSize: batch.length,
          detail: 'context-window',
        });
        const mid = Math.ceil(batch.length / 2);
        const [left, right] = [
          await scoreBatch(batch.slice(0, mid), context),
          await scoreBatch(batch.slice(mid), context),
        ];
        return [...left, ...right];
      }
      const batchMeta = {};
      let batchResult = null;
      const attempt = createScoringAttemptSignal(signal);
      const progressDetails = {
        // Preserve the recovery state throughout its model call and heartbeats;
        // otherwise the recursive call immediately replaces the more useful
        // status with the generic `running` phase.
        phase: context.partialRecovery ? 'recovering-missing-rows' : 'running',
        batch: context.topLevelBatch, attemptSize: batch.length,
        rootBatchSize: context.rootBatchSize || batch.length,
      };
      await assertScoringCurrent();
      emitScoringProgress(completedScoringJobCount, progressDetails);
      // A streamed response may have no completed jobs to report for minutes.
      // Keep both UI context and the bug-report task liveness current without
      // inflating the completed counter.
      let heartbeatLive = true;
      const heartbeat = setInterval(() => {
        void assertScoringCurrent().then(() => {
          if (heartbeatLive) emitScoringProgress(completedScoringJobCount, { ...progressDetails, heartbeat: true });
        }).catch(() => {});
      }, SCORING_HEARTBEAT_MS);
      try {
        providerCalls += 1;
        if (context.partialRecovery) {
          partialRecoveryCalls += 1;
          partialRecoveryRowAttempts += batch.length;
        }
        await assertScoringCurrent();
        await beforeScoreSideEffect({ phase: 'before-score-dispatch', nodeId, careerSnapshotId, operationAuthority: scoringAuthority, batch });
        await assertScoringCurrent();
        batchResult = await runScoreBatch(
          requestParts.prompt,
          {
            signal: attempt.signal,
            task: 'job-scoring',
            // Preserve the original top-level handoff identity through any
            // defensive split/recovery recursion. The dialog can therefore
            // tell the person exactly which normal scoring batch they are
            // answering, even if this attempt's row count became smaller.
            hints: {
              itemCount: batch.length,
              batch: context.topLevelBatch,
              batchTotal: scoringBatches.length,
              // Each top-level batch pauses at an async preflight before it
              // registers its handoff. A later batch can therefore reach the
              // dialog first; a planned prefix here would briefly claim work
              // finished before any paste succeeded. The shared scope owns
              // accepted progress, so zero is the truthful common baseline.
              itemsDone: 0,
              itemsTotal: scoringBatches.reduce((total, rows) => total + rows.length, 0),
              progressScopeId: scoringProgressScopeId,
              progressUnitId: `batch:${context.topLevelBatch}`,
              progressUnits: context.rootBatchSize || batch.length,
              attemptKind: context.partialRecovery
                ? 'partial-recovery'
                : batch.length < (context.rootBatchSize || batch.length) ? 'split' : 'initial',
              rootBatchSize: context.rootBatchSize || batch.length,
            },
            responseSchema: JOB_SCORING_SCHEMA,
            cachedPrefix: requestParts.cachedPrefix,
            meta: batchMeta,
            // The first manual handoff may be incomplete: accepting its valid
            // subset lets scoreBatch open one small, targeted recovery prompt.
            // That recovery handoff is strict and remains pending until every
            // requested row is grounded, so raw invalid scores never reach a
            // card and a long packed answer never has to be regenerated.
            responseValidator: (value) => validateJobScoringSubmission(value, batch.map(postingJob), {
              candidateText: activeCandidateText,
              candidateRoles,
              requireComplete: !!context.partialRecovery,
            }),
            measureProgressUnits: value => measureUsableScoreProgressUnits(value, batch),
            // This caller can divide work safely. Surface MAX_TOKENS to the
            // recursive split below instead of re-sending the same batch at a
            // larger cap and leaving every later job at 0/M.
            retryOnTruncation: false,
          },
        );
        await assertScoringCurrent();
        if (batchMeta.model) scoringModels.add(batchMeta.model);
        if (batchMeta.model && batchMeta.fallback?.attempts > 0) {
          scoringFallbacks.push({
            servedModel: batchMeta.model,
            ...batchMeta.fallback,
            counts: { ...(batchMeta.fallback.counts || {}) },
          });
        }
      } catch (err) {
        if (isJobOperationSupersededError(err) || signal?.aborted) throw err;
        // Provider SDKs may replace an AbortSignal's reason with a generic
        // AbortError. Restore our deadline error so telemetry and split logs name
        // the actual timeout rather than an unexplained cancellation.
        const attemptError = attempt.signal.reason?.code === 'SCORING_ATTEMPT_TIMEOUT'
          ? attempt.signal.reason
          : err;
        if (!lastFailureReason) lastFailureReason = attemptError?.message || String(attemptError);
        const reason = attemptError?.code === 'MAX_TOKENS'
          ? 'output cap reached; splitting immediately'
          : attemptError?.code === 'SCORING_ATTEMPT_TIMEOUT'
            ? 'attempt timed out; splitting'
            : attemptError?.message || attemptError;
        logger.warn(`[Jobs] Batch scoring failed (size ${batch.length}; ${reason}):`, attemptError?.message || attemptError);
        batchResult = null;
      } finally {
        heartbeatLive = false;
        clearInterval(heartbeat);
        attempt.cleanup();
      }
      // Accept the wrapped { scores: [...] } shape (schema-enforced) or a bare
      // array (older format) so we're robust if a provider returns the legacy shape.
      const scores = Array.isArray(batchResult?.scores)
        ? batchResult.scores
        : Array.isArray(batchResult)
          ? batchResult
          : null;
      if (scores) {
        const responsePlan = planPartialScoreRecovery(scores, batch.length);
        if (responsePlan.usable) {
          // Valid provider responses can omit a row or return one that fails
          // evidence calibration. Retry only that final null/invalid subset
          // once; slimBatch reindexes it from zero, then recovered rows are
          // merged back into their original positions. Do not recursively
          // recover partial recoveries: unresolved rows remain visible
          // placeholders after this bounded pass.
          const initialLiveResults = prepareLiveScoringResults(
            responsePlan.alignedScores,
            batch.map(postingJob),
            { candidateText: activeCandidateText, candidateRoles },
          );
          const recoveryIndices = initialLiveResults.scores.reduce((indices, score, index) => {
            if (!score) indices.push(index);
            return indices;
          }, []);
          if (recoveryIndices.length > 0 && !context.partialRecovery) {
            const missingJobs = recoveryIndices.map(index => batch[index]);
            emitScoringProgress(completedScoringJobCount, {
              phase: 'recovering-missing-rows',
              batch: context.topLevelBatch,
              attemptSize: missingJobs.length,
              rootBatchSize: context.rootBatchSize || batch.length,
              detail: 'partial-response',
            });
            const recovered = await scoreBatch(missingJobs, { ...context, partialRecovery: true });
            return mergeRecoveredScoreRows(
              responsePlan.alignedScores,
              recoveryIndices,
              recovered,
            );
          }
          return responsePlan.alignedScores;
        }
      }
      if (batch.length > 1) {
        emitScoringProgress(completedScoringJobCount, {
          phase: 'splitting', batch: context.topLevelBatch, attemptSize: batch.length,
          detail: 'attempt-failed',
        });
        const mid = Math.ceil(batch.length / 2);
        const left = await scoreBatch(batch.slice(0, mid), context);
        const right = await scoreBatch(batch.slice(mid), context);
        return [...left, ...right];
      }
      return [null]; // a single job that still failed is genuinely unscoreable
    };

    // Live per-batch scoring progress → the hub's 'scoring' state can show a
    // determinate "N / M scored" counter plus the in-flight batch/phase instead
    // of an apparently frozen 0/M while a streamed response is still working.
    // Real-time path only (the async Batch-API path returns above — nothing to
    // report live). Granularity is per top-level batch (~jobScoringBatchSize jobs),
    // since a batch resolves atomically. Best-effort: a destroyed sender (window
    // closed mid-run) is a silent no-op — progress is cosmetic, never blocks scoring.
    const emitScoringProgress = (scored, details = {}) => {
      if (scoringSuperseded) return;
      const payload = {
        nodeId: nodeId || null,
        scored,
        total: toScore.length,
        batch: details.batch ?? batches,
        batchTotal: scoringBatches.length,
        phase: details.phase || 'starting',
        attemptSize: details.attemptSize ?? null,
        rootBatchSize: details.rootBatchSize ?? null,
        detail: details.detail || null,
        heartbeat: !!details.heartbeat,
        recoveryMode: manualAiRecoveryMode || null,
        analysisRevisionId,
        snapshotCreatedAtMs: snapshotCreatedAtMs(snapshot),
        // Cosmetic events still need the same exact operation fence as the
        // score result. A newer run may reuse this hub id and career snapshot.
        operationAuthority: scoringAuthority,
      };
      jobsTelemetry.scoringHeartbeat = {
        ts: Date.now(),
        active: true,
        ...payload,
      };
      try {
        if (event.sender && !event.sender.isDestroyed()) {
          event.sender.send('scoring-progress', payload);
        }
      } catch { /* sender gone — ignore */ }
    };

    emitScoringProgress(0); // paint "0 / M" immediately so the counter isn't blank
    try {
      // Every top-level batch is independent. Keep no more than the bounded
      // worker count in flight, then refill the exact slot as soon as a sibling
      // settles. Unbounded dispatch would put every batch on screen at once;
      // fixed waves would leave workers idle behind one slow sibling. Source
      // order is retained for the result, history, and audit stages below.
      batches = scoringBatches.length;
      const completedBatches = await mapAutomaticHandoffs(scoringBatches, HANDOFF_CONCURRENCY, async (batch, batchIndex) => {
          if (signal?.aborted) throw signal.reason || new Error('Job scoring cancelled.');
          const topLevelBatch = batchIndex + 1;
          // Reuse the saved rows of jobs whose scoring input did not change and
          // pay for a handoff only for the rest. The fingerprint covers the slim
          // row the prompt is built from, src career snapshot and prefix.
          const { fingerprints, reused, pendingIndices } = partitionBatchForReuse(batch, {
            fingerprintOf: job => jobScoreReuseFingerprint({
              contract: JOB_SCORING_CONTRACT,
              prefix: cachedPrefix,
              careerSnapshotId,
              job: slimBatch([job])[0],
            }),
            store: reuseStore,
            // A saved row is only reused when it still passes the same
            // calibration the live card requires for THIS job's text.
            isReusable: (row, job) => {
              try {
                return prepareLiveScoringResults([{ ...row, index: 0 }], [postingJob(job)], {
                  candidateText: candidateFitText,
                  candidateRoles,
                }).scores[0] != null;
              } catch {
                return false;
              }
            },
          });
          const pendingJobs = pendingIndices.map(index => batch[index]);
          const scoredRows = pendingJobs.length > 0
            ? await scoreBatch(pendingJobs, { topLevelBatch, rootBatchSize: pendingJobs.length })
            : [];
          const results = mergeReusedAndScored(batch.length, reused, pendingIndices, scoredRows);
          if (reused.size > 0) {
            reusedScoreCount += reused.size;
            logger.info(`[Jobs][${nodeId}] Batch ${topLevelBatch}: reused ${reused.size} saved score(s) for unchanged listings, scoring ${pendingJobs.length}`);
          }
          const liveResults = prepareLiveScoringResults(results, batch.map(postingJob), { candidateText: candidateFitText, candidateRoles });
          // Keep the rows that just validated so a resumed run can reuse them.
          // A save failure is never a scoring failure.
          const freshRows = [];
          for (const [index, row] of results.entries()) {
            if (reused.has(index) || !row || typeof row !== 'object') continue;
            if (liveResults.scores[index] == null || !fingerprints[index]) continue;
            freshRows.push({ fingerprint: fingerprints[index], row });
          }
          if (freshRows.length > 0) {
            try {
              await reuseStore.record(freshRows);
            } catch (error) {
              logger.warn(`[Jobs][${nodeId}] Could not save reusable score rows for batch ${topLevelBatch}: ${error?.message || error}`);
            }
          }
          completedScoringJobCount += batch.length;
          emitScoringProgress(completedScoringJobCount, {
            phase: 'batch-complete', batch: topLevelBatch, attemptSize: batch.length,
          });
          return { batch, liveResults };
        }, { signal });
      for (const { batch, liveResults } of completedBatches) {
        const { scores: calibratedResults, allNull } = liveResults;
        if (allNull) failedBatches++; // batch produced zero usable scores even after splitting
        placeholderCount += liveResults.placeholderCount;
        ungroundedScoreCount += liveResults.ungroundedScoreCount;
        batch.forEach((job, idx) => {
          const score = calibratedResults[idx];
          // Shared with the Batch-API path so the matched/placeholder shape and the
          // two fallback strings stay in lockstep (see jobBatchReconcile.js).
          const scoredJob = buildScoredJob(job, score ? {
            ...score,
            scoringEvidenceReceipt: {
              ...score.scoringEvidenceReceipt,
              contract: JOB_SCORING_CONTRACT,
              careerSnapshotId,
              mode: 'complete-career-record',
            },
          } : null, { fallbackScore: UNSCORED_FALLBACK_SCORE, allNull });
          scoredJobs.push(scoredJob);
        });
      }


    if (!await scoringIsCurrent()) {
      scoringSuperseded = true;
      return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before scoring could finish.' };
    }

    // ── Targeted gap review ────────────────────────────────────────────────
    // The evidence-gap ceilings are deterministic policy over the model's own
    // gap inventory, so a mislabelled priority, one posting clause split into
    // two gap rows, or overlooked candidate evidence can pull a job the model
    // placed at or above the application bar below it. Re-scoring everything
    // twice would double every scoring handoff; this stage spends one small
    // handoff on exactly those capped-across-bar jobs and asks only about the
    // rows that caused the cap (jobGapReview.js). The host re-grounds every
    // quote and recomputes the score with the same rules, so a review can
    // never lift a score above the model's raw number. A failed review leaves
    // the calibrated scores exactly as they were and says so in telemetry.
    const gapReviewThreshold = RESEARCH_MIN_FIT_SCORE;
    const { telemetry: gapReviewTelemetry, attempted: gapReviewAttempted } = await runGapReviewPass(scoredJobs, {
      postingJob, candidateText: candidateFitText, signal, runGapReview, assertCurrent: assertScoringCurrent,
      onProviderCall: () => { providerCalls += 1; },
      onStart: count => emitScoringProgress(completedScoringJobCount, {
        phase: 'gap-review', batch: scoringBatches.length, attemptSize: count,
      }),
    });
    if (gapReviewAttempted) {
      if (!await scoringIsCurrent()) {
        scoringSuperseded = true;
        return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded during the gap review.' };
      }
    }

    // Hiring fit remains the primary sort. For equal fit scores, preserve the
    // user's soft Job Preferences as a separate deterministic tie-breaker;
    // preferenceScore never contributes to or mutates matchScore itself.
    scoredJobs.sort((a, b) => (
      b.matchScore - a.matchScore
      || (Number(b.preferenceAssessment?.preferenceScore) || 0) - (Number(a.preferenceAssessment?.preferenceScore) || 0)
      || (Number(a.preferenceAssessment?.conflictingSoftPreferences) || 0) - (Number(b.preferenceAssessment?.conflictingSoftPreferences) || 0)
    ));

    // Group by career direction
    const clusters = {};
    for (const job of scoredJobs) {
      const dir = job.careerDirection || 'Other';
      if (!clusters[dir]) clusters[dir] = [];
      clusters[dir].push(job);
    }

    logger.info(`[Jobs] Scored ${scoredJobs.length} jobs across ${Object.keys(clusters).length} career directions`);
    if (!await scoringIsCurrent()) {
      scoringSuperseded = true;
      return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before scoring telemetry could be recorded.' };
    }
    jobsTelemetry.scoring = {
      ts: Date.now(),
      // A receipt can only use this aggregate when it belongs to the staged
      // search completed later. Snapshot context is the renderer's durable
      // provenance carrier; direct re-scores intentionally leave this null.
      runId: snapshotContext?.runId || null,
      recoveryMode: manualAiRecoveryMode || null,
      analysisRevisionId,
      snapshotCreatedAtMs: snapshotCreatedAtMs(snapshot),
      input: gathered.length,            // jobs the renderer handed us (post gather/dedup/age/history)
      selectedForScoring: toScore.length, // after the across-source budget cap
      candidatePoolJobCount: Array.isArray(snapshot.jobs) ? snapshot.jobs.length : null,
      cappedForBudget,                    // gathered − selected: by-design overflow, NOT a failure
      scored: scoredJobs.length,
      placeholders: placeholderCount,
      ungroundedScores: ungroundedScoreCount,
      // Rows a resumed run reused from its own saved per-job scores instead of
      // re-scoring an otherwise identical listing (jobScoreReuse.js).
      reusedScoreCount,
      // How often the deterministic evidence-gap ceilings moved a score, and
      // how many jobs they moved from at-or-above the application bar to
      // below it. Count-only; the per-job detail lives in each card's audit.
      calibration: summarizeFitCalibration(scoredJobs, { threshold: RESEARCH_MIN_FIT_SCORE }),
      // The targeted gap review's own counts (candidates, handoffs, failures)
      // plus the per-job outcomes read back from each reviewed audit.
      gapReview: { ...gapReviewTelemetry, ...summarizeGapReviews(scoredJobs, { threshold: gapReviewThreshold }) },
      batches,
      failedBatches,
      providerCalls,
      partialRecoveryCalls,
      partialRecoveryRowAttempts,
      failureReason: lastFailureReason, // WHY a batch failed (e.g. oversized prompt); null when none failed

      // >0 means the abort signal cut the batch loop short, so these SELECTED jobs
      // were never sent to the scorer (distinct from cappedForBudget, which were
      // intentionally not selected, and placeholders, which were sent but unusable).
      unscored: toScore.length - scoredJobs.length,
      inputQuality,
      // Distinct free-form careerDirection labels the scorer emitted across all
      // batches. The scorer invents these per-batch (no shared vocabulary), so a
      // high count vs. the bucketer's final category count = fragmentation the
      // global bucketing pass had to consolidate. A health signal for the
      // AI-owned taxonomy: e.g. "16 directions → 10 categories" means weak
      // merging (common on the quota-forced flash-lite bucketer).
      directions: Object.keys(clusters).length,
      // Distinct model(s) that served the score batches — usually one, but the
      // fallback chain can shift mid-run if a model starts 429ing between batches.
      models: [...scoringModels],
      fallbacks: scoringFallbacks.slice(0, 12),
      fallbackOmitted: Math.max(0, scoringFallbacks.length - 12),
      audit: buildScoringAudit(scoringAuditRowsFromBatches(scoringBatches, scoredJobs)),
    };
    if (manualAiRecoveryMode === REANALYZE_SAVED_JOBS_RECOVERY_MODE && analysisRevisionId) {
      const unscored = toScore.length - scoredJobs.length;
      const clean = scoredJobs.length === toScore.length
        && placeholderCount === 0 && unscored === 0 && failedBatches === 0;
      // Separate from the source-search terminal receipt: saved-job reanalysis
      // never re-runs collection and must not overwrite that source-run fact.
      if (!await scoringIsCurrent()) {
        scoringSuperseded = true;
        return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before recovery telemetry could be recorded.' };
      }
      await recordAnalysisRecoveryLifecycle({
        operation: 'reanalysis-score-complete',
        result: clean ? 'completed' : 'partial',
        reason: 'reanalysis-score-complete',
        canvasFilePath: snapshot.canvasFilePath,
        ownerId: jobAnalysisSnapshotOwner(snapshot),
        runId: snapshot.runId,
        recoveryMode: manualAiRecoveryMode,
        analysisRevisionId,
        snapshotCreatedAtMs: snapshotCreatedAtMs(snapshot),
        scoringInputCount: toScore.length,
        scoredJobCount: scoredJobs.length,
        placeholderCount,
        unscoredJobCount: unscored,
        failedBatchCount: failedBatches,
        candidatePoolJobCount: Array.isArray(snapshot.jobs) ? snapshot.jobs.length : null,
        // Counts only: how the re-run Job Preferences split the candidate pool.
        preferenceMatchedCount: preferenceEvaluation?.counts?.accepted ?? null,
        preferenceFilteredCount: preferenceEvaluation?.counts?.filtered ?? null,
      });
    }

    // Compensation runs at board Combine, after global taxonomy bucketing.
    // That stage sees the final merged jobs and can share market cohorts across
    // source modules; scoring stays a pure fit-analysis operation.
    if (!await scoringIsCurrent()) {
      scoringSuperseded = true;
      return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded before the scoring reply.' };
    }
    return { scoredJobs, clusters, aiSkipped: false, collectionOnly: false, testMode: false,
      scoringComplete: placeholderCount === 0 && ungroundedScoreCount === 0 && scoredJobs.length === toScore.length,
    };
    } catch (error) {
      if (isJobOperationSupersededError(error)) {
        return { jobs: [], operationSuperseded: true, error: 'This Job Search operation was superseded while scoring.' };
      }
      throw error;
    } finally {
      // Cancellation throws out of scoreBatch before the normal loop tail. Always
      // close the live heartbeat so a later report cannot claim scoring is still
      // active after Reset has already unregistered the IPC task.
      if (!scoringSuperseded) jobsTelemetry.scoringHeartbeat = {
        ...(jobsTelemetry.scoringHeartbeat || {}),
        ts: Date.now(),
        active: false,
        phase: signal?.aborted ? 'aborted' : 'completed',
        interruptedPhase: signal?.aborted ? (jobsTelemetry.scoringHeartbeat?.phase || null) : null,
        cancellationReason: signal?.aborted
          ? String(signal.reason?.message || signal.reason || 'Operation cancelled').slice(0, 240)
          : null,
        // Parallel batches can complete before Promise.all reaches the ordered
        // assembly below. Cancellation must report that completed work without
        // treating it as a partial result to save or display.
        scored: signal?.aborted ? completedScoringJobCount : scoredJobs.length,
        total: toScore.length,
        batch: batches,
        batchTotal: scoringBatches.length,
      };
    }
  }, { captureListingLiveness: true });
}
