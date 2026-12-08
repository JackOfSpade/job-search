// Hang diagnostics: a blocked app process and a window that stops responding
// each leave a "[Hang]" line in the session log. Synthetic fixtures only.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { startMainStallMonitor } from '../../shared/electron/mainStallMonitor.js';
import { attachRendererRecovery } from '../../shared/electron/rendererRecovery.js';

function fakeClock(start = Date.parse('2026-12-07T15:00:00.000Z')) {
  let at = start; let tick = null; let cleared = false;
  return {
    now: () => at,
    advance(ms) { at += ms; },
    fire() { tick(); },
    setIntervalFn: (fn) => { tick = fn; return { unref() {} }; },
    clearIntervalFn: () => { cleared = true; },
    get cleared() { return cleared; },
  };
}

export default [
  {
    name: 'hang diagnostics: the app process logs a block of 2 s or more, with how long and its memory',
    run() {
      const clock = fakeClock(); const lines = [];
      const stop = startMainStallMonitor({ log: line => lines.push(line), now: clock.now, setIntervalFn: clock.setIntervalFn, clearIntervalFn: clock.clearIntervalFn,
        memory: () => ({ heapUsed: 300 * 1024 * 1024, rss: 900 * 1024 * 1024 }) });
      clock.advance(1000); clock.fire();
      clock.advance(2500); clock.fire();
      assert.deepEqual(lines, [], 'a timer up to 1.5 s late is not a block');
      clock.advance(1000 + 7400); clock.fire();
      assert.equal(lines.length, 1);
      assert.match(lines[0], /^\[Hang\] app process was blocked for 7\.4s \(until 2026-12-07T15:00:11\.900Z\) heapUsedMB=300 rssMB=900$/);
      clock.advance(1000); clock.fire();
      assert.equal(lines.length, 1, 'the next on-time tick logs nothing');
      stop();
      assert.equal(clock.cleared, true);
    },
  },
  {
    name: 'hang diagnostics: a failing memory read or log sink never breaks the monitor',
    run() {
      const clock = fakeClock(); const lines = [];
      startMainStallMonitor({ log: line => { lines.push(line); throw new Error('sink down'); }, now: clock.now, setIntervalFn: clock.setIntervalFn, clearIntervalFn: clock.clearIntervalFn,
        memory: () => { throw new Error('no memory'); } });
      clock.advance(4000); clock.fire();
      clock.advance(5000); clock.fire();
      assert.equal(lines.length, 2);
      assert.match(lines[0], /^\[Hang\] app process was blocked for 3\.0s \(until [^)]+\)$/);
      assert.throws(() => startMainStallMonitor({}), /needs a log function/);
    },
  },
  {
    name: 'hang diagnostics: a window that stops responding logs once, then how long it was stuck',
    run() {
      const wc = new EventEmitter(); const win = { webContents: wc, isDestroyed: () => false, once() {}, removeListener() {} };
      const lines = []; let at = Date.parse('2026-12-07T14:58:06.000Z');
      const detach = attachRendererRecovery(win, {
        isQuitting: () => false, record: () => {}, reload: async () => {}, showMessageBox: async () => ({ response: 1 }),
        logHang: line => lines.push(line), now: () => at, sampleIntervalMs: 60_000, sampleMemory: async () => null,
      });
      try {
        wc.emit('unresponsive');
        at += 3000; wc.emit('unresponsive');
        assert.equal(lines.length, 1, 'a repeated notice while stuck is not logged twice');
        assert.equal(lines[0], '[Hang] window stopped responding at 2026-12-07T14:58:06.000Z · no memory sample yet');
        at += 42_500; wc.emit('responsive');
        assert.equal(lines[1], '[Hang] window responding again after 45.5s');
        wc.emit('responsive');
        assert.equal(lines.length, 2, 'responsive without a hang logs nothing');
      } finally { detach(); }
      assert.equal(wc.listenerCount('unresponsive'), 0);
      assert.equal(wc.listenerCount('responsive'), 0);
    },
  },
];
