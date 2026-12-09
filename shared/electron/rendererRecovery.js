import fs from 'node:fs';
import path from 'node:path';
import electronPkg from 'electron';

const LIMIT = 10;
const DEFAULT_SAMPLE_INTERVAL_MS = 30_000;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const BYTES_PER_MB = 1_048_576;
const BYTES_PER_GB = 1_073_741_824;
const MAX_FILE_BYTES = 131_072;
const RING_LIMIT = 240;
const TREND_LIMIT = 25;
const TREND_NEWEST = 3;
const TREND_STEP_MS = 5 * 60_000;
const HEAP_TIMEOUT_MS = 2000;
const HEAP_SCRIPT = '(() => { const m = globalThis.performance && performance.memory; return m ? { used: m.usedJSHeapSize, limit: m.jsHeapSizeLimit } : null; })()';

function byteCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function validTimestamp(value) {
  return Number.isFinite(value) && value >= 0 && value <= MAX_TIMESTAMP;
}

function safeRendererMemory(value) {
  if (!value || typeof value !== 'object') return null;
  const workingSetBytes = byteCount(value.workingSetBytes);
  const peakWorkingSetBytes = byteCount(value.peakWorkingSetBytes);
  if (workingSetBytes === null || peakWorkingSetBytes === null) return null;
  if (!validTimestamp(value.sampledAt)) return null;
  return {
    sampledAt: value.sampledAt, workingSetBytes, peakWorkingSetBytes,
    jsHeapUsedBytes: byteCount(value.jsHeapUsedBytes),
    jsHeapLimitBytes: byteCount(value.jsHeapLimitBytes),
  };
}

function safeTrendPoint(value) {
  if (!value || typeof value !== 'object') return null;
  const workingSetBytes = byteCount(value.workingSetBytes);
  if (workingSetBytes === null || !validTimestamp(value.sampledAt)) return null;
  return { sampledAt: value.sampledAt, workingSetBytes, jsHeapUsedBytes: byteCount(value.jsHeapUsedBytes) };
}

function safeTrend(value) {
  if (!Array.isArray(value)) return null;
  const points = value.map(safeTrendPoint).filter(Boolean).slice(-TREND_LIMIT);
  return points.length ? points : null;
}

// Newest samples are always kept; older ones are thinned to one per five minutes. When the
// result exceeds the cap the oldest thinned points are dropped first. Oldest first, no duplicates.
function selectTrend(ring) {
  if (!ring.length) return null;
  const newest = ring.slice(-TREND_NEWEST);
  const older = ring.slice(0, ring.length - newest.length);
  const thinned = [];
  let lastKept = -Infinity;
  for (const sample of older) {
    if (sample.sampledAt - lastKept >= TREND_STEP_MS) { thinned.push(sample); lastKept = sample.sampledAt; }
  }
  return safeTrend([...thinned, ...newest].slice(-TREND_LIMIT));
}

function megabytes(bytes) {
  return (bytes / BYTES_PER_MB).toFixed(1);
}

function gigabytes(bytes) {
  return (bytes / BYTES_PER_GB).toFixed(1);
}

// Best-effort V8 heap reading through the renderer. Never throws and never waits past the timeout.
async function readJsHeap(contents) {
  const empty = { jsHeapUsedBytes: null, jsHeapLimitBytes: null };
  let timer = null;
  try {
    if (typeof contents?.executeJavaScript !== 'function') return empty;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), HEAP_TIMEOUT_MS); });
    const pending = Promise.resolve(contents.executeJavaScript(HEAP_SCRIPT, false)).catch(() => null);
    const heap = await Promise.race([pending, timeout]);
    if (!heap || typeof heap !== 'object') return empty;
    return { jsHeapUsedBytes: byteCount(heap.used), jsHeapLimitBytes: byteCount(heap.limit) };
  } catch { return empty; }
  finally { if (timer !== null) clearTimeout(timer); }
}

// Default sampler: Electron's per-process metrics (sizes are in kilobytes) for this window's
// renderer plus the JS heap. Returns null whenever Electron or the renderer pid is unavailable.
async function defaultSampleMemory(win) {
  const pid = win?.webContents?.getOSProcessId?.();
  const metrics = electronPkg?.app?.getAppMetrics?.();
  if (!pid || !Array.isArray(metrics)) return null;
  const entry = metrics.find(metric => metric?.pid === pid);
  const working = entry?.memory?.workingSetSize;
  const peak = entry?.memory?.peakWorkingSetSize;
  if (!Number.isFinite(working) || !Number.isFinite(peak)) return null;
  const heap = await readJsHeap(win.webContents);
  return { workingSetBytes: Math.round(working * 1024), peakWorkingSetBytes: Math.round(peak * 1024), ...heap };
}

const REASONS = new Set(['abnormal-exit', 'killed', 'crashed', 'oom', 'launch-failed', 'integrity-failure']);
const FILE = 'renderer-crashes.json';

function safeReceipt(value) {
  if (!value || !REASONS.has(value.reason) || (!Number.isFinite(value.at) || value.at < 0 || value.at > 8_640_000_000_000_000)) return null;
  return {
    at: value.at,
    reason: value.reason,
    exitCode: Number.isSafeInteger(value.exitCode) ? value.exitCode : null,
    savedWorkspaceBytes: Number.isSafeInteger(value.savedWorkspaceBytes) && value.savedWorkspaceBytes >= 0
      ? value.savedWorkspaceBytes : null,
    rendererMemory: safeRendererMemory(value.rendererMemory),
    rendererMemoryTrend: safeTrend(value.rendererMemoryTrend),
  };
}

export function readRendererCrashes(userData) {
  try {
    const file = path.join(userData, FILE);
    if (fs.statSync(file).size > MAX_FILE_BYTES) return [];
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(rows) ? rows.map(safeReceipt).filter(Boolean).slice(-LIMIT) : [];
  } catch { return []; }
}

export function recordRendererCrash(userData, details, canvasPath, now = Date.now) {
  let savedWorkspaceBytes = null;
  try { if (canvasPath) savedWorkspaceBytes = fs.statSync(canvasPath).size; } catch { /* no saved workspace */ }
  const receipt = safeReceipt({ ...details, at: now(), savedWorkspaceBytes });
  if (!receipt) return;
  const file = path.join(userData, FILE);
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify([...readRendererCrashes(userData), receipt].slice(-LIMIT)), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function rendererMemoryPhrase(row) {
  const memory = row.rendererMemory;
  if (!memory) return ' · renderer memory not sampled';
  const seconds = Math.round((row.at - memory.sampledAt) / 1000);
  const heap = memory.jsHeapUsedBytes === null || memory.jsHeapUsedBytes === undefined ? ''
    : ` · JS heap ${megabytes(memory.jsHeapUsedBytes)} MB${memory.jsHeapLimitBytes ? ` of ${megabytes(memory.jsHeapLimitBytes)} MB` : ''}`;
  return ` · renderer memory ${megabytes(memory.workingSetBytes)} MB (peak ${megabytes(memory.peakWorkingSetBytes)} MB) ${seconds}s before the crash${heap}`;
}

function trendOffset(crashAt, sampledAt) {
  const seconds = Math.max(0, Math.round((crashAt - sampledAt) / 1000));
  if (seconds >= 3600) {
    const minutes = Math.floor((seconds % 3600) / 60);
    return `-${Math.floor(seconds / 3600)}h${minutes ? `${minutes}m` : ''}`;
  }
  if (seconds >= 60) return `-${Math.floor(seconds / 60)}m`;
  return `-${seconds}s`;
}

function rendererTrendLine(row) {
  const trend = row.rendererMemoryTrend;
  if (!trend?.length) return '';
  const points = trend.map(point => `${trendOffset(row.at, point.sampledAt)} ${gigabytes(point.workingSetBytes)} GB${
    point.jsHeapUsedBytes === null ? '' : ` (heap ${gigabytes(point.jsHeapUsedBytes)} GB)`}`);
  return `\n  - memory trend: ${points.join(' → ')}`;
}

export function buildRendererCrashMarkdown(userData) {
  const rows = readRendererCrashes(userData);
  return `## Renderer Crash Recovery\n> Bounded receipts survive app restarts. No canvas contents, filenames, URLs or crash-stack text are retained.\n\n${rows.length
    ? rows.map(row => `- ${new Date(row.at).toISOString()} · reason \`${row.reason}\` · exit ${row.exitCode ?? 'unknown'} · saved workspace ${row.savedWorkspaceBytes ?? 'unknown'} bytes${rendererMemoryPhrase(row)}${rendererTrendLine(row)}`).join('\n')
    : '- No renderer crash receipt retained (older builds did not record these events).'}\n`;
}

export function hasStoppedRenderer(win) {
  return !!win && !win.isDestroyed() && (win.__rendererStopped === true || win.webContents?.isCrashed?.() === true);
}

export function attachRendererRecovery(win, {
  isQuitting, record, showMessageBox, reload, log = () => {},
  // Hang diagnostics: one line when the window stops responding (with the last
  // memory sample) and one when it responds again (with how long it was stuck).
  logHang = () => {},
  sampleMemory = () => defaultSampleMemory(win),
  sampleIntervalMs = DEFAULT_SAMPLE_INTERVAL_MS,
  now = Date.now,
}) {
  const contents = win.webContents;
  let showing = false;
  let detached = false;
  let sampling = false;
  let ring = [];
  let epoch = 0;
  let timer = null;
  const stopSampling = () => {
    detached = true;
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const takeSample = async () => {
    if (detached || sampling) return;
    sampling = true;
    const startedEpoch = epoch;
    try {
      const sampled = await sampleMemory();
      const memory = safeRendererMemory(sampled && { ...sampled, sampledAt: now() });
      if (memory && !detached && startedEpoch === epoch) {
        ring.push(memory);
        if (ring.length > RING_LIMIT) ring.splice(0, ring.length - RING_LIMIT);
      }
    } catch { /* sampling is best-effort diagnostics */ }
    finally { sampling = false; }
  };
  const onClosed = () => stopSampling();
  timer = setInterval(() => {
    if (win.isDestroyed()) { stopSampling(); return; }
    takeSample();
  }, sampleIntervalMs);
  timer.unref?.();
  win.once?.('closed', onClosed);
  const onGone = async (_event, details) => {
    if (win.isDestroyed() || details?.reason === 'clean-exit') return;
    // Quitting destroys every canvas window, and the renderer can report that
    // teardown as 'killed' (SIGTERM, exit 15) before isDestroyed() turns true.
    // That is our own quit, not a crash, so it must not leave a crash receipt.
    // Real crashes or OOMs during the quit save are still recorded below.
    if (details?.reason === 'killed' && isQuitting()) return;
    win.__rendererStopped = true;
    const rendererMemory = ring.length ? ring[ring.length - 1] : null;
    const rendererMemoryTrend = selectTrend(ring);
    ring = []; // never attribute these samples to a later crash
    epoch++;
    try { record({ ...details, rendererMemory, rendererMemoryTrend }); } catch { log('Could not persist renderer crash receipt'); }
    if (showing || isQuitting()) return;
    showing = true;
    try {
      const { response } = await showMessageBox(win, {
        type: 'error',
        title: 'Canvas stopped unexpectedly',
        message: 'The canvas renderer stopped unexpectedly.',
        detail: 'Reload to reopen the last saved version of this canvas. Unsaved changes in the stopped renderer cannot be recovered. Your saved files have not been deleted.',
        buttons: ['Reload saved canvas', 'Leave window open'], defaultId: 0, cancelId: 1,
        noLink: true,
      });
      if (response === 0 && !win.isDestroyed() && !isQuitting()) await reload();
    } catch { log('Could not recover stopped canvas renderer'); }
    finally { showing = false; }
  };
  const onLoaded = () => { win.__rendererStopped = false; };
  let unresponsiveSince = null;
  const onUnresponsive = () => {
    if (unresponsiveSince !== null) return;
    unresponsiveSince = now();
    const memory = ring.length ? ring[ring.length - 1] : null;
    const memoryText = memory
      ? ` · last memory sample ${megabytes(memory.workingSetBytes)} MB${memory.jsHeapUsedBytes == null ? '' : ` (JS heap ${megabytes(memory.jsHeapUsedBytes)} MB)`} ${Math.max(0, Math.round((unresponsiveSince - memory.sampledAt) / 1000))}s earlier`
      : ' · no memory sample yet';
    try { logHang(`[Hang] window stopped responding at ${new Date(unresponsiveSince).toISOString()}${memoryText}`); } catch { /* diagnostics only */ }
  };
  const onResponsive = () => {
    if (unresponsiveSince === null) return;
    const seconds = ((now() - unresponsiveSince) / 1000).toFixed(1);
    unresponsiveSince = null;
    try { logHang(`[Hang] window responding again after ${seconds}s`); } catch { /* diagnostics only */ }
  };
  contents.on('render-process-gone', onGone);
  contents.on('did-finish-load', onLoaded);
  contents.on?.('unresponsive', onUnresponsive);
  contents.on?.('responsive', onResponsive);
  return () => {
    stopSampling();
    win.removeListener?.('closed', onClosed);
    contents.removeListener('render-process-gone', onGone);
    contents.removeListener('did-finish-load', onLoaded);
    contents.removeListener?.('unresponsive', onUnresponsive);
    contents.removeListener?.('responsive', onResponsive);
  };
}
