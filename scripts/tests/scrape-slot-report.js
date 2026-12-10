// Bug report for Coordinators running at once (stage D of
// docs/coordinator-parallel-scrape-design.md): busy site slots, browser
// folders, per-node scrape liveness, the Browser Scrape section narrowed to the
// reported hub, node-tagged PERF step marks and per-stream write waits.
import assert from 'node:assert/strict';
import {
  browserFolderLines,
  scopeBrowserScrapeToReport,
  scrapeLivenessForNode,
  scrapeSlotLines,
  scrapeSlotsMarkdown,
  slotWaitActivityText,
  slotWaitsByNode,
  SCRAPE_SLOTS_HEADING,
} from '../../shared/electron/ipc/bugReport/scrapeSlotLines.js';
import { ipcMain } from 'electron';
import { reportCorrelationDigest } from '../../shared/electron/ipc/bugReport/helpers.js';
import {
  getScrapeSlotSnapshot,
  withScrapeSlot,
  __resetScrapeSlotsForTests,
} from '../../shared/electron/ipc/scrapeSlots.js';
import { __runWithIpcRequestContextForTests, handleSafe } from '../../shared/electron/ipc/ipcUtils.js';
import { manualScraperTelemetry, runInScrapeCall, setScrapeCallSource, sourceSlot } from '../../shared/electron/ipc/browser/manualScraper/scrapeState.js';
import { recordActivityBeat, recordManualScraperTelemetry, resetManualScraperTelemetry, getManualScraperTelemetry, setActivitySink } from '../../shared/electron/ipc/browser/manualScraper/scrapeTelemetry.js';
import { buildJobsPipelineSnapshot, listingStreamWriteStateLine } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';
import { mainStallTick, noteMainRequest, noteMainStep, noteSystemSleep, performanceDiagnosticsMarkdown, mainStepNodeTag } from '../../shared/electron/ipc/perfDiagnostics.js';
import { jobListingStreamKey, jobListingStreamWriteState } from '../../shared/electron/ipc/jobListingStream.js';
import { generateMarkdown } from '../../shared/electron/ipc/bugReport.js';
import { applyBugReportCode } from '../../shared/src/utils/bugReportCodes.js';

const NODE_A = 'coordinator-node-aaaa-1111';
const NODE_B = 'coordinator-node-bbbb-2222';
const RUN_A = 'run-aaaa-0001';
const RUN_B = 'run-bbbb-0002';
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function cleanScrape() {
  resetManualScraperTelemetry();
  setActivitySink(null);
  manualScraperTelemetry.paused = false;
}

const tests = [
  {
    name: 'scrape slot report: each busy site names its holder by digest, how long it held and waited, and how many wait',
    async run() {
      __resetScrapeSlotsForTests();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const holderA = withScrapeSlot('indeed@www.indeed.com', () => gate, {
        label: `job Indeed scrape on www.indeed.com (${NODE_A})`,
        owner: { nodeId: NODE_A, runId: RUN_A, kind: 'coordinator' },
      });
      await tick();
      const waiterB = withScrapeSlot('indeed@www.indeed.com', () => 'b', {
        label: `job Indeed scrape on www.indeed.com (${NODE_B})`,
        owner: { nodeId: NODE_B, runId: RUN_B, kind: 'coordinator' },
      });
      await tick();
      const lines = scrapeSlotLines(getScrapeSlotSnapshot());
      const text = lines.join('\n');
      assert.equal(lines[0], '- Site slots busy: 1');
      assert.ok(text.includes('`indeed@www.indeed.com`'), text);
      assert.ok(text.includes(`Coordinator ${reportCorrelationDigest(NODE_A)}, run ${reportCorrelationDigest(RUN_A)}`), text);
      assert.ok(text.includes(`(${reportCorrelationDigest(NODE_A)})`), `the label's node id is a digest: ${text}`);
      assert.ok(/held \d+s · waited \d+s for it · 1 waiting/u.test(text), text);
      assert.ok(!text.includes(NODE_A) && !text.includes(RUN_A) && !text.includes(NODE_B), 'no raw ids');
      release();
      assert.equal(await waiterB, 'b');
      await holderA;
      assert.deepEqual(scrapeSlotLines(getScrapeSlotSnapshot()), ['- Site slots: none busy (no site is being scraped or waited for).']);
      // A holder record that is not there (granting/releasing) is said, not guessed.
      assert.ok(scrapeSlotLines([{ key: 'glassdoor@www.glassdoor.ca', holder: null, waiting: 2 }]).join('\n')
        .includes('`glassdoor@www.glassdoor.ca`: holder not recorded (being granted or released) · 2 waiting'));
      assert.ok(scrapeSlotLines([{ key: '/Users/me/x', holder: null, waiting: 0 }]).join('\n').includes('(withheld key)'));
    },
  },
  {
    name: 'scrape slot report: queued callers are listed by digest on the slot line and mapped per node (finding 8)',
    async run() {
      __resetScrapeSlotsForTests();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const holderA = withScrapeSlot('indeed@*', () => gate, { label: 'job Indeed scrape', owner: { nodeId: NODE_A, runId: RUN_A, kind: 'coordinator' } });
      await tick();
      const waiterB = withScrapeSlot('indeed@*', () => 'b', { label: `job Indeed scrape (${NODE_B})`, owner: { nodeId: NODE_B, runId: RUN_B, kind: 'coordinator' } });
      await tick();
      const snapshot = getScrapeSlotSnapshot();
      const text = scrapeSlotLines(snapshot).join('\n');
      assert.ok(text.includes(`1 waiting (Coordinator ${reportCorrelationDigest(NODE_B)} (`), text);
      assert.ok(!text.includes(NODE_A) && !text.includes(NODE_B) && !text.includes(RUN_B), `no raw ids: ${text}`);
      const waits = slotWaitsByNode(snapshot);
      assert.deepEqual([...waits.keys()], [NODE_B], 'only the queued node, not the holder');
      const note = slotWaitActivityText(waits.get(NODE_B));
      assert.ok(note.startsWith(`⏳ waiting for site slot \`indeed@*\` (held by Coordinator ${reportCorrelationDigest(NODE_A)}, waiting `), note);
      assert.ok(!note.includes(NODE_A) && !note.includes(NODE_B), note);
      release();
      assert.equal(await waiterB, 'b');
      await holderA;
      assert.equal(slotWaitsByNode(getScrapeSlotSnapshot()).size, 0, 'a granted caller is no longer waiting');
      // A node on two queues keeps its longest wait; a missing holder is said, not guessed.
      const two = slotWaitsByNode([
        { key: 'indeed@*', holder: null, waiting: 1, waiters: [{ owner: { nodeId: NODE_B }, waitingMs: 5_000 }] },
        { key: 'glassdoor@www.glassdoor.com', holder: { owner: { nodeId: NODE_A, kind: 'search' } }, waiting: 1, waiters: [{ owner: { nodeId: NODE_B }, waitingMs: 90_000 }] },
      ]);
      assert.equal(slotWaitActivityText(two.get(NODE_B)), `⏳ waiting for site slot \`glassdoor@www.glassdoor.com\` (held by Job Search ${reportCorrelationDigest(NODE_A)}, waiting 1m 30s)`);
      assert.equal(slotWaitActivityText({ key: 'indeed@*', holderOwner: null, waitingMs: null }), '⏳ waiting for site slot `indeed@*` (holder not recorded)');
    },
  },
  {
    name: 'scrape slot report: Active IPC Tasks shows a Coordinator queued >3m behind a site slot as waiting, not possibly hung (finding 8)',
    async run() {
      __resetScrapeSlotsForTests();
      cleanScrape();
      ipcMain.__clearInvokeHandlers();
      const sender = { id: 93939, isDestroyed: () => false, once: () => {}, removeListener: () => {}, send: () => {}, getURL: () => 'file:///synthetic/index.html' };
      let releaseA;
      const gateA = new Promise(resolve => { releaseA = resolve; });
      const holderA = withScrapeSlot('indeed@*', () => gateA, { label: 'job Indeed scrape', owner: { nodeId: NODE_A, runId: RUN_A, kind: 'coordinator' } });
      await tick();
      handleSafe('scrape-slot-wait-report-test', async (_event, args) => ({ result: await withScrapeSlot('indeed@*', () => 'scraped', {
        label: 'job Indeed scrape', owner: { nodeId: args.nodeId, runId: RUN_B, kind: 'coordinator' },
      }) }));
      const runB = ipcMain.__getInvokeHandler('scrape-slot-wait-report-test')({ sender }, { nodeId: NODE_B });
      await tick();
      const realNow = Date.now;
      const later = realNow() + 4 * 60_000;
      const payload = { nodes: [], edges: [], drawings: [], eventLogs: [], description: 'Synthetic slot wait', filterCode: 'FULL' };
      let report;
      Date.now = () => later;
      try { report = generateMarkdown(payload, sender.id).markdown; } finally { Date.now = realNow; }
      const section = report.slice(report.indexOf('## Active IPC Tasks'), report.indexOf('## Active IPC Tasks') + 4000);
      const row = section.split('\n').find(line => line.startsWith(`| \`${reportCorrelationDigest(NODE_B)}\``));
      assert.ok(row, section);
      assert.ok(row.includes(`⏳ waiting for site slot \`indeed@*\` (held by Coordinator ${reportCorrelationDigest(NODE_A)}, waiting 4m`), row);
      assert.ok(!row.includes('possibly hung'), `a queued Coordinator is not hung: ${row}`);
      assert.ok(!section.includes(NODE_A) && !section.includes(NODE_B), 'no raw node ids');
      releaseA();
      assert.equal((await runB).result, 'scraped');
      await holderA;
      ipcMain.__clearInvokeHandlers();
    },
  },
  {
    name: 'scrape slot report: a queued branch does not hide a stuck sibling branch that holds a site slot (finding 8)',
    async run() {
      __resetScrapeSlotsForTests();
      cleanScrape();
      ipcMain.__clearInvokeHandlers();
      const sender = { id: 93940, isDestroyed: () => false, once: () => {}, removeListener: () => {}, send: () => {}, getURL: () => 'file:///synthetic/index.html' };
      const ownerB = { nodeId: NODE_B, runId: RUN_B, kind: 'coordinator' };
      // Pure map: the holder flag is set only for a node that also holds a slot.
      const mapped = slotWaitsByNode([
        { key: 'indeed@*', holder: { owner: { nodeId: NODE_A, kind: 'coordinator' } }, waiting: 1, waiters: [{ owner: ownerB, waitingMs: 1_000 }] },
        { key: 'glassdoor@www.glassdoor.com', holder: { owner: ownerB }, waiting: 0, waiters: [] },
      ]);
      assert.equal(mapped.get(NODE_B).holdsSlot, true);
      assert.equal(slotWaitsByNode([{ key: 'indeed@*', holder: { owner: { nodeId: NODE_A } }, waiting: 1, waiters: [{ owner: ownerB, waitingMs: 1 }] }]).get(NODE_B).holdsSlot, false);
      let releaseA;
      const gateA = new Promise(resolve => { releaseA = resolve; });
      const holderA = withScrapeSlot('indeed@*', () => gateA, { label: 'job Indeed scrape', owner: { nodeId: NODE_A, runId: RUN_A, kind: 'coordinator' } });
      await tick();
      // Coordinator B: its Glassdoor branch holds its slot and goes silent
      // (stuck), its Indeed branch queues behind A.
      let releaseGlassdoor;
      const gateGlassdoor = new Promise(resolve => { releaseGlassdoor = resolve; });
      handleSafe('scrape-slot-stuck-sibling-test', async (_event, args) => {
        const owner = { nodeId: args.nodeId, runId: RUN_B, kind: 'coordinator' };
        const [glassdoor, indeed] = await Promise.all([
          withScrapeSlot('glassdoor@www.glassdoor.com', () => gateGlassdoor.then(() => 'gd'), { label: 'job Glassdoor scrape', owner }),
          withScrapeSlot('indeed@*', () => 'in', { label: 'job Indeed scrape', owner }),
        ]);
        return { result: `${glassdoor}+${indeed}` };
      });
      const runB = ipcMain.__getInvokeHandler('scrape-slot-stuck-sibling-test')({ sender }, { nodeId: NODE_B });
      await tick();
      const realNow = Date.now;
      const later = realNow() + 4 * 60_000;
      const payload = { nodes: [], edges: [], drawings: [], eventLogs: [], description: 'Synthetic stuck sibling', filterCode: 'FULL' };
      let report;
      Date.now = () => later;
      try { report = generateMarkdown(payload, sender.id).markdown; } finally { Date.now = realNow; }
      const section = report.slice(report.indexOf('## Active IPC Tasks'), report.indexOf('## Active IPC Tasks') + 4000);
      const row = section.split('\n').find(line => line.startsWith(`| \`${reportCorrelationDigest(NODE_B)}\``));
      assert.ok(row, section);
      assert.ok(row.includes('⏳ waiting for site slot `indeed@*`'), row);
      assert.ok(row.includes('possibly hung'), `a node whose scraping branch is silent >3m is still flagged: ${row}`);
      releaseGlassdoor();
      releaseA();
      assert.equal((await runB).result, 'gd+in');
      await holderA;
      ipcMain.__clearInvokeHandlers();
    },
  },
  {
    name: 'scrape slot report: every browser folder shows disk, seed, reservation, lock holder and queue, never its path',
    run() {
      const now = 1_800_000_000_000;
      const lines = browserFolderLines({
        shared: { dir: '/Users/me/Library/browser-data', exists: null, seeded: null, reservation: null, lock: { queueDepth: 0, active: null }, loginStatus: null },
        indeed: {
          dir: '/Users/me/Library/browser-data-indeed', exists: true, seeded: true,
          reservation: { reason: 'scrape', since: now - 30_000 },
          lock: { queueDepth: 3, active: { label: `job Indeed scrape on www.indeed.com (${NODE_A})`, since: now - 125_000 } },
          loginStatus: null,
        },
        'indeed@ca.indeed.com': {
          dir: '/Users/me/Library/browser-data-indeed-ca.indeed.com', exists: false, seeded: false, reservation: null,
          lock: { queueDepth: 0, active: null },
          loginStatus: { connected: false, reason: 'needs-login' },
        },
      }, { knownIds: [NODE_A], now });
      const text = lines.join('\n');
      assert.equal(lines[0], '- Browser folders (lock order):');
      assert.ok(text.includes('- `shared`: shared folder · not reserved · lock free'), text);
      assert.ok(text.includes(`- \`indeed\`: on disk yes · seeded yes · reserved \`scrape\` (30s ago) · lock held by \`job Indeed scrape on www.indeed.com (${reportCorrelationDigest(NODE_A)})\` for 2m 05s · 2 waiting`), text);
      assert.ok(text.includes('- `indeed@ca.indeed.com`: on disk no · seeded no · not reserved · lock free · own login: needs login (needs-login)'), text);
      assert.ok(!text.includes('/Users/') && !text.includes(NODE_A), 'no paths or raw ids');
      assert.deepEqual(browserFolderLines(null), ['- Browser folders: not readable in this process.']);
      const section = scrapeSlotsMarkdown({ slots: [], folders: null, indeedHostsShareSlot: true });
      assert.ok(section.includes(SCRAPE_SLOTS_HEADING));
      assert.ok(section.includes('Indeed hosts share one slot and folder (`indeed@*`, the default)'), section);
      const split = scrapeSlotsMarkdown({ slots: [], folders: null, indeedHostsShareSlot: false });
      assert.ok(split.includes('each have their own slot and folder (INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1)'), split);
      assert.ok(split.includes('Glassdoor hosts each have their own slot and folder (INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1)'), split);
      const sharedGlassdoor = scrapeSlotsMarkdown({ slots: [], folders: null, glassdoorHostsShareSlot: true });
      assert.ok(sharedGlassdoor.includes('Glassdoor hosts share one slot and folder (`glassdoor@*`, the default)'), sharedGlassdoor);
      assert.ok(section.includes('browser sources run at the same time'), section);
    },
  },
  {
    name: 'scrape slot report: liveness is per node, so one Coordinator\'s pause or beat never speaks for another',
    run() {
      const now = Date.now();
      const scrape = {
        paused: true,
        beat: { ts: now - 1_000, nodeId: NODE_A, runId: RUN_A },
        bySource: {
          [`${RUN_A}|indeed@www.indeed.com`]: { nodeId: NODE_A, runId: RUN_A, paused: true, beat: { ts: now - 1_000 } },
          [`${RUN_B}|glassdoor@www.glassdoor.com`]: { nodeId: NODE_B, runId: RUN_B, paused: false, beat: { ts: now - 400_000 } },
        },
      };
      assert.deepEqual(scrapeLivenessForNode(scrape, NODE_A, NODE_A), { beatTs: now - 1_000, paused: true });
      // B is the window's latest telemetry owner in neither case: its own stale beat, not A's.
      assert.deepEqual(scrapeLivenessForNode(scrape, NODE_B, NODE_A), { beatTs: now - 400_000, paused: false });
      assert.deepEqual(scrapeLivenessForNode(scrape, NODE_B, NODE_B), { beatTs: now - 400_000, paused: false }, 'being latest does not borrow A\'s flat beat or pause');
      // Rows written outside any job run keep the old rule: only the latest node owns them.
      const legacy = { paused: true, beat: { ts: now - 5 }, bySource: {} };
      assert.deepEqual(scrapeLivenessForNode(legacy, NODE_A, NODE_A), { beatTs: now - 5, paused: true });
      assert.deepEqual(scrapeLivenessForNode(legacy, NODE_B, NODE_A), { beatTs: null, paused: false });
    },
  },
  {
    name: 'scrape slot report: the Browser Scrape snapshot is narrowed to the reported hub; nothing changes when nothing is left out',
    run() {
      const now = Date.now();
      const slotA = { nodeId: NODE_A, runId: RUN_A, host: 'www.indeed.com', paused: false, beat: { ts: now - 10, nodeId: NODE_A }, active: { phase: 'page-extract', ts: now - 10, nodeId: NODE_A }, browser: { running: true, pid: 11, launchedAt: 1 }, inFlight: null };
      const slotB = { nodeId: NODE_B, runId: RUN_B, host: 'www.indeed.com', paused: true, beat: { ts: now - 5, nodeId: NODE_B }, active: { phase: 'query-start', ts: now - 5, nodeId: NODE_B }, browser: { running: true, pid: 22, launchedAt: 2 }, inFlight: { label: 'x', since: now - 5, sourceId: 'indeed' } };
      const scrape = {
        active: slotB.active, beat: slotB.beat, paused: true, inFlight: slotB.inFlight, browser: slotB.browser,
        events: [{ ts: 1, phase: 'source-start', nodeId: NODE_A, runId: RUN_A }, { ts: 2, phase: 'source-start', nodeId: NODE_B, runId: RUN_B }, { ts: 3, phase: 'idle' }],
        origins: [], fieldAnomalies: [],
        consoleLogs: [{ ts: 4, nodeId: NODE_B, runId: RUN_B, text: 'b' }],
        networkErrors: [],
        bySource: { [`${RUN_A}|indeed@www.indeed.com`]: slotA, [`${RUN_B}|indeed@www.indeed.com`]: slotB },
        pace: { [`${RUN_A}|indeed@www.indeed.com`]: { sourceId: 'indeed', nodeId: NODE_A, runId: RUN_A }, [`${RUN_B}|indeed@www.indeed.com`]: { sourceId: 'indeed', nodeId: NODE_B, runId: RUN_B } },
        liveRuns: [{ runId: RUN_A, nodeId: NODE_A }, { runId: RUN_B, nodeId: NODE_B }],
      };
      const scoped = scopeBrowserScrapeToReport(scrape, { hubNodeId: NODE_A });
      assert.equal(scoped.omittedRuns, 1);
      assert.deepEqual(scoped.events.map(e => e.ts), [1, 3], 'A\'s rows and rows of no run are kept');
      assert.deepEqual(scoped.consoleLogs, []);
      assert.deepEqual(Object.keys(scoped.bySource), [`${RUN_A}|indeed@www.indeed.com`]);
      assert.deepEqual(Object.keys(scoped.pace), [`${RUN_A}|indeed@www.indeed.com`]);
      assert.equal(scoped.active.phase, 'page-extract', 'the current phase is A\'s, not B\'s newer one');
      assert.equal(scoped.beat.nodeId, NODE_A);
      assert.equal(scoped.paused, false, 'B\'s pause is not A\'s');
      assert.equal(scoped.inFlight, null, 'B\'s in-flight step is not shown as A\'s');
      assert.equal(scoped.browser.pid, 11);
      // No single hub: both of the report's hubs stay; a module outside the report does not.
      const both = scopeBrowserScrapeToReport(scrape, { reportNodeIds: [NODE_A, NODE_B] });
      assert.equal(both, scrape, 'nothing left out: the same snapshot');
      const none = scopeBrowserScrapeToReport(scrape, { reportNodeIds: [] });
      assert.equal(none.omittedRuns, 2);
      assert.deepEqual(none.events.map(e => e.ts), [3]);
    },
  },
  {
    name: 'scrape slot report: two Coordinators in one report get one Platform line per run and site; one hub\'s report leaves the other out',
    async run() {
      cleanScrape();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      let ready = 0;
      let allReady;
      const readyPromise = new Promise(resolve => { allReady = resolve; });
      const runs = [
        { runId: RUN_A, nodeId: NODE_A, sourceId: 'indeed', host: 'www.indeed.com', pid: 5101 },
        { runId: RUN_B, nodeId: NODE_B, sourceId: 'indeed', host: 'ca.indeed.com', pid: 5102 },
      ].map(({ runId, nodeId, sourceId, host, pid }) => runInScrapeCall({ runId, nodeId, hostKey: `${sourceId}@${host}` }, async () => {
        setScrapeCallSource(sourceId);
        recordManualScraperTelemetry({ phase: 'source-start', sourceId, srcName: 'Indeed' });
        recordActivityBeat({ status: 'walking', srcName: 'Indeed' });
        sourceSlot(sourceId).browser = { running: true, sourceId, pid, launchedAt: pid };
        ready += 1;
        if (ready === 2) allReady();
        await gate;
      }));
      await readyPromise;
      const sender = { id: 82828, getURL: () => 'file:///synthetic/index.html' };
      const report = owners => __runWithIpcRequestContextForTests(
        { sender, nodeId: null, channel: 'bug-report' },
        () => buildJobsPipelineSnapshot(new Set(owners), sender.id, null, [], false, new Set(owners), new Set()),
      );
      const bothText = report([NODE_A, NODE_B]);
      const platformLines = bothText.split('\n').filter(line => line.startsWith('- Platform '));
      assert.equal(platformLines.length, 2, bothText);
      assert.ok(platformLines.some(line => line.startsWith(`- Platform Indeed (www.indeed.com) · module ${reportCorrelationDigest(NODE_A)} run ${reportCorrelationDigest(RUN_A)}: running Chrome pid 5101`)), platformLines.join('\n'));
      assert.ok(platformLines.some(line => line.startsWith(`- Platform Indeed (ca.indeed.com) · module ${reportCorrelationDigest(NODE_B)} run ${reportCorrelationDigest(RUN_B)}: running Chrome pid 5102`)), platformLines.join('\n'));
      assert.ok(!bothText.includes(NODE_A) && !bothText.includes(RUN_B), 'no raw ids');
      const oneText = report([NODE_A]);
      assert.ok(oneText.includes('- 1 other job run (another Coordinator or Job Search, not this report\'s) also wrote browser-scrape telemetry'), oneText);
      assert.ok(!oneText.includes('pid 5102'), 'B\'s Chrome is not in A\'s report');
      assert.ok(oneText.includes('pid 5101'), oneText);
      // With no display name recorded, the platform comes from the slot key's
      // '<source>@<host>' part (the snapshot's slots carry no sourceId field).
      for (const slot of Object.values(manualScraperTelemetry.sources)) {
        if (slot.beat) slot.beat.srcName = null;
        if (slot.active) slot.active.srcName = null;
      }
      const unnamed = report([NODE_A, NODE_B]).split('\n').filter(line => line.startsWith('- Platform '));
      assert.ok(unnamed.some(line => line.startsWith(`- Platform indeed (www.indeed.com) · module ${reportCorrelationDigest(NODE_A)}`)), unnamed.join('\n'));
      assert.ok(unnamed.some(line => line.startsWith(`- Platform indeed (ca.indeed.com) · module ${reportCorrelationDigest(NODE_B)}`)), unnamed.join('\n'));
      release();
      await Promise.all(runs);
      cleanScrape();
      assert.equal(getManualScraperTelemetry().events.length, 0);
    },
  },
  {
    name: 'scrape slot report: PERF step marks carry the node they ran for as a digest, read from the request',
    run() {
      const t = 7_000_000_000;
      noteSystemSleep(false, t);
      noteMainRequest('search-jobs', true);
      __runWithIpcRequestContextForTests({ sender: null, nodeId: NODE_A, channel: 'search-jobs' }, () => noteMainStep('search:browser-phase', t + 10));
      assert.equal(mainStallTick(t + 600), 500);
      __runWithIpcRequestContextForTests({ sender: null, nodeId: NODE_B, channel: 'search-jobs' }, () => noteMainStep('search:browser-phase', t + 650));
      assert.equal(mainStallTick(t + 1_300), 600);
      noteMainRequest('search-jobs', false);
      assert.equal(mainStallTick(t + 1_400), 0);
      const report = performanceDiagnosticsMarkdown();
      const tagA = mainStepNodeTag(NODE_A);
      const tagB = mainStepNodeTag(NODE_B);
      assert.equal(tagA, reportCorrelationDigest(NODE_A), 'the same digest the rest of the report uses');
      assert.ok(report.includes(`longest stretch: 590 ms after step search:browser-phase (node ${tagA})`), report);
      assert.ok(report.includes(`longest stretch: 650 ms after step search:browser-phase (node ${tagB})`), report);
      assert.match(report, new RegExp(`search:browser-phase \\d+ \\([^)]*node ${tagA} 1[^)]*node ${tagB} 1|search:browser-phase \\d+ \\([^)]*node ${tagB} 1[^)]*node ${tagA} 1`, 'u'));
      assert.ok(!report.includes(NODE_A) && !report.includes(NODE_B), 'no raw ids');
    },
  },
  {
    name: 'scrape slot report: listing-stream write waits are split per stream, named by the module digest',
    run() {
      // The stream folder name is the first 32 hex of the stream id's SHA-256; its
      // first 10 are the report digest of the Coordinator that owns the stream.
      assert.equal(`#${jobListingStreamKey(NODE_A).slice(0, 10)}`, reportCorrelationDigest(NODE_A));
      const start = Date.UTC(2026, 11, 10, 18, 16, 34);
      const lines = listingStreamWriteStateLine(() => ({
        queued: 3,
        waitingSince: start,
        byStream: [
          { stream: reportCorrelationDigest(NODE_A), queued: 2, waitingSince: start },
          { stream: null, queued: 1, waitingSince: null },
          { stream: reportCorrelationDigest(NODE_B), queued: 0, waitingSince: null },
        ],
      }));
      assert.deepEqual(lines, [
        '- Listing stream writes: 3 queued · waiting on BigQuery since 18:16:34',
        `  - stream of module ${reportCorrelationDigest(NODE_A)}: 2 queued · waiting on BigQuery since 18:16:34`,
        '  - not one stream (whole-root step): 1 queued',
      ]);
      const idle = jobListingStreamWriteState();
      assert.ok(Array.isArray(idle.byStream), 'the live state reports byStream');
    },
  },
  {
    name: 'scrape slot report: the section is in FULL, SCRAPESLOTS, JOBS and COORDINATOR reports, and SCRAPESLOTS is a recognized code',
    run() {
      __resetScrapeSlotsForTests();
      const payload = { nodes: [], edges: [], drawings: [], eventLogs: [], description: 'Synthetic slot check' };
      for (const filterCode of ['FULL', 'SCRAPESLOTS', 'JOBS', 'COORDINATOR']) {
        const report = generateMarkdown({ ...payload, filterCode }).markdown;
        assert.ok(report.includes(SCRAPE_SLOTS_HEADING), `${filterCode} includes the section`);
        assert.ok(report.includes('- Site slots: none busy'), `${filterCode} shows the idle slot state`);
      }
      assert.ok(!generateMarkdown({ ...payload, filterCode: 'APPOUTPUT' }).markdown.includes(SCRAPE_SLOTS_HEADING), 'unrelated narrow reports omit it');
      assert.ok(applyBugReportCode([], {}, 'SCRAPESLOTS').matchedCodes.includes('SCRAPESLOTS'));
    },
  },
];

export default tests;
