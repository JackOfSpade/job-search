// How one job run's browser work is split into site groups, and how the
// results of a split source are put back together.
//
// Owner rule (2026-12-10, docs/coordinator-parallel-scrape-design.md): at most
// one scrape per job-platform SITE at a time across the app, where a site is the
// host the scrape opens. So a run's browser phase is one group per
// (sourceId, host): Indeed per country host (www.indeed.com, ca.indeed.com, ...),
// Glassdoor as one group by default (its .com and .ca share one slot and folder;
// per host under INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1), ZipRecruiter and
// Google on their one host each. Each group takes its site slot, then its
// browser folder's lock, then scrapes.
//
// No Electron and no I/O (the folder work is passed in), so it all runs in the
// plain-node tests.
import { indeedHostsShareSlot, scrapeSlotKey, siteHostOf, siteWaitProgress, withScrapeSlot } from '../../../../../shared/electron/ipc/scrapeSlots.js';
import { PLATFORM_DEFAULT_HOSTS, platformSitesShared, profileIdForSite } from '../../../../../shared/electron/ipc/platformProfileIds.js';
import { restrictPlanToEligible } from './coordinatorRun.js';
import { carryUnrunGroups, indeedGroupEndsResume } from './coordinatorRecovery.js';

/**
 * Split an Indeed walk plan ({ indexes, queries, startPages, pageBudgets }, as
 * selectIndeedResumePlan returns it) into one plan per Indeed host.
 * `hostOfIndex(originalQueryIndex)` names the host a query searches on. Groups
 * come in first-seen order; each keeps its queries' order and original indexes.
 */
export function groupIndeedPlanByHost(plan, hostOfIndex) {
  const indexes = Array.isArray(plan?.indexes) ? plan.indexes : [];
  const hosts = [];
  for (const index of indexes) {
    const host = hostOfIndex(index) || PLATFORM_DEFAULT_HOSTS.indeed;
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts.map(host => ({
    host,
    plan: restrictPlanToEligible(plan, index => (hostOfIndex(index) || PLATFORM_DEFAULT_HOSTS.indeed) === host),
  }));
}

/**
 * Split one manual source's tasks by the host of their URL (the host the walk
 * opens). A task with no readable URL goes to the platform's default host.
 * Groups come in first-seen order and keep their tasks' order.
 *
 * A platform whose country sites share one slot and folder (Glassdoor by
 * default, platformSitesShared) is ONE group, named by its first task's host:
 * one walk over every task in its one folder, as before sites were split, so
 * the walk's own block handling stops the later hosts too instead of a second
 * walk opening into a site that was just challenged.
 */
export function groupTasksByHost(sourceId, tasks) {
  const list = Array.isArray(tasks) ? tasks : [];
  if (platformSitesShared(sourceId)) {
    if (!list.length) return [];
    return [{ host: siteHostOf(list[0]?.url) || PLATFORM_DEFAULT_HOSTS[sourceId] || null, tasks: [...list] }];
  }
  const groups = [];
  const byHost = new Map();
  for (const task of list) {
    const host = siteHostOf(task?.url) || PLATFORM_DEFAULT_HOSTS[sourceId] || null;
    const key = host || '';
    if (!byHost.has(key)) {
      const group = { host, tasks: [] };
      byHost.set(key, group);
      groups.push(group);
    }
    byHost.get(key).tasks.push(task);
  }
  return groups;
}

const STOPPING_SEVERITIES = new Set(['block', 'throttle']);
const sum = (list, field) => list.reduce((total, entry) => total + (Number.isFinite(Number(entry?.[field])) ? Math.max(0, Number(entry[field])) : 0), 0);
const anyHas = (list, field) => list.some(entry => entry && Object.hasOwn(entry, field) && entry[field] !== undefined);

// Several hosts' stopping warnings as one: the first one's text, with every
// host's unfinished queries in its resume state, so the card's Continue picks
// all of them up. Arrays stay index-aligned and sorted by original query index.
function mergeStoppingWarnings(warnings) {
  if (warnings.length <= 1) return warnings[0] || null;
  const withState = warnings.filter(w => Array.isArray(w?.resumeState?.remainingQueries));
  if (withState.length <= 1) return withState[0] || warnings[0];
  const rows = [];
  let budgets = true;
  for (const warning of withState) {
    const state = warning.resumeState;
    const count = state.remainingQueries.length;
    const startPages = Array.isArray(state.startPages) && state.startPages.length === count ? state.startPages : null;
    const queryIndexes = Array.isArray(state.queryIndexes) && state.queryIndexes.length === count ? state.queryIndexes : null;
    const pageBudgets = Array.isArray(state.pageBudgets) && state.pageBudgets.length === count ? state.pageBudgets : null;
    if (!pageBudgets) budgets = false;
    state.remainingQueries.forEach((query, position) => {
      rows.push({
        query,
        startPage: startPages ? startPages[position] : (position === 0 ? Number(state.startPage) || 0 : 0),
        queryIndex: queryIndexes ? queryIndexes[position] : null,
        pageBudget: pageBudgets ? pageBudgets[position] : null,
      });
    });
  }
  // Without original indexes the order of the warnings is kept as is.
  if (rows.every(row => Number.isSafeInteger(row.queryIndex))) rows.sort((a, b) => a.queryIndex - b.queryIndex);
  const first = withState[0];
  const resumeState = {
    ...first.resumeState,
    remainingQueries: rows.map(row => row.query),
    startPage: rows[0]?.startPage ?? 0,
    startPages: rows.map(row => row.startPage),
    queryIndexes: rows.map(row => row.queryIndex),
  };
  if (budgets) resumeState.pageBudgets = rows.map(row => row.pageBudget);
  else delete resumeState.pageBudgets;
  if (rows.some(row => !Number.isSafeInteger(row.queryIndex))) delete resumeState.queryIndexes;
  return { ...first, resumeState };
}

/**
 * One Indeed source result out of several hosts' results (each shaped like the
 * run's indeedResult: { sourceId, jobs, warning, gathered, error, ... }). Rows
 * and counts add up; a stopping (block/throttle) warning wins over any other and
 * carries every stopped host's unfinished queries; an error on any host keeps
 * the source retryable. A single result is returned unchanged.
 */
export function mergeIndeedHostResults(results) {
  const list = (Array.isArray(results) ? results : []).filter(Boolean);
  if (list.length <= 1) return list[0] || null;
  const warnings = list.map(entry => entry.warning).filter(Boolean);
  const stopping = warnings.filter(w => STOPPING_SEVERITIES.has(w?.severity));
  const blocks = stopping.filter(w => w.severity === 'block');
  const warning = (blocks.length ? mergeStoppingWarnings(blocks) : null)
    || (stopping.length ? mergeStoppingWarnings(stopping) : null)
    || warnings[0]
    || null;
  const errors = list.map(entry => entry.error).filter(Boolean);
  const caps = list.map(entry => entry.cap).filter(Boolean);
  const merged = {
    sourceId: 'indeed',
    jobs: list.flatMap(entry => (Array.isArray(entry.jobs) ? entry.jobs : [])),
    warning,
    gathered: sum(list, 'gathered'),
    providerGathered: anyHas(list, 'providerGathered') ? sum(list, 'providerGathered') : undefined,
    relevanceDropped: anyHas(list, 'relevanceDropped') ? sum(list, 'relevanceDropped') : undefined,
    preCapRelevanceDropped: anyHas(list, 'preCapRelevanceDropped') ? sum(list, 'preCapRelevanceDropped') : undefined,
    relevanceRejected: list.flatMap(entry => (Array.isArray(entry.relevanceRejected) ? entry.relevanceRejected : [])).slice(0, 8),
    // Enrichment details are per walk; the first host's is kept (it is a report detail only).
    enrichment: list.find(entry => entry.enrichment)?.enrichment || null,
    pagesFetched: anyHas(list, 'pagesFetched') ? sum(list, 'pagesFetched') : undefined,
    stopReasons: [...new Set(list.flatMap(entry => (Array.isArray(entry.stopReasons) ? entry.stopReasons : [])))],
    truncated: list.some(entry => entry.truncated === true),
    cap: caps[0] || null,
    ...(errors.length ? { error: errors.join(' | ') } : {}),
  };
  const shapeFailures = sum(list, 'pageShapeFailures');
  if (shapeFailures > 0) merged.pageShapeFailures = shapeFailures;
  if (anyHas(list, 'windowDropped')) merged.windowDropped = sum(list, 'windowDropped');
  const alreadyRead = sum(list, 'alreadyReadSkipped');
  if (alreadyRead > 0) {
    merged.alreadyReadSkipped = alreadyRead;
    merged.readEarlierSkipped = sum(list, 'readEarlierSkipped');
  }
  const official = sum(list, 'officialPostingSkipped');
  if (official > 0) merged.officialPostingSkipped = official;
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return merged;
}

/**
 * The dispatch skeleton of one run's browser phase: run site groups at once
 * (or one by one), each holding its site slot and then its browser folder's lock.
 *
 * - `signal`: the run's signal; a wait for a slot or folder ends with it, and a
 *   group stopped while waiting resolves null (nothing started).
 * - `sequential`: INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES=1, branches one
 *   after another in the order given.
 * - `onBranchFailure(error)`: called when a branch fails, before its siblings
 *   settle, so the run can abort them (the same rule as the outer gather).
 * - `owner()`: the slot owner record ({ nodeId, runId, kind }), ids only.
 * - `emitProgress(payload)`: card events. A source waiting for a site held by
 *   another run gets a 'queued' beat with siteWait (only while none of its own
 *   groups is running); the grant after a wait sends a 'searching' beat.
 * - `prepareFolder(profileId, signal, label)`: seeds/returns the folder path.
 *   It runs inside the slot and before the folder lock (it may wait for the
 *   folder it copies from). A failure is handed to `fn` as `profileError`.
 * - `withFolderLock(profileId, fn, signal, label)`: the folder's FIFO lock.
 *
 * `withSiteSlotAndFolder({ sourceId, host, url, label }, fn)` calls
 * `fn({ profileId, userDataDir, profileError })` while holding both. `label`
 * replaces the default slot/lock label (Solve flows name their own workflow).
 */
export function createSiteGroupRunner({
  signal = null,
  nodeId = null,
  sequential = false,
  owner = () => null,
  onBranchFailure = null,
  emitProgress = () => {},
  prepareFolder,
  withFolderLock,
  sourceLabel = (sourceId) => sourceId,
  logger = null,
} = {}) {
  // Groups of this run that hold their slot right now, per source.
  const runningGroups = {};

  const guardBranch = (branch) => Promise.resolve().then(branch).catch((error) => {
    try { onBranchFailure?.(error); } catch { /* the original failure is what matters */ }
    throw error;
  });

  const runBranches = async (branches) => {
    if (sequential) {
      const out = [];
      for (const branch of branches) out.push(await branch());
      return out;
    }
    const settled = await Promise.allSettled(branches.map(guardBranch));
    const rejected = settled.find(outcome => outcome.status === 'rejected');
    if (rejected) throw rejected.reason;
    return settled.map(outcome => outcome.value);
  };

  // The site a wait names. A slot keyed `<source>@*` (by default every Indeed
  // country site shares 'indeed@*') is held for whichever host its holder
  // walks, so the waiter's own host would name a site nobody is using: name
  // the platform instead ("Waiting for Indeed").
  const waitSiteFor = (slotKey, sourceId, host) => {
    if (!slotKey.endsWith('@*')) return host;
    const named = sourceLabel(sourceId);
    if (named && named !== sourceId) return named;
    const id = String(sourceId || '');
    return id ? id.charAt(0).toUpperCase() + id.slice(1) : host;
  };

  const withSiteSlotAndFolder = async ({ sourceId, host, url = null, label: customLabel = null }, fn) => {
    const profileId = profileIdForSite(sourceId, host);
    const slotKey = scrapeSlotKey(sourceId, host);
    const waitSite = waitSiteFor(slotKey, sourceId, host);
    const label = customLabel || `job ${sourceLabel(sourceId)} scrape on ${host} (${nodeId || 'job'})`;
    // Set once `fn` is called: from then on its own outcome (an abort included)
    // is the caller's, never turned into "nothing started".
    let started = false;
    try {
      return await withScrapeSlot(slotKey, async () => {
        runningGroups[sourceId] = (runningGroups[sourceId] || 0) + 1;
        try {
          if (signal?.aborted) return null;
          let userDataDir = null;
          let profileError = null;
          try {
            userDataDir = await prepareFolder(profileId, signal, `${label} folder seed`);
          } catch (error) {
            if (signal?.aborted) return null;
            profileError = error;
            logger?.warn?.(`[Jobs] Could not prepare the ${profileId} browser profile: ${error?.message || error}`);
          }
          return await withFolderLock(profileId, () => {
            started = true;
            // This is the first point where the site slot and browser-folder
            // lock are both held and the scraper is about to be invoked.
            // Emit even when this run never waited, so `searching` always
            // means an actual dispatch rather than a scheduled task.
            emitProgress({ nodeId, sourceId, status: 'searching', ...(url ? { url } : {}) });
            return fn({ profileId, userDataDir, profileError });
          }, signal, label);
        } finally {
          runningGroups[sourceId] -= 1;
        }
      }, {
        signal,
        label,
        owner: owner(),
        onWait: ({ holderOwner }) => {
          if (!runningGroups[sourceId]) emitProgress(siteWaitProgress({ nodeId, sourceId, host: waitSite, holderOwner, url }));
          logger?.info?.(`[Jobs][${nodeId}] ${sourceId}: waiting for ${waitSite} (held by ${holderOwner?.nodeId || 'another run'})`);
        },
      });
    } catch (error) {
      // Stopped while waiting for the site or its folder: nothing started.
      if (!started && signal?.aborted && error?.name === 'AbortError') return null;
      throw error;
    }
  };

  // One run's Indeed host groups (groupIndeedPlanByHost), each walked by
  // `runGroup(group)` (which takes the group's slot and folder). With separate
  // per-country slots the hosts are separate sites and run like any branches.
  // By default every host shares one slot, one folder and one Cloudflare zone
  // (docs/indeed-regional-rate-limit-test.md), so they run one after another
  // and a block or throttle on one host ends the walk: the hosts not yet
  // walked are not opened into the zone that just challenged or throttled,
  // and their queries join the stopping warning's resume state so the card's
  // Continue owns them (the same rule as the Continue path in recoveryHandlers).
  // A stop while waiting (null) ends it too. A throw reaches onBranchFailure
  // exactly as it would through runBranches (not under the sequential setting).
  const runIndeedHostGroups = async (hostGroups, runGroup) => {
    const groups = Array.isArray(hostGroups) ? hostGroups : [];
    if (groups.length <= 1 || !indeedHostsShareSlot()) {
      return runBranches(groups.map(group => () => runGroup(group)));
    }
    const results = [];
    for (let g = 0; g < groups.length; g++) {
      const result = await (sequential ? runGroup(groups[g]) : guardBranch(() => runGroup(groups[g])));
      if (!result) break;
      if (indeedGroupEndsResume(result) && g < groups.length - 1) {
        const unrun = groups.slice(g + 1).map(({ plan }) => ({
          queries: plan.queries,
          startPages: plan.startPages,
          queryIndexes: plan.indexes,
          pageBudgets: plan.pageBudgets,
        }));
        logger?.info?.(`[Jobs][${nodeId}] Indeed: ${groups[g].host} stopped (${result.warning?.code || result.warning?.severity}); ${unrun.length} other host${unrun.length === 1 ? '' : 's'} left for Continue`);
        results.push({ ...result, warning: carryUnrunGroups(result.warning, unrun) });
        break;
      }
      results.push(result);
    }
    return results;
  };

  return { runBranches, runIndeedHostGroups, withSiteSlotAndFolder };
}
