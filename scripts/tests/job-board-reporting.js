import assert from 'node:assert/strict';
import { __runWithIpcRequestContextForTests } from '../../shared/electron/ipc/ipcUtils.js';
import { __resetJobsTelemetryForTests, getJobsTelemetry, recordJobsBoardScope } from '../../dev/electron/ipc/jobs.js';
import { buildJobsPipelineSnapshot } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';
import { generateMarkdown } from '../../shared/electron/ipc/bugReport.js';
import { applyBugReportCode } from '../../shared/src/utils/bugReportCodes.js';

const sender = { id: 71719, getURL: () => 'file:///synthetic/index.html' };
const boardId = 'synthetic-current-board';
const cardId = 'synthetic-compensation-card';
const ids = new Set([boardId, cardId]);
const run = (nodeId, channel, work) => __runWithIpcRequestContextForTests({ sender, nodeId, channel }, work);
const report = work => run(null, 'bug-report', work);
function recordBoard(nodeId = boardId) {
  run(nodeId, 'bucket-jobs', () => {
    recordJobsBoardScope(nodeId, sender.id);
    getJobsTelemetry().bucketing = { ts: Date.now(), input: 73, placed: 73, missing: 0, duplicated: 0,
      roleCount: 8, taxonomyStage: 'complete', error: null, failureSamples: [{ title: 'private posting prose' }] };
  });
  run(nodeId, 'research-job-compensation', () => {
    getJobsTelemetry().compensation = { ts: Date.now(), scoredInput: 73, eligible: 15, assessed: 14,
      researched: 14, failedCohorts: 0, failures: [{ reason: 'private source URL' }] };
  });
  run(nodeId, 'append-jobs-history', () => {
    getJobsTelemetry().history = { boardDisplay: { ts: Date.now(), input: 118, eligible: 118, staged: 118, written: 0 } };
  });
}
function pipeline(boardIds = new Set([boardId])) {
  return report(() => buildJobsPipelineSnapshot(ids, sender.id, null, [], false, new Set(), boardIds));
}

export default [
  {
    name: 'Board report: stopped research and compensation say not a failure; a real failure still prints error OTHER',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        const stamp = (channel, key, extra) => run(boardId, channel, () => {
          getJobsTelemetry()[key] = { ts: Date.now(), minFitScore: 70, total: 5, eligible: 5, scoredInput: 5, ...extra };
        });
        stamp('settle-board-research', 'boardResearch', { stopped: true, stopCause: 'user-paused-board' });
        stamp('research-job-compensation', 'compensation', { stopped: true, stopCause: 'user-paused-board' });
        const stopped = pipeline();
        const gate = stopped.split('\n').find(line => line.includes('Research gate'));
        const comp = stopped.split('\n').find(line => line.includes('- Compensation'));
        assert.ok(gate.endsWith('· stopped before it finished (user-paused-board); not a failure'));
        assert.ok(comp.endsWith('· stopped before it finished (user-paused-board); not a failure.'));
        assert.doesNotMatch(gate, /error/);
        assert.doesNotMatch(comp, /error/);
        stamp('settle-board-research', 'boardResearch', { stopped: true, stopCause: 'Bad Cause!' });
        assert.match(pipeline().split('\n').find(line => line.includes('Research gate')), /stopped before it finished \(cancelled\); not a failure$/);
        stamp('settle-board-research', 'boardResearch', { error: true, errorCode: 'SOMETHING_ELSE' });
        const failed = pipeline().split('\n').find(line => line.includes('Research gate'));
        assert.ok(failed.endsWith('· error OTHER'));
        assert.doesNotMatch(failed, /stopped/);
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board report research gate: an older record without removals by rule prints nothing extra',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        run(boardId, 'settle-board-research', () => {
          getJobsTelemetry().boardResearch = { ts: Date.now(), minFitScore: 70, total: 81, eligible: 81, preferenceRows: 5, preferenceRequests: 1,
            preferenceFiltered: 1, preferenceFailed: 0, preferenceReused: 76 };
        });
        const output = pipeline();
        assert.match(output, /Research gate.*1 removed by preferences, 76 still removed by earlier research, 0 failed/);
        assert.doesNotMatch(output, /removed by rule|older than/);
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board report research gate: removals by rule print ids and categories only, and the reused removals older than 7 days',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        run(boardId, 'settle-board-research', () => {
          getJobsTelemetry().boardResearch = { ts: Date.now(), minFitScore: 70, total: 81, eligible: 81, preferenceRows: 5, preferenceRequests: 1,
            preferenceFiltered: 1, preferenceFailed: 0, preferenceReused: 76, preferenceReusedOlder: 3, preferenceReusedOlderThanDays: 7,
            preferenceByRule: { 'strict-11': { category: 'company', count: 37 }, 'rule-0a1b2c3d': { category: 'secret wording', count: 2 },
              no_defense_companies: { category: 'company', count: 9 } } };
        });
        const output = pipeline();
        assert.match(output, /removed by rule: strict-11 \(company\) 37, rule-0a1b2c3d \(other\) 2/);
        assert.match(output, /76 still removed by earlier research \(3 older than 7 days\)/);
        assert.doesNotMatch(output, /no_defense_companies|secret wording/);
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board report says why jobs were not assessed and warns when some displayed rows cannot become seen',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        run(boardId, 'research-job-compensation', () => {
          getJobsTelemetry().compensation = { ts: Date.now(), scoredInput: 661, eligible: 37, assessed: 35, researched: 32, failedCohorts: 0,
            skippedNoLocation: 2, skippedNoCurrency: 0, skippedNoExperience: 1, skippedNoExperienceBand: 0, preResearchCandidates: 4 };
        });
        run(boardId, 'append-jobs-history', () => {
          getJobsTelemetry().history = { boardDisplay: { ts: Date.now(), input: 770, eligible: 759, staged: 1, written: 0 } };
        });
        const output = pipeline();
        assert.match(output, /researched cohorts 32 · failed cohorts 0 · no location 2 · no currency 0 · no experience 1 · no role band 0 · pre-research candidates 4/);
        assert.match(output, /eligible rows 759 · newly staged rows 1 · committed rows 0 · ⚠️ 11 of 770 displayed rows could not be recorded as seen/);
        assert.doesNotMatch(output, /provisional/);
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board report says when the latest build added new cards to the grouping on screen, in counts only',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        const stamp = (extra) => run(boardId, 'bucket-jobs', () => {
          recordJobsBoardScope(boardId, sender.id);
          getJobsTelemetry().bucketing = { ts: Date.now(), input: 40, placed: 40, missing: 0, duplicated: 0, roleCount: 6,
            taxonomyStage: 'complete', error: null, strategy: 'insert-shown-groups', ...extra };
        });
        stamp({ insert: { kept: 36, added: 4, belowBar: 1, joinedShown: 2, startedRoleCount: 1, shownRoleCount: 5, startedRoles: ['private role label'] } });
        const output = pipeline();
        assert.match(output, /Taxonomy.*input 40 · placed 40/);
        assert.match(output, /Added to the grouping on screen \(no re-plan\): 4 new job\(s\) · 2 joined a role group in view · 1 new role group\(s\) started · 1 below the fit bar \(never shown, not classified\) · 36 shown job\(s\) kept in their group · 5 role group\(s\) in view were offered\./);
        assert(!output.includes('private role label'));
        // A failed attempt has no receipt.
        stamp({ insert: null, error: 'provider said no', taxonomyStage: 'classifying' });
        assert.match(pipeline(), /Adding new cards to the grouping on screen \(no re-plan\) did not finish; the Board was left as it was\./);
        // A planned taxonomy prints neither line.
        recordBoard();
        assert.doesNotMatch(pipeline(), /grouping on screen/);
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board-only process pipeline retains taxonomy compensation and history independently of absent source searches',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        const output = pipeline();
        assert.match(output, /### Job Board work \(current process\)/);
        assert.match(output, /Taxonomy.*input 73 · placed 73 · missing 0 · duplicated 0/);
        assert.match(output, /Compensation.*input 73 · eligible 15 · assessed 14 · researched cohorts 14 · failed cohorts 0/);
        assert.match(output, /Seen-history.*recorded · input 118 · eligible rows 118 · newly staged rows 118 · committed rows 0/);
        assert(!output.includes('no taxonomy recorded this session'));
        assert(!output.includes('private posting prose') && !output.includes('private source URL'));
        assert(!output.includes(boardId), 'report correlations must not reveal reusable owner ids');
        assert.match(output, /not proof of a workspace disk save or an exact display-generation match/);
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board pipeline never promotes card compensation telemetry or a foreign window into Board work',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard(cardId);
        assert.equal(pipeline(), '');
        recordBoard();
        const foreign = __runWithIpcRequestContextForTests({ sender: { id: 81819, getURL: sender.getURL }, channel: 'bug-report' },
          () => buildJobsPipelineSnapshot(ids, 81819, null, [], false, new Set(), new Set([boardId])));
        assert.equal(foreign, '');
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board pipeline qualifies duplicate nested owner IDs and bounded inventories without borrowing live counters',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        const board = () => ({ id: boardId, type: 'jobboard', data: { hubState: 'done', resultCount: 73 } });
        const base = { description: '', edges: [], drawings: [], frontEndState: {}, eventLogs: [] };
        const nested = report(() => generateMarkdown({ ...base, nodes: [board(),
          { id: 'nested', type: 'group', data: { canvasData: { nodes: [board()], edges: [] } } }],
        }).markdown);
        assert.match(nested, /Live counters omitted for 1 ambiguous Board owner ID/);
        assert(!nested.includes('Taxonomy: input 73') && !/Taxonomy.*input 73 · placed 73/.test(nested));
        const bounded = report(() => generateMarkdown({ ...base, nodes: [], filterCode: 'JOBS', filterStats: {
          currentNodeIds: [boardId], currentJobHubIds: [], hasJobNodes: true,
          jobBoardStates: [{ id: boardId, hubState: 'done', resultCount: 73 }], jobBoardStateCount: 2,
        } }).markdown);
        assert.match(bounded, /Board ownership inventory was bounded/);
        assert(!/Taxonomy.*input 73 · placed 73/.test(bounded));
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'FULL and focused job reports keep Board stage evidence through their filtered typed-node boundary',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        const payload = { description: '', nodes: [{ id: boardId, type: 'jobboard', position: { x: 0, y: 0 },
          data: { hubState: 'done', resultCount: 73 } }], edges: [], drawings: [], frontEndState: {}, eventLogs: [],
          };
        for (const code of ['FULL', 'JOBS', 'JOBBOARD', 'TAXONOMY']) {
          const filter = applyBugReportCode([], payload, code);
          const filtered = { ...payload, filterCode: code, filterStats: {
            currentNodeIds: [boardId], currentJobHubIds: [], hasJobNodes: true,
            omittedSections: [...filter.sectionExclusions], eventsShown: 0, eventsTotal: 0,
            jobBoardStates: [{ id: boardId, hubState: 'done', resultCount: 73, connectedSourceHubIds: [] }],
          } };
          for (const section of filter.sectionExclusions) delete filtered[section];
          const output = report(() => generateMarkdown(filtered).markdown);
          assert(output.includes('### Job Board work (current process)'), code);
          assert.match(output, /Taxonomy.*input 73 · placed 73/);
          assert(!output.includes('private posting prose') && !output.includes('private source URL'));
        }
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
  {
    name: 'Board compensation keeps its location lookup and remaining counts when two hubs leave no single hub owner',
    run() {
      __resetJobsTelemetryForTests();
      try {
        recordBoard();
        run(boardId, 'research-job-compensation', () => {
          getJobsTelemetry().compensation = { ts: Date.now(), scoredInput: 73, eligible: 15, assessed: 14, researched: 4,
            failedCohorts: 0, missingOffer: 9, recommendedNoOffer: 6, cohorts: 4, cacheHits: 2,
            locationLookup: { postings: 4, jobs: 5, handoffs: 1, resolved: 3, foundUnresolved: 0, rejected: 1, notFound: 1, failed: 0, interrupted: 0 } };
        });
        const output = report(() => buildJobsPipelineSnapshot(ids, sender.id, null, [], false,
          new Set(['synthetic-hub-a', 'synthetic-hub-b']), new Set([boardId])));
        assert.match(output, /Compensation.*input 73 · eligible 15 · assessed 14/);
        assert(output.includes('    - Missing/unusable advertised salary: 9 · market recommendations produced: 6'), output);
        assert(output.includes('    - Market cohorts: not recorded job(s) → 4 cohort(s) · cache hit(s): 2'));
        assert(output.includes('    - Fit gate: not recorded below the fit threshold not recorded · 15 fit-qualified'));
        assert(output.includes('    - Employer-posting location lookup: 5 job(s) / 4 posting(s) sent in 1 handoff(s) → 3 now have a comparison location, 0 found a posting but still no market location, 1 rejected by host checks, 1 not found, 0 failed, 0 interrupted.'));
        assert(!/undefined|NaN/.test(output));
      } finally { __resetJobsTelemetryForTests(); }
    },
  },
];
