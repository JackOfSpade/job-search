/**
 * The per-member coverage commit at the end of a Coordinator run. Each frozen
 * member gets the commit a solo run would make, built from the Coordinator's
 * staged run-level coverage and filtered to what that member asked for. Every
 * value only moves forward: it becomes the later of the member's own and the run's.
 */
import { ALL_JOB_SOURCE_IDS } from '../../../../../shared/src/utils/constants.js';
import { normalizeCompletionTimestamp } from '../../../../../shared/src/utils/completionTimestamp.js';
import { buildSourceCoverageCommitPatch, sourceReadContextKey, sourcesWithoutDateProgress } from '../../../../../shared/src/utils/jobSearchSourceCoverage.js';
import { jobSearchDateDiagnosticPatch } from '../../../../../shared/src/utils/jobSearchDateDiagnostics.js';
import { buildPassMemberData, passPatchToCardPatch, splitPassMemberId } from '../../../../../shared/src/utils/jobSearchPasses.js';

const COLLECTION_DISPOSITIONS = new Set(['full', 'user-finished-partial', 'unfinished-sources']);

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
    // How the run's collection ended, for the member's date history only.
    collectionDisposition: COLLECTION_DISPOSITIONS.has(pending.collectionDisposition) ? pending.collectionDisposition : null,
    completedSourceIds,
    sourceQueryProgress,
    // What the run actually searched: the frozen snapshot wins over `local`, which a resume may read
    // from a missing or stale node copy.
    locationKey: typeof snapshot?.rawLocation === 'string' ? snapshot.rawLocation : (local?.locationKey || ''),
    readContextKey: snapshot && snapshot.jobPreferences != null
      ? sourceReadContextKey(snapshot.jobPreferences)
      : (local?.readContextKey || ''),
    // The queries this member searched, recorded on each platform it completes.
    queryTexts: (snapshot?.queries || []).filter(text => typeof text === 'string'),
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
  // A platform the member asked for that neither finished nor was skipped keeps its own bookmark
  // behind, so the hub anchors must not claim a full collection.
  const accounted = new Set([...memberPending.completedSourceIds, ...memberPending.skippedSourceIds]);
  const unaccounted = memberPending.participatingSourceIds.some(sourceId => !accounted.has(sourceId));
  const advanceHub = Boolean(fullCollection && completion) && !unaccounted;
  if (advanceHub) {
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
  // Observation only (never read by admission or window selection): what this commit did to the
  // member's dates, kept in the same saved history a bug report prints for a Job Search.
  // The collection facts come from the run's staged record; a disposition it did not save is
  // 'full' only when a full collection's completion was staged, otherwise it stays 'unknown'.
  // A staged 'full' that this commit did not treat as full is not asserted.
  const heldBack = Boolean(fullCollection && completion) && unaccounted;
  const stagedDisposition = memberPending.collectionDisposition
    || (COLLECTION_DISPOSITIONS.has(completion?.collectionDisposition) ? completion.collectionDisposition : null);
  const collectionDisposition = heldBack
    ? 'unfinished-sources'
    : stagedDisposition === 'full' && !fullCollection
      ? 'unknown'
      : stagedDisposition || (fullCollection && completion ? 'full' : 'unknown');
  const collectionStartedAt = normalizeCompletionTimestamp(completion?.collectionStartedAt)
    ?? normalizeCompletionTimestamp(memberPending.collectionStartedAt);
  const collectionCompletedAt = normalizeCompletionTimestamp(completion?.collectionCompletedAt)
    ?? normalizeCompletionTimestamp(memberPending.collectionCompletedAt);
  const collectionKnown = collectionDisposition !== 'unknown' || collectionStartedAt != null || collectionCompletedAt != null;
  Object.assign(patch, jobSearchDateDiagnosticPatch(memberData, {
    event: 'finalization',
    runId: memberPending.runId || null,
    reason: heldBack ? 'partial-collection' : fullCollection && completion ? 'completion-committed' : fullCollection ? 'missing-pending-completion' : 'partial-collection',
    nextData: { ...memberData, ...patch },
    ...(collectionKnown ? {
      searchResult: {
        collectionDisposition,
        hasUnfinishedSources: collectionDisposition === 'unfinished-sources',
        collectionStartedAt,
        collectionCompletedAt,
      },
    } : {}),
  }));
  return patch;
}

/**
 * The (member, platform) pairs whose scan date will not move once this run commits. A platform
 * that does not finish re-reads the same days on every scan, so the person is told (a popup they
 * must dismiss), never left to find out silently. Read BEFORE the commit, from the members'
 * current data. `getMemberData(memberId)` returns the live member node data.
 */
export function stalledMemberSources({ snapshots, locals, pending, getMemberData }) {
  const stalled = [];
  for (const snapshot of snapshots || []) {
    const { cardId, passKey } = splitPassMemberId(snapshot.memberId);
    const cardData = getMemberData(cardId);
    const data = cardData ? buildPassMemberData(cardData, passKey) : null;
    const local = (locals || []).find(entry => entry.memberId === snapshot.memberId) || null;
    const memberPending = memberPendingCoverage(pending, snapshot, local);
    if (!data || !memberPending || data.careerSnapshotId !== snapshot.careerSnapshotId) continue;
    for (const entry of sourcesWithoutDateProgress(data, memberPending, snapshot.memberId, ALL_JOB_SOURCE_IDS)) {
      stalled.push({ memberId: snapshot.memberId, ...entry });
    }
  }
  return stalled;
}

/**
 * Whether a stalled scan date is a defect worth a bug report. When the person pressed Finish
 * ('user-finished-partial') the platforms they chose not to wait for keep their dates because
 * those days were never read: expected, so it is logged as information only. Any other finish
 * ('collected', 'all-blocks-resolved') leaving a platform unfinished is unexpected.
 */
export function isScanDateStallUnexpected(reason) {
  return reason !== 'user-finished-partial';
}

/**
 * Splits stalled (member, platform) entries into the ones that are expected and the ones worth
 * a bug report. After a Finish ('user-finished-partial') every one is expected. Otherwise an
 * entry is expected only when the person (or Auto-Solve) skipped that platform in this run
 * (`skippedSourceIds`) before it was fully walked: the results it never saw cannot be owed, so
 * it keeps its date by design. A skipped platform whose walk was complete, and any platform
 * that was not skipped, are unexpected.
 */
export function splitStalledSources(stalled, { reason, skippedSourceIds } = {}) {
  const skipped = skippedSourceIds instanceof Set ? skippedSourceIds : new Set(skippedSourceIds || []);
  const expected = [];
  const unexpected = [];
  for (const entry of Array.isArray(stalled) ? stalled : []) {
    const isExpected = !isScanDateStallUnexpected(reason)
      || (skipped.has(entry?.sourceId) && entry?.walkComplete !== true);
    (isExpected ? expected : unexpected).push(entry);
  }
  return { expected, unexpected };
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
    const { cardId, passKey } = splitPassMemberId(snapshot.memberId);
    applyPatch(cardId, (node) => {
      const cardData = node?.data;
      if (!cardData || cardData.careerSnapshotId !== snapshot.careerSnapshotId) return null;
      const data = buildPassMemberData(cardData, passKey);
      if (!data) return null;
      const patch = buildMemberCoveragePatch({
        memberData: data, memberId: snapshot.memberId, snapshot, local, pending, completion, fullCollection,
      });
      if (!patch || Object.keys(patch).length === 0) return null;
      committed.push(snapshot.memberId);
      return passPatchToCardPatch(cardData, passKey, patch);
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
  // Kept for each member's date history: how this collection ended.
  const collectionDisposition = searchResult?.collectionDisposition === 'user-finished-partial'
    ? 'user-finished-partial'
    : partial ? 'unfinished-sources' : 'full';
  const pendingSourceCoverage = Array.isArray(searchResult?.completedSourceIds)
    ? {
      runId,
      careerSnapshotId,
      collectionStartedAt,
      collectionCompletedAt,
      collectionDisposition,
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
      collectionDisposition,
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
