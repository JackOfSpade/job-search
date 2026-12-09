// A fatal error in the app process must end it.
//
// When the JavaScript heap is full the engine stops the process with a trap
// instruction, which the system delivers as a signal. If any code listens for
// that signal, the listener's low-level handler returns to the same trap
// instruction, the signal is raised again, and the process spins at 100% CPU
// for ever: no crash, no window that answers, nothing in the log. An installed
// package (when-exit, which the settings store brings in) listens for these
// signals as soon as it loads.
//
// Seen 2026-12-08: the Job Search app ran out of memory at 19:54 and was still
// spinning seven hours later. Measured with this project's own Electron: with
// a listener on SIGTRAP a full heap hangs; without one the process exits in
// two seconds.
//
// These signals only ever mean "this process has failed". Nothing may listen.
export const FATAL_SIGNALS = Object.freeze(['SIGTRAP', 'SIGABRT', 'SIGIOT', 'SIGSYS', 'SIGSEGV', 'SIGBUS', 'SIGILL', 'SIGFPE']);

/**
 * Remove every listener on the fatal signals, and any added later (a package
 * loaded on first use). Returns a function that stops watching.
 */
export function keepFatalSignalsFatal(target = process) {
  const drop = (signal) => {
    try { if (target.listenerCount(signal) > 0) target.removeAllListeners(signal); } catch { /* a signal this system does not have */ }
  };
  for (const signal of FATAL_SIGNALS) drop(signal);
  // 'newListener' fires before the listener is added, so it is removed just after.
  const onNewListener = (event) => {
    if (FATAL_SIGNALS.includes(event)) queueMicrotask(() => drop(event));
  };
  target.on('newListener', onNewListener);
  return () => target.removeListener('newListener', onNewListener);
}
