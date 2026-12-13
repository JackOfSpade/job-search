// Phase 0 safety net for coordinator-only scraping: what a bug report says about a Coordinator, the discrete
// request parameters a search records, and the role-screen verdict cap.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateMarkdown } from '../../shared/electron/ipc/bugReport.js';
import { configureJobListingStreamStorage, jobListingStreamKey, jobListingStreamTailPosition } from '../../shared/electron/ipc/jobListingStream.js';
import { buildJobCoordinatorReport, collectJobCoordinatorStreamEvidence } from '../../shared/electron/ipc/bugReport/jobCoordinatorSnapshot.js';
import { requestContextLines } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';
import { appendJobListingStreamRecords } from '../../shared/electron/ipc/jobListingStream.js';
import { redactNodeForIssueReport } from '../../shared/src/utils/issueReportRedaction.js';
import { claudeUsageMarkdown, claudeUsageReportSnapshot, noteClaudeUsageForReport, resetClaudeUsageForReport } from '../../shared/electron/ipc/claudeTaskWorkerDiagnostics.js';
import { applyBugReportCode, CODE_DEFINITIONS } from '../../shared/src/utils/bugReportCodes.js';
import { DICE_REQUEST_PARAMETERS, LINKEDIN_SORT_BY, describeSearchRequestContext, diceIncludesRemote } from '../../apps/job-search/electron/ipc/jobs/searchRequestParameters.js';

const read = relative => fs.readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
const T0 = Date.UTC(2026, 10, 25, 12, 0, 0);
const HOUR = 3600000;

const SECRET_PREFERENCES = 'zebra-wrangler preferences that must never print';
const canvas = () => ({
  nodes: [
    { id: 'coord-1', type: 'jobcoordinator', data: {
      hubState: 'done', locked: false,
      lastRunSavings: { complete: true, runId: 'run-abc', platforms: { glassdoor: { resultsPagesActual: 4, resultsPagesSolo: 9, detailActual: 30, detailSolo: 60 } }, overlap: { passedListings: 40, multiMember: 12, share: 0.3 } },
    } },
    { id: 'm-a', type: 'jobhub', data: {
      hubState: 'done', jobPreferences: SECRET_PREFERENCES, searchLocation: 'United States', enabledSourceIds: ['linkedin', 'remoteok'],
      sourceCoverage: { remoteok: { coverageStartedAt: T0 - 3 * HOUR, completedAt: T0 - 2 * HOUR, runId: 'r1' } },
    } },
    { id: 'm-b', type: 'jobhub', data: { hubState: 'empty', searchLocation: 'United States', enabledSourceIds: ['linkedin'] } },
    { id: 'lonely', type: 'jobhub', data: { hubState: 'empty' } },
  ],
  edges: [{ id: 'e1', source: 'coord-1', target: 'm-a' }, { id: 'e2', source: 'm-b', target: 'coord-1' }],
});

export default [
  {
    name: 'coordinator report: members, per-member cooldown plan, drop and verdict counts, savings and stream status, with no preferences text',
    async run() {
      const { nodes, edges } = canvas();
      const evidence = { 'coord-1': {
        status: { code: 'run-finished', at: T0, runId: 'run-abc' }, runId: 'run-abc', runsInStream: 2, records: 12, listings: 9, truncated: false,
        members: { 'm-a': { rows: 9, drops: { cap: 2, window: 1 }, roleScreen: { match: 5, mismatch: 3 } } },
      } };
      const text = buildJobCoordinatorReport(nodes, edges, evidence, { now: T0 });
      assert.match(text, /## Job Search Coordinators \(COORDINATOR\)/);
      assert.match(text, /members 2/);
      assert.ok(!text.includes('lonely'), 'a Job Search without a Coordinator is not listed');
      assert.match(text, /settings drops: cap 2, window 1 · role screen: match 5, mismatch 3/);
      assert.match(text, /fresh \(skipped this run\) remoteok until /);
      assert.match(text, /Latest run: no member outcome rows/, 'a member with no outcome rows says so');
      assert.match(text, /Last-run savings: complete yes/);
      assert.match(text, /`glassdoor`: .*detailSolo 60/);
      assert.match(text, /newest status `run-finished`/);
      assert.match(text, /Coordinator `#[0-9a-f]{10}`/, 'a module id prints as one #-prefixed digest');
      assert.ok(!text.includes('`##') && !text.includes('#not recorded'), 'no doubled digest prefix');
      assert.ok(!text.includes(SECRET_PREFERENCES) && !text.includes('run-abc') && !text.includes('coord-1') && !text.includes('m-a'), 'preferences and raw ids stay out');
    },
  },
  {
    name: 'coordinator report: the archive snapshot names each platform it could not load and why',
    async run() {
      const { nodes, edges } = canvas();
      nodes[0].data.lastRunSavings = { ...nodes[0].data.lastRunSavings, archive: {
        available: true, snapshotRows: 226, snapshotMs: 10001, written: {},
        snapshotPlatformsFailed: ['glassdoor', 'dice'], snapshotPlatformFailureReasons: { glassdoor: 'timeout' },
      } };
      const text = buildJobCoordinatorReport(nodes, edges, {}, { now: T0 });
      assert.match(text, /snapshot not loaded for `glassdoor` \(timeout\), `dice` \(unrecorded\)/);
      nodes[0].data.lastRunSavings.archive.snapshotPlatformsFailed = [];
      assert.ok(!buildJobCoordinatorReport(nodes, edges, {}, { now: T0 }).includes('snapshot not loaded'), 'nothing printed when every platform loaded');
    },
  },
  {
    name: 'coordinator report: no Coordinator, omitted nodes and missing stream evidence are each stated plainly',
    async run() {
      assert.match(buildJobCoordinatorReport([{ id: 'x', type: 'jobhub', data: {} }], []), /No Job Search Coordinator on this canvas/);
      assert.match(buildJobCoordinatorReport(undefined, []), /Canvas nodes were not included/);
      const { nodes, edges } = canvas();
      assert.match(buildJobCoordinatorReport(nodes, edges, null), /Stream: evidence not collected/);
      assert.match(buildJobCoordinatorReport(nodes, edges, { 'coord-1': { error: 'EIO' } }), /Stream: could not be read/);
    },
  },
  {
    name: 'coordinator report: stream evidence counts only the latest run, per member, from the real stream',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-report-'));
      try {
        const { nodes, edges } = canvas();
        const listing = (n, runId, members) => ({ type: 'listing', key: `linkedin|${n}`, runId, sourceId: 'linkedin', query: 'q', queryIndex: 0, page: 1, members, job: { title: `T${n}`, url: `https://x.test/${n}`, source: 'linkedin' } });
        await appendJobListingStreamRecords(dir, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'old' },
          listing(1, 'old', { 'm-a': { drop: 'cap' } }),
          { type: 'status', code: 'run-started', runId: 'new' },
          listing(2, 'new', { 'm-a': { drop: 'window', roleScreen: { outcome: 'match' } } }),
          listing(3, 'new', { 'm-a': { roleScreen: { outcome: 'mismatch', reason: 'free text never printed' } } }),
          { type: 'member-outcomes', key: 'linkedin|3', runId: 'new', sourceId: 'linkedin', members: { 'm-b': { drop: 'country' } } },
          { type: 'status', code: 'run-finished', runId: 'new' },
        ], { now: T0 });
        const evidence = await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir });
        const run = evidence['coord-1'];
        assert.equal(run.runId, 'new');
        assert.equal(run.runsInStream, 2);
        assert.equal(run.listings, 2);
        assert.deepEqual(run.members['m-a'].drops, { window: 1 });
        assert.deepEqual(run.members['m-a'].roleScreen, { match: 1, mismatch: 1 });
        assert.deepEqual(run.members['m-b'].drops, { country: 1 });
        assert.equal(run.status.code, 'run-finished');
        const text = buildJobCoordinatorReport(nodes, edges, evidence, { now: T0 });
        assert.ok(!text.includes('free text never printed'));
        assert.deepEqual(await collectJobCoordinatorStreamEvidence(nodes, edges, { root: null }), {}, 'no root, no evidence, no failure');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'coordinator report: one row seen as listing, update and member-outcomes counts once, by its final outcome; reads stay bounded',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-report-'));
      try {
        const { nodes, edges } = canvas();
        const base = n => ({ key: `linkedin|${n}`, runId: 'r1', sourceId: 'linkedin' });
        await appendJobListingStreamRecords(dir, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'r1' },
          { type: 'listing', ...base(1), query: 'q', queryIndex: 0, page: 1, members: { 'm-a': { drop: 'cap' } }, job: { title: 'T1', url: 'https://x.test/1', source: 'linkedin' } },
          { type: 'update', ...base(1), members: { 'm-a': { drop: 'cap' } }, job: { title: 'T1', url: 'https://x.test/1', source: 'linkedin' } },
          { type: 'member-outcomes', ...base(1), members: { 'm-a': { roleScreen: { outcome: 'match' } } } },
          { type: 'status', code: 'run-finished', runId: 'r1' },
        ], { now: T0 });
        const run = (await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir }))['coord-1'];
        assert.equal(run.members['m-a'].rows, 1, 'one row, counted once');
        assert.deepEqual(run.members['m-a'].drops, {}, 'a row the member finally kept is not a drop');
        assert.deepEqual(run.members['m-a'].roleScreen, { match: 1 });
        assert.equal(run.runStartInWindow, true, 'the run-started record of the latest run was read');
        await appendJobListingStreamRecords(dir, 'coord-1', [
          { type: 'member-outcomes', ...base(2), members: { 'm-a': { roleScreen: { outcome: 'match' } } } },
        ], { now: T0 });
        const later = (await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir }))['coord-1'];
        assert.equal(later.listings, 2, 'a row seen only in a member-outcomes record still counts as a listing of the run');
        assert.equal(later.members['m-a'].rows, 2);
        const resumedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-report-'));
        try {
          await appendJobListingStreamRecords(resumedDir, 'coord-1', [
            { type: 'status', code: 'run-started', runId: 'r1', run: { resumed: true } },
            { type: 'listing', ...base(5), members: { 'm-a': { drop: 'cap' } }, job: { title: 'T5', url: 'https://x.test/5', source: 'linkedin' } },
          ], { now: T0 });
          const resumed = (await collectJobCoordinatorStreamEvidence(nodes, edges, { root: resumedDir }))['coord-1'];
          assert.equal(resumed.runId, 'r1');
          assert.equal(resumed.runStartInWindow, false, "a Resume's run-started is not the run's own start");
        } finally { fs.rmSync(resumedDir, { recursive: true, force: true }); }
        const whole = await jobListingStreamTailPosition(dir, 'coord-1');
        assert.deepEqual(whole, { position: { day: whole.position.day, offset: 0 }, complete: true });
        const tiny = await jobListingStreamTailPosition(dir, 'coord-1', { maxBytes: 200 });
        assert.equal(tiny.complete, false, 'an oversized newest file is read from a line start near its end');
        assert.ok(tiny.position.offset > 0);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    // Report 2026-12-09: a Stop put the Coordinator back to `done` (an earlier run left a summary), so the
    // section read as a finished run while the card offered Resume of the paused one.
    name: 'coordinator report: a `done` Coordinator whose latest run paused says the saved run is paused and at which stage',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-report-'));
      try {
        const { nodes, edges } = canvas();
        await appendJobListingStreamRecords(dir, 'coord-1', [
          { type: 'status', code: 'run-started', runId: 'paused-run' },
          { type: 'status', code: 'run-paused', runId: 'paused-run' },
        ], { now: T0 });
        const evidence = await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir });
        assert.equal(evidence['coord-1'].status.pausedStage, 'searching');
        const text = buildJobCoordinatorReport(nodes, edges, evidence, { now: T0 });
        assert.match(text, /Coordinator `#[0-9a-f]+` · hubState `done` · latest run paused per its listing stream \(stage searching\) · members 2/);
        // The card holds another run: the paused stream run is not this card's saved run.
        const other = nodes.map(node => (node.id === 'coord-1' ? { ...node, data: { ...node.data, jobRunId: 'other-run' } } : node));
        assert.ok(!buildJobCoordinatorReport(other, edges, evidence, { now: T0 }).includes('saved run paused'));
        // A gathered-stage pause names its unfinished sources; a finished run says nothing.
        const gathered = { 'coord-1': { ...evidence['coord-1'], status: { ...evidence['coord-1'].status, pausedStage: 'gathered' } } };
        assert.match(buildJobCoordinatorReport(nodes, edges, gathered, { now: T0 }), /latest run paused per its listing stream \(stage gathered\)/);
        await appendJobListingStreamRecords(dir, 'coord-1', [{ type: 'status', code: 'run-paused', runId: 'paused-run', unfinishedSourceIds: ['linkedin'] }], { now: T0 + 1000 });
        assert.equal((await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir }))['coord-1'].status.pausedStage, 'gathered');
        await appendJobListingStreamRecords(dir, 'coord-1', [{ type: 'status', code: 'run-finished', runId: 'paused-run' }], { now: T0 + 2000 });
        const finished = await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir });
        assert.ok(!buildJobCoordinatorReport(nodes, edges, finished, { now: T0 }).includes('saved run paused'));
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'coordinator report: a bounded read that missed the run start labels its counts as read-window only',
    async run() {
      const { nodes, edges } = canvas();
      const evidence = (runStartInWindow, truncated) => ({ 'coord-1': {
        status: { code: 'run-finished', at: T0, runId: 'run-abc' }, runId: 'run-abc', runsInStream: 0, records: 8905, listings: 397,
        runStartInWindow, truncated, members: { 'm-a': { rows: 6218, drops: {}, roleScreen: { match: 5338 } } },
      } });
      const partial = buildJobCoordinatorReport(nodes, edges, evidence(false, true), { now: T0 });
      assert.match(partial, /listings seen in the read window 397 \(the run began before the window\)\./);
      assert.ok(!partial.includes('listings in latest run'), 'a partial count is not worded as the whole run');
      assert.match(partial, /role screen: match 5338 \(read window only; the run began before it\)\./);
      for (const whole of [buildJobCoordinatorReport(nodes, edges, evidence(true, true), { now: T0 }), buildJobCoordinatorReport(nodes, edges, evidence(false, false), { now: T0 })]) {
        assert.match(whole, /listings in latest run 397\./);
        assert.ok(!whole.includes('read window only'));
      }
    },
  },
  {
    name: 'coordinator report: Job Source Warning Reconciliation lists a paused Coordinator, its cards, and what Solve all would drive',
    async run() {
      const retryAfterAt = Date.now() + 10 * 60 * 1000;
      const nodes = [
        { id: 'coord-paused', type: 'jobcoordinator', data: { hubState: 'sources-ready', scrapeWarnings: [
          { sourceId: 'ziprecruiter', code: 'cloudflare-hard-block', severity: 'block', retryAfterAt },
          { sourceId: 'linkedin', code: 'login-required', severity: 'block', action: 'login-platform' },
          { sourceId: 'indeed', code: 'captcha', severity: 'block', action: 'solve' },
        ] } },
        { id: 'card-zr', type: 'jobsourcecard', data: { hubId: 'coord-paused', sourceId: 'ziprecruiter', persistedProgress: { status: 'blocked', warning: { code: 'cloudflare-hard-block', severity: 'error' } } } },
        { id: 'card-li', type: 'jobsourcecard', data: { hubId: 'coord-paused', sourceId: 'linkedin', persistedProgress: { status: 'blocked', warning: { code: 'login-required', severity: 'error' } } } },
      ];
      const report = generateMarkdown({ description: 'reconciliation', filterCode: 'FULL', nodes, edges: [], drawings: [], frontEndState: {}, nodeInternals: [], nodeComponentStates: [], eventLogs: [] }).markdown;
      const section = report.slice(report.indexOf('## Job Source Warning Reconciliation'));
      assert.ok(report.includes('## Job Source Warning Reconciliation'), 'a Coordinator alone produces the section');
      assert.match(section, /- Coordinator `#[0-9a-f]{10}` · hubState `sources-ready` · retained warnings 3 · gating 3 · \*\*distinct gating sources 3\*\*/);
      assert.match(section, /card `ziprecruiter` · status blocked/);
      assert.match(section, /card `linkedin` · status blocked/);
      assert.match(section, /warning `ziprecruiter` · cloudflare-hard-block · block · gating yes · solvable yes · auto-solvable no · retry wait (59\d|600)s/);
      assert.match(section, /warning `linkedin` · login-required · block · gating yes · solvable yes · auto-solvable no(?! · retry wait)/);
      assert.match(section, /warning `indeed` · captcha · block · gating yes · solvable yes · auto-solvable yes/);
      assert.ok(!section.includes('coord-paused'), 'the raw id stays out');
    },
  },
  {
    name: 'coordinator report: each reconciled warning and card states its card action and whether it carries a continuation, as fixed codes only',
    async run() {
      const nodes = [
        { id: 'coord-login', type: 'jobcoordinator', data: { hubState: 'sources-ready', scrapeWarnings: [
          { sourceId: 'indeed', code: 'login-required', severity: 'block', action: 'login-platform', resumeState: { mode: 'native-login', remainingQueries: ['secret role query'], challengeUrl: 'https://secure.indeed.example/auth?x=1' }, evidence: 'Sign in to continue secret evidence' },
          { sourceId: 'linkedin', code: 'login-required', severity: 'block', action: 'login-platform' },
          { sourceId: 'glassdoor', code: 'captcha', severity: 'block', action: 'free text action', resumeState: { mode: 'made-up mode' } },
          { sourceId: 'dice', code: 'partial', severity: 'warn', resumeState: {} },
        ] } },
        { id: 'card-in', type: 'jobsourcecard', data: { hubId: 'coord-login', sourceId: 'indeed', persistedProgress: { status: 'blocked', warning: { code: 'login-required', severity: 'block', action: 'login-platform' } } } },
        { id: 'card-gd', type: 'jobsourcecard', data: { hubId: 'coord-login', sourceId: 'glassdoor', persistedProgress: { status: 'blocked', warning: { code: 'captcha', severity: 'block', action: 'open-external', resumeState: { mode: 'retry-later' } } } } },
        { id: 'card-di', type: 'jobsourcecard', data: { hubId: 'coord-login', sourceId: 'dice', persistedProgress: { status: 'done' } } },
      ];
      const report = generateMarkdown({ description: 'continuation', filterCode: 'FULL', nodes, edges: [], drawings: [], frontEndState: {}, nodeInternals: [], nodeComponentStates: [], eventLogs: [] }).markdown;
      const section = report.slice(report.indexOf('## Job Source Warning Reconciliation'));
      assert.match(section, /warning `indeed` · login-required · block · .* · action login-platform · continuation=resume \(native-login\)$/m);
      assert.match(section, /warning `linkedin` · login-required · block · .* · action login-platform · continuation=none$/m);
      assert.match(section, /warning `glassdoor` · captcha · block · .* · action none · continuation=resume \(unrecognized mode\)$/m);
      assert.match(section, /warning `dice` · partial · warn · .* · action none · continuation=resume \(no mode\)$/m);
      assert.match(section, /card `indeed` · status blocked · warning login-required\/block · action login-platform · continuation=none$/m);
      assert.match(section, /card `glassdoor` · status blocked · warning captcha\/block · action open-external · continuation=resume \(retry-later\)$/m);
      assert.match(section, /card `dice` · status done · warning none$/m, 'a card with no warning states no warning facts');
      for (const leaked of ['secret role query', 'secure.indeed.example', 'secret evidence', 'free text action', 'made-up mode']) {
        assert.ok(!section.includes(leaked), `${leaked} stays out of the section`);
      }
    },
  },
  {
    name: 'coordinator report: FULL and COORDINATOR reports carry the section, an unrelated code does not, and the code is known',
    async run() {
      const { nodes, edges } = canvas();
      const base = { description: 'coordinator report check', nodes, edges, drawings: [], frontEndState: {}, nodeInternals: [], nodeComponentStates: [], eventLogs: [] };
      for (const filterCode of ['FULL', 'COORDINATOR']) {
        const report = generateMarkdown({ ...base, filterCode }, null, { jobCoordinatorEvidence: { 'coord-1': { error: 'EIO' } } }).markdown;
        assert.match(report, /## Job Search Coordinators \(COORDINATOR\)/, filterCode);
      }
      assert.ok(!generateMarkdown({ ...base, filterCode: 'JOBPAY' }).markdown.includes('## Job Search Coordinators (COORDINATOR)'));
      const filter = applyBugReportCode(['unrelated'], {}, 'COORDINATOR');
      assert.equal(filter.unknownCodes.length, 0);
      assert.ok(!filter.sectionExclusions.has('nodes'), 'the Coordinator section needs the canvas nodes');
    },
  },
  {
    name: 'coordinator report: the redacted node drops the paused run\'s listings, and the Coordinator counts as a run owner',
    async run() {
      const node = { id: 'c', type: 'jobcoordinator', data: { hubState: 'sources-ready', pendingJobs: [{ title: 'a listing' }, { title: 'b' }], lastRunSavings: { complete: true } } };
      const redacted = redactNodeForIssueReport(node);
      assert.equal(redacted.data.pendingJobs, undefined);
      assert.equal(redacted.data.pendingJobsCount, 2);
      assert.deepEqual(redacted.data.lastRunSavings, { complete: true });
      const hook = read('shared/src/hooks/useIssueReporter.js');
      assert.ok(hook.includes("isJobSearchRunOwnerType(node?.type)"), 'recovery owners include a Coordinator');
      const coordinatorSource = read('apps/job-search/src/nodes/JobCoordinatorNode.jsx');
      assert.ok(coordinatorSource.includes('jobRecoveryOffer'), 'the Coordinator registers its recovery offer state');
      // The report explains a found offer that is not shown, using allowlisted codes only.
      assert.ok(coordinatorSource.includes("!resumeFound && 'no-offer'")
        && coordinatorSource.includes("resumeFound && !resumeVisible && 'hub-not-idle'")
        && coordinatorSource.includes("resumeVisible && data.locked && 'controls-locked'")
        && coordinatorSource.includes('resumeBlockedBy: actionBlockedBy')
        && coordinatorSource.includes('finishBlockedBy: actionBlockedBy'), 'the Coordinator says why resume and finish are held back');
    },
  },
  {
    name: 'request context: radius, remote, job type, sort and country are discrete fields built from the same constants the URL builders use',
    async run() {
      const context = describeSearchRequestContext({
        sourceIds: ['dice', 'linkedin', 'indeed'],
        places: [{ location: 'Austin, TX', country: 'US' }, { location: '', country: 'US' }, { location: 'austin, tx', country: 'US' }],
      });
      assert.equal(context.places.length, 2, 'the same place is described once');
      const located = context.places[0].sources;
      assert.deepEqual(located.dice, { radius: 30, radiusUnit: 'mi', remote: 'platform-default', jobType: null, sort: 'relevance', country: 'US' });
      assert.equal(context.places[1].sources.dice.remote, 'included', 'Dice asks for remote only when no location is sent');
      assert.equal(located.linkedin.sort, LINKEDIN_SORT_BY);
      assert.deepEqual(located.indeed, { radius: null, radiusUnit: null, remote: null, jobType: null, sort: null, country: 'US' });
      assert.equal(diceIncludesRemote('Austin'), false);
      assert.equal(DICE_REQUEST_PARAMETERS.radius, '30');
      const extractors = read('apps/job-search/electron/extractors/apiExtractors.js');
      assert.ok(extractors.includes('radius: DICE_REQUEST_PARAMETERS.radius') && extractors.includes('sortBy: LINKEDIN_SORT_BY') && extractors.includes('diceIncludesRemote(location)'),
        'the builders take their values from the shared constants, so the record cannot drift from the request');
      const handler = read('apps/job-search/electron/ipc/jobs/searchHandlers.js');
      assert.equal(handler.split('requestContext: runRequestContext').length - 1, 2, 'both the launch intent and the funnel stamp carry it');
    },
  },
  {
    name: 'request context: the bug report prints fixed codes and never the location text',
    async run() {
      const context = describeSearchRequestContext({ sourceIds: ['dice'], places: [{ location: 'Secretville, ZZ', country: 'US' }] });
      const text = requestContextLines(context).join('\n');
      assert.match(text, /Request parameters sent/);
      assert.match(text, /location sent \(withheld\)/);
      assert.match(text, /`dice`: radius 30 · radiusUnit mi · remote platform-default · jobType not sent · sort relevance · country US/);
      assert.ok(!text.includes('Secretville'));
      assert.deepEqual(requestContextLines(null), []);
    },
  },
  {
    name: 'role-screen verdict store holds up to 50,000 entries',
    async run() {
      assert.match(read('shared/electron/ipc/jobRoleScreenVerdicts.js'), /const ROLE_SCREEN_VERDICT_MAX_ENTRIES = 50_000;/);
    },
  },
  {
    name: 'report build timing: Runtime Identity names the slowest gather steps, sanitizes names, and reports the hand-off and stream read',
    async run() {
      const base = { description: 'timing check', filterCode: 'FULL', nodes: [], edges: [], drawings: [], frontEndState: {}, nodeInternals: [], nodeComponentStates: [], eventLogs: [] };
      const reportTiming = { clickedAt: 1000, gatherMs: 28750, sentAt: 29800, steps: [['nodeComponentStates', 27000], ['reportNodes', 900], ['pointerProbes', 3], ['bad<name>', 5000]] };
      const report = generateMarkdown({ ...base, reportTiming }, null, { reportBuildTiming: { receivedAt: 29950, evidenceMs: 140 } }).markdown;
      const bullet = report.split('\n').find(line => line.startsWith('- Report build:'));
      assert.ok(bullet, 'the bullet is rendered');
      assert.ok(bullet.includes('window gather 28750 ms (slowest: nodeComponentStates 27000 ms, other 5000 ms, reportNodes 900 ms)'), bullet);
      assert.ok(!bullet.includes('pointerProbes'), 'only the 3 slowest steps are listed');
      assert.ok(!bullet.includes('bad<name>'), 'an unsafe step name is not echoed');
      assert.ok(bullet.includes('handed to app process after 150 ms'), bullet);
      assert.ok(bullet.includes('coordinator stream read 140 ms'), bullet);
      assert.match(bullet, /report sections \d+ ms$/);
      const lines = report.split('\n');
      const generatedIndex = lines.findIndex(line => line.startsWith('- Report generated:'));
      assert.equal(lines[generatedIndex + 1], bullet, 'the bullet follows Report generated');
      const skewed = generateMarkdown({ ...base, reportTiming: { ...reportTiming, steps: [] } }, null, { reportBuildTiming: { receivedAt: 100, evidenceMs: -5 } }).markdown;
      assert.ok(skewed.includes('handed to app process after 0 ms'), 'negative clock skew clamps to 0');
      assert.ok(skewed.includes('coordinator stream read 0 ms'), 'negative duration clamps to 0');
      assert.ok(!skewed.includes('(slowest:'), 'no steps means no slowest list');
    },
  },
  {
    name: 'report build timing: a payload without reportTiming says the window timing was not recorded',
    async run() {
      const base = { description: 'timing check', filterCode: 'FULL', nodes: [], edges: [], drawings: [], frontEndState: {}, nodeInternals: [], nodeComponentStates: [], eventLogs: [] };
      const report = generateMarkdown(base).markdown;
      const bullet = report.split('\n').find(line => line.startsWith('- Report build:'));
      assert.ok(bullet, 'the bullet is always present');
      assert.match(bullet, /^- Report build: window timing not recorded · coordinator stream read not recorded · report sections \d+ ms$/);
    },
  },
  {
    name: 'coordinator report: Auto-Solve record shows each source\'s presses, per-press outcomes and what it will do next',
    run() {
      const linkedin = { sourceId: 'linkedin', code: 'linkedin-rate-limited', severity: 'throttle' };
      const base = { id: 'coord-9', type: 'jobcoordinator', data: { hubState: 'sources-ready', jobRunId: 'run-9', scrapeWarnings: [linkedin] } };
      const parked = { ...base, data: { ...base.data, autoSolve: { runId: 'run-9', startedAt: T0, stopped: false, sources: {
        linkedin: { state: 'failed', reason: 'press-limit', presses: 3, noProgress: 2, updatedAt: T0 + HOUR, history: [
          { at: T0 + 10, outcome: 'still-blocked', state: 'pending', reason: 'still-blocked', remaining: 2, recovered: 16 },
          { at: T0 + 20, outcome: 'still-blocked', state: 'stalled', reason: 'no-progress', stalled: true },
        ] },
      } } } };
      const text = buildJobCoordinatorReport([parked], [], null, { now: T0 + 2 * HOUR });
      assert.match(text, /Auto-Solve: record for run #[0-9a-f]{10} \(the current run\)/);
      assert.match(text, /`linkedin`: state failed \(press-limit\) · presses 3 · no-progress streak 2 · warning `linkedin-rate-limited` gating .* next: nothing more: left for you on its card/);
      assert.match(text, /still-blocked → pending \(still-blocked\) · blocked queries left 2 · recovered 16/);
      assert.match(text, /Solve presses repeat with a wait between them, with no total limit, while each press leaves fewer listings or queries to recover than the fewest seen before; a source stops after 3 presses in a row that make no progress, 10 presses in a row that could not start, or 40 presses in a row whose progress could not be measured\./);
      assert.match(text, /still-blocked → stalled \(no-progress\) · backend: no progress/);
      assert.ok(!text.includes('run-9') && !text.includes('coord-9'), 'raw ids stay out');

      const fresh = { ...base, data: { ...base.data, autoSolve: { runId: 'run-9', startedAt: T0, stopped: false, sources: { linkedin: { state: 'pending', presses: 1, updatedAt: T0 } } } } };
      const freshText = buildJobCoordinatorReport([fresh], [], null, { now: T0 + 2 * HOUR });
      assert.match(freshText, /presses 1 · warning `linkedin-rate-limited` gating .* next: press Solve/);
      assert.ok(!freshText.includes('could-not-start streak') && !freshText.includes('unmeasured streak'), 'zero streaks are not printed');
      const streaky = { ...base, data: { ...base.data, autoSolve: { runId: 'run-9', startedAt: T0, stopped: false, sources: { linkedin: { state: 'pending', presses: 7, idle: 4, unmeasured: 6, updatedAt: T0 } } } } };
      const streakyText = buildJobCoordinatorReport([streaky], [], null, { now: T0 + 2 * HOUR });
      assert.match(streakyText, /presses 7 · could-not-start streak 4 · unmeasured streak 6 · warning `linkedin-rate-limited` gating/);
      assert.match(freshText, /Per-press outcomes: not recorded/);

      const old = { ...base, data: { ...base.data, autoSolve: { runId: 'run-8', startedAt: T0, sources: {} } } };
      assert.match(buildJobCoordinatorReport([old], [], null, { now: T0 }), /not the current run .*; ignored/);
      // Report 2026-12-09: with no current run id the line read "not the current run not recorded; ignored".
      const noRunId = { ...old, data: { ...old.data, jobRunId: null } };
      const noRunIdText = buildJobCoordinatorReport([noRunId], [], null, { now: T0 });
      assert.match(noRunIdText, /\(an earlier run; this Coordinator holds no current run id; ignored\)/);
      assert.ok(!noRunIdText.includes('not the current run not recorded'));
      assert.match(buildJobCoordinatorReport([base], [], null, { now: T0 }), /Auto-Solve: no record on this Coordinator/);
    },
  },
  {
    // Report 2026-12-09: the run's pause seal failed (artifact-too-large), every
    // Solve was refused at begin, and the report read like two platforms that
    // made no progress.
    name: 'coordinator report: names a run whose listings were not sealed for Solve and each press refused at begin',
    run() {
      const linkedin = { sourceId: 'linkedin', code: 'linkedin-rate-limited', severity: 'throttle' };
      const base = { id: 'coord-9', type: 'jobcoordinator', data: { hubState: 'sources-ready', jobRunId: 'run-9', scrapeWarnings: [linkedin] } };
      const unsealed = { ...base, data: { ...base.data, solveParentSeal: { runId: 'run-9', sealed: false, reason: 'artifact-too-large' }, autoSolve: {
        runId: 'run-9', startedAt: T0, stopped: false, sources: {
          linkedin: { state: 'needs-you', reason: 'solve-unavailable', presses: 1, updatedAt: T0, history: [
            { at: T0 + 10, outcome: 'solve-unavailable', state: 'needs-you', reason: 'solve-unavailable', refused: 'parent-artifact-mismatch' },
          ] },
        },
      } } };
      const text = buildJobCoordinatorReport([unsealed], [], null, { now: T0 + HOUR });
      assert.match(text, /Solve parent for run #[0-9a-f]{10}: NOT sealed \(`artifact-too-large`\) — every Solve on this run is refused at begin/);
      assert.match(text, /solve-unavailable → needs-you \(solve-unavailable\) · refused at begin `parent-artifact-mismatch`/);
      assert.match(text, /next: nothing more: Solve is refused on this run, by hand too; left for you to Finish with listings gathered or Skip/);
      assert.ok(!text.includes('run-9'), 'raw ids stay out');

      const sealed = { ...base, data: { ...base.data, solveParentSeal: { runId: 'run-9', sealed: true } } };
      assert.match(buildJobCoordinatorReport([sealed], [], null, { now: T0 }), /Solve parent for run #[0-9a-f]{10}: sealed \(Solve can begin\)/);
      const older = { ...base, data: { ...base.data, solveParentSeal: { runId: 'run-8', sealed: false, reason: 'artifact-too-large' } } };
      assert.ok(!buildJobCoordinatorReport([older], [], null, { now: T0 }).includes('Solve parent'), 'an older run\'s seal is not this run\'s');
      const legacy = { ...base, data: { ...base.data, errorMessage: 'some text' } };
      const legacyText = buildJobCoordinatorReport([legacy], [], null, { now: T0 });
      assert.match(legacyText, /Solve parent: no seal record for this run · Coordinator error shown on card: yes/);
      assert.ok(!legacyText.includes('some text'), 'the error text itself is not printed');
    },
  },
  {
    name: 'coordinator report: a stream read that hangs ends by the deadline as read-timeout; finished streams keep their evidence',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-report-'));
      try {
        const { nodes, edges } = canvas();
        nodes.push({ id: 'coord-2', type: 'jobcoordinator', data: {} }, { id: 'coord-3', type: 'jobcoordinator', data: {} });
        await appendJobListingStreamRecords(dir, 'coord-1', [{ type: 'status', code: 'run-finished', runId: 'r1' }], { now: T0 });
        configureJobListingStreamStorage({
          root: dir,
          view: async (streamDir) => (streamDir.includes(jobListingStreamKey('coord-2')) ? new Promise(() => {}) : { remote: new Map(), removed: new Set() }),
          ensure: async () => {},
        });
        const started = Date.now();
        const evidence = await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir, deadlineMs: 300 });
        assert.ok(Date.now() - started < 5000, 'the hung read did not hold the report');
        assert.equal(evidence['coord-1'].status.code, 'run-finished', 'a stream finished before the deadline keeps its evidence');
        assert.deepEqual(evidence['coord-2'], { error: 'read-timeout' });
        assert.equal(evidence['coord-3'].error, undefined, 'a Coordinator after a hung one still gets its own share and is read');
        assert.equal(evidence['coord-3'].records, 0);
        assert.match(buildJobCoordinatorReport(nodes, edges, evidence, { now: T0 }), /Stream: could not be read \(`read-timeout`\)/);
      } finally {
        configureJobListingStreamStorage(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'coordinator report: a slow first stream does not use the whole deadline; the second Coordinator is still read',
    async run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coordinator-report-'));
      try {
        const { nodes, edges } = canvas();
        nodes.push({ id: 'coord-2', type: 'jobcoordinator', data: {} });
        await appendJobListingStreamRecords(dir, 'coord-2', [{ type: 'status', code: 'run-finished', runId: 'r2' }], { now: T0 });
        configureJobListingStreamStorage({
          root: dir,
          view: async (streamDir) => (streamDir.includes(jobListingStreamKey('coord-1')) ? new Promise(() => {}) : { remote: new Map(), removed: new Set() }),
          ensure: async () => {},
        });
        const evidence = await collectJobCoordinatorStreamEvidence(nodes, edges, { root: dir, deadlineMs: 600 });
        assert.deepEqual(evidence['coord-1'], { error: 'read-timeout' });
        assert.equal(evidence['coord-2'].status.code, 'run-finished', 'the second Coordinator got its own share');
      } finally {
        configureJobListingStreamStorage(null);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'coordinator report: a timed-out record walk reports partial counts marked truncated, and the formatter says so',
    async run() {
      const { nodes, edges } = canvas();
      const evidence = { 'coord-1': {
        status: { code: 'run-finished', at: T0, runId: 'run-abc' }, runId: 'run-abc', runsInStream: 1, runStartInWindow: false,
        records: 5000, listings: 4000, members: {}, truncated: true, timedOut: true,
      } };
      const text = buildJobCoordinatorReport(nodes, edges, evidence, { now: T0 });
      assert.match(text, /Stream read timed out: counts below are partial \(truncated\) — 5000 record\(s\) read/);
      assert.match(text, /newest status `run-finished`/);
      assert.ok(!text.includes('could not be read'));
    },
  },
  {
    name: 'AI usage: the worker aggregate sums tokens, cost and failures per task and the section states calls with no cache read',
    async run() {
      resetClaudeUsageForReport();
      noteClaudeUsageForReport({ task: 'job-scoring', model: 'claude-x', effort: 'low', costUsd: 0.5,
        usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 20 }, prompt: 'SECRET-PROMPT' });
      noteClaudeUsageForReport({ task: 'job-scoring', model: 'claude-x', effort: 'low', costUsd: 0.25,
        usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 300, output_tokens: 7 } });
      noteClaudeUsageForReport({ task: 'job-scoring', outcome: 'failed', costUsd: 0.25, usage: { input_tokens: 1, output_tokens: 1 } });
      const snapshot = claudeUsageReportSnapshot();
      assert.deepEqual(snapshot.tasks['job-scoring'], { calls: 3, failed: 1, input: 16, cacheWrite: 100, cacheRead: 300, output: 28, costUsd: 1, noCacheRead: 2, model: 'claude-x', effort: 'low' });
      const text = claudeUsageMarkdown({ snapshot });
      assert.match(text, /## AI Usage \(AIUSAGE\)/);
      assert.match(text, /task `job-scoring` · claude-x low · calls 3 \(failed 1\) · input 16 · cache-write 100 · cache-read 300 · output 28 · cost \$1\.0000/);
      assert.match(text, /Calls with no cache read: 2 of 3\./);
      assert.ok(!text.includes('SECRET-PROMPT'));
      assert.ok(Object.keys(CODE_DEFINITIONS).includes('AIUSAGE'));
      resetClaudeUsageForReport();
      assert.match(claudeUsageMarkdown(), /No AI call has been recorded/);
    },
  },
];
