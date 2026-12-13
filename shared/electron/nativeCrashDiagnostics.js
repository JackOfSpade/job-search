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

const MAX_DUMP_BYTES = 32 * 1024 * 1024;
const CRASH_REASON_DUMPS = 3;
const CRASHPAD_INFO_STREAM = 0x43500001;
// The only dump values the report may show: V8's out-of-memory numbers and this
// app's fixed-code step. Nothing else in a dump is read out.
const REPORTABLE_ANNOTATIONS = {
  'electron.v8-oom.location': /^[A-Za-z0-9_ .:-]{1,80}$/,
  'electron.v8-oom.is_heap_oom': /^[01]$/,
  'electron.v8-oom.heap.used': /^\d{1,15}$/,
  'electron.v8-oom.heap.limit': /^\d{1,15}$/,
  'electron.v8-oom.lo_space.used': /^\d{1,15}$/,
  last_main_step: /^[a-z0-9:_-]{1,60}@[0-9TZ:.-]{20,30}$/i,
  ptype: /^[a-z-]{1,30}$/,
};

/** The allowlisted annotations of one Crashpad minidump; `{}` when it cannot be parsed. */
export function readCrashAnnotations(dump) {
  const found = {};
  try {
    const u32 = offset => dump.readUInt32LE(offset);
    const text = offset => dump.toString('utf8', offset + 4, offset + 4 + Math.min(u32(offset), 200));
    if (dump.toString('latin1', 0, 4) !== 'MDMP') return found;
    const streams = Math.min(u32(8), 200);
    for (let i = 0; i < streams; i++) {
      const entry = u32(12) + 12 * i;
      if (u32(entry) !== CRASHPAD_INFO_STREAM) continue;
      // MinidumpCrashpadInfo: version, two UUIDs, simple annotations, module list.
      const modules = u32(u32(entry + 8) + 48);
      for (let m = 0; m < Math.min(u32(modules), 2000); m++) {
        const info = u32(modules + 4 + 12 * m + 8);
        if (u32(modules + 4 + 12 * m + 4) < 28) continue;
        // MinidumpModuleCrashpadInfo: version, list, simple, then annotation objects.
        const objects = u32(info + 24);
        if (!u32(info + 20)) continue;
        for (let a = 0; a < Math.min(u32(objects), 500); a++) {
          const annotation = objects + 4 + 12 * a;
          const name = text(u32(annotation));
          if (!Object.hasOwn(REPORTABLE_ANNOTATIONS, name)) continue;
          const value = text(u32(annotation + 8));
          if (REPORTABLE_ANNOTATIONS[name].test(value)) found[name] = value;
        }
      }
    }
  } catch { /* a truncated or unfamiliar dump reports nothing */ }
  return found;
}

function crashReasonLine({ path: file, modifiedAt }) {
  let found = {};
  try { found = readCrashAnnotations(fs.readFileSync(file)); } catch { /* unreadable: said below */ }
  const at = new Date(modifiedAt).toISOString();
  const megabytes = key => `${Math.round(Number(found[key]) / (1024 * 1024))} MB`;
  const parts = [];
  if (found.ptype) parts.push(`process ${found.ptype}`);
  if (found['electron.v8-oom.location']) {
    parts.push(`${found['electron.v8-oom.is_heap_oom'] === '1' ? 'out of JS heap memory' : 'V8 out of memory'} (${found['electron.v8-oom.location']})`);
    if (found['electron.v8-oom.heap.used'] && found['electron.v8-oom.heap.limit']) {
      parts.push(`heap ${megabytes('electron.v8-oom.heap.used')} of ${megabytes('electron.v8-oom.heap.limit')}`);
    }
    if (found['electron.v8-oom.lo_space.used']) parts.push(`large objects ${megabytes('electron.v8-oom.lo_space.used')}`);
  } else {
    parts.push('no out-of-memory record in the dump');
  }
  if (found.last_main_step) parts.push(`last step set \`${found.last_main_step}\``);
  return `- ${at} · ${parts.join(' · ')}`;
}

/** Inventory plus each recent dump's allowlisted crash reason; no filenames or other dump contents. */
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
          files.push({ path: full, size: stat.size, modifiedAt: stat.mtimeMs });
        } catch { /* a dump may still be being finalized */ }
      }
    }
  };
  walk(directory);
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  const newest = files.reduce((max, file) => Math.max(max, file.modifiedAt), 0);
  const latest = newest ? new Date(newest).toISOString() : null;
  const megabytes = (bytes / (1024 * 1024)).toFixed(1);
  const reasons = files
    .filter(file => file.path.endsWith('.dmp') && file.size <= MAX_DUMP_BYTES)
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
    .slice(0, CRASH_REASON_DUMPS)
    .map(crashReasonLine);
  return `## Native Crash Artifacts\n> Electron crash capture is local-only; uploads are disabled. From a dump only the V8 out-of-memory numbers and fixed step codes are read; no filenames or other contents.\n\n- ${files.length} file(s) · ${megabytes} MB${latest ? ` · newest modified ${latest}` : ''}${files.length >= 500 ? ' · inventory capped at 500 files' : ''}\n${reasons.map(line => `${line}\n`).join('')}`;
}

