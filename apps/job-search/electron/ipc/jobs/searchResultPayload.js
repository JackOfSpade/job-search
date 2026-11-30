import v8 from 'node:v8';

// The Coordinator window crashed out of memory (0.15 GB -> 6 GB in half a
// minute) each time a live search handed its result over. The result carried
// two job lists the window never reads: every platform's raw rows before
// dedup (`sourceResults[*].jobs`) and the description-recovery pool. Both stay
// in main (staging, the sealed parent, the recovery checkpoint); a caller that
// asks for `compactResult` gets counts in their place.

/** Bytes this value takes over IPC (structured clone keeps shared references). */
export function ipcBytes(value) {
  try { return v8.serialize(value).length; } catch { return null; }
}

function megabytes(bytes) {
  return bytes == null ? '?' : (bytes / 1_048_576).toFixed(1);
}

/**
 * Size line for the main log: the total and the largest fields, so a bug
 * report shows what a search result weighed when it reached the window.
 */
export function searchResultSizeLine(result, { measure = ipcBytes, top = 6 } = {}) {
  const fields = Object.keys(result || {}).map(key => [key, measure(result[key])]);
  const known = fields.filter(([, bytes]) => bytes != null).sort((a, b) => b[1] - a[1]);
  const total = known.reduce((sum, [, bytes]) => sum + bytes, 0);
  return `${megabytes(total)} MB over ${fields.length} fields; largest: ${known.slice(0, top).map(([key, bytes]) => `${key} ${megabytes(bytes)} MB`).join(', ')}`;
}

/**
 * The renderer-facing result. Without `compact` it is returned unchanged.
 * With it, `descriptionRecoveryJobs` becomes `descriptionRecoveryJobCount`
 * and each `sourceResults[id].jobs` becomes `jobCount`; every other field,
 * including the deduplicated `jobs`, is kept as is.
 */
export function compactSearchResult(result, { compact = false, log = null, measure = ipcBytes } = {}) {
  if (!result || typeof result !== 'object') return result;
  if (log) {
    try { log(`search result as built: ${searchResultSizeLine(result, { measure })}`); } catch { /* diagnostics only */ }
  }
  if (!compact) return result;
  const { descriptionRecoveryJobs, sourceResults, ...rest } = result;
  const compactSources = sourceResults && typeof sourceResults === 'object'
    ? Object.fromEntries(Object.entries(sourceResults).map(([sourceId, entry]) => {
      if (!entry || typeof entry !== 'object') return [sourceId, entry];
      const { jobs, ...meta } = entry;
      return [sourceId, { ...meta, jobCount: Array.isArray(jobs) ? jobs.length : 0 }];
    }))
    : sourceResults;
  const compacted = {
    ...rest,
    ...(sourceResults !== undefined ? { sourceResults: compactSources } : {}),
    ...(descriptionRecoveryJobs !== undefined
      ? { descriptionRecoveryJobCount: Array.isArray(descriptionRecoveryJobs) ? descriptionRecoveryJobs.length : 0 }
      : {}),
  };
  if (log) {
    try { log(`search result sent to the window: ${searchResultSizeLine(compacted, { measure })}`); } catch { /* diagnostics only */ }
  }
  return compacted;
}
