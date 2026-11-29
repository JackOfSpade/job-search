import { normalizeJobCollectionLimits } from './jobCollectionLimits.js';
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
  return sourceRecoveryContinuationEntry(node, nodes, intent, canvasFilePath);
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
      if (!isNestedStartupRecoveryCandidate(node) || data.locked || hasManualStop(data)) continue;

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
        // Searches start only from a Job Search Coordinator, so a Job Search's own saved run is never
        // replayed against a provider here. The mounted card offers its local discard.
        planned.push({ kind: 'jobhub', nodeId: node.id, runId: offer.runId, offer, state: 'awaiting-mounted-recovery' });
        continue;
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
