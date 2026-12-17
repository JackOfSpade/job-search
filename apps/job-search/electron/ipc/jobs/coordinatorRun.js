/**
 * Coordinator runs on the main side: one `search-jobs` call that scrapes for
 * several member Job Searches and judges each listing by every member's Search Preferences.
 *
 * Every scrape is a Coordinator run: `searchHandlers.js` builds a `ctx` once from the
 * request's members, and a request without members is refused (`coordinator-required`).
 *
 * Rows carry two stamps while a run is in flight:
 *   - `pairIndexes`: the merged (query, location) pairs that found the row,
 *     put on at stage time. They decide which members' own pairs a row came
 *     from (the member's cap counts only those). Stripped before a stream write.
 *   - `roleScreens[memberId]`: that member's role-screen verdict.
 */
import crypto from 'node:crypto';
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { filterProvablyOutsideCountryScope } from '../../../../../shared/src/utils/jobLocation.js';
import { filterJobsByPostedSince } from '../../../../../shared/electron/ipc/jobDateFilter.js';
import { summarizeJobSourceCountryPolicies } from '../../../../../shared/src/utils/jobSourceCountryScope.js';
import { normalizeJobCollectionLimits, resolveJobsPerPlatform } from '../../../../../shared/src/utils/jobCollectionLimits.js';
import { MAX_COORDINATOR_MEMBERS, MAX_COORDINATOR_PAIRS, coordinatorRunLimits, coordinatorSnapshotSetId, coordinatorUnionSources, pairPageLimit } from '../../../../../shared/src/utils/jobCoordinatorPlan.js';
import { needsRoleScreen } from '../../../../../shared/electron/ipc/jobs/pageTitleScreen.js';
import { roleScreenTargetsKey } from '../../../../../shared/electron/ipc/jobRoleScreenVerdicts.js';
import { sanitizeCoordinatorMembers } from '../../../../../shared/electron/ipc/jobRunStaging.js';
import { coordinatorSeenMatcher, loadCoordinatorHistory, partitionCoordinatorSeen, recordCoordinatorJudged, soloSeenRows } from '../../../../../shared/electron/ipc/jobCoordinatorHistory.js';
import { createCrossPlatformShownMatcher } from '../../../../../shared/electron/ipc/jobsHistory.js';

const sha256Hex = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** The run's identity over its members' career snapshots (contract section 2). */
export function coordinatorSetIdOf(members) {
  return coordinatorSnapshotSetId(members, sha256Hex);
}

/** The titles a member's role screen targets (empty = it screens nothing). */
export function memberTitles(member) {
  return Array.isArray(member?.jobPreferencePlan?.titles)
    ? member.jobPreferencePlan.titles.filter(title => typeof title === 'string' && title.trim())
    : [];
}

/**
 * Members that share a title list screen once. Only members with titles
 * appear: a title-less member screens nothing, as a single search does.
 * Returns [{ key, titles, memberIds }] in first-member order.
 */
export function titleGroupsOf(members) {
  const groups = new Map();
  for (const member of Array.isArray(members) ? members : []) {
    const titles = memberTitles(member);
    if (titles.length === 0) continue;
    const key = roleScreenTargetsKey(titles);
    const group = groups.get(key) || { key, titles, memberIds: [] };
    group.memberIds.push(member.memberId);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** A member's own inclusive start of the window for one platform, or null (no window). */
export function memberPostedSince(member, sourceId) {
  const own = Number(member?.sourceSearchWindows?.[sourceId]?.startTimestamp);
  if (Number.isFinite(own)) return own;
  const run = Number(member?.searchWindow?.startTimestamp);
  return Number.isFinite(run) ? run : null;
}

/** Whether the platform is one of the member's own runnable sources. An empty list restricts nothing. */
export function memberUsesSource(member, sourceId) {
  const ids = Array.isArray(member?.enabledSourceIds) ? member.enabledSourceIds : [];
  return ids.length === 0 || ids.includes(sourceId);
}

/**
 * Normalize a request's members and merged pair list once. Returns
 * `{ ctx }` or `{ error, memberId? }`; the caller refuses the run on an error.
 */
export function buildCoordinatorContext({ members, queries, queryLocations, queryCountries, queryMembers }) {
  if (!Array.isArray(members) || members.length === 0) return { error: 'coordinator-members-invalid' };
  if (members.length > MAX_COORDINATOR_MEMBERS) return { error: 'coordinator-members-invalid' };
  const cleaned = sanitizeCoordinatorMembers(members);
  if (cleaned.length !== members.length) return { error: 'coordinator-members-invalid' };
  for (const member of cleaned) {
    if (!member.careerSnapshotId) return { error: 'coordinator-member-snapshot-missing', memberId: member.memberId };
  }
  const queryList = Array.isArray(queries) ? queries : [];
  const aligned = [queryLocations, queryCountries, queryMembers].every(list => Array.isArray(list) && list.length === queryList.length);
  if (queryList.length === 0 || queryList.length > MAX_COORDINATOR_PAIRS || !aligned || queryList.some(query => typeof query !== 'string' || !query.trim())) {
    return { error: 'coordinator-pairs-invalid' };
  }
  const ids = new Set(cleaned.map(member => member.memberId));
  const pairMembers = queryMembers.map(list => (Array.isArray(list) ? list.filter(id => ids.has(id)) : []));
  if (pairMembers.some(list => list.length === 0)) return { error: 'coordinator-pairs-invalid' };
  const locations = queryLocations.map(value => (typeof value === 'string' ? value.trim() : ''));
  const countries = queryCountries.map(value => (typeof value === 'string' ? value.trim() : ''));
  const ctx = {
    members: cleaned,
    snapshotSetId: coordinatorSetIdOf(cleaned),
    memberSnapshotIds: [...new Set(cleaned.map(member => member.careerSnapshotId))].sort(),
    queries: queryList.map(query => query.trim()),
    locations,
    countries,
    pairMembers,
    runLimits: coordinatorRunLimits(cleaned),
    unionSourceIds: coordinatorUnionSources(cleaned),
    titleGroups: titleGroupsOf(cleaned),
    // Page depth per pair (null = Auto), from the members that asked for it.
    pairPageLimits: pairMembers.map(list => pairPageLimit(cleaned, list)),
  };
  return { ctx };
}

/**
 * The request checks for `members`, in one call. A request without `members` is refused as `coordinator-required`. Returns
 * `{ refusal }` or `{ ctx, overrides }`: the overrides are the run-level values
 * a Coordinator run takes (each pair carries its own location and country, and
 * each preferences-derived value is per member), destructured over the request's own.
 */
export function admitCoordinatorRequest(request) {
  if (request?.members == null) return { refusal: { success: false, error: 'coordinator-required', jobs: [] } };
  const built = buildCoordinatorContext(request);
  if (built.error) return { refusal: coordinatorRefusal(built) };
  const { ctx } = built;
  return {
    ctx,
    overrides: {
      preferredLocation: '',
      countryScope: '',
      jobPreferences: '',
      jobPreferencePlan: null,
      jobPreferencesInterpretation: null,
      collectionLimits: ctx.runLimits,
      enabledSourceIds: ctx.unionSourceIds,
    },
  };
}

/**
 * The receipt's snapshot-set id must be these members', and every member's
 * pinned snapshot must resolve before any I/O. The first member that does not
 * is named in the refusal. Returns the failure, or null.
 */
export async function admitCoordinatorSnapshots(ctx, resolvePinned, careerSnapshotId) {
  if (careerSnapshotId !== ctx.snapshotSetId) return { error: 'coordinator-snapshot-set-mismatch' };
  for (const member of ctx.members) {
    try {
      await resolvePinned({ careerSnapshotId: member.careerSnapshotId });
    } catch {
      return { error: 'coordinator-member-snapshot-missing', memberId: member.memberId };
    }
  }
  return null;
}

/** The refusal result `search-jobs` hands back. */
export function coordinatorRefusal(failure) {
  return {
    success: false,
    error: failure.error,
    ...(failure.memberId ? { memberId: failure.memberId } : {}),
    jobs: [],
  };
}

// ── Per-pair source eligibility ──────────────────────────────────────────────

/**
 * A source runs only for the pairs whose location it is eligible for (Dice and
 * USAJobs are U.S.-only). `eligible(sourceId, pairIndex)` answers per pair;
 * `runPolicies` is the run-level answer in the single-location policy shape:
 * a source is skipped for the run only when no pair can use it.
 */
export function pairSourceEligibility(sourceIds, locations) {
  const ids = Array.isArray(sourceIds) ? sourceIds : [];
  const perLocation = new Map();
  for (const location of new Set((Array.isArray(locations) ? locations : []).map(value => String(value || '').trim()))) {
    perLocation.set(location, new Map(summarizeJobSourceCountryPolicies(ids, location).map(policy => [policy.sourceId, policy])));
  }
  const policyAt = (sourceId, index) => perLocation.get(String(locations?.[index] ?? '').trim())?.get(sourceId);
  const eligible = (sourceId, index) => policyAt(sourceId, index)?.include !== false;
  const runPolicies = ids.map((sourceId) => {
    const pairs = (Array.isArray(locations) ? locations : []).map((_location, index) => policyAt(sourceId, index)).filter(Boolean);
    const usable = pairs.find(policy => policy.include);
    return usable || pairs[0] || { sourceId, include: true };
  });
  return { eligible, runPolicies };
}

// ── Provenance ───────────────────────────────────────────────────────────────

/** Stamp rows with the pair that found them. Copies; no-op without a pair index. */
export function stampPairProvenance(jobs, pairIndex) {
  if (!Array.isArray(jobs) || !Number.isSafeInteger(pairIndex) || pairIndex < 0) return jobs;
  return jobs.map(job => (job && typeof job === 'object'
    ? { ...job, pairIndexes: [...new Set([...(Array.isArray(job.pairIndexes) ? job.pairIndexes : []), pairIndex])].sort((a, b) => a - b) }
    : job));
}

/** The row without any in-flight stamp that must not reach the stream or the content mark. */
export function withoutPairProvenance(job) {
  if (!job || typeof job !== 'object' || !('pairIndexes' in job)) return job;
  const { pairIndexes: _pairIndexes, ...rest } = job;
  return rest;
}

export const rowKeyOf = (job) => `${String(job?.source || '?')}|${sourceJobKey(job)}`;

/**
 * One platform's copies of a listing (found by different pairs) share the
 * union of their pair indexes, so whichever copy survives dedup still says
 * every pair that found it. Same order, same rows.
 */
export function foldPairProvenance(jobs) {
  const rows = Array.isArray(jobs) ? jobs : [];
  const union = new Map();
  for (const job of rows) {
    if (!Array.isArray(job?.pairIndexes)) continue;
    const key = rowKeyOf(job);
    const set = union.get(key) || new Set();
    for (const index of job.pairIndexes) set.add(index);
    union.set(key, set);
  }
  return rows.map((job) => {
    const set = union.get(rowKeyOf(job));
    if (!set || set.size === (job.pairIndexes || []).length) return job;
    return { ...job, pairIndexes: [...set].sort((a, b) => a - b) };
  });
}

/**
 * The pair indexes each (source, listing) was saved with, filled as pages are
 * staged. A row read from a result envelope need not be the object that was
 * staged, so the post-gather step restores its stamp from here (and keeps any
 * stamp the row already carries, as the fan-out sources and recovered rows do).
 */
export function createPairProvenanceIndex() {
  const byKey = new Map();
  return {
    record(sourceId, jobs) {
      for (const job of Array.isArray(jobs) ? jobs : []) {
        if (!Array.isArray(job?.pairIndexes) || job.pairIndexes.length === 0) continue;
        const key = rowKeyOf({ ...job, source: sourceId });
        const set = byKey.get(key) || new Set();
        for (const index of job.pairIndexes) set.add(index);
        byKey.set(key, set);
      }
    },
    /** The rows with their remembered pair indexes merged in, then every copy of a listing sharing the union. */
    apply(jobs) {
      const stamped = (Array.isArray(jobs) ? jobs : []).map((job) => {
        const set = byKey.get(rowKeyOf(job));
        if (!set || !job || typeof job !== 'object') return job;
        const merged = [...new Set([...(Array.isArray(job.pairIndexes) ? job.pairIndexes : []), ...set])].sort((a, b) => a - b);
        return merged.length === (job.pairIndexes || []).length ? job : { ...job, pairIndexes: merged };
      });
      return foldPairProvenance(stamped);
    },
  };
}

/**
 * Indeed's resume plan with the positions `keep(originalIndex)` refuses
 * removed (a pair whose location Indeed cannot serve). The four arrays stay
 * aligned with one another.
 */
export function restrictPlanToEligible(plan, keep) {
  const at = plan.indexes.map((index, position) => (keep(index) ? position : -1)).filter(position => position >= 0);
  return {
    indexes: at.map(position => plan.indexes[position]),
    queries: at.map(position => plan.queries[position]),
    startPages: at.map(position => plan.startPages[position]),
    pageBudgets: at.map(position => plan.pageBudgets[position]),
  };
}

// ── Per-member outcomes ──────────────────────────────────────────────────────

/** Does any member keep the row's country? Remote and city-scoped members keep everything. */
export function anyMemberKeepsCountry(members, jobs) {
  const rows = Array.isArray(jobs) ? jobs : [];
  const list = Array.isArray(members) ? members : [];
  if (list.length === 0) return rows;
  const kept = new Set();
  for (const member of list) {
    const inScope = filterProvablyOutsideCountryScope(rows, member.canonicalLocation).jobs;
    if (inScope.length === rows.length) return rows;
    for (const job of inScope) kept.add(job);
  }
  return rows.filter(job => kept.has(job));
}

/**
 * What the collector already knows about one listing for every member: its
 * role-screen verdict, and the settings drop that applies to it (platform,
 * then country, then date window). The cap is decided after the gather.
 * Members with nothing to say are omitted; null when nobody has anything.
 */
export function memberStatesForJob(members, job, sourceId, now = new Date()) {
  const out = {};
  for (const member of Array.isArray(members) ? members : []) {
    const state = {};
    const verdict = job?.roleScreens?.[member.memberId];
    if (verdict && typeof verdict === 'object' && typeof verdict.outcome === 'string') {
      state.roleScreen = roleScreenState(verdict);
    }
    const drop = settingsDropFor(member, job, sourceId, now);
    if (drop) state.drop = drop;
    if (Object.keys(state).length > 0) out[member.memberId] = state;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** A role-screen verdict as a member-outcomes record carries it: the outcome, and its reason and path when known. */
function roleScreenState(verdict) {
  return { outcome: verdict.outcome, ...(verdict.reason ? { reason: verdict.reason } : {}), ...(verdict.via ? { via: verdict.via } : {}) };
}

function settingsDropFor(member, job, sourceId, now, readKeys = null) {
  if (!memberUsesSource(member, sourceId)) return 'platform';
  if (filterProvablyOutsideCountryScope([job], member.canonicalLocation).jobs.length === 0) return 'country';
  const since = memberPostedSince(member, sourceId);
  if (since != null && filterJobsByPostedSince([job], since, now).length === 0) return 'window';
  // The member read this listing on an earlier blocked run, so its own search leaves it unopened.
  if (readKeys?.has(sourceJobKey(job?.source ? job : { ...job, source: sourceId }))) return 'read';
  return null;
}

/**
 * Post-gather settings outcomes per member, over the rows in provider order.
 * Platform, country and window are decided per row; the cap is that member's
 * own allowance over the rows its own pairs found (rows with no pair stamp,
 * such as the whole-feed boards, count as every member's own).
 *
 * Returns `{ kept, droppedForAll, outcomes }`: `kept` are the rows at least one
 * member still takes (a row leaves the run only when every member drops it);
 * `outcomes` maps a row key to `{ [memberId]: { drop } }` for the members that
 * drop it.
 */
export function applyMemberSettingsDrops(rows, ctx, { now = new Date() } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const outcomes = new Map();
  const note = (key, memberId, drop) => {
    const entry = outcomes.get(key) || {};
    entry[memberId] = { drop };
    outcomes.set(key, entry);
  };
  const pairsOf = new Map(ctx.members.map(member => [member.memberId, new Set(ctx.pairMembers
    .map((ids, index) => (ids.includes(member.memberId) ? index : -1)).filter(index => index >= 0))]));
  for (const member of ctx.members) {
    const limit = resolveJobsPerPlatform(normalizeJobCollectionLimits(member.collectionLimits));
    const own = pairsOf.get(member.memberId);
    const countedBySource = new Map();
    const readKeysBySource = ctx.memberReadKeys?.[member.memberId];
    const readSets = new Map();
    const readKeysOf = (sourceId) => {
      if (!Array.isArray(readKeysBySource?.[sourceId])) return null;
      if (!readSets.has(sourceId)) readSets.set(sourceId, new Set(readKeysBySource[sourceId]));
      return readSets.get(sourceId);
    };
    for (const job of list) {
      const sourceId = String(job?.source || '?');
      const key = rowKeyOf(job);
      const drop = settingsDropFor(member, job, sourceId, now, readKeysOf(sourceId));
      if (drop) { note(key, member.memberId, drop); continue; }
      const fromOwnPair = !Array.isArray(job?.pairIndexes) || job.pairIndexes.length === 0
        || job.pairIndexes.some(index => own.has(index));
      if (!fromOwnPair) continue;
      const counted = countedBySource.get(sourceId) || new Set();
      countedBySource.set(sourceId, counted);
      if (counted.has(key)) continue;
      if (counted.size >= limit) { note(key, member.memberId, 'cap'); continue; }
      counted.add(key);
    }
  }
  const dropsAll = (key) => ctx.members.every(member => outcomes.get(key)?.[member.memberId]?.drop);
  const kept = [];
  const droppedForAll = [];
  for (const job of list) {
    if (dropsAll(rowKeyOf(job))) { droppedForAll.push(job); continue; }
    // A row owned by members searching different countries is kept once per country.
    const countries = [];
    const indexes = Array.isArray(job?.pairIndexes) && job.pairIndexes.length > 0 ? job.pairIndexes : null;
    for (const member of ctx.members) {
      if (!member.searchCountry || countries.includes(member.searchCountry)) continue;
      if (indexes && !indexes.some(index => pairsOf.get(member.memberId).has(index))) continue;
      if (outcomes.get(rowKeyOf(job))?.[member.memberId]?.drop) continue;
      countries.push(member.searchCountry);
    }
    if (countries.length === 0 || !job || typeof job !== 'object') kept.push(job);
    else for (const searchCountry of countries) kept.push({ ...job, searchCountry });
  }
  return { kept, droppedForAll, outcomes };
}

/**
 * Cross-source dedup keeps one copy of a listing. A member that drops the kept
 * copy only because of its platform (or another per-copy reason) but takes the
 * dropped copy still takes the listing, so the kept row inherits the lighter
 * outcome. `entry` is dedup's `{ kept, dropped }`.
 */
export function foldDuplicateOutcomes(outcomes, entry, ctx) {
  const keptKey = rowKeyOf(entry?.kept);
  const droppedKey = rowKeyOf(entry?.dropped);
  if (keptKey === droppedKey) return;
  const kept = outcomes.get(keptKey);
  if (!kept) return;
  const other = outcomes.get(droppedKey) || {};
  for (const member of ctx.members) {
    if (kept[member.memberId]?.drop && !other[member.memberId]?.drop) delete kept[member.memberId];
  }
  if (Object.keys(kept).length === 0) outcomes.delete(keptKey);
}

/**
 * The post-gather role screen, once per title group, over the rows that have
 * no verdict yet for a member of that group and that some member of the group
 * still takes. `screenTitles({ jobs, titles })` is screenJobRolesByTitle bound
 * to this run's caller, store and signal. Returns a copy of the rows with each
 * `roleScreens` filled in, and the rows no member wants any more.
 */
export async function screenRowsByTitleGroup(rows, ctx, outcomes, screenTitles) {
  const list = Array.isArray(rows) ? rows : [];
  const dropped = (job, memberId) => !!outcomes.get(rowKeyOf(job))?.[memberId]?.drop;
  const stamped = list.map(job => ({ ...job, roleScreens: { ...(job.roleScreens || {}) } }));
  const counts = { groups: ctx.titleGroups.length, screened: 0 };
  await Promise.all(ctx.titleGroups.map(async (group) => {
    // A stamped-unclear verdict (the page screen or the early Dice read could not tell) still needs this screen.
    const lacking = (job) => group.memberIds.filter(id => needsRoleScreen(job, id) && !dropped(job, id));
    const todo = stamped.filter(job => lacking(job).length > 0);
    if (todo.length === 0) return;
    counts.screened += todo.length;
    // Members of one group are stamped together, so the first member's stamp says
    // whether the title pass already ran for the group (screenJobRolesByTitle skips it).
    const result = await screenTitles({ jobs: todo, titles: group.titles, memberId: group.memberIds[0] });
    todo.forEach((job, index) => {
      const raw = result?.verdictsByIndex?.[index] || {};
      const outcome = ['match', 'mismatch', 'unclear'].includes(raw.outcome) ? raw.outcome : 'unclear';
      const verdict = {
        outcome,
        reason: outcome === 'mismatch' ? String(raw.reason || '').trim().slice(0, 300) : '',
        ...(['saved', 'title', 'snippet'].includes(raw.via) ? { via: raw.via } : {}),
      };
      for (const id of group.memberIds) if (needsRoleScreen(job, id)) job.roleScreens[id] = verdict;
    });
  }));
  const kept = [];
  const gone = [];
  for (const job of stamped) {
    const wanted = ctx.members.some(member => !dropped(job, member.memberId) && job.roleScreens[member.memberId]?.outcome !== 'mismatch');
    (wanted ? kept : gone).push(job);
  }
  return { kept, dropped: gone, counts };
}

/**
 * Off-target query rewordings for a Coordinator run. An entry is the query at
 * `queryIndex`; it is judged against the titles of the members that asked for
 * it, so entries are grouped by that title set and each group makes one call.
 * `suggest` is suggestQueryRewordings (injected, so this stays testable).
 */
export async function suggestMemberQueryRewordings(entries, ctx, { callText, signal, suggest }) {
  const groups = new Map();
  (Array.isArray(entries) ? entries : []).forEach((entry, position) => {
    const asking = ctx.members.filter(member => ctx.pairMembers[entry.queryIndex]?.includes(member.memberId));
    const titles = [...new Set(asking.flatMap(memberTitles))];
    const key = JSON.stringify(titles);
    const group = groups.get(key) || { titles, items: [] };
    group.items.push({ entry, position });
    groups.set(key, group);
  });
  const out = new Array((Array.isArray(entries) ? entries : []).length);
  await Promise.all([...groups.values()].map(async (group) => {
    const answered = await suggest(group.items.map(item => item.entry), { targetTitles: group.titles, callText, signal });
    group.items.forEach((item, at) => { out[item.position] = answered[at] ?? item.entry; });
  }));
  return out;
}

/**
 * The `{ [memberId]: { roleScreen?, drop? } }` a member-outcomes record carries for one row.
 *
 * Options mirror what a single Job Search does alone:
 *   - `seenBy` (coordinatorSeenMatcher over the history as the run started): a
 *     member that already showed or judged the listing gets nothing. A single
 *     search checks history before it screens, so a listing it already showed
 *     never reaches the Board again and a card the Board holds is never
 *     demoted by a later run's screen, cap or window.
 *   - `admitted(memberId, job)` (the stream emitter): a 'cap' drop is not told
 *     to a member whose own arrival-ordered allowance already let the row
 *     through, because a single search never tells the Board about a row its
 *     stream admitted.
 */
export function memberOutcomeFor(job, ctx, outcomes, { seenBy = null, admitted = null } = {}) {
  const drops = outcomes.get(rowKeyOf(job)) || {};
  const unseen = seenBy ? new Set(seenBy(job).unseenMembers) : null;
  const out = {};
  for (const member of ctx.members) {
    if (unseen && !unseen.has(member.memberId)) continue;
    const state = {};
    const verdict = job?.roleScreens?.[member.memberId];
    if (verdict?.outcome) state.roleScreen = roleScreenState(verdict);
    const drop = drops[member.memberId]?.drop;
    if (drop && !(drop === 'cap' && typeof admitted === 'function' && admitted(member.memberId, job))) state.drop = drop;
    if (Object.keys(state).length > 0) out[member.memberId] = state;
  }
  return out;
}

/**
 * Seen history for a Coordinator run. A listing leaves the run only when every
 * member has already shown or judged it (a legacy brief-less row counts for
 * every member; a per-brief row only while its key is current). A listing some
 * members have not seen stays, and the Board judges it for those members.
 * Same `{ kept, removed, samples }` shape `dedupAgainstHistory` returns.
 */
export async function coordinatorHistoryHook(rows, ctx, canvasFilePath) {
  const list = Array.isArray(rows) ? rows : [];
  if (!canvasFilePath || !ctx?.members?.length) return { kept: list, removed: 0, samples: [], perMemberUnseen: null };
  const history = await loadCoordinatorHistory(canvasFilePath);
  const { kept, removed, unseenByRow } = partitionCoordinatorSeen(list, ctx.members, history);
  return { kept, removed: removed.length, samples: [], perMemberUnseen: unseenByRow };
}

/**
 * Pre-open matcher: a card is skipped only when every member has seen it.
 * A member's judged (role or country) rows count only with `includeJudged`:
 * a single search keeps re-collecting a rejected card, and that card takes one
 * of its jobs-per-platform slots, so a run where some member has an explicit
 * cap must open it too or its cap would fill differently.
 */
export async function coordinatorSeenListingMatcher(ctx, canvasFilePath, { includeJudged = true, history = null } = {}) {
  const seenBy = coordinatorSeenMatcher(ctx.members, history || await loadCoordinatorHistory(canvasFilePath), { shownOnly: !includeJudged });
  return card => seenBy(card).seen;
}

/** Whether any member has an explicit jobs-per-platform number (Auto is no cap). */
export function anyMemberHasExplicitCap(ctx) {
  return (ctx?.members || []).some(member => normalizeJobCollectionLimits(member.collectionLimits).jobsPerPlatform != null);
}

/**
 * G2 for a Coordinator run: "shown earlier on another platform". Each member
 * asks what a single search of its own node would (the legacy rows plus its own
 * shown rows), and the listing counts as shown elsewhere only when every member
 * says so. Same `(card, sourceId) => { matched, historySource } | null` shape.
 * Built fresh per use: each matcher remembers which card a history row stood in for.
 */
export function coordinatorShownElsewhereMatcher(ctx, history) {
  const members = Array.isArray(ctx?.members) ? ctx.members : [];
  const matchers = members.map(member => createCrossPlatformShownMatcher(soloSeenRows(history, member.memberId)));
  if (matchers.length === 0) return () => null;
  return (card, sourceId) => {
    // Ask without spending claims first: a member's history row stands in for one
    // card, so it is spent only when every member matched and the card is dropped.
    for (const match of matchers) {
      if (match(card, sourceId, { peek: true })?.matched !== true) return null;
    }
    let first = null;
    for (const match of matchers) {
      const hit = match(card, sourceId);
      if (hit?.matched !== true) return null;
      first ||= hit;
    }
    return first;
  };
}

/**
 * Record each member's verdicts that depend on the listing (a role mismatch, a
 * country drop) so later runs need not open it again for that member. Window,
 * platform and cap drops depend on the run, so they are never recorded.
 * With `seenBy`, a member that had already shown or judged the listing is skipped.
 */
export async function recordCoordinatorRunVerdicts(rows, ctx, outcomes, canvasFilePath, { seenBy = null } = {}) {
  const entries = [];
  for (const job of Array.isArray(rows) ? rows : []) {
    const drops = outcomes?.get?.(rowKeyOf(job)) || {};
    const unseen = seenBy ? new Set(seenBy(job).unseenMembers) : null;
    for (const member of ctx.members) {
      if (unseen && !unseen.has(member.memberId)) continue;
      if (job?.roleScreens?.[member.memberId]?.outcome === 'mismatch') entries.push({ job, member, kind: 'role' });
      else if (drops[member.memberId]?.drop === 'country') entries.push({ job, member, kind: 'country' });
    }
  }
  return entries.length > 0 ? recordCoordinatorJudged(canvasFilePath, entries) : { written: 0 };
}

/** Run inputs the manifest stores for a Coordinator run (spread into startRun). */
export function coordinatorManifestArgs(ctx) {
  return {
    members: ctx.members,
    queryLocations: ctx.locations,
    queryCountries: ctx.countries,
    queryMembers: ctx.pairMembers,
    memberSnapshotIds: ctx.memberSnapshotIds,
  };
}
