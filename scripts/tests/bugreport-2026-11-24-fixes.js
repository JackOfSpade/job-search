// 2026-11-24 report: a paused search stayed "active", and a signed-out
// ZipRecruiter walk ended green at page 3 of every query.
import { assert, fs, getManualScraperTelemetry, path, recordManualScraperTelemetry, resetManualScraperTelemetry } from '../test-dependencies.js';
import {
  isZipRecruiterSignInWallText, resolveManualSourceStopReason, zipRecruiterSignInWallWarning,
  noNextPageQueryEndReason, zipRecruiterHiddenTailUnverified, shouldTryZipRecruiterDirectContinuation,
  describeDescriptionPass,
} from '../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import { waitForDialogText } from '../../apps/job-search/electron/ipc/browser/manualScraper/listWalk.js';
import { BROWSER_SCRAPE_ORDER, jobSourceRecoveryDisposition } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { isJobSourceWarningGating, jobSourceWarningAction } from '../../shared/src/utils/jobSourceWarningPolicy.js';
import { formatPipelineState } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';

import { sourceCardIsLingering } from '../../shared/electron/ipc/bugReport.js';

const repoFile = relative => fs.readFileSync(path.join(process.cwd(), relative), 'utf8');

export default [
  {
    name: 'bugreport 2026-11-24 (lingering card): a card of a Coordinator whose run is active is not lingering',
    run: () => {
      const now = 1_000_000;
      const clean = doneAt => ({ status: 'done', doneAt });
      const card = progress => ({ data: { persistedProgress: progress } });
      const old = clean(now - 60_000);
      const siblings = [card(old), card(old)];
      const coordinator = hubState => ({ type: 'jobcoordinator', data: { hubState } });
      assert(sourceCardIsLingering({ progress: old, siblingCards: siblings, ownerNode: coordinator('searching'), now }) === false, 'active coordinator');
      assert(sourceCardIsLingering({ progress: old, siblingCards: siblings, ownerNode: coordinator('done'), now }) === true, 'finished coordinator');
      assert(sourceCardIsLingering({ progress: old, siblingCards: siblings, ownerNode: { type: 'jobhub', data: { hubState: 'searching' } }, now }) === true, 'jobhub owner');
      assert(sourceCardIsLingering({ progress: old, siblingCards: [card(old), card({ status: 'searching' })], ownerNode: coordinator('done'), now }) === false, 'sibling searching');
      const recent = clean(now - 5_000);
      assert(sourceCardIsLingering({ progress: recent, siblingCards: [card(recent)], ownerNode: coordinator('done'), now }) === false, 'within grace');
    },
  },
  {
    name: 'bugreport 2026-11-24 (a): ZipRecruiter\'s signed-out dialog is a sign-in wall, not the end of the results',
    run: () => {
      // The dialog text ZipRecruiter served on pages 4 and 5 (2026-11-24).
      assert(isZipRecruiterSignInWallText('Sign up or log in to view 200+ open positions\nDiscover your dream job'));
      assert(!isZipRecruiterSignInWallText('Get job alerts by email. Sign up now'), 'an ordinary alert pop-up is not the wall');
      assert(!isZipRecruiterSignInWallText('') && !isZipRecruiterSignInWallText(null));
      const reason = resolveManualSourceStopReason({ hitSignInWall: true, dataStopReason: 'end-of-results', hitEmptyPage: true });
      assert(reason === 'sign-in-wall', `a walled walk never reads as finished (${reason})`);
      assert(resolveManualSourceStopReason({ dataStopReason: 'end-of-results' }) === 'end-of-results');
      const warning = zipRecruiterSignInWallWarning({ pageNum: 4, queries: 9 });
      assert(isJobSourceWarningGating(warning), 'the source stays unfinished');
      assert(jobSourceWarningAction(warning) === 'login-platform' && warning.platformId === 'ziprecruiter', 'the card offers the app login');
      assert(jobSourceRecoveryDisposition('ziprecruiter', [warning]) === 'manual', 'a restart waits for the person');
      assert(/page 4/.test(warning.evidence) && /9 queries were/.test(warning.evidence));
      return { reason };
    },
  },
  {
    name: 'bugreport 2026-11-24 (a) wiring: the wall is checked before the end-of-results reading, never checkpointed as finished, and marks the login lost',
    run: () => {
      const src = repoFile('apps/job-search/electron/ipc/browser/manualScraper.js');
      const wall = src.indexOf('await waitForDialogText(page, isZipRecruiterSignInWallText, { signal })');
      const end = src.indexOf("dataStopReason = 'end-of-results'");
      assert(wall > 0 && wall < end, 'wall first');
      const branch = src.slice(wall, src.indexOf('if (siteChangedError) {', wall));
      assert(!branch.includes('onPageJobs'), 'a walled query stays unfinished, so a retry continues at the walled page');
      assert(!branch.includes('sourceSkipped'), 'the other queries still collect the pages they can');
      assert(/signInWallQueries > 0 && sourceSiteChangedWarning\?\.severity !== 'block'/.test(src), 'a real block keeps its own warning; a detail-miss note does not hide the wall');
      const handlers = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert(/code === 'login-required'\)\?\.warning;\s*if \(signInWall\) await invalidatePlatformSessionStatus\(sid/.test(handlers));
    },
  },
  {
    name: 'bugreport 2026-11-24 (a): a dialog drawn after the page was read is still seen, and a page without one ends the wait',
    run: async () => {
      let reads = 0;
      const late = { evaluate: async () => (++reads >= 3 ? 'Sign up or log in to view 200+ open positions' : '') };
      assert(await waitForDialogText(late, isZipRecruiterSignInWallText, { timeoutMs: 500, pollMs: 5 }) && reads === 3);
      assert(!await waitForDialogText({ evaluate: async () => '' }, isZipRecruiterSignInWallText, { timeoutMs: 20, pollMs: 5 }));
      assert(!await waitForDialogText({ evaluate: async () => { throw new Error('detached'); } }, isZipRecruiterSignInWallText, { timeoutMs: 10, pollMs: 5 }));
    },
  },
  {
    name: 'bugreport 2026-11-24 (b): a paused search leaves the live stage on every exit, and only its own',
    run: () => {
      assert(formatPipelineState({ active: false, phase: 'paused-by-user' }) === '⏸️ paused by you');
      assert(formatPipelineState({ active: false, phase: 'paused-by-user', stoppedInPhase: 'searching' }) === '⏸️ paused by you (stopped during searching)');
      const src = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      const cleanup = src.slice(src.indexOf('const left = jobsTelemetry.pipeline;'), src.indexOf('exactExecution?.release?.();\n      recoveryLease.release();'));
      assert(/left\.startedAt === ownPipelineStartedAt/.test(cleanup), 'a newer search\'s stage is never retired');
      assert(/active: false/.test(cleanup) && /'paused-by-user'/.test(cleanup));
      assert(src.lastIndexOf('} finally {', src.indexOf('const left = jobsTelemetry.pipeline;')) > src.indexOf('isJobOperationSupersededError(error)) return searchSupersededResult();\n      throw error;'), 'it sits in the finally of the whole search');
    },
  },
  {
    name: 'bugreport 2026-11-24 (c): why each query ended is retained past the recent-phase ring',
    run: () => {
      resetManualScraperTelemetry();
      try {
        recordManualScraperTelemetry({ phase: 'query-finished', sourceId: 'ziprecruiter', queryIndex: 1, queryTotal: 10, pageNum: 4, reason: 'sign-in-wall' }, { updateActive: false });
        for (let i = 0; i < 60; i++) recordManualScraperTelemetry({ phase: 'page-extract', sourceId: 'glassdoor', pageNum: i });
        const row = getManualScraperTelemetry().origins.find(e => e.phase === 'query-finished');
        assert(row?.reason === 'sign-in-wall' && row.pageNum === 4, 'retained');
      } finally { resetManualScraperTelemetry(); }
    },
  },
  {
    // 2026-12-09 report: every ZipRecruiter query stopped at page 10 with
    // "ended=other", because the no-Next-link stop never named itself.
    name: 'bugreport 2026-12-09: a query that ends at a missing Next link says why, in a form the report prints',
    run: () => {
      const printable = /^[a-z][a-z-]{0,39}$/u; // jobsSnapshot.js query-finished `ended=` filter
      assert(noNextPageQueryEndReason({}) === 'no-next-page');
      assert(noNextPageQueryEndReason({ unhandled: true, hiddenTailUnverified: true }) === 'pagination-unhandled');
      assert(noNextPageQueryEndReason({ directProbeFailed: true }) === 'direct-page-stopped');
      assert(noNextPageQueryEndReason({ hiddenTailUnverified: true }) === 'pager-hidden-tail-unverified');
      for (const reason of [
        noNextPageQueryEndReason({}), noNextPageQueryEndReason({ unhandled: true }),
        noNextPageQueryEndReason({ directProbeFailed: true }), noNextPageQueryEndReason({ hiddenTailUnverified: true }),
        'page-cap', 'source-cap', 'empty-page', 'provider-total-shortfall', 'page-turn-stalled', 'provider-result-window',
        'list-request-refused', 'load-more-exhausted',
      ]) assert(printable.test(reason), `"${reason}" must render as ended=<reason>`);
      resetManualScraperTelemetry();
      try {
        recordManualScraperTelemetry({ phase: 'query-finished', sourceId: 'ziprecruiter', queryIndex: 1, queryTotal: 8, pageNum: 10, reason: noNextPageQueryEndReason({}) }, { updateActive: false });
        const row = getManualScraperTelemetry().origins.find(e => e.phase === 'query-finished');
        assert(row?.reason === 'no-next-page' && row.pageNum === 10, 'the no-Next-link reason is retained');
      } finally { resetManualScraperTelemetry(); }
      const src = repoFile('apps/job-search/electron/ipc/browser/manualScraper.js');
      assert(src.includes('queryEndReason = noNextPageQueryEndReason({'), 'the no-Next branch sets the query end reason');
      assert(!src.includes('queryEndReason = `'), 'no query end reason is built from a number the report would hide');
      assert(src.includes("queryEndReason = 'load-more-exhausted';"), 'an exhausted show-more list names itself');
    },
  },
  {
    // Same report: q1 and q2 of an 8-query run stopped at page 10 with no Next
    // link. The hidden-tail probe was keyed to a source-wide total read only on
    // single-query runs, so it never ran and the query was saved as complete.
    name: 'bugreport 2026-12-09: ZipRecruiter probes the hidden tail per query on multi-query runs, and never saves an unchecked tail as complete',
    run: () => {
      // Page 10 of query 2/8: the board advertised 300, the query's pages showed 200.
      assert(shouldTryZipRecruiterDirectContinuation({
        sourceId: 'ziprecruiter', claimedTotal: 300, collected: 200,
        pageNum: 10, maxPages: 1000, hasNextUrl: true,
      }), 'a per-query total above the rows this query has shown probes /jobs-search/11');
      assert(!shouldTryZipRecruiterDirectContinuation({
        sourceId: 'ziprecruiter', claimedTotal: null, collected: 200,
        pageNum: 10, maxPages: 1000, hasNextUrl: true,
      }), 'no advertised total, no probe');
      // The probe could not run (no direct-page URL): the query is unfinished.
      assert(zipRecruiterHiddenTailUnverified({ sourceId: 'ziprecruiter', claimedTotal: 300, collected: 200, pageNum: 10, maxPages: 1000 }));
      assert(!zipRecruiterHiddenTailUnverified({ sourceId: 'ziprecruiter', claimedTotal: 200, collected: 200, pageNum: 10, maxPages: 1000 }),
        'every advertised row seen is a verified natural end');
      assert(!zipRecruiterHiddenTailUnverified({ sourceId: 'ziprecruiter', claimedTotal: null, collected: 200, pageNum: 10, maxPages: 1000 }),
        'with no advertised total nothing suggests a hidden tail');
      assert(!zipRecruiterHiddenTailUnverified({ sourceId: 'ziprecruiter', claimedTotal: 300, collected: 200, pageNum: 10, maxPages: 10 }),
        'the user\'s own page limit is not an unchecked tail');
      assert(!zipRecruiterHiddenTailUnverified({ sourceId: 'glassdoor', claimedTotal: 300, collected: 200, pageNum: 10, maxPages: 1000 }));
      // Wiring: the probe and the checkpoint read the per-query numbers, and the
      // total is read on every query's first page, not only single-query runs.
      const src = repoFile('apps/job-search/electron/ipc/browser/manualScraper.js');
      assert(src.includes('claimedTotal: queryClaimedTotal,\n            collected: queryProviderSeen.size,'), 'the probe uses this query\'s total and rows');
      assert(src.includes('if (pageNum === 1 && !queryClaimedTotalRead) {'), 'each query reads its own advertised total');
      assert(src.includes('!hitPageTurnStalled && !hiddenTailUnverified && onPageJobs'), 'an unchecked tail is not checkpointed as complete');
    },
  },
  {
    // Same report: Stop landed while q3 page 6 was being enriched and the log
    // read "descriptions: 0/16 expanded (jsonLd…+sel: …)", the drift signature.
    name: 'bugreport 2026-12-09: a description pass cut short by Stop says cancelled, not 0/N expanded',
    run: () => {
      const cancelled = describeDescriptionPass({
        srcName: 'ZipRecruiter', queryNumber: 3, expandedCount: 0, total: 16, aborted: true,
        strategy: 'jsonLd(JobPosting)+nd(description)+sel', selector: '.x',
      });
      assert(cancelled === '[BrowserScraper] ZipRecruiter q3 descriptions: detail pass cancelled after 0/16 (run stopped)', cancelled);
      assert(!/expanded \(/u.test(cancelled), 'no selector strategy on a cancelled pass');
      const normal = describeDescriptionPass({
        srcName: 'ZipRecruiter', queryNumber: 3, expandedCount: 16, total: 16, aborted: false,
        strategy: 'jsonLd(JobPosting)+sel', selector: undefined,
      });
      assert(normal === '[BrowserScraper] ZipRecruiter q3 descriptions: 16/16 expanded (jsonLd(JobPosting)+sel: none)', normal);
      const src = repoFile('apps/job-search/electron/ipc/browser/manualScraper.js');
      assert(src.includes('aborted: Boolean(signal?.aborted),'), 'the summary line is told when the run was stopped');
    },
  },
  {
    name: 'bugreport 2026-11-24 (d): Google runs before the slow Glassdoor walk',
    run: () => {
      assert(BROWSER_SCRAPE_ORDER.join() === 'indeed,ziprecruiter,google,glassdoor', BROWSER_SCRAPE_ORDER.join());
    },
  },
  {
    name: 'bugreport 2026-12-05: Stop logs the run id and cause once acknowledged, and logs the unacknowledged pause too',
    run: () => {
      const src = repoFile('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js');
      const start = src.indexOf('const stop = useCallback(');
      const end = src.indexOf('useCallback(', start + 40);
      assert(start > 0 && end > start, 'stop callback located');
      const body = src.slice(start, end);
      const revoke = body.indexOf('operation.revoke();');
      // 2026-12-09: the run id is the one main acknowledged pausing, then the card's, then 'not-yet-assigned'.
      const stopped = body.indexOf("EventLogger.log(`[JobCoordinator][${id}] Stopped run=${acknowledgement?.runId || jobRunIdRef.current || 'not-yet-assigned'} cause=${cause}`)");
      assert(revoke > 0 && stopped > revoke, 'Stopped line comes after the pause is acknowledged');
      const catchAt = body.indexOf('} catch (error) {');
      const failed = body.indexOf("EventLogger.error(`[JobCoordinator][${id}] Stop not acknowledged run=${acknowledgement?.runId || jobRunIdRef.current || 'not-yet-assigned'} cause=${cause}:`, error)");
      assert(catchAt > 0 && failed > catchAt && failed < revoke, 'unacknowledged pause logs inside the catch, before revoke');
    },
  },
  {
    name: 'bugreport 2026-12-05: Resume logs right after the offer check and Run logs once a fresh run is admitted',
    run: () => {
      const src = repoFile('apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js');
      const rStart = src.indexOf('const resumeRun = useCallback(');
      const rEnd = src.indexOf('useCallback(', rStart + 40);
      const resume = src.slice(rStart, rEnd);
      const guardAt = resume.indexOf("if (!isOwnIncompleteOffer(offered, id)) return outcome('not-found');");
      const logAt = resume.indexOf("EventLogger.log(`[JobCoordinator][${id}] Resume requested run=${offered.runId} finishWithSavedListings=${finishWithSavedListings === true}`)");
      assert(guardAt > 0 && logAt > guardAt, 'Resume requested is logged after isOwnIncompleteOffer passes');
      assert(logAt < resume.indexOf('epoch.start()'), 'and before the resume does any work');
      const uStart = src.indexOf('const run = useCallback(');
      const uEnd = src.indexOf('useCallback(', uStart + 40);
      const runBody = src.slice(uStart, uEnd);
      const runLog = runBody.indexOf('EventLogger.log(`[JobCoordinator][${id}] Run requested`)');
      assert(runLog > runBody.indexOf("outcome('busy'"), 'Run requested comes after the busy guard');
      assert(runLog > runBody.indexOf('if (!early.ok)') && runLog < runBody.indexOf('epoch.start()'), 'Run requested is logged at admission, before the epoch starts');
      assert(src.split('Run requested`').length === 2 && src.split('] Resume requested run=').length === 2, 'each line is written exactly once');
    },
  },
  {
    name: 'bugreport 2026-12-05: crash-resume is labelled as a resume of a saved run, key unchanged',
    run: () => {
      const src = repoFile('shared/electron/ipc/bugReport/jobsSnapshot.js');
      assert(src.includes("'crash-resume': 'Resume of a saved run (after Stop, quit or crash)',"), 'new label under the unchanged key');
      assert(!src.includes('Crash-recovery Resume'), 'old label gone');
    },
  },
  {
    name: 'bugreport 2026-12-05: a non-done Coordinator preview separates gathered-so-far from the last finished run',
    run: () => {
      const src = repoFile('shared/electron/ipc/bugReport.js');
      const branch = src.indexOf("if (n.type === 'jobcoordinator' && d.hubState !== 'done'");
      const legacy = src.indexOf('`scraped: ${gatheredCount} → kept: ${d.scrapedCount}`');
      assert(branch > 0 && legacy > branch, 'the jobcoordinator branch precedes the unchanged legacy pairing');
      const between = src.slice(branch, legacy);
      assert(between.includes('`gathered so far: ${d.gatheredCount}`'), 'gathered so far line');
      assert(between.includes('`last finished run kept: ${d.scrapedCount}`'), 'last finished run kept line');
      assert(between.includes('} else if (typeof d.scrapedCount === \'number\') {'), 'every other case falls through to the original branch');
      assert(src.includes('`kept: ${d.scrapedCount}`'), 'the plain kept line is unchanged');
    },
  },
  {
    // 2026-12-10: every browser source now runs beside the others (one scrape
    // per site), so the start-of-phase log lists the sources the run actually
    // has and never claims an Indeed lane for a run without Indeed.
    name: 'bugreport 2026-12-05: the browser-phase start log names only the sources in the run',
    run: () => {
      const src = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      const at = src.indexOf('logger.info(sequentialBrowserSources');
      assert(at > 0, 'the start log is chosen by the sequential setting');
      const stmt = src.slice(at, src.indexOf(');', at) + 2);
      assert(stmt.split("${browserOrder.join(").length === 3, 'both lines list the run\'s own browser sources');
      assert(!src.includes('Indeed in parallel with'), 'no line claims Indeed runs beside sources it may not have');
      const branchList = src.indexOf("const sourceBranches = browserOrder.map(");
      assert(branchList > 0 && src.slice(branchList, src.indexOf(';', branchList)).includes('hasIndeed ? runIndeedBranch : null'), 'Indeed gets a branch only when it is in the run');
    },
  },
];
