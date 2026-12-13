import fs from 'node:fs';
import path from 'node:path';

const CRASH_DIR = 'crash-dumps';
let crashReporter = null;

/** Start local-only Electron crash capture before the first renderer is created. */
export function startLocalCrashReporter({ app, reporter, log = () => {} } = {}) {
  if (!app || !reporter || typeof reporter.start !== 'function') return false;
  try {
    const directory = path.join(app.getPath('userData'), CRASH_DIR);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    app.setPath('crashDumps', directory);
    reporter.start({ uploadToServer: false, productName: app.getName(), submitURL: '' });
    crashReporter = reporter;
    log(`[CrashReporter] local crash capture enabled; uploads disabled`);
    return true;
  } catch (error) {
    log(`[CrashReporter] local crash capture unavailable: ${error?.message || error}`);
    return false;
  }
}

/** Add the latest fixed-code main-process step to future native crash dumps. */
export function updateNativeCrashStep(label, at = Date.now()) {
  if (!crashReporter || typeof label !== 'string' || !Number.isFinite(at)) return;
  try { crashReporter.addExtraParameter('last_main_step', `${label}@${new Date(at).toISOString()}`); } catch { /* crash breadcrumbs are best effort */ }
}

/** Metadata-only inventory; never reads or exports crash dump contents. */
export function nativeCrashArtifactsMarkdown(userData) {
  const directory = path.join(userData, CRASH_DIR);
  let files = [];
  const walk = (current, depth = 0) => {
    if (depth > 3 || files.length >= 500) return;
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files.length >= 500 || entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile()) {
        try {
          const stat = fs.statSync(full);
          files.push({ size: stat.size, modifiedAt: stat.mtimeMs });
        } catch { /* a dump may still be being finalized */ }
      }
    }
  };
  walk(directory);
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  const newest = files.reduce((max, file) => Math.max(max, file.modifiedAt), 0);
  const latest = newest ? new Date(newest).toISOString() : null;
  const megabytes = (bytes / (1024 * 1024)).toFixed(1);
  return `## Native Crash Artifacts\n> Electron crash capture is local-only; uploads are disabled. This metadata inventory never reads dump contents or exports filenames.\n\n- ${files.length} file(s) · ${megabytes} MB${latest ? ` · newest modified ${latest}` : ''}${files.length >= 500 ? ' · inventory capped at 500 files' : ''}\n`;
}

