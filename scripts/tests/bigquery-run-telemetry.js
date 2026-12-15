// Per-run telemetry row (docs/bigquery-free-tier-report.md 4.5;
// shared/electron/bigquery/runTelemetry.js): one counts-only row per
// search-jobs call, queued once at its end into run_telemetry.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withWalkWindowHours } from '../../apps/job-search/electron/ipc/jobs/coordinatorSavings.js';
import { configureBigQueryOutbox, flushBigQueryBuffer } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { BIGQUERY_TABLES } from '../../shared/electron/bigquery/bigQueryTables.js';
import {
  RUN_TELEMETRY_DAILY_SQL, RUN_TELEMETRY_TABLE, aiUsageBetween, aiUsageTally, mirrorRunTelemetry, noteAiUsageForRunTelemetry,
  queryRunTelemetryDaily, runDropsOf, runPlatformStats, runTelemetryRow, runWarningCounts, startRunTelemetry,
} from '../../shared/electron/bigquery/runTelemetry.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECRET_TEXT = 'Senior Widget Engineer at Acme https://example.com/job?id=1';

// A run's parts as the search handler holds them, with text the row must never carry.
function sampleSummary() {
  return {
    runId: 'coord-1-1800000000000',
    runOrigin: 'initial',
    resume: false,
    endPhase: 'completed',
    failed: false,
    startedAt: 1800000000000,
    endedAt: 1800000600000,
    members: 2,
    queries: 3,
    platformIds: ['glassdoor', 'indeed', 'linkedin'],
    completedSourceIds: ['glassdoor', 'indeed'],
    unfinishedSourceIds: ['linkedin'],
    search: {
      runId: 'coord-1-1800000000000', queries: 3, queryStrings: [SECRET_TEXT], raw: 120, kept: 40,
      relevanceDropped: 10, countryScopeDropped: 2, platformDuplicateDropped: 5, platformCapDropped: 0, ageDropped: 7,
      roleDropped: 30, roleDroppedSamples: [{ title: SECRET_TEXT }], historyDropped: 20, historyDropSamples: [SECRET_TEXT],
      finalDedupDropped: 4, officialDedupDropped: 1, languageDropped: 1,
      descriptionEvidenceDropped: { total: 0, samples: [SECRET_TEXT] },
      bySource: {
        glassdoor: { count: 50, unique: 45, pagesWalked: 4, windowDropped: 3, warning: null },
        indeed: { count: 60, unique: 55, healthFailures: [{ field: 'company', rows: 60, missing: 30 }], warning: { code: 'source-health', severity: 'warn', evidence: SECRET_TEXT } },
        linkedin: { count: 10, unique: 10, warning: { code: 'linkedin-rate-limited', severity: 'warn', evidence: SECRET_TEXT } },
      },
    },
    savings: { platforms: { glassdoor: { resultsPagesActual: 4, detailActual: 30 }, indeed: { resultsPagesActual: 5, detailActual: 40 }, linkedin: { resultsPagesActual: 2, detailActual: 0 } } },
    archive: {
      snapshotRows: 900, written: { queued: 70 },
      detailReuse: { platforms: { glassdoor: { lookups: 30, hits: 12, servedKept: 10, audits: 2, auditMismatches: 1, missReasons: { stale: 3 } } } },
      evidence: { e2: { [SECRET_TEXT]: 1 } },
    },
    coverage: { ms: 120, platforms: { glassdoor: { pairs: 6, claims: 2, lowered: true }, indeed: { pairs: 6, claims: 0, lowered: false } } },
    stream: { listings: 38, updates: 2, outsideCountry: 1, beforeWindow: 0, repeated: 3, overLimit: 0, unreadable: 0 },
    sourceEvents: {
      glassdoor: [{ t: 1000, status: 'searching' }, { t: 300000, status: 'done', detail: SECRET_TEXT }],
      indeed: [{ t: 2000, status: 'done', lastT: 400000 }],
      linkedin: [{ t: 0, status: 'searching' }],
    },
    warnings: [
      { sourceId: 'linkedin', code: 'linkedin-rate-limited', severity: 'warn', evidence: SECRET_TEXT, url: 'https://example.com/x' },
      { sourceId: 'indeed', code: 'source-health', severity: 'warn', evidence: SECRET_TEXT },
      { sourceId: 'glassdoor', code: 'captcha', severity: 'block' },
    ],
    ai: { calls: 5, costUsd: 0.123456789, byTask: { 'job-role-screen': { calls: 5, costUsd: 0.123457 } } },
  };
}

export default [{
  name: 'run telemetry: per-platform claimsSkipped lands in platform_stats only when non-empty, and finish logs it once',
  run() {
    configureBigQueryOutbox({ root: null });
    const summary = sampleSummary();
    summary.archive = { ...summary.archive, written: { queued: 70, claims: 1 }, claimsSkipped: { linkedin: { 'sightings-dropped': 2, errors: 1 }, indeed: {} } };
    const stats = runPlatformStats(summary);
    assert.deepEqual(stats.linkedin.claimsSkipped, { 'sightings-dropped': 2, errors: 1 });
    assert.equal(stats.indeed.claimsSkipped, undefined, 'an empty map is left out');
    assert.equal(stats.glassdoor.claimsSkipped, undefined);
    assert.deepEqual(runTelemetryRow(summary).platform_stats.linkedin.claimsSkipped, { 'sightings-dropped': 2, errors: 1 });
    const lines = [];
    const collector = startRunTelemetry({ mirror: () => 1, logger: { info: line => lines.push(line) } });
    collector.attach({ archive: () => summary.archive });
    assert.equal(collector.finish(), 1);
    collector.finish();
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes('claims written=1') && lines[0].includes('linkedin: sightings-dropped=2,errors=1'), lines[0]);
  },
}, {
  name: 'run telemetry: the row holds the run counts in the table schema, and no listing text',
  run() {
    configureBigQueryOutbox({ root: null });
    const row = runTelemetryRow(sampleSummary(), { app: 'job-search' });
    const known = new Set(BIGQUERY_TABLES[RUN_TELEMETRY_TABLE].fields.map(field => field.name));
    for (const name of Object.keys(row)) assert.ok(known.has(name), `${name} is a run_telemetry column`);
    for (const field of BIGQUERY_TABLES[RUN_TELEMETRY_TABLE].fields.filter(item => item.mode === 'REQUIRED')) assert.ok(row[field.name] != null, `${field.name} is set`);
    assert.equal(row.recorded_at, new Date(1800000600000).toISOString(), 'partitioned on the run end');
    assert.equal(row.started_at, new Date(1800000000000).toISOString());
    assert.equal(row.duration_ms, 600000);
    assert.equal(row.app, 'job-search');
    assert.equal(row.schema_version, 1);
    assert.deepEqual([row.members, row.queries, row.platforms, row.platforms_completed, row.platforms_unfinished], [2, 3, 3, 2, 1]);
    assert.deepEqual([row.results_pages, row.detail_loads], [11, 70]);
    assert.deepEqual([row.archive_snapshot_rows, row.archive_lookups, row.archive_hits, row.archive_served, row.archive_audits, row.archive_audit_mismatches, row.archive_written], [900, 30, 12, 10, 2, 1, 70]);
    assert.deepEqual([row.coverage_pairs, row.coverage_claims, row.coverage_lowered, row.coverage_ms], [12, 2, 1, 120]);
    assert.deepEqual([row.raw_listings, row.kept_listings, row.listings_sent, row.listing_updates_sent], [120, 40, 38, 2]);
    assert.deepEqual([row.ai_calls, row.ai_cost_usd], [5, 0.123457]);
    assert.deepEqual([row.warnings, row.blocking_warnings], [3, 2], 'a block and the LinkedIn rate limit gate the run');
    assert.deepEqual(row.warning_codes, { 'linkedin-rate-limited': 1, 'source-health': 1, captcha: 1 });
    assert.deepEqual(row.drops, { relevance: 10, countryScope: 2, platformDuplicate: 5, platformCap: 0, age: 7, role: 30, history: 20, finalDedup: 4, officialDedup: 1, descriptionEvidence: 0, language: 1 });
    assert.deepEqual(row.send_drops, { outsideCountry: 1, beforeWindow: 0, repeated: 3, overLimit: 0, unreadable: 0 });
    assert.deepEqual(row.platform_stats.glassdoor, {
      listings: 50, unique: 45, pagesWalked: 4, resultsPages: 4, detailLoads: 30, windowDropped: 3,
      archiveLookups: 30, archiveHits: 12, archiveServed: 10, archiveAudits: 2, archiveAuditMismatches: 1,
      coveragePairs: 6, coverageClaims: 2, coverageLowered: true, status: 'done', doneMs: 300000,
    });
    assert.equal(row.platform_stats.indeed.doneMs, 400000, 'a folded terminal status ends at its last repeat');
    assert.equal(row.platform_stats.indeed.healthFailures, 1);
    assert.equal(row.platform_stats.linkedin.doneMs, undefined, 'an unfinished platform has no end time');
    const text = JSON.stringify(row);
    for (const fragment of ['Widget', 'Acme', 'example.com', 'evidence', 'samples', 'queryStrings', 'missReasons']) {
      assert.ok(!text.includes(fragment), `the row carries no ${fragment}`);
    }
    assert.ok(text.length < 4096, `a few KB per run (${text.length} B)`);
  },
}, {
  name: 'run telemetry: the same call is one key; a resume of the run is its own row',
  run() {
    const first = runTelemetryRow(sampleSummary());
    assert.equal(runTelemetryRow(sampleSummary()).dedup_key, first.dedup_key);
    const resumed = runTelemetryRow({ ...sampleSummary(), resume: true, runOrigin: 'crash-resume', startedAt: 1800000900000, endedAt: 1800001000000 });
    assert.notEqual(resumed.dedup_key, first.dedup_key);
    assert.equal(resumed.resume, true);
    assert.equal(resumed.run_origin, 'crash-resume');
  },
}, {
  name: 'run telemetry: missing parts give nulls and zeros, never a throw',
  run() {
    const row = runTelemetryRow({ runId: 'r', endPhase: 'failed', failed: true });
    assert.equal(row.failed, true);
    assert.equal(row.end_phase, 'failed');
    assert.deepEqual([row.raw_listings, row.listings_sent, row.duration_ms, row.platforms_completed], [null, null, null, null]);
    assert.deepEqual([row.results_pages, row.ai_calls, row.platforms], [0, 0, 0]);
    assert.deepEqual(runDropsOf(null), {});
    assert.deepEqual(runPlatformStats({}), {});
    assert.deepEqual(runWarningCounts(undefined), { total: 0, blocking: 0, codes: {} });
    assert.equal(runTelemetryRow({ endPhase: 'has spaces and https://x' }).end_phase, null, 'only fixed codes are kept');
  },
}, {
  name: 'run telemetry: the collector writes once, only for a call that reached collection, with the AI spent since its start',
  run() {
    const sent = [];
    let clock = 1800000000000;
    noteAiUsageForRunTelemetry({ task: 'job-role-screen', costUsd: 9 });
    const idle = startRunTelemetry({ now: () => clock, mirror: summary => { sent.push(summary); return 1; } });
    assert.equal(idle.finish({ endPhase: 'superseded' }), 0, 'a refused call writes nothing');
    assert.equal(sent.length, 0);

    const collector = startRunTelemetry({ now: () => clock, mirror: summary => { sent.push(summary); return 1; } });
    noteAiUsageForRunTelemetry({ task: 'job-role-screen', costUsd: 0.25 });
    noteAiUsageForRunTelemetry({ task: 'job-role-screen', costUsd: 0.5 });
    noteAiUsageForRunTelemetry({ task: 'not a fixed code!', costUsd: 'x' });
    let later = null;
    collector.attach({
      runId: () => 'run-1', queries: () => 3, stream: () => ({ listings: 4 }),
      // A part the call never reached (a `let` still in its temporal dead zone) is just absent.
      warnings: () => later.length,
    });
    later = undefined;
    collector.note({ completedSourceIds: ['indeed'] });
    clock += 5000;
    assert.equal(collector.finish({ endPhase: 'completed', resume: false }), 1);
    assert.equal(collector.finish({ endPhase: 'completed' }), 0, 'once only');
    assert.equal(sent.length, 1);
    const [summary] = sent;
    assert.equal(summary.runId, 'run-1');
    assert.equal(summary.warnings, undefined);
    assert.deepEqual(summary.completedSourceIds, ['indeed']);
    assert.equal(summary.endedAt - summary.startedAt, 5000);
    assert.equal(summary.ai.calls, 3, 'only calls after the run started');
    assert.equal(summary.ai.costUsd, 0.75);
    assert.deepEqual(summary.ai.byTask, { 'job-role-screen': { calls: 2, costUsd: 0.75 }, other: { calls: 1, costUsd: 0 } });
    const before = aiUsageTally();
    assert.deepEqual(aiUsageBetween(before), { calls: 0, costUsd: 0, byTask: {} });
  },
}, {
  name: 'run telemetry: the mirror queues one row through the outbox into run_telemetry, and nothing with the mirror off',
  async run() {
    configureBigQueryOutbox({ root: null });
    assert.equal(mirrorRunTelemetry(sampleSummary()), 0, 'mirror off: nothing is written anywhere');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-run-telemetry-'));
    try {
      configureBigQueryOutbox({ root: dir, app: 'job-search' });
      assert.equal(mirrorRunTelemetry(sampleSummary()), 1);
      assert.equal(mirrorRunTelemetry(sampleSummary()), 0, 'the same run is queued once');
      assert.equal(await flushBigQueryBuffer(), 1);
      const open = path.join(dir, 'bigquery-outbox', 'open');
      assert.deepEqual(fs.readdirSync(open).filter(name => name.endsWith('.ndjson')), [`${RUN_TELEMETRY_TABLE}.ndjson`]);
      const lines = fs.readFileSync(path.join(open, `${RUN_TELEMETRY_TABLE}.ndjson`), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
      assert.equal(lines.length, 1);
      assert.equal(lines[0].run_id, 'coord-1-1800000000000');
      assert.equal(lines[0].app, 'job-search');
      assert.equal(lines[0].listings_sent, 38);
    } finally {
      configureBigQueryOutbox({ root: null });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'run telemetry: the table is day-partitioned and clustered on its own columns; the daily read filters the partition before the QUALIFY',
  async run() {
    const spec = BIGQUERY_TABLES[RUN_TELEMETRY_TABLE];
    assert.deepEqual(spec.clustering, ['app', 'end_phase']);
    assert.ok(spec.clustering.every(name => spec.fields.some(field => field.name === name)));
    const sql = RUN_TELEMETRY_DAILY_SQL('`p.d.run_telemetry`');
    const at = sql.indexOf('QUALIFY');
    assert.ok(at > 0 && sql.slice(0, at).includes('recorded_at >= TIMESTAMP(@from, @tz)'), 'the partition filter prunes before the dedup');
    assert.ok(!/_dedup\b/.test(sql), 'no *_dedup view');
    assert.ok(!/SELECT \*/.test(sql), 'names its columns');
    const calls = [];
    const client = { tableRef: name => `\`p.d.${name}\``, query: async (options) => { calls.push(options); return { rows: [], bytesProcessed: 0 }; } };
    await queryRunTelemetryDaily({ from: '2026-11-01', to: '2026-12-01', client, dryRun: true });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, { from: '2026-11-01', to: '2026-12-01', tz: 'UTC' });
    assert.equal(calls[0].dryRun, true);
    assert.ok(calls[0].query.includes('`p.d.run_telemetry`'));
  },
}, {
  name: 'run telemetry: search-jobs finishes its row in the finally, and the Claude worker feeds the AI tally',
  run() {
    const handlers = fs.readFileSync(path.join(REPO, 'apps/job-search/electron/ipc/jobs/searchHandlers.js'), 'utf8');
    assert.ok(handlers.includes('const runTelemetry = startRunTelemetry({ logger });'));
    const finallyAt = handlers.lastIndexOf('} finally {');
    assert.ok(handlers.indexOf('runTelemetry.finish(', finallyAt) > finallyAt, 'the row is written as the call ends, however it ends');
    const worker = fs.readFileSync(path.join(REPO, 'shared/electron/ipc/claudeTaskWorker.js'), 'utf8');
    assert.ok(/recordUsage: \(row\) => \{\s*\/\/[^\n]*\n\s*noteAiUsageForRunTelemetry\(row\);/.test(worker));
  },
}, {
  name: 'run telemetry: each platform records the hours its walk reached back, so cost per new listing can be compared across rescrape intervals',
  run() {
    const HOUR = 3600000;
    const runStart = 1800000000000;
    const savings = withWalkWindowHours(
      { platforms: { glassdoor: { resultsPagesActual: 4, detailActual: 30 }, linkedin: { resultsPagesActual: 2, detailActual: 0 }, dice: { resultsPagesActual: 1, detailActual: 0 } } },
      id => ({ glassdoor: runStart - 25 * HOUR, linkedin: runStart - 49.4 * HOUR, dice: runStart + HOUR })[id],
      runStart,
    );
    assert.equal(savings.platforms.glassdoor.windowHours, 25);
    assert.equal(savings.platforms.linkedin.windowHours, 49);
    assert.equal(Object.hasOwn(savings.platforms.dice, 'windowHours'), false, 'a window starting after the run has no hours');
    const stats = runPlatformStats({ platformIds: ['glassdoor', 'linkedin'], savings });
    assert.equal(stats.glassdoor.windowHours, 25);
    assert.equal(stats.glassdoor.detailLoads, 30);
    assert.equal(stats.linkedin.windowHours, 49);
    assert.equal(withWalkWindowHours(null, () => 0, runStart), null);
    assert.equal(runPlatformStats({ platformIds: ['glassdoor'], savings: { platforms: { glassdoor: { resultsPagesActual: 4 } } } }).glassdoor.windowHours, undefined);
  },
}];
