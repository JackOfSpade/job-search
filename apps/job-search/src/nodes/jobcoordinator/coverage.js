/**
 * The per-member coverage commit at the end of a Coordinator run. Each frozen
 * member gets the commit a solo run would make, built from the Coordinator's
 * staged run-level coverage and filtered to what that member asked for. Every
 * value only moves forward: it becomes the later of the member's own and the run's.
 */
import { ALL_JOB_SOURCE_IDS } from '../../../../../shared/src/utils/constants.js';
import { normalizeCompletionTimestamp } from '../../../../../shared/src/utils/completionTimestamp.js';
import { buildSourceCoverageCommitPatch } from '../../../../../shared/src/utils/jobSearchSourceCoverage.js';

const queryKey = (text) => String(text || '').normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();

/**
 * The member's slice of the run's staged coverage. A platform counts as
 * completed for the member only when the whole run finished it (so every one of
 * the member's pairs on it did); a platform the member did not ask for is not
 * one of its participants, and its progress is not carried.
 */
export function memberPendingCoverage(pending, snapshot, local) {
  if (!pending || typeof pending !== 'object') return null;
  const own = new Set(snapshot?.enabledSourceIds || []);
  const ownQueries = new Set((snapshot?.queries || []).map(queryKey));
  const completedSourceIds = (Array.isArray(pending.completedSourceIds) ? pending.completedSourceIds : [])
    .filter(sourceId => own.has(sourceId));
  const sourceQueryProgress = {};
  for (const [sourceId, entry] of Object.entries(pending.sourceQueryProgress || {})) {
    if (!own.has(sourceId)) continue;
    const finishedQueries = (Array.isArray(entry?.finishedQueries) ? entry.finishedQueries : [])
      .filter(text => ownQueries.has(queryKey(text)));
    sourceQueryProgress[sourceId] = { ...entry, finishedQueries };
  }
  const readKeysBySource = {};
  for (const [sourceId, keys] of Object.entries(pending.readKeysBySource || {})) {
    if (own.has(sourceId)) readKeysBySource[sourceId] = keys;
  }
  return {
    runId: pending.runId,
    careerSnapshotId: snapshot?.careerSnapshotId || null,
    collectionStartedAt: pending.collectionStartedAt,
    collectionCompletedAt: pending.collectionCompletedAt,
    completedSourceIds,
    sourceQueryProgress,
    locationKey: local?.locationKey || '',
    readContextKey: local?.readContextKey || '',
    readKeysBySource,
    // A Skip saves the platform's unread listings as owed, as on a solo card.
    skippedSourceIds: (Array.isArray(pending.skippedSourceIds) ? pending.skippedSourceIds : [])
      .filter(sourceId => own.has(sourceId)),
    walkCompleteSourceIds: (Array.isArray(pending.walkCompleteSourceIds) ? pending.walkCompleteSourceIds : [])
      .filter(sourceId => own.has(sourceId)),
    participatingSourceIds: [...own],
  };
}

const later = (a, b) => {
  const left = normalizeCompletionTimestamp(a);
  const right = normalizeCompletionTimestamp(b);
  if (left == null) return right;
  if (right == null) return left;
  return Math.max(left, right);
};

/**
 * The node-data patch for one member. `fullCollection` is true only when no
 * platform was left unfinished; only then do the member's date anchors move.
 * Returns null when the member has nothing to commit.
 */
export function buildMemberCoveragePatch({ memberData, memberId, snapshot, local, pending, completion, fullCollection }) {
  const memberPending = memberPendingCoverage(pending, snapshot, local);
  if (!memberPending || !memberData) return null;
  const patch = buildSourceCoverageCommitPatch(memberData, { ...memberPending, knownSourceIds: ALL_JOB_SOURCE_IDS }, memberId);
  if (fullCollection && completion) {
    const completedAt = later(memberData.lastCompletedRunAt, completion.collectionCompletedAt);
    if (completedAt != null) patch.lastCompletedRunAt = completedAt;
    const startedAt = later(
      memberData.lastSearchCoverageStartedAt,
      normalizeCompletionTimestamp(completion.collectionStartedAt) ?? snapshot?.searchWindow?.startTimestamp,
    );
    if (startedAt != null) patch.lastSearchCoverageStartedAt = startedAt;
    // The member's own window, kept only if it does not move the date back.
    if (snapshot?.searchWindow && (memberData.searchWindow?.startTimestamp ?? -Infinity) <= snapshot.searchWindow.startTimestamp) {
      patch.searchWindow = snapshot.searchWindow;
    }
  }
  return patch;
}

/**
 * Commit every frozen member. `applyPatch(memberId, fn)` is updateGlobal-shaped:
 * fn receives the live member node, so the commit reads the member's CURRENT
 * data (it may have run solo or been edited since the snapshot) and is skipped
 * for a member whose career snapshot was replaced meanwhile.
 */
export function commitMemberCoverage({ snapshots, locals, pending, completion, fullCollection, applyPatch }) {
  const committed = [];
  for (const snapshot of snapshots || []) {
    const local = (locals || []).find(entry => entry.memberId === snapshot.memberId) || null;
    applyPatch(snapshot.memberId, (node) => {
      const data = node?.data;
      if (!data || data.careerSnapshotId !== snapshot.careerSnapshotId) return null;
      const patch = buildMemberCoveragePatch({
        memberData: data, memberId: snapshot.memberId, snapshot, local, pending, completion, fullCollection,
      });
      if (!patch || Object.keys(patch).length === 0) return null;
      committed.push(snapshot.memberId);
      return patch;
    });
  }
  return committed;
}

/**
 * What a finished provider collection stages on the Coordinator before its
 * terminal commit (the run-level twin of a Job Search card's
 * recordCollectionCompletion). A full collection stages both the date anchors
 * and the per-platform bookmarks; a partial one (a blocked platform, or "finish
 * with saved listings") stages the bookmarks only, so the next full scan never
 * skips the interval that was left unread.
 */
export function buildStagedCollectionPatch(searchResult, { runId, careerSnapshotId, participatingSourceIds }) {
  const collectionCompletedAt = normalizeCompletionTimestamp(searchResult?.collectionCompletedAt) ?? Date.now();
  const collectionStartedAt = normalizeCompletionTimestamp(searchResult?.collectionStartedAt)
    ?? normalizeCompletionTimestamp(searchResult?.searchWindow?.startTimestamp)
    ?? collectionCompletedAt;
  const partial = searchResult?.collectionDisposition === 'user-finished-partial' || searchResult?.hasUnfinishedSources === true;
  const pendingSourceCoverage = Array.isArray(searchResult?.completedSourceIds)
    ? {
      runId,
      careerSnapshotId,
      collectionStartedAt,
      collectionCompletedAt,
      completedSourceIds: searchResult.completedSourceIds,
      sourceQueryProgress: searchResult.sourceQueryProgress || null,
      // Each member's own location and read context are applied at commit.
      locationKey: '',
      readContextKey: '',
      readKeysBySource: searchResult.sourceReadKeysReported || null,
      walkCompleteSourceIds: searchResult.sourceWalkCompleteIds || null,
      participatingSourceIds: participatingSourceIds || null,
    }
    : null;
  if (partial) {
    return {
      jobRunId: runId,
      partialCollectionRunId: runId,
      pendingCollectionCompletion: null,
      pendingSourceCoverage,
    };
  }
  return {
    jobRunId: runId,
    partialCollectionRunId: null,
    pendingCollectionCompletion: {
      runId,
      careerSnapshotId,
      collectionStartedAt,
      collectionCompletedAt,
      searchWindow: searchResult?.searchWindow && typeof searchResult.searchWindow === 'object' ? searchResult.searchWindow : null,
    },
    ...(pendingSourceCoverage ? { pendingSourceCoverage } : {}),
  };
}

/** Rows gathered per platform, the count each source card shows between runs. */
export function countJobsBySource(jobs) {
  const counts = {};
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (job?.source) counts[job.source] = (counts[job.source] || 0) + 1;
  }
  return counts;
}
