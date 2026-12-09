// How much memory the app process holds, over the whole run.
//
// A stall line carries the heap at that one moment, which says nothing about
// the hours before it: report 2026-12-08 had a single 2.2 GB reading, taken
// while the app was quitting, and no way to tell whether the heap had been
// that large all session. This reads the process once a minute for the bug
// report's trend, and leaves a log line each time the heap climbs past another
// step, so the session log shows what the app was doing when it grew.
import v8 from 'node:v8';

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_STEP_MB = 256;
const DEFAULT_FIRST_STEP_MB = 768;

const megabytes = bytes => Math.round((Number(bytes) || 0) / (1024 * 1024));

export function startMainMemoryMonitor({
  log,
  record = () => {},
  intervalMs = DEFAULT_INTERVAL_MS,
  stepMb = DEFAULT_STEP_MB,
  firstStepMb = DEFAULT_FIRST_STEP_MB,
  now = Date.now,
  memory = () => process.memoryUsage(),
  heapLimit = () => v8.getHeapStatistics().heap_size_limit,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  if (typeof log !== 'function') throw new TypeError('startMainMemoryMonitor needs a log function');
  let limitBytes = null;
  try { limitBytes = heapLimit(); } catch { limitBytes = null; }
  // The highest step already logged; it comes back down only after the heap has
  // fallen two whole steps below it, so a heap hovering at a step (the first one
  // included) does not log on every reading.
  let loggedStep = 0;
  const tick = () => {
    let usage = null;
    try { usage = memory(); } catch { return; }
    if (!usage) return;
    try { record(usage, now(), limitBytes); } catch { /* the trend is best-effort */ }
    const heapMb = megabytes(usage.heapUsed);
    const reached = Math.floor(heapMb / stepMb) * stepMb;
    // Nothing is said below the first step.
    const step = heapMb >= firstStepMb ? reached : 0;
    if (step > loggedStep) {
      loggedStep = step;
      try {
        log(`[Memory] app process heap passed ${step} MB (heap ${heapMb} MB, resident ${megabytes(usage.rss)} MB${limitBytes ? `, heap limit ${megabytes(limitBytes)} MB` : ''})`);
      } catch { /* logging never stops the monitor */ }
    } else if (reached <= loggedStep - 2 * stepMb) {
      loggedStep = step;
    }
  };
  tick();
  const timer = setIntervalFn(tick, intervalMs);
  timer?.unref?.();
  return () => clearIntervalFn(timer);
}
