/**
 * Pure planning helpers for a Job Search Coordinator run: one scrape for
 * several member Job Searches, each judged by its own brief.
 * See docs/job-search-coordinator-design.md and docs/job-search-coordinator-contract.md.
 *
 * Used by the renderer (to build the run) and the main process (to check it),
 * so nothing here touches Electron, Node or the DOM. Hashing is injected.
 */

export const MAX_COORDINATOR_MEMBERS = 16;

// The run manifest keeps at most this many merged (query, location) pairs so a
// crashed run can resume. Admission refuses more, so a fresh run and its
// resume always agree on the pair list.
export const MAX_COORDINATOR_PAIRS = 400;

/**
 * Coordinators are always available: the feature gate is removed (the environment flag and the
 * preload `featureFlags` no longer exist). This stays only until the renderer readers that still
 * call it are deleted, and always answers true.
 */
export function isJobCoordinatorEnabled() {
  return true;
}

const normalizeQueryText = (value) => (typeof value === 'string' ? value.normalize('NFC').replace(/\s+/gu, ' ').trim() : '');
const normalizeLocation = (value) => (typeof value === 'string' ? value.normalize('NFC').replace(/\s+/gu, ' ').trim() : '');

/**
 * Merge the members' queries into (query, location) pairs. Two members share a
 * pair only when the query text (after the same normalization one Job Search
 * already applies: whitespace, case, NFC) and the location both match. The
 * first spelling seen is kept. Returns index-aligned arrays.
 */
export function mergeCoordinatorQueries(members) {
  const queries = [];
  const queryLocations = [];
  const queryCountries = [];
  const queryMembers = [];
  const byKey = new Map();
  for (const member of Array.isArray(members) ? members : []) {
    const memberId = typeof member?.memberId === 'string' ? member.memberId : null;
    if (!memberId) continue;
    const location = normalizeLocation(member.canonicalLocation);
    const country = normalizeLocation(member.countryScope);
    for (const raw of Array.isArray(member.queries) ? member.queries : []) {
      const text = normalizeQueryText(raw);
      if (!text) continue;
      const key = `${text.toLowerCase()}\u0000${location.toLowerCase()}`;
      if (!byKey.has(key)) {
        byKey.set(key, queries.length);
        queries.push(text);
        queryLocations.push(location);
        queryCountries.push(country);
        queryMembers.push([]);
      }
      const at = byKey.get(key);
      if (!queryMembers[at].includes(memberId)) queryMembers[at].push(memberId);
    }
  }
  return { queries, queryLocations, queryCountries, queryMembers };
}

/**
 * The run's identity over its members' career data: sha256 of the sorted,
 * distinct member snapshot ids joined by newlines. `sha256Hex(text)` is
 * supplied by the caller (node:crypto in main, a WebCrypto wrapper in the
 * renderer, which may return a promise).
 */
export function coordinatorSnapshotSetIdInput(members) {
  const ids = [...new Set((Array.isArray(members) ? members : [])
    .map(member => member?.careerSnapshotId)
    .filter(id => typeof id === 'string' && /^[a-f0-9]{64}$/u.test(id)))].sort();
  return ids.length > 0 ? ids.join('\n') : null;
}

export function coordinatorSnapshotSetId(members, sha256Hex) {
  const input = coordinatorSnapshotSetIdInput(members);
  return input == null ? null : sha256Hex(input);
}

/** The run fingerprint over the members' resume fingerprints, in Coordinator order. */
export function coordinatorProfileFingerprintInput(members) {
  return (Array.isArray(members) ? members : []).map(member => `${member?.memberId || ''}:${member?.profileFingerprint || ''}`).join('\n');
}

const finiteOrNull = (value) => (value == null ? null : (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : null));

/**
 * Run-level collection limits. Rows per platform: the sum of members' caps,
 * Auto (null) when any member is on Auto. Page depth: the deepest member,
 * Auto when any member is on Auto. Per-pair depth comes from pairPageLimit().
 */
export function coordinatorRunLimits(members) {
  const list = Array.isArray(members) ? members : [];
  let jobsSum = 0;
  let jobsAuto = list.length === 0;
  let pagesMax = 0;
  let pagesAuto = list.length === 0;
  for (const member of list) {
    const jobs = finiteOrNull(member?.collectionLimits?.jobsPerPlatform);
    const pages = finiteOrNull(member?.collectionLimits?.pagesPerPlatform);
    if (jobs == null) jobsAuto = true; else jobsSum += jobs;
    if (pages == null) pagesAuto = true; else pagesMax = Math.max(pagesMax, pages);
  }
  return { jobsPerPlatform: jobsAuto ? null : jobsSum, pagesPerPlatform: pagesAuto ? null : pagesMax };
}

/** Page depth for one pair: Auto when any asking member is on Auto, else the deepest. */
export function pairPageLimit(members, memberIds) {
  const asking = (Array.isArray(members) ? members : []).filter(member => (memberIds || []).includes(member?.memberId));
  if (asking.length === 0) return null;
  let max = 0;
  for (const member of asking) {
    const pages = finiteOrNull(member?.collectionLimits?.pagesPerPlatform);
    if (pages == null) return null;
    max = Math.max(max, pages);
  }
  return max;
}

/** The union of the members' runnable sources, in first-seen order. */
export function coordinatorUnionSources(members) {
  const out = [];
  for (const member of Array.isArray(members) ? members : []) {
    for (const id of Array.isArray(member?.enabledSourceIds) ? member.enabledSourceIds : []) {
      if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

/** The earliest run anchor: null (a first run, full lookback) when any member has none. */
export function coordinatorLastCompletedRunAt(members) {
  let min = null;
  for (const member of Array.isArray(members) ? members : []) {
    const at = Number(member?.lastCompletedRunAt);
    if (!Number.isFinite(at) || at <= 0) return null;
    min = min == null ? at : Math.min(min, at);
  }
  return min;
}

/** What a solo run carries for a member with no usable interpretation: an empty plan, not "interpret again". */
function emptyMemberPlan() {
  return { version: 1, summary: '', direction: { summary: '', roleDirections: [], avoidDirections: [], explorationEnabled: false }, softPreferences: [], strictRequirements: [], warnings: [], settingConflicts: [], titles: [] };
}

const planObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);

/** The per-member inputs a Board judges a Coordinator listing by (`run.members`). */
export function memberRunInputs(members) {
  const out = {};
  for (const member of Array.isArray(members) ? members : []) {
    if (typeof member?.memberId !== 'string' || !member.memberId) continue;
    out[member.memberId] = {
      jobPreferences: typeof member.jobPreferences === 'string' ? member.jobPreferences : '',
      // A solo run's run-started record always carries a plan object (normalizeJobPreferencePlan), so the Board
      // never interprets the brief again; a valid empty plan reaches the Board as an empty plan, never as null.
      jobPreferencePlan: planObject(member.jobPreferencePlan) || planObject(member.jobPreferencesInterpretation) || emptyMemberPlan(),
      careerSnapshotId: typeof member.careerSnapshotId === 'string' ? member.careerSnapshotId : null,
      canonicalLocation: typeof member.canonicalLocation === 'string' ? member.canonicalLocation : '',
      countryScope: typeof member.countryScope === 'string' ? member.countryScope : '',
      collectionLimits: member.collectionLimits && typeof member.collectionLimits === 'object' ? member.collectionLimits : null,
      enabledSourceIds: Array.isArray(member.enabledSourceIds) ? member.enabledSourceIds.filter(id => typeof id === 'string') : [],
    };
  }
  return out;
}

/** Group member ids by an exact key (e.g. their role-screen targets key). */
export function groupMembersBy(members, keyOf) {
  const groups = new Map();
  for (const member of Array.isArray(members) ? members : []) {
    const key = keyOf(member);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(member);
  }
  return groups;
}
