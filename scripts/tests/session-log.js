import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSessionLog, installSessionLog } from '../../shared/electron/sessionLog.js';
import { logger, getRecentLogs, setLogSink } from '../../shared/electron/logger.js';
import { EventLoggerSingleton, localIsoTimestampWithOffset } from '../../shared/src/utils/EventLogger.js';

const NOW = new Date(2026, 0, 2, 3, 4, 5, 678).getTime();
const stamp = (ts = NOW) => localIsoTimestampWithOffset(new Date(ts));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function withTmp(fn) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'session-log-test-'));
  try { return await fn(root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function makeSession(dir, overrides = {}) {
  return createSessionLog({ dir, now: () => NOW, pid: 4242, flushIntervalMs: 20, ...overrides });
}

function seedSessionFiles(dir, count, { size = 10, nameFor = (i) => `session-2020-01-${String(10 + i).padStart(2, '0')}T00-00-00-1.log` } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const names = [];
  for (let i = 0; i < count; i++) {
    const name = nameFor(i);
    const file = path.join(dir, name);
    fs.writeFileSync(file, 'z'.repeat(size));
    const mtime = new Date(1_600_000_000_000 + i * 60_000);
    fs.utimesSync(file, mtime, mtime);
    names.push(name);
  }
  return names;
}

async function withWindow(win, fn) {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = globalThis.window;
  const prevError = console.error;
  const prevWarn = console.warn;
  if (win === undefined) delete globalThis.window; else globalThis.window = win;
  try { return await fn(); }
  finally {
    console.error = prevError;
    console.warn = prevWarn;
    if (hadWindow) globalThis.window = prevWindow; else delete globalThis.window;
  }
}

const stripStamp = (line) => line.replace(/^\[[^\]]+\] /, '');

function fakeIpc() {
  const handlers = new Map();
  return {
    handlers,
    on(channel, fn) { handlers.set(channel, fn); },
    removeListener(channel, fn) { if (handlers.get(channel) === fn) handlers.delete(channel); },
  };
}

function fakeLogger() {
  return { sink: undefined, warnings: [], setLogSink(s) { this.sink = s; }, warn(...args) { this.warnings.push(args); } };
}

const coreTests = [
  {
    name: 'session log: creates a local-time named file with private modes',
    run: async () => withTmp(async (root) => {
      const dir = path.join(root, 'logs');
      const log = makeSession(dir);
      try {
        assert.equal(path.dirname(log.filePath), dir);
        assert.equal(path.basename(log.filePath), 'session-2026-01-02T03-04-05-4242.log');
        assert.ok(fs.existsSync(log.filePath));
        if (process.platform !== 'win32') {
          assert.equal(fs.statSync(log.filePath).mode & 0o777, 0o600);
          assert.equal(fs.statSync(dir).mode & 0o077, 0);
        }
      } finally { log.close(); }
    }),
  },
  {
    name: 'session log: append + flushSync writes the exact formatted lines',
    run: async () => withTmp(async (root) => {
      const log = makeSession(root);
      log.append('main', 'info', 'hello');
      log.append('renderer:3', 'warn', 'second', NOW + 1500);
      assert.equal(fs.readFileSync(log.filePath, 'utf8'), '', 'append must not block on a synchronous write');
      log.flushSync();
      assert.equal(
        fs.readFileSync(log.filePath, 'utf8'),
        `${stamp()} main INFO hello\n${stamp(NOW + 1500)} renderer:3 WARN second\n`,
      );
      log.close();
    }),
  },
  {
    name: 'session log: buffered lines reach the file asynchronously without flushSync',
    run: async () => withTmp(async (root) => {
      const log = makeSession(root, { flushIntervalMs: 10 });
      try {
        log.append('main', 'info', 'async-line');
        await sleep(300);
        assert.equal(fs.readFileSync(log.filePath, 'utf8'), `${stamp()} main INFO async-line\n`);
      } finally { log.close(); }
    }),
  },
  {
    name: 'session log: inner newlines are indented by four spaces',
    run: async () => withTmp(async (root) => {
      const log = makeSession(root);
      log.append('main', 'error', 'first\nsecond\nthird');
      log.close();
      assert.equal(fs.readFileSync(log.filePath, 'utf8'), `${stamp()} main ERROR first\n    second\n    third\n`);
    }),
  },
  {
    name: 'session log: long lines are cut with a truncation marker',
    run: async () => withTmp(async (root) => {
      const log = makeSession(root, { maxLineBytes: 200 });
      log.append('main', 'info', 'x'.repeat(1000));
      log.close();
      const full = `${stamp()} main INFO ${'x'.repeat(1000)}`;
      assert.equal(fs.readFileSync(log.filePath, 'utf8'), `${full.slice(0, 200)} …[truncated ${full.length - 200} bytes]\n`);
    }),
  },
  {
    name: 'session log: truncation counts UTF-8 bytes and never splits a character',
    run: async () => withTmp(async (root) => {
      const log = makeSession(root, { maxLineBytes: 100 });
      log.append('main', 'info', 'é'.repeat(200));
      log.close();
      const text = fs.readFileSync(log.filePath, 'utf8');
      assert.ok(!text.includes('\uFFFD'));
      const match = /^(.*) …\[truncated (\d+) bytes\]\n$/.exec(text);
      assert.ok(match, text);
      assert.ok(Buffer.byteLength(match[1]) <= 100);
      assert.equal(Buffer.byteLength(match[1]) + Number(match[2]), Buffer.byteLength(`${stamp()} main INFO ${'é'.repeat(200)}`));
    }),
  },
];

const retentionTests = [
  {
    name: 'session log: retention by count keeps newest older files, current file and non-session files',
    run: async () => withTmp(async (root) => {
      const dir = path.join(root, 'logs');
      // Newest mtime gets the smallest name, so only mtime ordering keeps the right files.
      const names = seedSessionFiles(dir, 10, { nameFor: (i) => `session-2020-01-0${9 - i}T00-00-00-1.log` });
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep me');
      fs.writeFileSync(path.join(dir, 'other.log'), 'keep me too');
      const log = makeSession(dir, { maxFiles: 3 });
      try {
        const remaining = fs.readdirSync(dir).sort();
        assert.deepEqual(remaining, [
          'notes.txt', 'other.log', path.basename(log.filePath), names[8], names[9],
        ].sort());
      } finally { log.close(); }
    }),
  },
  {
    name: 'session log: retention by total bytes drops the oldest files over the budget',
    run: async () => withTmp(async (root) => {
      const dir = path.join(root, 'logs');
      const names = seedSessionFiles(dir, 5, { size: 600 });
      // Older files may total at most 2500 - 1000 = 1500 bytes: only 2 x 600 fit.
      const log = makeSession(dir, { maxFiles: 8, maxFileBytes: 1000, maxTotalBytes: 2500 });
      try {
        assert.deepEqual(
          fs.readdirSync(dir).sort(),
          [path.basename(log.filePath), names[3], names[4]].sort(),
        );
      } finally { log.close(); }
    }),
  },
  {
    name: 'session log: retention never deletes the current file; keepSessions still works as an alias for maxFiles',
    run: async () => withTmp(async (root) => {
      const dir = path.join(root, 'logs');
      seedSessionFiles(dir, 3);
      const current = path.join(dir, 'session-2026-01-02T03-04-05-4242.log');
      fs.writeFileSync(current, 'earlier session content\n');
      const log = makeSession(dir, { keepSessions: 1 });
      try {
        assert.deepEqual(fs.readdirSync(dir), ['session-2026-01-02T03-04-05-4242.log']);
        assert.equal(fs.readFileSync(current, 'utf8'), 'earlier session content\n');
      } finally { log.close(); }
    }),
  },
];

const capTests = [
  {
    name: 'session log: passing maxFileBytes rolls over to -partN files with a continuation line and loses no line',
    run: async () => withTmp(async (root) => {
      const bodyFor = (i) => `${'y'.repeat(36)}${String(i).padStart(4, '0')}`;
      const lineFor = (i) => `${stamp()} main INFO ${bodyFor(i)}\n`;
      const base = 'session-2026-01-02T03-04-05-4242.log';
      const log = makeSession(root, { maxFileBytes: Buffer.byteLength(lineFor(0)) * 2 + 10 });
      assert.equal(path.basename(log.filePath), base);
      for (let i = 0; i < 5; i++) log.append('main', 'info', bodyFor(i));
      log.flushSync();
      // Two lines fit per first part; each later part holds the continuation line plus one line.
      const names = [base, ...[2, 3, 4].map((n) => `session-2026-01-02T03-04-05-4242-part${n}.log`)];
      assert.equal(path.basename(log.filePath), names[3]);
      assert.deepEqual(fs.readdirSync(root).sort(), [...names].sort());
      assert.equal(fs.readFileSync(path.join(root, base), 'utf8'), `${lineFor(0)}${lineFor(1)}`);
      assert.equal(
        fs.readFileSync(path.join(root, names[1]), 'utf8'),
        `... continued from ${base}\n${lineFor(2)}`,
      );
      assert.equal(
        fs.readFileSync(path.join(root, names[2]), 'utf8'),
        `... continued from ${names[1]}\n${lineFor(3)}`,
      );
      assert.equal(
        fs.readFileSync(log.filePath, 'utf8'),
        `... continued from ${names[2]}\n${lineFor(4)}`,
      );
      if (process.platform !== 'win32') assert.equal(fs.statSync(log.filePath).mode & 0o777, 0o600);
      log.close();
      const all = names.slice(0, 4).map((n) => fs.readFileSync(path.join(root, n), 'utf8')).join('');
      const kept = all.split('\n').filter((l) => l && !l.startsWith('... continued from'));
      assert.deepEqual(kept, [0, 1, 2, 3, 4].map((i) => lineFor(i).trimEnd()));
    }),
  },
  {
    name: 'session log: a line larger than maxFileBytes gets its own part instead of looping or being dropped',
    run: async () => withTmp(async (root) => {
      const log = makeSession(root, { maxFileBytes: 10 });
      for (let i = 0; i < 3; i++) log.append('main', 'info', `big-${i}`);
      log.close();
      const files = fs.readdirSync(root).sort();
      assert.equal(files.length, 3);
      const lines = files.flatMap((n) => fs.readFileSync(path.join(root, n), 'utf8').split('\n'))
        .filter((l) => l.includes(' main INFO big-'));
      assert.equal(lines.length, 3);
      assert.deepEqual(lines.map((l) => l.slice(l.indexOf('big-'))).sort(), ['big-0', 'big-1', 'big-2']);
    }),
  },
  {
    name: 'session log: rollover retention keeps only the newest maxFiles files and never deletes the current part',
    run: async () => withTmp(async (root) => {
      const dir = path.join(root, 'logs');
      const seeded = seedSessionFiles(dir, 5);
      const body = 'r'.repeat(40);
      const line = `${stamp()} main INFO ${body}\n`;
      const base = 'session-2026-01-02T03-04-05-4242.log';
      const part2 = 'session-2026-01-02T03-04-05-4242-part2.log';
      const part3 = 'session-2026-01-02T03-04-05-4242-part3.log';
      const log = makeSession(dir, { maxFiles: 3, maxFileBytes: Buffer.byteLength(line) * 2 + 10 });
      try {
        // Creation keeps the two newest older files (maxFiles - 1).
        assert.deepEqual(fs.readdirSync(dir).sort(), [base, seeded[3], seeded[4]].sort());
        for (let i = 0; i < 3; i++) log.append('main', 'info', body);
        assert.equal(path.basename(log.filePath), part2);
        // First rollover: older files are now seeded[3], seeded[4], base -> the oldest goes.
        assert.deepEqual(fs.readdirSync(dir).sort(), [base, part2, seeded[4]].sort());
        log.append('main', 'info', body);
        assert.equal(path.basename(log.filePath), part3);
        assert.deepEqual(fs.readdirSync(dir).sort(), [base, part2, part3].sort());
        assert.ok(fs.existsSync(log.filePath), 'the current part is never deleted');
        log.flushSync();
        assert.equal(fs.readFileSync(log.filePath, 'utf8'), `... continued from ${part2}\n${line}`);
      } finally { log.close(); }
    }),
  },
  {
    name: 'session log: a failing fs never throws and the log disables itself after 3 failures',
    run: async () => {
      let appendCalls = 0;
      let asyncCalls = 0;
      const failingFs = {
        mkdirSync() { throw new Error('mkdir'); },
        readdirSync() { throw new Error('readdir'); },
        statSync() { throw new Error('stat'); },
        unlinkSync() { throw new Error('unlink'); },
        writeFileSync() { throw new Error('write'); },
        appendFile() { asyncCalls++; throw new Error('append'); },
        appendFileSync() { appendCalls++; throw new Error('appendSync'); },
      };
      const log = createSessionLog({ dir: path.join(os.tmpdir(), 'never-created-session-log'), now: () => NOW, pid: 1, fs: failingFs });
      for (let i = 0; i < 5; i++) {
        assert.doesNotThrow(() => log.append('main', 'info', `line ${i}`));
        assert.doesNotThrow(() => log.flushSync());
      }
      assert.equal(appendCalls, 3, 'writes stop after 3 consecutive failures');
      assert.doesNotThrow(() => log.close());

      const bigFs = { ...failingFs };
      const big = createSessionLog({ dir: path.join(os.tmpdir(), 'never-created-session-log'), now: () => NOW, pid: 2, fs: bigFs });
      // Each line is capped at 8 KB, so nine of them pass the 64 KB buffer threshold.
      for (let i = 0; i < 9; i++) assert.doesNotThrow(() => big.append('main', 'info', 'q'.repeat(9000)));
      assert.equal(asyncCalls, 1, 'passing the 64 KB threshold flushes asynchronously right away');
      assert.doesNotThrow(() => big.close());
    },
  },
];

const installTests = [
  {
    name: 'installSessionLog: header, logger sink and the ipc handler feed the file; dispose detaches',
    run: async () => withTmp(async (root) => {
      const ipcMain = fakeIpc();
      const log = fakeLogger();
      const session = installSessionLog({
        userDataDir: root,
        ipcMain,
        appInfo: { name: 'Demo', version: '1.2.3' },
        logger: log,
        options: { now: () => NOW, pid: 4242, flushIntervalMs: 20 },
      });
      const logDir = path.join(root, 'logs');
      assert.equal(session.log.filePath, path.join(logDir, 'session-2026-01-02T03-04-05-4242.log'));
      assert.equal(typeof log.sink, 'function');
      assert.equal(typeof ipcMain.handlers.get('session-log:append'), 'function');

      log.sink({ level: 'info', message: 'from main', ts: NOW + 1000 });
      const handler = ipcMain.handlers.get('session-log:append');
      handler({ sender: { id: 7 } }, ['one', 5, null, { a: 1 }, 'two']);
      handler({ sender: { id: 7 } }, 'not-an-array');
      handler({ sender: { id: 7 } }, Array.from({ length: 501 }, () => 'too-many'));
      handler({ sender: { id: 8 } }, Array.from({ length: 500 }, (_, i) => `ok-${i}`));
      session.flushSync();

      const lines = fs.readFileSync(session.log.filePath, 'utf8').split('\n').filter(Boolean);
      assert.equal(lines[0], `${stamp()} main INFO app=Demo version=1.2.3 pid=4242 platform=${process.platform}`);
      assert.equal(lines[1], `${stamp(NOW + 1000)} main INFO from main`);
      assert.equal(lines[2], `${stamp()} renderer:7 INFO one`);
      assert.equal(lines[3], `${stamp()} renderer:7 INFO two`);
      assert.equal(lines.length, 4 + 500, 'only the 500-line batch and the two valid strings are accepted');
      assert.equal(lines[4], `${stamp()} renderer:8 INFO ok-0`);
      assert.ok(!lines.some((l) => l.includes('too-many') || l.includes('not-an-array')));

      session.dispose();
      assert.equal(ipcMain.handlers.has('session-log:append'), false);
      assert.equal(log.sink, null);
      const sizeAfterDispose = fs.statSync(session.log.filePath).size;
      handler({ sender: { id: 7 } }, ['after dispose']);
      session.log.flushSync();
      assert.equal(fs.statSync(session.log.filePath).size, sizeAfterDispose);
    }),
  },
  {
    name: 'installSessionLog: ipc lines are cut to maxLineBytes',
    run: async () => withTmp(async (root) => {
      const ipcMain = fakeIpc();
      const session = installSessionLog({
        userDataDir: root, ipcMain, logger: fakeLogger(), options: { now: () => NOW, pid: 1, maxLineBytes: 120 },
      });
      ipcMain.handlers.get('session-log:append')({ sender: { id: 1 } }, ['w'.repeat(500)]);
      session.dispose();
      const text = fs.readFileSync(session.log.filePath, 'utf8');
      const rendererLine = text.split('\n').find((l) => l.includes('renderer:1'));
      assert.match(rendererLine, / …\[truncated \d+ bytes\]$/);
      assert.ok(rendererLine.length < 200);
    }),
  },
  {
    name: 'installSessionLog: a startup failure returns a no-op object and warns through the logger',
    run: async () => withTmp(async (root) => {
      const log = fakeLogger();
      const ipcMain = { on() { throw new Error('ipc broke'); } };
      let session;
      assert.doesNotThrow(() => { session = installSessionLog({ userDataDir: root, ipcMain, logger: log }); });
      assert.equal(log.warnings.length, 1);
      assert.equal(log.sink, null);
      assert.doesNotThrow(() => { session.flushSync(); session.dispose(); });
    }),
  },
];

const loggerTests = [
  {
    name: 'logger.setLogSink: every entry reaches the sink with ts, level and message',
    run: async () => {
      const seen = [];
      setLogSink((entry) => seen.push(entry));
      try {
        const before = Date.now();
        logger.info('sink-info', { b: 1 });
        logger.debug('sink-debug');
        assert.equal(seen.length, 2);
        assert.deepEqual(Object.keys(seen[0]).sort(), ['level', 'message', 'ts']);
        assert.equal(seen[0].level, 'info');
        assert.equal(seen[0].message, 'sink-info {"b":1}');
        assert.ok(seen[0].ts >= before && seen[0].ts <= Date.now());
        assert.equal(seen[1].level, 'debug');
        assert.equal(seen[1].message, 'sink-debug');
        setLogSink(null);
        logger.info('after-clear');
        assert.equal(seen.length, 2);
      } finally { setLogSink(null); }
    },
  },
  {
    name: 'logger.setLogSink: a throwing sink is ignored and the ring still records the entry',
    run: async () => {
      setLogSink(() => { throw new Error('sink exploded'); });
      try {
        const token = `ring-after-throwing-sink-${Date.now()}`;
        assert.doesNotThrow(() => logger.info(token));
        const found = getRecentLogs(5).filter((e) => e.message === token);
        assert.equal(found.length, 1);
        assert.equal(found[0].level, 'info');
      } finally { setLogSink(null); }
    },
  },
  {
    name: 'preload exposes appendSessionLog on the session-log:append channel',
    run: async () => {
      const source = fs.readFileSync(new URL('../../shared/electron/preload.js', import.meta.url), 'utf8');
      const matches = source.match(/^\s*appendSessionLog: \(lines\) => ipcRenderer\.send\('session-log:append', lines\),\r?$/gm) || [];
      assert.equal(matches.length, 1);
      const resolveIndex = source.indexOf('recordResolveMerge:');
      const appendIndex = source.indexOf('appendSessionLog:');
      assert.ok(resolveIndex >= 0 && appendIndex > resolveIndex && appendIndex - resolveIndex < 200);
    },
  },
];

const eventLoggerTests = [
  {
    name: 'EventLogger forwarding: lines are batched and sent on the 1 s timer',
    run: async () => {
      const calls = [];
      await withWindow({ electronAPI: { appendSessionLog: (batch) => calls.push(batch) } }, async () => {
        const events = new EventLoggerSingleton();
        events.log('one');
        events.log('two');
        assert.equal(calls.length, 0, 'nothing is sent synchronously');
        await sleep(300);
        assert.equal(calls.length, 0, 'nothing is sent before the interval');
        await sleep(1100);
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0].map(stripStamp), ['Application started', 'one', 'two']);
        assert.match(calls[0][1], /^\[\d{4}-\d{2}-\d{2}T[\d:.]+[+-]\d{2}:\d{2}\] one$/);
        events.error('boom');
        events._flushForwarding();
        assert.deepEqual(calls[1].map(stripStamp), ['ERROR: boom']);
      });
    },
  },
  {
    name: 'EventLogger forwarding: reaching 200 queued lines flushes immediately',
    run: async () => {
      const calls = [];
      await withWindow({ electronAPI: { appendSessionLog: (batch) => calls.push(batch) } }, async () => {
        const events = new EventLoggerSingleton();
        for (let i = 0; i < 198; i++) events.log(`line-${i}`);
        assert.equal(calls.length, 0);
        events.log('line-198');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].length, 200);
        assert.equal(stripStamp(calls[0][0]), 'Application started');
        assert.equal(stripStamp(calls[0][199]), 'line-198');
        events.log('line-199');
        assert.equal(calls.length, 1);
        events._flushForwarding();
        assert.deepEqual(calls[1].map(stripStamp), ['line-199']);
      });
    },
  },
  {
    name: 'EventLogger forwarding: a repeated message is forwarded once plus one (×N) line',
    run: async () => {
      const calls = [];
      await withWindow({ electronAPI: { appendSessionLog: (batch) => calls.push(batch) } }, async () => {
        const events = new EventLoggerSingleton();
        for (let i = 0; i < 5; i++) events.log('repeat');
        events.log('other');
        events.log('single');
        events.log('flushed-run');
        events.log('flushed-run');
        events.log('flushed-run');
        events._flushForwarding();
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0].map(stripStamp), [
          'Application started', 'repeat', 'repeat (×5)', 'other', 'single', 'flushed-run', 'flushed-run (×3)',
        ]);
      });
    },
  },
  {
    name: 'EventLogger forwarding: pagehide flushes the queue',
    run: async () => {
      const calls = [];
      const listeners = {};
      const win = {
        electronAPI: { appendSessionLog: (batch) => calls.push(batch), onSettingsChanged: () => {} },
        addEventListener: (type, fn) => { listeners[type] = fn; },
      };
      await withWindow(win, async () => {
        const events = new EventLoggerSingleton();
        events.log('before-hide');
        assert.equal(typeof listeners.pagehide, 'function');
        assert.equal(calls.length, 0);
        listeners.pagehide();
        assert.deepEqual(calls.map((b) => b.map(stripStamp)), [['Application started', 'before-hide']]);
      });
    },
  },
  {
    name: 'EventLogger forwarding: the queue is capped at 2000 lines, dropping the oldest',
    run: async () => {
      const calls = [];
      await withWindow({ electronAPI: { appendSessionLog: (batch) => calls.push(batch) } }, async () => {
        const events = new EventLoggerSingleton();
        events._flushForwarding = () => {}; // simulate a main process that never drains
        for (let i = 0; i < 2500; i++) events.log(`m${i}`);
        assert.equal(events._fwdQueue.length, 2000);
        assert.equal(stripStamp(events._fwdQueue[0]), 'm500');
        assert.equal(stripStamp(events._fwdQueue[1999]), 'm2499');
        clearTimeout(events._fwdTimer);
      });
    },
  },
  {
    name: 'EventLogger forwarding: no-ops without window or appendSessionLog, and never throws',
    run: async () => {
      await withWindow(undefined, async () => {
        const events = new EventLoggerSingleton();
        assert.doesNotThrow(() => { events.log('no window'); events._flushForwarding(); });
        assert.equal(events._fwdQueue.length, 0);
        assert.equal(events._fwdTimer, null);
        assert.equal(events.getLogs().length, 2);
      });
      await withWindow({ electronAPI: {} }, async () => {
        const events = new EventLoggerSingleton();
        assert.doesNotThrow(() => events.log('no api'));
        assert.equal(events._fwdQueue.length, 0);
        assert.equal(events._fwdTimer, null);
      });
      await withWindow({ electronAPI: { appendSessionLog: () => { throw new Error('ipc down'); } } }, async () => {
        const events = new EventLoggerSingleton();
        assert.doesNotThrow(() => { events.log('x'); events._flushForwarding(); });
        assert.equal(events.getLogs().length, 2);
        assert.equal(events._fwdQueue.length, 0);
      });
    },
  },
];

export default [
  ...coreTests,
  ...retentionTests,
  ...capTests,
  ...installTests,
  ...loggerTests,
  ...eventLoggerTests,
];
