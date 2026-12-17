import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';
import { attachProtectedCards, consolidateJobLocations } from '../../shared/src/utils/jobLocationConsolidation.js';
import { buildJobTreeNodes } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { unionScoredJobs } from '../../shared/src/nodes/jobboard/mergeJobs.js';
import { boardCombinePerModule, describeBoardMergeInputs } from '../../shared/src/utils/jobBoardMergeSummary.js';
import { officialPostingPreparationSourceKey, projectOfficialPostingGenerationJob } from '../../shared/src/utils/officialPostingPreparation.js';

async function inspectSummary(props, inspect) {
  const bundle = await bundleComponent('apps/job-board/src/nodes/jobboard/JobBoardDoneState.jsx');
  try {
    await withDom(async window => {
      const { React, createRoot, act, JobBoardDoneState } = bundle.module;
      const root = createRoot(window.document.getElementById('root'));
      try {
        await act(async () => root.render(React.createElement(JobBoardDoneState, props)));
        await inspect(window.document);
      } finally { await act(async () => root.unmount()); }
    });
  } finally { await bundle.dispose(); }
}

export default [
  {
    name: 'Board headline counts only the cards it shows: closed and below-70 cards are listed as hidden',
    async run() {
      // The 2026-12-09 Board: 7 card nodes, 5 of them scored below 70.
      await inspectSummary({ resultCount: 7, belowFloorCardCount: 5, totalIncoming: 176, researchRemoved: 77,
        locationPostingsCollapsed: 89, locationVariantGroups: 9 }, document => {
        assert.equal(document.querySelector('.text-2xl').textContent, '2');
        assert(document.body.textContent.includes('job cards'));
        assert.equal(document.querySelector('[data-summary="below-floor"]').textContent, '5 jobs below 70 fit hidden');
      });
      await inspectSummary({ resultCount: 4, closedCardCount: 1, belowFloorCardCount: 2 }, document => {
        assert.equal(document.querySelector('.text-2xl').textContent, '1');
        assert(document.body.textContent.includes('job card') && !document.body.textContent.includes('job cards'));
        assert(document.body.textContent.includes('1 closed job hidden'));
        assert.equal(document.querySelector('[data-summary="below-floor"]').textContent, '2 jobs below 70 fit hidden');
      });
      // Counts that disagree never show a negative headline.
      await inspectSummary({ resultCount: 2, closedCardCount: 1, belowFloorCardCount: 5 }, document => {
        assert.equal(document.querySelector('.text-2xl').textContent, '0');
        assert.equal(document.querySelector('[data-summary="below-floor"]').textContent, '1 job below 70 fit hidden');
      });
      await inspectSummary({ resultCount: 3 }, document => {
        assert.equal(document.querySelector('.text-2xl').textContent, '3');
        assert(!document.querySelector('[data-summary="below-floor"]'));
      });
    },
  },
  {
    name: 'Board official posting refresh is available without rebuilding and remains cancellable while checking',
    async run() {
      await inspectSummary({ resultCount: 2, onRefreshOfficialPostings() {} }, document => {
        const button = [...document.querySelectorAll('button')].find(button => button.textContent === 'Recheck all official postings');
        assert(button && !button.disabled);
      });
      await inspectSummary({ resultCount: 2, onRefreshOfficialPostings() {}, onCancelOfficialPostingRefresh() {},
        officialPostingRefreshing: true, officialPostingProgress: { completed: 1, total: 2 } }, document => {
        const check = [...document.querySelectorAll('button')].find(button => button.textContent === 'Checking postings 1/2');
        const cancel = [...document.querySelectorAll('button')].find(button => button.textContent === 'Cancel');
        assert(check?.disabled && cancel && !cancel.disabled);
      });
      await inspectSummary({ resultCount: 2, onRefreshOfficialPostings() {}, locked: true }, document => {
        assert(!document.body.textContent.includes('Recheck all official postings'));
      });
      const calls = [];
      await inspectSummary({ resultCount: 2, onRefreshOfficialPostings() {}, incompleteOfficialLookups: 3,
        onRetryIncompleteOfficialPostings: (...args) => calls.push(args) }, document => {
        const retry = [...document.querySelectorAll('button')].find(button => button.textContent === 'Retry 3 incomplete lookups');
        assert(retry && !retry.disabled);
        retry.click();
      });
      assert.deepEqual(calls, [[]], 'the click event never reaches the lookup');
      await inspectSummary({ resultCount: 2, onRefreshOfficialPostings() {}, incompleteOfficialLookups: 1,
        onRetryIncompleteOfficialPostings() {} }, document => {
        assert(document.body.textContent.includes('Retry 1 incomplete lookup') && !document.body.textContent.includes('1 incomplete lookups'));
      });
      for (const props of [{ incompleteOfficialLookups: 0 }, { incompleteOfficialLookups: 3, stale: true }, { incompleteOfficialLookups: 3, locked: true },
        { incompleteOfficialLookups: 3, officialPostingRefreshing: true, officialPostingProgress: { completed: 0, total: 3 } }]) {
        await inspectSummary({ resultCount: 2, onRefreshOfficialPostings() {}, onRetryIncompleteOfficialPostings() {}, ...props }, document => {
          assert(!/Retry \d+ incomplete/u.test(document.body.textContent), 'no retry offered while there is nothing it can do');
        });
      }
    },
  },
  {
    name: 'Board actions remain disabled during official lookup without claiming a combine is running',
    async run() {
      for (const mode of ['lookup', 'combine', 'idle']) {
        let recombines = 0;
        // A disabled Re-combine names what it is waiting for.
        const label = { combine: 'Already combining…', lookup: 'Checking postings…', idle: 'Re-combine' }[mode];
        await inspectSummary({ onRecombine() { recombines++; }, onClear() {}, onRefreshOfficialPostings() {},
          combining: mode === 'combine', officialPostingRefreshing: mode === 'lookup',
          officialPostingProgress: { completed: 1, total: 2 } }, document => {
          const action = [...document.querySelectorAll('button')].find(button => button.textContent === label);
          const clear = [...document.querySelectorAll('button')].find(button => button.textContent === '' && button.querySelector('svg') && button !== action);
          assert(action && clear);
          assert.equal(action.disabled, mode !== 'idle');
          assert.equal(clear.disabled, mode !== 'idle');
          action.click();
          assert.equal(recombines, mode === 'idle' ? 1 : 0);
          if (mode === 'lookup') {
            assert(document.body.textContent.includes('Checking postings 1/2'));
            assert(!document.body.textContent.includes('combining…'));
            assert.equal(action.querySelector('.animate-spin'), null);
          }
        });
      }
    },
  },
  {
    name: 'Re-combine stays visible while the Board finishes or stops a build, and its text says why it is disabled',
    async run() {
      const cases = [
        ['recovery', 'Finishing stopped build…', /finishing a build that was stopped/u],
        ['stopping', 'Stopping build…', /stopping its build/u],
        [null, 'Re-combine', null],
      ];
      for (const [reason, label, title] of cases) {
        let recombines = 0;
        await inspectSummary({ onRecombine() { recombines++; }, onClear() {}, recombineBlockedReason: reason }, document => {
          const buttons = [...document.querySelectorAll('button')];
          const action = buttons.find(button => button.textContent === label);
          assert(action, `button labelled ${label}`);
          assert.equal(action.disabled, reason !== null);
          if (title) assert.match(action.title, title);
          for (const other of ['Already combining…', 'Finishing stopped build…', 'Stopping build…', 'Re-combine']) {
            if (other !== label) assert(!buttons.some(button => button.textContent === other), `${other} must not also show`);
          }
          action.click();
          assert.equal(recombines, reason === null ? 1 : 0);
        });
      }
    },
  },
  {
    name: 'Held new cards are announced beside Re-combine, with no button of their own',
    async run() {
      const notice = document => document.querySelector('[data-summary="reserve"]');
      const labels = document => [...document.querySelectorAll('button')].map(button => button.textContent.trim());
      await inspectSummary({ resultCount: 4, reserveCount: 3, onRecombine() {}, onClear() {} }, document => {
        assert.match(notice(document).textContent, /^3 new job cards could not be added on their own\. Re-combine to add them\.$/u);
        assert.equal(notice(document).querySelector('button'), null);
        assert(labels(document).includes('Re-combine') && !labels(document).some(label => label.startsWith('Bring in')));
      });
      await inspectSummary({ resultCount: 4, reserveCount: 1, onRecombine() {}, onClear() {} }, document => {
        assert.match(notice(document).textContent, /^1 new job card could not be added on its own\. Re-combine to add it\.$/u);
      });
      // Nothing held, a locked Board, or no Re-combine to point at: no notice.
      for (const props of [{ reserveCount: 0, onRecombine() {} }, { reserveCount: 3, onRecombine() {}, locked: true }, { reserveCount: 3 }]) {
        await inspectSummary({ resultCount: 4, onClear() {}, ...props }, document => assert.equal(notice(document), null));
      }
    },
  },
  {
    name: 'Board card construction preserves the exact semantic lookup source and protected applications',
    run() {
      const source = { title: 'Synthetic Engineer', company: 'Synthetic Employer', location: 'Multiple locations',
        snippet: 'Synthetic original description.', description: 'Synthetic full description.', matchScore: 81,
        employer: 'Synthetic Employer', hiringOrganization: { name: 'Synthetic Employer' },
        locations: ['Synthetic City', 'Other Synthetic City'], workMode: 'remote', remote: true, remoteCountry: 'Canada', remoteRegion: '',
        employmentType: 'Full-time', seniority: 'Senior', jobLevel: 'Senior', identifier: 'synthetic-requisition',
        requisitionId: 'synthetic-requisition', reqId: 'synthetic-requisition', sourceUrl: 'https://listing.example.test/synthetic',
        provenance: 'synthetic-source', source: 'linkedin', url: 'https://listing.example.test/synthetic', salary: '',
        postingVariants: [{ location: 'Synthetic City', url: 'https://listing.example.test/one', source: 'linkedin' }],
        reuseCardId: 'synthetic-protected', officialPosting: { level: 'L5', outcome: 'not-found', employer: 'Synthetic Employer', trail: ['bridge-research'] } };
      const application = { id: 'synthetic-application', status: 'saved' };
      const tree = buildJobTreeNodes({ displayedJobs: [source], bucketTree: { likelihoodBands: [], salaryRanges: [],
        roles: [{ name: 'Engineering', jobIndices: [0] }] }, originalPos: { x: 0, y: 0 }, hubId: 'board', baseNodeId: 'source',
      protectedCards: [{ id: 'synthetic-protected', type: 'jobcard', data: { notes: 'Synthetic note', localApplication: application } }] });
      const card = tree.newNodes.find(node => node.type === 'jobcard');
      assert.equal(card.id, 'synthetic-protected'); assert.equal(card.data.localApplication, application);
      assert.equal(card.data.notes, 'Synthetic note');
      assert.equal(officialPostingPreparationSourceKey(projectOfficialPostingGenerationJob(card.data)),
        officialPostingPreparationSourceKey(projectOfficialPostingGenerationJob(source)));
    },
  },
  {
    name: 'Board result summary distinguishes 73 cards from 118 posting targets with 45 grouped location postings',
    async run() {
      await inspectSummary({ resultCount: 73, totalIncoming: 118, duplicatesRemoved: 0,
        locationPostingsCollapsed: 45, locationVariantGroups: 11 }, document => {
        assert.match(document.body.textContent, /73job cards/);
        assert.match(document.body.textContent, /118 posting targets collected · no duplicates/);
        assert.equal(document.querySelector('[data-summary="location-consolidation"]').textContent,
          '118 distinct posting targets · 45 additional location postings grouped in 11 groups');
        assert(!document.body.textContent.includes('unique jobs'));
      });
      const board = fs.readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      assert(board.includes('locationPostingsCollapsed={data.mergeStats?.locationVariantPostingsCollapsed}'));
      assert(board.includes('locationVariantGroups={data.mergeStats?.locationVariantGroups}'));
    },
  },
  {
    name: 'Board merge inputs balance: rows that entered the merge by module id, with Board preferences shown from checked to incoming',
    async run() {
      const ready = [{ id: 'b', label: 'B', count: 426 }, { id: 'a', label: 'A', count: 569 }];
      const completed = [{ id: 'a', label: 'A', count: 569 }, { id: 'waiting', label: 'Waiting', count: 12 }, { id: 'b', label: 'B', count: 426 }];
      const perModule = boardCombinePerModule(completed, ready, [new Array(309), new Array(479)]);
      assert.deepEqual(perModule.map(item => [item.label, item.count, item.sourceCount]), [['A', 479, 569], ['Waiting', 0, 12], ['B', 309, 426]],
        'merge arrays follow ready modules, so a completed module that was not ready adds 0 instead of shifting the rest');
      assert.equal(describeBoardMergeInputs({ perModule, totalIncoming: 788, overrideChecked: 2179, overrideCheckedRows: 2182, overrideRemovedRows: 1394 }),
        'saved 569+12+426 · Board preferences checked 2182 rows (2179 distinct), removed 1394 · incoming 479+0+309=788');
      assert.equal(2182 - 1394, 788);
      assert.equal(describeBoardMergeInputs({ perModule: [{ count: 5 }, { count: 7 }], totalIncoming: 12 }), '5+7=12', 'no Board preferences, and older saved stats, keep the plain form');
      assert.equal(describeBoardMergeInputs({ totalIncoming: 12 }), '12');
      await inspectSummary({ resultCount: 661, totalIncoming: 788, duplicatesRemoved: 2, boardPreferenceChecked: 2179, boardPreferenceRemoved: 1393, researchRemoved: 14 }, document => {
        assert.match(document.body.textContent, /2179 posting targets collected · 1393 excluded by preferences · 14 removed after research/);
        assert(!document.body.textContent.includes('duplicate'), 'distinct checked jobs already count a shared listing once');
      });
      await inspectSummary({ resultCount: 5, totalIncoming: 8, duplicatesRemoved: 3, boardPreferenceChecked: 10, boardPreferenceRemoved: 2 }, document => {
        assert.match(document.body.textContent, /10 posting targets collected · 3 duplicates removed · 2 excluded by preferences/, 'a duplicate the merge found under another key still balances');
      });
    },
  },
  {
    name: 'Board combine logs a start line before any wait and a separate merged line with its stage counts',
    run() {
      const board = fs.readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      const started = board.indexOf('[JobBoard] combine started id=${id} trigger=');
      assert(started > board.indexOf('setCombining(true);') && started < board.indexOf('lease = await moduleRunQueue.acquireModuleRun'));
      assert(board.includes('combine merged id=${id} signature=${sigAtCombine} mergedUnique=${mergeStats.unique} locationCollapsed=${locationStats.postingsCollapsed} afterResearch=${union.length}'));
    },
  },
  {
    name: 'Legacy Board result summaries omit location grouping when no consolidation counts were saved',
    async run() {
      await inspectSummary({ resultCount: 4, totalIncoming: 6, duplicatesRemoved: 2 }, document => {
        assert.match(document.body.textContent, /4job cards/);
        assert.match(document.body.textContent, /6 posting targets collected · 2 duplicates removed/);
        assert.equal(document.querySelector('[data-summary="location-consolidation"]'), null);
        assert(!document.body.textContent.includes('undefined'));
      });
    },
  },
  {
    name: 'Board summary keeps preference exclusions separate from duplicate removals using real merge counters',
    async run() {
      const stats = {};
      const job = { title: 'Synthetic Engineer', company: 'Example', url: 'https://example.test/accepted' };
      const merged = unionScoredJobs([[job, { ...job }, { ...job, url: 'https://example.test/second' },
        { ...job, url: 'https://example.test/filtered', preferenceAssessment: { status: 'filtered' } }]], stats);
      assert.equal(stats.totalIncoming, 3, 'the merge counter excludes the preference-filtered row');
      assert.equal(stats.preferenceFilteredSkipped, 1);
      assert.equal(stats.duplicatesRemoved, 1);
      await inspectSummary({ resultCount: merged.length, ...stats }, document => {
        assert.match(document.body.textContent, /2job cards/);
        assert.match(document.body.textContent, /4 posting targets collected · 1 duplicate removed · 1 excluded by preferences/);
        assert.equal(document.querySelector('[data-summary="location-consolidation"]'), null);
        assert(!document.body.textContent.includes('exact duplicate'));
      });
      const board = fs.readFileSync(new URL('../../apps/job-board/src/nodes/JobBoardNode.jsx', import.meta.url), 'utf8');
      assert(board.includes('preferenceFilteredSkipped={data.mergeStats?.preferenceFilteredSkipped}'));
    },
  },
  {
    name: 'Board summary reflects protected saved applications as separate cards while grouping only unprotected targets',
    async run() {
      const description = 'Design reliable scheduling services and inspect production delivery systems. '.repeat(12);
      const jobs = ['Toronto', 'Ottawa', 'Montreal'].map((location, index) => ({
        title: 'Synthetic Engineer', company: 'Example', location, snippet: description,
        url: `https://example.test/job/${index}`, matchScore: 80, source: 'dice',
        ...(index < 2 ? { cardId: `saved-${index}`, protected: true } : {}),
      }));
      const protectedCards = jobs.slice(0, 2).map((job, index) => ({
        id: job.cardId, type: 'jobcard', position: { x: 0, y: 0 },
        data: { ...job, hubId: 'board', localApplication: { id: `application-${index}`, status: 'saved' } },
      }));
      const attached = attachProtectedCards(jobs, protectedCards);
      const consolidated = consolidateJobLocations(attached.jobs, { protectedIds: new Set(protectedCards.map(card => card.id)) });
      assert.equal(consolidated.jobs.length, 2);
      assert.equal(consolidated.stats.postingsCollapsed, 1);
      const tree = buildJobTreeNodes({
        displayedJobs: consolidated.jobs,
        bucketTree: { likelihoodBands: [], salaryRanges: [], roles: [{ name: 'Engineering', jobIndices: [0, 1] }] },
        originalPos: { x: 0, y: 0 }, hubId: 'board', baseNodeId: 'summary', protectedCards,
      });
      const cards = tree.newNodes.filter(node => node.type === 'jobcard');
      assert.deepEqual(cards.map(card => card.id).sort(), ['saved-0', 'saved-1']);
      assert(cards.every(card => card.data.localApplication?.status === 'saved'));
      await inspectSummary({ resultCount: cards.length, totalIncoming: jobs.length,
        locationPostingsCollapsed: consolidated.stats.postingsCollapsed,
        locationVariantGroups: consolidated.stats.candidateGroups }, document => {
        assert.match(document.body.textContent, /2job cards/);
        assert.equal(document.querySelector('[data-summary="location-consolidation"]').textContent,
          '3 distinct posting targets · 1 additional location posting grouped in 1 group');
      });
    },
  },
  {
    name: 'Board result summary excludes malformed persisted location counts and hides old consolidation while stale',
    async run() {
      for (const invalid of ['45', -1, NaN, Infinity, 1.5]) {
        await inspectSummary({ resultCount: 73, totalIncoming: 118, locationPostingsCollapsed: invalid,
          locationVariantGroups: invalid }, document => {
          assert.equal(document.querySelector('[data-summary="location-consolidation"]'), null);
        });
      }
      await inspectSummary({ resultCount: 73, totalIncoming: 118, locationPostingsCollapsed: 45,
        locationVariantGroups: 11, stale: true }, document => {
        assert.equal(document.querySelector('[data-summary="location-consolidation"]'), null);
        assert.match(document.body.textContent, /Inputs changed/);
      });
    },
  },
  {
    name: 'board merge: the same posting under US and CA stays two jobs; untagged copies still collapse',
    run() {
      const base = { title: 'Data Analyst', company: 'Acme', url: 'https://x.com/a/1', matchScore: 70 };
      const out = unionScoredJobs([[{ ...base, searchCountry: 'US' }, { ...base, searchCountry: 'CA' }]]);
      assert.deepEqual(out.map(j => j.searchCountry), ['US', 'CA']);
      assert.equal(unionScoredJobs([[base, { ...base }]]).length, 1);
    },
  },
];
