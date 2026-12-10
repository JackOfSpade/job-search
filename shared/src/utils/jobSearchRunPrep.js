/**
 * Pure run-preparation helpers shared by a Job Search card and a Job Search
 * Coordinator. The first group was moved here unchanged from
 * apps/job-search/src/nodes/JobSearchNode.jsx so both nodes read preferences, a
 * role lock and a search window the same way; the second group
 * (prepareMemberRun) is the Coordinator's per-member preparation.
 * Nothing here touches React, the DOM or Electron: the IPC surface is injected.
 */
import { careerSnapshotBindingMatches, buildJobCareerQueryCacheKey } from './jobCareerSnapshotBinding.js';
import { createPrefixedManualAiRunId } from '../nodes/jobsearch/manualAiRunReceipts.js';
import {
  jobSearchNextAnchor,
  normalizeJobSearchInitialLookbackDays,
  resolveJobSearchDateWindow,
} from './jobSearchDateWindow.js';
import { getSearchLocation, normalizeRemoteResidences } from './jobSearchLocations.js';
import { buildPinnedTitleQueryBundle, flattenJobSearchQueries } from './jobSearchQueries.js';

export function initialJobSearchLookbackDays(data) {
  // A canvas saved before this dedicated field existed may still have its
  // pre-first-run preference in the retired maxAgeDays slot. Migrate on read;
  // new edits persist only initialLookbackDays.
  return normalizeJobSearchInitialLookbackDays(data?.initialLookbackDays ?? data?.maxAgeDays);
}

export function nextJobSearchWindow(data, nodeId) {
  const anchor = jobSearchNextAnchor(data, nodeId);
  return {
    anchor,
    window: resolveJobSearchDateWindow(
      anchor.timestamp,
      new Date(),
      initialJobSearchLookbackDays(data),
    ),
  };
}

export function createManualAiRunId(nodeId) {
  return createPrefixedManualAiRunId('job-search', nodeId);
}

// --- Title derivation: one AI-determined list, one consumer ---------------
//
// `preferencePlan.titles` is the AI's role determination for these preferences (see
// jobPreferences.js): if the free-text preferences themselves name job titles, the AI
// keeps them verbatim inside this list and expands around them (adjacent/
// related titles worth searching too); if the preferences name no titles at all,
// the AI works out suitable titles from the preferences plus the career profile.
// Either way there is exactly one resolved list, and it drives exactly one
// thing — the search QUERIES. There is no deterministic post-search title
// filter anymore (the old two-mode 'brief'-verbatim-gate/'generated'-gate-off
// split, and jobs.js's applyPinnedTitleGate, are both gone). Role relevance
// is now judged per-listing by the AI role screen that runs inside the
// preference evaluation batch call (main process — see
// shared/electron/ipc/jobPreferences.js). That screen fails OPEN, deliberately
// UNLIKE its siblings in the same call: a strict preference item fails CLOSED
// (an `unverified` outcome drops the job, because an unproven hard
// requirement is not a satisfied one), whereas an `unclear` role verdict
// KEEPS the job. The asymmetry is the whole point — the gate this replaced
// was removed for over-dropping, so the thing replacing it must never
// discard a listing merely because the model could not tell.
// The structured plan titles are authoritative and are never comma-split.
export function deriveSearchTitles(preferencePlan) {
  return Array.isArray(preferencePlan?.titles)
    ? preferencePlan.titles.filter(t => typeof t === 'string' && t.trim())
    : [];
}

// FIX 2 (defence-in-depth): `resolvedRoles.length > 0` used to be the lock-
// existence sentinel everywhere in this module. A resolution that
// legitimately yields ZERO titles (a valid outcome — see resolveSearchRoles)
// still WRITES `resolvedRoles: []`, which that sentinel cannot distinguish
// from "this hub has never locked". Every future scan then re-pays the
// expensive two-pass interpretation handoff (a human copy/paste with no
// timeout) FOREVER, and settingsFrozen never engages. `resolvedRolesMeta` is
// written IFF a resolution actually ran (see freshRoleLockPatch below), so it
// is the one sentinel that is true exactly when the lock exists, empty result
// or not. Every lock-existence check in this module must go through this
// helper instead of re-deriving `resolvedRoles.length > 0` inline.
export function hasResolvedRoleLock(source) {
  return !!(source && typeof source === 'object'
    && source.resolvedRolesMeta && typeof source.resolvedRolesMeta === 'object');
}

// A role lock is reusable only for the exact normalized preferences that produced
// it. The sentinel above still controls the UI's non-preferences setting freeze;
// this separate check lets an edited completed preferences invalidate just its role
// plan for a direct re-scan.
export function roleLockMatchesPreferences(source, careerSnapshotId) {
  return hasResolvedRoleLock(source)
    && careerSnapshotBindingMatches(source.resolvedRolesMeta, careerSnapshotId)
    && typeof source.resolvedRolesMeta?.briefFingerprint === 'string'
    && source.resolvedRolesMeta.briefFingerprint === String(source.jobPreferences || '').trim();
}

// ── AI-written Search Preferences ──────────────────────────────────────────
// An empty Search Preferences box is filled by the AI before roles resolve
// (ensureSearchPreferences below), and the text then takes the one path typed
// preferences take. `aiSearchPreferences` records exactly what the AI wrote
// and for which career snapshot. The text counts as AI-written only while the
// box still holds exactly that text: the first manual edit makes it the
// user's, which also hides the box's AI-written marker.
export function searchPreferencesAuthor(source) {
  const text = String(source?.jobPreferences || '').trim();
  const draft = source?.aiSearchPreferences;
  return !!text && typeof draft?.text === 'string' && draft.text.trim() === text ? 'ai' : 'user';
}

// The AI writes Search Preferences when the box is empty, and writes them again
// when the box still holds its untouched text from an older career snapshot.
// Preferences the user wrote or edited are never replaced.
export function needsAiSearchPreferences(source, careerSnapshotId) {
  const text = String(source?.jobPreferences || '').trim();
  if (!text) return true;
  return searchPreferencesAuthor(source) === 'ai'
    && !careerSnapshotBindingMatches({ careerSnapshotId: source.aiSearchPreferences.careerSnapshotId }, careerSnapshotId);
}

/**
 * Returns the Search Preferences a run resolves roles from, asking the AI to
 * write them first when needsAiSearchPreferences says so. `patch` (null when
 * nothing was written) puts the text in the box and records it as AI-written;
 * the caller commits it with the rest of its run state.
 */
export async function ensureSearchPreferences({
  data, careerSnapshotId, profile, careerData, nodeId, manualAiRunId = null, api,
  isCancelled = () => false, isCurrent = () => true,
}) {
  const current = String(data?.jobPreferences || '').trim();
  if (!needsAiSearchPreferences(data, careerSnapshotId)) {
    return { jobPreferences: current, preferencesAuthor: searchPreferencesAuthor(data), patch: null };
  }
  if (typeof api?.draftSearchPreferences !== 'function') {
    throw new Error('Writing Search Preferences is unavailable. Restart the app and try again.');
  }
  const result = await api.draftSearchPreferences({ profile, careerData, careerSnapshotId, nodeId, manualAiRunId });
  if (isCancelled()) return { cancelled: true };
  if (!isCurrent()) return { superseded: true };
  if (result?.success === false) throw new Error(result.error || 'Failed to write Search Preferences');
  const text = String(result?.jobPreferences || '').trim();
  if (!text) throw new Error('The AI returned empty Search Preferences.');
  return {
    jobPreferences: text,
    preferencesAuthor: 'ai',
    patch: {
      jobPreferences: text,
      aiSearchPreferences: { text, careerSnapshotId, draftedAt: new Date().toISOString() },
    },
  };
}

export function careerDerivedStateMatches(source, careerSnapshotId) {
  return careerSnapshotBindingMatches({ careerSnapshotId: source?.careerDerivedSnapshotId }, careerSnapshotId);
}

// The main process accepts only this full-input parse fingerprint for durable
// recovery. Treat missing, legacy, or malformed values as non-recoverable;
// never synthesize identity from the mutable stored profile object.
export function normalizeResumeProfileFingerprint(value) {
  const fingerprint = typeof value === 'string' ? value.trim() : '';
  return /^[a-f0-9]{64}$/.test(fingerprint) ? fingerprint : '';
}

// A saved canvas has a durable run manifest until `complete-job-run` records a
// receipt and clears it. Never silently present a terminal result when that
// finalization failed: the data is still recoverable from the sidecars, but the
// user needs an explicit explanation instead of discovering a surprise Resume
// offer after restarting.
export function terminalFinalizationError(runId, canvasFilePath, completion) {
  if (!runId || !canvasFilePath) return null;
  // `ok` means the completion receipt write itself succeeded. The manifest is
  // no longer recoverable only when cleanup was also verified; `{ ok: true,
  // cleared: false }` deliberately reports a partial terminal transaction.
  if (completion?.ok === true && completion?.cleared === true) return null;
  return 'The job search reached a terminal state, but durable job-run finalization did not complete. '
    + 'Recovery data was kept; see Job Recovery Diagnostics before restarting or re-running.';
}

export function terminalResultDisposition(terminalOutcome) {
  if (terminalOutcome === 'zero') return 'empty-complete';
  if (terminalOutcome === 'populated') return 'scored';
  if (terminalOutcome === 'collection-only') return 'collection-only';
  if (terminalOutcome === 'preference-filtered') return 'preference-filtered';
  if (terminalOutcome === 'incomplete') return 'incomplete';
  return typeof terminalOutcome === 'string' && terminalOutcome ? terminalOutcome : null;
}

// ─── Location resolution cache ──────────────────────────────────────────────
// The resolver is a small AI call whose answer depends only on the location
// text (or, with no text, on the career profile the snapshot pins), so preferences
// edit that leaves both alone must not pay for it again. The cache lives on the
// node as `locationResolution` and is committed by the same patch that stores
// the canonical location.

/** Cache key: normalized location text, else the career snapshot id, else null (not cacheable). */
export function buildLocationResolutionKey({ preferredLocation, careerSnapshotId } = {}) {
  const text = String(preferredLocation ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  if (text) return `loc:${text}`;
  const snapshot = String(careerSnapshotId ?? '').trim();
  return snapshot ? `snap:${snapshot}` : null;
}

/** The stored resolution when it was made for this key and carries a canonical location; otherwise null. */
export function readLocationResolutionCache(data, key) {
  const cached = data?.locationResolution;
  if (!key || !cached || cached.key !== key || !cached.canonicalLocation) return null;
  return {
    success: true,
    canonicalLocation: cached.canonicalLocation,
    canonicalCountry: cached.canonicalCountry || '',
    cached: true,
  };
}

/** The record to store on the node after a successful resolver call (null when not cacheable). */
export function buildLocationResolutionRecord(key, locationResult, now = Date.now()) {
  if (!key || !locationResult?.success || !locationResult.canonicalLocation) return null;
  return {
    key,
    canonicalLocation: locationResult.canonicalLocation,
    canonicalCountry: locationResult.canonicalCountry || '',
    at: now,
  };
}

// ─── Per-member preparation for a Coordinator run ───────────────────────────
// The same preferences → role lock → location → queries sequence a Job Search card
// runs at its lane turn, as a function of the member's data. It writes nothing:
// the caller commits `memberPatch` onto the MEMBER node, so the member's own
// card reads exactly what a solo run would have left behind. `api` is the IPC
// surface (window.electronAPI in the renderer).

/**
 * @returns {Promise<{ cancelled: true } | { superseded: true } | {
 *   jobPreferences: string, plan: object|null, titles: string[],
 *   queries: object, flatQueries: string[], queryModel: object|null,
 *   canonicalLocation: string, canonicalCountry: string, queryCacheKey: string|null,
 *   reusedQueries: boolean, freshRoleLockPatch: object|null, memberPatch: object }>}
 */
export async function prepareMemberRun({
  data,
  nodeId,
  careerSnapshotId,
  profile,
  careerData,
  resumeFingerprint,
  preferredLocation,
  manualAiRunId = null,
  api,
  isCancelled = () => false,
  isCurrent = () => true,
  log = () => {},
}) {
  // Empty Search Preferences are written by the AI first; from here on they
  // are resolved exactly as typed preferences are.
  const ensured = await ensureSearchPreferences({
    data, careerSnapshotId, profile, careerData, nodeId, manualAiRunId, api, isCancelled, isCurrent,
  });
  if (ensured.cancelled) return { cancelled: true };
  if (ensured.superseded) return { superseded: true };
  const activeJobPreferences = ensured.jobPreferences;
  const preferencesPatch = ensured.patch;
  const lockSource = preferencesPatch ? { ...data, ...preferencesPatch } : data;
  // A role lock is reused verbatim for the exact preferences that produced
  // it, so a member that already ran solo spends no interpretation call here.
  const hasLockedRoles = roleLockMatchesPreferences(lockSource, careerSnapshotId);
  let plan = hasLockedRoles ? (data.searchBriefPlan ?? null) : null;
  let freshRoleLockPatch = null;
  if (!hasLockedRoles && api?.resolveSearchRoles) {
    const resolveResult = await api.resolveSearchRoles({
      jobPreferences: activeJobPreferences,
      preferencesAuthor: ensured.preferencesAuthor,
      profile,
      careerData,
      careerSnapshotId,
      nodeId,
      manualAiRunId,
    });
    if (isCancelled()) return { cancelled: true };
    if (!isCurrent()) return { superseded: true };
    if (resolveResult?.success === false) {
      throw new Error(resolveResult.error || 'Failed to understand Job Preferences');
    }
    plan = resolveResult?.plan || null;
    freshRoleLockPatch = {
      searchBriefPlan: plan,
      resolvedRoles: deriveSearchTitles(plan),
      resolvedRolesMeta: {
        derivedAt: new Date().toISOString(),
        briefFingerprint: activeJobPreferences,
        careerSnapshotId,
        roleAudit: resolveResult?.roleAudit || null,
      },
    };
  }
  const titles = deriveSearchTitles(plan);
  const queryCacheKey = buildJobCareerQueryCacheKey({
    careerSnapshotId,
    resumeFingerprint,
    jobPreferences: activeJobPreferences,
    preferredLocation,
    titles,
  });
  const reusedQueries = !!(
    profile
    && careerDerivedStateMatches(data, careerSnapshotId)
    && careerSnapshotBindingMatches({ careerSnapshotId: data?.queryCareerSnapshotId }, careerSnapshotId)
    && data?.queries
    && data?.queryCacheKey
    && data.queryCacheKey === queryCacheKey
  );
  let queriesResult;
  let locationResolutionRecord = null;
  if (reusedQueries) {
    queriesResult = { success: true, queries: data.queries, queryModel: data.queryModel || null };
    log(`[JobSearch][${nodeId}] Coordinator run: query inputs unchanged — reusing stored search queries`);
  } else {
    // Preferences are never empty here (ensureSearchPreferences), and non-empty
    // preferences always resolve to at least one title, so the titles are
    // searched directly and only the location needs resolving.
    if (titles.length === 0) throw new Error('No roles were resolved from Search Preferences; run the search again.');
    const locationKey = buildLocationResolutionKey({ preferredLocation, careerSnapshotId });
    const cachedLocation = readLocationResolutionCache(data, locationKey);
    const locationResult = cachedLocation || await api.resolveJobSearchLocation({
      profile, careerSnapshotId, nodeId, manualAiRunId, preferredLocation,
    });
    if (isCancelled()) return { cancelled: true };
    if (!isCurrent()) return { superseded: true };
    if (!locationResult?.success) throw new Error(locationResult?.error || 'Failed to resolve search location');
    // The Coordinator commits this patch onto the member node.
    locationResolutionRecord = cachedLocation ? null : buildLocationResolutionRecord(locationKey, locationResult);
    queriesResult = {
      success: true,
      queries: buildPinnedTitleQueryBundle(titles),
      queryModel: null,
      canonicalLocation: locationResult.canonicalLocation,
      canonicalCountry: locationResult.canonicalCountry || '',
    };
  }
  const flatQueries = flattenJobSearchQueries(queriesResult.queries);
  const queryModel = queriesResult.queryModel || null;
  const canonicalLocation = (reusedQueries ? data.canonicalLocation : queriesResult.canonicalLocation) || preferredLocation;
  // A remote-only fresh result may deliberately have no country; a retained
  // country is admissible only together with the same snapshot-bound cache.
  const canonicalCountry = reusedQueries ? (data.canonicalCountry || '') : (queriesResult.canonicalCountry || '');
  const memberPatch = {
    ...(preferencesPatch || {}),
    activeJobPreferences,
    jobPreferencePlan: plan,
    jobPreferencesInterpretation: plan,
    pinnedTitles: titles,
    ...(freshRoleLockPatch || {}),
    queryCount: flatQueries.length,
    queries: queriesResult.queries,
    queryModel,
    queryCacheKey,
    queryCareerSnapshotId: careerSnapshotId,
    careerDerivedSnapshotId: careerSnapshotId,
    canonicalLocation,
    canonicalCountry,
    resumeFingerprint,
    // The locations this run was configured with, refreshed at run start as a
    // solo run does; the Board's pay research reads them, not later edits.
    locationSnapshot: {
      searchLocation: getSearchLocation(data),
      remoteResidences: normalizeRemoteResidences(data?.remoteResidences),
    },
    ...(locationResolutionRecord ? { locationResolution: locationResolutionRecord } : {}),
  };
  return {
    jobPreferences: activeJobPreferences, plan, titles,
    queries: queriesResult.queries, flatQueries, queryModel,
    canonicalLocation, canonicalCountry, queryCacheKey, reusedQueries,
    freshRoleLockPatch, memberPatch,
  };
}
