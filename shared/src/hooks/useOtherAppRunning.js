import { useSyncExternalStore } from 'react';

// One poll for the whole window, however many boxes are on the canvas.
const POLL_MS = 10_000;
const running = new Map(); // role -> boolean
const listeners = new Set();
let timer = null;
let version = 0;

async function refresh() {
  const roles = [...running.keys()];
  let changed = false;
  await Promise.all(roles.map(async (role) => {
    let next = false;
    try { next = (await window.electronAPI?.isOtherAppRunning?.({ role }))?.running === true; } catch { next = false; }
    if (running.get(role) !== next) { running.set(role, next); changed = true; }
  }));
  if (changed) { version += 1; for (const listener of [...listeners]) listener(); }
}

function subscribe(listener) {
  listeners.add(listener);
  if (!timer) { timer = setInterval(refresh, POLL_MS); refresh(); }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) { clearInterval(timer); timer = null; }
  };
}

/** True while the app with that role is running. A window with no app process (tests) reads as running. */
export function useOtherAppRunning(role) {
  if (!running.has(role)) {
    running.set(role, typeof window === 'undefined' || !window.electronAPI?.isOtherAppRunning);
    if (timer) refresh();
  }
  useSyncExternalStore(subscribe, () => version, () => version);
  return running.get(role) === true;
}
