import assert from 'node:assert/strict';
import { enrichLinkedInDescriptionsBrowser } from '../../apps/job-search/electron/extractors/apiExtractors.js';
import { recordLinkedinEnrichPass } from '../../shared/electron/ipc/jobs/telemetry.js';
import { jobsTelemetry } from '../../shared/electron/ipc/jobs/state.js';

const description = 'Synthetic platform duties include operating reliable services and mentoring teammates. '.repeat(8);
const jobs = n => Array.from({ length: n }, (_, i) => ({ source: 'linkedin', jobkey: `gs-${i}`, title: 'Platform Engineer',
  company: 'Northwind Labs', url: `https://www.linkedin.com/jobs/view/gs-${i}` }));

// Pacing sleeps are real, so the runtime reports every page as already loaded and
// tests abort through the signal where they need a partial pass.
function runtimeFor({ onGoto = () => {}, okFor = () => true, failGoto = null, isClosed = () => false, probe = async () => true, stats = {} } = {}) {
  let current = '';
  stats.contexts = 0;
  stats.gotos = 0;
  const page = {
    setExtraHTTPHeaders: async () => {},
    isClosed,
    goto: async url => {
      current = url; stats.gotos++; onGoto(url);
      const failure = failGoto?.(url, stats.gotos);
      if (failure) throw failure;
      return { status: () => 200 };
    },
    url: () => current,
    evaluate: async fn => {
      if (fn.name === 'listingLivenessPageProbe') return null;
      return okFor(current) ? { ok: true, text: description } : { ok: false, pageTitle: 'Platform Engineer | LinkedIn', ldCount: 1, ldTypes: ['JobPosting'] };
    },
  };
  return {
    probeInternet: probe,
    getStealthBrowser: async () => ({ createBrowserContext: async () => { stats.contexts++; return { newPage: async () => page, close: async () => {} }; } }),
    getStealthBrowserInfo: () => ({ generation: 1, launchedAt: Date.now() }),
  };
}

// The real pacing waits are seconds long; collapse them so the loop runs at test speed.
async function fast(fn) {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (cb, ms, ...args) => realSetTimeout(cb, ms > 100 ? 0 : ms, ...args);
  try { return await fn(); } finally { globalThis.setTimeout = realSetTimeout; }
}

const tests = [
  {
    name: 'linkedin G5: onCheckpoint fires every 10 enriched rows and never passes unenriched rows',
    async run() {
      const batches = [];
      const result = await enrichLinkedInDescriptionsBrowser(jobs(12), null, {
        runtime: runtimeFor({ okFor: url => !url.endsWith('gs-3') }),
        onCheckpoint: rows => { batches.push(rows.map(r => r.jobkey)); },
      });
      assert.equal(result.successCount, 11);
      assert.equal(batches.length, 1, 'one full batch of 10, remainder waits');
      assert.equal(batches[0].length, 10);
      assert.ok(!batches[0].includes('gs-3'));
      assert.ok(batches[0].every(k => result.jobs.find(r => r.jobkey === k)?.description));
      assert.equal(result.partialJobs.length, 11);
      assert.deepEqual(result.uncheckpointedJobs.map(r => r.jobkey), ['gs-11']);
    },
  },
  {
    name: 'linkedin G5: a throwing onCheckpoint does not stop enrichment',
    async run() {
      const result = await enrichLinkedInDescriptionsBrowser(jobs(10), null, {
        runtime: runtimeFor(), onCheckpoint: () => { throw new Error('stage failed'); },
      });
      assert.equal(result.successCount, 10);
      assert.equal(result.jobs.length, 10);
    },
  },
  {
    name: 'linkedin G5: cancel returns the rows enriched so far as partialJobs',
    async run() {
      const controller = new AbortController();
      let navs = 0;
      const result = await enrichLinkedInDescriptionsBrowser(jobs(6), controller.signal, {
        runtime: runtimeFor({ onGoto: () => { if (++navs === 2) controller.abort(); } }),
      });
      assert.equal(result.cancelled, true);
      assert.ok(result.partialJobs.length >= 1 && result.partialJobs.length <= 2);
      assert.ok(result.partialJobs.every(r => r.description));
    },
  },
  {
    name: 'linkedin G5: an already-cancelled call returns an empty partialJobs',
    async run() {
      const controller = new AbortController();
      controller.abort();
      const result = await enrichLinkedInDescriptionsBrowser(jobs(3), controller.signal, { runtime: runtimeFor() });
      assert.equal(result.cancelled, true);
      assert.deepEqual(result.partialJobs, []);
    },
  },
  {
    name: 'linkedin nav-error wall: instant net::ERR with internet up rotates once, then stops as a wall',
    async run() {
      const stats = {};
      const err = () => new Error('net::ERR_HTTP_RESPONSE_CODE_FAILURE at https://www.linkedin.com/jobs/view/x');
      const result = await enrichLinkedInDescriptionsBrowser(jobs(40), null, {
        runtime: runtimeFor({ stats, failGoto: () => err() }),
      });
      assert.equal(result.loginWall, true);
      assert.equal(result.navErrorWall, true);
      assert.equal(result.noInternet, false);
      assert.equal(result.browserUnavailable, false);
      assert.equal(result.contextRotations, 1, 'rotate once, then stop');
      assert.equal(stats.contexts, 2);
      assert.equal(result.navErrors, 10, 'five on the first context, five on the fresh one');
      assert.ok(result.attempted < 40);
      assert.deepEqual(result.navErrorClasses, { 'net::ERR_HTTP_RESPONSE_CODE_FAILURE': 10 });
      assert.match(result.firstNavErrorNote, /^nav-error · net::ERR_HTTP_RESPONSE_CODE_FAILURE/);
    },
  },
  {
    name: 'linkedin nav-error wall: a failed probe still stops as noInternet, not a wall',
    async run() {
      const err = Object.assign(new Error('Navigation timeout of 15000 ms exceeded'), { name: 'TimeoutError' });
      const result = await enrichLinkedInDescriptionsBrowser(jobs(20), null, {
        runtime: runtimeFor({ failGoto: () => err, probe: (() => { let n = 0; return async () => ++n === 1; })() }),
      });
      assert.equal(result.noInternet, true);
      assert.equal(result.navErrorWall, false);
      assert.equal(result.loginWall, false);
      assert.equal(result.navErrors, 2);
      assert.deepEqual(result.navErrorClasses, { TimeoutError: 2 });
    },
  },
  {
    name: 'linkedin nav-error wall: intermittent errors between successes never trip it',
    async run() {
      const result = await enrichLinkedInDescriptionsBrowser(jobs(24), null, {
        runtime: runtimeFor({ failGoto: (url, n) => (n % 4 === 0 ? null : new Error('net::ERR_ABORTED at ' + url)) }),
      });
      assert.equal(result.loginWall, false);
      assert.equal(result.navErrorWall, false);
      assert.equal(result.attempted, 24);
      assert.ok(result.navErrors >= 17);
      assert.equal(result.successCount, 24 - result.navErrors);
    },
  },
  {
    name: 'linkedin dead page: Target closed gets one fresh page, then stops as browser-unavailable',
    async run() {
      const stats = {};
      const result = await enrichLinkedInDescriptionsBrowser(jobs(30), null, {
        runtime: runtimeFor({ stats, failGoto: () => new Error('Protocol error (Page.navigate): Target closed') }),
      });
      assert.equal(result.browserUnavailable, true);
      assert.equal(result.retryable, true);
      assert.match(result.browserError, /Target closed/);
      assert.equal(result.navErrors, 2, 'one try on the original page, one on its replacement');
      assert.equal(stats.contexts, 2);
      assert.equal(result.loginWall, false);
      assert.deepEqual(result.navErrorClasses, { 'target-closed': 2 });
    },
  },
  {
    name: 'linkedin dead page: a closed page whose replacement works keeps going',
    async run() {
      const result = await enrichLinkedInDescriptionsBrowser(jobs(8), null, {
        runtime: runtimeFor({ failGoto: (url, n) => (n === 3 ? new Error('Session closed. Most likely the page has been closed.') : null) }),
      });
      assert.equal(result.browserUnavailable, false);
      assert.equal(result.successCount, 8);
      assert.equal(result.navErrors, 1);
    },
  },
  {
    name: 'linkedin nav-error wall: an authenticated pass demotes to guest before the guest wall stop',
    async run() {
      const runtime = runtimeFor({ failGoto: () => new Error('net::ERR_ABORTED at https://www.linkedin.com/jobs/view/x') });
      const base = runtime.getStealthBrowser;
      runtime.getStealthBrowser = async () => {
        const browser = await base();
        return { ...browser, newPage: async () => ({ ...(await (await browser.createBrowserContext()).newPage()), close: async () => {} }) };
      };
      const result = await enrichLinkedInDescriptionsBrowser(jobs(40), null, { runtime, preferAuthenticated: true });
      assert.equal(result.authenticatedFallback, true);
      assert.equal(result.navErrorWall, true);
      assert.equal(result.loginWall, true);
      assert.equal(result.browserUnavailable, false);
      assert.equal(result.navErrors, 15, 'five authenticated, five guest, five on the rotated guest context');
    },
  },
  {
    name: 'linkedin enrich trail: entries carry navErrorWall, capped navErrorClasses and firstNavErrorNote',
    async run() {
      if (!Array.isArray(jobsTelemetry.linkedinEnrich)) jobsTelemetry.linkedinEnrich = [];
      const classes = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`net::ERR_C${i}`, i + 1]));
      recordLinkedinEnrichPass({ kind: 'search', navErrors: 66, navErrorWall: true, navErrorClasses: classes, firstNavErrorNote: 'nav-error · net::ERR_C0 · https://www.linkedin.com/jobs/view/1' });
      const entry = jobsTelemetry.linkedinEnrich.at(-1);
      assert.equal(entry.navErrorWall, true);
      assert.equal(Object.keys(entry.navErrorClasses).length, 9);
      assert.equal(entry.navErrorClasses.other, 9 + 10 + 11);
      assert.equal(entry.firstNavErrorNote, 'nav-error · net::ERR_C0 · https://www.linkedin.com/jobs/view/1');
      recordLinkedinEnrichPass({ kind: 'search', navErrors: 0 });
      const plain = jobsTelemetry.linkedinEnrich.at(-1);
      assert.equal(plain.navErrorWall, false);
      assert.deepEqual(plain.navErrorClasses, {});
      assert.equal(plain.firstNavErrorNote, null);
    },
  },
];

export default tests.map(t => ({ name: t.name, run: () => fast(t.run) }));
