/**
 * Persistent, size-bounded session log files.
 *
 * Deliberately electron-free (plain Node) so the unit test runner can import it.
 * One file per app session: `<userData>/logs/session-YYYY-MM-DDTHH-MM-SS-<pid>.log`.
 * When a file reaches `maxFileBytes` the log rolls over to `...-part2.log`,
 * `...-part3.log`, ... so the newest lines are never dropped.
 * Writes are buffered and appended asynchronously through one serialized queue;
 * `flushSync()` is for quit / crash paths. Every fs failure is swallowed — a
 * logging problem must never take the app down.
 */
import nodeFs from 'node:fs';
import path from 'node:path';

export const SESSION_LOG_CHANNEL = 'session-log:append';
const FLUSH_THRESHOLD_BYTES = 64 * 1024;
const MAX_RENDERER_BATCH = 500;
const MAX_CONSECUTIVE_FAILURES = 3;
const SESSION_FILE = /^session-.*\.log$/;

const pad = (value, width = 2) => String(value).padStart(width, '0');

// Same style as EventLogger's localIsoTimestampWithOffset (reimplemented so this
// main-process module does not import renderer code).
function localIsoTimestampWithOffset(date) {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
    + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function sessionFileName(date, pid) {
  return `session-${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${pid}.log`;
}

/** Cut `text` to at most `maxBytes` UTF-8 bytes, appending a truncation marker. */
function truncateUtf8(text, maxBytes) {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  let end = Math.max(0, maxBytes);
  while (end > 0 && (buf[end] & 0xC0) === 0x80) end--;
  return `${buf.subarray(0, end).toString('utf8')} …[truncated ${buf.length - end} bytes]`;
}

/**
 * Counts every session-*.log file (rollover parts included) except the current
 * one; deletes oldest first until at most `maxFiles - 1` remain and their total
 * is at most `maxTotalBytes - maxFileBytes`. The current part is never deleted.
 */
function applyRetention({ fs, dir, currentName, maxFiles, maxFileBytes, maxTotalBytes }) {
  try {
    const older = [];
    for (const name of fs.readdirSync(dir)) {
      if (!SESSION_FILE.test(name) || name === currentName) continue;
      try {
        const stat = fs.statSync(path.join(dir, name));
        if (typeof stat.isFile === 'function' && !stat.isFile()) continue;
        older.push({ name, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch { /* unreadable entry: leave it alone */ }
    }
    older.sort((a, b) => (a.mtimeMs - b.mtimeMs) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const maxOlderCount = Math.max(0, maxFiles - 1);
    const maxOlderBytes = maxTotalBytes - maxFileBytes;
    let total = older.reduce((sum, f) => sum + f.size, 0);
    let count = older.length;
    for (const file of older) {
      if (count <= maxOlderCount && total <= maxOlderBytes) break;
      try {
        fs.unlinkSync(path.join(dir, file.name));
        count--;
        total -= file.size;
      } catch { /* could not delete: move on */ }
    }
  } catch { /* retention is best-effort */ }
}

export function createSessionLog({
  dir,
  now = Date.now,
  pid = process.pid,
  maxFiles = 24,
  keepSessions, // deprecated alias for maxFiles
  maxFileBytes = 25 * 1024 * 1024,
  maxTotalBytes = 150 * 1024 * 1024,
  maxLineBytes = 8 * 1024,
  flushIntervalMs = 1000,
  fs = nodeFs,
} = {}) {
  const baseStem = sessionFileName(new Date(now()), pid).replace(/\.log$/, '');
  const fileLimit = keepSessions !== undefined ? keepSessions : maxFiles;
  let part = 1;
  let fileName = `${baseStem}.log`;
  let filePath = path.join(dir, fileName);

  let buffer = [];
  let bufferBytes = 0;
  let queue = [];
  let writing = false;
  let partBytes = 0;
  let partLines = 0;
  let failures = 0;
  let disabled = false;
  let closed = false;
  let timer = null;

  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch { /* best-effort */ }
  applyRetention({ fs, dir, currentName: fileName, maxFiles: fileLimit, maxFileBytes, maxTotalBytes });
  try { fs.writeFileSync(filePath, '', { flag: 'a', mode: 0o600 }); } catch { /* best-effort */ }

  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

  function noteFailure() {
    failures++;
    if (failures >= MAX_CONSECUTIVE_FAILURES) {
      disabled = true;
      buffer = [];
      bufferBytes = 0;
      queue = [];
      clearTimer();
    }
  }

  function pump() {
    if (writing || disabled || queue.length === 0) return;
    const data = queue.shift();
    writing = true;
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      writing = false;
      if (err) noteFailure(); else failures = 0;
      pump();
    };
    try { fs.appendFile(filePath, data, done); }
    catch (err) { done(err || new Error('appendFile failed')); }
  }

  function flushAsync() {
    clearTimer();
    if (disabled || buffer.length === 0) return;
    queue.push(buffer.join(''));
    buffer = [];
    bufferBytes = 0;
    pump();
  }

  function schedule() {
    if (timer || disabled || closed) return;
    timer = setTimeout(() => { timer = null; flushAsync(); }, flushIntervalMs);
    if (typeof timer?.unref === 'function') timer.unref();
  }

  function enqueueRaw(text) {
    buffer.push(text);
    bufferBytes += Buffer.byteLength(text);
  }

  function flushSync() {
    clearTimer();
    if (disabled) return;
    const pending = [...queue, ...buffer];
    queue = [];
    buffer = [];
    bufferBytes = 0;
    if (pending.length === 0) return;
    try {
      fs.appendFileSync(filePath, pending.join(''));
      failures = 0;
    } catch {
      noteFailure();
    }
  }

  // Close the current part and continue in `-partN.log`. Everything buffered so
  // far is written to the old part first, so no line is lost or misplaced.
  function rollOver() {
    flushSync();
    const previousName = fileName;
    part++;
    fileName = `${baseStem}-part${part}.log`;
    filePath = path.join(dir, fileName);
    try { fs.writeFileSync(filePath, '', { flag: 'a', mode: 0o600 }); } catch { /* best-effort */ }
    applyRetention({ fs, dir, currentName: fileName, maxFiles: fileLimit, maxFileBytes, maxTotalBytes });
    const continuation = `... continued from ${previousName}\n`;
    partBytes = Buffer.byteLength(continuation);
    partLines = 0;
    enqueueRaw(continuation);
  }

  function append(source, level, message, ts = now()) {
    try {
      if (disabled || closed) return;
      let date = new Date(ts);
      if (Number.isNaN(date.getTime())) date = new Date(now());
      const body = String(message).replace(/\r?\n/g, '\n    ');
      const line = `${localIsoTimestampWithOffset(date)} ${source} ${String(level).toUpperCase()} ${body}`;
      const text = `${truncateUtf8(line, maxLineBytes)}\n`;
      const bytes = Buffer.byteLength(text);
      // A line bigger than a whole part still goes into a fresh part (no rollover loop).
      if (partLines > 0 && partBytes + bytes > maxFileBytes) rollOver();
      if (disabled) return;
      partBytes += bytes;
      partLines++;
      enqueueRaw(text);
      if (bufferBytes > FLUSH_THRESHOLD_BYTES) flushAsync(); else schedule();
    } catch { /* never throw into callers */ }
  }

  function close() {
    try {
      flushSync();
    } finally {
      closed = true;
      clearTimer();
    }
  }

  return {
    get filePath() { return filePath; },
    append,
    flushSync: () => { try { flushSync(); } catch { /* swallowed */ } },
    close: () => { try { close(); } catch { /* swallowed */ } },
  };
}

function removeListener(ipcMain, channel, handler) {
  if (typeof ipcMain?.removeListener === 'function') ipcMain.removeListener(channel, handler);
  else if (typeof ipcMain?.off === 'function') ipcMain.off(channel, handler);
}

export function installSessionLog({ userDataDir, ipcMain, appInfo = {}, logger, options = {} } = {}) {
  const noop = { log: null, flushSync() {}, dispose() {} };
  let log = null;
  let handler = null;
  try {
    log = createSessionLog({ ...options, dir: path.join(userDataDir, 'logs') });
    const maxLineBytes = options.maxLineBytes ?? 8 * 1024;
    log.append('main', 'INFO',
      `app=${appInfo.name ?? 'unknown'} version=${appInfo.version ?? 'unknown'} pid=${appInfo.pid ?? options.pid ?? process.pid} platform=${appInfo.platform ?? process.platform}`);
    logger.setLogSink((entry) => log.append('main', entry.level, entry.message, entry.ts));
    handler = (event, lines) => {
      try {
        if (!Array.isArray(lines) || lines.length > MAX_RENDERER_BATCH) return;
        const source = `renderer:${event?.sender?.id}`;
        for (const line of lines) {
          if (typeof line === 'string') log.append(source, 'INFO', truncateUtf8(line, maxLineBytes));
        }
      } catch { /* swallowed */ }
    };
    ipcMain.on(SESSION_LOG_CHANNEL, handler);
    let disposed = false;
    return {
      log,
      flushSync: () => log.flushSync(),
      dispose() {
        if (disposed) return;
        disposed = true;
        try { removeListener(ipcMain, SESSION_LOG_CHANNEL, handler); } catch { /* swallowed */ }
        try { logger.setLogSink(null); } catch { /* swallowed */ }
        log.close();
      },
    };
  } catch (err) {
    try { if (handler) removeListener(ipcMain, SESSION_LOG_CHANNEL, handler); } catch { /* swallowed */ }
    try { logger?.setLogSink?.(null); } catch { /* swallowed */ }
    try { log?.close(); } catch { /* swallowed */ }
    try { logger?.warn?.('[SessionLog] could not start session log:', err?.message || err); } catch { /* swallowed */ }
    return noop;
  }
}
