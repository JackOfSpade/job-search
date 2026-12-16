import { getJobSourceResolveConfig } from './sourceResolveConfig.js';
import { parsePostedDate } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { ACTIVE_SOURCE_IDS, acceptProviderSearchResults, buildResolvedDescriptionWarning, consumeRecoveryBlockedUrl, dedupByTitleCompany, filterJobsByDescriptionEvidence, preferDescribedRows, hasResolvedJobDescription, indeedResumeTerminalCheckpoints, indeedResumeWalkComplete, linkedInBrowserUnavailableWarning, listingReadProgress, mergeDescriptionRecoverySourceJobs, mergeResolvedDescriptionRecoveryCandidate, nextDescriptionRecoveryGuidance, overlayResolvedRecoveryRows, appendNewDescriptionRecoverySourceJobs, selectDescriptionRecoveryCandidates, reconcileResolvedDescriptionRecovery, recoveryBlockedUrlsForSource, resolveSourceLabel, retiredListingKeys, snapshotDescriptionRecoveryJobs, sourceHealthWarningForRows } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';
import { GOOGLE_APPLY_LINKS_RATE_LIMITED_CODE, buildPhysicalCardWalkPlan, enrichResolvedJobDescriptions, googleApplyLinksRateLimitedWarning, normalizeGoogleApplyOptions, preloadResolvedJobList, selectGoogleApplyUrl, withoutGlassdoorJobPageUrl } from '../browser/manualScraper.js';
import { JOB_SEARCH_TEST_MODE } from '../../../../../shared/src/utils/jobSourceScope.js';
import { applyMemberVerdicts, carryUnrunGroups, groupResumeByLocation, indeedGroupEndsResume, memberVerdictStamps, mergeIndeedGroupResults, orphanSoloRunRefusal, readCoordinatorRecoveryState, restampMemberVerdicts } from './coordinatorRecovery.js';
import { RECENT_INDEED_LOGIN_MS, clearLinkedInCeiling, indeedLoginConfirmedAt, jobsTelemetry, linkedInSameIpRetryDecision, linkedinCeiling, rememberLinkedInCeiling, stampIndeedLoginConfirmed } from '../../../../../shared/electron/ipc/jobs/state.js';
import { admitContinuationProviderWork, assessDescriptionRecoveryCheckpoint, checkpointContinuationBeforeReply, descriptionRecoveryNotReadyWarning, descriptionRecoveryPersistenceWarning, loadDescriptionRecoveryCheckpoint, loadJobAnalysisSnapshot, requireDescriptionRecoveryCheckpointPersisted, requireSavedJobRecoveryCanvas, saveDescriptionRecoverySnapshotIfCurrent, withDescriptionRecoveryLock } from '../../../../../shared/electron/ipc/jobs/analysisStore.js';
import { boardClosedRetirement, scoreSafeRowsWithBoardClosed } from '../../../../../shared/electron/ipc/officialPostingBoardClosed.js';
import { canReadFromEmployerPostings, readListingsFromEmployerPostings } from './employerPostingRead.js';
import { buildJobAnalysisSnapshot } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { canPerformJobSourceAction, canWriteJobResolveTelemetry, jobSourceActionAuthorization, nativeChallengeTerminalDisposition, nextResolvePassTrail, recordJobSourceProgress, recordJobSourceResolvePass, recordJobSourceResumeAttempt, recordLinkedinEnrichPass, recordLinkedinResolveAttempt, recordResolveMergeOutcome, recordResumeAttemptTelemetry, recordSourceResolvedAfterGather, summarizeIndeedResumeEnrichment, syncIndeedSessionStatusFromScrape } from '../../../../../shared/electron/ipc/jobs/telemetry.js';
import { createOfficialPostingRecoveryPassResolver } from '../../../../../shared/electron/ipc/officialPostingService.js';
import { dedupAgainstHistory } from '../../../../../shared/electron/ipc/jobsHistory.js';
import { effectiveJobSearchWindow, getEgressIp, indeedNativeLoginResumeStateFromManifest, runCooldownProbe, withLinkedInEnrichmentLocks } from './collection.js';
import { enrichLinkedInDescriptionsBrowser, fetchLinkedInJobs } from '../../extractors/apiExtractors.js';
import { appendNewSourceRows, linkedInWalkResumePlan, runLinkedInWalkResume } from './linkedInWalkResume.js';
import { stampPairProvenance } from './coordinatorRun.js';
import { fetchIndeedListingsBrowser, indeedHostForLocation } from '../../extractors/indeedBrowser.js';
import { filterAppliedListings } from '../../../../../shared/src/utils/applicationBundleIdentity.js';
import { filterJobsByPostedSince } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { filterNonEnglishJobsInSlices } from '../../../../../shared/src/utils/jobLanguage.js';
import { noteMainStep } from '../../../../../shared/electron/ipc/perfDiagnostics.js';
import { getRunnableJobSourceIds } from '../../../../../shared/src/utils/jobPlatformSelection.js';
import { listingStateRank } from '../../../../../shared/electron/ipc/officialPostingFields.js';
import { linkedInClosedSetAsideCount, linkedInRateLimitSuggestion, linkedInRowsNeedingDescription, linkedInStillOwedCount } from './linkedInRefetchRows.js';
import { loadAppliedListingKeys } from '../../../../../shared/electron/ipc/savedApplicationReceipts.js';
import { logger } from '../../../../../shared/electron/logger.js';
import { normalizeJobCollectionLimits } from '../../../../../shared/src/utils/jobCollectionLimits.js';
import { normalizeJobsMarkup, repairJobsMojibake } from '../../../../../shared/src/utils/textEncoding.js';
import { openCaptchaResolveWindow, openNativeIndeedChallengeWindow, readPlatformAuthCookieState } from '../../../../../shared/electron/ipc/browser/authWindows.js';
import { readStatusCache, runPlatformLoginFlow } from '../../../../../shared/electron/ipc/accounts.js';
import { markSourceStatus, readRunManifest, recordSourcePage } from '../../../../../shared/electron/ipc/jobRunStaging.js';
import { reconcileGlassdoorSalaryFromDescription } from '../../../src/utils/jobSalaryReconciliation.js';
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { loadCoordinatorHistory, loadSoloSeenHistory, partitionCoordinatorSeen } from '../../../../../shared/electron/ipc/jobCoordinatorHistory.js';
import { withSharedProfileLock } from '../../../../../shared/electron/ipc/sharedProfileLock.js';
import { ensurePlatformProfileWaiting, getPlatformProfileLockSnapshot, withProfileLock } from '../../../../../shared/electron/ipc/platformProfiles.js';
import { siteWaitProgress } from '../../../../../shared/electron/ipc/scrapeSlots.js';
import { runInScrapeCall } from '../../../../../shared/electron/ipc/browser/manualScraper/scrapeState.js';
import { holdManualScraperRun } from '../../../../../shared/electron/ipc/browser/manualScraper/scrapeTelemetry.js';
import { createSolveSiteRunner, groupRowsBySite, mergeDescriptionRetryResults, readFolderWhenFree, solveSiteFor } from './solveSiteFolder.js';

/**
 * The main search's final enrichment dedup, for a scoring set rebuilt from a
 * recovery pool. The pool keeps every row (rows the search's dedup dropped are
 * still recoverable); the scoring set must not, or a saved snapshot grows by the
 * duplicates the search removed. preferDescribedRows orders described copies and
 * open copies first (a board-closed row never beats an open one), first-wins
 * dedup drops the rest, and recency order is restored when the order moved.
 * `drops` are the dedup entries, for the settle step's alternate receipts.
 * Pure: never mutates `rows` and returns it untouched when nothing is dropped.
 */
export function dedupScoringRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const drops = [];
  if (list.length < 2) return { jobs: list, drops };
  const preferred = preferDescribedRows(list);
  const reordered = preferred !== list;
  const deduped = dedupByTitleCompany(preferred, { onDuplicate: entry => { drops.push(entry); } });
  const jobs = deduped.slice();
  if (reordered) {
    const ms = job => { const d = parsePostedDate(job?.posted); return d ? d.getTime() : -Infinity; };
    jobs.sort((a, b) => ms(b) - ms(a));
  }
  return { jobs, drops };
}

/**
 * The site runner of one Solve/Continue request (solveSiteFolder.js): waits for
 * the site's scrape slot, prepares the site's folder and holds its lock. Its
 * card beats ("Waiting for <site>", then 'searching') go to the requesting
 * window and the source trail, never to the pipeline.
 */
function solveSiteRunner(event, { nodeId, jobRunId, signal }) {
  return createSolveSiteRunner({
    signal,
    nodeId,
    jobRunId,
    emitProgress: (payload) => {
      const correlated = jobRunId && !payload.jobRunId ? { ...payload, jobRunId } : payload;
      recordJobSourceProgress(correlated, { updatePipeline: false, expectedNodeId: nodeId });
      if (!event.sender?.isDestroyed?.()) event.sender?.send?.('job-source-progress', correlated);
    },
    prepareFolder: ensurePlatformProfileWaiting,
    withFolderLock: withProfileLock,
    // A Solve walks while its Coordinator's browser phase is over: hold the
    // run so another Coordinator starting does not reset this walk's telemetry.
    holdRun: holdManualScraperRun,
    logger,
  });
}

/**
 * Mark a source 'done' in the run ledger after a Solve walked every planned
 * query and ended clean. The search left the source 'blocked', and only this
 * Solve knows it recovered; without the write, Stop scrape warned that the
 * source "stopped on a block or error" and a resume re-scoped it. A false
 * result (the run moved on, or another operation owns it) is only logged.
 */
async function markSolvedSourceDone(canvasFilePath, sourceId, { jobRunId, nodeId, operationAuthority }) {
  if (!canvasFilePath || !jobRunId) return false;
  try {
    const marked = await markSourceStatus(canvasFilePath, sourceId, 'done', Date.now(), {
      expectedRunId: jobRunId, nodeId, expectedOperationAuthority: operationAuthority, recoveryDisposition: null,
    });
    if (marked !== true) logger.info(`[Jobs][${nodeId}] ${sourceId} Solve finished, but the run ledger did not record the source as done`);
    return marked === true;
  } catch (error) {
    logger.warn(`[Jobs][${nodeId}] ${sourceId} Solve finished, but the source could not be recorded as done — ${error?.message || error}`);
    return false;
  }
}

/** Seen-history dedup for a Coordinator run, in the `{ kept, removed, samples }` shape `dedupAgainstHistory` returns. */
function coordinatorSeenPartition(rows, members, history) {
  const { kept, removed } = partitionCoordinatorSeen(rows, members, history);
  return { kept, removed: removed.length, samples: [] };
}

/**
 * Apply the results of a Google apply-link retry to already-saved rows.
 *
 * Pure: it takes the resolved `from → to` redirect pairs and returns ONLY the
 * rows whose employer link it fixed — `url` from the resolved Apply-on redirect,
 * `applyOptions` from the same candidates, and the parked
 * `pendingApplyRedirects` removed. Rows without parked redirects are never
 * returned, so the hub's `replaceMatchingItems` merge leaves them untouched, and
 * `remaining` counts the rows a second rate limit stopped the reader from fixing.
 */
export function applyGoogleApplyLinkRetryResults(rows, { resolvedHrefByHref, attemptedAll = false } = {}) {
  const resolvedMap = resolvedHrefByHref instanceof Map
    ? resolvedHrefByHref
    : new Map(Object.entries(resolvedHrefByHref || {}));
  const items = [];
  let remaining = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const pending = Array.isArray(row?.pendingApplyRedirects) ? row.pendingApplyRedirects : [];
    if (pending.length === 0) continue;
    // The resolver returns candidates in the same shape it was given: an
    // unfollowed redirect keeps its own /goto href, which no Apply-on selector
    // accepts, so only genuinely read links can produce a url here.
    const candidates = pending.map(entry => ({
      label: entry?.label,
      href: resolvedMap.get(entry?.href) || entry?.href,
    }));
    const url = selectGoogleApplyUrl(candidates, row?.applySource);
    const { pendingApplyRedirects: _readRedirects, ...rest } = row;
    if (!url) {
      // With no rate limit this pass, every parked redirect was followed: a row
      // that still has no acceptable link never will, so it leaves the queue
      // (keeping its Google URL) instead of holding the warning open forever.
      if (attemptedAll) {
        items.push({ ...rest, applyOptions: normalizeGoogleApplyOptions(candidates) });
        continue;
      }
      remaining += 1;
      continue;
    }
    items.push({ ...rest, url, applyOptions: normalizeGoogleApplyOptions(candidates) });
  }
  return { items, remaining };
}

export function registerRecoveryHandlers(ctx) {
  const { handleSafe, ipcMain, retryIndeedDescriptions, retryGoogleApplyLinks, settleScrapedRowsForScoring } = ctx;
  // ── Resolve a job-source block — opens the failed scrape URL in a visible,
  // cookie-sharing browser so the user can solve a captcha or log in. Same
  // underlying primitive the visible-captcha recovery path uses. When the
  // user's session cleared the bot challenge, we run the source's extractor
  // in THAT same visible window so the items the user just unlocked land
  // straight in pendingJobs — without this, "solve captcha" produced 0 jobs
  // from that source because the original headless scrape had already
  // failed, and we'd have needed a full Re-run Search to retry it.
  //
  // Returns { resolved, items } so the renderer can merge items into
  // pendingJobs and drop the warning. items is [] when no extractor is
  // available for the source (API sources can't be inline-extracted; their
  // Solve button doesn't render).
  handleSafe('resolve-job-source', async (event, { url, sourceId, nodeId, jobRunId = null, canvasFilePath, searchWindow, maxAgeDays, secondTabUrl, collectionLimits, enabledSourceIds, continuationIntentId = null, continuationLeaseToken = null, careerSnapshotId = null, operationAuthority = null, parentArtifactFingerprint = null, warningCode = null, autoSolve = false, employerPostingRead = false } = {}, signal) => {
    requireSavedJobRecoveryCanvas(canvasFilePath);
    noteMainStep('solve:start');
    const continuationAdmission = await admitContinuationProviderWork(event, {
      canvasFilePath, nodeId, jobRunId, continuationIntentId, continuationLeaseToken,
      careerSnapshotId, operationAuthority, parentArtifactFingerprint,
    }, 'resolve-job-source');
    if (!continuationAdmission.ok) return { resolved: false, operationSuperseded: true, items: [] };
    if (!url) throw new Error('resolve-job-source requires a url');
    const normalizedCollectionLimits = normalizeJobCollectionLimits(collectionLimits);
    const activeSearchWindow = effectiveJobSearchWindow(searchWindow, maxAgeDays);
    if (!getRunnableJobSourceIds(enabledSourceIds, ACTIVE_SOURCE_IDS, normalizedCollectionLimits).includes(sourceId)) {
      return { resolved: false, disabled: true, items: [] };
    }
    logger.info(`[Jobs][${nodeId}] User requested source resolve for ${sourceId}: ${url}${secondTabUrl ? ' (2-tab)' : ''}`);

    // Google and LinkedIn recovery target an already-collected universe rather
    // than whatever first slice happens to be mounted in the visible window.
    // Never let a source card without the active run token borrow a prior
    // canvas-global snapshot to construct that universe.
    const requiresStrictDescriptionRecoverySnapshot = sourceId === 'google' || sourceId === 'linkedin';
    if (requiresStrictDescriptionRecoverySnapshot && !jobRunId) {
      const warning = descriptionRecoveryNotReadyWarning(resolveSourceLabel(sourceId), 'missing-run-id');
      logger.info(`[Jobs][${nodeId}] ${sourceId} Solve deferred: ${warning.code} (missing jobRunId)`);
      return { resolved: false, items: [], warning, nextBlockedUrl: null };
    }
    const sourceActionAuthorization = await jobSourceActionAuthorization(canvasFilePath, nodeId, jobRunId);
    if (!sourceActionAuthorization.authorized) {
      if (
        requiresStrictDescriptionRecoverySnapshot
        && sourceActionAuthorization.reason === 'provider-boundary-awaiting-final-checkpoint'
      ) {
        // This can only happen after an abnormal renderer-side exit: a normal
        // click waits in the same FIFO lane and reaches here after `gathered`.
        // Keep the card actionable and honest instead of returning a silent
        // stale/no-op while its exact post-filter recovery snapshot is absent.
        const warning = descriptionRecoveryNotReadyWarning(
          resolveSourceLabel(sourceId),
          'live-run-checkpoint-not-ready',
        );
        logger.info(`[Jobs][${nodeId}] ${sourceId} Solve deferred: ${warning.code} (provider boundary awaiting final checkpoint)`);
        return { resolved: false, items: [], warning, nextBlockedUrl: null };
      }
      logger.info(`[Jobs][${nodeId}] ${sourceId} Solve ignored: its durable run is no longer current`);
      return { resolved: false, staleRun: true, items: [], nextBlockedUrl: null };
    }
    // A Coordinator run's manifest carries its frozen members; every filter
    // below is per-member verdict data. A run without members is an orphan of a single
    // Job Search and is never continued.
    const { run: coordinatorRun, manifestRead } = await readCoordinatorRecoveryState(readRunManifest, canvasFilePath, nodeId, jobRunId);
    const orphanRefusal = orphanSoloRunRefusal(coordinatorRun, manifestRead);
    if (orphanRefusal) {
      logger.info(`[Jobs][${nodeId}] ${sourceId} Solve refused: coordinator-run-mismatch (no Coordinator run to continue)`);
      return orphanRefusal;
    }

    // LinkedIn "Solve" = re-fetch descriptions, NOT log in. Descriptions come
    // from ANONYMOUS guest pages (the cookieless JSON-LD; the logged-in SPA has
    // none — probe-confirmed), so the user's LinkedIn session is irrelevant to
    // enrichment and the wall is a LinkedIn guest-limit condition, not an expired
    // login. Its key may be IP, guest context, or fingerprint/session. We therefore
    // do NOT open a login window here — that was the
    // "opens then instantly closes" the user saw: they're already logged in, so
    // /login auto-redirects to /feed and the window self-closes with nothing to
    // do. Solve just re-runs anonymous enrichment, which (via context rotation)
    // fills another batch as LinkedIn's guest quota cools down.
    const isLinkedInReEnrich = sourceId === 'linkedin';
    if (isLinkedInReEnrich) {
      // A durable Solve from another canvas must not inherit or overwrite the
      // process-local cooldown diagnostics owned by the current canvas.
      const canWriteTelemetry = () => canWriteJobResolveTelemetry(nodeId, jobRunId);
      // The Solve walks www.linkedin.com the way the search does, so it holds
      // LinkedIn's site slot first, then the shared folder (the one lock order):
      // it never overlaps another Coordinator's LinkedIn walk or enrichment.
      const linkedInSolveSite = 'www.linkedin.com';
      const sendSolveSiteBeat = (payload) => {
        const correlated = jobRunId && !payload.jobRunId ? { ...payload, jobRunId } : payload;
        recordJobSourceProgress(correlated, { updatePipeline: false, expectedNodeId: nodeId });
        if (!event.sender?.isDestroyed?.()) event.sender?.send?.('job-source-progress', correlated);
      };
      return withDescriptionRecoveryLock({ canvasFilePath, nodeId, jobRunId, signal }, () => withLinkedInEnrichmentLocks(async () => {
      // Pass-start ≈ when the user clicked Solve. Stamped on the enrichment trail
      // so the idle gap before this pass (the cooldown wait) excludes the pass's
      // own multi-minute duration on a clean finish.
      const passStartedAt = Date.now();
      // Resolve-attempt telemetry — the LinkedIn branch returns directly and
      // never reaches the generic resolves[] recorder below, so without this the
      // bug report's "Captcha-resolve / Solve" section is blank for LinkedIn.
      const recordResolve = (extra) => recordLinkedinResolveAttempt(
        sourceId, extra, { nodeId, jobRunId },
      );
      // A Resolve happens after the gather stage, so it must update the source
      // trail without changing the already-completed search pipeline back to
      // active. The renderer delivery remains best-effort, as before.
      const sendProgress = (payload) => {
        const correlatedPayload = jobRunId && !payload.jobRunId
          ? { ...payload, jobRunId }
          : payload;
        recordJobSourceProgress(correlatedPayload, { updatePipeline: false, expectedNodeId: nodeId });
        if (!event.sender?.isDestroyed?.()) event.sender?.send?.('job-source-progress', correlatedPayload);
      };

      let items = [];
      try {
        const { snapshot, origin } = await loadDescriptionRecoveryCheckpoint(canvasFilePath, nodeId, jobRunId);
        const ownership = await assessDescriptionRecoveryCheckpoint({ snapshot, origin, nodeId, jobRunId, canvasFilePath });
        if (!ownership.ok) {
          const warning = ownership.reason === 'current-snapshot-unavailable'
            || ownership.reason === 'missing-run-id'
            || ownership.reason === 'missing-ownership'
            || ownership.reason === 'live-run-checkpoint-not-ready'
            ? descriptionRecoveryNotReadyWarning('LinkedIn', ownership.reason)
            : {
                code: 'description-recovery-snapshot-stale', severity: 'block',
                evidence: `The current LinkedIn recovery snapshot belongs to a different ${ownership.reason === 'hub-mismatch' ? 'hub' : 'search run'}, so it was not merged into this search.`,
                suggestion: 'Run the search again, then retry Solve from its current source card.',
              };
          logger.info(`[Jobs][${nodeId}] LinkedIn Solve rejected recovery snapshot: ${ownership.reason}`);
          return {
            resolved: false,
            items: [],
            warning,
            nextBlockedUrl: null,
          };
        }
        let snapshotRecoveryJobs = snapshotDescriptionRecoveryJobs(snapshot);
        let allLinkedInRaw = snapshotRecoveryJobs.filter(j => j.source === 'linkedin');
        if (allLinkedInRaw.length === 0) {
          return {
            resolved: false,
            items: [],
            warning: {
              code: 'description-recovery-snapshot-unavailable', severity: 'block',
              evidence: 'The current LinkedIn recovery snapshot has no source rows, so the resolver did not clear this source.',
              suggestion: 'Run the search again, then retry Solve from its current source card.',
            },
            nextBlockedUrl: null,
          };
        }
        // `let`: the query walk below can append rows to the snapshot, after
        // which these are recomputed from the saved pool.
        let allLinkedIn = normalizedCollectionLimits.jobsPerPlatform == null
          ? allLinkedInRaw
          : allLinkedInRaw.slice(0, normalizedCollectionLimits.jobsPerPlatform);
        let needEnrich = linkedInRowsNeedingDescription(allLinkedIn, filterJobsByDescriptionEvidence);
        let closedSetAside = linkedInClosedSetAsideCount(allLinkedIn, filterJobsByDescriptionEvidence);
        const admitForScoring = async rows => {
          // Step marks name the stretch an app-process stall fell in (bug report, PERF).
          noteMainStep('solve:settle-rows');
          const officialResolution = await settleScrapedRowsForScoring(
            scoreSafeRowsWithBoardClosed(filterJobsByDescriptionEvidence(overlayResolvedRecoveryRows(rows, snapshotRecoveryJobs))), { signal },
          );
          // This branch publishes directly, before the generic Solve filter.
          noteMainStep('solve:language');
          const languageFilter = await filterNonEnglishJobsInSlices(officialResolution.jobs);
          noteMainStep('solve:language:done');
          if (languageFilter.dropped.length > 0) {
            logger.info(`[Jobs][${nodeId}] LinkedIn recovery languageDropped=${languageFilter.dropped.length} — descriptions not primarily English, not scored or marked seen`);
          }
          // The pool keeps every row; the scoring set gets the search's final dedup
          // after settle and language filtering (reply and snapshot use this result).
          return dedupScoringRows(languageFilter.jobs).jobs;
        };
        // `appendRows` are walked rows the snapshot does not hold yet; the merge
        // below only replaces rows it already has, so they are added after it.
        const persistRecoveryPool = async (updatedLinkedIn, { appendRows = [] } = {}) => {
          const mergedRecoveryJobs = mergeDescriptionRecoverySourceJobs(
            snapshotRecoveryJobs,
            'linkedin',
            updatedLinkedIn,
          );
          const descriptionRecoveryJobs = appendRows.length > 0
            ? [...mergedRecoveryJobs, ...appendRows]
            : mergedRecoveryJobs;
          const scoringJobs = await admitForScoring(descriptionRecoveryJobs);
          noteMainStep('solve:build-snapshot');
          const { snapshot: nextSnapshot } = buildJobAnalysisSnapshot({
            jobs: scoringJobs,
            descriptionRecoveryJobs,
            descriptionRecoveryState: snapshot.descriptionRecoveryState,
            profile: snapshot.profile,
            careerData: snapshot.careerData,
            careerSnapshotId: snapshot.careerSnapshotId,
            operationAuthority,
            nodeId: snapshot.nodeId || nodeId,
            // FIX 12 (immediate call site): thread the ORIGINAL snapshot's
            // preference plan through this description-recovery re-save.
            // Without it, `jobPreferencePlan` is undefined here, so the
            // rebuilt snapshot's role/resolvedRoleTitles would be blank,
            // discarding the real AI-determined title list on every LinkedIn
            // description-recovery pass over a Search-Preferences run.
            jobPreferences: snapshot.jobPreferences || '',
            jobPreferencePlan: snapshot.jobPreferencePlan || null,
            snapshotContext: {
              sourceHubId: snapshot.sourceHubId || nodeId,
              runId: snapshot.runId || null,
              canvasFilePath,
              resumeSummary: snapshot.resumeSummary || '',
              locationSnapshot: snapshot.locationSnapshot || null,
              sourceGatheredCount: snapshot.sourceGatheredCount
                ?? snapshot.searchFunnel?.relevanceKept
                ?? snapshot.searchFunnel?.raw
                ?? snapshot.gatheredJobCount
                ?? scoringJobs.length,
            },
          });
          requireDescriptionRecoveryCheckpointPersisted(
            await saveDescriptionRecoverySnapshotIfCurrent(nextSnapshot, {
              nodeId, jobRunId, sender: event.sender,
              continuation: continuationAdmission.continuation ? {
                intentId: continuationIntentId, leaseToken: continuationLeaseToken,
                operation: 'resolve-job-source', parentArtifactFingerprint,
              } : null,
            }),
          );
          snapshotRecoveryJobs = snapshotDescriptionRecoveryJobs(nextSnapshot);
          return scoringJobs.filter(job => job?.source === 'linkedin');
        };

        // ── Finish the queries the run never walked ─────────────────────────
        // A blocked search stops at its first blocked query, so the later ones
        // were never walked. Clearing the block without walking them would move
        // LinkedIn's scan date past listings nobody read. Walk them first (each
        // finished query is checkpointed as terminal in the run ledger), then
        // let the description re-fetch below enrich the new rows too.
        // `walkComplete` stays false when the ledger cannot be read.
        let walkComplete = false;
        let walkPlan = null;
        if (canvasFilePath) {
          try {
            const walkRunState = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
            walkPlan = linkedInWalkResumePlan({ manifest: walkRunState?.manifest, jobRunId });
          } catch (error) {
            logger.warn(`[Jobs][${nodeId}] LinkedIn Solve could not read its run ledger; walk treated as incomplete: ${error?.message || error}`);
          }
        }
        if (walkPlan && walkPlan.remaining.length === 0) walkComplete = true;
        if (walkPlan && walkPlan.remaining.length > 0) {
          logger.info(`[Jobs][${nodeId}] LinkedIn Solve: walking ${walkPlan.remaining.length} unfinished of ${walkPlan.total} queries before re-fetching descriptions`);
          sendProgress({ nodeId, sourceId: 'linkedin', status: 'searching', count: allLinkedIn.length, detail: `walking ${walkPlan.remaining.length} unfinished queries`, warning: null });
          let walk = null;
          const pageCheckpointed = new Set();
          try {
            walk = await runLinkedInWalkResume({
              plan: walkPlan,
              signal,
              maxAgeDays: activeSearchWindow.providerLookbackDays,
              fetchLinkedInJobs,
              onProgress: ({ completed, total, count, detail }) => {
                const pageMatch = /\bp(\d+)\b/.exec(String(detail || ''));
                const pageDetail = pageMatch ? ` · page ${pageMatch[1]}` : '';
                sendProgress({
                  nodeId, sourceId: 'linkedin', status: 'searching',
                  count: Number.isFinite(count) ? count : allLinkedIn.length,
                  detail: `walking unfinished query ${completed + 1}/${total}${pageDetail}`,
                  warning: null,
                });
              },
              onPageFetched: async ({ query, index, page, nextStart, jobs }) => {
                // A failed page checkpoint is logged, not thrown: the walk goes on.
                try {
                  const written = await recordSourcePage(canvasFilePath, {
                    sourceId: 'linkedin', query, queryIndex: index, page,
                    jobs: stampPairProvenance(jobs, index), terminal: false, nextStart, now: Date.now(),
                    expectedRunId: jobRunId, nodeId, expectedOperationAuthority: operationAuthority,
                  });
                  if (written === true) for (const job of jobs) pageCheckpointed.add(job);
                  else logger.warn(`[Jobs][${nodeId}] LinkedIn Solve: query #${index} page ${page} was not checkpointed in the run ledger`);
                } catch (error) {
                  logger.warn(`[Jobs][${nodeId}] LinkedIn Solve: query #${index} page ${page} could not be checkpointed — ${error?.message || error}`);
                }
              },
              onQueryFinished: async ({ query, index, jobs: finishedJobs, pages }) => {
                // A query that could not be checkpointed is still finished for
                // this pass; a later Solve may simply walk it again.
                const jobs = finishedJobs.filter(job => !pageCheckpointed.has(job));
                try {
                  const written = await recordSourcePage(canvasFilePath, {
                    sourceId: 'linkedin', query, queryIndex: index, page: pages,
                    jobs: stampPairProvenance(jobs, index), terminal: true, now: Date.now(),
                    expectedRunId: jobRunId, nodeId, expectedOperationAuthority: operationAuthority,
                  });
                  if (written !== true) logger.warn(`[Jobs][${nodeId}] LinkedIn Solve: query #${index} was not recorded as finished in the run ledger`);
                } catch (error) {
                  logger.warn(`[Jobs][${nodeId}] LinkedIn Solve: query #${index} could not be recorded as finished — ${error?.message || error}`);
                }
              },
            });
          } catch (error) {
            if (signal?.aborted) return { resolved: false, cancelled: true, items: [], nextBlockedUrl: null };
            logger.warn(`[Jobs][${nodeId}] LinkedIn Solve: query walk failed — ${error?.message || error}`);
          }
          if (signal?.aborted) return { resolved: false, cancelled: true, items: [], nextBlockedUrl: null };
          if (walk) {
            walkComplete = walk.walkComplete;
            // Same filters the Indeed resume applies to rows it gathers late.
            let walked = filterJobsByPostedSince(walk.items, activeSearchWindow.startTimestamp);
            if (canvasFilePath) {
              walked = coordinatorSeenPartition(walked, coordinatorRun.members, await loadCoordinatorHistory(canvasFilePath)).kept;
              try {
                walked = filterAppliedListings(walked, await loadAppliedListingKeys(canvasFilePath)).kept;
              } catch (error) {
                logger.warn(`[Jobs][${nodeId}] Applied-listing filter unavailable: ${error?.message || error}`);
              }
            }
            walked = applyMemberVerdicts(walked, coordinatorRun.members, {
              queryMembers: coordinatorRun.queryMembers,
              sourceId: 'linkedin',
              pairIndexesOf: row => (Array.isArray(row.pairIndexes) ? row.pairIndexes : null),
            }).jobs;
            repairJobsMojibake(walked);
            normalizeJobsMarkup(walked);
            const newRows = appendNewSourceRows(allLinkedInRaw, walked, 'linkedin');
            logger.info(`[Jobs][${nodeId}] LinkedIn Solve walk: ${walk.finishedIndexes.length}/${walkPlan.remaining.length} queries finished, ${walk.items.length} row(s) read, ${newRows.length} new after filters; walkComplete=${walkComplete}; warning=${walk.warning?.code || 'none'}${walk.warning?.evidence ? ` (${String(walk.warning.evidence).slice(0, 200)})` : ''}`);
            if (newRows.length > 0) {
              try {
                await persistRecoveryPool(allLinkedInRaw, { appendRows: newRows });
              } catch (error) {
                logger.warn(`[Jobs][${nodeId}] LinkedIn Solve: could not persist walked rows to snapshot — ${error.message}`);
                const persistenceWarning = descriptionRecoveryPersistenceWarning(
                  'LinkedIn',
                  error,
                  'Rows from the LinkedIn queries walked this pass could not be checkpointed, so this source was not marked complete.',
                );
                sendProgress({ nodeId, sourceId: 'linkedin', count: allLinkedIn.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: persistenceWarning });
                return {
                  resolved: false,
                  staleRun: error?.code === 'DESCRIPTION_RECOVERY_SUPERSEDED',
                  items: [],
                  warning: persistenceWarning,
                  replaceSourceItems: false,
                  nextBlockedUrl: null,
                };
              }
              // The saved pool now holds the new rows, so the re-fetch below sees them.
              allLinkedInRaw = snapshotRecoveryJobs.filter(j => j.source === 'linkedin');
              allLinkedIn = normalizedCollectionLimits.jobsPerPlatform == null
                ? allLinkedInRaw
                : allLinkedInRaw.slice(0, normalizedCollectionLimits.jobsPerPlatform);
              needEnrich = linkedInRowsNeedingDescription(allLinkedIn, filterJobsByDescriptionEvidence);
              closedSetAside = linkedInClosedSetAsideCount(allLinkedIn, filterJobsByDescriptionEvidence);
            }
            if (walk.warning) {
              // Blocked or throttled mid-walk: keep Solve on the card so the next
              // press resumes the queries still unfinished, and skip the
              // description re-fetch (it would hit the same wall).
              sendProgress({ nodeId, sourceId: 'linkedin', count: allLinkedIn.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: walk.warning });
              return { resolved: true, items: await admitForScoring(allLinkedIn), warning: walk.warning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete: false };
            }
          }
        }
        // Rows still without a description stay owed after the date moves.
        const unreadListingsOf = rows => listingReadProgress(rows.filter(job => !hasResolvedJobDescription(job))).unreadListings;

        if (needEnrich.length > 0) {
          logger.info(`[Jobs][${nodeId}] LinkedIn re-fetch: ${needEnrich.length}/${allLinkedIn.length} job(s) still without descriptions`);

          // ── Automated cooldown probe (JOB_SEARCH_PROBE_COOLDOWN) ──────────
          // Diagnostic mode: idle escalating waits on the SAME IP/browser, probing
          // a small batch after each, STOP at the first interval confirmed clean by
          // 3 consecutive probes. The immediate-retry guard below is intentionally
          // bypassed: keeping the observed IP/browser identity stable is the whole
          // point. Also triggered automatically from
          // the initial search path — no Solve click required when enabled.
          if (JOB_SEARCH_TEST_MODE.probeCooldown) {
            const waitsMs = JOB_SEARCH_TEST_MODE.probeCooldownWaitsMin.map(m => Math.round(m * 60_000));
            const saveMidProbe = async (pool) => {
              await persistRecoveryPool(pool);
            };
            const { pool: merged, foundMs, attempt, probeTotalEnriched, aborted, browserUnavailable, profileReserved, browserError } =
              await runCooldownProbe(nodeId, waitsMs, allLinkedIn, signal, sendProgress, saveMidProbe, {
                ownership: { nodeId, jobRunId },
                canWriteTelemetry,
              });
            const scoringMerged = probeTotalEnriched > 0 ? await persistRecoveryPool(merged) : await admitForScoring(merged);
            if (aborted) return { resolved: true, items: scoringMerged, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
            const stillEmpty = filterJobsByDescriptionEvidence(merged).dropped.length;
            if (browserUnavailable) {
              const browserWarning = linkedInBrowserUnavailableWarning({ profileReserved, browserError });
              recordResolve({ needEnrich: needEnrich.length, enrichSuccess: probeTotalEnriched, walled: false, stillEmpty, cooldownProbe: true, browserUnavailable: true });
              sendProgress({ nodeId, sourceId: 'linkedin', count: merged.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: browserWarning });
              return { resolved: true, items: scoringMerged, warning: browserWarning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
            }
            recordResolve({ needEnrich: needEnrich.length, enrichSuccess: probeTotalEnriched, walled: foundMs == null, stillEmpty, cooldownProbe: true, cooldownFoundMs: foundMs });
            if (foundMs != null) {
              if (canWriteTelemetry()) clearLinkedInCeiling();
              logger.info(`[Jobs][${nodeId}] Cooldown probe FOUND: guest wall clears after ~${Math.round(foundMs / 60000)}m idle on the same IP/browser.`);
              if (walkComplete) await markSolvedSourceDone(canvasFilePath, 'linkedin', { jobRunId, nodeId, operationAuthority });
              sendProgress({ nodeId, sourceId: 'linkedin', count: merged.length, status: 'done' });
              return { resolved: true, items: scoringMerged, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
            }
            const maxMin = Math.round(Math.max(...waitsMs) / 60000);
            const exhaustedWarning = {
              code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: `Cooldown > ${maxMin}m`,
              evidence: `Cooldown probe exhausted: still walled after idle waits up to ${maxMin}m (${attempt} attempt(s)). ${stillEmpty} still empty.`,
              suggestion: `The cooldown is longer than ${maxMin}m, or idle alone won't clear it. Extend JOB_SEARCH_PROBE_WAITS_MIN, Reset browser session, or try a residential IP.`,
            };
            sendProgress({ nodeId, sourceId: 'linkedin', count: merged.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: exhaustedWarning });
            return { resolved: true, items: scoringMerged, warning: exhaustedWarning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
          }

          // Skip only an IMMEDIATE same-IP retry. A guest ceiling can cool while
          // the user is looking at the warning, so a later Solve on the same IP
          // is a legitimate, conservative retry rather than something to block
          // forever. (Null IP = lookup failed; degrade gracefully and proceed.)
          const currentIp = await getEgressIp();
          // A prior guest ceiling must not suppress a later attempt through a
          // verified profile session: it is a different representation and may
          // be unaffected by the anonymous quota. The extractor still falls
          // back safely if the session cannot render the description.
          const resolveSessionCache = await readStatusCache();
          const preferAuthenticated = resolveSessionCache.linkedin?.connected === true;
          const sameIp = canWriteTelemetry()
            ? linkedInSameIpRetryDecision(linkedinCeiling.ip, linkedinCeiling.at, currentIp)
            : { skip: false, retryAfterMs: 0 };
          if (sameIp.skip && !preferAuthenticated) {
            const waitSeconds = Math.ceil(sameIp.retryAfterMs / 1000);
            const switchWarning = {
              code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: 'Wait or switch VPN',
              evidence: `Still on IP ${currentIp}, which just hit LinkedIn's guest ceiling. Waiting ${waitSeconds}s avoids an immediate repeat on the same IP.`,
              suggestion: `Wait ${waitSeconds}s, then click Solve to retry this IP; or switch VPN to a new working location and Solve now.`,
              solveProgress: { recovered: 0, remaining: needEnrich.length },
            };
            recordResolve({ needEnrich: needEnrich.length, enrichSuccess: 0, walled: true, skippedSameIp: true, warmIp: currentIp });
            // walled: true — this observed-IP guard skipped an immediate retry;
            // it mirrors recordResolve above (was false, which
            // made the enrichment trail contradict itself for this event).
            recordLinkedinEnrichPass({ kind: 'solve', nodeId, jobRunId, ip: currentIp, ipOk: !!currentIp, walled: true, skippedSameIp: true, attempted: 0, remainingBefore: needEnrich.length, enriched: 0, startedAt: passStartedAt });
            logger.info(`[Jobs][${nodeId}] LinkedIn re-fetch skipped — egress IP unchanged (${currentIp}); ${waitSeconds}s cooldown remains before same-IP retry`);
            sendProgress({ nodeId, sourceId: 'linkedin', count: allLinkedIn.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: switchWarning });
            return { resolved: true, items: await admitForScoring(allLinkedIn), warning: switchWarning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
          }

          sendProgress({ nodeId, sourceId: 'linkedin', status: 'searching', count: needEnrich.length, detail: 're-fetching descriptions', warning: null,
            activity: 'description-enrichment', activityCompleted: 0, activityTotal: needEnrich.length });
          const { jobs: enriched, structuralDroppedKeys = [], loginWall: walled, cancelled = false, successCount = 0, attempted = needEnrich.length, contextRotations = 0, browserGen = null, browserAgeMs = null, noDesc = 0, noDescSoftBlock = 0, noDescGenuine = 0, evalErrors = 0, navErrors = 0, noInternet = false, browserUnavailable = false, profileReserved = false, browserError = null, usedAuthenticated = false, authenticatedFallback = false, navErrorWall = false, navErrorClasses = {}, firstNavErrorNote = null, closedRows = 0 } = await enrichLinkedInDescriptionsBrowser(needEnrich, signal, {
            preferAuthenticated,
            // Same silence, same fix, on the Solve recovery walk.
            onProgress: ({ completed, total }) => sendProgress({
              nodeId, sourceId: 'linkedin', status: 'searching',
              detail: `Re-fetching descriptions… ${completed}/${total}`, warning: null,
              activity: 'description-enrichment', activityCompleted: completed, activityTotal: total,
            }),
          });
          if (cancelled || signal?.aborted) {
            return { resolved: false, cancelled: true, items: [], nextBlockedUrl: null };
          }
          // Merge whatever we got this pass back into the full set (keeps prior
          // descriptions for jobs enriched before the ceiling was hit).
          const enrichedByUrl = new Map(enriched.map(j => [j.url, j]));
          const structurallyDropped = new Set(structuralDroppedKeys);
          items = allLinkedIn.filter(j => !structurallyDropped.has(sourceJobKey(j)))
            .map(j => enrichedByUrl.get(j.url) || j);
          const stillEmpty = linkedInStillOwedCount(items, filterJobsByDescriptionEvidence);
          let scoringItems;
          recordResolve({ needEnrich: needEnrich.length, enrichSuccess: successCount, contextRotations, walled, stillEmpty });
          // Egress-IP trail entry for this Solve. `walled` distinguishes the
          // re-walled outcome from a clean finish; comparing `ip` to the prior
          // pass records whether the observed VPN egress changed, not why the
          // guest limit did or did not clear.
          recordLinkedinEnrichPass({ kind: 'solve', nodeId, jobRunId, ip: currentIp, ipOk: !!currentIp, walled, noInternet, browserUnavailable, attempted, remainingBefore: needEnrich.length, enriched: successCount, stillEmpty, noDesc, noDescSoftBlock, noDescGenuine, evalErrors, navErrors, navErrorWall, navErrorClasses, firstNavErrorNote, contextRotations, browserGen, browserAgeMs, usedAuthenticated, authenticatedFallback, startedAt: passStartedAt });
          logger.info(`[Jobs][${nodeId}] LinkedIn re-fetch: +${successCount} description(s), ${stillEmpty} still empty (${contextRotations} ctx-rotation(s)${walled ? ', guest wall' : ''})`);

          // Persist this pass's descriptions back to the snapshot. Without this,
          // re-fetch always re-reads the SAME stale "N empty" snapshot and re-does
          // the first batch — so a retry starts from the same early rows and adds
          // nothing new (observed: two retries both read 272 empty, both re-did the
          // first jobs). Re-saving shrinks needEnrich each pass so retries actually
          // walk DEEPER into the list as LinkedIn's guest quota cools.
          // Closed markers must reach the snapshot too, or the next Solve re-reads
          // unmarked rows and re-fetches the same closed listings forever.
          if (successCount > 0 || closedRows > 0) {
            try {
              scoringItems = await persistRecoveryPool(items);
            } catch (error) {
              logger.warn(`[Jobs][${nodeId}] LinkedIn re-fetch: could not persist descriptions to snapshot — ${error.message}`);
              const persistenceWarning = descriptionRecoveryPersistenceWarning(
                'LinkedIn',
                error,
                'Recovered LinkedIn descriptions could not be checkpointed, so this source was not marked complete.',
              );
              sendProgress({ nodeId, sourceId: 'linkedin', count: items.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: persistenceWarning });
              return {
                resolved: false,
                staleRun: error?.code === 'DESCRIPTION_RECOVERY_SUPERSEDED',
                items: [],
                warning: persistenceWarning,
                replaceSourceItems: false,
                nextBlockedUrl: null,
              };
            }
          } else {
            scoringItems = await admitForScoring(items);
          }

          if (browserUnavailable) {
            const browserWarning = linkedInBrowserUnavailableWarning({ profileReserved, browserError });
            recordResolve({ needEnrich: needEnrich.length, enrichSuccess: successCount, contextRotations, walled: false, stillEmpty, browserUnavailable: true });
            sendProgress({ nodeId, sourceId: 'linkedin', count: items.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: browserWarning });
            return { resolved: true, items: scoringItems, warning: browserWarning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
          }
          if (noInternet) {
            // The VPN IP went offline mid-pass — every fetch failed at the network
            // layer (not a LinkedIn wall). Same remediation as a rate-limit (switch
            // VPN + Solve) but a DIFFERENT cause, so the message says the server is
            // dead, not throttled. Reuse the gating code so the Solve button +
            // pipeline pause behave identically with no renderer change. We don't
            // create an observed-IP guard here: getEgressIp may itself fail on
            // the next try, and the probe re-detects its condition regardless.
            const ipNote = currentIp ? ` (IP ${currentIp})` : '';
            const offlineWarning = {
              code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: 'No internet',
              evidence: `This VPN IP has no working internet${ipNote} — description fetches failed at the network layer${successCount > 0 ? ` after +${successCount} this pass` : ''}. ${stillEmpty} job(s) still without a description.`,
              suggestion: 'The VPN server you switched to has no connection. Switch to a DIFFERENT VPN location (confirm a web page loads), then click Solve to continue.',
              solveProgress: { recovered: successCount, remaining: stillEmpty },
            };
            sendProgress({ nodeId, sourceId: 'linkedin', count: items.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: offlineWarning });
            return { resolved: true, items: scoringItems, warning: offlineWarning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
          }
          if ((walled || noDescSoftBlock > 0) && stillEmpty > 0) {
            // Got a batch but hit LinkedIn's guest ceiling again — either a hard
            // URL wall (walled) or gutted soft-block pages (noDescSoftBlock) that
            // come back empty without tripping the wall detector. Their shared
            // cause is a guest-limit condition, but its key is not inferred here.
            // Keep the warning + Solve button: the pipeline stays gated and the
            // user can wait briefly or change VPN egress, then retry until every
            // description is grabbed (or they Skip). A clean done here (the
            // old `walled`-only check) stranded the soft-blocked residual — it
            // auto-resumed scoring with jobs still empty. Remember this observed
            // IP so the next immediate retry can be deferred briefly. severity
            // 'throttle' (not 'warn') keeps the action button visible (the card
            // hides it for 'warn'/'info') and renders amber rather than block-red.
            if (canWriteTelemetry()) rememberLinkedInCeiling(currentIp || linkedinCeiling.ip);
            const ipNote = currentIp ? ` (IP ${currentIp})` : '';
            const reason = navErrorWall
              ? `LinkedIn stopped answering description requests (navigations kept failing with internet up; ${navErrors} failed this pass)`
              : walled
              ? "LinkedIn temporarily limited description enrichment"
              : `LinkedIn served ${noDescSoftBlock} gutted (soft-blocked) page(s)`;
            const rateWarning = {
              code: 'linkedin-rate-limited', severity: 'throttle', shortLabel: 'Wait or switch VPN',
              evidence: `${reason} after +${successCount} this pass${ipNote} — ${stillEmpty} job(s) still without a description.`,
              suggestion: linkedInRateLimitSuggestion({ successCount, stillEmpty, attempted: needEnrich.length }),
              solveProgress: { recovered: successCount, remaining: stillEmpty },
            };
            sendProgress({ nodeId, sourceId: 'linkedin', count: items.length, status: 'error', url: 'https://www.linkedin.com/jobs', warning: rateWarning });
            return { resolved: true, items: scoringItems, warning: rateWarning, replaceSourceItems: true, nextBlockedUrl: null, walkComplete };
          }
          if (canWriteTelemetry()) {
            clearLinkedInCeiling(); // finished without hitting the ceiling — reset
            // A clean LinkedIn re-fetch returns here, before the generic resolve
            // tail, so it must retire its own sources-blocked stage entry.
            recordSourceResolvedAfterGather('linkedin');
          }
          if (walkComplete) await markSolvedSourceDone(canvasFilePath, 'linkedin', { jobRunId, nodeId, operationAuthority });
          sendProgress({ nodeId, sourceId: 'linkedin', count: items.length, status: 'done' });
          return { resolved: true, items: scoringItems, replaceSourceItems: true, nextBlockedUrl: null, walkComplete, unreadListings: unreadListingsOf(items) };
        } else if (allLinkedIn.length > 0) {
          // Everything already has a description — return them so the hub merge
          // still replaces the pending set (clears the warning cleanly).
          logger.info(closedSetAside > 0
            ? `[Jobs][${nodeId}] LinkedIn re-fetch: no open jobs need descriptions (${closedSetAside}/${allLinkedIn.length} closed listing(s) set aside, not re-fetched)`
            : `[Jobs][${nodeId}] LinkedIn re-fetch: all ${allLinkedIn.length} jobs already have descriptions`);
          items = await admitForScoring(allLinkedIn);
          if (canWriteTelemetry()) {
            clearLinkedInCeiling();
            recordSourceResolvedAfterGather('linkedin');
          }
          if (walkComplete) await markSolvedSourceDone(canvasFilePath, 'linkedin', { jobRunId, nodeId, operationAuthority });
          sendProgress({ nodeId, sourceId: 'linkedin', count: allLinkedIn.length, status: 'done' });
          return { resolved: true, items, replaceSourceItems: true, nextBlockedUrl: null, walkComplete, unreadListings: unreadListingsOf(allLinkedIn) };
        } else {
          logger.warn(`[Jobs][${nodeId}] LinkedIn re-fetch: snapshot has no LinkedIn jobs for this hub (sourceHubId=${snapshot.sourceHubId}) — returning empty items`);
        }
      } catch (err) {
        if (signal?.aborted) {
          return { resolved: false, cancelled: true, items: [], nextBlockedUrl: null };
        }
        logger.warn(`[Jobs][${nodeId}] LinkedIn re-fetch skipped — snapshot unavailable: ${err.message}`);
        return {
          resolved: false,
          items: [],
          warning: {
            code: 'description-recovery-snapshot-unavailable', severity: 'block',
            evidence: 'The current LinkedIn description recovery snapshot could not be read, so no stale rows were merged.',
            suggestion: 'Run the search again, then retry Solve from its current source card.',
          },
          nextBlockedUrl: null,
        };
      }

      return { resolved: false, items: [], nextBlockedUrl: null };
      }, signal, {
        label: `job LinkedIn description recovery:${nodeId}`,
        slotOwner: { nodeId, runId: jobRunId, kind: 'coordinator' },
        onSlotWait: ({ holderOwner }) => sendSolveSiteBeat(siteWaitProgress({ nodeId, sourceId: 'linkedin', host: linkedInSolveSite, holderOwner })),
        onSlotGranted: () => sendSolveSiteBeat({ nodeId, sourceId: 'linkedin', status: 'searching' }),
      }));
    }

    // Use the source's ordinary list extractor in the visible window.  In
    // particular, Google must not take authWindows' no-extractor body-text
    // shortcut: a clean Google Jobs result page has enough text to satisfy that
    // shortcut, so the old omission closed Solve immediately with zero rows.
    const runGenericResolve = async () => {
    const resolveConfig = getJobSourceResolveConfig(sourceId);
    const inlineExtractorJS = resolveConfig?.extractorJS || null;
    // Google’s visible Solve window can settle on only its first ten mounted
    // cards. Keep the original post-age/history recovery universe alongside
    // that visible slice, so a 10/10 duplicate extraction cannot erase the
    // initial run’s unresolved rows or falsely unlock scoring.
    let sourceRecoverySnapshot = null;
    let sourceRecoveryJobs = [];
    const resolveGenericPostings = createOfficialPostingRecoveryPassResolver(rows =>
      settleScrapedRowsForScoring(rows, { signal }), { signal });
    // Load the recovery snapshot for ANY source whose Solve can recover
    // descriptions, not just Google: a Glassdoor panel-429 strands rows exactly
    // the same way, and without the snapshot the postprocessor below falls back
    // to re-deriving candidates from the reopened page — which re-applies age +
    // history and can discard the very listings Solve was clicked to fix.
    //
    // The hard early-returns stay GOOGLE-ONLY on purpose. For any other source a
    // stale or row-less snapshot must fall THROUGH to the ordinary resolve path;
    // returning a block warning there would let one Solve click wedge a source
    // that simply had nothing to recover.
    // Google is the only source whose Solve DEPENDS on the snapshot (its visible
    // window mounts ten cards, so without the snapshot a duplicate extraction
    // would falsely unlock scoring). For every other enrichment source the
    // snapshot is an OPTIMISATION: it lets recovery target the stranded
    // identities instead of re-deriving them from the reopened page. So a
    // missing/stale/row-less snapshot blocks only Google; anything else falls
    // through to the ordinary resolve path rather than letting one Solve click
    // wedge a source that simply had nothing to recover.
    const recoveryBlocksResolve = sourceId === 'google';
    const recoveryLabel = resolveSourceLabel(sourceId);
    let sourceRecoveryCheckpointOwned = false;
    // This is pass-local state, not a replacement for durable recovery data.
    // It is reported only as a fixed outcome so a multi-hub report can tell
    // whether the recommendation it shows actually reached the checkpoint.
    let recoveryCheckpointOutcome = 'not-applicable';
    const unusableRecoverySnapshot = (code, evidence, suggestion) => {
      sourceRecoverySnapshot = null;
      sourceRecoveryJobs = [];
      return recoveryBlocksResolve
        ? { resolved: false, items: [], warning: { code, severity: 'block', evidence, suggestion }, nextBlockedUrl: null }
        : null;
    };
    if (resolveConfig?.requiresDescriptionEnrichment) {
      let blocked = null;
      try {
        // Every description-enrichment source first tries its exact run sidecar.
        // Google requires it; Glassdoor/Zip retain their visible-window fallback
        // only when no attributable current-run checkpoint exists. Unsaved
        // canvases use the same exact-run contract in the private app-data
        // fallback directory, so a missing canvas path is not itself a failure.
        let checkpointError = null;
        let loaded;
        try {
          loaded = await loadDescriptionRecoveryCheckpoint(canvasFilePath, nodeId, jobRunId);
          sourceRecoveryCheckpointOwned = true;
          recoveryCheckpointOutcome = 'unchanged';
        } catch (error) {
          checkpointError = error;
          if (!recoveryBlocksResolve) loaded = await loadJobAnalysisSnapshot(canvasFilePath, nodeId, jobRunId);
        }
        if (!loaded) throw checkpointError || new Error('Description recovery checkpoint unavailable.');
        const { snapshot, origin } = loaded;
        const ownership = await assessDescriptionRecoveryCheckpoint({ snapshot, origin, nodeId, jobRunId, canvasFilePath });
        if (ownership.ok) {
          sourceRecoverySnapshot = snapshot;
          sourceRecoveryJobs = snapshotDescriptionRecoveryJobs(snapshot)
            .filter(job => job?.source === sourceId);
          // A challenge can happen before this source yielded any rows. The
          // exact checkpoint still owns an ordered blocked-URL queue, so let
          // the visible resolver run normally and persist that queue update.
        } else if (recoveryBlocksResolve) {
          const warning = ownership.reason === 'current-snapshot-unavailable'
            || ownership.reason === 'missing-run-id'
            || ownership.reason === 'missing-ownership'
            || ownership.reason === 'live-run-checkpoint-not-ready'
            ? descriptionRecoveryNotReadyWarning(recoveryLabel, ownership.reason)
            : {
                code: 'description-recovery-snapshot-stale',
                severity: 'block',
                evidence: `The current ${recoveryLabel} recovery snapshot belongs to a different ${ownership.reason === 'hub-mismatch' ? 'hub' : 'search run'}, so it was not merged into this search.`,
                suggestion: 'Run the search again, then retry Solve from its current source card.',
              };
          logger.info(`[Jobs][${nodeId}] ${recoveryLabel} Solve rejected recovery snapshot: ${ownership.reason}`);
          blocked = { resolved: false, items: [], warning, nextBlockedUrl: null };
        } else {
          // Snapshot-assisted matching is an optimisation for the other
          // enrichment sources. Do not use an ambiguous/old snapshot, but do
          // retain their established ordinary visible-window resolve path.
          logger.info(`[Jobs][${nodeId}] ${recoveryLabel} Solve skipped unusable recovery snapshot: ${ownership.reason}`);
        }
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] ${recoveryLabel} resolve could not read the description recovery pool: ${error?.message || error}`);
        blocked = recoveryBlocksResolve
          ? {
              resolved: false,
              items: [],
              warning: descriptionRecoveryNotReadyWarning(recoveryLabel, 'current-snapshot-unavailable'),
              nextBlockedUrl: null,
            }
          : unusableRecoverySnapshot(
              'description-recovery-snapshot-unavailable',
              `${recoveryLabel}’s current-run description recovery snapshot could not be read, so no stale rows were merged.`,
              'Run the search again, then retry Solve from its current source card.',
            );
      }
      if (blocked) {
        recordJobSourceResolvePass(sourceId, {
          outcome: 'rejected',
          warning: blocked.warning,
          checkpoint: 'not-ready',
        }, { nodeId, jobRunId });
      }
      if (blocked) return blocked;
    }
    // Google's apply-link reader stopped part-way through the description pass:
    // those rows are parked with the redirects it never read. Retry re-reads ONLY
    // those /goto links — no listing is scraped again — and a second rate limit
    // keeps the rows fixed so far and restarts the same wait. The checkpoint
    // above already proved ownership for Google, so an unattributable snapshot
    // was refused before anything here runs.
    // Only a Solve that names the rate-limit warning takes this link-only path
    // (the card and Solve all both send warningCode); every other Google block,
    // and an unnamed caller, keeps its own visible-window scrape.
    const wantsGoogleApplyLinkRetry = sourceId === 'google'
      && warningCode === GOOGLE_APPLY_LINKS_RATE_LIMITED_CODE;
    const pendingApplyRedirectRows = wantsGoogleApplyLinkRetry
      ? sourceRecoveryJobs.filter(row => row?.source === 'google'
        && Array.isArray(row?.pendingApplyRedirects) && row.pendingApplyRedirects.length > 0)
      : [];
    if (pendingApplyRedirectRows.length > 0) {
      const pendingRedirects = pendingApplyRedirectRows.flatMap(row => row.pendingApplyRedirects);
      // The reader follows www.google.com redirects in a scrape browser, so it
      // runs on Google's own folder under Google's site slot and folder lock,
      // like the Google scrape. Stopped while waiting: nothing was read.
      const googleSite = solveSiteFor('google', url);
      const retried = await solveSiteRunner(event, { nodeId, jobRunId, signal })(
        { sourceId: 'google', host: googleSite.host, label: 'Google apply-link retry' },
        ({ profileId, userDataDir }) => retryGoogleApplyLinks(pendingRedirects, { signal, profileId, userDataDir }),
      ) || { links: [], rateLimited: false, read: 0 };
      const resolvedHrefByHref = new Map();
      for (const link of Array.isArray(retried?.links) ? retried.links : []) {
        if (link?.from && link?.to && link.from !== link.to) resolvedHrefByHref.set(link.from, link.to);
      }
      const { items: fixedRows, remaining } = applyGoogleApplyLinkRetryResults(pendingApplyRedirectRows, {
        resolvedHrefByHref,
        attemptedAll: retried?.rateLimited !== true,
      });
      recordJobSourceResolvePass(sourceId, {
        outcome: 'completed',
        warning: remaining === 0
          ? null
          : { code: GOOGLE_APPLY_LINKS_RATE_LIMITED_CODE, severity: 'block' },
        checkpoint: 'unchanged',
        targeted: pendingApplyRedirectRows.length,
        attempted: pendingRedirects.length,
        recovered: fixedRows.length,
        unavailable: remaining,
      }, { nodeId, jobRunId });
      if (remaining === 0) {
        return { resolved: true, items: fixedRows, replaceMatchingItems: true, warning: null };
      }
      return {
        resolved: true,
        items: fixedRows,
        replaceMatchingItems: true,
        warning: googleApplyLinksRateLimitedWarning({
          url,
          readLinks: Number.isFinite(retried?.read) ? retried.read : 0,
          capturedLinks: fixedRows.length,
          pendingRows: remaining,
        }),
      };
    }
    const persistSourceRecoveryJobs = async (
      recoveryJobs,
      descriptionRecoveryState = sourceRecoverySnapshot?.descriptionRecoveryState,
      { appendNew = false } = {},
    ) => {
      if (!sourceRecoverySnapshot || !sourceRecoveryCheckpointOwned) return;
      const mergedRecoveryJobs = mergeDescriptionRecoverySourceJobs(
        snapshotDescriptionRecoveryJobs(sourceRecoverySnapshot), sourceId, recoveryJobs,
      );
      const descriptionRecoveryJobs = appendNew
        ? appendNewDescriptionRecoverySourceJobs(mergedRecoveryJobs, sourceId, recoveryJobs)
        : mergedRecoveryJobs;
      const resolvedJobs = (await resolveGenericPostings(scoreSafeRowsWithBoardClosed(filterJobsByDescriptionEvidence(descriptionRecoveryJobs)))).jobs;
      // Keep the durable scoring snapshot on the same admission policy as the
      // reply below, with the main search's final dedup applied last; the
      // separate recovery pool keeps all rows.
      const scoringJobs = (await filterNonEnglishJobsInSlices(resolvedJobs)).jobs;
      const dedupedScoringJobs = dedupScoringRows(scoringJobs).jobs;
      const { snapshot: nextSnapshot } = buildJobAnalysisSnapshot({
        jobs: dedupedScoringJobs,
        descriptionRecoveryJobs,
        descriptionRecoveryState,
        profile: sourceRecoverySnapshot.profile,
        careerData: sourceRecoverySnapshot.careerData,
        careerSnapshotId: sourceRecoverySnapshot.careerSnapshotId,
        operationAuthority,
        nodeId: sourceRecoverySnapshot.nodeId || nodeId,
        // FIX 12 (immediate call site): same reasoning as the LinkedIn
        // recovery rebuild above — without the original plan, the rebuilt
        // snapshot's role/resolvedRoleTitles would drop the real
        // AI-determined title list.
        jobPreferences: sourceRecoverySnapshot.jobPreferences || '',
        jobPreferencePlan: sourceRecoverySnapshot.jobPreferencePlan || null,
        snapshotContext: {
          sourceHubId: sourceRecoverySnapshot.sourceHubId || nodeId,
          runId: sourceRecoverySnapshot.runId || null,
          canvasFilePath,
          resumeSummary: sourceRecoverySnapshot.resumeSummary || '',
          locationSnapshot: sourceRecoverySnapshot.locationSnapshot || null,
          sourceGatheredCount: sourceRecoverySnapshot.sourceGatheredCount
            ?? sourceRecoverySnapshot.searchFunnel?.relevanceKept
            ?? sourceRecoverySnapshot.searchFunnel?.raw
            ?? sourceRecoverySnapshot.gatheredJobCount
            ?? dedupedScoringJobs.length,
        },
      });
      try {
        const persisted = requireDescriptionRecoveryCheckpointPersisted(
          await saveDescriptionRecoverySnapshotIfCurrent(nextSnapshot, {
            nodeId, jobRunId, sender: event.sender,
            continuation: continuationAdmission.continuation ? {
              intentId: continuationIntentId, leaseToken: continuationLeaseToken,
              operation: 'resolve-job-source', parentArtifactFingerprint,
            } : null,
          }),
        );
        sourceRecoverySnapshot = nextSnapshot;
        sourceRecoveryJobs = snapshotDescriptionRecoveryJobs(nextSnapshot).filter(job => job?.source === sourceId);
        recoveryCheckpointOutcome = 'saved';
        return persisted;
      } catch (error) {
        recoveryCheckpointOutcome = 'failed';
        throw error;
      }
    };
    // The normal manual-scrape path expands Glassdoor list rows into full detail
    // descriptions before returning them. A captcha/review-gate resolve used to
    // skip that step, so the DOM fallback's intentionally-empty `snippet` fields
    // were scored and persisted. Enrich rows that survive age, history, and
    // applied-job filters while the unlocked visible browser
    // still owns the authenticated profile.
    // Run source detail expansion while this browser still owns the freshly
    // cleared session. This is intentionally source-generic: Glassdoor is the
    // urgent case because its DOM-card fallback has blank snippets, but any
    // resolver source with a configured detail expander must not bypass the
    // normal search's description-first pipeline.
    const inlineItemsPostprocessor = resolveConfig?.requiresDescriptionEnrichment
      ? async ({ page, items: rawItems }) => {
          // Google initially mounts only ten cards in a fresh visible session.
          // Reveal and re-extract its full provider list before choosing recovery
          // targets; otherwise every Solve repeats the same first slice forever.
          const providerRawItems = sourceId === 'google' && sourceRecoveryJobs.length > 0
            ? await preloadResolvedJobList(page, sourceId, inlineExtractorJS, signal)
            : rawItems;
          const tagged = (Array.isArray(providerRawItems) ? providerRawItems : []).map(j => ({ ...j, source: sourceId }));
          // Repair recovered provider text before limiting and enrichment.
          repairJobsMojibake(tagged);
          normalizeJobsMarkup(tagged);
          let providerRows = acceptProviderSearchResults(tagged);
          if (normalizedCollectionLimits.jobsPerPlatform != null) {
            providerRows = providerRows.slice(0, normalizedCollectionLimits.jobsPerPlatform);
          }
          const relevanceDropped = 0;
          let candidates;
          let unavailableRecoveryRows = [];
          // A queued blocked query was never searched: every row on it that the
          // recovery pool lacks is new and must be kept, enriched and saved.
          const queuedQuery = sourceRecoveryCheckpointOwned
            && recoveryBlockedUrlsForSource(sourceRecoverySnapshot?.descriptionRecoveryState, sourceId).includes(url);
          const usesRecoverySnapshot = sourceRecoveryJobs.length > 0 || queuedQuery;
          let newRowKeys = new Set();
          const filterNewRows = async rows => {
            let kept = filterJobsByPostedSince(rows, activeSearchWindow.startTimestamp);
            if (canvasFilePath && kept.length > 0) {
              const history = await loadSoloSeenHistory(canvasFilePath, nodeId);
              kept = dedupAgainstHistory(kept, history).kept;
              try {
                const applied = filterAppliedListings(kept, await loadAppliedListingKeys(canvasFilePath));
                kept = applied.kept;
                if (applied.removed > 0) {
                  logger.info(`[Jobs][${nodeId}] Applied-listing filter: dropped ${applied.removed} listing(s) already applied to`);
                }
              } catch (error) {
                logger.warn(`[Jobs][${nodeId}] Applied-listing filter unavailable: ${error?.message || error}`);
              }
            }
            return kept;
          };
          // A blocked-query pass does not expect other queries' deferred rows,
          // so it must not move the stored no-match streak.
          const keepNoMatchStreak = outcome => {
            if (!queuedQuery) return outcome;
            const prev = sourceRecoverySnapshot?.descriptionRecoveryState?.[sourceId] || {};
            const streak = Math.max(0, Number(prev.consecutiveNoMatchPasses) || 0);
            return {
              state: {
                ...outcome.state,
                consecutiveNoMatchPasses: streak,
                unavailableSignature: prev.unavailableSignature ?? '',
                unavailableCount: Number(prev.unavailableCount) || 0,
              },
              guidance: {
                ...outcome.guidance,
                consecutiveNoMatchPasses: streak,
                recommendation: streak >= outcome.guidance.threshold ? 'skip' : 'retry',
                unavailableCount: Number(prev.unavailableCount) || 0,
              },
            };
          };
          if (usesRecoverySnapshot) {
            const selection = await selectDescriptionRecoveryCandidates({
              recoveryJobs: sourceRecoveryJobs, sourceId, providerRows, queuedQuery, filterNewRows,
            });
            candidates = selection.candidates;
            unavailableRecoveryRows = selection.unavailable;
            newRowKeys = selection.newKeys;
            // Non-queued pass: target only the deferred recovery identities;
            // reapplying history would discard exactly the rows Solve must fix.
          } else {
            candidates = await filterNewRows(providerRows);
          }
          if (candidates.length === 0) {
            const recovery = reconcileResolvedDescriptionRecovery(sourceRecoveryJobs, sourceId, []);
            const guidanceOutcome = keepNoMatchStreak(nextDescriptionRecoveryGuidance(
              sourceRecoverySnapshot?.descriptionRecoveryState?.[sourceId],
              {
                unavailableRows: unavailableRecoveryRows,
                providerRowsLoaded: providerRows.length,
                attempted: 0,
                recovered: 0,
                empty: recovery.emptyRows.length,
                completeTotal: recovery.completeRows.length,
              },
            ));
            let persistenceWarning = null;
            if (sourceRecoveryCheckpointOwned && unavailableRecoveryRows.length > 0) {
              try {
                await persistSourceRecoveryJobs(recovery.recoveryJobs, {
                  ...(sourceRecoverySnapshot?.descriptionRecoveryState || {}),
                  [sourceId]: { ...(sourceRecoverySnapshot?.descriptionRecoveryState?.[sourceId] || {}), ...guidanceOutcome.state },
                });
              } catch (error) {
                logger.warn(`[Jobs][${nodeId}] ${resolveSourceLabel(sourceId)} resolve could not persist its retry recommendation: ${error?.message || error}`);
                persistenceWarning = descriptionRecoveryPersistenceWarning(
                  resolveSourceLabel(sourceId),
                  error,
                  `${resolveSourceLabel(sourceId)}’s latest no-progress check could not be checkpointed, so the retry/skip recommendation was not advanced.`,
                );
              }
            }
            const unavailableWarning = unavailableRecoveryRows.length > 0 && providerRows.length > 0
              ? {
                  code: 'description-listing-unavailable', severity: 'block',
                  evidence: `${unavailableRecoveryRows.length} unresolved ${resolveSourceLabel(sourceId)} listing(s) were not present in the currently loaded provider results, so this Solve pass had no matching card to open.`,
                  suggestion: `The listing may have expired, or it may sit deeper in the results than this pass loaded. Deferred listings are not recorded as seen, so a later run can still collect them.`,
                  recoveryGuidance: guidanceOutcome.guidance,
                }
              : null;
            const warning = persistenceWarning || buildResolvedDescriptionWarning(
              sourceId, unavailableWarning, recovery.completeRows, recovery.emptyRows,
            );
            return {
              // A visible duplicate slice must never clear an older unresolved
              // source pool just because history/filtering left nothing new to
              // click in this window.
              items: recovery.completeRows,
              warning,
              meta: {
                attempted: 0, targeted: 0, enriched: 0, succeeded: 0,
                gatheredCount: 0,
                completeTotal: recovery.completeRows.length,
                empty: recovery.emptyRows.length, relevanceDropped,
                providerRowsLoaded: providerRows.length,
                unavailable: unavailableRecoveryRows.length,
                recoveryRecommendation: guidanceOutcome.guidance.recommendation,
                consecutiveNoMatchPasses: guidanceOutcome.guidance.consecutiveNoMatchPasses,
                unavailableSamples: unavailableRecoveryRows.slice(0, 5).map(job => ({ title: job.title, url: job.url })),
                emptySamples: recovery.emptyRows.slice(0, 5).map(job => ({ title: job.title, url: job.url })),
                relevanceRejected: [],
              },
            };
          }

          const walkPlan = buildPhysicalCardWalkPlan(providerRows, candidates);
          const expanded = await enrichResolvedJobDescriptions(page, candidates, sourceId, signal, walkPlan);
          const enhanced = Array.isArray(expanded?.jobs) ? expanded.jobs : [];
          const byKey = new Map(enhanced.map(job => [sourceJobKey(job), job]));
          // Account against the candidate list, rather than only `enhanced`:
          // the expander may omit an expired/null row altogether, and that must
          // be visible as an incomplete description rather than disappearing
          // from the attempt/success/empty reconciliation.
          const completeRows = [];
          const emptyRows = [];
          for (const candidate of candidates) {
            const row = byKey.get(sourceJobKey(candidate));
            // Glassdoor's as-linked job-page address only serves the walk.
            if (hasResolvedJobDescription(row)) {
              completeRows.push(withoutGlassdoorJobPageUrl(mergeResolvedDescriptionRecoveryCandidate(candidate, row, sourceId)));
            }
            else emptyRows.push(withoutGlassdoorJobPageUrl(candidate));
          }

          const newCandidates = candidates.filter(job => newRowKeys.has(sourceJobKey(job)));
          const recovery = reconcileResolvedDescriptionRecovery(
            appendNewDescriptionRecoverySourceJobs(sourceRecoveryJobs, sourceId, newCandidates),
            sourceId,
            [...completeRows, ...emptyRows],
          );
          const resolvedCompleteRows = usesRecoverySnapshot ? recovery.completeRows : completeRows;
          const resolvedEmptyRows = usesRecoverySnapshot ? recovery.emptyRows : emptyRows;
          // Newly collected listings, including ones still waiting for a
          // description: the card counts what was collected, not what is ready.
          const gatheredCount = newCandidates.length;
          const guidanceOutcome = keepNoMatchStreak(nextDescriptionRecoveryGuidance(
            sourceRecoverySnapshot?.descriptionRecoveryState?.[sourceId],
            {
              unavailableRows: unavailableRecoveryRows,
              emptyRows: resolvedEmptyRows,
              providerRowsLoaded: providerRows.length,
              attempted: expanded?.attemptedCount ?? candidates.length,
              recovered: completeRows.length,
              empty: resolvedEmptyRows.length,
              completeTotal: resolvedCompleteRows.length,
            },
          ));
          let persistenceWarning = null;
          if (usesRecoverySnapshot) {
            try {
              await persistSourceRecoveryJobs(recovery.recoveryJobs, {
                ...(sourceRecoverySnapshot?.descriptionRecoveryState || {}),
                [sourceId]: { ...(sourceRecoverySnapshot?.descriptionRecoveryState?.[sourceId] || {}), ...guidanceOutcome.state },
              }, { appendNew: queuedQuery });
            } catch (error) {
              logger.warn(`[Jobs][${nodeId}] ${resolveSourceLabel(sourceId)} resolve could not persist the description recovery pool: ${error?.message || error}`);
              persistenceWarning = descriptionRecoveryPersistenceWarning(
                resolveSourceLabel(sourceId),
                error,
                `Recovered ${resolveSourceLabel(sourceId)} descriptions could not be checkpointed, so this source was not marked complete.`,
              );
            }
          }

          const expansionWarning = expanded?.descError || expanded?.descWarning || null;
          const unavailableWarning = unavailableRecoveryRows.length > 0 && providerRows.length > 0
            ? {
                ...(expansionWarning || {}),
                code: expansionWarning?.code || 'description-listing-unavailable',
                severity: 'block',
                evidence: `${expansionWarning?.evidence ? `${expansionWarning.evidence} ` : ''}${unavailableRecoveryRows.length} unresolved ${resolveSourceLabel(sourceId)} listing(s) were not present in the currently loaded provider results and had no matching card to open.`,
                suggestion: expansionWarning?.suggestion || 'The missing listing may have expired, or it may sit deeper in the results than this pass loaded. Deferred listings are not recorded as seen, so a later run can still collect them.',
                recoveryGuidance: guidanceOutcome.guidance,
              }
            // The found-but-unrecovered path needs the guidance too, or the
            // stall streak has no way to reach the message the user reads.
            // Only attach it when rows are actually outstanding: with none,
            // buildResolvedDescriptionWarning returns its root warning as-is,
            // and a synthesized object here would invent a warning where the
            // pass genuinely produced none.
            : (resolvedEmptyRows.length > 0
              ? { ...(expansionWarning || {}), recoveryGuidance: guidanceOutcome.guidance }
              : expansionWarning);
          const warning = persistenceWarning || buildResolvedDescriptionWarning(
            sourceId,
            unavailableWarning,
            resolvedCompleteRows,
            resolvedEmptyRows,
          );

          return {
            // Crucial: do not merge the original list card when detail expansion
            // failed. The warning keeps the source actionable (retryable when the
            // failure can be retried, Skip-only for a terminal hard block); only
            // full JD rows may cross the resolver boundary into pendingJobs/scoring.
            items: resolvedCompleteRows,
            warning,
            meta: {
              attempted: expanded?.attemptedCount ?? candidates.length,
              targeted: candidates.length,
              ...(usesRecoverySnapshot ? { gatheredCount } : {}),
              enriched: completeRows.length,
              succeeded: completeRows.length,
              completeTotal: resolvedCompleteRows.length,
              empty: resolvedEmptyRows.length,
              relevanceDropped,
              providerRowsLoaded: providerRows.length,
              unavailable: unavailableRecoveryRows.length,
              recoveryRecommendation: guidanceOutcome.guidance.recommendation,
              consecutiveNoMatchPasses: guidanceOutcome.guidance.consecutiveNoMatchPasses,
              consecutiveNoProgressPasses: guidanceOutcome.guidance.consecutiveNoProgressPasses,
              recoveryStalled: guidanceOutcome.guidance.stalled,
              unavailableSamples: unavailableRecoveryRows.slice(0, 5).map(job => ({ title: job.title, url: job.url })),
              relevanceRejected: [],
              emptySamples: resolvedEmptyRows.slice(0, 5).map(job => ({ title: job.title, url: job.url })),
            },
          };
        }
      : null;

    // Skip on a platform that kept refusing descriptions: no window is opened.
    // The listings still unread are looked up on each employer's own site by
    // the one posting finder, and the ones it reads are saved exactly as a
    // browser pass saves the cards it opened.
    const readRecoveryRowsFromEmployerPostings = async () => {
      const unreadRows = sourceRecoveryCheckpointOwned
        ? filterJobsByDescriptionEvidence(sourceRecoveryJobs).dropped.filter(job => listingStateRank(job) < 3)
        : [];
      const outcome = await readListingsFromEmployerPostings(unreadRows, { signal, nodeId });
      const readRows = outcome.read.map(({ candidate, row }) => mergeResolvedDescriptionRecoveryCandidate(candidate, row, sourceId));
      const recovery = reconcileResolvedDescriptionRecovery(sourceRecoveryJobs, sourceId, readRows);
      let warning = null;
      if (readRows.length > 0) {
        try {
          await persistSourceRecoveryJobs(recovery.recoveryJobs);
        } catch (error) {
          logger.warn(`[Jobs][${nodeId}] ${recoveryLabel} employer-posting read could not be saved: ${error?.message || error}`);
          warning = descriptionRecoveryPersistenceWarning(
            recoveryLabel,
            error,
            `${recoveryLabel} listings read from employer postings could not be checkpointed, so they were not added.`,
          );
        }
      }
      // Listings neither the platform nor the employer's site gave up keep the
      // platform paused, so the Skip that asked for this read still decides.
      if (!warning && recovery.emptyRows.length > 0) {
        warning = {
          code: 'description-listing-unavailable', severity: 'block', shortLabel: 'Skip recommended',
          evidence: `${readRows.length} of ${outcome.attempted} unread ${recoveryLabel} listing(s) were read from the employers' own postings. ${recovery.emptyRows.length} still have no description.`,
          suggestion: 'Skip to continue without them. They stay owed, so a later scan opens them if they turn up again.',
        };
      }
      logger.info(`[Jobs][${nodeId}] ${recoveryLabel} employer-posting read: ${unreadRows.length} unread, ${outcome.attempted} looked up, ${readRows.length} read (${Object.entries(outcome.outcomes).map(([code, count]) => `${code}=${count}`).join(', ') || 'none'})`);
      return {
        resolved: true,
        items: warning ? [] : recovery.completeRows,
        warning,
        diag: {
          postprocessOutcome: 'ok',
          postprocessMeta: {
            employerPostingRead: true,
            attempted: outcome.attempted, targeted: unreadRows.length,
            enriched: readRows.length, succeeded: readRows.length,
            completeTotal: recovery.completeRows.length, empty: recovery.emptyRows.length,
          },
        },
      };
    };
    const readsEmployerPostings = employerPostingRead === true && canReadFromEmployerPostings(sourceId);
    if (employerPostingRead === true && !readsEmployerPostings) return { resolved: false, items: [], nextBlockedUrl: null };
    if (!readsEmployerPostings) logger.info(`[Jobs][${nodeId}] Opening resolve window for ${sourceId}: ${url}${secondTabUrl ? ' (2-tab)' : ''}`);
    let result;
    if (readsEmployerPostings) result = await readRecoveryRowsFromEmployerPostings();
    else try {
      // The window opens the folder of the site it shows (Glassdoor's,
      // ZipRecruiter's, Google's own folder; www.glassdoor.ca shares Glassdoor's
      // unless INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1) and reads that site's listings like a scrape does,
      // so it holds the site's scrape slot, then the folder's lock. A source
      // without its own folder keeps the shared folder and lock, as before.
      const resolveSite = solveSiteFor(sourceId, url);
      // Auto-Solve: close the window on a check only a person can pass
      // (which also releases the folder's reservation) instead of waiting.
      const resolveWindowOptions = autoSolve === true ? { parkOnHumanCheck: true } : {};
      if (resolveSite.profileId === 'shared') {
        result = await withSharedProfileLock(() => openCaptchaResolveWindow(
          url,
          event.sender,
          signal,
          inlineExtractorJS,
          secondTabUrl || null,
          inlineItemsPostprocessor,
          resolveWindowOptions,
        ), signal, `job source resolve:${sourceId}`);
      } else {
        result = await solveSiteRunner(event, { nodeId, jobRunId, signal })(
          { sourceId, host: resolveSite.host, url, label: `job source resolve:${sourceId}` },
          ({ profileId, userDataDir }) => openCaptchaResolveWindow(
            url,
            event.sender,
            signal,
            inlineExtractorJS,
            secondTabUrl || null,
            inlineItemsPostprocessor,
            { ...resolveWindowOptions, profileId, userDataDir },
          ),
        );
        // Stopped while waiting for the site: no window was opened.
        if (!result) return { resolved: false, items: [], nextBlockedUrl: null };
      }
    } catch (error) {
      // `handleSafe` intentionally preserves this throw as the IPC failure.
      // Still retain the terminal Solve state in the compact source/run receipt:
      // before this guard, a launch/navigation/postprocessor exception was the
      // one outcome missing from the pass trail. Do not retain error text here
      // (it can include a URL or provider text); the fixed code is enough to
      // distinguish it from a blocked-but-returned visible window.
      if (!signal?.aborted) {
        recordJobSourceResolvePass(sourceId, {
          outcome: 'failed',
          warning: { code: 'description-detail-error', severity: 'block' },
          checkpoint: recoveryCheckpointOutcome,
        }, { nodeId, jobRunId });
      }
      throw error;
    }
    const resolverNeedsDescriptions = !!resolveConfig?.requiresDescriptionEnrichment;
    const postprocessOutcome = result?.diag?.postprocessOutcome || null;
    const rawResolvedItems = Array.isArray(result?.items) ? result.items.map(j => ({ ...j, source: sourceId })) : [];
    // authWindows intentionally preserves raw rows when the source-specific
    // postprocessor throws so the caller can report an actionable failure. Do
    // not let that recovery convenience cross the scoring boundary with blank
    // DOM list cards: only already-description-complete rows may survive it.
    const extractedRaw = resolverNeedsDescriptions && postprocessOutcome === 'failed'
      ? rawResolvedItems.filter(hasResolvedJobDescription)
      : rawResolvedItems;
    // Match normal-search admission order for every resolver source: normalize
    // provider text, then preserve every returned result.
    repairJobsMojibake(extractedRaw);
    normalizeJobsMarkup(extractedRaw);
    const admittedRows = acceptProviderSearchResults(extractedRaw);
    // Same conservative country backstop as the main search: a recovered row
    // that affirmatively names a different country never reaches scoring.
    // Members judge country by their own location at the cap step below.
    const extracted = admittedRows;
    const enrichmentMeta = result?.diag?.postprocessMeta || null;
    const relevanceDropped = 0;
    const relevanceRejected = [];

    // Run the SAME age + history dedup the headless search path applies.
    // Without it, this path returned raw items, so every job the user already
    // saw on a prior run re-appeared (and got re-scored) each time they
    // re-solved a source's captcha. This path now only applies to browser-backed
    // sources; Indeed runs through its own browser launcher and does not use
    // resolve windows.
    const ageFiltered = filterJobsByPostedSince(extracted, activeSearchWindow.startTimestamp);
    const ageDropped = extracted.length - ageFiltered.length;
    // The deterministic pinned-title gate is gone; age-filtered rows flow
    // straight into history dedup, matching the main search path.
    let items = ageFiltered;
    let historyDropped = 0;
    let historyDropSamples = [];
    if (canvasFilePath) {
      // A Coordinator run drops a listing only when every member has already
      // shown or judged it; the Board judges the rest per member.
      const deduped = coordinatorSeenPartition(ageFiltered, coordinatorRun.members, await loadCoordinatorHistory(canvasFilePath));
      items = deduped.kept;
      historyDropped = deduped.removed;
      historyDropSamples = deduped.samples || [];
      try {
        const applied = filterAppliedListings(items, await loadAppliedListingKeys(canvasFilePath));
        items = applied.kept;
        if (applied.removed > 0) {
          historyDropped += applied.removed;
          logger.info(`[Jobs][${nodeId}] Applied-listing filter: dropped ${applied.removed} listing(s) already applied to`);
        }
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] Applied-listing filter unavailable: ${error?.message || error}`);
      }
    }
    const verdicts = applyMemberVerdicts(items, coordinatorRun.members, { queryMembers: coordinatorRun.queryMembers, sourceId });
    items = verdicts.jobs;
    const memberStamps = memberVerdictStamps(items, sourceJobKey);
    if (verdicts.dropped > 0) {
      logger.info(`[Jobs][${nodeId}] Resolve member filters dropped ${verdicts.dropped} listing(s) every member dropped`);
    }
    // Mirror the main search's final text cleanup and majority-English filter.
    // Resolve rows otherwise bypassed the single normalization chokepoint and
    // could carry raw markup or mojibake into scoring, cards, history, and
    // generated application documents.
    repairJobsMojibake(items);
    normalizeJobsMarkup(items);
    items = items.map(reconcileGlassdoorSalaryFromDescription);
    const resolveHealthWarning = sourceHealthWarningForRows(sourceId, items, nodeId);
    const descriptionEvidence = filterJobsByDescriptionEvidence(items);
    const officialResolution = await resolveGenericPostings(
      overlayResolvedRecoveryRows(scoreSafeRowsWithBoardClosed(descriptionEvidence), sourceRecoverySnapshot?.jobs));
    items = officialResolution.jobs;
    const languageFilter = await filterNonEnglishJobsInSlices(items);
    items = languageFilter.jobs;
    if (languageFilter.dropped.length > 0) {
      logger.info(`[Jobs][${nodeId}] Resolve dropped ${languageFilter.dropped.length} listing(s) whose descriptions are not primarily English — not scored or marked seen`);
    }
    // A successful challenge clear does not make a list-card stub score-safe.
    // Retain the actionable source warning when a detail pass still left rows
    // without evidence, rather than returning `resolved: true` and letting the
    // renderer silently clear the source card.
    // Board-closed rows are terminal (kept by the official-posting pass or gone),
    // never "still lack a full description": no further Solve can recover them.
    const resolveDescriptionWarning = buildResolvedDescriptionWarning(
      sourceId,
      result?.warning || null,
      items,
      descriptionEvidence.dropped.filter(job => listingStateRank(job) < 3),
    );
    const resolveWarning = resolveDescriptionWarning || resolveHealthWarning;

    logger.info(
      `[Jobs][${nodeId}] Resolve window closed for ${sourceId}; auto-detected=${result.resolved}; ` +
      `${enrichmentMeta ? 'score-safe-returned' : 'inline-extracted'}=${extractedRaw.length}, relevanceDropped=${relevanceDropped}, ageDropped=${ageDropped}, historyDropped=${historyDropped}, descriptionEvidenceDropped=${descriptionEvidence.dropped.length}, languageDropped=${languageFilter.dropped.length}, new=${items.length}` +
      `${enrichmentMeta ? `, detail attempted=${enrichmentMeta.attempted || 0}, enriched=${enrichmentMeta.enriched || 0}, empty=${enrichmentMeta.empty || 0}` : ''}`
    );
    // Keyed by sourceId so a multi-source recovery keeps every resolve;
    // re-resolving the same source replaces its entry (latest wins).
    const canWriteTelemetry = () => canWriteJobResolveTelemetry(nodeId, jobRunId);
    // Keep a separate, source/run-owned record of each generic Solve. The
    // existing `resolves[sourceId]` object intentionally remains latest-wins;
    // it cannot answer a retry-loop question when more than one current hub is
    // present in a FULL report. Do not pass samples, URLs, evidence, or other
    // listing-bearing values into this strict normalizer.
    const recordGenericResolvePass = (outcome, warning, checkpoint = recoveryCheckpointOutcome) => recordJobSourceResolvePass(
      sourceId,
      {
        outcome,
        warning,
        providerRowsLoaded: enrichmentMeta?.providerRowsLoaded,
        targeted: enrichmentMeta?.targeted,
        attempted: enrichmentMeta?.attempted,
        recovered: enrichmentMeta?.succeeded ?? enrichmentMeta?.enriched,
        completeTotal: enrichmentMeta?.completeTotal,
        empty: enrichmentMeta?.empty,
        unavailable: enrichmentMeta?.unavailable,
        consecutiveNoMatchPasses: enrichmentMeta?.consecutiveNoMatchPasses,
        consecutiveNoProgressPasses: enrichmentMeta?.consecutiveNoProgressPasses,
        recommendation: enrichmentMeta?.recoveryRecommendation,
        checkpoint,
      },
      { nodeId, jobRunId },
    );
    if (canWriteTelemetry()) {
      const priorResolveMergeNet = Number(jobsTelemetry.resolves[sourceId]?.cumulativeMergeNet) || 0;
      jobsTelemetry.resolves[sourceId] = {
      ts: Date.now(),
      runId: jobRunId || null,
      resolved: !!result.resolved,
      cumulativeMergeNet: priorResolveMergeNet,
      hasMergeTelemetry: jobsTelemetry.resolves[sourceId]?.hasMergeTelemetry === true,
      passTimestamps: nextResolvePassTrail(jobsTelemetry.resolves[sourceId]),
      extracted: extractedRaw.length,
      relevanceDropped,
      relevanceRejected,
      ageDropped,
      historyDropped,
      historyDropSamples,
      kept: items.length,
      officialPosting: officialResolution.officialPosting,
      officialDedupDropped: officialResolution.officialDedupDropped,
      languageDropped: languageFilter.dropped.length,
      descriptionEvidenceDropped: {
        total: descriptionEvidence.dropped.length,
        deferred: descriptionEvidence.quality.deferred,
        empty: descriptionEvidence.quality.empty,
        short: descriptionEvidence.quality.short,
        bySource: descriptionEvidence.quality.bySource,
        samples: descriptionEvidence.quality.samples,
      },
      // Why a 0-extract happened: how the window closed, what the extractor saw,
      // and the page state — so "inline-extracted 0 → new 0" stops being an
      // unexplained dead end in the bug report (see openCaptchaResolveWindow).
      diag: result.diag || null,
      enrichment: enrichmentMeta,
      warning: resolveWarning ? { code: resolveWarning.code, severity: resolveWarning.severity } : null,
      };
    }
    // Preserve the original search funnel. A Solve reopens a page that the
    // initial scrape already counted; adding its raw/retained rows here made a
    // 119-row Google result look like 129 provider rows even when the renderer
    // accepted zero new jobs. The resolve funnel below records the recovery
    // attempt; only the renderer has the cross-source dedup evidence needed to
    // describe a real queue contribution.
    if (canWriteTelemetry() && jobsTelemetry.search && (!jobsTelemetry.nodeId || jobsTelemetry.nodeId === nodeId)) {
      const bySource = jobsTelemetry.search.bySource || (jobsTelemetry.search.bySource = {});
      const prior = bySource[sourceId] || {};
      bySource[sourceId] = {
        ...prior,
        warning: resolveWarning ? {
          code: resolveWarning.code,
          severity: resolveWarning.severity,
          evidence: resolveWarning.evidence ? String(resolveWarning.evidence).slice(0, 700) : null,
        } : null,
        resolveFunnel: {
          extracted: extractedRaw.length,
          ageDropped,
          historyDropped,
          descriptionEvidenceDropped: descriptionEvidence.dropped.length,
          languageDropped: languageFilter.dropped.length,
          kept: items.length,
        },
      };
    }
    // Resolves run after the search phase. Update the per-source event trail so
    // diagnostics reflect the final card state, without reviving the completed
    // gather pipeline. The renderer event remains best-effort, matching the
    // LinkedIn Solve branch above.
    //
    // A pass whose window closed without clearing anything (`resolved:false`,
    // no rows) is not a finished source. With no rows, neither warning above
    // can form, so the old fallback stamped a clean `done`/count-0 beat — the
    // card showed a green checkmark with 0 jobs while the hub, told the pass
    // failed, restored its gate and kept offering "Solve all blocked sources".
    // Such a pass sends no terminal beat (the card restores its own actionable
    // warning) and, when it does carry a warning, is always an error.
    const unresolvedPass = !readsEmployerPostings && result?.resolved === false && items.length === 0;
    const resolveStatus = resolveWarning?.severity === 'info'
      ? 'skipped'
      : (resolveWarning?.severity === 'block' || resolveWarning?.severity === 'throttle' || unresolvedPass)
        ? 'error' : 'done';
    const sendsTerminalBeat = !(unresolvedPass && !resolveWarning);
    const resolveProgress = {
      nodeId,
      sourceId,
      jobRunId,
      status: resolveStatus,
      count: items.length,
      url,
      warning: resolveWarning,
      completed: 1,
      total: 1,
    };
    if (sendsTerminalBeat) {
      recordJobSourceProgress(resolveProgress, { updatePipeline: false, expectedNodeId: nodeId });
      if (!event.sender?.isDestroyed?.()) event.sender?.send?.('job-source-progress', resolveProgress);
    }
    // Multi-query sequential solve: if this source had more than one blocked query,
    // consume the exact checkpoint-owned queue first. That queue survives a
    // restart or another canvas claiming process-global diagnostics; telemetry
    // remains only a backward-compatible same-process fallback.
    let checkpointRemainingUrls = null;
    // An employer-posting read opened no blocked query, so the queue is untouched.
    // Neither is it for an unresolved pass: nothing on that query was read, so
    // it stays queued and the card's next Solve reopens it, as the card's own
    // "remaining queries are still queued in the backend" contract says.
    if (sourceRecoveryCheckpointOwned && !readsEmployerPostings && !unresolvedPass) {
      const queuedUrls = recoveryBlockedUrlsForSource(sourceRecoverySnapshot?.descriptionRecoveryState, sourceId);
      if (queuedUrls.length > 0) {
        const consumedQueue = consumeRecoveryBlockedUrl(
          sourceRecoverySnapshot?.descriptionRecoveryState,
          sourceId,
          url,
        );
        checkpointRemainingUrls = consumedQueue.remaining;
        try {
          await persistSourceRecoveryJobs(sourceRecoveryJobs, {
            ...consumedQueue.state,
          });
        } catch (error) {
          logger.warn(`[Jobs][${nodeId}] ${recoveryLabel} resolve could not persist the remaining blocked-query order: ${error?.message || error}`);
          // This pass returns no rows, so its count of rows handed to the
          // card is zero. Left at the pre-failure value, the report's completion
          // check counts rows the card never received as recovered.
          if (canWriteTelemetry() && jobsTelemetry.resolves?.[sourceId]) {
            jobsTelemetry.resolves[sourceId] = { ...jobsTelemetry.resolves[sourceId], resolved: false, kept: 0 };
          }
          const warning = descriptionRecoveryPersistenceWarning(
            recoveryLabel,
            error,
            `${recoveryLabel} cleared a blocked query but could not checkpoint the remaining query order.`,
          );
          recordGenericResolvePass('failed', warning, 'failed');
          return {
            resolved: false,
            staleRun: error?.code === 'DESCRIPTION_RECOVERY_SUPERSEDED',
            items: [],
            warning,
            nextBlockedUrl: null,
          };
        }
      }
    }
    const remaining = checkpointRemainingUrls ?? (unresolvedPass && sourceRecoveryCheckpointOwned
      ? recoveryBlockedUrlsForSource(sourceRecoverySnapshot?.descriptionRecoveryState, sourceId)
      : canWriteTelemetry()
        ? (jobsTelemetry.sourceBlockedUrls?.[sourceId] || []).filter(u => unresolvedPass || u !== url)
        : []);
    if (!readsEmployerPostings && !unresolvedPass && canWriteTelemetry() && jobsTelemetry.sourceBlockedUrls) jobsTelemetry.sourceBlockedUrls[sourceId] = remaining;
    // An unresolved pass ends the card's walk; the query it failed on is still
    // first in line, so there is no "next" query to hand back.
    const nextBlockedUrl = readsEmployerPostings || unresolvedPass ? null : remaining[0] || null;
    if (nextBlockedUrl) logger.info(`[Jobs][${nodeId}] Next blocked URL for ${sourceId}: ${nextBlockedUrl}`);
    recordGenericResolvePass(
      resolveWarning?.severity === 'block' || resolveWarning?.severity === 'throttle'
        ? 'blocked'
        : (result?.resolved === false ? 'failed' : 'completed'),
      resolveWarning,
    );
    // The gather stage stamped `sources-blocked` with this source still waiting
    // on a user decision. A pass that resolved it with no remaining block
    // warning and no queued blocked query retires that stage; otherwise every
    // later report keeps calling a finished run INDETERMINATE.
    if (canWriteTelemetry()
      && result?.resolved !== false
      && resolveWarning?.severity !== 'block'
      && resolveWarning?.severity !== 'throttle'
      && !readsEmployerPostings
      && remaining.length === 0) {
      recordSourceResolvedAfterGather(sourceId);
    }
    // Later steps may rebuild rows; the stream write needs each member's verdict.
    items = restampMemberVerdicts(items, memberStamps, sourceJobKey);
    // JobSourceCardNode's onResolved handler already reads `warning` off this
    // return to re-derive the hub's ScrapeWarningsPanel.
    return {
      resolved: !!result.resolved,
      items,
      warning: resolveWarning,
      nextBlockedUrl,
      // Additive, for the renderer's one-press blocked-query walk: how many
      // queued queries are still outstanding AFTER this pass, so the card can
      // say "query 3 of 7" and bound its own walk against a real number rather
      // than a guess. Older renderers ignore it; no migration needed.
      remainingBlockedCount: readsEmployerPostings ? 0 : remaining.length,
      attemptedBlockedUrl: readsEmployerPostings ? null : url,
      // Why a visible window closed unresolved, for the card's diagnostics.
      ...(unresolvedPass && result?.siteChangedError ? { siteChangedError: String(result.siteChangedError).slice(0, 500) } : {}),
      // Auto-Solve parked this source: its window showed a check only a person can pass.
      ...(unresolvedPass && result?.needsPerson === true ? { needsPerson: true, humanCheck: result.humanCheck || null } : {}),
      ...(readsEmployerPostings ? { employerPostingRead: { ...(enrichmentMeta || {}) } } : {}),
      // Google recovery returns the complete score-safe source subset from its
      // checkpoint, not an incremental provider page. Replacement semantics
      // keep repeated Solve attempts from inflating source/gathered counts when
      // the returned complete rows were already pending.
      // Google-only by design: it re-extracts its FULL provider list via
      // preloadResolvedJobList, so its pass legitimately replaces the source's
      // items. Other sources recover a visible subset and must merge, not
      // replace, or an unreached page would look like it vanished.
      replaceSourceItems: sourceId === 'google' && !!sourceRecoverySnapshot,
      // Listings newly collected by this pass (recovery-snapshot path only);
      // re-enriching existing rows counts 0.
      ...(Number.isFinite(enrichmentMeta?.gatheredCount) && !readsEmployerPostings
        ? { gatheredCount: enrichmentMeta.gatheredCount }
        : {}),
      // Append semantics: this pass adds recovered rows, it does not restate the
      // source's full set. Reporting every evidence drop as removed deleted
      // listings an earlier Solve had already completed — see retiredListingKeys.
      removedItemKeys: retiredListingKeys(descriptionEvidence.dropped, boardClosedRetirement(officialResolution)),
    };
    };
    // Every generic Solve may now consume an exact checkpoint-owned URL queue,
    // not only Google. Serialize its full read/visible-browser/write lifetime
    // per hub/run so two clicks cannot both consume the same queued query.
    return withDescriptionRecoveryLock({ canvasFilePath, nodeId, jobRunId, signal }, runGenericResolve);
  }, { beforeReply: checkpointContinuationBeforeReply('resolve-job-source'), captureListingLiveness: true });

  // Resume an Indeed scrape that was interrupted by a login-wall mid-pagination.
  // The user re-authenticates via Settings, then clicks Continue on the source
  // card. Runs only the remaining queries starting from the challenged page so
  // we don't repeat work already captured in pendingJobs.
  handleSafe('resume-job-source', async (event, { sourceId, nodeId, jobRunId = null, canvasFilePath, searchWindow, maxAgeDays, preferredLocation, resumeState, collectionLimits, enabledSourceIds, continuationIntentId = null, continuationLeaseToken = null, careerSnapshotId = null, operationAuthority = null, parentArtifactFingerprint = null, autoSolve = false } = {}, signal) => {
    requireSavedJobRecoveryCanvas(canvasFilePath);
    const continuationAdmission = await admitContinuationProviderWork(event, {
      canvasFilePath, nodeId, jobRunId, continuationIntentId, continuationLeaseToken,
      careerSnapshotId, operationAuthority, parentArtifactFingerprint,
    }, 'resume-job-source');
    if (!continuationAdmission.ok) return { resolved: false, operationSuperseded: true, items: [] };
    if (sourceId !== 'indeed') throw new Error('resume-job-source only supports indeed');
    if (!(await canPerformJobSourceAction(canvasFilePath, nodeId, jobRunId))) {
      logger.info(`[Jobs][${nodeId}] Indeed Continue ignored: its durable run is no longer current`);
      return { resolved: false, staleRun: true, items: [] };
    }
    // See resolve-job-source: a run without members is an orphan and is never continued.
    const { run: coordinatorRun, manifestRead } = await readCoordinatorRecoveryState(readRunManifest, canvasFilePath, nodeId, jobRunId);
    const orphanRefusal = orphanSoloRunRefusal(coordinatorRun, manifestRead);
    if (orphanRefusal) {
      logger.info(`[Jobs][${nodeId}] Indeed Continue refused: coordinator-run-mismatch (no Coordinator run to continue)`);
      return orphanRefusal;
    }
    const canWriteTelemetry = () => canWriteJobResolveTelemetry(nodeId, jobRunId);
    // `observed` carries only fixed, enumerated observations for the durable
    // receipt (today: the native verification window's terminal value). It is
    // deliberately separate from `detail`, which is free-form prose for the
    // live trail and can embed an osascript error string or a poll summary.
    const recordResumeAttempt = (attemptSourceId, mode, outcome, detail, observed = null) => {
      recordResumeAttemptTelemetry(attemptSourceId, mode, outcome, detail, { nodeId, jobRunId });
      // Durable per-source/run twin of the line above, recorded HERE rather
      // than at each branch so every present and future call site in this
      // handler is covered by construction. The live trail alone could not
      // answer this incident: it is wiped by this hub's next search, and a
      // report with more than one current Job Search hub drops that whole
      // surface, so three Continue clicks left no retrievable record at all.
      recordJobSourceResumeAttempt(attemptSourceId, {
        mode,
        outcome,
        nativeResult: observed?.nativeResult,
      }, { nodeId, jobRunId });
    };
    const normalizedCollectionLimits = normalizeJobCollectionLimits(collectionLimits);
    const activeSearchWindow = effectiveJobSearchWindow(searchWindow, maxAgeDays);
    const ageDays = activeSearchWindow.providerLookbackDays;
    // The mode a "Continue"/"Log in"/"Solve" click was showing when the user
    // acted, kept for the resumeAttempts trail below even once a branch clears
    // it off effectiveResumeState. Branches that fall through into the generic
    // resume further down (e.g. a successful native login, see the comment at
    // its recordResumeAttempt call below) deliberately let the final resume
    // record its own trail entry too, so the trail reads e.g.
    // "logged-in -> resolved" instead of collapsing to one line.
    const attemptMode = resumeState?.mode || 'resume';
    if (!getRunnableJobSourceIds(enabledSourceIds, ACTIVE_SOURCE_IDS, normalizedCollectionLimits).includes(sourceId)) {
      recordResumeAttempt(sourceId, attemptMode, 'blocked', 'source disabled');
      return { resolved: false, disabled: true, items: [] };
    }
    // An older login card carries no query plan: read what Indeed still owes
    // from this run's own manifest (its frozen pairs and Indeed's ledger).
    if (resumeState?.fromRunLedger === true && !(Array.isArray(resumeState.remainingQueries) && resumeState.remainingQueries.length > 0)) {
      let ledgerState = null;
      try {
        const runState = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
        if (runState?.manifest?.runId === jobRunId) ledgerState = indeedNativeLoginResumeStateFromManifest(runState.manifest);
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] Indeed Continue could not read its run ledger: ${error?.message || error}`);
      }
      if (!ledgerState) {
        recordResumeAttempt(sourceId, attemptMode, 'blocked', 'no unfinished Indeed queries in the run ledger');
        return { resolved: false, items: [] };
      }
      logger.info(`[Jobs][${nodeId}] Indeed Continue rebuilt ${ledgerState.remainingQueries.length} unfinished queries from the run ledger`);
      resumeState = { ...ledgerState, mode: resumeState.mode || ledgerState.mode };
    }
    if (resumeState?.mode === 'retry-descriptions') {
      const retryRows = Array.isArray(resumeState.jobs) ? resumeState.jobs : [];
      if (retryRows.length === 0) {
        recordResumeAttempt(sourceId, attemptMode, 'blocked', 'no descriptions to retry');
        return { resolved: false, items: [] };
      }
      logger.info(`[Jobs][${nodeId}] Retrying ${retryRows.length} exact Indeed description(s)`);
      // Each listing is re-read on its own Indeed site (the host its location
      // maps to, exactly as the retry builds its URL), so the rows are split by
      // site: each group holds that site's scrape slot, then its folder's lock,
      // and opens that folder. A site stopped while waiting gives its rows back
      // unread.
      const retryGroups = groupRowsBySite(retryRows, row => indeedHostForLocation(row?.location || ''));
      const runOnIndeedSite = solveSiteRunner(event, { nodeId, jobRunId, signal });
      const retryResults = [];
      for (const group of retryGroups) {
        if (signal?.aborted) { retryResults.push(null); continue; }
        retryResults.push(await runOnIndeedSite(
          { sourceId: 'indeed', host: group.host, label: 'job Indeed description retry' },
          ({ profileId, userDataDir }) => retryIndeedDescriptions(group.rows, signal, userDataDir, { profileId }),
        ));
      }
      const retried = mergeDescriptionRetryResults(retryGroups, retryResults);
      const retriedItems = Array.isArray(retried.jobs) ? retried.jobs : retryRows;
      repairJobsMojibake(retriedItems);
      normalizeJobsMarkup(retriedItems);
      const descriptionEvidence = filterJobsByDescriptionEvidence(retriedItems);
      const officialResolution = await settleScrapedRowsForScoring(scoreSafeRowsWithBoardClosed(descriptionEvidence), { signal });
      let items = officialResolution.jobs;
      const boardClosedOutcome = boardClosedRetirement(officialResolution);
      const retriedUnavailable = Array.isArray(retried.unavailable) ? retried.unavailable : [];
      const retriedBoardClosedKept = retriedUnavailable.filter(item => boardClosedOutcome.keptKeys.has(item?.key)).length;
      // Use the recovered final description before exposing score-ready rows.
      const languageFilter = await filterNonEnglishJobsInSlices(items);
      items = languageFilter.jobs;
      if (languageFilter.dropped.length > 0) {
        logger.info(`[Jobs][${nodeId}] Description retry dropped ${languageFilter.dropped.length} listing(s) whose descriptions are not primarily English — not scored or marked seen`);
      }
      if (canWriteTelemetry()) {
        const priorResolveMergeNet = Number(jobsTelemetry.resolves.indeed?.cumulativeMergeNet) || 0;
        jobsTelemetry.resolves.indeed = {
        ts: Date.now(),
        runId: jobRunId || null,
        kind: 'description-retry',
        cumulativeMergeNet: priorResolveMergeNet,
        hasMergeTelemetry: jobsTelemetry.resolves.indeed?.hasMergeTelemetry === true,
        extracted: officialResolution.jobs.length,
        kept: items.length,
        languageDropped: languageFilter.dropped.length,
        descriptionEvidenceDropped: descriptionEvidence.dropped.length,
        attemptedDescriptions: retried.attempted || 0,
        recoveredDescriptions: retried.recovered || 0,
        remainingDescriptions: retried.remaining || 0,
        // Indeed's "gone" page is a board verdict now: only the rows the
        // official-posting pass did not keep were removed. The kept ones are counted apart.
        unavailableDescriptions: retriedUnavailable.filter(item =>
          !boardClosedOutcome.keptKeys.has(item?.key) && !boardClosedOutcome.deferredKeys.has(item?.key)),
        ...(retriedBoardClosedKept > 0 ? { boardClosedKept: retriedBoardClosedKept } : {}),
        challengeReason: retried.challengeReason || null,
        };
      }
      const retryDetail = `${items.length} description(s) recovered of ${retried.attempted || 0} attempted; descriptionEvidenceDropped=${descriptionEvidence.dropped.length}, languageDropped=${languageFilter.dropped.length}`;
      recordResumeAttempt(sourceId, attemptMode, 'resolved', retryDetail);
      const retryProgress = {
        nodeId,
        sourceId,
        jobRunId,
        status: 'done',
        count: items.length,
        warning: null,
        completed: 1,
        total: 1,
        detail: `description retry: ${retryDetail}`,
      };
      recordJobSourceProgress(retryProgress, { updatePipeline: false, expectedNodeId: nodeId });
      if (!event.sender?.isDestroyed?.()) event.sender?.send?.('job-source-progress', retryProgress);
      return {
        resolved: true,
        items,
        replaceMatchingItems: true,
        // `retried.unavailable` is an explicit observation — Indeed served a
        // "this job is no longer available" page. That is a BOARD verdict now: the
        // row retires only if the official-posting pass did not keep it (a kept
        // board-closed row is in `items`, replaced in place), so kept keys are
        // subtracted. The evidence drops go through the same retirement
        // filter the append paths use, for a reason replaceMatchingItems does
        // not cover: this pass can stop early. retryIndeedJobDescriptions breaks
        // out of its loop on the first challenge signal, so every target it
        // never opened comes back exactly as it went in — still description-less
        // — and lands in the drop set. replaceMatchingItems only protects rows
        // whose keys are present in `items`, and an unreached row is by
        // definition absent from it, so deriving removedItemKeys from the whole
        // drop set deleted listings this retry never even attempted. See
        // retiredListingKeys.
        removedItemKeys: [...new Set([
          ...retriedUnavailable.map(item => item?.key),
          ...retiredListingKeys(descriptionEvidence.dropped, boardClosedOutcome),
        ].filter(key => key && !boardClosedOutcome.keptKeys.has(key) && !boardClosedOutcome.deferredKeys.has(key)))],
      };
    }
    let effectiveResumeState = resumeState || {};
    // Whether a real Chrome window has owned the screen since the ownership
    // check at the top of this handler. Both native branches below hand the
    // shared profile to a window the user can leave open for an unbounded
    // stretch of wall-clock time; see this flag's one reader, just above the
    // resume scrape.
    let nativeWindowSettled = false;
    // "Continue" used to just re-run the same failing scrape: a logged-out
    // Indeed session redirects to its sign-in page, which flashed onscreen for
    // a second or two inside the "Job Collector / Checking session… /
    // Verifying login…" overlay and closed again before the user could do
    // anything with it — there was no way to actually log in from the card.
    // This branch is what gives the user a real, usable window: it opens
    // native Chrome (real macOS Keychain — see BUG 3, the reason the scrape
    // browser's mock-keychain profile could never read back a login done any
    // other way) and only falls through to the resume once that login is
    // confirmed connected.
    // The Indeed site (and so the browser folder) this Continue's login or
    // check belongs to: the challenge page's own site, else the site of the
    // first location group still owed (the walk that stopped first). With
    // several sites owed, the login opens that first site's folder; another
    // site's folder that also has no session shows its own needs-login after
    // the resume reaches it.
    // A challenge on a sign-in host (secure.indeed.com) names no site, so the
    // owed walk's site decides then: a ca.indeed.com walk that was sent to
    // secure.indeed.com must still sign in to ca.indeed.com's folder.
    const indeedContinueSite = (() => {
      const challengeAt = String(effectiveResumeState.challengeUrl || '');
      const owed = Array.isArray(effectiveResumeState.remainingQueries) ? effectiveResumeState.remainingQueries : [];
      let owedHost = null;
      if (owed.length > 0) {
        const owedIndexes = Array.isArray(effectiveResumeState.queryIndexes) && effectiveResumeState.queryIndexes.length === owed.length
          ? effectiveResumeState.queryIndexes
          : owed.map((_query, index) => index);
        const [firstGroup] = groupResumeByLocation({ queries: owed, startPages: owed.map(() => 0), pageBudgets: null, queryIndexes: owedIndexes }, coordinatorRun.queryLocations);
        owedHost = indeedHostForLocation(firstGroup?.location || '');
      }
      // The first candidate that is one of Indeed's search sites wins.
      return solveSiteFor('indeed', challengeAt || null, owedHost);
    })();
    if (effectiveResumeState.mode === 'native-login') {
      // withSharedProfileLock is FIFO, so a second card's "Log in" click queues
      // BEHIND the first one's whole window lifetime — by the time it runs,
      // accounts.js's activeLoginFlows single-flight entry has already been
      // deleted and it would open a redundant second window seconds after the
      // user finished logging in. Dedupe on a login this process just completed
      // instead of on the disk cache, which is exactly the thing that can be
      // stale (a stale connected:true is what produced this bug in the first
      // place, so it must never be allowed to skip the window on its own).
      // Deliberately NOT fenced by canWriteTelemetry(): this stamp and its read
      // are a browser-resource decision about the single shared Chrome profile,
      // not a diagnostics write. A card restored from its durable manifest is
      // authorized by canPerformJobSourceAction (from disk) yet legitimately
      // does not own the in-process telemetry, so fencing left the stamp
      // unwritten, disarmed the dedupe process-wide, and opened a redundant
      // second native login window seconds after the user finished signing in.
      // The trail entry below stays fenced — inside recordResumeAttemptTelemetry,
      // which is the correct layer for it.
      // Per folder: a login in www.indeed.com's folder says nothing about the
      // ca.indeed.com copy.
      const folderLoginAt = indeedLoginConfirmedAt(indeedContinueSite.profileId);
      if (Date.now() - folderLoginAt < RECENT_INDEED_LOGIN_MS) {
        logger.info(`[Jobs][${nodeId}] Indeed login already completed ${Math.round((Date.now() - folderLoginAt) / 1000)}s ago — resuming without opening a second window`);
        recordResumeAttempt(sourceId, attemptMode, 'logged-in', 'reused the login completed moments earlier');
        effectiveResumeState = { ...effectiveResumeState, mode: null };
      }
    }
    // A person may already have signed in (from the card or Settings) after
    // the run marked Indeed logged out. Auto-Solve then needs no window: the
    // session cookie in Indeed's own folder is the same proof the scrape's
    // preflight uses, and a dead one only brings the needs-login card back,
    // which the no-progress rule bounds. A manual press still opens the window.
    if (autoSolve === true && effectiveResumeState.mode === 'native-login') {
      // The read opens a Chrome on the folder, so it takes the folder lock: a
      // walk that holds the lock (another Coordinator's scrape, a Solve) must
      // not lose its folder to this read before it reserves it. It never waits
      // for that lock: a held or queued folder reads as not known, and the card
      // stays parked for the person. The walk's own host is read too (a
      // ca.indeed.com walk on the shared 'indeed' folder checks ca.indeed.com,
      // as its scrape preflight does).
      const cookie = await readFolderWhenFree({
        profileId: indeedContinueSite.profileId,
        read: () => readPlatformAuthCookieState('indeed', { profileId: indeedContinueSite.profileId, host: indeedContinueSite.host }),
        getLockSnapshot: getPlatformProfileLockSnapshot,
        withFolderLock: withProfileLock,
        signal,
        label: 'job Indeed auto-solve cookie read',
      });
      if (cookie?.folderBusy) {
        logger.info(`[Jobs][${nodeId}] Auto-Solve skipped the Indeed session-cookie check: the ${indeedContinueSite.profileId} browser folder is in use by another walk`);
      }
      if (cookie?.known && cookie.present) {
        logger.info(`[Jobs][${nodeId}] Auto-Solve found Indeed signed in (session cookie present) — resuming without a login window`);
        recordResumeAttempt(sourceId, attemptMode, 'logged-in', 'auto-solve: Indeed session cookie present');
        effectiveResumeState = { ...effectiveResumeState, mode: null };
      }
    }
    // Auto-Solve never opens a window that waits for a person: Indeed's sign-in
    // and its verification check both need one, so the source is left for them.
    if (autoSolve === true && (effectiveResumeState.mode === 'native-login' || effectiveResumeState.mode === 'native-challenge')) {
      logger.info(`[Jobs][${nodeId}] Auto-Solve left Indeed for the person: ${effectiveResumeState.mode} needs someone at the window`);
      recordResumeAttempt(sourceId, attemptMode, 'blocked', `auto-solve parked: ${effectiveResumeState.mode}`);
      return { resolved: false, items: [], needsPerson: true, humanCheck: { kind: effectiveResumeState.mode } };
    }
    if (effectiveResumeState.mode === 'native-login') {
      logger.info(`[Jobs][${nodeId}] Opening native Chrome login for Indeed (resuming a needs-login card)`);
      let loginResult;
      try {
        // Accounts registers its same-platform single-flight BEFORE acquiring
        // the profile FIFO. Calling it directly lets a simultaneous Settings
        // login adopt this promise while it waits; wrapping it here would hide
        // that entry until after the first window closes and open a redundant
        // sequential login window.
        loginResult = await runPlatformLoginFlow('indeed', event.sender, { signal, host: indeedContinueSite.host });
      } catch (error) {
        recordResumeAttempt(sourceId, attemptMode, 'error', error?.message || String(error));
        return {
          resolved: false, items: [],
          warning: {
            code: 'needs-login', severity: 'block',
            actionLabel: 'Log in',
            evidence: `Native Indeed login failed to open: ${error?.message || error}`,
            suggestion: 'Close any other open Chrome login window and click Log in again.',
            resumeState: effectiveResumeState,
          },
        };
      }
      // `inconclusive` means the flow never established anything — most often
      // openLoginWindow threw before a window opened (another visible window
      // already holds the shared-profile reservation) and accounts.js preserved
      // the PRIOR cached verdict rather than overwriting it. That prior value
      // can be the very stale connected:true that sent us here, so treating it
      // as a fresh login would record "logged-in", re-run the identical scrape,
      // hit the identical wall, and bury the real cause (nothing ever opened).
      if (!loginResult?.connected || loginResult?.inconclusive) {
        recordResumeAttempt(sourceId, attemptMode, 'login-failed', loginResult?.inconclusive
          ? `login window could not run: ${loginResult?.reason || 'inconclusive'}`
          : (loginResult?.reason || 'not connected'));
        return {
          resolved: false, items: [],
          warning: {
            code: 'needs-login', severity: 'block',
            actionLabel: 'Log in',
            evidence: loginResult?.reason || 'Indeed login window closed without a confirmed connection.',
            suggestion: 'Complete the sign-in in the Chrome window, then click Log in again.',
            resumeState: effectiveResumeState,
          },
        };
      }
      // This intentionally records a second trail entry below: a successful
      // login is only half the story. The scrape that follows records its own
      // entry, so the trail reads "logged-in → resolved" or the far more
      // diagnostic "logged-in → blocked (warning: needs-login)" — a login
      // that reports success and STILL leaves the scrape logged out is
      // exactly the failure this whole change exists to make visible.
      recordResumeAttempt(sourceId, attemptMode, 'logged-in', loginResult?.reason || 'native login confirmed connected');
      // Unfenced for the same reason as the read above: a shared-profile fact,
      // not telemetry. Do not reintroduce a run fence here.
      stampIndeedLoginConfirmed(indeedContinueSite.profileId);
      nativeWindowSettled = true;
      effectiveResumeState = { ...effectiveResumeState, mode: null };
    }
    if (effectiveResumeState.mode === 'native-challenge') {
      const challengeUrl = String(effectiveResumeState.challengeUrl || '');
      if (!challengeUrl) {
        recordResumeAttempt(sourceId, attemptMode, 'blocked', 'no challengeUrl in resume state');
        return { resolved: false, items: [] };
      }
      logger.info(`[Jobs][${nodeId}] Handing Indeed challenge to native Chrome: ${challengeUrl}`);
      let nativeResult;
      try {
        // Keep the Indeed browser queue exclusive while real Chrome owns
        // Indeed's own profile folder; the helper itself transfers/resolves the reservation.
        // The check is a person's, not a scrape, so it takes no site slot (the
        // resume scrape below does). It holds the challenged site's folder lock;
        // the window adds its app bundle's native-window lock.
        const challengeFolderId = indeedContinueSite.profileId;
        await ensurePlatformProfileWaiting(challengeFolderId, signal, 'job Indeed native challenge folder seed');
        nativeResult = await withProfileLock(challengeFolderId, () => openNativeIndeedChallengeWindow(challengeUrl, event.sender, { challengeObserved: true, signal, profileId: challengeFolderId }), signal, 'job Indeed native challenge');
      } catch (error) {
        recordResumeAttempt(sourceId, attemptMode, 'error', error?.message || String(error), { nativeResult: 'launch-error' });
        return {
          resolved: false, items: [],
          warning: {
            code: 'scrape-failed', severity: 'block',
            evidence: `Could not open native Indeed verification: ${error?.message || error}`,
            suggestion: 'Close other Chrome login windows and click Continue again.',
            resumeState: effectiveResumeState,
          },
        };
      }
      const nativeOutcome = String(nativeResult?.result || '');
      // Already an observation-only sentence built by the window itself (poll
      // counts, poll errors, and whether an indeed.com tab was ever visible).
      // Carry it verbatim into the warning; never let the copy around it assert
      // a cause the observer did not actually see.
      const pollSummary = String(nativeResult?.pollEvidenceSummary || '').trim();
      // recordResumeAttemptTelemetry slices `detail` at 200 characters and the
      // summary can embed a 200-character osascript error, so the trail gets a
      // self-marked short form rather than a silently amputated tail. The
      // warning above keeps the full text.
      const pollSummaryForTrail = pollSummary.length > 90 ? `${pollSummary.slice(0, 90)}… (truncated; see warning)` : pollSummary;
      // The split itself lives in nativeChallengeTerminalDisposition so the
      // shipped decision is the thing under test, not a restatement of it.
      const nativeDisposition = nativeChallengeTerminalDisposition(nativeOutcome);
      if (nativeDisposition === 'blocked') {
        recordResumeAttempt(sourceId, attemptMode, 'blocked', `native challenge ended ${nativeOutcome}${pollSummaryForTrail ? `; ${pollSummaryForTrail}` : ''}`, { nativeResult: nativeOutcome });
        return {
          resolved: false, items: [],
          warning: {
            code: 'scrape-failed', severity: 'block',
            evidence: `Native Indeed verification ended ${nativeOutcome}.${pollSummary ? ` Observer: ${pollSummary}.` : ''}`,
            suggestion: nativeOutcome === 'hard-block'
              ? 'Indeed returned a non-interactive block. Wait before retrying, or use a different network/session.'
              : 'Complete the check in the real Chrome window, then click Continue again.',
            resumeState: effectiveResumeState,
          },
        };
      }
      if (nativeDisposition !== 'cleared') {
        // Inconclusive, not negative — see NATIVE_CHALLENGE_OBSERVED_NEGATIVES.
        // Fall through to the resume scrape and let it decide: if the profile is
        // still walled it returns its own challenge/needs-login warning, and if
        // the user's verification really did land the rows simply arrive.
        // Recorded as a distinct outcome so the trail can tell "cleared then
        // resumed" apart from "no clearance observed, probed anyway"; the scrape
        // below records its own entry, the same two-line pattern the native-login
        // branch uses ("logged-in -> resolved").
        // `nativeResult` is the enum half of the same observation: an empty or
        // unrecognised terminal normalizes to 'unknown' rather than being
        // dropped, because "the window reported nothing we recognise" is
        // exactly the state that produced this incident.
        recordResumeAttempt(sourceId, attemptMode, 'unverified', `native challenge ended ${nativeOutcome || 'with no reported result'}; probing with the resume scrape${pollSummaryForTrail ? `; ${pollSummaryForTrail}` : ''}`, { nativeResult: nativeOutcome || 'unknown' });
      } else {
        // The affirmative half of the same distinction. Without this line the
        // trail showed nothing at all for a window that DID report a clean
        // first-party tab, so a report could not tell a user's successful
        // verification apart from a Continue click that never reached the
        // window — and 'cleared' would never appear in the durable receipt.
        recordResumeAttempt(sourceId, attemptMode, 'cleared', `native challenge ended cleared${pollSummaryForTrail ? `; ${pollSummaryForTrail}` : ''}`, { nativeResult: 'cleared' });
      }
      nativeWindowSettled = true;
      effectiveResumeState = { ...effectiveResumeState, mode: null };
    }
    if (effectiveResumeState.mode === 'retry-later') {
      // A non-interactive block has no login/captcha for the user to clear —
      // re-running IS the retry they asked for. Log it explicitly so a bug
      // report shows this was a deliberate immediate retry, not a silent
      // no-op that happens to look identical to one.
      logger.info(`[Jobs][${nodeId}] Retrying Indeed after a non-interactive block (mode=retry-later)`);
    }
    // A native window can own the screen for the full five-minute ceiling, and
    // the run that authorized this click can retire inside it: the user gives up,
    // closes the window, and starts a fresh search on this same hub, which writes
    // a new jobRunId over this run's manifest. Nothing further down would notice.
    // The resume would queue on the FIFO shared-profile lock, run a COMPLETE
    // Indeed pass for a retired run, delay the new search by exactly that pass,
    // and emit job-source-progress under a token the renderer discards. Re-read
    // the same durable manifest the handler entry checked — it is the only input
    // that can have changed while the window was up.
    if (nativeWindowSettled && !(await canPerformJobSourceAction(canvasFilePath, nodeId, jobRunId))) {
      logger.info(`[Jobs][${nodeId}] Indeed resume abandoned after the native window settled: its durable run is no longer current`);
      return { resolved: false, staleRun: true, items: [] };
    }
    const { remainingQueries, startPage = 0 } = effectiveResumeState;
    if (!Array.isArray(remainingQueries) || remainingQueries.length === 0) {
      recordResumeAttempt(sourceId, attemptMode, 'blocked', 'no remaining queries in resume state');
      return { resolved: false, items: [] };
    }
    // Only the extractor-authored fixed-width numeric vector is accepted.
    // Omit malformed/legacy metadata so the extractor takes its conservative
    // one-page-per-query resume path rather than reallocating Auto depth.
    const resumePageBudgets = Array.isArray(effectiveResumeState.pageBudgets)
      && effectiveResumeState.pageBudgets.length === remainingQueries.length
      && effectiveResumeState.pageBudgets.every(value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000)
      ? effectiveResumeState.pageBudgets.slice()
      : null;
    const resumeStartPages = Array.isArray(effectiveResumeState.startPages)
      && effectiveResumeState.startPages.length === remainingQueries.length
      ? effectiveResumeState.startPages.map(page => Math.max(0, Math.floor(Number(page) || 0)))
      : remainingQueries.map((_query, index) => index === 0 ? Math.max(0, Math.floor(Number(startPage) || 0)) : 0);
    // A filtered automatic recovery may contain only q2/q3 of the original
    // plan. Keep those original durable ledger indexes through an interactive
    // login/challenge continuation; malformed legacy state falls back to the
    // continuation's local order rather than trusting arbitrary values.
    const resumeQueryIndexes = Array.isArray(effectiveResumeState.queryIndexes)
      && effectiveResumeState.queryIndexes.length === remainingQueries.length
      && effectiveResumeState.queryIndexes.every(index => Number.isSafeInteger(index) && index >= 0)
      ? effectiveResumeState.queryIndexes.slice()
      : remainingQueries.map((_query, index) => index);
    // A Coordinator card sends no location: each pair carries its own, so the
    // remaining queries walk in one run per location.
    const location = String(preferredLocation || '').trim();
    logger.info(`[Jobs][${nodeId}] Resuming Indeed: ${remainingQueries.length} remaining queries from pages [${resumeStartPages.map(page => page + 1).join(', ')}] (location=${location || 'per pair'})`);
    // Pairs each row's group could have come from, for the member cap and stamps.
    const rowPairs = new Map();
    // Each location group walks its own Indeed site (the host its location
    // maps to), so it holds that site's scrape slot, then that site's browser
    // folder lock, and scrapes in that folder: a "Continue" never overlaps
    // another Coordinator's scrape of the same site, and never walks
    // ca.indeed.com in www.indeed.com's folder. Groups run one after another;
    // a group is released before the next one waits, so no slot is nested.
    const runOnIndeedSite = solveSiteRunner(event, { nodeId, jobRunId, signal });
    const groups = groupResumeByLocation({
      queries: remainingQueries, startPages: resumeStartPages, pageBudgets: resumePageBudgets, queryIndexes: resumeQueryIndexes,
    }, coordinatorRun.queryLocations);
    const results = [];
    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];
      const groupSite = solveSiteFor('indeed', indeedHostForLocation(group.location || ''));
      const groupResult = await runOnIndeedSite({ sourceId: 'indeed', host: groupSite.host, label: 'job Indeed resume scrape' }, async ({ profileId, userDataDir }) => {
        const walked = await runInScrapeCall({
          runId: jobRunId, nodeId, sourceId: 'indeed', hostKey: `indeed@${groupSite.host}`, visitedSourceIds: ['indeed'],
        }, () => fetchIndeedListingsBrowser(
          group.queries, signal, ageDays, userDataDir, null, group.startPages, null, group.location,
          normalizedCollectionLimits, group.pageBudgets, true, group.queryIndexes, activeSearchWindow.startTimestamp,
          null, null, null, null, null, null, profileId,
        ));
        // Observation of the session this resumed scrape actually ran with (see
        // BUG 3/4), plus BUG 5's cache truth check — a warning proving the
        // session is dead must downgrade the cached "connected" status. Kept
        // per folder: a regional folder's verdict stays on that folder.
        await syncIndeedSessionStatusFromScrape(walked?.sessionDiagnostics, walked?.warning, {
          telemetryOwnership: { nodeId, jobRunId },
          profileId,
        });
        return walked;
      });
      // Stopped while waiting for the site: the remaining groups are not walked.
      if (!groupResult) break;
      for (const item of Array.isArray(groupResult?.items) ? groupResult.items : []) {
        // A listing several location groups return belongs to every group's pairs.
        const pairKey = sourceJobKey({ ...item, source: sourceId });
        rowPairs.set(pairKey, [...new Set([...(rowPairs.get(pairKey) || []), ...group.queryIndexes])]);
      }
      if (indeedGroupEndsResume(groupResult) && g < groups.length - 1) {
        results.push({ ...groupResult, warning: carryUnrunGroups(groupResult.warning, groups.slice(g + 1)) });
        break;
      }
      results.push(groupResult);
    }
    const result = mergeIndeedGroupResults(results);
    // Stopped before any site was granted: nothing was walked, nothing to report.
    if (!result && signal?.aborted) return { resolved: false, items: [] };
    const extracted = Array.isArray(result?.items) ? result.items.map(j => ({ ...j, source: sourceId })) : [];
    // Raw source-returned rows stay distinct from the subset that clears the
    // history/description gates below. This value is also returned to the
    // renderer so its collected counter remains in the same dimension as the
    // initial search's `gatheredCount`.
    const gathered = Math.max(0, Number(extracted.length) || 0);
    // Same conservative country backstop as the main search path.
    // Members judge country by their own location at the cap step below.
    const ageFiltered = filterJobsByPostedSince(extracted, activeSearchWindow.startTimestamp);
    const ageDropped = extracted.length - ageFiltered.length;
    // The deterministic pinned-title gate is gone; age-filtered rows flow
    // straight into history dedup, matching the main search path.
    let items = ageFiltered;
    let historyDropped = 0;
    let historyDropSamples = [];
    if (canvasFilePath) {
      // A Coordinator run drops a listing only when every member has already
      // shown or judged it; the Board judges the rest per member.
      const deduped = coordinatorSeenPartition(ageFiltered, coordinatorRun.members, await loadCoordinatorHistory(canvasFilePath));
      items = deduped.kept;
      historyDropped = deduped.removed;
      historyDropSamples = deduped.samples || [];
      try {
        const applied = filterAppliedListings(items, await loadAppliedListingKeys(canvasFilePath));
        items = applied.kept;
        if (applied.removed > 0) {
          historyDropped += applied.removed;
          logger.info(`[Jobs][${nodeId}] Applied-listing filter: dropped ${applied.removed} listing(s) already applied to`);
        }
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] Applied-listing filter unavailable: ${error?.message || error}`);
      }
    }
    const verdicts = applyMemberVerdicts(items, coordinatorRun.members, {
      queryMembers: coordinatorRun.queryMembers,
      sourceId,
      pairIndexesOf: row => rowPairs.get(sourceJobKey(row)) || null,
    });
    items = verdicts.jobs;
    const memberStamps = memberVerdictStamps(items, sourceJobKey);
    if (verdicts.dropped > 0) {
      logger.info(`[Jobs][${nodeId}] Resume member filters dropped ${verdicts.dropped} listing(s) every member dropped`);
    }
    // Keep the recovery path on the same last-mile contract as a normal search:
    // source text must be clean and complete before it reaches scoring, cards,
    // or the seen-history writer. A native challenge resume used to skip all of
    // these chokepoints and could score a blank DOM/list-card row.
    repairJobsMojibake(items);
    normalizeJobsMarkup(items);
    const resumeHealthWarning = sourceHealthWarningForRows(sourceId, items, nodeId);
    const descriptionEvidence = filterJobsByDescriptionEvidence(items);
    const officialResolution = await settleScrapedRowsForScoring(scoreSafeRowsWithBoardClosed(descriptionEvidence), { signal });
    items = officialResolution.jobs;
    // Keep the resumed scoring queue on the same majority-English policy.
    const languageFilter = await filterNonEnglishJobsInSlices(items);
    items = languageFilter.jobs;
    if (languageFilter.dropped.length > 0) {
      logger.info(`[Jobs][${nodeId}] Indeed resume dropped ${languageFilter.dropped.length} listing(s) whose descriptions are not primarily English — not scored or marked seen`);
    }
    const enrichment = {
      ...(result?.enrichment || result?.enrichmentMeta || {}),
      residualAttempts: summarizeIndeedResumeEnrichment(extracted),
    };
    const resolved = items.length > 0 || !result?.warning;
    const warning = result?.warning || resumeHealthWarning;
    // Every planned Indeed result list walked to its end, by the first scrape
    // (manifest ledger) or by this resume (terminal pages it reached). This
    // resume passes no onPageJobs, so its terminal pages never reach the
    // ledger; the extractor reports them instead. Only then may a
    // gate-clearing Solve move Indeed's scan date (applySourceSolveToPendingCoverage).
    //
    // A listing this resume returned without a readable description is sent
    // back as unread (`unreadListings`). The hub keeps it on Indeed's not-done
    // list, and once the date moves it stays owed: the next scan opens it if it
    // turns up, whatever its date (fetchIndeedListingsBrowser's isOwed hook).
    // A listing the board retired (closed, expired) is finished, not owed.
    const retiredKeys = retiredListingKeys(descriptionEvidence.dropped, boardClosedRetirement(officialResolution));
    const retiredKeySet = new Set(retiredKeys);
    const unreadListings = listingReadProgress(
      descriptionEvidence.dropped.filter(job => !retiredKeySet.has(sourceJobKey(job))),
    ).unreadListings;
    // Checkpoint every query this resume walked to its end, block or not. A run
    // can need several Solves: one walks q1–q2 to the end and stops on a check
    // in q3, the next walks only q3. Without this the last Solve saw just its
    // own q3, called the walk incomplete, and Indeed's scan date never moved.
    if (canvasFilePath && jobRunId) {
      const checkpoints = indeedResumeTerminalCheckpoints({
        terminalQueryIndexes: result?.terminalQueryIndexes, queryIndexes: resumeQueryIndexes, queries: remainingQueries,
      });
      for (const { queryIndex, query } of checkpoints) {
        try {
          const written = await recordSourcePage(canvasFilePath, {
            sourceId: 'indeed', query, queryIndex, page: 0, jobs: [], terminal: true, now: Date.now(),
            expectedRunId: jobRunId, nodeId, expectedOperationAuthority: operationAuthority,
          });
          if (written !== true) logger.warn(`[Jobs][${nodeId}] Indeed resume: query #${queryIndex} was not recorded as finished in the run ledger`);
        } catch (error) {
          logger.warn(`[Jobs][${nodeId}] Indeed resume: query #${queryIndex} could not be recorded as finished — ${error?.message || error}`);
        }
      }
    }
    let walkComplete = false;
    if (warning?.severity !== 'block' && warning?.severity !== 'throttle' && canvasFilePath && jobRunId) {
      try {
        const runState = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
        walkComplete = indeedResumeWalkComplete({
          manifest: runState?.manifest,
          jobRunId,
          terminalQueryIndexes: result?.terminalQueryIndexes,
          warning,
        });
      } catch (error) {
        logger.warn(`[Jobs][${nodeId}] Indeed resume could not read its run ledger; walk treated as incomplete: ${error?.message || error}`);
        walkComplete = false;
      }
    }
    const funnelDetail = `extracted=${extracted.length}, ageDropped=${ageDropped}, historyDropped=${historyDropped}, descriptionEvidenceDropped=${descriptionEvidence.dropped.length}, languageDropped=${languageFilter.dropped.length}, new=${items.length}`;
    logger.info(`[Jobs][${nodeId}] Indeed resume complete: ${funnelDetail}; walkComplete=${walkComplete}`);

    // Resume occurs after the original search already wrote its final source
    // summary. Advance that summary with the rows actually gathered now (and
    // clear/replace the original warning) so the bug report cannot call a
    // successful post-challenge pass a zero-result source.
    if (canWriteTelemetry() && jobsTelemetry.search && (!jobsTelemetry.nodeId || jobsTelemetry.nodeId === nodeId)) {
      const bySource = jobsTelemetry.search.bySource || (jobsTelemetry.search.bySource = {});
      const prior = bySource[sourceId] || {};
      // Keep the source funnel in a single dimension: `count` is the number of
      // source rows admitted before the history/evidence gates, so a resumed
      // page must add every extracted row, not only its score-ready
      // survivors. The latter remains a separate `kept`/renderer queue fact.
      bySource[sourceId] = {
        ...prior,
        providerGathered: Math.max(0, Number(prior.providerGathered ?? prior.gathered ?? prior.count) || 0) + gathered,
        count: Math.max(0, Number(prior.count) || 0) + gathered,
        // `unique` means "unique survivors of the dedup" (age-filtered, before
        // history dedup) — the report divides count/unique to conclude that a
        // source re-served clamped pages.
        unique: Math.max(0, Number(prior.unique) || 0) + Math.max(0, ageFiltered.length),
        enrichment,
        warning: warning ? {
          code: warning.code,
          severity: warning.severity,
          evidence: warning.evidence ? String(warning.evidence).slice(0, 700) : null,
        } : null,
        resumeFunnel: {
          extracted: gathered,
          ageDropped,
          historyDropped,
          descriptionEvidenceDropped: descriptionEvidence.dropped.length,
          languageDropped: languageFilter.dropped.length,
          kept: items.length,
        },
      };
    }

    // The original gather pipeline is terminal by the time Continue runs. Keep
    // its terminal state intact while recording the source card's actual resume
    // result in the durable event trail and live renderer progress.
    const resumeStatus = warning?.severity === 'info' ? 'skipped' : warning ? 'error' : 'done';
    // Every planned query is finished and the pass ended clean: the source is done.
    if (resolved && walkComplete && resumeStatus === 'done') {
      await markSolvedSourceDone(canvasFilePath, sourceId, { jobRunId, nodeId, operationAuthority });
    }
    const resumeProgress = {
      nodeId,
      sourceId,
      jobRunId,
      status: resumeStatus,
      // This mirrors the initial source-card count: raw rows collected before
      // the downstream role/evidence gates, not only the score-ready subset.
      count: gathered,
      warning,
      completed: 1,
      total: 1,
      detail: `resume: ${funnelDetail}`,
    };
    recordJobSourceProgress(resumeProgress, { updatePipeline: false, expectedNodeId: nodeId });
    if (!event.sender?.isDestroyed?.()) event.sender?.send?.('job-source-progress', resumeProgress);

    if (canWriteTelemetry()) {
      const priorResolveMergeNet = Number(jobsTelemetry.resolves[sourceId]?.cumulativeMergeNet) || 0;
      jobsTelemetry.resolves[sourceId] = {
      ts: Date.now(),
      runId: jobRunId || null,
      kind: 'source-resume',
      resolved,
      cumulativeMergeNet: priorResolveMergeNet,
      hasMergeTelemetry: jobsTelemetry.resolves[sourceId]?.hasMergeTelemetry === true,
      passTimestamps: nextResolvePassTrail(jobsTelemetry.resolves[sourceId]),
      extracted: extracted.length,
      relevanceDropped: 0,
      relevanceRejected: [],
      ageDropped,
      historyDropped,
      historyDropSamples,
      kept: items.length,
      languageDropped: languageFilter.dropped.length,
      descriptionEvidenceDropped: {
        total: descriptionEvidence.dropped.length,
        deferred: descriptionEvidence.quality.deferred,
        empty: descriptionEvidence.quality.empty,
        short: descriptionEvidence.quality.short,
        bySource: descriptionEvidence.quality.bySource,
        samples: descriptionEvidence.quality.samples,
      },
      enrichment,
      warning: warning ? { code: warning.code, severity: warning.severity } : null,
      };
    }
    recordResumeAttempt(sourceId, attemptMode, resolved ? 'resolved' : 'blocked', warning?.code ? `warning: ${warning.code}; ${funnelDetail}` : funnelDetail);
    // Same retirement the generic resolve path records: the gather stage
    // stamped this source as still waiting on the user, and a resume that
    // finished with no block left has answered it.
    if (canWriteTelemetry()
      && resolved
      && warning?.severity !== 'block'
      && warning?.severity !== 'throttle') {
      recordSourceResolvedAfterGather(sourceId);
    }
    // Later steps may rebuild rows; the stream write needs each member's verdict.
    items = restampMemberVerdicts(items, memberStamps, sourceJobKey);
    return {
      resolved,
      items,
      walkComplete,
      // The renderer owns the score-ready merge, but its visible collected
      // counter must retain this raw source-returned dimension. In the real
      // 307 + 90 resume case, only 8 rows are score-ready while all 90 were
      // still collected and must be reflected in the 397 total.
      gatheredCount: gathered,
      warning,
      // Append semantics, same as the generic resolve return: a resumed page
      // contributes rows, so only an explicitly retired listing may retire one
      // the renderer already holds. See retiredListingKeys.
      removedItemKeys: retiredKeys,
      // Listings returned with no readable description: still owed by Indeed.
      ...(unreadListings.length > 0 ? { unreadListings } : {}),
    };
  }, { beforeReply: checkpointContinuationBeforeReply('resume-job-source'), captureListingLiveness: true });

  // Renderer calls this after it merges captcha-resolve items into pendingJobs.
  // The IPC-side `resolve-job-source` only knows about history-dedup; the
  // renderer does a replace-and-dedup (drops same-source existing jobs, then
  // deduplicates incoming items against the remainder). Without this update the
  // bug report shows "new: N" from the IPC side, which can overstate the actual
  // contribution when the resolver re-opened the same page as the initial scrape
  // (kept=11 from IPC but pendingJobs 28→28 because 11 replaced 11).
  ipcMain.handle('record-resolve-merge', (_event, { sourceId, nodeId = null, jobRunId = null, replacedExisting, fresh, pendingBefore, pendingAfter } = {}) => {
    return recordResolveMergeOutcome(
      sourceId,
      { replacedExisting, fresh, pendingBefore, pendingAfter },
      { nodeId, jobRunId },
    );
  });
}
