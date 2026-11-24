// Diagnostics only one app can supply (application bundles belong to the Job
// Board). The module that owns them provides them when it loads; a report made
// in an app without that module finds nothing, as if nothing had happened there.
const sources = new Map();

export function provideReportSource(name, functions) {
  sources.set(name, { ...sources.get(name), ...functions });
}

/** Calls a provided function; null when this app does not have it. */
export function callReportSource(name, functionName, ...args) {
  const fn = sources.get(name)?.[functionName];
  return typeof fn === 'function' ? fn(...args) : null;
}
