/**
 * Who belongs to this Coordinator, read from the canvas edges, and published to
 * the shared registry file so a Job Board (a separate app that cannot see these
 * edges) learns the membership. Publishing is debounced, and a deleted
 * Coordinator withdraws its entry. A plain unmount (navigation, absorption into
 * a group) is not a deletion and leaves the entry alone.
 */
import { useEffect, useMemo } from 'react';
import { useStore } from '@xyflow/react';
import { getCoordinatorMembers } from '../../../../../shared/src/utils/jobCoordinatorTopology';
import { isJobWorkflowDeletionPending, isJobWorkflowRelocationPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle';
import { useUnmountEffect } from '../../../../../shared/src/hooks/useUnmountEffect';
import { memberLabel } from './memberSnapshot';

const PUBLISH_DEBOUNCE_MS = 400;
const FIELD = '\u0001';
const ROW = '\u0002';

/** Member ids and labels as one primitive string, so the store selector only re-renders on a real change. */
export function useCoordinatorMembers(id) {
  const encoded = useStore((state) => getCoordinatorMembers(id, state.nodes, state.edges)
    .map((memberId) => {
      const node = state.nodes.find(candidate => candidate.id === memberId);
      return [memberId, memberLabel(node?.data), node?.data?.hubState || 'empty'].join(FIELD);
    }).join(ROW));
  return useMemo(() => (encoded ? encoded.split(ROW).map((row) => {
    const [memberId, label, hubState] = row.split(FIELD);
    return { memberId, label, hubState };
  }) : []), [encoded]);
}

export function useCoordinatorMembershipPublisher(id, memberIds) {
  const key = memberIds.join('\n');
  useEffect(() => {
    if (!window.electronAPI?.publishJobCoordinator) return undefined;
    const timer = setTimeout(() => {
      Promise.resolve(window.electronAPI.publishJobCoordinator({ coordinatorId: id, members: key ? key.split('\n') : [] }))
        .catch(() => {});
    }, PUBLISH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [id, key]);

  useUnmountEffect(() => {
    if (!isJobWorkflowDeletionPending(id) || isJobWorkflowRelocationPending(id)) return;
    Promise.resolve(window.electronAPI?.publishJobCoordinator?.({ coordinatorId: id, members: null })).catch(() => {});
  });
}
