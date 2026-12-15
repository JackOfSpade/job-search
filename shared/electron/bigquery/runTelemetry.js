/**
 * One compact telemetry row per scrape run for the permanent BigQuery copy
 * (docs/bigquery-free-tier-report.md 4.5; docs/bigquery-storage-design.md,
 * "Run telemetry"). Counts, durations, fixed codes and ids only: never listing
 * text, preferences, a query string, a URL or warning evidence.
 *
 * A run is one search-jobs call: a fresh run and each resume of it are their
 * own rows (same run_id, `resume` true on the resume). The row is queued once,
 * when the call ends, through the shared outbox (free batch loads) into
 * `run_telemetry`. With the mirror off (tests, INFINITE_CANVAS_BIGQUERY=0)
 * nothing is written anywhere: this is a BigQuery-only record.
 *
 * AI calls are counted in this process between the run's start and end
 * (noteAiUsageForRunTelemetry, fed by the Claude task worker), so a call made
 * for another card in that window counts too; `ai_by_task` lets a reader tell
 * them apart.
 */
import { buildBigQueryRow, enqueueBigQueryRows, isBigQueryOutboxConfigured } from './bigQueryOutbox.js';

export const RUN_TELEMETRY_TABLE = 'run_telemetry';
export const RUN_TELEMETRY_SCHEMA_VERSION = 1;
const MAX_PLATFORMS = 24;
const MAX_KEYS = 40;
const CODE = /^[A-Za-z0-9_.:-]{1,80}$/;

// ---------------------------------------------------------------- AI tally (process-wide)

const aiTally = { calls: 0, costUsd: 0, byTask: new Map() };

/** The Claude task worker calls this for every usage row it records. Never throws. */
export function noteAiUsageForRunTelemetry(row) {
  try {
    const cost = Number(row?.costUsd);
    const spent = Number.isFinite(cost) && cost > 0 ? cost : 0;
    const task = typeof row?.task === 'string' && CODE.test(row.task) ? row.task : 'other';
    aiTally.calls += 1;
    aiTally.costUsd += spent;
    const entry = aiTally.byTask.get(task) || { calls: 0, costUsd: 0 };
    entry.calls += 1;
    entry.costUsd += spent;
    if (aiTally.byTask.size < 200 || aiTally.byTask.has(task)) aiTally.byTask.set(task, entry);
  } catch { /* counting never disturbs a task */ }
}

/** A copy of the running totals, to diff against later. */
export function aiUsageTally() {
  return { calls: aiTally.calls, costUsd: aiTally.costUsd, byTask: new Map([...aiTally.byTask].map(([task, entry]) => [task, { ...entry }])) };
}

/** What was spent between two tallies. */
export function aiUsageBetween(before, after = aiUsageTally()) {
  const byTask = {};
  for (const [task, entry] of after.byTask) {
    const prior = before?.byTask?.get(task) || { calls: 0, costUsd: 0 };
    const calls = entry.calls - prior.calls;
    if (calls > 0) byTask[task] = { calls, costUsd: roundUsd(entry.costUsd - prior.costUsd) };
  }
  return { calls: Math.max(0, after.calls - (before?.calls || 0)), costUsd: roundUsd(after.costUsd - (before?.costUsd || 0)), byTask };
}

const roundUsd = value => Math.max(0, Math.round(Number(value) * 1e6) / 1e6) || 0;

// ---------------------------------------------------------------- the row

const count = value => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Math.max(0, Math.trunc(Number(value))) : 0);
const countOrNull = value => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Math.max(0, Math.trunc(Number(value))));
const code = value => (typeof value === 'string' && CODE.test(value) ? value : null);
const stamp = (value) => {
  const time = typeof value === 'number' ? value : Date.parse(value ?? '');
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : null;
};
const object = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const sum = (list, pick) => list.reduce((total, item) => total + count(pick(item)), 0);
const TERMINAL = new Set(['done', 'error', 'skipped']);

/** The funnel's drops by reason, from the search receipt (jobsTelemetry.search). */
export function runDropsOf(search) {
  const s = object(search);
  const drops = {
    relevance: s.relevanceDropped,
    countryScope: s.countryScopeDropped,
    platformDuplicate: s.platformDuplicateDropped,
    platformCap: s.platformCapDropped,
    age: s.ageDropped,
    role: s.roleDropped,
    history: s.historyDropped,
    finalDedup: s.finalDedupDropped,
    officialDedup: s.officialDedupDropped,
    boardClosed: s.boardClosedDropped,
    descriptionEvidence: object(s.descriptionEvidenceDropped).total,
    language: s.languageDropped,
  };
  return Object.fromEntries(Object.entries(drops).filter(([, value]) => countOrNull(value) !== null).map(([reason, value]) => [reason, count(value)]));
}

/**
 * Per-platform counts from the run's parts. Every input is optional:
 *   search      jobsTelemetry.search (bySource)
 *   savings     coordinatorSavings summary (platforms: results pages, detail loads)
 *   archive     listing-archive summary (detailReuse.platforms)
 *   coverage    coverage-run summary (platforms)
 *   sourceEvents jobsTelemetry.sourceEvents (status trail, t = ms since run start)
 */
export function runPlatformStats({ platformIds = [], search = null, savings = null, archive = null, coverage = null, sourceEvents = null } = {}) {
  const bySource = object(object(search).bySource);
  const pages = object(object(savings).platforms);
  const reuse = object(object(object(archive).detailReuse).platforms);
  const claims = object(object(coverage).platforms);
  const skips = object(object(archive).claimsSkipped);
  const events = object(sourceEvents);
  const ids = [...new Set([...(Array.isArray(platformIds) ? platformIds : []), ...Object.keys(bySource), ...Object.keys(pages), ...Object.keys(reuse), ...Object.keys(claims), ...Object.keys(skips), ...Object.keys(events)])]
    .filter(id => code(id)).sort().slice(0, MAX_PLATFORMS);
  const out = {};
  for (const id of ids) {
    const source = object(bySource[id]);
    const page = object(pages[id]);
    const hits = object(reuse[id]);
    const claim = object(claims[id]);
    const trail = Array.isArray(events[id]) ? events[id] : [];
    const last = trail.at(-1) || null;
    const entry = {
      listings: countOrNull(source.count),
      unique: countOrNull(source.unique),
      pagesWalked: countOrNull(source.pagesWalked),
      resultsPages: countOrNull(page.resultsPagesActual),
      detailLoads: countOrNull(page.detailActual),
      // Hours of postings this platform's walk reached back, for cost per new listing against the rescrape interval.
      windowHours: countOrNull(page.windowHours),
      windowDropped: countOrNull(source.windowDropped),
      alreadyReadSkipped: countOrNull(source.alreadyReadSkipped),
      readElsewhereSkipped: countOrNull(source.readElsewhereSkipped),
      shownElsewhereDropped: countOrNull(source.shownElsewhereDropped),
      officialPostingSkipped: countOrNull(source.officialPostingSkipped),
      healthFailures: Array.isArray(source.healthFailures) ? source.healthFailures.length : null,
      warning: code(object(source.warning).code),
      archiveLookups: countOrNull(hits.lookups),
      archiveHits: countOrNull(hits.hits),
      archiveServed: countOrNull(hits.servedKept),
      archiveAudits: countOrNull(hits.audits),
      archiveAuditMismatches: countOrNull(hits.auditMismatches),
      coveragePairs: countOrNull(claim.pairs),
      coverageClaims: countOrNull(claim.claims),
      coverageLowered: claim.lowered === undefined ? null : claim.lowered === true,
      status: code(last?.status),
      // Milliseconds from the run's start to the platform's last terminal status.
      doneMs: last && TERMINAL.has(last.status) ? countOrNull(last.lastT ?? last.t) : null,
    };
    const skipReasons = Object.fromEntries(Object.entries(object(skips[id]))
      .filter(([reason, n]) => typeof reason === 'string' && reason && Number.isFinite(n) && n > 0).slice(0, MAX_KEYS)
      .map(([reason, n]) => [reason.slice(0, 80), Math.floor(n)]));
    if (Object.keys(skipReasons).length) entry.claimsSkipped = skipReasons;
    out[id] = Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== null));
  }
  return out;
}

/** Warning counts by fixed code, and how many gate the run. */
export function runWarningCounts(warnings) {
  const list = (Array.isArray(warnings) ? warnings : []).filter(item => item && typeof item === 'object');
  const codes = {};
  for (const warning of list) {
    const name = code(warning.code) || 'unknown';
    if (codes[name] !== undefined || Object.keys(codes).length < MAX_KEYS) codes[name] = (codes[name] || 0) + 1;
  }
  const blocking = list.filter(warning => warning.severity === 'block' || warning.severity === 'paste' || warning.code === 'linkedin-rate-limited').length;
  return { total: list.length, blocking, codes };
}

/**
 * The run_telemetry row for one finished search-jobs call. `summary`:
 *   runId, runOrigin, resume, endPhase, failed, startedAt, endedAt, members,
 *   queries, platformIds, completedSourceIds, unfinishedSourceIds, search,
 *   savings, archive, coverage, stream (listing-stream counts), sourceEvents,
 *   warnings, ai ({ calls, costUsd, byTask }).
 */
export function runTelemetryRow(summary, { app } = {}) {
  const s = object(summary);
  const search = object(s.search);
  const platforms = runPlatformStats(s);
  const list = Object.values(platforms);
  const archive = object(s.archive);
  const coverage = object(s.coverage);
  const stream = object(s.stream);
  const ai = object(s.ai);
  const warnings = runWarningCounts(s.warnings);
  const startedAt = stamp(s.startedAt);
  const endedAt = stamp(s.endedAt) || new Date().toISOString();
  const platformIds = Array.isArray(s.platformIds) ? s.platformIds.filter(code) : Object.keys(platforms);
  const runId = typeof s.runId === 'string' && s.runId ? s.runId.slice(0, 200) : null;
  const columns = {
    schema_version: RUN_TELEMETRY_SCHEMA_VERSION,
    run_id: runId,
    run_origin: code(s.runOrigin),
    resume: s.resume === true,
    end_phase: code(s.endPhase),
    failed: s.failed === true,
    started_at: startedAt,
    duration_ms: startedAt ? Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)) : null,
    members: countOrNull(s.members),
    queries: countOrNull(s.queries ?? search.queries),
    platforms: platformIds.length,
    platforms_completed: Array.isArray(s.completedSourceIds) ? s.completedSourceIds.length : null,
    platforms_unfinished: Array.isArray(s.unfinishedSourceIds) ? s.unfinishedSourceIds.length : null,
    results_pages: sum(list, item => item.resultsPages),
    detail_loads: sum(list, item => item.detailLoads),
    archive_snapshot_rows: countOrNull(archive.snapshotRows),
    archive_lookups: sum(list, item => item.archiveLookups),
    archive_hits: sum(list, item => item.archiveHits),
    archive_served: sum(list, item => item.archiveServed),
    archive_audits: sum(list, item => item.archiveAudits),
    archive_audit_mismatches: sum(list, item => item.archiveAuditMismatches),
    archive_written: countOrNull(object(archive.written).queued),
    coverage_pairs: sum(list, item => item.coveragePairs),
    coverage_claims: sum(list, item => item.coverageClaims),
    coverage_lowered: list.filter(item => item.coverageLowered === true).length,
    coverage_ms: countOrNull(coverage.ms),
    raw_listings: countOrNull(search.raw),
    kept_listings: countOrNull(search.kept),
    listings_sent: countOrNull(stream.listings),
    listing_updates_sent: countOrNull(stream.updates),
    ai_calls: count(ai.calls),
    ai_cost_usd: roundUsd(ai.costUsd),
    warnings: warnings.total,
    blocking_warnings: warnings.blocking,
    drops: runDropsOf(search),
    send_drops: Object.fromEntries(['outsideCountry', 'beforeWindow', 'repeated', 'overLimit', 'unreadable']
      .filter(name => countOrNull(stream[name]) !== null).map(name => [name, count(stream[name])])),
    platform_stats: platforms,
    ai_by_task: object(ai.byTask),
    warning_codes: warnings.codes,
  };
  return buildBigQueryRow(RUN_TELEMETRY_TABLE, {
    // One row per search-jobs call: a resume of the same run starts later.
    identity: { runId, startedAt, resume: s.resume === true },
    recordedAt: endedAt,
    app,
    columns,
  });
}

/** Queue one run's row. Returns 1 when queued; never throws, never waits. */
export function mirrorRunTelemetry(summary) {
  if (!isBigQueryOutboxConfigured()) return 0;
  try { return enqueueBigQueryRows(RUN_TELEMETRY_TABLE, [runTelemetryRow(summary)]); } catch { return 0; }
}

/**
 * The collector a search-jobs call holds: started at the call's start, given
 * getters for its parts as they exist (`attach`), final values (`note`), and
 * finished once (`finish`). Each getter is read in a try, so a part the call
 * never reached is simply absent.
 */
export function startRunTelemetry({ now = Date.now, mirror = mirrorRunTelemetry, logger = null } = {}) {
  const startedAt = now();
  const aiBefore = aiUsageTally();
  const getters = {};
  const values = {};
  let finished = false;
  const read = (name) => {
    if (Object.prototype.hasOwnProperty.call(values, name)) return values[name];
    try { return typeof getters[name] === 'function' ? getters[name]() : undefined; } catch { return undefined; }
  };
  return {
    startedAt,
    /** True once the run reached collection: only those calls write a row. */
    get attached() { return Object.keys(getters).length > 0; },
    attach(parts) { for (const [name, getter] of Object.entries(object(parts))) if (typeof getter === 'function') getters[name] = getter; },
    note(parts) { Object.assign(values, object(parts)); },
    /** Queue the row (once). Returns what was queued (1) or 0. */
    finish(final = {}) {
      if (finished || Object.keys(getters).length === 0) return 0;
      finished = true;
      try {
        const names = ['runId', 'runOrigin', 'members', 'queries', 'platformIds', 'completedSourceIds', 'unfinishedSourceIds', 'search', 'savings', 'archive', 'coverage', 'stream', 'sourceEvents', 'warnings'];
        const summary = { ...Object.fromEntries(names.map(name => [name, read(name)])), ...object(final), startedAt, endedAt: now(), ai: aiUsageBetween(aiBefore) };
        try {
          if (typeof logger?.info === 'function') {
            const archive = object(summary.archive);
            const skipped = Object.entries(object(archive.claimsSkipped))
              .map(([platform, reasons]) => `${platform}: ${Object.entries(object(reasons)).map(([reason, n]) => `${reason}=${n}`).join(',')}`)
              .join('; ');
            logger.info(`[archive-coverage] claims written=${count(object(archive.written).claims)} skipped={${skipped}}`);
          }
        } catch { /* logging never blocks the row */ }
        return mirror(summary) || 0;
      } catch { return 0; }
    },
  };
}

// ---------------------------------------------------------------- reads (reports; no runtime reader)

/**
 * Daily per-app totals over [@from, @to) (ISO days), for the scheduled summary
 * and anomaly checks (docs/bigquery-free-tier-report.md 4.6). Base table,
 * partition filter before the QUALIFY; no *_dedup view. Every column is in
 * the run's dedup identity or constant within it, so `app` may sit inside.
 */
export const RUN_TELEMETRY_DAILY_SQL = table => `-- run_telemetry:daily
SELECT DATE(recorded_at, @tz) AS day, app, COUNT(*) AS runs, COUNTIF(failed) AS failed_runs,
  SUM(results_pages) AS results_pages, SUM(detail_loads) AS detail_loads,
  SUM(archive_hits) AS archive_hits, SUM(archive_served) AS archive_served, SUM(archive_audits) AS archive_audits,
  SUM(raw_listings) AS raw_listings, SUM(kept_listings) AS kept_listings, SUM(listings_sent) AS listings_sent,
  SUM(ai_calls) AS ai_calls, SUM(ai_cost_usd) AS ai_cost_usd, SUM(warnings) AS warnings,
  APPROX_QUANTILES(duration_ms, 2)[OFFSET(1)] AS median_duration_ms
FROM (
  SELECT recorded_at, app, failed, results_pages, detail_loads, archive_hits, archive_served, archive_audits,
    raw_listings, kept_listings, listings_sent, ai_calls, ai_cost_usd, warnings, duration_ms
  FROM ${table}
  WHERE recorded_at >= TIMESTAMP(@from, @tz) AND recorded_at < TIMESTAMP(@to, @tz)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1)
GROUP BY day, app
ORDER BY day, app`;

/** Daily totals for a date range (days in `tz`, UTC unless given); `client` is a bigQueryClient (dry-run capable). */
export async function queryRunTelemetryDaily({ from, to, tz = 'UTC', client = null, dryRun = false } = {}) {
  const bq = client || (await import('./bigQueryClient.js')).getBigQueryClient();
  return bq.query({ query: RUN_TELEMETRY_DAILY_SQL(bq.tableRef(RUN_TELEMETRY_TABLE)), params: { from: String(from), to: String(to), tz: String(tz) }, dryRun });
}
