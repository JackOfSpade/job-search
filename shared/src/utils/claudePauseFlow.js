// One Pause & save flow for every panel: hold new Claude calls, let running ones
// finish and save their answers, then let the owner save its checkpoint. It lives
// outside React so switching handoffs in the dock cannot lose a pause in progress.
//
// An app that calls setClaudePauseAppWide(true) (the Job Board) has one pause for
// the whole app instead: every Pause & save button holds every AI call, lets the
// running ones finish, asks each registered owner to stop and save its own work,
// and stays paused until Resume (see startAppPause).
import { EventLogger } from './EventLogger.js';
import { clearJobRunStatus, publishJobRunStatus } from './jobRunStatusStore.js';

const flows = new Map();
const listeners = new Set();
const IDLE = Object.freeze({ phase: 'idle', error: null });

function api() {
  try { return globalThis.window?.electronAPI || null; } catch { return null; }
}

function setFlow(key, flow) {
  if (flow) flows.set(key, Object.freeze(flow)); else flows.delete(key);
  if (key === CLAUDE_PAUSE_ALL_KEY) publishAppPauseStatus(flow);
  for (const listener of [...listeners]) { try { listener(); } catch { /* one subscriber cannot stop the rest */ } }
}

/** The key that holds every AI call in the app. */
export const CLAUDE_PAUSE_ALL_KEY = 'all';
// The side panel's card for a paused app: it keeps the panel, and Resume, on screen.
export const APP_PAUSE_STATUS_ID = 'app-pause';
const APP_PAUSE_LINES = Object.freeze({
  finishing: 'Running AI calls are finishing and their answers are being saved. Nothing new starts.',
  saving: 'Stopping every Job Board and saving its work.',
  paused: 'Everything in this app is stopped. Nothing new starts until you press Resume.',
});

function publishAppPauseStatus(flow) {
  if (!flow) { clearJobRunStatus(APP_PAUSE_STATUS_ID); return; }
  publishJobRunStatus(APP_PAUSE_STATUS_ID, {
    label: 'Pause & save',
    headline: flow.phase === 'paused' ? 'Paused' : 'Pausing',
    lines: [APP_PAUSE_LINES[flow.phase]],
    pauseKeys: [CLAUDE_PAUSE_ALL_KEY],
    pauseWithoutSave: true,
    // A paused app is not a run: no elapsed clock and no "no change" warning.
    withoutClock: true,
  });
}

let appWide = false;
const appSavers = new Map();

/** Whether every Pause & save button in this app pauses the whole app. */
export function setClaudePauseAppWide(value) { appWide = value === true; }
export const isClaudePauseAppWide = () => appWide;

/**
 * An owner of work the hold alone does not stop (a Job Board's build and its
 * listing intake). `save` stops that work, saves it, and answers
 * { success, error }. It runs after every running AI call has finished.
 */
export function registerAppPauseSaver(id, save) {
  if (typeof id !== 'string' || !id || typeof save !== 'function') return () => {};
  const entry = { save };
  appSavers.set(id, entry);
  // An owner that appears while the app is already paused (a Board opened from
  // another canvas level, a window reloaded mid-pause) stops its own work now.
  if (getAppPauseFlow().phase === 'paused') stopLateOwner(id, entry);
  return () => { if (appSavers.get(id) === entry) appSavers.delete(id); };
}

function stopLateOwner(id, entry) {
  Promise.resolve().then(() => entry.save()).then((result) => {
    if (result?.success !== true) EventLogger.log(`[Pause] an owner that appeared while paused did not confirm it stopped owner=${id}`);
  }, (error) => {
    EventLogger.log(`[Pause] an owner that appeared while paused could not be stopped owner=${id}: ${String(error?.message || error).slice(0, 160)}`);
  });
}

export const getAppPauseFlow = () => getClaudePauseFlow(CLAUDE_PAUSE_ALL_KEY);
/** True from the press of Pause & save until Resume: nothing may start on its own. */
export const isAppPauseActive = () => getAppPauseFlow().phase !== 'idle';

// After Resume the app process's last report can still say "held" for a moment.
// Until one says otherwise, that stale report must not pause the window again.
let awaitingReleaseReport = false;

/**
 * What the app process reports about its whole-app hold. A window reloaded
 * while paused has no flow of its own, so it adopts the pause from here and
 * shows the paused card, and Resume, again.
 */
export function syncAppPauseFromAppProcess(held) {
  if (!held) { awaitingReleaseReport = false; return; }
  if (!appWide || awaitingReleaseReport || getAppPauseFlow().phase !== 'idle') return;
  setFlow(CLAUDE_PAUSE_ALL_KEY, { phase: 'paused', error: null });
  // Owners already mounted in this window started work before they knew: stop it.
  for (const [id, entry] of [...appSavers]) stopLateOwner(id, entry);
}

const failureOf = (result) => {
  if (result.status === 'rejected') return result.reason?.message || 'A Job Board could not be stopped.';
  return result.value?.success === true ? null : (result.value?.error || 'A Job Board did not confirm that it stopped.');
};

/**
 * Pause everything in this app. The hold is never released here: a paused app
 * stays paused, whatever each owner answered, until the person presses Resume.
 */
export async function startAppPause() {
  const phase = getAppPauseFlow().phase;
  if (phase === 'finishing' || phase === 'saving') return;
  EventLogger.log(`[Pause] Pause & save pressed: holding every AI call owners=${appSavers.size}`);
  setFlow(CLAUDE_PAUSE_ALL_KEY, { phase: 'finishing', error: null });
  try {
    await api()?.holdClaude?.(CLAUDE_PAUSE_ALL_KEY);
    await api()?.drainClaude?.(CLAUDE_PAUSE_ALL_KEY);
    setFlow(CLAUDE_PAUSE_ALL_KEY, { phase: 'saving', error: null });
    const results = await Promise.allSettled([...appSavers.values()].map(entry => Promise.resolve().then(() => entry.save())));
    const failures = results.map(failureOf).filter(Boolean);
    EventLogger.log(`[Pause] app paused owners=${results.length} stopped=${results.length - failures.length} notConfirmed=${failures.length}`);
    setFlow(CLAUDE_PAUSE_ALL_KEY, {
      phase: 'paused',
      error: failures.length ? `${failures[0]}${failures.length > 1 ? ` (and ${failures.length - 1} more)` : ''}` : null,
    });
  } catch (error) {
    EventLogger.log(`[Pause] app pause did not finish: ${String(error?.message || error).slice(0, 200)}`);
    setFlow(CLAUDE_PAUSE_ALL_KEY, { phase: 'paused', error: error?.message || 'The pause could not be confirmed.' });
  }
}

export async function resumeApp() {
  try {
    await api()?.releaseClaude?.(CLAUDE_PAUSE_ALL_KEY);
    EventLogger.log('[Pause] Resume pressed: the app continues');
    awaitingReleaseReport = true;
    setFlow(CLAUDE_PAUSE_ALL_KEY, null);
  } catch (error) {
    setFlow(CLAUDE_PAUSE_ALL_KEY, { phase: 'paused', error: error?.message || 'Resume could not be confirmed.' });
  }
}

export const claudeNodePauseKey = nodeId => `node:${nodeId}`;
export const claudeApplicationPauseKey = jobId => `application:${jobId}`;

export function getClaudePauseFlow(key) { return flows.get(key) || IDLE; }

export function subscribeClaudePauseFlows(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * keys[0] names the flow. onSave is the owner's durable save, or null for work
 * with no checkpoint of its own: that work stays held until Resume.
 */
export async function startClaudePause(keys, onSave = null) {
  const [key] = keys;
  if (getClaudePauseFlow(key).phase === 'finishing' || getClaudePauseFlow(key).phase === 'saving') return;
  setFlow(key, { phase: 'finishing', error: null });
  try {
    for (const each of keys) await api()?.holdClaude?.(each);
    await Promise.all(keys.map(each => api()?.drainClaude?.(each)));
    if (!onSave) { setFlow(key, { phase: 'paused', error: null }); return; }
    setFlow(key, { phase: 'saving', error: null });
    const result = await onSave();
    // Only a confirmed save may release the hold.
    if (result?.success !== true) throw new Error(result?.error || 'The save could not be confirmed.');
    for (const each of keys) await api()?.releaseClaude?.(each);
    setFlow(key, null);
  } catch (error) {
    // Still held: a failed save must not quietly start spending again.
    setFlow(key, { phase: 'paused', error: error?.message || 'The save could not be confirmed.' });
  }
}

/** Skip the wait: running calls end now and are asked again on resume. */
export function stopRunningClaude(keys) {
  for (const each of keys) void api()?.stopRunningClaude?.(each);
}

export async function resumeClaude(keys) {
  try {
    for (const each of keys) await api()?.releaseClaude?.(each);
    setFlow(keys[0], null);
  } catch (error) {
    setFlow(keys[0], { phase: 'paused', error: error?.message || 'Resume could not be confirmed.' });
  }
}

// Test seam: flows are module-level.
export function __resetClaudePauseFlowsForTests() {
  flows.clear();
  listeners.clear();
  appSavers.clear();
  appWide = false;
  awaitingReleaseReport = false;
  clearJobRunStatus(APP_PAUSE_STATUS_ID);
}
