/**
 * Saves to BigQuery during the session, for the bug report: every rows the app
 * queues (listing streams, folder files, records) go through the outbox and are
 * loaded by the mirror's periodic flush (bigQueryMirror.js). This keeps each
 * flush's outcome in memory (bounded) and renders it with the outbox's own
 * saved state (state.json: last load, last error, backoff, failed batches) and
 * what is still waiting locally. Counts, times, table names and error text from
 * BigQuery only; never row contents. Recording never throws.
 *
 * The save that runs at quit is in bigQueryQuitLog.js ("BigQuery Saves at Quit").
 */
import { countBigQueryOutboxRows, isBigQueryOutboxConfigured, listBigQueryOutboxFailedFiles, readBigQueryOutboxState } from './bigQueryOutbox.js';

export const BIGQUERY_FLUSHES_MAX = 40;
const FLUSHES_SHOWN = 12;
const FAILED_BATCHES_SHOWN = 8;

const flushes = [];

const num = value => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

/** Record one flush: `result` as flushBigQueryOutbox returns it, or the error it threw. */
export function recordBigQueryFlush({ at = Date.now(), ms = null, result = null, error = null, force = false } = {}) {
  try {
    const item = {
      at: num(at),
      ms: ms === null ? null : num(ms),
      force: force === true,
      ...(result?.skipped ? { skipped: String(result.skipped).slice(0, 40) } : {}),
      loadedBatches: num(result?.loadedBatches),
      loadedRows: num(result?.loadedRows),
      failedBatches: num(result?.failedBatches),
      skippedBadRows: num(result?.skippedBadRows),
      droppedLines: num(result?.droppedLines),
      remainingBatches: num(result?.remainingBatches),
      ...((result?.error || error) ? { error: String(result?.error || error?.message || error).slice(0, 300) } : {}),
    };
    flushes.push(item);
    if (flushes.length > BIGQUERY_FLUSHES_MAX) flushes.splice(0, flushes.length - BIGQUERY_FLUSHES_MAX);
  } catch { /* never fails the flush */ }
}

/** The outbox's saved state and what waits locally, read now (async), for bigQueryOutboxMarkdown. */
export async function readBigQueryOutboxEvidence() {
  if (!isBigQueryOutboxConfigured()) return { configured: false };
  const [state, waiting, failedFiles] = await Promise.all([
    readBigQueryOutboxState().catch(() => null),
    countBigQueryOutboxRows().catch(() => null),
    listBigQueryOutboxFailedFiles().catch(() => null),
  ]);
  return { configured: true, state: state || {}, waiting, failedFiles: Array.isArray(failedFiles) ? failedFiles : null, readAt: Date.now() };
}

/** Tests only. */
export function resetBigQueryFlushes() { flushes.length = 0; }

const iso = at => { try { return new Date(at).toISOString(); } catch { return '—'; } };
const ago = (at, now) => (Number(at) > 0 ? `${Math.max(0, Math.round((now - Number(at)) / 1000))}s ago` : 'never');

/** Whether a partly loaded batch's kept copy is in failed/ now; nothing is claimed when the listing is unknown. */
function keptNote(entry, failedFiles) {
  const mode = entry.partialBatchRetained;
  if (!mode || !Array.isArray(failedFiles)) return '';
  const rows = mode === 'rows';
  const file = rows ? `${entry.name}.rejected` : entry.name;
  if (entry.name && failedFiles.includes(file)) {
    return rows ? ' · rejected row(s) retained in failed/ (batch too large to keep)' : ' · source batch retained in failed/ for diagnosis';
  }
  return ' · no kept copy is in failed/ now';
}

/**
 * The bug-report section. `evidence` from readBigQueryOutboxEvidence; without
 * it only this process's flushes are shown.
 */
export function bigQueryOutboxMarkdown(evidence = null, { now = Date.now(), list = flushes, uptimeMs = process.uptime() * 1000 } = {}) {
  try {
    const lines = ['', '## BigQuery Saves During the Session', '> Rows the app queues for BigQuery wait in the local outbox and are loaded by a flush every 10 minutes (and 5 s after start). "Waiting" rows are not in BigQuery yet; a quit writes buffered rows to the outbox and the next start loads them. A failed batch was rejected by BigQuery and moved aside (not retried). Counts and BigQuery error text only.'];
    // Without gathered evidence, whether the outbox runs is still known here (same line as with it).
    if ((evidence && evidence.configured === false) || (!evidence && !isBigQueryOutboxConfigured())) {
      lines.push('- ⚠️ The outbox is not configured in this process: nothing is being saved to BigQuery.');
      return `${lines.join('\n')}\n`;
    }
    const state = evidence?.state || null;
    const waiting = evidence?.waiting || null;
    if (state) {
      const failures = num(state.failures);
      const backoff = Number(state.nextAttemptAt) > now ? `backing off until ${iso(state.nextAttemptAt)}` : 'not backing off';
      lines.push(`- Last successful load: ${Number(state.lastSuccessAt) > 0 ? `${iso(state.lastSuccessAt)} (${ago(state.lastSuccessAt, now)})` : 'never recorded'} · rows loaded in all (outbox lifetime) ${num(state.loadedRows)} · failed loads in a row ${failures} · ${backoff}`);
      if (state.lastError) {
        const flag = failures > 0 || state.lastError.permanent ? '⚠️ ' : '';
        lines.push(`- ${flag}Last error: ${iso(state.lastError.at)} (${ago(state.lastError.at, now)})${state.lastError.permanent ? ' · rejected rows' : ''}${state.lastError.code != null ? ` · code ${state.lastError.code}` : ''}: ${String(state.lastError.message || '').slice(0, 300)}`);
      }
      const byTable = Object.entries(state.loadedRowsByTable || {}).sort((a, b) => num(b[1]) - num(a[1]));
      if (byTable.length) lines.push(`- Rows loaded by table: ${byTable.map(([table, rows]) => `\`${table}\` ${num(rows)}`).join(' · ')}`);
      if (num(state.droppedBrokenLines)) lines.push(`- Broken lines dropped before loading (a crash mid-write): ${num(state.droppedBrokenLines)}`);
      if (num(state.invalidJsonRows)) lines.push(`- ⚠️ Rows dropped because they could not be serialized to valid JSON: ${num(state.invalidJsonRows)}`);
      const failed = Array.isArray(state.failedBatches) ? state.failedBatches : [];
      const rejected = failed.filter(entry => !entry?.loadedSkippingBadRows);
      const partial = failed.filter(entry => entry?.loadedSkippingBadRows);
      if (failed.length) {
        lines.push(`- Batches not fully loaded (outbox lifetime, newest ${Math.min(failed.length, FAILED_BATCHES_SHOWN)} shown): ${rejected.length} rejected · ${partial.length} loaded without their unreadable rows`);
        for (const entry of failed.slice(-FAILED_BATCHES_SHOWN).reverse()) {
          lines.push(`    - ${iso(entry.at)} · \`${entry.table || '?'}\` · ${num(entry.rows)} row(s) · ${entry.loadedSkippingBadRows ? `loaded, skipped ${entry.badRecords == null ? 'an unknown number of' : num(entry.badRecords)} row(s)${keptNote(entry, evidence?.failedFiles)}` : '**rejected**'}: ${String(entry.rowError || entry.error || '').slice(0, 200)}`);
        }
      }
    }
    if (waiting) {
      const total = num(waiting.open) + num(waiting.sealed) + num(waiting.buffered);
      // The last load may belong to the previous run; a process younger than the window has
      // not yet had its 10-minute flush chance to fail, so the age alone proves nothing.
      const stale = total > 0 && state && Number(state.lastSuccessAt) > 0 && now - Number(state.lastSuccessAt) > 30 * 60 * 1000 && uptimeMs > 30 * 60 * 1000;
      lines.push(`- ${stale ? '⚠️ ' : ''}Waiting to load now: ${total} row(s) (in memory ${num(waiting.buffered)} · open files ${num(waiting.open)} · sealed batches ${num(waiting.sealed)}) · set aside as failed ${num(waiting.failed)}${stale ? ' · nothing has loaded for over 30 minutes' : ''}`);
    }
    if (list.length) {
      lines.push(`- Flushes in this process (newest ${Math.min(list.length, FLUSHES_SHOWN)} of ${list.length} kept):`);
      for (const item of list.slice(-FLUSHES_SHOWN).reverse()) {
        const what = item.skipped
          ? `skipped (${item.skipped})`
          : `loaded ${item.loadedRows} row(s) in ${item.loadedBatches} batch(es)${item.failedBatches ? ` · **${item.failedBatches} rejected**` : ''}${item.skippedBadRows ? ` · ${item.skippedBadRows} unreadable row(s) skipped` : ''}${item.droppedLines ? ` · ${item.droppedLines} broken line(s) dropped` : ''} · ${item.remainingBatches} batch(es) left`;
        lines.push(`    - ${iso(item.at)}${item.force ? ' (start)' : ''} · ${item.ms === null ? '—' : `${item.ms} ms`} · ${what}${item.error ? ` · ⚠️ will retry: ${item.error}` : ''}`);
      }
    } else {
      lines.push('- Flushes in this process: none yet.');
    }
    return `${lines.join('\n')}\n`;
  } catch (error) {
    return `\n## BigQuery Saves During the Session\n- Could not render: ${error?.message || error}\n`;
  }
}
