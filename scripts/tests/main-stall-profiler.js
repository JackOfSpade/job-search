import assert from 'node:assert/strict';
import { STALL_FRAME_RE, createMainStallProfiler, stallProfileSummary, stallProfileText } from '../../shared/electron/mainStallProfiler.js';
import { startMainMemoryMonitor } from '../../shared/electron/mainMemoryMonitor.js';
import { mainStallTick, noteMainMemory, noteSystemSleep, performanceDiagnosticsMarkdown, setMainStallProfiler } from '../../shared/electron/ipc/perfDiagnostics.js';

const APP = 'file:///Applications/App/shared/electron/ipc/jobs/work.js';
const frame = (functionName, url = '', lineNumber = 0) => ({ functionName, url, lineNumber, columnNumber: 0, scriptId: '1' });

/**
 * A profile of 1.2 s sampled every 10 ms: idle, then a 1 s block spent in
 * slowStep (called by runStep, called by the handler), most of it inside a
 * package's function and some in the garbage collector, then idle again.
 */
function profile() {
  const nodes = [
    { id: 1, callFrame: frame('(root)'), children: [2, 7, 8] },
    { id: 2, callFrame: frame('handleRequest', APP, 9), children: [3] },
    { id: 3, callFrame: frame('runStep', APP, 39), children: [4] },
    { id: 4, callFrame: frame('slowStep', APP, 119), children: [5, 6] },
    { id: 5, callFrame: frame('detectAll', 'file:///Applications/App/node_modules/tinyld/dist/tinyld.mjs', 0) },
    { id: 6, callFrame: frame('(garbage collector)') },
    { id: 7, callFrame: frame('(idle)') },
    { id: 8, callFrame: frame('listOnTimeout', 'node:internal/timers', 500) },
  ];
  const samples = [];
  for (let index = 0; index < 120; index += 1) {
    if (index < 10 || index >= 112) samples.push(7);
    else if (index % 10 === 0) samples.push(6);
    else if (index % 4 === 0) samples.push(4);
    else samples.push(5);
  }
  return { nodes, startTime: 5_000_000, endTime: 5_000_000 + 120 * 10_000, samples, timeDeltas: samples.map(() => 10_000) };
}

/** An inspector session that answers the four profiler calls and records them. */
function fakeSession({ failOn = null, connectThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    connect() { if (connectThrows) throw new Error('no inspector'); calls.push('connect'); },
    disconnect() { calls.push('disconnect'); },
    post(method, params, callback) {
      const done = typeof params === 'function' ? params : callback;
      calls.push(method);
      if (failOn === method) { done(new Error('refused')); return; }
      done(null, method === 'Profiler.stop' ? { profile: profile() } : {});
    },
  };
}

/** The inspector's console: records which named profile was opened and closed, in the same list as the session's calls. */
function fakeConsole(calls) {
  return { profile: name => calls.push(`profile ${name}`), profileEnd: name => calls.push(`profileEnd ${name}`) };
}

export default [
  {
    // Report 2026-12-09: the app process stalled for a third of a second on every
    // minute, in this module: restarting the profiler with no profile open walks the whole heap.
    name: 'stall profiler: a second profile is open while the main one is stopped and started, so the restart never rebuilds its code map',
    async run() {
      const session = fakeSession();
      const profiler = createMainStallProfiler({ createSession: () => session, consoleApi: fakeConsole(session.calls), rotateMs: 60_000, minStallMs: 500, enabled: true });
      await profiler.start(0);
      session.calls.length = 0;
      assert.equal(await profiler.tick(60_000, 0), null, 'the minute rolls over');
      assert.deepEqual(session.calls, ['profile stall-profile-bridge', 'Profiler.stop', 'Profiler.start', 'profileEnd stall-profile-bridge']);
      session.calls.length = 0;
      assert.equal((await profiler.tick(61_000, 900)).ran[0].frame, 'slowStep (work.js:120)', 'a stall is still read from the main profile');
      assert.deepEqual(session.calls, ['profile stall-profile-bridge', 'Profiler.stop', 'Profiler.start', 'profileEnd stall-profile-bridge']);
      // A failed restart still closes the second profile, and the profiler stops.
      session.calls.length = 0;
      const post = session.post;
      session.post = (method, params, callback) => (method === 'Profiler.start' ? (session.calls.push(method), callback(new Error('refused'))) : post.call(session, method, params, callback));
      assert.equal(await profiler.tick(200_000, 0), null);
      assert.deepEqual(session.calls.filter(call => call.startsWith('profile')), ['profile stall-profile-bridge', 'profileEnd stall-profile-bridge']);
      assert.equal(profiler.state().code, 'start-failed');
      // A console that cannot open a profile changes nothing else.
      for (const consoleApi of [null, {}, { profile() { throw new Error('no console'); }, profileEnd() { throw new Error('must not be called'); } }]) {
        const plain = fakeSession();
        const without = createMainStallProfiler({ createSession: () => plain, consoleApi, enabled: true });
        await without.start(0);
        assert.equal((await without.tick(1_000, 900)).ran[0].frame, 'slowStep (work.js:120)');
        assert.deepEqual(plain.calls.slice(4), ['Profiler.stop', 'Profiler.start']);
      }
    },
  },
  {
    name: 'stall profiler: with the real inspector, a roll-over leaves the profiler running and the next stall is still named',
    async run() {
      const profiler = createMainStallProfiler({ enabled: true, minStallMs: 100, rotateMs: 1 });
      if (!await profiler.start()) { assert.ok(['no-inspector', 'connect-failed', 'start-failed'].includes(profiler.state().code)); return; }
      try {
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(await profiler.tick(Date.now(), 0), null, 'a roll-over with no stall');
        assert.deepEqual(profiler.state(), { active: true, code: null });
        await new Promise(resolve => setTimeout(resolve, 30));
        const started = Date.now();
        function blockAfterTheRollOver(ms) { const end = Date.now() + ms; let total = 0; while (Date.now() < end) total += Math.sqrt(total + 1); return total; }
        blockAfterTheRollOver(300);
        const summary = await profiler.tick(Date.now(), Date.now() - started);
        assert.ok(summary && stallProfileText(summary).includes('blockAfterTheRollOver (main-stall-profiler.js:'), stallProfileText(summary || { samples: 0 }));
      } finally {
        profiler.stop();
      }
    },
  },
  {
    name: 'stall profiler: the samples taken during a stall name the app function, what it was inside, and who called it',
    run() {
      const summary = stallProfileSummary(profile(), 1000);
      assert.equal(summary.samples, 102, 'the block\'s samples; idle time at its edges is not counted');
      assert.deepEqual(summary.ran, [{ frame: 'slowStep (work.js:120)', share: 100 }], 'a package\'s and the collector\'s time is charged to the app function that called them');
      assert.deepEqual(summary.inside.map(entry => entry.frame), ['detectAll (tinyld.mjs:1)', 'slowStep (work.js:120)', '(garbage collector)']);
      assert.deepEqual(summary.callers, ['runStep (work.js:40)', 'handleRequest (work.js:10)']);
      assert.equal(stallProfileText(summary),
        'ran: slowStep (work.js:120) 100% · inside: detectAll (tinyld.mjs:1) 70%, slowStep (work.js:120) 20%, (garbage collector) 11% · called from: runStep (work.js:40) < handleRequest (work.js:10)');
      // Only the stall's own window is read (with the timer interval before it): the block's first half is outside this one.
      assert.equal(stallProfileSummary(profile(), 400).samples, 45);
      // Waiting for work is not a stall's content.
      assert.equal(stallProfileSummary({ ...profile(), samples: profile().samples.map(() => 7) }, 1000), null);
      assert.equal(stallProfileSummary(null, 1000), null);
      assert.equal(stallProfileSummary({ ...profile(), samples: [] }, 1000), null);
    },
  },
  {
    name: 'stall profiler: only code locations are ever printed',
    run() {
      const hostile = profile();
      hostile.nodes[3].callFrame = frame('slow step; rm -rf /Users/me', 'file:///Users/me/Desktop/My Apps/secret folder/work.js?token=abc', 4);
      const summary = stallProfileSummary(hostile, 1000);
      const text = stallProfileText(summary);
      assert.ok(!text.includes('/Users/') && !text.includes('token') && !text.includes('secret') && !text.includes('rm -rf'), text);
      // A frame that cannot be printed is skipped for the app function above it.
      assert.equal(summary.ran[0].frame, 'runStep (work.js:40)');
      assert.equal(stallProfileText({ ran: [{ frame: 'x (a.js:1)\n## Injected', share: 50 }, { frame: 'ok (a.js:2)', share: 500 }], callers: ['/etc/passwd'] }), '');
      for (const good of ['slowStep (work.js:120)', 'anonymous (main.mjs:4)', 'Board.load (store.js:7)', '(garbage collector)', '(program)']) assert.ok(STALL_FRAME_RE.test(good), good);
    },
  },
  {
    name: 'stall profiler: keeps sampling between stalls, reads a stall before it rotates, and says why when it cannot run',
    async run() {
      const session = fakeSession();
      const profiler = createMainStallProfiler({ createSession: () => session, rotateMs: 60_000, minStallMs: 500, enabled: true });
      assert.deepEqual(profiler.state(), { active: false, code: 'stopped' });
      assert.equal(await profiler.start(1_000), true);
      assert.deepEqual(session.calls, ['connect', 'Profiler.enable', 'Profiler.setSamplingInterval', 'Profiler.start']);
      assert.deepEqual(profiler.state(), { active: true, code: null });
      // Nothing to do on an ordinary tick.
      assert.equal(await profiler.tick(1_100, 0), null);
      assert.equal(await profiler.tick(1_200, 300), null, 'a short stall is not read');
      assert.equal(session.calls.length, 4);
      // A stall is read and sampling starts again.
      const summary = await profiler.tick(2_500, 1000);
      assert.equal(summary.ran[0].frame, 'slowStep (work.js:120)');
      assert.deepEqual(session.calls.slice(4), ['Profiler.stop', 'Profiler.start']);
      // A minute without a stall: the samples are dropped, nothing is reported.
      assert.equal(await profiler.tick(2_500 + 60_000, 0), null);
      assert.deepEqual(session.calls.slice(6), ['Profiler.stop', 'Profiler.start']);
      profiler.stop();
      assert.deepEqual(profiler.state(), { active: false, code: 'stopped' });
      assert.equal(await profiler.tick(999_999, 5000), null, 'a stopped profiler answers nothing');

      const off = createMainStallProfiler({ createSession: () => { throw new Error('must not be asked'); }, enabled: false });
      assert.equal(await off.start(), false);
      assert.deepEqual(off.state(), { active: false, code: 'off' });
      const noInspector = createMainStallProfiler({ createSession: () => { throw new Error('unavailable'); }, enabled: true });
      assert.equal(await noInspector.start(), false);
      assert.equal(noInspector.state().code, 'no-inspector');
      const refusedConnect = createMainStallProfiler({ createSession: () => fakeSession({ connectThrows: true }), enabled: true });
      assert.equal(await refusedConnect.start(), false);
      assert.equal(refusedConnect.state().code, 'connect-failed');
      const refusedStart = createMainStallProfiler({ createSession: () => fakeSession({ failOn: 'Profiler.start' }), enabled: true });
      assert.equal(await refusedStart.start(), false);
      assert.equal(refusedStart.state().code, 'start-failed');
      // A session that fails later stops the profiler instead of throwing into the stall timer.
      const dying = fakeSession();
      const fragile = createMainStallProfiler({ createSession: () => dying, enabled: true });
      await fragile.start(0);
      dying.post = (_method, _params, callback) => callback(new Error('session closed'));
      assert.equal(await fragile.tick(10, 2000), null);
      assert.equal(fragile.state().code, 'start-failed');
      // Stopped while a read or a start is still under way: it is stopped, not failed and not running.
      const midRead = createMainStallProfiler({ createSession: () => fakeSession(), enabled: true });
      await midRead.start(0);
      const reading = midRead.tick(10, 2000);
      midRead.stop();
      assert.equal(await reading, null);
      assert.deepEqual(midRead.state(), { active: false, code: 'stopped' });
      const midStart = createMainStallProfiler({ createSession: () => fakeSession(), enabled: true });
      const starting = midStart.start(0);
      midStart.stop();
      assert.equal(await starting, false);
      assert.deepEqual(midStart.state(), { active: false, code: 'stopped' });
      assert.equal(await midStart.tick(10, 2000), null);
      // It can be started again afterwards.
      assert.equal(await midStart.start(20), true);
      assert.deepEqual(midStart.state(), { active: true, code: null });
    },
  },
  {
    name: 'stall profiler: the real inspector names a function that blocked this process',
    async run() {
      const profiler = createMainStallProfiler({ enabled: true, minStallMs: 100 });
      // A runtime without an inspector reports that instead; nothing more can be checked there.
      if (!await profiler.start()) { assert.ok(['no-inspector', 'connect-failed', 'start-failed'].includes(profiler.state().code)); return; }
      try {
        await new Promise(resolve => setTimeout(resolve, 50));
        const started = Date.now();
        // eslint-disable-next-line no-inner-declarations
        function blockThisProcessForTheProfilerTest(ms) { const end = Date.now() + ms; let total = 0; while (Date.now() < end) total += Math.sqrt(total + 1); return total; }
        blockThisProcessForTheProfilerTest(350);
        const summary = await profiler.tick(Date.now(), Date.now() - started);
        assert.ok(summary && summary.samples > 0, 'the stall was sampled');
        assert.ok(stallProfileText(summary).includes('blockThisProcessForTheProfilerTest (main-stall-profiler.js:'), stallProfileText(summary));
      } finally {
        profiler.stop();
      }
    },
  },
  {
    name: 'PERF: a profiled stall shows what ran and the heap; the report says whether stalls are profiled and how memory moved',
    async run() {
      const logged = [];
      const asked = [];
      const summary = stallProfileSummary(profile(), 1000);
      let active = true;
      setMainStallProfiler({
        tick: (now, stallMs) => { asked.push(stallMs); return Promise.resolve(stallMs >= 500 ? summary : null); },
        state: () => ({ active, code: active ? null : 'connect-failed' }),
      }, { log: line => logged.push(line) });
      try {
        const t = Date.now() + 86_400_000;
        noteSystemSleep(false, t);
        assert.equal(mainStallTick(t + 100), 0);
        assert.equal(mainStallTick(t + 1_700), 1500);
        assert.equal(mainStallTick(t + 1_800), 0);
        assert.equal(mainStallTick(t + 2_500), 600);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(asked, [0, 1500, 0, 600], 'the profiler is told about every tick, in order');
        assert.equal(logged.length, 1, 'only a stall of a second or more is written to the log');
        assert.match(logged[0], /^\[Hang\] during that 1\.5s block the app process ran: slowStep \(work\.js:120\) 100% · inside: detectAll/u);
        let report = performanceDiagnosticsMarkdown();
        assert.match(report, / · 1500 ms[^\n]* · heap \d+ MB · ran: slowStep \(work\.js:120\) 100% · inside: [^\n]* · called from: runStep \(work\.js:40\) < handleRequest \(work\.js:10\)\n/u);
        assert.match(report, /most often in: slowStep \(work\.js:120\) \d+/u);
        assert.ok(report.includes('- What ran during a stall: recorded for app-process stalls of 500 ms or more'), report);
        active = false;
        assert.ok(performanceDiagnosticsMarkdown().includes('- What ran during a stall: not recorded (connect-failed).'));
        setMainStallProfiler(null);
        assert.ok(performanceDiagnosticsMarkdown().includes('- What ran during a stall: not recorded in this process.'));

        const MB = 1024 * 1024;
        const base = t + 10_000;
        [300, 420, 900, 2100, 640].forEach((heap, index) => noteMainMemory({ heapUsed: heap * MB, rss: (heap + 400) * MB, external: 12 * MB }, base + index * 3_600_000, 4144 * MB));
        noteMainMemory({ heapUsed: 'x', rss: 5 }, base);
        report = performanceDiagnosticsMarkdown();
        const line = report.split('\n').find(row => row.startsWith('- **App process memory'));
        assert.ok(line.includes('now heap 640 MB · resident 1040 MB · outside the heap 12 MB · heap limit 4144 MB')
          && line.includes(`highest heap 2100 MB at ${new Date(base + 3 * 3_600_000).toISOString()}`), line);
        assert.ok(report.includes('  - heap over the last 240 min: -4h00m 300 MB → -3h00m 420 MB → -2h00m 900 MB → -60m 2100 MB → now 640 MB'), report);
      } finally {
        setMainStallProfiler(null);
      }
    },
  },
  {
    name: 'memory monitor: reads the process on a timer, hands each reading on, and logs each new step the heap climbs past',
    run() {
      const MB = 1024 * 1024;
      const logged = [];
      const recorded = [];
      let heap = 300;
      let tick = null;
      const stop = startMainMemoryMonitor({
        log: line => logged.push(line),
        record: (usage, at, limit) => recorded.push([Math.round(usage.heapUsed / MB), at, Math.round(limit / MB)]),
        now: () => 42,
        memory: () => ({ heapUsed: heap * MB, rss: (heap + 500) * MB }),
        heapLimit: () => 4144 * MB,
        setIntervalFn: (fn) => { tick = fn; return { unref() {} }; },
        clearIntervalFn: () => { tick = null; },
      });
      assert.deepEqual(recorded, [[300, 42, 4144]], 'read once at start');
      for (const next of [700, 800, 820, 1100, 1090, 1300, 1050, 1290, 600, 1100]) { heap = next; tick(); }
      assert.deepEqual(logged, [
        '[Memory] app process heap passed 768 MB (heap 800 MB, resident 1300 MB, heap limit 4144 MB)',
        '[Memory] app process heap passed 1024 MB (heap 1100 MB, resident 1600 MB, heap limit 4144 MB)',
        '[Memory] app process heap passed 1280 MB (heap 1300 MB, resident 1800 MB, heap limit 4144 MB)',
        // Back up after falling two steps: said again. A dip of one step and back is not.
        '[Memory] app process heap passed 1024 MB (heap 1100 MB, resident 1600 MB, heap limit 4144 MB)',
      ]);
      assert.equal(recorded.length, 11);
      stop();
      assert.equal(tick, null);
      // A heap that hovers at the first step says it once, not on every climb back over it.
      const hover = [];
      let hoverTick = null;
      heap = 300;
      startMainMemoryMonitor({ log: line => hover.push(line), memory: () => ({ heapUsed: heap * MB, rss: heap * MB }), heapLimit: () => 4144 * MB,
        setIntervalFn: (fn) => { hoverTick = fn; return {}; }, clearIntervalFn: () => {} });
      for (const next of [770, 760, 772, 700, 769, 520, 768]) { heap = next; hoverTick(); }
      assert.equal(hover.length, 1);
      // Two whole steps down (below 256 MB) and back: said again.
      for (const next of [250, 800]) { heap = next; hoverTick(); }
      assert.equal(hover.length, 2);
      assert.throws(() => startMainMemoryMonitor({}), /needs a log function/u);
    },
  },
];
