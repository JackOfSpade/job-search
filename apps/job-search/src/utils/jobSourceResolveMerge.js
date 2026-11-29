import { listingStateRank, normalizeOfficialPosting } from '../../../../shared/electron/ipc/officialPostingFields.js';
import { dedupJobsAcrossSources, sourceJobKey, uniqueJobsAcrossSources } from '../../../../shared/src/utils/jobIdentity.js';

const isBoardClosed = job => listingStateRank(job) >= 3;
const hasVerifiedPosting = job => {
  const posting = normalizeOfficialPosting(job?.officialPosting);
  return posting !== null && ['L1', 'L2', 'L3', 'L4'].includes(posting.level) && ['found', 'link-only'].includes(posting.outcome);
};

/** Priority for first-wins source dedup; every row stays present and inputs stay untouched. */
function orderSourceCopiesOpenFirst(retained, incoming) {
  const previous = Array.isArray(retained) ? retained : [];
  const next = Array.isArray(incoming) ? incoming : [];
  const combined = [...previous, ...next];
  if (!combined.some(isBoardClosed)) return combined;
  const open = job => !isBoardClosed(job);
  const protectedClosed = previous.filter(job => isBoardClosed(job) && hasVerifiedPosting(job));
  // A pending verified official result beats an unchecked incoming board copy;
  // an incoming verified open copy can still replace it.
  return [
    ...previous.filter(open), ...next.filter(job => open(job) && hasVerifiedPosting(job)),
    ...protectedClosed, ...next.filter(job => open(job) && !hasVerifiedPosting(job)),
    ...previous.filter(job => isBoardClosed(job) && !hasVerifiedPosting(job)), ...next.filter(isBoardClosed),
  ];
}

/**
 * Dedup `incoming` against `retained` the way uniqueJobsAcrossSources does
 * (retained rows win), except an incoming open copy can replace a pending
 * board-closed copy after a blocked source resumes. A verified pending copy
 * requires a verified replacement. Returns only pending rows whose incoming
 * open replacement actually survived the dedup as `supplanted`.
 */
function dedupIncomingOpenFirst(retained, incoming) {
  if (!retained.some(isBoardClosed) || incoming.every(isBoardClosed)) {
    return { fresh: uniqueJobsAcrossSources(retained, incoming), supplanted: new Set() };
  }
  const retainedSet = new Set(retained);
  const supplanted = new Set();
  const duplicatePairs = [];
  const isOpen = job => !isBoardClosed(job);
  const survivors = new Set(dedupJobsAcrossSources(orderSourceCopiesOpenFirst(retained, incoming), {
    onDuplicate: ({ kept, dropped }) => {
      if (retainedSet.has(dropped) && isBoardClosed(dropped) && !retainedSet.has(kept) && isOpen(kept)) duplicatePairs.push({ kept, dropped });
    },
  }));
  for (const { kept, dropped } of duplicatePairs) if (survivors.has(kept)) supplanted.add(dropped);
  // Each surviving incoming row once, in the order the source returned them.
  const fresh = [...new Set(incoming)].filter(job => survivors.has(job) && !retainedSet.has(job));
  return { fresh, supplanted };
}

export function mergeResolvedSourceItems(prevPending, incomingItems, sourceId, {
  replaceSourceItems = false,
  replaceMatchingItems = false,
  removedItemKeys = [],
} = {}) {
  const previous = Array.isArray(prevPending) ? prevPending : [];
  const incoming = Array.isArray(incomingItems) ? incomingItems : [];

  // LinkedIn re-fetch returns the full source set with fresher descriptions, so
  // replace prior LinkedIn cards. Captcha/Continue flows return only newly
  // unlocked pages, so keep existing same-source jobs and append deduped fresh
  // items instead of dropping work already captured before the block.
  const incomingSourceKeys = replaceMatchingItems
    ? new Set(incoming.filter(job => job?.source === sourceId).map(sourceJobKey))
    : null;
  const removedKeys = new Set(Array.isArray(removedItemKeys) ? removedItemKeys : []);
  const keep = replaceSourceItems
    ? previous.filter(job => job?.source !== sourceId)
    : replaceMatchingItems
      ? previous.filter(job => job?.source !== sourceId || !incomingSourceKeys.has(sourceJobKey(job)))
      : previous;
  const remaining = removedKeys.size === 0
    ? keep
    : keep.filter(job => job?.source !== sourceId || !removedKeys.has(sourceJobKey(job)));
  // Dedup with the SAME location-aware logic the backend's cross-source dedup
  // uses (jobIdentity.js's dedupJobsAcrossSources): had this source not
  // blocked, the backend would have collapsed its copy of a posting another
  // source already returned, INCLUDING keeping distinct same-title/company
  // reqs in different cities apart. A plain title+company key (or the URL key
  // used here previously) either lets cross-source copies through twice or
  // over-collapses distinct cities onto each other.
  const { fresh, supplanted } = dedupIncomingOpenFirst(remaining, incoming);
  const retained = supplanted.size === 0 ? remaining : remaining.filter(job => !supplanted.has(job));

  return {
    keep: retained,
    fresh,
    mergedPending: [...retained, ...fresh],
    replacedExisting: previous.length - retained.length,
  };
}

/**
 * Listing keys of `sourceId` that a Solve took out of the pending set: rows the
 * source had before that are gone from `mergedPending` (a replacing pass that
 * no longer lists them, or rows found closed) and that the pass did not send
 * again under the same key. The Coordinator withdraws them from the Board.
 * Rows of other sources that a fresh copy merely supplanted are not included.
 */
export function withdrawnSourceKeys(prevPending, mergedPending, incomingItems, sourceId) {
  const kept = new Set(Array.isArray(mergedPending) ? mergedPending : []);
  const keyOf = job => sourceJobKey(job?.source ? job : { ...job, source: sourceId });
  const incoming = new Set((Array.isArray(incomingItems) ? incomingItems : []).map(keyOf).filter(Boolean));
  const keys = new Set();
  for (const job of Array.isArray(prevPending) ? prevPending : []) {
    if (!job || job.source !== sourceId || kept.has(job)) continue;
    const key = keyOf(job);
    if (key && !incoming.has(key)) keys.add(key);
  }
  return [...keys];
}

// Withdraws that did not reach the stream wait on the hub (`data.pendingWithdraws`
// = { runId, keys: { [key]: reason } }) and ride along with the next send, the
// end-of-run send included. Retrying is safe: the stream writer skips keys this
// run never sent, keys already withdrawn, and keys sent again in the same call.
const MAX_PENDING_WITHDRAWS = 5000;

/** The keys and reason one send carries: the call's own plus any still waiting for this run. */
export function withdrawsToSend(saved, runId, withdrawKeys = [], withdrawReason = null) {
  const keys = new Map();
  if (saved && saved.runId === runId && saved.keys && typeof saved.keys === 'object') {
    for (const [key, reason] of Object.entries(saved.keys)) keys.set(key, reason || null);
  }
  for (const key of Array.isArray(withdrawKeys) ? withdrawKeys : []) {
    if (typeof key === 'string' && key) keys.set(key, withdrawReason || keys.get(key) || null);
  }
  const list = [...keys.keys()].slice(0, MAX_PENDING_WITHDRAWS);
  const reason = withdrawReason || list.map(key => keys.get(key)).find(Boolean) || null;
  return { keys: list, reasons: Object.fromEntries(list.map(key => [key, keys.get(key)])), reason };
}

/** The hub's waiting withdraws after a send: drop what was sent, or keep what failed. */
export function nextPendingWithdraws(saved, runId, { sentKeys = [], failedReasons = null } = {}) {
  const keys = saved && saved.runId === runId && saved.keys && typeof saved.keys === 'object' ? { ...saved.keys } : {};
  for (const key of sentKeys) delete keys[key];
  if (failedReasons) Object.assign(keys, failedReasons);
  const entries = Object.entries(keys).slice(-MAX_PENDING_WITHDRAWS);
  return entries.length > 0 ? { runId, keys: Object.fromEntries(entries) } : null;
}
