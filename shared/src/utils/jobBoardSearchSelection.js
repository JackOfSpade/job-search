import { isJobSearchRunOwnerType } from './jobRunOwner.js';
import { isJobBoardModuleNode, isJobSearchModuleNode } from './jobModuleLinks.js';
import { combineSignature, moduleCombineFingerprint, parseCombineSignature } from '../nodes/jobboard/mergeJobs.js';

// `Date.now()` is not an ordering primitive: two Board clicks can share its
// millisecond. Keep a process-local high-water mark while also writing the
// allocated value into the durable plan, so reload arbitration preserves the
// same click/admission order rather than falling back to canvas layout order.
let nextBoardAdmissionOrder = 1;

function normalizeJobBoardAdmissionOrder(value) {
  // This sequence is durable transaction authority, not a display number.
  // Reject coercible JSON shapes such as `true` and `[1]`: Number() would turn
  // them into a plausible order and let malformed persistence reorder recovery
  // or advance the high-water mark. Numeric strings remain compatible with
  // older serialized canvases, but blank strings are not an order.
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const order = Number(value);
  return Number.isSafeInteger(order) && order > 0 ? order : null;
}

// Persisted orchestration data is user-controlled canvas JSON. In particular,
// `Number(null)` and `Number('')` are zero, not real timestamps. Keep invalid
// values out of recovery ordering instead of letting a malformed plan become
// the oldest possible transaction.
export function normalizeJobBoardRecoveryTimestamp(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}

export function allocateJobBoardAdmissionOrder(nodes) {
  const allNodes = Array.isArray(nodes)
    ? nodes
    : (nodes && typeof nodes.values === 'function' ? [...nodes.values()] : []);
  let highestPersistedOrder = 0;
  for (const node of allNodes) {
    if (node?.type !== 'jobboard') continue;
    // A cancellation receipt can be the only surviving part of a just-ended
    // plan (for example while exact child cleanup is still in flight). It
    // retains the same ownership sequence and must advance the high-water
    // mark too; otherwise a reload could give a new Board a smaller number
    // and let it jump ahead of that still-reserved Search.
    for (const value of [
      node.data?.boardScanResume?.admissionOrder,
      node.data?.boardCancellation?.admissionOrder,
    ]) {
      const order = normalizeJobBoardAdmissionOrder(value);
      if (order != null) highestPersistedOrder = Math.max(highestPersistedOrder, order);
    }
  }
  const allocated = Math.max(nextBoardAdmissionOrder, highestPersistedOrder + 1);
  nextBoardAdmissionOrder = allocated + 1;
  return allocated;
}

function uniqueStringIds(ids) {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter(id => typeof id === 'string' && id))];
}

/**
 * Whether a Job Search is connected to at least one live Job Board.
 *
 * `nodes` accepts either React Flow's node array or its nodeLookup Map so the
 * same policy can back both imperative click guards and a reactive selector.
 * Edge direction is deliberately ignored because the canvas uses loose
 * connections for modules.
 */
export function isJobSearchConnectedToBoard(searchId, nodes, edges) {
  if (typeof searchId !== 'string' || !searchId) return false;
  const nodeForId = nodes && typeof nodes.get === 'function'
    ? nodeId => nodes.get(nodeId)
    : nodeId => (Array.isArray(nodes) ? nodes.find(node => node?.id === nodeId) : null);
  if (!isJobSearchModuleNode(nodeForId(searchId))) return false;

  return (Array.isArray(edges) ? edges : []).some((edge) => {
    const connectedId = edge?.source === searchId
      ? edge.target
      : edge?.target === searchId
        ? edge.source
        : null;
    return connectedId !== searchId && isJobBoardModuleNode(nodeForId(connectedId));
  });
}








/** Return connected Job Search ids in stable canvas-node order. */
export function getConnectedJobSearchIds(boardId, nodes, edges) {
  if (typeof boardId !== 'string' || !boardId) return [];
  const connected = new Set();
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (edge?.source === boardId && edge.target !== boardId) connected.add(edge.target);
    else if (edge?.target === boardId && edge.source !== boardId) connected.add(edge.source);
  }
  return (Array.isArray(nodes) ? nodes : [])
    .filter(node => isJobSearchModuleNode(node) && connected.has(node.id))
    .map(node => node.id)
    .filter((nodeId, index, ids) => typeof nodeId === 'string' && nodeId && ids.indexOf(nodeId) === index);
}

/**
 * Resolve a board's persisted module allow-list against its live connections.
 * A missing allow-list keeps pre-selection canvases compatible by selecting all
 * connected modules; an explicit empty array deliberately selects none.
 */
export function getSelectedConnectedJobSearchIds(selection, connectedIds) {
  const connected = uniqueStringIds(connectedIds);
  if (!Array.isArray(selection)) return connected;
  const selected = new Set(uniqueStringIds(selection));
  return connected.filter(nodeId => selected.has(nodeId));
}

/**
 * Resolve a Board's optional execution preference against a live set of
 * searches.  The preference intentionally carries no membership meaning:
 * missing, stale, or newly-connected ids simply fall back to the stable canvas
 * order supplied by `ids`.
 */
export function orderJobSearchIds(executionOrder, ids) {
  const available = uniqueStringIds(ids);
  if (!Array.isArray(executionOrder)) return available;
  const availableSet = new Set(available);
  const preferred = uniqueStringIds(executionOrder)
    .filter(nodeId => availableSet.has(nodeId));
  const preferredSet = new Set(preferred);
  return [...preferred, ...available.filter(nodeId => !preferredSet.has(nodeId))];
}

/**
 * Move a connected Search in the visible execution order.  Disconnected ids
 * are retained after the visible order so reconnecting a Search does not lose
 * a user's saved preference, while new connections retain canvas-order
 * fallback until explicitly moved.
 */
export function moveJobSearchExecutionOrder(executionOrder, connectedIds, searchId, direction) {
  const connected = uniqueStringIds(connectedIds);
  if (typeof searchId !== 'string' || !connected.includes(searchId)) return executionOrder;
  const offset = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
  if (!offset) return executionOrder;
  const ordered = orderJobSearchIds(executionOrder, connected);
  const from = ordered.indexOf(searchId);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= ordered.length) return executionOrder;
  [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
  const connectedSet = new Set(connected);
  const hidden = Array.isArray(executionOrder)
    ? uniqueStringIds(executionOrder).filter(nodeId => !connectedSet.has(nodeId))
    : [];
  return [...ordered, ...hidden];
}

/**
 * Toggle one live connection and return an explicit allow-list.
 *
 * A disconnected id is hidden from the current selector/run, but remains part
 * of the user's persisted intent in case that exact module is reconnected.
 * Toggling another visible row must not silently erase those hidden choices.
 */
export function toggleSelectedJobSearchId(selection, searchId, connectedIds) {
  const connected = uniqueStringIds(connectedIds);
  if (!connected.includes(searchId)) {
    // Preserve the representation too: turning a missing legacy/default-all
    // selection into an explicit snapshot here would make later connections
    // unexpectedly start unchecked even though this stale action did nothing.
    return Array.isArray(selection) ? uniqueStringIds(selection) : selection;
  }

  const persisted = Array.isArray(selection) ? uniqueStringIds(selection) : connected;
  const connectedSet = new Set(connected);
  const selected = new Set(persisted);
  if (selected.has(searchId)) selected.delete(searchId);
  else selected.add(searchId);
  return [
    ...connected.filter(nodeId => selected.has(nodeId)),
    ...persisted.filter(nodeId => !connectedSet.has(nodeId) && selected.has(nodeId)),
  ];
}

/**
 * Restore node-id references after a batch clone has allocated every new id.
 * `cloneNode` cannot do this itself because it sees only one node at a time.
 *
 * Besides translating a Board's explicit Search allow-list, keep the cloned
 * result/source graph isolated from its originals:
 * - Board-owned job groups/cards point at the copied Board.
 * - Search-owned source cards point at the copied Search.
 * - Job-group childIds contain only copied children and use their copied ids.
 * - A job card's origin Search follows the copied Search when it is present;
 *   otherwise that provenance reference deliberately remains external.
 *
 * Missing Board selection remains missing (legacy/default-all), while an
 * explicit [] remains an explicit scan-none choice.
 */
export function remapCopiedJobModuleReferences(originalNodes, clonedNodes, oldIdToNewId, originalEdges = []) {
  if (!Array.isArray(originalNodes) || !Array.isArray(clonedNodes) || !(oldIdToNewId instanceof Map)) {
    return clonedNodes;
  }

  const originalsById = new Map(
    originalNodes
      .filter(node => typeof node?.id === 'string' && node.id)
      .map(node => [node.id, node]),
  );
  const oldIdByNewId = new Map(
    [...oldIdToNewId.entries()].map(([oldId, newId]) => [newId, oldId]),
  );
  const rawClonesById = new Map(
    clonedNodes
      .filter(node => typeof node?.id === 'string' && node.id)
      .map(node => [node.id, node]),
  );

  // A completed Search can carry explicit origin provenance on its stored rows
  // (legacy/imported rows and prior aggregate inputs do this). Translate those
  // backlinks before rebuilding a copied Board signature; otherwise the copied
  // Search fingerprints differently or a later Re-combine creates cards that
  // still read career data from the original module.
  const provenanceRemappedClones = clonedNodes.map((clone) => {
    const original = originalsById.get(oldIdByNewId.get(clone?.id));
    if (!isJobSearchRunOwnerType(clone?.type) || !original) return clone;
    let remappedData = clone.data;
    for (const field of ['scoredJobs', 'preferenceCandidatePool']) {
      if (!Array.isArray(clone.data?.[field])) continue;
      let changed = false;
      const jobs = clone.data[field].map((job) => {
        if (!job || typeof job !== 'object' || typeof job.originHubId !== 'string') return job;
        const copiedOriginId = oldIdToNewId.get(job.originHubId);
        if (
          !isJobSearchRunOwnerType(originalsById.get(job.originHubId)?.type)
          || !isJobSearchRunOwnerType(rawClonesById.get(copiedOriginId)?.type)
        ) return job;
        changed = true;
        return { ...job, originHubId: copiedOriginId };
      });
      if (changed) remappedData = { ...remappedData, [field]: jobs };
    }
    // Which Board first showed this run: when that Board was copied with the
    // Search, the copy's own Board showed it. A Board left behind keeps the
    // original id, so the copied run is still not shown a second time.
    const shownBoardId = clone.data?.boardShownRun?.boardId;
    const copiedShownBoardId = typeof shownBoardId === 'string' ? oldIdToNewId.get(shownBoardId) : null;
    if (
      copiedShownBoardId
      && originalsById.get(shownBoardId)?.type === 'jobboard'
      && rawClonesById.get(copiedShownBoardId)?.type === 'jobboard'
    ) {
      remappedData = { ...remappedData, boardShownRun: { ...clone.data.boardShownRun, boardId: copiedShownBoardId } };
      // A paused Board search keeps the same Board in `carriedResults`; the
      // two must keep naming one Board or the copy's jobs read as unseen.
      if (clone.data?.carriedResults && clone.data.carriedResults.boardId === shownBoardId) {
        remappedData = { ...remappedData, carriedResults: { ...clone.data.carriedResults, boardId: copiedShownBoardId } };
      }
    }
    return remappedData === clone.data ? clone : { ...clone, data: remappedData };
  });
  const clonesById = new Map(
    provenanceRemappedClones
      .filter(node => typeof node?.id === 'string' && node.id)
      .map(node => [node.id, node]),
  );

  const copiedOwnerId = (ownerId, ownerType) => {
    const copiedId = oldIdToNewId.get(ownerId);
    // A 'jobhub' owner is whoever owns the run: a Job Search or a Coordinator.
    const isOwnerType = type => (ownerType === 'jobhub' ? isJobSearchRunOwnerType(type) : type === ownerType);
    return isOwnerType(originalsById.get(ownerId)?.type)
      && isOwnerType(clonesById.get(copiedId)?.type)
      ? copiedId
      : null;
  };

  const resetBoardCloneIds = new Set();
  const remappedClones = provenanceRemappedClones.map((clone) => {
    const original = originalsById.get(oldIdByNewId.get(clone.id));
    if (!original) return clone;

    let remappedData = clone.data;
    const setDataField = (key, value) => {
      if (remappedData === clone.data) remappedData = { ...(clone.data || {}) };
      remappedData[key] = value;
    };

    const expectedOwnerType = clone.type === 'jobsourcecard'
      ? 'jobhub'
      : (clone.type === 'jobgroup' || clone.type === 'jobcard')
        ? 'jobboard'
        : null;
    if (expectedOwnerType) {
      const ownerId = copiedOwnerId(original.data?.hubId, expectedOwnerType);
      if (ownerId) setDataField('hubId', ownerId);
    }

    if (clone.type === 'jobgroup' && Array.isArray(original.data?.childIds)) {
      const remappedChildIds = uniqueStringIds(original.data.childIds.flatMap((childId) => {
        const child = originalsById.get(childId);
        const copiedChildId = oldIdToNewId.get(childId);
        const copiedChild = clonesById.get(copiedChildId);
        const validType = child?.type === 'jobgroup' || child?.type === 'jobcard';
        return validType && copiedChild?.type === child.type ? [copiedChildId] : [];
      }));
      setDataField('childIds', remappedChildIds);
    }

    if (clone.type === 'jobcard' && typeof original.data?.originHubId === 'string') {
      const originHubId = copiedOwnerId(original.data.originHubId, 'jobhub');
      if (originHubId) setDataField('originHubId', originHubId);
    }

    if (clone.type === 'jobboard') {
      const originalClearProvenance = original.data?.clearProvenance;
      if (originalClearProvenance && typeof originalClearProvenance === 'object'
        && !Array.isArray(originalClearProvenance)) {
        let clearProvenanceChanged = false;
        let clearProvenance = originalClearProvenance;
        if (Array.isArray(originalClearProvenance.priorSourceRuns)) {
          const priorSourceRuns = originalClearProvenance.priorSourceRuns.map((sourceRun) => {
            if (!sourceRun || typeof sourceRun !== 'object') return sourceRun;
            const sourceHubId = copiedOwnerId(sourceRun.sourceHubId, 'jobhub');
            if (!sourceHubId) return sourceRun;
            clearProvenanceChanged = true;
            return { ...sourceRun, sourceHubId };
          });
          if (clearProvenanceChanged) clearProvenance = { ...clearProvenance, priorSourceRuns };
        }
        if (typeof originalClearProvenance.priorCombineSignature === 'string') {
          const parsedPriorSignature = parseCombineSignature(originalClearProvenance.priorCombineSignature);
          let signatureChanged = false;
          const priorCombineSignature = parsedPriorSignature.valid
            ? combineSignature(parsedPriorSignature.entries.map(([originalSourceId, fingerprint]) => {
              const sourceId = copiedOwnerId(originalSourceId, 'jobhub');
              if (!sourceId) return { id: originalSourceId, fingerprint };
              signatureChanged = true;
              // This is a historical pre-clear fingerprint, not a statement
              // about the copied Search's current data. Translate only its id.
              return { id: sourceId, fingerprint };
            }))
            : originalClearProvenance.priorCombineSignature;
          if (signatureChanged) {
            clearProvenanceChanged = true;
            clearProvenance = { ...clearProvenance, priorCombineSignature };
          }
        }
        if (clearProvenanceChanged) setDataField('clearProvenance', clearProvenance);
      }

      if (Array.isArray(original.data?.combineSourceRuns)) {
        const combineSourceRuns = original.data.combineSourceRuns.map((sourceRun) => {
          if (!sourceRun || typeof sourceRun !== 'object') return sourceRun;
          // Completed Boards persist the bounded diagnostic shape
          // `{ sourceHubId, runId }`; phase=combine recovery receipts from older
          // canvases used `{ sourceId, runId, fingerprint }`. Translate whichever
          // explicit identity fields are present without converting one schema
          // into the other (Clear/report readers deliberately distinguish them).
          const sourceHubId = copiedOwnerId(sourceRun.sourceHubId, 'jobhub');
          const legacySourceId = copiedOwnerId(sourceRun.sourceId, 'jobhub');
          if (!sourceHubId && !legacySourceId) return sourceRun;
          const copiedSearchId = sourceHubId || legacySourceId;
          const copiedSearchData = clonesById.get(copiedSearchId)?.data || {};
          return {
            ...sourceRun,
            ...(sourceHubId ? { sourceHubId } : {}),
            ...(legacySourceId ? { sourceId: legacySourceId } : {}),
            ...(Object.hasOwn(sourceRun, 'fingerprint') ? {
              fingerprint: moduleCombineFingerprint(
                copiedSearchData.scoredJobs,
                copiedSearchData.locationSnapshot?.remoteResidences
                  || copiedSearchData.remoteResidences
                  || {},
              ),
            } : {}),
          };
        });
        setDataField('combineSourceRuns', combineSourceRuns);
      }

      const expectedResultCount = Number(original.data?.resultCount);
      const originalResultCardCount = originalNodes.filter((node) => (
        node?.type === 'jobcard' && node.data?.hubId === original.id
      )).length;
      const copiedResultCardCount = originalNodes.filter((node) => (
        node?.type === 'jobcard'
        && node.data?.hubId === original.id
        && copiedOwnerId(node.id, 'jobcard')
      )).length;
      const hasDeclaredResultCount = Number.isFinite(expectedResultCount) && expectedResultCount >= 0;
      const copiedCompleteCascade = hasDeclaredResultCount
        ? copiedResultCardCount === expectedResultCount
        : originalResultCardCount > 0 && copiedResultCardCount === originalResultCardCount;

      // `cloneNode` intentionally preserves a completed Board long enough for
      // this graph-aware pass to rebuild its copied signature/provenance. A
      // normal duplicate, however, often contains only the Board itself: its
      // job groups/cards were not selected. Leaving that clone as “Done · N
      // results” creates an empty, misleading Board with no display cascade.
      // Reset only when a positive original cascade was not copied in full;
      // a complete cluster/group copy (and a truthful zero-result Board) keeps
      // its completed presentation and receives the remapped signature below.
      const originalHadVisibleResults = expectedResultCount > 0 || originalResultCardCount > 0;
      // A legacy Board with neither a declared result count nor result cards
      // cannot prove it was a truthful zero-result completion. Treat it as an
      // empty setup on copy rather than cloning a terminal-looking Board whose
      // visible cascade was never present in this graph level.
      const unverifiedTerminalBoard = original.data?.hubState === 'done'
        && !hasDeclaredResultCount
        && originalResultCardCount === 0;
      if ((originalHadVisibleResults && !copiedCompleteCascade) || unverifiedTerminalBoard) {
        if (remappedData === clone.data) remappedData = { ...(clone.data || {}) };
        remappedData.hubState = 'empty';
        for (const key of [
          'resultCount', 'moduleCount', 'scoreRangeMin', 'scoreRangeMax',
          'scoreThreshold', 'sourceFilter', 'countryFilter', 'jobTaxonomy', 'finalSourceCounts', 'finalCountryCounts',
          'mergeStats', 'combineSignature', 'combineSourceRuns', 'stale',
          'staleReason', 'clearProvenance',
        ]) delete remappedData[key];
        resetBoardCloneIds.add(clone.id);
      }
      if (copiedCompleteCascade && typeof original.data?.combineSignature === 'string') {
        const parsedSignature = parseCombineSignature(original.data.combineSignature);
        if (parsedSignature.valid) {
          const signatureModules = parsedSignature.entries.map(([originalSourceId, originalFingerprint]) => {
            const sourceId = copiedOwnerId(originalSourceId, 'jobhub');
            if (!sourceId) return { id: originalSourceId, fingerprint: originalFingerprint };
            // A state:* row describes a Search deliberately excluded from the
            // old cascade. Preserve that state receipt (under the copied id) so
            // clone sanitization/result changes correctly make the Board stale.
            if (!originalFingerprint.startsWith('7:')) {
              return { id: sourceId, fingerprint: originalFingerprint };
            }
            const copiedSearchData = clonesById.get(sourceId)?.data || {};
            return {
              id: sourceId,
              fingerprint: moduleCombineFingerprint(
                copiedSearchData.scoredJobs,
                copiedSearchData.locationSnapshot?.remoteResidences
                  || copiedSearchData.remoteResidences
                  || {},
              ),
            };
          });
          setDataField('combineSignature', combineSignature(signatureModules));
        }
      }

      const selection = original.data?.selectedSearchModuleIds;
      const copiedConnectedSearchIds = getConnectedJobSearchIds(
        original.id,
        originalNodes,
        originalEdges,
      ).filter(searchId => oldIdToNewId.has(searchId));
      if (Array.isArray(selection)) {
        // An explicit scan-none choice contains no connection ids and is safe
        // to retain when the Board is copied alone. A nonempty allow-list is
        // connection-specific: with no copied connected Search, keep
        // cloneNode's missing/default-all state for future connections.
        const remappedSelection = uniqueStringIds(
          selection.map(searchId => copiedOwnerId(searchId, 'jobhub')),
        );
        if (
          selection.length === 0
          || remappedSelection.length > 0
          || copiedConnectedSearchIds.length > 0
        ) {
          // Preserve copied selections even when their edge is temporarily
          // absent. A user may reconnect that copied Search later and expects
          // its durable allow-list intent to survive. Conversely, when only an
          // explicitly unselected connected Search is copied, persist [] so it
          // cannot silently become selected through the default-all fallback.
          setDataField('selectedSearchModuleIds', remappedSelection);
        }
      }

      const executionOrder = original.data?.searchExecutionOrder;
      if (Array.isArray(executionOrder)) {
        const remappedExecutionOrder = uniqueStringIds(
          executionOrder.map(searchId => copiedOwnerId(searchId, 'jobhub')),
        );
        // Unlike selection, an empty execution order has no semantic meaning.
        // Preserve an explicit priority only when this duplicate includes a
        // compatible Search, while retaining hidden copied ids for a later
        // reconnect just as the selection remap does.
        if (remappedExecutionOrder.length > 0 || copiedConnectedSearchIds.length > 0) {
          setDataField('searchExecutionOrder', remappedExecutionOrder);
        }
      }
    }

    return remappedData === clone.data ? clone : { ...clone, data: remappedData };
  });

  // A partial Board cascade is not meaningful on its own: cards/groups point
  // at the reset Board and can otherwise remain visible as orphaned results.
  // Remove only the display descendants owned by a Board normalized above;
  // independent copied Job Cards (whose original Board was not copied) retain
  // their existing standalone-copy behavior.
  if (resetBoardCloneIds.size === 0) return remappedClones;
  return remappedClones.filter((clone) => !(
    (clone?.type === 'jobgroup' || clone?.type === 'jobcard')
    && resetBoardCloneIds.has(clone.data?.hubId)
  ));
}




/**
 * Decide whether a finished Board is current and complete, so its primary
 * combine action can give way to a non-interactive "up to date" status.
 *
 * Deliberately conservative: malformed or missing input yields `false`, so the
 * action stays visible whenever we are unsure. The Board must be `done`, not
 * `stale`, have connected sources that are all complete, and its persisted
 * combine signature must equal the live signature of those sources.
 */
export function isJobBoardUpToDate(state) {
  const {
    hubState, stale, connectedCount, completedCount, combineSignature, liveSignature, pendingSourceWork,
  } = state && typeof state === 'object' ? state : {};
  return hubState === 'done'
    && stale !== true
    && pendingSourceWork !== true
    && Number.isSafeInteger(connectedCount) && connectedCount > 0
    && completedCount === connectedCount
    && typeof combineSignature === 'string' && combineSignature !== ''
    && typeof liveSignature === 'string' && liveSignature !== ''
    && combineSignature === liveSignature;
}

/**
 * Whether this exact durable Board plan may be finished early with the listing
 * rows its sources already saved.
 *
 * Deliberately conservative and total: anything malformed, already cancelling,
 * mid-cleanup, or reported as a recoverable failure yields `false`, so the
 * action either stays hidden or falls back to the ordinary Continue path.
 */
export function canFinishPausedBoardSearch(plan, { scanning = false, combining = false, locked = false } = {}) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return false;
  if (plan.version !== 1) return false;
  if (typeof plan.boardRunId !== 'string' || plan.boardRunId === '') return false;
  if ((plan.phase || 'searches') !== 'searches') return false;
  if (plan.pausedByUser !== true && plan.autoResumeEligible !== false) return false;
  const hasActiveSource = (typeof plan.activeSourceId === 'string' && plan.activeSourceId !== '')
    || (Array.isArray(plan.activeSourceIds) && plan.activeSourceIds.length > 0);
  if (!hasActiveSource) return false;
  if (plan.cancellationCleanup) return false;
  const cleanupsBySource = plan.cancellationCleanupsBySource;
  if (cleanupsBySource !== undefined && cleanupsBySource !== null
    && (typeof cleanupsBySource !== 'object' || Array.isArray(cleanupsBySource)
      || Object.keys(cleanupsBySource).length > 0)) {
    return false;
  }
  if (plan.recoverableFailure) return false;
  if (scanning || combining || locked) return false;
  return true;
}
