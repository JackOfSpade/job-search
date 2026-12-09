import { useEffect, useSyncExternalStore } from 'react';
import { CLAUDE_PAUSE_ALL_KEY, getAppPauseFlow, isClaudePauseAppWide, subscribeClaudePauseFlows, syncAppPauseFromAppProcess } from '../utils/claudePauseFlow';
import { getClaudeTaskActivity, subscribeClaudeTaskActivity } from '../utils/claudeTaskActivityStore';

const phase = () => getAppPauseFlow().phase;
const heldInAppProcess = () => isClaudePauseAppWide() && getClaudeTaskActivity().held.includes(CLAUDE_PAUSE_ALL_KEY);
// An app without the one pause never asks the app process for its activity here.
const subscribeHeld = listener => (isClaudePauseAppWide() ? subscribeClaudeTaskActivity(listener) : () => {});

/**
 * True while the whole app is paused (from the press of Pause & save until
 * Resume). Work that starts by itself, such as a Board's listing intake and its
 * automatic rebuild, reads this and waits. The app process owns the hold, so a
 * window reloaded while paused learns it from there and shows Resume again.
 */
export function useAppPauseActive() {
  const flowPhase = useSyncExternalStore(subscribeClaudePauseFlows, phase, phase);
  const held = useSyncExternalStore(subscribeHeld, heldInAppProcess, heldInAppProcess);
  useEffect(() => { syncAppPauseFromAppProcess(held); }, [flowPhase, held]);
  return flowPhase !== 'idle';
}
