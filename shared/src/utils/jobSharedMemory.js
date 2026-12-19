// Pure helpers for the scan memory both job apps share (keys and merging).
import { normalizeStructuredLocation } from './jobSearchLocations.js';

export const MAX_QUERY_BUNDLES = 20;

const clean = value => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const isObj = value => !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const num = value => (Number.isFinite(value) ? value : null);

/** Stable key for a place and role set; '' without a country or a title. */
export function scanMemoryKey(location, roleTitles) {
  const loc = normalizeStructuredLocation(location);
  const country = clean(loc.country);
  const titles = [...new Set((Array.isArray(roleTitles) ? roleTitles : []).map(clean).filter(Boolean))].sort();
  if (!country || titles.length === 0) return '';
  return JSON.stringify([clean(loc.city), clean(loc.subdivision), country, titles]);
}

/** Stable key for a role lock: the career snapshot and the exact preferences text. */
export function roleLockKey(careerSnapshotId, preferences) {
  const id = String(careerSnapshotId ?? '').trim();
  const text = String(preferences ?? '').trim();
  if (!id || !text) return '';
  return JSON.stringify(['roles', id, text]);
}

/** Stable key for the AI-written Search Preferences of a career snapshot. */
export function aiDraftKey(careerSnapshotId) {
  const id = String(careerSnapshotId ?? '').trim();
  return id ? JSON.stringify(['draft', id]) : '';
}

const draftStamp = draft => {
  if (!isObj(draft)) return null;
  const t = Date.parse(draft.draftedAt);
  return Number.isFinite(t) ? t : null;
};

const lockStamp = lock => (isObj(lock) && isObj(lock.resolvedRolesMeta) ? num(lock.resolvedRolesMeta.derivedAt) : null);

function laterOf(a, b) {
  const x = num(a);
  const y = num(b);
  if (x == null) return y;
  if (y == null) return x;
  return Math.max(x, y);
}

function mergeCoverage(a, b) {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const ea = hasOwn(a, id) ? a[id] : null;
    const eb = hasOwn(b, id) ? b[id] : null;
    if (!eb) out[id] = ea;
    else if (!ea) out[id] = eb;
    else {
      const bWins = (num(eb.completedAt) ?? -Infinity) > (num(ea.completedAt) ?? -Infinity);
      out[id] = mergeLocations(bWins ? eb : ea, bWins ? ea : eb);
    }
  }
  return out;
}

const MAX_OTHER_LOCATIONS = 5;

// Keeps the winner, plus the newest bookmark per other location from both sides.
function mergeLocations(winner, loser) {
  const own = typeof winner.locationKey === 'string' ? winner.locationKey : '';
  const best = {};
  const offer = (key, bookmark) => {
    if (!key || key === own || !isObj(bookmark)) return;
    const { locationKey: _k, otherLocations: _o, ...kept } = bookmark;
    if (!hasOwn(best, key) || (num(kept.completedAt) ?? -Infinity) > (num(best[key].completedAt) ?? -Infinity)) best[key] = kept;
  };
  for (const side of [winner, loser]) {
    for (const [key, bookmark] of Object.entries(isObj(side.otherLocations) ? side.otherLocations : {})) offer(key, bookmark);
    if (typeof side.locationKey === 'string') offer(side.locationKey, side);
  }
  const keys = Object.keys(best)
    .sort((x, y) => (num(best[y].completedAt) ?? -Infinity) - (num(best[x].completedAt) ?? -Infinity))
    .slice(0, MAX_OTHER_LOCATIONS);
  const { otherLocations: _drop, ...rest } = winner;
  if (keys.length === 0) return rest;
  return { ...rest, otherLocations: Object.fromEntries(keys.map(key => [key, best[key]])) };
}

// Per source, take the map entry from whichever input has the newer coverage.
function mergeFollowing(mapA, mapB, covA, covB) {
  const out = {};
  for (const id of new Set([...Object.keys(mapA), ...Object.keys(mapB)])) {
    const ca = hasOwn(covA, id) ? num(covA[id]?.completedAt) : null;
    const cb = hasOwn(covB, id) ? num(covB[id]?.completedAt) : null;
    let fromB;
    if (ca == null && cb == null) fromB = !hasOwn(mapA, id);
    else fromB = (cb ?? -Infinity) > (ca ?? -Infinity);
    const map = fromB ? mapB : mapA;
    if (hasOwn(map, id)) out[id] = map[id];
  }
  return out;
}

export function mergeQueryBundles(a, b, cap = MAX_QUERY_BUNDLES) {
  const merged = {};
  for (const source of [a, b]) {
    if (!isObj(source)) continue;
    for (const [key, bundle] of Object.entries(source)) {
      if (!isObj(bundle)) continue;
      const have = merged[key];
      if (!have || (num(bundle.savedAt) ?? -Infinity) > (num(have.savedAt) ?? -Infinity)) merged[key] = bundle;
    }
  }
  const newest = Object.entries(merged)
    .sort((x, y) => (num(y[1].savedAt) ?? -Infinity) - (num(x[1].savedAt) ?? -Infinity))
    .slice(0, cap);
  return Object.fromEntries(newest);
}

/** Merges two scan entries without mutating either. */
export function mergeScanEntry(a, b) {
  const ea = isObj(a) ? a : {};
  const eb = isObj(b) ? b : {};
  const covA = isObj(ea.sourceCoverage) ? ea.sourceCoverage : {};
  const covB = isObj(eb.sourceCoverage) ? eb.sourceCoverage : {};
  const out = {};
  const coverage = mergeCoverage(covA, covB);
  if (Object.keys(coverage).length) out.sourceCoverage = coverage;
  for (const field of ['sourceReadLedger', 'sourceOwedListings']) {
    const merged = mergeFollowing(isObj(ea[field]) ? ea[field] : {}, isObj(eb[field]) ? eb[field] : {}, covA, covB);
    if (Object.keys(merged).length || isObj(ea[field]) || isObj(eb[field])) out[field] = merged;
  }
  for (const field of ['lastCompletedRunAt', 'lastSearchCoverageStartedAt']) {
    const later = laterOf(ea[field], eb[field]);
    if (later != null) out[field] = later;
  }
  const bundles = mergeQueryBundles(ea.queryBundles, eb.queryBundles);
  if (Object.keys(bundles).length || isObj(ea.queryBundles) || isObj(eb.queryBundles)) out.queryBundles = bundles;
  const lockA = isObj(ea.roleLock) ? ea.roleLock : null;
  const lockB = isObj(eb.roleLock) ? eb.roleLock : null;
  const lock = lockA && lockB ? ((lockStamp(lockB) ?? -Infinity) > (lockStamp(lockA) ?? -Infinity) ? lockB : lockA) : (lockA || lockB);
  if (lock) out.roleLock = lock;
  const dA = isObj(ea.aiSearchPreferences) ? ea.aiSearchPreferences : null;
  const dB = isObj(eb.aiSearchPreferences) ? eb.aiSearchPreferences : null;
  const draft = dA && dB ? ((draftStamp(dB) ?? -Infinity) > (draftStamp(dA) ?? -Infinity) ? dB : dA) : (dA || dB);
  if (draft) out.aiSearchPreferences = draft;
  return structuredClone(out);
}

/** Newest-activity stamp of an entry, to cap a store of entries. */
export function scanEntryRecency(entry) {
  let latest = laterOf(entry?.lastCompletedRunAt, entry?.lastSearchCoverageStartedAt) ?? 0;
  latest = Math.max(latest, lockStamp(entry?.roleLock) ?? 0);
  latest = Math.max(latest, draftStamp(entry?.aiSearchPreferences) ?? 0);
  for (const cov of Object.values(isObj(entry?.sourceCoverage) ? entry.sourceCoverage : {})) latest = Math.max(latest, num(cov?.completedAt) ?? 0);
  for (const bundle of Object.values(isObj(entry?.queryBundles) ? entry.queryBundles : {})) latest = Math.max(latest, num(bundle?.savedAt) ?? 0);
  return latest;
}
