// 2026-11-24 report: a paused search stayed "active", and a signed-out
// ZipRecruiter walk ended green at page 3 of every query.
import { assert, fs, getManualScraperTelemetry, path, recordManualScraperTelemetry, resetManualScraperTelemetry } from '../test-dependencies.js';
import {
  isZipRecruiterSignInWallText, resolveManualSourceStopReason, zipRecruiterSignInWallWarning,
} from '../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import { waitForDialogText } from '../../apps/job-search/electron/ipc/browser/manualScraper/listWalk.js';
import { BROWSER_SCRAPE_ORDER, jobSourceRecoveryDisposition } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { isJobSourceWarningGating, jobSourceWarningAction } from '../../shared/src/utils/jobSourceWarningPolicy.js';
import { formatPipelineState } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';

const repoFile = relative => fs.readFileSync(path.join(process.cwd(), relative), 'utf8');

export default [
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
    name: 'bugreport 2026-12-05: the Indeed-in-parallel log only appears when Indeed is in the run',
    run: () => {
      const src = repoFile('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      const at = src.indexOf('logger.info(hasIndeed');
      assert(at > 0, 'log is guarded by hasIndeed');
      const stmt = src.slice(at, src.indexOf(');', at) + 2);
      const parallel = stmt.indexOf('Indeed in parallel with');
      const absent = stmt.indexOf("(Indeed not in this run)");
      assert(stmt.indexOf('?') > 0 && parallel > stmt.indexOf('?') && absent > stmt.indexOf(':', parallel), 'parallel text is the true branch, absent text the false branch');
      assert(stmt.includes("${trioOrder.join(' → ') || 'none'} (Indeed not in this run)"), 'absent line lists the other sources');
      assert(src.split('Indeed in parallel with').length === 2, 'no unguarded parallel line remains');
    },
  },
];
