import { isLegacyUnscoredPlaceholder, isUnscoredPlaceholderCard } from '../../shared/src/utils/jobCardFilters.js';
import { deleteChildrenByHubId } from '../../shared/src/nodes/_shared/hubChildCleanup.js';
import { beginJobCardDisplayRemoval, isJobCardDisplayRemoval } from '../../shared/src/utils/jobCardRemovalIntent.js';
import fs from 'node:fs';
import assert from 'node:assert';
import { runInNewContext } from 'node:vm';
import { buildJobTreeNodes } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { carryBoardDeadSourceUrls } from '../../shared/src/utils/jobSourceLinks.js';
import { replaceBoardDisplayChildren } from '../../apps/job-board/src/nodes/jobboard/replaceBoardDisplayChildren.js';
import { claimRunningApplicationDocument, clearRunningApplicationDocument, getRunningApplicationDocument } from '../../shared/src/utils/applicationDocumentRuns.js';
import { carryBoardFilters, carryBoardTreeView, carryLookupsMadeDuringBuild, droppedShownCardReasons, reuseLiveBoardCards } from '../../apps/job-board/src/nodes/jobboard/carryBoardView.js';
import { hubCardFilter } from '../../shared/src/utils/jobCardFilters.js';
import { combineCommitMismatchReason } from '../../apps/job-board/src/nodes/jobboard/boardRecoveryNotice.js';
import { finalCountryCountsOf, finalSourceCountsOf } from '../../apps/job-board/src/nodes/jobboard/boardStageRerun.js';
import { attachProtectedCards, isProtectedJobCard } from '../../shared/src/utils/jobLocationConsolidation.js';
import { getConnectedJobSearchIds, normalizeJobBoardRecoveryTimestamp } from '../../shared/src/utils/jobBoardSearchSelection.js';
import { JOB_COMPENSATION_METHOD_VERSION } from '../../shared/src/utils/jobCompensationVersion.js';
import { resolveSalaryCareerSnapshotId } from '../../shared/src/utils/jobBoardCareerOverride.js';

import {
  boardHistoryAuthorityAvailable,
  jobSearchShownRunPatch,
  combineSourceRunEntry,
  describeReceiptMismatch,
  jobSearchOutcomeReceiptMatches,
} from '../../shared/src/utils/jobBoardSourceAdmission.js';
import { terminalJobSearchOutcome } from '../../shared/src/utils/jobBoardPausedSourceContinuation.js';
import { isJobSearchModuleNode } from '../../shared/src/utils/jobModuleLinks.js';
import { boardDeletedJobKeys, boardDeletionKeys, dropDeletedFromBuild, jobAndVariantKeys, officialPostingDeletionKey, splitBoardDeletedJobs } from '../../shared/src/utils/jobListingIdentity.js';
import { planJobCardDeletionCleanup } from '../../shared/src/utils/jobCardDeletionCleanup.js';
import { discardDeletedJobAnalysisSnapshots } from '../../shared/src/utils/canvasInteractions.js';

function readNodeSource() {
  return fs.readFileSync(
    new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url),
    'utf8',
  );
}

function scoredJob(title, matchScore) {
  return {
    title,
    company: 'Example',
    url: `https://jobs.example.test/${encodeURIComponent(title.replace(/\s+/g, '-').toLowerCase())}`,
    matchScore,
  };
}

function buildLiveModule(source, id) {
  const outcome = terminalJobSearchOutcome(source);
  return { id, ...outcome };
}

const modernSource = () => ({
  type: 'jobhub',
  data: {
    hubState: 'done',
    jobRunId: 'run-1',
    resultDisposition: 'scored',
    scoredJobs: [scoredJob('Modern One', 88), scoredJob('Modern Two', 82)],
  },
});

const legacyPositiveSource = () => ({
  type: 'jobhub',
  data: {
    hubState: 'done',
    resultDisposition: 'scored',
    scoredJobs: [scoredJob('Legacy Positive', 71)],
  },
});

const bareLegacySource = () => ({
  type: 'jobhub',
  data: {
    hubState: 'done',
    scoredJobs: [scoredJob('Bare Legacy', 66)],
  },
});

// Execute the real post-provider Combine transaction with a delayed history IPC
// and delayed React Flow deletion. The extraction keeps the regression on the
// component's actual await/commit ordering, without live providers or React UI.
async function startCombineCommitFixture({ unmatchedProtected = false, droppedBelowThreshold = false } = {}) {
  const source = readNodeSource();
  const start = source.indexOf('      // Prepare, but do not consume, the durable seen-history capability');
  const end = source.indexOf('\n    } catch (err) {', start);
  assert(start >= 0 && end > start, 'the production Combine commit tail must be available');
  let releaseHistory;
  let enteredHistory;
  const historyStarted = new Promise(resolve => { enteredHistory = resolve; });
  const historyGate = new Promise(resolve => { releaseHistory = resolve; });
  let releaseDeletion;
  const deletionGate = new Promise(resolve => { releaseDeletion = resolve; });
  const calls = { clear: [], appended: [], history: [], completed: [], toasts: [], logs: [] };
  const job = { ...scoredJob('Synthetic protected job', 80), source: 'example', reuseCardId: 'protected-card' };
  const secondJob = { ...scoredJob('Synthetic current job', 70), source: 'example', ...(droppedBelowThreshold ? { listingStreamKey: 'key-current' } : {}) };
  const protectedCard = { id: 'protected-card', type: 'jobcard', position: { x: 200, y: 300 }, data: {
    hubId: 'board', ...job, localApplication: { status: 'running', authorityId: 'application-1' }, additionalNotes: 'initial notes',
  } };
  const oldCard = { id: 'old-card', type: 'jobcard', data: { hubId: 'board', ...secondJob } };
  const board = { id: 'board', type: 'jobboard', position: { x: 0, y: 0 }, data: { hubState: 'done', resultCount: 2 } };
  let nodes = [board, protectedCard, oldCard, { id: 'old-group', type: 'jobgroup', data: { hubId: 'board' } }];
  let edges = [{ id: 'old-edge', source: 'old-group', target: protectedCard.id }];
  const module = {
    id: 'search', runId: 'run-1', resultDisposition: 'scored', legacyPositiveResult: false,
    fingerprint: 'source-fingerprint', careerSnapshotId: 'snapshot-1', operationAuthority: { operationId: 'operation-1' },
  };
  const liveInputs = { all: [module], completed: [module] };
  const inputSignature = completed => completed.map(item => `${item.id}:${item.fingerprint}`).join('|');
  const pendingDeletionIds = new Set();
  const exactSourceRunsAtCombine = [combineSourceRunEntry(module)];
  const updateGlobal = (nodeId, update) => {
    nodes = nodes.map(node => {
      if (node.id !== nodeId) return node;
      const patch = typeof update === 'function' ? update(node) : update;
      return patch ? { ...node, data: { ...node.data, ...patch } } : node;
    });
  };
  // droppedBelowThreshold: an automatic Combine whose record now keeps the shown card's listing below 70.
  const attached = attachProtectedCards(droppedBelowThreshold ? [job] : unmatchedProtected ? [secondJob] : [job, secondJob], [protectedCard]);
  const union = attached.jobs.concat(attached.unmatchedProtected);
  const env = {
    id: 'board', canvasFilePath: '/tmp/synthetic-board.json', union, completedAtCombine: [{ ...module, hiddenKeys: droppedBelowThreshold ? ['key-current'] : [] }],
    options: droppedBelowThreshold ? { fromListingStream: true } : {}, droppedShownCardReasons,
    readyAtCombine: [{ ...module, scoredJobs: [job] }], jobArrays: [[job]], rowsBeforeResearch: union,
    deletedSplit: { removed: [] }, officialDeletedSplit: { removed: [] }, droppedRowKeys: new Set(),
    protectedBoardCards: [protectedCard], sigAtCombine: inputSignature([module]), cardsSigAtCombine: 'cards:' + inputSignature([module]), expectedSourceRuns: null,
    exactSourceRunsAtCombine, sourceRunsAtCombine: exactSourceRunsAtCombine, dismissedJobKeysAtCombine: [], deletedOriginIdsAtCombine: [],
    boardDeletedJobKeys, dropDeletedFromBuild,
    manualAiRunId: 'board-manual-run', combineToken: Symbol('combine'), combineStartedAt: 1,
    bucketTree: { roles: [{ name: 'Synthetic role', jobIndices: union.map((_job, index) => index) }] }, reserveRows: [], mergeStats: {}, perModule: [], locationStats: {},
    carriedJobsAtCombine: () => 0,
    getNode: nodeId => nodes.find(node => node.id === nodeId), getNodes: () => nodes, getEdges: () => edges,
    setNodes: update => { nodes = typeof update === 'function' ? update(nodes) : update; }, updateGlobal,
    cancelled: () => false, liveCombineInputs: () => liveInputs, boardInputSignature: inputSignature,
    getConnectedJobSearchIds, isJobSearchModuleNode, resolveSalaryCareerSnapshotId, JOB_COMPENSATION_METHOD_VERSION, salaryCareerAtCombine: { careerSnapshotId: null },
    isJobWorkflowDeletionPending: nodeId => pendingDeletionIds.has(nodeId),
    selectedRunsMatchExpected: () => true,
    combineInputsMatchExpected: (modules, expected) => modules.length === expected.length
      && expected.every(entry => jobSearchOutcomeReceiptMatches(modules.find(item => item.id === entry.sourceId), entry)),
    combineCommitMismatchReason, describeReceiptMismatch, boardHistoryAuthorityAvailable, isProtectedJobCard, jobSearchShownRunPatch,
    normalizeJobBoardRecoveryTimestamp, buildJobTreeNodes, replaceBoardDisplayChildren, carryBoardDeadSourceUrls, finalSourceCountsOf, finalCountryCountsOf,
    carryBoardFilters, carryBoardTreeView, carryLookupsMadeDuringBuild, getRunningApplicationDocument, existingBoardCards: [protectedCard, oldCard], reuseLiveBoardCards, hubCardFilter, isJobBoardStreamRunId: runId => String(runId).startsWith('stream:'),
    keepCompletedSnapshotDuringActiveSearch: () => true, hideBoardChildren() {},
    autoResumedManualAiRunRef: { current: 'board-manual-run' }, committedCombineRef: { current: null }, deletedThroughCombineRef: { current: [] }, reserveListingKeysRef: { current: null },
    committedCombineManualAiRunIdsRef: { current: new Set() }, rememberBoundedRunId: (set, runId) => set.add(runId),
    setFinalizingCommittedCombine() {}, recordCombineStage() {}, markBoardPreferencesCombined() {}, fitView() {},
    // Seen recording (cards and the listings kept below 70) is the Board's own closure; board-hide-below-threshold.js tests it.
    recordBoardListingsSeen: async () => {},
    completeManualAiRun: async (runId, options) => { calls.completed.push({ runId, options }); },
    addToast: toast => calls.toasts.push(toast), EventLogger: { log: line => calls.logs.push(line), error() {} },
    document: { dispatchEvent() {} }, CustomEvent: class {}, requestAnimationFrame: callback => callback(),
    addElementsGlobally: (_id, addedNodes, addedEdges) => {
      calls.appended.push(addedNodes.map(node => node.id)); nodes = nodes.concat(addedNodes); edges = edges.concat(addedEdges);
    },
    clearBoardChildren: options => deleteChildrenByHubId({
      getNodes: () => nodes, getEdges: () => edges, hubId: 'board', childTypes: ['jobcard', 'jobgroup'], displayReplacement: true,
      ...options,
      deleteElements: async request => {
        calls.clear.push(request);
        // React Flow captures matching ids before its onBeforeDelete await,
        // then applies remove changes by id after that callback resolves.
        const removedNodeIds = new Set(request.nodes.map(node => node.id));
        const removedEdgeIds = new Set(request.edges.map(edge => edge.id));
        await deletionGate;
        nodes = nodes.filter(node => !removedNodeIds.has(node.id));
        edges = edges.filter(edge => !removedEdgeIds.has(edge.id));
        return { deletedNodes: [...removedNodeIds].map(id => ({ id })), deletedEdges: [] };
      },
    }),
    isUnscoredPlaceholderCard, isLegacyUnscoredPlaceholder,
    boardResearch: { removed: 0, jobs: union },
    researchRemovedLookups: null,
    window: { electronAPI: {
      prepareBoardJobsHistory: async () => { enteredHistory(); return historyGate; },
      appendJobsHistory: async args => { calls.history.push(args); return { success: true }; },
    } },
  };
  const execution = runInNewContext(`(async () => { ${source.slice(start, end)} })()`, env);
  await historyStarted;
  return {
    env, execution, calls, liveInputs, pendingDeletionIds, updateGlobal, getNodes: () => nodes, getEdges: () => edges,
    releaseHistory: () => releaseHistory({ success: true, historyToken: 'synthetic-history-token' }),
    releaseDeletion,
  };
}

export default [
  {
    name: 'Board final display fence rechecks source identity, connections, locks, deletion and cancellation after history IPC',
    async run() {
      const cases = [
        ['changed score fingerprint', fixture => { fixture.liveInputs.completed[0].fingerprint = 'changed'; }, 'superseded'],
        ['changed source run', fixture => { fixture.liveInputs.completed[0].runId = 'run-2'; }, 'superseded'],
        ['changed Board salary career data', fixture => fixture.updateGlobal('board', {
          jobBoardCareerOverride: { version: 1, approved: { careerSnapshotId: 'a'.repeat(64),
            generation: 'job-board-career:board:1', fileNames: ['career.md'], approvedAt: 1, profileFingerprint: null }, pending: null, retirePending: [] },
        }), 'superseded'],
        ['disconnected source', fixture => { fixture.liveInputs.completed = []; fixture.liveInputs.all = []; }, 'superseded'],
        ['locked Board', fixture => fixture.updateGlobal('board', { locked: true }), 'not-ready'],
        ['deletion pending', fixture => fixture.pendingDeletionIds.add('search'), 'cancelled'],
        ['cancelled operation', fixture => { fixture.env.cancelled = () => true; }, 'cancelled'],
        ['newly queued application on a card no row belongs to', fixture => fixture.env.setNodes(nodes => nodes.concat({ id: 'stray-card', type: 'jobcard', position: { x: 0, y: 0 },
          data: { hubId: 'board', title: 'Unrelated', company: 'Elsewhere', url: 'https://example.com/unrelated', localApplication: { status: 'queued' } } })), 'superseded'],
        ['dismissed protected card', fixture => fixture.env.setNodes(nodes => nodes.filter(node => node.id !== 'protected-card')), 'superseded'],
      ];
      for (const [label, mutate, expected] of cases) {
        const fixture = await startCombineCommitFixture();
        assert.equal(fixture.calls.clear.length, 0, 'history preflight must finish before any visible mutation');
        mutate(fixture);
        fixture.releaseHistory();
        const outcome = await fixture.execution;
        assert.equal(outcome.status, expected, label);
        assert.equal(fixture.calls.clear.length, 0, `${label} must leave the previous cascade intact`);
        assert.equal(fixture.calls.appended.length, 0, `${label} cannot append obsolete cards`);
        assert.equal(fixture.calls.history.length, 0, `${label} cannot record undisplayed results as seen`);
        fixture.releaseDeletion();
      }
    },
  },
  {
    name: 'An automatic Combine that drops a shown card logs how many and why, by fixed reason',
    async run() {
      const fixture = await startCombineCommitFixture({ droppedBelowThreshold: true });
      fixture.releaseHistory();
      assert.equal((await fixture.execution).status, 'completed');
      fixture.releaseDeletion();
      const lines = fixture.calls.logs.filter(line => line.startsWith('[JobBoard] combine dropped'));
      assert.deepEqual(lines, ['[JobBoard] combine dropped 1 shown card(s) id=board belowThreshold=1 filtered=0 withdrawnOrNotInRecord=0 researchRemoved=0 deleted=0 merged=0']);
      assert(!lines[0].includes('Synthetic') && !lines[0].includes('old-card') && !lines[0].includes('key-current'), 'no listing text or card ids');
      // A rebuild the person pressed, or one that keeps every shown card, adds no such line.
      const kept = await startCombineCommitFixture();
      kept.releaseHistory();
      assert.equal((await kept.execution).status, 'completed');
      kept.releaseDeletion();
      assert(!kept.calls.logs.some(line => line.startsWith('[JobBoard] combine dropped')));
    },
  },
  {
    name: 'Board delayed display deletion retains matched and unmatched application ids with their latest state',
    async run() {
      for (const unmatchedProtected of [false, true]) {
        const fixture = await startCombineCommitFixture({ unmatchedProtected });
        const latestApplication = { status: 'saved', authorityId: 'application-1', folderPath: '/tmp/synthetic-bundle' };
        fixture.updateGlobal('protected-card', { localApplication: latestApplication, additionalNotes: 'new notes saved during preflight' });
        fixture.releaseHistory();
        assert.equal((await fixture.execution).status, 'completed');
        assert.equal(fixture.getNodes().find(node => node.id === 'board').data.salaryMethodVersion, JOB_COMPENSATION_METHOD_VERSION, 'only a successful board publication records the refreshed salary method');
        assert.equal(fixture.calls.clear.length, 1);
        const deletion = fixture.calls.clear[0];
        assert(!deletion.nodes.some(node => node.id === 'protected-card'), 'the retained card must never enter the deletion lifecycle');
        assert(deletion.nodes.some(node => node.id === 'old-group'), 'old groups still use the normal deletion lifecycle');
        assert(!deletion.nodes.some(node => node.id === 'old-card'), 'a card whose listing is still shown is kept, not made again');
        assert(deletion.edges.some(edge => edge.id === 'old-edge'), 'old hierarchy edges attached to retained cards must still retire');
        assert(!fixture.calls.appended.flat().includes('protected-card'), 'the retained id cannot be appended a second time');
        assert.strictEqual(fixture.getNodes().find(node => node.id === 'protected-card').data.localApplication, latestApplication,
          'a bundle saved during preflight must stay linked before old deletion settles');
        const queuedApplication = { ...latestApplication, status: 'saved', updatedAt: 2 };
        fixture.updateGlobal('protected-card', { localApplication: queuedApplication });
        fixture.releaseDeletion();
        await new Promise(resolve => setImmediate(resolve));
        const retained = fixture.getNodes().filter(node => node.id === 'protected-card');
        assert.equal(retained.length, 1, 'late React Flow removal must leave exactly one retained card');
        assert.strictEqual(retained[0].data.localApplication, queuedApplication, 'a bundle saved during preflight must stay linked');
        assert.equal(retained[0].data.additionalNotes, 'new notes saved during preflight');
        assert(!fixture.getNodes().some(node => node.id === 'old-group'));
        assert.equal(fixture.getNodes().filter(node => node.id === 'old-card').length, 1);
        assert(!fixture.getEdges().some(edge => edge.id === 'old-edge'));
        assert(fixture.getEdges().some(edge => edge.target === 'protected-card'), 'the new hierarchy must reference the retained card');
        assert.equal(fixture.calls.history.length, 1, 'only the successfully displayed replacement records seen history');
      }
    },
  },
  {
    name: 'Board build keeps a card whose Generate started meanwhile, with the posting that Generate found',
    async run() {
      for (const hasRow of [true, false]) {
        const fixture = await startCombineCommitFixture();
        const cardId = hasRow ? 'old-card' : 'stray-card';
        if (!hasRow) fixture.env.setNodes(nodes => nodes.concat({ id: cardId, type: 'jobcard', position: { x: 0, y: 0 },
          data: { hubId: 'board', title: 'Unrelated', company: 'Elsewhere', url: 'https://example.com/unrelated' } }));
        const found = { level: 'L1', outcome: 'found', employer: 'Found During Build' };
        claimRunningApplicationDocument(cardId, 'resume');
        try {
          fixture.updateGlobal(cardId, { officialPosting: found, postedBy: 'Poster' });
          fixture.releaseHistory();
          assert.equal((await fixture.execution).status, hasRow ? 'completed' : 'superseded');
          fixture.releaseDeletion();
          await new Promise(resolve => setImmediate(resolve));
          const card = fixture.getNodes().find(node => node.id === cardId);
          assert.deepEqual([card.data.officialPosting, card.data.postedBy], [found, 'Poster'], 'the row read at build start must not overwrite the newer check');
        } finally { clearRunningApplicationDocument(cardId); }
      }
    },
  },
  {
    name: 'history source deletion: only deleting a Job Search finalizes its provisional display receipts',
    async run() {
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
      const calls = [];
      Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: {
        finalizeDisplayedJobHistory: async args => { calls.push(args); return { success: true }; },
        discardJobAnalysisSnapshot: async () => ({ success: true, ok: true }),
      } } });
      try {
        discardDeletedJobAnalysisSnapshots([{ id: 'board', type: 'jobboard' }, { id: 'tree', type: 'jobgroup' }, { id: 'card', type: 'jobcard' }], '/tmp/synthetic-canvas.json');
        assert.equal(calls.length, 0, 'board/tree/card deletion cannot finalize history');
        discardDeletedJobAnalysisSnapshots([{ id: 'search', type: 'jobhub', data: {} }], '/tmp/synthetic-canvas.json');
        assert.deepEqual(calls, [{ canvasFilePath: '/tmp/synthetic-canvas.json', nodeId: 'search' }], 'source deletion finalizes exactly its own owner');
        await Promise.resolve();
      } finally {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else delete globalThis.window;
      }
    },
  },
  {
    name: 'Board recombine display replacement never records its old cards as deleted; a user deletion is recorded',
    run: async () => {
      const board = { id: 'board', type: 'jobboard', data: { dismissedJobKeys: ['u:https://example.test/previously-dismissed'] } };
      const card = { id: 'replace-card', type: 'jobcard', data: { hubId: 'board', ...scoredJob('Retained posting', 77) } };
      const ordinary = { id: 'user-card', type: 'jobcard', data: { hubId: 'board', ...scoredJob('User dismissed posting', 60) } };
      let replacementUpdates;
      await deleteChildrenByHubId({
        getNodes: () => [board, card], getEdges: () => [], hubId: 'board', childTypes: ['jobcard'], displayReplacement: true,
        deleteElements: async () => {
          await Promise.resolve();
          assert(isJobCardDisplayRemoval(card.id), 'intent must survive React Flow asynchronous callbacks');
          const deletedNodes = [card, ordinary].filter(node => !isJobCardDisplayRemoval(node.id));
          replacementUpdates = planJobCardDeletionCleanup(deletedNodes, [board], () => board).boardUpdates;
        },
      });
      assert(!isJobCardDisplayRemoval(card.id), 'successful deletion must release its exact intent');
      const keys = replacementUpdates[0].stats.dismissedJobKeys;
      assert(jobAndVariantKeys(card.data).every(key => !keys.includes(key)), 'replacing a scored card must not poison later combines');
      assert.deepEqual(keys, ['u:https://example.test/previously-dismissed', ...jobAndVariantKeys(ordinary.data)],
        'only the card the user deleted joins the listings already saved as deleted');
      const realDismissal = planJobCardDeletionCleanup([card], [board], () => board).boardUpdates[0].stats.dismissedJobKeys;
      assert(jobAndVariantKeys(card.data).every(key => realDismissal.includes(key)), 'a later real user deletion is remembered');
      const hook = fs.readFileSync(new URL('../../shared/src/hooks/useCanvasOSDeletion.js', import.meta.url), 'utf8');
      assert(hook.includes('requestedDeletedNodes.filter(node => !isJobCardDisplayRemoval(node?.id))'), 'the actual deletion lifecycle must classify programmatic replacements before cancellation and dismissal bookkeeping');
      assert(readNodeSource().includes('displayReplacement: true,'), 'Board cleanup must explicitly identify a display replacement; ordinary hub deletion stays destructive');
    },
  },
  {
    name: 'Board display removal intents release on failed or refused deletion and preserve overlapping owners',
    run: async () => {
      const card = { id: 'overlap-card', type: 'jobcard', data: { hubId: 'board' } };
      const first = beginJobCardDisplayRemoval([card]); const second = beginJobCardDisplayRemoval([card]);
      first(); assert(isJobCardDisplayRemoval(card.id), 'one owner must not release another pending replacement');
      second(); assert(!isJobCardDisplayRemoval(card.id));
      await deleteChildrenByHubId({ getNodes: () => [card], getEdges: () => [], hubId: 'board', childTypes: ['jobcard'], deleteElements: async () => {
        assert(!isJobCardDisplayRemoval(card.id), 'ordinary hub cleanup must retain its original deletion and cancellation semantics');
      } });
      for (const deletion of [() => { throw new Error('refused'); }, async () => { throw new Error('rejected'); }, async () => ({ deletedNodes: [] })]) {
        try { await deleteChildrenByHubId({ getNodes: () => [card], getEdges: () => [], hubId: 'board', childTypes: ['jobcard'], displayReplacement: true, deleteElements: deletion }); } catch { /* expected refusal */ }
        assert(!isJobCardDisplayRemoval(card.id), 'failed or empty deletion must not suppress a later user dismissal');
      }
    },
  },
  {
    name: 'job listing history keeps query-based requisitions and opaque path case distinct',
    run: () => {
      const key = url => jobAndVariantKeys({ url })[0];
      for (const parameter of ['jid', 'gh_jid', 'jobId', 'jobid', 'job_id', 'requisitionId', 'reqId']) {
        const first = `https://employer.example/jobs?${parameter}=ABC123&utm_source=one`;
        const replay = `https://www.employer.example/jobs?utm_source=two&${parameter}=ABC123`;
        const distinct = `https://employer.example/jobs?${parameter}=DEF456`;
        assert.equal(key(first), key(replay), `${parameter} ignores session noise`);
        assert.notEqual(key(first), key(distinct), `${parameter} retains separate requisitions on a shared path`);
      }
      assert.notEqual(key('https://employer.example/jobs/AbC'), key('https://employer.example/jobs/abc'),
        'case-sensitive listing paths cannot suppress a different requisition');
      assert.notEqual(key('https://employer.example/jobs?jobId=AbC'), key('https://employer.example/jobs?jobId=abc'),
        'opaque employer listing ids retain their case');
      const legacy = 'https://www.google.com/webhp#htidocid=ABC123&htiq=engineer';
      const current = 'https://google.com/search?q=engineer&htidocid=ABC123';
      const other = 'https://www.google.com/webhp#htidocid=DEF456&htiq=engineer';
      assert.equal(key(legacy), key(current), 'the shared Google parser recognizes a saved legacy fragment id');
      assert.notEqual(key(legacy), key(other), 'distinct legacy fragment cards cannot collapse through /webhp');
      assert.notEqual(key('https://employer.example/webhp#htidocid=ABC123'), key(current),
        'only genuine Google URLs share Google document identities');
    },
  },
  {
    name: 'a card the user deleted stays off the Board at the next Combine, with every posting it stood for',
    run: () => {
      const second = { title: 'Second', company: 'Example', url: 'https://example.test/second',
        postingVariants: [{ url: 'https://example.test/second' }, { url: 'https://example.test/second-sf' }] };
      const board = { id: 'board', type: 'jobboard', data: { dismissedJobKeys: [] } };
      const card = { id: 'card', type: 'jobcard', data: { hubId: 'board', ...second } };
      const { boardUpdates } = planJobCardDeletionCleanup([card], [board], () => board);
      const keys = boardUpdates[0].stats.dismissedJobKeys;
      assert.deepEqual(keys, ['u:https://example.test/second', 'u:https://example.test/second-sf'],
        'deleting a consolidated card remembers every posting it stood for');
      const first = { title: 'First', company: 'Example', url: 'https://example.test/first' };
      const variantRow = { title: 'Second', company: 'Example', url: 'https://example.test/second-sf' };
      // A later Combine leaves the deleted listing out, whichever posting the Search saved.
      const split = splitBoardDeletedJobs([first, variantRow], boardDeletedJobKeys(keys, []));
      assert.deepEqual(split.kept, [first]);
      assert.deepEqual(split.removed, [variantRow]);
      // A listing that still has a card on the Board is never treated as deleted.
      const liveAgain = boardDeletedJobKeys(keys, [{ type: 'jobcard', data: variantRow }]);
      assert.deepEqual(liveAgain, ['u:https://example.test/second']);
      assert.deepEqual(splitBoardDeletedJobs([first, variantRow], liveAgain).removed, []);
      assert.deepEqual(splitBoardDeletedJobs([first], []).kept, [first]);
      const boardSource = readNodeSource();
      assert(boardSource.includes('boardDeletedJobKeys(getNode(id)?.data?.dismissedJobKeys, existingBoardCards)'),
        'Combine reads the listings the user deleted from this Board');
      assert(!boardSource.includes('dismissedJobKeys: dismissedJobKeysAtCombine'),
        'a Combine commit leaves the saved list alone, so a card deleted while it ran is still remembered');
    },
  },
  {
    name: 'a card deleted from the Board also deletes other rows that resolve to the same employer posting',
    run: () => {
      const sourceUrl = 'https://job-boards.greenhouse.io/acme/jobs/123';
      const board = { id: 'board', type: 'jobboard', data: { dismissedJobKeys: [] } };
      const glassdoor = { title: 'Engineer', company: 'Acme', source: 'glassdoor', url: 'https://glassdoor.test/job/1',
        officialPosting: { outcome: 'found', sourceUrl } };
      const card = { id: 'card', type: 'jobcard', data: { hubId: 'board', ...glassdoor } };
      const keys = planJobCardDeletionCleanup([card], [board], () => board).boardUpdates[0].stats.dismissedJobKeys;
      // (a) the employer posting is remembered
      assert.deepEqual(keys.filter(key => key.startsWith('official:')), [`official:${sourceUrl}`]);
      assert.equal(officialPostingDeletionKey(glassdoor), `official:${sourceUrl}`);
      // (b) another site's row for the same employer posting is left out
      const indeed = { title: 'Software Engineer II', company: 'Acme Corp', source: 'indeed', url: 'https://indeed.test/viewjob?jk=abc',
        officialPosting: { outcome: 'link-only', sourceUrl } };
      const split = splitBoardDeletedJobs([indeed], boardDeletedJobKeys(keys, []));
      assert.deepEqual(split.removed, [indeed]);
      assert.deepEqual(split.kept, []);
      // (c) a row whose lookup did not find the posting is kept
      const notFound = { ...indeed, officialPosting: { outcome: 'not-found', sourceUrl } };
      assert.deepEqual(splitBoardDeletedJobs([notFound], boardDeletedJobKeys(keys, [])).kept, [notFound]);
      assert.equal(officialPostingDeletionKey(notFound), '');
      assert.equal(officialPostingDeletionKey({ officialPosting: { outcome: 'found', sourceUrl: '' } }), '');
      assert.equal(officialPostingDeletionKey({ officialPosting: { outcome: 'found' } }), '');
      assert.equal(officialPostingDeletionKey({}), '');
      // (d) a live card with the same employer posting keeps the row
      const live = { type: 'jobcard', data: { ...indeed } };
      const liveKeys = boardDeletedJobKeys(keys, [live]);
      assert(!liveKeys.includes(`official:${sourceUrl}`), 'a live card un-deletes the employer posting key');
      assert.deepEqual(splitBoardDeletedJobs([indeed], liveKeys).removed, []);
      // (e) seen-history keys do not carry the employer posting
      assert.equal(jobAndVariantKeys(glassdoor).some(key => key.startsWith('official:')), false);
      assert.equal(boardDeletionKeys(glassdoor).includes(`official:${sourceUrl}`), true);
      const boardSource = readNodeSource();
      const researchAt = boardSource.indexOf('union = boardResearch.jobs;');
      const reapplyAt = boardSource.indexOf('splitBoardDeletedJobs(union, dismissedJobKeysAtCombine)', researchAt);
      assert(researchAt > 0 && reapplyAt > researchAt,
        'Combine leaves out rows that share a deleted card\'s employer posting once research has resolved it');
    },
  },
  {
    name: 'a card deleted while a rebuild runs is not made again by it',
    async run() {
      const fixture = await startCombineCommitFixture();
      const oldCard = fixture.getNodes().find(node => node.id === 'old-card');
      fixture.env.setNodes(nodes => nodes.filter(node => node.id !== 'old-card'));
      fixture.updateGlobal('board', { dismissedJobKeys: jobAndVariantKeys(oldCard.data) });
      fixture.releaseHistory();
      assert.equal((await fixture.execution).status, 'completed');
      fixture.releaseDeletion();
      await new Promise(resolve => setImmediate(resolve));
      const cards = fixture.getNodes().filter(node => node.type === 'jobcard');
      assert.deepEqual(cards.map(card => card.data.title), ['Synthetic protected job']);
      assert.equal(fixture.getNodes().find(node => node.id === 'board').data.resultCount, 1);
      const rows = ['a', 'b', 'c'].map(name => ({ title: name, company: 'x', url: `https://example.test/${name}` }));
      const tree = { salaryRanges: [], roles: [{ name: 'one', jobIndices: [1] }, { name: 'two', jobIndices: [2, 0] }] };
      const dropped = dropDeletedFromBuild(rows, tree, ['u:https://example.test/b']);
      assert.deepEqual(dropped.bucketTree.roles, [{ name: 'two', jobIndices: [1, 0] }]);
      assert.deepEqual(dropped.rows.map(row => row.title), ['a', 'c']);
      const merged = [{ ...rows[0], postingVariants: [{ url: rows[0].url }, { url: rows[1].url }] }, rows[2]];
      assert.equal(dropDeletedFromBuild(merged, tree, ['u:https://example.test/b']).usable, false,
        'a row that also stands for a posting the user did not delete is built again, not lost');
      assert.equal(dropDeletedFromBuild(merged, tree, ['u:https://example.test/a', 'u:https://example.test/b']).usable, true);
      assert.equal(dropDeletedFromBuild(rows, tree, rows.map(row => jobAndVariantKeys(row)[0])).usable, false);
    },
  },
  {
    name: 'a deleted card stays deleted when its listing later gets a different link',
    run: () => {
      const board = { id: 'board', type: 'jobboard', data: {} };
      const card = { id: 'card', type: 'jobcard', data: { hubId: 'board', title: 'T', company: 'C', listingStreamKey: 'k1', url: 'https://www.google.com/search?htidocid=abc' } };
      const keys = planJobCardDeletionCleanup([card], [board], () => board).boardUpdates[0].stats.dismissedJobKeys;
      const relinked = { title: 'T', company: 'C', listingStreamKey: 'k1', url: 'https://employer.test/jobs/1' };
      assert.deepEqual(splitBoardDeletedJobs([relinked], keys).removed, [relinked]);
      assert.deepEqual(splitBoardDeletedJobs([{ ...relinked, listingStreamKey: 'k2' }], keys).removed, []);
    },
  },
  {
    name: 'a deleted job stays off when another site lists it, and deleting a duplicate keeps the card that was kept',
    run: () => {
      const text = Array.from({ length: 300 }, (_, n) => `word${(n * 7919) % 251} item${n}`).join(' ');
      const base = { title: 'Software Engineer', company: 'Acme, Inc.', location: 'Austin, TX', source: 'indeed', url: 'https://indeed.test/1', snippet: text };
      const copy = { ...base, company: 'Acme', location: 'Austin, TX 78701', source: 'linkedin', url: 'https://linkedin.test/9', snippet: `${text} #LI-Remote Apply now.` };
      const board = { id: 'board', type: 'jobboard', data: {} };
      const node = data => ({ id: data.url, type: 'jobcard', data: { hubId: 'board', ...data } });
      const keys = planJobCardDeletionCleanup([node(base)], [board], () => board).boardUpdates[0].stats.dismissedJobKeys;
      const left = job => splitBoardDeletedJobs([job], boardDeletedJobKeys(keys, [])).removed.length === 1;
      assert.equal(left(copy), true);
      const different = { ...copy, snippet: Array.from({ length: 300 }, (_, n) => `other${n} thing${n % 17}`).join(' ') };
      for (const [why, job] of [
        ['another description', different], ['another title', { ...copy, title: 'Senior Software Engineer' }],
        ['another company', { ...copy, company: 'Apex' }], ['another city', { ...copy, location: 'Dallas, TX' }],
        ['the same city name in another state', { ...copy, location: 'Austin, MN' }], ['no location', { ...copy, location: '' }],
        ['a short teaser', { ...copy, snippet: 'Great job.' }], ['a new listing on the same site', { ...copy, source: 'indeed' }],
      ]) assert.equal(left(job), false, why);
      // The person deleted the Indeed duplicate and kept the LinkedIn card.
      assert.deepEqual(splitBoardDeletedJobs([base, copy], boardDeletedJobKeys(keys, [node(copy)])).kept, [copy]);
      // Undo: the deleted card is back, so its copy is not blocked either.
      assert.deepEqual(boardDeletedJobKeys(keys, [node(base)]), []);
      // A multi-location card blocks copies at each of its locations.
      const multi = { ...base, location: 'Multiple locations', postingVariants: [{ location: 'Austin, TX', url: 'https://indeed.test/1', source: 'indeed' }, { location: 'Dallas, TX', url: 'https://indeed.test/2', source: 'indeed' }] };
      const multiKeys = planJobCardDeletionCleanup([node(multi)], [board], () => board).boardUpdates[0].stats.dismissedJobKeys;
      assert.equal(splitBoardDeletedJobs([{ ...copy, location: 'Dallas, TX' }], multiKeys).removed.length, 1);
    },
  },
  {
    name: 'legacy Board sources can display without a protected seen-history write',
    run: () => {
      const protectedSource = {
        runId: 'run-1',
        careerSnapshotId: 'snapshot-1',
        operationAuthority: { operationId: 'operation-1' },
      };
      assert(boardHistoryAuthorityAvailable([protectedSource]) === true,
        'complete modern source receipts must use host-validated history admission');
      assert(boardHistoryAuthorityAvailable([protectedSource, { ...protectedSource, operationAuthority: null }]) === false,
        'one legacy source must make the mixed Board skip protected seen-history recording');
      assert(boardHistoryAuthorityAvailable([protectedSource, { ...protectedSource, runId: null }]) === false,
        'run-less saved results must not claim exact history authority');
      assert(boardHistoryAuthorityAvailable([protectedSource, { ...protectedSource, operationAuthority: 'invalid' }]) === true,
        'a present but malformed receipt must reach host validation instead of taking the legacy fallback');
    },
  },
  {
    name: 'combine source run entry round-trips modern, displaced legacy, and bare legacy receipts',
    run: async () => {
      // (a) Modern source with run id + scored disposition.
      const modern = buildLiveModule(modernSource(), 'modern-source');
      const modernEntry = combineSourceRunEntry(modern);
      assert(modernEntry.legacyPositiveResult === false, 'modern entry must not be branded legacy');
      assert(modernEntry.runId === 'run-1', 'modern entry keeps run id');
      assert(modernEntry.resultDisposition === 'scored', 'modern entry keeps disposition');
      assert(jobSearchOutcomeReceiptMatches(modern, modernEntry) === true, 'modern live receipt matches recorded entry');
      assert(describeReceiptMismatch(modern, modernEntry) === null, 'modern mismatch description is null');

      // (b) Run-less 'scored' source normalizes to a legacy-positive receipt.
      const legacy = buildLiveModule(legacyPositiveSource(), 'legacy-source');
      const legacyEntry = combineSourceRunEntry(legacy);
      assert(legacyEntry.legacyPositiveResult === true, 'run-less scored source is branded legacy-positive');
      assert(legacyEntry.runId === null, 'legacy entry has null run id');
      assert(legacyEntry.resultDisposition === 'legacy-scored', 'legacy entry carries legacy-scored disposition');
      assert(jobSearchOutcomeReceiptMatches(legacy, legacyEntry) === true, 'legacy live receipt matches recorded entry');
      assert(describeReceiptMismatch(legacy, legacyEntry) === null, 'legacy mismatch description is null');

      // (c) Source with neither run id nor disposition and scored jobs.
      const bare = buildLiveModule(bareLegacySource(), 'bare-legacy-source');
      const bareEntry = combineSourceRunEntry(bare);
      assert(jobSearchOutcomeReceiptMatches(bare, bareEntry) === true, 'bare legacy live receipt matches recorded entry');
      assert(describeReceiptMismatch(bare, bareEntry) === null, 'bare legacy mismatch description is null');
    },
  },
  {
    name: 'an older persisted entry omitting legacyPositiveResult still matches, but an explicit false fails closed',
    run: async () => {
      const legacy = buildLiveModule(legacyPositiveSource(), 'legacy-source');
      const entry = combineSourceRunEntry(legacy);

      // Older builds did not record the brand flag; the saved entry omitted it.
      const olderEntry = {
        sourceId: entry.sourceId,
        runId: entry.runId,
        resultDisposition: entry.resultDisposition,
        fingerprint: entry.fingerprint,
      };
      assert(jobSearchOutcomeReceiptMatches(legacy, olderEntry) === true, 'omitted legacy flag still matches');
      assert(describeReceiptMismatch(legacy, olderEntry) === null, 'omitted legacy flag has no described mismatch');

      // An explicit false must not be silently upgraded to a legacy-positive receipt.
      const explicitFalse = { ...olderEntry, legacyPositiveResult: false };
      assert(jobSearchOutcomeReceiptMatches(legacy, explicitFalse) === false, 'explicit legacyPositiveResult:false must fail');
      assert(typeof describeReceiptMismatch(legacy, explicitFalse) === 'string', 'explicit false yields a described mismatch');
      assert(describeReceiptMismatch(legacy, explicitFalse) !== null, 'explicit false mismatch is non-null');
    },
  },
  {
    name: 'receipt mismatch reason codes name the failing shape without helper leakage',
    run: async () => {
      const modern = buildLiveModule(modernSource(), 'modern-source');
      const modernEntry = combineSourceRunEntry(modern);

      // changed scoredJobs -> fingerprint-changed
      const changedRows = buildLiveModule({
        ...modernSource(),
        data: { ...modernSource().data, scoredJobs: [scoredJob('Modern One', 50), scoredJob('Modern Two', 82)] },
      }, 'changed-rows');
      assert(describeReceiptMismatch(changedRows, modernEntry) === 'fingerprint-changed', 'changed rows -> fingerprint-changed');

      // modern run-1 vs run-2 -> run-id-changed
      const otherRun = buildLiveModule({
        ...modernSource(),
        data: { ...modernSource().data, jobRunId: 'run-2' },
      }, 'other-run');
      assert(describeReceiptMismatch(otherRun, modernEntry) === 'run-id-changed', 'different run ids -> run-id-changed');

      // modern entry vs a run-less live with the same rows -> run-id-presence-changed.
      // The run-less live must share the modern fingerprint so the presence mismatch is reached.
      const runlessSameRows = buildLiveModule({
        ...modernSource(),
        data: { ...modernSource().data, jobRunId: null, resultDisposition: null },
      }, 'run-less-same-rows');
      assert(describeReceiptMismatch(runlessSameRows, modernEntry) === 'run-id-presence-changed', 'run-less live vs modern entry -> run-id-presence-changed');

      // same runId different disposition -> disposition-changed
      const changedDisposition = buildLiveModule({
        ...modernSource(),
        data: { ...modernSource().data, resultDisposition: 'empty-complete' },
      }, 'changed-disposition');
      assert(describeReceiptMismatch(changedDisposition, modernEntry) === 'disposition-changed', 'same run id, different disposition -> disposition-changed');

      // null actual -> live-receipt-missing
      assert(describeReceiptMismatch(null, modernEntry) === 'live-receipt-missing', 'null actual -> live-receipt-missing');

      // null expected -> recorded-receipt-missing
      assert(describeReceiptMismatch(modern, null) === 'recorded-receipt-missing', 'null expected -> recorded-receipt-missing');

      // modern entry with null disposition against modern live -> non-null
      const partialEntry = { ...modernEntry, resultDisposition: null };
      const partialMismatch = describeReceiptMismatch(modern, partialEntry);
      assert(typeof partialMismatch === 'string' && partialMismatch !== null, 'partial modern entry yields a described mismatch');
    },
  },
  {
    name: 'JobBoardNode wires the shared receipt builder and mismatch reporter without an inline flag-less literal',
    run: async () => {
      const source = readNodeSource();

      assert(source.includes('completedAtCombine.map(combineSourceRunEntry)'), 'completedAtCombine must map through combineSourceRunEntry');
      assert(!source.includes(`resultDisposition: module.resultDisposition || null,
        fingerprint: module.fingerprint,`), 'inline entry literal without legacyPositiveResult must be absent');
      assert(source.includes('receipts=${receiptDetail}'), 'node must log receipts=${receiptDetail}');
      assert(source.includes('describeReceiptMismatch('), 'node must call describeReceiptMismatch');
    },
  },
];
