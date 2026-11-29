/**
 * Pure helpers deciding which module-specific bug-report sections to include,
 * from the canvas node types. Shared by the renderer (useIssueReporter, which
 * stamps the flag into filterStats BEFORE a filter code can delete the `nodes`
 * section) and the main process (bugReport.generateMarkdown). One predicate so
 * the two can't drift. Framework-agnostic (no React / Electron deps).
 */

export function isJobNodeType(type) {
  return typeof type === 'string' && type.toLowerCase().startsWith('job');
}

/**
 * Resolve job node presence from a (possibly filter-trimmed) report payload.
 * Prefer the flag stamped into filterStats — computed while `nodes` was still
 * intact — falling back to scanning `nodes` when present. Uses `??` (not `||`) so
 * a genuine `false` from a node-less canvas is respected rather than forcing the
 * module sections back in.
 *
 * @param {{filterStats?: {hasJobNodes?: boolean}, nodes?: object[]}} payload
 * @returns {{hasJobNodes: boolean}}
 */
export function resolveNodePresence(payload) {
  const fs = payload?.filterStats;
  const nodes = Array.isArray(payload?.nodes) ? payload.nodes : [];
  return {
    hasJobNodes: fs?.hasJobNodes ?? nodes.some(n => isJobNodeType(n?.type)),
  };
}
