// Test helper: every scrape is a Coordinator run now, so a test that used to call `search-jobs` as one
// Job Search (no `members`) sends the same search as a Coordinator with exactly one member.
//
//   const set = soloSetId(careerSnapshotId);          // claim the operation authority on THIS id
//   await ipcMain.__getInvokeHandler('search-jobs')({ sender }, soloAsMember({ ...soloPayload }));
//
// The run-level `careerSnapshotId` of a Coordinator run is the id of its members' snapshot set, so the
// authority receipt a test claims must carry that id (soloSetId), and soloAsMember sets it on the payload.
// The preferences, location and limits move from the run level into the member, as the Coordinator sends them.
import crypto from 'node:crypto';
import { coordinatorSnapshotSetId } from '../../shared/src/utils/jobCoordinatorPlan.js';

const sha256Hex = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** The run-level career snapshot id of a one-member run whose member holds this snapshot. */
export function soloSetId(careerSnapshotId) {
  return coordinatorSnapshotSetId([{ careerSnapshotId }], sha256Hex);
}

/** The member id a solo payload's node gets when it is run as a member (a Coordinator never shares its member's id). */
export const soloMemberId = (nodeId) => `${nodeId}-member`;

/**
 * One-member Coordinator payload for a solo `search-jobs` payload. `careerSnapshotId` in the payload is the
 * member's real snapshot id; the returned payload carries the set id (soloSetId) at run level.
 * `member` overrides or adds member fields.
 */
export function soloAsMember(payload, member = {}) {
  const {
    queries = [], nodeId, careerSnapshotId, preferredLocation = '', rawLocation = '', countryScope = '',
    jobPreferences = '', jobPreferencePlan = null, jobPreferencesInterpretation = null, collectionLimits = null,
    enabledSourceIds, searchWindow = null, sourceSearchWindows = null, lastCompletedRunAt = null, profileFingerprint = null,
    targetRole, ...rest
  } = payload;
  void targetRole;
  const list = Array.isArray(queries) ? queries : [];
  const memberId = member.memberId || soloMemberId(nodeId);
  const place = String(preferredLocation || '').trim();
  const built = {
    memberId,
    careerSnapshotId,
    jobPreferences,
    jobPreferencePlan,
    jobPreferencesInterpretation: jobPreferencesInterpretation || jobPreferencePlan,
    queries: list,
    canonicalLocation: place,
    rawLocation,
    countryScope,
    collectionLimits,
    enabledSourceIds: Array.isArray(enabledSourceIds) ? enabledSourceIds : [],
    searchWindow,
    sourceSearchWindows,
    lastCompletedRunAt,
    profileFingerprint,
    ...member,
  };
  return {
    ...rest,
    nodeId,
    queries: list,
    careerSnapshotId: soloSetId(careerSnapshotId),
    // The run-level fingerprint is the one a test staged its manifest with (a real Coordinator hashes its members').
    ...(profileFingerprint != null ? { profileFingerprint } : {}),
    ...(Array.isArray(enabledSourceIds) ? { enabledSourceIds } : {}),
    ...(searchWindow ? { searchWindow } : {}),
    ...(sourceSearchWindows ? { sourceSearchWindows } : {}),
    ...(lastCompletedRunAt != null ? { lastCompletedRunAt } : {}),
    members: [built],
    queryLocations: list.map(() => place),
    queryCountries: list.map(() => countryScope || ''),
    queryMembers: list.map(() => [memberId]),
  };
}

/**
 * The same conversion for a manifest a test stages directly with `startRun`: the run-level
 * `careerSnapshotId` becomes the set id, the manifest location is blank (each pair carries its own),
 * and the frozen one-member Coordinator fields are added. `args.careerSnapshotId` is the member's real snapshot id.
 */
export function soloManifestArgs(args, member = {}) {
  const {
    nodeId, queries = [], canonicalLocation = '', countryScope = '', careerSnapshotId, sourceIds, ...rest
  } = args;
  const memberId = member.memberId || soloMemberId(nodeId);
  const list = Array.isArray(queries) ? queries : [];
  return {
    ...rest,
    nodeId,
    queries: list,
    sourceIds,
    canonicalLocation: '',
    careerSnapshotId: soloSetId(careerSnapshotId),
    members: [{
      memberId,
      careerSnapshotId,
      jobPreferences: rest.jobPreferences || '',
      jobPreferencePlan: rest.jobPreferencePlan || null,
      queries: list,
      canonicalLocation,
      countryScope,
      collectionLimits: rest.collectionLimits ?? null,
      enabledSourceIds: Array.isArray(sourceIds) ? sourceIds : [],
      profileFingerprint: rest.profileFingerprint || null,
      ...member,
    }],
    queryLocations: list.map(() => canonicalLocation),
    queryCountries: list.map(() => countryScope),
    queryMembers: list.map(() => [memberId]),
    memberSnapshotIds: [careerSnapshotId],
  };
}
