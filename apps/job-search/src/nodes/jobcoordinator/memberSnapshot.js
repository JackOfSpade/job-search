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
import {
  coverageSourceIdsForLocation,
  resolveJobSearchSourceWindows,
  sourceReadContextKey,
} from '../../../../../shared/src/utils/jobSearchSourceCoverage.js';
import {
  coordinatorLastCompletedRunAt,
  coordinatorProfileFingerprintInput,
  coordinatorRunLimits,
  coordinatorUnionSources,
  mergeCoordinatorQueries,
} from '../../../../../shared/src/utils/jobCoordinatorPlan.js';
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
 * One member's frozen contribution. `local` is renderer-only bookkeeping the
 * per-member coverage commit needs (the member's own location key and read
 * context); it is saved beside the snapshot but never sent to the search.
 */
export function buildMemberSnapshot({ memberId, data, careerSnapshotId, prep, now = new Date() }) {
  const settings = memberRunSettings(data);
  const windows = resolveJobSearchSourceWindows(
    data, memberId, settings.sourceIds, now, initialJobSearchLookbackDays(data),
  );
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
    searchWindow: windows.runWindow,
    sourceSearchWindows: windows.sourceWindows,
    lastCompletedRunAt: windows.runAnchor?.timestamp ?? null,
    profileFingerprint: normalizeResumeProfileFingerprint(data?.resumeFingerprint),
  };
  const local = {
    memberId,
    locationKey: settings.locationText,
    readContextKey: sourceReadContextKey(data?.jobPreferences),
    lookbackDays: initialJobSearchLookbackDays(data),
  };
  return { snapshot, local };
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
  initialLookbackDays = null, runOrigin = 'initial',
}) {
  const pairs = mergeCoordinatorQueries(snapshots);
  const windows = unionSourceWindows(snapshots);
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
    lastCompletedRunAt: coordinatorLastCompletedRunAt(snapshots),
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
    manualAiPreSearchRecovery: null,
    sourceFinishedQueries: null,
    sourceReadKeys: null,
    sourceOwedKeys: null,
    runOrigin,
    profileInputMode: 'stored-profile',
  };
}
