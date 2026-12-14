// LinkedIn Solve's query walk.
//
// A Coordinator run stops LinkedIn's search at the first query that hits a
// block, so the queries after it are never walked. Solve used to re-fetch
// descriptions only, then clear the block, which left those queries unwalked
// and the platform's scan date stuck. These helpers plan and run the walk of
// the unfinished queries. They are pure and dependency-injected: the handler
// passes the real fetcher and the ledger writer, the unit suite passes fakes.
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { computeResumeStartPagesByQuery } from '../../../../../shared/electron/ipc/jobRunStaging.js';
import { pairSourceEligibility, stampPairProvenance } from './coordinatorRun.js';

/**
 * The LinkedIn queries this run has not finished, read from the manifest ledger.
 *
 * Returns null when the manifest cannot vouch for the run (missing, another
 * run, or no queries), so the caller never walks from a ledger that is not
 * this run's. Otherwise `remaining` lists the LinkedIn-eligible query
 * positions whose ledger entry is not terminal, in run order.
 */
export function linkedInWalkResumePlan({ manifest, jobRunId } = {}) {
  if (!manifest || typeof manifest !== 'object') return null;
  if (!jobRunId || manifest.runId !== jobRunId) return null;
  const queries = Array.isArray(manifest.inputs?.queries) ? manifest.inputs.queries : [];
  if (queries.length === 0) return null;
  const queryLocations = Array.isArray(manifest.inputs?.queryLocations) ? manifest.inputs.queryLocations : [];
  const ledger = computeResumeStartPagesByQuery(manifest.sources?.linkedin, queries);
  const { eligible } = pairSourceEligibility(['linkedin'], queryLocations);
  const remaining = [];
  queries.forEach((query, index) => {
    if (!eligible('linkedin', index)) return;
    if (ledger[index]?.terminal === true) return;
    const cursor = ledger[index];
    const resume = Number.isSafeInteger(cursor?.nextStart) && cursor.nextStart > 0
      ? { startRow: cursor.nextStart, page: Math.max(0, (Number(cursor.startPage) || 1) - 1) }
      : null;
    remaining.push({ query, index, location: String(queryLocations[index] ?? '').trim(), ...(resume ? { resume } : {}) });
  });
  return { remaining, total: queries.length };
}

/**
 * Walk the planned queries with one fetcher call.
 *
 * `onQueryFinished({ query, index, jobs, pages })` receives RUN positions (the
 * fetcher reports positions within the call it was given). Every row comes
 * back stamped `source: 'linkedin'` and with the pair index of the query that
 * found it; rows the fetcher returned past its last finished query belong to
 * the query it was inside when it stopped, which is the first unfinished one.
 * `walkComplete` is true only when nothing blocked or cancelled the pass and
 * every planned query finished.
 */
export async function runLinkedInWalkResume({ plan, signal = null, maxAgeDays = null, fetchLinkedInJobs, onQueryFinished = null, onPageFetched = null, onProgress = null } = {}) {
  const remaining = Array.isArray(plan?.remaining) ? plan.remaining : [];
  if (remaining.length === 0) return { items: [], warning: null, finishedIndexes: [], walkComplete: true };

  const finishedIndexes = [];
  const rowIndex = new Map();
  const result = await fetchLinkedInJobs(
    remaining.map(entry => entry.query),
    signal,
    maxAgeDays,
    remaining[0].location || '',
    typeof onProgress === 'function'
      ? (payload) => {
        try {
          onProgress({ ...payload, completed: Math.floor(Number(payload?.completed) || 0), total: remaining.length });
        } catch {
          // Progress is diagnostics-only — never let it break the walk.
        }
      }
      : null,
    {
      locations: remaining.map(entry => entry.location),
      resumeCursors: remaining.map(entry => entry.resume || null),
      onPageFetched: async ({ queryIndex, query, page, nextStart, jobs }) => {
        const entry = remaining[queryIndex];
        if (!entry) return;
        const rows = Array.isArray(jobs) ? jobs : [];
        for (const job of rows) rowIndex.set(job, entry.index);
        if (typeof onPageFetched === 'function') {
          await onPageFetched({ query: entry.query ?? query, index: entry.index, page, nextStart, jobs: rows });
        }
      },
      onQueryFinished: async ({ queryIndex, query, jobs, pages }) => {
        const entry = remaining[queryIndex];
        if (!entry) return;
        for (const job of Array.isArray(jobs) ? jobs : []) rowIndex.set(job, entry.index);
        finishedIndexes.push(entry.index);
        if (typeof onQueryFinished === 'function') {
          await onQueryFinished({ query: entry.query ?? query, index: entry.index, jobs: Array.isArray(jobs) ? jobs : [], pages });
        }
      },
    },
  );

  const finished = new Set(finishedIndexes);
  const firstUnfinished = remaining.find(entry => !finished.has(entry.index));
  const items = [];
  for (const job of Array.isArray(result?.items) ? result.items : []) {
    const index = rowIndex.has(job) ? rowIndex.get(job) : firstUnfinished?.index;
    const [stamped] = stampPairProvenance([{ ...job, source: 'linkedin' }], index);
    items.push(stamped);
  }
  const warning = result?.warning || null;
  const cancelled = !!signal?.aborted || !!result?.cancelled;
  const walkComplete = !warning && !cancelled && remaining.every(entry => finished.has(entry.index));
  return { items, warning, finishedIndexes, walkComplete };
}

/**
 * The walked rows the recovery pool does not hold yet. `mergeDescriptionRecoverySourceJobs`
 * only replaces rows it already has, so new rows must be appended separately.
 * Rows come back stamped with `sourceId`; a key already in `existingRows`, or
 * repeated within `newRows`, is dropped.
 */
export function appendNewSourceRows(existingRows, newRows, sourceId) {
  const known = new Set((Array.isArray(existingRows) ? existingRows : []).map(row => sourceJobKey(row)));
  const appended = [];
  for (const row of Array.isArray(newRows) ? newRows : []) {
    if (!row || typeof row !== 'object') continue;
    const key = sourceJobKey(row);
    if (known.has(key)) continue;
    known.add(key);
    appended.push({ ...row, source: sourceId });
  }
  return appended;
}
