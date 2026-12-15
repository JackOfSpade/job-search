/**
 * How long this process waited on BigQuery, for the bug report: the app-start
 * opens (folders and record sets, before the first window), table setup
 * (`ensureTables`), the run's archive snapshot and coverage reads and every
 * query the client ran (with the store it read and when it started, so the
 * report can tie a slow query to the run-start step it held up). In memory only and bounded; nothing here is data, and
 * nothing is written to disk or BigQuery. Recording never throws.
 *
 * Free-tier report section 7 step 7 (docs/bigquery-free-tier-report.md): the
 * Read API, optional job creation and the Write API are adopted only if these
 * timings show they are needed.
 */

export const BIGQUERY_TIMING_KINDS = Object.freeze(['app-start', 'record-set-open', 'record-set-checkpoint', 'ensure-tables', 'archive-snapshot', 'coverage-read', 'query']);
export const BIGQUERY_TIMINGS_MAX = 120;
// Queries are kept apart, so a long session's queries never push out the start.
export const BIGQUERY_QUERY_TIMINGS_MAX = 200;
// An open's wait for its folder's lock is named in the report from this long on.
export const LOCK_WAIT_SHOWN_MS = 500;

const events = [];
const queries = [];

const num = value => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : null);
const text = (value, max = 120) => (typeof value === 'string' && value ? value.slice(0, max) : null);

/** The tag of a query: its leading `-- name` comment, else the first table it names. */
export function bigQueryQueryTag(sql) {
  const source = String(sql || '').trim();
  const comment = /^--\s*([^\n]+)/.exec(source);
  if (comment) return comment[1].trim().slice(0, 80);
  const table = /`[^`]*\.([A-Za-z0-9_]+)`/.exec(source);
  return table ? table[1] : 'query';
}

/** Record one timing. `kind` is one of BIGQUERY_TIMING_KINDS. */
export function recordBigQueryTiming(entry = {}, { now = Date.now } = {}) {
  try {
    const kind = BIGQUERY_TIMING_KINDS.includes(entry.kind) ? entry.kind : null;
    if (!kind) return;
    const item = {
      kind,
      at: num(entry.at) ?? now(),
      ...(num(entry.startedAt) !== null ? { startedAt: num(entry.startedAt) } : {}),
      ms: num(entry.ms),
      ok: entry.ok !== false,
      ...(entry.skipped === true ? { skipped: true } : {}),
      ...(text(entry.tag) ? { tag: text(entry.tag) } : {}),
      ...(text(entry.store, 200) ? { store: text(entry.store, 200) } : {}),
      ...(text(entry.label, 160) ? { label: text(entry.label, 160) } : {}),
      ...(text(entry.source, 40) ? { source: text(entry.source, 40) } : {}),
      ...(text(entry.reason, 40) ? { reason: text(entry.reason, 40) } : {}),
      ...(num(entry.bytes) !== null ? { bytes: num(entry.bytes) } : {}),
      ...(num(entry.rows) !== null ? { rows: num(entry.rows) } : {}),
      ...(num(entry.count) !== null ? { count: num(entry.count) } : {}),
      ...(Array.isArray(entry.parts) ? { parts: entry.parts.slice(0, 20).map(part => ({ store: text(part?.store, 200), ms: num(part?.ms), source: text(part?.source, 40), ...(num(part?.lockWaitMs) !== null ? { lockWaitMs: num(part?.lockWaitMs) } : {}), ok: part?.ok !== false })) } : {}),
    };
    const list = kind === 'query' ? queries : events;
    list.push(item);
    const max = kind === 'query' ? BIGQUERY_QUERY_TIMINGS_MAX : BIGQUERY_TIMINGS_MAX;
    if (list.length > max) list.splice(0, list.length - max);
  } catch { /* timing never fails the work it times */ }
}

/** Time `work()` and record it under `entry` (plus ms and ok); returns or throws what work does. */
export async function timeBigQuery(entry, work, { clock = () => performance.now() } = {}) {
  const started = clock();
  try {
    const result = await work();
    recordBigQueryTiming({ ...entry, ms: clock() - started });
    return result;
  } catch (error) {
    recordBigQueryTiming({ ...entry, ms: clock() - started, ok: false });
    throw error;
  }
}

export function bigQueryTimings() {
  return { events: events.map(item => ({ ...item })), queries: queries.map(item => ({ ...item })) };
}

/** Tests only. */
export function resetBigQueryTimings() {
  events.length = 0;
  queries.length = 0;
}

const ms = value => (value === null || value === undefined ? '—' : `${value} ms`);
const mb = value => (value === null || value === undefined ? '' : ` · ${(value / 1e6).toFixed(2)} MB processed`);
const clock = at => { try { return new Date(at).toISOString().slice(11, 19); } catch { return '—'; } };

// A true median: with an even count it averages the two middle runs. Picking the upper middle
// run instead made a 2-run tag show its slowest run as both "median" and "max", hiding the fast one.
function median(sorted) {
  const n = sorted.length;
  if (!n) return null;
  return n % 2 ? sorted[(n - 1) / 2] : Math.round((sorted[n / 2 - 1] + sorted[n / 2]) / 2);
}

/** The bug-report section. Empty when this process never waited on BigQuery. */
export function bigQueryTimingsMarkdown(snapshot = bigQueryTimings()) {
  try {
    const { events: list = [], queries: runs = [] } = snapshot || {};
    if (!list.length && !runs.length) return '';
    // The archive snapshot is started without a wait (searchHandlers starts it with `void`); only coverage reads hold
    // a run's start. Saying both were run-start waits sent a reader looking for a stall in the wrong place.
    const lines = ['', '## BigQuery Timings', '> How long this process waited on BigQuery (UTC times; a time is when the step ended unless it says started). App start: the first window waits for every folder and record set open; "shared" means another running app already holds that store, so this open read nothing from BigQuery, and "waiting for its lock" is time this open spent before it started, while another app or step held the store\'s lock (time that other work took, not this open\'s own reads). Coverage reads (fail-open, 10 s limit) are awaited before a run\'s sources start; the archive snapshot (fail-open, 60 s limit) runs in the background and does not hold the run\'s start.'];
    for (const item of list) {
      const flag = item.ok ? '' : ' · **failed**';
      if (item.kind === 'app-start') {
        lines.push(`- ${clock(item.at)} app start opens: ${ms(item.ms)}${flag}`);
        for (const part of item.parts || []) {
          const notes = [part.source, part.lockWaitMs >= LOCK_WAIT_SHOWN_MS ? `${ms(part.lockWaitMs)} of it waiting for its lock` : null].filter(Boolean);
          lines.push(`    - ${part.store || '?'}: ${ms(part.ms)}${notes.length ? ` (${notes.join('; ')})` : ''}${part.ok ? '' : ' · failed'}`);
        }
      } else if (item.kind === 'ensure-tables') {
        lines.push(`- ${clock(item.at)} table setup (ensureTables): ${ms(item.ms)}${item.skipped ? ' (skipped: schema version stored)' : ''}${flag}`);
      } else if (item.kind === 'record-set-open') {
        lines.push(`- ${clock(item.at)} record set ${item.store || '?'} open: ${ms(item.ms)}${item.source ? ` (${item.source})` : ''}${flag}`);
      } else if (item.kind === 'record-set-checkpoint') {
        lines.push(`- ${clock(item.at)} record set ${item.store || '?'} pushed during the session: ${ms(item.ms)}${flag}`);
      } else {
        const detail = [item.rows !== undefined ? `rows ${item.rows}` : null, item.count !== undefined ? `platforms ${item.count}` : null, item.reason ? `reason ${item.reason}` : null].filter(Boolean).join(' · ');
        lines.push(`- ${clock(item.at)} ${item.kind}: ${ms(item.ms)}${detail ? ` · ${detail}` : ''}${flag}`);
      }
    }
    if (runs.length) {
      const byTag = new Map();
      for (const run of runs) {
        const entry = byTag.get(run.tag || 'query') || { n: 0, failed: 0, times: [], bytes: 0, slowest: null };
        entry.n += 1;
        if (!run.ok) entry.failed += 1;
        if (run.ms !== null) entry.times.push(run.ms);
        if (run.ms !== null && (!entry.slowest || run.ms > entry.slowest.ms)) entry.slowest = run;
        entry.bytes += run.bytes || 0;
        byTag.set(run.tag || 'query', entry);
      }
      // Below the cap nothing was dropped, so "last N" would wrongly suggest earlier queries are missing.
      const scope = runs.length < BIGQUERY_QUERY_TIMINGS_MAX ? `all ${runs.length} queries this process ran` : `last ${runs.length}`;
      lines.push(`- Queries (${scope}; each is a job create, a status read and a results read):`);
      for (const [tag, entry] of [...byTag].sort((a, b) => b[1].n - a[1].n)) {
        const sorted = [...entry.times].sort((a, b) => a - b);
        const slow = entry.slowest;
        const slowest = slow && slow.startedAt !== undefined ? ` · slowest started ${clock(slow.startedAt)}${slow.store ? ` on ${slow.store}` : ''}${slow.label ? ` (${slow.label})` : ''}${slow.ok ? '' : ' (failed)'}` : '';
        lines.push(`    - ${tag}: ${entry.n}× · min ${ms(sorted[0] ?? null)} · median ${ms(median(sorted))} · max ${ms(sorted[sorted.length - 1] ?? null)}${mb(entry.bytes)}${entry.failed ? ` · ${entry.failed} failed` : ''}${slowest}`);
      }
    }
    return `${lines.join('\n')}\n`;
  } catch (error) {
    return `\n## BigQuery Timings\n- Could not render: ${error?.message || error}\n`;
  }
}
