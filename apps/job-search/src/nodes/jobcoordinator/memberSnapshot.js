/**
 * Building a Coordinator run from its members, as pure functions: what each
 * member contributes (its snapshot, contract section 1), how those merge into
 * the run's one search-jobs payload, and the member's own label.
 * The React side lives in useCoordinatorRun.js.
 */
import { ACTIVE_JOB_SOURCES } from '../../../../../shared/src/utils/constants.js';
import { normalizeJobCollectionLimits } from '../../../../../shared/src/utils/jobCollectionLimits.js';
import { getRunnableJobSourceIds, normalizeEnabledJobSourceIds } from '../../../../../shared/src/utils/jobPlatformSelection.js';
import { getSearchLocation, locationToLegacyText } from '../../../../../shared/src/utils/jobSearchLocations.js';
import { multiLocationSearchCountry } from '../../../../../shared/src/utils/jobSearchPasses.js';
import {
  coverageSourceIdsForLocation,
  resolveJobSearchSourceWindows,
  resolveSourceQueryKnowledge,
  serializeJobSearchWindow,
  sourceFinishedQueriesForRun,
  sourceOwedKeysForRun,
  sourceReadContextKey,
  sourceReadKeysForRun,
} from '../../../../../shared/src/utils/jobSearchSourceCoverage.js';
import {
  coordinatorLastCompletedRunAt,
  coordinatorProfileFingerprintInput,
  coordinatorRunLimits,
  coordinatorUnionSources,
  mergeCoordinatorQueries,
} from '../../../../../shared/src/utils/jobCoordinatorPlan.js';
import { resolveJobSearchDateWindow } from '../../../../../shared/src/utils/jobSearchDateWindow.js';
import { initialJobSearchLookbackDays, normalizeResumeProfileFingerprint } from '../../../../../shared/src/utils/jobSearchRunPrep.js';

/** What a member's own settings say it will search, exactly as its solo run reads them. */
export function memberRunSettings(memberData) {
  const searchLocation = getSearchLocation(memberData || {});
  const locationText = locationToLegacyText(searchLocation);
  const limits = normalizeJobCollectionLimits(memberData?.collectionLimits);
  const enabled = normalizeEnabledJobSourceIds(memberData?.enabledSourceIds);
  const runnable = getRunnableJobSourceIds(enabled, ACTIVE_JOB_SOURCES, limits);
  // Platforms that cannot serve the member's country are left out, so they
  // raise no "skipped" notice and their never-moving bookmarks stay out of the window.
  const sourceIds = coverageSourceIdsForLocation(runnable, locationText);
  return { searchLocation, locationText, limits, enabled, runnable, sourceIds };
}

/** A member's name on the Coordinator: its first role and its place, as the Board labels it. */
export function memberLabel(data) {
  const location = String(data?.preferredLocation || data?.canonicalLocation || '').trim();
  const roles = Array.isArray(data?.resolvedRoles) && data.resolvedRoles.length > 0
    ? data.resolvedRoles
    : (Array.isArray(data?.pinnedTitles) ? data.pinnedTitles : []);
  const role = typeof roles[0] === 'string' ? roles[0].trim() : '';
  return [role, location].filter(Boolean).join(' · ') || 'Job Search';
}

export function coordinatorLabel(data) {
  const label = typeof data?.label === 'string' ? data.label.trim() : '';
  return label || 'Job Search Coordinator';
}

/**
 * The windows a member's snapshot will carry, from its own bookmarks alone (no
 * preparation needed), so a pre-search checkpoint can freeze them before the
 * member's AI steps run. Same inputs as buildMemberSnapshot, same result.
 */
export function memberSearchWindows({ memberId, data, now = new Date(), sourceIds = null }) {
  const settings = memberRunSettings(data);
  const due = Array.isArray(sourceIds) ? settings.sourceIds.filter(sourceId => sourceIds.includes(sourceId)) : settings.sourceIds;
  const windows = resolveJobSearchSourceWindows(data, memberId, due, now, initialJobSearchLookbackDays(data));
  return {
    sourceIds: due,
    searchWindow: windows.runWindow,
    sourceSearchWindows: windows.sourceWindows,
    lastCompletedRunAt: windows.runAnchor?.timestamp ?? null,
  };
}

/**
 * One member's frozen contribution. `local` is renderer-only bookkeeping the
 * per-member coverage commit needs (the member's own location key and read
 * context); it is saved beside the snapshot but never sent to the search.
 */
export function buildMemberSnapshot({ memberId, data, careerSnapshotId, prep, now = new Date(), sourceIds = null, multiLocation = false }) {
  const settings = memberRunSettings(data);
  // The platforms this member is due for after the 24-hour cooldown; a fresh
  // one is out of its windows, its run and its coverage commit.
  if (Array.isArray(sourceIds)) settings.sourceIds = settings.sourceIds.filter(sourceId => sourceIds.includes(sourceId));
  const windows = resolveJobSearchSourceWindows(
    data, memberId, settings.sourceIds, now, initialJobSearchLookbackDays(data),
  );
  // A platform with a bookmark but queries it never searched widens to the
  // first-scan lookback; the queries it knows are listed so they can resume.
  const lookbackDays = initialJobSearchLookbackDays(data);
  const knowledge = resolveSourceQueryKnowledge(data, memberId, settings.sourceIds, prep.flatQueries, now, lookbackDays);
  const knownQueryWindows = {};
  let searchWindow = windows.runWindow;
  let runAnchorTimestamp = windows.runAnchor?.timestamp ?? null;
  for (const [sourceId, entry] of Object.entries(knowledge)) {
    if (entry.newQueries.length === 0) continue;
    knownQueryWindows[sourceId] = { window: entry.knownWindow, queries: entry.knownQueries };
    const firstScan = serializeJobSearchWindow(resolveJobSearchDateWindow(null, now, lookbackDays), 'initial-lookback');
    const current = windows.sourceWindows[sourceId];
    if (current && firstScan.startTimestamp < current.startTimestamp) {
      windows.sourceWindows[sourceId] = firstScan;
      if (searchWindow == null || firstScan.startTimestamp < searchWindow.startTimestamp) {
        searchWindow = firstScan;
        runAnchorTimestamp = null;
      }
    }
  }
  const snapshot = {
    memberId,
    careerSnapshotId,
    jobPreferences: prep.jobPreferences,
    jobPreferencePlan: prep.plan,
    jobPreferencesInterpretation: prep.plan,
    queries: prep.flatQueries,
    canonicalLocation: prep.canonicalLocation,
    countryScope: prep.canonicalCountry,
    rawLocation: settings.locationText,
    collectionLimits: settings.limits,
    enabledSourceIds: settings.sourceIds,
    searchWindow,
    sourceSearchWindows: windows.sourceWindows,
    lastCompletedRunAt: runAnchorTimestamp,
    profileFingerprint: normalizeResumeProfileFingerprint(data?.resumeFingerprint),
    searchCountry: multiLocation ? multiLocationSearchCountry(settings.searchLocation) : null,
  };
  const local = {
    memberId,
    locationKey: settings.locationText,
    readContextKey: sourceReadContextKey(data?.jobPreferences),
    lookbackDays,
    ...(Object.keys(knownQueryWindows).length > 0 ? { knownQueryWindows } : {}),
  };
  // What the member's earlier runs left for this one, as its solo run reads
  // them: its own location and read context, over the platforms it takes part in.
  const carry = {
    memberId,
    owedKeys: sourceOwedKeysForRun(data, settings.sourceIds, settings.locationText),
    readKeys: sourceReadKeysForRun(data, settings.sourceIds, settings.locationText, local.readContextKey),
    finishedQueries: sourceFinishedQueriesForRun(data, settings.sourceIds, settings.locationText),
    ...(Object.keys(knownQueryWindows).length > 0 ? { knownQueryWindows } : {}),
  };
  return { snapshot, local, carry };
}

const carryQueryText = (value) => (typeof value === 'string' ? value.normalize('NFC').replace(/\s+/gu, ' ').trim() : '');

/**
 * Merge the members' carried-over state into the run's three maps. Owed
 * listings are opened whatever their date, so any member owing one is enough
 * (a union per platform). Read listings and finished queries are skipped work,
 * so they pass only where EVERY member that takes the platform (for a query:
 * every member of every pair with that text) holds them.
 */
export function mergeCoordinatorCarryOvers(snapshots, carries, pairs) {
  const carryOf = new Map((Array.isArray(carries) ? carries : []).map(carry => [carry.memberId, carry]));
  const takes = (snapshot, sourceId) => Array.isArray(snapshot.enabledSourceIds) && snapshot.enabledSourceIds.includes(sourceId);
  const sourceIds = new Set();
  for (const snapshot of snapshots) for (const sourceId of snapshot.enabledSourceIds || []) sourceIds.add(sourceId);

  const sourceOwedKeys = {};
  const sourceReadKeys = {};
  const sourceFinishedQueries = {};
  const sourceKnownQueryWindows = {};
  for (const sourceId of sourceIds) {
    const askers = snapshots.filter(snapshot => takes(snapshot, sourceId));
    const owed = new Set();
    for (const snapshot of askers) for (const key of carryOf.get(snapshot.memberId)?.owedKeys?.[sourceId] || []) owed.add(key);
    if (owed.size > 0) sourceOwedKeys[sourceId] = [...owed];

    const readLists = askers.map(snapshot => carryOf.get(snapshot.memberId)?.readKeys?.[sourceId] || []);
    if (readLists.length > 0 && readLists.every(list => list.length > 0)) {
      const shared = readLists[0].filter(key => readLists.every(list => list.includes(key)));
      if (shared.length > 0) sourceReadKeys[sourceId] = shared;
    }

    const byText = new Map();
    pairs.queries.forEach((text, index) => {
      const pairAskers = (pairs.queryMembers[index] || [])
        .map(memberId => snapshots.find(snapshot => snapshot.memberId === memberId))
        .filter(snapshot => snapshot && takes(snapshot, sourceId));
      const entry = byText.get(text) || { ok: true, asked: false };
      for (const snapshot of pairAskers) {
        entry.asked = true;
        const finished = carryOf.get(snapshot.memberId)?.finishedQueries?.[sourceId] || [];
        if (!finished.some(candidate => carryQueryText(candidate) === text)) entry.ok = false;
      }
      byText.set(text, entry);
    });
    const finishedHere = [...byText].filter(([, entry]) => entry.ok && entry.asked).map(([text]) => text);
    if (finishedHere.length > 0) sourceFinishedQueries[sourceId] = finishedHere;

    // Queries every asking member already searched here, with the earliest of
    // their bookmark windows.
    const known = new Map();
    pairs.queries.forEach((text, index) => {
      const pairAskers = (pairs.queryMembers[index] || [])
        .map(memberId => snapshots.find(snapshot => snapshot.memberId === memberId))
        .filter(snapshot => snapshot && takes(snapshot, sourceId));
      const entry = known.get(text) || { ok: true, asked: false, window: null };
      for (const snapshot of pairAskers) {
        entry.asked = true;
        const own = carryOf.get(snapshot.memberId)?.knownQueryWindows?.[sourceId];
        if (!own || !own.window || !(own.queries || []).some(candidate => carryQueryText(candidate).toLowerCase() === text.toLowerCase())) {
          entry.ok = false;
          continue;
        }
        if (!entry.window || own.window.startTimestamp < entry.window.startTimestamp) entry.window = own.window;
      }
      known.set(text, entry);
    });
    const knownHere = [...known].filter(([, entry]) => entry.ok && entry.asked)
      .map(([query, entry]) => ({ query, window: entry.window }));
    if (knownHere.length > 0) sourceKnownQueryWindows[sourceId] = knownHere;
  }
  // Per member: the listings it read earlier and does not owe. A member's solo run
  // never opens them, so another member's need to open one must not hand it to this one.
  const memberReadKeys = {};
  for (const snapshot of snapshots) {
    const carry = carryOf.get(snapshot.memberId);
    for (const sourceId of snapshot.enabledSourceIds || []) {
      const owedHere = new Set(carry?.owedKeys?.[sourceId] || []);
      const keys = (carry?.readKeys?.[sourceId] || []).filter(key => !owedHere.has(key));
      if (keys.length > 0) (memberReadKeys[snapshot.memberId] ||= {})[sourceId] = keys;
    }
  }
  return { sourceOwedKeys, sourceReadKeys, sourceFinishedQueries, memberReadKeys, sourceKnownQueryWindows };
}

/** The run's date window: on every platform the earliest start any member needs. */
export function unionSourceWindows(snapshots) {
  let searchWindow = null;
  const sourceSearchWindows = {};
  for (const member of Array.isArray(snapshots) ? snapshots : []) {
    const window = member?.searchWindow;
    if (window && (searchWindow == null || window.startTimestamp < searchWindow.startTimestamp)) searchWindow = window;
    for (const [sourceId, sourceWindow] of Object.entries(member?.sourceSearchWindows || {})) {
      const current = sourceSearchWindows[sourceId];
      if (!current || sourceWindow.startTimestamp < current.startTimestamp) sourceSearchWindows[sourceId] = sourceWindow;
    }
  }
  return { searchWindow, sourceSearchWindows };
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The run-level values every Coordinator run is keyed by (contract section 2). */
export async function coordinatorRunIdentity(snapshots, hash = sha256Hex) {
  const input = [...new Set(snapshots.map(member => member.careerSnapshotId))].sort().join('\n');
  const careerSnapshotId = input ? await hash(input) : null;
  const profileFingerprint = await hash(coordinatorProfileFingerprintInput(snapshots));
  return { careerSnapshotId, profileFingerprint };
}

/**
 * The one search-jobs call for the whole run: run-level values, the members,
 * and the merged (query, location) pairs.
 */
export function buildCoordinatorSearchPayload({
  coordinatorId, canvasFilePath, manualAiRunId, identity, operationAuthority, snapshots, profileLocations = [],
  initialLookbackDays = null, runOrigin = 'initial', carryOvers = null, manualAiPreSearchRecovery = null,
}) {
  const pairs = mergeCoordinatorQueries(snapshots);
  // A fresh run carries what its members' earlier blocked runs left; a resume
  // passes none: the main process saved the fresh launch's carry with the run
  // (manifest carriedInputs) and applies it again on top of the saved ledger.
  const carried = Array.isArray(carryOvers)
    ? mergeCoordinatorCarryOvers(snapshots, carryOvers, pairs)
    : { sourceOwedKeys: null, sourceReadKeys: null, sourceFinishedQueries: null, memberReadKeys: null, sourceKnownQueryWindows: null };
  const windows = unionSourceWindows(snapshots);
  // One first-run member (no anchor) makes the members' own anchor null, and the handler would then derive the
  // plain initial-lookback window and drop every older per-platform start, so a member bookmarked further back would
  // lose days it reads alone. When the earliest start belongs to an anchored member, send that anchor instead.
  const memberAnchor = coordinatorLastCompletedRunAt(snapshots);
  const earliestAnchor = windows.searchWindow?.completionTimestamp;
  const lastCompletedRunAt = memberAnchor == null && Number.isFinite(earliestAnchor) && earliestAnchor > 0
    ? earliestAnchor
    : memberAnchor;
  return {
    queries: pairs.queries,
    queryLocations: pairs.queryLocations,
    queryCountries: pairs.queryCountries,
    queryMembers: pairs.queryMembers,
    members: snapshots,
    nodeId: coordinatorId,
    manualAiRunId,
    careerSnapshotId: identity.careerSnapshotId,
    operationAuthority,
    lastCompletedRunAt,
    initialLookbackDays,
    searchWindow: windows.searchWindow,
    sourceSearchWindows: windows.sourceSearchWindows,
    collectionLimits: coordinatorRunLimits(snapshots),
    enabledSourceIds: coordinatorUnionSources(snapshots),
    canvasFilePath,
    // Each pair carries its own location and country.
    preferredLocation: '',
    rawLocation: '',
    countryScope: '',
    profileLocations,
    jobPreferences: '',
    jobPreferencePlan: null,
    preferencePlan: null,
    jobPreferencesInterpretation: null,
    profileFingerprint: identity.profileFingerprint,
    // Set only when this run continues a manual AI step saved before the search began.
    manualAiPreSearchRecovery,
    sourceFinishedQueries: carried.sourceFinishedQueries,
    sourceReadKeys: carried.sourceReadKeys,
    sourceOwedKeys: carried.sourceOwedKeys,
    memberReadKeys: carried.memberReadKeys,
    sourceKnownQueryWindows: carried.sourceKnownQueryWindows,
    runOrigin,
    profileInputMode: 'stored-profile',
  };
}
