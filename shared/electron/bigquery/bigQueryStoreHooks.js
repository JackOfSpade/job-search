/**
 * Per-store adapters over the generic mirror hooks, so each write site needs
 * one call. Store names here are the `store` column of the `records` and
 * `files` tables; the inventory in docs/bigquery-storage-design.md lists them.
 */
import path from 'node:path';
import { mirrorFile, mirrorStoreRecords } from './bigQueryMirror.js';

export const BIGQUERY_STORES = Object.freeze({
  roleScreenVerdicts: 'role-screen-verdicts',
  researchCache: 'company-research-cache',
  coordinators: 'job-coordinators',
  boardListings: 'board-listings',
  aiUsage: 'claude-task-usage',
  aiReplaySamples: 'ai-replay-samples',
  officialPostingRecords: 'official-posting-records',
  officialPostingTexts: 'official-posting-texts',
  officialPostingJudgments: 'official-posting-judgments',
  bugReports: 'bug-reports',
  applicationEditPairs: 'application-edit-pairs',
  applicationEditSummaries: 'application-edit-summaries',
  careerImports: 'career-imports',
  glassdoorLocIds: 'glassdoor-location-ids',
  careerSnapshots: 'career-snapshots',
  requirementsCarry: 'local-ai-requirements-carry',
  aiTestRuns: 'ai-test-runs',
});

/** Role-screen verdict file entries: [key, outcome, reason, usedAt, companies]. */
export function roleScreenVerdictEntries(entries) {
  return (Array.isArray(entries) ? entries : []).filter(Array.isArray).map(([key, outcome, reason, usedAt, companies]) => ({
    id: key,
    type: String(key).startsWith('snippet\u0002') ? 'snippet' : 'title',
    // usedAt changes on every cache hit; a verdict is new only when it changes.
    identity: { outcome, reason, companies: companies ?? null },
    payload: { key, outcome, reason, usedAt, companies: companies ?? null },
    recordedAt: usedAt,
  }));
}

export function mirrorRoleScreenVerdicts(entries) {
  return mirrorStoreRecords(BIGQUERY_STORES.roleScreenVerdicts, roleScreenVerdictEntries(entries), { sourcePath: 'job-role-screen-verdicts.json' });
}

/** Research cache entries: [key, { cachedAt, verifiedAt, negative?, result }]. */
export function researchCacheEntries(pairs) {
  return (Array.isArray(pairs) ? pairs : []).filter(pair => Array.isArray(pair) && pair[1] && typeof pair[1] === 'object').map(([key, entry]) => ({
    id: key,
    type: entry.negative ? 'negative' : 'answer',
    identity: { result: entry.result ?? null, negative: Boolean(entry.negative) },
    payload: { key, ...entry },
    recordedAt: entry.verifiedAt || entry.cachedAt,
  }));
}

export function mirrorResearchCacheEntries(pairs) {
  return mirrorStoreRecords(BIGQUERY_STORES.researchCache, researchCacheEntries(pairs), { sourcePath: 'company-research-cache.json' });
}

export function coordinatorEntries(registry) {
  const coordinators = registry?.coordinators && typeof registry.coordinators === 'object' ? registry.coordinators : {};
  return Object.entries(coordinators).map(([id, value]) => ({
    id, type: 'coordinator', identity: { members: value?.members ?? [] }, payload: { coordinatorId: id, ...value }, recordedAt: value?.updatedAt,
  }));
}

export function mirrorCoordinatorRegistry(registry) {
  return mirrorStoreRecords(BIGQUERY_STORES.coordinators, coordinatorEntries(registry), { sourcePath: 'job-coordinators.json' });
}

/** Board listing store records; position bookkeeping ('pos') stays on disk only. */
export function boardListingEntries(records) {
  return (Array.isArray(records) ? records : []).filter(record => record && record.t !== 'pos').map(record => ({
    id: record.key ?? record.runId ?? null, type: record.t, payload: record, recordedAt: record.at,
  }));
}

export function mirrorBoardListingRecords(storePath, records) {
  return mirrorStoreRecords(BIGQUERY_STORES.boardListings, boardListingEntries(records), { sourcePath: path.basename(String(storePath || '')) });
}

export const mirrorAiUsageRow = row => mirrorStoreRecords(BIGQUERY_STORES.aiUsage, logLineEntries([row]), { sourcePath: 'claude-task-usage.jsonl' });

export function aiReplaySampleEntries(filePath, row) {
  if (!row || typeof row !== 'object') return [];
  return [{ id: filePath ? `${row.task}/${path.basename(filePath)}` : null, type: row.task, payload: row, recordedAt: row.at }];
}

// A replay sample holds the whole prompt (~50 KB) and an app can make
// thousands of AI calls a day, so the permanent copy keeps a sample of them:
// at most this many per task per UTC day per app process (the local folder
// keeps the newest 24 per task). 12 keeps a worst-case year inside the free
// 10 GB; docs/bigquery-storage-design.md, "Cost".
export const AI_REPLAY_MIRROR_PER_TASK_PER_DAY = 12;
const replayMirrorCounts = new Map();

export function mirrorAiReplaySample(filePath, row, { now = Date.now() } = {}) {
  const entries = aiReplaySampleEntries(filePath, row);
  if (!entries.length) return 0;
  const counter = `${new Date(now).toISOString().slice(0, 10)}\u0000${row.task}`;
  const used = replayMirrorCounts.get(counter) || 0;
  if (used >= AI_REPLAY_MIRROR_PER_TASK_PER_DAY) return 0;
  if (replayMirrorCounts.size > 5000) replayMirrorCounts.clear();
  const queued = mirrorStoreRecords(BIGQUERY_STORES.aiReplaySamples, entries, { sourcePath: 'ai-replay-samples' });
  if (queued) replayMirrorCounts.set(counter, used + queued);
  return queued;
}

export function officialPostingRecordEntries(record) {
  if (!record || typeof record !== 'object') return [];
  const aliases = Array.isArray(record.aliases) ? [...record.aliases].sort() : [];
  return [{ id: aliases[0] ?? null, type: record.officialPosting?.level ?? null, payload: record, recordedAt: record.savedAt }];
}

export function mirrorOfficialPostingRecord(record) {
  return mirrorStoreRecords(BIGQUERY_STORES.officialPostingRecords, officialPostingRecordEntries(record), { sourcePath: 'official-postings/aliases' });
}

/** A JSONL log line (usage, judgments): no natural id; identical lines are one record. */
export const logLineEntries = rows => (Array.isArray(rows) ? rows : []).filter(row => row && typeof row === 'object')
  .map(row => ({ id: null, payload: row, recordedAt: row.at, type: 'line' }));

export function mirrorOfficialPostingText(contentHash, description) {
  mirrorFile(BIGQUERY_STORES.officialPostingTexts, null, { relPath: `${contentHash}.txt`, content: String(description ?? ''), modifiedAt: Date.now() });
}

export const mirrorOfficialPostingJudgment = entry => mirrorStoreRecords(BIGQUERY_STORES.officialPostingJudgments, logLineEntries([entry]), { sourcePath: 'official-postings/judgments.jsonl' });

export function mirrorBugReport(filePath, content) {
  mirrorFile(BIGQUERY_STORES.bugReports, filePath, { content: String(content ?? ''), modifiedAt: Date.now() });
}

const listEntries = (items, type, idOf, timeOf) => (Array.isArray(items) ? items : []).filter(item => item && typeof item === 'object')
  .map(item => ({ id: idOf(item) ?? null, type, payload: item, recordedAt: timeOf(item) }));

/** Application improvement state.json: the capped pairs and summaries lists. */
export function applicationEditEntries(state) {
  const idOf = item => item.id ?? item.bundleId;
  const timeOf = item => item.savedAt ?? item.generatedAt ?? item.at;
  return {
    pairs: listEntries(state?.pairs, 'pair', idOf, timeOf),
    summaries: listEntries(state?.summaries, 'summary', idOf, timeOf),
  };
}

export function mirrorApplicationEditLog(state) {
  const { pairs, summaries } = applicationEditEntries(state);
  return mirrorStoreRecords(BIGQUERY_STORES.applicationEditPairs, pairs, { sourcePath: 'application-improvement/state.json' })
    + mirrorStoreRecords(BIGQUERY_STORES.applicationEditSummaries, summaries, { sourcePath: 'application-improvement/state.json' });
}

export function careerImportEntries(doc) {
  const idOf = item => item.snapshotId ?? item.id;
  const timeOf = item => item.at ?? item.importedAt;
  return [...listEntries(doc?.snapshots, 'snapshot', idOf, timeOf), ...listEntries(doc?.imports, 'import', idOf, timeOf)];
}

export function mirrorCareerImportLog(doc) {
  return mirrorStoreRecords(BIGQUERY_STORES.careerImports, careerImportEntries(doc), { sourcePath: 'application-improvement/career-imports.json' });
}

export function glassdoorLocIdEntries(map) {
  if (!map || typeof map !== 'object') return [];
  return Object.entries(map).map(([location, value]) => ({
    id: location, type: 'glassdoor', payload: { location, ...(value && typeof value === 'object' ? value : { value }) }, recordedAt: value?.verifiedAt,
  }));
}

export function mirrorGlassdoorLocIds(map) {
  return mirrorStoreRecords(BIGQUERY_STORES.glassdoorLocIds, glassdoorLocIdEntries(map), { sourcePath: 'config.json#jobs.glassdoorLocIds' });
}

export function mirrorRequirementsCarry(filePath, record) {
  mirrorFile(BIGQUERY_STORES.requirementsCarry, filePath, { content: JSON.stringify(record), modifiedAt: Date.now() });
}
