import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAlreadyReadHook, walkerAlreadyReadTest } from '../../apps/job-search/electron/ipc/jobs/collection.js';
import { screenRowsByTitleGroup } from '../../apps/job-search/electron/ipc/jobs/coordinatorRun.js';
import { PAGE_TITLE_SCREEN_SOURCE_IDS } from '../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { createReadElsewhereRegistry } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { createCrossPlatformShownMatcher } from '../../shared/electron/ipc/jobsHistory.js';
import { applyPrefilledPostings, splitPrefilledPostings, partitionAlreadyReadJobs } from '../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import { partitionByPageTitleScreen } from '../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { prefillCardsFromOfficialPostings } from '../../apps/job-search/electron/ipc/jobs/searchHandlers.js';
import { buildJobTasks } from '../../apps/job-search/electron/ipc/jobs/collection.js';
import { readJobsSources } from './jobsSourceFixture.mjs';

const LONG = Array.from({ length: 30 }, (_, i) => `Northwind Labs builds routing tools, part ${i}.`).join(' ');
const row = (source, extra = {}) => ({ source, title: 'Data Analyst', company: 'Northwind Labs', location: 'Austin, TX', url: `https://${source}.example/j/1`, jobkey: `${source}-1`, description: LONG, ...extra });
const keyOf = job => `${job.source}|${job.jobkey || job.url}`;

export default [
  {
    name: 'already-read hook: same-platform reasons first, then read-on-another-platform, then shown-earlier-on-another-platform',
    async run() {
      const registry = createReadElsewhereRegistry();
      const indeed = row('indeed');
      registry.add('indeed', [indeed]);
      const shown = createCrossPlatformShownMatcher([
        { source: 'linkedin', title: 'Product Manager', company: 'Northwind Labs', location: 'Austin, TX' },
      ]);
      const skips = [];
      const hook = buildAlreadyReadHook({
        sourceId: 'glassdoor', keyOf, readKeys: new Set(['glassdoor|g-read']), stagedKeys: new Set(['glassdoor|g-saved']),
        seenListing: card => card.jobkey === 'g-seen', readElsewhere: registry, shownElsewhere: shown,
        onSkip: (reason, card, hit) => skips.push({ reason, key: keyOf(card), kept: hit.kept }),
      });
      const card = (extra) => ({ title: 'Data Analyst', company: 'Northwind Labs', location: 'Austin, TX', jobkey: 'g-1', ...extra });
      assert.equal(hook(card({ jobkey: 'g-read' })), 'read');
      assert.equal(hook(card({ jobkey: 'g-saved' })), 'saved');
      assert.equal(hook(card({ jobkey: 'g-seen' })), 'shown');
      assert.equal(hook(card()), 'read-on-another-platform', 'a card with no platform name is named for the walk');
      assert.equal(skips[0].reason, 'read-on-another-platform');
      assert.equal(skips[0].kept, indeed, 'the match is handed to the run for the salary carry-over');
      assert.equal(hook(card({ title: 'Product Manager', jobkey: 'g-2' })), 'shown-earlier-on-another-platform');
      assert.equal(hook(card({ title: 'Nurse', jobkey: 'g-3' })), false);
      assert.equal(hook(card({ location: '' })), false, 'an unknown location never skips a card');
    },
  },
  {
    name: 'already-read hook: a vetoed copy does not skip the card, and the walkers see the cross-platform reasons as saved',
    async run() {
      const registry = createReadElsewhereRegistry();
      registry.add('indeed', [row('indeed')]);
      const reasons = [];
      const hook = buildAlreadyReadHook({
        sourceId: 'glassdoor', keyOf, readElsewhere: registry, allowReadElsewhere: () => false,
        shownElsewhere: () => ({ matched: true, historySource: 'indeed' }), onSkip: reason => reasons.push(reason),
      });
      const card = { title: 'Data Analyst', company: 'Northwind Labs', location: 'Austin, TX', jobkey: 'g-1' };
      assert.equal(hook(card), 'shown-earlier-on-another-platform', 'the veto only stops the G1 skip');
      const open = buildAlreadyReadHook({ sourceId: 'glassdoor', keyOf, readElsewhere: registry, allowReadElsewhere: () => false });
      assert.equal(open(card), false);
      const registryHook = buildAlreadyReadHook({ sourceId: 'glassdoor', keyOf, readElsewhere: registry });
      const forWalker = walkerAlreadyReadTest(registryHook);
      assert.equal(registryHook(card), 'read-on-another-platform');
      assert.equal(forWalker(card), 'saved');
      assert.equal(walkerAlreadyReadTest(hook)(card), 'saved');
      assert.equal(walkerAlreadyReadTest(() => 'shown')(card), 'shown');
      assert.equal(walkerAlreadyReadTest(() => false)(card), false);
      assert.equal(walkerAlreadyReadTest(null), null);
    },
  },
  {
    name: 'Coordinator title-group screen: a stamped-unclear member is screened again (with its memberId), a settled one is not',
    async run() {
      const ctx = {
        members: [{ memberId: 'm1' }, { memberId: 'm2' }],
        titleGroups: [{ key: 'g1', titles: ['Data Analyst'], memberIds: ['m1', 'm2'] }],
      };
      const settled = { source: 'dice', jobkey: '1', title: 'Analyst', roleScreens: { m1: { outcome: 'match' }, m2: { outcome: 'match' } } };
      const unclear = { source: 'dice', jobkey: '2', title: 'Sales rep', roleScreens: { m1: { outcome: 'unclear', via: 'dice-early', titlePassDone: true }, m2: { outcome: 'unclear', via: 'dice-early', titlePassDone: true } } };
      const fresh = { source: 'dice', jobkey: '3', title: 'Chef' };
      const calls = [];
      const result = await screenRowsByTitleGroup([settled, unclear, fresh], ctx, new Map(), async (args) => {
        calls.push({ titles: args.jobs.map(job => job.title), memberId: args.memberId });
        return { verdictsByIndex: { 0: { outcome: 'mismatch', reason: 'sales' }, 1: { outcome: 'mismatch', reason: 'food' } } };
      });
      assert.deepEqual(calls, [{ titles: ['Sales rep', 'Chef'], memberId: 'm1' }]);
      assert.deepEqual(result.kept.map(job => job.title), ['Analyst']);
      assert.deepEqual(result.dropped.map(job => job.title), ['Sales rep', 'Chef']);
      assert.equal(result.counts.screened, 2);
    },
  },
  {
    name: 'Coordinator title-group screen: a row every member already judged a mismatch leaves without a call',
    async run() {
      const ctx = { members: [{ memberId: 'm1' }, { memberId: 'm2' }], titleGroups: [{ key: 'g1', titles: ['Data Analyst'], memberIds: ['m1', 'm2'] }] };
      const dead = { source: 'dice', jobkey: '9', title: 'Chef', roleScreens: { m1: { outcome: 'mismatch', via: 'dice-early' }, m2: { outcome: 'mismatch', via: 'dice-early' } } };
      let called = false;
      const result = await screenRowsByTitleGroup([dead], ctx, new Map(), async () => { called = true; return {}; });
      assert.equal(called, false);
      assert.equal(result.dropped.length, 1);
    },
  },
  {
    name: 'search handler wiring: the optimizations are in place and in the right order',
    async run() {
      const source = readJobsSources('registration', 'searchHandlers');
      const at = text => { const i = source.indexOf(text); assert.ok(i >= 0, `missing: ${text}`); return i; };
      // G1/G2: the registry is fed on stage and the hook is built with both lookups.
      assert.match(source, /const readElsewhere = createReadElsewhereRegistry\(\);/u);
      assert.ok(at('readElsewhere.add(sourceId, jobs);\n      // Saved first, then sent') > at('const stageOnPage = async'));
      assert.match(source, /readElsewhere\.add\('dice', described\);/u);
      assert.match(source, /alreadyReadBySource\[sourceId\] = walkerAlreadyReadTest\(reasonHook\);/u);
      assert.match(source, /glassdoorCardSalaryCarryover\(card, allJobs\[at\]\)/u);
      // G2 runs per member: a card is left unopened only when every member's own history has it shown elsewhere.
      assert.match(source, /seenListing = await coordinatorSeenListingMatcher[\s\S]{0,300}shownElsewhere = coordinatorShownElsewhereMatcher\(memberCtx, runHistory\)/u);
      assert.equal(source.includes('createCrossPlatformShownMatcher'), false, 'the solo cross-platform matcher is gone from the search handler');
      // G3.
      assert.match(source, /dedupByTitleCompany\(preferDescribedRows\(platformCap\.jobs\)/u);
      assert.match(source, /const preferredLivenessOrder = preferDescribedRows\(livenessOrderInput\);/u);
      assert.equal(source.includes('preferOpenRows('), false);
      // S2: the single-search history arm is gone; the per-brief history and the applied check run after the per-member screens.
      assert.equal(source.includes('dedupAgainstHistory('), false);
      assert.equal(source.includes('historyAppliedBeforeScreen'), false);
      assert.ok(at('screenRowsByTitleGroup(screenPool, memberCtx') < at('filterAppliedListings(kept,'));
      assert.match(source, /if \(canvasFilePath\) \{\s+await assertSearchCurrent\(\);[\s\S]{0,400}coordinatorHistoryHook\(roleScreened, memberCtx, canvasFilePath\)/u);
      // S3a: needsRoleScreen, the early Dice stamps and the per-member screen over the stamped pool.
      assert.match(source, /verdictsByUrl/u);
      assert.match(source, /via: 'dice-early'/u);
      assert.match(source, /screenRowsByTitleGroup\(screenPool, memberCtx, memberDrops, \(\{ jobs, titles, memberId \}\)/u);
      // S7: run-level filters before the early read, then the early stage.
      assert.ok(at('anyMemberKeepsCountry(memberCtx.members, rows)') < at('const enriched = open.length > 0 ? await enrichDiceDescriptions(open, combinedSignal)'));
      assert.match(source, /capPlatformJobsAfterWindow\(candidates, \(sourceId\) => postedSinceFor\(sourceId\)/u);
      assert.match(source, /phase: 'before-dice-early-stage'/u);
      // G4 and G5.
      assert.match(source, /const linkedinToRead = filterJobsByDescriptionEvidence\(linkedinKept\)\.dropped;/u);
      assert.match(source, /onCheckpoint: stageLinkedInDescriptions,/u);
      assert.match(source, /lkResult\.uncheckpointedJobs/u);
      assert.match(source, /phase: 'before-linkedin-checkpoint-stage'/u);
    },
  },
  {
    name: 'S1: the page title screen map follows the platform list, which now includes google',
    async run() {
      assert.ok(PAGE_TITLE_SCREEN_SOURCE_IDS.includes('google'));
      const source = readJobsSources('registration', 'searchHandlers');
      assert.match(source, /for \(const sourceId of PAGE_TITLE_SCREEN_SOURCE_IDS\) \{\n\s+const screen = pageTitleScreen\.forSource\(sourceId\);/u);
    },
  },
  {
    name: 'S9: prefilled cards carry the saved posting text, stay in the partition and title screen, and only skip the open',
    async run() {
      const cards = [row('glassdoor', { jobkey: 'a', description: '' }), row('glassdoor', { jobkey: 'b', description: '' }), row('glassdoor', { jobkey: 'c', description: '' })];
      const officialPosting = { outcome: 'found', level: 'official-full-text', contentHash: 'h1', employer: 'Northwind Labs' };
      const prefill = await applyPrefilledPostings(cards, async list => {
        assert.equal(list.length, 3, 'one awaited lookup per page, over every card');
        return new Map([[0, { text: `  ${LONG}  `, record: { officialPosting } }], [2, { text: '   ', record: null }]]);
      });
      assert.equal(prefill.keys.size, 1, 'a blank text is no prefill');
      const first = prefill.jobs[0];
      assert.equal(first.snippet, LONG);
      assert.equal(first.descriptionSource, 'employer-posting');
      assert.equal(first.jobkey, 'a');
      assert.equal(prefill.jobs[1], cards[1], 'cards without prefill pass through unchanged');
      assert.equal(prefill.jobs[2], cards[2]);
      // The already-read partition still sees a prefilled card; a read one is dropped as before.
      const partition = partitionAlreadyReadJobs(prefill.jobs, job => (job.jobkey === 'a' ? 'read' : false));
      assert.equal(partition.readEarlier, 1);
      // The title screen stamps a prefilled row like any other, and the split keeps the stamped copy.
      const handle = { verdictAt: () => 'match', memberVerdictsAt: () => ({ m1: { outcome: 'match', reason: 'ok' } }) };
      const screened = partitionByPageTitleScreen(prefill.jobs, handle);
      const split = splitPrefilledPostings(screened.open, prefill.keys);
      assert.equal(split.prefilled.length, 1);
      assert.equal(split.prefilled[0].roleScreens.m1.outcome, 'match', 'the coordinator member stamp is on the prefilled row');
      assert.equal(split.prefilled[0].snippet, LONG);
      assert.equal(split.open.length, 2);
      // A missing, throwing or non-Map lookup changes nothing.
      for (const hook of [null, async () => { throw new Error('store down'); }, async () => null]) {
        const none = await applyPrefilledPostings(cards, hook);
        assert.equal(none.keys.size, 0);
        assert.deepEqual(none.jobs, cards);
      }
    },
  },
  {
    name: 'S9: the prefill lookup reads only, keeps full-length text, limits concurrency and gives up on a slow store',
    async run() {
      let running = 0;
      let peak = 0;
      const find = async card => {
        running++; peak = Math.max(peak, running);
        await new Promise(resolve => setTimeout(resolve, 5));
        running--;
        if (card.jobkey === 'short') return { text: 'Too short to score.', record: {} };
        if (card.jobkey === 'none') return null;
        return { text: LONG, record: { officialPosting: {} } };
      };
      const cards = ['a', 'short', 'none', 'b', 'c', 'd', 'e'].map(jobkey => ({ title: 'Data Analyst', company: 'Northwind Labs', jobkey, url: `https://x.example/${jobkey}` }));
      const found = await prefillCardsFromOfficialPostings(cards, 'indeed', { find, concurrency: 2, timeoutMs: 2000 });
      assert.deepEqual([...found.keys()].sort(), [0, 3, 4, 5, 6], 'a short or missing posting is no prefill');
      assert.ok(peak <= 2, `concurrency capped (peak ${peak})`);
      const seen = [];
      await prefillCardsFromOfficialPostings(cards.slice(0, 1), 'indeed', { find: async card => { seen.push(card.source); return null; } });
      assert.deepEqual(seen, ['indeed'], 'a card with no source is looked up under its platform');
      const slow = await prefillCardsFromOfficialPostings(cards, 'indeed', { find: () => new Promise(resolve => setTimeout(() => resolve({ text: LONG, record: {} }), 400)), timeoutMs: 30 });
      assert.equal(slow.size, 0, 'a slow store means no prefill');
      assert.equal((await prefillCardsFromOfficialPostings([], 'indeed', { find })).size, 0);
      const throwing = await prefillCardsFromOfficialPostings(cards.slice(0, 2), 'indeed', { find: async () => { throw new Error('boom'); } });
      assert.equal(throwing.size, 0);
    },
  },
  {
    name: 'S9: the walkers await the page lookup before the partition and Indeed skips the click; tasks carry prefillCards',
    async run() {
      const manual = readFileSync(new URL('../../apps/job-search/electron/ipc/browser/manualScraper.js', import.meta.url), 'utf8');
      assert.match(manual, /await applyPrefilledPostings\(selectedPageJobs, task\.options\?\.prefillCards\);\n\s+const alreadyRead = partitionAlreadyReadJobs\(prefill\.jobs,/u);
      assert.match(manual, /officialPostingSkipped: sourceOfficialPostingSkipped/u);
      const indeed = readFileSync(new URL('../../apps/job-search/electron/extractors/indeedBrowser.js', import.meta.url), 'utf8');
      assert.match(indeed, /await applyPrefilledPostings\(newProviderCandidates\.map\(candidate => candidate\.job\), prefillCards\);\n\s+const alreadyRead = selectIndeedPageRows\(\n\s+prefill\.jobs,/u);
      assert.match(indeed, /prefill\.keys\.has\(sourceJobKey\(job\)\)\n?\s*\|\|/u);
      const lookup = async () => new Map();
      const tasks = buildJobTasks(['analyst'], 7, { prefillBySource: { glassdoor: lookup }, onlySources: new Set(['glassdoor']) });
      assert.ok(tasks.length > 0);
      assert.equal(tasks[0].options.prefillCards, lookup);
      const bare = buildJobTasks(['analyst'], 7, { onlySources: new Set(['glassdoor']) });
      assert.equal(bare[0].options.prefillCards, undefined);
    },
  },
];
