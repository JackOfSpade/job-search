/**
 * Jobs history CSV — minimal record of jobs already shown to the user, used
 * to suppress duplicates on subsequent searches.
 *
 * Format (6 columns):
 *   seen_date,source,company,title,location,url
 *
 * - `seen_date` (YYYY-MM-DD) drives the 60-day cutoff; older rows are pruned
 *   on every append so the file never grows unbounded.
 * - `location` distinguishes multi-req employers (Google, Amazon, etc.) that
 *   post the same title in NYC, SF, etc. as separate reqs — the user can
 *   apply to each independently, so we treat them as distinct listings.
 * - The other fields are the minimum needed to identify a previously-shown
 *   listing across re-runs. No salary/snippet/score/reasoning — those add
 *   no dedup signal and would inflate the file unnecessarily.
 *
 * Legacy 5-column rows (pre-location) are still readable; they just won't
 * match new location-bearing entries, which only risks over-showing once.
 *
 * The file lives next to the canvas JSON so each project keeps its own
 * history. If the canvas has never been saved, history is a no-op.
 */
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../logger.js';
import { dedupKeysFor } from '../../src/utils/jobListingIdentity.js';
import { sourceJobKey } from '../../src/utils/jobIdentity.js';
import { createKeyedLock } from './asyncMutex.js';
import { atomicWriteFile } from '../utils/atomicWrite.js';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { roleScreenTargetsKey } from './jobRoleScreenVerdicts.js';
import crypto from 'node:crypto';
import { bigQueryFolderNeedsOpen, seenHistoryStore } from '../bigquery/bigQueryFolderStore.js';
export { dedupKeysFor } from '../../src/utils/jobListingIdentity.js';

// "Already seen" retention window for suppressing re-shown jobs. Deliberately a
// fixed midpoint (NOT coupled to the max search window): a longer window stops
// re-showing stale dupes but also suppresses genuine RE-POSTS for longer (dedup
// is on title|company|url, not posting date), so a job reposted after this many
// days correctly resurfaces as new. 60d balances those — left fixed by design.
const MAX_AGE_DAYS = 60;
const SUFFIX = '.jobs-history.csv';
const HEADER = 'seen_date,source,company,title,location,url';
// A count says that a history collision occurred, but not whether it was an
// expected duplicate surfaced by two overlapping queries or a genuinely
// different listing lost to a bad identity key. Keep a small trail for the bug
// report; never retain an unbounded copy of every job in this return value.
const MAX_COLLISION_SAMPLES = 5;
// Read-time history suppression is normally an expected outcome, but when it
// is not (for example, an identity normalizer collapsed two distinct listings)
// the caller needs enough evidence to diagnose it without opening the CSV.
// Keep this deliberately as bounded as the write-time collision samples.
const MAX_DEDUP_SAMPLES = 5;

// Job Search and Job Board are separate apps with separate canvas files, but
// "already shown" is one fact about the person, not about a canvas: the Board
// records what it showed, and the Search reads the same record so it does not
// open those listings again. When a shared folder is named (both apps name the
// same one at start), every canvas uses the one history file in it. With none
// (tests, one window holding every module) the file sits beside the canvas.
let sharedHistoryRoot = null;

export function configureSharedJobsHistoryRoot(root) {
  sharedHistoryRoot = typeof root === 'string' && path.isAbsolute(root) ? root : null;
}

export function historyPathForCanvas(canvasFilePath) {
  if (!canvasFilePath || typeof canvasFilePath !== 'string') return null;
  if (sharedHistoryRoot) return path.join(sharedHistoryRoot, `jobs${SUFFIX}`);
  const dir = path.dirname(canvasFilePath);
  const base = path.basename(canvasFilePath).replace(/\.json$/i, '');
  return path.join(dir, `${base}${SUFFIX}`);
}

function normText(s) {
  return String(s || '')
    .replace(/&(?:amp|#0*38);/gi, '&')
    .replace(/&(?:quot|#0*34);/gi, '"')
    .replace(/&(?:apos|#0*39);|&#x0*27;/gi, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function diagnosticText(value, max = 180) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function collisionJobDiagnostic(job) {
  return {
    source: diagnosticText(job?.source, 50) || '?',
    title: diagnosticText(job?.title) || '(untitled)',
    company: diagnosticText(job?.company) || '(unknown company)',
    location: diagnosticText(job?.location) || '(no location)',
    url: diagnosticText(job?.url, 500) || '(no URL)',
  };
}

function historyRowDiagnostic(row) {
  return {
    seen_date: diagnosticText(row?.seen_date, 32) || '(unknown date)',
    ...collisionJobDiagnostic(row),
  };
}

function historyKeyDiagnostic(key) {
  const value = diagnosticText(key, 320);
  if (value.startsWith('u:')) return { kind: 'url', value };
  if (value.startsWith('tcl:')) return { kind: 'title-company-location', value };
  if (value.startsWith('tc:')) return { kind: 'title-company', value };
  return { kind: 'unknown', value };
}

function appearsToBeSameListing(first, duplicate) {
  // The shared history key already matches. Matching source and the visible
  // listing fields too is strong evidence that two query paths surfaced the
  // same card, rather than evidence that the history key is too coarse.
  const visibleFieldsMatch = ['title', 'company', 'location'].every(
    field => normText(first?.[field]) === normText(duplicate?.[field]),
  );
  const firstSource = normText(first?.source);
  const duplicateSource = normText(duplicate?.source);
  return visibleFieldsMatch && (!firstSource || !duplicateSource || firstSource === duplicateSource);
}

// One record per LINE is a hard invariant here: loadJobsHistory splits the file
// on newlines before it parses fields, so a quoted multi-line value it wrote is
// a value it can never read back. That is not hypothetical — Glassdoor's card
// extractor handed us `company = "Marshalls\n3.4"` (employer name + star rating),
// every such row split into two <5-column fragments on the next read, got dropped
// as unparseable, and was re-appended as "new" on every single run: the CSV grew
// without bound while those jobs were never actually suppressed as seen. The
// extractor bug is fixed at source too, but the format must not be one stray
// newline away from silent data loss — so collapse vertical whitespace on write.
function csvEscape(v) {
  const s = String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""');
  return /[,"]/.test(s) ? `"${s}"` : s;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = false;
      } else cur += c;
    } else {
      if (c === ',') { out.push(cur); cur = ''; }
      else if (c === '"') inQ = true;
      else cur += c;
    }
  }
  out.push(cur);
  return out;
}

function isWithinAge(seenDate, maxAgeDays = MAX_AGE_DAYS) {
  if (!seenDate) return false;
  const d = new Date(seenDate);
  if (isNaN(d.getTime())) return false;
  return (Date.now() - d.getTime()) / 86400000 <= maxAgeDays;
}

/**
 * Read the seen-jobs CSV. `stats`, when passed, is filled in with
 * `{ records, parsed, unreadable }` — `unreadable` being physical records the
 * parser had to discard (a legacy row written before csvEscape collapsed
 * newlines split into <5-column fragments). Callers that don't care omit it.
 */
async function loadJobsHistoryUnlocked(canvasFilePath, stats = null, { requireReadable = false } = {}) {
  const filePath = historyPathForCanvas(canvasFilePath);
  if (!filePath) return [];
  let content;
  try {
    content = await fs.promises.readFile(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      logger.info('[JobsHistory] No history file found — treating as fresh start');
    } else {
      // Reads fail open for search suppression. A read-modify-write must fail
      // closed, or a transient disk/permission error erases the entire history
      // when the later atomic replacement happens to succeed.
      if (requireReadable) throw err;
      logger.warn('[JobsHistory] Read failed:', err.message);
    }
    return [];
  }
  return parseHistoryV1(content, stats);
}

function parseHistoryV1(content, stats = null) {
  const lines = content.split(/\r?\n/).filter(l => l.length > 0);
  if (lines.length === 0) return [];
  const header = lines[0].toLowerCase();
  const hasHeader = header.startsWith('seen_date');
  // Detect legacy 5-col format (no `location` column) so we map url correctly.
  const isLegacy = hasHeader && !header.includes('location');
  const start = hasHeader ? 1 : 0;
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 5) continue;
    if (isLegacy || cols.length < 6) {
      out.push({ seen_date: cols[0], source: cols[1], company: cols[2], title: cols[3], location: '', url: cols[4] });
    } else {
      out.push({ seen_date: cols[0], source: cols[1], company: cols[2], title: cols[3], location: cols[4], url: cols[5] });
    }
  }
  if (stats) {
    const records = lines.length - start;
    Object.assign(stats, {
      records,
      parsed: out.length,
      unreadable: Math.max(0, records - out.length),
    });
  }
  return out;
}

// Per-history-path FIFO mutex. appendJobsHistory is a whole-file
// read-modify-write; without serialization two overlapping appends (for
// example two hubs finishing on one canvas) both read the same baseline and
// the last rename wins — silently dropping the other's rows from the "never
// re-show a job" dedup record. Keyed by path so different canvases never block
// one another. Same dependency-free pattern as jobRunStaging's manifest lock.
const withHistoryLock = createKeyedLock();
const _historyTails = withHistoryLock.tails;

/**
 * Read after every admitted history transition has settled. Board display
 * receipts are provisional; only finalized source generations suppress rows.
 * The locked append path uses the raw reader so it never waits on its own tail.
 */
export async function loadJobsHistory(canvasFilePath, stats = null) {
  const filePath = historyPathForCanvas(canvasFilePath);
  if (!filePath) return [];
  const pendingWrite = _historyTails.get(filePath);
  if (pendingWrite) await pendingWrite;
  // A canvas can stay closed longer than the retention window, and a fresh
  // run may have no provisional display receipts to append/prune first. Apply
  // expiry at suppression read time too, or those old rows hide reposts until
  // some unrelated successful history write finally removes them. Keep the
  // raw reader for append so its physical pruning count remains accurate.
  const rows = await loadJobsHistoryUnlocked(canvasFilePath, stats);
  return rows.filter(row => isWithinAge(row.seen_date));
}

// Display is provisional. Keep its minimal identity rows separate from the
// suppression CSV until the owning Search is deleted or starts another run.
// Share the CSV mutex so a boundary cannot race an admitted display receipt,
// and a new search's history read waits for that boundary to finish.
async function readDisplayedHistory(filePath) {
  try {
    const stat = await fs.promises.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024 * 1024) throw new Error('Invalid pending job history file.');
    const data = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
    if (data?.version !== 1 || !Array.isArray(data.sources)
      || (data.closedHubs !== undefined && (!Array.isArray(data.closedHubs) || data.closedHubs.some(hub => typeof hub !== 'string')))
      || data.sources.some(source =>
      typeof source?.hubId !== 'string' || !source.hubId || typeof source.runId !== 'string' || !source.runId
      || !Array.isArray(source.rows) || source.rows.some(row => !row || ['source', 'company', 'title', 'location', 'url'].some(key => typeof row[key] !== 'string')))) {
      throw new Error('Invalid pending job history receipt.');
    }
    return data;
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: 1, sources: [] };
    throw error;
  }
}

export async function stageDisplayedJobsHistory(canvasFilePath, sources) {
  const filePath = historyPathForCanvas(canvasFilePath);
  if (!filePath) return { written: 0, staged: 0, eligible: 0 };
  return withHistoryLock(filePath, async () => {
    const pendingPath = `${filePath}.pending.json`;
    const data = await readDisplayedHistory(pendingPath);
    let staged = 0; let written = 0; let eligible = 0;
    for (const { hubId, runId, rows } of sources) {
      eligible += rows.length;
      // A confirmed display can arrive after deletion's IPC. That source has
      // already crossed the boundary, so finish directly instead of leaving
      // an orphan pending receipt that will never receive another boundary.
      if (data.closedHubs?.includes(hubId)) {
        const result = await appendJobsHistoryLocked(canvasFilePath, filePath, rows);
        if (result.error) throw new Error('Could not finalize a deleted source’s displayed job history.');
        written += result.written || 0;
        continue;
      }
      if (!rows.length) continue;
      let entry = data.sources.find(source => source.hubId === hubId && source.runId === runId);
      if (!entry) { entry = { hubId, runId, rows: [] }; data.sources.push(entry); }
      const keys = new Set(entry.rows.map(row => JSON.stringify(row)));
      for (const row of rows) {
        const key = JSON.stringify(row);
        if (!keys.has(key)) { entry.rows.push(row); keys.add(key); staged += 1; }
      }
    }
    if (staged) await atomicWriteHistory(pendingPath, JSON.stringify(data));
    return { written, staged, eligible };
  });
}

export async function finalizeDisplayedJobsHistory(canvasFilePath, hubId, { excludeRunId = null, deleted = false, discardRun = null } = {}) {
  const filePath = historyPathForCanvas(canvasFilePath);
  if (!filePath || typeof hubId !== 'string' || !hubId) return { written: 0, finalized: 0 };
  return withHistoryLock(filePath, async () => {
    const pendingPath = `${filePath}.pending.json`;
    const data = await readDisplayedHistory(pendingPath);
    const closed = new Set(data.closedHubs || []);
    if (deleted) closed.add(hubId);
    else if (excludeRunId) closed.delete(hubId);
    const markerChanged = JSON.stringify([...closed]) !== JSON.stringify(data.closedHubs || []);
    data.closedHubs = [...closed];
    // A receipt `discardRun` names is dropped without being written: a
    // Coordinator listing shown under a member was already recorded for the
    // briefs that matched it, and a brief-less row would hide it from the rest.
    const discarded = typeof discardRun === 'function'
      ? data.sources.filter(source => source.hubId === hubId && source.runId !== excludeRunId && discardRun(source.runId))
      : [];
    if (discarded.length) data.sources = data.sources.filter(source => !discarded.includes(source));
    const selected = data.sources.filter(source => source.hubId === hubId && source.runId !== excludeRunId);
    if (!selected.length) {
      if (markerChanged || discarded.length) await atomicWriteHistory(pendingPath, JSON.stringify(data));
      return { written: 0, finalized: 0, discarded: discarded.length };
    }
    const rows = selected.flatMap(source => source.rows);
    const result = await appendJobsHistoryLocked(canvasFilePath, filePath, rows);
    if (result.error) throw new Error('Could not finalize displayed job history. Pending receipts were retained.');
    // A crash between the CSV commit and receipt removal is safe: append is
    // idempotent, so retry finishes cleanup without losing or duplicating rows.
    data.sources = data.sources.filter(source => !selected.includes(source));
    await atomicWriteHistory(pendingPath, JSON.stringify(data));
    return { ...result, finalized: rows.length };
  });
}

/**
 * Atomically replace the private history sidecar without leaving a predictable
 * or world-readable temporary copy beside it. The canvas directory is
 * user-controlled, so a Date.now()-named temp can be pre-created or collided
 * with by another process; exclusive creation plus an unguessable name avoids
 * following such a path. Always remove a temp after a failed rename/write.
 */
async function atomicWriteHistory(filePath, content) {
  if (sharedHistoryWriteRefused(filePath)) {
    throw new Error('Seen history lives in BigQuery and this process did not open it; not written.');
  }
  await atomicWriteFile(filePath, content);
}

// Between app sessions the shared history files live only in BigQuery
// (bigquery/bigQueryFolderStore.js, seenHistoryFolderSpec). A process that did
// not open that store (an older runtime, a run that skipped the open, a write
// after the quit's push) must not start a fresh file in their place
// (docs/bigquery-storage-design.md, G0.1). Reads still fail open.
let warnedUnopenedHistory = false;
function sharedHistoryWriteRefused(filePath) {
  if (!sharedHistoryRoot || path.dirname(filePath) !== sharedHistoryRoot) return false;
  const refused = bigQueryFolderNeedsOpen({ store: seenHistoryStore(sharedHistoryRoot) }, { outboxDir: path.join(sharedHistoryRoot, 'bigquery-outbox') });
  if (refused && !warnedUnopenedHistory) {
    warnedUnopenedHistory = true;
    logger.warn('[JobsHistory] seen history lives in BigQuery and this process did not open it; history is not saved.');
  }
  return refused;
}

/**
 * Append new rows to history while pruning entries older than MAX_AGE_DAYS.
 * Returns counts for diagnostics; never throws (logged + skipped on error).
 */
export async function appendJobsHistory(canvasFilePath, jobs) {
  const filePath = historyPathForCanvas(canvasFilePath);
  const supplied = Array.isArray(jobs) ? jobs : [];
  // This is the final durable visibility boundary. A normal board never sends
  // filtered rows, but saved legacy data and direct IPC callers must not turn
  // a strict-preference rejection into a 60-day "already seen" suppression.
  const eligible = supplied.filter(job => job?.preferenceAssessment?.status !== 'filtered');
  const preferenceFilteredSkipped = supplied.length - eligible.length;
  const withPreferenceSkip = (result) => preferenceFilteredSkipped > 0
    ? { ...result, preferenceFilteredSkipped }
    : result;
  if (!filePath) return withPreferenceSkip({ written: 0, pruned: 0, skipped: 'no-canvas-path' });
  if (eligible.length === 0) return withPreferenceSkip({ written: 0, pruned: 0 });
  return withHistoryLock(filePath, () => appendJobsHistoryLocked(canvasFilePath, filePath, eligible))
    .then(withPreferenceSkip);
}

async function appendJobsHistoryLocked(canvasFilePath, filePath, jobs) {
  try {
    const readStats = {};
    const existing = await loadJobsHistoryUnlocked(canvasFilePath, readStats, { requireReadable: true });
    const fresh = existing.filter(r => isWithinAge(r.seen_date));

    // One normalized URL can occasionally be reused by a broken extractor or
    // provider template. Keep every owner, not just a Set membership bit, so a
    // URL collision is conclusive only when the visible listing identity also
    // agrees. False negatives merely re-show a duplicate; false positives hide
    // a genuine opportunity, so URL conflicts deliberately fail open.
    const seenOwners = new Map();
    const addOwner = (key, owner) => {
      const owners = seenOwners.get(key) || [];
      owners.push(owner);
      seenOwners.set(key, owners);
    };
    for (const r of fresh) {
      for (const k of dedupKeysFor(r)) addOwner(k, r);
    }

    const today = new Date().toISOString().slice(0, 10);
    const newRows = [];
    // WHY a job didn't produce a row, per source and per key kind. A bare
    // "59 jobs → 50 rows" told us nothing: the 9 missing rows turned out to be
    // every Google job colliding on one normalized URL, which took a run of the
    // real data to discover. `url` vs `title+company+location` separates a
    // genuine repost from a normalizer that can't tell two listings apart, and
    // `inBatch` (collided with an EARLIER job in this same write, i.e. not with
    // pre-existing history) is the specific shape that means over-collapsing.
    const skips = { noKey: 0, url: 0, titleCompany: 0, inBatch: 0, bySource: {}, collisionSamples: [] };
    const batchKeys = new Set();
    const batchKeyOwners = new Map();
    const noteSkip = (job, kind, fromBatch, hit = null) => {
      skips[kind]++;
      if (fromBatch) skips.inBatch++;
      const s = String(job?.source || '?');
      skips.bySource[s] = (skips.bySource[s] || 0) + 1;
      const first = fromBatch && hit ? batchKeyOwners.get(hit) : null;
      if (first && skips.collisionSamples.length < MAX_COLLISION_SAMPLES) {
        skips.collisionSamples.push({
          key: diagnosticText(hit, 300),
          first: collisionJobDiagnostic(first),
          duplicate: collisionJobDiagnostic(job),
          sameListing: appearsToBeSameListing(first, job),
        });
      }
    };
    for (const job of jobs) {
      const keys = dedupKeysFor(job);
      if (keys.length === 0) { noteSkip(job, 'noKey', false); continue; }
      const hit = keys.find((key) => {
        const owners = seenOwners.get(key);
        if (!owners?.length) return false;
        // Fallback text keys already encode the visible fields. URL keys need
        // the extra guard because a shared/poisoned normalized URL must never
        // suppress a different title/company/location silently.
        return !key.startsWith('u:') || owners.some(owner => appearsToBeSameListing(owner, job));
      });
      if (hit) { noteSkip(job, hit.startsWith('u:') ? 'url' : 'titleCompany', batchKeys.has(hit), hit); continue; }
      keys.forEach(k => {
        batchKeys.add(k);
        batchKeyOwners.set(k, job);
      });
      keys.forEach(k => addOwner(k, job));
      newRows.push({
        seen_date: today,
        source: String(job.source || ''),
        company: String(job.company || ''),
        title: String(job.title || ''),
        location: String(job.location || ''),
        url: String(job.url || job.googleCardUrl || ''),
      });
    }

    const pruned = existing.length - fresh.length;
    // `unreadable` catches the other half of the same failure: rows physically in
    // the file that loadJobsHistory could not parse back (a legacy pre-csvEscape
    // multi-line row). They are invisible to dedup AND get dropped by the rewrite
    // below, so the count has to be reported rather than silently absorbed.
    const unreadable = readStats.unreadable || 0;
    if (newRows.length === 0 && pruned === 0 && unreadable === 0) return { written: 0, pruned: 0, skips };

    const all = [...fresh, ...newRows];
    const body = all
      .map(r => [r.seen_date, r.source, r.company, r.title, r.location || '', r.url].map(csvEscape).join(','))
      .join('\n');
    const content = `${HEADER}\n${body}\n`;

    await atomicWriteHistory(filePath, content);

    return { written: newRows.length, pruned, unreadable, skips };
  } catch (err) {
    logger.warn('[JobsHistory] Append failed:', err?.message || String(err));
    return { written: 0, pruned: 0, error: err?.message || String(err) };
  }
}

/**
 * A test for "this listing was already shown on an earlier run", using the
 * same rule as `dedupAgainstHistory`. The browser scrapers ask it before
 * opening a listing's description: a listing the history step is going to drop
 * anyway is not worth a detail request.
 */
export function createSeenListingMatcher(historyRows) {
  const rows = Array.isArray(historyRows) ? historyRows : [];
  if (rows.length === 0) return () => false;
  const historyByKey = new Map();
  for (const row of rows) {
    for (const key of dedupKeysFor(row)) {
      const matches = historyByKey.get(key) || [];
      matches.push(row);
      historyByKey.set(key, matches);
    }
  }
  return job => dedupKeysFor(job).some((key) => {
    const matches = historyByKey.get(key);
    if (!matches?.length) return false;
    return !key.startsWith('u:') || matches.some(row => appearsToBeSameListing(row, job));
  });
}

const crossText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim();
const crossKey = row => {
  const title = crossText(row?.title);
  const company = crossText(row?.company);
  // The whole place, not just its first segment: "Portland, OR" and
  // "Portland, ME" are different places and must never hide each other.
  const place = crossText(String(row?.location ?? ''));
  return title && company && place ? `${title}|${company}|${place}` : '';
};

/**
 * "Shown on an earlier run, on another platform." Matches a card against
 * history rows whose source differs, on title, company and city, all known and
 * equal. Anything unclear (a missing field, no source on the history row, the
 * same source) is no match, so a listing is never hidden on weak evidence.
 * Same-source repeats stay with `createSeenListingMatcher`.
 */
export function createCrossPlatformShownMatcher(historyRows) {
  const rows = Array.isArray(historyRows) ? historyRows : [];
  const byKey = new Map();
  for (const row of rows) {
    const key = crossKey(row);
    const source = String(row?.source || '').trim().toLowerCase();
    if (!key || !source) continue;
    const entries = byKey.get(key) || [];
    if (!entries.some(entry => entry.source === source)) entries.push({ source, historySource: String(row.source).trim(), claimedBy: new Map() });
    byKey.set(key, entries);
  }
  if (byKey.size === 0) return () => null;
  // `peek` answers without spending the history row's claim (a caller that may
  // still decide not to drop the card asks again without it to commit).
  return (card, sourceId, { peek = false } = {}) => {
    const key = crossKey(card);
    if (!key) return null;
    const own = String(card?.source || sourceId || '').trim().toLowerCase();
    if (!own) return null;
    // One shown row stands in for one card per platform, so a second distinct
    // opening with the same title, company and place is still shown.
    const cardKey = sourceJobKey({ ...card, source: own }) || key;
    const hit = (byKey.get(key) || []).find(entry => entry.source !== own
      && (!entry.claimedBy.has(own) || entry.claimedBy.get(own) === cardKey));
    if (!hit) return null;
    if (!peek) hit.claimedBy.set(own, cardKey);
    return { matched: true, historySource: hit.historySource };
  };
}

export function dedupAgainstHistory(jobs, historyRows) {
  // Retain every matching history row as well as its key. A URL collision is
  // conclusive only when source/title/company/location also agree; otherwise
  // fail open and keep the candidate so a provider's reused URL cannot silently
  // hide a genuinely different opportunity.
  const historyByKey = new Map();
  for (const r of historyRows) {
    for (const k of dedupKeysFor(r)) {
      const rows = historyByKey.get(k) || [];
      rows.push(r);
      historyByKey.set(k, rows);
    }
  }
  const kept = [];
  let removed = 0;
  const samples = [];
  for (const job of jobs) {
    const keys = dedupKeysFor(job);
    const matchedKey = keys.find((key) => {
      const rows = historyByKey.get(key);
      if (!rows?.length) return false;
      return !key.startsWith('u:') || rows.some(row => appearsToBeSameListing(row, job));
    });
    if (matchedKey) {
      removed++;
      if (samples.length < MAX_DEDUP_SAMPLES) {
        const key = historyKeyDiagnostic(matchedKey);
        const matchedHistory = historyByKey.get(matchedKey).find(row =>
          !matchedKey.startsWith('u:') || appearsToBeSameListing(row, job));
        samples.push({
          dropped: collisionJobDiagnostic(job),
          keyKind: key.kind,
          key: key.value,
          history: historyRowDiagnostic(matchedHistory),
        });
      }
      continue;
    }
    kept.push(job);
  }
  return { kept, removed, samples };
}

// ---------------------------------------------------------------------------
// Seen history v2 (Job Search Coordinator). A separate file whose rows carry the
// brief that judged or showed a listing and the key of what that verdict
// depended on, so one listing can be seen by one brief and still new to
// another. The legacy file above is never touched here: old builds keep using
// it, and its rows count for every brief when reading.
// ---------------------------------------------------------------------------
const SUFFIX_V2 = '.jobs-history.v2.csv';
const HEADER_V2 = 'seen_date,source,company,title,location,url,brief,state,briefKey';
const V2_STATES = new Set(['shown', 'judged']);

export function historyPathV2ForCanvas(canvasFilePath) {
  if (!canvasFilePath || typeof canvasFilePath !== 'string') return null;
  if (sharedHistoryRoot) return path.join(sharedHistoryRoot, `jobs${SUFFIX_V2}`);
  const dir = path.dirname(canvasFilePath);
  const base = path.basename(canvasFilePath).replace(/\.json$/i, '');
  return path.join(dir, `${base}${SUFFIX_V2}`);
}

// Job Search and Job Board are separate processes, so the in-process queue alone
// cannot stop both rewriting the file from the same baseline. Take the queue
// first, then the file lock, always in that order. Reads that suppress take it
// too, so they never see a half-finished pending/CSV pair.
export function withHistoryV2Lock(filePath, fn) {
  return withHistoryLock(filePath, () => withCrossProcessLock(`${filePath}.lock`, fn));
}

const sha1 = (text) => crypto.createHash('sha1').update(String(text)).digest('hex');

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The key of the thing a verdict depended on, per kind of drop. A row counts
 * only while its key still matches, so editing a brief re-opens listings the
 * new wording never judged. Preference uses a hash of the raw text plus the
 * plan because the preference module's own fingerprint is not exported.
 */
export function briefKeyFor(kind, member = {}) {
  if (kind === 'role') return roleScreenTargetsKey(member.plan?.titles ?? member.titles);
  if (kind === 'preference') {
    return sha1(stableJson({ raw: String(member.jobPreferences || '').trim(), plan: member.jobPreferencePlan ?? member.plan ?? null }));
  }
  if (kind === 'country') return sha1(`${member.countryScope || ''}|${member.canonicalLocation || ''}`);
  if (kind === 'language') return 'lang';
  return '';
}

function parseHistoryV2(content) {
  const lines = String(content || '').split(/\r?\n/).filter(l => l.length > 0);
  const out = [];
  for (let i = lines[0]?.toLowerCase().startsWith('seen_date') ? 1 : 0; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 9 || !cols[6] || !cols[8] || !V2_STATES.has(cols[7])) continue;
    out.push({ seen_date: cols[0], source: cols[1], company: cols[2], title: cols[3], location: cols[4], url: cols[5], brief: cols[6], state: cols[7], briefKey: cols[8] });
  }
  return out;
}

async function readHistoryV2(filePath, { requireReadable = false } = {}) {
  try {
    return parseHistoryV2(await fs.promises.readFile(filePath, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    if (requireReadable) throw err;
    logger.warn('[JobsHistory] v2 read failed:', err.message);
    return [];
  }
}

export async function loadJobsHistoryV2(canvasFilePath) {
  const filePath = historyPathV2ForCanvas(canvasFilePath);
  if (!filePath) return [];
  try {
    const rows = await withHistoryV2Lock(filePath, () => readHistoryV2(filePath));
    return rows.filter(row => isWithinAge(row.seen_date));
  } catch (err) {
    // Suppression reads fail open: showing a listing twice is the cheaper error.
    logger.warn('[JobsHistory] v2 load failed:', err?.message || String(err));
    return [];
  }
}

function buildKeyIndex(rows) {
  const index = new Map();
  for (const row of rows) {
    for (const key of dedupKeysFor(row)) {
      const list = index.get(key) || [];
      list.push(row);
      index.set(key, list);
    }
  }
  return index;
}

// Rows of the same listing that an index holds. A URL key is conclusive only
// when the visible fields agree too, as in the legacy matcher.
function indexMatches(index, job, isLive = () => true) {
  const found = [];
  for (const key of dedupKeysFor(job)) {
    for (const row of index.get(key) || []) {
      if (!isLive(row) || found.includes(row)) continue;
      if (key.startsWith('u:') && !appearsToBeSameListing(row, job)) continue;
      found.push(row);
    }
  }
  return found;
}

function v2RowFor(job, today, { brief, briefKey, state }) {
  return {
    seen_date: today,
    source: String(job.source || ''),
    company: String(job.company || ''),
    title: String(job.title || ''),
    location: String(job.location || ''),
    url: String(job.url || job.googleCardUrl || ''),
    brief, state, briefKey,
  };
}

// What to do with a listing this brief already has a row for. A shown row
// replaces a judged one; a row written under a newer briefKey replaces an older
// one (the appended row is the newer); the same state and key is a duplicate,
// and a judged row never downgrades a shown row of the same key.
function v2Action(existing, incoming) {
  // A shown row counts whatever the brief says now, so no judged row replaces it.
  if (existing.state === 'shown' && incoming.state === 'judged') return 'skip';
  if (existing.briefKey !== incoming.briefKey) return 'replace';
  if (existing.state === incoming.state) return 'skip';
  return incoming.state === 'shown' ? 'replace' : 'skip';
}

async function appendHistoryV2(canvasFilePath, rows, { brief, briefKey } = {}, state) {
  const filePath = historyPathV2ForCanvas(canvasFilePath);
  if (!filePath) return { written: 0, pruned: 0, replaced: 0, skipped: 'no-canvas-path' };
  const cleanBrief = typeof brief === 'string' ? brief : '';
  const cleanKey = typeof briefKey === 'string' ? briefKey : '';
  if (!cleanBrief || !cleanKey) return { written: 0, pruned: 0, replaced: 0, refused: 'missing-brief-key' };
  const jobs = Array.isArray(rows) ? rows.filter(Boolean) : [];
  if (jobs.length === 0) return { written: 0, pruned: 0, replaced: 0 };
  try {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    return await withHistoryV2Lock(filePath, async () => {
      const existing = await readHistoryV2(filePath, { requireReadable: true });
      const fresh = existing.filter(row => isWithinAge(row.seen_date));
      const pruned = existing.length - fresh.length;
      const removed = new Set();
      const live = row => !removed.has(row);
      // Only this brief's rows can decide: another brief's verdict never
      // suppresses or replaces this one's.
      const index = buildKeyIndex(fresh.filter(row => row.brief === cleanBrief));
      const today = new Date().toISOString().slice(0, 10);
      const added = [];
      let replaced = 0;
      for (const job of jobs) {
        if (dedupKeysFor(job).length === 0) continue;
        const incoming = v2RowFor(job, today, { brief: cleanBrief, briefKey: cleanKey, state });
        const matched = indexMatches(index, job, live);
        if (matched.length) {
          if (matched.every(row => v2Action(row, incoming) === 'skip')) continue;
          matched.forEach(row => removed.add(row));
          replaced += 1;
        }
        added.push(incoming);
        for (const key of dedupKeysFor(incoming)) {
          const list = index.get(key) || [];
          list.push(incoming);
          index.set(key, list);
        }
      }
      if (added.length === 0 && pruned === 0) return { written: 0, pruned: 0, replaced: 0 };
      const all = [...fresh.filter(live), ...added.filter(live)];
      const body = all
        .map(r => [r.seen_date, r.source, r.company, r.title, r.location || '', r.url, r.brief, r.state, r.briefKey].map(csvEscape).join(','))
        .join('\n');
      await atomicWriteHistory(filePath, `${HEADER_V2}\n${body}\n`);
      return { written: added.length, pruned, replaced };
    });
  } catch (err) {
    logger.warn('[JobsHistory] v2 append failed:', err?.message || String(err));
    return { written: 0, pruned: 0, replaced: 0, error: err?.message || String(err) };
  }
}

/** A listing one brief judged and dropped. It must not be shown again for that brief, but stays new to the others. */
export function appendJudgedJobsHistory(canvasFilePath, rows, options) {
  return appendHistoryV2(canvasFilePath, rows, options, 'judged');
}

/** A listing one brief showed. Unlike v1 there is no preference-filtered guard: a judged-out row is a legitimate verdict here. */
export function appendShownJobsHistoryV2(canvasFilePath, rows, options) {
  return appendHistoryV2(canvasFilePath, rows, options, 'shown');
}

/**
 * Which members have not yet seen a listing. A legacy row counts for every
 * brief. A v2 row counts only for its own brief while its briefKey still
 * matches. The matcher returns `{ seen, unseenMembers }`; a listing is seen
 * only when no member is left unseen.
 */
export function createBriefSeenMatcher(legacyRows, v2Rows, members) {
  const list = (Array.isArray(members) ? members : []).filter(m => m && typeof m.brief === 'string' && m.brief);
  const legacyIndex = buildKeyIndex(Array.isArray(legacyRows) ? legacyRows : []);
  const byBrief = new Map();
  for (const row of Array.isArray(v2Rows) ? v2Rows : []) {
    if (!V2_STATES.has(row?.state)) continue;
    const rows = byBrief.get(row.brief) || [];
    rows.push(row);
    byBrief.set(row.brief, rows);
  }
  const indexes = new Map();
  const indexFor = (brief) => {
    if (!indexes.has(brief)) indexes.set(brief, buildKeyIndex(byBrief.get(brief) || []));
    return indexes.get(brief);
  };
  return (job) => {
    if (list.length === 0) return { seen: false, unseenMembers: [] };
    const legacySeen = indexMatches(legacyIndex, job).length > 0;
    const unseenMembers = legacySeen ? [] : list
      .filter(member => !indexMatches(indexFor(member.brief), job).some(row => row.briefKey === member.briefKey))
      .map(member => member.brief);
    return { seen: unseenMembers.length === 0, unseenMembers };
  };
}

export function dedupAgainstBriefHistory(jobs, legacyRows, v2Rows, members) {
  const matcher = createBriefSeenMatcher(legacyRows, v2Rows, members);
  const kept = [];
  const perMemberUnseen = new Map();
  const samples = [];
  let removed = 0;
  for (const job of jobs) {
    const { seen, unseenMembers } = matcher(job);
    if (seen) {
      removed++;
      if (samples.length < MAX_DEDUP_SAMPLES) samples.push({ dropped: collisionJobDiagnostic(job) });
      continue;
    }
    kept.push(job);
    perMemberUnseen.set(job, unseenMembers);
  }
  return { kept, removed, samples, perMemberUnseen };
}

// ---------------------------------------------------------------------------
// G0.2 (docs/bigquery-storage-design.md): files a process that held no lease
// wrote after the last holder pushed and deleted the history. The folder store
// rebuilt the three files from BigQuery into `dir`; the stray rows go in
// through the same rules an append uses (a row already present is dropped; v2
// rows replace or skip per brief), keeping their own seen_date. A file whose
// rows add nothing is left byte for byte as BigQuery holds it.
// ---------------------------------------------------------------------------
const HISTORY_V1_NAME = `jobs${SUFFIX}`;
const HISTORY_PENDING_NAME = `jobs${SUFFIX}.pending.json`;
const HISTORY_V2_NAME = `jobs${SUFFIX_V2}`;

async function readTextOrNull(file) {
  try { return await fs.promises.readFile(file, 'utf8'); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function mergeStrayV1(baseText, strayText) {
  const existing = baseText === null ? [] : parseHistoryV1(baseText);
  const fresh = existing.filter(r => isWithinAge(r.seen_date));
  const owners = new Map();
  const addOwner = (row) => { for (const key of dedupKeysFor(row)) { const list = owners.get(key) || []; list.push(row); owners.set(key, list); } };
  fresh.forEach(addOwner);
  const added = [];
  for (const row of parseHistoryV1(strayText).filter(r => isWithinAge(r.seen_date))) {
    const keys = dedupKeysFor(row);
    if (!keys.length) continue;
    const hit = keys.some(key => (owners.get(key) || []).some(owner => !key.startsWith('u:') || appearsToBeSameListing(owner, row)));
    if (hit) continue;
    added.push(row);
    addOwner(row);
  }
  if (!added.length) return null;
  const body = [...fresh, ...added].map(r => [r.seen_date, r.source, r.company, r.title, r.location || '', r.url].map(csvEscape).join(',')).join('\n');
  return { text: `${HEADER}\n${body}\n`, added: added.length };
}

const isReceiptRow = row => row && ['source', 'company', 'title', 'location', 'url'].every(key => typeof row[key] === 'string');

function mergeStrayPending(baseText, strayText) {
  let stray;
  try { stray = JSON.parse(strayText); } catch { return null; }
  if (stray?.version !== 1 || !Array.isArray(stray.sources)) return null;
  let base = { version: 1, sources: [] };
  if (baseText !== null) {
    try { base = JSON.parse(baseText); } catch { return null; }
    if (base?.version !== 1 || !Array.isArray(base.sources)) return null;
  }
  let added = 0;
  for (const source of stray.sources) {
    if (typeof source?.hubId !== 'string' || !source.hubId || typeof source.runId !== 'string' || !source.runId || !Array.isArray(source.rows)) continue;
    let entry = base.sources.find(item => item.hubId === source.hubId && item.runId === source.runId);
    const rows = source.rows.filter(isReceiptRow);
    if (!rows.length) continue;
    if (!entry) { entry = { hubId: source.hubId, runId: source.runId, rows: [] }; base.sources.push(entry); }
    const keys = new Set(entry.rows.map(row => JSON.stringify(row)));
    for (const row of rows) {
      const key = JSON.stringify(row);
      if (!keys.has(key)) { entry.rows.push(row); keys.add(key); added += 1; }
    }
  }
  const closed = new Set(Array.isArray(base.closedHubs) ? base.closedHubs : []);
  const before = closed.size;
  for (const hub of Array.isArray(stray.closedHubs) ? stray.closedHubs : []) if (typeof hub === 'string') closed.add(hub);
  if (closed.size !== before) { base.closedHubs = [...closed]; added += closed.size - before; }
  return added ? { text: JSON.stringify(base), added } : null;
}

function mergeStrayV2(baseText, strayText) {
  const existing = baseText === null ? [] : parseHistoryV2(baseText);
  const fresh = existing.filter(row => isWithinAge(row.seen_date));
  const removed = new Set();
  const live = row => !removed.has(row);
  const indexes = new Map();
  const indexFor = (brief) => {
    if (!indexes.has(brief)) indexes.set(brief, buildKeyIndex(fresh.filter(row => row.brief === brief)));
    return indexes.get(brief);
  };
  const added = [];
  for (const incoming of parseHistoryV2(strayText).filter(row => isWithinAge(row.seen_date))) {
    if (dedupKeysFor(incoming).length === 0) continue;
    const index = indexFor(incoming.brief);
    const matched = indexMatches(index, incoming, live);
    if (matched.length) {
      if (matched.every(row => v2Action(row, incoming) === 'skip')) continue;
      matched.forEach(row => removed.add(row));
    }
    added.push(incoming);
    for (const key of dedupKeysFor(incoming)) {
      const list = index.get(key) || [];
      list.push(incoming);
      index.set(key, list);
    }
  }
  if (!added.length) return null;
  const body = [...fresh.filter(live), ...added.filter(live)]
    .map(r => [r.seen_date, r.source, r.company, r.title, r.location || '', r.url, r.brief, r.state, r.briefKey].map(csvEscape).join(','))
    .join('\n');
  return { text: `${HEADER_V2}\n${body}\n`, added: added.length };
}

/**
 * Fold stray history files into the rebuilt ones in `dir` (G0.2).
 * `stray` is Map(fileName -> Buffer). Returns { [fileName]: rowsAdded }.
 */
export async function mergeStrayJobsHistoryFiles({ dir, stray, log = () => {} } = {}) {
  const merges = { [HISTORY_V1_NAME]: mergeStrayV1, [HISTORY_PENDING_NAME]: mergeStrayPending, [HISTORY_V2_NAME]: mergeStrayV2 };
  const result = {};
  for (const [name, data] of stray instanceof Map ? stray : []) {
    const merge = merges[name];
    if (!merge) continue;
    const target = path.join(dir, name);
    const merged = merge(await readTextOrNull(target), Buffer.isBuffer(data) ? data.toString('utf8') : String(data ?? ''));
    result[name] = merged?.added || 0;
    if (!merged) continue;
    await atomicWriteFile(target, merged.text);
    log(`[JobsHistory] ${name}: ${merged.added} rows from a file written without the BigQuery store open were merged in.`);
  }
  return result;
}
