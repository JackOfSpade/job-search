// Registers the job handlers an app has: the shared ones, then each app module's own groups.
import { callLLMText } from '../llm.js';
import { recallRunMigration, rememberRunMigration } from '../nonApiAi.js';
import { compileAuditedCareerSnapshot } from '../careerSnapshot.js';
import { runBoundedJobTaxonomy, runJobTaxonomyInsert } from '../jobTaxonomy.js';
import electronPkg from 'electron';
import { getCurrentIpcRequestContext, handleSafe as registerIpcHandler, nodeCancellationError } from '../ipcUtils.js';
import { logger } from '../../logger.js';
import { registerCoreHandlers } from './coreHandlers.js';
import { JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, hasResolvedJobDescription } from './sourceRules.js';
import { resolvePinnedScoringInput, resolveRequiredPinnedCareerInput, pruneStaleCareerInputStages } from './careerInput.js';
import { getOfficialPostingView, mergeOfficialPostingTelemetry } from '../officialPostingService.js';
import { listingStateRank, officialPostingLookupStatus } from '../officialPostingFields.js';
import { bumpListingLivenessCount, listingLivenessTelemetryBlock, mergeListingLivenessTelemetry } from '../listingLivenessTelemetry.js';
import { listingEvidenceKey, readListingEvidence } from '../listingLivenessStore.js';
import { holdNotFoundBursts } from '../listingLivenessHealth.js';
import { carryListingAlternates, collectListingAlternates, restoreListingAlternates } from '../listingLivenessAlternates.js';
import { getListingLivenessCalibrationStore } from '../listingLivenessCalibration.js';
import { boardClosedTelemetryBlock, officialPostingOutranksClosedPage, settleBoardClosedRows } from '../officialPostingBoardClosed.js';
import { pruneStaleUnsavedAnalysisArtifacts } from './analysisStore.js';

const { ipcMain: electronIpcMain } = electronPkg;

/** `groups` and `defaults` come from the app's modules (shared/electron/appModules.js). */
export function registerJobsHandlersWithDependencies(dependencies = {}, { groups = [], defaults = {} } = {}) {
  const handleSafe = registerIpcHandler;
  const ipcMain = electronIpcMain;
  const compileCareerSnapshot = dependencies.compileCareerSnapshot || compileAuditedCareerSnapshot;
  const resolvePinnedScoringInputForHandler = dependencies.resolvePinnedScoringInput || resolvePinnedScoringInput;
  const resolveRequiredPinnedCareerInputForHandler = dependencies.resolveRequiredPinnedCareerInput || resolveRequiredPinnedCareerInput;
  const beforeScoreSideEffect = dependencies.beforeScoreSideEffect || (async () => {});
  const runScoreBatch = dependencies.runScoreBatch || callLLMText;
  // Per-job score reuse for resumed runs. Production reads and writes the same
  // durable run migrations every other durable scoring step already uses.
  const reuseStoreDeps = dependencies.jobScoreReuseStore
    || { recall: recallRunMigration, remember: rememberRunMigration };

  const runGapReview = dependencies.runGapReview || callLLMText;
  const runBoardTaxonomy = dependencies.runBoardTaxonomy || runBoundedJobTaxonomy;
  const runBoardTaxonomyInsert = dependencies.runBoardTaxonomyInsert || runJobTaxonomyInsert;
  const resolveBoardCompensationCareerInputs = dependencies.resolveCompensationCareerInputs || defaults.resolveCompensationCareerInputs;
  const runHttpSources = dependencies.fetchHttpSources || defaults.fetchHttpSources;
  const beforeSearchStageWrite = dependencies.beforeSearchStageWrite || (async () => {});
  const afterSearchProviderResult = dependencies.afterSearchProviderResult || (async () => {});
  const readOfficialPostingView = dependencies.getOfficialPostingView || getOfficialPostingView;
  const callListingLiveness = dependencies.callListingLiveness || callLLMText;
  const listingLivenessCalibrationStore = dependencies.listingLivenessCalibrationStore || getListingLivenessCalibrationStore();
  const retryIndeedDescriptions = dependencies.retryIndeedJobDescriptions || defaults.retryIndeedJobDescriptions;
  // Google's apply-link Retry must follow only the parked /goto links, so this is
  // injectable: tests drive the branch with a fake reader, and production uses
  // the shared-profile background reader from manualScraper.
  const retryGoogleApplyLinks = dependencies.retryGoogleApplyLinks || defaults.retryGoogleApplyLinks;
  const settleBoardClosedRowsForHandler = dependencies.settleBoardClosedRowsForTests || settleBoardClosedRows;
  // Before scoring: keep or retire every row an aggregator board reported
  // closed. A failure of this step is contained to the conservative rule: a
  // board-closed row without a score-safe description leaves, everything else stays.
  const settleBoardClosed = async (rows, signal, expiryCandidatesConfirmedClosed = null) => {
    const setAsideKeys = getCurrentIpcRequestContext()?.listingSetAsideKeys
      || new Set((Array.isArray(rows) ? rows : []).filter(row => listingStateRank(row) >= 3 && !hasResolvedJobDescription(row)).map(listingEvidenceKey));
    try {
      return await settleBoardClosedRowsForHandler(rows, { scoreSafe: hasResolvedJobDescription,
        requireSemantic: true, researchDeferred: true,
        getView: row => readOfficialPostingView(row, { store: dependencies.officialPostingStore, signal }),
        minChars: JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, setAsideKeys, expiryCandidatesConfirmedClosed });
    } catch (error) {
      if (signal?.aborted) throw signal.reason || error;
      logger.warn(`[OfficialPosting] Board-closed settlement failed: ${error?.code || error?.name || 'Error'}`);
      return settleBoardClosedRows(rows, { scoreSafe: hasResolvedJobDescription,
        requireSemantic: true, researchDeferred: true, getView: () => null,
        minChars: JOB_DESCRIPTION_EVIDENCE_MIN_CHARS, setAsideKeys, expiryCandidatesConfirmedClosed });
    }
  };
  // Every provider and recovery path crosses this boundary after its existing
  // evidence gate. It spends no AI or web call: research waits until a job has
  // a real fit score (settle-board-research and the Board's official stage).
  // Board-closed rows the evidence gate dropped arrive here too (see
  // scoreSafeRowsWithBoardClosed) and are kept or removed by what is known now.
  const settleScrapedRowsForScoring = async (incomingRows, { signal, alternateReceipts = null } = {}) => {
    // A burst of 404s on one board looks like a broken route, so those closes are undone before anything drops a row.
    const notFoundHold = holdNotFoundBursts(incomingRows);
    for (const [board, count] of Object.entries(notFoundHold.held)) logger.error(`[ListingLiveness] Kept ${count} ${board} listing(s) pending: most of that board's pages returned 404 at once`);
    const rows = notFoundHold.rows;
    const context = getCurrentIpcRequestContext();
    if (context) context.listingSetAsideKeys = new Set((Array.isArray(rows) ? rows : [])
      .filter(row => listingStateRank(row) >= 3 && !hasResolvedJobDescription(row)).map(listingEvidenceKey));
    let kept = Array.isArray(rows) ? rows : [];
    const alternatesByKey = alternateReceipts
      ? collectListingAlternates({ ...alternateReceipts, officialDrops: [], finalKept: kept }) : null;
    let alternateRestored = [];
    try {
      if (alternatesByKey instanceof Map && alternatesByKey.size > 0) {
        const alternateResult = await restoreListingAlternates(kept, {
          alternatesByKey, scoreSafe: hasResolvedJobDescription,
          shouldTryWinner: async winner => {
            const preliminary = await settleBoardClosedRows([winner], {
              requireSemantic: true,
              researchDeferred: true,
              scoreSafe: hasResolvedJobDescription,
              getView: row => readOfficialPostingView(row, { store: dependencies.officialPostingStore, signal }),
              minChars: JOB_DESCRIPTION_EVIDENCE_MIN_CHARS,
              setAsideKeys: context?.listingSetAsideKeys || null,
            });
            return preliminary.dispositions.get(winner) !== 'kept-official';
          },
          signal,
        });
        kept = alternateResult.rows;
        alternateRestored = alternateResult.restored;
      }
      if (alternatesByKey instanceof Map) kept = carryListingAlternates(kept, { alternatesByKey, restored: alternateRestored });
    } catch (error) {
      if (signal?.aborted) throw signal.reason || error;
      logger.warn(`[ListingLiveness] Alternate restoration failed: ${error?.code || error?.name || 'Error'}`);
    }
    if (signal?.aborted) throw signal.reason || nodeCancellationError();
    // A resumed older row can already hold an AI-confirmed close from an ATS page.
    const officialClosedDrops = [];
    kept = kept.filter(row => {
      const evidence = readListingEvidence(row);
      if (row?.listingLiveness?.verdict !== 'closed' || row.listingLiveness.basis !== 'ai'
        || evidence?.finalHostClass !== 'ats' || officialPostingOutranksClosedPage(row, evidence?.finalUrl)) return true;
      officialClosedDrops.push({ kept: null, dropped: row, reason: 'dropped-official-closed',
        stage: 'board-closed', retire: true });
      return false;
    });
    const settled = await settleBoardClosed(kept, signal);
    const restoredCounts = {};
    for (const { row } of alternateRestored) {
      const board = row?.listingLiveness?.board || row?.source;
      if (board) bumpListingLivenessCount(restoredCounts, board, 'alternateRestored');
    }
    const listingLiveness = mergeListingLivenessTelemetry(
      listingLivenessTelemetryBlock({ input: rows, settled, officialClosedDrops }), restoredCounts);
    return { jobs: settled.kept,
      officialPosting: { ...mergeOfficialPostingTelemetry({ boardClosed: boardClosedTelemetryBlock({ input: rows, settled }), listingLiveness }),
        officialLookupsIncomplete: settled.kept.filter(row => row?.officialPosting && officialPostingLookupStatus(row.officialPosting).retryable).length },
      officialDedupDropped: 0, officialDedupDrops: [],
      boardClosedDropped: settled.dropped.length + officialClosedDrops.length,
      boardClosedDrops: [...officialClosedDrops, ...settled.dropped.map(entry => ({ kept: null, dropped: entry.row,
        reason: entry.disposition, stage: 'board-closed', retire: entry.disposition !== 'deferred-unchecked' }))] };
  };
  void pruneStaleUnsavedAnalysisArtifacts();
  void pruneStaleCareerInputStages();
  const ctx = { handleSafe, ipcMain, resolveRequiredPinnedCareerInputForHandler, runHttpSources, beforeSearchStageWrite, afterSearchProviderResult, retryIndeedDescriptions, retryGoogleApplyLinks, settleScrapedRowsForScoring, compileCareerSnapshot, dependencies, resolvePinnedScoringInputForHandler, beforeScoreSideEffect, runScoreBatch, reuseStoreDeps, runGapReview, runBoardTaxonomy, runBoardTaxonomyInsert, resolveBoardCompensationCareerInputs, callListingLiveness, listingLivenessCalibrationStore, settleBoardClosedRowsForHandler };
  registerCoreHandlers(ctx);
  for (const register of groups) register(ctx);
}
