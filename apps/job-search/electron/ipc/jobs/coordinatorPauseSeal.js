import { saveDescriptionRecoveryCheckpoint, saveJobAnalysisSnapshot } from '../../../../../shared/electron/ipc/jobs/analysisStore.js';
import { buildJobAnalysisSnapshot } from '../../../../../shared/electron/ipc/jobs/scoring.js';
import { logger } from '../../../../../shared/electron/logger.js';

/**
 * A Solve on a source card begins a continuation, and the host admits it only
 * against a parent artifact sealed under the run's operation authority (slot
 * `current` or `checkpoint:<token>`). The removed solo pipeline wrote that pair
 * from the renderer when it paused; a Coordinator run pauses inside
 * search-jobs, so main seals it here, before the result reaches the renderer.
 *
 * The snapshot carries no profile: a Coordinator run collects listings for
 * several members and never scores them, and its careerSnapshotId is the run's
 * snapshot-set id (the same id the source card and the manifest carry).
 *
 * Never throws. Returns { sealed, reason }.
 */
export async function sealCoordinatorPausedRunParent({
  canvasFilePath, nodeId, runId, careerSnapshotId, operationAuthority,
  jobs, descriptionRecoveryJobs, descriptionRecoveryState, sourceGatheredCount,
} = {}) {
  if (!canvasFilePath || !nodeId || !runId || !careerSnapshotId || !operationAuthority) {
    return { sealed: false, reason: 'missing-ownership' };
  }
  try {
    const { snapshot } = buildJobAnalysisSnapshot({
      jobs: Array.isArray(jobs) ? jobs : [],
      descriptionRecoveryJobs: Array.isArray(descriptionRecoveryJobs) ? descriptionRecoveryJobs : [],
      descriptionRecoveryState: descriptionRecoveryState || {},
      profile: null,
      careerData: '',
      careerSnapshotId,
      nodeId,
      operationAuthority,
      snapshotContext: { sourceHubId: nodeId, runId, canvasFilePath, sourceGatheredCount },
    });
    const saved = await saveJobAnalysisSnapshot(snapshot);
    if (saved?.retired) return { sealed: false, reason: saved.reason || 'snapshot-retired' };
    const checkpoint = await saveDescriptionRecoveryCheckpoint(snapshot, { create: true });
    if (!checkpoint?.saved) {
      logger.warn(`[Jobs][${nodeId}] Paused run ${runId}: recovery checkpoint not saved (${checkpoint?.reason || 'unknown'})`);
      return { sealed: false, reason: checkpoint?.reason || 'checkpoint-not-saved' };
    }
    logger.info(`[Jobs][${nodeId}] Paused run ${runId}: sealed its listings for Solve (${snapshot.gatheredJobCount ?? 0} kept, ${snapshot.descriptionRecoveryJobs?.length ?? 0} in recovery pool)`);
    return { sealed: true, reason: null };
  } catch (error) {
    const reason = error?.code === 'JOB_ANALYSIS_ARTIFACT_TOO_LARGE' ? 'artifact-too-large'
      : error?.name === 'JobOperationSupersededError' ? 'operation-superseded' : 'write-failed';
    logger.warn(`[Jobs][${nodeId}] Paused run ${runId}: listings not sealed for Solve (${reason}): ${error?.message || error}`);
    return { sealed: false, reason };
  }
}
