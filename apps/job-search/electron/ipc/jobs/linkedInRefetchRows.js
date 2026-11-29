import { listingStateRank } from '../../../../../shared/electron/ipc/officialPostingFields.js';

// Rows LinkedIn already reported closed (listingStateRank >= 3) are set aside for
// the official-posting resolver; re-fetching them can never produce a description.
const isClosed = job => listingStateRank(job) >= 3;

/** @param {(rows: object[]) => { dropped: object[] }} filterFn description-evidence filter */
export function linkedInRowsNeedingDescription(rows, filterFn) {
  return filterFn(rows || []).dropped.filter(job => !isClosed(job));
}

/** Undescribed rows that are not marked closed — what is still owed a description. */
export function linkedInStillOwedCount(rows, filterFn) {
  return linkedInRowsNeedingDescription(rows, filterFn).length;
}

/** Undescribed rows set aside because LinkedIn reported them closed. */
export function linkedInClosedSetAsideCount(rows, filterFn) {
  return (filterFn(rows || []).dropped || []).filter(isClosed).length;
}

export function linkedInRateLimitSuggestion({ successCount = 0, stillEmpty = 0, attempted = 0 } = {}) {
  if (successCount === 0 && stillEmpty > 0 && stillEmpty === attempted) {
    return `Skip is recommended: these ${stillEmpty} listing(s) keep returning no description from LinkedIn. Alternatively, wait 1 minute and click Solve again, or switch VPN to a new working location and Solve.`;
  }
  return 'Wait 1 minute, then click Solve to retry this IP; or switch VPN to a new working location and Solve now. A verified LinkedIn session is tried first when available.';
}
