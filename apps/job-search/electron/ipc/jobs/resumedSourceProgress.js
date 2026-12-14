// On a resume, sources the saved run already finished are not fetched again, so
// no task ever announces them and their cards would sit on "Waiting to start".
// This returns the terminal progress payloads to send once restored rows are
// loaded. A source qualifies only when it was saved as done/skipped, is selected,
// is not about to be fetched (resumeScope), is not login-blocked and was not
// already announced by the country policy.
export function resumedFinishedSourceProgressEvents({
  nodeId,
  selectedSourceIds = [],
  priorStatuses = {},
  resumeScope = null,
  loginBlockedSourceIds = [],
  sourceResults = {},
} = {}) {
  const blocked = new Set(loginBlockedSourceIds || []);
  const events = [];
  for (const sourceId of selectedSourceIds) {
    const prior = priorStatuses?.[sourceId];
    if (prior !== 'done' && prior !== 'skipped') continue;
    if (resumeScope?.has?.(sourceId)) continue;
    if (blocked.has(sourceId)) continue;
    const result = sourceResults?.[sourceId];
    const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
    if (warnings.some(w => w?.code === 'country-source-skipped')) continue;
    const warning = warnings.find(w => w && w.code !== 'needs-login' && w.code !== 'login-required') || null;
    events.push({
      nodeId,
      sourceId,
      status: prior,
      count: result?.jobs?.length || 0,
      ...(warning ? { warning } : {}),
      completed: 1,
      total: 1,
    });
  }
  return events;
}
