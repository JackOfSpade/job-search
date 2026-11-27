/**
 * Listing archive, coverage and gap lowering (docs/coordinator-only-scraping-and-listing-archive.md, R3, phase 8).
 *
 * A coverage claim says: "the listings this platform returned for this search key, as seen at T, that were posted in
 * [from, to)". A later run whose window reaches back further than the platform's last natural-stop walk can lower
 * that platform's horizon to the uncovered days and take the covered days from the archive instead of walking their
 * results pages. Every platform switch is OFF by default (INFINITE_CANVAS_ARCHIVE_COVERAGE names the ones on) until
 * experiments E1 and E2 pass. With a switch off the plan is still computed when run-start evidence is on
 * (INFINITE_CANVAS_ARCHIVE_EVIDENCE=1) and reported as what it would have saved, so the evidence accumulates during
 * normal runs. Nothing here makes a provider call.
 *
 * Correctness first: a plan lowers a platform only when every proof holds, and otherwise the run walks what it would
 * have walked alone:
 *   - the claim is complete (written only for a natural stop, never capped, blocked, errored, resumed or user-finished),
 *     has the same search key (host, query, place, every request parameter, date kind, adapter version) and zone, and
 *     is old enough that its sightings have loaded;
 *   - the loaded sightings equal the count the claim recorded, every one is dated, and each in-range listing has a
 *     servable detail record (the same serving rules as detail reuse);
 *   - every eligible pair of the source has such a proof (a source has one horizon);
 *   - the walk still re-reads the local day holding T and one extra day before the claim's trusted end.
 * A claim can only shorten a request. Any failure, timeout or missing data leaves the request as it was.
 */
import { isBigQueryMirrorActive } from '../../../../../shared/electron/bigquery/bigQueryMirror.js';
import { queryListingArchiveSnapshot, queryListingCoverageSnapshot } from '../../../../../shared/electron/bigquery/listingArchiveStore.js';
import { recordBigQueryTiming } from '../../../../../shared/electron/bigquery/bigQueryTimings.js';
import { parsePostedDate } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { archivedPostingRow } from '../../../../../shared/electron/ipc/browser/manualScraper/walkRules.js';
import {
  ARCHIVE_ADAPTER_VERSIONS, ARCHIVE_SNAPSHOT_LOOKBACK_MS, CLAIM_PLATFORMS, evaluateArchiveServe, localIsoDay, startOfLocalDay,
} from './listingArchive.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Records written in the last flush interval may not be loaded yet; a younger claim is not used. */
export const COVERAGE_LOAD_LAG_MS = 30 * 60 * 1000;
export const COVERAGE_PLAN_TIMEOUT_MS = 12000;
export const COVERAGE_MAX_SERVED_KEYS = 5000;

/** Gap lowering per platform. All OFF until experiments E1 and E2 pass (owner decision 2026-11-26). */
export const ARCHIVE_COVERAGE_DEFAULTS = Object.freeze({
  indeed: false, ziprecruiter: false, linkedin: false, usajobs: false, dice: false,
});

/** Platforms whose gap lowering is on. `INFINITE_CANVAS_ARCHIVE_COVERAGE`: a comma list of platforms, or `all`. */
export function archiveCoveragePlatforms(env = process.env) {
  const raw = String(env?.INFINITE_CANVAS_ARCHIVE_COVERAGE ?? '').trim().toLowerCase();
  if (raw === 'all') return new Set(CLAIM_PLATFORMS);
  const named = raw ? raw.split(/[\s,]+/).filter(id => CLAIM_PLATFORMS.has(id)) : [];
  return new Set([...Object.entries(ARCHIVE_COVERAGE_DEFAULTS).filter(([, on]) => on).map(([id]) => id), ...named]);
}

/** `ms` minus `n` calendar days, keeping the time of day (DST-safe: built from calendar fields). */
export function subtractLocalDays(ms, n) {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - n, date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()).getTime();
}

/** The platform's valid horizon at or above `days`, or null when none exists (Dice sends a filter only for 1, 3 or 7). */
export function roundHorizonDays(platform, days) {
  const wanted = Math.max(1, Math.ceil(days));
  if (platform === 'dice') return [1, 3, 7].find(value => value >= wanted) ?? null;
  if (platform === 'usajobs') return wanted <= 60 ? wanted : null;
  return wanted;
}

const resolvedDay = (label, atMs) => {
  if (typeof label !== 'string' || !label.trim()) return null;
  try {
    const date = parsePostedDate(label, new Date(atMs));
    return date && Number.isFinite(date.getTime()) ? startOfLocalDay(date.getTime()) : null;
  } catch { return null; }
};

/**
 * The claims of one search key a request may use, each with the span it proves from this run's point of view.
 * `requestCap` is the request's page cap (null = none): a claim that carries a cap is used only by a request whose cap
 * is at or below it. Returns `{ usable: [{ claim, fromMs, toMs }], rejected: { reason: count } }`.
 */
export function usableClaims({
  claims = [], platform, searchKey, adapterVersion = ARCHIVE_ADAPTER_VERSIONS[platform], timeZone = null, startedAt, runId = null,
  requestCap = null, loadLagMs = COVERAGE_LOAD_LAG_MS,
} = {}) {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  const usable = [];
  const rejected = {};
  const no = (reason) => { rejected[reason] = (rejected[reason] || 0) + 1; };
  for (const claim of Array.isArray(claims) ? claims : []) {
    if (!claim || claim.recordType !== 'claim' || claim.kind !== 'coverage') { no('not-a-claim'); continue; }
    if (claim.platform !== platform || !CLAIM_PLATFORMS.has(platform)) { no('platform'); continue; }
    if (claim.searchKey !== searchKey) { no('search-key'); continue; }
    if (claim.adapterVersion !== adapterVersion) { no('adapter-version'); continue; }
    if (runId && claim.runId === runId) { no('own-run'); continue; }
    if (claim.cap != null && !(Number.isFinite(requestCap) && requestCap <= claim.cap)) { no('cap'); continue; }
    if (!Number.isSafeInteger(claim.sightingCount)) { no('no-sighting-count'); continue; }
    const walkedAt = Date.parse(claim.walkStartedAt || '');
    let fromMs = Number(claim.windowFromMs);
    let toMs = Number(claim.windowToMs);
    if (!Number.isFinite(walkedAt) || !Number.isFinite(fromMs) || !Number.isFinite(toMs) || !(fromMs < toMs)) { no('malformed'); continue; }
    if (walkedAt > startedAt - loadLagMs) { no('too-fresh'); continue; }
    // Today's partial day is never trusted: a claim from the future or one that reaches today is cut.
    toMs = Math.min(toMs, startOfLocalDay(startedAt));
    // A claim written in another zone drops one extra day on each side.
    if (claim.timeZone !== zone) { fromMs = startOfLocalDay(fromMs, 1); toMs = startOfLocalDay(toMs, -1); }
    if (!(fromMs < toMs)) { no('empty-span'); continue; }
    usable.push({ claim, fromMs, toMs });
  }
  return { usable, rejected };
}

/**
 * What one search key's claims let a request skip. The request is `[requestStartMs, startedAt]` with the platform's own
 * horizon `horizonDays`. Pure. `{ lower: false, reason }` when nothing can be skipped; otherwise the walk starts one
 * day before the first uncovered day and its horizon is the smallest valid one that reaches it.
 */
export function planCoverageGap({
  platform, searchKey, claims = [], requestStartMs, startedAt, horizonDays, runId = null, timeZone = null, requestCap = null,
  adapterVersion = ARCHIVE_ADAPTER_VERSIONS[platform], loadLagMs = COVERAGE_LOAD_LAG_MS,
} = {}) {
  const no = (reason, extra = {}) => ({ lower: false, reason, ...extra });
  if (!CLAIM_PLATFORMS.has(platform)) return no('platform-never-claims');
  if (!Number.isFinite(requestStartMs) || !Number.isFinite(startedAt) || !(horizonDays >= 1)) return no('bad-request');
  const { usable, rejected } = usableClaims({ claims, platform, searchKey, adapterVersion, timeZone, startedAt, runId, requestCap, loadLagMs });
  if (usable.length === 0) return no('no-claim', { rejected });
  const todayStart = startOfLocalDay(startedAt);
  // The earliest uncovered instant at or after the request start: walk the merged claim spans from there.
  let cursor = requestStartMs;
  for (const span of [...usable].sort((a, b) => a.fromMs - b.fromMs)) {
    if (span.fromMs <= cursor && span.toMs > cursor) cursor = span.toMs;
  }
  const gapStartMs = Math.min(cursor, todayStart);
  if (!(gapStartMs > requestStartMs)) return no('no-covered-prefix', { rejected });
  // One day of overlap before the first uncovered day, never earlier than the request itself.
  const walkStartMs = Math.max(requestStartMs, startOfLocalDay(gapStartMs, -1));
  let days = 1;
  while (days < 400 && subtractLocalDays(startedAt, days) > walkStartMs) days += 1;
  const rounded = roundHorizonDays(platform, days);
  if (rounded == null) return no('horizon-not-expressible', { rejected });
  // A claim only shortens a request, never widens it.
  if (!(rounded < horizonDays)) return no('no-saving', { rejected });
  const walkDayMs = startOfLocalDay(subtractLocalDays(startedAt, rounded));
  return {
    lower: true, reason: null, horizonDays: rounded, savedDays: horizonDays - rounded, gapStartMs, walkStartMs,
    servedFromMs: startOfLocalDay(requestStartMs), servedToMs: walkDayMs,
    spans: usable.filter(span => span.toMs > requestStartMs && span.fromMs < walkDayMs), rejected,
  };
}

/** The unique listing keys one claim's run showed for its search key, or null when the loaded sightings are not exactly what it recorded. */
function claimSightings(claim, sightings) {
  const seen = new Map();
  for (const sighting of Array.isArray(sightings) ? sightings : []) {
    if (sighting?.recordType !== 'sighting' || sighting.runId !== claim.runId || sighting.searchKey !== claim.searchKey || !sighting.listingKey) continue;
    // The first (best ranked) sighting names the label; any dated one is enough.
    if (!seen.has(sighting.listingKey) || (!seen.get(sighting.listingKey) && sighting.posted)) seen.set(sighting.listingKey, sighting.posted || null);
  }
  return seen.size === claim.sightingCount ? seen : null;
}

/** The listing keys a plan needs records for (those whose posted day, against the claim's own run, falls in a span it serves). */
export function neededListingKeys(plan, sightings) {
  const keys = new Set();
  for (const { claim, fromMs, toMs } of plan?.spans || []) {
    const seen = claimSightings(claim, sightings);
    if (!seen) continue;
    const walkedAt = Date.parse(claim.walkStartedAt);
    for (const [listingKey, posted] of seen) {
      const day = resolvedDay(posted, walkedAt);
      if (day != null && day >= Math.max(fromMs, plan.servedFromMs) && day < Math.min(toMs, plan.servedToMs)) keys.add(listingKey);
    }
  }
  return keys;
}

/**
 * The rows a plan serves instead of walking the covered days: each in-range sighted listing's card and text from its
 * archived record, through the detail-reuse serving rules. `{ ok: false, reason }` when any proof fails (an unloaded
 * or mismatched sighting set, an undated sighting, a listing without a servable detail record), so the caller walks
 * the whole request. The posted label becomes the absolute day resolved against the claim's own run (rule 6), so the
 * window filter decides by the same day however late the row is replayed.
 */
export function servedRowsForPlan({ plan, sightings = [], records = new Map(), platform, now = Date.now() } = {}) {
  if (!plan?.lower) return { ok: false, reason: 'no-plan' };
  const rows = new Map();
  for (const { claim, fromMs, toMs } of plan.spans) {
    const seen = claimSightings(claim, sightings);
    if (!seen) return { ok: false, reason: 'sighting-mismatch' };
    const walkedAt = Date.parse(claim.walkStartedAt);
    for (const [listingKey, posted] of seen) {
      const day = resolvedDay(posted, walkedAt);
      if (day == null) return { ok: false, reason: 'undated-sighting' };
      if (!(day >= Math.max(fromMs, plan.servedFromMs) && day < Math.min(toMs, plan.servedToMs))) continue;
      if (rows.has(listingKey)) continue;
      const record = records.get(listingKey);
      if (!record) return { ok: false, reason: 'no-record' };
      const card = { ...(record.card || {}), source: platform };
      const decision = evaluateArchiveServe({ card, record, platform, now, fromArchive: true });
      if (!decision.serve) return { ok: false, reason: `record-${decision.reason}` };
      const row = archivedPostingRow({ ...card, posted: localIsoDay(day) }, decision.fields);
      if (!row) return { ok: false, reason: 'record-no-text' };
      delete row.postedRecoveredByDetail;
      delete row.postedRecovered;
      delete row.salaryRecovered;
      rows.set(listingKey, row);
    }
  }
  return { ok: true, rows: [...rows.values()] };
}

// ---------------------------------------------------------------- run-start read

const failureReason = (message) => {
  const text = String(message || '');
  if (/timed out|timeout/i.test(text)) return 'timeout';
  if (/credential|could not load the default|unauthori[sz]ed|permission|authentication|invalid_grant|not logged in/i.test(text)) return 'no-credentials';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|network|offline|getaddrinfo|socket hang up/i.test(text)) return 'offline';
  return 'error';
};

/**
 * One run's coverage planner. `archiveRun` is the listing archive run (its search keys, pair keys, walk plan and
 * sightings). `plan()` reads the claims and sightings of the considered platforms in one bounded, time-limited step,
 * then the records of the listings a lowering would serve, and returns what to apply. Every failure returns no
 * lowering. Platforms outside `enabled` are planned only as evidence (`evidence: true`) and never applied.
 */
export function createCoverageRun({
  archiveRun, sourceIds = [], queries = [], pairs = null, runId = null, startedAt = Date.now(),
  windowDaysFor = () => null, postedSinceFor = () => null, cappedFor = () => false,
  enabled = new Set(), evidence = false, timeoutMs = COVERAGE_PLAN_TIMEOUT_MS,
  mirrorActive = isBigQueryMirrorActive, loadCoverage = queryListingCoverageSnapshot, loadRecords = queryListingArchiveSnapshot,
  now = Date.now, logger = null,
} = {}) {
  const considered = (Array.isArray(sourceIds) ? sourceIds : []).filter(id => CLAIM_PLATFORMS.has(id) && (enabled.has(id) || evidence));
  const state = { loaded: new Map(), perSource: {}, unavailableReason: null, ms: null, planned: false };
  const allEligiblePairs = (sourceId) => {
    const out = [];
    for (let index = 0; index < queries.length; index += 1) {
      if (typeof pairs?.eligible === 'function' && !pairs.eligible(sourceId, index)) continue;
      out.push(index);
    }
    return out;
  };
  const eligiblePairs = (sourceId) => allEligiblePairs(sourceId).filter(index => archiveRun.hasPairKey(sourceId, index));
  const empty = (extra = {}) => ({ horizonBySource: {}, postedSinceBySource: {}, skipped: [], servedByPair: new Map(), ...extra });

  const plan = async () => {
    const started = Date.now();
    if (considered.length === 0) return empty();
    if (!mirrorActive()) { state.unavailableReason = 'mirror-off'; state.planned = true; return empty(); }
    let timer = null;
    try {
      const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(1, timeoutMs)); timer.unref?.(); });
      const work = planInner();
      const outcome = await Promise.race([work.catch(() => 'error'), deadline]);
      clearTimeout(timer);
      state.planned = true;
      state.ms = Date.now() - started;
      const failed = outcome === 'timeout' || outcome === 'error';
      recordBigQueryTiming({ kind: 'coverage-read', ms: state.ms, ok: !failed, count: considered.length, ...(failed ? { reason: outcome } : {}) });
      if (failed) { state.unavailableReason = outcome === 'error' ? 'error' : 'timeout'; return empty(); }
      return outcome;
    } catch (error) {
      clearTimeout(timer);
      state.planned = true;
      state.unavailableReason = failureReason(error?.message);
      return empty();
    }
  };

  async function planInner() {
    const applied = empty();
    const since = new Date(startedAt - ARCHIVE_SNAPSHOT_LOOKBACK_MS).toISOString();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    const loadedBySource = await Promise.all(considered.map(async (sourceId) => {
      const keys = [...new Set(eligiblePairs(sourceId).map(index => archiveRun.pairKey(sourceId, index)))];
      if (keys.length === 0) return [sourceId, null];
      const requestStart = Number(postedSinceFor(sourceId));
      const coveredSince = Number.isFinite(requestStart) ? new Date(requestStart - DAY_MS).toISOString() : null;
      try { return [sourceId, await loadCoverage({ platform: sourceId, searchKeys: keys, coveredSince, timeoutMs })]; } catch (error) { return [sourceId, { ok: false, error: String(error?.message || error) }]; }
    }));
    for (const [sourceId, result] of loadedBySource) {
      if (!result) continue;
      state.loaded.set(sourceId, result);
      const entry = state.perSource[sourceId] = { applied: enabled.has(sourceId), pairs: 0, pairsWithClaim: 0, claims: result.ok ? result.claims.length : 0, sightings: result.ok ? result.sightings.length : 0, lowered: false, wouldLowerDays: 0, reason: null, reasons: {} };
      if (!result.ok) { entry.reason = `snapshot-${failureReason(result.error)}`; continue; }
      if (result.truncated) { entry.reason = 'snapshot-truncated'; continue; }
      // A pair without a search key cannot be proven, and a source has one horizon.
      if (allEligiblePairs(sourceId).some(index => !archiveRun.hasPairKey(sourceId, index))) { entry.reason = 'pair-without-key'; continue; }
      // A request with a page or row cap would read only the newest listings alone; served archive rows would exceed that.
      if (allEligiblePairs(sourceId).some(index => cappedFor(sourceId, index))) { entry.reason = 'request-capped'; continue; }
      const horizonDays = Number(windowDaysFor(sourceId));
      const requestStartMs = Number(postedSinceFor(sourceId));
      const plans = [];
      for (const index of eligiblePairs(sourceId)) {
        const searchKey = archiveRun.pairKey(sourceId, index);
        const pairPlan = planCoverageGap({ platform: sourceId, searchKey, claims: result.claims, requestStartMs, startedAt, horizonDays, runId, timeZone: zone });
        entry.pairs += 1;
        if (pairPlan.lower) entry.pairsWithClaim += 1;
        else entry.reasons[pairPlan.reason] = (entry.reasons[pairPlan.reason] || 0) + 1;
        plans.push({ index, searchKey, pairPlan });
      }
      // A source has one horizon: every eligible pair must have a proof, and the walk goes as deep as the deepest.
      if (plans.length === 0 || plans.some(item => !item.pairPlan.lower)) { entry.reason = plans.length === 0 ? 'no-pairs' : 'pair-without-proof'; continue; }
      const horizon = Math.max(...plans.map(item => item.pairPlan.horizonDays));
      const walkStartMs = startOfLocalDay(subtractLocalDays(startedAt, horizon));
      for (const item of plans) item.sourcePlan = { ...item.pairPlan, servedToMs: walkStartMs, horizonDays: horizon };
      // Records for every listing the lowering would serve.
      const needed = new Set();
      for (const item of plans) for (const key of neededListingKeys(item.sourcePlan, result.sightings)) needed.add(key);
      if (needed.size > COVERAGE_MAX_SERVED_KEYS) { entry.reason = 'too-many-listings'; continue; }
      let records = new Map();
      if (needed.size > 0) {
        let loaded = null;
        try { loaded = await loadRecords({ platform: sourceId, listingKeys: [...needed], since, timeoutMs }); } catch { loaded = null; }
        if (!loaded?.ok) { entry.reason = `records-${failureReason(loaded?.error)}`; continue; }
        records = loaded.byListingKey || new Map();
      }
      const servedByPair = new Map();
      let failed = null;
      for (const item of plans) {
        const served = servedRowsForPlan({ plan: item.sourcePlan, sightings: result.sightings, records, platform: sourceId, now: now() });
        if (!served.ok) { failed = served.reason; break; }
        servedByPair.set(`${sourceId}#${item.index}`, { queryIndex: item.index, rows: served.rows });
      }
      if (failed) { entry.reason = failed; continue; }
      entry.lowered = true;
      entry.wouldLowerDays = windowDaysFor(sourceId) - horizon;
      entry.servedRows = [...servedByPair.values()].reduce((sum, item) => sum + item.rows.length, 0);
      // Shadow platforms report what a lowering would have saved and change nothing.
      if (!enabled.has(sourceId)) continue;
      applied.horizonBySource[sourceId] = horizon;
      applied.postedSinceBySource[sourceId] = walkStartMs;
      for (const [name, value] of servedByPair) applied.servedByPair.set(name, value);
    }
    return applied;
  }

  /**
   * Passive E2: the same search key walked by an earlier claim and by this run, over the days both prove. Counts the
   * listings the claim saw that this walk did not (`missingNow`) and the ones this walk saw that the claim lacked
   * (`lateIndexed`). Needs the loaded claims and this run's sightings; no provider call.
   */
  const claimEvidence = () => {
    const out = {};
    try {
      const mine = archiveRun.sightingsView();
      for (const [sourceId, result] of state.loaded) {
        if (!result?.ok || result.truncated) continue;
        const horizonDays = archiveRun.walkHorizonFor(sourceId);
        for (const index of eligiblePairs(sourceId)) {
          const searchKey = archiveRun.pairKey(sourceId, index);
          const { usable } = usableClaims({ claims: result.claims, platform: sourceId, searchKey, startedAt, runId });
          if (usable.length === 0) continue;
          const walkFrom = startOfLocalDay(subtractLocalDays(startedAt, horizonDays), 1);
          const walkTo = startOfLocalDay(startedAt);
          const nowKeys = new Map();
          for (const sighting of mine) {
            if (sighting.sourceId !== sourceId || sighting.searchKey !== searchKey) continue;
            const day = resolvedDay(sighting.posted, startedAt);
            if (day != null) nowKeys.set(sighting.key, day);
          }
          for (const { claim, fromMs, toMs } of usable) {
            const seen = claimSightings(claim, result.sightings);
            if (!seen) continue;
            const from = Math.max(fromMs, walkFrom);
            const to = Math.min(toMs, walkTo);
            if (!(from < to)) continue;
            const claimed = new Set();
            for (const [listingKey, posted] of seen) {
              const day = resolvedDay(posted, Date.parse(claim.walkStartedAt));
              if (day != null && day >= from && day < to) claimed.add(listingKey);
            }
            let missingNow = 0; let lateIndexed = 0;
            for (const listingKey of claimed) if (!nowKeys.has(listingKey)) missingNow += 1;
            for (const [listingKey, day] of nowKeys) if (day >= from && day < to && !claimed.has(listingKey)) lateIndexed += 1;
            out[`${sourceId}:${searchKey.slice(0, 8)}:${String(claim.runId).slice(0, 8)}`] = { claimed: claimed.size, missingNow, lateIndexed, overlapFrom: localIsoDay(from), overlapTo: localIsoDay(startOfLocalDay(to, -1)) };
            if (Object.keys(out).length >= 40) return out;
          }
        }
      }
    } catch (error) {
      try { logger?.warn?.(`[ListingCoverage] evidence skipped: ${error?.message || error}`); } catch { /* logging never fails a run */ }
    }
    return out;
  };

  /** What `lastRunSavings.archive.coverage` records. */
  const summary = () => ({
    version: 1,
    enabledPlatforms: [...enabled].filter(id => CLAIM_PLATFORMS.has(id)).sort(),
    evidenceOnly: evidence,
    considered: [...considered].sort(),
    planned: state.planned,
    unavailableReason: state.unavailableReason,
    ms: state.ms,
    platforms: Object.fromEntries(Object.entries(state.perSource).map(([id, entry]) => [id, { ...entry, reasons: { ...entry.reasons } }])),
    evidence: { claims: claimEvidence() },
  });

  return { plan, summary, claimEvidence, considered };
}
