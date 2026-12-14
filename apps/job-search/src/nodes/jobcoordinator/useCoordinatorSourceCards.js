/**
 * The Coordinator's source cards: one per platform the run uses, spawned around
 * the Coordinator card with data.hubId = the Coordinator's id, so the existing
 * card and its Solve protocol work unchanged. Mirrors a Job Search card's
 * ensureSourceCards / ensureBlockedSourceCards.
 */
import { useCallback } from 'react';
import { useReactFlow } from '@xyflow/react';
import { JOB_SOURCE_BY_ID } from '../../../../../shared/src/utils/constants';
import { fitViewDuration } from '../../../../../shared/src/utils/layoutGeometry';
import { isJobSourceWarningGating } from '../../../../../shared/src/utils/jobSourceWarningPolicy';
import { buildSourceCardElements, COORDINATOR_CARD_SIZE, SOURCE_CARD_NOMINAL_SIZE } from './spawnCards';
import { restingRunCardIds, staleFinishedRunCardIds } from './finishedRunCards';

const EDGE_COLOR = 'rgba(96,165,250,0.5)';

export function useCoordinatorSourceCards({ id, addElementsGlobally, jobRunIdRef }) {
  const { getNode, getNodes, addNodes, addEdges, deleteElements, fitView } = useReactFlow();

  const cardsOfThisCoordinator = useCallback(
    () => getNodes().filter(node => node.type === 'jobsourcecard' && node.data?.hubId === id),
    [getNodes, id],
  );

  const spawn = useCallback((items, excludeIds = []) => {
    if (items.length === 0) return 0;
    const excluded = new Set(excludeIds);
    const kept = cardsOfThisCoordinator().filter(node => !excluded.has(node.id));
    const existingRects = kept.map(node => ({
      x: node.position?.x ?? 0,
      y: node.position?.y ?? 0,
      width: node.measured?.width ?? node.width ?? SOURCE_CARD_NOMINAL_SIZE.width,
      height: node.measured?.height ?? node.height ?? SOURCE_CARD_NOMINAL_SIZE.height,
    }));
    const { nodes, edges, total } = buildSourceCardElements({
      hubId: id,
      hubPosition: getNode(id)?.position,
      hubSize: COORDINATOR_CARD_SIZE,
      existingCount: kept.length,
      existingRects,
      items,
      edgeColor: EDGE_COLOR,
    });
    if (addElementsGlobally) addElementsGlobally(id, nodes, edges, 'sibling');
    else { addNodes(nodes); addEdges(edges); }
    return total;
  }, [addEdges, addElementsGlobally, addNodes, cardsOfThisCoordinator, getNode, id]);

  /** Exactly the run's platforms get a card: stale ones go, missing ones are added. */
  const ensureSourceCards = useCallback(({ sourceIds, frameSourceCards = true }) => {
    const existing = cardsOfThisCoordinator();
    const allowed = new Set(sourceIds);
    const stale = existing.filter(node => !allowed.has(node.data?.sourceId));
    if (stale.length > 0) deleteElements({ nodes: stale.map(node => ({ id: node.id })) });
    const present = new Set(existing.filter(node => allowed.has(node.data?.sourceId)).map(node => node.data?.sourceId));
    const missing = sourceIds.map(sourceId => JOB_SOURCE_BY_ID[sourceId]).filter(source => source && !present.has(source.id));
    if (missing.length === 0) return;
    const total = spawn(missing.map(source => ({ source, persistedProgress: null })), stale.map(node => node.id));
    // One tick lets ReactFlow register the new nodes before framing them.
    if (frameSourceCards) requestAnimationFrame(() => fitView({ duration: fitViewDuration(total), padding: 0.2 }));
  }, [cardsOfThisCoordinator, deleteElements, fitView, spawn]);

  /**
   * Every blocked platform needs an actionable card when the run pauses; a card
   * can be gone by then, and its progress event has already fired, so a missing
   * one is re-spawned seeded with the failure.
   */
  const ensureBlockedSourceCards = useCallback((blockingWarnings, sourceIds) => {
    const blocks = (blockingWarnings || []).filter(warning => isJobSourceWarningGating(warning) && warning.sourceId);
    if (blocks.length === 0) return;
    const allowed = new Set(sourceIds);
    const present = new Set(cardsOfThisCoordinator().map(node => node.data?.sourceId));
    blocks.filter(warning => present.has(warning.sourceId)).forEach(warning => document.dispatchEvent(
      new CustomEvent('job-source-warning-sync', {
        detail: { hubId: id, sourceId: warning.sourceId, warning, jobRunId: jobRunIdRef.current || null },
      }),
    ));
    const missing = blocks.filter(warning => allowed.has(warning.sourceId) && !present.has(warning.sourceId));
    if (missing.length === 0) return;
    spawn(missing.map(warning => ({
      source: JOB_SOURCE_BY_ID[warning.sourceId]
        || { id: warning.sourceId, name: warning.sourceId, letter: (warning.sourceId[0] || '?').toUpperCase(), color: '#ef4444', domain: '' },
      // The whole warning is kept so the card still has its resume state and
      // friendly label (Indeed Continue, Glassdoor's second tab).
      persistedProgress: {
        status: 'done',
        warning: { ...warning },
        url: warning.url || null,
        count: warning.sourceJobCount || 0,
        jobRunId: jobRunIdRef.current || null,
      },
    })));
  }, [cardsOfThisCoordinator, id, jobRunIdRef, spawn]);

  /** Remove every card a recorded finish left with nothing to do (see finishedRunCards.js). */
  const removeFinishedRunCards = useCallback((hub) => {
    const stale = staleFinishedRunCardIds({ hubId: id, hub, nodes: getNodes() });
    if (stale.length > 0) deleteElements({ nodes: stale.map(nodeId => ({ id: nodeId })) });
    return stale.length;
  }, [deleteElements, getNodes, id]);

  /**
   * Clean terminal cards dismiss themselves on this event (JobSourceCardNode's listener keeps
   * any card still holding a warning), so a finished run's clean cards go once it is dispatched.
   */
  const dismissCleanFinishedRunCards = useCallback(() => {
    document.dispatchEvent(new CustomEvent('job-source-dismiss-clean', {
      detail: { hubId: id, reason: 'coordinator-run-finished' },
    }));
  }, [id]);

  /**
   * A Coordinator at rest without a recorded finish (stopped, failed, or waiting on a blocked platform):
   * cards showing a search that is not running go, and clean ones are asked to dismiss themselves
   * (see restingRunCardIds). Returns how many of each it acted on.
   */
  const clearRestingRunCards = useCallback((hub) => {
    const { clean, stale } = restingRunCardIds({ hubId: id, hub, nodes: getNodes() });
    if (stale.length > 0) deleteElements({ nodes: stale.map(nodeId => ({ id: nodeId })) });
    if (clean.length > 0) {
      document.dispatchEvent(new CustomEvent('job-source-dismiss-clean', {
        detail: { hubId: id, reason: 'coordinator-at-rest' },
      }));
    }
    return { clean: clean.length, stale: stale.length };
  }, [deleteElements, getNodes, id]);

  return { ensureSourceCards, ensureBlockedSourceCards, removeFinishedRunCards, dismissCleanFinishedRunCards, clearRestingRunCards };
}
