import { assert } from './testHelpers.js';
import { w4Jobs } from '../test-dependencies.js';

import { fetchDiceListings, DICE_THROTTLE_RETRY_WAITS_MS } from '../../apps/job-search/electron/extractors/apiExtractors.js';

const { completedJobSourceIds, listWalkStoppedByPageError } = w4Jobs;

const diceRow = (id) => ({
  id: `dice-${id}`,
  title: `Engineer ${id}`,
  companyName: 'Acme',
  detailsPageUrl: `https://www.dice.com/job-detail/dice-${id}`,
  postedDate: 'today',
});
const okPage = (ids, total) => ({ ok: true, status: 200, json: { data: ids.map(diceRow), meta: { totalHits: total } } });
const throttled = () => ({ ok: false, status: 429, warning: { code: 'http-429', severity: 'throttle', evidence: 'throttled' }, json: null });
const fullPage = Array.from({ length: 1000 }, (_, i) => i + 1);
const pageOf = (url) => new URL(url).searchParams.get('page');

const complete = (stopReasons) => {
  const data = { stopReasons };
  return completedJobSourceIds({
    activeSourceIds: ['dice', 'indeed'],
    sourceStatuses: { dice: 'done', indeed: 'done' },
    pageErrorSourceIds: listWalkStoppedByPageError(data) ? ['dice'] : [],
  });
};

export default [
  {
    name: 'dice throttle ladder is exported with the designed waits',
    run: () => {
      assert(JSON.stringify(DICE_THROTTLE_RETRY_WAITS_MS) === JSON.stringify([30000, 60000, 120000, 180000, 300000, 300000, 300000]), 'ladder mismatch');
    },
  },
  {
    name: 'dice 429 is retried on the same page and the walk continues',
    run: async () => {
      const seen = [];
      const waits = [];
      let ends = 0;
      let page2 = 0;
      const result = await fetchDiceListings('engineer', '', null, null, null, {
        interPageDelayMs: 0,
        requestPage: async (url) => {
          seen.push(pageOf(url));
          if (pageOf(url) === '1') return okPage(fullPage, 1002);
          page2++;
          return page2 <= 2 ? throttled() : okPage([2001, 2002], 1002);
        },
        throttleRetry: { waitsMs: [5, 5, 5], onWait: (w) => waits.push(w), onWaitEnd: () => { ends++; } },
      });
      assert(seen.filter((p) => p === '2').length === 3, `page 2 requested ${seen.join(',')}`);
      assert(result.items.length === 1002, `items ${result.items.length}`);
      assert(result.items.some((i) => /2002/.test(i.title)), 'rows from retried page present');
      assert(!result.truncated, 'must not be truncated');
      assert(result.warning?.code !== 'http-429', `warning ${JSON.stringify(result.warning)}`);
      assert(!result.stopReasons.some((s) => s.stopReason === 'page-error'), 'no page-error');
      assert(waits.length === 2 && waits[0].attempt === 1 && waits[1].attempt === 2 && waits[0].attempts === 3, `waits ${JSON.stringify(waits)}`);
      assert(ends === 2, `onWaitEnd calls ${ends}`);
    },
  },
  {
    name: 'dice 429 forever exhausts the ladder into page-error',
    run: async () => {
      let page2 = 0;
      const result = await fetchDiceListings('engineer', '', null, null, null, {
        interPageDelayMs: 0,
        requestPage: async (url) => {
          if (pageOf(url) === '1') return okPage(fullPage, 5000);
          page2++;
          return throttled();
        },
        throttleRetry: { waitsMs: [5, 5] },
      });
      assert(page2 === 3, `expected 3 requests, got ${page2}`);
      assert(result.truncated === true, 'truncated');
      assert(result.stopReasons.at(-1)?.stopReason === 'page-error', 'page-error');
      assert(result.warning?.code === 'http-429', `warning ${result.warning?.code}`);
    },
  },
  {
    name: 'dice provider block is never retried with throttleRetry set',
    run: async () => {
      let requests = 0;
      let waited = 0;
      const result = await fetchDiceListings('engineer', '', null, null, null, {
        interPageDelayMs: 0,
        requestPage: async () => {
          requests++;
          return { ok: false, status: 503, warning: { code: 'http-503', severity: 'block', evidence: 'blocked' }, json: null };
        },
        throttleRetry: { waitsMs: [5, 5], onWait: () => { waited++; } },
      });
      assert(requests === 1 && waited === 0, `requests ${requests} waits ${waited}`);
      assert(result.warning?.code === 'http-503', 'block warning kept');
    },
  },
  {
    name: 'dice abort during a throttle wait throws Aborted promptly',
    run: async () => {
      const controller = new AbortController();
      let requests = 0;
      let message = null;
      const started = Date.now();
      try {
        await fetchDiceListings('engineer', '', controller.signal, null, null, {
          interPageDelayMs: 0,
          requestPage: async () => { requests++; return throttled(); },
          throttleRetry: { waitsMs: [5000], onWait: () => controller.abort() },
        });
      } catch (error) {
        message = error.message;
      }
      assert(message === 'Aborted', `message ${message}`);
      assert(requests === 1, `requests ${requests}`);
      assert(Date.now() - started < 2000, 'abort must be prompt');
    },
  },
  {
    name: 'dice shared gate delays another query until gate.until',
    run: async () => {
      const gate = { until: 0 };
      const times = { second: [] };
      let firstThrottled = false;
      const first = fetchDiceListings('alpha', '', null, null, null, {
        interPageDelayMs: 0,
        requestPage: async () => {
          if (!firstThrottled) { firstThrottled = true; return throttled(); }
          return okPage([1], 1);
        },
        throttleRetry: { waitsMs: [40], gate },
      });
      // The first call's 429 sets gate.until synchronously-after its first request.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const until = gate.until;
      assert(until > Date.now(), 'gate.until must be in the future');
      const second = fetchDiceListings('beta', '', null, null, null, {
        interPageDelayMs: 0,
        requestPage: async () => { times.second.push(Date.now()); return okPage([2], 1); },
        throttleRetry: { waitsMs: [40], gate },
      });
      await Promise.all([first, second]);
      assert(times.second.length === 1 && times.second[0] >= until, `second started ${times.second[0]} before ${until}`);
    },
  },
  {
    name: 'dice 429 without throttleRetry stays one request',
    run: async () => {
      let requests = 0;
      const result = await fetchDiceListings('engineer', '', null, null, null, {
        interPageDelayMs: 0,
        requestPage: async () => { requests++; return throttled(); },
      });
      assert(requests === 1, `requests ${requests}`);
      assert(result.truncated === true && result.warning?.code === 'http-429', 'existing page-error handling');
    },
  },
  {
    name: 'dice page-error stop is excluded from completedSourceIds',
    run: () => {
      for (const reasons of [['page-error'], new Set(['empty-page', 'page-error']), [{ page: 2, stopReason: 'page-error' }]]) {
        const out = complete(reasons);
        assert(out.join(',') === 'indeed', `page-error must drop dice, got ${out.join(',')}`);
      }
    },
  },
  {
    name: 'dice truncated only by a configured limit stays completed',
    run: () => {
      for (const reason of ['jobs-per-platform', 'auto-jobs-per-platform', 'pages-per-platform', 'page-ceiling', 'provider-total', 'empty-page', 'short-page']) {
        const out = complete([reason]);
        assert(out.join(',') === 'dice,indeed', `${reason} must stay completed, got ${out.join(',')}`);
      }
    },
  },
];
