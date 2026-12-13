// Recovery for a Job Search Coordinator run (design phase 5).
//
// A Coordinator run scrapes once for several member Job Searches, so the
// filters that a single search applies as drops (country, history, cap) become
// per-member verdicts here: a row leaves only when every member that asked for
// it drops it, and each row carries `members` so the stream write records each
// member's own verdict. A manifest with no members is an orphan of a single Job Search and is refused.

import { filterProvablyOutsideCountryScope } from '../../../../../shared/src/utils/jobLocation.js';
import { memberStatesForJob, memberUsesSource } from './coordinatorRun.js';

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanString = value => (typeof value === 'string' ? value.trim() : '');

/**
 * The frozen run shape a Coordinator recovery needs, read from the durable
 * manifest. Null for any run that has no members (every plain Job Search), so
 * callers branch on the return value alone. `readRunManifest` is injected so the
 * handler's own import stays the single seam tests replace.
 */
export async function readCoordinatorRecoveryContext(readRunManifest, canvasFilePath, nodeId, jobRunId) {
  return (await readCoordinatorRecoveryState(readRunManifest, canvasFilePath, nodeId, jobRunId)).run;
}

/**
 * Same read, also saying whether the run's own manifest was actually read: `{ run, manifestRead }`.
 * An unreadable or non-matching manifest is not evidence of a solo run.
 */
export async function readCoordinatorRecoveryState(readRunManifest, canvasFilePath, nodeId, jobRunId) {
  if (!canvasFilePath || !jobRunId || typeof readRunManifest !== 'function') return { run: null, manifestRead: false };
  let state;
  try {
    state = await readRunManifest(canvasFilePath, Date.now(), { nodeId });
  } catch {
    return { run: null, manifestRead: false };
  }
  const manifest = state?.manifest;
  if (!manifest || manifest.runId !== jobRunId) return { run: null, manifestRead: false };
  return { run: coordinatorRecoveryContextFromInputs(manifest.inputs), manifestRead: true };
}

/**
 * Every scrape is a Coordinator run, so a manifest with no frozen members is an orphan of a single
 * Job Search started before Coordinators: it is never continued (that would scrape a job site outside
 * any Coordinator). Returns the refusal to send, or null when there is a Coordinator run.
 */
export function orphanSoloRunRefusal(coordinatorRun, manifestRead = true) {
  if (coordinatorRun) return null;
  // An unreadable or non-matching manifest proves nothing about who started the run: refuse, but as a
  // retryable error, never as the final "single Job Search" verdict.
  if (!manifestRead) {
    return {
      success: false, resolved: false, items: [], nextBlockedUrl: null, error: 'run-state-unreadable', retryable: true,
      message: 'The saved run could not be read just now. Nothing was changed; try again.',
    };
  }
  return {
    success: false, resolved: false, items: [], nextBlockedUrl: null, coordinatorRunMismatch: true, error: 'coordinator-run-mismatch',
    message: 'This saved run was started by a single Job Search and cannot be continued now that only a Job Search Coordinator scrapes. Use the saved listings or discard it.',
  };
}

/** Pure half of the read above: the members and index-aligned pair data of a manifest's inputs. */
export function coordinatorRecoveryContextFromInputs(inputs) {
  const members = (Array.isArray(inputs?.members) ? inputs.members : [])
    .filter(member => isObject(member) && cleanString(member.memberId));
  if (members.length === 0) return null;
  const aligned = value => (Array.isArray(value) ? value : []);
  return {
    members,
    queryMembers: aligned(inputs.queryMembers),
    queryLocations: aligned(inputs.queryLocations),
  };
}

/** Member ids that asked for any of these pairs; empty when the pairs are unknown. */
function membersOfPairs(queryMembers, pairIndexes) {
  const ids = new Set();
  for (const index of Array.isArray(pairIndexes) ? pairIndexes : []) {
    for (const id of Array.isArray(queryMembers?.[index]) ? queryMembers[index] : []) ids.add(id);
  }
  return ids;
}

function memberCap(member) {
  const cap = member?.collectionLimits?.jobsPerPlatform;
  return Number.isSafeInteger(cap) && cap >= 0 ? cap : null;
}

/**
 * Apply every member's filters to recovered rows as verdicts instead of drops.
 *
 * - country: each member's own location, through the same conservative backstop
 *   a single search uses;
 * - history: `memberHistoryDrop(row, member)`, the named hook for per-brief seen
 *   history. It is not wired yet, and a brief-less history drop would hide a row
 *   from a member that has never seen it, so the default drops nothing;
 * - cap: each member's own `jobsPerPlatform`, counted over the rows that member
 *   asked for (its pairs), in row order.
 *
 * `pairIndexesOf(row)` names the (query, location) pairs a row came from. When it
 * is absent or empty, every member counts as having asked for the row. A row is
 * returned when at least one member that asked for it keeps it; its `members`
 * map records `{ drop }` for the members that dropped it and `{}` for the rest.
 */
export function applyMemberVerdicts(rows, members, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const memberList = (Array.isArray(members) ? members : []).filter(member => cleanString(member?.memberId));
  if (memberList.length === 0) return { jobs: list, dropped: 0, droppedByMember: {} };
  const { queryMembers = [], pairIndexesOf = null, memberHistoryDrop = null, sourceId = '', now = new Date() } = options;
  const everyone = new Set(memberList.map(member => member.memberId));

  const keptByLocation = new Map();
  const countryKeeps = (location) => {
    if (!keptByLocation.has(location)) {
      keptByLocation.set(location, new Set(filterProvablyOutsideCountryScope(list, location).jobs));
    }
    return keptByLocation.get(location);
  };

  const keptCount = new Map();
  const droppedByMember = {};
  const jobs = [];
  for (const row of list) {
    const asked = pairIndexesOf ? membersOfPairs(queryMembers, pairIndexesOf(row)) : new Set();
    // Without pair attribution, only members that run this platform can have asked
    // for the row; when none do, every member stays a candidate and drops it.
    let candidates = asked;
    if (candidates.size === 0) {
      const usingSource = sourceId ? memberList.filter(member => memberUsesSource(member, sourceId)) : [];
      candidates = usingSource.length > 0 ? new Set(usingSource.map(member => member.memberId)) : everyone;
    }
    const verdicts = {};
    let keptBySomeone = false;
    for (const member of memberList) {
      if (!candidates.has(member.memberId)) continue;
      let drop = null;
      // With a platform, the main run's own settings check applies (platform, country,
      // then the member's date window); without one, only the country backstop is known.
      // Solve and Resume of a single search filter by the run's one window only (a
      // platform's own narrower bookmark applies to the main gather, never here), so a
      // member's per-platform windows are left out of this check and its run window decides.
      if (sourceId) drop = memberStatesForJob([{ ...member, sourceSearchWindows: null }], row, sourceId, now)?.[member.memberId]?.drop || null;
      else if (!countryKeeps(cleanString(member.canonicalLocation)).has(row)) drop = 'country';
      if (!drop && typeof memberHistoryDrop === 'function' && memberHistoryDrop(row, member)) drop = 'history';
      if (!drop) {
        const cap = memberCap(member);
        const used = keptCount.get(member.memberId) || 0;
        if (cap != null && used >= cap) drop = 'cap';
        else keptCount.set(member.memberId, used + 1);
      }
      if (drop) {
        verdicts[member.memberId] = { drop };
        droppedByMember[member.memberId] = (droppedByMember[member.memberId] || 0) + 1;
      } else {
        verdicts[member.memberId] = {};
        keptBySomeone = true;
      }
    }
    if (keptBySomeone) jobs.push({ ...row, members: { ...(isObject(row.members) ? row.members : {}), ...verdicts } });
  }
  return { jobs, dropped: list.length - jobs.length, droppedByMember };
}

/**
 * Re-attach member verdicts to rows that later steps (description recovery,
 * official-posting resolution) may have rebuilt without them.
 */
export function restampMemberVerdicts(rows, stampsByKey, keyOf) {
  if (!stampsByKey || stampsByKey.size === 0) return rows;
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const stamp = stampsByKey.get(keyOf(row));
    return stamp ? { ...row, members: { ...(isObject(row.members) ? row.members : {}), ...stamp } } : row;
  });
}

/** The `members` stamp of each row, keyed for `restampMemberVerdicts`. */
export function memberVerdictStamps(rows, keyOf) {
  const stamps = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (isObject(row?.members)) stamps.set(keyOf(row), row.members);
  }
  return stamps;
}

/**
 * Split an Indeed resume's remaining queries into runs that share one location.
 * Each run walks with the single location the extractor accepts; the location of
 * a query is its pair's (`queryLocations` at the query's original index). Order
 * is kept: groups appear in first-seen order and queries keep their order.
 */
export function groupResumeByLocation(resume, queryLocations) {
  const { queries, startPages, pageBudgets, queryIndexes } = resume;
  const groups = [];
  const byLocation = new Map();
  queries.forEach((query, position) => {
    const location = cleanString(queryLocations?.[queryIndexes[position]]);
    if (!byLocation.has(location)) {
      const group = { location, queries: [], startPages: [], pageBudgets: pageBudgets ? [] : null, queryIndexes: [] };
      byLocation.set(location, group);
      groups.push(group);
    }
    const group = byLocation.get(location);
    group.queries.push(query);
    group.startPages.push(startPages[position]);
    if (pageBudgets) group.pageBudgets.push(pageBudgets[position]);
    group.queryIndexes.push(queryIndexes[position]);
  });
  return groups;
}

/**
 * One result out of several per-location Indeed walks. A blocking or throttling
 * warning ends the resume (the card's Continue picks the rest up from the
 * ledger); the first such warning wins, else the first warning of any kind.
 */
export function mergeIndeedGroupResults(results) {
  const list = (Array.isArray(results) ? results : []).filter(Boolean);
  if (list.length <= 1) return list[0] || null;
  const warnings = list.map(entry => entry.warning).filter(Boolean);
  const warning = warnings.find(w => w.severity === 'block' || w.severity === 'throttle') || warnings[0] || null;
  const terminal = list.flatMap(entry => (Array.isArray(entry.terminalQueryIndexes) ? entry.terminalQueryIndexes : []));
  return {
    ...list[list.length - 1],
    items: list.flatMap(entry => (Array.isArray(entry.items) ? entry.items : [])),
    warning,
    terminalQueryIndexes: terminal,
  };
}

/** True when a group's walk stopped on a warning that must end the whole resume. */
export function indeedGroupEndsResume(result) {
  return result?.warning?.severity === 'block' || result?.warning?.severity === 'throttle';
}

/**
 * Append the queries of groups that never ran to a stopping warning's resume
 * state, so the card's next Continue still owns them. Arrays stay index-aligned.
 */
export function carryUnrunGroups(warning, unrunGroups) {
  const state = warning?.resumeState;
  if (!state || !Array.isArray(state.remainingQueries) || unrunGroups.length === 0) return warning;
  const next = {
    ...state,
    remainingQueries: state.remainingQueries.slice(),
    startPages: (Array.isArray(state.startPages) ? state.startPages : state.remainingQueries.map(() => 0)).slice(),
    queryIndexes: (Array.isArray(state.queryIndexes) ? state.queryIndexes : state.remainingQueries.map((_q, i) => i)).slice(),
  };
  if (Array.isArray(state.pageBudgets)) next.pageBudgets = state.pageBudgets.slice();
  for (const group of unrunGroups) {
    next.remainingQueries.push(...group.queries);
    next.startPages.push(...group.startPages);
    next.queryIndexes.push(...group.queryIndexes);
    if (next.pageBudgets) next.pageBudgets.push(...(group.pageBudgets || group.queries.map(() => 0)));
  }
  return { ...warning, resumeState: next };
}
