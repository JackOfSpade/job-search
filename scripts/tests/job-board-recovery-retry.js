import assert from 'node:assert';
import {
  terminalJobSearchOutcome,
} from '../../shared/src/utils/jobBoardPausedSourceContinuation.js';
import {
  SAVED_HANDOFF_READY_MESSAGE,
} from '../../apps/job-board/src/nodes/jobboard/boardRecoveryNotice.js';
import { JOB_BOARD_DIAGNOSTIC_ADMISSION_KINDS, boardSelectorRuntimeDiagnostic, boardSelectorRuntimeSummary, recoveryClaimMap, sourceSelectorAdmissionDiagnostic } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';

// The exact source generation the paused Board recorded in
// `boardScanResume.awaitingSourceResolution.jobRunId`.
const AWAITED_RUN = 'search-run-7f3a';
const OTHER_RUN = 'search-run-9c1b';

function scoredJob(title) {
  return {
    title,
    company: 'Example',
    url: `https://jobs.example.test/${encodeURIComponent(title.replace(/\s+/g, '-').toLowerCase())}`,
    matchScore: 88,
  };
}

// A realistic terminal Job Search receipt: `terminalJobSearchOutcome` requires
// a `done` hub with a run id, a disposition and no error/finalization marker.
function doneSource(id, overrides = {}) {
  return {
    id,
    type: 'jobhub',
    data: {
      hubState: 'done',
      jobRunId: AWAITED_RUN,
      resultDisposition: 'scored',
      scoredJobs: [scoredJob('Senior Data Analyst')],
      ...overrides,
    },
  };
}

function pendingSource(id) {
  return {
    id,
    type: 'jobhub',
    data: { hubState: 'sources-ready', jobRunId: AWAITED_RUN, scrapeWarnings: [] },
  };
}

function lookup(...sources) {
  const byId = new Map(sources.map(source => [source.id, source]));
  return id => byId.get(id) || null;
}

const searchedPlan = (overrides = {}) => ({ version: 1, phase: 'searches', ...overrides });
const awaiting = (sourceId, jobRunId = AWAITED_RUN) => ({ sourceId, jobRunId });

export default [
  {
    name: 'boardSelectorRuntimeSummary prints the exact recovery-error-latch and awaited-source codes',
    run() {
      const sanitized = {
        rowCount: null,
        selectedCount: null,
        actionEligible: null,
        actionVisible: null,
        actionLabel: null,
        reasons: [],
        selectorBounds: null,
        sourceListBounds: null,
        recoveryErrorLatch: 'sticky',
        awaitedSource: 'terminal-match',
      };
      assert.strictEqual(
        boardSelectorRuntimeSummary(sanitized),
        'rows=not retained · selected=not retained · action=not retained · reasons=none · selector=not retained · source-list=not retained · recovery-error-latch=sticky · awaited-source=terminal-match',
      );
      // Anything outside the allow-list must render as "not retained" rather
      // than echoing a message or a run id into the report.
      assert.strictEqual(
        boardSelectorRuntimeSummary({ ...sanitized, recoveryErrorLatch: 'Job Search failed', awaitedSource: AWAITED_RUN }),
        'rows=not retained · selected=not retained · action=not retained · reasons=none · selector=not retained · source-list=not retained · recovery-error-latch=not retained · awaited-source=not retained',
      );
    },
  },
  {
    name: 'boardSelectorRuntimeSummary flags an unfinished search on disk beside an up-to-date Board',
    run() {
      const base = {
        rowCount: 1, selectedCount: 1, actionEligible: false, actionVisible: false,
        eligibilityReasons: ['board-up-to-date'], renderedAction: 'up-to-date',
        recoveryErrorLatch: 'none', awaitedSource: 'none',
      };
      const deadEnd = boardSelectorRuntimeSummary(boardSelectorRuntimeDiagnostic({ ...base, unfinishedRunsFound: 1 }));
      assert.ok(deadEnd.endsWith(' · unfinished-runs-found-on-disk=1 (⚠️ none can be continued from this Board as rendered)'), deadEnd);
      const clean = boardSelectorRuntimeSummary(boardSelectorRuntimeDiagnostic({ ...base, unfinishedRunsFound: 0 }));
      assert.ok(clean.endsWith(' · unfinished-runs-found-on-disk=0'), clean);
      const offered = boardSelectorRuntimeSummary(boardSelectorRuntimeDiagnostic({
        ...base, actionVisible: true, actionEligible: true, renderedAction: 'run', eligibilityReasons: [], unfinishedRunsFound: 1,
      }));
      assert.ok(offered.endsWith(' · unfinished-runs-found-on-disk=1'), offered);
      // Free text or an older snapshot prints nothing.
      const old = boardSelectorRuntimeSummary(boardSelectorRuntimeDiagnostic({ ...base, unfinishedRunsFound: 'run-id' }));
      assert.ok(!old.includes('unfinished-runs-found'), old);
    },
  },
  {
    name: 'boardSelectorRuntimeSummary names the recovery controls a paused Board shows instead of the hidden Search button',
    run() {
      const snapshot = boardSelectorRuntimeDiagnostic({
        rowCount: 2,
        selectedCount: 1,
        actionEligible: false,
        actionVisible: true,
        actionLabel: 'Search selected & combine',
        eligibilityReasons: ['recovery-error'],
        renderedAction: 'recovery',
        recoveryActionAvailable: true,
        recoveryActionLabel: 'Continue search',
        finishSavedAvailable: true,
        recoveryErrorLatch: 'paused-continue',
        awaitedSource: 'none',
      });
      assert.strictEqual(
        boardSelectorRuntimeSummary(snapshot),
        'rows=2 · selected=1 · action=hidden (recovery controls shown) · rendered=recovery · recovery-action=Continue search (available) · finish-saved=available · reasons=recovery-error · selector=not retained · source-list=not retained · recovery-error-latch=paused-continue · awaited-source=none',
      );
      const running = boardSelectorRuntimeDiagnostic({
        rowCount: 1, selectedCount: 1, actionEligible: true, actionVisible: true,
        actionLabel: 'Search selected & combine', eligibilityReasons: [], renderedAction: 'run',
        recoveryActionAvailable: null, recoveryActionLabel: '', finishSavedAvailable: null,
      });
      assert.match(boardSelectorRuntimeSummary(running), /action=enabled \(Search selected & combine\) · rendered=run · reasons=none/);
      // Free text never reaches the report.
      const hostile = boardSelectorRuntimeDiagnostic({ renderedAction: 'recovery', recoveryActionLabel: 'run id abc', recoveryActionAvailable: 'yes' });
      assert.strictEqual(hostile.recoveryActionLabel, null);
      assert.strictEqual(hostile.recoveryActionAvailable, null);
      assert.match(boardSelectorRuntimeSummary(hostile), /recovery-action=not retained \(not retained\)/);
    },
  },
  {
    name: 'Source admission diagnostics name a paused Board run as the owner instead of asking for a career re-import',
    run() {
      const source = { id: 'source-1', data: { hubState: 'empty' } };
      assert.deepStrictEqual(
        sourceSelectorAdmissionDiagnostic(source, 'fresh-import-requires-clear'),
        { ready: false, status: 'Re-import career data', reason: 'admission:fresh-import-requires-clear' },
        'with no paused Board claim the old verdict stands',
      );
      assert.deepStrictEqual(
        sourceSelectorAdmissionDiagnostic(source, 'fresh-import-requires-clear', { heldByPausedBoardRun: true }),
        { ready: false, status: 'Held by paused Board run', reason: 'admission:fresh-import-requires-clear · recovery-claim:paused-board-scan' },
      );
      assert.strictEqual(
        sourceSelectorAdmissionDiagnostic(source, 'terminal-requires-fresh-input', { heldByPausedBoardRun: true }).status,
        'Re-import career data',
        'only the spent-input case the paused run explains is reworded',
      );
      const rows = paused => [{
        board: { id: 'board-1' }, scope: 'root', connectedIds: ['source-1'],
        resume: { version: 1, boardRunId: 'board-run', phase: 'searches', selectedSearchModuleIds: ['source-1'],
          activeSourceId: 'source-1', ...(paused ? { pausedByUser: true, autoResumeEligible: false } : {}) },
      }];
      const pausedClaims = recoveryClaimMap(rows(true)).get('root').get('source-1');
      assert(pausedClaims.length > 0 && pausedClaims.every(claim => claim.paused === true));
      const liveClaims = recoveryClaimMap(rows(false)).get('root').get('source-1');
      assert(liveClaims.length > 0 && liveClaims.every(claim => claim.paused === false),
        'a Board run that is still live is not reported as paused');
    },
  },
  {
    name: 'Every source admission kind the Board selector acts on gets its own diagnostic verdict, re-scrape due included',
    run() {
      const source = { id: 'source-1', data: { hubState: 'done' } };
      for (const kind of JOB_BOARD_DIAGNOSTIC_ADMISSION_KINDS) {
        if (kind === 'intermediate-or-setup' || kind === 'invalid') continue;
        const verdict = sourceSelectorAdmissionDiagnostic(source, kind);
        assert.notStrictEqual(verdict.status, 'Not reproducible', `${kind} fell through to the default verdict`);
      }
      assert.deepStrictEqual(sourceSelectorAdmissionDiagnostic(source, 'rescrape-terminal'), {
        ready: null,
        status: 'Search & combine (re-scrape due) passes admission',
        reason: 'live platform/location/verification checks not retained',
      });
    },
  },
];
