/**
 * Compact, crash-durable intents for job work that starts after the primary
 * search manifest has reached its renderer-owned continuation:
 *
 *   - a late/background USAJobs append; and
 *   - a source-card recovery / description-enrichment pass.
 *
 * Inputs remain fixed SHA-256 fingerprints, so a restarted renderer can claim
 * work only for the same canvas + hub + run + profile + location/window +
 * result generation that created it. Once a safe provider operation settles,
 * its bounded terminal response is checkpointed in this same atomic envelope.
 * That result is never returned by discovery/listing; an exact active execution
 * lease must read it for replay. This closes the provider-finished/renderer-
 * crashed gap without granting startup consent to a manual browser challenge.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { logger } from '../logger.js';
import {
  createPathLock,
  readLastRunReceipt,
  jobRunPathScopeForCanvas,
  normalizeJobRunProfileFingerprint,
  sanitizeJobSearchWindow,
} from './jobRunStaging.js';
import { acquireCanvasRecoveryRead, resolveCanvasRecoveryPath } from './canvasRecoveryPaths.js';
import { getJobAnalysisPaths, getJobDescriptionRecoveryCheckpointPath } from './jobAnalysisPaths.js';
import {
  jobAnalysisOperationAuthorityReceipt,
  withCurrentJobAnalysisOperationAuthority,
} from './jobAnalysisOperationAuthorityStore.js';
import { MAX_JOB_ANALYSIS_ARTIFACT_BYTES } from './jobAnalysisArtifactLimits.js';
import { fsyncDirectory } from '../utils/pathSafety.js';
import { atomicWriteFile } from '../utils/atomicWrite.js';
import { stableJson } from '../../src/utils/stableJson.js';

const VERSION = 1;
const PROCESS_EPOCH = crypto.randomBytes(24).toString('hex');
// Continuations are durable correctness receipts, not a work budget. Keep the
// enclosing sidecar's 32 MiB file-safety envelope, but never discard a valid
// receipt merely because an active canvas has crossed an arbitrary count.
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TERMINAL_RESULT_BYTES = 12 * 1024 * 1024;
// Parent snapshots legitimately retain a whole recovery candidate universe.
// This is intentionally independent of the much smaller intent sidecar cap.
// It must equal the bound the snapshot writer accepts: a 64 MiB copy of it
// refused every Solve on a 108 MB published snapshot as "superseded".
const MAX_PARENT_ARTIFACT_BYTES = MAX_JOB_ANALYSIS_ARTIFACT_BYTES;
const KINDS = new Set(['late-source-refresh', 'source-recovery']);
const OPERATIONS = new Set(['resolve-job-source', 'resume-job-source']);
// A single Job Search's background single-source refresh no longer exists. A sidecar intent saved
// for it is discarded on load (discardLegacySoloContinuations), never replayed against a provider.
const LEGACY_SOLO_OPERATION = 'search-jobs-single-source';
const RECOVERY_MODES = new Set(['automatic', 'manual']);
const PARENT_ARTIFACT_SLOTS = new Set(['current']);
const withLock = createPathLock();
// ownerKey (canonical canvas + intent) -> execution. Intent ids deliberately
// omit canvas spelling, so keying only by intentId made cloned canvases collide.
const activeExecutions = new Map();
const executionsByLeaseToken = new Map();
const automaticAttempts = new Set();
const senderExecutions = new WeakMap();
const hookedSenders = new WeakSet();

function releaseSenderExecutions(sender) {
  const leaseTokens = senderExecutions.get(sender);
  if (!leaseTokens) return;
  for (const leaseToken of leaseTokens) {
    const execution = executionsByLeaseToken.get(leaseToken);
    if (execution?.sender === sender) {
      activeExecutions.delete(execution.ownerKey);
      executionsByLeaseToken.delete(leaseToken);
      execution.recoveryLease?.release?.();
    }
  }
  senderExecutions.delete(sender);
}

function hookSender(sender) {
  if (!sender || hookedSenders.has(sender)) return;
  hookedSenders.add(sender);
  sender.once?.('destroyed', () => releaseSenderExecutions(sender));
}

function claimExecution(canvasFilePath, intentId, sender, recoveryLease = null, intent = null) {
  if (!sender) return { ok: false, reason: 'missing-sender' };
  // Authority/sidecar admission is asynchronous. The renderer can disappear
  // while waiting, before hookSender has had a chance to observe destroyed.
  // Never retain a recovery reader on behalf of that already-closed window.
  if (sender.isDestroyed?.()) return { ok: false, reason: 'sender-destroyed' };
  const ownerKey = `${canvasFilePath}\u0000${intentId}`;
  if (activeExecutions.has(ownerKey)) return { ok: false, busy: true, reason: 'already-running' };
  const leaseToken = crypto.randomBytes(24).toString('hex');
  const execution = { ownerKey, canvasFilePath, intentId, leaseToken, sender, recoveryLease, intent };
  activeExecutions.set(ownerKey, execution);
  executionsByLeaseToken.set(leaseToken, execution);
  const owned = senderExecutions.get(sender) || new Set();
  owned.add(leaseToken);
  senderExecutions.set(sender, owned);
  hookSender(sender);
  return { ok: true, leaseToken };
}

export function releaseJobContinuationExecution(intentId, leaseToken, sender) {
  const current = executionsByLeaseToken.get(leaseToken);
  if (!current || current.sender !== sender) return false;
  if (current.intentId !== intentId) return false;
  activeExecutions.delete(current.ownerKey);
  executionsByLeaseToken.delete(leaseToken);
  current.recoveryLease?.release?.();
  const owned = senderExecutions.get(sender);
  owned?.delete(leaseToken);
  if (owned?.size === 0) senderExecutions.delete(sender);
  return true;
}

export function validateJobContinuationExecution(intentId, leaseToken, sender, canvasFilePath = null) {
  const current = executionsByLeaseToken.get(leaseToken);
  return !!current
    && current.intentId === intentId
    && current.sender === sender
    && (!canvasFilePath || current.canvasFilePath === resolveCanvasRecoveryPath(canvasFilePath));
}

/**
 * Fast host-side admission for provider handlers.  It deliberately re-reads
 * the durable intent and parent artifact each time; a process-local lease is
 * only an anti-duplicate aid, never durable authority.
 */
export async function validateJobContinuationAuthority(canvasFilePath, {
  nodeId = null,
  parentRunId = null,
  intentId = null,
  leaseToken = null,
  operation = null,
  careerSnapshotId = null,
  operationAuthority = null,
  parentArtifactFingerprint = null,
} = {}, { sender = null } = {}) {
  const ownerNodeId = boundedToken(nodeId, 300);
  const runToken = boundedToken(parentRunId, 300);
  const token = boundedToken(intentId, 64);
  const op = OPERATIONS.has(operation) ? operation : null;
  const execution = exactExecution(token, leaseToken, sender, canvasFilePath);
  if (!ownerNodeId || !runToken || !token || !op || !execution?.intent) {
    return { ok: false, reason: 'missing-or-inactive-ownership' };
  }
  if (execution.intent.parentRunId !== runToken || execution.intent.operation !== op
    || execution.intent.careerSnapshotId !== careerSnapshotId
    || execution.intent.parentArtifactFingerprint !== parentArtifactFingerprint
    || !sameAuthorityReceipt(execution.intent.operationAuthority, operationAuthority)) {
    return { ok: false, reason: 'ownership-mismatch' };
  }
  const admitted = await withExactContinuationAuthority(canvasFilePath, {
    ...execution.intent, nodeId: ownerNodeId, parentRunId: runToken, intentId: token, leaseToken, operation: op,
  }, { sender, requireLease: true }, async () => ({ ok: true }));
  return admitted.admitted ? admitted.value : { ok: false, reason: admitted.reason || 'operation-superseded' };
}

function exactExecution(intentId, leaseToken, sender, canvasFilePath = null) {
  return validateJobContinuationExecution(intentId, leaseToken, sender, canvasFilePath)
    ? executionsByLeaseToken.get(leaseToken)
    : null;
}

function boundedToken(value, max = 200) {
  const token = typeof value === 'string' ? value.trim() : '';
  return token && token.length <= max ? token : null;
}

function timestamp(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function sha(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function sameAuthorityReceipt(left, right) {
  const a = jobAnalysisOperationAuthorityReceipt(left);
  const b = jobAnalysisOperationAuthorityReceipt(right);
  return !!a && !!b && a.operationId === b.operationId && a.revision === b.revision
    && stableJson(a.semanticBase) === stableJson(b.semanticBase);
}

/*
 * Terminal results live in content-addressed payload files beside their
 * sidecar: `<sidecar-without-.json>.result-<sha256>.json`. The sidecar is
 * rewritten whole on every change, so it only stores the key and length.
 */
function resultPayloadPath(sidecarPath, resultKey) {
  return `${sidecarPath.replace(/\.json$/, '')}.result-${resultKey}.json`;
}

/** Payload file names (exact pattern only) that belong to one sidecar path. */
async function listResultPayloads(sidecarPath) {
  const prefix = `${path.basename(sidecarPath).replace(/\.json$/, '')}.result-`;
  let entries;
  try { entries = await fs.promises.readdir(path.dirname(sidecarPath), { withFileTypes: true }); } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const payloads = [];
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix)) continue;
    const key = entry.name.slice(prefix.length).match(/^([a-f0-9]{64})\.json$/)?.[1];
    if (key) payloads.push({ name: entry.name, key });
  }
  return payloads;
}

/** Remove payload files whose key is not in `keep`. Never throws. */
async function pruneResultPayloads(sidecarPath, keep = new Set()) {
  try {
    const dir = path.dirname(sidecarPath);
    let removed = false;
    for (const { name, key } of await listResultPayloads(sidecarPath)) {
      if (keep.has(key)) continue;
      try {
        await fs.promises.unlink(path.join(dir, name));
        removed = true;
      } catch (error) {
        if (error?.code !== 'ENOENT') logger.warn(`[JobContinuation] result payload cleanup failed: ${error?.message || error}`);
      }
    }
    if (removed) await fsyncDirectory(dir).catch(() => {});
  } catch (error) {
    logger.warn(`[JobContinuation] result payload cleanup failed: ${error?.message || error}`);
  }
}

async function removeContinuationSidecar(filePath) {
  await fs.promises.unlink(filePath).catch(error => {
    if (error?.code !== 'ENOENT') throw error;
  });
  await fsyncDirectory(path.dirname(filePath));
  await pruneResultPayloads(filePath);
}

async function readBoundedPayloadBytes(payloadPath, expectedBytes) {
  let handle = null;
  try {
    const before = await fs.promises.lstat(payloadPath);
    if (!before.isFile() || before.isSymbolicLink() || before.size !== expectedBytes
      || before.size > MAX_JOB_ANALYSIS_ARTIFACT_BYTES) return null;
    handle = await fs.promises.open(payloadPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== expectedBytes || opened.dev !== before.dev || opened.ino !== before.ino) return null;
    const bytes = await handle.readFile();
    return bytes.length === expectedBytes ? bytes : null;
  } catch { return null; }
  finally { try { await handle?.close(); } catch { /* noop */ } }
}

/** Load and verify an external terminal result; null when unreadable. */
async function readExternalTerminalResult(sidecarPath, terminalResult) {
  const bytes = await readBoundedPayloadBytes(
    resultPayloadPath(sidecarPath, terminalResult.resultKey), terminalResult.resultBytes,
  );
  if (!bytes || bytesDigest(bytes) !== terminalResult.resultKey) return null;
  try {
    const parsed = JSON.parse(bytes.toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function normalizeTerminalResult(value, operation) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.operation !== operation || !timestamp(value.completedAt)) return null;
  if (value.external === true) {
    const key = boundedToken(value.resultKey, 64);
    if (!/^[a-f0-9]{64}$/.test(key || '') || !Number.isSafeInteger(value.resultBytes)
      || value.resultBytes < 1 || value.resultBytes > MAX_JOB_ANALYSIS_ARTIFACT_BYTES) return null;
    return {
      operation, completedAt: value.completedAt, resultKey: key, resultBytes: value.resultBytes, external: true,
    };
  }
  if (!value.result || typeof value.result !== 'object' || Array.isArray(value.result)) return null;
  let serialized;
  try { serialized = JSON.stringify(value.result); } catch { return null; }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_TERMINAL_RESULT_BYTES) return null;
  const resultKey = boundedToken(value.resultKey, 64);
  if (!/^[a-f0-9]{64}$/.test(resultKey || '') || resultKey !== sha(serialized)) return null;
  return {
    operation,
    completedAt: value.completedAt,
    resultKey,
    result: value.result,
  };
}

function publicIntent(intent) {
  if (!intent) return intent;
  const { terminalResult, ...identity } = intent;
  return {
    ...identity,
    terminalResultAvailable: !!terminalResult,
    terminalResultAt: terminalResult?.completedAt || null,
    terminalResultKey: terminalResult?.resultKey || null,
    processEpoch: PROCESS_EPOCH,
  };
}

function inputFingerprints(args = {}) {
  const { searchWindow = null, canonicalLocation = '', generationFingerprint = '' } = args;
  const normalizedWindow = sanitizeJobSearchWindow(searchWindow);
  const location = typeof canonicalLocation === 'string'
    ? canonicalLocation.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
    : '';
  const generation = boundedToken(generationFingerprint, 300) || '';
  const inputs = {
    searchWindowFingerprint: sha(stableJson(normalizedWindow)),
    locationFingerprint: sha(location),
    generationFingerprint: sha(generation),
  };
  if (Object.hasOwn(args, 'operationInput')) {
    inputs.operationInputFingerprint = sha(stableJson(args.operationInput));
  }
  return inputs;
}

function continuationPath(canvasFilePath, nodeId) {
  const scope = jobRunPathScopeForCanvas(canvasFilePath, nodeId);
  if (!scope?.ownerHash) return null;
  return path.join(
    scope.dir,
    `${scope.base}.jobs-continuations.${scope.canvasHash}.${scope.ownerHash}.json`,
  );
}

function normalizeIdentity(args = {}) {
  const nodeId = boundedToken(args.nodeId, 300);
  const parentRunId = boundedToken(args.parentRunId, 300);
  const profileFingerprint = normalizeJobRunProfileFingerprint(args.profileFingerprint);
  const kind = KINDS.has(args.kind) ? args.kind : null;
  const operation = OPERATIONS.has(args.operation) ? args.operation : null;
  const sourceId = boundedToken(args.sourceId, 80);
  const careerSnapshotId = typeof args.careerSnapshotId === 'string' && /^[a-f0-9]{64}$/.test(args.careerSnapshotId)
    ? args.careerSnapshotId
    : null;
  const operationAuthority = jobAnalysisOperationAuthorityReceipt(args.operationAuthority);
  const parentArtifactFingerprint = typeof args.parentArtifactFingerprint === 'string'
    && /^[a-f0-9]{64}$/.test(args.parentArtifactFingerprint)
    ? args.parentArtifactFingerprint
    : null;
  if (!nodeId || !parentRunId || !profileFingerprint || !kind || !operation || !sourceId
    || !careerSnapshotId || !operationAuthority || !parentArtifactFingerprint) return null;
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(sourceId)) return null;
  const inputs = inputFingerprints(args);
  // Lifecycle calls made from a claimed execution carry the persisted hashes,
  // not the original raw search window/location/input object. Re-hashing the
  // absent raw fields would turn a valid exact lease into a different intent
  // between provider completion and its durability barrier. Accept those
  // stored values only as an identity representation; sameIdentity below still
  // binds them to the durable sidecar row.
  for (const key of ['searchWindowFingerprint', 'locationFingerprint', 'generationFingerprint']) {
    if (typeof args[key] === 'string' && /^[a-f0-9]{64}$/.test(args[key])) inputs[key] = args[key];
  }
  if (typeof args.operationInputFingerprint === 'string' && /^[a-f0-9]{64}$/.test(args.operationInputFingerprint)) {
    inputs.operationInputFingerprint = args.operationInputFingerprint;
  }
  return {
    nodeId, parentRunId, profileFingerprint, kind, operation, sourceId,
    careerSnapshotId, operationAuthority, parentArtifactFingerprint, ...inputs,
  };
}

/** The identity fields an intent is stored and keyed by, in their stored order. */
function persistedIdentity(source) {
  return {
    nodeId: source.nodeId,
    parentRunId: source.parentRunId,
    profileFingerprint: source.profileFingerprint,
    kind: source.kind,
    operation: source.operation,
    sourceId: source.sourceId,
    careerSnapshotId: source.careerSnapshotId,
    operationAuthority: source.operationAuthority,
    parentArtifactFingerprint: source.parentArtifactFingerprint,
    searchWindowFingerprint: source.searchWindowFingerprint,
    locationFingerprint: source.locationFingerprint,
    generationFingerprint: source.generationFingerprint,
    ...(source.operationInputFingerprint ? { operationInputFingerprint: source.operationInputFingerprint } : {}),
  };
}

function intentIdFor(identity) {
  return sha(stableJson(identity)).slice(0, 40);
}

function emptyStore(nodeId) {
  return { version: VERSION, nodeId, intents: [] };
}

function normalizeIntent(value, nodeId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const identity = normalizeIdentity({
    ...value,
    // Persisted rows already contain hashes, not raw inputs. Preserve them
    // explicitly below instead of hashing those hashes a second time.
    searchWindow: null,
    canonicalLocation: '',
    generationFingerprint: '',
  });
  const searchWindowFingerprint = boundedToken(value.searchWindowFingerprint, 64);
  const locationFingerprint = boundedToken(value.locationFingerprint, 64);
  const generationFingerprint = boundedToken(value.generationFingerprint, 64);
  const operationInputFingerprint = value.operationInputFingerprint == null
    ? null
    : boundedToken(value.operationInputFingerprint, 64);
  const intentId = boundedToken(value.intentId, 64);
  const createdAt = timestamp(value.createdAt);
  const updatedAt = timestamp(value.updatedAt);
  const recoveryMode = RECOVERY_MODES.has(value.recoveryMode) ? value.recoveryMode : null;
  const parentArtifactSlot = typeof value.parentArtifactSlot === 'string'
    && (PARENT_ARTIFACT_SLOTS.has(value.parentArtifactSlot) || /^checkpoint:[a-f0-9]{24}$/.test(value.parentArtifactSlot))
    ? value.parentArtifactSlot
    : null;
  const parentArtifactPublicationReceipt = jobAnalysisOperationAuthorityReceipt(value.parentArtifactPublicationReceipt);
  const rawParentUpdates = value.parentArtifactUpdates ?? [];
  if (!Array.isArray(rawParentUpdates) || rawParentUpdates.length > 2
    || !rawParentUpdates.every(update => typeof update?.digest === 'string' && /^[a-f0-9]{64}$/.test(update.digest)
      && jobAnalysisOperationAuthorityReceipt(update.receipt))) return null;
  const parentArtifactUpdates = rawParentUpdates.map(update => ({
    digest: update.digest, receipt: jobAnalysisOperationAuthorityReceipt(update.receipt),
  }));
  if (!identity || identity.nodeId !== nodeId || !intentId || !createdAt || !updatedAt || !recoveryMode
    || !parentArtifactSlot || !parentArtifactPublicationReceipt) return null;
  if (![searchWindowFingerprint, locationFingerprint, generationFingerprint].every(v => /^[a-f0-9]{64}$/.test(v || ''))) return null;
  if (value.operationInputFingerprint != null && !/^[a-f0-9]{64}$/.test(operationInputFingerprint || '')) return null;
  const normalizedIdentity = persistedIdentity({
    ...identity, searchWindowFingerprint, locationFingerprint, generationFingerprint, operationInputFingerprint,
  });
  if (intentIdFor(normalizedIdentity) !== intentId) return null;
  const terminalResult = normalizeTerminalResult(value.terminalResult, normalizedIdentity.operation);
  return {
    intentId,
    ...normalizedIdentity,
    recoveryMode,
    createdAt,
    updatedAt,
    parentArtifactSlot,
    parentArtifactPublicationReceipt,
    ...(parentArtifactUpdates.length ? { parentArtifactUpdates } : {}),
    ...(terminalResult ? { terminalResult } : {}),
  };
}

async function readBoundedNoFollowRegularFileResult(filePath) {
  let handle = null;
  try {
    handle = await fs.promises.open(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const before = await handle.stat();
    if (!before.isFile() || before.size < 1) return { bytes: null, reason: 'parent-artifact-unavailable' };
    if (before.size > MAX_PARENT_ARTIFACT_BYTES) return { bytes: null, reason: 'parent-artifact-too-large' };
    const bytes = await handle.readFile();
    const after = await handle.stat();
    return after.isFile() && after.dev === before.dev && after.ino === before.ino
      && after.size === before.size && bytes.length === before.size
      ? { bytes, reason: null }
      : { bytes: null, reason: 'parent-artifact-unstable' };
  } catch { return { bytes: null, reason: 'parent-artifact-unavailable' }; }
  finally { await handle?.close().catch(() => {}); }
}

async function readBoundedNoFollowRegularFile(filePath) {
  return (await readBoundedNoFollowRegularFileResult(filePath)).bytes;
}

function bytesDigest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** The sealed parent artifact an intent's slot names: the hub's current snapshot or the run's checkpoint. */
function parentArtifactPath(canvasFilePath, intent) {
  return intent.parentArtifactSlot === 'current'
    ? getJobAnalysisPaths(canvasFilePath, null, intent.nodeId)?.jsonPath
    : getJobDescriptionRecoveryCheckpointPath(canvasFilePath, intent.parentRunId, null);
}

function recordReceipt(record) {
  return jobAnalysisOperationAuthorityReceipt({
    operationId: record?.operationId, semanticBase: record?.semanticBase, revision: record?.revision,
  });
}

function sameContinuationWithoutAuthority(left, right) {
  return left?.nodeId === right?.nodeId && left?.parentRunId === right?.parentRunId
    && left?.profileFingerprint === right?.profileFingerprint && left?.kind === right?.kind
    && left?.operation === right?.operation && left?.sourceId === right?.sourceId
    && left?.careerSnapshotId === right?.careerSnapshotId
    && left?.parentArtifactFingerprint === right?.parentArtifactFingerprint
    && left?.searchWindowFingerprint === right?.searchWindowFingerprint
    && left?.locationFingerprint === right?.locationFingerprint
    && left?.generationFingerprint === right?.generationFingerprint
    && left?.operationInputFingerprint === right?.operationInputFingerprint;
}

async function validateStoredParentArtifact(canvasFilePath, record, intent) {
  const current = recordReceipt(record);
  const embedded = jobAnalysisOperationAuthorityReceipt(intent?.parentArtifactPublicationReceipt);
  if (!current || !embedded) return { ok: false, reason: 'parent-artifact-superseded' };
  const filePath = parentArtifactPath(canvasFilePath, intent);
  if (!filePath) return { ok: false, reason: 'parent-artifact-unavailable' };
  const read = await readBoundedNoFollowRegularFileResult(filePath);
  const bytes = read.bytes;
  // An unreadable parent is not proof it was superseded. Name the actual
  // reason so a refused Solve can be diagnosed from the log and report.
  if (!bytes && read.reason && read.reason !== 'parent-artifact-unavailable') return { ok: false, reason: read.reason };
  const digest = bytes && bytesDigest(bytes);
  const permitted = [{ digest: intent.parentArtifactFingerprint, receipt: embedded }, ...(intent.parentArtifactUpdates || [])];
  const publication = [record?.publications?.[intent.parentArtifactSlot], record?.pendingPublications?.[intent.parentArtifactSlot]]
    .find(row => row?.digest === digest && permitted.some(update => update.digest === digest
      && sameAuthorityReceipt(row.receipt, update.receipt)));
  if (!bytes || !publication) {
    // `otherRun` is a fact for deriveParentArtifactUnderAuthority only: a
    // checkpoint slot's file is keyed by the run, so no bytes there means this
    // run never sealed a checkpoint. The reason code itself is unchanged.
    const noRunCheckpoint = !bytes && intent.parentArtifactSlot !== 'current'
      && (!read.reason || read.reason === 'parent-artifact-unavailable');
    return { ok: false, reason: 'parent-artifact-superseded', ...(noRunCheckpoint ? { otherRun: true } : {}) };
  }
  try {
    const snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const snapshotReceipt = jobAnalysisOperationAuthorityReceipt(snapshot?.operationAuthority ?? snapshot?.snapshotContext?.operationAuthority);
    if (snapshot?.nodeId !== intent.nodeId || snapshot?.sourceHubId !== intent.nodeId
      || snapshot?.runId !== intent.parentRunId || snapshot?.careerSnapshotId !== intent.careerSnapshotId
      || !sameAuthorityReceipt(snapshotReceipt, publication.receipt)) {
      // A sealed artifact of an EARLIER run (left in place when this run's own
      // seal failed) is flagged so begin can say this run is unsealed.
      return { ok: false, reason: 'parent-artifact-mismatch', ...(snapshot?.runId !== intent.parentRunId ? { otherRun: true } : {}) };
    }
  } catch { return { ok: false, reason: 'parent-artifact-invalid' }; }
  return { ok: true };
}

async function deriveParentArtifactUnderAuthority(canvasFilePath, record, identity) {
  const candidates = Object.entries({ ...(record?.publications || {}), ...(record?.pendingPublications || {}) })
    .filter(([slot]) => slot === 'current' || /^checkpoint:[a-f0-9]{24}$/.test(slot));
  // Nothing was ever sealed under this authority (a run paused without its
  // parent artifact): that is not a supersession, and the card says so.
  if (candidates.length === 0) return { ok: false, reason: 'parent-artifact-unsealed' };
  const reasons = new Set();
  // Whether any slot could hold THIS run's sealed listings. When none can (a
  // pause seal that failed, e.g. artifact-too-large, leaves only earlier runs'
  // artifacts in the slots), the run is unsealed: report that, not a
  // "mismatch" the card treats as worth retrying (report 2026-12-09).
  let thisRunSeen = false;
  for (const [slot, publication] of candidates) {
    const candidate = {
      ...identity,
      // The host reads the sealed bytes and determines this digest itself.
      // A renderer-provided digest is compared by begin() only after that
      // derivation; it is never the source of authority.
      parentArtifactFingerprint: publication.digest,
      parentArtifactSlot: slot,
      parentArtifactPublicationReceipt: publication.receipt,
    };
    const valid = await validateStoredParentArtifact(canvasFilePath, record, candidate);
    if (valid.ok) return { ok: true, slot, receipt: publication.receipt, digest: publication.digest };
    if (valid.otherRun !== true) thisRunSeen = true;
    if (valid.reason && valid.reason !== 'parent-artifact-superseded') reasons.add(valid.reason);
  }
  if (!thisRunSeen) return { ok: false, reason: 'parent-artifact-unsealed' };
  // Prefer a specific cause (too large, unstable, mismatch) over the generic one.
  return { ok: false, reason: [...reasons][0] || 'parent-artifact-superseded' };
}

/**
 * A source recovery rewrites its own sealed parent, so each later Solve on the
 * same run leaves the earlier Solve's intent pointing at bytes that no longer
 * exist. Every claim, replay and acknowledgement re-validates the parent, so
 * such an intent can never run or be read again, yet it kept its terminal
 * result (up to MAX_TERMINAL_RESULT_BYTES) because a same-process
 * acknowledgement is refused. Three or four Solves on a large source then
 * pushed the sidecar past MAX_FILE_BYTES and every later Solve failed at its
 * durability barrier. Drop only what is provably unreachable: same run, same
 * parent slot as the intent being written (whose bytes were just read), no
 * live execution, and a parent the host itself reports as superseded.
 */
async function dropSupersededSourceRecoveryIntents(canvasFilePath, record, store, keep) {
  const retained = [];
  const liveIntentIds = new Set([...executionsByLeaseToken.values()].map(execution => execution.intentId));
  for (const intent of store.intents) {
    const candidate = intent.intentId !== keep.intentId
      && intent.kind === 'source-recovery'
      && intent.parentRunId === keep.parentRunId
      && intent.parentArtifactSlot === keep.parentArtifactSlot
      && !liveIntentIds.has(intent.intentId);
    if (candidate) {
      const parent = await validateStoredParentArtifact(canvasFilePath, record, intent);
      if (!parent.ok && parent.reason === 'parent-artifact-superseded') continue;
    }
    retained.push(intent);
  }
  store.intents = retained;
}

/* Authority lock is always acquired before the continuation mutex. */
async function withExactContinuationAuthority(canvasFilePath, args, { sender = null, requireLease = false } = {}, callback) {
  const desired = normalizeIdentity(args);
  const suppliedIntentId = boundedToken(args?.intentId, 64);
  if (!desired || !suppliedIntentId) return { admitted: false, reason: 'missing-ownership' };
  const authority = desired.operationAuthority;
  return withCurrentJobAnalysisOperationAuthority({
    canvasFilePath, hubId: desired.nodeId, ...authority,
  }, async (record, stagePublication) => {
    const ownerCanvasFilePath = record.canvasFilePath;
    const filePath = continuationPath(ownerCanvasFilePath, desired.nodeId);
    if (!filePath) return { ok: false, reason: 'missing-ownership' };
    return withLock(filePath, async () => {
      const store = await readStore(filePath, desired.nodeId);
      let intent = store.intents.find(row => row.intentId === suppliedIntentId);
      if (!intent) return { ok: false, reason: 'intent-absent' };
      let rebound = false;
      if (!sameIdentity(intent, desired)) {
        // Startup S3 may rebind only its exact durable S2 predecessor. The
        // protected authority record—not renderer input—proves that one hop.
        if (!sameAuthorityReceipt(intent.operationAuthority, record.predecessor)
          || !sameContinuationWithoutAuthority(intent, desired)) {
          return { ok: false, reason: 'ownership-mismatch' };
        }
        const inherited = await validateStoredParentArtifact(ownerCanvasFilePath, record, intent);
        if (!inherited.ok) return { ok: false, reason: inherited.reason };
        const reboundIntent = {
          ...intent,
          intentId: intentIdFor(desired),
          ...desired,
          // Parent bytes remain S2-sealed; record that exact inherited tuple.
          parentArtifactSlot: intent.parentArtifactSlot,
          parentArtifactPublicationReceipt: intent.parentArtifactPublicationReceipt,
          updatedAt: Date.now(),
        };
        store.intents = store.intents.map(row => row.intentId === intent.intentId ? reboundIntent : row);
        await atomicWrite(filePath, store);
        intent = reboundIntent;
        rebound = true;
      }
      if (!sameAuthorityReceipt(intent.operationAuthority, recordReceipt(record))) {
        return { ok: false, reason: 'operation-superseded' };
      }
      const parent = await validateStoredParentArtifact(ownerCanvasFilePath, record, intent);
      if (!parent.ok) return { ok: false, reason: parent.reason };
      const execution = requireLease ? exactExecution(intent.intentId, args.leaseToken, sender, ownerCanvasFilePath) : null;
      if (requireLease && !execution) return { ok: false, reason: 'execution-released' };
      return callback({ filePath, ownerCanvasFilePath, store, intent, execution, rebound, record, stagePublication });
    });
  });
}

async function withStoredContinuationAuthority(canvasFilePath, { nodeId, parentRunId, intentId, careerSnapshotId, operationAuthority, parentArtifactFingerprint } = {}, callback, {
  // The only caller allowed to pass this is the host's exact Stop/terminal
  // transaction. It never weakens identity: the durable intent tuple and its
  // sealed parent artifact are still checked below.
  allowRevokedExactAuthority = false,
} = {}) {
  const authority = jobAnalysisOperationAuthorityReceipt(operationAuthority);
  if (!nodeId || !parentRunId || !intentId || !careerSnapshotId || !parentArtifactFingerprint || !authority) {
    return { admitted: false, reason: 'missing-ownership' };
  }
  return withCurrentJobAnalysisOperationAuthority({
    canvasFilePath, hubId: nodeId, ...authority,
    allowRevoked: allowRevokedExactAuthority === true,
  }, async record => {
    const filePath = continuationPath(record.canvasFilePath, nodeId);
    if (!filePath) return { ok: false, reason: 'missing-ownership' };
    return withLock(filePath, async () => {
      const store = await readStore(filePath, nodeId);
      const intent = store.intents.find(row => row.intentId === intentId);
      if (!intent || intent.parentRunId !== parentRunId || intent.careerSnapshotId !== careerSnapshotId
        || intent.parentArtifactFingerprint !== parentArtifactFingerprint
        || !sameAuthorityReceipt(intent.operationAuthority, authority)) return { ok: false, reason: 'ownership-mismatch' };
      const parent = await validateStoredParentArtifact(record.canvasFilePath, record, intent);
      if (!parent.ok) return { ok: false, reason: parent.reason };
      return callback({ record, filePath, store, intent });
    });
  });
}

async function readStore(filePath, nodeId) {
  let handle = null;
  try {
    const before = await fs.promises.lstat(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_FILE_BYTES) return emptyStore(nodeId);
    handle = await fs.promises.open(
      filePath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0),
    );
    const opened = await handle.stat();
    if (
      !opened.isFile()
      || opened.size > MAX_FILE_BYTES
      || opened.dev !== before.dev
      || opened.ino !== before.ino
    ) return emptyStore(nodeId);
    const parsed = JSON.parse(await handle.readFile('utf8'));
    if (!parsed || parsed.version !== VERSION || parsed.nodeId !== nodeId || !Array.isArray(parsed.intents)) {
      return emptyStore(nodeId);
    }
    return {
      version: VERSION,
      nodeId,
      intents: parsed.intents.map(value => normalizeIntent(value, nodeId)).filter(Boolean),
    };
  } catch {
    return emptyStore(nodeId);
  } finally {
    try { await handle?.close(); } catch { /* noop */ }
  }
}

async function atomicWrite(filePath, store) {
  const serialized = `${JSON.stringify(store)}\n`;
  if (Buffer.byteLength(serialized, 'utf8') > MAX_FILE_BYTES) {
    throw new Error('Job continuation checkpoint is too large to persist safely.');
  }
  await atomicWriteFile(filePath, serialized, {
    syncFile: true,
    syncDirectory: 'best-effort',
    tempPath: () => `${filePath}.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`,
  });
  // Drop payloads no intent of the durable store references any more.
  const referenced = new Set((store?.intents || [])
    .map(intent => intent?.terminalResult?.resultKey)
    .filter(key => typeof key === 'string'));
  await pruneResultPayloads(filePath, referenced);
}

async function withRecoveryOwner(canvasFilePath, callback) {
  const recoveryLease = await acquireCanvasRecoveryRead(canvasFilePath);
  try {
    return await callback(recoveryLease.canvasFilePath);
  } finally {
    recoveryLease.release();
  }
}

function sameIdentity(intent, identity) {
  return intent?.intentId === intentIdFor(identity)
    && Object.entries(identity).every(([key, value]) => (
      value && typeof value === 'object'
        ? stableJson(intent?.[key]) === stableJson(value)
        : intent?.[key] === value
    ));
}

export async function beginJobContinuation(canvasFilePath, args = {}) {
  // A new renderer intent cannot know the digest of a host-sealed artifact.
  // Admit it from its other immutable fields, derive the digest under the
  // authority lock, then reject an optional supplied digest if it disagrees.
  const suppliedParentFingerprint = typeof args.parentArtifactFingerprint === 'string'
    && /^[a-f0-9]{64}$/.test(args.parentArtifactFingerprint)
    ? args.parentArtifactFingerprint
    : null;
  const provisionalIdentity = normalizeIdentity({ ...args, parentArtifactFingerprint: suppliedParentFingerprint || '0'.repeat(64) });
  const now = timestamp(args.now);
  const requestedMode = args.recoveryMode === 'manual' ? 'manual' : 'automatic';
  if (!provisionalIdentity || !now) return { ok: false, reason: 'missing-ownership' };
  const admitted = await withCurrentJobAnalysisOperationAuthority({
    canvasFilePath, hubId: provisionalIdentity.nodeId, ...provisionalIdentity.operationAuthority,
  }, async record => {
    const ownerCanvasFilePath = record.canvasFilePath;
    const parent = await deriveParentArtifactUnderAuthority(ownerCanvasFilePath, record, provisionalIdentity);
    if (!parent.ok) return { ok: false, operationSuperseded: true, reason: parent.reason };
    if (suppliedParentFingerprint && suppliedParentFingerprint !== parent.digest) {
      return { ok: false, operationSuperseded: true, reason: 'parent-artifact-mismatch' };
    }
    const identity = normalizeIdentity({ ...args, parentArtifactFingerprint: parent.digest });
    if (!identity) return { ok: false, reason: 'missing-ownership' };
    const filePath = continuationPath(ownerCanvasFilePath, identity.nodeId);
    if (!filePath) return { ok: false, reason: 'missing-ownership' };
    return withLock(filePath, async () => {
    const store = await readStore(filePath, identity.nodeId);
    const intentId = intentIdFor(identity);
    const existing = store.intents.find(intent => intent.intentId === intentId);
    if (existing?.recoveryMode === 'manual' && args.allowManualResume !== true) {
      return { ok: false, manual: true, intent: publicIntent(existing), reason: 'manual-recovery-required' };
    }
    const intent = {
      intentId,
      ...identity,
      parentArtifactSlot: parent.slot,
      parentArtifactPublicationReceipt: parent.receipt,
      recoveryMode: requestedMode,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      ...(existing?.terminalResult ? { terminalResult: existing.terminalResult } : {}),
    };
    store.intents = existing
      ? store.intents.map(candidate => candidate.intentId === intentId ? intent : candidate)
      : [...store.intents, intent];
    await dropSupersededSourceRecoveryIntents(ownerCanvasFilePath, record, store, intent);
    try {
      await atomicWrite(filePath, store);
      return { ok: true, intent: publicIntent(intent) };
    } catch (error) {
      logger.warn(`[JobContinuation] begin failed: ${error?.message || error}`);
      return { ok: false, reason: 'write-failed' };
    }
    });
  });
  const result = admitted.admitted ? admitted.value : { ok: false, operationSuperseded: true, reason: admitted.reason };
  if (result?.ok !== true) {
    logger.warn(`[JobContinuation] begin refused for ${provisionalIdentity.operation}/${provisionalIdentity.sourceId}: ${result?.reason || 'unknown'}`);
  }
  return result;
}

export async function listJobContinuations(canvasFilePath, nodeId) {
  const ownerNodeId = boundedToken(nodeId, 300);
  if (!ownerNodeId) return [];
  return withRecoveryOwner(canvasFilePath, async (ownerCanvasFilePath) => {
    const filePath = continuationPath(ownerCanvasFilePath, ownerNodeId);
    if (!filePath) return [];
    return withLock(filePath, async () => (
      (await readStore(filePath, ownerNodeId)).intents.map(publicIntent)
    ));
  });
}

/**
 * Migration for the removed solo `search-jobs-single-source` continuation: any saved intent for it is
 * deleted from the node's sidecar, so no later path can replay it against a provider. Returns how many
 * were discarded (the caller reports the one-line notice).
 */
export async function discardLegacySoloContinuations(canvasFilePath, nodeId) {
  const ownerNodeId = boundedToken(nodeId, 300);
  if (!ownerNodeId) return 0;
  return withRecoveryOwner(canvasFilePath, async (ownerCanvasFilePath) => {
    const filePath = continuationPath(ownerCanvasFilePath, ownerNodeId);
    if (!filePath) return 0;
    return withLock(filePath, async () => {
      let parsed;
      try {
        const stat = await fs.promises.lstat(filePath);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) return 0;
        parsed = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
      } catch { return 0; }
      if (!parsed || parsed.nodeId !== ownerNodeId || !Array.isArray(parsed.intents)) return 0;
      // An intent that already holds a fetched terminal result keeps its rows: only intents that would
      // still need a provider call are discarded.
      const retained = parsed.intents.filter(intent => intent?.operation !== LEGACY_SOLO_OPERATION || !!intent?.terminalResult);
      const discarded = parsed.intents.length - retained.length;
      if (discarded === 0) return 0;
      try {
        if (retained.length === 0) await removeContinuationSidecar(filePath);
        else await atomicWrite(filePath, { ...parsed, intents: retained });
      } catch (error) {
        logger.warn(`[JobContinuation] legacy solo continuation discard failed: ${error?.message || error}`);
        return 0;
      }
      logger.warn(`[JobContinuation] Discarded ${discarded} saved background refresh(es) from a single Job Search; it is not replayed.`);
      return discarded;
    });
  });
}

export async function claimJobContinuation(canvasFilePath, args = {}, { sender = null } = {}) {
  const identity = normalizeIdentity(args);
  const intentId = boundedToken(args.intentId, 64);
  if (!identity || !intentId) return { ok: false, reason: 'missing-ownership' };
  const admitted = await withExactContinuationAuthority(canvasFilePath, args, { sender }, async ({ intent, ownerCanvasFilePath, rebound }) => {
    if (intent.recoveryMode !== 'automatic' && args.allowManualResume !== true) return { ok: false, manual: true, reason: 'manual-recovery-required' };
    const automaticOperation = boundedToken(args.automaticOperation, 80) || 'execute';
    const automaticAttemptKey = `${ownerCanvasFilePath}\u0000${intent.intentId}\u0000${automaticOperation}`;
    if (args.autoResume === true && automaticAttempts.has(automaticAttemptKey)) return { ok: false, attempted: true, reason: 'automatic-attempted' };
    // Holding a recovery read lease across live execution is required for Save
    // As. It is acquired while the exact-authority callback still holds its locks.
    const lease = await acquireCanvasRecoveryRead(ownerCanvasFilePath, { owner: sender });
    const execution = claimExecution(lease.canvasFilePath || ownerCanvasFilePath, intent.intentId, sender, lease, intent);
    if (!execution.ok) { lease.release(); return execution; }
    if (args.autoResume === true) automaticAttempts.add(automaticAttemptKey);
    return { ok: true, intent: publicIntent(intent), leaseToken: execution.leaseToken, rebound };
  });
  if (!admitted.admitted) return { ok: false, operationSuperseded: true, reason: admitted.reason };
  return admitted.value;
}

// Host-only publication transaction. A source recovery legitimately rewrites
// its own sealed parent. Commit the old/new byte digests before publishing so
// either crash layout remains replayable, without accepting arbitrary same-run
// rewrites or changing the immutable identity held by the renderer's lease.
export async function publishJobContinuationParentUpdate(canvasFilePath, args, { sender = null } = {}, publish) {
  const execution = exactExecution(args?.intentId, args?.leaseToken, sender, canvasFilePath);
  const intent = execution?.intent;
  const nextDigest = args?.nextParentArtifactFingerprint;
  if (!intent || intent.kind !== 'source-recovery' || intent.nodeId !== args.nodeId
    || intent.parentRunId !== args.parentRunId || intent.operation !== args.operation
    || intent.careerSnapshotId !== args.careerSnapshotId
    || intent.parentArtifactFingerprint !== args.parentArtifactFingerprint
    || !sameAuthorityReceipt(intent.operationAuthority, args.operationAuthority)
    || typeof nextDigest !== 'string' || !/^[a-f0-9]{64}$/.test(nextDigest)
    || typeof publish !== 'function') return { saved: false, reason: 'missing-or-inactive-ownership' };
  const admitted = await withExactContinuationAuthority(canvasFilePath, {
    ...intent, leaseToken: args.leaseToken,
  }, { sender, requireLease: true }, async ({ store, intent: current, filePath, record, stagePublication }) => {
    const parentPath = parentArtifactPath(record.canvasFilePath, current);
    const bytes = parentPath && await readBoundedNoFollowRegularFile(parentPath);
    if (!bytes) return { saved: false, reason: 'parent-artifact-unavailable' };
    const priorDigest = bytesDigest(bytes);
    const priorPublication = [record.publications?.[current.parentArtifactSlot], record.pendingPublications?.[current.parentArtifactSlot]]
      .find(row => row?.digest === priorDigest);
    if (!priorPublication) return { saved: false, reason: 'parent-artifact-superseded' };
    const updated = {
      ...current,
      parentArtifactUpdates: [
        { digest: priorDigest, receipt: priorPublication.receipt },
        { digest: nextDigest, receipt: recordReceipt(record) },
      ],
      updatedAt: Date.now(),
    };
    const siblingUpdates = updated.parentArtifactUpdates;
    store.intents = store.intents.map(row => {
      if (row.intentId === current.intentId) return updated;
      // A sibling source recovery pinned to the same bytes must survive this
      // rewrite; a sibling that was already stale stays stale.
      if (row?.kind !== 'source-recovery'
        || row.parentRunId !== current.parentRunId
        || row.parentArtifactSlot !== current.parentArtifactSlot
        || row.careerSnapshotId !== current.careerSnapshotId
        || row.sourceId === current.sourceId || row.terminalResult
        || !sameAuthorityReceipt(row.operationAuthority, current.operationAuthority)) return row;
      const permitted = [row.parentArtifactFingerprint, ...(row.parentArtifactUpdates || []).map(update => update.digest)];
      if (!permitted.includes(priorDigest)) return row;
      return { ...row, parentArtifactUpdates: siblingUpdates.map(update => ({ ...update })), updatedAt: updated.updatedAt };
    });
    await atomicWrite(filePath, store);
    execution.intent = updated;
    return publish(stagePublication, record);
  });
  return admitted.admitted ? admitted.value : { saved: false, reason: admitted.reason || 'operation-superseded' };
}

function isTerminalContinuationResult(operation, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  if (operation === 'resolve-job-source' || operation === 'resume-job-source') {
    return result.resolved === true && Array.isArray(result.items);
  }
  return false;
}

/** Main-handler durability barrier, invoked before handleSafe replies. */
export async function checkpointJobContinuationResult(canvasFilePath, {
  nodeId = null,
  parentRunId = null,
  intentId = null,
  leaseToken = null,
  operation = null,
  careerSnapshotId = null,
  operationAuthority = null,
  parentArtifactFingerprint = null,
  result = null,
} = {}, { sender = null } = {}) {
  const ownerNodeId = boundedToken(nodeId, 300);
  const runToken = boundedToken(parentRunId, 300);
  const token = boundedToken(intentId, 64);
  const op = OPERATIONS.has(operation) ? operation : null;
  if (!ownerNodeId || !runToken || !token || !op) {
    return { saved: false, reason: 'missing-or-inactive-ownership' };
  }
  if (!isTerminalContinuationResult(op, result)) return { saved: false, nonterminal: true, reason: 'nonterminal' };
  let serialized;
  try { serialized = JSON.stringify(result); } catch { return { saved: false, reason: 'invalid-result' }; }
  const resultBytes = Buffer.byteLength(serialized, 'utf8');
  if (resultBytes > MAX_JOB_ANALYSIS_ARTIFACT_BYTES) {
    return { saved: false, reason: 'result-too-large' };
  }
  const execution = exactExecution(token, leaseToken, sender, canvasFilePath);
  if (!execution?.intent) return { saved: false, reason: 'missing-or-inactive-ownership' };
  if (execution.intent.careerSnapshotId !== careerSnapshotId
    || execution.intent.parentArtifactFingerprint !== parentArtifactFingerprint
    || !sameAuthorityReceipt(execution.intent.operationAuthority, operationAuthority)) {
    return { saved: false, operationSuperseded: true, reason: 'ownership-mismatch' };
  }
  const admitted = await withExactContinuationAuthority(canvasFilePath, {
    ...execution.intent,
    nodeId: ownerNodeId, parentRunId: runToken, intentId: token, leaseToken, operation: op,
  }, { sender, requireLease: true }, async ({ store, intent: existing, filePath, ownerCanvasFilePath, record }) => {
    if (existing.parentRunId !== runToken || existing.operation !== op) return { saved: false, reason: 'ownership-mismatch' };
    const terminalResult = {
      operation: op,
      completedAt: Date.now(),
      resultKey: sha(serialized),
      resultBytes,
      external: true,
    };
    // The payload is durable before any sidecar can reference it.
    try {
      const payloadPath = resultPayloadPath(filePath, terminalResult.resultKey);
      await atomicWriteFile(payloadPath, serialized, {
        syncFile: true,
        syncDirectory: 'best-effort',
        tempPath: () => `${payloadPath}.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`,
      });
    } catch (error) {
      logger.warn(`[JobContinuation] terminal result payload write failed: ${error?.message || error}`);
      return { saved: false, reason: 'write-failed' };
    }
    store.intents = store.intents.map(intent => intent.intentId === token
      ? { ...intent, terminalResult, updatedAt: terminalResult.completedAt }
      : intent);
    // This Solve's own publication is what supersedes the previous Solve.
    await dropSupersededSourceRecoveryIntents(ownerCanvasFilePath, record, store, existing);
    try {
      await atomicWrite(filePath, store);
      return {
        saved: true,
        terminalResultAt: terminalResult.completedAt,
        resultKey: terminalResult.resultKey,
        processEpoch: PROCESS_EPOCH,
      };
    } catch (error) {
      logger.warn(`[JobContinuation] terminal result checkpoint failed: ${error?.message || error}`);
      return { saved: false, reason: 'write-failed' };
    }
  });
  return admitted.admitted ? admitted.value : { saved: false, operationSuperseded: true, reason: admitted.reason };
}

/** Exact claimed read. Discovery never receives scraped result payloads. */
export async function readJobContinuationResult(canvasFilePath, {
  nodeId = null,
  parentRunId = null,
  intentId = null,
  leaseToken = null,
  careerSnapshotId = null,
  operationAuthority = null,
  parentArtifactFingerprint = null,
} = {}, { sender = null } = {}) {
  const ownerNodeId = boundedToken(nodeId, 300);
  const runToken = boundedToken(parentRunId, 300);
  const token = boundedToken(intentId, 64);
  const execution = exactExecution(token, leaseToken, sender, canvasFilePath);
  if (!ownerNodeId || !execution?.intent || !runToken || !token) {
    return { found: false, reason: 'missing-or-inactive-ownership' };
  }
  if (execution.intent.careerSnapshotId !== careerSnapshotId
    || execution.intent.parentArtifactFingerprint !== parentArtifactFingerprint
    || !sameAuthorityReceipt(execution.intent.operationAuthority, operationAuthority)) {
    return { found: false, operationSuperseded: true, reason: 'ownership-mismatch' };
  }
  const admitted = await withExactContinuationAuthority(canvasFilePath, {
    ...execution.intent, nodeId: ownerNodeId, parentRunId: runToken, intentId: token, leaseToken,
  }, { sender, requireLease: true }, async ({ intent, filePath }) => {
    if (!intent.terminalResult) return { found: false, reason: 'result-absent' };
    let replayed = intent.terminalResult.result;
    if (intent.terminalResult.external === true) {
      replayed = await readExternalTerminalResult(filePath, intent.terminalResult);
      if (!replayed) return { found: false, reason: 'result-unreadable' };
    }
    return {
      found: true,
      operation: intent.operation,
      resultKey: intent.terminalResult.resultKey,
      completedAt: intent.terminalResult.completedAt,
      processEpoch: PROCESS_EPOCH,
      result: replayed,
    };
  });
  return admitted.admitted ? admitted.value : { found: false, operationSuperseded: true, reason: admitted.reason };
}

export async function completeJobContinuation(canvasFilePath, {
  nodeId = null,
  intentId = null,
  parentRunId = null,
  expectedResultKey = null,
  appliedProcessEpoch = null,
  superseded = false,
  operationAuthority = null,
  careerSnapshotId = null,
  parentArtifactFingerprint = null,
  leaseToken = null,
  operation = null,
} = {}, { sender = null } = {}) {
  const ownerNodeId = boundedToken(nodeId, 300);
  const token = boundedToken(intentId, 64);
  const runToken = boundedToken(parentRunId, 300);
  const op = OPERATIONS.has(operation) ? operation : null;
  const execution = exactExecution(token, leaseToken, sender, canvasFilePath);
  if (!ownerNodeId || !token || !runToken || !op || !execution) return { ok: false, reason: 'missing-or-inactive-ownership' };
  if (!execution.intent || execution.intent.careerSnapshotId !== careerSnapshotId
    || execution.intent.parentArtifactFingerprint !== parentArtifactFingerprint
    || !sameAuthorityReceipt(execution.intent.operationAuthority, operationAuthority)) {
    return { ok: false, operationSuperseded: true, reason: 'ownership-mismatch' };
  }
  const admitted = await withExactContinuationAuthority(canvasFilePath, {
    ...execution.intent, nodeId: ownerNodeId, parentRunId: runToken, intentId: token, leaseToken, operation: op,
  }, { sender, requireLease: true }, async ({ store, intent: existing, filePath }) => {
    // Completion is an exact acknowledgement, never a blind delete.  The
    // replay caller must name the receipt and artifact that produced its UI.
    // withExactContinuationAuthority already matched the claimed execution to
    // this durable row (including every input fingerprint). Reconstructing an
    // identity from a hash-only row here used to hash absent raw inputs a
    // second time and reject a valid terminal acknowledgement.
    if (existing.parentRunId !== runToken || existing.operation !== op
      || existing.careerSnapshotId !== careerSnapshotId
      || existing.parentArtifactFingerprint !== parentArtifactFingerprint
      || !sameAuthorityReceipt(existing.operationAuthority, operationAuthority)) {
      return { ok: false, operationSuperseded: true, reason: 'ownership-mismatch' };
    }
    if (existing.terminalResult && superseded !== true) {
      const resultKey = boundedToken(expectedResultKey, 64);
      const appliedEpoch = boundedToken(appliedProcessEpoch, 120);
      if (resultKey !== existing.terminalResult.resultKey || !appliedEpoch) {
        return { ok: false, receiptRequired: true, reason: 'terminal-application-receipt-required' };
      }
      if (appliedEpoch === PROCESS_EPOCH) {
        return { ok: false, receiptRequired: true, reason: 'same-process-autosave-unproven' };
      }
    }
    store.intents = store.intents.filter(intent => intent.intentId !== token);
    try {
      if (store.intents.length === 0) await removeContinuationSidecar(filePath);
      else await atomicWrite(filePath, store);
      return { ok: true, removed: true };
    } catch (error) {
      logger.warn(`[JobContinuation] complete failed: ${error?.message || error}`);
      return { ok: false, removed: false, reason: 'write-failed' };
    }
  });
  return admitted.admitted ? admitted.value : { ok: false, operationSuperseded: true, reason: admitted.reason };
}

export async function pauseJobContinuations(canvasFilePath, {
  nodeId = null,
  parentRunId = null,
  intentId = null,
  now = null,
  operationAuthority = null,
  careerSnapshotId = null,
  parentArtifactFingerprint = null,
  // Host-only post-Stop retry. The renderer IPC wrapper intentionally drops
  // this field, so a caller cannot turn a revoked receipt into generic power.
  allowRevokedExactAuthority = false,
} = {}) {
  const ownerNodeId = boundedToken(nodeId, 300);
  const runToken = parentRunId == null ? null : boundedToken(parentRunId, 300);
  const token = intentId == null ? null : boundedToken(intentId, 64);
  const at = timestamp(now);
  if (!ownerNodeId || !at || !runToken || !token || !operationAuthority || !careerSnapshotId || !parentArtifactFingerprint) {
    return { ok: false, reason: 'missing-ownership' };
  }
  const admitted = await withStoredContinuationAuthority(canvasFilePath, {
    nodeId: ownerNodeId, parentRunId: runToken, intentId: token,
    careerSnapshotId, operationAuthority, parentArtifactFingerprint,
  }, async ({ store, intent, filePath }) => {
    store.intents = store.intents.map(row => row.intentId === intent.intentId
      ? { ...row, recoveryMode: 'manual', updatedAt: at }
      : row);
    try {
      await atomicWrite(filePath, store);
      return { ok: true, paused: 1 };
    } catch (error) {
      logger.warn(`[JobContinuation] pause failed: ${error?.message || error}`);
      return { ok: false, paused: 0, reason: 'write-failed' };
    }
  }, { allowRevokedExactAuthority });
  return admitted.admitted ? admitted.value : { ok: false, paused: 0, operationSuperseded: true, reason: admitted.reason };
}

export async function clearJobContinuations(canvasFilePath, {
  nodeId = null,
  parentRunId = null,
  intentId = null,
  operationAuthority = null,
  careerSnapshotId = null,
  parentArtifactFingerprint = null,
  // Same narrow host-only cleanup capability as pause above.
  allowRevokedExactAuthority = false,
} = {}) {
  const ownerNodeId = boundedToken(nodeId, 300);
  const runToken = parentRunId == null ? null : boundedToken(parentRunId, 300);
  const token = boundedToken(intentId, 64);
  if (!ownerNodeId || !runToken || !token) return { ok: false, reason: 'missing-ownership' };
  const admitted = await withStoredContinuationAuthority(canvasFilePath, {
    nodeId: ownerNodeId, parentRunId: runToken, intentId: token,
    careerSnapshotId, operationAuthority, parentArtifactFingerprint,
  }, async ({ store, intent, filePath }) => {
    const retained = store.intents.filter(row => row.intentId !== intent.intentId);
    try {
      if (retained.length === 0) await removeContinuationSidecar(filePath);
      else await atomicWrite(filePath, { ...store, intents: retained });
      return { ok: true, removed: 1 };
    } catch (error) {
      logger.warn(`[JobContinuation] clear failed: ${error?.message || error}`);
      return { ok: false, removed: 0, reason: 'write-failed' };
    }
  }, { allowRevokedExactAuthority });
  return admitted.admitted ? admitted.value : { ok: false, removed: 0, operationSuperseded: true, reason: admitted.reason };
}

/** Host-only retirement after the exact terminal transaction cleared staging.
 * Parent publications can have rotated during scoring, so they no longer prove
 * obsolete source intents. The durable terminal receipt and its revoked write
 * authority prove that this exact run is finished and cannot publish again.
 */
export async function retireTerminalJobContinuations(canvasFilePath, {
  nodeId, runId, careerSnapshotId, operationAuthority,
} = {}) {
  const authority = jobAnalysisOperationAuthorityReceipt(operationAuthority);
  if (!nodeId || !runId || !careerSnapshotId || !authority) return { ok: false, reason: 'missing-ownership' };
  const admitted = await withCurrentJobAnalysisOperationAuthority({
    canvasFilePath, hubId: nodeId, ...authority, allowRevoked: true,
  }, async record => {
    const receipt = await readLastRunReceipt(record.canvasFilePath, { nodeId });
    if (record.status !== 'revoked' || receipt?.nodeId !== nodeId || receipt?.runId !== runId
      || receipt?.careerSnapshotId !== careerSnapshotId || receipt?.cleanup?.cleared !== true
      || !sameAuthorityReceipt(receipt.operationAuthority, authority)) {
      return { ok: false, reason: 'terminal-receipt-mismatch' };
    }
    const filePath = continuationPath(record.canvasFilePath, nodeId);
    if (!filePath) return { ok: false, reason: 'missing-ownership' };
    return withLock(filePath, async () => {
      const store = await readStore(filePath, nodeId);
      const retained = store.intents.filter(intent => !(intent.parentRunId === runId
        && intent.careerSnapshotId === careerSnapshotId
        && intent.operationAuthority?.revision <= authority.revision));
      const removed = store.intents.length - retained.length;
      try {
        if (removed && retained.length) await atomicWrite(filePath, { ...store, intents: retained });
        else if (removed) await removeContinuationSidecar(filePath);
        return { ok: true, removed };
      } catch (error) {
        logger.warn(`[JobContinuation] terminal retirement failed: ${error?.message || error}`);
        return { ok: false, removed: 0, reason: 'write-failed' };
      }
    });
  });
  return admitted.admitted ? admitted.value : { ok: false, reason: admitted.reason };
}

/**
 * Re-key continuation sidecars after a canvas Save As/Finder rename. Intent
 * identities deliberately exclude the canvas spelling, so their run/node/input
 * proof and live execution leases stay valid; only the path-derived envelope
 * moves. The filesystem adoption transaction calls this before exposing the
 * new path to a renderer.
 */
export async function rebindJobContinuationOwners(oldCanvasFilePath, newCanvasFilePath) {
  // Create-exclusive; on EEXIST the existing file must be byte-identical.
  // Returns true when this call created the file.
  const createOrVerifyFile = async (destination, bytes, mode, directory) => {
    try {
      const handle = await fs.promises.open(destination, 'wx', mode);
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await fsyncDirectory(directory);
      return true;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const existingStat = await fs.promises.lstat(destination);
      if (!existingStat.isFile() || existingStat.isSymbolicLink() || existingStat.size !== bytes.length) {
        throw new Error(existingStat.isFile() && !existingStat.isSymbolicLink() ? 'destination-sidecar-conflict' : 'unsafe-destination');
      }
      const existing = await fs.promises.readFile(destination);
      if (!existing.equals(bytes)) throw new Error('destination-sidecar-conflict');
      return false;
    }
  };
  const oldScope = jobRunPathScopeForCanvas(oldCanvasFilePath);
  const newScope = jobRunPathScopeForCanvas(newCanvasFilePath);
  if (!oldScope || !newScope) return { success: false, reason: 'invalid-canvas-path' };
  if (oldScope.canvasPath === newScope.canvasPath) return { success: true, migratedCount: 0 };
  let names;
  try {
    names = (await fs.promises.readdir(oldScope.dir, { withFileTypes: true }))
      .filter(entry => entry.name.startsWith(`${oldScope.base}.jobs-continuations.${oldScope.canvasHash}.`)
        && /^[\s\S]+\.jobs-continuations\.[a-f0-9]{24}\.[a-f0-9]{24}\.json$/.test(entry.name))
      .map(entry => entry.name);
  } catch (error) {
    return error?.code === 'ENOENT'
      ? { success: true, migratedCount: 0 }
      : { success: false, reason: 'scan-failed' };
  }
  const created = [];
  let sourceDeletionStarted = false;
  try {
    for (const name of names) {
      const ownerHash = name.match(/\.jobs-continuations\.[a-f0-9]{24}\.([a-f0-9]{24})\.json$/)?.[1];
      if (!ownerHash) throw new Error('unsafe-sidecar-name');
      const source = path.join(oldScope.dir, name);
      const destination = path.join(
        newScope.dir,
        `${newScope.base}${name.slice(oldScope.base.length)}`.replace(`.${oldScope.canvasHash}.`, `.${newScope.canvasHash}.`),
      );
      const sourceStat = await fs.promises.lstat(source);
      if (!sourceStat.isFile() || sourceStat.isSymbolicLink() || sourceStat.size > MAX_FILE_BYTES) {
        throw new Error('unsafe-sidecar');
      }
      const bytes = await fs.promises.readFile(source);
      let parsed;
      try { parsed = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('malformed-sidecar'); }
      const nodeId = boundedToken(parsed?.nodeId, 300);
      if (!nodeId || sha(nodeId).slice(0, 24) !== ownerHash || parsed?.version !== VERSION || !Array.isArray(parsed?.intents)
          || parsed.intents.some(intent => !normalizeIntent(intent, nodeId))) {
        throw new Error('sidecar-ownership-mismatch');
      }
      // Analysis artifacts are rewritten first during Save As, including the
      // canvas path embedded in the sealed snapshot. Their byte digest changes
      // by design, so carry each intent forward to the new sealed digest while
      // retaining the same authority receipt. Leaving the old digest here
      // would make every migrated continuation permanently unclaimable.
      const reboundIntents = [];
      // Every intent in one sidecar seals the same current artifact: read and
      // parse it once, not once per intent.
      let currentArtifact = null;
      const readCurrentArtifact = async () => {
        if (currentArtifact) return currentArtifact;
        const artifactPath = getJobAnalysisPaths(newScope.canvasPath, null, nodeId)?.jsonPath;
        const artifactBytes = artifactPath ? await readBoundedNoFollowRegularFile(artifactPath) : null;
        if (!artifactBytes) throw new Error('parent-artifact-unavailable');
        const digest = bytesDigest(artifactBytes);
        let snapshot;
        try { snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(artifactBytes)); } catch { throw new Error('parent-artifact-invalid'); }
        currentArtifact = { digest, snapshot };
        return currentArtifact;
      };
      for (const rawIntent of parsed.intents) {
        const intent = normalizeIntent(rawIntent, nodeId);
        if (!intent) throw new Error('sidecar-ownership-mismatch');
        if (intent.parentArtifactSlot !== 'current') throw new Error('unsupported-parent-artifact-slot');
        const { digest, snapshot } = await readCurrentArtifact();
        const snapshotReceipt = jobAnalysisOperationAuthorityReceipt(snapshot?.operationAuthority ?? snapshot?.snapshotContext?.operationAuthority);
        if (snapshot?.nodeId !== nodeId || snapshot?.sourceHubId !== nodeId
          || snapshot?.runId !== intent.parentRunId || snapshot?.careerSnapshotId !== intent.careerSnapshotId
          || ![intent.parentArtifactPublicationReceipt, ...(intent.parentArtifactUpdates || []).map(update => update.receipt)]
            .some(receipt => sameAuthorityReceipt(snapshotReceipt, receipt))) {
          throw new Error('parent-artifact-mismatch');
        }
        const identity = persistedIdentity({ ...intent, parentArtifactFingerprint: digest });
        reboundIntents.push({
          ...intent,
          ...identity,
          intentId: intentIdFor(identity),
          parentArtifactFingerprint: digest,
          parentArtifactPublicationReceipt: snapshotReceipt,
          parentArtifactUpdates: [],
        });
      }
      if (new Set(reboundIntents.map(intent => intent.intentId)).size !== reboundIntents.length) {
        throw new Error('rebound-intent-collision');
      }
      const reboundBytes = Buffer.from(`${JSON.stringify({ ...parsed, intents: reboundIntents })}\n`, 'utf8');
      if (reboundBytes.length > MAX_FILE_BYTES) throw new Error('sidecar-too-large');
      // Carry every referenced, verifiable result payload first: the new
      // sidecar must never reference a payload that is not yet durable.
      const referencedKeys = new Set(parsed.intents
        .map(intent => normalizeIntent(intent, nodeId)?.terminalResult)
        .filter(terminal => terminal?.external === true)
        .map(terminal => `${terminal.resultKey}:${terminal.resultBytes}`));
      for (const entry of referencedKeys) {
        const [key, size] = entry.split(':');
        const payloadBytes = await readBoundedPayloadBytes(resultPayloadPath(source, key), Number(size));
        // An unreadable payload is already an unreplayable result; do not let it block Save As.
        if (!payloadBytes || bytesDigest(payloadBytes) !== key) continue;
        const payloadDestination = resultPayloadPath(destination, key);
        if (await createOrVerifyFile(payloadDestination, payloadBytes, sourceStat.mode & 0o777, newScope.dir)) {
          created.push(payloadDestination);
        }
      }
      if (await createOrVerifyFile(destination, reboundBytes, sourceStat.mode & 0o777, newScope.dir)) {
        created.push(destination);
      }
    }
    for (const name of names) {
      sourceDeletionStarted = true;
      const sourceSidecar = path.join(oldScope.dir, name);
      const oldPayloads = await listResultPayloads(sourceSidecar);
      await fs.promises.unlink(sourceSidecar);
      for (const payload of oldPayloads) {
        await fs.promises.unlink(path.join(oldScope.dir, payload.name)).catch(error => {
          if (error?.code !== 'ENOENT') throw error;
        });
      }
    }
    await fsyncDirectory(oldScope.dir);
    return { success: true, migratedCount: names.length };
  } catch (error) {
    // Once any old entry was removed, the already-durable destinations are the
    // only exact copy. Keep them for an idempotent journal replay instead of
    // turning a late unlink/fsync error into data loss.
    if (!sourceDeletionStarted) await Promise.all(created.map(filePath => fs.promises.unlink(filePath).catch(() => {})));
    logger.warn(`[JobContinuation] recovery owner rebind failed: ${error?.message || error}`);
    return { success: false, reason: error?.message === 'destination-sidecar-conflict' ? 'destination-conflict' : 'migration-failed' };
  }
}

export function __jobContinuationPathForTests(canvasFilePath, nodeId) {
  return continuationPath(canvasFilePath, nodeId);
}
