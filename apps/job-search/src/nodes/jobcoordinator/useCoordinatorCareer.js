/**
 * The Coordinator's one career-data input: files dropped on the Coordinator are
 * compiled into one immutable career snapshot, saved as `data.career`, and
 * copied onto every member Job Search (see shared/src/utils/jobCoordinatorCareer.js
 * for the copy rule and the record of replaced member career data).
 *
 * One drop is the whole career data (every file in that one gesture). A later
 * drop replaces it; the replaced snapshot stays in the career store and is
 * recorded in `data.careerReplaced`. During a search the drop is held as
 * `career.pendingReplacement` and applied when the search ends.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@xyflow/react';
import { EventLogger } from '../../../../../shared/src/utils/EventLogger';
import {
  buildMemberCareerCopyClearPatch,
  CAREER_SOURCE_CHECK_DEBOUNCE_MS,
  approvedCareerAfterCompile,
  careerBindingBeforeRecompile,
  careerChangeReasonText,
  careerSourcesOf,
  careerChangeRefusal,
  decideCareerSourceChange,
  resolveCareerSources,
  coordinatorCareerOf,
  ownCareerMembers,
  coordinatorCareerState,
  planCoordinatorCareer,
} from '../../../../../shared/src/utils/jobCoordinatorCareer';
import {
  approveCareerImportCompilation,
  beginCareerImportCompilation,
  failCareerImportCompilation,
} from '../../../../../shared/src/utils/jobCareerCompilationReceipt';
import { createJobCareerImportCapability } from '../../../../../shared/src/utils/jobCareerImportCapability';
import { createManualAiRunId } from '../../../../../shared/src/utils/jobSearchRunPrep';
import { CAREER_TEXT_ONLY_MESSAGE } from '../../../../../shared/src/utils/careerTextFiles';
import { buildCareerReplacementPatch, holdCareerReplacementPatch, planCoordinatorCareerDrop } from '../../../../../shared/src/utils/jobCoordinatorCareerDrop';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';

const FIELD = '\u0001';
const ROW = '\u0002';
const fileNameOf = path => (typeof path === 'string' ? path.split(/[\\/]/).pop() || '' : '');

export function buildResumeSummary(profile) {
  if (!profile || typeof profile !== 'object') return '';
  const skills = Array.isArray(profile.skills) ? profile.skills.slice(0, 3).join(', ') : '';
  return `${skills}${profile.experience_years ? `${skills ? ' · ' : ''}${profile.experience_years}y exp` : ''}`.trim();
}

export function useCoordinatorCareer({
  id, data, getNode, getNodes, getEdges, updateGlobal, moduleRunQueue, addToast, isRunning, hasSavedRun, memberLabelOf,
}) {
  const compileTokenRef = useRef(null);
  // The content fingerprint the compile in flight reads, so a newer edit can supersede it.
  const inFlightFingerprintRef = useRef(null);
  const [compilingHere, setCompilingHere] = useState(false);

  // Primitive key of what the copy rule reads, so the reconcile runs only on a real change.
  const membersKey = useStore(useCallback((state) => ownCareerMembers(id, state.nodes, state.edges).map((memberId) => {
    const member = state.nodeLookup?.get?.(memberId)?.data || state.nodes.find(node => node.id === memberId)?.data || {};
    return [memberId, member.careerSnapshotId || '', member.careerImportGeneration || '', member.careerImportCompilation?.status || '',
      member.careerFromCoordinatorId || '', member.hubState || '', member.locked ? 1 : 0].join(FIELD);
  }).join(ROW), [id]));
  const career = data.career;
  const careerKey = [career === undefined ? 'absent' : career === null ? 'null' : career.status, career?.snapshotId || '', career?.generation || '', data.hubState || ''].join(FIELD);

  // Keep every member on the Coordinator's career data, and take one from the members when the Coordinator has none.
  useEffect(() => {
    if (isJobWorkflowDeletionPending(id)) return;
    const nodes = getNodes();
    const edges = getEdges();
    const coordinatorData = getNode(id)?.data;
    if (!coordinatorData) return;
    const memberIds = ownCareerMembers(id, nodes, edges);
    const plan = planCoordinatorCareer({
      coordinatorId: id,
      coordinatorData,
      members: memberIds.map(memberId => ({ memberId, data: getNode(memberId)?.data || {}, busy: isJobWorkflowDeletionPending(memberId) })),
    });
    if (plan.coordinatorPatch) updateGlobal(id, plan.coordinatorPatch);
    for (const [memberId, patch] of Object.entries(plan.memberPatches)) updateGlobal(memberId, patch);
    const copied = Object.keys(plan.memberPatches).length;
    if (plan.adoptedFromMemberId || copied > 0 || plan.skippedBusy.length > 0) {
      EventLogger.log(`[JobCoordinator][${id}] Career data: ${plan.adoptedFromMemberId ? `taken from member ${plan.adoptedFromMemberId}; ` : ''}copied to ${copied} member(s)`
        + `${plan.replaced.length ? `; replaced different career data on ${plan.replaced.map(entry => `${entry.memberId} (${entry.replacedSnapshotId.slice(0, 12)})`).join(', ')}` : ''}`
        + `${plan.skippedBusy.length ? `; not yet copied to busy member(s) ${plan.skippedBusy.join(', ')}` : ''}`);
    }
    if (plan.replaced.length > 0) {
      const names = [...new Set(plan.replaced.map(entry => memberLabelOf(entry.memberId)))];
      addToast({
        title: 'Career data replaced',
        description: `${names.join(', ')}: own career data replaced by this Coordinator's.`,
        type: 'info',
        duration: 0,
        dedupeKey: `coordinator-career-replaced:${id}:${plan.replaced.map(entry => entry.memberId).join(',')}`,
      });
    }
  }, [addToast, careerKey, getEdges, getNode, getNodes, id, memberLabelOf, membersKey, updateGlobal]);

  const compile = useCallback(async ({ filePaths, generation, receipt, previousSnapshotId = null }) => {
    const token = Symbol('coordinator-career-compile');
    compileTokenRef.current = token;
    setCompilingHere(true);
    // updateGlobal goes through React state, so until the next render getNode still shows the career the
    // caller just replaced. That prior generation is not a supersede; only another generation is.
    const priorGeneration = getNode(id)?.data?.career?.generation;
    let loggedStale = false;
    const generationSuperseded = () => {
      const liveGeneration = getNode(id)?.data?.career?.generation;
      const isSuperseded = liveGeneration !== generation && liveGeneration !== priorGeneration;
      if (isSuperseded && !loggedStale) {
        loggedStale = true;
        EventLogger.log(`[JobCoordinator][${id}] Career compilation stopped: superseded, cleared or deleted`);
      }
      return isSuperseded;
    };
    const stale = () => compileTokenRef.current !== token || !getNode(id) || isJobWorkflowDeletionPending(id)
      || generationSuperseded();
    let lease = null;
    try {
      lease = await moduleRunQueue.acquireModuleRun({
        nodeId: id, kind: 'jobsearch', lane: 'job-search', label: 'Compiling career files',
        onStart: () => { if (stale()) throw new Error('Career compilation cancelled'); },
      });
      if (stale()) return;
      if (!window.electronAPI?.parseCareerData) throw new Error('Career-file processing is unavailable.');
      // The content fingerprint of exactly these files, taken before the compile reads them: a later
      // edit (even one made while this compiles) then reads as a change and recompiles.
      let inputFingerprint = null;
      try {
        inputFingerprint = (await window.electronAPI?.fingerprintCareerInputs?.({ filePaths }))?.inputFingerprint || null;
      } catch (error) {
        EventLogger.log(`[JobCoordinator][${id}] Career source fingerprint unavailable: ${error?.message || error}`);
      }
      if (stale()) return;
      inFlightFingerprintRef.current = inputFingerprint;
      EventLogger.log(`[JobCoordinator][${id}] Compiling ${filePaths.length} career file(s)${previousSnapshotId ? ` incrementally from ${previousSnapshotId.slice(0, 12)}` : ''}`);
      // A recompile after a source edit passes the current compilation, so unchanged pages are reused.
      const result = await window.electronAPI.parseCareerData({
        filePaths, nodeId: id, manualAiRunId: receipt.manualAiRunId, importModule: 'job-search',
        ...(previousSnapshotId ? { previousSnapshotId } : {}),
      });
      if (stale()) return;
      if (!result?.success) throw new Error(result?.error || 'Failed to parse career files');
      const approved = approveCareerImportCompilation(receipt, {
        generation, attemptId: receipt.attemptId, careerSnapshotId: result.careerSnapshotId, profileFingerprint: String(result.fingerprint || ''),
      });
      if (!approved) throw new Error('The career compiler did not return an approved snapshot id.');
      let profileUnchanged = false;
      updateGlobal(id, (node) => {
        const current = node?.data?.career;
        if (current?.generation !== generation || current?.compilation?.attemptId !== receipt.attemptId) return null;
        // An unchanged profile keeps the binding the members already carry: nothing re-prepares or re-scores.
        const next = approvedCareerAfterCompile(current, { approved, result, inputFingerprint, previousSnapshotId });
        profileUnchanged = next.lastCompile.profileUnchanged;
        return { career: next };
      });
      const reuse = result.reuse || null;
      EventLogger.log(`[JobCoordinator][${id}] Career snapshot compiled ${approved.careerSnapshotId.slice(0, 12)}${profileUnchanged ? ' with an unchanged profile: kept the current binding, scores kept' : ''}`
        + `${reuse?.cached ? ' (already compiled)' : reuse ? ` (${reuse.incremental ? 'incremental' : 'full'}: ${reuse.recompiledPages || 0} page(s) recompiled, ${reuse.reusedPages || 0} reused)` : ''}`);
      // The compile's AI hand-off journal is finished; retiring it is housekeeping.
      Promise.resolve(window.electronAPI?.completeNonApiAiRun?.(receipt.manualAiRunId)).catch((error) => {
        EventLogger.log(`[JobCoordinator][${id}] Career compile hand-off cleanup failed: ${error?.message || error}`);
      });
      addToast(profileUnchanged
        ? { title: 'Career files recompiled', description: 'Profile unchanged; scores kept.', type: 'info' }
        : { title: 'Career files ready', type: 'info' });
    } catch (error) {
      if (stale()) return;
      const message = error?.message || 'Failed to parse career files';
      EventLogger.error(`[JobCoordinator][${id}] Career compilation failed:`, error);
      updateGlobal(id, (node) => {
        const current = node?.data?.career;
        if (current?.generation !== generation || current?.compilation?.attemptId !== receipt.attemptId) return null;
        const failed = failCareerImportCompilation(current.compilation, { generation, attemptId: receipt.attemptId, error: message });
        return { career: { ...current, status: 'failed', error: message, ...(failed ? { compilation: failed } : {}) } };
      });
    } finally {
      lease?.release();
      if (compileTokenRef.current === token) {
        compileTokenRef.current = null;
        inFlightFingerprintRef.current = null;
        setCompilingHere(false);
      }
    }
  }, [addToast, getNode, id, moduleRunQueue, updateGlobal]);

  // Replace the career data with one drop's files (every file in that one gesture).
  const applyReplacement = useCallback((replacement, trigger) => {
    const live = getNode(id)?.data || {};
    const previous = live.career || null;
    if (compileTokenRef.current) {
      compileTokenRef.current = null;
      setCompilingHere(false);
      window.electronAPI?.cancelNodeTask?.(id, 'career-files-replaced');
    }
    const generation = createJobCareerImportCapability(id);
    const receipt = beginCareerImportCompilation({ generation, manualAiRunId: createManualAiRunId(id) });
    updateGlobal(id, buildCareerReplacementPatch(live, replacement, { generation, compilation: receipt, trigger }));
    EventLogger.log(`[JobCoordinator][${id}] Career drop ${previous ? `replaces ${previous.snapshotId ? previous.snapshotId.slice(0, 12) : `a ${previous.status || 'saved'} career record`}` : 'accepted'}: ${replacement.filePaths.length} file(s) (${trigger})`);
    void compile({ filePaths: replacement.filePaths, generation, receipt });
  }, [compile, getNode, id, updateGlobal]);

  const acceptCareerFiles = useCallback((paths, names = [], { sourceNodeIds = [] } = {}) => {
    const live = getNode(id)?.data || {};
    const plan = planCoordinatorCareerDrop({ data: live, paths, names, sourceNodeIds, isRunning, hasSavedRun });
    if (plan.action === 'refuse-locked') {
      addToast({ title: 'Career data not changed', description: 'Unlock this Coordinator to change its career data.', type: 'info' });
      return false;
    }
    if (plan.action === 'refuse-text') {
      // The text rule covers the whole drop: one non-text file refuses it, and the current career data stays.
      addToast({
        title: 'Only .txt or .md files',
        description: plan.refused.length > 0 ? `${plan.refused.slice(0, 3).join(', ')} ${plan.refused.length === 1 ? 'is' : 'are'} not a .txt or .md file. ${CAREER_TEXT_ONLY_MESSAGE}` : CAREER_TEXT_ONLY_MESSAGE,
        type: 'error',
      });
      return false;
    }
    if (plan.action === 'hold') {
      // A search holds the career data: the drop waits on the card and applies when the search ends.
      updateGlobal(id, node => holdCareerReplacementPatch(node?.data, plan.replacement));
      EventLogger.log(`[JobCoordinator][${id}] Career drop held until the search ends: ${plan.replacement.filePaths.length} file(s)`);
      addToast({ title: 'Career files saved for later', description: 'Applies when the search ends.', type: 'info' });
      return true;
    }
    applyReplacement(plan.replacement, 'drop');
    return true;
  }, [addToast, applyReplacement, getNode, hasSavedRun, id, isRunning, updateGlobal]);

  /** Continue (after a restart) or retry the saved compile of the same files. */
  const retryCompile = useCallback(() => {
    const current = getNode(id)?.data?.career;
    if (!current || !['compiling', 'failed'].includes(current.status) || compileTokenRef.current) return;
    const paths = Array.isArray(current.filePaths) ? current.filePaths : [];
    if (paths.length === 0) return;
    // A restart keeps the saved attempt and its hand-off run, so the compile continues where it stopped.
    const receipt = current.status === 'compiling' && current.compilation?.status === 'compiling'
      ? current.compilation
      : beginCareerImportCompilation({ generation: current.generation, manualAiRunId: current.compilation?.manualAiRunId || createManualAiRunId(id) });
    updateGlobal(id, { career: { ...current, status: 'compiling', error: null, compilation: receipt } });
    void compile({ filePaths: paths, generation: current.generation, receipt });
  }, [compile, getNode, id, updateGlobal]);

  const clearCareer = useCallback(() => {
    const live = getNode(id)?.data || {};
    const refusal = careerChangeRefusal({ data: live, isRunning, hasSavedRun });
    if (refusal) {
      addToast({ title: 'Career data not cleared', description: refusal, type: 'info' });
      return;
    }
    const previous = live.career;
    if (compileTokenRef.current) {
      compileTokenRef.current = null;
      setCompilingHere(false);
      window.electronAPI?.cancelNodeTask?.(id, 'career-files-cleared');
    }
    updateGlobal(id, { career: null });
    // Members drop their copy with it, so no member keeps searching with career data the Coordinator no longer has.
    const nodes = getNodes();
    const edges = getEdges();
    let cleared = 0;
    for (const memberId of ownCareerMembers(id, nodes, edges)) {
      const member = getNode(memberId)?.data || {};
      const isCopy = member.careerFromCoordinatorId === id
        || (previous?.snapshotId && member.careerSnapshotId === previous.snapshotId);
      if (!isCopy) continue;
      updateGlobal(memberId, buildMemberCareerCopyClearPatch(id));
      cleared += 1;
    }
    EventLogger.log(`[JobCoordinator][${id}] User cleared career data${previous?.snapshotId ? ` ${previous.snapshotId.slice(0, 12)}` : ''}; cleared ${cleared} member copy(ies)`);
  }, [addToast, getEdges, getNode, getNodes, hasSavedRun, id, isRunning, updateGlobal]);

  // ── Career-source changes ─────────────────────────────────────────────
  // A dropped file edited on disk, a canvas document removed or pointed at another
  // file, or a file deleted: recompile the remaining sources (same compile as a drop),
  // and the members' copies follow the new snapshot. While a search holds the
  // career data (active, paused, or saved for Resume) the change is saved as
  // `career.pendingChange` and applied when that ends; it is never dropped.
  const checkingRef = useRef(false);
  const recheckRef = useRef(null);
  const lockedForChange = !!careerChangeRefusal({ data, isRunning, hasSavedRun }) && !data.locked;
  const lockedRef = useRef(lockedForChange);
  useEffect(() => { lockedRef.current = lockedForChange; }, [lockedForChange]);

  const startRecompile = useCallback((current, decision, trigger, { superseded = false } = {}) => {
    const generation = createJobCareerImportCapability(id);
    const receipt = beginCareerImportCompilation({ generation, manualAiRunId: createManualAiRunId(id) });
    // Named on the card: the sources this recompile leaves out because they were deleted or removed.
    const removedSources = careerSourcesOf(current)
      .filter(old => !decision.filePaths.includes(old.filePath) && !(old.nodeId && decision.sources.some(source => source.nodeId === old.nodeId)))
      .map(old => ({ name: fileNameOf(old.filePath), at: Date.now() }));
    updateGlobal(id, {
      career: {
        ...current, status: 'compiling', error: null, generation, compilation: receipt,
        filePaths: decision.filePaths, fileNames: decision.filePaths.map(fileNameOf), sources: decision.sources,
        pendingChange: null, sourcesMissing: null, removedSources,
        previousBinding: careerBindingBeforeRecompile(current),
        ...(superseded ? { supersededCompiles: (Number(current.supersededCompiles) || 0) + 1 } : {}),
        lastChange: { at: Date.now(), trigger, reasons: decision.reasons },
      },
    });
    EventLogger.log(`[JobCoordinator][${id}] Career sources changed (${careerChangeReasonText(decision.reasons)}; trigger ${trigger}): recompiling ${decision.filePaths.length} file(s)`);
    // Same sources in the same order: the compiler reuses every unchanged page of the current snapshot.
    void compile({ filePaths: decision.filePaths, generation, receipt, previousSnapshotId: careerBindingBeforeRecompile(current)?.snapshotId || current.snapshotId || null });
  }, [compile, id, updateGlobal]);

  const checkSources = useCallback(async (trigger) => {
    if (checkingRef.current) { recheckRef.current = trigger; return; }
    checkingRef.current = true;
    try {
      const live = getNode(id)?.data;
      const current = live?.career;
      // A compile this session runs can be superseded by a newer edit; any other compiling record waits for Continue.
      const token = current?.status === 'compiling' ? compileTokenRef.current : null;
      if (!current || live.locked) return;
      if (!token && (!['approved', 'failed'].includes(current.status) || compileTokenRef.current)) return;
      // A held drop replaces every source when it applies; edits to the old sources no longer matter.
      if (current.pendingReplacement) return;
      if (isJobWorkflowDeletionPending(id)) return;
      const resolved = resolveCareerSources(current, getNodes());
      let fingerprint = { inputFingerprint: null, missing: [] };
      if (resolved.filePaths.length > 0) {
        if (!window.electronAPI?.fingerprintCareerInputs) return;
        try { fingerprint = await window.electronAPI.fingerprintCareerInputs({ filePaths: resolved.filePaths }); } catch (error) {
          EventLogger.log(`[JobCoordinator][${id}] Career source check failed (${trigger}): ${error?.message || error}`);
          return;
        }
      }
      const after = getNode(id)?.data?.career;
      if (!after || after.generation !== current.generation || compileTokenRef.current !== token) return;
      if (token) {
        // Compare with what the compile in flight reads; only a newer version supersedes it.
        const inFlight = inFlightFingerprintRef.current;
        if (!inFlight) return;
        const newer = decideCareerSourceChange({ career: { ...after, inputFingerprint: inFlight }, resolved, fingerprint });
        if (newer.action !== 'recompile') return;
        // Abort it through its signal and keep nothing from it; compile once from the latest content.
        compileTokenRef.current = null;
        inFlightFingerprintRef.current = null;
        setCompilingHere(false);
        window.electronAPI?.cancelNodeTask?.(id, 'career-source-superseded', after.compilation?.manualAiRunId ? [after.compilation.manualAiRunId] : []);
        EventLogger.log(`[JobCoordinator][${id}] Career compile superseded by a newer edit (${careerChangeReasonText(newer.reasons)}); compiling the latest version`);
        startRecompile(after, newer, trigger, { superseded: true });
        return;
      }
      const decision = decideCareerSourceChange({ career: after, resolved, fingerprint });
      if (decision.action === 'baseline') {
        updateGlobal(id, node => (node?.data?.career?.generation === current.generation
          ? { career: { ...node.data.career, inputFingerprint: decision.inputFingerprint } } : null));
        return;
      }
      if (decision.action === 'none') {
        // A change saved earlier that has since been undone needs no compile.
        if (after.pendingChange || after.sourcesMissing) updateGlobal(id, { career: { ...after, pendingChange: null, sourcesMissing: null } });
        return;
      }
      if (decision.action === 'all-missing' && lockedRef.current) {
        // A saved search keeps the career data it started with; the missing sources are shown after it ends.
        updateGlobal(id, { career: { ...after, pendingChange: { at: after.pendingChange?.at || Date.now(), reasons: decision.reasons, trigger } } });
        return;
      }
      if (decision.action === 'all-missing') {
        if (after.pendingChange) updateGlobal(id, { career: { ...after, pendingChange: null } });
        if (!after.sourcesMissing) {
          EventLogger.log(`[JobCoordinator][${id}] Every career source is missing (${careerChangeReasonText(decision.reasons)}); runs are refused until new career files are dropped`);
          updateGlobal(id, { career: { ...after, pendingChange: null, sourcesMissing: { at: Date.now(), reasons: decision.reasons }, lastChange: { at: Date.now(), trigger, reasons: decision.reasons } } });
        }
        return;
      }
      if (lockedRef.current) {
        if (!after.pendingChange) {
          EventLogger.log(`[JobCoordinator][${id}] Career sources changed (${decision.reasons.join(', ')}) during a search; recompile waits until it ends`);
        }
        updateGlobal(id, { career: { ...after, pendingChange: { at: after.pendingChange?.at || Date.now(), reasons: decision.reasons, trigger } } });
        return;
      }
      startRecompile(after, decision, trigger);
    } finally {
      checkingRef.current = false;
      const again = recheckRef.current;
      recheckRef.current = null;
      if (again) void checkSources(again);
    }
  }, [getNode, getNodes, id, startRecompile, updateGlobal]);

  // Watch every source file; a burst of saves settles before one check.
  const watchKey = useMemo(() => (career && (['approved', 'failed'].includes(career.status) || (career.status === 'compiling' && compilingHere))
    ? (Array.isArray(career.filePaths) ? career.filePaths : []).join('\n') : ''), [career, compilingHere]);
  useEffect(() => {
    if (!watchKey || !window.electronAPI?.startFileWatch || !window.electronAPI?.onFileChanged) return undefined;
    const paths = watchKey.split('\n');
    let timer = null;
    for (const path of paths) void Promise.resolve(window.electronAPI.startFileWatch(path)).catch(() => {});
    const remove = window.electronAPI.onFileChanged((changedPath) => {
      if (!paths.includes(changedPath)) return;
      clearTimeout(timer);
      timer = setTimeout(() => { void checkSources('file-changed'); }, CAREER_SOURCE_CHECK_DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      remove?.();
      for (const path of paths) void Promise.resolve(window.electronAPI.stopFileWatch?.(path)).catch(() => {});
    };
  }, [checkSources, watchKey]);

  // A canvas document a source came from was removed or now points at another file.
  const sourceNodesKey = useStore(useCallback((state) => {
    const record = state.nodeLookup?.get?.(id)?.data?.career || state.nodes.find(node => node.id === id)?.data?.career;
    const nodeIds = (Array.isArray(record?.sources) ? record.sources : []).map(source => source?.nodeId).filter(Boolean);
    return nodeIds.map((nodeId) => {
      const node = state.nodeLookup?.get?.(nodeId) || state.nodes.find(entry => entry.id === nodeId);
      return `${nodeId}${FIELD}${node?.type === 'document' ? node.data?.filePath || '' : ''}`;
    }).join(ROW);
  }, [id]));
  useEffect(() => {
    if (!sourceNodesKey) return undefined;
    const timer = setTimeout(() => { void checkSources('document-changed'); }, CAREER_SOURCE_CHECK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [checkSources, sourceNodesKey]);

  // Files edited while the app was closed, or in another app: check on open and when the window regains focus.
  useEffect(() => {
    const timer = setTimeout(() => { void checkSources('opened'); }, CAREER_SOURCE_CHECK_DEBOUNCE_MS);
    const onFocus = () => { void checkSources('focus'); };
    window.addEventListener?.('focus', onFocus);
    return () => { clearTimeout(timer); window.removeEventListener?.('focus', onFocus); };
  }, [checkSources]);

  // Unlocking the card looks again: a change made while it was locked is not skipped.
  const lockedCard = !!data.locked;
  useEffect(() => {
    if (lockedCard) return undefined;
    const timer = setTimeout(() => { void checkSources('unlocked'); }, CAREER_SOURCE_CHECK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [checkSources, lockedCard]);

  // A change held during a search is applied once the search no longer holds the career data.
  const pendingAt = career?.pendingChange?.at || null;
  useEffect(() => {
    if (!pendingAt || lockedForChange) return undefined;
    const timer = setTimeout(() => { void checkSources('pending-change'); }, 0);
    return () => clearTimeout(timer);
  }, [checkSources, lockedForChange, pendingAt]);

  // A drop held during a search replaces the career data once the search no longer holds it.
  const pendingReplacementAt = career?.pendingReplacement?.at || null;
  useEffect(() => {
    if (!pendingReplacementAt || lockedForChange || data.locked) return undefined;
    const timer = setTimeout(() => {
      const held = getNode(id)?.data?.career?.pendingReplacement;
      if (!held || lockedRef.current || !Array.isArray(held.filePaths) || held.filePaths.length === 0) return;
      applyReplacement({
        filePaths: held.filePaths,
        fileNames: held.filePaths.map(fileNameOf),
        sources: Array.isArray(held.sources) ? held.sources : held.filePaths.map(filePath => ({ filePath, nodeId: null })),
      }, 'pending-drop');
    }, 0);
    return () => clearTimeout(timer);
  }, [applyReplacement, data.locked, getNode, id, lockedForChange, pendingReplacementAt]);

  const dismissReplacedNote = useCallback(() => updateGlobal(id, { careerNoteDismissedAt: Date.now() }), [id, updateGlobal]);

  const state = coordinatorCareerState(data);
  return {
    state,
    career: coordinatorCareerOf(data),
    record: data.career || null,
    // A compile saved as running that this session did not start stopped when the app closed.
    interrupted: state === 'compiling' && !compilingHere,
    acceptCareerFiles,
    retryCompile,
    clearCareer,
    dismissReplacedNote,
  };
}
