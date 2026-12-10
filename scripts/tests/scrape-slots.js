import { assert, indeedSitesSeparateFor } from './testHelpers.js';
import {
  siteHostOf,
  scrapeSlotKey,
  withScrapeSlot,
  withScrapeSlots,
  getScrapeSlotSnapshot,
  __resetScrapeSlotsForTests,
} from '../../shared/electron/ipc/scrapeSlots.js';
import { profileIdForSite } from '../../shared/electron/ipc/platformProfileIds.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

const tests = [
  {
    name: 'scrape slots: by default every Indeed country site, and every Glassdoor country site, shares one slot and one folder',
    run: () => {
      const keys = ['INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS', 'INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS'];
      const prior = keys.map(key => process.env[key]);
      for (const key of keys) delete process.env[key];
      try {
        assert(scrapeSlotKey('indeed', 'https://www.indeed.com/jobs') === 'indeed@*');
        assert(scrapeSlotKey('indeed', 'ca.indeed.com') === 'indeed@*', 'www and ca share one Cloudflare zone, so one slot');
        assert(profileIdForSite('indeed', 'https://ca.indeed.com/jobs?q=x') === 'indeed', 'and one folder');
        assert(scrapeSlotKey('glassdoor', 'www.glassdoor.ca') === 'glassdoor@*', 'a Canadian connection lands .com on .ca, so one Glassdoor slot');
        assert(scrapeSlotKey('glassdoor', 'www.glassdoor.com') === 'glassdoor@*');
        assert(profileIdForSite('glassdoor', 'www.glassdoor.ca') === 'glassdoor', 'and one Glassdoor folder');
        assert(scrapeSlotKey('ziprecruiter', 'www.ziprecruiter.com') === 'ziprecruiter@www.ziprecruiter.com', 'other platforms keep host keys');
        process.env.INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS = '1';
        assert(scrapeSlotKey('glassdoor', 'www.glassdoor.ca') === 'glassdoor@www.glassdoor.ca', 'the Glassdoor split setting');
        assert(scrapeSlotKey('indeed', 'ca.indeed.com') === 'indeed@*', 'each split setting is its own platform only');
      } finally {
        keys.forEach((key, index) => {
          if (prior[index] === undefined) delete process.env[key];
          else process.env[key] = prior[index];
        });
      }
    },
  },
  {
    name: 'scrape slots: a site is its own host, so regional Indeed hosts are separate keys',
    run: () => {
      assert(siteHostOf('https://ca.indeed.com/jobs?q=x') === 'ca.indeed.com');
      assert(siteHostOf('www.indeed.com') === 'www.indeed.com');
      assert(siteHostOf('') === null);
      assert(scrapeSlotKey('indeed', 'https://www.indeed.com/jobs') === 'indeed@www.indeed.com');
      assert(scrapeSlotKey('indeed', 'ca.indeed.com') === 'indeed@ca.indeed.com');
      assert(scrapeSlotKey('Glassdoor', 'https://www.glassdoor.ca/Job/x') === 'glassdoor@www.glassdoor.ca');
      assert(scrapeSlotKey('glassdoor', 'www.glassdoor.ca') === 'glassdoor@www.glassdoor.ca');
    },
  },
  {
    name: 'scrape slots: the same site takes turns, different sites run at once',
    run: async () => {
      __resetScrapeSlotsForTests();
      const order = [];
      let releaseA;
      const holdA = new Promise(resolve => { releaseA = resolve; });
      const waits = [];
      const a = withScrapeSlot('indeed@www.indeed.com', async () => { order.push('A:start'); await holdA; order.push('A:end'); },
        { label: 'Coordinator A Indeed', owner: { nodeId: 'a' } });
      await tick();
      const b = withScrapeSlot('indeed@www.indeed.com', async () => { order.push('B:start'); },
        { label: 'Coordinator B Indeed', onWait: info => waits.push(info) });
      const c = withScrapeSlot('indeed@ca.indeed.com', async () => { order.push('C:start'); });
      await c;
      await tick();
      assert(order.join() === 'A:start,C:start', `a different host runs beside the held one (${order})`);
      assert(waits.length === 1 && waits[0].holder === 'Coordinator A Indeed', 'the waiter is told who holds its site');
      const snap = getScrapeSlotSnapshot();
      assert(snap.length === 1 && snap[0].key === 'indeed@www.indeed.com' && snap[0].waiting === 1 && snap[0].holder.owner.nodeId === 'a', JSON.stringify(snap));
      releaseA();
      await Promise.all([a, b]);
      assert(order.join() === 'A:start,C:start,A:end,B:start', `same host waits its turn (${order})`);
      assert(getScrapeSlotSnapshot().length === 0, 'an idle slot is not reported');
    },
  },
  {
    name: 'scrape slots: a failed holder frees the slot, and an abort while waiting skips the work',
    run: async () => {
      __resetScrapeSlotsForTests();
      let threw = false;
      await withScrapeSlot('google@www.google.com', async () => { throw new Error('boom'); }).catch(() => { threw = true; });
      assert(threw);
      let ran = false;
      await withScrapeSlot('google@www.google.com', async () => { ran = true; });
      assert(ran, 'the slot is free after a failure');
      let release;
      const held = withScrapeSlot('google@www.google.com', () => new Promise(resolve => { release = resolve; }));
      await tick();
      const controller = new AbortController();
      let skipped = true;
      const waiting = withScrapeSlot('google@www.google.com', async () => { skipped = false; }, { signal: controller.signal });
      controller.abort();
      let aborted = false;
      await waiting.catch(error => { aborted = error.name === 'AbortError'; });
      release();
      await held;
      assert(aborted && skipped, 'an aborted waiter never runs');
    },
  },
  {
    name: 'scrape slots: the snapshot names each queued caller until it is granted or aborts (finding 8)',
    run: async () => {
      __resetScrapeSlotsForTests();
      let release;
      const held = withScrapeSlot('indeed@*', () => new Promise(resolve => { release = resolve; }),
        { label: 'A', owner: { nodeId: 'node-a', runId: 'run-a', kind: 'coordinator' } });
      await tick();
      const controller = new AbortController();
      const aborting = withScrapeSlot('indeed@*', async () => 'never', { label: 'C', owner: { nodeId: 'node-c', kind: 'coordinator' }, signal: controller.signal });
      const queued = withScrapeSlot('indeed@*', async () => {
        const during = getScrapeSlotSnapshot()[0];
        return during.waiters.map(w => w.owner?.nodeId);
      }, { label: 'B', owner: { nodeId: 'node-b', runId: 'run-b', kind: 'coordinator' } });
      await tick();
      let snap = getScrapeSlotSnapshot()[0];
      assert(snap.holder.owner.nodeId === 'node-a', JSON.stringify(snap));
      assert(snap.waiters.map(w => w.owner.nodeId).join() === 'node-c,node-b', `waiters oldest first: ${JSON.stringify(snap.waiters)}`);
      assert(snap.waiters.every(w => Number.isFinite(w.waitingMs) && w.waitingMs >= 0 && w.label), JSON.stringify(snap.waiters));
      controller.abort();
      await aborting.catch(() => {});
      snap = getScrapeSlotSnapshot()[0];
      assert(snap.waiters.map(w => w.owner.nodeId).join() === 'node-b', `an aborted waiter leaves the list: ${JSON.stringify(snap.waiters)}`);
      release();
      await held;
      const seenWhileHolding = await queued;
      assert(seenWhileHolding.length === 0, `a granted caller is a holder, not a waiter: ${seenWhileHolding}`);
      assert(getScrapeSlotSnapshot().length === 0);
    },
  },
  {
    name: 'scrape slots: several slots are taken in sorted order, so two callers never deadlock',
    run: async () => {
      __resetScrapeSlotsForTests();
      const seen = [];
      await Promise.all([
        withScrapeSlots(['zip@b', 'indeed@a'], async () => { seen.push(1); await tick(); }),
        withScrapeSlots(['indeed@a', 'zip@b'], async () => { seen.push(2); }),
      ]);
      assert(seen.join() === '1,2');
    },
  },
];

// These check per-country Indeed sites, which need the split setting.
export default indeedSitesSeparateFor(tests, [
    "scrape slots: a site is its own host, so regional Indeed hosts are separate keys"
  ]);
