// The Job Search app process ran out of memory on 2026-12-08 and then spun at
// 100% CPU for hours instead of ending. Two causes, one test each: page
// evidence kept every fetched page alive, and a listener on the crash signal
// turned the engine's fatal stop into an endless loop.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import v8 from 'node:v8';
import vm from 'node:vm';
import { FATAL_SIGNALS, keepFatalSignalsFatal } from '../../shared/electron/fatalSignals.js';
import { evidenceFromHtml } from '../../shared/electron/ipc/listingLiveness.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  __resetRunRecordForTests, abnormalEndNotice, buildAbnormalEndsMarkdown, currentAbnormalEndNotice, dismissAbnormalEndNotice,
  readAbnormalEnds, spanText, startRunRecord,
} from '../../shared/electron/runRecord.js';
import { abnormalEndToast } from '../../shared/src/hooks/useAbnormalEndNotice.js';

const MB = 1024 * 1024;

/** One run of the app over `userData`, with a clock and timer the test drives. */
function run(userData, clock, { heapUsed = 100 * MB, step = null } = {}) {
  let beat = null;
  const record = startRunRecord({
    userData, appName: 'Job Board', pid: 4242, now: () => clock.at, heapLimitBytes: 4192 * MB,
    memory: () => ({ heapUsed: typeof heapUsed === 'function' ? heapUsed() : heapUsed, rss: 2000 * MB }),
    step: () => step, setIntervalFn: (fn) => { beat = fn; return { unref() {} }; }, clearIntervalFn: () => { beat = null; },
  });
  return { record, beat: () => beat?.() };
}

const microtasks = () => new Promise(resolve => setImmediate(resolve));

function collector() {
  if (typeof globalThis.gc === 'function') return globalThis.gc;
  v8.setFlagsFromString('--expose-gc');
  return vm.runInNewContext('gc');
}

export default [
  {
    name: 'app process: nothing may listen for the signals that mean the process has failed',
    async run() {
      assert.equal(FATAL_SIGNALS.includes('SIGTRAP'), true, 'a full heap ends the process with a trap');
      assert.equal(FATAL_SIGNALS.includes('SIGABRT'), true);
      for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) assert.equal(FATAL_SIGNALS.includes(signal), false, `${signal} is an ordinary request to quit`);
      const target = new EventEmitter();
      // A package that hooked every signal as it loaded (when-exit does).
      for (const signal of ['SIGTRAP', 'SIGABRT', 'SIGTERM']) target.once(signal, () => {});
      target.on('exit', () => {});
      const stop = keepFatalSignalsFatal(target);
      assert.equal(target.listenerCount('SIGTRAP'), 0);
      assert.equal(target.listenerCount('SIGABRT'), 0);
      assert.equal(target.listenerCount('SIGTERM'), 1, 'a request to quit keeps its listener');
      assert.equal(target.listenerCount('exit'), 1);
      // A package loaded later, on first use.
      target.once('SIGTRAP', () => {});
      target.on('SIGSEGV', () => {});
      target.on('SIGINT', () => {});
      await microtasks();
      assert.equal(target.listenerCount('SIGTRAP'), 0, 'a listener added later is removed too');
      assert.equal(target.listenerCount('SIGSEGV'), 0);
      assert.equal(target.listenerCount('SIGINT'), 1);
      stop();
      target.on('SIGTRAP', () => {});
      await microtasks();
      assert.equal(target.listenerCount('SIGTRAP'), 1, 'stopped: the guard no longer watches');
    },
  },
  {
    name: 'app process: evidence read from a fetched page does not keep the page in memory',
    run() {
      const gc = collector();
      // A page like a job board's: a short title and heading, a posting, and a megabyte of script.
      const page = index => `<html><head><title>Senior Engineer ${index} – Example Co | Jobs</title></head><body>`
        + `<h1>Senior Engineer ${index}</h1><div class="job-description">Build and run services for posting ${index}. `.repeat(1)
        + `${'We ship carefully and measure what we ship. '.repeat(40)}</div>`
        + `<script>window.__DATA__ = "${'x'.repeat(1_000_000)}${index}";</script></body></html>`;
      const kept = [];
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let index = 0; index < 40; index += 1) {
        kept.push(evidenceFromHtml(page(index), { board: 'dice', ruleKey: 'dice', requestedUrl: `https://www.dice.com/job-detail/${index}`, httpStatus: 200 }));
      }
      gc();
      const heldMb = (process.memoryUsage().heapUsed - before) / (1024 * 1024);
      assert.equal(kept[7].title, 'Senior Engineer 7 – Example Co | Jobs');
      assert.equal(kept[7].h1, 'Senior Engineer 7');
      assert.match(kept[7].pageBody, /Build and run services for posting 7\./u);
      // Each page is 2 MB in memory (two bytes a character). Kept alive through
      // a title, 40 of them hold 80 MB; the evidence itself is a few kilobytes each.
      assert(heldMb < 10, `40 rows of evidence hold ${heldMb.toFixed(1)} MB: the pages themselves are still in memory`);
    },
  },
  {
    name: 'app process: a run that quit leaves nothing; a run that did not is found at the next start with its last reading',
    async run() {
      const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'run-record-'));
      try {
        const T0 = Date.UTC(2026, 11, 9, 1, 0, 0);
        const clock = { at: T0 };
        // First start: no record before it.
        const first = run(userData, clock);
        assert.equal(first.record.previous, null);
        assert.equal(currentAbnormalEndNotice(), null);
        clock.at += 60_000;
        first.record.end(0);
        first.beat(); // a timer that fires after the end changes nothing
        // It quit: the next start says nothing.
        clock.at += 3_600_000;
        let heap = 1209 * MB;
        const second = run(userData, clock, { heapUsed: () => heap, step: { label: 'intake:save', at: clock.at + 6 * 3_600_000 + 20 * 60_000 } });
        assert.equal(second.record.previous, null, 'a run that ended with code 0 quit normally');
        assert.deepEqual(readAbnormalEnds(userData), []);
        assert.match(buildAbnormalEndsMarkdown(userData), /No run has ended without quitting/u);
        // It runs 6 h 27 min, begins to quit, and is never seen again.
        const secondStart = clock.at;
        clock.at += 6 * 3_600_000 + 27 * 60_000;
        second.beat();
        heap = 3900 * MB;
        clock.at += 10_000;
        second.record.quitting();
        const lastSeen = clock.at;
        // 7 h 12 min later the app is opened again.
        clock.at += 7 * 3_600_000 + 12 * 60_000;
        const third = run(userData, clock);
        assert.deepEqual(third.record.previous, {
          detectedAt: clock.at, startedAt: secondStart, pid: 4242, lastSeenAt: lastSeen, heapUsedBytes: 3900 * MB, rssBytes: 2000 * MB,
          heapLimitBytes: 4192 * MB, step: 'intake:save', stepAt: secondStart + 6 * 3_600_000 + 20 * 60_000, quitStartedAt: lastSeen, asleep: false, exitCode: null,
        });
        assert.deepEqual(readAbnormalEnds(userData), [third.record.previous]);
        const notice = abnormalEndNotice(third.record.previous, { appName: 'Job Board', formatTime: at => new Date(at).toISOString().slice(11, 16) });
        assert.deepEqual(notice, {
          key: `abnormal-end:${clock.at}`,
          title: 'Job Board did not quit normally last time',
          text: 'It was last running at 08:28, 6 h 27 min after it was opened and 7 h 12 min before this start. It was quitting at the time.'
            + ' Memory in use then: 3900 MB of a 4192 MB limit. That is close to the limit, so it may have run out of memory.'
            + ' The record cannot tell a crash from a force quit. A bug report includes these numbers.',
        });
        assert.deepEqual(abnormalEndToast(notice), { title: notice.title, description: notice.text, type: 'info', dedupeKey: notice.key });
        // The window is told once per start; dismissed, a reload does not show it again.
        assert.equal(currentAbnormalEndNotice().title, 'Job Board did not quit normally last time');
        assert.equal(dismissAbnormalEndNotice(), true);
        assert.equal(currentAbnormalEndNotice(), null);
        assert.equal(buildAbnormalEndsMarkdown(userData).split('\n').slice(3).join('\n'),
          `- This run started ${new Date(clock.at).toISOString()}.\n`
          + `- found ${new Date(clock.at).toISOString()} · run (pid 4242) started ${new Date(secondStart).toISOString()}, last seen ${new Date(lastSeen).toISOString()}`
          + ' (7 h 12 min before the next start, 6 h 27 min after its own) · no exit recorded'
          + ` · quitting since ${new Date(lastSeen).toISOString()} · heap 3900 MB of 4192 MB (93%) ⚠️ near the limit · resident 2000 MB · last step \`intake:save\` 7 min before last seen\n`);
        // A run that exits with an error code is kept too, with the code; one below the limit carries no guess.
        clock.at += 5 * 60_000;
        third.record.asleep(true);
        third.record.end(7);
        clock.at += 30_000;
        const fourth = run(userData, clock);
        assert.equal(fourth.record.previous.exitCode, 7);
        assert.equal(abnormalEndNotice(fourth.record.previous, { appName: 'Job Board', formatTime: () => 'T' }).text,
          'It was last running at T, 5 min after it was opened and 30 s before this start. It ended with exit code 7. The computer was asleep at that last reading.'
          + ' Memory in use then: 100 MB of a 4192 MB limit. The record cannot tell a crash from a force quit. A bug report includes these numbers.');
        assert.equal(readAbnormalEnds(userData).length, 2);
        // Only the last ten are kept.
        for (let index = 0; index < 12; index++) { clock.at += 1000; run(userData, clock); }
        assert.equal(readAbnormalEnds(userData).length, 10);
        assert.equal(spanText(45_000), '45 s');
        assert.equal(spanText(3 * 86_400_000 + 4 * 3_600_000), '3 days 4 h');
      } finally {
        __resetRunRecordForTests();
        fs.rmSync(userData, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'app process: a damaged or unwritable run record never stops a start',
    async run() {
      const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'run-record-'));
      try {
        const clock = { at: Date.UTC(2026, 11, 9, 1, 0, 0) };
        for (const text of ['{not json', '[]', '{"startedAt":"yesterday"}', `{"startedAt":1,"pad":"${'x'.repeat(70 * 1024)}"}`]) {
          fs.writeFileSync(path.join(userData, 'run-state.json'), text);
          clock.at += 1000;
          const started = run(userData, clock);
          assert.equal(started.record.previous?.startedAt ?? null, null, `no receipt from ${text.slice(0, 24)}`);
          started.record.end(0);
        }
        assert.deepEqual(readAbnormalEnds(userData), []);
        // A step label that is not a fixed code word is never stored.
        clock.at += 1000;
        run(userData, clock, { step: { label: 'Senior Engineer at Example Co', at: clock.at } });
        clock.at += 1000;
        assert.equal(run(userData, clock).record.previous.step, null);
        // A folder that cannot be written: the start goes on without a record.
        const missing = path.join(userData, 'gone', 'deeper');
        const blind = run(missing, clock);
        assert.equal(blind.record.previous, null);
        blind.record.quitting();
        blind.record.end(0);
        assert.deepEqual(readAbnormalEnds(missing), []);
        assert.match(buildAbnormalEndsMarkdown(missing), /No run has ended without quitting/u);
      } finally {
        __resetRunRecordForTests();
        fs.rmSync(userData, { recursive: true, force: true });
      }
    },
  },
];
