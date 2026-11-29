import fs from 'node:fs';
import path from 'node:path';
import electronPkg from 'electron';

const LIMIT = 10;
const DEFAULT_SAMPLE_INTERVAL_MS = 30_000;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const BYTES_PER_MB = 1_048_576;

function byteCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function safeRendererMemory(value) {
  if (!value || typeof value !== 'object') return null;
  const workingSetBytes = byteCount(value.workingSetBytes);
  const peakWorkingSetBytes = byteCount(value.peakWorkingSetBytes);
  if (workingSetBytes === null || peakWorkingSetBytes === null) return null;
  if (!Number.isFinite(value.sampledAt) || value.sampledAt < 0 || value.sampledAt > MAX_TIMESTAMP) return null;
  return { sampledAt: value.sampledAt, workingSetBytes, peakWorkingSetBytes };
}

function megabytes(bytes) {
  return (bytes / BYTES_PER_MB).toFixed(1);
}

// Default sampler: Electron's per-process metrics (sizes are in kilobytes) for this window's
// renderer. Returns null whenever Electron or the renderer pid is unavailable.
function defaultSampleMemory(win) {
  const pid = win?.webContents?.getOSProcessId?.();
  const metrics = electronPkg?.app?.getAppMetrics?.();
  if (!pid || !Array.isArray(metrics)) return null;
  const entry = metrics.find(metric => metric?.pid === pid);
  const working = entry?.memory?.workingSetSize;
  const peak = entry?.memory?.peakWorkingSetSize;
  if (!Number.isFinite(working) || !Number.isFinite(peak)) return null;
  return { workingSetBytes: Math.round(working * 1024), peakWorkingSetBytes: Math.round(peak * 1024) };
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
  };
}

export function readRendererCrashes(userData) {
  try {
    const file = path.join(userData, FILE);
    if (fs.statSync(file).size > 16_384) return [];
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
  return ` · renderer memory ${megabytes(memory.workingSetBytes)} MB (peak ${megabytes(memory.peakWorkingSetBytes)} MB) ${seconds}s before the crash`;
}

export function buildRendererCrashMarkdown(userData) {
  const rows = readRendererCrashes(userData);
  return `## Renderer Crash Recovery\n> Bounded receipts survive app restarts. No canvas contents, filenames, URLs or crash-stack text are retained.\n\n${rows.length
    ? rows.map(row => `- ${new Date(row.at).toISOString()} · reason \`${row.reason}\` · exit ${row.exitCode ?? 'unknown'} · saved workspace ${row.savedWorkspaceBytes ?? 'unknown'} bytes${rendererMemoryPhrase(row)}`).join('\n')
    : '- No renderer crash receipt retained (older builds did not record these events).'}\n`;
}

export function hasStoppedRenderer(win) {
  return !!win && !win.isDestroyed() && (win.__rendererStopped === true || win.webContents?.isCrashed?.() === true);
}

export function attachRendererRecovery(win, {
  isQuitting, record, showMessageBox, reload, log = () => {},
  sampleMemory = () => defaultSampleMemory(win),
  sampleIntervalMs = DEFAULT_SAMPLE_INTERVAL_MS,
  now = Date.now,
}) {
  const contents = win.webContents;
  let showing = false;
  let detached = false;
  let sampling = false;
  let lastSample = null;
  let timer = null;
  const stopSampling = () => {
    detached = true;
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const takeSample = async () => {
    if (detached || sampling) return;
    sampling = true;
    try {
      const sampled = await sampleMemory();
      const memory = safeRendererMemory(sampled && { ...sampled, sampledAt: now() });
      if (memory && !detached) lastSample = memory;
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
    win.__rendererStopped = true;
    const rendererMemory = lastSample;
    lastSample = null; // never attribute this sample to a later crash
    try { record({ ...details, rendererMemory }); } catch { log('Could not persist renderer crash receipt'); }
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
  contents.on('render-process-gone', onGone);
  contents.on('did-finish-load', onLoaded);
  return () => {
    stopSampling();
    win.removeListener?.('closed', onClosed);
    contents.removeListener('render-process-gone', onGone);
    contents.removeListener('did-finish-load', onLoaded);
  };
}
