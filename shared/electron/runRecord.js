// Whether the previous run of this app quit, and what the process held when it was last seen.
//
// A fatal stop (full heap, failed native check), a force quit and a power loss
// all end the process with no chance to write anything: on 2026-12-09 both apps
// died that way, and the next start had nothing to say it had happened or how
// much memory the process held. So each run keeps one small file it rewrites
// every few seconds (when it was last seen, its memory, the step it was in,
// whether it was quitting) and marks at a normal exit. A start that finds the
// file unmarked knows the run before it ended some other way, keeps a receipt
// (numbers and fixed code words only) and tells the window.
//
// The record cannot tell a crash from a force quit: nothing here says which.
import fs from 'node:fs';
import path from 'node:path';

const STATE_FILE = 'run-state.json';
const ENDS_FILE = 'abnormal-ends.json';
const LIMIT = 10;
const MAX_FILE_BYTES = 64 * 1024;
const DEFAULT_BEAT_MS = 15_000;
const STEP_RE = /^[a-z0-9][a-z0-9:._-]{0,79}$/;
const NEAR_LIMIT = 0.9;

const time = value => (Number.isFinite(value) && value > 0 && value <= 8_640_000_000_000_000 ? value : null);
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);

function safeState(value) {
  if (!value || typeof value !== 'object' || time(value.startedAt) === null) return null;
  return {
    startedAt: value.startedAt,
    pid: count(value.pid),
    lastSeenAt: time(value.lastSeenAt) ?? value.startedAt,
    heapUsedBytes: count(value.heapUsedBytes),
    rssBytes: count(value.rssBytes),
    heapLimitBytes: count(value.heapLimitBytes),
    step: typeof value.step === 'string' && STEP_RE.test(value.step) ? value.step : null,
    stepAt: time(value.stepAt),
    quitStartedAt: time(value.quitStartedAt),
    asleep: value.asleep === true,
    endedAt: time(value.endedAt),
    exitCode: Number.isSafeInteger(value.exitCode) ? value.exitCode : null,
  };
}

function safeReceipt(value) {
  const state = safeState(value);
  const detectedAt = time(value?.detectedAt);
  if (!state || detectedAt === null) return null;
  const { endedAt: _endedAt, ...rest } = state;
  return { detectedAt, ...rest };
}

function readJson(file) {
  try {
    if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
}

function writeJson(file, value) {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

/** Runs that ended without quitting, oldest first (at most the last ten). */
export function readAbnormalEnds(userData) {
  const rows = readJson(path.join(userData, ENDS_FILE));
  return Array.isArray(rows) ? rows.map(safeReceipt).filter(Boolean).slice(-LIMIT) : [];
}

/**
 * The receipt for the run a saved state describes, or null when that run
 * quit normally (it marked its end with exit code 0) or left no usable state.
 */
export function abnormalEndFromState(saved, detectedAt) {
  const state = safeState(saved);
  if (!state || (state.endedAt !== null && state.exitCode === 0)) return null;
  return safeReceipt({ ...state, detectedAt });
}

let current = null;

/**
 * Start this run's record. Reads the state the previous run left, keeps a
 * receipt when that run did not quit, then rewrites the state on a timer.
 * Never throws: a record that cannot be written is simply absent.
 */
export function startRunRecord({
  userData,
  appName = 'The app',
  pid = process.pid,
  now = Date.now,
  memory = () => process.memoryUsage(),
  heapLimitBytes = null,
  step = () => null,
  beatMs = DEFAULT_BEAT_MS,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  const file = path.join(userData, STATE_FILE);
  const startedAt = now();
  let previous = null;
  try {
    previous = abnormalEndFromState(readJson(file), startedAt);
    if (previous) writeJson(path.join(userData, ENDS_FILE), [...readAbnormalEnds(userData), previous].slice(-LIMIT));
  } catch { /* the receipt is best-effort */ }
  const state = { startedAt, pid, lastSeenAt: startedAt, heapUsedBytes: null, rssBytes: null, heapLimitBytes: count(heapLimitBytes),
    step: null, stepAt: null, quitStartedAt: null, asleep: false, endedAt: null, exitCode: null };
  let ended = false;
  const save = () => { try { writeJson(file, state); } catch { /* a full or read-only disk */ } };
  const beat = () => {
    if (ended) return;
    state.lastSeenAt = now();
    try {
      const usage = memory();
      state.heapUsedBytes = count(Math.round(usage?.heapUsed));
      state.rssBytes = count(Math.round(usage?.rss));
    } catch { /* memory is best-effort */ }
    try {
      const mark = step();
      if (mark && typeof mark.label === 'string' && STEP_RE.test(mark.label)) { state.step = mark.label; state.stepAt = time(mark.at); }
    } catch { /* the step is best-effort */ }
    save();
  };
  beat();
  const timer = setIntervalFn(beat, beatMs);
  timer?.unref?.();
  const record = {
    previous,
    appName,
    startedAt,
    noticeDismissed: false,
    beat,
    /** The quit has begun: a run that dies from here on died while quitting. */
    quitting() { if (state.quitStartedAt === null) { state.quitStartedAt = now(); beat(); } },
    /** The computer went to sleep (true) or woke (false): no reading is taken while it sleeps. */
    asleep(value) { state.asleep = value === true; beat(); },
    /** The process is exiting with this code. Only code 0 counts as quitting normally. */
    end(code = 0) {
      if (ended) return;
      state.lastSeenAt = now();
      state.endedAt = state.lastSeenAt;
      state.exitCode = Number.isSafeInteger(code) ? code : null;
      ended = true;
      clearIntervalFn(timer);
      save();
    },
  };
  current = record;
  return record;
}

/** Tests: forget the running record. */
export function __resetRunRecordForTests() { current = null; }

const megabytes = bytes => Math.round(bytes / (1024 * 1024));

/** "45 s", "12 min", "7 h 12 min", "3 days 4 h". */
export function spanText(ms) {
  const seconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} days ${hours % 24} h` : `${days} days`;
}

const localTime = at => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const usedShare = receipt => (receipt.heapUsedBytes !== null && receipt.heapLimitBytes ? receipt.heapUsedBytes / receipt.heapLimitBytes : null);

/** The notice the window shows for one receipt: `{ key, title, text }`. States only what the record holds. */
export function abnormalEndNotice(receipt, { appName = 'The app', formatTime = localTime } = {}) {
  if (!receipt) return null;
  const parts = [
    `It was last running at ${formatTime(receipt.lastSeenAt)}, ${spanText(receipt.lastSeenAt - receipt.startedAt)} after it was opened and ${spanText(receipt.detectedAt - receipt.lastSeenAt)} before this start.`,
  ];
  if (receipt.exitCode !== null) parts.push(`It ended with exit code ${receipt.exitCode}.`);
  if (receipt.quitStartedAt !== null) parts.push('It was quitting at the time.');
  if (receipt.asleep) parts.push('The computer was asleep at that last reading.');
  const share = usedShare(receipt);
  if (receipt.heapUsedBytes !== null) {
    parts.push(`Memory in use then: ${megabytes(receipt.heapUsedBytes)} MB${receipt.heapLimitBytes ? ` of a ${megabytes(receipt.heapLimitBytes)} MB limit` : ''}.${
      share !== null && share >= NEAR_LIMIT ? ' That is close to the limit, so it may have run out of memory.' : ''}`);
  }
  parts.push('The record cannot tell a crash from a force quit. A bug report includes these numbers.');
  return { key: `abnormal-end:${receipt.detectedAt}`, title: `${appName} did not quit normally last time`, text: parts.join(' ') };
}

/** The notice for the run before this one, or null (it quit, or the notice was dismissed). */
export function currentAbnormalEndNotice() {
  if (!current?.previous || current.noticeDismissed) return null;
  return abnormalEndNotice(current.previous, { appName: current.appName });
}

export function dismissAbnormalEndNotice() {
  if (!current) return false;
  current.noticeDismissed = true;
  return true;
}

function receiptLine(row) {
  const iso = at => new Date(at).toISOString();
  const share = usedShare(row);
  const memory = row.heapUsedBytes === null ? 'memory not read'
    : `heap ${megabytes(row.heapUsedBytes)} MB${row.heapLimitBytes ? ` of ${megabytes(row.heapLimitBytes)} MB (${Math.round(share * 100)}%)${share >= NEAR_LIMIT ? ' ⚠️ near the limit' : ''}` : ''}${
      row.rssBytes === null ? '' : ` · resident ${megabytes(row.rssBytes)} MB`}`;
  const step = row.step ? `last step \`${row.step}\`${row.stepAt !== null ? ` ${spanText(Math.max(0, row.lastSeenAt - row.stepAt))} before last seen` : ''}` : 'no step marked';
  return `- found ${iso(row.detectedAt)} · run${row.pid !== null ? ` (pid ${row.pid})` : ''} started ${iso(row.startedAt)}, last seen ${iso(row.lastSeenAt)} (${spanText(row.detectedAt - row.lastSeenAt)} before the next start, ${spanText(row.lastSeenAt - row.startedAt)} after its own)`
    + ` · ${row.exitCode !== null ? `exit code ${row.exitCode}` : 'no exit recorded'}`
    + ` · ${row.quitStartedAt !== null ? `quitting since ${iso(row.quitStartedAt)}` : 'not quitting'}${row.asleep ? ' · computer asleep at the last reading' : ''}`
    + ` · ${memory} · ${step}`;
}

/** The bug report's section: the runs that ended without quitting, newest last. */
export function buildAbnormalEndsMarkdown(userData) {
  const rows = readAbnormalEnds(userData);
  const head = '## App Process Ends\n> A run that left no mark of quitting: a crash, a force quit or a power loss (the record cannot tell which). The app rewrites its mark every 15 s, so "last seen" is the last time its timers ran: a process that froze was last seen when the freeze began. Numbers and fixed step codes only.\n\n';
  const running = current ? `- This run started ${new Date(current.startedAt).toISOString()}.\n` : '';
  return `${head}${running}${rows.length
    ? rows.map(receiptLine).join('\n')
    : '- No run has ended without quitting since this record began (builds before 2026-12-09 did not keep it).'}\n`;
}
