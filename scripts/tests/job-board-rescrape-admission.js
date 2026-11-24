import assert from 'node:assert';
import {
  classifyJobBoardSourceAdmission,
  jobSearchShownRun,
  jobSearchShownRunPatch,
  partitionJobBoardSourceAdmissions,
} from '../../shared/src/utils/jobBoardSourceAdmission.js';
import { jobSearchRescrapeAvailability, JOB_SOURCE_RESCRAPE_INTERVAL_MS } from '../../shared/src/utils/jobSearchSourceCoverage.js';
import { approveCareerImportCompilation, beginCareerImportCompilation } from '../../shared/src/utils/jobCareerCompilationReceipt.js';
import { remapCopiedJobModuleReferences } from '../../shared/src/utils/jobBoardSearchSelection.js';

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = JOB_SOURCE_RESCRAPE_INTERVAL_MS;
const SNAPSHOT = 'a'.repeat(64);
const SOURCES = ['linkedin', 'indeed'];
const JOBS = [
  { title: 'Product Manager', company: 'Example', url: 'https://jobs.example.test/pm', matchScore: 88 },
];

function generationFor(id) { return `career-import:${id}:11111111-1111-4111-8111-111111111111`; }

function coverage(ages, ids = SOURCES) {
  const out = {};
  ids.forEach((id, i) => { out[id] = { coverageStartedAt: NOW - ages[i] - HOUR, completedAt: NOW - ages[i] }; });
  return out;
}

function hub(id = 'hub-1', extra = {}) {
  const generation = generationFor(id);
  const begun = beginCareerImportCompilation({ generation, attemptId: 'attempt-1' });
  return {
    id,
    type: 'jobhub',
    data: {
      hubState: 'done',
      jobRunId: 'run-1',
      resultDisposition: 'scored',
      scoredJobs: JOBS,
      inputLocked: true,
      careerSnapshotId: SNAPSHOT,
      careerImportGeneration: generation,
      careerImportCompilation: approveCareerImportCompilation(begun, {
        generation, attemptId: 'attempt-1', careerSnapshotId: SNAPSHOT,
      }),
      enabledSourceIds: SOURCES,
      searchLocation: { mode: 'city', city: 'Toronto', subdivision: 'ON', country: 'CA', value: 'Toronto, ON' },
      sourceCoverage: coverage([2 * DAY, 3 * DAY]),
      ...extra,
    },
  };
}

const shownBy = (boardId, runId = 'run-1') => ({ boardShownRun: { runId, boardId, shownAt: NOW - HOUR } });
const classify = (source, boardId = 'board-1') => classifyJobBoardSourceAdmission(source, { now: NOW, boardId });

export default [
  { name: 'Rescrape admission: an unshown hub with saved jobs and a due platform is reused, never re-scraped', run: () => {
    const admission = classify(hub());
    assert.equal(admission.kind, 'reuse-terminal');
  } },
  { name: 'Rescrape admission: a shown hub with a due platform is rescrape-terminal and names the due platforms', run: () => {
    const admission = classify(hub('hub-1', shownBy('board-1')));
    assert.equal(admission.kind, 'rescrape-terminal');
    assert.deepEqual([...admission.dueSourceIds].sort(), [...SOURCES].sort());
    assert.ok(admission.outcome);
  } },
  { name: 'Rescrape admission: a shown hub whose platforms are all fresh is reused by the same Board', run: () => {
    const source = hub('hub-1', { ...shownBy('board-1'), sourceCoverage: coverage([2 * HOUR, 5 * HOUR]) });
    assert.equal(classify(source, 'board-1').kind, 'reuse-terminal');
  } },
  { name: 'Rescrape admission: a shown hub whose platforms are all fresh cools down for another Board until the earliest platform is due', run: () => {
    const source = hub('hub-1', { ...shownBy('board-1'), sourceCoverage: coverage([2 * HOUR, 5 * HOUR]) });
    const admission = classify(source, 'board-2');
    assert.equal(admission.kind, 'rescrape-cooldown');
    assert.equal(admission.nextEligibleAt, NOW - 5 * HOUR + DAY);
    assert.equal(typeof admission.reason, 'string');
    assert.ok(admission.reason.length > 0);
  } },
  { name: 'Rescrape admission: a shown hub that is due is re-scraped by another Board too', run: () => {
    assert.equal(classify(hub('hub-1', shownBy('board-1')), 'board-2').kind, 'rescrape-terminal');
  } },
  { name: 'Rescrape admission: without a Board id a run shown elsewhere still reads as reusable', run: () => {
    const source = hub('hub-1', { ...shownBy('board-1'), sourceCoverage: coverage([2 * HOUR, 5 * HOUR]) });
    assert.equal(classifyJobBoardSourceAdmission(source, { now: NOW }).kind, 'reuse-terminal');
  } },
  { name: 'Rescrape admission: a mergeable hub with zero saved jobs and a due platform is rescrape-terminal', run: () => {
    const source = hub('hub-1', { scoredJobs: [], resultDisposition: 'empty-complete' });
    assert.equal(classify(source).kind, 'rescrape-terminal');
  } },
  { name: 'Rescrape admission: a mergeable hub with zero saved jobs and fresh platforms is reused', run: () => {
    const source = hub('hub-1', {
      scoredJobs: [], resultDisposition: 'empty-complete', sourceCoverage: coverage([HOUR, HOUR]),
    });
    assert.equal(classify(source).kind, 'reuse-terminal');
  } },
  { name: 'Rescrape admission: a test-mode or collection-only hub is searched again when due and cools down otherwise', run: () => {
    for (const extra of [{ testMode: true }, { collectionOnly: true, resultDisposition: 'collection-only' }]) {
      assert.equal(classify(hub('hub-1', extra)).kind, 'rescrape-terminal', JSON.stringify(extra));
      const cooling = classify(hub('hub-1', { ...extra, sourceCoverage: coverage([HOUR, 3 * HOUR]) }));
      assert.equal(cooling.kind, 'rescrape-cooldown', JSON.stringify(extra));
      assert.equal(cooling.nextEligibleAt, NOW - 3 * HOUR + DAY);
    }
  } },
  { name: 'Rescrape admission: a done hub without a valid career snapshot id requires fresh input', run: () => {
    for (const careerSnapshotId of [undefined, '', 'abc', 'z'.repeat(64)]) {
      const source = hub('hub-1', { ...shownBy('board-1'), testMode: true });
      source.data.careerSnapshotId = careerSnapshotId;
      const admission = classify(source);
      assert.notEqual(admission.kind, 'rescrape-terminal', String(careerSnapshotId));
      assert.notEqual(admission.kind, 'rescrape-cooldown', String(careerSnapshotId));
    }
    // No approved compilation either, so the only terminal fallback is the clear-and-import one.
    const bare = hub('hub-1', { testMode: true });
    delete bare.data.careerSnapshotId;
    delete bare.data.careerImportGeneration;
    delete bare.data.careerImportCompilation;
    const admission = classify(bare);
    assert.equal(admission.kind, 'terminal-requires-fresh-input');
    assert.match(admission.reason, /career data/i);
    assert.match(admission.reason, /import/i);
  } },
  { name: 'Rescrape admission: a recovery in flight blocks a rescrape of a non-mergeable card', run: () => {
    const source = hub('hub-1', { testMode: true, manualAiResume: { runId: 'manual-1' } });
    assert.equal(classify(source).kind, 'terminal-requires-fresh-input');
  } },
  { name: 'Rescrape admission: a stale boardShownRun for an older run is ignored', run: () => {
    const source = hub('hub-1', shownBy('board-1', 'older-run'));
    assert.equal(jobSearchShownRun(source.data), null);
    assert.equal(classify(source, 'board-2').kind, 'reuse-terminal');
    const cooling = hub('hub-1', { ...shownBy('board-1', 'older-run'), sourceCoverage: coverage([HOUR, HOUR]) });
    assert.equal(classify(cooling, 'board-2').kind, 'reuse-terminal');
  } },
  { name: 'Shown run: the patch claims once, refuses a second Board and refuses a mismatched run id', run: () => {
    const data = hub().data;
    const patch = jobSearchShownRunPatch(data, { boardId: 'board-1', runId: 'run-1', now: NOW });
    assert.deepEqual(patch, { boardShownRun: { runId: 'run-1', boardId: 'board-1', shownAt: NOW } });
    const claimed = { ...data, ...patch };
    assert.equal(jobSearchShownRunPatch(claimed, { boardId: 'board-2', runId: 'run-1', now: NOW }), null);
    assert.equal(jobSearchShownRunPatch(claimed, { boardId: 'board-1', runId: 'run-1', now: NOW }), null);
    assert.equal(jobSearchShownRunPatch(data, { boardId: 'board-1', runId: 'other-run', now: NOW }), null);
    assert.equal(jobSearchShownRunPatch(data, { boardId: '', runId: 'run-1', now: NOW }), null);
    // A later run's marker replaces the obsolete one.
    const later = { ...claimed, jobRunId: 'run-2' };
    assert.deepEqual(
      jobSearchShownRunPatch(later, { boardId: 'board-2', runId: 'run-2', now: NOW }),
      { boardShownRun: { runId: 'run-2', boardId: 'board-2', shownAt: NOW } },
    );
  } },
  { name: 'Rescrape admission: partition puts rescrape and cooldown entries in their own buckets', run: () => {
    const reuse = hub('hub-reuse');
    const rescrape = hub('hub-rescrape', shownBy('board-1'));
    const cooldown = hub('hub-cooldown', { ...shownBy('board-1'), sourceCoverage: coverage([HOUR, HOUR]) });
    const stuck = hub('hub-stuck', { testMode: true });
    delete stuck.data.careerSnapshotId;
    delete stuck.data.careerImportGeneration;
    delete stuck.data.careerImportCompilation;
    const parts = partitionJobBoardSourceAdmissions([reuse, rescrape, cooldown, stuck], { now: NOW, boardId: 'board-2' });
    assert.deepEqual(parts.reusable.map(e => e.sourceId), ['hub-reuse']);
    assert.deepEqual(parts.rescrape.map(e => e.sourceId), ['hub-rescrape']);
    assert.deepEqual(parts.cooldown.map(e => e.sourceId), ['hub-cooldown']);
    assert.deepEqual(parts.blocked.map(e => e.sourceId), ['hub-stuck']);
    assert.deepEqual(parts.fresh, []);
  } },
  { name: 'Copy and paste: a paused Board search copied with its Board keeps reading as shown by the copied Board', run: () => {
    const search = hub('hub-1', { jobRunId: null, resultDisposition: null, ...shownBy('board-1'),
      carriedResults: { runId: 'run-1', boardId: 'board-1', careerSnapshotId: SNAPSHOT } });
    const board = { id: 'board-1', type: 'jobboard', data: {} };
    const clones = remapCopiedJobModuleReferences(
      [search, board],
      [{ ...search, id: 'hub-2' }, { ...board, id: 'board-2' }],
      new Map([['hub-1', 'hub-2'], ['board-1', 'board-2']]),
    );
    const copied = clones.find(node => node.id === 'hub-2');
    assert.strictEqual(copied.data.carriedResults.boardId, 'board-2');
    assert.strictEqual(jobSearchShownRun(copied.data)?.boardId, 'board-2');
  } },
  { name: 'Rescrape availability: platforms due, fresh and the earliest next eligible time', run: () => {
    const availability = jobSearchRescrapeAvailability(hub('hub-1', {
      sourceCoverage: coverage([2 * HOUR, 2 * DAY]),
    }).data, NOW);
    assert.deepEqual(availability.due, ['indeed']);
    assert.deepEqual(availability.fresh.map(f => f.sourceId), ['linkedin']);
    assert.equal(availability.nextEligibleAt, NOW - 2 * HOUR + DAY);
    const none = jobSearchRescrapeAvailability(hub().data, NOW);
    assert.equal(none.nextEligibleAt, null);
    assert.equal(none.fresh.length, 0);
  } },
  { name: 'Rescrape availability: platforms that cannot serve the search country are excluded like the run does', run: () => {
    const base = hub('hub-1', { enabledSourceIds: ['linkedin', 'usajobs'], sourceCoverage: {} }).data;
    const canada = jobSearchRescrapeAvailability(base, NOW);
    assert.ok(canada.sourceIds.includes('linkedin'));
    assert.ok(!canada.sourceIds.includes('usajobs'), 'usajobs cannot serve a Canada search');
    assert.ok(!canada.due.includes('usajobs'));
    const us = jobSearchRescrapeAvailability({
      ...base,
      searchLocation: { mode: 'city', city: 'Austin', subdivision: 'TX', country: 'US', value: 'Austin, TX' },
    }, NOW);
    assert.ok(us.sourceIds.includes('usajobs'));
  } },
  { name: 'Copy and paste: a Search copied with the Board that showed it is shown by the copied Board', run: () => {
    const search = { id: 'search-1', type: 'jobhub', data: { jobRunId: 'run-1', boardShownRun: { runId: 'run-1', boardId: 'board-1', shownAt: 1 } } };
    const board = { id: 'board-1', type: 'jobboard', data: {} };
    const withBoard = remapCopiedJobModuleReferences(
      [search, board],
      [{ ...search, id: 'search-2' }, { ...board, id: 'board-2' }],
      new Map([['search-1', 'search-2'], ['board-1', 'board-2']]),
    );
    assert.equal(withBoard.find(node => node.id === 'search-2').data.boardShownRun.boardId, 'board-2');
    const searchOnly = remapCopiedJobModuleReferences(
      [search],
      [{ ...search, id: 'search-2' }],
      new Map([['search-1', 'search-2']]),
    );
    assert.equal(searchOnly[0].data.boardShownRun.boardId, 'board-1',
      'a Search copied without its Board keeps the original claim, so its run is not shown twice');
  } },
];
