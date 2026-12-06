// Daily anomaly and weekly cost checks over BigQuery
// (docs/bigquery-free-tier-report.md 4.6, 4.13;
// shared/electron/bigquery/runTelemetryChecks.js), with stub clients.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANOMALY_MODEL, BIGQUERY_COST_SQL, COST_INTERVAL_MS, FREE_QUERY_BYTES, RUN_TELEMETRY_ANOMALY_SQL,
  anomalyWindows, anomalyWorthReporting, bigQueryChecksMarkdown, billingMonth, checkAlerts, costAlert,
  CHECK_RETRY_MS, checkAlertId, checkedDaysText, checksDue, createBigQueryChecksStore, currentCheckAlerts, dismissCheckAlert, readAnomalyRows, readCostRow, runDueBigQueryChecks,
} from '../../shared/electron/bigquery/runTelemetryChecks.js';
import { BIGQUERY_CHECKS_CHANGED_CHANNEL } from '../../shared/electron/ipc/bigQueryChecks.js';
import { bigQueryCheckToast, createBigQueryCheckToasts } from '../../shared/src/hooks/useBigQueryCheckAlerts.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(REPO, rel), 'utf8');
const TZ = 'America/New_York';
// 2026-11-27 15:00 UTC = 10:00 in New York.
const NOW = Date.parse('2026-11-27T15:00:00Z');
const HOUR = 3600000;

const withScratch = async (work) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-checks-'));
  try { return await work(path.join(directory, 'bigquery-checks.json')); } finally { fs.rmSync(directory, { recursive: true, force: true }); }
};

// The rows a real client returns (DATE/TIMESTAMP as { value }).
const anomalyRows = () => [
  { app: 'job-search', platform: 'linkedin', metric: 'listings_per_run', day: { value: '2026-11-26' }, value: 3, is_anomaly: true, lower_bound: 38, upper_bound: 46, anomaly_probability: 1, status: null },
  // Flagged, but only just outside a very tight band: not worth a toast.
  { app: 'job-search', platform: '', metric: 'kept_per_run', day: { value: '2026-11-26' }, value: 53.7, is_anomaly: true, lower_bound: 52.9, upper_bound: 53.5, anomaly_probability: 0.995, status: null },
  { app: 'job-search', platform: 'indeed', metric: 'listings_per_run', day: { value: '2026-11-26' }, value: 30, is_anomaly: false, lower_bound: 25, upper_bound: 35, anomaly_probability: 0.2, status: '' },
  { app: 'job-search', platform: 'glassdoor', metric: 'listings_per_run', day: { value: '2026-11-26' }, value: 4, is_anomaly: null, lower_bound: null, upper_bound: null, anomaly_probability: null, status: 'The time series data is too short.' },
];
const summaryRows = () => [
  { day: { value: '2026-11-25' }, app: 'job-search', runs: 3, failed_runs: 1, kept_listings: 120, listings_sent: 90, ai_calls: 12, ai_cost_usd: 0.42, warnings: 2 },
  { day: { value: '2026-11-26' }, app: 'job-search', runs: 2, failed_runs: 0, kept_listings: 80, listings_sent: 70, ai_calls: 8, ai_cost_usd: 0.3, warnings: 0 },
];
const costRow = (bytes = 4575985664) => ({
  bytes_billed: bytes, jobs: 162, cached_jobs: 0,
  by_source: [{ source: 'mcp', bytes_billed: 2257584128, jobs: 58 }, { source: 'job-search-store', bytes_billed: 758120448, jobs: 37 }],
  top: [{ tag: 'records:ai-usage', source: 'job-search-store', bytes_billed: 31457280, jobs: 3, max_bytes: 10485760 }],
});

function stubClient({ fail = null, cost = costRow() } = {}) {
  const calls = [];
  return {
    calls,
    tableRef: name => `\`p.d.${name}\``,
    async query(options) {
      calls.push(options);
      const tag = options.query.split('\n')[0];
      if (fail && tag.includes(fail)) throw new Error(`${fail} refused: quota`);
      if (tag === '-- run_telemetry:daily') return { rows: summaryRows(), bytesProcessed: 4200 };
      if (tag === '-- run_telemetry:anomalies') return { rows: anomalyRows(), bytesProcessed: 9000 };
      if (tag === '-- bigquery:cost-check') return { rows: [cost], bytesProcessed: 211171 };
      throw new Error(`unexpected query ${tag}`);
    },
  };
}

export default [{
  name: 'bigquery checks: anomaly windows are the full local days since the last check, capped, with 56 history days',
  run() {
    assert.deepEqual(anomalyWindows({ now: NOW, timeZone: TZ }), { historyFrom: '2026-10-01', targetFrom: '2026-11-26', targetTo: '2026-11-27' });
    // Local day, not UTC: 02:00 UTC on the 27th is still the 26th in New York.
    assert.equal(anomalyWindows({ now: Date.parse('2026-11-27T02:00:00Z'), timeZone: TZ }).targetTo, '2026-11-26');
    assert.deepEqual(anomalyWindows({ now: NOW, timeZone: TZ, lastTargetTo: '2026-11-24' }), { historyFrom: '2026-09-29', targetFrom: '2026-11-24', targetTo: '2026-11-27' });
    assert.equal(anomalyWindows({ now: NOW, timeZone: TZ, lastTargetTo: '2026-10-01' }).targetFrom, '2026-11-20', 'a long gap is capped at 7 target days');
    assert.equal(anomalyWindows({ now: NOW, timeZone: TZ, lastTargetTo: '2026-11-27' }), null, 'no new full day');
    assert.deepEqual(billingMonth(NOW).monthStart, '2026-11-01');
    assert.equal(billingMonth(Date.parse('2026-12-01T05:00:00Z')).monthStart, '2026-11-01', 'the billing month is Pacific time');
  },
}, {
  name: 'bigquery checks: the checked days print inclusive of the half-open window, and say when no day was new',
  run() {
    assert.equal(checkedDaysText({ targetFrom: '2026-12-04', targetTo: '2026-12-05' }), 'day 2026-12-04');
    assert.equal(checkedDaysText({ targetFrom: '2026-12-01', targetTo: '2026-12-05' }), 'days 2026-12-01..2026-12-04');
    assert.equal(checkedDaysText({ targetFrom: '2026-12-05', targetTo: '2026-12-05' }), 'no new days', 'never a backwards range');
    assert.equal(checkedDaysText({}), 'no new days');
    const source = read('shared/electron/bigquery/runTelemetryChecks.js');
    assert.ok(source.includes('series (${checkedDaysText(state.daily)})`'), 'the log line uses the same days');
  },
}, {
  name: 'bigquery checks: SQL reads the base table with constant partition bounds before the QUALIFY, pins TimesFM 2.5, and never reads query text out',
  run() {
    const sql = RUN_TELEMETRY_ANOMALY_SQL('`p.d.run_telemetry`');
    assert.ok(sql.startsWith('-- run_telemetry:anomalies\n'));
    assert.ok(!/_dedup/.test(sql) && !/SELECT \*/.test(sql));
    assert.ok(sql.indexOf('recorded_at >= TIMESTAMP_SUB(TIMESTAMP(@historyFrom)') < sql.indexOf('QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1'));
    assert.ok(sql.includes("model => 'TimesFM 2.5'") && ANOMALY_MODEL === 'TimesFM 2.5');
    assert.ok(!/TimesFM 3/.test(sql), 'never the token-priced model');
    assert.ok(sql.includes("id_cols => ['app', 'platform', 'metric']") && sql.includes('anomaly_prob_threshold => 0.99'));
    assert.equal((sql.match(/`p\.d\.run_telemetry`/g) || []).length, 1, 'one table reference (one 10 MiB minimum)');
    assert.ok(!/\b(CREATE|INSERT|MERGE|DELETE|AI\.GENERATE|ML\.)\b/.test(sql));
    // Per-run means count whole fresh runs only; a missing count stays NULL (no COALESCE to 0).
    assert.ok(sql.includes("resume IS NOT TRUE AND end_phase IN ('completed', 'sources-blocked') AND failed IS NOT TRUE AS whole"));
    assert.ok(sql.includes('AVG(IF(whole, results_pages, NULL)) AS pages_per_run') && sql.includes('FROM runs WHERE whole OR failed GROUP BY day, app'));
    assert.ok(!/COALESCE/.test(sql) && sql.includes('AVG(LAX_FLOAT64(platform_stats[platform].listings)) AS value'));
    assert.equal((sql.match(/\n {2}WHERE whole\n/g) || []).length, 2, 'both platform series read whole runs only');
    assert.ok(sql.includes('AND value IS NOT NULL)'));
    const cost = BIGQUERY_COST_SQL();
    assert.ok(cost.includes('`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT'));
    assert.ok(cost.includes("creation_time >= TIMESTAMP(@monthStart, 'America/Los_Angeles') AND creation_time < TIMESTAMP(@to)"));
    assert.equal((cost.match(/\bquery\b/g) || []).length, 1, 'only the leading tag of a query is read');
    assert.ok(cost.includes('REGEXP_EXTRACT(query, '));
  },
}, {
  name: 'bigquery checks: anomaly rows keep only flagged points far enough from the band; short series are counted',
  run() {
    const result = readAnomalyRows(anomalyRows());
    assert.deepEqual(result.anomalies, [{ app: 'job-search', platform: 'linkedin', metric: 'listings_per_run', day: '2026-11-26', value: 3, lower: 38, upper: 46, probability: 1 }]);
    assert.equal(result.seriesChecked, 4);
    assert.equal(result.pointsWithoutHistory, 1);
    assert.equal(anomalyWorthReporting({ metric: 'failed_share', value: 0.5, lower: 0, upper: 0.2 }), true);
    assert.equal(anomalyWorthReporting({ metric: 'failed_share', value: 0.21, lower: 0, upper: 0.2 }), false);
    assert.equal(anomalyWorthReporting({ metric: 'kept_per_run', value: 40, lower: 30, upper: 50 }), false, 'inside the band');
    // A text-bearing id never passes as a code.
    assert.equal(readAnomalyRows([{ ...anomalyRows()[0], platform: 'Senior Engineer at Acme https://x' }]).anomalies.length, 0);
  },
}, {
  name: 'bigquery checks: first start runs both checks, saves results and alerts; a restart reads the same alerts; nothing reruns until due',
  async run() {
    await withScratch(async (file) => {
      const store = createBigQueryChecksStore(file);
      const client = stubClient();
      const first = await runDueBigQueryChecks({ client, store, now: NOW, timeZone: TZ });
      assert.deepEqual(first.ran, ['daily', 'cost']);
      assert.deepEqual(client.calls.map(call => call.query.split('\n')[0]), ['-- run_telemetry:daily', '-- run_telemetry:anomalies', '-- bigquery:cost-check']);
      assert.deepEqual(client.calls[0].params, { from: '2026-11-20', to: '2026-11-27', tz: TZ }, 'the 7 full local days before today');
      assert.deepEqual(client.calls[1].params, { historyFrom: '2026-10-01', targetFrom: '2026-11-26', targetTo: '2026-11-27', tz: TZ, minHistory: 14 });
      assert.equal(client.calls[2].params.monthStart, '2026-11-01');
      assert.ok(client.calls.every(call => call.dryRun === undefined && call.maximumBytesBilled === undefined), 'the client default cap (2 GiB) applies');
      const { state } = first;
      assert.deepEqual(state.daily.summary, { from: '2026-11-20', to: '2026-11-27', days: 2, runs: 5, failedRuns: 1, keptListings: 200, listingsSent: 160, aiCalls: 20, aiCostUsd: 0.72, warnings: 2 });
      assert.match(bigQueryChecksMarkdown(state), /last 7 days \(2026-11-20\.\.2026-11-26\): 5 runs/, 'the bug-report line names its days');
      assert.match(bigQueryChecksMarkdown(state), /\(day 2026-11-26, /, 'the anomaly days exclude today, which the window leaves out');
      assert.doesNotMatch(bigQueryChecksMarkdown(state), /2026-11-26\.\.2026-11-27/);
      assert.equal(state.daily.anomalies.length, 1);
      assert.equal(state.cost.bytesBilled, 4575985664);
      assert.equal(state.alerts.length, 1, 'one anomaly toast; cost is far under the threshold');
      assert.equal(state.alerts[0].kind, 'anomaly');
      assert.match(state.alerts[0].text, /linkedin listings per run on 2026-11-26: 3 \(expected 38 to 46\)/);
      await store.flush();

      // Restart: a fresh store on the same file shows the same alerts and runs nothing.
      const restarted = createBigQueryChecksStore(file);
      assert.deepEqual(checkAlerts(restarted.read()), state.alerts);
      const again = stubClient();
      const second = await runDueBigQueryChecks({ client: again, store: restarted, now: NOW + 3 * HOUR, timeZone: TZ });
      assert.deepEqual(second.ran, []);
      assert.equal(again.calls.length, 0, 'not run in the last 24 h: costs nothing');

      // A day later: only the daily check, for the one new day.
      const later = stubClient();
      const third = await runDueBigQueryChecks({ client: later, store: restarted, now: NOW + 25 * HOUR, timeZone: TZ });
      assert.deepEqual(third.ran, ['daily']);
      assert.equal(later.calls[1].params.targetFrom, '2026-11-27');
      assert.equal(later.calls[1].params.targetTo, '2026-11-28');
      // A week later the cost check is due again.
      assert.deepEqual((await runDueBigQueryChecks({ client: stubClient(), store: restarted, now: NOW + COST_INTERVAL_MS, timeZone: TZ })).ran, ['daily', 'cost']);
    });
  },
}, {
  name: 'bigquery checks: due by local day, not 24 h elapsed; a failure waits before its in-app retry',
  async run() {
    await withScratch(async (file) => {
      const store = createBigQueryChecksStore(file);
      // Day 1 at 09:01:30 New York.
      const day1 = Date.parse('2026-11-27T14:01:30Z');
      await runDueBigQueryChecks({ client: stubClient(), store, now: day1, timeZone: TZ });
      assert.deepEqual(checksDue(store.read(), day1 + HOUR, { timeZone: TZ }), { daily: false, cost: false }, 'same local day: nothing due');
      // Day 2 at 08:59:30, under 24 h later: the daily check is due all the same.
      const day2 = Date.parse('2026-11-28T13:59:30Z');
      assert.deepEqual(checksDue(store.read(), day2, { timeZone: TZ }), { daily: true, cost: false });
      // Left open past midnight: the hourly look finds it due.
      assert.equal(checksDue(store.read(), Date.parse('2026-11-28T05:30:00Z'), { timeZone: TZ }).daily, true);
      // The cost check: 7 local days after its last success, whatever the hour.
      assert.equal(checksDue(store.read(), Date.parse('2026-12-04T05:30:00Z'), { timeZone: TZ }).cost, true);
      assert.equal(checksDue(store.read(), Date.parse('2026-12-04T04:30:00Z'), { timeZone: TZ }).cost, false);
      // A failure while open is retried after CHECK_RETRY_MS, a new start at once.
      const failing = await runDueBigQueryChecks({ client: stubClient({ fail: 'anomalies' }), store, now: day2, timeZone: TZ });
      assert.deepEqual(failing.ran, []);
      assert.equal(checksDue(store.read(), day2 + HOUR, { timeZone: TZ, retryAfterMs: CHECK_RETRY_MS }).daily, false);
      assert.equal(checksDue(store.read(), day2 + CHECK_RETRY_MS, { timeZone: TZ, retryAfterMs: CHECK_RETRY_MS }).daily, true);
      assert.equal(checksDue(store.read(), day2 + HOUR, { timeZone: TZ }).daily, true);
      await store.flush();
    });
    const ipc = read('shared/electron/ipc/bigQueryChecks.js');
    assert.ok(/setInterval\(\(\) => \{ void runDueChecks\(\{ retryAfterMs: CHECK_RETRY_MS \}\); \}, tickMs\)/.test(ipc), 'an hourly look while the app stays open');
  },
}, {
  name: 'bigquery checks: toasts follow the current alerts; a dismissal sticks across checks and restarts',
  async run() {
    await withScratch(async (file) => {
      const costly = stubClient({ cost: costRow(FREE_QUERY_BYTES * 0.6) });
      const store = createBigQueryChecksStore(file);
      const { state } = await runDueBigQueryChecks({ client: costly, store, now: NOW, timeZone: TZ });
      assert.deepEqual(state.alerts.map(alert => alert.kind), ['anomaly', 'cost']);

      // The renderer side: launch shows both, oldest first (newest on top).
      const toasts = [];
      const dismissedIds = [];
      const show = createBigQueryCheckToasts({
        addToast: toast => toasts.push(toast),
        removeToastByDedupeKey: key => { const at = toasts.findIndex(toast => toast.dedupeKey === key); if (at >= 0) toasts.splice(at, 1); },
        dismiss: id => dismissedIds.push(id),
      });
      show(currentCheckAlerts(store.read()));
      assert.equal(toasts.length, 2);
      assert.ok(toasts.every(toast => toast.duration === 0 && typeof toast.onDismiss === 'function'));
      // The user dismisses the cost toast; it is saved.
      const costToast = toasts.find(toast => toast.type === 'error');
      toasts.splice(toasts.indexOf(costToast), 1);
      costToast.onDismiss();
      const costId = checkAlertId(state.alerts[1]);
      assert.deepEqual(dismissedIds, [costId]);
      assert.equal(await dismissCheckAlert(store, costId), true);
      assert.equal(await dismissCheckAlert(store, 'cost:unknown:1'), false, 'only a current alert can be dismissed');

      // The next day's check: the old anomaly toast goes, the new one comes, the dismissed cost alert stays away.
      const next = await runDueBigQueryChecks({ client: costly, store, now: NOW + 25 * HOUR, timeZone: TZ });
      assert.deepEqual(next.ran, ['daily']);
      show(currentCheckAlerts(next.state));
      assert.equal(toasts.length, 1);
      assert.equal(toasts[0].dedupeKey, `bigquery-check:anomaly:2026-11-27:2026-11-28:${NOW + 25 * HOUR}`);
      show(checkAlerts(next.state));
      assert.equal(toasts.length, 1, 'a dismissed alert is never re-added in the session');

      // Restart: the same toasts as before it.
      await store.flush();
      const restarted = createBigQueryChecksStore(file);
      assert.deepEqual(currentCheckAlerts(restarted.read()).map(checkAlertId), [checkAlertId(next.state.alerts[0])]);
      assert.deepEqual(restarted.read().dismissed, [costId]);
    });
  },
}, {
  name: 'bigquery checks: a failed query keeps the last good result, records the error, never throws, and retries next start',
  async run() {
    await withScratch(async (file) => {
      const store = createBigQueryChecksStore(file);
      await runDueBigQueryChecks({ client: stubClient(), store, now: NOW, timeZone: TZ });
      const failing = stubClient({ fail: 'anomalies' });
      const { state, ran } = await runDueBigQueryChecks({ client: failing, store, now: NOW + 25 * HOUR, timeZone: TZ });
      assert.deepEqual(ran, []);
      assert.match(state.daily.error, /anomalies refused: quota/);
      assert.equal(state.daily.ranAt, NOW, 'the last success stands, so the next start retries');
      assert.equal(state.daily.anomalies.length, 1);
      assert.match(bigQueryChecksMarkdown(state), /Daily check: last attempt .* failed: anomalies refused: quota/);
      const retry = stubClient();
      assert.deepEqual((await runDueBigQueryChecks({ client: retry, store, now: NOW + 26 * HOUR, timeZone: TZ })).ran, ['daily']);
      assert.equal(retry.calls[1].params.targetFrom, '2026-11-27', 'the day the failed check covered is checked on the retry');
    });
  },
}, {
  name: 'bigquery checks: the cost alert fires at half the free month or when the pace passes 1 TiB',
  run() {
    const at = Date.parse('2026-11-15T20:00:00Z');
    const low = { ...readCostRow(costRow(), { now: at }), ranAt: at };
    assert.equal(costAlert(low), null);
    const half = { ...readCostRow(costRow(FREE_QUERY_BYTES * 0.5), { now: at }), ranAt: at };
    assert.equal(costAlert(half).key, 'cost:2026-11-01:over');
    assert.match(costAlert(half).text, /512 GiB of the free 1 TiB billed so far \(50\.0%\)/);
    const pace = { ...readCostRow(costRow(FREE_QUERY_BYTES * 0.3), { now: Date.parse('2026-11-05T20:00:00Z') }), ranAt: at };
    assert.equal(costAlert(pace).key, 'cost:2026-11-01:pace');
  },
}, {
  name: 'bigquery checks: the bug report has a short section; the toast is sticky; the wiring matches',
  run() {
    assert.match(bigQueryChecksMarkdown({}), /## BigQuery Checks\n- Daily check: not run yet \(it runs in the Job Search app\)\.\n- Cost check: not run yet/);
    const toast = bigQueryCheckToast({ key: 'anomaly:a:b', kind: 'anomaly', title: 'T', text: 'D', at: 5 });
    assert.equal(toast.duration, 0);
    assert.equal(toast.dedupeKey, 'bigquery-check:anomaly:a:b:5');
    assert.ok(read('shared/electron/preload.js').includes(`onBigQueryChecksChanged: createListener('${BIGQUERY_CHECKS_CHANGED_CHANNEL}')`));
    assert.ok(read('shared/electron/ipc/network.js').includes("registerHandler('get-bigquery-check-alerts'"));
    assert.ok(read('shared/src/Canvas.jsx').includes('useBigQueryCheckAlerts(addToast, removeToastByDedupeKey);'));
    assert.ok(read('shared/electron/preload.js').includes("dismissBigQueryCheckAlert: (id) => ipcRenderer.invoke('dismiss-bigquery-check-alert', id)"));
    assert.ok(read('shared/electron/ipc/network.js').includes("registerHandler('dismiss-bigquery-check-alert'"));
    assert.ok(read('shared/electron/ipc/bigQueryChecks.js').includes('broadcast(currentCheckAlerts(state))'));
    assert.ok(read('shared/electron/ipc/bugReport.js').includes('${scrapeAlarmsMarkdown(undefined, jobSourceHealth)}${bigQueryChecksMarkdown()}'));
    assert.ok(/if \(appRole\(\) === 'job-search'\) void bigQueryFoldersReady\.then\(ready => \(ready \? startBigQueryChecks\(\) : null\)\);/.test(read('shared/electron/main.js')));
    const dryRun = read('scripts/bigquery-dry-run-check.mjs');
    assert.ok(dryRun.includes('await runDailyChecks({ client: checks') && dryRun.includes('await runCostCheck({ client: checks'));
  },
}];
