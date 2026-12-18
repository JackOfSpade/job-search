// Work paused by "Pause & save" or an app quit resumes by itself after the
// next app start. `resumeOnStart` is persisted on the node; the module-level
// set remembers which nodes were marked during THIS process so they never
// auto resume in the process that paused them.
import { TRANSIENT_PROCESSING_HUB_STATES } from './persistenceTransientState.js';

const markedThisProcess = new Set();

export function markResumeOnStartPatch(nodeId) {
  if (nodeId != null) markedThisProcess.add(nodeId);
  return { resumeOnStart: true };
}

export function wasRunningAtPause(...hubStates) {
  return hubStates.some(state => TRANSIENT_PROCESSING_HUB_STATES.includes(state));
}

// A quit marks only work it actually interrupted; otherwise the persisted
// marker is left untouched (no resumeOnStart key).
export function quitResumePatch(nodeId, wasRunning) {
  return wasRunning ? markResumeOnStartPatch(nodeId) : {};
}

export function shouldAutoResumeOnStart(nodeId, data) {
  return data?.resumeOnStart === true && !markedThisProcess.has(nodeId);
}

// A member's "Pause & save" is noted in memory so a Coordinator preparing that
// member can mark itself even when the member's persisted write lands late.
const pauseRequested = new Set();

export function notePauseRequested(nodeId) {
  if (nodeId != null) pauseRequested.add(nodeId);
}

export function clearPauseRequested(nodeId) {
  pauseRequested.delete(nodeId);
}

export function consumePauseRequested(nodeId) {
  return pauseRequested.delete(nodeId);
}

export function resetResumeOnStartForTests() {
  markedThisProcess.clear();
  pauseRequested.clear();
}
