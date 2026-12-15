// Saves to BigQuery during the session, for the bug report
// (shared/electron/bigquery/bigQueryOutboxReport.js): each flush's outcome and
// the outbox's saved state, so every report can check that saves keep up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BIGQUERY_FLUSHES_MAX, bigQueryOutboxMarkdown, readBigQueryOutboxEvidence, recordBigQueryFlush, resetBigQueryFlushes,
} from '../../shared/electron/bigquery/bigQueryOutboxReport.js';
import { configureBigQueryOutbox, enqueueBigQueryRows, buildBigQueryRow, flushBigQueryBuffer } from '../../shared/electron/bigquery/bigQueryOutbox.js';

const NOW = Date.UTC(2026, 11, 10, 12);

export default [{
  name: 'bigquery outbox report: a stalled save is flagged with its error, backoff and the rows still waiting',
  async run() {
    resetBigQueryFlushes();
    recordBigQueryFlush({ at: NOW - 60000, ms: 1200, result: { loadedBatches: 2, loadedRows: 300, remainingBatches: 0 }, force: true });
    recordBigQueryFlush({ at: NOW - 30000, ms: 800, result: { remainingBatches: 3, error: 'socket hang up' } });
    const text = bigQueryOutboxMarkdown({
      configured: true,
      state: {
        lastSuccessAt: NOW - 3600000, failures: 1, nextAttemptAt: NOW + 60000, loadedRows: 5000,
        loadedRowsByTable: { job_streams: 4000, files: 1000 },
        lastError: { at: NOW - 30000, message: 'socket hang up', code: 'ECONNRESET' },
        failedBatches: [{ at: NOW - 90000, table: 'files', rows: 3, error: 'no such field' }],
      },
      waiting: { open: 10, sealed: 20, failed: 3, buffered: 5 },
    }, { now: NOW, uptimeMs: 3600000 });
    assert.match(text, /## BigQuery Saves During the Session/);
    assert.match(text, /failed loads in a row 1 · backing off until 2026-12-10T12:01:00\.000Z/);
    assert.match(text, /⚠️ Last error: .* code ECONNRESET: socket hang up/);
    assert.match(text, /`files` · 3 row\(s\) · \*\*rejected\*\*: no such field/);
    assert.match(text, /⚠️ Waiting to load now: 35 row\(s\) .* nothing has loaded for over 30 minutes/);
    assert.match(text, /\(start\) · 1200 ms · loaded 300 row\(s\) in 2 batch\(es\)/);
    assert.match(text, /⚠️ will retry: socket hang up/);
    assert.ok(text.indexOf('will retry') < text.indexOf('(start)'), 'newest flush first');
    const young = bigQueryOutboxMarkdown({ configured: true, state: { lastSuccessAt: NOW - 3600000, failures: 0, loadedRows: 1 }, waiting: { open: 10, sealed: 0, failed: 0, buffered: 0 } }, { now: NOW, uptimeMs: 600000 });
    assert.doesNotMatch(young, /nothing has loaded for over 30 minutes/, 'a run younger than the window cannot be stalled for 30 minutes');
  },
}, {
  name: 'bigquery outbox report: no outbox says nothing is saved; flushes are bounded and recording never throws',
  async run() {
    resetBigQueryFlushes();
    assert.match(bigQueryOutboxMarkdown({ configured: false }), /not configured in this process: nothing is being saved/);
    assert.match(bigQueryOutboxMarkdown({ configured: true }, { list: [] }), /Flushes in this process: none yet/);
    for (let i = 0; i < BIGQUERY_FLUSHES_MAX + 5; i += 1) recordBigQueryFlush({ at: NOW + i, result: { skipped: 'backoff' } });
    assert.match(bigQueryOutboxMarkdown({ configured: true }), new RegExp(`of ${BIGQUERY_FLUSHES_MAX} kept`));
    assert.doesNotThrow(() => recordBigQueryFlush({ result: { get loadedRows() { throw new Error('x'); } } }));
    resetBigQueryFlushes();
  },
}, {
  name: 'bigquery outbox report: the evidence reads the real outbox, counting rows still waiting',
  async run() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-report-'));
    try {
      configureBigQueryOutbox({ root, app: 'job-search' });
      enqueueBigQueryRows('files', [buildBigQueryRow('files', { identity: { id: 1 }, recordedAt: NOW, columns: {} })]);
      await flushBigQueryBuffer();
      const evidence = await readBigQueryOutboxEvidence();
      assert.equal(evidence.configured, true);
      assert.equal(evidence.waiting.open + evidence.waiting.sealed + evidence.waiting.buffered, 1);
      assert.match(bigQueryOutboxMarkdown(evidence, { now: NOW }), /Waiting to load now: 1 row\(s\)/);
    } finally {
      configureBigQueryOutbox({ root: null });
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
}];
