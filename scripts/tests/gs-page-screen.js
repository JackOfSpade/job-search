// Page title screen for Google (S1) and the unclear stamp (S3b).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PAGE_TITLE_SCREEN_SOURCE_IDS,
  PAGE_TITLE_SCREEN_WAIT_MS,
  createPageTitleScreen,
  needsRoleScreen,
  partitionByPageTitleScreen,
  titlePassDone,
} from '../../shared/electron/ipc/jobs/pageTitleScreen.js';

const read = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const job = title => ({ source: 'google', title, company: 'Co', url: `https://www.google.com/search?q=${encodeURIComponent(title)}` });
const answers = { 0: { outcome: 'match' }, 1: { outcome: 'mismatch', reason: 'nurse' }, 2: { outcome: 'unclear' } };

export default [
  {
    name: 'gs-page-screen: Google is a page-screened source with a short batch wait',
    async run() {
      assert.ok(PAGE_TITLE_SCREEN_SOURCE_IDS.includes('google'));
      assert.equal(PAGE_TITLE_SCREEN_WAIT_MS.google, 3000);
      const screen = createPageTitleScreen({ screenTitles: async () => ({ verdictsByIndex: answers }) });
      const handle = screen.forSource('google')([job('A'), job('B'), job('C')], { query: 'q', queryIndex: 0, page: 1 });
      assert.equal(handle.waitMs, 3000, 'Google decides its panels in one pass, so it waits briefly for the batch');
      await handle.settled;
      const { open, skipped } = partitionByPageTitleScreen([job('A'), job('B'), job('C')], handle);
      assert.deepEqual(skipped.map(j => j.title), ['B']);
      assert.deepEqual(open.map(j => j.title), ['A', 'C']);
    },
  },
  {
    name: 'gs-page-screen: collection passes screenTitles to the Google task; the shared walk applies it',
    async run() {
      const collection = read('apps/job-search/electron/ipc/jobs/collection.js');
      const googleBranch = collection.slice(collection.indexOf('Google has one result view, but its scroll/preload loop'));
      assert.match(googleBranch.slice(0, 1800), /screenTitles: titleScreenBySource\[sourceId\]/);
      const walker = read('apps/job-search/electron/ipc/browser/manualScraper.js');
      assert.match(walker, /task\.options\?\.screenTitles === 'function'/);
      assert.match(walker, /partitionByPageTitleScreen\(jobsToExpand, titleScreen\)/);
    },
  },
  {
    name: 'gs-page-screen: unclear answers are stamped titlePassDone and still need a role screen',
    async run() {
      const screen = createPageTitleScreen({ screenTitles: async () => ({ verdictsByIndex: answers }) });
      const rows = [job('A'), job('B'), job('C'), job('D')];
      const handle = screen.forSource('google')(rows, { query: 'q', queryIndex: 0 });
      await handle.settled;
      const { open } = partitionByPageTitleScreen(rows, handle);
      const [a, c, d] = open;
      assert.deepEqual(c.roleScreen, { outcome: 'unclear', via: 'page-title', titlePassDone: true });
      assert.equal(needsRoleScreen(a), false);
      assert.equal(needsRoleScreen(c), true);
      assert.equal(titlePassDone(c), true);
      assert.equal(titlePassDone(a), false);
      // Row 3 had no answer in the response: still an answered unclear.
      assert.equal(titlePassDone(d), true);
      assert.equal(needsRoleScreen({}), true);
    },
  },
  {
    name: 'gs-page-screen: a failed or still-pending screen is not stamped as a finished title pass',
    async run() {
      const failing = createPageTitleScreen({ screenTitles: async () => { throw new Error('usage limit'); } });
      const rows = [job('A')];
      const handle = failing.forSource('google')(rows, { query: 'q', queryIndex: 0 });
      await handle.settled;
      assert.equal(partitionByPageTitleScreen(rows, handle).open[0].roleScreen, undefined);
      const hanging = createPageTitleScreen({ callTimeoutMs: 1000, screenTitles: () => new Promise(() => {}) });
      const pending = hanging.forSource('google')(rows, { query: 'q', queryIndex: 0 });
      assert.equal(partitionByPageTitleScreen(rows, pending).open[0].roleScreen, undefined);
    },
  },
  {
    name: 'gs-page-screen: Coordinator rows get a per-member unclear stamp',
    async run() {
      const screen = createPageTitleScreen({
        wantsAll: false,
        titleGroups: [
          { key: 'g1', memberIds: ['m1'], screenTitles: async () => ({ verdictsByIndex: { 0: { outcome: 'unclear' }, 1: { outcome: 'match' } } }) },
          { key: 'g2', memberIds: ['m2'], screenTitles: async () => ({ verdictsByIndex: { 0: { outcome: 'match' }, 1: { outcome: 'unclear' } } }) },
        ],
      });
      const rows = [job('A'), job('B')];
      const handle = screen.forSource('google')(rows, { query: 'q', queryIndex: 0 });
      await handle.settled;
      const { open } = partitionByPageTitleScreen(rows, handle);
      assert.deepEqual(open[0].roleScreens.m1, { outcome: 'unclear', via: 'page-title', titlePassDone: true });
      assert.equal(open[0].roleScreens.m2.outcome, 'match');
      assert.equal(needsRoleScreen(open[0], 'm1'), true);
      assert.equal(needsRoleScreen(open[0], 'm2'), false);
      assert.equal(titlePassDone(open[0], 'm1'), true);
      assert.equal(needsRoleScreen(open[0], 'nobody'), true);
    },
  },
  {
    name: 'gs-page-screen: the Board backstop screens unclear rows',
    async run() {
      const src = read('apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js');
      assert.match(src, /if \(needsRoleScreen\(job\)\) unscreened\.push/);
    },
  },
];
