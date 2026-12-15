// Saved title verdicts for the AI role screen (screenJobRolesByTitle in
// jobPreferences.js). Unlimited Auto collection brings the same off-role
// titles back every run ("Carpenter", "Registered Nurse"); a title already
// judged against the same target titles is not sent to the AI again.
//
// What is saved, and why only that:
// - Only title-pass outcomes: 'mismatch' (removed) and 'match' (kept). An
//   'unsure' title is never saved, because its final answer comes from the
//   snippet step, which reads that job's own description.
// - Keyed by the cleaned-up title AND the exact target-title list. Changing the
//   target titles therefore starts from nothing; verdicts are never carried
//   across a different list. Several Searches with different lists each keep
//   their own entries.
// - Company is not in the key, so a hit would be shared across employers. A
//   saved 'mismatch' title is therefore replayed ONLY once it has been seen at
//   two different employers (two distinct company fingerprints, see
//   companyFingerprint). A title removed at a single company is still a
//   company-dependent judgement -- "Associate" at a bank is not "Associate" at
//   a design studio -- so it stays pending: lookup() does not return it, the
//   title goes to the AI again, and that answer feeds record(). A 'match'
//   always wins: it is returned immediately and replaces a pending mismatch.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import electronPkg from 'electron';
import { createFifoLock } from './asyncMutex.js';
import { atomicWriteFile } from '../utils/atomicWrite.js';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { sharedAppDataRoot } from './sharedAppData.js';
import { BIGQUERY_STORES } from '../bigquery/bigQueryStoreHooks.js';
import { bigQueryRecordSetNeedsOpen } from '../bigquery/bigQueryRecordSet.js';

const FILE_NAME = 'job-role-screen-verdicts.json';
// 3: the screen also removes test/placeholder postings, so a 'match' saved
// under the older rules for such a title must not be replayed.
const VERSION = 3;
// Least recently used entries go first past this count, across all lists. 50,000 (about 6 MB on disk): the
// saved store had reached 19,058 entries under the old 20,000 cap, so a busy month began evicting verdicts that
// were still being replayed.
const ROLE_SCREEN_VERDICT_MAX_ENTRIES = 50_000;
// A replay refreshes a row's usedAt only when it is at least this old.
const USED_AT_REFRESH_MS = 24 * 60 * 60 * 1000;
// A replayed mismatch needs this many DISTINCT employers behind it.
const ROLE_SCREEN_MISMATCH_MIN_COMPANIES = 2;
// Enough to prove a title is not one employer's quirk, few enough to bound
// the row written to disk.
const COMPANY_FINGERPRINT_CAP = 3;
const OUTCOMES = new Set(['match', 'mismatch']);
// Snippet-pass entries (one listing's own description opening) also remember
// 'unclear': the AI read the opening and kept the listing, which is an answer
// worth not asking for again.
const SNIPPET_OUTCOMES = new Set(['match', 'mismatch', 'unclear']);
const SNIPPET_KEY_PREFIX = 'snippet\u0002';
const LEGACY_MERGED_SUFFIX = '.merged-into-shared';

export function normalizeRoleScreenTitle(title) {
  return String(title ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 300);
}

function normalizeRoleScreenCompany(company) {
  return String(company ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Short, collision-resistant stand-in for an employer. An empty company
// contributes nothing, so it can never count toward the two-employer rule.
function roleScreenCompanyFingerprint(company) {
  const normalized = normalizeRoleScreenCompany(company);
  if (!normalized) return '';
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 12);
}

export function roleScreenTargetsKey(titles) {
  const list = [...new Set((Array.isArray(titles) ? titles : []).map(normalizeRoleScreenTitle).filter(Boolean))].sort();
  return crypto.createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 32);
}

function entryKey(targetsKey, title) { return `${targetsKey}\u0001${title}`; }

// A snippet-pass outcome belongs to ONE listing and the exact opening the AI
// read: the key is the listing's sourceJobKey plus a hash of the snippet text,
// so an edited description is judged again. The targets key is part of the
// entry key as for titles.
export function roleScreenSnippetKey(sourceJobKey, snippet) {
  const text = String(snippet ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const id = String(sourceJobKey ?? '').trim();
  if (!id || !text) return '';
  return `${id}\u0002${crypto.createHash('sha256').update(text).digest('hex').slice(0, 20)}`;
}
function snippetEntryKey(targetsKey, snippetKey) { return `${targetsKey}\u0001${SNIPPET_KEY_PREFIX}${snippetKey}`; }
function isSnippetKey(key) { return key.includes(`\u0001${SNIPPET_KEY_PREFIX}`); }

// Two rows for one key (another process's, or the old per-app file's): the
// same outcome keeps the newer use time and unions the employers; different
// outcomes keep the newer row.
function mergeEntries(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.outcome !== b.outcome) return a.usedAt >= b.usedAt ? a : b;
  const newer = a.usedAt >= b.usedAt ? a : b;
  const companies = cleanFingerprints([...a.companies, ...b.companies]);
  return { outcome: a.outcome, reason: newer.reason || a.reason || b.reason, usedAt: Math.max(a.usedAt, b.usedAt), companies };
}

// Any other version (including the pre-companies version 1) starts
// empty: its rows cannot express the two-employer rule.
function entriesFromDoc(doc, entries = new Map()) {
  if (doc?.version === VERSION && Array.isArray(doc.entries)) {
    for (const row of doc.entries) {
      if (!Array.isArray(row) || row.length < 4) continue;
      const [key, outcome, reason, usedAt] = row;
      if (typeof key !== 'string') continue;
      if (!(isSnippetKey(key) ? SNIPPET_OUTCOMES : OUTCOMES).has(outcome)) continue;
      entries.set(key, {
        outcome,
        reason: outcome === 'mismatch' ? String(reason || '').slice(0, 200) : '',
        usedAt: Number(usedAt) || 0,
        companies: outcome === 'mismatch' ? cleanFingerprints(row[4]) : [],
      });
    }
  }
  return entries;
}

const docOf = entries => ({ version: VERSION, entries: [...entries.entries()].map(([key, value]) => [key, value.outcome, value.reason, value.usedAt, value.companies]) });

/** The file's name in its folder (shared root or an app's userData). */
export const ROLE_SCREEN_VERDICT_FILE_NAME = FILE_NAME;
export const ROLE_SCREEN_VERDICT_FILE_VERSION = VERSION;

/**
 * Union of several verdict files' parsed docs with the store's own merge rule
 * (the legacy merge): the first doc's order, then keys new in later docs,
 * each key merged with mergeEntries. Returns a doc the store writes as is.
 */
export function mergeRoleScreenVerdictDocs(docs) {
  const entries = new Map();
  for (const doc of Array.isArray(docs) ? docs : []) {
    for (const [key, value] of entriesFromDoc(doc)) entries.set(key, mergeEntries(entries.get(key), value));
  }
  return docOf(entries);
}

/** The in-app state a parsed doc gives: [[key, entry], ...] in Map order. */
export function roleScreenVerdictDocEntries(doc) {
  return [...entriesFromDoc(doc)];
}

async function readEntriesFile(file, { keepOnError = null, requireReadable = false } = {}) {
  const entries = new Map();
  try {
    entriesFromDoc(JSON.parse(await fs.readFile(file, 'utf8')), entries);
  } catch (error) {
    // Missing or unreadable: start empty. The screen still works; it just
    // sends every title to the AI. A file that exists but cannot be read keeps
    // the copy already in memory instead.
    // A read-for-write must not treat a transient fs failure as an empty file:
    // writing that back would erase every saved verdict, so it aborts instead.
    if (requireReadable && error?.code && error.code !== 'ENOENT') throw error;
    if (keepOnError && error?.code !== 'ENOENT') return keepOnError;
  }
  return entries;
}

function cleanFingerprints(value) {
  const out = [];
  for (const fingerprint of Array.isArray(value) ? value : []) {
    if (typeof fingerprint !== 'string' || !fingerprint) continue;
    if (out.includes(fingerprint)) continue;
    out.push(fingerprint);
    if (out.length >= COMPANY_FINGERPRINT_CAP) break;
  }
  return out;
}

// A mismatch is replayable only with two distinct employers behind it;
// anything less is a pending entry and goes back to the AI.
function isReplayable(entry) {
  if (entry.outcome === 'match') return true;
  return entry.outcome === 'mismatch' && entry.companies.length >= ROLE_SCREEN_MISMATCH_MIN_COMPANIES;
}

export function createJobRoleScreenVerdictStore(dir, { maxEntries = ROLE_SCREEN_VERDICT_MAX_ENTRIES, legacyDir = null } = {}) {
  const file = path.join(dir, FILE_NAME);
  const legacyFile = legacyDir && path.resolve(legacyDir) !== path.resolve(dir) ? path.join(legacyDir, FILE_NAME) : null;
  const lockPath = `${file}.lock`;
  const lock = createFifoLock({ name: 'job-role-screen-verdicts' });
  let tempSequence = 0;
  let cache = null;
  let cacheStamp = '';
  let migrated = !legacyFile;

  async function stamp() {
    try { const stat = await fs.stat(file); return `${stat.mtimeMs}:${stat.size}`; } catch { return 'missing'; }
  }

  // The file is shared with another process, so a cached copy is trusted only
  // while the file is unchanged.
  async function read({ requireReadable = false } = {}) {
    const now = await stamp();
    if (cache && cacheStamp === now) return cache;
    cache = await readEntriesFile(file, { keepOnError: cache, requireReadable });
    cacheStamp = now;
    return cache;
  }

  async function write(entries) {
    // Keep the most recently used entries only. Survivors stay in their
    // existing order: the BigQuery record set re-sequences (re-uploads) rows
    // whose order changed, so re-sorting would push nearly every row again.
    if (entries.size > maxEntries) {
      const kept = new Set([...entries.entries()].sort((a, b) => b[1].usedAt - a[1].usedAt).slice(0, maxEntries).map(([key]) => key));
      for (const key of [...entries.keys()]) if (!kept.has(key)) entries.delete(key);
    }
    await atomicWriteFile(file, `${JSON.stringify(docOf(entries))}\n`, {
      fs,
      mkdir: true,
      flag: null,
      tempPath: () => `${file}.${process.pid}.${++tempSequence}.tmp`,
      cleanup: 'rm',
    });
    cache = entries;
    cacheStamp = await stamp();
  }

  // Read-modify-write under the cross-process lock: the file is re-read INSIDE
  // the lock, `mutate` changes that fresh copy, and the result is written
  // atomically, so another process's rows written in between are kept.
  async function withFreshEntries(mutate) {
    await fs.mkdir(dir, { recursive: true });
    return withCrossProcessLock(lockPath, async () => {
      // Force a fresh read without dropping the cached copy, and refuse to
      // continue when the file exists but cannot be read.
      cacheStamp = '';
      const entries = await read({ requireReadable: true });
      let changed = false;
      if (!migrated) {
        // One time: fold the old per-app file into the shared one, then set it
        // aside so it is never merged twice. A failed rename only repeats a
        // harmless merge; a failed write leaves `migrated` false so it is retried.
        const legacy = await readEntriesFile(legacyFile);
        for (const [key, value] of legacy) entries.set(key, mergeEntries(entries.get(key), value));
        changed = legacy.size > 0;
        // Marked done only once the merged rows are saved, so a failed write
        // retries the merge on the next call instead of skipping it.
        if (changed) {
          await write(entries);
          await fs.rename(legacyFile, `${legacyFile}${LEGACY_MERGED_SUFFIX}`).catch(() => {});
        }
        migrated = true;
      }
      const result = await mutate(entries);
      return { result, changed };
    });
  }

  // Returns Map(normalizedTitle -> {outcome, reason}) for saved titles that
  // may be replayed: every 'match', and only a 'mismatch' seen at two or more
  // distinct employers. A pending one-employer mismatch is left out (and its
  // use time untouched) so the title goes to the AI again.
  async function lookup(targetsKey, normalizedTitles, { now = Date.now() } = {}) {
    return lock.withLock(async () => {
      if (!migrated) { try { await withFreshEntries(() => null); } catch { /* migration retries on the next write */ } }
      const entries = await read();
      const found = new Map();
      for (const title of new Set(normalizedTitles)) {
        const hit = entries.get(entryKey(targetsKey, title));
        if (!hit || !isReplayable(hit)) continue;
        found.set(title, { outcome: hit.outcome, reason: hit.reason });
      }
      await touchUseTimes([...found.keys()].map(title => entryKey(targetsKey, title)), now);
      return found;
    });
  }

  // Persist the use times so eviction keeps the titles that keep coming back.
  // This is best effort: a failed write must not discard the verdicts found.
  async function touchUseTimes(keys, now) {
    if (keys.length === 0) return;
    try {
      await withFreshEntries(async (entries) => {
        // usedAt is only an LRU hint: refresh it at one-day granularity so a
        // replay does not change (and re-upload) nearly every row each session.
        let touched = false;
        for (const key of keys) {
          const row = entries.get(key);
          if (row && !(now - (row.usedAt || 0) < USED_AT_REFRESH_MS)) { row.usedAt = now; touched = true; }
        }
        if (touched) await write(entries);
      });
    } catch { /* use times are only an eviction hint */ }
  }

  // `answers`: [{ title (normalized), outcome: 'match'|'mismatch'|'unclear',
  // reason, company (raw) }] from one screen run, possibly several rows per
  // title. Per title: all-'match' saves/overwrites a match (a keep always
  // wins); all-'mismatch' merges the distinct company fingerprints into an
  // already-mismatch entry (cap 3) or starts a fresh pending one; any
  // disagreement or 'unclear' deletes a saved entry instead.
  async function record(targetsKey, answers, { now = Date.now() } = {}) {
    return lock.withLock(async () => {
      const byTitle = new Map();
      for (const answer of Array.isArray(answers) ? answers : []) {
        const title = answer?.title;
        if (!title) continue;
        const outcome = OUTCOMES.has(answer.outcome) ? answer.outcome : 'unclear';
        const fingerprint = outcome === 'mismatch' ? roleScreenCompanyFingerprint(answer.company) : '';
        const reason = outcome === 'mismatch' ? String(answer.reason || '').slice(0, 200) : '';
        const prior = byTitle.get(title);
        if (!prior) {
          byTitle.set(title, { outcome, reason, companies: fingerprint ? [fingerprint] : [] });
          continue;
        }
        if (prior.outcome !== outcome) { prior.outcome = 'unclear'; continue; }
        if (!prior.reason && reason) prior.reason = reason;
        if (fingerprint && !prior.companies.includes(fingerprint) && prior.companies.length < COMPANY_FINGERPRINT_CAP) prior.companies.push(fingerprint);
      }
      const { result } = await withFreshEntries(async (entries) => {
        let saved = 0; let forgotten = 0;
        for (const [title, value] of byTitle) {
          const key = entryKey(targetsKey, title);
          if (value.outcome === 'unclear') {
            if (entries.delete(key)) forgotten += 1;
            continue;
          }
          if (value.outcome === 'match') {
            entries.set(key, { outcome: 'match', reason: '', usedAt: now, companies: [] });
            saved += 1;
            continue;
          }
          const existing = entries.get(key);
          const companies = existing?.outcome === 'mismatch' ? [...existing.companies] : [];
          for (const fingerprint of value.companies) {
            if (companies.length >= COMPANY_FINGERPRINT_CAP) break;
            if (!companies.includes(fingerprint)) companies.push(fingerprint);
          }
          entries.set(key, { outcome: 'mismatch', reason: value.reason, usedAt: now, companies });
          saved += 1;
        }
        await write(entries);
        return { saved, forgotten };
      });
      return result;
    });
  }

  // Snippet-pass outcomes, per listing. `snippetKeys` come from
  // roleScreenSnippetKey. Returns Map(snippetKey -> {outcome, reason}) for
  // every key with a saved outcome; any saved outcome is replayable because
  // the key already names one listing and the exact text that was read.
  async function lookupSnippets(targetsKey, snippetKeys, { now = Date.now() } = {}) {
    return lock.withLock(async () => {
      if (!migrated) { try { await withFreshEntries(() => null); } catch { /* retried on the next write */ } }
      const entries = await read();
      const found = new Map();
      for (const snippetKey of new Set((Array.isArray(snippetKeys) ? snippetKeys : []).filter(Boolean))) {
        const hit = entries.get(snippetEntryKey(targetsKey, snippetKey));
        if (hit) found.set(snippetKey, { outcome: hit.outcome, reason: hit.reason });
      }
      await touchUseTimes([...found.keys()].map(snippetKey => snippetEntryKey(targetsKey, snippetKey)), now);
      return found;
    });
  }

  // `answers`: [{ snippetKey, outcome: 'match'|'mismatch'|'unclear', reason }].
  // Only rows the AI actually answered belong here: a batch that failed must
  // not be saved as "kept".
  async function recordSnippets(targetsKey, answers, { now = Date.now() } = {}) {
    return lock.withLock(async () => {
      const rows = (Array.isArray(answers) ? answers : []).filter(answer => answer?.snippetKey && SNIPPET_OUTCOMES.has(answer.outcome));
      if (rows.length === 0) return { saved: 0 };
      await withFreshEntries(async (entries) => {
        for (const answer of rows) {
          entries.set(snippetEntryKey(targetsKey, answer.snippetKey), {
            outcome: answer.outcome,
            reason: answer.outcome === 'mismatch' ? String(answer.reason || '').slice(0, 200) : '',
            usedAt: now,
            companies: [],
          });
        }
        await write(entries);
      });
      return { saved: rows.length };
    });
  }

  return Object.freeze({ file, lookup, record, lookupSnippets, recordSnippets });
}

let productionStore = null;
// The verdicts live under the shared app-data root so Job Search and Job Board
// reuse each other's answers. Without a shared root the app's own userData
// folder is used, as before. The old per-app file is merged in once.
//
// Between app sessions the shared file lives only in BigQuery (bigquery/
// roleScreenVerdictRecordSet.js). A process that did not open that store (an
// older runtime, the dev runtime, the legacy canvas app) must not start a
// fresh file in its place (docs/bigquery-storage-design.md, G0.1): it gets a
// store that remembers nothing and writes nothing.
const UNOPENED_STORE = Object.freeze({
  file: null,
  lookup: async () => new Map(),
  record: async () => ({ saved: 0, forgotten: 0 }),
  lookupSnippets: async () => new Map(),
  recordSnippets: async () => ({ saved: 0 }),
});
let warnedUnopened = false;
export function getJobRoleScreenVerdictStore() {
  if (!productionStore) {
    const sharedRoot = sharedAppDataRoot();
    if (sharedRoot && bigQueryRecordSetNeedsOpen({ store: BIGQUERY_STORES.roleScreenVerdicts, scope: '' }, { outboxDir: path.join(sharedRoot, 'bigquery-outbox') })) {
      if (!warnedUnopened) { warnedUnopened = true; console.warn('[role-screen] the verdict store lives in BigQuery and this process did not open it; verdicts are neither replayed nor saved.'); }
      return UNOPENED_STORE;
    }
  }
  if (!productionStore) {
    const userData = electronPkg.app.getPath('userData');
    const shared = sharedAppDataRoot();
    productionStore = shared ? createJobRoleScreenVerdictStore(shared, { legacyDir: userData }) : createJobRoleScreenVerdictStore(userData);
  }
  return productionStore;
}
export function __setJobRoleScreenVerdictStoreForTests(store) {
  const previous = productionStore;
  productionStore = store;
  return () => { productionStore = previous; };
}
