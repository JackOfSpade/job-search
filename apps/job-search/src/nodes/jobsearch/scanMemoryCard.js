// Pure bridge between a Job Search card and the shared scan memory (no React, no window).
import { locationToLegacyText } from '../../../../../shared/src/utils/jobSearchLocations.js';
import { buildPassMemberData, listCardPasses, passPatchToCardPatch } from '../../../../../shared/src/utils/jobSearchPasses.js';
import { aiDraftKey, mergeScanEntry, roleLockKey, scanMemoryKey } from '../../../../../shared/src/utils/jobSharedMemory.js';
import { hasResolvedRoleLock, roleLockMatchesPreferences, searchPreferencesAuthor } from '../../../../../shared/src/utils/jobSearchRunPrep.js';

const isObj = value => !!value && typeof value === 'object' && !Array.isArray(value);
const titleList = list => (Array.isArray(list) ? list.filter(t => typeof t === 'string' && t.trim()) : []);
const LEDGER_FIELDS = ['sourceReadLedger', 'sourceOwedListings'];
const ENTRY_FIELDS = ['sourceCoverage', ...LEDGER_FIELDS, 'lastCompletedRunAt', 'lastSearchCoverageStartedAt'];

/** The role titles the card actually searches. */
export function roleTitlesOf(data) {
  const resolved = titleList(data?.resolvedRoles);
  if (resolved.length) return resolved;
  const pinned = titleList(data?.pinnedTitles);
  if (pinned.length) return pinned;
  const plan = titleList(data?.jobPreferencePlan?.titles);
  if (plan.length) return plan;
  return titleList(data?.jobPreferencesInterpretation?.titles);
}

export function passScanKeys(cardData) {
  const titles = roleTitlesOf(cardData);
  const out = [];
  for (const pass of listCardPasses(cardData)) {
    const key = scanMemoryKey(pass.location, titles);
    if (!key) continue;
    out.push({ passKey: pass.passKey, index: pass.index, key, locationText: locationToLegacyText(pass.location) });
  }
  return out;
}

export function publishEntries(cardData) {
  const out = {};
  for (const { passKey, key } of passScanKeys(cardData)) {
    const view = buildPassMemberData(cardData, passKey);
    if (!view) continue;
    const entry = {};
    for (const field of ENTRY_FIELDS) if (view[field] != null) entry[field] = structuredClone(view[field]);
    const cacheKey = view.queryCacheKey;
    if (cacheKey && Array.isArray(view.queries) && view.queries.length > 0) {
      entry.queryBundles = {
        [cacheKey]: {
          queries: structuredClone(view.queries),
          queryModel: view.queryModel ?? null,
          queryCount: view.queryCount ?? null,
          queryCareerSnapshotId: view.queryCareerSnapshotId ?? null,
          savedAt: Number.isFinite(view.lastCompletedRunAt) ? view.lastCompletedRunAt : 0,
        },
      };
    }
    out[key] = entry;
  }
  if (hasResolvedRoleLock(cardData)) {
    const meta = cardData.resolvedRolesMeta;
    const lockKey = roleLockKey(meta.careerSnapshotId, meta.briefFingerprint);
    if (lockKey) {
      out[lockKey] = {
        roleLock: structuredClone({
          searchBriefPlan: cardData.searchBriefPlan ?? null,
          resolvedRoles: titleList(cardData.resolvedRoles),
          resolvedRolesMeta: meta,
        }),
      };
    }
  }
  const draftKey = aiDraftKey(cardData?.careerSnapshotId);
  if (draftKey && searchPreferencesAuthor(cardData) === 'ai' && isObj(cardData.aiSearchPreferences)) {
    out[draftKey] = { aiSearchPreferences: structuredClone(cardData.aiSearchPreferences) };
  }
  return out;
}

/** The shared key under which this card would look for an AI draft; '' when it cannot. */
export function aiDraftAdoptionKey(cardData, fallbackSnapshotId) {
  return aiDraftKey(cardData?.careerSnapshotId || fallbackSnapshotId);
}

/** A card patch adopting a shared AI draft into an empty, never-drafted box, or null. */
export function adoptAiDraft(cardData, entries, fallbackSnapshotId) {
  if (!isObj(cardData) || !isObj(entries)) return null;
  if (String(cardData.jobPreferences ?? '').trim()) return null;
  if (cardData.aiSearchPreferences != null || hasResolvedRoleLock(cardData)) return null;
  const key = aiDraftAdoptionKey(cardData, fallbackSnapshotId);
  if (!key) return null;
  const draft = isObj(entries[key]) ? entries[key].aiSearchPreferences : null;
  if (!isObj(draft) || typeof draft.text !== 'string' || !draft.text.trim()) return null;
  const snapshotId = String(cardData.careerSnapshotId || fallbackSnapshotId).trim();
  if (String(draft.careerSnapshotId ?? '').trim() !== snapshotId) return null;
  return { jobPreferences: draft.text, aiSearchPreferences: structuredClone(draft) };
}

/** The shared key under which this card would look for a role lock; '' when it cannot. */
export function roleLockAdoptionKey(cardData, fallbackSnapshotId) {
  const snapshotId = cardData?.careerSnapshotId || fallbackSnapshotId;
  return roleLockKey(snapshotId, cardData?.jobPreferences);
}

/** A card patch adopting a shared role lock, or null when none applies. */
export function adoptRoleLock(cardData, entries, fallbackSnapshotId) {
  if (!isObj(cardData) || !isObj(entries)) return null;
  const snapshotId = cardData.careerSnapshotId || fallbackSnapshotId;
  const key = roleLockAdoptionKey(cardData, fallbackSnapshotId);
  if (!key) return null;
  if (roleLockMatchesPreferences(cardData, snapshotId)) return null;
  const lock = isObj(entries[key]) ? entries[key].roleLock : null;
  if (!isObj(lock) || !isObj(lock.resolvedRolesMeta)) return null;
  const plan = lock.searchBriefPlan ?? null;
  const patch = {
    searchBriefPlan: structuredClone(plan),
    resolvedRoles: structuredClone(titleList(lock.resolvedRoles)),
    resolvedRolesMeta: structuredClone(lock.resolvedRolesMeta),
    jobPreferencePlan: structuredClone(plan),
    jobPreferencesInterpretation: structuredClone(plan),
    pinnedTitles: structuredClone(titleList(lock.resolvedRoles)),
  };
  return roleLockMatchesPreferences({ ...cardData, ...patch }, snapshotId) ? patch : null;
}

export function findQueryBundle(entries, key, cacheKey) {
  const bundle = isObj(entries) && isObj(entries[key]) && cacheKey ? entries[key].queryBundles?.[cacheKey] : null;
  return isObj(bundle) ? bundle : null;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isObj(value)) return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'undefined';
}

const isEmpty = value => value == null || (isObj(value) && Object.keys(value).length === 0);

function withLocation(map, locationText) {
  const out = {};
  for (const [id, value] of Object.entries(isObj(map) ? map : {})) {
    out[id] = isObj(value) ? { ...value, locationKey: locationText } : value;
  }
  return out;
}

function passPatch(view, entry, locationText) {
  const incoming = {};
  for (const field of ENTRY_FIELDS) if (entry[field] != null) incoming[field] = entry[field];
  for (const field of LEDGER_FIELDS) if (incoming[field]) incoming[field] = withLocation(incoming[field], locationText);
  const local = {};
  for (const field of ENTRY_FIELDS) if (view[field] != null) local[field] = view[field];
  const merged = mergeScanEntry(local, incoming);
  const patch = {};
  for (const field of ENTRY_FIELDS) {
    if (isEmpty(merged[field]) && isEmpty(local[field])) continue;
    if (stable(merged[field]) !== stable(local[field])) patch[field] = merged[field];
  }
  const hasQueries = Array.isArray(view.queries) && view.queries.length > 0;
  const bundle = !hasQueries && view.queryCacheKey ? entry.queryBundles?.[view.queryCacheKey] : null;
  if (isObj(bundle) && Array.isArray(bundle.queries) && bundle.queries.length > 0) {
    patch.queries = structuredClone(bundle.queries);
    if (bundle.queryModel != null) patch.queryModel = bundle.queryModel;
    if (bundle.queryCount != null) patch.queryCount = bundle.queryCount;
    if (bundle.queryCareerSnapshotId != null) patch.queryCareerSnapshotId = bundle.queryCareerSnapshotId;
  }
  return patch;
}

/** A card patch adopting newer shared entries, or null when nothing is newer. */
export function adoptEntries(cardData, entries) {
  if (!isObj(entries)) return null;
  let current = cardData;
  let combined = {};
  for (const { passKey, key, locationText } of passScanKeys(cardData)) {
    if (!isObj(entries[key])) continue;
    const view = buildPassMemberData(current, passKey);
    if (!view) continue;
    const memberPatch = passPatch(view, entries[key], locationText);
    if (Object.keys(memberPatch).length === 0) continue;
    const cardPatch = passPatchToCardPatch(current, passKey, memberPatch);
    combined = { ...combined, ...cardPatch };
    current = { ...current, ...cardPatch };
  }
  return Object.keys(combined).length ? combined : null;
}
