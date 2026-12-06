/**
 * Daily and weekly checks over the permanent BigQuery copy
 * (docs/bigquery-free-tier-report.md 4.6 and 4.13; docs/bigquery-storage-design.md,
 * "Run telemetry checks"):
 *
 * - daily summary: the last 7 full local days of run_telemetry (the days before
 *   today, the same boundaries as the anomaly windows), totalled (RUN_TELEMETRY_DAILY_SQL);
 * - anomaly check: AI.DETECT_ANOMALIES pinned to `TimesFM 2.5` over per-day,
 *   per-run means built inline from run_telemetry (no summary table is stored);
 * - weekly cost check: bytes billed this month in this project
 *   (region-us INFORMATION_SCHEMA.JOBS_BY_PROJECT) against the free 1 TiB.
 *
 * `TimesFM 2.5` is the documented default, is billed at the BQML prediction
 * rate inside the free 1 TiB, and is available in every BQML location (the
 * function's page, checked 2026-11-27; a literal-data run in this project
 * billed 0 B). It is named explicitly so the model never drifts to TimesFM 3.0,
 * which moves to token pricing from 2026-12-01.
 *
 * Runs in the Job Search app at start and then hourly while it stays open,
 * each check only when it is due, by local day: the daily check once a new
 * full local day exists since the last checked one; the cost check 7 local
 * days after its last success. Results and alerts are kept in a
 * small JSON state (results of the checks, not a copy of any data), so the same
 * sticky toasts and bug-report lines come back after a restart. Nothing here
 * changes how a run behaves.
 *
 * Every query reads a base table (never a *_dedup view), filters the partition
 * column with constant bounds before its QUALIFY, and is dry-run by
 * scripts/bigquery-dry-run-check.mjs.
 */
import fs from 'node:fs';
import { RUN_TELEMETRY_DAILY_SQL, RUN_TELEMETRY_TABLE } from './runTelemetry.js';

export const BIGQUERY_CHECKS_VERSION = 1;
export const ANOMALY_MODEL = 'TimesFM 2.5';
export const ANOMALY_PROB_THRESHOLD = 0.99;
export const ANOMALY_HISTORY_DAYS = 56;
// A series needs this many history days before its anomalies are reported
// (TimesFM itself needs 3).
export const ANOMALY_MIN_HISTORY_DAYS = 14;
// Days a catch-up check covers at most when the app was not opened for a while.
export const ANOMALY_MAX_TARGET_DAYS = 7;
export const SUMMARY_DAYS = 7;
export const COST_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
// Local days between cost checks.
export const COST_INTERVAL_DAYS = 7;
// While the app stays open, how often it looks for a due check (no query unless one is due).
export const CHECK_TICK_MS = 60 * 60 * 1000;
// While the app stays open, a failed check waits this long before its retry
// (a new start retries at once).
export const CHECK_RETRY_MS = 6 * 60 * 60 * 1000;
export const FREE_QUERY_BYTES = 1024 ** 4; // 1 TiB per month, per billing account.
// A cost alert fires at half the free month, or when the pace would pass it.
export const COST_ALERT_SHARE = 0.5;
export const COST_ALERT_PROJECTED_SHARE = 1;
// The billing month is Pacific time.
export const BILLING_TIME_ZONE = 'America/Los_Angeles';
// INFORMATION_SCHEMA is per region; the dataset is in the US multi-region.
export const JOBS_VIEW = '`region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT';

const DAY_MS = 86400000;
const MAX_ANOMALIES = 40;
const MAX_TOP = 5;
const CODE = /^[A-Za-z0-9_.:-]{1,80}$/;

// Metrics per day: means per run, so a day with more runs is not "more".
const APP_METRICS = ['failed_share', 'kept_per_run', 'sent_per_run', 'pages_per_run', 'details_per_run', 'blocking_per_run', 'ai_cost_per_run'];
const PLATFORM_METRICS = { listings_per_run: 'listings', details_per_run: 'detailLoads' };
/**
 * A flagged point counts only when it is also this far outside the band,
 * relative to max(|band middle|, floor): TimesFM's band is very tight on a steady
 * series, and a small wobble is not worth a toast. PROVISIONAL, until there are
 * weeks of real runs to measure false alarms on.
 */
export const ANOMALY_MIN_RELATIVE_GAP = 0.25;
const GAP_FLOOR = { failed_share: 0.1, blocking_per_run: 1, ai_cost_per_run: 0.05 };
const DEFAULT_GAP_FLOOR = 2;

const METRIC_LABEL = {
  failed_share: 'share of failed runs',
  kept_per_run: 'listings kept per run',
  sent_per_run: 'listings sent to the Board per run',
  pages_per_run: 'results pages per run',
  details_per_run: 'detail pages per run',
  blocking_per_run: 'blocking warnings per run',
  ai_cost_per_run: 'AI cost per run (USD)',
  listings_per_run: 'listings per run',
};

// ---------------------------------------------------------------- SQL

// Calls that ran to the end: only their counts are whole. A pause, abort or
// supersede leaves partial counts, and a resume's row has only its own half.
export const WHOLE_RUN_END_PHASES = ['completed', 'sources-blocked'];

/**
 * The anomaly check. Partition bounds are the history start and target end,
 * widened by a day for the local time zone, and sit before the QUALIFY (every
 * read column is constant within a run's dedup identity). Days are local
 * (@tz). History is [@historyFrom, @targetFrom), target [@targetFrom, @targetTo).
 *
 * The per-run means average whole runs only (a fresh call, resume = false, that
 * ended in WHOLE_RUN_END_PHASES), so a paused, aborted, superseded or resumed
 * call never pulls a day down. The failed share counts every call that ended
 * (whole or failed). A count a run did not record stays NULL, which AVG skips.
 */
export const RUN_TELEMETRY_ANOMALY_SQL = table => `-- run_telemetry:anomalies
WITH runs AS (
  SELECT recorded_at, app, failed, kept_listings, listings_sent, results_pages, detail_loads, blocking_warnings, ai_cost_usd, platform_stats,
    resume IS NOT TRUE AND end_phase IN (${WHOLE_RUN_END_PHASES.map(phase => `'${phase}'`).join(', ')}) AND failed IS NOT TRUE AS whole
  FROM ${table}
  WHERE recorded_at >= TIMESTAMP_SUB(TIMESTAMP(@historyFrom), INTERVAL 1 DAY) AND recorded_at < TIMESTAMP_ADD(TIMESTAMP(@targetTo), INTERVAL 1 DAY)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1),
app_days AS (
  SELECT DATE(recorded_at, @tz) AS day, app, '' AS platform,
    AVG(IF(failed, 1, 0)) AS failed_share,
    AVG(IF(whole, kept_listings, NULL)) AS kept_per_run, AVG(IF(whole, listings_sent, NULL)) AS sent_per_run,
    AVG(IF(whole, results_pages, NULL)) AS pages_per_run, AVG(IF(whole, detail_loads, NULL)) AS details_per_run,
    AVG(IF(whole, blocking_warnings, NULL)) AS blocking_per_run, AVG(IF(whole, ai_cost_usd, NULL)) AS ai_cost_per_run
  FROM runs WHERE whole OR failed GROUP BY day, app),
series AS (
  SELECT day, app, platform, metric, CAST(value AS FLOAT64) AS value
  FROM app_days UNPIVOT (value FOR metric IN (${APP_METRICS.join(', ')}))
${Object.entries(PLATFORM_METRICS).map(([metric, field]) => `  UNION ALL
  SELECT DATE(recorded_at, @tz) AS day, app, platform, '${metric}' AS metric,
    AVG(LAX_FLOAT64(platform_stats[platform].${field})) AS value
  FROM runs, UNNEST(JSON_KEYS(platform_stats, 1)) AS platform
  WHERE whole
  GROUP BY day, app, platform`).join('\n')}),
windowed AS (
  SELECT day, app, platform, metric, value,
    COUNTIF(day < DATE(@targetFrom)) OVER (PARTITION BY app, platform, metric) AS history_days
  FROM series
  WHERE day >= DATE(@historyFrom) AND day < DATE(@targetTo) AND value IS NOT NULL)
SELECT app, platform, metric, DATE(time_series_timestamp) AS day, time_series_data AS value, is_anomaly,
  lower_bound, upper_bound, anomaly_probability, ai_detect_anomalies_status AS status
FROM AI.DETECT_ANOMALIES(
  (SELECT day, app, platform, metric, value FROM windowed WHERE day < DATE(@targetFrom) AND history_days >= @minHistory),
  (SELECT day, app, platform, metric, value FROM windowed WHERE day >= DATE(@targetFrom) AND history_days >= @minHistory),
  data_col => 'value', timestamp_col => 'day', id_cols => ['app', 'platform', 'metric'],
  model => '${ANOMALY_MODEL}', anomaly_prob_threshold => ${ANOMALY_PROB_THRESHOLD})
ORDER BY app, platform, metric, day`;

/**
 * Bytes billed this billing month in this project, by source and by the
 * query's leading `-- tag` comment (never the query text). The view is
 * partitioned on creation_time; both bounds are constant.
 */
export const BIGQUERY_COST_SQL = (view = JOBS_VIEW) => `-- bigquery:cost-check
WITH jobs AS (
  SELECT total_bytes_billed AS billed, cache_hit, statement_type,
    IFNULL((SELECT ANY_VALUE(value) FROM UNNEST(labels) WHERE key = 'app'),
      IF(EXISTS(SELECT 1 FROM UNNEST(labels) WHERE key = 'goog-mcp-server'), 'mcp', 'unlabelled')) AS source,
    REGEXP_EXTRACT(query, r'^\\s*--\\s*([A-Za-z0-9_:.-]{1,60})') AS tag
  FROM ${view}
  WHERE creation_time >= TIMESTAMP(@monthStart, '${BILLING_TIME_ZONE}') AND creation_time < TIMESTAMP(@to) AND job_type = 'QUERY')
SELECT IFNULL(SUM(billed), 0) AS bytes_billed, COUNT(*) AS jobs, COUNTIF(cache_hit) AS cached_jobs,
  ARRAY(SELECT AS STRUCT source, IFNULL(SUM(billed), 0) AS bytes_billed, COUNT(*) AS jobs FROM jobs GROUP BY source ORDER BY bytes_billed DESC LIMIT 8) AS by_source,
  ARRAY(SELECT AS STRUCT IFNULL(tag, IFNULL(statement_type, 'unknown')) AS tag, source, IFNULL(SUM(billed), 0) AS bytes_billed, COUNT(*) AS jobs, IFNULL(MAX(billed), 0) AS max_bytes
    FROM jobs GROUP BY 1, 2 ORDER BY bytes_billed DESC LIMIT ${MAX_TOP}) AS top
FROM jobs`;

// ---------------------------------------------------------------- dates

/** YYYY-MM-DD of `ms` in `timeZone`. */
export function localDay(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** A YYYY-MM-DD day moved by `days`. */
export function addDays(day, days) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The days a daily check covered, inclusive: its stored window is half-open
 * [targetFrom, targetTo), so the end day itself was never checked.
 */
export function checkedDaysText(daily) {
  const from = daily?.targetFrom;
  const to = daily?.targetTo;
  if (!isDay(from) || !isDay(to) || from >= to) return 'no new days';
  const last = addDays(to, -1);
  return last === from ? `day ${from}` : `days ${from}..${last}`;
}

const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * The anomaly windows: target days are the full local days since the last
 * checked one (normally yesterday; at most ANOMALY_MAX_TARGET_DAYS), history
 * the ANOMALY_HISTORY_DAYS before them. Null when no new full day exists.
 */
export function anomalyWindows({ now, timeZone, lastTargetTo = null } = {}) {
  const targetTo = localDay(now, timeZone);
  const earliest = addDays(targetTo, -ANOMALY_MAX_TARGET_DAYS);
  let targetFrom = addDays(targetTo, -1);
  if (isDay(lastTargetTo)) targetFrom = lastTargetTo < earliest ? earliest : lastTargetTo;
  if (targetFrom >= targetTo) return null;
  return { historyFrom: addDays(targetFrom, -ANOMALY_HISTORY_DAYS), targetFrom, targetTo };
}

/** The billing month's first day (Pacific) and its share elapsed at `now`. */
export function billingMonth(now) {
  const today = localDay(now, BILLING_TIME_ZONE);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [year, month] = today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Within a day or so: offsets of the Pacific zone are not needed for a pace estimate.
  const elapsedDays = Math.max(1 / 24, (now - Date.parse(`${monthStart}T08:00:00Z`)) / DAY_MS);
  return { monthStart, elapsedShare: Math.min(1, elapsedDays / daysInMonth) };
}

// ---------------------------------------------------------------- reading results

const plain = value => (value && typeof value === 'object' && 'value' in value ? value.value : value);
const num = (value) => { const n = Number(plain(value)); return Number.isFinite(n) ? n : 0; };
const numOrNull = (value) => { const v = plain(value); if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const code = value => (typeof plain(value) === 'string' && (plain(value) === '' || CODE.test(plain(value))) ? plain(value) : null);
const dayOf = (value) => { const v = String(plain(value) ?? ''); return isDay(v.slice(0, 10)) ? v.slice(0, 10) : null; };
const round = (value, places = 4) => Math.round(value * 10 ** places) / 10 ** places;

/** True when a flagged point is also far enough from its band to report. */
export function anomalyWorthReporting({ metric, value, lower, upper }) {
  if (![value, lower, upper].every(Number.isFinite)) return false;
  if (value >= lower && value <= upper) return false;
  const middle = (lower + upper) / 2;
  const floor = GAP_FLOOR[metric] ?? DEFAULT_GAP_FLOOR;
  const outside = value > upper ? value - upper : lower - value;
  return outside >= ANOMALY_MIN_RELATIVE_GAP * Math.max(Math.abs(middle), floor);
}

/** AI.DETECT_ANOMALIES rows -> what the check keeps (fixed codes and numbers only). */
export function readAnomalyRows(rows) {
  const anomalies = [];
  const series = new Set();
  let tooShort = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const app = code(row?.app);
    const platform = plain(row?.platform) ? code(row.platform) : '';
    const metric = code(row?.metric);
    if (!app || !metric || platform === null) continue;
    series.add(`${app}|${platform}|${metric}`);
    if (plain(row.status)) { tooShort += 1; continue; }
    const point = {
      app, platform, metric, day: dayOf(row.day),
      value: numOrNull(row.value), lower: numOrNull(row.lower_bound), upper: numOrNull(row.upper_bound),
      probability: numOrNull(row.anomaly_probability),
    };
    if (plain(row.is_anomaly) !== true || !anomalyWorthReporting(point)) continue;
    anomalies.push({ ...point, value: round(point.value), lower: round(point.lower), upper: round(point.upper), probability: round(point.probability ?? 0) });
  }
  return { anomalies: anomalies.slice(0, MAX_ANOMALIES), seriesChecked: series.size, pointsWithoutHistory: tooShort };
}

/** RUN_TELEMETRY_DAILY_SQL rows -> totals over the summary window. */
export function readSummaryRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const days = new Set(list.map(row => dayOf(row?.day)).filter(Boolean));
  const total = name => list.reduce((sum, row) => sum + num(row?.[name]), 0);
  return {
    days: days.size, runs: total('runs'), failedRuns: total('failed_runs'), keptListings: total('kept_listings'),
    listingsSent: total('listings_sent'), aiCalls: total('ai_calls'), aiCostUsd: round(total('ai_cost_usd'), 4),
    warnings: total('warnings'),
  };
}

/** BIGQUERY_COST_SQL's one row -> the cost result. */
export function readCostRow(row, { now }) {
  const { monthStart, elapsedShare } = billingMonth(now);
  const bytesBilled = num(row?.bytes_billed);
  const list = (value, pick) => (Array.isArray(value) ? value : []).map(pick);
  return {
    monthStart, bytesBilled, jobs: num(row?.jobs), cachedJobs: num(row?.cached_jobs),
    share: round(bytesBilled / FREE_QUERY_BYTES, 6),
    projectedBytes: Math.round(bytesBilled / elapsedShare),
    bySource: list(row?.by_source, item => ({ source: code(item?.source) ?? 'other', bytesBilled: num(item?.bytes_billed), jobs: num(item?.jobs) })),
    top: list(row?.top, item => ({ tag: code(item?.tag) ?? 'other', source: code(item?.source) ?? 'other', bytesBilled: num(item?.bytes_billed), jobs: num(item?.jobs), maxBytes: num(item?.max_bytes) })).slice(0, MAX_TOP),
  };
}

// ---------------------------------------------------------------- alerts (fixed text, counts only)

const gib = bytes => `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 2)} GiB`;
const showNumber = value => (Math.abs(value) >= 100 ? String(Math.round(value)) : String(round(value, 2)));
const seriesName = item => `${item.platform ? `${item.platform} ` : ''}${METRIC_LABEL[item.metric] || item.metric}`;

export function anomalyAlert(daily) {
  const list = Array.isArray(daily?.anomalies) ? daily.anomalies : [];
  if (!list.length) return null;
  const shown = list.slice(0, 4).map(item => `${seriesName(item)} on ${item.day}: ${showNumber(item.value)} (expected ${showNumber(item.lower)} to ${showNumber(item.upper)})`);
  const more = list.length > shown.length ? `; and ${list.length - shown.length} more` : '';
  return {
    key: `anomaly:${daily.targetFrom}:${daily.targetTo}`,
    kind: 'anomaly',
    title: list.length === 1 ? 'A scraper number looks unusual' : `${list.length} scraper numbers look unusual`,
    text: `${shown.join('; ')}${more}. From the daily BigQuery check (${ANOMALY_MODEL}). A site may have changed; check the latest run or send a bug report.`,
    at: daily.ranAt,
  };
}

export function costAlert(cost) {
  if (!cost || !Number.isFinite(cost.bytesBilled)) return null;
  const over = cost.bytesBilled >= COST_ALERT_SHARE * FREE_QUERY_BYTES;
  const pace = cost.projectedBytes >= COST_ALERT_PROJECTED_SHARE * FREE_QUERY_BYTES;
  if (!over && !pace) return null;
  const top = (cost.top || []).slice(0, 3).map(item => `${item.tag} (${item.source}) ${gib(item.bytesBilled)}`).join(', ');
  return {
    key: `cost:${cost.monthStart}:${over ? 'over' : 'pace'}`,
    kind: 'cost',
    title: 'BigQuery use is high this month',
    text: `${gib(cost.bytesBilled)} of the free 1 TiB billed so far (${(cost.share * 100).toFixed(1)}%); at this pace about ${gib(cost.projectedBytes)} by month end.${top ? ` Largest: ${top}.` : ''} Queries past 1 TiB are charged.`,
    at: cost.ranAt,
  };
}

export function checkAlerts(state) {
  return [anomalyAlert(state?.daily?.ok ? state.daily : null), costAlert(state?.cost?.ok ? state.cost : null)].filter(Boolean);
}

/** One alert as shown: a new check result (a new `at`) is a new alert. */
export const checkAlertId = alert => `${alert.key}:${alert.at}`;

/** The alerts to show: the checks' alerts the user has not dismissed. */
export function currentCheckAlerts(state) {
  const dismissed = new Set(Array.isArray(state?.dismissed) ? state.dismissed : []);
  return checkAlerts(state).filter(alert => !dismissed.has(checkAlertId(alert)));
}

/** Dismissed ids that still name a current alert (the rest are dropped). */
export function pruneDismissed(state, dismissed = state?.dismissed) {
  const live = new Set(checkAlerts(state).map(checkAlertId));
  return [...new Set(Array.isArray(dismissed) ? dismissed : [])].filter(id => live.has(id));
}

/** Record that the user dismissed alert `id`, so a restart does not show it again. */
export async function dismissCheckAlert(store, id) {
  const state = store.read();
  if (typeof id !== 'string' || !checkAlerts(state).some(alert => checkAlertId(alert) === id)) return false;
  if ((state.dismissed || []).includes(id)) return true;
  await store.save({ ...state, dismissed: pruneDismissed(state, [...(state.dismissed || []), id]) });
  return true;
}

/** The bug-report section: what the last checks found, in a few lines. */
export function bigQueryChecksMarkdown(state) {
  const lines = [];
  const daily = state?.daily;
  if (!daily) lines.push('- Daily check: not run yet (it runs in the Job Search app).');
  else {
    const when = daily.ranAt ? new Date(daily.ranAt).toISOString() : 'never';
    if (daily.error) lines.push(`- Daily check: last attempt ${daily.attemptAt ? new Date(daily.attemptAt).toISOString() : '?'} failed: ${String(daily.error).slice(0, 200)}${daily.ranAt ? ` · last success ${when}` : ''}`);
    if (daily.ok || daily.ranAt) {
      const s = daily.summary || {};
      lines.push(`- Daily check ${when} (${checkedDaysText(daily)}, ${ANOMALY_MODEL}): ${(daily.anomalies || []).length} anomalies over ${daily.seriesChecked ?? 0} series; last ${SUMMARY_DAYS} days${s.from && s.to ? ` (${s.from}..${addDays(s.to, -1)})` : ''}: ${s.runs ?? 0} runs, ${s.failedRuns ?? 0} failed, ${s.keptListings ?? 0} kept, ${s.listingsSent ?? 0} sent, ${s.aiCalls ?? 0} AI calls $${s.aiCostUsd ?? 0}`);
      for (const item of (daily.anomalies || []).slice(0, 8)) lines.push(`  - ${item.app}${item.platform ? `/${item.platform}` : ''} ${item.metric} ${item.day}: ${item.value} (band ${item.lower}..${item.upper}, p ${item.probability})`);
    }
  }
  const cost = state?.cost;
  if (!cost) lines.push('- Cost check: not run yet (it runs in the Job Search app).');
  else {
    if (cost.error) lines.push(`- Cost check: last attempt ${cost.attemptAt ? new Date(cost.attemptAt).toISOString() : '?'} failed: ${String(cost.error).slice(0, 200)}`);
    if (cost.ok || cost.ranAt) {
      lines.push(`- Cost check ${new Date(cost.ranAt).toISOString()}: ${gib(cost.bytesBilled || 0)} billed since ${cost.monthStart} in this project (${((cost.share || 0) * 100).toFixed(2)}% of 1 TiB; pace ${gib(cost.projectedBytes || 0)}), ${cost.jobs || 0} jobs · top: ${(cost.top || []).map(item => `${item.tag}/${item.source} ${gib(item.bytesBilled)}`).join(', ') || 'none'}`);
    }
  }
  return `\n## BigQuery Checks\n${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------- state

/** A small JSON state at `filePath`: the last results of each check. */
export function createBigQueryChecksStore(filePath, { writeJson = null, warn = () => {} } = {}) {
  let state = null;
  let writes = Promise.resolve();
  const write = writeJson || (async (target, data) => {
    const temp = `${target}.${process.pid}.tmp`;
    await fs.promises.writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    await fs.promises.rename(temp, target);
  });
  return {
    read() {
      if (state) return state;
      try {
        const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        state = saved?.version === BIGQUERY_CHECKS_VERSION ? saved : { version: BIGQUERY_CHECKS_VERSION };
      } catch (error) {
        if (error?.code !== 'ENOENT') warn(`[bigquery-checks] could not read ${filePath}: ${error?.message || error}`);
        state = { version: BIGQUERY_CHECKS_VERSION };
      }
      return state;
    },
    save(next) {
      state = { ...next, version: BIGQUERY_CHECKS_VERSION };
      const snapshot = state;
      writes = writes.then(() => write(filePath, snapshot)).catch(error => warn(`[bigquery-checks] could not save: ${error?.message || error}`));
      return writes;
    },
    flush: () => writes,
  };
}

// ---------------------------------------------------------------- the checks

const errorText = error => String(error?.message || error).replace(/\s+/g, ' ').slice(0, 300);

/** The daily summary and the anomaly check. Throws on a query failure. */
export async function runDailyChecks({ client, now, timeZone, lastTargetTo = null }) {
  const table = client.tableRef(RUN_TELEMETRY_TABLE);
  // The 7 full local days before today: [today - 7, today).
  const today = localDay(now, timeZone);
  const summaryFrom = addDays(today, -SUMMARY_DAYS);
  const summary = await client.query({
    query: RUN_TELEMETRY_DAILY_SQL(table),
    params: { from: summaryFrom, to: today, tz: timeZone },
  });
  const windows = anomalyWindows({ now, timeZone, lastTargetTo });
  let anomaly = { rows: [], bytesProcessed: 0 };
  if (windows) {
    anomaly = await client.query({
      query: RUN_TELEMETRY_ANOMALY_SQL(table),
      params: { ...windows, tz: timeZone, minHistory: ANOMALY_MIN_HISTORY_DAYS },
    });
  }
  const read = readAnomalyRows(anomaly.rows);
  return {
    ok: true, error: null, ranAt: now, attemptAt: now,
    targetFrom: windows?.targetFrom ?? lastTargetTo, targetTo: windows?.targetTo ?? lastTargetTo, timeZone,
    summary: { ...readSummaryRows(summary.rows), from: summaryFrom, to: today },
    ...read,
    bytesProcessed: { summary: num(summary.bytesProcessed), anomalies: num(anomaly.bytesProcessed) },
  };
}

/** The weekly cost check. Throws on a query failure. */
export async function runCostCheck({ client, now }) {
  const { monthStart } = billingMonth(now);
  const result = await client.query({
    query: BIGQUERY_COST_SQL(),
    params: { monthStart, to: new Date(now + 60000).toISOString() },
  });
  return { ok: true, error: null, ranAt: now, attemptAt: now, ...readCostRow(result.rows?.[0], { now }), bytesProcessed: num(result.bytesProcessed) };
}

/**
 * Which checks are due at `now`, by local day (never by 24 h elapsed, so an
 * app opened a little earlier each day still checks each day). `retryAfterMs`
 * holds back a check whose last attempt failed that recently (0: retry now).
 */
export function checksDue(state, now, { timeZone = 'UTC', retryAfterMs = 0 } = {}) {
  const waiting = (check) => {
    const attempt = Number(check?.attemptAt) || 0;
    return Boolean(check?.error) && attempt > (Number(check?.ranAt) || 0) && now - attempt < retryAfterMs;
  };
  const lastTargetTo = Number(state?.daily?.ranAt) ? state.daily.targetTo ?? null : null;
  const daily = anomalyWindows({ now, timeZone, lastTargetTo }) !== null && !waiting(state?.daily);
  const lastCost = Number(state?.cost?.ranAt) || 0;
  const cost = (!lastCost || localDay(now, timeZone) >= addDays(localDay(lastCost, timeZone), COST_INTERVAL_DAYS)) && !waiting(state?.cost);
  return { daily, cost };
}

/**
 * Run each check that is due, save the results and return the new state. A
 * failed check keeps its last good result, records the error, and is retried
 * at the next start (or, while open, after `retryAfterMs`). Never throws.
 */
export async function runDueBigQueryChecks({ client, store, now = Date.now(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', retryAfterMs = 0, log = () => {} } = {}) {
  const state = { ...store.read() };
  const due = checksDue(state, now, { timeZone, retryAfterMs });
  if (!due.daily && !due.cost) return { state, ran: [] };
  const ran = [];
  if (due.daily) {
    try {
      state.daily = await runDailyChecks({ client, now, timeZone, lastTargetTo: state.daily?.targetTo ?? null });
      ran.push('daily');
      log(`[bigquery-checks] daily: ${state.daily.anomalies.length} anomalies over ${state.daily.seriesChecked} series (${checkedDaysText(state.daily)})`);
    } catch (error) {
      state.daily = { ...(state.daily || {}), ok: Boolean(state.daily?.ok), error: errorText(error), attemptAt: now };
      log(`[bigquery-checks] daily check failed: ${errorText(error)}`);
    }
  }
  if (due.cost) {
    try {
      state.cost = await runCostCheck({ client, now });
      ran.push('cost');
      log(`[bigquery-checks] cost: ${state.cost.bytesBilled} B billed since ${state.cost.monthStart} (${(state.cost.share * 100).toFixed(2)}% of 1 TiB)`);
    } catch (error) {
      state.cost = { ...(state.cost || {}), ok: Boolean(state.cost?.ok), error: errorText(error), attemptAt: now };
      log(`[bigquery-checks] cost check failed: ${errorText(error)}`);
    }
  }
  state.alerts = checkAlerts(state);
  // Read again: a dismissal may have been saved while the checks ran.
  state.dismissed = pruneDismissed(state, store.read().dismissed);
  await store.save(state);
  return { state: store.read(), ran };
}
