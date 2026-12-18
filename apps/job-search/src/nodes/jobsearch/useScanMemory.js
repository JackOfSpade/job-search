// Publishes a Job Search card's scan entries to the shared scan memory and adopts newer ones.
import { useEffect, useMemo, useRef } from 'react';
import { adoptAiDraft, adoptEntries, adoptRoleLock, aiDraftAdoptionKey, passScanKeys, publishEntries, roleLockAdoptionKey } from './scanMemoryCard.js';

const IDLE_STATES = new Set([undefined, null, '', 'empty', 'done', 'error']);

/** A card mid-run is never adopted into. */
export const isScanMemoryRunning = data => !IDLE_STATES.has(data?.hubState);

const log = (message, error) => {
  try { console.warn(`[ScanMemory] ${message}`, error?.message || error || ''); } catch { /* ignore */ }
};

/**
 * Publish (when `publish`) then adopt for one card. Never throws. Adoption is applied through
 * updateGlobal against the live node, so a stale read cannot overwrite newer data.
 */
export async function syncScanMemory({ canvasFilePath, nodeId, getNode, updateGlobal, api, publish = true, adoptRoles = false, careerSnapshotId } = {}) {
  const store = api || (typeof window !== 'undefined' ? window.electronAPI : null);
  if (!canvasFilePath || !store?.jobScanMemory) return false;
  try {
    const data = getNode(nodeId)?.data;
    if (!data) return false;
    if (publish) {
      const entries = publishEntries(data);
      if (Object.keys(entries).length > 0) await store.jobScanMemory({ canvasFilePath, op: 'save', entries });
    }
    let current = getNode(nodeId)?.data;
    let rolePatch = null;
    let lockEntries = {};
    let draftEntries = {};
    let draftPatch = null;
    if (adoptRoles && current && !isScanMemoryRunning(current)) {
      const draftKey = aiDraftAdoptionKey(current, careerSnapshotId);
      if (draftKey) {
        const loadedDraft = await store.jobScanMemory({ canvasFilePath, op: 'load', keys: [draftKey] });
        draftEntries = loadedDraft?.entries || {};
        draftPatch = adoptAiDraft(current, draftEntries, careerSnapshotId);
        if (draftPatch) current = { ...current, ...draftPatch };
      }
      const lockKey = roleLockAdoptionKey(current, careerSnapshotId);
      if (lockKey) {
        const loadedLock = await store.jobScanMemory({ canvasFilePath, op: 'load', keys: [lockKey] });
        lockEntries = loadedLock?.entries || {};
        rolePatch = adoptRoleLock(current, lockEntries, careerSnapshotId);
        if (rolePatch) current = { ...current, ...rolePatch };
      }
    }
    const keys = passScanKeys(current).map(k => k.key);
    if (keys.length === 0) {
      if (!rolePatch && !draftPatch) return false;
      updateGlobal(nodeId, (node) => {
        const live = node?.data ?? getNode(nodeId)?.data;
        if (!live || isScanMemoryRunning(live)) return null;
        const liveDraft = adoptAiDraft(live, draftEntries, careerSnapshotId);
        const withDraft = liveDraft ? { ...live, ...liveDraft } : live;
        const liveLock = adoptRoleLock(withDraft, lockEntries, careerSnapshotId);
        return liveDraft || liveLock ? { ...(liveDraft || {}), ...(liveLock || {}) } : null;
      });
      return true;
    }
    const loaded = await store.jobScanMemory({ canvasFilePath, op: 'load', keys });
    const entries = loaded?.entries;
    if (!entries || typeof entries !== 'object') return false;
    let applied = false;
    updateGlobal(nodeId, (node) => {
      const live = node?.data ?? getNode(nodeId)?.data;
      if (!live || isScanMemoryRunning(live)) return null;
      const liveDraft = adoptRoles ? adoptAiDraft(live, draftEntries, careerSnapshotId) : null;
      const withDraft = liveDraft ? { ...live, ...liveDraft } : live;
      const liveRole = adoptRoles ? adoptRoleLock(withDraft, lockEntries, careerSnapshotId) : null;
      const base = liveRole ? { ...withDraft, ...liveRole } : withDraft;
      const patch = adoptEntries(base, entries);
      applied = !!(patch || liveRole || liveDraft);
      return liveRole || patch || liveDraft ? { ...(liveDraft || {}), ...(liveRole || {}), ...(patch || {}) } : null;
    });
    return applied;
  } catch (error) {
    log('sync failed', error);
    return false;
  }
}

/** Adopt only, awaited before a run computes its window or queries. */
export const adoptScanMemory = args => syncScanMemory({ ...args, publish: false, adoptRoles: true });

export function useScanMemory({ canvasFilePath, nodeId, data, getNode, updateGlobal }) {
  const lastSig = useRef('');
  const running = isScanMemoryRunning(data);
  const sig = useMemo(() => {
    if (running) return '';
    try {
      return JSON.stringify([canvasFilePath, publishEntries(data), passScanKeys(data).map(k => k.key)]);
    } catch { return ''; }
  }, [running, canvasFilePath, data]);
  useEffect(() => {
    if (!sig || sig === lastSig.current) return;
    lastSig.current = sig;
    syncScanMemory({ canvasFilePath, nodeId, getNode, updateGlobal });
  }, [sig, canvasFilePath, nodeId, getNode, updateGlobal]);
}
