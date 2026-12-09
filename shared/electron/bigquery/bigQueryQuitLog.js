/**
 * A durable record of the quit's BigQuery save (releaseBigQueryFolders), for
 * the next bug report. The save runs while the app exits, so the in-memory
 * logger dies with it; this file is how a later process learns what the last
 * quits did: when each began, every store's outcome and time, every line the
 * release logged, and how each ended. A quit with no `end` line was cut off
 * before its save finished.
 *
 * One NDJSON file per app (in its userData). Bounded: each quit keeps at most
 * QUIT_LOG_MAX_LINES_PER_QUIT lines of at most QUIT_LOG_MAX_LINE_CHARS
 * characters, and opening a new quit keeps only the newest QUIT_LOG_MAX_QUITS
 * quits, so the file stays a few hundred kilobytes at most. Writes are
 * synchronous appends: the process may end at any moment during a quit, and
 * a line already written survives that. Nothing here ever throws.
 */
import fs from 'node:fs';
import path from 'node:path';

export const QUIT_LOG_FILE = 'bigquery-quit-log.ndjson';
export const QUIT_LOG_MAX_QUITS = 20;
export const QUIT_LOG_MAX_LINES_PER_QUIT = 200;
export const QUIT_LOG_MAX_LINE_CHARS = 500;
// A file past this is not trusted to be ours and is read from its tail only.
const QUIT_LOG_MAX_READ_BYTES = 4 * 1024 * 1024;

const num = value => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : null);
const text = (value, max = QUIT_LOG_MAX_LINE_CHARS) => (typeof value === 'string' && value ? value.slice(0, max) : null);

/** 'job-board.board-listings.<canvas>.<board>.jsonl' -> the first 8 hex of the Board hash; null when it names none. */
export function bigQueryScopeTag(scope) {
  const name = typeof scope === 'string' ? scope : '';
  const match = /([a-f0-9]{8,})\.jsonl$/iu.exec(name);
  if (match) return match[1].slice(0, 8).toLowerCase();
  const trimmed = name.replace(/\.jsonl$/u, '').split(/[./]/u).filter(Boolean).pop() || '';
  return trimmed ? trimmed.slice(0, 8) : null;
}

export function bigQueryQuitLogPath(userData) {
  return typeof userData === 'string' && userData ? path.join(userData, QUIT_LOG_FILE) : null;
}

/** Every well-formed entry in the file, oldest first. Torn or foreign lines are skipped. */
export function readBigQueryQuitLog(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return [];
    let body;
    if (stat.size > QUIT_LOG_MAX_READ_BYTES) {
      const fd = fs.openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(QUIT_LOG_MAX_READ_BYTES);
        fs.readSync(fd, buffer, 0, buffer.length, stat.size - buffer.length);
        body = buffer.toString('utf8');
        body = body.slice(body.indexOf('\n') + 1);
      } finally { fs.closeSync(fd); }
    } else {
      body = fs.readFileSync(file, 'utf8');
    }
    const entries = [];
    for (const line of body.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        if (entry && typeof entry.quit === 'string' && typeof entry.kind === 'string') entries.push(entry);
      } catch { /* a torn last line from a killed quit */ }
    }
    return entries;
  } catch {
    return [];
  }
}

/** The entries grouped by quit, oldest quit first. */
export function groupBigQueryQuits(entries) {
  const quits = new Map();
  for (const entry of entries) {
    if (!quits.has(entry.quit)) quits.set(entry.quit, []);
    quits.get(entry.quit).push(entry);
  }
  return [...quits.entries()].map(([quit, list]) => ({ quit, entries: list }));
}

/**
 * Start one quit's record. Drops all but the newest QUIT_LOG_MAX_QUITS - 1
 * earlier quits first. Returns { line, store, end }; each is a no-op once
 * the per-quit line budget is used (one `truncated` line says so).
 */
export function startBigQueryQuitLog({ file, app = null, budgetMs = null, now = Date.now } = {}) {
  const quit = `q${now()}`;
  let lines = 0;
  let truncated = false;
  const write = (entry) => {
    if (!file) return;
    try {
      if (lines >= QUIT_LOG_MAX_LINES_PER_QUIT) {
        if (!truncated) {
          truncated = true;
          fs.appendFileSync(file, `${JSON.stringify({ at: now(), quit, kind: 'truncated' })}\n`, { mode: 0o600 });
        }
        return;
      }
      lines += 1;
      fs.appendFileSync(file, `${JSON.stringify({ at: now(), quit, ...entry })}\n`, { mode: 0o600 });
    } catch { /* logging must never stop a quit */ }
  };
  if (file) {
    try {
      const kept = groupBigQueryQuits(readBigQueryQuitLog(file)).slice(-(QUIT_LOG_MAX_QUITS - 1));
      const body = kept.flatMap(group => group.entries).map(entry => JSON.stringify(entry)).join('\n');
      const tmp = `${file}.${process.pid}.tmp`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, body ? `${body}\n` : '', { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* an unreadable old file is replaced by the appends below */ }
  }
  write({ kind: 'start', app: text(app, 40), budgetMs: Number.isFinite(budgetMs) ? num(budgetMs) : null });
  return {
    /** A line the release logged. */
    line: message => write({ kind: 'log', message: text(String(message ?? '')) }),
    /** One store finished: its outcome and counts, or the error that stopped it. `scope` tells apart sets of one store (each Board). */
    store: ({ store, scope = null, result = null, ms = null, error = null } = {}) => write({
      kind: 'store',
      store: text(store, 120),
      ...(text(scope, 120) ? { scope: text(scope, 120) } : {}),
      outcome: text(result?.outcome, 40),
      pushed: num(result?.pushed),
      deleted: num(result?.deleted),
      kept: num(result?.kept),
      ms: num(ms),
      error: error ? text(String(error?.message || error)) : null,
    }),
    /** The save ended (`ok` false: it threw). */
    end: ({ ms = null, ok = true, error = null } = {}) => write({
      kind: 'end', ms: num(ms), ok: ok === true, error: error ? text(String(error?.message || error)) : null,
    }),
  };
}

const iso = at => (Number.isFinite(at) ? new Date(at).toISOString() : '?');

/** The bug report section: the newest quits first, each with its stores and logged lines. */
export function bigQueryQuitLogMarkdown(file, { quits: maxQuits = 5, linesPerQuit = 12 } = {}) {
  try {
    const groups = groupBigQueryQuits(readBigQueryQuitLog(file)).slice(-maxQuits).reverse();
    const lines = ['', '## BigQuery Saves at Quit', `> The save to BigQuery that runs while the app quits, from \`${QUIT_LOG_FILE}\` in this app's data folder (the logger above does not outlive a quit). Newest quit first; at most ${QUIT_LOG_MAX_QUITS} quits are kept. A quit with no end line stopped before its save finished. Per store: pushed = rows sent to BigQuery (deletion markers included); local files cleared = local copies removed after BigQuery confirmed it holds them (a store still in use reads them back at the next start); local files kept = local copies left in place, normally because the push or the match was not confirmed. Nothing in BigQuery is deleted.`];
    if (groups.length === 0) {
      lines.push('- No quit has been recorded yet (the record starts with this build).');
      return `${lines.join('\n')}\n`;
    }
    for (const { entries } of groups) {
      const start = entries.find(entry => entry.kind === 'start');
      const end = entries.find(entry => entry.kind === 'end');
      const stores = entries.filter(entry => entry.kind === 'store');
      const logged = entries.filter(entry => entry.kind === 'log');
      const began = start?.at ?? entries[0]?.at;
      const ending = end
        ? (end.ok ? `finished in ${end.ms ?? '?'} ms` : `failed after ${end.ms ?? '?'} ms: ${end.error || 'unknown error'}`)
        : '**did not finish** (the app ended before the save completed)';
      const counts = {};
      for (const entry of stores) counts[entry.error ? 'failed' : entry.outcome || 'unknown'] = (counts[entry.error ? 'failed' : entry.outcome || 'unknown'] || 0) + 1;
      const summary = Object.entries(counts).map(([name, count]) => `${count} ${name}`).join(', ') || 'no store finished';
      lines.push(`- ${iso(began)}${start?.app ? ` · ${start.app}` : ''} · ${ending} · stores: ${summary}${entries.some(entry => entry.kind === 'truncated') ? ' · ⚠️ record truncated at its line limit' : ''}`);
      for (const entry of stores) {
        // The release result's `deleted` counts local files cleared after a confirmed push, never
        // BigQuery rows; the bare word read as data loss on "unchanged" stores, so name it plainly.
        const detail = entry.error
          ? `failed: ${entry.error}`
          : `${entry.outcome || 'unknown'} · pushed ${entry.pushed ?? 0} row(s) · local files cleared ${entry.deleted ?? 0} · local files kept ${entry.kept ?? 0}`;
        const tag = entry.scope ? bigQueryScopeTag(entry.scope) : null;
        lines.push(`    - \`${entry.store || '?'}\`${tag ? ` · Board ${tag}` : ''} · ${detail} · ${entry.ms ?? '?'} ms`);
      }
      for (const entry of logged.slice(-linesPerQuit)) lines.push(`    - log ${iso(entry.at)}: ${entry.message}`);
      if (logged.length > linesPerQuit) lines.push(`    - (${logged.length - linesPerQuit} earlier log line(s) of this quit not shown)`);
    }
    return `${lines.join('\n')}\n`;
  } catch (error) {
    return `\n## BigQuery Saves at Quit\n- Could not render: ${error?.message || error}\n`;
  }
}
