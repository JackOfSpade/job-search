import assert from 'node:assert/strict';
import { __runWithIpcRequestContextForTests } from '../../shared/electron/ipc/ipcUtils.js';
import {
  manualScraperTelemetry,
  runInScrapeCall,
  setScrapeCallSource,
  sourceSlot,
  currentScrapeCall,
} from '../../shared/electron/ipc/browser/manualScraper/scrapeState.js';
import {
  recordActivityBeat,
  recordManualScraperTelemetry,
  clearManualScraperTelemetry,
  getManualScraperTelemetry,
  resetManualScraperTelemetry,
  setActivitySink,
  withInFlight,
} from '../../shared/electron/ipc/browser/manualScraper/scrapeTelemetry.js';
import { attachPageDiagnostics, waitIfPaused } from '../../shared/electron/ipc/browser/manualScraper/scrapeBrowser.js';
import { buildJobsPipelineSnapshot } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';

const sender = { id: 71719, getURL: () => 'file:///synthetic/index.html' };
const report = () => __runWithIpcRequestContextForTests(
  { sender, nodeId: null, channel: 'bug-report' },
  () => buildJobsPipelineSnapshot(new Set(), sender.id, null, [], false, new Set(), new Set()),
);
// Yield to the microtask/macrotask queue so two calls genuinely interleave.
const later = () => new Promise(resolve => setTimeout(resolve, 0));

function clean() {
  resetManualScraperTelemetry();
  setActivitySink(null);
  manualScraperTelemetry.paused = false;
  manualScraperTelemetry.consoleLogs = [];
  manualScraperTelemetry.networkErrors = [];
}

// A page stand-in for attachPageDiagnostics: only the surface the handlers use.
function fakePage() {
  const handlers = new Map();
  return {
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    emit(event, payload) {
      for (const fn of handlers.get(event) || []) fn(payload);
    },
    mainFrame() { return 'main-frame'; },
  };
}

const fakeConsoleMessage = (text, url = 'https://indeed.test/page') => ({
  type: () => 'error',
  text: () => text,
  location: () => ({ url, lineNumber: 7 }),
});

const fakeFailedRequest = (url = 'https://indeed.test/missing.js') => ({
  url: () => url,
  method: () => 'GET',
  failure: () => ({ errorText: 'net::ERR_FAILED' }),
});

const fakeErrorResponse = (status, url = 'https://indeed.test/api') => ({
  status: () => status,
  url: () => url,
  frame: () => 'main-frame',
  request: () => ({ resourceType: () => 'document', method: () => 'GET' }),
});

export default [
  {
    name: 'per-source state: each scrape call\'s beats reach only its own sink and carry its sourceId',
    async run() {
      clean();
      const aBeats = [];
      const bBeats = [];
      const runA = runInScrapeCall({ sink: beat => aBeats.push(beat) }, async () => {
        setScrapeCallSource('indeed');
        recordActivityBeat({ status: 'a-first' });
        await later();
        recordActivityBeat({ status: 'a-second' });
      });
      const runB = runInScrapeCall({ sink: beat => bBeats.push(beat) }, async () => {
        setScrapeCallSource('linkedin');
        recordActivityBeat({ status: 'b-first' });
        await later();
        recordActivityBeat({ status: 'b-second' });
      });
      await Promise.all([runA, runB]);

      assert.deepEqual(aBeats.map(beat => beat.status), ['a-first', 'a-second']);
      assert.deepEqual(bBeats.map(beat => beat.status), ['b-first', 'b-second']);
      assert.deepEqual(aBeats.map(beat => beat.sourceId), ['indeed', 'indeed']);
      assert.deepEqual(bBeats.map(beat => beat.sourceId), ['linkedin', 'linkedin']);
      const snap = getManualScraperTelemetry();
      assert.equal(snap.bySource.indeed.beat.status, 'a-second');
      assert.equal(snap.bySource.linkedin.beat.status, 'b-second');
    },
  },
  {
    name: 'per-source state: one call finishing does not stop the other call\'s sink',
    async run() {
      clean();
      const bBeats = [];
      // A completes its whole run BEFORE B emits its last beat.
      const finishedA = runInScrapeCall({ sink: () => {} }, async () => {
        setScrapeCallSource('indeed');
        recordActivityBeat({ status: 'a-only' });
      });
      await runInScrapeCall({ sink: beat => bBeats.push(beat) }, async () => {
        setScrapeCallSource('linkedin');
        recordActivityBeat({ status: 'b-before' });
        await finishedA;
        recordActivityBeat({ status: 'b-after-a-finished' });
      });

      assert.deepEqual(bBeats.map(beat => beat.status), ['b-before', 'b-after-a-finished']);
      assert.equal(getManualScraperTelemetry().bySource.linkedin.beat.status, 'b-after-a-finished');
    },
  },
  {
    name: 'per-source state: withInFlight in one source finishing leaves the other source\'s in-flight marker',
    async run() {
      clean();
      let releaseA;
      let releaseB;
      const gateA = new Promise(resolve => { releaseA = resolve; });
      const gateB = new Promise(resolve => { releaseB = resolve; });
      const runA = runInScrapeCall({}, async () => {
        setScrapeCallSource('indeed');
        await withInFlight('indeed-detail', 'card 4', () => gateA);
      });
      const runB = runInScrapeCall({}, async () => {
        setScrapeCallSource('linkedin');
        await withInFlight('linkedin-detail', 'card 9', () => gateB);
      });
      await later();
      await later();

      let snap = getManualScraperTelemetry();
      assert.equal(snap.bySource.indeed.inFlight.label, 'indeed-detail');
      assert.equal(snap.bySource.linkedin.inFlight.label, 'linkedin-detail');
      // The flat marker belongs to whichever step started last — here LinkedIn's.
      assert.equal(snap.inFlight.label, 'linkedin-detail');

      releaseA();
      await runA;
      snap = getManualScraperTelemetry();
      assert.equal(snap.bySource.indeed.inFlight, null);
      assert.equal(snap.bySource.linkedin.inFlight.label, 'linkedin-detail');
      assert.equal(snap.inFlight.label, 'linkedin-detail');

      releaseB();
      await runB;
      assert.equal(getManualScraperTelemetry().bySource.linkedin.inFlight, null);
    },
  },

  {
    name: 'per-source state: pausing one source does not pause the other, while flat paused reads true',
    async run() {
      clean();
      // Indeed's overlay reads paused until the test lifts it; LinkedIn's never does.
      let indeedPaused = true;
      const indeedPage = { evaluate: async () => indeedPaused };
      const linkedinPage = { evaluate: async () => false };
      let indeedPolled;
      const indeedHasPolled = new Promise(resolve => { indeedPolled = resolve; });
      const runA = runInScrapeCall({}, async () => {
        setScrapeCallSource('indeed');
        const wait = waitIfPaused(indeedPage, null);
        await later();
        indeedPolled();
        return wait;
      });
      const runB = runInScrapeCall({}, async () => {
        setScrapeCallSource('linkedin');
        await indeedHasPolled;
        return waitIfPaused(linkedinPage, null);
      });
      assert.equal(await runB, 'ok');

      const snap = getManualScraperTelemetry();
      assert.equal(snap.bySource.indeed.paused, true);
      assert.equal(snap.bySource.linkedin.paused, false);
      // LinkedIn's poll moved the shared flat flag to false, but Indeed is still
      // waiting on the user, so the report-facing flag must still say paused.
      assert.equal(snap.paused, true);

      indeedPaused = false;
      assert.equal(await runA, 'ok');
      assert.equal(getManualScraperTelemetry().bySource.indeed.paused, false);
      assert.equal(getManualScraperTelemetry().paused, false);
    },
  },
  {
    name: 'per-source state: attachPageDiagnostics tags entries with sourceId and fills that source\'s slot up to the cap',
    async run() {
      clean();
      const indeedPage = fakePage();
      attachPageDiagnostics(indeedPage, { sourceId: 'indeed', navStatusRef: { last: null } });

      // 70 console errors: the per-source ring keeps the newest 60.
      for (let i = 0; i < 70; i++) {
        indeedPage.emit('console', fakeConsoleMessage(`console-${i}`));
      }
      // 40 network failures: the per-source ring keeps the newest 30.
      for (let i = 0; i < 40; i++) {
        indeedPage.emit('requestfailed', fakeFailedRequest(`https://indeed.test/miss-${i}.js`));
      }
      // A 503 document response is also a network error and feeds navStatus.
      const navStatusRef = { last: null };
      const linkedinPage = fakePage();
      attachPageDiagnostics(linkedinPage, { sourceId: 'linkedin', navStatusRef });
      linkedinPage.emit('response', fakeErrorResponse(503, 'https://linkedin.test/blocked'));

      const snap = getManualScraperTelemetry();
      assert.equal(snap.bySource.indeed.consoleLogs.length, 60);
      assert.equal(snap.bySource.indeed.consoleLogs.at(-1).text, 'console-69');
      assert.ok(snap.bySource.indeed.consoleLogs.every(entry => entry.sourceId === 'indeed'));
      assert.equal(snap.bySource.indeed.networkErrors.length, 30);
      assert.equal(snap.bySource.indeed.networkErrors.at(-1).url, 'https://indeed.test/miss-39.js');
      assert.ok(snap.bySource.indeed.networkErrors.every(entry => entry.sourceId === 'indeed'));

      // The other source's rows never land in Indeed's slot.
      assert.equal(snap.bySource.linkedin.consoleLogs.length, 0);
      assert.equal(snap.bySource.linkedin.networkErrors.length, 1);
      assert.equal(snap.bySource.linkedin.networkErrors[0].status, 503);
      assert.equal(snap.bySource.linkedin.networkErrors[0].sourceId, 'linkedin');
      assert.equal(navStatusRef.last, 503);

      // The flat rings keep their old caps and now carry sourceId.
      assert.equal(snap.consoleLogs.length, 60);
      assert.equal(snap.networkErrors.length, 30);
    },
  },
  {
    name: 'per-source state: clearing one call\'s telemetry leaves a still-running source\'s flat active intact',
    async run() {
      clean();
      let releaseB;
      const bGate = new Promise(resolve => { releaseB = resolve; });
      let bRecorded;
      const bHasRecorded = new Promise(resolve => { bRecorded = resolve; });
      let bPromise = null;

      await runInScrapeCall({}, async () => {
        setScrapeCallSource('indeed');
        recordManualScraperTelemetry({ phase: 'source-start', sourceId: 'indeed', srcName: 'Indeed' });
        bPromise = runInScrapeCall({}, async () => {
          setScrapeCallSource('linkedin');
          recordManualScraperTelemetry({ phase: 'page-extract', sourceId: 'linkedin', srcName: 'LinkedIn' });
          bRecorded();
          await bGate; // still running when Indeed starts and finishes
        });
        await bHasRecorded;
        clearManualScraperTelemetry('finished');

        const snap = getManualScraperTelemetry();
        assert.equal(snap.active.phase, 'page-extract');
        assert.equal(snap.active.sourceId, 'linkedin');
        assert.equal(snap.bySource.indeed.active.phase, 'finished');
        assert.equal(snap.bySource.linkedin.active.phase, 'page-extract');

        releaseB();
        await bPromise;
      });
      // Neither call is still open, so the shared context is gone.
      assert.equal(currentScrapeCall(), null);
    },
  },
  {
    name: 'per-source state: a source slot\'s active merges only that source\'s own rows',
    async run() {
      clean();
      await Promise.all([
        runInScrapeCall({}, async () => {
          setScrapeCallSource('indeed');
          recordManualScraperTelemetry({ phase: 'detail-open', sourceId: 'indeed', key: 'indeed-card-7', reason: 'panel-429' });
          await later();
        }),
        runInScrapeCall({}, async () => {
          await later();
          setScrapeCallSource('glassdoor');
          recordManualScraperTelemetry({ phase: 'detail-open', sourceId: 'glassdoor', count: 4 });
        }),
      ]);
      const snap = getManualScraperTelemetry();
      assert.equal(snap.bySource.glassdoor.active.count, 4);
      assert.equal(snap.bySource.glassdoor.active.key, undefined, 'Indeed\'s card key must not appear in Glassdoor\'s slot');
      assert.equal(snap.bySource.glassdoor.active.reason, undefined);
      assert.equal(snap.bySource.indeed.active.key, 'indeed-card-7');
    },
  },
  {
    name: 'per-source state: outside any call the beat falls back to the last recorded sourceId and the global sink',
    async run() {
      clean();
      const beats = [];
      recordManualScraperTelemetry({ phase: 'source-start', sourceId: 'glassdoor', srcName: 'Glassdoor' });
      setActivitySink(beat => beats.push(beat));
      recordActivityBeat({ status: 'outside-call' });

      assert.equal(beats.length, 1);
      assert.equal(beats[0].sourceId, 'glassdoor');
      assert.equal(beats[0].status, 'outside-call');
      const snap = getManualScraperTelemetry();
      assert.equal(snap.beat.sourceId, 'glassdoor');
      assert.equal(snap.bySource.glassdoor.beat.status, 'outside-call');
    },
  },
  {
    name: 'per-source state: the bug report prints one Platform line per concurrently active source and tags console/network rows',
    async run() {
      clean();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let ready = 0;
      let resolveReady;
      const allReady = new Promise(resolve => { resolveReady = resolve; });
      const markReady = () => { ready += 1; if (ready === 2) resolveReady(); };

      const runs = [
        { sourceId: 'indeed', name: 'Indeed', pid: 4101, launchedAt: 1_000 },
        { sourceId: 'linkedin', name: 'LinkedIn', pid: 4102, launchedAt: 2_000 },
      ].map(({ sourceId, name, pid, launchedAt }) => runInScrapeCall({}, async () => {
        setScrapeCallSource(sourceId);
        recordManualScraperTelemetry({ phase: 'source-start', sourceId, srcName: name });
        recordActivityBeat({ status: 'walking', srcName: name, queryIndex: 1, queryTotal: 3 });
        sourceSlot(sourceId).browser = { running: true, sourceId, pid, launchedAt };
        markReady();
        await gate;
      }));
      await allReady;

      manualScraperTelemetry.consoleLogs = [{
        ts: Date.now(), type: 'error', text: 'boom', url: 'https://indeed.test/x', line: 3, sourceId: 'indeed',
      }];
      manualScraperTelemetry.networkErrors = [{
        ts: Date.now(), method: 'GET', url: 'https://linkedin.test/y', status: 503, errorText: null, sourceId: 'linkedin',
      }];

      const text = report();
      const platformLines = text.split('\n').filter(line => line.startsWith('- Platform '));
      assert.equal(platformLines.length, 2);
      const indeedLine = platformLines.find(line => line.startsWith('- Platform Indeed: '));
      const linkedinLine = platformLines.find(line => line.startsWith('- Platform LinkedIn: '));
      assert.ok(indeedLine, `expected an Indeed platform line in:\n${platformLines.join('\n')}`);
      assert.ok(linkedinLine, `expected a LinkedIn platform line in:\n${platformLines.join('\n')}`);
      assert.ok(indeedLine.includes('running Chrome pid 4101 · beat '), indeedLine);
      assert.ok(linkedinLine.includes('running Chrome pid 4102 · beat '), linkedinLine);
      assert.ok(indeedLine.includes('not paused'), indeedLine);
      // Every entry keeps its source tag in the interleaved console/network rings.
      assert.ok(text.includes('[indeed] [error] '), 'expected a source-tagged console row');
      assert.ok(text.includes('[linkedin] GET '), 'expected a source-tagged network row');
      assert.ok(!text.includes('[-0s] [error]'), 'console rows must not print untagged');

      release();
      await Promise.all(runs);
    },
  },
];
