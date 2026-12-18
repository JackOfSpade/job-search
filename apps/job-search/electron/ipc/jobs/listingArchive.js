/**
 * Listing archive, write path and run-start read.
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
 * This file builds records and keys and holds the per-run state. Phase 6
 * serves detail text from the run snapshot (`prefillFromArchive`) behind the
 * serving rules in `evaluateArchiveServe`: a card seen live this run, never an
 * archive-created listing, and any rule that fails reads the detail live.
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
import { recordBigQueryTiming } from '../../../../../shared/electron/bigquery/bigQueryTimings.js';
import { readListingEvidence } from '../../../../../shared/electron/ipc/listingLivenessStore.js';
import { normalizeListingLiveness } from '../../../../../shared/electron/ipc/officialPostingFields.js';
import { parsePostedDate } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { hasResolvedJobDescription } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';
import { archivedPostingRow } from '../../../../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import { parseSalaryToNumeric } from '../../../../../shared/src/nodes/jobsearch/buildJobTree.js';

export const ARCHIVE_RECORD_SCHEMA_VERSION = 1;
/** Shape of a detail record's card and text. A record without it (written before serving existed) is never served. */
export const ARCHIVE_READ_SHAPE = 2;

/**
 * Bump a platform's number whenever its URL builder, parser or extractor changes
 * what a stored card or text means. A record from another version is never
 * served and a claim from another version is never reused.
 */
export const ARCHIVE_ADAPTER_VERSIONS = Object.freeze({
  indeed: 1, ziprecruiter: 1, linkedin: 2, dice: 2, glassdoor: 1, google: 1, usajobs: 1, remoteok: 1, weworkremotely: 1,
});

/** How each platform's date filter is sent (the key records the kind, never the value). */
export const ARCHIVE_DATE_KINDS = Object.freeze({
  indeed: 'days', ziprecruiter: 'days', usajobs: 'days', linkedin: 'seconds',
  dice: 'bucket', glassdoor: 'bucket', google: 'none', remoteok: 'none', weworkremotely: 'none',
});

/** Platforms whose results may ever back a coverage claim (design: "Per-platform date filters"). */
export const CLAIM_PLATFORMS = new Set(['indeed', 'ziprecruiter', 'linkedin', 'usajobs', 'dice']);
/** Parameters the key schema knows; any other one makes the archive bypass. */
const KEY_PARAMETERS = new Set(['radius', 'radiusUnit', 'remote', 'jobType', 'sort', 'country']);
/** Stop reasons that mean a cap, not the provider, ended the walk or trimmed its rows. */
export const CAP_STOP_REASONS = new Set(['per-source-cap', 'jobs-per-platform', 'auto-jobs-per-platform']);
/** Walk stops that prove the end of results (never a block, cap, error or user finish). */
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

/** Per-field hashes, normalised exactly as archiveContentHash does, to say which field differs on an audit mismatch. */
export function archiveFieldHashes(job) {
  const text = job?.snippet || job?.description || '';
  const one = value => sha256(collapse(value).toLowerCase()).slice(0, 32);
  return { title: one(job?.title), company: one(job?.company), location: one(job?.location), text: one(text) };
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
export function buildListingRecord(job, { searchKey = null, searchKeys = [], readAt, adapterVersion = null, runId = null, textVerified = true } = {}) {
  const platform = job?.source;
  const listingKey = archiveListingKey(job, platform);
  const at = finiteMs(readAt);
  const version = adapterVersion ?? ARCHIVE_ADAPTER_VERSIONS[platform];
  if (!listingKey || !at || !Number.isInteger(version)) return null;
  const { text, truncated } = clipText(job.snippet || job.description || '', ARCHIVE_TEXT_MAX_CHARS);
  // `textVerified: false`: the row's text was not read by this run's detail read (an HTTP list teaser), so it is a card.
  const usable = textVerified !== false && !job.descriptionDeferredReason && text.replace(/\s+/g, ' ').trim().length >= DETAIL_MIN_CHARS;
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
      // Set only when the detail read filled a blank card date, so serving never stamps a card-sourced date on a blank card.
      ...(job.postedRecoveredByDetail === true && job.posted ? { postedRecovered: true } : {}),
      // Kept only when the detail read recovered it (Glassdoor): a list card's own salary is never stored,
      // so a served row carries what a live read would add and nothing the card itself showed on another day.
      ...(job.salaryRecoveredByDetail === true && job.salary ? { salary: job.salary, salaryProvenance: job.salaryProvenance ?? null, salaryRecovered: true } : {}),
    },
    readShape: ARCHIVE_READ_SHAPE,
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

export function buildTombstoneRecord(job, { reason, at, adapterVersion = null, runId = null, searchKey = null } = {}) {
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
    // The snapshot query matches by search key, so a tombstone must carry one to be the latest row for its listing.
    searchKey: searchKey || null,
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
  sightingCount = null,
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
      // Unique listings this walk saw for the search key: a later run serves the span only when it loads exactly this many sightings.
      sightingCount: Number.isSafeInteger(sightingCount) && sightingCount >= 0 ? sightingCount : null,
      scrapedAt: new Date(runStartedAt).toISOString(),
    },
  };
}

// ---------------------------------------------------------------- run-start read

/** Why a snapshot read failed, as a short code for the saved summary. */
export function classifySnapshotFailure(message) {
  const text = String(message || '');
  if (/timed out|timeout/i.test(text)) return 'timeout';
  if (/credential|could not load the default|unauthori[sz]ed|permission|\bADC\b|authentication|invalid_grant|not logged in/i.test(text)) return 'no-credentials';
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
    const failureReasons = {};
    let rows = 0; let bytes = 0; let truncated = false; let firstReason = null;
    for (const { platform, result } of outcome) {
      if (!result?.ok) {
        const reason = classifySnapshotFailure(result?.error);
        failed.push(platform); failureReasons[platform] = reason; firstReason ||= reason; continue;
      }
      const map = new Map();
      for (const [key, record] of result.byListingKey || []) {
        const size = approxBytes(record);
        if (rows >= maxRows || bytes + size > maxBytes) { truncated = true; break; }
        map.set(key, record); rows += 1; bytes += size;
      }
      byPlatform.set(platform, map);
    }
    // One platform failing is not a failed run: the others still answer, and a miss reads live.
    return { ok: byPlatform.size > 0, unavailableReason: byPlatform.size > 0 ? null : (firstReason || 'error'), byPlatform, rows, bytes, truncated, platformsFailed: failed, platformFailureReasons: failureReasons, ms: Date.now() - startedAt };
  } catch (error) {
    return empty(classifySnapshotFailure(error?.message));
  }
}


// ---------------------------------------------------------------- serving (detail reuse)

/**
 * Detail text reuse per platform. Glassdoor first (its ~30 s panel open is the slow part), then the other browser
 * platforms through the card prefill seam and LinkedIn and Dice through their HTTP detail reads. All are on by
 * default under the same serving rules and the sampled live audit (owner decision 2026-11-26); the env switch
 * turns any of them off.
 */
export const ARCHIVE_DETAIL_REUSE_DEFAULTS = Object.freeze({
  glassdoor: true, google: true, indeed: true, ziprecruiter: true, linkedin: true, dice: true,
});
/** Platforms whose detail merge (mergeExpandedJobDetail) fills a blank card date from the page's own datePosted. */
const DETAIL_FILLS_POSTED = new Set(['ziprecruiter', 'google']);
/** Platforms whose detail text comes from an HTTP read after the walk, not from the results page. */
const HTTP_DETAIL_SOURCES = new Set(['linkedin', 'dice']);
/** Platforms whose live detail read sets `description` as well as `snippet` (Glassdoor, ZipRecruiter and Google set only `snippet`). */
const DESCRIPTION_AND_SNIPPET = new Set(['indeed', 'linkedin', 'dice']);
/** One live read in this many reuse hits is still made, compared by content hash and counted (shadow audit). */
export const ARCHIVE_AUDIT_EVERY = 20;
/** Text TTL: 7 days where no liveness read is lost (Glassdoor, Google), otherwise 14. A card with no usable date gets at most 7. */
export const ARCHIVE_TEXT_TTL_MS = Object.freeze({ glassdoor: 7 * DAY_MS, google: 7 * DAY_MS });
export const ARCHIVE_TEXT_TTL_DEFAULT_MS = 14 * DAY_MS;
export const ARCHIVE_TEXT_TTL_NO_DATE_MS = 7 * DAY_MS;
/** An `open` stamp younger than this stays open when served (FRESH_OPEN_MS in listingLivenessProbe.js). */
export const ARCHIVE_FRESH_OPEN_MS = DAY_MS;
/** Platforms whose list-card date is not trusted for the card consistency check. */
const NO_TRUSTED_CARD_DATE = new Set(['dice', 'google', 'ziprecruiter']);

/**
 * Platforms whose detail text may be served from the archive. `INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE`
 * overrides the defaults: `0`/`off` switches every platform off, a comma list names the ones on.
 */
export function archiveDetailReusePlatforms(env = process.env) {
  const raw = String(env?.INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE ?? '').trim().toLowerCase();
  if (raw === '0' || raw === 'off' || raw === 'false' || raw === 'none') return new Set();
  if (raw) return new Set(raw.split(/[\s,]+/).filter(id => Object.hasOwn(ARCHIVE_DETAIL_REUSE_DEFAULTS, id)));
  return new Set(Object.entries(ARCHIVE_DETAIL_REUSE_DEFAULTS).filter(([, on]) => on).map(([id]) => id));
}

const sameText = (a, b) => collapse(a).toLowerCase() === collapse(b).toLowerCase();
const CLOSED_BASES = new Set(['closed-marker', 'both']);

/**
 * Serving rules 2 to 5 for one live card against its archived record (rule 1, a live card for the same
 * listing key in this run, holds because the lookup runs on the cards of a live results page, and rule 6,
 * everything after the gather, is untouched). Pure. `{ serve: true, fields }` or `{ serve: false, reason }`:
 * any refusal reads the detail live, exactly as an archive-off run does.
 */
export function evaluateArchiveServe({ card, record, platform, now = Date.now(), fromArchive = false } = {}) {
  const no = reason => ({ serve: false, reason });
  if (!record || typeof record !== 'object') return no('no-record');
  if (record.kind === 'tombstone') return no('tombstone');
  if (record.kind !== 'detail') return no('no-text');
  if (record.platform !== platform || record.listingKey !== archiveListingKey(card, platform)) return no('key');
  if (record.adapterVersion !== ARCHIVE_ADAPTER_VERSIONS[platform]) return no('adapter-version');
  if (record.readShape !== ARCHIVE_READ_SHAPE) return no('read-shape');
  if (typeof record.text !== 'string' || record.textTruncated === true) return no('no-text');
  const scrapedMs = Date.parse(record.scrapedAt || '');
  if (!Number.isFinite(scrapedMs) || scrapedMs > now) return no('stale');
  // Rule 5: a closed stamp is never served as open. The detail is read live, so the live read decides as for any row.
  if (record.boardClosed) return no('closed');
  let stamp = null;
  if (record.listingLiveness) {
    stamp = normalizeListingLiveness(record.listingLiveness);
    if (!stamp) return no('stamp-invalid');
    if (stamp.verdict === 'closed' || (stamp.verdict === 'pending' && CLOSED_BASES.has(stamp.basis))) return no('closed');
    if (stamp.verdict === 'open') {
      const age = now - Date.parse(stamp.at);
      // Older than 24 h: served pending, original `at` kept, so the Board's recheck visits it.
      if (!(age >= 0 && age < ARCHIVE_FRESH_OPEN_MS)) stamp = { ...stamp, verdict: 'pending' };
    }
  }
  // Rule 3: card consistency. An edited or bumped card is read live.
  const archived = record.card && typeof record.card === 'object' ? record.card : {};
  if (!sameText(card?.title, archived.title) || !sameText(card?.company, archived.company) || !sameText(card?.location, archived.location)) return no('card-changed');
  const livePosted = collapse(card?.posted);
  // The detail read fills a blank card date (ZipRecruiter's JSON-LD datePosted). An absolute date the earlier read
  // recovered is what it would fill again, so it is served; a relative label cannot be carried to another day.
  let servedPosted = null;
  if (!fromArchive && !livePosted && collapse(archived.posted)) {
    if (archived.postedRecovered !== true || !DETAIL_FILLS_POSTED.has(platform) || !absolutePostedAt(archived.posted, platform)) return no('posted-recovered');
    servedPosted = archived.posted;
  }
  // A list chip the card cannot use is repaired (or cleared) by the live detail read. Only a salary the earlier read
  // recovered says what that repair gave, so without one the detail is read live.
  const archivedSalaryUsable = archived.salaryRecovered === true && parseSalaryToNumeric(archived.salary) > 0;
  if (!fromArchive && collapse(card?.salary) && !(parseSalaryToNumeric(card?.salary) > 0) && !archivedSalaryUsable) return no('salary-unresolved');
  // ZipRecruiter's reconciliation can change a usable chip; one that differs from the salary the earlier read recovered is read live.
  if (!fromArchive && platform === 'ziprecruiter' && archivedSalaryUsable && parseSalaryToNumeric(card?.salary) > 0 && collapse(card.salary) !== collapse(archived.salary)) return no('salary-changed');
  let dated = false;
  // Coverage serving has no live card: the archived card is the card, so only whether its own label is a usable date matters.
  if (fromArchive) dated = !NO_TRUSTED_CARD_DATE.has(platform) && Boolean(livePosted && parsePostedDate(livePosted, new Date(scrapedMs)));
  else if (!NO_TRUSTED_CARD_DATE.has(platform) && livePosted) {
    const liveAt = parsePostedDate(livePosted, new Date(now));
    const archivedAt = parsePostedDate(archived.posted, new Date(scrapedMs));
    if (liveAt && archivedAt) {
      dated = true;
      if (Math.abs(Math.round((startOfLocalDay(liveAt.getTime()) - startOfLocalDay(archivedAt.getTime())) / DAY_MS)) > 1) return no('date-changed');
    }
  }
  // Rule 4: age. Serving never extends a record.
  const platformTtl = ARCHIVE_TEXT_TTL_MS[platform] ?? ARCHIVE_TEXT_TTL_DEFAULT_MS;
  if (now - scrapedMs > (dated ? platformTtl : Math.min(platformTtl, ARCHIVE_TEXT_TTL_NO_DATE_MS))) return no('stale');
  // What the live detail read adds to the card: the salary, when the card's own is unusable.
  const fields = { text: record.text, descriptionCapture: record.descriptionCapture ?? null, listingLiveness: stamp };
  if (servedPosted) fields.posted = servedPosted;
  if (DESCRIPTION_AND_SNIPPET.has(platform)) fields.alsoDescription = true;
  // Google's detail merge always stamps the salary provenance unknown, so the served row does too.
  if (platform === 'google') fields.salaryProvenanceOverride = 'unknown';
  if (archived.salaryRecovered === true && !(parseSalaryToNumeric(card?.salary) > 0) && parseSalaryToNumeric(archived.salary) > 0) {
    fields.salary = archived.salary;
    fields.salaryProvenance = ['posted', 'estimated'].includes(archived.salaryProvenance) ? archived.salaryProvenance : 'unknown';
  }
  // Rule 2: the same description-evidence gate a live row passes.
  if (!hasResolvedJobDescription({ ...card, snippet: record.text, descriptionSource: 'archive', ...(fields.descriptionCapture ? { descriptionCapture: fields.descriptionCapture } : {}) })) return no('evidence');
  return { serve: true, fields };
}

/** Per-field hashes of an archived record, computed the way a live row's are. */
export function archivedFieldHashes(record) {
  return archiveFieldHashes({ title: record?.card?.title, company: record?.card?.company, location: record?.card?.location, snippet: record?.text });
}

/** Content hash of an archived record, computed the way a live row's is, for the audit comparison. */
export function archivedContentHash(record) {
  return archiveContentHash({ title: record?.card?.title, company: record?.card?.company, location: record?.card?.location, snippet: record?.text });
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
  claimsAllowed = true, snapshotEnabled = true, maxSightingsPerPlatform = ARCHIVE_MAX_SIGHTINGS,
  // Detail reuse: platforms whose archived text may be served, and the audit sampling (1 in N hits is still read live).
  servePlatforms = new Set(), auditEvery = ARCHIVE_AUDIT_EVERY, snapshotPlatforms = null,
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
  // The run-start read covers the platforms that serve (and, when evidence is on, all of them).
  const snapshotKeys = snapshotPlatforms ? Object.fromEntries(Object.entries(keysByPlatform).filter(([platform]) => snapshotPlatforms.has(platform))) : keysByPlatform;
  const readAtByKey = new Map();
  const httpReadByKey = new Map(); // listing key -> { salaryRecovered } for rows an HTTP detail read (LinkedIn, Dice) read this run
  const reuseStats = {}; // platform -> counters
  const auditPending = new Map(); // listing key -> { sourceId, hash }
  const statsFor = sourceId => (reuseStats[sourceId] ||= {
    lookups: 0, hits: 0, misses: 0, missReasons: {}, offered: 0, servedKept: 0, unavailable: 0,
    audits: 0, auditMatches: 0, auditMismatches: 0, auditUnreadable: 0,
    auditMismatchTitle: 0, auditMismatchCompany: 0, auditMismatchLocation: 0, auditMismatchText: 0,
  });
  const sightingsByPlatform = new Map(); // sourceId -> sightings kept
  const droppedByPlatform = {}; // sourceId -> sightings dropped at the per-platform cap
  const sightings = []; // [{ sourceId, queryIndex, page, rank, key, posted }]
  const sightedKeys = new Map(); // sourceId -> Set(listingKey), for evidence
  const weakSighted = new Map(); // sourceId -> cards shown without a usable listing key (a claim cannot name them)
  let walkHorizons = {}; // sourceId -> days actually walked (gap lowering); absent = the request's own
  const skippedPairs = new Set(); // `${sourceId}#${pairIndex}`: pairs this run did not walk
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
    snapshotPromise ||= loadArchiveSnapshot({ keysByPlatform: snapshotKeys, now: now(), timeoutMs: snapshotTimeoutMs, mirrorActive, load })
      .then((result) => {
        snapshot = result;
        // For the bug report (bigQueryTimings.js); a run with nothing to read waited on nothing.
        if (result?.unavailableReason !== 'no-search-keys' && result?.unavailableReason !== 'mirror-off') {
          recordBigQueryTiming({ kind: 'archive-snapshot', ms: result?.ms, ok: result?.ok === true, rows: result?.rows, count: Object.keys(snapshotKeys).length, reason: result?.unavailableReason });
        }
        return result;
      });
    return snapshotPromise;
  };


  /**
   * A row a results page saved. Counts rows served from the archive (the detail opens actually skipped) and settles a
   * shadow audit: a hit that was still read live is compared with the archived text by content hash.
   */
  const noteReuseRow = (sourceId, key, job) => {
    try {
      if (job?.descriptionSource === 'archive') { statsFor(sourceId).servedKept += 1; return; }
      const pending = auditPending.get(key);
      if (!pending) return;
      const stats = statsFor(pending.sourceId);
      const text = String(job?.snippet || job?.description || '');
      if (job?.descriptionDeferredReason || text.replace(/\s+/g, ' ').trim().length < DETAIL_MIN_CHARS) { stats.auditUnreadable += 1; auditPending.delete(key); return; }
      auditPending.delete(key);
      if (archiveContentHash(job) === pending.hash) { stats.auditMatches += 1; return; }
      stats.auditMismatches += 1;
      const live = archiveFieldHashes(job);
      const differing = ['title', 'company', 'location', 'text'].filter(field => pending.fields && pending.fields[field] !== live[field]);
      for (const field of differing) stats[`auditMismatch${field[0].toUpperCase()}${field.slice(1)}`] += 1;
      const named = differing.length ? ` [${differing.join(', ')}]` : '';
      try { logger?.warn?.(`[ListingArchive] audit mismatch on ${pending.sourceId}: the archived text differs from the live read${named} (${key.slice(0, 80)})`); } catch { /* logging never fails a run */ }
    } catch { /* evidence is best effort */ }
  };

  const auditSelected = (key) => {
    if (!(auditEvery > 0)) return false;
    return parseInt(sha256(`audit|${runId}|${key}`).slice(0, 8), 16) % auditEvery === 0;
  };

  /**
   * Detail reuse. `cards` is one live results page; `found` is the saved-employer-posting prefill Map(index -> hit),
   * which runs first. For each card that prefill did not answer, look its listing key up in the run snapshot and, when
   * every serving rule holds, add `{ archive: fields }` at its index (prefilledPostingRow builds the row). Anything else
   * (platform off, snapshot unavailable or late, no record, a failed rule, an audit read, an error) leaves the card for a live read.
   * Waits for the run-start read only as long as that read itself is allowed to take.
   */
  const prefillFromArchive = async (cards, sourceId, found = new Map()) => {
    const list = Array.isArray(cards) ? cards : [];
    if (!servePlatforms.has(sourceId) || list.length === 0) return found;
    try {
      const stats = statsFor(sourceId);
      const loaded = await settleSnapshot(ARCHIVE_SNAPSHOT_TIMEOUT_MS + 2000);
      const records = loaded?.ok ? loaded.byPlatform.get(sourceId) : null;
      const next = new Map(found);
      const at = now();
      list.forEach((card, index) => {
        if (next.has(index) || !card) return;
        const key = archiveListingKey(card, sourceId);
        if (!key) return;
        stats.lookups += 1;
        if (!records) { stats.unavailable += 1; return; }
        const record = records.get(key);
        const decision = record ? evaluateArchiveServe({ card: { ...card, source: sourceId }, record, platform: sourceId, now: at }) : { serve: false, reason: 'no-record' };
        if (!decision.serve) {
          stats.misses += 1;
          stats.missReasons[decision.reason] = (stats.missReasons[decision.reason] || 0) + 1;
          return;
        }
        stats.hits += 1;
        if (auditSelected(key)) {
          stats.audits += 1;
          auditPending.set(key, { sourceId, hash: archivedContentHash(record), fields: archivedFieldHashes(record) });
          return;
        }
        stats.offered += 1;
        next.set(index, { archive: decision.fields });
      });
      return next;
    } catch { return found; }
  };

  /** Rows a page saved: remembers when each was read. */
  const noteRead = (sourceId, jobs) => {
    const at = now();
    for (const job of Array.isArray(jobs) ? jobs : []) {
      const key = archiveListingKey(job, sourceId);
      if (!key) continue;
      noteReuseRow(sourceId, key, job);
      if (readAtByKey.size >= ARCHIVE_MAX_READ_TIMES && !readAtByKey.has(key)) continue;
      readAtByKey.set(key, at);
    }
  };

  /**
   * Rows a Resume or Finish took from the saved listings: each keeps the time it was first saved, so a run finished
   * without reading the site again still archives it. A live read in this run overrides it.
   */
  const noteSavedReads = (rows) => {
    for (const row of Array.isArray(rows) ? rows : []) {
      const at = finiteMs(row?.readAt ?? row?.at);
      const key = at && row.job ? archiveListingKey(row.job, row.sourceId) : null;
      if (!key || readAtByKey.has(key) || readAtByKey.size >= ARCHIVE_MAX_READ_TIMES) continue;
      readAtByKey.set(key, at);
    }
  };

  /** Cards a results page showed, before dedup (E1 and E2 evidence, and coverage proof). */
  const noteSighting = ({ sourceId, queryIndex, page, jobs, rankOffset = 0 }) => {
    if (typeof sourceId !== 'string' || !Number.isSafeInteger(queryIndex)) return;
    if (!CLAIM_PLATFORMS.has(sourceId)) return; // platforms that can never claim need no sightings
    const offset = Number.isSafeInteger(rankOffset) && rankOffset > 0 ? rankOffset : 0;
    (Array.isArray(jobs) ? jobs : []).forEach((job, position) => {
      const key = archiveListingKey(job, sourceId);
      if (!key) { weakSighted.set(sourceId, (weakSighted.get(sourceId) || 0) + 1); return; }
      if (!sightedKeys.has(sourceId)) sightedKeys.set(sourceId, new Set());
      sightedKeys.get(sourceId).add(key);
      if ((sightingsByPlatform.get(sourceId) || 0) >= maxSightingsPerPlatform) {
        counts.sightingsDropped += 1;
        droppedByPlatform[sourceId] = (droppedByPlatform[sourceId] || 0) + 1;
        return;
      }
      sightingsByPlatform.set(sourceId, (sightingsByPlatform.get(sourceId) || 0) + 1);
      sightings.push({ sourceId, queryIndex, page: Number.isSafeInteger(page) ? page : null, rank: offset + position + 1, key, posted: job?.posted });
    });
  };

  /**
   * HTTP detail reads (LinkedIn enrichment, Dice full text): the rows whose archived text may stand in for the read, and
   * the rest, which are read live as before. Same lookup, serving rules and audit sample as the card prefill; anything
   * unusable (platform off, snapshot unavailable or late, a failed rule, an error) leaves every row in `rest`.
   */
  const serveHttpRows = async (rows, sourceId) => {
    const list = Array.isArray(rows) ? rows : [];
    const none = { served: [], rest: list };
    if (!servePlatforms.has(sourceId) || list.length === 0) return none;
    try {
      const found = await prefillFromArchive(list, sourceId);
      if (found.size === 0) return none;
      const served = [];
      const rest = [];
      list.forEach((row, index) => {
        const hit = found.get(index);
        const built = hit?.archive ? archivedPostingRow(row, hit.archive) : null;
        if (!built) { rest.push(row); return; }
        delete built._diceId;
        served.push(built);
      });
      statsFor(sourceId).servedKept += served.length;
      return { served, rest };
    } catch { return none; }
  };

  /**
   * After a live HTTP detail read: remember which rows it really read (the text changed and is long enough; a
   * fallback to the list teaser is not a read), when, and whether it recovered the salary. Settles the shadow audit
   * of the rows that were read live instead of served; an audited row the read did not give text for counts as unreadable.
   * Yields between chunks of ARCHIVE_WRITE_CHUNK rows, so a large read (5,341 Dice rows on 2026-12-09) never holds the
   * main process in one stretch; a batch of one chunk or less finishes before the first yield.
   */
  const noteHttpRead = async (sourceId, input, output) => {
    try {
      const at = now();
      const before = new Map((Array.isArray(input) ? input : []).filter(row => row?.url).map(row => [row.url, row]));
      let seen = 0;
      for (const row of Array.isArray(output) ? output : []) {
        if (seen > 0 && seen % ARCHIVE_WRITE_CHUNK === 0) await new Promise(resolve => setImmediate(resolve));
        seen += 1;
        const prev = row?.url ? before.get(row.url) : null;
        if (!prev) continue;
        const key = archiveListingKey(row, sourceId);
        if (!key) continue;
        const text = String(row.snippet || row.description || '');
        if (row.descriptionDeferredReason || text.replace(/\s+/g, ' ').trim().length < DETAIL_MIN_CHARS || text === String(prev.snippet || prev.description || '')) continue;
        // Recovered only when the card's salary was unusable and the read gave a usable one; a rewritten usable salary is never stored.
        const salaryRecovered = !(parseSalaryToNumeric(prev.salary) > 0) && parseSalaryToNumeric(row.salary) > 0 && collapse(row.salary) !== collapse(prev.salary);
        httpReadByKey.set(key, { salaryRecovered });
        if (readAtByKey.size < ARCHIVE_MAX_READ_TIMES || readAtByKey.has(key)) readAtByKey.set(key, at);
        noteReuseRow(sourceId, key, row);
      }
      seen = 0;
      for (const row of before.values()) {
        if (seen > 0 && seen % ARCHIVE_WRITE_CHUNK === 0) await new Promise(resolve => setImmediate(resolve));
        seen += 1;
        const key = archiveListingKey(row, sourceId);
        const pending = key ? auditPending.get(key) : null;
        if (pending) { statsFor(pending.sourceId).auditUnreadable += 1; auditPending.delete(key); }
      }
    } catch { /* evidence is best effort */ }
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
        // LinkedIn and Dice text comes from an HTTP detail read this run confirmed; any other row of theirs holds a list teaser.
        const httpRead = HTTP_DETAIL_SOURCES.has(platform) ? httpReadByKey.get(key) : null;
        const textVerified = !HTTP_DETAIL_SOURCES.has(platform) || Boolean(httpRead);
        const built = httpRead?.salaryRecovered ? { ...row, salaryRecoveredByDetail: true } : row;
        items.push({ row: built, readAt, searchKey, textVerified, searchKeys: allKeysForPairs(platform, row.pairIndexes) });
      }
      await writeInChunks(items, ({ row, readAt, searchKey, searchKeys, textVerified }) => buildListingRecord(row, { searchKey, searchKeys, readAt, runId, textVerified }));
      const tombs = [];
      for (const drop of Array.isArray(drops) ? drops : []) {
        const row = drop?.dropped;
        const reason = row ? structuralDropReason(row, drop) : null;
        if (reason) tombs.push({ row, reason });
      }
      await writeInChunks(tombs, ({ row, reason }) => buildTombstoneRecord(row, { reason, at: readAtByKey.get(archiveListingKey(row, row.source)) || startedAt, runId, searchKey: keyForPairs(row.source, row.pairIndexes) }));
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
      const sightedByKey = new Map();
      for (const record of sightingRecords) {
        if (!sightedByKey.has(record.searchKey)) sightedByKey.set(record.searchKey, new Set());
        sightedByKey.get(record.searchKey).add(record.listingKey);
      }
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
        const skipFor = (reason) => {
          const own = (claimsSkipped[sourceId] ||= {});
          own[reason] = (own[reason] || 0) + 1;
        };
        if (Number(result.errors) > 0) { skipFor('errors'); continue; }
        // A card without a usable key cannot be named by a claim, and a dropped sighting leaves the span unprovable.
        if (weakSighted.get(sourceId) > 0) { skipFor('weak-key-sighting'); continue; }
        if ((droppedByPlatform[sourceId] || 0) > 0) { skipFor('sightings-dropped'); continue; }
        const horizonDays = walkHorizonFor(sourceId);
        const sentDateParameter = ARCHIVE_DATE_KINDS[sourceId] === 'seconds' ? Math.floor(horizonDays * 86400) : horizonDays;
        const seenKeys = new Set();
        for (const [name, built] of keyByPair) {
          if (!name.startsWith(`${sourceId}#`) || seenKeys.has(built.key) || skippedPairs.has(name)) continue;
          seenKeys.add(built.key);
          const { claim, skipped } = buildCoverageClaim({
            platform: sourceId, searchKey: built.key, runId, runStartedAt: startedAt, horizonDays,
            stopReasons: result.stopReasons, pagesWalked: result.pagesWalked, rowsRead: Array.isArray(result.jobs) ? result.jobs.length : null,
            cap: capped.has(sourceId) ? 1 : null, complete: runComplete && completed.has(sourceId),
            blocked: !completed.has(sourceId), sentDateParameter, sightingCount: sightedByKey.get(built.key)?.size ?? 0,
          });
          if (claim) claims.push(claim); else skipFor(skipped);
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

  /** Days a source's walk actually covers: the request's own unless the coverage plan lowered it. */
  const walkHorizonFor = (sourceId) => walkHorizons[sourceId] ?? windowDaysFor(sourceId);

  /**
   * claimsSkipped[platform][reason] = count. Per-reason totals stay readable as non-enumerable properties
   * (claimsSkipped[reason]) for older readers; they are invisible to JSON and enumeration.
   */
  const claimsSkippedView = () => {
    const view = Object.fromEntries(Object.entries(claimsSkipped).map(([platform, reasons]) => [platform, { ...reasons }]));
    const totals = {};
    for (const reasons of Object.values(claimsSkipped)) for (const [reason, n] of Object.entries(reasons)) totals[reason] = (totals[reason] || 0) + n;
    for (const [reason, n] of Object.entries(totals)) if (!(reason in view)) Object.defineProperty(view, reason, { value: n, enumerable: false });
    return view;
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
    snapshotPlatformFailureReasons: { ...(snapshot?.platformFailureReasons || {}) },
    searchKeys: Object.fromEntries(Object.entries(keysByPlatform).map(([platform, keys]) => [platform, keys.length])),
    written: { ...counts },
    claimsSkipped: claimsSkippedView(),
    sightingsDroppedByPlatform: { ...droppedByPlatform },
    detailReuse: {
      enabledPlatforms: [...servePlatforms].sort(),
      auditEvery: auditEvery > 0 ? auditEvery : 0,
      platforms: Object.fromEntries(Object.entries(reuseStats).map(([sourceId, stats]) => [sourceId, { ...stats, missReasons: { ...stats.missReasons } }])),
    },
    evidence: evidence(endedAt),
  });

  /** Wait for the run-start read for at most `graceMs` (it has its own 30 s bound); never throws. */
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
    auditPending.clear();
    httpReadByKey.clear();
  };

  /** The coverage plan's decision, which claims written at the end of the run must describe. */
  const setWalkPlan = ({ horizonBySource = {}, skipped = [] } = {}) => {
    walkHorizons = { ...horizonBySource };
    skippedPairs.clear();
    for (const name of skipped) skippedPairs.add(name);
  };
  const pairKey = (sourceId, pairIndex) => keyByPair.get(`${sourceId}#${pairIndex}`)?.key ?? null;
  /** This run's sightings, for the passive comparison against earlier claims. */
  const sightingsView = () => sightings.map(entry => ({ ...entry, searchKey: keyByPair.get(`${entry.sourceId}#${entry.queryIndex}`)?.key ?? null }));

  return { startedAt, startSnapshot, settleSnapshot, noteRead, noteSavedReads, noteSighting, writeSettled, finish, summary, lookup, close, keysByPlatform, prefillFromArchive, serveHttpRows, noteHttpRead, setWalkPlan, walkHorizonFor, pairKey, sightingsView, hasPairKey: (sourceId, pairIndex) => keyByPair.has(`${sourceId}#${pairIndex}`) };
}
