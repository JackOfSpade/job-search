import {
  isAutomaticMarketplaceResolveIntent,
  isRestorableMarketplaceRecovery,
  isRestorableMarketplaceStatusRecovery,
  marketplaceTerminalReceiptApplied,
} from './marketplaceRunRecovery.js';
import { flattenJobSearchQueries } from './jobSearchQueries.js';
import { normalizeJobCollectionLimits } from './jobCollectionLimits.js';
import { getRunnableJobSourceIds, normalizeEnabledJobSourceIds } from './jobPlatformSelection.js';
import { ACTIVE_JOB_SOURCES } from './constants.js';
import { moduleFingerprint } from '../nodes/jobboard/mergeJobs.js';
import { findJobContinuationAppliedReceipt } from './jobContinuationReceipt.js';
import { isJobSearchRunOwnerType } from './jobRunOwner.js';

/**
 * Build a read-only nested workspace index. Nodes below a group are not
 * mounted at the root React Flow level, so startup recovery must discover them
 * from their persisted canvas data rather than from the visible store.
 */
export function collectNestedStartupRecoveryGraph(rootNodes) {
  const nodes = [];
  const edges = [];
  const seenNodeIds = new Set();
  const seenEdgeIds = new Set();

  const addLevel = (levelNodes, levelEdges, nested) => {
    if (!Array.isArray(levelNodes)) return;
    const levelIds = new Set();
    for (const node of levelNodes) {
      if (!node?.id || seenNodeIds.has(node.id)) continue;
      // Root nodes are already mounted by the visible canvas. A group itself
      // has no durable scrape action; only its child canvas belongs here.
      if (nested) {
        nodes.push(node);
        seenNodeIds.add(node.id);
        levelIds.add(node.id);
      }
    }
    if (nested && Array.isArray(levelEdges)) {
      for (const edge of levelEdges) {
        if (!edge?.id || seenEdgeIds.has(edge.id)) continue;
        if (!levelIds.has(edge.source) || !levelIds.has(edge.target)) continue;
        edges.push(edge);
        seenEdgeIds.add(edge.id);
      }
    }
    for (const node of levelNodes) {
      const canvasData = node?.data?.canvasData;
      if (Array.isArray(canvasData?.nodes)) {
        addLevel(canvasData.nodes, canvasData.edges, true);
      }
    }
  };

  addLevel(rootNodes, [], false);
  return { nodes, edges };
}

function isPotentialJobSearchRecovery(node) {
  const data = node?.data || {};
  if (data.manualAiResume?.autoResumeEligible === false) return false;
  // The durable Job Search run is held in an IPC sidecar, so the renderer
  // cannot know in advance whether a recovered node has one. Mount an
  // unlocked Search only when it still has recovery-capable state; its own
  // peek/claim gate is the authority and is side-effect free when no sidecar
  // exists.
  return !!(
    data.manualAiResume?.runId
    || data.jobRunId
    || data.resumeProfile
    || data.careerData
    || data.filePath
    || (Array.isArray(data.filePaths) && data.filePaths.length)
    || (Array.isArray(data.careerFilePaths) && data.careerFilePaths.length)
  );
}

/** Exact, durable recovery candidates only. Explicit stop/reset/clear either
 * remove their marker or mark it ineligible; this filter never reconstructs a
 * run from transient processing state. */
export function isNestedStartupRecoveryCandidate(node) {
  if (!node || node.data?.locked) return false;
  switch (node.type) {
    case 'jobhub':
    case 'jobcoordinator':
      return isPotentialJobSearchRecovery(node);
    case 'sellhub':
      return isRestorableMarketplaceRecovery(node.data?.marketplaceRunResume);
    case 'marketplacestatus':
      return isRestorableMarketplaceStatusRecovery(node.data?.marketplaceStatusRunResume);
    default:
      return false;
  }
}

/**
 * ReactFlow recreates its root node array for drag/layout frames. Recovery
 * discovery cares about durable workflow identity and inputs, never geometry;
 * this signature keeps position/style churn from re-reading every sidecar and
 * Settings while still invalidating for every field used by discovery.
 */
export function workspaceStartupRecoverySignature(rootNodes) {
  // The nested graph comes only from the child canvases of the root nodes, and
  // a drag or layout frame recreates the root nodes while keeping those child
  // canvas objects. Reuse the last signature while the same child canvases are
  // present, so a drag does not re-walk and re-fingerprint every nested job row.
  const canvases = (Array.isArray(rootNodes) ? rootNodes : [])
    .map((node) => node?.data?.canvasData)
    .filter((canvasData) => Array.isArray(canvasData?.nodes));
  const last = lastSignatureCache;
  if (last && last.canvases.length === canvases.length && last.canvases.every((canvas, i) => canvas === canvases[i])) {
    return last.signature;
  }
  const signature = buildWorkspaceStartupRecoverySignature(rootNodes);
  lastSignatureCache = { canvases, signature };
  return signature;
}

let lastSignatureCache = null;

function buildWorkspaceStartupRecoverySignature(rootNodes) {
  const { nodes, edges } = collectNestedStartupRecoveryGraph(rootNodes);
  const nodeSnapshot = nodes.map((node) => {
    const data = node?.data || {};
    if (isJobSearchRunOwnerType(node.type)) return {
      id: node.id, type: node.type,
      locked: !!data.locked,
      jobRunId: data.jobRunId || null,
      hubState: data.hubState || null,
      manualAiResume: data.manualAiResume || null,
      terminalFinalizationRecovery: data.terminalFinalizationRecovery || null,
      resumeFingerprint: data.resumeFingerprint || null,
      hasResumeProfile: !!data.resumeProfile,
      hasCareerData: !!data.careerData,
      filePath: data.filePath || null,
      filePaths: data.filePaths || null,
      careerFilePaths: data.careerFilePaths || null,
      canonicalLocation: data.canonicalLocation || null,
      preferredLocation: data.preferredLocation || null,
      searchWindow: data.searchWindow || null,
      collectionLimits: data.collectionLimits || null,
      enabledSourceIds: data.enabledSourceIds || null,
      queries: data.queries || null,
      resultDisposition: data.resultDisposition || null,
      scoredJobsFingerprint: moduleFingerprint(data.scoredJobs),
      pendingJobsFingerprint: moduleFingerprint(data.pendingJobs),
      continuationReceipts: data.jobContinuationAppliedReceipts || null,
    };
    if (node.type === 'jobsourcecard') return {
      id: node.id, type: node.type,
      hubId: data.hubId || null,
      sourceId: data.sourceId || null,
      persistedProgress: data.persistedProgress || null,
    };
    if (node.type === 'sellhub') return {
      id: node.id, type: node.type,
      locked: !!data.locked,
      marketplaceRunResume: data.marketplaceRunResume || null,
      hubState: data.hubState || null,
      product: data.product || null,
      extraItems: data.extraItems || null,
      itemPricings: data.itemPricings || null,
      pricingNotes: data.pricingNotes || null,
    };
    if (node.type === 'marketplacestatus') return {
      id: node.id, type: node.type,
      locked: !!data.locked,
      marketplaceStatusRunResume: data.marketplaceStatusRunResume || null,
      platformStatus: data.platformStatus || null,
    };
    return { id: node.id, type: node.type };
  });
  const edgeSnapshot = edges.map(edge => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
  }));
  return JSON.stringify({ nodes: nodeSnapshot, edges: edgeSnapshot });
}

function hasManualStop(data) {
  return data?.manualAiResume?.autoResumeEligible === false
    || data?.marketplaceRunResume?.autoResumeEligible === false
    || data?.marketplaceStatusRunResume?.autoResumeEligible === false;
}

// Startup can recover every supported provider, including browser-backed
// Google, Indeed, ZipRecruiter, and Glassdoor. The durable manifest is the
// safety authority: a manual/human-required source makes the whole offer
// ineligible before this request can be created. Keep this allow-list anyway
// so corrupted/unrecognised source ids never reach an unattended dispatch.
const BACKGROUND_AUTO_RESUME_SOURCE_IDS = new Set(ACTIVE_JOB_SOURCES);

export function backgroundJobResumeRequest(node, offer, canvasFilePath) {
  const data = node?.data || {};
  const queries = Array.isArray(offer?.queries) ? offer.queries.filter(query => typeof query === 'string' && query.trim()) : [];
  const sourceIds = Array.isArray(offer?.unfinishedSourceIds) ? offer.unfinishedSourceIds : [];
  const location = String(data.canonicalLocation || data.preferredLocation || '').trim();
  if (
    offer?.autoResumeEligible === false
    || offer?.incomplete !== true
    || !offer?.locationRecorded
    || location !== String(offer.canonicalLocation || '').trim()
    || !data.resumeProfile
    || !data.resumeFingerprint
    || data.resumeFingerprint !== offer.profileFingerprint
    || queries.length === 0
  ) return null;
  if (sourceIds.some(sourceId => !BACKGROUND_AUTO_RESUME_SOURCE_IDS.has(sourceId))) return null;
  // Hidden startup recovery advances provider I/O only. Semantic role screens,
  // preference evaluation, and scoring all belong to an explicitly continued
  // mounted card. With no unfinished provider there is therefore nothing this
  // coordinator may advance.
  if (sourceIds.length === 0) return null;
  return {
    queries,
    nodeId: node.id,
    searchWindow: offer.searchWindow || null,
    collectionLimits: data.collectionLimits || null,
    enabledSourceIds: Array.isArray(data.enabledSourceIds) ? data.enabledSourceIds : undefined,
    canvasFilePath,
    preferredLocation: location,
    rawLocation: String(data.preferredLocation || ''),
    profileLocations: Array.isArray(data.resumeProfile?.locations) ? data.resumeProfile.locations : [],
    jobPreferences: offer.jobPreferences || '',
    preferencePlan: offer.jobPreferencePlan || null,
    countryScope: data.canonicalCountry || '',
    resume: true,
    resumeRunId: offer.runId,
    profileFingerprint: data.resumeFingerprint,
    runOrigin: 'crash-resume',
    profileInputMode: 'stored-profile',
    providerPhaseOnly: true,
  };
}

const sha256HexOrNull = (value) => (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null);

function exactContinuationReceiptState(node, intent) {
  if (!intent?.terminalResultAvailable) return null;
  const data = node?.data || {};
  const receipt = findJobContinuationAppliedReceipt(data, intent);
  if (!receipt) return { state: 'awaiting-mounted-replay', receipt: null };
  // The sidecar, rather than mutable canvas node data, is the authority for a
  // terminal acknowledgement. The hidden worker may claim a one-hop successor
  // later, but it must begin from these exact persisted values.
  const operationAuthority = intent.operationAuthority || null;
  const careerSnapshotId = sha256HexOrNull(intent.careerSnapshotId);
  const parentArtifactFingerprint = sha256HexOrNull(intent.parentArtifactFingerprint);
  // A terminal acknowledgement mutates durable continuation state. It must
  // retain the same pin/evidence boundary as its provider action, not infer a
  // new authority merely because startup discovered an applied UI receipt.
  if (!operationAuthority || !careerSnapshotId || !parentArtifactFingerprint) {
    return { state: 'awaiting-mounted-replay', receipt: null };
  }
  return {
    state: receipt.appliedProcessEpoch === intent.processEpoch
      ? 'awaiting-canvas-save'
      : 'terminal-ack-ready',
    receipt,
    operationAuthority,
    careerSnapshotId,
    parentArtifactFingerprint,
  };
}

function lateSourceContinuationEntry(node, intent, canvasFilePath) {
  const data = node?.data || {};
  if (
    intent?.kind !== 'late-source-refresh'
    || intent.operation !== 'search-jobs-single-source'
    || intent.sourceId !== 'usajobs'
    || intent.recoveryMode !== 'automatic'
    || intent.parentRunId !== data.jobRunId
  ) return null;
  const receiptState = exactContinuationReceiptState(node, intent);
  if (receiptState) {
    return {
      kind: 'jobcontinuation', nodeId: node.id, runId: intent.parentRunId,
      intent, ...receiptState,
    };
  }
  if (!['done', 'sources-ready'].includes(data.hubState)) return null;
  // Pre-fingerprint intents can still be recovered by the mounted owner, but
  // are not exact enough for a hidden process to reconstruct provider input.
  if (!intent.operationInputFingerprint) return {
    kind: 'jobcontinuation', nodeId: node.id, runId: intent.parentRunId,
    intent, state: 'awaiting-mounted-recovery',
  };
  const query = flattenJobSearchQueries(data.queries)[0] || '';
  const profileFingerprint = typeof data.resumeFingerprint === 'string'
    ? data.resumeFingerprint.trim()
    : '';
  const enabledSourceIds = normalizeEnabledJobSourceIds(data.enabledSourceIds);
  const collectionLimits = normalizeJobCollectionLimits(data.collectionLimits);
  const runnableSources = getRunnableJobSourceIds(
    enabledSourceIds,
    ACTIVE_JOB_SOURCES,
    collectionLimits,
  );
  if (!query || !profileFingerprint || !runnableSources.includes('usajobs')) return null;
  const preferredLocation = String(data.canonicalLocation || data.preferredLocation || '').trim();
  const operationInput = {
    query,
    searchWindow: data.searchWindow || null,
    collectionLimits,
    enabledSourceIds,
    preferredLocation,
    jobPreferences: data.activeJobPreferences ?? data.jobPreferences ?? '',
    preferencePlan: data.jobPreferencePlan ?? data.jobPreferencesInterpretation ?? null,
  };
  const operationAuthority = intent.operationAuthority || null;
  const careerSnapshotId = sha256HexOrNull(intent.careerSnapshotId);
  if (!operationAuthority || !careerSnapshotId || !sha256HexOrNull(intent.parentArtifactFingerprint)) return {
    kind: 'jobcontinuation', nodeId: node.id, runId: intent.parentRunId,
    intent, state: 'awaiting-mounted-recovery',
  };
  const parentArtifactFingerprint = intent.parentArtifactFingerprint;
  const inheritedBase = operationAuthority?.semanticBase || {};
  return {
    kind: 'jobcontinuation',
    nodeId: node.id,
    runId: intent.parentRunId,
    intent,
    state: 'ready',
    operationAuthority,
    operationSemanticBase: {
      kind: 'usajobs-late-append', careerSnapshotId, runId: intent.parentRunId,
      fingerprint: inheritedBase.fingerprint ?? null, analysisRevisionId: inheritedBase.analysisRevisionId ?? null,
      continuationId: intent.intentId || null, sourceArtifactFingerprint: parentArtifactFingerprint,
    },
    identity: {
      canvasFilePath,
      nodeId: node.id,
      parentRunId: intent.parentRunId,
      profileFingerprint,
      kind: intent.kind,
      operation: intent.operation,
      sourceId: intent.sourceId,
      searchWindow: data.searchWindow || null,
      canonicalLocation: preferredLocation,
      generationFingerprint: `${data.resultDisposition || ''}:${moduleFingerprint(data.scoredJobs)}`,
      operationInput,
      operationAuthority,
      careerSnapshotId,
      parentArtifactFingerprint,
    },
    request: {
      query,
      sourceId: 'usajobs',
      searchWindow: data.searchWindow || null,
      collectionLimits,
      enabledSourceIds,
      canvasFilePath,
      nodeId: node.id,
      jobRunId: intent.parentRunId,
      preferredLocation,
      jobPreferences: operationInput.jobPreferences,
      preferencePlan: operationInput.preferencePlan,
      operationAuthority,
      careerSnapshotId,
      parentArtifactFingerprint,
    },
  };
}

function sourceRecoveryContinuationEntry(node, nodes, intent, canvasFilePath) {
  const data = node?.data || {};
  if (
    intent?.kind !== 'source-recovery'
    || intent.operation !== 'resume-job-source'
    || intent.sourceId !== 'indeed'
    || intent.recoveryMode !== 'automatic'
    || intent.parentRunId !== data.jobRunId
  ) return null;
  const receiptState = exactContinuationReceiptState(node, intent);
  if (receiptState) {
    return {
      kind: 'jobcontinuation', nodeId: node.id, runId: intent.parentRunId,
      intent, ...receiptState,
    };
  }
  if (data.hubState !== 'sources-ready') return null;
  if (!intent.operationInputFingerprint) return {
    kind: 'jobcontinuation', nodeId: node.id, runId: intent.parentRunId,
    intent, state: 'awaiting-mounted-recovery',
  };
  const cards = nodes.filter(candidate => (
    candidate?.type === 'jobsourcecard'
    && candidate.data?.hubId === node.id
    && candidate.data?.sourceId === 'indeed'
  ));
  const matchingCards = cards.filter((card) => {
    const progress = card.data?.persistedProgress;
    return progress?.jobRunId === intent.parentRunId
      && String(progress?.warning?.resumeState?.mode || '').toLowerCase() === 'retry-descriptions';
  });
  if (matchingCards.length !== 1) return null;
  const progress = matchingCards[0].data.persistedProgress;
  const resumeState = progress.warning.resumeState;
  const profileFingerprint = typeof data.resumeFingerprint === 'string'
    ? data.resumeFingerprint.trim()
    : '';
  if (!profileFingerprint) return null;
  const collectionLimits = normalizeJobCollectionLimits(data.collectionLimits);
  const preferredLocation = String(data.canonicalLocation || '').trim();
  const operationInput = {
    sourceId: 'indeed',
    resumeState,
    collectionLimits,
    enabledSourceIds: data.enabledSourceIds,
    preferredLocation,
  };
  const operationAuthority = intent.operationAuthority || null;
  const careerSnapshotId = sha256HexOrNull(intent.careerSnapshotId);
  if (!operationAuthority || !careerSnapshotId || !sha256HexOrNull(intent.parentArtifactFingerprint)) return {
    kind: 'jobcontinuation', nodeId: node.id, runId: intent.parentRunId,
    intent, state: 'awaiting-mounted-recovery',
  };
  const parentArtifactFingerprint = intent.parentArtifactFingerprint;
  const inheritedBase = operationAuthority?.semanticBase || {};
  return {
    kind: 'jobcontinuation',
    nodeId: node.id,
    runId: intent.parentRunId,
    intent,
    state: 'ready',
    operationAuthority,
    operationSemanticBase: {
      kind: 'resolved-source-continuation', careerSnapshotId, runId: intent.parentRunId,
      fingerprint: inheritedBase.fingerprint ?? null, analysisRevisionId: inheritedBase.analysisRevisionId ?? null,
      continuationId: intent.intentId || null, sourceArtifactFingerprint: parentArtifactFingerprint,
    },
    identity: {
      canvasFilePath,
      nodeId: node.id,
      parentRunId: intent.parentRunId,
      profileFingerprint,
      kind: intent.kind,
      operation: intent.operation,
      sourceId: intent.sourceId,
      searchWindow: data.searchWindow || null,
      canonicalLocation: data.canonicalLocation || data.preferredLocation || '',
      generationFingerprint: `${data.resultDisposition || ''}:${moduleFingerprint(data.scoredJobs)}:${moduleFingerprint(data.pendingJobs)}`,
      operationInput,
      operationAuthority,
      careerSnapshotId,
      parentArtifactFingerprint,
    },
    request: {
      sourceId: 'indeed',
      nodeId: node.id,
      canvasFilePath,
      searchWindow: data.searchWindow || null,
      collectionLimits,
      enabledSourceIds: data.enabledSourceIds,
      jobRunId: intent.parentRunId,
      preferredLocation,
      resumeState,
      operationAuthority,
      careerSnapshotId,
      parentArtifactFingerprint,
    },
  };
}

export function hiddenJobContinuationEntry({
  node,
  nodes,
  intent,
  canvasFilePath,
} = {}) {
  if (!node || node.type !== 'jobhub' || node.data?.locked || !intent) return null;
  return lateSourceContinuationEntry(node, intent, canvasFilePath)
    || sourceRecoveryContinuationEntry(node, nodes, intent, canvasFilePath);
}

// A replay receipt must survive the first write into canvas state so a crash
// before autosave cannot lose the terminal result. Once a later launch observes
// that exact result in the persisted node, it is safe to consume the receipt.
export function terminalMarketplaceReplayDisposition(entry) {
  if (!entry || !['sellhub', 'marketplacestatus'].includes(entry.kind) || entry.state !== 'terminal-replay-ready') return null;
  return entry.alreadyApplied ? 'acknowledge' : 'apply';
}

// Sidecar payloads are JSON data, but object key order may differ after the
// canvas serializer round-trips them. Compare the actual structured terminal
// value rather than a coarse truthy field or JSON string order.
function exactTerminalValueEqual(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => exactTerminalValueEqual(value, right[index]));
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key, index) => key === rightKeys[index]
      && exactTerminalValueEqual(left[key], right[key]));
}

function exactTerminalMarkerMatches(marker, recovery) {
  return marker?.runId === recovery?.runId
    && marker?.phase === recovery?.phase
    && marker?.inputKey === recovery?.inputKey
    && marker?.updatedAt === recovery?.updatedAt
    && exactTerminalValueEqual(marker?.result, recovery?.result);
}

function sellTerminalAlreadyApplied(data, recovery) {
  const terminal = recovery?.result;
  if (marketplaceTerminalReceiptApplied(recovery, data?.marketplaceRunResume)) return true;
  if (!exactTerminalMarkerMatches(data?.marketplaceRunResume, recovery) || !terminal) return false;
  if (recovery.phase === 'analysis-result') {
    return data.hubState === 'draft' && exactTerminalValueEqual(data.product, terminal.product);
  }
  if (recovery.phase === 'priced-result') {
    return data.hubState === 'priced'
      && Object.keys(terminal).every(key => exactTerminalValueEqual(data[key], terminal[key]));
  }
  return false;
}

function marketplaceStatusTerminalAlreadyApplied(data, recovery) {
  if (marketplaceTerminalReceiptApplied(recovery, data?.marketplaceStatusRunResume)) return true;
  if (recovery?.phase !== 'status-result'
    || !exactTerminalMarkerMatches(data?.marketplaceStatusRunResume, recovery)) return false;
  return Object.entries(recovery.completedResults || {}).every(([platformId, result]) => (
    exactTerminalValueEqual(data?.platformStatus?.[platformId], result)
  ));
}

/**
 * A small coordinator with no provider/browser action of its own. It claims
 * only after exact recovery inspection and leaves actual execution to an
 * explicit, type-specific executor. This prevents an unmounted child from
 * being accidentally revived by a generic renderer replay.
 */
export function createWorkspaceStartupRecoveryCoordinator({
  peekJobRun,
  listJobContinuations,
  peekMarketplaceRecovery,
} = {}) {
  const claimed = new Set();

  async function discover({ canvasFilePath, rootNodes }) {
    if (!canvasFilePath) return [];
    // Claims taken by this pass, so a caller that drops the result (its effect
    // was cancelled before acting) can hand them back for the next pass.
    const taken = [];
    const claim = (key) => { claimed.add(key); taken.push(key); };
    const { nodes } = collectNestedStartupRecoveryGraph(rootNodes);
    const planned = [];

    for (const node of nodes) {
      const data = node?.data || {};
      // Marketplace mirrors may not have reached the debounced canvas save
      // when their main-process sidecar is already durable. Therefore each
      // unlocked marketplace owner may be probed, but never executed, from its
      // exact sidecar. The public candidate helper remains conservative so a
      // cleared/reset node is not represented as a recovery candidate itself.
      const canProbeMarketplaceSidecar = node.type === 'sellhub' || node.type === 'marketplacestatus';
      if ((!isNestedStartupRecoveryCandidate(node) && !canProbeMarketplaceSidecar) || data.locked || hasManualStop(data)) continue;

      // A Coordinator run is frozen from its members at start, so a hidden canvas
      // must never rebuild one from node data: its mounted node resumes it from
      // the manifest. Only a found, incomplete run is planned, and never as ready.
      if (node.type === 'jobcoordinator') {
        if (typeof peekJobRun !== 'function') continue;
        try {
          const offer = await peekJobRun({ canvasFilePath, nodeId: node.id });
          if (
            offer?.found === true
            && offer.incomplete === true
            && offer.nodeId === node.id
            && typeof offer.runId === 'string'
            && offer.runId
            && offer.autoResumeEligible !== false
          ) planned.push({ kind: 'jobhub', nodeId: node.id, runId: offer.runId, offer, state: 'awaiting-mounted-recovery' });
        } catch {
          planned.push({ kind: 'jobhub', nodeId: node.id, state: 'sidecar-unavailable' });
        }
        continue;
      }

      if (node.type === 'jobhub') {
        if (typeof listJobContinuations === 'function') {
          try {
            const listed = await listJobContinuations({ canvasFilePath, nodeId: node.id });
            const intents = Array.isArray(listed) ? listed : (listed?.intents || []);
            let exactContinuationOwned = false;
            for (const intent of intents) {
              const entry = hiddenJobContinuationEntry({
                node, nodes, intent, canvasFilePath,
              });
              if (!entry) continue;
              exactContinuationOwned = true;
              const continuationClaimKey = `${canvasFilePath}:jobcontinuation:${node.id}:${intent.intentId}:${entry.state}`;
              if (claimed.has(continuationClaimKey)) continue;
              claim(continuationClaimKey);
              planned.push(entry);
            }
            // A source continuation owns the same exact generation as the
            // primary manifest. Never start both provider paths in parallel.
            if (exactContinuationOwned) continue;
          } catch {
            planned.push({ kind: 'jobcontinuation', nodeId: node.id, state: 'sidecar-unavailable' });
          }
        }
        if (typeof peekJobRun !== 'function') {
          planned.push({ kind: 'jobhub', nodeId: node.id, state: 'awaiting-sidecar' });
          continue;
        }
        let offer;
        try {
          offer = await peekJobRun({ canvasFilePath, nodeId: node.id });
        } catch {
          planned.push({ kind: 'jobhub', nodeId: node.id, state: 'sidecar-unavailable' });
          continue;
        }
        if (
          offer?.found !== true
          || offer?.incomplete !== true
          || offer?.nodeId !== node.id
          || typeof offer?.runId !== 'string'
          || !offer.runId
          || offer.autoResumeEligible === false
        ) continue;
        const request = backgroundJobResumeRequest(node, offer, canvasFilePath);
        if (!request) {
          planned.push({ kind: 'jobhub', nodeId: node.id, runId: offer.runId, offer, state: 'awaiting-mounted-recovery' });
          continue;
        }
        const claimKey = `${canvasFilePath}:jobhub:${node.id}:${offer.runId}`;
        if (claimed.has(claimKey)) continue;
        claim(claimKey);
        planned.push({
          kind: 'jobhub',
          nodeId: node.id,
          runId: offer.runId,
          offer,
          request,
          state: 'ready',
        });
        continue;
      }

      if (node.type === 'sellhub') {
        if (typeof peekMarketplaceRecovery !== 'function') {
          planned.push({ kind: 'sellhub', nodeId: node.id, state: 'awaiting-sidecar' });
          continue;
        }
        let recovered;
        try {
          recovered = await peekMarketplaceRecovery({ canvasFilePath, nodeId: node.id, kind: 'sellhub' });
        } catch {
          planned.push({ kind: 'sellhub', nodeId: node.id, state: 'sidecar-unavailable' });
          continue;
        }
        const recovery = recovered?.found === true && isRestorableMarketplaceRecovery(recovered.recovery)
          ? recovered.recovery
          : null;
        if (!recovery) continue;
        const runId = recovery.runId;
        const claimKey = `${canvasFilePath}:sellhub:${node.id}:${runId}`;
        if (claimed.has(claimKey)) continue;
        claim(claimKey);
        // Exact headless source-rescrape intents are provider-safe and resume
        // once. Native CAPTCHA/login work and the general comps-ready pricing
        // decision remain explicit human pauses.
        let state;
        if (recovery.manualPause?.status === 'manual-required') state = 'human-paused';
        else if (isAutomaticMarketplaceResolveIntent(recovery)) state = 'source-rescrape-ready';
        else if (recovery.manualPause || recovery.phase === 'comps-ready') state = 'deliberate-comps-ready';
        else if (['analysis-result', 'priced-result'].includes(recovery.phase)) state = 'terminal-replay-ready';
        else if (recovery.phase === 'scrape') state = 'ready';
        else if (recovery.phase === 'synthesis') state = 'manual-ai-paused';
        else state = 'analysis-deferred';
        const alreadyApplied = sellTerminalAlreadyApplied(data, recovery);
        planned.push({
          kind: 'sellhub', nodeId: node.id, runId, recovery, nodeData: data,
          processEpoch: recovered.processEpoch || null,
          alreadyApplied, state,
        });
        continue;
      }

      if (node.type === 'marketplacestatus') {
        if (typeof peekMarketplaceRecovery !== 'function') {
          planned.push({ kind: 'marketplacestatus', nodeId: node.id, state: 'awaiting-sidecar' });
          continue;
        }
        let recovered;
        try {
          recovered = await peekMarketplaceRecovery({ canvasFilePath, nodeId: node.id, kind: 'marketplace-status' });
        } catch {
          planned.push({ kind: 'marketplacestatus', nodeId: node.id, state: 'sidecar-unavailable' });
          continue;
        }
        const recovery = recovered?.found === true && isRestorableMarketplaceStatusRecovery(recovered.recovery)
          ? recovered.recovery
          : null;
        if (!recovery) continue;
        const runId = recovery.runId;
        const claimKey = `${canvasFilePath}:marketplacestatus:${node.id}:${runId}`;
        if (claimed.has(claimKey)) continue;
        claim(claimKey);
        planned.push({
          kind: 'marketplacestatus',
          nodeId: node.id,
          runId,
          recovery,
          nodeData: data,
          processEpoch: recovered.processEpoch || null,
          alreadyApplied: marketplaceStatusTerminalAlreadyApplied(data, recovery),
          state: recovery.manualPause
            ? 'human-paused'
            : recovery.phase === 'status-result' || recovery.remainingPlatformIds.length === 0
              ? 'terminal-replay-ready'
              : 'ready',
        });
      }
    }

    Object.defineProperty(planned, 'claims', { value: taken });
    return planned;
  }

  /** Return a discarded plan's claims so a later discover can offer them again. */
  function release(plan) {
    for (const key of plan?.claims || []) claimed.delete(key);
  }

  return { discover, release };
}
