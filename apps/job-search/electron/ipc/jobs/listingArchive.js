/**
 * Listing archive, write path and run-start read (docs/coordinator-only-scraping-and-listing-archive.md, R3).
 *
 * The archive lives in BigQuery only. Nothing here stores anything on disk:
 *
 *   write  records go to `onArchiveAppend` (shared/electron/bigquery/listingArchiveStore.js),
 *          which only queues them in the BigQuery outbox. It never throws and makes
 *          no network call, so a write can neither fail nor slow a run.
 *   read   one bounded, time-limited query per platform at run start fills an
 *          in-memory snapshot that lives for the run only. Every failure (mirror
 *          off, no credentials, offline, timeout, error, rows not loaded yet)
 *          leaves the snapshot empty, so a lookup misses and the caller reads live.
 *          Results never depend on it; it can only save time.
 *
 * This file builds records and keys and holds the per-run state. It serves
 * nothing yet: phase 6 reads `lookup()` behind the serving rules.
 *
 * Records (all fields are facts as read; never scores, verdicts, role screens,
 * apply options or per-member data):
 *   kind 'detail'    a listing with its detail text, one per listing key and read
 *   kind 'card'      a listing read without usable text (never served as text)
 *   kind 'tombstone' a listing a live read found structurally gone
 *   kind 'coverage'  `recordType: 'sighting'` (a card a results page showed) or
 *                    `recordType: 'claim'` (a complete natural-stop walk)
 *
 * Sightings and claims are `coverage` records on purpose: the snapshot query takes
 * the latest record per listing key from the archive table, and a sighting there
 * would hide the listing's detail record.
 */
import crypto from 'node:crypto';
import { jobTitleCompanyLocationKey, sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { isBigQueryMirrorActive } from '../../../../../shared/electron/bigquery/bigQueryMirror.js';
import { ARCHIVE_SNAPSHOT_TIMEOUT_MS, onArchiveAppend, queryListingArchiveSnapshot } from '../../../../../shared/electron/bigquery/listingArchiveStore.js';
import { readListingEvidence } from '../../../../../shared/electron/ipc/listingLivenessStore.js';

export const ARCHIVE_RECORD_SCHEMA_VERSION = 1;

/**
 * Bump a platform's number whenever its URL builder, parser or extractor changes
 * what a stored card or text means. A record from another version is never
 * served and a claim from another version is never reused.
 */
export const ARCHIVE_ADAPTER_VERSIONS = Object.freeze({
  indeed: 1, ziprecruiter: 1, linkedin: 1, dice: 1, glassdoor: 1, google: 1, usajobs: 1, remoteok: 1, weworkremotely: 1,
});

/** How each platform's date filter is sent (the key records the kind, never the value). */
export const ARCHIVE_DATE_KINDS = Object.freeze({
  indeed: 'days', ziprecruiter: 'days', usajobs: 'days', linkedin: 'seconds',
  dice: 'bucket', glassdoor: 'bucket', google: 'none', remoteok: 'none', weworkremotely: 'none',
});

/** Platforms whose results may ever back a coverage claim (design: "Per-platform date filters"). */
const CLAIM_PLATFORMS = new Set(['indeed', 'ziprecruiter', 'linkedin', 'usajobs', 'dice']);
/** Parameters the key schema knows; any other one makes the archive bypass. */
const KEY_PARAMETERS = new Set(['radius', 'radiusUnit', 'remote', 'jobType', 'sort', 'country']);
/** Walk stops that prove the end of results (never a block, cap, error or user finish). */
/** Stop reasons that mean a cap, not the provider, ended the walk or trimmed its rows. */
export const CAP_STOP_REASONS = new Set(['per-source-cap', 'jobs-per-platform', 'auto-jobs-per-platform']);
export const NATURAL_STOP_REASONS = new Set(['age-window', 'empty-page', 'no-new-jobs', 'short-page', 'provider-total', 'completed']);

const DEFAULT_HOSTS = Object.freeze({
  indeed: 'www.indeed.com', ziprecruiter: 'www.ziprecruiter.com', linkedin: 'www.linkedin.com', dice: 'www.dice.com',
  glassdoor: 'www.glassdoor.com', google: 'www.google.com', usajobs: 'data.usajobs.gov', remoteok: 'remoteok.com', weworkremotely: 'weworkremotely.com',
});

/** Largest text kept per listing; a longer one is cut and flagged. */
export const ARCHIVE_TEXT_MAX_CHARS = 60000;
/** Text length that counts as a usable detail (the description-evidence threshold). */
const DETAIL_MIN_CHARS = 400;
const STAMP_MAX_JSON_CHARS = 4000;
export const ARCHIVE_MAX_READ_TIMES = 200000;
export const ARCHIVE_MAX_SIGHTINGS = 60000;
export const ARCHIVE_WRITE_CHUNK = 400;
/** The text TTL never exceeds 14 days (design), so older rows are not worth loading. */
export const ARCHIVE_SNAPSHOT_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
export const ARCHIVE_RUN_SNAPSHOT_MAX_ROWS = 100000;
export const ARCHIVE_RUN_SNAPSHOT_MAX_BYTES = 64 * 1024 * 1024;

const DAY_MS = 24 * 60 * 60 * 1000;

const sha256 = value => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
const collapse = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const finiteMs = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : null);

/** Query text as keyed: NFC, whitespace collapsed, lower case, no stemming. */
export function normalizeArchiveQuery(query) {
  return collapse(query).toLowerCase();
}

/** Local calendar day (machine zone) of an instant, as YYYY-MM-DD built from calendar fields. */
export function localIsoDay(ms) {
  const date = new Date(ms);
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Local midnight that starts the day holding `ms`, or `days` calendar days after it (DST-safe). */
export function startOfLocalDay(ms, days = 0) {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

// ---------------------------------------------------------------- keys

/**
 * The key of one search: what decides its result set, minus date and page.
 * Returns `{ key, parts }`, or null when the archive must bypass (unknown
 * platform, or a request parameter this schema does not describe).
 *
 * @param parameters the discrete request parameters of the platform
 *   (searchRequestParameters.js: radius, radiusUnit, remote, jobType, sort, country)
 */
export function buildSearchKey({ platform, host = null, query = '', location = '', parameters = {}, adapterVersion = null } = {}) {
  const version = adapterVersion ?? ARCHIVE_ADAPTER_VERSIONS[platform];
  if (!Object.hasOwn(ARCHIVE_ADAPTER_VERSIONS, platform) || !Number.isInteger(version)) return null;
  const params = parameters && typeof parameters === 'object' ? parameters : {};
  if (Object.keys(params).some(name => !KEY_PARAMETERS.has(name))) return null;
  const parts = {
    platform,
    host: collapse(host || DEFAULT_HOSTS[platform]).toLowerCase(),
    query: normalizeArchiveQuery(query),
    location: collapse(location),
    parameters: Object.fromEntries([...KEY_PARAMETERS].sort().map(name => [name, params[name] ?? null])),
    dateKind: ARCHIVE_DATE_KINDS[platform] || 'none',
    adapterVersion: version,
  };
  return { key: sha256(JSON.stringify(parts)).slice(0, 32), parts };
}

/**
 * `platform:` plus the platform's own listing identity (job id or URL key).
 * Null when the identity is only the title, company and location fallback:
 * that is not a listing key, it would collide across distinct postings.
 */
export function archiveListingKey(job, platform = job?.source) {
  if (typeof platform !== 'string' || !platform || !job) return null;
  const withSource = { ...job, source: platform };
  const key = sourceJobKey(withSource);
  if (!key) return null;
  if (!job.jobkey && key === jobTitleCompanyLocationKey(withSource)) return null;
  return `${platform}:${key}`;
}

/** A content hash of the normalized title, company, location and text. */
export function archiveContentHash(job) {
  const text = job?.snippet || job?.description || '';
  return sha256([job?.title, job?.company, job?.location, text].map(value => collapse(value).toLowerCase()).join('\u0001')).slice(0, 32);
}

// ---------------------------------------------------------------- records

function clipText(value, max) {
  const text = typeof value === 'string' ? value : '';
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

function stampOf(value) {
  if (value === undefined || value === null) return null;
  try { return JSON.stringify(value).length <= STAMP_MAX_JSON_CHARS ? JSON.parse(JSON.stringify(value)) : null; } catch { return null; }
}

/** Only a date-only or ISO label gives an absolute date. A relative label stays raw; Dice's `posted` is never trusted. */
export function absolutePostedAt(posted, platform) {
  if (platform === 'dice' || typeof posted !== 'string') return null;
  const label = posted.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(label)) return null;
  const time = Date.parse(label.length === 10 ? `${label}T00:00:00` : label);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * The listing record for one settled row, or null when the row cannot be
 * archived. `readAt` is when the row was read (never now): a record must not
 * look fresher than its read.
 */
export function buildListingRecord(job, { searchKey = null, searchKeys = [], readAt, adapterVersion = null, runId = null } = {}) {
  const platform = job?.source;
  const listingKey = archiveListingKey(job, platform);
  const at = finiteMs(readAt);
  const version = adapterVersion ?? ARCHIVE_ADAPTER_VERSIONS[platform];
  if (!listingKey || !at || !Number.isInteger(version)) return null;
  const { text, truncated } = clipText(job.snippet || job.description || '', ARCHIVE_TEXT_MAX_CHARS);
  const usable = !job.descriptionDeferredReason && text.replace(/\s+/g, ' ').trim().length >= DETAIL_MIN_CHARS;
  const contentHash = archiveContentHash(job);
  const scrapedAt = new Date(at).toISOString();
  const liveness = stampOf(job.listingLiveness);
  const boardClosed = stampOf(job.boardClosed);
  return {
    recordId: sha256(`${listingKey}|${contentHash}|${at}`),
    schemaVersion: ARCHIVE_RECORD_SCHEMA_VERSION,
    kind: usable ? 'detail' : 'card',
    platform,
    listingKey,
    searchKey: searchKey || null,
    ...(searchKeys.length > 0 ? { searchKeys: searchKeys.slice(0, 8) } : {}),
    adapterVersion: version,
    contentHash,
    scrapedAt,
    lastSeenAt: scrapedAt,
    runId: runId || null,
    card: {
      title: job.title ?? null, company: job.company ?? null, location: job.location ?? null,
      url: job.url ?? null, googleCardUrl: job.googleCardUrl ?? null, jobkey: job.jobkey ?? null,
      posted: job.posted ?? null,
    },
    postedAbsolute: absolutePostedAt(job.posted, platform),
    ...(usable ? { text, textTruncated: truncated } : {}),
    descriptionSource: job.descriptionSource ?? null,
    descriptionCapture: job.descriptionCapture ?? null,
    // Exactly as read, with their own `at`. Page evidence is request-local and never stored.
    listingLiveness: liveness,
    boardClosed,
  };
}

/** Why a settle drop is a structural close worth a tombstone, or null. A held 404 burst is never one. */
export function structuralDropReason(job, drop) {
  if (drop?.reason === 'dropped-official-closed' && readListingEvidence(job)?.finalHostClass === 'ats') return 'official-closed-ats';
  if (job?.descriptionDeferredReason === 'indeed-page-unavailable' || job?.descriptionDeferredReason === 'indeed-job-unavailable') return job.descriptionDeferredReason;
  return null;
}

export function buildTombstoneRecord(job, { reason, at, adapterVersion = null, runId = null } = {}) {
  const platform = job?.source;
  const listingKey = archiveListingKey(job, platform);
  const time = finiteMs(at);
  const version = adapterVersion ?? ARCHIVE_ADAPTER_VERSIONS[platform];
  if (!listingKey || !time || !reason || !Number.isInteger(version)) return null;
  const evidence = readListingEvidence(job);
  return {
    recordId: sha256(`tombstone|${listingKey}|${reason}|${time}`),
    schemaVersion: ARCHIVE_RECORD_SCHEMA_VERSION,
    kind: 'tombstone',
    platform, listingKey, adapterVersion: version,
    reason,
    finalHostClass: evidence?.finalHostClass ?? null,
    scrapedAt: new Date(time).toISOString(),
    runId: runId || null,
  };
}

export function buildSightingRecord({ searchKey, runId, runStartedAt, platform, listingKey, page = null, rank = null, posted = null } = {}) {
  const at = finiteMs(runStartedAt);
  if (!searchKey || !runId || !listingKey || !platform || !at) return null;
  return {
    recordId: sha256(`sighting|${searchKey}|${runId}|${listingKey}|${page ?? ''}`),
    schemaVersion: ARCHIVE_RECORD_SCHEMA_VERSION,
    kind: 'coverage', recordType: 'sighting',
    platform, searchKey, listingKey, runId, page, rank,
    posted: typeof posted === 'string' ? posted.slice(0, 80) : null,
    scrapedAt: new Date(at).toISOString(),
  };
}

/**
 * The span a complete walk proves (design: "Date coverage"). A walk that started
 * at T with a relative horizon of N days proves the listings posted in
 * [T - N days, T), except that it never reaches into the local day holding T
 * (that day is always re-read) and treats the first day as unknown (day-granular
 * platforms). Null when the platform's filter cannot back a claim or nothing is left.
 * `landedDateParameter` is the filter value the landed page actually carried.
 */
export function coverageSpan({ platform, startedAt, horizonDays, timeZone = null }) {
  const start = finiteMs(startedAt);
  const days = Math.floor(Number(horizonDays));
  if (!CLAIM_PLATFORMS.has(platform) || !start || !(days >= 1)) return null;
  let effectiveDays = days;
  // Dice's one-week bucket bounds to six days, and a day bucket is too coarse to trust at the edges.
  if (platform === 'dice') {
    if (![1, 3, 7].includes(days)) return null;
    effectiveDays = days - 1;
  }
  // USAJobs sends a date filter only up to 60 days.
  if (platform === 'usajobs' && days > 60) return null;
  const firstDay = startOfLocalDay(start - effectiveDays * DAY_MS, 1);
  const lastDayEnd = startOfLocalDay(start); // exclusive: today is never claimed
  if (!(firstDay < lastDayEnd)) return null;
  return {
    coveredFrom: localIsoDay(firstDay),
    coveredTo: localIsoDay(startOfLocalDay(lastDayEnd, -1)),
    windowFromMs: firstDay, windowToMs: lastDayEnd,
    timeZone: timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || null,
  };
}

/** One claim per complete natural-stop walk. A capped, blocked, errored or user-finished walk gets none. */
export function buildCoverageClaim({
  platform, searchKey, runId, runStartedAt, horizonDays, stopReasons = [], pagesWalked = null, rowsRead = null,
  cap = null, adapterVersion = null, complete = true, blocked = false, landedDateParameter = undefined, sentDateParameter = null,
} = {}) {
  const reasons = [...(stopReasons instanceof Set ? stopReasons : stopReasons || [])].map(reason => (typeof reason === 'string' ? reason : reason?.stopReason)).filter(Boolean);
  if (!searchKey || !runId || !complete || blocked || cap != null) return { claim: null, skipped: cap != null ? 'capped' : blocked ? 'blocked' : !complete ? 'incomplete' : 'no-key' };
  if (reasons.length === 0 || !reasons.every(reason => NATURAL_STOP_REASONS.has(reason))) return { claim: null, skipped: 'not-natural-stop' };
  // A walk whose landed page dropped its date filter is not date-bounded.
  if (landedDateParameter !== undefined && (landedDateParameter === null || landedDateParameter !== sentDateParameter)) return { claim: null, skipped: 'landed-filter-mismatch' };
  const span = coverageSpan({ platform, startedAt: runStartedAt, horizonDays });
  if (!span) return { claim: null, skipped: 'no-span' };
  const version = adapterVersion ?? ARCHIVE_ADAPTER_VERSIONS[platform];
  return {
    skipped: null,
    claim: {
      recordId: sha256(`claim|${searchKey}|${runStartedAt}|${horizonDays}`),
      schemaVersion: ARCHIVE_RECORD_SCHEMA_VERSION,
      kind: 'coverage', recordType: 'claim',
      platform, searchKey, runId, adapterVersion: version,
      coveredFrom: span.coveredFrom, coveredTo: span.coveredTo,
      walkStartedAt: new Date(runStartedAt).toISOString(),
      windowFromMs: span.windowFromMs, windowToMs: span.windowToMs,
      horizonDays, dateParameter: sentDateParameter ?? null, stopReasons: reasons,
      pagesWalked: Number.isFinite(pagesWalked) ? pagesWalked : null,
      rowsRead: Number.isFinite(rowsRead) ? rowsRead : null,
      cap: null, timeZone: span.timeZone,
      scrapedAt: new Date(runStartedAt).toISOString(),
    },
  };
}

// ---------------------------------------------------------------- run-start read

/** Why a snapshot read failed, as a short code for the saved summary. */
export function classifySnapshotFailure(message) {
  const text = String(message || '');
  if (/timed out|timeout/i.test(text)) return 'timeout';
  if (/credential|could not load the default|unauthori[sz]ed|permission|ADC|authentication|invalid_grant|not logged in/i.test(text)) return 'no-credentials';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|network|offline|getaddrinfo|socket hang up/i.test(text)) return 'offline';
  return 'error';
}

const approxBytes = (record) => {
  const text = typeof record?.text === 'string' ? record.text.length : 0;
  return 600 + text * 2;
};

/**
 * Fill the per-run snapshot. `keysByPlatform` is `{ platform: [searchKey, ...] }`.
 * Never throws and never takes longer than about `timeoutMs`; on any failure the
 * snapshot is empty with `unavailableReason` set. Bounded by rows and bytes.
 */
export async function loadArchiveSnapshot({
  keysByPlatform = {}, now = Date.now(), timeoutMs = ARCHIVE_SNAPSHOT_TIMEOUT_MS,
  mirrorActive = isBigQueryMirrorActive, load = queryListingArchiveSnapshot,
  maxRows = ARCHIVE_RUN_SNAPSHOT_MAX_ROWS, maxBytes = ARCHIVE_RUN_SNAPSHOT_MAX_BYTES,
} = {}) {
  const startedAt = Date.now();
  const empty = (unavailableReason, extra = {}) => ({ ok: false, unavailableReason, byPlatform: new Map(), rows: 0, bytes: 0, truncated: false, platformsFailed: [], ms: Date.now() - startedAt, ...extra });
  try {
    const platforms = Object.entries(keysByPlatform || {}).filter(([, keys]) => Array.isArray(keys) && keys.length > 0);
    if (platforms.length === 0) return empty('no-search-keys');
    if (!mirrorActive()) return empty('mirror-off');
    const since = new Date(now - ARCHIVE_SNAPSHOT_LOOKBACK_MS).toISOString();
    let timer = null;
    const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(1, timeoutMs) + 1000); timer.unref?.(); });
    const reads = Promise.all(platforms.map(async ([platform, keys]) => {
      try { return { platform, result: await load({ platform, searchKeys: keys, since, timeoutMs }) }; } catch (error) { return { platform, result: { ok: false, error: String(error?.message || error) } }; }
    }));
    const outcome = await Promise.race([reads, deadline]);
    clearTimeout(timer);
    if (outcome === 'timeout') return empty('timeout');
    const byPlatform = new Map();
    const failed = [];
    let rows = 0; let bytes = 0; let truncated = false; let firstReason = null;
    for (const { platform, result } of outcome) {
      if (!result?.ok) { failed.push(platform); firstReason ||= classifySnapshotFailure(result?.error); continue; }
      const map = new Map();
      for (const [key, record] of result.byListingKey || []) {
        const size = approxBytes(record);
        if (rows >= maxRows || bytes + size > maxBytes) { truncated = true; break; }
        map.set(key, record); rows += 1; bytes += size;
      }
      byPlatform.set(platform, map);
    }
    // One platform failing is not a failed run: the others still answer, and a miss reads live.
    return { ok: byPlatform.size > 0, unavailableReason: byPlatform.size > 0 ? null : (firstReason || 'error'), byPlatform, rows, bytes, truncated, platformsFailed: failed, ms: Date.now() - startedAt };
  } catch (error) {
    return empty(classifySnapshotFailure(error?.message));
  }
}

// ---------------------------------------------------------------- per run

/**
 * The archive's state for one search run.
 *
 * @param pairs `{ locations, countries, eligible(sourceId, pairIndex) }` as buildJobTasks takes them
 * @param parametersFor `(sourceId, { location, country }) => request parameters` (searchRequestParameters.js)
 * @param hostFor `(sourceId, { location, country }) => host` where it varies by place (Indeed, Glassdoor)
 * @param windowDaysFor `(sourceId) => provider lookback days` of the run's window for that platform
 */
export function createListingArchiveRun({
  runId, startedAt = Date.now(), sourceIds = [], queries = [], pairs = null,
  parametersFor = () => ({}), hostFor = () => null, windowDaysFor = () => null,
  now = Date.now, append = onArchiveAppend, load = queryListingArchiveSnapshot, mirrorActive = isBigQueryMirrorActive,
  snapshotTimeoutMs = ARCHIVE_SNAPSHOT_TIMEOUT_MS, logger = null,
  claimsAllowed = true, snapshotEnabled = true,
} = {}) {
  const keyByPair = new Map(); // `${sourceId}#${pairIndex}` -> { key, parts }
  const keysByPlatform = {};
  for (const sourceId of Array.isArray(sourceIds) ? sourceIds : []) {
    const seen = new Set();
    for (let index = 0; index < queries.length; index += 1) {
      if (typeof pairs?.eligible === 'function' && !pairs.eligible(sourceId, index)) continue;
      const place = { location: String(pairs?.locations?.[index] ?? '').trim(), country: String(pairs?.countries?.[index] ?? '').trim() };
      let built = null;
      try { built = buildSearchKey({ platform: sourceId, host: hostFor(sourceId, place), query: queries[index], location: place.location, parameters: parametersFor(sourceId, place) }); } catch { built = null; }
      if (!built) continue;
      keyByPair.set(`${sourceId}#${index}`, built);
      if (!seen.has(built.key)) { seen.add(built.key); (keysByPlatform[sourceId] ||= []).push(built.key); }
    }
  }
  const readAtByKey = new Map();
  const sightings = []; // [{ sourceId, queryIndex, page, rank, key, posted }]
  const sightedKeys = new Map(); // sourceId -> Set(listingKey), for evidence
  const counts = { listings: 0, details: 0, tombstones: 0, sightings: 0, claims: 0, queued: 0, skippedNoReadTime: 0, skippedWeakKey: 0, skippedDerived: 0, skippedNoSearchKey: 0, sightingsDropped: 0 };
  const claimsSkipped = {};
  let snapshot = null;
  let snapshotPromise = null;
  let warned = false;
  const warnOnce = (error) => {
    if (warned) return;
    warned = true;
    try { logger?.warn?.(`[ListingArchive] a write was skipped: ${error?.message || error}`); } catch { /* logging never fails a run */ }
  };
  const safeAppend = (records) => {
    if (!records.length) return 0;
    try { return Number(append(records)) || 0; } catch (error) { warnOnce(error); return 0; }
  };
  const keyForPairs = (sourceId, pairIndexes) => {
    for (const index of [...(Array.isArray(pairIndexes) ? pairIndexes : [])].filter(Number.isSafeInteger).sort((a, b) => a - b)) {
      const built = keyByPair.get(`${sourceId}#${index}`);
      if (built) return built.key;
    }
    return null;
  };
  const allKeysForPairs = (sourceId, pairIndexes) => [...new Set((Array.isArray(pairIndexes) ? pairIndexes : []).filter(Number.isSafeInteger)
    .map(index => keyByPair.get(`${sourceId}#${index}`)?.key).filter(Boolean))];

  /** Start the run-start read. Not awaited: the walk does not wait for it. Safe to call more than once. */
  const startSnapshot = () => {
    if (!snapshotEnabled) return Promise.resolve(null);
    snapshotPromise ||= loadArchiveSnapshot({ keysByPlatform, now: now(), timeoutMs: snapshotTimeoutMs, mirrorActive, load })
      .then((result) => { snapshot = result; return result; });
    return snapshotPromise;
  };

  /** Rows a page saved: remembers when each was read. */
  const noteRead = (sourceId, jobs) => {
    const at = now();
    for (const job of Array.isArray(jobs) ? jobs : []) {
      const key = archiveListingKey(job, sourceId);
      if (!key) continue;
      if (readAtByKey.size >= ARCHIVE_MAX_READ_TIMES && !readAtByKey.has(key)) continue;
      readAtByKey.set(key, at);
    }
  };

  /** Cards a results page showed, before dedup (E1 and E2 evidence, and coverage proof). */
  const noteSighting = ({ sourceId, queryIndex, page, jobs }) => {
    if (typeof sourceId !== 'string' || !Number.isSafeInteger(queryIndex)) return;
    (Array.isArray(jobs) ? jobs : []).forEach((job, position) => {
      const key = archiveListingKey(job, sourceId);
      if (!key) return;
      if (!sightedKeys.has(sourceId)) sightedKeys.set(sourceId, new Set());
      sightedKeys.get(sourceId).add(key);
      if (sightings.length >= ARCHIVE_MAX_SIGHTINGS) { counts.sightingsDropped += 1; return; }
      sightings.push({ sourceId, queryIndex, page: Number.isSafeInteger(page) ? page : null, rank: position + 1, key, posted: job?.posted });
    });
  };

  const writeInChunks = async (items, build) => {
    for (let from = 0; from < items.length; from += ARCHIVE_WRITE_CHUNK) {
      const records = [];
      for (const item of items.slice(from, from + ARCHIVE_WRITE_CHUNK)) {
        let record = null;
        try { record = build(item); } catch (error) { warnOnce(error); }
        if (record) records.push(record);
      }
      counts.queued += safeAppend(records);
      for (const record of records) {
        if (record.kind === 'tombstone') counts.tombstones += 1;
        else { counts.listings += 1; if (record.kind === 'detail') counts.details += 1; }
      }
      // Yield between chunks so a large batch never holds the main process.
      await new Promise(resolve => setImmediate(resolve));
    }
  };

  /**
   * After settleScrapedRowsForScoring: the rows it kept (including rows a member
   * later drops for its own settings: the text is member-independent) become
   * listing records, and its structural drops become tombstones. A row without a
   * known read time, a weak key or a derived text (employer posting, archive) is
   * skipped. A held 404 burst stays `pending` on its row and is stored so.
   */
  const writeSettled = async ({ rows = [], drops = [] } = {}) => {
    try {
      const items = [];
      for (const row of Array.isArray(rows) ? rows : []) {
        const platform = row?.source;
        const key = archiveListingKey(row, platform);
        if (!key) { counts.skippedWeakKey += 1; continue; }
        if (row.descriptionSource === 'employer-posting' || row.descriptionSource === 'archive' || row.officialPosting?.source === 'employer-posting') { counts.skippedDerived += 1; continue; }
        const readAt = readAtByKey.get(key);
        if (!readAt) { counts.skippedNoReadTime += 1; continue; }
        const searchKey = keyForPairs(platform, row.pairIndexes);
        if (!searchKey) counts.skippedNoSearchKey += 1;
        items.push({ row, readAt, searchKey, searchKeys: allKeysForPairs(platform, row.pairIndexes) });
      }
      await writeInChunks(items, ({ row, readAt, searchKey, searchKeys }) => buildListingRecord(row, { searchKey, searchKeys, readAt, runId }));
      const tombs = [];
      for (const drop of Array.isArray(drops) ? drops : []) {
        const row = drop?.dropped;
        const reason = row ? structuralDropReason(row, drop) : null;
        if (reason) tombs.push({ row, reason });
      }
      await writeInChunks(tombs, ({ row, reason }) => buildTombstoneRecord(row, { reason, at: readAtByKey.get(archiveListingKey(row, row.source)) || startedAt, runId }));
    } catch (error) { warnOnce(error); }
  };

  /** Sightings, and coverage claims for complete natural-stop walks only. Never throws. */
  const finish = async ({ completedSourceIds = [], sourceResults = {}, collectionDisposition = null, hasUnfinishedSources = false, cappedSourceIds = [] } = {}) => {
    try {
      const sightingRecords = [];
      for (const entry of sightings) {
        const built = keyByPair.get(`${entry.sourceId}#${entry.queryIndex}`);
        if (!built) continue;
        const record = buildSightingRecord({ searchKey: built.key, runId, runStartedAt: startedAt, platform: entry.sourceId, listingKey: entry.key, page: entry.page, rank: entry.rank, posted: entry.posted });
        if (record) sightingRecords.push(record);
      }
      for (let from = 0; from < sightingRecords.length; from += ARCHIVE_WRITE_CHUNK) {
        counts.queued += safeAppend(sightingRecords.slice(from, from + ARCHIVE_WRITE_CHUNK));
        await new Promise(resolve => setImmediate(resolve));
      }
      counts.sightings = sightingRecords.length;
      const runComplete = !hasUnfinishedSources && collectionDisposition !== 'user-finished-partial' && collectionDisposition !== 'user-finished';
      const completed = new Set(completedSourceIds);
      const capped = new Set(cappedSourceIds);
      const claims = [];
      // A resumed run (or one carrying per-query start pages) did not walk every pair from page 1 in this
      // process, so a claim would cover a window start later than the one the skipped pages were read at.
      for (const sourceId of claimsAllowed ? (Array.isArray(sourceIds) ? sourceIds : []) : []) {
        if (!CLAIM_PLATFORMS.has(sourceId)) continue;
        const result = sourceResults?.[sourceId] || {};
        const reasonList = [...(result.stopReasons instanceof Set ? result.stopReasons : result.stopReasons || [])];
        if (reasonList.some(reason => CAP_STOP_REASONS.has(typeof reason === 'string' ? reason : reason?.stopReason))) capped.add(sourceId);
        if (Number(result.errors) > 0) { claimsSkipped.errors = (claimsSkipped.errors || 0) + 1; continue; }
        const horizonDays = windowDaysFor(sourceId);
        const sentDateParameter = ARCHIVE_DATE_KINDS[sourceId] === 'seconds' ? Math.floor(horizonDays * 86400) : horizonDays;
        const seenKeys = new Set();
        for (const [name, built] of keyByPair) {
          if (!name.startsWith(`${sourceId}#`) || seenKeys.has(built.key)) continue;
          seenKeys.add(built.key);
          const { claim, skipped } = buildCoverageClaim({
            platform: sourceId, searchKey: built.key, runId, runStartedAt: startedAt, horizonDays,
            stopReasons: result.stopReasons, pagesWalked: result.pagesWalked, rowsRead: Array.isArray(result.jobs) ? result.jobs.length : null,
            cap: capped.has(sourceId) ? 1 : null, complete: runComplete && completed.has(sourceId),
            blocked: !completed.has(sourceId), sentDateParameter,
          });
          if (claim) claims.push(claim); else claimsSkipped[skipped] = (claimsSkipped[skipped] || 0) + 1;
        }
      }
      counts.queued += safeAppend(claims);
      counts.claims = claims.length;
    } catch (error) { warnOnce(error); }
  };

  /** E1 / E2 / E6 evidence from this run's sightings against the snapshot. Counts only; no provider call. */
  const evidence = (endedAt = now()) => {
    const out = { e1: {}, e2: {}, e6: null };
    try {
      for (const [sourceId, keys] of sightedKeys) {
        const records = snapshot?.byPlatform?.get(sourceId);
        if (!records) continue;
        let closedKnown = 0; let closedStillListed = 0;
        for (const record of records.values()) {
          const closed = record.kind === 'tombstone' || record.listingLiveness?.verdict === 'closed' || record.boardClosed;
          if (!closed) continue;
          closedKnown += 1;
          if (keys.has(record.listingKey)) closedStillListed += 1;
        }
        out.e1[sourceId] = { sighted: keys.size, knownClosed: closedKnown, knownClosedStillListed: closedStillListed };
      }
      // E2: archived listings of a search key that this walk's window should have shown again.
      for (const [name, built] of keyByPair) {
        const sourceId = name.slice(0, name.indexOf('#'));
        const records = snapshot?.byPlatform?.get(sourceId);
        const keys = sightedKeys.get(sourceId);
        if (!records || !keys || Object.keys(out.e2).length >= 40) continue;
        const windowStart = startedAt - (windowDaysFor(sourceId) || 0) * DAY_MS;
        let archived = 0; let missingNow = 0;
        for (const record of records.values()) {
          if (record.searchKey !== built.key || record.kind === 'tombstone') continue;
          const posted = Date.parse(record.postedAbsolute || '');
          if (!Number.isFinite(posted) || posted < windowStart) continue;
          archived += 1;
          if (!keys.has(record.listingKey)) missingNow += 1;
        }
        if (archived > 0) out.e2[`${sourceId}:${built.key.slice(0, 8)}`] = { archived, missingNow };
      }
      const startDay = localIsoDay(startedAt); const endDay = localIsoDay(endedAt);
      const offsetOf = ms => new Date(ms).getTimezoneOffset();
      out.e6 = {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        startDay, endDay, crossedLocalMidnight: startDay !== endDay,
        utcOffsetChangedDuringRun: offsetOf(startedAt) !== offsetOf(endedAt),
      };
    } catch { /* evidence is best effort */ }
    return out;
  };

  /** What `lastRunSavings.archive` records. */
  const summary = ({ endedAt = now() } = {}) => ({
    version: 1,
    available: snapshot?.ok === true,
    unavailableReason: snapshot ? (snapshot.unavailableReason || null) : (snapshotPromise ? 'pending' : 'not-started'),
    snapshotRows: snapshot?.rows ?? 0,
    snapshotMs: snapshot?.ms ?? null,
    snapshotBytes: snapshot?.bytes ?? 0,
    snapshotTruncated: snapshot?.truncated === true,
    snapshotPlatformsFailed: snapshot?.platformsFailed ?? [],
    searchKeys: Object.fromEntries(Object.entries(keysByPlatform).map(([platform, keys]) => [platform, keys.length])),
    written: { ...counts },
    claimsSkipped: { ...claimsSkipped },
    evidence: evidence(endedAt),
  });

  /** Wait for the run-start read for at most `graceMs` (it has its own 10 s bound); never throws. */
  const settleSnapshot = async (graceMs = 0) => {
    if (!snapshotPromise || snapshot) return snapshot;
    let timer = null;
    await Promise.race([snapshotPromise.catch(() => null), new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, graceMs)); timer.unref?.(); })]);
    clearTimeout(timer);
    return snapshot;
  };

  /** A lookup of the run snapshot. Always a miss when it is unavailable, so the caller reads live. */
  const lookup = (platform, listingKey) => snapshot?.byPlatform?.get(platform)?.get(listingKey) ?? null;

  /** Drop the snapshot and per-run state (the snapshot lives for the run only). */
  const close = () => {
    snapshot = snapshot ? { ...snapshot, byPlatform: new Map() } : snapshot;
    readAtByKey.clear();
    sightings.length = 0;
    sightedKeys.clear();
  };

  return { startSnapshot, settleSnapshot, noteRead, noteSighting, writeSettled, finish, summary, lookup, close, keysByPlatform };
}
