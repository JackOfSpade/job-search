import { assert } from './testHelpers.js';
import { readAllJobsSources, readJobsSource, readJobsSources } from './jobsSourceFixture.mjs';
import path from 'node:path';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildOverlayScript, linkDetailOverlayPages, overlayControlPage, overlayTabLayout, updateOverlay as paintScraperOverlay } from '../../shared/electron/ipc/browser/scraperOverlay.js';
import { runInNewContext } from 'node:vm';
import { isJobBoardUserCancellation, isLegacyUnbucketedJobBoard, validateJobBoardTaxonomy } from '../../shared/src/utils/jobBoardAiProvider.js';
import { attachCompensationRemoteResidences, combineSignature, emptyReplacementIneligibilityReason, isLegacyCombineSignature, moduleCombineFingerprint, moduleFingerprint, normalizeJobMatchScore, parseCombineSignature, shouldKeepCompletedBoardSnapshotVisible, staleReason, unionScoredJobs } from '../../shared/src/nodes/jobboard/mergeJobs.js';
import { buildJobTreeNodes, compareJobsByFitAndPreference } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import {
  allocateJobBoardAdmissionOrder,
  isJobSearchConnectedToBoard,
  normalizeJobBoardRecoveryTimestamp,
  remapCopiedJobModuleReferences,
} from '../../shared/src/utils/jobBoardSearchSelection.js';
import { createModuleRunQueue } from '../../shared/src/utils/moduleRunQueue.js';
import { createJobSearchCoordinatorRegistry } from '../../shared/src/utils/jobSearchCoordinatorRegistry.js';
import {
  exactPausedSourceTerminalOutcome,
  isMergeableTerminalJobSearchOutcome,
  resolveExactPausedJobBoardTerminal,
  terminalJobSearchOutcome,
} from '../../shared/src/utils/jobBoardPausedSourceContinuation.js';
import { effectiveJobSourceCardRunId } from '../../shared/src/utils/jobSourceWarningPolicy.js';
import { sanitizeNodesForSave } from '../../shared/src/utils/serializationUtils.js';
import { applyManualAiRetirementReceiptsToNodes, collectDeletedManualAiWorkflowNodes, retireDeletedManualAiRuns } from '../../shared/src/utils/canvasInteractions.js';
import { collectJobBoardsAffectedByDeletion, getActiveJobBoardSearchReferenceIds, getClearCanvasRetainedNodes, getJobWorkflowDeletionLifecycleRevision, isClearCanvasDeletionFenceIntact, isJobWorkflowDeletionPending, jobBoardHasCancellableRecovery, markJobWorkflowDeletionPending, settleJobWorkflowDeletion, subscribeJobWorkflowDeletionLifecycle } from '../../shared/src/utils/nodeDeletionLifecycle.js';
import { boundedCombinedSourceRuns } from '../../shared/src/utils/jobBoardProvenance.js';
import {
  hasCheckpointedPostCollectionAnalysis,
} from '../../apps/job-search/src/utils/jobBoardRecoveryAdmission.js';
import { classifyJobBoardSourceAdmission, partitionJobBoardSourceAdmissions } from '../../shared/src/utils/jobBoardSourceAdmission.js';
import {
  jobCareerImportConsumptionPatch,
  retryableUnstartedJobCareerImportCapability,
  retryableCancelledJobCareerImportCapability,
  freshJobCareerImportCapability,
} from '../../shared/src/utils/jobCareerImportCapability.js';
import { approveCareerImportCompilation, approvedCareerImportCompilation, beginCareerImportCompilation, careerImportCompilationAdmission, careerImportCompilationMatches, compileBeforeCareerProvider, currentApprovedCareerImportSnapshot, failCareerImportCompilation, resumableCareerImportCompilation } from '../../shared/src/utils/jobCareerCompilationReceipt.js';
import { buildJobCareerQueryCacheKey, careerSnapshotBindingMatches } from '../../shared/src/utils/jobCareerSnapshotBinding.js';
import { jobSearchDateDiagnosticPatch, jobSearchDateRetentionReason } from '../../shared/src/utils/jobSearchDateDiagnostics.js';
import { buildJobHubCareerClearPatch } from '../../shared/src/utils/hubDropEligibility.js';
import { clickNextPage, clickLoadMore, zipRecruiterDetailGapMs, providerTotalShortfallRecoveryReceipt, resolveManualSourceStopReason, zipRecruiterProviderShortfallRecoveryOutcome, zipRecruiterProviderTotalShortfallWarning } from '../../apps/job-search/electron/ipc/browser/manualScraper.js';

import careerCompilationQueueTests from './careerCompilationQueueFixture.mjs';

export default [
  ...careerCompilationQueueTests,
  {
    name: 'one collector parks its results panel and shares current detail progress and pause ownership',
    async run() {
      const doms = [];
      const makePage = () => {
        const dom = new JSDOM('<html><head></head><body></body></html>', {
          url: 'https://www.ziprecruiter.com/jobs/test', runScripts: 'outside-only',
        });
        doms.push(dom);
        dom.window.eval(buildOverlayScript());
        dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
        const page = { evaluate: async (fn, ...args) => dom.window.eval(`(${fn.toString()})`)(...args) };
        return { page, dom, get: id => dom.window.document.getElementById(id) };
      };
      const list = makePage();
      const detail = makePage();
      const unlink = linkDetailOverlayPages(list.page, detail.page);
      try {
        await paintScraperOverlay(list.page, { count: 5, status: 'Fetching descriptions… 5/20' });
        await paintScraperOverlay(detail.page, { count: 12, status: 'Fetching descriptions… 12/20' });
        assert(list.get('ic-count').textContent === '12' && detail.get('ic-count').textContent === '12');
        assert(list.get('ic-count-row').style.display === 'none', 'parked results cannot display a stale second counter');
        assert(list.get('ic-pause').hidden && list.get('ic-pause').disabled, 'parked results cannot offer a nonfunctional Pause');
        assert(list.get('ic-dot').style.animation === 'none' && list.get('ic-status').textContent.includes('job-details tab'));
        assert(detail.get('ic-tab-role').textContent === 'Job details · one at a time');
        assert(!detail.get('ic-pause').hidden && !detail.get('ic-pause').disabled);
        detail.get('ic-pause').click();
        assert(await overlayControlPage(list.page).evaluate(() => window.__icPaused), 'the results-side loop observes the active detail Pause');
        assert(overlayTabLayout(list.page) === 'results-and-details');
        unlink();
        assert(overlayControlPage(list.page) === list.page && overlayTabLayout(list.page) === 'single-page');
        await paintScraperOverlay(list.page, { count: 20, status: 'Loading next results page…' });
        assert(list.get('ic-count-row').style.display === 'flex' && !list.get('ic-pause').hidden && !list.get('ic-pause').disabled);
        assert(list.get('ic-tab-role').textContent === '' && list.get('ic-count').textContent === '20');
        assert(detail.get('ic-count').textContent === '12', 'a retired detail page receives no further paints');
      } finally { unlink(); for (const dom of doms) dom.window.close(); }
      const source = readFileSync(new URL('../../apps/job-search/electron/ipc/browser/manualScraper/expandByNavigation.js', import.meta.url), 'utf8');
      const cleanupStart = source.indexOf('    detailPacing.lastNavigationAt = lastDetailNavigationAt;');
      const cleanupEnd = source.indexOf('  // If the main page was used as fallback', cleanupStart);
      const cleanup = source.slice(cleanupStart, cleanupEnd);
      assert(cleanupStart > 0 && cleanup.indexOf('unlinkDetailOverlays();') < cleanup.indexOf('await detailPage?.close()'),
        'the detail group retires before its tab closes in the expansion finally block');
    },
  },
  {
    name: 'ZipRecruiter clearance starts its next-request cooldown after the human solve',
    async run() {
      const source = readFileSync(new URL('../../apps/job-search/electron/ipc/browser/manualScraper/expandByNavigation.js', import.meta.url), 'utf8');
      const begin = source.indexOf('              const postWaitSignals = await getChallengeSignals(fetchPage);');
      const end = source.indexOf("              recordManualScraperTelemetry({\n                phase: 'detail-challenge', srcName:", begin);
      const gapStart = source.indexOf("      const detailGapMs = sourceId === 'ziprecruiter'");
      const gapEnd = source.indexOf('      await updateOverlay(interactionPage,', gapStart);
      assert(begin > 0 && end > begin && gapStart > 0 && gapEnd > gapStart);
      for (const result of ['ok', 'recovered', 'abort']) {
        let listForegrounds = 0;
        let waited = 0;
        const actual = await runInNewContext(`(async () => {
          let solvedDetailChallenges = 0, lastDetailNavigationAt = 1, keepDetailForeground = false, rateLimitedGapMs = 0;
          ${source.slice(begin, end)}
          for (let once = 0; once < 1; once++) { ${source.slice(gapStart, gapEnd)} }
          return { keepDetailForeground, solvedDetailChallenges, lastDetailNavigationAt };
        })()`, {
          sourceId: 'ziprecruiter', detailWaitResult: result, fetchPage: {}, signal: null,
          overlayBase: { srcName: 'ZipRecruiter' }, Date: { now: () => 120_000 },
          page: { bringToFront: async () => { listForegrounds++; } },
          getChallengeSignals: async () => ({}), injectOverlay: async () => {},
          recordManualScraperTelemetry() {}, zipRecruiterDetailGapMs,
          measurementPacingOff: () => false,
          runtime: { delay: async ms => { waited = ms; return true; } },
        });
        if (result === 'abort') {
          assert(!actual.keepDetailForeground && actual.solvedDetailChallenges === 0 && listForegrounds === 1);
        } else {
          assert(actual.keepDetailForeground && actual.solvedDetailChallenges === 1 && listForegrounds === 0);
          assert(actual.lastDetailNavigationAt === 120_000 && waited === 2_500,
            'a solved check restarts the normal detail gap from clearance; the gap does not escalate');
        }
      }
    },
  },
  {
    name: 'job pagination accepts exact current labels and ignores disabled hidden and recommendation controls',
    async run() {
      for (const [html, sourceId, expected] of [
        ['<a title="Next page" href="/jobs-search/2">Next page</a>', 'ziprecruiter', true],
        ['<a aria-label="Next page" href="/jobs-search/2?search=x&days=21"></a>', 'ziprecruiter', true],
        ['<button aria-label="Next page">→</button>', 'ziprecruiter', true],
        ['<a title="Next Page" style="display:none">hidden</a><a title="Next page">Next page</a>', 'ziprecruiter', true],
        ['<a title="Next page" aria-disabled="true">Next page</a>', 'ziprecruiter', false],
        ['<a>Next Page Media — Engineer</a>', 'ziprecruiter', false],
        ['<button>See more jobs</button>', 'glassdoor', true],
        ['<a href="/jobs/2">See more jobs</a>', 'glassdoor', true],
        ['<button disabled>See more jobs</button>', 'glassdoor', false],
        ['<button style="display:none">Show more jobs</button>', 'glassdoor', false],
        ['<a>See more jobs like this</a>', 'glassdoor', false],
      ]) {
        // jsdom does not implement navigation; it reports each attempt on the
        // virtual console instead, which is how a followed link is counted.
        let navigations = 0;
        const virtualConsole = new VirtualConsole();
        virtualConsole.on('jsdomError', error => { if (/navigation/i.test(String(error?.message))) navigations++; });
        const dom = new JSDOM(html, { url: 'https://www.example.test/', runScripts: 'outside-only', virtualConsole });
        let clicks = 0;
        dom.window.HTMLElement.prototype.scrollIntoView = () => {};
        dom.window.document.addEventListener('click', event => { clicks++; event.preventDefault(); });
        const page = { evaluate: async (fn, ...args) => dom.window.eval(`(${fn.toString()})`)(...args) };
        try {
          const result = sourceId === 'glassdoor'
            ? await clickLoadMore(page, '[data-test="load-more"]')
            : await clickNextPage(page, sourceId);
          assert(result.clicked === expected && clicks + navigations === Number(expected), html);
          // ZipRecruiter's pager link is followed as a document load, never
          // clicked: a click is a client-side route change that leaves page 1's
          // ItemList JSON-LD in place. A control without an href is still clicked.
          if (expected && sourceId === 'ziprecruiter') {
            const followed = /<a [^>]*href=/.test(html);
            assert(navigations === Number(followed) && clicks === Number(!followed), `${html}: followed=${followed}`);
          }
        } finally { dom.window.close(); }
      }
      for (const solved of [0, 1, 2, 20]) {
        assert(zipRecruiterDetailGapMs(solved) === 2500, 'solved checks must not stretch the ZipRecruiter detail gap');
      }
    },
  },
  {
    name: 'a candidate snapshot failure cannot resurrect fresh or resumed scoring after saved Pause',
    async run() {
      const source = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const anchors = ['// This is the durable boundary between collection and preference',
        '// Persist the raw gathered universe before preference filtering just as'];
      const pin = 'a'.repeat(64);
      for (const anchor of anchors) {
        const anchorAt = source.indexOf(anchor);
        const start = source.indexOf('} catch (snapshotError) {', anchorAt) + '} catch (snapshotError) {'.length;
        const end = source.indexOf('\n      }\n', start);
        assert(anchorAt >= 0 && end > start, 'the actual candidate snapshot error boundary is available');
        for (const mode of ['already-paused', 'pause-before-functional-commit', 'active']) {
          let cancelled = mode === 'already-paused';
          const gathered = [{ id: 'gathered-job' }];
          const priorPending = [{ id: 'saved-pending-job' }];
          const hub = { data: { hubState: 'empty', jobRunId: 'saved-run', careerSnapshotId: pin,
            pendingJobs: priorPending, manualAiResume: { runId: 'manual-run', pausedByUser: true } } };
          const before = JSON.stringify(hub.data);
          const queuedUpdates = [];
          const ref = current => ({ current });
          const apply = update => { const patch = typeof update === 'function' ? update(hub) : update; if (patch) Object.assign(hub.data, patch); };
          const env = { currentId: 'hub', getNode: () => hub, cancelled: () => cancelled,
            snapshotError: new Error('Synthetic storage failure'), searchResult: { runId: 'saved-run' }, resumedRunId: 'saved-run',
            pinnedCareerSnapshotId: pin, admittedResumeCareerSnapshotId: pin, foundJobs: gathered,
            activeCareerData: 'synthetic career data', liveData: { careerData: 'synthetic career data' },
            activeJobPreferences: '', jobPreferencesInterpretation: null,
            visibleGatheredCount: 3, finalWarnings: [], finalCollectionScopeCaveats: [],
            pendingJobsRef: ref(priorPending), gatheredCountRef: ref(2), scrapeWarningsRef: ref([]),
            exactJobRunCareerSnapshotBindingMatches: (data, expected) => data.jobRunId === expected.runId && data.careerSnapshotId === expected.careerSnapshotId,
            updateGlobal: (_id, update) => mode === 'pause-before-functional-commit' ? queuedUpdates.push(update) : apply(update),
            waitForJobRendererCommit: async args => {
              if (mode === 'pause-before-functional-commit') {
                cancelled = true;
                queuedUpdates.splice(0).forEach(apply);
              }
              return args.isCurrent() && args.isCommitted();
            },
            waitForRendererCommitFrame: async () => {}, EventLogger: { error() {} },
            searchRunOutcome: (status, details) => ({ status, ...details }),
          };
          const failureBoundary = runInNewContext(`(async () => { ${source.slice(start, end)} })`, env);
          const outcome = await failureBoundary();
          if (mode === 'active') {
            assert(outcome.status === 'paused' && hub.data.hubState === 'sources-ready'
              && hub.data.pendingJobs === gathered && env.pendingJobsRef.current === gathered,
            'an active storage failure still offers retry against the exact gathered rows');
          } else {
            assert(['cancelled', 'superseded'].includes(outcome.status) && JSON.stringify(hub.data) === before
              && env.pendingJobsRef.current === priorPending && env.gatheredCountRef.current === 2,
            `${anchor}: ${mode} keeps the saved Pause receipt and never resurrects scoring state or refs`);
          }
        }
      }
      return { freshAndResumed: true, immediateAndDeferredPause: true, activeRetryRetained: true };
    },
  },
  {
    name: 'paused scoring respects live locks before both populated scoring and empty finalization lane turns',
    async run() {
      const source = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const start = source.indexOf('const resumeScoring = useCallback(') + 'const resumeScoring = useCallback('.length;
      const end = source.indexOf('\n  }, [', start) + '\n  }'.length;
      const ref = current => ({ current });
      for (const populated of [false, true]) {
        for (const lockedAtEntry of [false, true]) {
          const pending = populated ? [{ id: 'gathered-job' }] : [];
          const priorScores = [{ id: 'prior-job', matchScore: 70 }];
          const hub = { id: 'hub', type: 'jobhub', data: {
            hubState: 'sources-ready', locked: lockedAtEntry, jobRunId: 'saved-run',
            careerSnapshotId: 'a'.repeat(64), pendingCareerSnapshotId: 'a'.repeat(64),
            pendingJobs: pending, resumeProfile: {}, pendingCareerData: 'synthetic career data',
            pendingJobPreferences: '', gatheredCount: 2,
            scoredJobs: priorScores, scrapeWarnings: [], locationSnapshot: {},
            analysisOperation: { authority: { operationId: 'saved-authority' } },
          } };
          const queue = createModuleRunQueue();
          const blocker = lockedAtEntry ? null : await queue.acquireModuleRun({ nodeId: 'other', lane: 'job-search' });
          const work = [];
          const env = {
            id: 'hub', data: hub.data, canvasFilePath: '/tmp/synthetic-canvas.json', useCallback: fn => fn,
            getNode: () => hub, getNodes: () => [hub], getEdges: () => [],
            updateGlobal: (_id, update) => { const patch = typeof update === 'function' ? update(hub) : update; if (patch) Object.assign(hub.data, patch); },
            moduleRunQueue: queue, epoch: { start: () => () => false },
            isJobWorkflowDeletionPending: () => false, hasPendingManualAiRetirement: () => false,
            isJobSearchConnectedToBoard: () => false, pausedCareerInputMatches: () => true,
            staleOrdinaryManualAiResumeBlocksAdmission: () => false, isLiveManualAiRecoveryBoardOwner: () => false,
            findJobSearchBoardRecoveryOwner: () => null, findJobSearchBoardActiveRecoveryOwner: () => null,
            findJobSearchBoardPausedContinuationOwner: () => null,
            processingRunsRef: ref({ active: false, start: () => { work.push('processing'); return Symbol('run'); }, finish: () => true }),
            scoringContinuationAdmissionRef: ref(null), jobRunIdRef: ref('saved-run'),
            pendingJobsRef: ref(pending), gatheredCountRef: ref(2), scrapeWarningsRef: ref([]),
            isMountedRef: ref(true), activeManualAiRunIdRef: ref(null), pendingUSAJobsRefreshRef: ref(false),
            normalizedJobCareerSnapshotId: value => value, createManualAiRunId: () => 'manual-run',
            searchRunOutcome: (status, details) => ({ status, ...details }),
            exactJobRunCareerSnapshotBindingMatches: () => true, moduleFingerprint: () => 'fingerprint',
            EventLogger: { log() {}, error() {} }, addToast() {}, setTimeout,
            isNodeDeletedAbort: () => false, canCommitAnalysisOperation: () => true,
            operationAuthorityFor: () => ({ operationId: 'authority' }),
            claimAnalysisOperation: async () => { work.push('authority'); return {}; },
            evaluatePreferencesForRun: async () => { work.push('preferences'); return { jobs: pending }; },
            runScoringAndSpawn: async () => { work.push('scoring'); return { status: 'completed' }; },
            completeJobRun: async () => { work.push('complete'); return { ok: true, cleared: true }; },
            completeManualAiRun: async () => true, triggerUSAJobsBackgroundSearch() {},
            terminalFinalizationError: () => null, waitForRendererCommitFrame: async () => {},
            waitForJobRendererCommit: async () => true, waitForCommittedSearchOutcome: async ({ outcome }) => outcome,
            window: { electronAPI: { saveJobAnalysisSnapshot: async () => { work.push('snapshot'); return { saved: true }; } } },
          };
          const resume = runInNewContext(`(${source.slice(start, end)})`, env);
          const result = resume();
          if (blocker) {
            assert(queue.getSnapshot().queued.length === 1, 'the actual continuation waits for its shared lane');
            hub.data.locked = true;
            blocker.release();
          }
          const outcome = await result;
          assert(outcome?.status === 'not-ready' && /locked/i.test(outcome.error || ''),
            `${populated ? 'scoring' : 'empty'}: a lock at ${lockedAtEntry ? 'entry' : 'lane start'} refuses new work`);
          assert(work.length === 0 && hub.data.hubState === 'sources-ready'
            && hub.data.pendingJobs === pending && hub.data.scoredJobs === priorScores,
          'locking preserves gathered rows and previous results without snapshots, authority claims, AI work, or completion');
          assert(env.scoringContinuationAdmissionRef.current === null && !hub.data.queuedModuleRun
            && queue.getSnapshot().active === null && queue.getSnapshot().queued.length === 0,
          'a refused continuation clears its own admission and queue receipt');
        }
      }
      return { emptyAndPopulated: true, entryAndQueuedLocks: true };
    },
  },
  {
    name: 'completed Board leaves no stale Search cleanup marker after automatic receipt-only reconciliation',
    async run() {
      const source = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const callback = name => {
        const start = source.indexOf(`const ${name} = useCallback(`) + `const ${name} = useCallback(`.length;
        const end = source.indexOf('\n  }, [', start) + '\n  }'.length;
        return source.slice(start, end);
      };
      const ref = current => ({ current });
      const pin = 'a'.repeat(64); const scores = [{ id: 'kept-job', matchScore: 80 }];
      const descriptor = { kind: 'terminal-finalization', runId: 'kept-run', careerSnapshotId: pin,
        terminalStatus: 'completed', terminalOutcome: 'populated', resultDisposition: 'scored',
        scoreReadyCount: 1, fingerprint: moduleFingerprint(scores) };
      const hub = { id: 'hub', type: 'jobhub', data: { hubState: 'done', jobRunId: 'kept-run', careerSnapshotId: pin,
        scoredJobs: scores, resultDisposition: 'scored', terminalFinalizationRecovery: descriptor,
        analysisOperation: { authority: { operationId: 'terminal-authority' } } } };
      const board = { id: 'board', type: 'jobboard', data: { hubState: 'done', resultCount: 1 } };
      const originalBoard = JSON.stringify(board);
      const calls = [];
      const env = { id: 'hub', data: hub.data, hubState: 'done', canvasFilePath: '/tmp/synthetic-canvas.json',
        getNode: () => hub, getNodes: () => [hub, board], getEdges: () => [{ source: 'hub', target: 'board' }],
        updateGlobal: (_id, update) => { const patch = typeof update === 'function' ? update(hub) : update; if (patch) Object.assign(hub.data, patch); },
        normalizedJobCareerSnapshotId: value => value, careerSnapshotBindingMatches,
        jobSearchDateDiagnosticPatch, jobSearchDateRetentionReason,
        exactJobRunCareerSnapshotBindingMatches: (d, expected) => d.jobRunId === expected.runId && d.careerSnapshotId === expected.careerSnapshotId,
        operationAuthorityFor: () => null, moduleFingerprint, waitForJobRendererCommit: async args => args.isCurrent() && args.isCommitted(),
        waitForRendererCommitFrame: async () => { await Promise.resolve(); },
        searchRunOutcome: (status, details) => ({ status, ...details }),
        terminalResultDisposition: outcome => outcome === 'populated' ? 'scored' : outcome,
        terminalFinalizationError: (_run, _path, result) => result?.ok && result?.cleared ? null : 'cleanup not finished',
        setResumeOffer() {}, setActiveResumeCheckpoint() {}, EventLogger: { error() {}, log() {} },
        localQueueAdmissionRef: ref(null), processingRunsRef: ref({ active: false }), autoTerminalFinalizationAttemptRef: ref(null),
        epoch: { start: () => () => false }, moduleRunQueue: createModuleRunQueue(),
        isJobWorkflowDeletionPending: () => false, hasPendingManualAiRetirement: () => false, getOfficialPostingPreparation: () => null,
        staleOrdinaryManualAiResumeBlocksAdmission: () => false, isLiveManualAiRecoveryBoardOwner: () => false,
        findJobSearchBoardRecoveryOwner: () => null, findJobSearchBoardActiveRecoveryOwner: () => null,
        normalizeManualAiCleanupReceipts: () => [], addToast() {}, isNodeDeletedAbort: () => false,
        activeBoardRecoveryOwnerKey: null, cleanupRetirementPending: false,
        window: { electronAPI: { completeJobRun: async args => { calls.push(args); return { ok: true, cleared: true }; } } },
      };
      const instantiate = text => runInNewContext(`(${text})`, env);
      env.completeJobRun = instantiate(callback('completeJobRun'));
      env.retryTerminalFinalization = instantiate(callback('retryTerminalFinalization'));
      env.handleRetryFailed = instantiate(callback('handleRetryFailed'));
      const effectStart = source.indexOf('  useEffect(() => {', source.indexOf('const autoTerminalFinalizationAttemptRef')) + '  useEffect(() => {'.length;
      const effectEnd = source.indexOf('\n  }, [', effectStart);
      const effect = instantiate(`() => { ${source.slice(effectStart, effectEnd)} }`);
      // A dirty terminal must never be reused as completed input before cleanup.
      assert(terminalJobSearchOutcome(hub) === null, 'pending terminal cleanup cannot certify a complete Board child');
      effect(); effect();
      for (let i = 0; i < 30 && (hub.data.terminalFinalizationRecovery || env.localQueueAdmissionRef.current); i++) await new Promise(resolve => setImmediate(resolve));
      assert(calls.length === 1 && calls[0].runId === 'kept-run' && calls[0].operationAuthority.operationId === 'terminal-authority',
        `only exact terminal cleanup may be called: ${JSON.stringify({ calls, data: hub.data })}`);
      assert(!hub.data.terminalFinalizationRecovery && !hub.data.errorMessage && !hub.data.queuedModuleRun
        && hub.data.scoredJobs === scores && JSON.stringify(board) === originalBoard,
        'automatic housekeeping clears the stale lock while leaving the displayed scores and Board untouched');
      assert(terminalJobSearchOutcome(hub)?.runId === 'kept-run', 'only reconciled output becomes reusable');
      hub.data.terminalFinalizationRecovery = descriptor;
      env.window.electronAPI.completeJobRun = async () => { throw new Error('one-shot cleanup retried unexpectedly'); };
      effect();
      assert(env.localQueueAdmissionRef.current === null, 'the same descriptor cannot auto-loop after a failed attempt');
    },
  },
  {
    name: 'post-source recovery selects the exact saved analysis without reopening providers',
    run() {
      const offer = { found: true, providerGathered: true, runId: 'saved-run', careerSnapshotId: 'a'.repeat(64),
        operationAuthority: { semanticBase: { kind: 'resolved-source-continuation', runId: 'saved-run', careerSnapshotId: 'a'.repeat(64) } } };
      assert(hasCheckpointedPostCollectionAnalysis(offer), 'host-issued post-source authority must recover enriched saved rows');
      for (const changed of [
        { providerGathered: false }, { runId: 'another-run' }, { careerSnapshotId: 'b'.repeat(64) },
        { operationAuthority: { semanticBase: { ...offer.operationAuthority.semanticBase, kind: 'search' } } },
      ]) assert(!hasCheckpointedPostCollectionAnalysis({ ...offer, ...changed }), 'an unfinished provider phase or another generation must not borrow this proof');
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const route = search.slice(search.indexOf('if (hasCheckpointedPostCollectionAnalysis(offer))'), search.indexOf('const admissionToken = Symbol(`resume-job-search'));
      let called = 0;
      const context = { offer, providerPhaseOnly: true, id: 'hub', manualAiRunId: 'saved-ai', queueManagedByBoard: true,
        parentCancelled: () => false, orchestratorNodeId: 'board', EventLogger: { log() {} },
        searchRunOutcome: (status, details) => ({ status, ...details }), hasCheckpointedPostCollectionAnalysis,
        resumeSavedScrapeRef: { current: args => { called++; return args; } } };
      const run = () => runInNewContext(`(function(){${route}})()`, context);
      assert(run().reason === 'awaiting-explicit-ai-continue' && called === 0, 'restart must wait for explicit Continue before AI analysis');
      context.providerPhaseOnly = false;
      const result = run();
      assert(called === 1 && result.expectedRunId === 'saved-run' && result.predecessor === offer.operationAuthority
        && result.manualAiRunId === 'saved-ai', 'Continue must reopen only this exact saved analysis and accepted AI run');
    },
  },
  {
    name: 'Career-derived retained state is bound to one exact approved snapshot',
    run() {
      const firstSnapshotId = 'a'.repeat(64);
      const replacementSnapshotId = 'b'.repeat(64);
      const resumeFingerprint = 'c'.repeat(64);
      const jobPreferences = 'Backend engineering roles';
      const preferredLocation = 'Toronto, Ontario, Canada';
      const queryCacheKey = buildJobCareerQueryCacheKey({
        careerSnapshotId: firstSnapshotId,
        resumeFingerprint,
        jobPreferences,
        preferredLocation,
        titles: ['Backend Engineer'],
      });
      const node = {
        id: 'snapshot-bound-child',
        type: 'jobhub',
        data: {
          hubState: 'empty',
          resumeProfile: { name: 'Candidate' },
          resumeFingerprint,
          careerSnapshotId: firstSnapshotId,
          careerDerivedSnapshotId: firstSnapshotId,
          queryCareerSnapshotId: firstSnapshotId,
          jobPreferences,
          searchBriefPlan: { titles: ['Backend Engineer'] },
          resolvedRolesMeta: { briefFingerprint: jobPreferences, careerSnapshotId: firstSnapshotId },
          queries: { targetRoleQueries: ['backend engineer'], titleQueries: [], suggestedRoleQueries: [], skillsOnlyQueries: [] },
          queryCacheKey,
          preferredLocation,
          canonicalLocation: preferredLocation,
          canonicalCountry: 'Canada',
          enabledSourceIds: ['usajobs'],
          collectionLimits: { jobsPerPlatform: 25, pagesPerPlatform: 1 },
        },
      };
      assert(careerSnapshotBindingMatches(node.data.resolvedRolesMeta, firstSnapshotId)
        && !careerSnapshotBindingMatches(node.data.resolvedRolesMeta, replacementSnapshotId),
      'a retained role plan becomes unusable when its career snapshot id changes');
      const renderer = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      assert(renderer.includes('roleLockMatchesBrief(laneTurnData, pinnedCareerSnapshotId)')
        && renderer.includes('queryCareerSnapshotId: pinnedCareerSnapshotId')
        && renderer.includes('pendingCareerSnapshotId: pinnedCareerSnapshotId')
        && renderer.includes('preferenceCareerSnapshotId: resolvedCareerSnapshotId')
        && renderer.includes('scoringCareerSnapshotId: resolvedCareerSnapshotId'),
      'the renderer must persist exact snapshot metadata for reusable role, query/location, paused preference, and scored artifacts');
      const countryBranchStart = renderer.indexOf('const canonicalCountry = canReuseQueries');
      const countryBranchEnd = renderer.indexOf('// Step 3: Search', countryBranchStart);
      const countryBranch = renderer.slice(countryBranchStart, countryBranchEnd);
      assert(countryBranchStart >= 0
        && countryBranch.includes("? (laneTurnData.canonicalCountry || '')")
        && countryBranch.includes(": (queriesResult.canonicalCountry || '')")
        && !countryBranch.includes('|| laneTurnData.canonicalCountry'),
      'a fresh remote-only result with an empty canonical country must not inherit a country retained for a replaced snapshot');
      assert(renderer.includes('const admittedCareerSnapshotId = normalizedJobCareerSnapshotId(careerSnapshotId)')
        && renderer.includes('careerSnapshotId: admittedCareerSnapshotId')
        && renderer.includes('let scoringCommitAccepted = false')
        && renderer.includes('if (!careerSnapshotIsStillCurrent()) return searchRunOutcome(\'superseded\', { runId: jobRunId });'),
      'a scorer started under snapshot A must retain A at IPC and reject its terminal commit if the live node changes to B');
      const mainJobs = `${readJobsSource('jobs')}\n${readJobsSource('searchHandlers')}\n${readJobsSource('coreHandlers')}`;
      assert(mainJobs.includes('careerSnapshotId: careerSnapshotId || null')
        && mainJobs.includes('careerSnapshotId: state.manifest.inputs?.careerSnapshotId || null'),
      'a crash-resume manifest must persist and return the exact admitted career snapshot instead of inferring one from live renderer state');
      return {
        exactReuseOnly: true,
        retainedReplacementRejected: true,
        freshEmptyCountryWins: true,
        activeRunReplacementRejected: true,
      };
    },
  },
  {
    name: 'Career aliases compile before provider admission and expose no raw paths to the provider',
    run: async () => {
      const order = [];
      const result = await compileBeforeCareerProvider({
        compile: async () => {
          order.push('compile');
          return {
            status: 'compiled', profile: { titles: ['Engineer'] }, careerSnapshotId: 'snapshot-1', fingerprint: 'fingerprint-1',
            // A compiler may internally receive paths; this field proves the
            // provider adapter does not forward arbitrary compiler output.
            filePaths: ['/private/candidate.pdf'],
          };
        },
        provider: async (input) => {
          order.push('provider');
          assert(input.careerSnapshotId === 'snapshot-1' && !('filePaths' in input),
            'provider admission must receive only the immutable snapshot projection, never raw file paths');
          return { status: 'started' };
        },
      });
      assert(JSON.stringify(order) === JSON.stringify(['compile', 'provider']) && result.status === 'started',
        'the provider must not start before compilation settles successfully');
      const blocked = await compileBeforeCareerProvider({
        compile: async () => ({ status: 'failed', error: 'source changed' }),
        provider: async () => { throw new Error('provider must not run after compile failure'); },
      });
      assert(blocked.status === 'failed', 'failed compilation must remain a compiler-only retry and not enter provider work');
      // Model the renderer CAS boundary: a clear/re-import replaces the live
      // receipt while the compiler is awaiting its final parse result. Its late
      // approval must be discarded and cannot be handed to a provider.
      const oldAttempt = beginCareerImportCompilation({ generation: 'career-import:race:old', attemptId: 'old-attempt' });
      let liveReceipt = oldAttempt;
      liveReceipt = beginCareerImportCompilation({ generation: 'career-import:race:new', attemptId: 'new-attempt' });
      const lateApproval = approveCareerImportCompilation(oldAttempt, {
        generation: oldAttempt.generation, attemptId: oldAttempt.attemptId, careerSnapshotId: 'old-snapshot',
      });
      if (careerImportCompilationMatches(liveReceipt, oldAttempt)) liveReceipt = lateApproval;
      assert(liveReceipt.generation === 'career-import:race:new' && liveReceipt.status === 'compiling',
        'a clear/re-import mutation must fence a late old compiler approval before provider admission');
      return { exactOrder: true, rawPathsExcluded: true, failedCompileBlocksProvider: true, lateApprovalFenced: true };
    },
  },
  {
    name: 'Career compilation receipt fences provider admission until the exact generation is approved',
    run() {
      const generation = 'career-import:search-1:generation-a';
      const first = beginCareerImportCompilation({ generation, attemptId: 'attempt-a', manualAiRunId: 'manual-a' });
      const replacement = beginCareerImportCompilation({ generation: 'career-import:search-1:generation-b', attemptId: 'attempt-b' });
      assert(careerImportCompilationAdmission({ careerImportCompilation: first }, { generation }).kind === 'compiling',
        'a Board/provider turn must defer while the exact career import is compiling');
      assert(classifyJobBoardSourceAdmission({ id: 'retained', type: 'jobhub', data: {
        hubState: 'done', scoredJobs: [{ id: 'saved' }], filePath: '/fixture/input.md', careerImportGeneration: generation,
      } }).kind === 'career-import-requires-approval', 'an unstarted compiler must not make historical scores mergeable for replacement input');
      const paused = { careerImportCompilation: first, manualAiResume: { runId: 'manual-a', pausedByUser: true } };
      assert(careerImportCompilationAdmission(paused, { generation }).kind === 'paused', 'a saved compiler pause is not active auditing');
      assert(careerImportCompilationAdmission({ ...paused, manualAiResume: { runId: 'other', pausedByUser: true } }, { generation }).kind === 'compiling', 'another run cannot pause the current compiler');
      assert(!careerImportCompilationMatches(replacement, first),
        'a late compiler settlement cannot match a replacement generation/attempt');
      assert(approveCareerImportCompilation(replacement, {
        generation, attemptId: first.attemptId, careerSnapshotId: 'snapshot-wrong',
      }) === null,
      'completion CAS must reject a stale generation rather than publishing over a re-drop');
      const approvedSnapshotId = 'a'.repeat(64);
      const approved = approveCareerImportCompilation(first, {
        generation, attemptId: first.attemptId, careerSnapshotId: approvedSnapshotId, profileFingerprint: 'profile-fingerprint',
      });
      assert(careerImportCompilationAdmission({ careerImportCompilation: approved, careerSnapshotId: approvedSnapshotId }, { generation }).kind === 'approved',
        'only the exact approved receipt admits provider work');
      const failed = failCareerImportCompilation(first, {
        generation, attemptId: first.attemptId, error: 'source changed during compile',
      });
      assert(careerImportCompilationAdmission({ careerImportCompilation: failed }, { generation }).kind === 'failed',
        'source mutation/compile failure remains a compiler retry state and cannot consume provider admission');
      const renderer = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      assert(renderer.includes("reason: 'career-compiling'"),
      'a search waits while its career files compile instead of running without them');
      return { compilingDeferred: true, staleCompletionFenced: true, approvedPinned: true, failedRetryable: true };
    },
  },
  {
    name: 'Saved career compilation resumes its exact compiler run without a provider search window',
    run() {
      const generation = 'career-import:resume-route:generation';
      const runId = 'manual-career-resume';
      const compiling = beginCareerImportCompilation({
        generation,
        attemptId: 'initial-attempt',
        manualAiRunId: runId,
      });
      const failed = failCareerImportCompilation(compiling, {
        generation,
        attemptId: 'initial-attempt',
        error: 'The audit handoff was interrupted.',
      });
      const recoveryData = {
        careerImportGeneration: generation,
        careerImportCompilation: failed,
        manualAiResume: { runId, task: 'career-profile-audit-conflicts', jobRunId: null },
        careerFilePaths: ['/private/work-experience.md'],
      };
      const restarted = beginCareerImportCompilation({
        generation,
        attemptId: 'restart-attempt',
        manualAiRunId: runId,
      });
      const approved = approveCareerImportCompilation(restarted, {
        generation,
        attemptId: 'restart-attempt',
        careerSnapshotId: 'd'.repeat(64),
      });
      assert(
        resumableCareerImportCompilation(recoveryData, { generation, manualAiRunId: runId })?.attemptId === 'initial-attempt'
          && resumableCareerImportCompilation({ ...recoveryData, careerImportCompilation: compiling }, { generation, manualAiRunId: runId })?.status === 'compiling'
          && resumableCareerImportCompilation(recoveryData, { generation, manualAiRunId: 'other-run' }) === null
          && resumableCareerImportCompilation({ ...recoveryData, careerImportCompilation: approved }, { generation, manualAiRunId: runId }) === null
          && careerImportCompilationMatches(restarted, { generation, attemptId: 'restart-attempt' })
          && restarted.manualAiRunId === runId,
        'only the current failed/compiling receipt may restart the exact career handoff; wrong-run, approved, and replacement states cannot be reinterpreted as a compiler recovery',
      );
      const renderer = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const careerRouteStart = renderer.indexOf('if (isCareerCompilationTask(resume?.task)) {');
      const sidecarRouteStart = renderer.indexOf('if (!canvasFilePath || !window.electronAPI?.peekJobRun)', careerRouteStart);
      const careerRoute = renderer.slice(careerRouteStart, sidecarRouteStart);
      const preSearchRouteStart = renderer.indexOf('const preSearchRecovery = manualAiPreSearchRecoveryForResume', sidecarRouteStart);
      const compilerStart = renderer.indexOf('const compileCareerFiles = useCallback');
      const compilerEnd = renderer.indexOf('  useEffect(() => {\n    compileCareerFilesRef.current = compileCareerFiles;', compilerStart);
      const compiler = renderer.slice(compilerStart, compilerEnd);
      assert(
        careerRouteStart >= 0
          && sidecarRouteStart > careerRouteStart
          && careerRoute.includes('resumableCareerImportCompilation(liveData')
          && careerRoute.includes('const compile = compileCareerFilesRef.current;')
          && careerRoute.includes('generation: compilation.generation')
          && careerRoute.includes('manualAiRunId: resume.runId')
          && !careerRoute.includes('startProcessingRef.current')
          && preSearchRouteStart > sidecarRouteStart
          && compiler.includes('const manualAiRunId = requestedManualAiRunId || createManualAiRunId(id);')
          && compiler.includes('const exactRecoveryStillOwns')
          && compiler.includes('!exactRecoveryMarkerStillOwns(getNode(id)?.data || {})')
          && compiler.includes('!exactRecoveryStillOwns(current)'),
        'a verified career checkpoint reaches compiler-only restart before job-sidecar/search-window routing, reuses its run id, and CAS-fences every restart write against a cleared or replaced marker',
      );
      return { receiptOwned: true, compilerOnly: true, noSearchWindowRequired: true, exactRunReused: true };
    },
  },
  {
    name: 'Job Board fingerprint changes when an otherwise identical row is pinned to another career snapshot',
    run() {
      const row = {
        title: 'Engineer', company: 'Example', location: 'Toronto',
        url: 'https://jobs.example.test/engineer', matchScore: 80,
        originHubId: 'search-1', careerSnapshotId: 'career-profile-old',
      };
      const changed = { ...row, careerSnapshotId: 'career-profile-new' };
      assert(moduleFingerprint([row]) !== moduleFingerprint([changed]),
        'an immutable career snapshot change must make the Board stale even when the listing and score are unchanged');
      return { snapshotPinned: true };
    },
  },
  {
    name: 'Job Board never treats retained files as fresh until one exact approved snapshot pin exists',
    run() {
      const nodeId = 'career-approval-gate';
      const generation = `career-import:${nodeId}:approval-gate`;
      const snapshotId = 'b'.repeat(64);
      const compiling = beginCareerImportCompilation({ generation, attemptId: 'attempt' });
      const failed = failCareerImportCompilation(compiling, { generation, attemptId: 'attempt', error: 'compiler rejected draft' });
      const base = {
        hubState: 'empty', inputLocked: true, careerFilePaths: ['/private/work.md'],
        careerImportGeneration: generation, careerImportFreshCapability: generation,
      };
      const failedNode = { id: nodeId, type: 'jobhub', data: { ...base, careerImportCompilation: failed } };
      const malformedApproved = approveCareerImportCompilation(compiling, {
        generation, attemptId: 'attempt', careerSnapshotId: 'not-a-canonical-snapshot',
      });
      const forgedMalformedReceipt = {
        ...compiling,
        status: 'approved',
        careerSnapshotId: 'not-a-canonical-snapshot',
      };
      const mismatchNode = { id: nodeId, type: 'jobhub', data: {
        ...base, careerSnapshotId: 'c'.repeat(64), careerImportCompilation: malformedApproved,
      } };
      const approved = approveCareerImportCompilation(compiling, {
        generation, attemptId: 'attempt', careerSnapshotId: snapshotId,
      });
      const approvedNode = { id: nodeId, type: 'jobhub', data: {
        ...base, careerSnapshotId: snapshotId, careerImportCompilation: approved,
      } };
      assert(malformedApproved === null
        && approvedCareerImportCompilation({ careerImportCompilation: forgedMalformedReceipt }, { generation }) === null
        && classifyJobBoardSourceAdmission(failedNode).kind === 'career-import-failed'
        && classifyJobBoardSourceAdmission(mismatchNode).kind === 'career-import-requires-approval'
        && !currentApprovedCareerImportSnapshot(mismatchNode.data, { generation })
        && classifyJobBoardSourceAdmission(approvedNode).kind === 'fresh-imported-input'
        && careerImportCompilationAdmission(approvedNode.data, { generation }).kind === 'approved',
      'failed, malformed, or mismatched compiler receipts must block Board readiness even when retained files and a fresh capability survive; malformed ids cannot even mint an approved receipt, and only the exact approved canonical pin is fresh');
      const renderer = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      assert(renderer.includes('Retry Career Compilation')
        && renderer.includes('currentApprovedCareerImportSnapshot(data')
        && renderer.includes('const careerCompilationRetryOwnsBanner = careerCompilationFailed')
        && renderer.includes('onRetry={careerCompilationRetryOwnsBanner ? null : handleRetryFailed}')
        && renderer.includes('onDismiss={careerCompilationRetryOwnsBanner || data.terminalFinalizationRecovery ? null : handleDismissError}')
        && (renderer.match(/careerCompilationFailed \? 'Retry Career Compilation' : 'Compile Career Files'/gu) || []).length === 1,
      'the retained-input UI must show one compiler-retry action, never an inert dismiss or duplicate generic retry, and must not advertise a profile/path projection as runnable authority');
      return { failedBlocked: true, mismatchedBlocked: true, exactApprovedReady: true };
    },
  },
  {
    name: 'Job Board preserves a valid cascade only during same-topology connected search activity',
    run() {
      const priorSignature = combineSignature([
        { id: 'search-a', fingerprint: '7:a' },
        { id: 'search-b', fingerprint: '7:b' },
      ]);
      const base = {
        boardHubState: 'done',
        boardStale: false,
        combineSignature: priorSignature,
        completedModules: [
          { id: 'search-a', fingerprint: '7:a' },
          { id: 'search-b', fingerprint: '7:b' },
        ],
      };
      assert(
        shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          connectedModules: [
            { id: 'search-a', hubState: 'done' },
            { id: 'search-b', hubState: 'searching' },
          ],
        })
        && shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          connectedModules: [
            { id: 'search-a', hubState: 'queued' },
            { id: 'search-b', hubState: 'done' },
          ],
        }),
      'a completed, non-stale Board keeps its prior cards visible while one of the same connected Searches is active');
      assert(
        !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          completedModules: [
            { id: 'search-a', fingerprint: '7:changed' },
            { id: 'search-b', fingerprint: '7:b' },
          ],
          connectedModules: [
            { id: 'search-a', hubState: 'done' },
            { id: 'search-b', hubState: 'searching' },
          ],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          connectedModules: [
            { id: 'search-a', hubState: 'done' },
            { id: 'search-b', hubState: 'done' },
          ],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          boardStale: true,
          connectedModules: [
            { id: 'search-a', hubState: 'searching' },
            { id: 'search-b', hubState: 'done' },
          ],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          boardLocked: true,
          connectedModules: [
            { id: 'search-a', hubState: 'searching' },
            { id: 'search-b', hubState: 'done' },
          ],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          connectedModules: [
            { id: 'search-a', hubState: 'searching' },
            { id: 'search-c', hubState: 'done' },
          ],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          connectedModules: [
            { id: 'search-a', hubState: 'searching' },
            { id: 'search-a', hubState: 'done' },
          ],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          combineSignature: 'search-a=7:a|search-a=7:b',
          completedModules: [],
          connectedModules: [{ id: 'search-a', hubState: 'searching' }],
        })
        && !shouldKeepCompletedBoardSnapshotVisible({
          ...base,
          boardHubState: 'empty',
          connectedModules: [
            { id: 'search-a', hubState: 'searching' },
            { id: 'search-b', hubState: 'done' },
          ],
        }),
      'a changed terminal sibling, explicitly locked or already-stale boards, topology changes, duplicate records, and non-completed boards still use the ordinary stale path');
      const boardSource = readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      assert(boardSource.includes('shouldKeepCompletedBoardSnapshotVisible({')
        && boardSource.includes('keepCompletedSnapshotDuringActiveSearch({')
        && boardSource.includes('previous completed results remain visible while connected Search updates')
        && boardSource.includes('if (nextStale) hideBoardChildren()'),
      'the Board preserves only the active refresh snapshot and retains the terminal stale/hide path');
      const preCommitSupersession = boardSource.slice(
        boardSource.indexOf("const reason = 'Connected Job Search results changed while Combine was running'"),
        boardSource.indexOf('const originalPos = getNode(id)?.position'),
      );
      assert(
        preCommitSupersession.includes('completedModules: liveInputsBeforeCommit,')
        && preCommitSupersession.includes('connectedModules: liveStateBeforeCommit.all,')
        && preCommitSupersession.includes('if (!preserveCompletedSnapshot) {')
        && preCommitSupersession.includes('hideBoardChildren();')
        && preCommitSupersession.includes('updateGlobal(id, { stale: true, staleReason: reason });'),
      'the Combine supersession exit preserves the active snapshot but retains its fail-closed stale/hide alternative');
      return { preservesActiveSameTopologySnapshot: true };
    },
  },
  {
    name: 'Legacy Job Source warning cards adopt only their exact current paused generation',
    run() {
      const legacyProgress = {
        status: 'error',
        warning: { code: 'captcha', severity: 'block' },
      };
      const hubData = {
        hubState: 'sources-ready',
        jobRunId: 'legacy-paused-run',
        scrapeWarnings: [{ sourceId: 'indeed', code: 'captcha', severity: 'block' }],
      };
      const standaloneRunId = effectiveJobSourceCardRunId(
        legacyProgress,
        legacyProgress,
        hubData,
        'indeed',
      );
      const staleRunId = effectiveJobSourceCardRunId(
        { ...legacyProgress, jobRunId: 'older-run' },
        legacyProgress,
        hubData,
        'indeed',
      );
      const explicitMissingRunId = effectiveJobSourceCardRunId(
        { ...legacyProgress, jobRunId: null },
        legacyProgress,
        hubData,
        'indeed',
      );
      const mismatchedGateRunId = effectiveJobSourceCardRunId(
        legacyProgress,
        legacyProgress,
        {
          ...hubData,
          scrapeWarnings: [{ sourceId: 'linkedin', code: 'captcha', severity: 'block' }],
        },
        'indeed',
      );
      const sourceCard = readFileSync(new URL('../../apps/job-search/src/nodes/JobSourceCardNode.jsx', import.meta.url), 'utf8');
      assert(standaloneRunId === 'legacy-paused-run'
        && staleRunId === 'older-run'
        && explicitMissingRunId === null
        && mismatchedGateRunId === null,
      'a tokenless legacy warning card may adopt only its matching sources-ready gate; an explicit old/null token and another source gate remain fenced');
      assert(sourceCard.includes('const jobRunId = effectiveJobSourceCardRunId(')
        && sourceCard.includes('const sourceJobRunId = effectiveJobSourceCardRunId(')
        && sourceCard.includes('const automaticCleanDismissal = automaticCleanDismissalRef.current')
        && sourceCard.includes('if (automaticCleanDismissal) return;')
        && sourceCard.includes('automaticCleanDismissalRef.current = true;')
        && sourceCard.includes('React Flow returns deletedNodes for an accepted deletion')
        && sourceCard.includes('jobRunId: sourceJobRunId,')
        && sourceCard.includes('detail: { hubId: data.hubId, sourceId: data.sourceId, jobRunId }'),
      'legacy-card Solve, Skip, and unmount cleanup must reuse their one effective generation through source events or exact Board cancellation, while automatic clean-card dismissal leaves a valid Board continuation alone');
      return { standaloneAccepted: true, automaticCleanDismissalPreserved: true, staleRejected: true, mismatchedGateRejected: true };
    },
  },
  {
    name: 'Job workflow deletion lifecycle wakes recovery on reversible mark and settle',
    run() {
      const before = getJobWorkflowDeletionLifecycleRevision();
      const notifications = [];
      const unsubscribe = subscribeJobWorkflowDeletionLifecycle(() => {
        notifications.push(getJobWorkflowDeletionLifecycleRevision());
      });
      const workflowNodes = [
        { id: 'deletion-board', type: 'jobboard', data: {} },
        {
          id: 'container', type: 'group', data: {
            canvasData: { nodes: [{ id: 'deletion-search', type: 'jobhub', data: {} }] },
          },
        },
      ];
      const ids = markJobWorkflowDeletionPending(workflowNodes);
      const overlappingIds = markJobWorkflowDeletionPending(workflowNodes);
      let firstTransactionSettled = false;
      try {
        assert(JSON.stringify(ids.sort()) === JSON.stringify(['deletion-board', 'deletion-search'])
          && JSON.stringify(overlappingIds.sort()) === JSON.stringify(ids)
          && isJobWorkflowDeletionPending('deletion-board')
          && isJobWorkflowDeletionPending('deletion-search')
          && notifications.length === 1
          && notifications[0] === before + 1,
        'marking a reversible deletion must synchronously publish every nested Board/Search guard without republishing an overlapping guard');
        settleJobWorkflowDeletion(ids);
        firstTransactionSettled = true;
        assert(isJobWorkflowDeletionPending('deletion-board')
          && isJobWorkflowDeletionPending('deletion-search')
          && notifications.length === 1,
        'settling one overlapping deletion transaction must not wake recovery while another boundary still owns the guard');
      } finally {
        if (!firstTransactionSettled) settleJobWorkflowDeletion(ids);
        settleJobWorkflowDeletion(overlappingIds);
        unsubscribe();
      }
      assert(!isJobWorkflowDeletionPending('deletion-board')
        && !isJobWorkflowDeletionPending('deletion-search')
        && notifications.length === 2
        && notifications[1] === before + 2,
      'aborting or committing the deletion must publish guard settlement so retained recovery effects can run again');
      const removedSearch = { id: 'removed-search', type: 'jobhub', data: {} };
      const idleLockedBoard = { id: 'idle-locked-board', type: 'jobboard', data: { locked: true } };
      const recoveredBoard = {
        id: 'recovered-board', type: 'jobboard', data: {
          boardScanResume: {
            boardRunId: 'board-run',
            selectedSearchModuleIds: ['removed-search'],
          },
        },
      };
      const cleanupOnlyBoard = {
        id: 'cleanup-only-board', type: 'jobboard', data: {
          manualAiResume: {
            runId: 'retired-run',
            retirementPending: true,
            combineSourceRuns: [{ sourceId: 'removed-search' }],
          },
        },
      };
      const deletedBoard = { id: 'deleted-board', type: 'jobboard', data: {} };
      const affected = collectJobBoardsAffectedByDeletion(
        [removedSearch, idleLockedBoard, recoveredBoard, cleanupOnlyBoard, deletedBoard],
        [{ source: 'idle-locked-board', target: 'removed-search' }],
        new Set(['removed-search', 'deleted-board']),
      ).map(board => board.id).sort();
      assert(JSON.stringify(affected) === JSON.stringify([
        'deleted-board', 'idle-locked-board', 'recovered-board',
      ])
        && !jobBoardHasCancellableRecovery(idleLockedBoard)
        && jobBoardHasCancellableRecovery(recoveredBoard)
        && !jobBoardHasCancellableRecovery(cleanupOnlyBoard),
      'deletion must elect a pre-marker edge-connected Board and a disconnected durable owner, always include a deleted Board, ignore a disconnected cleanup-only receipt, and allow a locked but genuinely idle Board to acknowledge none safely');
      const fanoutBoard = {
        id: 'fanout-board', type: 'jobboard', data: {
          boardScanResume: {
            version: 1, boardRunId: 'fanout-run', phase: 'searches',
            activeSourceId: 'search-a', activeSourceIds: ['search-a', 'search-b'],
          },
          boardCancellation: { sourceIds: ['search-b', 'search-c'] },
        },
      };
      const fanoutReferences = getActiveJobBoardSearchReferenceIds(fanoutBoard).sort();
      assert(JSON.stringify(fanoutReferences) === JSON.stringify(['search-a', 'search-b', 'search-c']),
        'ownership detection includes plural active and cancellation sources');
      const retainedAfterClear = getClearCanvasRetainedNodes([
        { id: 'locked-board', type: 'jobboard', data: { locked: true } },
        { id: 'board-group', type: 'jobgroup', data: { hubId: 'locked-board' } },
        { id: 'board-card', type: 'jobcard', data: { hubId: 'locked-board' } },
        { id: 'locked-search', type: 'jobhub', data: { locked: true } },
        { id: 'source-card', type: 'jobsourcecard', data: { hubId: 'locked-search' } },
        { id: 'removed-board', type: 'jobboard', data: {} },
        { id: 'orphan-lock', type: 'jobcard', data: { locked: true, hubId: 'removed-board' } },
        { id: 'locked-note', type: 'text', data: { locked: true } },
        { id: 'unlocked-note', type: 'text', data: {} },
      ]).map(node => node.id);
      assert(JSON.stringify(retainedAfterClear) === JSON.stringify([
        'locked-board', 'board-group', 'board-card', 'locked-search', 'source-card', 'locked-note',
      ]),
      'Clear Canvas must preserve a locked Board/Search together with every owned display child, retain ordinary locked nodes, and never leave a locked orphan whose workflow root was removed');
      const initialClearGraph = [
        { id: 'board', type: 'jobboard', data: {} },
        { id: 'board-card-before', type: 'jobcard', data: { hubId: 'board' } },
        { id: 'locked-search', type: 'jobhub', data: { locked: true } },
        { id: 'second-locked-search', type: 'jobhub', data: { locked: true } },
      ];
      assert(isClearCanvasDeletionFenceIntact(initialClearGraph, [
        { id: 'board', type: 'jobboard', data: { boardCancellation: { operationId: 'cancel' } } },
        { id: 'board-card-restored', type: 'jobcard', data: { hubId: 'board' } },
        { id: 'locked-search', type: 'jobhub', data: { locked: true } },
        { id: 'second-locked-search', type: 'jobhub', data: { locked: true } },
      ], [
        { source: 'board', target: 'board-card-before' },
        { source: 'board', target: 'locked-search' },
      ], [
        { source: 'board', target: 'board-card-restored' },
        { source: 'locked-search', target: 'board' },
      ])
        && !isClearCanvasDeletionFenceIntact(initialClearGraph, [
          ...initialClearGraph,
          { id: 'late-board', type: 'jobboard', data: {} },
        ])
        && !isClearCanvasDeletionFenceIntact(initialClearGraph, [
          { id: 'board', type: 'jobboard', data: {} },
          { id: 'board-card-before', type: 'jobcard', data: { hubId: 'board' } },
          { id: 'locked-search', type: 'jobhub', data: { locked: false } },
          { id: 'second-locked-search', type: 'jobhub', data: { locked: true } },
        ])
        && !isClearCanvasDeletionFenceIntact(
          initialClearGraph,
          initialClearGraph,
          [{ source: 'board', target: 'locked-search' }],
          [{ source: 'board', target: 'second-locked-search' }],
        ),
      'Clear Canvas must permit exact cancellation-owned child restoration but fail closed when a root/workflow is added, its retention lock changes, or a root connection is rewired during asynchronous cleanup');
      return { marked: ids.length, notifications, affected, retainedAfterClear };
    },
  },
  {
    name: 'Job Board combine signatures preserve imported delimiter-bearing ids',
    run() {
      const unusualId = 'search|west=priority';
      const anotherId = 'search=east|priority';
      const signature = combineSignature([
        { id: unusualId, fingerprint: '7:one' },
        { id: anotherId, fingerprint: '7:two' },
      ]);
      const parsed = parseCombineSignature(signature);
      assert(signature.startsWith('8:')
        && parsed.valid
        && parsed.entries.length === 2
        && parsed.entries.some(([id, fingerprint]) => id === unusualId && fingerprint === '7:one')
        && parsed.entries.some(([id, fingerprint]) => id === anotherId && fingerprint === '7:two'),
      'versioned combine signatures must preserve every unusual imported node id as one exact source identity');
      assert(combineSignature([{ id: unusualId, fingerprint: '7:one' }])
        !== combineSignature([{ id: 'search', fingerprint: 'priority=7:one' }]),
      'delimiter-bearing ids and fingerprints must not collide with a different source/fingerprint pair');
      assert(combineSignature([
        { id: 'search-a', fingerprint: '7:11:22' },
        { id: 'search-b', fingerprint: '7:33:44' },
      ]) === 'search-a=7:11:22|search-b=7:33:44',
      'ordinary v7 Board signatures must retain their delimiter form so existing durable equality/recovery fences remain current after upgrade');
      const reservedPrefixSignature = combineSignature([{ id: '8:imported-search', fingerprint: '7:55:66' }]);
      assert(reservedPrefixSignature.startsWith('8:[[')
        && parseCombineSignature(reservedPrefixSignature).valid
        && parseCombineSignature(reservedPrefixSignature).entries[0][0] === '8:imported-search'
        && !isLegacyCombineSignature(reservedPrefixSignature),
      'an imported id beginning with the reserved v8 prefix must use structured serialization instead of being misread as corrupt v8 data');
      const historicalPrefixSignature = '8:historical-import=7:55:66';
      assert(parseCombineSignature(historicalPrefixSignature).valid
        && parseCombineSignature(historicalPrefixSignature).entries[0][0] === '8:historical-import'
        && !isLegacyCombineSignature(historicalPrefixSignature),
      'a valid pre-v8 delimiter signature whose imported id starts with 8: must remain readable after upgrade');
      assert(!parseCombineSignature('8:not-json').valid
        && !parseCombineSignature('unparseable-row').valid
        && !isLegacyCombineSignature('8:not-json')
        && staleReason('8:not-json', [{ id: 'search-a', fingerprint: '7:11:22' }]) === '1 added',
      'a bare malformed v8 prefix must fail closed instead of being split into a synthetic source id or adopted as legacy provenance');
      const corruptV8 = '8:[["search-a","7:11:22"]';
      assert(!parseCombineSignature(corruptV8).valid
        && !isLegacyCombineSignature(corruptV8)
        && staleReason(corruptV8, [{ id: 'search-a', fingerprint: '7:11:22' }]) === '1 added',
      'a corrupt v8 signature must not be adopted as legacy: the Board sees a live-input mismatch and marks its old cascade stale');

      const originals = [
        { id: 'board', type: 'jobboard', data: { resultCount: 1, combineSignature: signature } },
        { id: unusualId, type: 'jobhub', data: { hubState: 'done', scoredJobs: [] } },
        { id: 'card', type: 'jobcard', data: { hubId: 'board', originHubId: unusualId } },
      ];
      const copied = remapCopiedJobModuleReferences(
        originals,
        [
          { id: 'copy-board', type: 'jobboard', data: {} },
          { id: 'copy-search|west=priority', type: 'jobhub', data: { hubState: 'done', scoredJobs: [] } },
          { id: 'copy-card', type: 'jobcard', data: {} },
        ],
        new Map([
          ['board', 'copy-board'],
          [unusualId, 'copy-search|west=priority'],
          ['card', 'copy-card'],
        ]),
      );
      const copiedSignature = parseCombineSignature(copied[0].data.combineSignature);
      assert(copiedSignature.valid
        && copiedSignature.entries.some(([id, fingerprint]) => (
          id === 'copy-search|west=priority'
          && fingerprint === moduleCombineFingerprint([], {})
        ))
        && copiedSignature.entries.some(([id, fingerprint]) => id === anotherId && fingerprint === '7:two'),
      'a complete copied Board must remap a delimiter-bearing Search id without truncating it or losing external historical provenance');
      return { signatureFormat: 'v8', unusualIdsRoundTrip: true, malformedFailsClosed: true };
    },
  },
  {
    name: 'Batch duplicate and paste remap explicit Job Board search selections',
    run() {
      const originals = [
        {
          id: 'board-subset', type: 'jobboard',
          data: {
            selectedSearchModuleIds: ['search-b', 'missing-search'],
            searchExecutionOrder: ['search-b', 'search-a', 'missing-search'],
            queuedModuleRun: { position: 1 },
            manualAiResume: { runId: 'old-manual-run' },
            boardScanResume: { boardRunId: 'old-board-run' },
          },
        },
        { id: 'board-none', type: 'jobboard', data: { selectedSearchModuleIds: [] } },
        { id: 'board-default', type: 'jobboard', data: {} },
        { id: 'search-a', type: 'jobhub', data: {} },
        { id: 'search-b', type: 'jobhub', data: {} },
      ];
      const clones = [
        { id: 'copy-board-subset', type: 'jobboard', data: { resultCount: 2 } },
        { id: 'copy-board-none', type: 'jobboard', data: {} },
        { id: 'copy-board-default', type: 'jobboard', data: {} },
        { id: 'copy-search-a', type: 'jobhub', data: {} },
        { id: 'copy-search-b', type: 'jobhub', data: {} },
      ];
      const idMap = new Map(originals.map((node, index) => [node.id, clones[index].id]));
      const copiedEdges = [
        { source: 'board-subset', target: 'search-a' },
        { source: 'search-b', target: 'board-subset' },
      ];
      const remapped = remapCopiedJobModuleReferences(originals, clones, idMap, copiedEdges);
      const subset = remapped.find(node => node.id === 'copy-board-subset');
      const none = remapped.find(node => node.id === 'copy-board-none');
      const defaultAll = remapped.find(node => node.id === 'copy-board-default');

      assert(JSON.stringify(subset.data.selectedSearchModuleIds) === JSON.stringify(['copy-search-b'])
        && JSON.stringify(subset.data.searchExecutionOrder) === JSON.stringify(['copy-search-b', 'copy-search-a'])
        && subset.data.resultCount === 2
        && !('queuedModuleRun' in subset.data)
        && !('manualAiResume' in subset.data)
        && !('boardScanResume' in subset.data),
      'a copied Board must translate its selection and independent execution priority only to Job Searches present in the same batch while preserving sanitized durable data and never restoring original run markers');
      assert(Array.isArray(none.data.selectedSearchModuleIds) && none.data.selectedSearchModuleIds.length === 0,
        'an explicit scan-none Board selection must remain explicit after a batch copy');
      assert(!Object.prototype.hasOwnProperty.call(defaultAll.data, 'selectedSearchModuleIds'),
        'a missing Board allow-list must remain missing so legacy/default-all behavior is preserved');

      const boardOnly = remapCopiedJobModuleReferences(
        [{ id: 'board-only', type: 'jobboard', data: { selectedSearchModuleIds: ['old-search'], searchExecutionOrder: ['old-search'] } }],
        [{ id: 'copy-board-only', type: 'jobboard', data: {} }],
        new Map([['board-only', 'copy-board-only']]),
        [],
      )[0];
      assert(!Object.prototype.hasOwnProperty.call(boardOnly.data, 'selectedSearchModuleIds'),
        'a Board copied without any connected Search must retain cloneNode default-all behavior for connections added later');
      assert(!Object.prototype.hasOwnProperty.call(boardOnly.data, 'searchExecutionOrder'),
        'a Board copied without a connected Search must not retain execution ids pointing at the original canvas');

      const unselectedConnection = remapCopiedJobModuleReferences(
        [
          { id: 'board-with-a', type: 'jobboard', data: { selectedSearchModuleIds: ['search-b-not-copied'] } },
          { id: 'search-a-only', type: 'jobhub', data: {} },
        ],
        [
          { id: 'copy-board-with-a', type: 'jobboard', data: {} },
          { id: 'copy-search-a-only', type: 'jobhub', data: {} },
        ],
        new Map([['board-with-a', 'copy-board-with-a'], ['search-a-only', 'copy-search-a-only']]),
        [{ source: 'board-with-a', target: 'search-a-only' }],
      )[0];
      assert(Array.isArray(unselectedConnection.data.selectedSearchModuleIds)
        && unselectedConnection.data.selectedSearchModuleIds.length === 0,
      'a copied edge to an explicitly unselected Search must remain unselected instead of reverting to default-all');

      const temporarilyDisconnectedSelection = remapCopiedJobModuleReferences(
        [
          { id: 'board-reconnect', type: 'jobboard', data: { selectedSearchModuleIds: ['search-b-reconnect'] } },
          { id: 'search-a-reconnect', type: 'jobhub', data: {} },
          { id: 'search-b-reconnect', type: 'jobhub', data: {} },
        ],
        [
          { id: 'copy-board-reconnect', type: 'jobboard', data: {} },
          { id: 'copy-search-a-reconnect', type: 'jobhub', data: {} },
          { id: 'copy-search-b-reconnect', type: 'jobhub', data: {} },
        ],
        new Map([
          ['board-reconnect', 'copy-board-reconnect'],
          ['search-a-reconnect', 'copy-search-a-reconnect'],
          ['search-b-reconnect', 'copy-search-b-reconnect'],
        ]),
        [{ source: 'board-reconnect', target: 'search-a-reconnect' }],
      )[0];
      assert(JSON.stringify(temporarilyDisconnectedSelection.data.selectedSearchModuleIds)
        === JSON.stringify(['copy-search-b-reconnect']),
      'a copied selected Search must retain its allow-list identity while temporarily disconnected, so reconnecting the copy does not lose the user’s selection intent');

      const actions = readFileSync(new URL('../../shared/src/hooks/useCanvasActions.js', import.meta.url), 'utf8');
      assert((actions.match(/remapCopiedJobModuleReferences\(/g) || []).length === 2,
        'both direct duplicate and clipboard paste must run the graph-aware Board selection remap after allocating the complete batch id map');
      return {
        subset: subset.data.selectedSearchModuleIds,
        explicitNone: none.data.selectedSearchModuleIds,
        defaultAll: true,
        boardOnlyDefaultAll: true,
        disconnectedCopiedSelection: temporarilyDisconnectedSelection.data.selectedSearchModuleIds,
      };
    },
  },
  {
    name: 'Batch duplicate and paste isolate copied Job Board and Job Search child ownership',
    run() {
      const remoteResidences = {
        canada: { city: 'Toronto', subdivision: 'ON', countryCode: 'CA' },
      };
      const originalScoredJobs = [{
        title: 'Platform Engineer',
        company: 'Acme',
        url: 'https://example.test/job/1',
        matchScore: 91,
        originHubId: 'search',
      }];
      const originalFingerprint = moduleCombineFingerprint(originalScoredJobs, remoteResidences);
      const originals = [
        {
          id: 'board', type: 'jobboard',
          data: {
            hubState: 'done',
            resultCount: 2,
            selectedSearchModuleIds: ['search'],
            combineSignature: combineSignature([{ id: 'search', fingerprint: originalFingerprint }]),
            combineSourceRuns: boundedCombinedSourceRuns([
              { id: 'search', runId: 'search-run' },
            ]),
          },
        },
        {
          id: 'search', type: 'jobhub',
          data: {
            hubState: 'done',
            scoredJobs: originalScoredJobs,
            preferenceCandidatePool: [{
              title: 'Saved candidate',
              company: 'Acme',
              originHubId: 'search',
            }],
            remoteResidences,
          },
        },
        { id: 'root-group', type: 'jobgroup', data: { hubId: 'board', childIds: ['role-group', 'job-card', 'not-copied'] } },
        { id: 'role-group', type: 'jobgroup', data: { hubId: 'board', childIds: ['job-card'] } },
        { id: 'job-card', type: 'jobcard', data: { hubId: 'board', originHubId: 'search' } },
        { id: 'source-card', type: 'jobsourcecard', data: { hubId: 'search', sourceId: 'indeed' } },
        { id: 'external-origin-card', type: 'jobcard', data: { hubId: 'board', originHubId: 'search-not-copied' } },
      ];
      const clones = originals.map(node => ({
        ...node,
        id: `copy-${node.id}`,
        data: { ...(node.data || {}) },
      }));
      const idMap = new Map(originals.map(node => [node.id, `copy-${node.id}`]));
      const remapped = remapCopiedJobModuleReferences(
        originals,
        clones,
        idMap,
        [
          { source: 'board', target: 'search' },
          { source: 'search', target: 'source-card' },
          { source: 'board', target: 'root-group' },
        ],
      );
      const byId = new Map(remapped.map(node => [node.id, node]));

      assert(byId.get('copy-root-group').data.hubId === 'copy-board'
        && byId.get('copy-role-group').data.hubId === 'copy-board'
        && byId.get('copy-job-card').data.hubId === 'copy-board'
        && byId.get('copy-external-origin-card').data.hubId === 'copy-board',
      'every copied result node must be owned by the copied Board rather than remain in the original Board cascade');
      assert(byId.get('copy-source-card').data.hubId === 'copy-search',
        'a copied source card must be owned by the copied Job Search rather than remain in the original Search lifecycle');
      assert(JSON.stringify(byId.get('copy-root-group').data.childIds) === JSON.stringify(['copy-role-group', 'copy-job-card'])
        && JSON.stringify(byId.get('copy-role-group').data.childIds) === JSON.stringify(['copy-job-card']),
      'copied group trees must translate copied child ids and drop references to children outside the batch');
      assert(byId.get('copy-job-card').data.originHubId === 'copy-search'
        && byId.get('copy-external-origin-card').data.originHubId === 'search-not-copied',
      'copied cards must follow copied origin Searches without destroying intentional external provenance');
      const copiedSearch = byId.get('copy-search');
      const copiedFingerprint = moduleCombineFingerprint(copiedSearch.data.scoredJobs, remoteResidences);
      assert(copiedSearch.data.scoredJobs[0].originHubId === 'copy-search'
        && copiedSearch.data.preferenceCandidatePool[0].originHubId === 'copy-search'
        && originalScoredJobs[0].originHubId === 'search'
        && originals[1].data.preferenceCandidatePool[0].originHubId === 'search',
      'stored scored and saved-preference candidate provenance must follow a copied Search without mutating the original result generation or letting later re-analysis restore old ownership');
      assert(byId.get('copy-board').data.combineSourceRuns[0].sourceHubId === 'copy-search'
        && !Object.hasOwn(byId.get('copy-board').data.combineSourceRuns[0], 'sourceId')
        && byId.get('copy-board').data.combineSourceRuns[0].runId === 'search-run'
        && byId.get('copy-board').data.combineSignature
          === combineSignature([{ id: 'copy-search', fingerprint: copiedFingerprint }]),
      'a fully copied completed cascade must remap its real bounded sourceHubId receipt and rebuild its versioned signature against copied Search ids, rather than mounting immediately stale or pointing Clear/report provenance back to the original Search');

      const legacyReceiptCopy = remapCopiedJobModuleReferences(
        [
          { id: 'legacy-board', type: 'jobboard', data: { combineSourceRuns: [{ sourceId: 'search', runId: 'legacy-run', fingerprint: originalFingerprint }] } },
          originals[1],
        ],
        [
          { id: 'copy-legacy-board', type: 'jobboard', data: {} },
          { id: 'copy-search', type: 'jobhub', data: copiedSearch.data },
        ],
        new Map([['legacy-board', 'copy-legacy-board'], ['search', 'copy-search']]),
      )[0];
      assert(legacyReceiptCopy.data.combineSourceRuns[0].sourceId === 'copy-search'
        && legacyReceiptCopy.data.combineSourceRuns[0].fingerprint === copiedFingerprint
        && !Object.hasOwn(legacyReceiptCopy.data.combineSourceRuns[0], 'sourceHubId'),
      'legacy sourceId recovery receipts must still remap and retain their legacy schema without being mistaken for bounded completed-Board provenance');

      const historicalFingerprint = '7:historical-search-fingerprint';
      const externalFingerprint = '7:historical-external-fingerprint';
      const clearedBoardCopy = remapCopiedJobModuleReferences(
        [
          {
            id: 'cleared-board', type: 'jobboard', data: {
              clearProvenance: {
                clearedAt: 1_750_000_000_000,
                priorResultCount: 3,
                priorSourceRuns: [
                  { sourceHubId: 'search', runId: 'search-run' },
                  { sourceHubId: 'external-search', runId: 'external-run' },
                ],
                priorCombineSignature: combineSignature([
                  { id: 'search', fingerprint: historicalFingerprint },
                  { id: 'external-search', fingerprint: externalFingerprint },
                ]),
              },
            },
          },
          originals[1],
        ],
        [
          { id: 'copy-cleared-board', type: 'jobboard', data: {} },
          { id: 'copy-search', type: 'jobhub', data: copiedSearch.data },
        ],
        new Map([['cleared-board', 'copy-cleared-board'], ['search', 'copy-search']]),
      )[0];
      assert(JSON.stringify(clearedBoardCopy.data.clearProvenance.priorSourceRuns) === JSON.stringify([
        { sourceHubId: 'copy-search', runId: 'search-run' },
        { sourceHubId: 'external-search', runId: 'external-run' },
      ])
        && clearedBoardCopy.data.clearProvenance.priorCombineSignature === combineSignature([
          { id: 'copy-search', fingerprint: historicalFingerprint },
          { id: 'external-search', fingerprint: externalFingerprint },
        ])
        && clearedBoardCopy.data.clearProvenance.clearedAt === 1_750_000_000_000
        && clearedBoardCopy.data.clearProvenance.priorResultCount === 3,
      'a copied cleared Board must remap only copied Search identities while preserving external source references and every historical fingerprint/count field exactly');

      const partialCopy = remapCopiedJobModuleReferences(
        originals.slice(0, 2),
        clones.slice(0, 2),
        new Map([['board', 'copy-board'], ['search', 'copy-search']]),
        [{ source: 'board', target: 'search' }],
      );
      assert(partialCopy[0].data.hubState === 'empty'
        && !Object.hasOwn(partialCopy[0].data, 'resultCount')
        && !Object.hasOwn(partialCopy[0].data, 'combineSignature')
        && !Object.hasOwn(partialCopy[0].data, 'combineSourceRuns'),
      'a Board copied without its complete result-card cascade must start empty instead of falsely reporting results whose cards were not copied');

      const partialCascadeCopy = remapCopiedJobModuleReferences(
        originals,
        [
          { id: 'partial-board', type: 'jobboard', data: {} },
          { id: 'partial-search', type: 'jobhub', data: {} },
          { id: 'partial-card', type: 'jobcard', data: { hubId: 'board', originHubId: 'search' } },
        ],
        new Map([['board', 'partial-board'], ['search', 'partial-search'], ['job-card', 'partial-card']]),
        [{ source: 'board', target: 'search' }, { source: 'board', target: 'job-card' }],
      );
      assert(partialCascadeCopy.length === 2
        && partialCascadeCopy.every(node => node.type !== 'jobcard')
        && partialCascadeCopy.find(node => node.id === 'partial-board')?.data.hubState === 'empty',
      'a partial Board cascade copy must drop copied board-owned cards/groups too, so an empty cloned Board cannot leave orphaned visible results');

      const legacyNoCountCopy = remapCopiedJobModuleReferences(
        [{ id: 'legacy-board', type: 'jobboard', data: { hubState: 'done', combineSignature: 'search=7:1:2' } }],
        [{ id: 'copy-legacy-board', type: 'jobboard', data: {} }],
        new Map([['legacy-board', 'copy-legacy-board']]),
      )[0];
      assert(legacyNoCountCopy.data.hubState === 'empty'
        && !Object.hasOwn(legacyNoCountCopy.data, 'combineSignature'),
      'a legacy terminal Board with no result count or copied cards is unverified and must start empty rather than masquerade as a completed zero-result copy');

      const actions = readFileSync(new URL('../../shared/src/hooks/useCanvasActions.js', import.meta.url), 'utf8');
      assert((actions.match(/const retainedNewNodeIds = new Set\(newNodes\.map/g) || []).length === 2
        && actions.includes('retainedNewNodeIds.has(source) && retainedNewNodeIds.has(target)'),
      'direct duplicate and clipboard paste must omit edges to display children removed from an incomplete Board cascade copy');
      return {
        boardChildren: 4,
        searchChildren: 1,
        treeReferencesIsolated: true,
        originSearchRemapped: true,
        completedSignatureRemapped: true,
      };
    },
  },
  {
    name: 'Deleting a Board atomically retires every persisted child-cancellation manual-AI id',
    async run() {
      const deletedBoard = {
        id: 'board-delete',
        type: 'jobboard',
        data: {
          manualAiResume: { runId: 'primary-run' },
          boardScanResume: {
            combineManualAiRunId: 'combine-run',
            activeSourceManualAiRunIds: {
              'search-a': 'fanout-search-a-run',
              'search-b': 'fanout-search-b-run',
            },
            cancellationCleanup: {
              manualAiRunId: 'child-legacy-run',
              manualAiRunIds: ['child-ack-a', 'child-ack-b', 'child-legacy-run'],
            },
            cancellationCleanupsBySource: {
              'search-a': { manualAiRunId: 'child-search-a-run' },
              'search-b': { manualAiRunIds: ['child-search-b-run', 'child-search-b-ack-run'] },
            },
            recoverableFailure: { manualAiRunId: 'recovery-run' },
          },
          boardCancellation: {
            manualAiRunIds: ['board-cancel-run'],
            childCleanup: {
              manualAiRunId: 'board-child-legacy-run',
              manualAiRunIds: ['board-child-ack-run'],
            },
          },
          manualAiCleanupReceipts: [{ runId: 'superseded-run' }],
        },
      };
      const expectedRunIds = new Set([
        'primary-run',
        'combine-run',
        'fanout-search-a-run',
        'fanout-search-b-run',
        'child-legacy-run',
        'child-ack-a',
        'child-ack-b',
        'child-search-a-run',
        'child-search-b-run',
        'child-search-b-ack-run',
        'recovery-run',
        'board-cancel-run',
        'board-child-legacy-run',
        'board-child-ack-run',
        'superseded-run',
        'ack-only-run',
      ]);
      const cancellationCalls = [];
      let completedRunIds = null;
      const priorWindow = globalThis.window;
      try {
        globalThis.window = {
          electronAPI: {
            cancelNodeTaskAndWait: async (nodeId, reason) => {
              cancellationCalls.push({ nodeId, reason });
              return { settled: true, manualAiRunIds: ['ack-only-run', 'child-ack-b'] };
            },
            completeNonApiAiRuns: async (runIds) => {
              completedRunIds = [...runIds];
              return { completed: true, clearedRunIds: [...runIds], absentRunIds: [] };
            },
          },
        };
        const retired = await retireDeletedManualAiRuns([deletedBoard]);
        assert(cancellationCalls.length === 1
          && cancellationCalls[0].nodeId === 'board-delete'
          && cancellationCalls[0].reason === 'node-deleted',
        'Board deletion must first obtain an acknowledged cancellation for the exact workflow node');
        assert(completedRunIds?.length === expectedRunIds.size
          && completedRunIds.every(runId => expectedRunIds.has(runId))
          && retired.length === expectedRunIds.size
          && retired.every(({ runId }) => expectedRunIds.has(runId)),
        'Board deletion must atomically retire legacy ids, every active fan-out child handoff, every source-keyed cancellation cleanup, persisted childCleanup array id, cleanup receipt, and acknowledgement-only id exactly once');
      } finally {
        globalThis.window = priorWindow;
      }
      return { retiredRunIds: expectedRunIds.size, cancellationAcknowledged: true };
    },
  },
  {
    name: 'Deleting Interview Helpers retires terminal markers and acknowledged autosave-gap handoffs',
    async run() {
      const markerOnlyHelper = {
        id: 'interview-top-level',
        type: 'interviewhelper',
        data: {
          interviewHelperManualAiCleanup: {
            version: 1,
            kind: 'preparation',
            runId: 'interview-marker-only',
            status: 'failed',
          },
        },
      };
      const nestedHelper = {
        id: 'interview-nested',
        type: 'interviewhelper',
        data: {
          interviewHelperCareerCompilation: {
            version: 1,
            status: 'compiling',
            manualAiRunId: 'interview-career-durable',
          },
          interviewHelperPreparation: { status: 'preparing' },
          interviewHelperPreparationRunId: 'interview-preparation-durable',
          interviewHelperManualAiCleanup: {
            version: 1,
            kind: 'career',
            runId: 'interview-marker-durable',
            status: 'failed',
          },
        },
      };
      const deletedTree = [{
        id: 'deleted-group',
        type: 'group',
        data: { canvasData: { nodes: [nestedHelper] } },
      }];
      const topLevelOwners = collectDeletedManualAiWorkflowNodes([markerOnlyHelper]);
      const nestedOwners = collectDeletedManualAiWorkflowNodes(deletedTree);
      assert(topLevelOwners.length === 1
        && topLevelOwners[0].nodeId === markerOnlyHelper.id
        && topLevelOwners[0].markerRunIds.join(',') === 'interview-marker-only',
      'a top-level Interview Helper terminal marker must be a deletion-cleanup owner');
      assert(nestedOwners.length === 1
        && nestedOwners[0].nodeId === nestedHelper.id
        && new Set(nestedOwners[0].markerRunIds).size === 3
        && nestedOwners[0].markerRunIds.every(runId => [
          'interview-career-durable', 'interview-preparation-durable', 'interview-marker-durable',
        ].includes(runId)),
      'a nested Interview Helper must retain each durable native owner before renderer markers publish');

      const cancellationCalls = [];
      const completedBatches = [];
      const priorWindow = globalThis.window;
      try {
        globalThis.window = {
          electronAPI: {
            cancelNodeTaskAndWait: async (nodeId, reason) => {
              cancellationCalls.push({ nodeId, reason });
              return {
                settled: true,
                manualAiRunIds: nodeId === nestedHelper.id
                  ? ['interview-acknowledged-autosave-gap']
                  : [],
              };
            },
            completeNonApiAiRuns: async (runIds) => {
              completedBatches.push([...runIds]);
              return { completed: true, clearedRunIds: [...runIds], absentRunIds: [] };
            },
          },
        };
        const topLevelRetired = await retireDeletedManualAiRuns([markerOnlyHelper]);
        const nestedRetired = await retireDeletedManualAiRuns(deletedTree);
        const nestedExpected = new Set([
          'interview-career-durable',
          'interview-preparation-durable',
          'interview-marker-durable',
          'interview-acknowledged-autosave-gap',
        ]);
        assert(cancellationCalls.length === 2
          && cancellationCalls.every(call => call.reason === 'node-deleted')
          && cancellationCalls.map(call => call.nodeId).sort().join(',')
            === 'interview-nested,interview-top-level',
        'each removed Interview Helper, including a nested helper, must wait for main-process cancellation before retirement');
        assert(topLevelRetired.length === 1
          && topLevelRetired[0].runId === 'interview-marker-only'
          && completedBatches[0].join(',') === 'interview-marker-only',
        'a marker-only helper must atomically retire its exact terminal cleanup run');
        assert(nestedRetired.length === nestedExpected.size
          && nestedRetired.every(({ runId }) => nestedExpected.has(runId))
          && completedBatches[1].length === nestedExpected.size
          && completedBatches[1].every(runId => nestedExpected.has(runId)),
        'main-process acknowledged ids must join all persisted Interview Helper owners during the renderer autosave gap');
      } finally {
        globalThis.window = priorWindow;
      }
      return { topLevelRetired: 1, nestedRetired: 4, cancellationAcknowledged: true };
    },
  },
  {
    name: 'Failed Interview Helper deletion acknowledgement preserves exact retry identities without changing the terminal marker',
    async run() {
      const helper = {
        id: 'interview-restore',
        type: 'interviewhelper',
        data: {
          interviewHelperCareerCompilation: {
            version: 1,
            status: 'compiling',
            manualAiRunId: 'restore-career-run',
          },
          interviewHelperPreparation: { status: 'failed' },
          interviewHelperPreparationRunId: 'restore-preparation-run',
          interviewHelperManualAiCleanup: {
            version: 1,
            kind: 'preparation',
            runId: 'restore-terminal-marker-run',
            status: 'failed',
          },
        },
      };
      const priorWindow = globalThis.window;
      let restored;
      const expectedRunIds = new Set([
        'restore-career-run',
        'restore-preparation-run',
        'restore-terminal-marker-run',
        'restore-acknowledged-gap-run',
      ]);
      try {
        globalThis.window = {
          electronAPI: {
            cancelNodeTaskAndWait: async () => ({
              settled: false,
              manualAiRunIds: ['restore-acknowledged-gap-run'],
            }),
          },
        };
        let failure = null;
        try {
          await retireDeletedManualAiRuns([helper]);
        } catch (error) {
          failure = error;
        }
        assert(failure && Array.isArray(failure.manualAiRetirementReceipts),
          'an unacknowledged Interview Helper cancellation must retain exact deletion receipts');
        [restored] = applyManualAiRetirementReceiptsToNodes([helper], failure.manualAiRetirementReceipts);
        const retained = restored.data.interviewHelperManualAiRetirementReceipts;
        assert(Array.isArray(retained)
          && retained.length === expectedRunIds.size
          && retained.every(receipt => expectedRunIds.has(receipt.runId) && receipt.cancellationPending === true),
        'a failed acknowledgement must preserve every native and main-acknowledged Interview Helper id for retry');
        assert(restored.data.interviewHelperCareerCompilation.manualAiRunId === 'restore-career-run'
          && restored.data.interviewHelperPreparationRunId === 'restore-preparation-run'
          && Object.keys(restored.data.interviewHelperManualAiCleanup).sort().join(',') === 'kind,runId,status,version'
          && restored.data.interviewHelperManualAiCleanup.status === 'failed',
        'restoration must retain native owners while leaving the strict terminal-only UI marker unmodified');

        let retriedRunIds = null;
        globalThis.window.electronAPI = {
          cancelNodeTaskAndWait: async () => ({
            settled: true,
            manualAiRunIds: ['restore-acknowledged-gap-run'],
          }),
          completeNonApiAiRuns: async (runIds) => {
            retriedRunIds = [...runIds];
            return { completed: true, clearedRunIds: [...runIds], absentRunIds: [] };
          },
        };
        const retried = await retireDeletedManualAiRuns([restored]);
        assert(retried.length === expectedRunIds.size
          && retried.every(({ runId }) => expectedRunIds.has(runId))
          && retriedRunIds.length === expectedRunIds.size
          && retriedRunIds.every(runId => expectedRunIds.has(runId)),
        'a later deletion must retry the identical retained ids and atomically retire them after acknowledgement');
      } finally {
        globalThis.window = priorWindow;
      }
      return { restoredRunIds: expectedRunIds.size, markerSchemaPreserved: true };
    },
  },
  {
    name: 'Interview Helper deletion projects only grammar-valid run ids and exact recovery receipts',
    async run() {
      const overlongRunId = `a${'b'.repeat(160)}`;
      const malformedRunIds = [overlongRunId, 'run id with spaces', 'run\u0000control'];
      const validRunIds = new Set([
        'interview-career-valid',
        'interview-preparation-valid',
        'interview-cleanup-valid',
        'interview-retirement-valid',
        'interview-acknowledged-valid',
      ]);
      const inheritedReceipt = Object.assign(
        Object.create({ inherited: 'never project this' }),
        {
          runId: 'interview-inherited-receipt',
          retirementPending: true,
          retirementReason: 'node-deleted',
          cancellationPending: true,
          cancellationReason: 'node-deleted',
        },
      );
      const helper = {
        id: 'interview-validation',
        type: 'interviewhelper',
        data: {
          interviewHelperCareerCompilation: {
            version: 1,
            status: 'compiling',
            manualAiRunId: 'interview-career-valid',
          },
          interviewHelperPreparation: { status: 'preparing' },
          interviewHelperPreparationRunId: 'interview-preparation-valid',
          interviewHelperManualAiCleanup: {
            version: 1,
            kind: 'career',
            runId: 'interview-cleanup-valid',
            status: 'failed',
          },
          interviewHelperManualAiRetirementReceipts: [
            {
              runId: 'interview-retirement-valid',
              retirementPending: true,
              retirementReason: 'node-deleted',
              cancellationPending: false,
              cancellationReason: 'node-deleted',
            },
            ...malformedRunIds.map(runId => ({
              runId,
              retirementPending: true,
              retirementReason: 'node-deleted',
              cancellationPending: false,
              cancellationReason: 'node-deleted',
            })),
            {
              runId: 'interview-extra-field-receipt',
              retirementPending: true,
              retirementReason: 'node-deleted',
              cancellationPending: false,
              cancellationReason: 'node-deleted',
              hostile: true,
            },
            inheritedReceipt,
          ],
        },
      };
      const malformedHelper = {
        id: 'interview-malformed-validation',
        type: 'interviewhelper',
        data: {
          interviewHelperCareerCompilation: {
            version: 1,
            status: 'compiling',
            manualAiRunId: malformedRunIds[0],
          },
          interviewHelperPreparation: { status: 'preparing' },
          interviewHelperPreparationRunId: malformedRunIds[1],
          interviewHelperManualAiCleanup: {
            version: 1,
            kind: 'career',
            runId: malformedRunIds[2],
            status: 'failed',
          },
          interviewHelperManualAiRetirementReceipts: helper.data.interviewHelperManualAiRetirementReceipts.slice(1),
        },
      };

      const owners = collectDeletedManualAiWorkflowNodes([helper]);
      const malformedOwners = collectDeletedManualAiWorkflowNodes([malformedHelper]);
      assert(owners.length === 1
        && owners[0].markerRunIds.length === 4
        && owners[0].markerRunIds.every(runId => validRunIds.has(runId))
        && malformedOwners.length === 1
        && malformedOwners[0].markerRunIds.length === 0,
      'only strict career, preparation, terminal-cleanup, and exact receipt ids may become Interview Helper deletion owners');

      const priorWindow = globalThis.window;
      let completedRunIds = null;
      try {
        globalThis.window = {
          electronAPI: {
            cancelNodeTaskAndWait: async () => ({
              settled: true,
              manualAiRunIds: ['interview-acknowledged-valid', ...malformedRunIds, { runId: 'not-a-string' }],
            }),
            completeNonApiAiRuns: async runIds => {
              completedRunIds = [...runIds];
              return { completed: true, clearedRunIds: [...runIds], absentRunIds: [] };
            },
          },
        };
        const retired = await retireDeletedManualAiRuns([helper]);
        assert(completedRunIds?.length === validRunIds.size
          && completedRunIds.every(runId => validRunIds.has(runId))
          && retired.every(({ runId }) => validRunIds.has(runId)),
        'malformed persisted and acknowledgement ids must be filtered before the atomic completion IPC call');
      } finally {
        globalThis.window = priorWindow;
      }

      const [restored] = applyManualAiRetirementReceiptsToNodes([helper], [
        { nodeId: helper.id, runId: 'interview-acknowledged-valid', cancellationPending: false },
        { nodeId: helper.id, runId: malformedRunIds[0], cancellationPending: false },
        { nodeId: helper.id, runId: 'interview-extra-deletion-receipt', cancellationPending: false, hostile: true },
        Object.assign(Object.create({ inherited: true }), {
          nodeId: helper.id,
          runId: 'interview-inherited-deletion-receipt',
          cancellationPending: false,
        }),
      ]);
      const retained = restored.data.interviewHelperManualAiRetirementReceipts;
      const allowedKeys = new Set([
        'cancellationPending,cancellationReason,retirementPending,retirementReason,runId',
        'cancellationPending,cancellationReason,retirementPending,retirementReason,runId,updatedAt',
      ]);
      assert(Array.isArray(retained)
        && retained.every(receipt => validRunIds.has(receipt.runId)
          && allowedKeys.has(Object.keys(receipt).sort().join(','))
          && Object.getPrototypeOf(receipt) === Object.prototype
          && !Object.hasOwn(receipt, 'hostile')
          && !('inherited' in receipt)),
      'restoration must project only exact legacy/current receipt shapes and never spread persisted or supplied hostile fields');
      return { validRetirements: validRunIds.size, strictReceiptProjection: true };
    },
  },
  {
    name: 'Job Search recovery cards give one owner and safe continuation choices',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const recoveryStart = search.indexOf('const showUnfinishedRunBanner = Boolean(');
      const savedPanelStart = search.indexOf('const savedAnalysisPanel = shouldShowSavedAnalysisPanel && compactSavedRunTools && hasCompactSavedRunTool ? (', recoveryStart);
      const resumeBannerStart = search.indexOf('const resumeBanner = showUnfinishedRunBanner ? (', savedPanelStart);
      const bannerStart = search.indexOf('const banner = (', resumeBannerStart);
      const resumeActionableStart = search.indexOf('const resumeRunActionable =');
      const resumeActionableEnd = search.indexOf('  useEffect(() => {', resumeActionableStart);
      const savedPanel = search.slice(savedPanelStart, resumeBannerStart);
      const resumeBanner = search.slice(resumeBannerStart, bannerStart);
      assert(recoveryStart >= 0
        && resumeActionableStart >= 0 && resumeActionableEnd > resumeActionableStart
        && !search.slice(resumeActionableStart, resumeActionableEnd).includes('resumable !== false')
        && search.includes('const shouldShowSavedAnalysisPanel = !!savedAnalysisMeta && !showUnfinishedRunBanner;')
        && !savedPanel.includes('Saved results are kept for reference.')
        && !savedPanel.includes('Start searches from the connected Job Board with Search selected & combine.')
        && savedPanel.includes('onClick={handleResumeSavedScrape}')
        && savedPanel.includes("'Re-score saved results'")
        && !savedPanel.includes('Resume saved scrape')
        && savedPanel.includes('onClick={handleOpenSavedPrompt}')
        && resumeBanner.includes('Resume continues only remaining sources from their per-query checkpoints; an interrupted load-more query may replay from its first view')
        && resumeBanner.includes('Finish with saved listings skips the remaining sources and moves the retained listings to preferences and scoring.')
        && resumeBanner.includes('Clear career data is the only way to deliberately remove this checkpoint.')
        && !resumeBanner.includes('Start fresh')
        && resumeBanner.includes('{resumeRunActionable && <button')
        && resumeBanner.includes('{canFinishWithSavedListings && <button')
        && resumeBanner.includes('onClick={handleFinishWithSavedListings}')
        && resumeBanner.includes('>Finish with saved listings</button>'),
      'an unfinished-run banner must suppress the competing Saved Scrape card; an exact offer remains resumable regardless of age, a connected Board owns continuation, and standalone searches expose Resume plus the explicit finish-with-saved-listings choice without a destructive fresh-start action');
      return { unfinishedBannerSuppressesSavedScrape: true, boardOwnsContinuation: true, exactStaleResumeActionable: true, finishWithSavedListings: true, clearCareerDataOnly: true, disconnectReservationSuppressesActions: true, standaloneRescore: true };
    },
  },
  {
    name: 'suppressed recovery offers never report Resume or Finish as visible',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const offerStart = search.indexOf('const recoveryBannerReasons = [');
      const offerEnd = search.indexOf('const shouldShowSavedAnalysisPanel =', offerStart);
      const offer = search.slice(offerStart, offerEnd);
      assert(offerStart >= 0 && offerEnd > offerStart
        && offer.includes('const recoveryResumeVisible = showUnfinishedRunBanner && resumeRunActionable;')
        && offer.includes('const recoveryFinishVisible = showUnfinishedRunBanner && canFinishWithSavedListings;')
        && offer.includes('resumeVisible: recoveryResumeVisible,')
        && offer.includes('resumeEnabled: recoveryResumeVisible && !controlsLocked,')
        && offer.includes('finishVisible: recoveryFinishVisible,')
        && offer.includes('finishEnabled: recoveryFinishVisible && !controlsLocked,'),
      'a valid checkpoint suppressed by module queue, terminal finalization, manual-AI priority, Board recovery, or a non-idle hub must report its Resume/Finish controls as not rendered rather than actionable');
      return { bannerGateOwnsActionVisibility: true };
    },
  },
  {
    name: 'Saved-job re-evaluation failure copy never offers retry and describes the route that can make it available',
    run() {
      const done = readFileSync(new URL('../../apps/job-search/src/nodes/jobsearch/JobSearchDoneState.jsx', import.meta.url), 'utf8');
      const noticeStart = done.indexOf('const reanalysisNoticeText = ');
      const noticeEnd = done.indexOf('\n\n  return (', noticeStart);
      const notice = done.slice(noticeStart, noticeEnd);
      assert(noticeStart >= 0 && noticeEnd > noticeStart
        && !notice.includes('Try again')
        && !done.includes('onReanalyze')
        && notice.includes(String.raw`'Saved-job re-evaluation didn\'t finish. Existing results are unchanged. Re-evaluation is temporarily unavailable while Job Search is busy or finishing recovery.'`)
        && done.includes('{reanalysisNoticeText}'),
      'a re-evaluation failure never offers Try again because the done state has no re-evaluate action; Board-owned and standalone recovery states instead describe the route that can make it available');
      return { noRetryOffered: true, boardAlternatives: 3 };
    },
  },
  {
    name: 'Current completed snapshots expose only compact audit tools while stale recovery retains re-score',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const panelStart = search.indexOf('const savedAnalysisPanel = shouldShowSavedAnalysisPanel && compactSavedRunTools && hasCompactSavedRunTool ? (');
      const compactEnd = search.indexOf(') : shouldShowSavedAnalysisPanel && !compactSavedRunTools ? (', panelStart);
      const panelEnd = search.indexOf('\n\n  // Non-blocking "resume an unfinished run?"', compactEnd);
      const compact = search.slice(panelStart, compactEnd);
      const recovery = search.slice(compactEnd, panelEnd);
      assert(panelStart >= 0 && compactEnd > panelStart && panelEnd > compactEnd
        && search.includes('const compactSavedRunTools = hubState === \'done\' && savedAnalysisMatchesCurrentRun;')
        && compact.includes('Saved run tools')
        && compact.includes('!!savedAnalysisWarning')
        && compact.includes('savedAnalysisMeta.promptPath')
        && !compact.includes('handleResumeSavedScrape')
        && !compact.includes('Re-score saved results')
        && recovery.includes('shouldShowSavedAnalysisPanel && !compactSavedRunTools')
        && recovery.includes('{(')
        && recovery.includes('onClick={handleResumeSavedScrape}')
        && recovery.includes("'Re-score saved results'"),
      'the completed current run has no duplicate re-score path and hides empty snapshot tools; only a stale or non-done recovery panel retains the direct re-score action');
      return { compactAuditOnly: true, recoveryRescoreRetained: true };
    },
  },
  {
    name: 'Job Search explicit manual-AI cancellation cannot race its auto-retirement effect',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const settlementStart = search.indexOf('const settleManualAiRetirement = useCallback');
      const settlementEnd = search.indexOf('const completeManualAiRun = useCallback', settlementStart);
      const settlement = search.slice(settlementStart, settlementEnd);
      const intentClaimAt = settlement.indexOf('attemptedManualAiCleanupRunIdsRef.current.add(runId);');
      const intentPublishAt = settlement.indexOf('updateGlobal(id, (node) => {', intentClaimAt);

      const autoStart = search.indexOf('const autoResumedManualAiRunRef = useRef(null);');
      const autoEnd = search.indexOf('const handleDismissError = useCallback', autoStart);
      const autoRecovery = search.slice(autoStart, autoEnd);
      const retirementAt = autoRecovery.indexOf('if (resume.retirementPending) {');
      const inFlightGuardAt = autoRecovery.indexOf(
        'if (attemptedManualAiCleanupRunIdsRef.current.has(resume.runId)) return;',
        retirementAt,
      );
      const recoveryClaimAt = autoRecovery.indexOf(
        'attemptedManualAiCleanupRunIdsRef.current.add(resume.runId);',
        inFlightGuardAt,
      );
      const autoClaimAt = autoRecovery.indexOf(
        'autoResumedManualAiRunRef.current = resume.runId;',
        retirementAt,
      );
      const cleanupInvokeAt = autoRecovery.indexOf('void settleManualAiRetirement({', retirementAt);

      assert(settlementStart >= 0 && settlementEnd > settlementStart
        && intentClaimAt >= 0 && intentPublishAt > intentClaimAt
        && autoStart >= 0 && autoEnd > autoStart && retirementAt >= 0
        && inFlightGuardAt > retirementAt
        && recoveryClaimAt > inFlightGuardAt
        && autoClaimAt > recoveryClaimAt
        && cleanupInvokeAt > autoClaimAt,
      'explicit cancellation must claim the run before publishing its pending marker, and auto-retirement must refuse that in-flight run before starting duplicate cleanup');
      return { prePublishClaim: true, duplicateRetirementFenced: true };
    },
  },
  {
    name: 'Job queue prioritizes paused-search continuations ahead of fresh Board requests without breaking FIFO classes',
    run: async () => {
      const queue = createModuleRunQueue();
      const starts = [];
      const positions = new Map();
      const callbacks = (nodeId) => ({
        onQueued: ({ position }) => positions.set(nodeId, position),
        onQueueUpdate: ({ position }) => positions.set(nodeId, position),
        onStart: () => starts.push(nodeId),
      });

      const active = await queue.acquireModuleRun({
        nodeId: 'active-board', lane: 'job-search', ...callbacks('active-board'),
      });
      const freshOnePromise = queue.acquireModuleRun({
        nodeId: 'fresh-board-1', lane: 'job-search', ...callbacks('fresh-board-1'),
      });
      const continuationOnePromise = queue.acquireModuleRun({
        nodeId: 'paused-search-1', lane: 'job-search', priority: 'continuation', ...callbacks('paused-search-1'),
      });
      const freshTwoPromise = queue.acquireModuleRun({
        nodeId: 'fresh-board-2', lane: 'job-search', ...callbacks('fresh-board-2'),
      });
      const continuationTwoPromise = queue.acquireModuleRun({
        nodeId: 'paused-search-2', lane: 'job-search', priority: 'continuation', ...callbacks('paused-search-2'),
      });

      const queuedOrder = queue.getSnapshot().lanes['job-search']?.queued.map(entry => entry.nodeId);
      assert(JSON.stringify(queuedOrder) === JSON.stringify([
        'paused-search-1', 'paused-search-2', 'fresh-board-1', 'fresh-board-2',
      ]),
      `continuations must overtake fresh work while remaining FIFO within both classes, got ${JSON.stringify(queuedOrder)}`);
      assert(positions.get('paused-search-1') === 1
        && positions.get('paused-search-2') === 2
        && positions.get('fresh-board-1') === 3
        && positions.get('fresh-board-2') === 4,
      `every queued UI marker must be renumbered after priority insertion, got ${JSON.stringify(Object.fromEntries(positions))}`);

      active.release();
      const continuationOne = await continuationOnePromise;
      continuationOne.release();
      const continuationTwo = await continuationTwoPromise;
      continuationTwo.release();
      const freshOne = await freshOnePromise;
      freshOne.release();
      const freshTwo = await freshTwoPromise;
      freshTwo.release();

      assert(JSON.stringify(starts) === JSON.stringify([
        'active-board', 'paused-search-1', 'paused-search-2', 'fresh-board-1', 'fresh-board-2',
      ]) && queue.getSnapshot().lanes['job-search'] == null,
      `the live lane must follow priority/FIFO order and fully drain, got ${JSON.stringify({ starts, snapshot: queue.getSnapshot() })}`);
      return { starts, finalPositions: Object.fromEntries(positions) };
    },
  },
  {
    name: 'Crash-resume clears its queued receipt after lane admission and queue callbacks cannot repaint it',
    run: async () => {
      // The reported failure had a live `search-jobs` IPC task while the card
      // still rendered "Resuming job search is queued".  A lane entry must
      // receive all of its own queued-position notifications before onStart;
      // once active, only the remaining waiters are renumbered.
      const queue = createModuleRunQueue();
      const events = [];
      const active = await queue.acquireModuleRun({
        nodeId: 'existing-search', lane: 'job-search', onStart: () => events.push('active:start'),
      });
      const resumePromise = queue.acquireModuleRun({
        nodeId: 'crash-resume',
        lane: 'job-search',
        onQueued: () => events.push('resume:queued'),
        onQueueUpdate: () => events.push('resume:update'),
        onStart: () => events.push('resume:start'),
      });
      active.release();
      const resumeLease = await resumePromise;
      const resumeStart = events.indexOf('resume:start');
      assert(resumeStart > events.indexOf('resume:queued')
        && !events.slice(resumeStart + 1).some(event => event === 'resume:queued' || event === 'resume:update'),
      `a started crash-resume cannot receive a later queued receipt, got ${JSON.stringify(events)}`);
      resumeLease.release();

      // UI writes can be batched independently of the queue callbacks.  The
      // renderer therefore needs its own post-await acknowledgement clear,
      // rather than relying only on onStart's earlier callback.
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const handlerStart = search.indexOf('const handleResumeRun = useCallback');
      const handlerEnd = search.indexOf('resumeInterruptedRunRef.current = handleResumeRun;', handlerStart);
      const handler = search.slice(handlerStart, handlerEnd);
      const acquireAt = handler.indexOf('lease = await moduleRunQueue.acquireModuleRun');
      const queuedCallbackAt = handler.indexOf("queuedModuleRun: { label: 'Resuming job search', position }", acquireAt);
      const queueCallbackStartAt = handler.indexOf('onStart: () => {', queuedCallbackAt);
      const acquireBlockEndAt = handler.indexOf('\n      });', queueCallbackStartAt);
      const admissionSettledAt = handler.indexOf('if (staleInterruptedResumeBlockedAtLaneStart)', queueCallbackStartAt);
      const postAdmission = handler.slice(acquireBlockEndAt, admissionSettledAt);
      const livePeekAt = handler.indexOf('const currentOffer = await window.electronAPI?.peekJobRun', admissionSettledAt);
      const searchingStateAt = handler.indexOf("hubState: 'searching'", livePeekAt);
      assert(handlerStart >= 0 && handlerEnd > handlerStart
        && acquireAt >= 0 && queuedCallbackAt > acquireAt && queueCallbackStartAt > queuedCallbackAt
        && acquireBlockEndAt > queueCallbackStartAt && admissionSettledAt > acquireBlockEndAt
        && postAdmission.includes('queuedModuleRun: null')
        && livePeekAt > admissionSettledAt && searchingStateAt > livePeekAt,
      'a crash-resume must explicitly clear its own queued receipt after acquireModuleRun resolves and before it reads the durable offer or publishes searching');
      return { queueEvents: events, explicitPostAdmissionClear: true };
    },
  },
  {
    name: 'Quitting from a paused sources-ready Job Search preserves the whole Solve web',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const resetStart = search.indexOf('const resetHandler = useCallback');
      const resetEnd = search.indexOf('// Non-API scoring is controlled', resetStart);
      // The quit-preservation branch lives inside resetHandler; slice exactly
      // that body so the guards below cannot be satisfied by unrelated code.
      const reset = search.slice(resetStart, resetEnd);
      const pauseStart = reset.indexOf('const exactStoppedRun = stoppedOffer?.found === true');
      const cleanupAt = reset.indexOf('cleanupAllJobChildren();', pauseStart);
      const preserve = reset.slice(pauseStart, cleanupAt);
      const resetProgressAt = preserve.indexOf('resetSourceProgress({ rejectUntilNextReset: true });');
      assert(resetStart >= 0 && resetEnd > resetStart && pauseStart >= 0 && cleanupAt > pauseStart,
        'the quit-preservation guards must live inside resetHandler, between the exact-run check and the job-child cleanup');
      assert(preserve.includes("const gatheredUniverseAtPauseRequest = resetData?.hubState === 'sources-ready'")
        && preserve.includes('Array.isArray(resetData?.pendingJobs)')
        && preserve.includes('Array.isArray(pendingJobsRef.current)'),
      'the guard must capture the gathered universe before any reset: a sources-ready hub, pending rows at the pause request, or a live pending-jobs ref');
      assert(preserve.includes('const keepSourcesReadyOnQuit = lifecycleQuit === true\n          && exactStoppedRun === true\n          && gatheredUniverseAtPauseRequest;'),
        'the preservation guard must be conditioned on a lifecycle quit AND the exact stopped run AND the gathered universe');
      assert(reset.slice(cleanupAt - 40, cleanupAt + 40).includes('if (!keepSourcesReadyOnQuit) cleanupAllJobChildren();'),
        'a lifecycle quit must keep every mounted source card, so cleanupAllJobChildren is gated on the guard');
      const keepBranchStart = preserve.indexOf('if (keepSourcesReadyOnQuit) {');
      const keepBranchEnd = preserve.indexOf('} else {', keepBranchStart);
      assert(keepBranchStart >= 0 && keepBranchEnd > keepBranchStart
        && resetProgressAt > keepBranchEnd,
      'the preservation branch must come before the destructive reset branch, which still owns resetSourceProgress');
      const keepBranch = preserve.slice(keepBranchStart, keepBranchEnd);
      const resetBranch = preserve.slice(keepBranchEnd, resetProgressAt + 60);
      assert(keepBranch.includes("hubStateRef.current = 'sources-ready';")
        && !keepBranch.includes('pendingJobsRef.current = null')
        && !keepBranch.includes('scrapeWarningsRef.current =')
        && !keepBranch.includes('jobRunIdRef.current =')
        && !keepBranch.includes('setActiveResumeCheckpoint(null)'),
      'the preservation branch keeps the paused hub state, pending rows, warnings and run id instead of clearing them');
      assert(resetBranch.includes('pendingJobsRef.current = null;')
        && resetBranch.includes('resetSourceProgress({ rejectUntilNextReset: true });'),
      'every other Stop path still clears pending rows and resets per-source progress');
      assert(preserve.includes('...(keepSourcesReadyOnQuit ? {')
        && preserve.includes("hubState: 'sources-ready',")
        && preserve.includes('pendingJobs: Array.isArray(live.pendingJobs)')
        && preserve.includes('scrapeWarnings: Array.isArray(live.scrapeWarnings)'),
      'the persisted patch must write back the paused hub state, pending rows and warnings so a restart reopens the same Solve web');
      const afterCleanup = reset.slice(cleanupAt, reset.indexOf('return { success: true, settled: true };', cleanupAt));
      assert(afterCleanup.indexOf('setResumeOffer(stoppedOffer);') >= 0
        && afterCleanup.indexOf('setResumeOffer(stoppedOffer);') < afterCleanup.indexOf('if (!keepSourcesReadyOnQuit) {')
        && afterCleanup.indexOf('if (!keepSourcesReadyOnQuit) {') < afterCleanup.indexOf("title: 'Job Search Stopped',")
        && afterCleanup.includes('if (lifecycleQuit) await settlePreFenceCanvasBatches();'),
      'a quitting app still offers the stopped resume state and settles the canvas batches, but skips the toast that would vanish with the window');
      return { guard: 'keepSourcesReadyOnQuit', lifecycleQuit: true, exactStoppedRun: true };
    },
  },
  {
    name: 'Job Search automatic continuations honor Board ownership at admission and lane start',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');

      const usaStart = search.indexOf('const triggerUSAJobsBackgroundSearch = useCallback');
      const usaEnd = search.indexOf('const handleJobsSettingsChange = useCallback', usaStart);
      const usa = search.slice(usaStart, usaEnd);
      assert(usaStart >= 0 && usaEnd > usaStart
        && usa.includes("node?.data?.queuedModuleRun?.label === 'Refreshing USAJobs'")
        && usa.includes('pendingUSAJobsRefreshRef.current = false;')
        && usa.includes('USAJobs background search dropped because searches run only from a Job Board.')
        && !usa.includes('acquireModuleRun')
        && !usa.includes('searchJobsSingleSource')
        && !usa.includes('localQueueAdmissionRef')
        && !usa.includes('usaJobsRefreshAdmissionRef')
        && !usa.includes('scoredJobs:')
        && !usa.includes('pendingJobs:')
        && !usa.includes('hubState:'),
      'USAJobs background refresh must drop its latch and clear only its own queue marker, never acquiring a lane, contacting the provider, or changing results');

      const usaWakeEffectStart = search.indexOf('// A credentials change may arrive while a recovered Board owns this Search.');
      const usaWakeEffectEnd = search.indexOf('// (Results-cascade filters', usaWakeEffectStart);
      const usaWakeEffect = search.slice(usaWakeEffectStart, usaWakeEffectEnd);
      assert(usaWakeEffect.includes('if (processingRunsRef.current.active || localQueueAdmissionRef.current) return;')
        && usaWakeEffect.includes('data.queuedModuleRun?.label')
        && usaWakeEffect.includes('data.queuedModuleRun?.position')
        && usaWakeEffect.includes('hubState'),
      'a provider-refresh latch deferred by unrelated local work must react when that workflow leaves its queued/running state and retry after its admission ref is released');

      return { usaJobsBoardFence: true };
    },
  },
  {
    name: 'Job Board treats manual-AI cancellation as control flow, not a combine failure',
    run() {
      assert(isJobBoardUserCancellation({ success: false, error: 'Manual AI job cancelled' })
        && isJobBoardUserCancellation(new Error('Manual AI job cancelled'))
        && isJobBoardUserCancellation({ errorCode: 'JOB_TASK_CANCELLED' })
        && !isJobBoardUserCancellation({ success: false, error: 'Taxonomy response was invalid' }),
      'only explicit user-cancellation envelopes/errors may bypass board failure handling');
      assert(isJobBoardUserCancellation(Object.assign(new Error('Official posting refresh was cancelled.'),
        { code: 'JOB_OFFICIAL_REFRESH_CANCELLED' })),
      'a user-cancelled official-posting refresh is control flow, not a combine failure');
      assert(!isJobBoardUserCancellation(Object.assign(new Error('Official posting refresh was cancelled.'),
        { code: 'JOB_OFFICIAL_REFRESH_CANCELLED', pausedForQuit: true })),
      'an official-posting refresh aborted by an app quit is a saved pause, not a user cancellation');

      const board = readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      const taxonomyCancellation = board.indexOf('stage=taxonomy');
      const taxonomyFailure = board.indexOf('Bucketing failed; preserving prior board');
      const compensationCancellation = board.indexOf('stage=compensation');
      const compensationFailure = board.indexOf('Compensation research failed; preserving prior board');
      assert(taxonomyCancellation >= 0 && taxonomyCancellation < taxonomyFailure
        && compensationCancellation >= 0 && compensationCancellation < compensationFailure
        && board.includes('stage=pipeline'),
      'all board stages must recognize manual cancellation before logging a failure or raising the outer failure toast');
      return { neutralCancellation: true, stages: ['taxonomy', 'compensation', 'pipeline'] };
    },
  },
  {
    name: 'Job Board taxonomy validation rejects incomplete API output before board replacement',
    run() {
      const valid = validateJobBoardTaxonomy({
        roles: [{ name: 'Engineering', jobIndices: [0, 1] }],
      }, 2);
      assert(valid.valid, `complete role taxonomy should be valid: ${valid.reason}`);
      const missing = validateJobBoardTaxonomy({ roles: [{ name: 'Engineering', jobIndices: [0] }] }, 2);
      const duplicate = validateJobBoardTaxonomy({ roles: [{ name: 'Engineering', jobIndices: [0, 0] }] }, 1);
      assert(!missing.valid && !duplicate.valid,
        'incomplete or duplicate role assignment must abort before it can replace a board');
      return { completeAccepted: true, invalidRejected: true };
    },
  },
  {
    name: 'Job Board hides editable legacy flat cards until a successful Re-combine',
    run() {
      const flatNodes = [{ type: 'jobcard', data: { hubId: 'board' } }];
      assert(isLegacyUnbucketedJobBoard({ hubState: 'done', jobTaxonomy: null }, flatNodes, 'board'),
        'an editable done board with direct cards and no taxonomy must be marked stale');
      assert(!isLegacyUnbucketedJobBoard({ hubState: 'done', jobTaxonomy: null, locked: true }, flatNodes, 'board'),
        'a locked snapshot must retain its historical view');
      assert(!isLegacyUnbucketedJobBoard({ hubState: 'done', jobTaxonomy: { roles: [] } }, flatNodes, 'board'),
        'a board with persisted taxonomy is not the legacy flat-card case');
      return { legacyFlatBoardHidden: true, lockedSnapshotPreserved: true };
    },
  },
  {
    name: 'Job Board compensation context follows each union job’s origin without mutating scored-job storage',
    run() {
      const sourceJobs = [
        { title: 'Remote US role', originHubId: 'search-us' },
        { title: 'Remote CA role', originHubId: 'search-ca' },
        { title: 'Legacy origin', originHubId: 'missing' },
      ];
      const residences = {
        'search-us': { usa: { city: 'Denver', subdivision: 'Colorado', country: 'United States' } },
        'search-ca': { canada: { city: 'Toronto', subdivision: 'Ontario', country: 'Canada' } },
      };
      const attached = attachCompensationRemoteResidences(sourceJobs, residences);
      assert(attached !== sourceJobs && attached.every((job, index) => job !== sourceJobs[index]),
        'the per-origin attachment helper must clone the union and its jobs');
      assert(attached[0].compensationRemoteResidences === residences['search-us']
        && attached[1].compensationRemoteResidences === residences['search-ca'],
      'each job must receive the residence map owned by its originHubId');
      assert(Object.keys(attached[2].compensationRemoteResidences).length === 0,
        'an unknown legacy origin must fail safely with no invented residence');
      const withCountry = attachCompensationRemoteResidences(sourceJobs, residences, { 'search-ca': 'CA' });
      assert(withCountry[1].compensationSearchCountry === 'CA' && !Object.hasOwn(withCountry[0], 'compensationSearchCountry')
        && !Object.hasOwn(attached[1], 'compensationSearchCountry'),
      'each job carries only its own Search’s country, and none when it is not supplied');
      assert(sourceJobs.every(job => !Object.hasOwn(job, 'compensationRemoteResidences')),
        'attaching transient research context must not mutate source modules’ stored scored jobs');
      return { origins: attached.length, sourceUntouched: true };
    },
  },
  {
    name: 'Job Board merge retains unlinked requisitions and compares legacy numeric score strings numerically',
    run() {
      const higherLegacyScore = { title: 'Analyst', company: 'Acme', url: 'https://jobs.example/analyst', matchScore: '80' };
      const lowerLegacyScore = { ...higherLegacyScore, matchScore: '9' };
      const unlinkedA = { title: 'Developer', company: 'Acme', location: 'Toronto', originHubId: 'search-a', matchScore: 70 };
      const unlinkedB = { ...unlinkedA, originHubId: 'search-b', matchScore: 75 };
      const stats = {};
      const merged = unionScoredJobs([[lowerLegacyScore, unlinkedA], [higherLegacyScore, unlinkedB]], stats);

      assert(merged.length === 3, `separate rows without listing URLs must not collapse into one, got ${merged.length}`);
      assert(merged[0] === higherLegacyScore,
        'numeric-looking legacy scores must compare numerically, so 80 beats 9 rather than lexicographically losing to it');
      assert(stats.collisions === 1 && stats.collisionUpgrades === 1,
        `only the linked duplicate should register as a score-upgrade collision, got ${JSON.stringify(stats)}`);
      return { jobs: merged.length, scoreUpgrades: stats.collisionUpgrades };
    },
  },
  {
    name: 'Job Board taxonomy score projection preserves legacy numeric score strings',
    run() {
      assert(normalizeJobMatchScore('80') === 80,
        'a persisted numeric score string must reach taxonomy bucketing as 80, not a zero fallback');
      assert(normalizeJobMatchScore(' 72.5 ') === 72.5,
        'numeric strings retain fractional scores used by a legacy canvas');
      assert(normalizeJobMatchScore('not-a-score') === 0 && normalizeJobMatchScore(Infinity) === 0,
        'invalid/non-finite values still use the safe zero fallback');
      const board = readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      assert(board.includes('matchScore: normalizeJobMatchScore(j.matchScore)'),
        'the IPC taxonomy projection must use the shared score normalization boundary');
      return { numericString: normalizeJobMatchScore('80') };
    },
  },
  {
    name: 'Job Board fingerprint invalidates cards when their visible fit audit changes',
    run() {
      const base = {
        title: 'Engineer', company: 'Acme', matchScore: 82,
        fitAssessment: {
          auditStatus: 'audited',
          confidence: { effective: 'high', groundedRequirementCount: 2, requirementCount: 2 },
          requirementRows: [{
            requirement: 'Build services', effectiveStatus: 'direct', scoreImpact: 'scoring', materialGap: false,
            grounding: { requirementGrounded: true, candidateClaimGrounded: true },
          }],
        },
      };
      const changedGap = {
        ...base,
        fitAssessment: {
          ...base.fitAssessment,
          requirementRows: [{
            ...base.fitAssessment.requirementRows[0],
            effectiveStatus: 'not_documented', materialGap: true,
            grounding: { requirementGrounded: true, candidateClaimGrounded: false },
          }],
        },
      };
      assert(moduleFingerprint([base]) !== moduleFingerprint([changedGap]),
        'a changed rendered fit-audit status/gap must mark the board stale for Re-combine');
      assert(moduleFingerprint([base]).startsWith('7:'), 'fit-audit-aware fingerprints use the current v7 format');

      const rejectedEvidenceCountOnly = {
        ...base,
        fitAssessment: {
          ...base.fitAssessment,
          requirementRows: [{
            ...base.fitAssessment.requirementRows[0],
            grounding: {
              ...base.fitAssessment.requirementRows[0].grounding,
              rejectedJobEvidence: ['first', 'second'],
            },
          }],
        },
      };
      const rejectedEvidenceOneItem = {
        ...rejectedEvidenceCountOnly,
        fitAssessment: {
          ...rejectedEvidenceCountOnly.fitAssessment,
          requirementRows: [{
            ...rejectedEvidenceCountOnly.fitAssessment.requirementRows[0],
            grounding: {
              ...rejectedEvidenceCountOnly.fitAssessment.requirementRows[0].grounding,
              rejectedJobEvidence: ['first'],
            },
          }],
        },
      };
      assert(moduleFingerprint([rejectedEvidenceCountOnly]) === moduleFingerprint([rejectedEvidenceOneItem]),
        'the number of rejected evidence excerpts is not card-visible and must not stale a board');
      const hiddenCoverageA = {
        ...base,
        fitAssessment: { ...base.fitAssessment, confidence: { effective: 'high', groundedRequirementCount: -1, requirementCount: 2 } },
      };
      const hiddenCoverageB = {
        ...base,
        fitAssessment: { ...base.fitAssessment, confidence: { effective: 'high', groundedRequirementCount: -99, requirementCount: 2 } },
      };
      assert(moduleFingerprint([hiddenCoverageA]) === moduleFingerprint([hiddenCoverageB]),
        'malformed coverage values hidden by the card must not stale a board');
      return { fingerprintChanged: true };
    },
  },
  {
    name: 'Job Board keeps hiring fit primary and uses Job Preferences only as a stable within-fit tie-break',
    run() {
      const fitFirst = { title: 'Higher fit', matchScore: 91, preferenceAssessment: { preferenceScore: -50 } };
      const preferenceFirst = { title: 'Preferred equal fit', matchScore: 80, preferenceAssessment: { preferenceScore: 20 } };
      const neutralEqualFit = { title: 'Neutral equal fit', matchScore: 80, preferenceAssessment: { preferenceScore: 0 } };
      const stableA = { title: 'Original first', matchScore: 70, preferenceAssessment: { preferenceScore: 5 } };
      const stableB = { title: 'Original second', matchScore: 70, preferenceAssessment: { preferenceScore: 5 } };
      const ordered = [neutralEqualFit, stableA, preferenceFirst, fitFirst, stableB]
        .sort(compareJobsByFitAndPreference);
      assert(ordered[0] === fitFirst && ordered[1] === preferenceFirst && ordered[2] === neutralEqualFit,
        'a higher hiring fit must always win; only equal-fit rows are ordered by the preference score');
      assert(ordered[3] === stableA && ordered[4] === stableB,
        'a complete fit/preference tie must preserve source order without an invented lexical tie-break');
      const changedPreference = {
        ...neutralEqualFit,
        preferenceAssessment: {
          preferenceScore: 12, status: 'accepted', summary: 'Matches Job Preferences',
          matches: [{ preferenceId: 'free-lunch', outcome: 'confirmed', source: 'web', sourceDate: '2026-08-31', verifiedAt: '2026-09-03T12:00:00.000Z' }],
        },
      };
      assert(moduleFingerprint([neutralEqualFit]) !== moduleFingerprint([changedPreference]),
        'a changed card-visible Job Preferences assessment must make Re-combine available');
      const refreshedEvidence = {
        ...changedPreference,
        preferenceAssessment: {
          ...changedPreference.preferenceAssessment,
          matches: [{ ...changedPreference.preferenceAssessment.matches[0], verifiedAt: '2026-09-04T12:00:00.000Z' }],
        },
      };
      assert(moduleFingerprint([changedPreference]) !== moduleFingerprint([refreshedEvidence]),
        'updated independently verified preference evidence must make Re-combine available');
      const tree = readFileSync(new URL('../../shared/src/nodes/jobsearch/buildJobTree.js', import.meta.url), 'utf8');
      assert(tree.includes('preferenceAssessment: job.preferenceAssessment')
        && tree.includes('.sort(compareJobsByFitAndPreference)'),
      'tree construction must preserve the preference assessment and use the shared comparator for cards');
      return { orderedTitles: ordered.map(job => job.title), preferenceFingerprintChanged: true };
    },
  },
  {
    name: 'Job Board asks to replace only a stale authoritative empty result and rechecks it on confirm',
    run() {
      const staleEmpty = {
        stale: true,
        allConnectedModulesDone: true,
        readyModuleCount: 0,
      };
      assert(emptyReplacementIneligibilityReason(staleEmpty) === null,
        'a stale board fed only by terminal zero-result searches may request confirmation');
      assert(emptyReplacementIneligibilityReason({ ...staleEmpty, stale: false }) === 'the board is no longer stale',
        'a non-stale board with the same terminal zero result must not open a replacement confirmation');
      assert(emptyReplacementIneligibilityReason({ ...staleEmpty, allConnectedModulesDone: false }) === 'one or more connected searches are no longer terminal',
        'a search that changes state while the prompt is open must block the destructive replacement');
      assert(emptyReplacementIneligibilityReason({ ...staleEmpty, readyModuleCount: 1 }) === 'one or more connected searches now have jobs',
        'fresh positive jobs arriving while the prompt is open must block the destructive replacement');

      // The full ReactFlow dialog is intentionally not unit-mounted here. Pin
      // that both UI transition points use the shared predicate: the initial
      // click must not open a doomed dialog and confirm must re-check current
      // inputs rather than trusting the state that opened it.
      const board = readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      const confirmStart = board.indexOf('const confirmEmptyReplacement');
      const confirmEnd = board.indexOf('const cleanupBoard', confirmStart);
      const confirm = board.slice(confirmStart, confirmEnd);
      const combineStart = board.indexOf('const handleCombine');
      const combineEnd = board.indexOf('\n  return (', combineStart);
      const combine = board.slice(combineStart, combineEnd);
      assert(combine.includes('if (canReplaceWithEmpty) {\n        requestEmptyReplacement();')
        && combine.includes("title: 'Board already current'"),
      'the non-stale terminal-zero path must show an informational result instead of opening a confirmation');
      assert(confirm.includes('const liveBoard = getNode(id);')
        && confirm.includes('liveBoardData.locked')
        && confirm.includes('const liveInputs = liveCombineInputs(id, getNodes(), getEdges());')
        && confirm.includes('const liveBlockReason = emptyReplacementIneligibilityReason({')
        && confirm.includes('readyModuleCount: liveInputs.ready.length')
        && confirm.includes('reason=${liveBlockReason}')
        && confirm.indexOf('if (liveBlockReason)') < confirm.indexOf('clearBoardChildren({ preserveNodeIds: applicationCardIds });'),
      'confirmation must re-read the live graph and refuse a newly locked, running, nonterminal, positive, or current Board before deleting its cascade');
      return { staleEmptyPrompts: true, currentEmptyDoesNotPrompt: true, changedInputsBlocked: true };
    },
  },
  {
    name: 'Job Board compensation seam stays ordered, node-scoped, bridged, and transient',
    run() {
      // A full ReactFlow + Electron IPC harness would test frameworks rather
      // than this small seam. Pin the exact source-level ordering and cleanup
      // contract, while the per-origin data transform above is exercised as
      // real executable code.
      const board = readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      const preload = readFileSync(new URL('../../shared/electron/preload.js', import.meta.url), 'utf8');
      const main = readAllJobsSources();
      const combineStart = board.indexOf('const handleCombine');
      const combineEnd = board.indexOf('\n  return (', combineStart);
      const combine = board.slice(combineStart, combineEnd);
      assert(board.includes('const salaryNeedsRefresh = jobBoardSalaryNeedsRefresh(data, salaryCareerKey);')
        && board.includes('&& (hubState !== \'done\' || data.combineSignature !== liveSignature || salaryNeedsRefresh);')
        && combine.includes('salaryMethodVersion: JOB_COMPENSATION_METHOD_VERSION,'),
      'a salary methodology change makes the Board rebuild its cards, and successful publication must save the new version');
      const combineBusyAt = combine.indexOf("if (combineRunRef.current) return { status: 'busy' };");
      const combineTokenAt = combine.indexOf("const combineToken = Symbol('job-board-combine');");
      const combineClaimAt = combine.indexOf('combineRunRef.current = combineToken;', combineTokenAt);
      assert(combineBusyAt >= 0 && combineTokenAt > combineBusyAt && combineClaimAt > combineTokenAt,
      'Combine must synchronously report a duplicate admission as busy before claiming its ref token, so two same-turn calls cannot both start before React commits combining=true');
      assert(combine.includes('if (combineRunRef.current === combineToken)')
        && combine.includes('combineRunRef.current = null;')
        && combine.indexOf('setCompensationProgress(null);', combine.indexOf('if (combineRunRef.current === combineToken)'))
          > combine.indexOf('if (combineRunRef.current === combineToken)'),
      'only the active Combine may release the synchronous run lock or clear its progress after settlement');
      const cleanupStart = board.indexOf('const cleanupBoard');
      const clearStart = board.indexOf('const handleClear');
      const clearEnd = board.indexOf('const handleCombine', clearStart);
      const cleanupBlock = board.slice(cleanupStart, clearStart);
      const clearBlock = board.slice(clearStart, clearEnd);
      // Match the call PREFIX, not the whole call: each cancel site now passes
      // its own cause label (`cancelNodeTask(id, 'board-cleared')`) so the bug
      // report can name why a run stopped. The ordering invariant is unchanged.
      const releasesBeforeCancellation = (section) => {
        const cancelAt = section.indexOf('cancelBoardTaskAndRetireManualAi(');
        return cancelAt >= 0
          && section.indexOf('combineRunRef.current = null;') >= 0
          && section.indexOf('compensationRequestIdRef.current = null;') >= 0
          && section.indexOf('combineRunRef.current = null;') < cancelAt
          && section.indexOf('compensationRequestIdRef.current = null;') < cancelAt;
      };
      assert(releasesBeforeCancellation(cleanupBlock) && releasesBeforeCancellation(clearBlock),
        'Clear and unmount cleanup must synchronously release the Combine lock and request id before starting acknowledged backend/manual-AI cancellation');
      const unmountIntentAt = cleanupBlock.indexOf("const cancellationIntentPromise = persistBoardCancellationIntent('board-unmounted');");
      const unmountIntentWaitAt = cleanupBlock.indexOf('void cancellationIntentPromise.then(async (intent) => {');
      assert(unmountIntentAt >= 0 && unmountIntentWaitAt > unmountIntentAt,
      'unmount saves its cancellation receipt before waiting on it');
      assert(clearBlock.includes('if (getNode(id)?.data?.locked) {')
        && clearBlock.indexOf('if (getNode(id)?.data?.locked) {')
          < clearBlock.indexOf('const cancellationIntentPromise = persistBoardCancellationIntent'),
      'a stale or programmatic Clear invocation must recheck the live Board lock before cancelling work or deleting the frozen snapshot');
      const acknowledgedCancelStart = board.indexOf('const cancelBoardTaskAndRetireManualAi = useCallback');
      const acknowledgedCancelEnd = board.indexOf('const cleanupBoard = useCallback', acknowledgedCancelStart);
      const acknowledgedCancel = board.slice(acknowledgedCancelStart, acknowledgedCancelEnd);
      const acknowledgementAt = acknowledgedCancel.indexOf(
        'const acknowledgement = await window.electronAPI.cancelNodeTaskAndWait(id, reason);',
      );
      const settledAt = acknowledgedCancel.indexOf('if (acknowledgement?.settled !== true)', acknowledgementAt);
      const discoveredAt = acknowledgedCancel.indexOf(
        'for (const runId of acknowledgement?.manualAiRunIds || [])',
        settledAt,
      );
      const durableIdsAt = acknowledgedCancel.indexOf(
        'await persistAcknowledgedBoardManualAiRunIds([...runIds], reason);',
        discoveredAt,
      );
      const retireAllAt = acknowledgedCancel.indexOf(
        'await Promise.all([...runIds].map(runId => (',
        durableIdsAt,
      );
      assert(acknowledgedCancel.includes('const acknowledgement = await window.electronAPI.cancelNodeTaskAndWait(id, reason);')
        && acknowledgedCancel.includes('if (acknowledgement?.settled !== true)')
        && acknowledgedCancel.includes('for (const runId of acknowledgement?.manualAiRunIds || [])')
        && acknowledgementAt >= 0 && settledAt > acknowledgementAt
        && discoveredAt > settledAt && durableIdsAt > discoveredAt && retireAllAt > durableIdsAt,
      'the shared Board cancellation helper must wait for exact task settlement, include run ids discovered by acknowledgement, commit every id to durable cleanup ownership, and only then retire every handoff before Clear/unmount can finish');
      const bucket = combine.indexOf('await window.electronAPI.bucketJobs');
      const taxonomy = combine.indexOf('validateJobBoardTaxonomy', bucket);
      const compensation = combine.indexOf('await window.electronAPI?.researchJobCompensation', taxonomy);
      const enrichedUnion = combine.indexOf('union = compensationResult.jobs', compensation);
      const build = combine.indexOf('buildJobTreeNodes', enrichedUnion);
      assert(bucket >= 0 && taxonomy > bucket && compensation > taxonomy && enrichedUnion > compensation && build > enrichedUnion,
        'Combine must validate bucketing before compensation, then build cards only from the enriched returned union');
      const snapshot = combine.indexOf("new CustomEvent('canvas-take-snapshot')", build);
      const clear = combine.indexOf('replaceBoardDisplayChildren({', build);
      const add = combine.indexOf('addElementsGlobally(id, addedNodes, addedEdges', clear);
      const publish = combine.indexOf("hubState: 'done'", add);
      const completion = combine.indexOf('[JobBoard] combine completed', publish);
      assert(snapshot > build && clear > snapshot && add > clear && publish > add && completion > publish,
        'a successful Re-combine must build first, snapshot once, replace the old cascade, then publish/log the completed board');
      assert(combine.includes('union = attachCompensationRemoteResidences(union, remoteResidencesByOrigin, searchCountryByOrigin)'),
        'Combine must attach each origin module’s residence map to the full union before the IPC call');
      assert(board.includes('const activeRequestId = compensationRequestIdRef.current;')
        && board.includes('if (!activeRequestId || payload?.nodeId !== id || payload?.requestId !== activeRequestId) return;'),
      'board compensation progress must require a truthy active request plus exact node/request ids, rejecting stale, unscoped, and idle null/null events');
      assert(preload.includes("researchJobCompensation: (args) => ipcRenderer.invoke('research-job-compensation', args)"),
        'the preload bridge must expose the board-stage compensation IPC');
      assert(combine.includes('requestId: compensationRequestId')
        && board.includes('const compensationRequestId = `board-compensation:${id}:${entropy}`;'),
      'each board Combine must create and send a unique compensation request id');

      const handlerStart = main.indexOf("handleSafe('research-job-compensation'");
      const handlerEnd = main.indexOf("handleSafe('bucket-jobs'", handlerStart);
      const handler = main.slice(handlerStart, handlerEnd);
      const finallyStart = handler.indexOf('} finally {');
      const cleanup = handler.indexOf('delete job?.compensationRemoteResidences', finallyStart);
      assert(handlerStart >= 0 && handlerEnd > handlerStart && finallyStart >= 0 && cleanup > finallyStart,
        'the main handler must strip renderer-injected residences in finally on success, failure, and cancellation');
      assert((/\{ jobs, nodeId, requestId = null, remoteResidences(?:, [^}]+)? \}/).test(handler)
        && handler.includes('event, nodeId, requestId, signal')
        && main.includes('requestId: requestId || null'),
      'the optional request id must travel through IPC and every compensation progress event without breaking non-board callers');
      const bucketHandlerStart = main.indexOf("handleSafe('bucket-jobs'");
      const bucketHandler = main.slice(bucketHandlerStart, main.indexOf("handleSafe('resolve-job-source'", bucketHandlerStart));
      assert(bucketHandler.includes('runBoardTaxonomy(jobs')
        && main.includes('dependencies.runBoardTaxonomy || runBoundedJobTaxonomy')
        && bucketHandler.includes('strategy: \'bounded-plan-chunks\'')
        && bucketHandler.includes('inspectJobBoardRoleByIndex(result?.roleByIndex')
        && bucketHandler.includes('normalizeJobBoardRoleByIndex(result?.roleByIndex'),
      'Job Board bucketing uses bounded plan/classify calls and validates exact all-job coverage before normalization');
      assert(bucketHandler.includes('taxonomyChunksCompleted: taxonomyProgress.completedBatches')
        && bucketHandler.includes('taxonomyChunkCount: taxonomyProgress.batchCount')
        && bucketHandler.includes('taxonomyVocabularySize: taxonomyProgress.vocabularySize')
        && bucketHandler.includes('taxonomyPlannedAssignments: taxonomyProgress.plannedAssignments')
        && bucketHandler.includes('taxonomyClassifiedAssignments: taxonomyProgress.classifiedAssignments')
        && !bucketHandler.includes('taxonomyChunksCompleted: result?.batchCount'),
      'successful bucketing telemetry retains bounded-run progress instead of reading orchestration fields stripped by taxonomy sanitization');
      return {
        ordering: ['bucket', 'taxonomy', 'compensation', 'build', 'snapshot', 'clear', 'add', 'publish'],
        exactNodeProgress: true,
        transactionalReplacement: true,
        transientCleanup: true,
      };
    },
  },
  {
    name: 'Job Board Combine leases the job lane and snapshots live inputs before commit',
    run() {
      // The queue's executable FIFO/cancellation coverage lives in
      // job-run-staging. Pin this component's integration and ordering without
      // mounting a ReactFlow/Electron tree.
      const board = readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      const combineStart = board.indexOf('const handleCombine');
      const combineEnd = board.indexOf('\n  return (', combineStart);
      const combine = board.slice(combineStart, combineEnd);
      const cleanupStart = board.indexOf('const cleanupBoard');
      const clearStart = board.indexOf('const handleClear');
      const clearEnd = board.indexOf('const completeManualAiRun', clearStart);
      const cleanup = board.slice(cleanupStart, clearStart);
      const clear = board.slice(clearStart, clearEnd);
      const leaseAt = combine.indexOf('await moduleRunQueue.acquireModuleRun');
      const snapshotAt = combine.indexOf('const inputsAtCombine = liveCombineInputs(id, getNodes(), getEdges());');
      const guardAt = combine.indexOf('const liveStateBeforeCommit = liveCombineInputs(id, getNodes(), getEdges());');
      const historyPreflightAt = combine.indexOf('await window.electronAPI?.prepareBoardJobsHistory?.({');
      const clearChildrenAt = combine.indexOf('replaceBoardDisplayChildren({', guardAt);
      const historyAt = combine.indexOf('appendJobsHistory', guardAt);
      const committedBoundaryAt = combine.indexOf(
        'committedCombineRef.current = { token: combineToken, manualAiRunId };',
        clearChildrenAt,
      );
      const manualCleanupAt = combine.indexOf(
        'await completeManualAiRun(manualAiRunId);',
        committedBoundaryAt,
      );
      assert(board.includes("import { useModuleRunQueue } from '../../../../shared/src/contexts/useModuleRunQueue';")
        && board.includes('const moduleRunQueue = useModuleRunQueue();')
        && leaseAt >= 0 && combine.includes("lane: 'job-search'")
        && snapshotAt > leaseAt && combine.includes('lease?.release()')
        && cleanup.includes("cancelQueuedRunsForNode(id, 'Job Board unmounted')")
        && clear.includes("cancelQueuedRunsForNode(id, 'Job Board cleared')"),
      'Combine holds one job-search lease and Clear/unmount remove an unstarted queued combine');
      assert(combine.includes('const completedAtCombine = inputsAtCombine.completed;')
        && combine.includes('const readyAtCombine = inputsAtCombine.ready;')
        && combine.indexOf("if (getNode(id)?.data?.locked) return { status: 'not-ready', error: 'Unlock this Job Board first.' };") > leaseAt
        && combine.indexOf("if (getNode(id)?.data?.locked) {", snapshotAt) > snapshotAt
        && combine.indexOf('await completeManualAiRun(manualAiRunId);', snapshotAt) < guardAt
        && combine.includes('boardInputSignature(\n          liveInputsBeforeCommit,\n          liveStateBeforeCommit.all,')
        && combine.includes('boundedCombinedSourceRuns(completedAtCombine)')
        && combine.includes('moduleCount: completedAtCombine.length')
        && historyPreflightAt > snapshotAt && guardAt > historyPreflightAt && clearChildrenAt > guardAt && historyAt > guardAt
        && combine.includes('combine superseded before commit'),
      'post-queue live inputs drive the union/provenance, live locks stop both queued and post-provider work, and a second signature check runs before card deletion or history writes');
      assert(combine.includes('const historyWrite = window.electronAPI?.appendJobsHistory?.({')
        && combine.includes('void Promise.resolve(historyWrite).then(')
        && !combine.includes('await window.electronAPI?.appendJobsHistory'),
      'history persistence must drain after the visible Board commit without leaving a cancellable run that can falsely report rollback success');
      const cancelStart = board.indexOf('const handleCancelRun = useCallback');
      const cancelEnd = board.indexOf('useEffect(() => jobSearchCoordinator.registerBoardModule', cancelStart);
      const cancel = board.slice(cancelStart, cancelEnd);
      const manualCancelledHandlerAt = board.indexOf('const onManualAiNodeCancelled = (event) =>');
      const manualPendingHandlerAt = board.indexOf('const onPending = (event) =>', manualCancelledHandlerAt);
      const manualCancelledHandler = board.slice(manualCancelledHandlerAt, manualPendingHandlerAt);
      const manualPendingHandler = board.slice(
        manualPendingHandlerAt,
        board.indexOf("document.addEventListener('non-api-ai-node-pending'", manualPendingHandlerAt),
      );
      const retirementStart = board.indexOf('const retireActiveCombineManualAiRun = useCallback');
      const retirementEnd = board.indexOf('const persistAcknowledgedBoardManualAiRunIds = useCallback', retirementStart);
      const retirement = board.slice(retirementStart, retirementEnd);
      assert(committedBoundaryAt > clearChildrenAt
        && manualCleanupAt > committedBoundaryAt
        && cancel.includes('const committedCombine = committedCombineRef.current;')
        && cancel.includes('combineRunRef.current === committedCombine.token')
        && cancel.includes('liveData.manualAiResume?.committedResult === true')
        && cancel.includes("const committedCleanupMustSettle = !!liveData.boardCancellation || reason === 'node-deleted';")
        && cancel.includes('if (committedResultAlreadyVisible && !committedCleanupMustSettle)')
        && cancel.includes('if (committedResultAlreadyVisible) {')
        && cancel.includes('committed-run cleanup completed without rollback')
        && cancel.includes("if (reason === 'node-deleted') {")
        && cancel.includes("return { status: 'cancelled', cancelled: true };")
        && cancel.includes("return { status: 'completed', cancelled: false };")
        && board.includes('setFinalizingCommittedCombine(true);')
        && board.includes('onStopBuilding={combining && !finalizingCommittedCombine && !data.locked ? () => { void handleCancelRun(); } : null}'),
      'after the replacement cascade is committed, Combine must cross a synchronous non-cancellable boundary before awaiting durable manual-AI cleanup, and an imperative late Cancel must report completion instead of a false rollback');
      const durableCommitAt = combine.indexOf('manualAiResume: manualAiRunId ? {', committedBoundaryAt);
      const retirementPendingAt = combine.indexOf('retirementPending: true,', durableCommitAt);
      const committedResultAt = combine.indexOf('committedResult: true,', durableCommitAt);
      assert(durableCommitAt > committedBoundaryAt
        && retirementPendingAt > durableCommitAt
        && committedResultAt > retirementPendingAt
        && manualCleanupAt > committedResultAt
        && board.indexOf('if (resume.retirementPending) {') >= 0,
      'the visible Board commit must atomically replace its replayable manual marker with a durable cleanup-only receipt, so reload before completion retires the run instead of re-running Combine');
      const cleanupCommitGuardAt = retirement.indexOf('let cleanupRemovalCommitted = false;');
      const cleanupCommitErrorAt = retirement.indexOf(
        "throw new Error('The Job Board manual-AI cleanup result was not committed to the canvas.');",
        cleanupCommitGuardAt,
      );
      const retiredTombstoneAt = retirement.indexOf(
        'rememberBoundedRunId(retiredCombineManualAiRunIdsRef.current, runId);',
        cleanupCommitErrorAt,
      );
      assert(cleanupCommitGuardAt >= 0
        && retirement.includes('cleanupRemovalCommitted = true;')
        && cleanupCommitErrorAt > cleanupCommitGuardAt
        && retiredTombstoneAt > cleanupCommitErrorAt
        && (combine.match(/completeManualAiRun\(manualAiRunId\)/g) || []).length >= 3,
      'backend completion must not become a mount-local retired tombstone until marker/receipt removal is observable; a delayed canvas update must throw into the durable retry-receipt path');
      assert(combine.includes('rememberBoundedRunId(committedCombineManualAiRunIdsRef.current, manualAiRunId);')
        && manualCancelledHandler.includes('if (!cancelledRunId) {')
        && manualCancelledHandler.includes('ignored manual-AI cancellation without a run')
        && manualCancelledHandler.indexOf('if (!cancelledRunId) {')
          < manualCancelledHandler.indexOf('handleCancelRun();')
        && manualCancelledHandler.includes('committedCombineManualAiRunIdsRef.current.has(cancelledRunId)')
        && manualCancelledHandler.includes('liveData.manualAiResume?.committedResult === true')
        && manualCancelledHandler.includes("retireActiveCombineManualAiRun(cancelledRunId, 'post-commit-cleanup')")
        && manualCancelledHandler.indexOf('committedCombineManualAiRunIdsRef.current.has(cancelledRunId)')
          < manualCancelledHandler.lastIndexOf('handleCancelRun();')
        && manualPendingHandler.includes('committedCombineManualAiRunIdsRef.current.has(detail.runId)')
        && manualPendingHandler.includes('liveData.manualAiResume?.committedResult === true')
        && manualPendingHandler.includes("retireActiveCombineManualAiRun(detail.runId, 'post-commit-cleanup')")
        && manualPendingHandler.indexOf('committedCombineManualAiRunIdsRef.current.has(detail.runId)')
          < manualPendingHandler.lastIndexOf('updateGlobal(id,'),
      'late pending/cancel events must carry an exact run id, and committed runs stay tombstoned after the active token clears so they may only retry retirement, never recreate recovery or cancel the displayed Board');
      const noInputsAt = combine.indexOf('if (readyAtCombine.length === 0)');
      const noInputsBlock = combine.slice(noInputsAt, combine.indexOf('const exactSourceRunsAtCombine', noInputsAt));
      assert(noInputsAt > snapshotAt && noInputsBlock.includes("return { status: 'superseded' };"),
      'a build whose live inputs disappeared while it waited stops without touching the cards');
      return {
        sharedLane: true,
        liveSnapshot: true,
        precommitGuard: true,
        committedCleanupNonCancellable: true,
        committedCleanupReloadSafe: true,
        cleanupRemovalCommitVerified: true,
        committedLateEventsRetiredOnly: true,
        obsoleteRecoveryRetired: true,
      };
    },
  },
  {
    name: 'Job Search rechecks platform verification at the live queue turn without blocking Board-owned saved scoring',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const pipelineStart = search.indexOf('const runPipeline = useCallback');
      const pipelineEnd = search.indexOf('const startProcessing = useCallback', pipelineStart);
      const pipeline = search.slice(pipelineStart, pipelineEnd);
      const interruptedStart = search.indexOf('const handleResumeRun = useCallback');
      const interruptedEnd = search.indexOf('resumeInterruptedRunRef.current = handleResumeRun;', interruptedStart);
      const interrupted = search.slice(interruptedStart, interruptedEnd);
      const savedStart = search.indexOf('const handleResumeSavedScrape = useCallback');
      const savedEnd = search.indexOf('resumeSavedScrapeRef.current = handleResumeSavedScrape;', savedStart);
      const saved = search.slice(savedStart, savedEnd);
      const rerunStart = search.indexOf('const handleRerun = useCallback');
      const rerunEnd = search.indexOf('// Quitting the app pauses this card', rerunStart);

      assert(pipelineStart >= 0 && pipelineEnd > pipelineStart
        && search.includes('const platformsVerifyingRef = useRef(platformsVerifying);')
        && search.includes('platformsVerifyingRef.current = platformsVerifying;')
        && pipeline.includes('if (platformsVerifyingRef.current)')
        && pipeline.includes('|| hasPendingManualAiRetirement(laneTurnData)'),
      'a fresh search that waited in the shared lane must recheck platform verification before clearing state or contacting providers');
      assert(interruptedStart >= 0 && interruptedEnd > interruptedStart
        && interrupted.includes('if (platformsVerifyingRef.current)')
        && interrupted.includes('|| hasPendingManualAiRetirement(liveData)'),
      'an interrupted provider run must also consult live verification at its queued turn rather than the render that created its Resume callback');
      assert(savedStart >= 0 && savedEnd > savedStart
        && saved.includes('|| (platformsVerifyingRef.current)'),
      'standalone saved-scrape recovery must recheck a queued connection gate, while an exact Board-owned scoring replay stays runnable because it uses no platform');
      assert(search.includes('transientReason = null,')
        && search.includes("...(typeof transientReason === 'string' && transientReason ? { transientReason } : {}),"),
      'the child must machine-tag a live verification refusal so the Board can distinguish it from a terminal setup failure');
      assert(rerunStart >= 0 && rerunEnd > rerunStart,
      'the re-search path exists before the quit registration');
      return { queuedFreshVerificationFence: true, interruptedResumeUsesLiveVerification: true, boardSavedReplayBypassesProviderGate: true, verificationRefusalTagged: true, lateGateTagsPreserved: true };
    },
  },
  {
    name: 'Job Search accepts native and document-node career drops while connections verify, compiling before provider work',
    run() {
      const search = readFileSync(new URL('../../apps/job-search/src/nodes/JobSearchNode.jsx', import.meta.url), 'utf8');
      const compileStart = search.indexOf('const compileCareerFiles = useCallback');
      const compileEnd = search.indexOf('const startProcessingWithProfile = useCallback', compileStart);
      const compile = search.slice(compileStart, compileEnd);
      const acceptStart = search.indexOf('const acceptCareerFiles = useCallback');
      const nativeDropStart = search.indexOf('const handleDrop = useCallback', acceptStart);
      const nativeDropEnd = search.indexOf('\n  useEffect(() => {', nativeDropStart);
      const nativeDrop = search.slice(nativeDropStart, nativeDropEnd);
      const documentDropStart = nativeDropEnd;
      const documentDropEnd = search.indexOf('const resetHandler = useCallback', documentDropStart);
      const documentDrop = search.slice(documentDropStart, documentDropEnd);
      const accept = search.slice(acceptStart, nativeDropStart);
      const hubRenderStart = search.indexOf('return (\n    <HubContainer');
      const hubRenderEnd = search.indexOf('{/* Processing state */}', hubRenderStart);
      const hubRender = search.slice(hubRenderStart, hubRenderEnd);
      const pipelineStart = search.indexOf('const runPipeline = useCallback');
      const pipelineEnd = search.indexOf('const startProcessing = useCallback', pipelineStart);
      const pipeline = search.slice(pipelineStart, pipelineEnd);

      assert(compileStart >= 0 && compileEnd > compileStart
        && compile.includes("window.electronAPI.parseCareerData({ filePaths, nodeId: id, manualAiRunId, forceRecompile: compileOptions.forceRecompile === true, importModule: 'job-search' })")
        && compile.includes('careerSnapshotId: typeof parseResult.careerSnapshotId')
        && compile.includes("hubState: 'empty'")
        && compile.includes("status: 'compiled'"),
      'career ingestion must compile and retain the v5 snapshot without entering a source-search state');
      const parseCall = compile.indexOf('const parseResult = await window.electronAPI.parseCareerData');
      const successCleanup = compile.indexOf("await completeManualAiRun(manualAiRunId, {\n          retirementReason: 'career-snapshot-compiled',");
      const deferredResult = compile.indexOf("status: 'compiled'");
      const failureCatch = compile.indexOf('} catch (error) {', deferredResult);
      const activeOwnershipClear = compile.indexOf('if (activeManualAiRunIdRef.current === manualAiRunId)');
      assert(compile.indexOf('activeManualAiRunIdRef.current = manualAiRunId;') < parseCall
        && successCleanup > parseCall
        && deferredResult > successCleanup
        && failureCatch > deferredResult
        && activeOwnershipClear > failureCatch
        && compile.slice(failureCatch, activeOwnershipClear).includes("return searchRunOutcome('failed'")
        && !compile.slice(failureCatch, activeOwnershipClear).includes('completeManualAiRun(manualAiRunId'),
      'a successful parser-only run must retire only its exact manual-AI marker before a non-error deferred result, while failed/cancelled work retains its recovery marker and finally releases only matching in-memory ownership');
      assert(accept.includes('if (platformsVerifyingRef.current)')
        && accept.includes('compileCareerFilesRef.current?.(valid, {\n      generation: careerImportCapability,'),
      'a verifying connection check must route an accepted career drop to compilation before any search admission');
      assert(nativeDropStart >= 0 && nativeDropEnd > nativeDropStart
        && !nativeDrop.includes("'platforms-verifying'")
        && !nativeDrop.includes('platformsVerifying')
        && nativeDrop.includes('acceptCareerFiles(payloads.map(file => file.path)'),
      'a native Finder/file-input drop must remain an import target while platform verification runs');
      assert(documentDropEnd > documentDropStart
        && !documentDrop.includes("'platforms-verifying'")
        && !documentDrop.includes('platformsVerifying')
        && documentDrop.includes("acceptCanvasDocumentCareerFiles(e.detail?.files || [], 'Document-node drop')")
        && search.includes('const acceptCanvasDocumentCareerFiles = useCallback')
        && search.includes('return acceptCareerFiles(\n      droppedFiles.map(file => file.filePath),'),
      'a document-node career-file drop must take the same verification-time import path as a native drop');
      assert(hubRender.includes('dropsBlocked={inputDropsBlocked || controlsLocked}')
        && !hubRender.includes('dropsBlocked={platformsVerifying ||')
        && hubRender.includes('Add résumé, portfolio, or project files while connections finish checking.'),
      'the empty hub must keep its career-file invitation and pointer drop target visible during connection checks');
      assert(pipeline.includes('if (platformsVerifyingRef.current)')
        && pipeline.includes("error: 'Its selected platform connections are still being checked.'")
        && pipeline.indexOf('if (platformsVerifyingRef.current)') < pipeline.indexOf('window.electronAPI.searchJobs({'),
      'the ordinary start pipeline must still recheck live source readiness before it can call searchJobs after a deferred compilation');
      return { nativeIngressOpen: true, documentNodeIngressOpen: true, v5SnapshotCompiled: true, searchStillFenced: true };
    },
  },
  {
    name: 'ZipRecruiter retries one verified blank shortfall page and retains an incomplete outcome when it stays blank',
    run() {
      const base = {
        sourceId: 'ziprecruiter',
        claimedTotal: 120,
        providerGathered: 48,
        pageNum: 3,
        maxPages: 20,
        hasNextUrl: true,
        pageIdentityValid: true,
      };
      const firstBlank = zipRecruiterProviderShortfallRecoveryOutcome({
        ...base,
        retryAttempted: false,
        extractedRows: 0,
      });
      const recovered = zipRecruiterProviderShortfallRecoveryOutcome({
        ...base,
        retryAttempted: true,
        documentReloaded: true,
        extractedRows: 24,
      });
      const staleDocument = zipRecruiterProviderShortfallRecoveryOutcome({
        ...base,
        retryAttempted: true,
        documentReloaded: false,
        extractedRows: 24,
      });
      const persistentlyBlank = zipRecruiterProviderShortfallRecoveryOutcome({
        ...base,
        retryAttempted: true,
        documentReloaded: true,
        extractedRows: 0,
      });
      const unverifiedPage = zipRecruiterProviderShortfallRecoveryOutcome({
        ...base,
        pageIdentityValid: false,
        retryAttempted: false,
        extractedRows: 0,
      });
      const blockedRetryStop = resolveManualSourceStopReason({
        sourceSkipped: true,
        hitProviderTotalShortfall: true,
      });
      const durableReceipt = providerTotalShortfallRecoveryReceipt({
        pageNum: 3,
        attempts: 1,
        status: 'rows-reloaded-no-new-identities',
        rawRows: 24,
        newProviderRows: 0,
        shortfall: 72,
        url: 'https://www.ziprecruiter.com/jobs-search/3?search=private+query&token=secret',
      });
      const persistentWarning = zipRecruiterProviderTotalShortfallWarning({
        claimedTotal: 120,
        providerGathered: 48,
        retryStatus: 'blank-after-reload',
      });
      const scraper = readFileSync(new URL('../../apps/job-search/electron/ipc/browser/manualScraper.js', import.meta.url), 'utf8');
      const jobsIpc = readJobsSources('jobs', 'searchHandlers');

      assert(firstBlank === 'retry'
        && recovered === 'recovered'
        && staleDocument === 'shortfall'
        && persistentlyBlank === 'shortfall'
        && unverifiedPage === 'shortfall'
        && blockedRetryStop === 'blocked',
      'only the first blank, verified ZipRecruiter page below its advertised total gets one direct reload; recovery requires a replaced document and rows, while a second blank or unverified page remains explicitly incomplete');
      assert(durableReceipt?.status === 'rows-reloaded-no-new-identities'
        && durableReceipt.rawRows === 24
        && durableReceipt.newProviderRows === 0
        && durableReceipt.shortfall === 72
        && !Object.hasOwn(durableReceipt, 'url')
        && !JSON.stringify(durableReceipt).includes('private+query'),
      'a reload that only re-serves known identities remains distinguishable from new rows, and the direct URL/query never enters the durable source receipt');
      assert(persistentWarning?.code === 'provider-total-shortfall'
        && persistentWarning.severity === 'warn'
        && persistentWarning.evidence.includes('48 of ~120')
        && persistentWarning.suggestion.includes('Rerun this source later')
        && !JSON.stringify(persistentWarning).includes('private+query'),
      'a persistent shortfall is a visible, non-gating rerun-later warning: partial rows continue, but coverage never silently reads as complete');
      assert(scraper.includes('const shortfallRetry = providerTotalShortfallRecoveryReceipt(providerTotalShortfallRecovery);')
        && scraper.includes('...(shortfallRetry ? { shortfallRetry } : {}),')
        && scraper.includes('const reloadReplacedDocument = await page.evaluate(marker => (')
        && scraper.includes('documentReloaded: true,')
        && scraper.includes("if (retryReady === 'hard-block' || retryReady === 'skip') {")
        && scraper.includes('sourceSkipped = true;')
        && jobsIpc.includes('sourceResults[sourceId].directContinuation = { ...result.directContinuation };')
        && jobsIpc.includes('bySource[sid].directContinuation = data.directContinuation;'),
      'the safe retry receipt travels through the existing jobs aggregation and terminal-source projection instead of being dropped as an unrecognized scraper field');
      return { oneRetryAllowed: true, rowsRecovered: true, staleDocumentRejected: true, blockedRetrySurfaced: true, persistentBlankRetained: true, persistentWarningVisible: true, pageIdentityRequired: true, duplicateReloadRetained: true, durableUrlRedacted: true };
    },
  },
];
