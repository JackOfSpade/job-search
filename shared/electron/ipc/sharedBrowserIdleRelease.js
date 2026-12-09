import { withSharedProfileLock } from './sharedProfileLock.js';
import { logger } from '../logger.js';

// One-off lookups (official-posting page reads, the Board's listing rechecks) borrow the shared stealth browser for a page
// or two. A lookup that had to start that browser closes it again once nothing has used it for a while: left running, a
// headless Chrome holds the shared profile for the rest of the app session with nothing open (seen 2026-12-09, idle for
// 56 minutes after one Board recheck). A browser that was already up belongs to whoever started it, and one that has
// since been replaced is someone else's. Every borrower counts as in use, so one lookup never closes a browser another
// lookup is still reading with. A close that something else blocks (a login window, a page still loading) waits and
// tries again rather than giving up for good.

const IDLE_RELEASE_MS = 30_000;
let inUse = 0;
let started = null;
let idleTimer = null;

function scheduleIdleRelease() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (!started || inUse > 0) return;
  idleTimer = setTimeout(() => { void releaseSharedBrowserIfIdle(); }, IDLE_RELEASE_MS);
  idleTimer.unref?.();
}

/** Marks the shared browser in use until the returned function is called (once). */
export function holdSharedBrowser() {
  inUse += 1;
  clearTimeout(idleTimer);
  idleTimer = null;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    // A test reset can zero the count while a use is still open.
    inUse = Math.max(0, inUse - 1);
    scheduleIdleRelease();
  };
}

/**
 * Runs `fn(getBrowser)` as one use of the shared browser. `getBrowser()` opens it; work that opens the browser itself
 * (fetchHtmlClean) can ignore it, since the generation is compared before and after the whole call too.
 */
export async function useSharedBrowser(stealth, fn, { withLock = withSharedProfileLock, label = 'shared-browser' } = {}) {
  const done = holdSharedBrowser();
  const before = stealth.getStealthBrowserInfo();
  const note = () => {
    const after = stealth.getStealthBrowserInfo();
    if (after?.connected && (!before?.connected || after.generation !== before.generation)) {
      started = { generation: after.generation, stealth, withLock, label };
      // A launch that finished after the use gave up (an abort) still needs its timer.
      if (inUse === 0) scheduleIdleRelease();
    }
  };
  try {
    return await fn(async () => { try { return await stealth.getStealthBrowser(); } finally { note(); } });
  } finally {
    note();
    done();
  }
}

/** Resolves true when it closed the browser. Runs from the idle timer; exported for tests. */
export async function releaseSharedBrowserIfIdle() {
  const current = started;
  if (!current || inUse > 0) return false;
  let retry = false;
  try {
    return await current.withLock(async () => {
      // A use that began while this waited its turn keeps the browser; its end sets the timer again.
      if (started !== current || inUse > 0) return false;
      const info = current.stealth.getStealthBrowserInfo();
      if (!info.connected || info.generation !== current.generation) { started = null; return false; }
      if (await current.stealth.getBrowserSessionResetBlocker()) { retry = true; return false; }
      if (started !== current || inUse > 0) return false;
      started = null;
      await current.stealth.closeStealthBrowser(false);
      logger.info(`[SharedBrowser] Released idle shared browser after ${current.label}`);
      return true;
    }, null, `${current.label} cleanup`);
  } catch { retry = started === current; return false; }
  finally { if (retry && started === current) scheduleIdleRelease(); }
}

/** For tests. */
export function _sharedBrowserIdleStateForTests() { return { inUse, started: started ? { generation: started.generation, label: started.label } : null, timerSet: Boolean(idleTimer) }; }
export function _resetSharedBrowserIdleReleaseForTests() { inUse = 0; started = null; clearTimeout(idleTimer); idleTimer = null; }
