import assert from 'node:assert/strict';
import { enrichLinkedInDescriptionsBrowser } from '../../apps/job-search/electron/extractors/apiExtractors.js';

const description = 'Synthetic platform duties include operating reliable services and mentoring teammates. '.repeat(8);
const jobs = n => Array.from({ length: n }, (_, i) => ({ source: 'linkedin', jobkey: `gs-${i}`, title: 'Platform Engineer',
  company: 'Northwind Labs', url: `https://www.linkedin.com/jobs/view/gs-${i}` }));

// Pacing sleeps are real, so the runtime reports every page as already loaded and
// tests abort through the signal where they need a partial pass.
function runtimeFor({ onGoto = () => {}, okFor = () => true } = {}) {
  let current = '';
  const page = {
    setExtraHTTPHeaders: async () => {},
    goto: async url => { current = url; onGoto(url); return { status: () => 200 }; },
    url: () => current,
    evaluate: async fn => {
      if (fn.name === 'listingLivenessPageProbe') return null;
      return okFor(current) ? { ok: true, text: description } : { ok: false, pageTitle: 'Platform Engineer | LinkedIn', ldCount: 1, ldTypes: ['JobPosting'] };
    },
  };
  return {
    probeInternet: async () => true,
    getStealthBrowser: async () => ({ createBrowserContext: async () => ({ newPage: async () => page, close: async () => {} }) }),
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
];

export default tests.map(t => ({ name: t.name, run: () => fast(t.run) }));
