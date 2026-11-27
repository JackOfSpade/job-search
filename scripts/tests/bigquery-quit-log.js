// The quit's BigQuery save leaves a durable, bounded record for the next bug report.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  QUIT_LOG_MAX_LINE_CHARS,
  QUIT_LOG_MAX_LINES_PER_QUIT,
  QUIT_LOG_MAX_QUITS,
  bigQueryQuitLogMarkdown,
  bigQueryQuitLogPath,
  groupBigQueryQuits,
  readBigQueryQuitLog,
  startBigQueryQuitLog,
} from '../../shared/electron/bigquery/bigQueryQuitLog.js';

const tempFile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bq-quit-log-'));
  return { dir, file: bigQueryQuitLogPath(dir) };
};

export default [{
  name: 'quit log: one quit records its start, each store, the release log lines and its end, and the report shows them',
  async run() {
    const { dir, file } = tempFile();
    try {
      let clock = Date.UTC(2026, 10, 27, 17, 0, 0);
      const now = () => (clock += 5);
      const log = startBigQueryQuitLog({ file, app: 'job-search', budgetMs: 600000, now });
      log.line('[bigquery] folder:infinite-canvas-shared/job-streams: pushed 3 rows');
      log.store({ store: 'folder:infinite-canvas-shared/job-streams', result: { outcome: 'pushed', pushed: 3, deleted: 2, kept: 0 }, ms: 1200 });
      log.store({ store: 'records:ai-usage', error: new Error('load timed out'), ms: 30000 });
      log.end({ ms: 31500 });
      const entries = readBigQueryQuitLog(file);
      assert.deepEqual(entries.map(entry => entry.kind), ['start', 'log', 'store', 'store', 'end']);
      assert.equal(new Set(entries.map(entry => entry.quit)).size, 1);
      const report = bigQueryQuitLogMarkdown(file);
      assert.match(report, /## BigQuery Saves at Quit/);
      assert.match(report, /job-search · finished in 31500 ms · stores: 1 pushed, 1 failed/);
      assert.match(report, /`folder:infinite-canvas-shared\/job-streams` · pushed · pushed 3 · deleted 2 · kept 0 · 1200 ms/);
      assert.match(report, /`records:ai-usage` · failed: load timed out · 30000 ms/);
      assert.match(report, /log .*pushed 3 rows/);
      assert.equal((fs.statSync(file).mode & 0o777), 0o600, 'private to the user');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
}, {
  name: 'quit log: a quit cut off before its end says it did not finish, and a torn last line is skipped',
  async run() {
    const { dir, file } = tempFile();
    try {
      let clock = 1_000;
      const log = startBigQueryQuitLog({ file, app: 'job-board', now: () => (clock += 1) });
      log.store({ store: 'folder:a', result: { outcome: 'unchanged' }, ms: 4 });
      fs.appendFileSync(file, '{"at":1,"quit":"q1000","kind":"sto');
      assert.equal(readBigQueryQuitLog(file).length, 2);
      assert.match(bigQueryQuitLogMarkdown(file), /\*\*did not finish\*\* \(the app ended before the save completed\)/);
      // The next quit starts cleanly after the torn line.
      const next = startBigQueryQuitLog({ file, app: 'job-board', now: () => (clock += 1) });
      next.end({ ms: 9 });
      assert.equal(groupBigQueryQuits(readBigQueryQuitLog(file)).length, 2);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
}, {
  name: 'quit log: it never grows without bound (newest quits kept, lines per quit and line length capped)',
  async run() {
    const { dir, file } = tempFile();
    try {
      let clock = 10_000;
      const now = () => (clock += 1);
      for (let quit = 0; quit < QUIT_LOG_MAX_QUITS + 7; quit += 1) {
        const log = startBigQueryQuitLog({ file, app: 'job-search', now });
        for (let line = 0; line < QUIT_LOG_MAX_LINES_PER_QUIT + 50; line += 1) log.line(`line ${quit}/${line} ${'x'.repeat(QUIT_LOG_MAX_LINE_CHARS * 2)}`);
        log.end({ ms: 1 });
      }
      const groups = groupBigQueryQuits(readBigQueryQuitLog(file));
      assert.equal(groups.length, QUIT_LOG_MAX_QUITS, 'only the newest quits are kept');
      assert.match(groups[0].entries.find(entry => entry.kind === 'log').message, /^line 7\//, 'the oldest seven were dropped');
      for (const { entries } of groups) {
        assert.equal(entries.filter(entry => entry.kind !== 'truncated').length, QUIT_LOG_MAX_LINES_PER_QUIT, 'lines per quit capped');
        assert.equal(entries.filter(entry => entry.kind === 'truncated').length, 1, 'one truncation marker');
        for (const entry of entries) if (entry.message) assert.ok(entry.message.length <= QUIT_LOG_MAX_LINE_CHARS);
      }
      // The cap bounds the file: QUIT_LOG_MAX_QUITS × QUIT_LOG_MAX_LINES_PER_QUIT short lines.
      assert.ok(fs.statSync(file).size < QUIT_LOG_MAX_QUITS * (QUIT_LOG_MAX_LINES_PER_QUIT + 1) * (QUIT_LOG_MAX_LINE_CHARS + 120));
      assert.match(bigQueryQuitLogMarkdown(file), /record truncated at its line limit/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
}, {
  name: 'quit log: no file yet, an unwritable path and a missing data folder never throw',
  async run() {
    const { dir, file } = tempFile();
    try {
      assert.match(bigQueryQuitLogMarkdown(file), /No quit has been recorded yet/);
      assert.equal(bigQueryQuitLogPath(''), null);
      const silent = startBigQueryQuitLog({ file: null });
      silent.line('x'); silent.store({ store: 's' }); silent.end({});
      const blocked = startBigQueryQuitLog({ file: path.join(dir, 'missing', 'deeper', 'nope', '\u0000bad') });
      blocked.line('x'); blocked.end({});
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
}, {
  name: 'quit log: main.js records the release in it, the release reports every store, and the report includes the section',
  async run() {
    const main = fs.readFileSync(path.resolve('shared/electron/main.js'), 'utf8');
    assert.match(main, /const quitLog = startBigQueryQuitLog\(\{ file: bigQueryQuitLogPath\(app\.getPath\('userData'\)\), app: appRole\(\), budgetMs \}\);/);
    assert.match(main, /log: \(line\) => \{ logger\.warn\(line\); quitLog\.line\(line\); \},\s*onStoreDone: quitLog\.store,/);
    assert.match(main, /quitLog\.end\(\{ ms: Date\.now\(\) - startedAt \}\);/);
    assert.match(main, /quitLog\.end\(\{ ms: Date\.now\(\) - startedAt, ok: false, error \}\);/);
    const store = fs.readFileSync(path.resolve('shared/electron/bigquery/bigQueryFolderStore.js'), 'utf8');
    assert.match(store, /onStoreDone\?\.\(\{ store: spec\.store, result, ms: Date\.now\(\) - startedAt, error: failure \}\)/);
    const report = fs.readFileSync(path.resolve('shared/electron/ipc/bugReport.js'), 'utf8');
    assert.ok(report.includes("${bigQueryTimingsMarkdown()}${bigQueryQuitLogMarkdown(bigQueryQuitLogPath(app.getPath('userData')))}"));
  },
}];
