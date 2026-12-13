// The Coordinator window crashed out of memory (0.15 GB -> 6 GB in half a
// minute) each time a live search handed its result over. The result carried
// two job lists the window never reads: every platform's raw rows before
// dedup (`sourceResults[*].jobs`) and the description-recovery pool. Both stay
// in main (staging, the sealed parent, the recovery checkpoint); a caller that
// asks for `compactResult` gets counts in their place.

/**
 * Approximate structured-clone size without serializing the payload.
 *
 * `v8.serialize()` allocated a second full-size Buffer just to log a size.
 * On large searches that meant allocating hundreds of MB while the original
 * result and the renderer transfer were already live, adding memory pressure
 * at exactly the point this diagnostic was meant to observe. The report only
 * needs a useful estimate, so walk the value and count its contents instead.
 */
export function ipcBytes(value) {
  try {
    const seen = new WeakSet();
    const sizeOf = item => {
      if (item === null || item === undefined) return 4;
      if (typeof item === 'string') return Buffer.byteLength(item, 'utf8') + 4;
      if (typeof item === 'boolean') return 1;
      if (typeof item === 'number' || typeof item === 'bigint') return 8;
      if (typeof item !== 'object') return 0;
      if (seen.has(item)) return 4;
      seen.add(item);
      if (ArrayBuffer.isView(item)) return item.byteLength + 16;
      if (item instanceof ArrayBuffer) return item.byteLength + 16;
      if (item instanceof Date) return 16;
      if (item instanceof Map) {
        let total = 16;
        for (const [key, entry] of item) total += sizeOf(key) + sizeOf(entry);
        return total;
      }
      if (item instanceof Set) {
        let total = 16;
        for (const entry of item) total += sizeOf(entry);
        return total;
      }
      if (Array.isArray(item)) return 16 + item.reduce((total, entry) => total + sizeOf(entry), 0);
      let total = 16;
      for (const key of Object.keys(item)) total += Buffer.byteLength(key, 'utf8') + 4 + sizeOf(item[key]);
      return total;
    };
    return sizeOf(value);
  } catch { return null; }
}

function megabytes(bytes) {
  return bytes == null ? '?' : (bytes / 1_048_576).toFixed(1);
}

/**
 * Estimated size line for the main log: total and largest fields, so a bug
 * report shows the approximate weight of a search result without allocating
 * a second serialized copy of it.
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
 * and each `sourceResults[id].jobs` becomes `jobCount`. Large `jobs` arrays
 * can be stashed for bounded chunk transfer; other callers keep them inline.
 */
export function compactSearchResult(result, { compact = false, log = null, measure = ipcBytes, stashJobs = null } = {}) {
  if (!result || typeof result !== 'object') return result;
  if (log) {
    try { log(`search result as built: ${searchResultSizeLine(result, { measure })}`); } catch { /* diagnostics only */ }
  }
  if (!compact) return result;
  const { descriptionRecoveryJobs, sourceResults, jobs, ...rest } = result;
  const compactSources = sourceResults && typeof sourceResults === 'object'
    ? Object.fromEntries(Object.entries(sourceResults).map(([sourceId, entry]) => {
      if (!entry || typeof entry !== 'object') return [sourceId, entry];
      const { jobs, ...meta } = entry;
      return [sourceId, { ...meta, jobCount: Array.isArray(jobs) ? jobs.length : 0 }];
    }))
    : sourceResults;
  const jobTransfer = stashJobs && Array.isArray(jobs) && jobs.length > 0 ? stashJobs(jobs) : null;
  const compacted = {
    ...rest,
    ...(!jobTransfer ? { jobs } : {}),
    ...(sourceResults !== undefined ? { sourceResults: compactSources } : {}),
    ...(descriptionRecoveryJobs !== undefined
      ? { descriptionRecoveryJobCount: Array.isArray(descriptionRecoveryJobs) ? descriptionRecoveryJobs.length : 0 }
      : {}),
    ...(jobTransfer ? { jobTransfer } : {}),
  };
  if (log) {
    try { log(`search result sent to the window: ${searchResultSizeLine(compacted, { measure })}`); } catch { /* diagnostics only */ }
    if (compacted.jobTransfer) {
      try {
        log(`search result jobs deferred: ${compacted.jobTransfer.total} row(s) · estimated ${megabytes(compacted.jobTransfer.estimatedBytes)} MB · chunks up to ${megabytes(compacted.jobTransfer.maxChunkBytes)} MB`);
      } catch { /* diagnostics only */ }
    }
  }
  return compacted;
}
