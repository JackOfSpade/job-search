// Logs when the app process was blocked: a timer that should fire every
// second notices it fired late, and once the process runs again it says for
// how long and how much memory the process held. A block that never ends
// leaves no line, but the last line before it then dates the start.

const DEFAULT_INTERVAL_MS = 1000;
const DEFAULT_THRESHOLD_MS = 2000;

const megabytes = bytes => Math.round((Number(bytes) || 0) / (1024 * 1024));

export function startMainStallMonitor({
  log,
  intervalMs = DEFAULT_INTERVAL_MS,
  thresholdMs = DEFAULT_THRESHOLD_MS,
  now = Date.now,
  memory = () => process.memoryUsage(),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  if (typeof log !== 'function') throw new TypeError('startMainStallMonitor needs a log function');
  let expectedAt = now() + intervalMs;
  const tick = () => {
    const at = now();
    const lateMs = at - expectedAt;
    expectedAt = at + intervalMs;
    if (lateMs < thresholdMs) return;
    let usage = null;
    try { usage = memory(); } catch { /* memory is best-effort */ }
    const memoryText = usage ? ` heapUsedMB=${megabytes(usage.heapUsed)} rssMB=${megabytes(usage.rss)}` : '';
    try {
      log(`[Hang] app process was blocked for ${(lateMs / 1000).toFixed(1)}s (until ${new Date(at).toISOString()})${memoryText}`);
    } catch { /* logging never stops the monitor */ }
  };
  const timer = setIntervalFn(tick, intervalMs);
  timer?.unref?.();
  return () => clearIntervalFn(timer);
}
