import assert from 'node:assert/strict';
import {
  jobSearchDateDiagnosticPatch,
  sanitizeJobSearchDateDiagnostics,
} from '../../shared/src/utils/jobSearchDateDiagnostics.js';
import { redactNodeForIssueReport } from '../../shared/src/utils/issueReportRedaction.js';
import { cloneNode } from '../../shared/src/utils/nodeFactory.js';
import { sanitizeNodesForSave } from '../../shared/src/utils/serializationUtils.js';
import { readFileSync } from 'node:fs';
import { buildMemberCoveragePatch, buildStagedCollectionPatch, isScanDateStallUnexpected, stalledMemberSources } from '../../apps/job-search/src/nodes/jobcoordinator/coverage.js';

const SNAPSHOT = 'a'.repeat(64);
const OLD = Date.UTC(2026, 9, 6, 5, 30);
const START = Date.UTC(2026, 9, 27, 10);
const END = START + 60_000;

// A Coordinator run commits each member the way a Job Search card used to commit itself, and
// records the date change in the member's saved history. These exercise that real commit.
const memberData = (extra = {}) => ({
  hubState: 'done', careerSnapshotId: SNAPSHOT, jobRunId: 'date-run',
  lastCompletedRunAt: OLD, lastSearchCoverageStartedAt: OLD - 60_000, ...extra,
});
const snapshot = { memberId: 'date-hub', careerSnapshotId: SNAPSHOT, enabledSourceIds: ['indeed', 'linkedin'], queries: ['a'], searchWindow: { startTimestamp: START } };
const stage = (extra = {}) => buildStagedCollectionPatch({
  runId: 'date-run', collectionStartedAt: START, collectionCompletedAt: END, completedSourceIds: ['indeed', 'linkedin'], ...extra,
}, { runId: 'date-run', careerSnapshotId: SNAPSHOT, participatingSourceIds: ['indeed', 'linkedin'] });
const commit = (data, staged, fullCollection) => buildMemberCoveragePatch({
  memberData: data, memberId: 'date-hub', snapshot, local: null,
  pending: staged.pendingSourceCoverage, completion: staged.pendingCollectionCompletion, fullCollection,
});

export default [
  {
    name: 'Job date diagnostics: a Coordinator commit moves a full collection\'s dates and records the change in the member\'s history',
    async run() {
      const staged = stage();
      assert.ok(staged.pendingCollectionCompletion, 'a full collection stages its completion');
      const patch = commit(memberData(), staged, true);
      assert.equal(patch.lastCompletedRunAt, END);
      assert.equal(patch.lastSearchCoverageStartedAt, START);
      const entry = patch.jobSearchDateDiagnostics.at(-1);
      assert.equal(entry.event, 'finalization');
      assert.equal(entry.reason, 'completion-committed');
      assert.equal(entry.previousCompletedAt, OLD);
      assert.equal(entry.nextCompletedAt, END);
      // Without a staged completion the dates stay put and the history says why.
      const missing = commit(memberData(), { pendingSourceCoverage: staged.pendingSourceCoverage, pendingCollectionCompletion: null }, true);
      assert.equal(missing.lastCompletedRunAt, undefined);
      assert.equal(missing.jobSearchDateDiagnostics.at(-1).reason, 'missing-pending-completion');
    },
  },
  {
    name: 'Job date diagnostics: a Coordinator commit records how the collection ended and when it ran',
    async run() {
      const full = commit(memberData(), stage(), true).jobSearchDateDiagnostics.at(-1);
      assert.equal(full.collectionDisposition, 'full');
      assert.equal(full.collectionStartedAt, START);
      assert.equal(full.collectionCompletedAt, END);
      const blocked = commit(memberData(), stage({ hasUnfinishedSources: true, completedSourceIds: ['indeed'] }), false)
        .jobSearchDateDiagnostics.at(-1);
      assert.equal(blocked.collectionDisposition, 'unfinished-sources');
      assert.equal(blocked.collectionStartedAt, START);
      assert.equal(blocked.collectionCompletedAt, END);
      const finished = commit(memberData(), stage({ collectionDisposition: 'user-finished-partial', completedSourceIds: ['indeed'] }), false)
        .jobSearchDateDiagnostics.at(-1);
      assert.equal(finished.collectionDisposition, 'user-finished-partial');
      // A run staged before the disposition was saved: a partial commit cannot tell which kind it was.
      const { collectionDisposition: _dropped, ...legacyPending } = stage({ hasUnfinishedSources: true }).pendingSourceCoverage;
      const legacy = commit(memberData(), { pendingSourceCoverage: legacyPending, pendingCollectionCompletion: null }, false)
        .jobSearchDateDiagnostics.at(-1);
      assert.equal(legacy.collectionDisposition, 'unknown');
      assert.equal(legacy.collectionCompletedAt, END, 'the staged times are still known');
      // A run staged as full that the commit treats as partial does not claim 'full'.
      const contradicted = commit(memberData(), stage(), false).jobSearchDateDiagnostics.at(-1);
      assert.equal(contradicted.reason, 'partial-collection');
      assert.equal(contradicted.collectionDisposition, 'unknown');
      assert.equal(contradicted.collectionCompletedAt, END);
      // A caller that knows the disposition is 'unknown' is not turned into 'full'.
      const explicit = jobSearchDateDiagnosticPatch({}, {
        event: 'finalization', reason: 'partial-collection', runId: 'r', searchResult: { collectionDisposition: 'unknown' },
      }).jobSearchDateDiagnostics.at(-1);
      assert.equal(explicit.collectionDisposition, 'unknown');
    },
  },
  {
    name: 'Job date diagnostics: a platform whose date will not move is reported before the commit, and a clean run reports nothing',
    async run() {
      const blocked = stage({ hasUnfinishedSources: true, completedSourceIds: ['indeed'], sourceQueryProgress: { linkedin: { finishedQueries: ['a'] } } });
      const stalled = stalledMemberSources({
        snapshots: [snapshot], locals: [], pending: blocked.pendingSourceCoverage, getMemberData: () => memberData(),
      });
      assert.deepEqual(stalled.map(entry => [entry.memberId, entry.sourceId]), [['date-hub', 'linkedin']]);
      const patch = commit(memberData(), blocked, false);
      assert.equal(patch.sourceCoverage.indeed.coverageStartedAt, START, 'the finished platform still moves');
      assert.deepEqual(patch.sourceQueryProgress.linkedin.finishedQueries, ['a'], 'and the blocked platform keeps the queries it finished');
      assert.equal(patch.lastCompletedRunAt, undefined, 'a partial collection never moves the member\'s date');
      assert.equal(patch.jobSearchDateDiagnostics.at(-1).reason, 'partial-collection');
      const clean = stage();
      assert.deepEqual(stalledMemberSources({
        snapshots: [snapshot], locals: [], pending: clean.pendingSourceCoverage, getMemberData: () => memberData(),
      }), []);
      // A member that left the run, or whose career snapshot was replaced, is not judged.
      assert.deepEqual(stalledMemberSources({
        snapshots: [snapshot], locals: [], pending: blocked.pendingSourceCoverage, getMemberData: () => memberData({ careerSnapshotId: 'b'.repeat(64) }),
      }), []);
    },
  },
  {
    name: 'Job date diagnostics: a Finish the person chose keeps unfinished dates without the bug-report popup; other finishes still raise it',
    async run() {
      // Finish with saved listings: the platforms not waited for are still reported as stalled...
      const finished = stage({ collectionDisposition: 'user-finished-partial', completedSourceIds: ['indeed'] });
      const stalled = stalledMemberSources({
        snapshots: [snapshot], locals: [], pending: finished.pendingSourceCoverage, getMemberData: () => memberData(),
      });
      assert.deepEqual(stalled.map(entry => entry.sourceId), ['linkedin']);
      // ...but that is the person's choice, not a defect.
      assert.equal(isScanDateStallUnexpected('user-finished-partial'), false);
      assert.equal(isScanDateStallUnexpected('collected'), true);
      assert.equal(isScanDateStallUnexpected('all-blocks-resolved'), true);
      const run = readFileSync(new URL('../../apps/job-search/src/nodes/jobcoordinator/useCoordinatorRun.js', import.meta.url), 'utf8');
      const finish = run.slice(run.indexOf('const finishRun = useCallback'), run.indexOf('finishRunRef.current = finishRun'));
      const keptAt = finish.indexOf('if (stalled.length > 0 && !isScanDateStallUnexpected(reason)) {');
      const errorAt = finish.indexOf('EventLogger.error(`[JobCoordinator][${id}] Scan date did not move run=${runId} reason=${reason}');
      const toastAt = finish.indexOf("dedupeKey: `job-scan-date-stalled:${id}:${runId}`");
      assert.ok(keptAt >= 0 && errorAt > keptAt && toastAt > errorAt, 'a user Finish branches away before the ERROR log and the popup');
      const keptBranch = finish.slice(keptAt, errorAt);
      assert.ok(keptBranch.includes('EventLogger.log(`[JobCoordinator][${id}] Scan date kept for unfinished platforms run=${runId} reason=${reason}'));
      assert.ok(!keptBranch.includes('addToast(') && !keptBranch.includes('EventLogger.error('), 'a user Finish raises no popup and no ERROR');
      assert.ok(finish.indexOf('commitMemberCoverage({') > toastAt, 'the commit still runs after either branch');
    },
  },
  {
    name: 'Job date diagnostics: partial finishes and a saved legacy Clear Scrape entry retain dates and diagnostic evidence across JSON reload',
    async run() {
      for (const input of [{ collectionDisposition: 'user-finished-partial' }, { hasUnfinishedSources: true }]) {
        const staged = stage(input);
        const before = { ...memberData(), ...commit(memberData(), staged, false) };
        assert.equal(before.lastCompletedRunAt, OLD);
        assert.equal(before.jobSearchDateDiagnostics.at(-1).reason, 'partial-collection');
        const node = { id: 'date-hub', type: 'jobhub', position: { x: 0, y: 0 }, data: before };
        // Clear Scrape is gone, but canvases saved by it keep the reason
        // 'clear-scrape' and its emptied results; both must still reload.
        node.data = { ...before, hubState: 'empty', scoredJobs: null, jobRunId: null, partialCollectionRunId: null,
          ...jobSearchDateDiagnosticPatch(before, { event: 'clear', reason: 'clear-scrape', runId: 'date-run' }) };
        const [reloaded] = JSON.parse(JSON.stringify(sanitizeNodesForSave([node])));
        assert.equal(reloaded.data.lastCompletedRunAt, OLD);
        assert.equal(reloaded.data.jobRunId, null);
        assert.equal(reloaded.data.partialCollectionRunId, null);
        assert.equal(reloaded.data.jobSearchDateDiagnostics.at(-1).reason, 'clear-scrape');
        assert.equal(cloneNode(reloaded).data.jobSearchDateDiagnostics, undefined);
      }
    },
  },
  {
    name: 'Job date diagnostics: history is bounded and redaction discards private text and malformed timestamps',
    run() {
      let data = { lastCompletedRunAt: OLD };
      for (let index = 0; index < 20; index++) {
        data = { ...data, ...jobSearchDateDiagnosticPatch(data, {
          event: 'clear', reason: 'clear-all', recordedAt: OLD + index,
        }) };
      }
      assert.equal(data.jobSearchDateDiagnostics.length, 8);
      const hostile = { ...data.jobSearchDateDiagnostics[0], runId: 'https://private.example/',
        previousCompletedAt: 'secret text', nextCompletedAt: Infinity, secret: 'private prose' };
      const node = redactNodeForIssueReport({ type: 'jobhub', data: { jobSearchDateDiagnostics: [hostile] } });
      assert.equal(node.data.jobSearchDateDiagnostics[0].runId, null);
      assert.equal(node.data.jobSearchDateDiagnostics[0].previousCompletedAt, null);
      assert.equal(node.data.jobSearchDateDiagnostics[0].nextCompletedAt, null);
      assert(!JSON.stringify(node).includes('private'));
      assert.deepEqual(sanitizeJobSearchDateDiagnostics([{ ...hostile, reason: 'private prose' }]), []);
    },
  },
];
