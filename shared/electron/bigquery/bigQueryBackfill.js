/**
 * One-time backfill: queue every existing local record of the "disk +
 * BigQuery" stores into the outbox, through the same adapters the live hooks
 * use (so a backfilled row and a live row of the same record share a
 * dedup_key). Run by scripts/bigquery-backfill.mjs; safe to run again.
 */
import fs from 'node:fs';
import path from 'node:path';
import { enqueueBigQueryRows, flushBigQueryBuffer, updateBigQueryOutboxState } from './bigQueryOutbox.js';
import { fileRows, jobsHistoryRows, listingStreamRows } from './bigQueryMirror.js';
import {
  BIGQUERY_STORES,
  aiReplaySampleEntries,
  applicationEditEntries,
  boardListingEntries,
  careerImportEntries,
  coordinatorEntries,
  glassdoorLocIdEntries,
  logLineEntries,
  officialPostingRecordEntries,
  researchCacheEntries,
  roleScreenVerdictEntries,
} from './bigQueryStoreHooks.js';
import { storeRecordRows } from './bigQueryMirror.js';

const readJson = async (file) => { try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return null; } };
const exists = file => fs.promises.stat(file).then(() => true, () => false);
const isBackupName = name => /\.(bak|before|backup|merged)|\.bak-|before-|backup-|unseen-history-backup|\.tmp$|\.lock$/i.test(name);

async function listFiles(dir, { recursive = false } = {}) {
  const out = [];
  const walk = async (current) => {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (recursive) await walk(full); }
      else if (entry.isFile()) out.push(full);
    }
  };
  await walk(dir);
  return out.sort();
}

function jsonlLines(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a torn line */ }
  }
  return out;
}

export async function runBigQueryBackfill({ sharedRoot, userDataDirs = [], canvasDirs = [], aiTestRunsDirs = [], log = () => {} } = {}) {
  const counts = {};
  const add = (table, rows) => {
    const queued = enqueueBigQueryRows(table, rows);
    counts[table] = (counts[table] || 0) + queued;
    return queued;
  };
  const records = (store, entries, sourcePath) => add('records', storeRecordRows(store, entries, { sourcePath, app: 'backfill' }));
  const file = async (store, abs, relPath) => {
    const stat = await fs.promises.stat(abs).catch(() => null);
    if (!stat?.isFile()) return;
    add('files', fileRows(store, relPath, await fs.promises.readFile(abs), { modifiedAt: stat.mtimeMs, app: 'backfill' }));
    await flushBigQueryBuffer();
  };

  // Job streams (day files are pruned after 30 days locally; BigQuery keeps them).
  if (sharedRoot) {
    const streamsRoot = path.join(sharedRoot, 'job-streams');
    for (const dir of await fs.promises.readdir(streamsRoot).catch(() => [])) {
      const meta = await readJson(path.join(streamsRoot, dir, 'stream.json'));
      const streamId = meta?.streamId || dir;
      for (const day of (await listFiles(path.join(streamsRoot, dir))).filter(name => name.endsWith('.jsonl'))) {
        const lines = jsonlLines(await fs.promises.readFile(day, 'utf8'));
        for (let i = 0; i < lines.length; i += 2000) {
          add('listing_events', listingStreamRows(streamId, lines.slice(i, i + 2000), { app: 'backfill' }));
          await flushBigQueryBuffer();
        }
        log(`job-streams ${dir}/${path.basename(day)}: ${lines.length} lines`);
      }
    }
    for (const name of ['jobs.jobs-history.csv', 'jobs.jobs-history.v2.csv']) {
      const csv = path.join(sharedRoot, name);
      if (await exists(csv)) add('jobs_history', jobsHistoryRows(name, await fs.promises.readFile(csv, 'utf8'), { app: 'backfill' }));
    }
    await flushBigQueryBuffer();
  }

  // Stores that may sit in the shared root or (older) in each app's userData.
  const roots = [sharedRoot, ...userDataDirs].filter(Boolean);
  for (const root of roots) {
    for (const name of await fs.promises.readdir(root).catch(() => [])) {
      if (!name.startsWith('job-role-screen-verdicts.json')) continue;
      const doc = await readJson(path.join(root, name));
      if (doc?.entries) records(BIGQUERY_STORES.roleScreenVerdicts, roleScreenVerdictEntries(doc.entries), 'job-role-screen-verdicts.json');
    }
    const research = await readJson(path.join(root, 'company-research-cache.json'));
    if (research?.entries) records(BIGQUERY_STORES.researchCache, researchCacheEntries(research.entries), 'company-research-cache.json');
    const coordinators = await readJson(path.join(root, 'job-coordinators.json'));
    if (coordinators) records(BIGQUERY_STORES.coordinators, coordinatorEntries(coordinators), 'job-coordinators.json');
    for (const snapshot of await listFiles(path.join(root, 'career-snapshot-store', 'career-snapshots'))) {
      if (snapshot.endsWith('.json') && !path.basename(snapshot).startsWith('.')) await file(BIGQUERY_STORES.careerSnapshots, snapshot, path.basename(snapshot));
    }
    await flushBigQueryBuffer();
  }

  // Per-app userData stores.
  for (const root of userDataDirs) {
    const usage = path.join(root, 'claude-task-usage.jsonl');
    if (await exists(usage)) {
      const rows = jsonlLines(await fs.promises.readFile(usage, 'utf8'));
      records(BIGQUERY_STORES.aiUsage, logLineEntries(rows), 'claude-task-usage.jsonl');
      await flushBigQueryBuffer();
    }
    for (const sample of await listFiles(path.join(root, 'ai-replay-samples'), { recursive: true })) {
      if (!sample.endsWith('.json')) continue;
      const row = await readJson(sample);
      if (!row) continue;
      records(BIGQUERY_STORES.aiReplaySamples, aiReplaySampleEntries(sample, row), 'ai-replay-samples');
      if ((counts.records || 0) % 500 === 0) await flushBigQueryBuffer();
    }
    await flushBigQueryBuffer();
    const official = path.join(root, 'official-postings');
    for (const alias of await listFiles(path.join(official, 'aliases'))) {
      const record = await readJson(alias);
      if (!record) continue;
      records(BIGQUERY_STORES.officialPostingRecords, officialPostingRecordEntries(record), 'official-postings/aliases');
    }
    for (const text of await listFiles(path.join(official, 'texts'))) {
      if (text.endsWith('.txt')) await file(BIGQUERY_STORES.officialPostingTexts, text, path.basename(text));
    }
    for (const name of ['judgments.jsonl.1', 'judgments.jsonl']) {
      const judgments = path.join(official, name);
      if (!(await exists(judgments))) continue;
      records(BIGQUERY_STORES.officialPostingJudgments, logLineEntries(jsonlLines(await fs.promises.readFile(judgments, 'utf8'))), 'official-postings/judgments.jsonl');
    }
    await flushBigQueryBuffer();
    for (const report of await listFiles(path.join(root, 'bug-reports'))) {
      if (report.endsWith('.md')) await file(BIGQUERY_STORES.bugReports, report, path.basename(report));
    }
    const improvement = path.join(root, 'application-improvement');
    const state = await readJson(path.join(improvement, 'state.json'));
    if (state) {
      const { pairs, summaries } = applicationEditEntries(state);
      records(BIGQUERY_STORES.applicationEditPairs, pairs, 'application-improvement/state.json');
      records(BIGQUERY_STORES.applicationEditSummaries, summaries, 'application-improvement/state.json');
    }
    const imports = await readJson(path.join(improvement, 'career-imports.json'));
    if (imports) records(BIGQUERY_STORES.careerImports, careerImportEntries(imports), 'application-improvement/career-imports.json');
    // Archived edit pairs, reviews and the other improvement files, whole.
    for (const abs of await listFiles(improvement, { recursive: true })) {
      const rel = path.relative(improvement, abs);
      if (rel === 'state.json' || rel === 'career-imports.json' || isBackupName(path.basename(abs))) continue;
      await file('application-improvement', abs, rel);
    }
    for (const carry of await listFiles(path.join(root, 'local-ai-requirements-carry'))) {
      if (carry.endsWith('.json')) await file(BIGQUERY_STORES.requirementsCarry, carry, path.basename(carry));
    }
    const config = await readJson(path.join(root, 'config.json'));
    records(BIGQUERY_STORES.glassdoorLocIds, glassdoorLocIdEntries(config?.jobs?.glassdoorLocIds), 'config.json#jobs.glassdoorLocIds');
    await flushBigQueryBuffer();
    log(`userData ${path.basename(root)} queued`);
  }

  // Canvas folders: Board listing stores and per-canvas history CSVs.
  for (const dir of canvasDirs) {
    for (const abs of await listFiles(dir)) {
      const name = path.basename(abs);
      if (isBackupName(name)) continue;
      if (/\.board-listings\.[^/]+\.jsonl$/.test(name)) {
        records(BIGQUERY_STORES.boardListings, boardListingEntries(jsonlLines(await fs.promises.readFile(abs, 'utf8'))), name);
        await flushBigQueryBuffer();
      } else if (/\.jobs-history(\.v2)?\.csv$/.test(name)) {
        add('jobs_history', jobsHistoryRows(name, await fs.promises.readFile(abs, 'utf8'), { app: 'backfill' }));
        await flushBigQueryBuffer();
      }
    }
  }

  // Developer AI test-run outputs (written by scripts/ai-test-journal.mjs).
  for (const dir of aiTestRunsDirs) {
    for (const abs of await listFiles(dir, { recursive: true })) await file(BIGQUERY_STORES.aiTestRuns, abs, path.relative(dir, abs));
    log(`ai-test-runs ${dir} queued`);
  }

  await flushBigQueryBuffer();
  await updateBigQueryOutboxState((s) => {
    s.backfill = { ...(s.backfill || {}), lastRunAt: Date.now(), queued: counts };
    return s;
  });
  return counts;
}
