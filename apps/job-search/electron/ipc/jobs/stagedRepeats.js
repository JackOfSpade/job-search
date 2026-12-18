/**
 * The staging ledger holds a row for every time a listing was saved: its page
 * row, the row with its description, and each attempt's checkpoint. A 433 MB
 * ledger held 63,415 rows for 12,961 listings (2026-12-13). A Resume combines
 * them as the ledger is read, so only one row per listing stays in memory.
 */
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';
import { hasResolvedJobDescription } from '../../../../../shared/electron/ipc/jobs/sourceRules.js';
import { isDiceTeaserRow } from '../diceTeaserRefresh.js';

const TEXT_FIELDS = ['description', 'snippet', 'descriptionSource'];

/** Whether a copy still owes its posting's text (none, deferred, or Dice's cut preview). */
const owesText = (job, sourceId) => !!job.descriptionDeferredReason
  || !hasResolvedJobDescription(job)
  || isDiceTeaserRow({ ...job, source: sourceId });

function sightingOf(row) {
  const rejected = Object.entries(row.job.roleScreens || {}).filter(([, verdict]) => verdict?.outcome === 'mismatch');
  return {
    page: row.page,
    pairIndexes: Array.isArray(row.job.pairIndexes) ? row.job.pairIndexes : [],
    ...(rejected.length > 0 ? { roleScreens: Object.fromEntries(rejected) } : {}),
  };
}

/**
 * Collects ledger rows into one row per (platform, listing), in first-saved
 * order. The row is the newest copy, except that a copy still owing its text
 * never replaces text an earlier copy had. What the Resume needs from the
 * other copies travels beside the job: `queries` (every query text a copy was
 * saved under), `sightings` (each distinct page, pairs and role mismatch) and
 * `readAt` (the earliest save time of any copy).
 */
export function createStagedRowCombiner() {
  const byKey = new Map();
  let rowCount = 0;
  return {
    get rowCount() { return rowCount; },
    add(row) {
      rowCount += 1;
      const job = row?.job;
      const identity = job && row.sourceId ? sourceJobKey({ ...job, source: row.sourceId }) : null;
      // A row that cannot be identified is never merged into another.
      const key = identity ? `${row.sourceId}|${identity}` : Symbol('unkeyed');
      const held = byKey.get(key);
      const entry = held || { row: null, queries: new Set(), sightings: new Map(), pairs: new Set(), text: null, readAt: null };
      if (!held) byKey.set(key, entry);
      entry.queries.add(row?.query);
      if (Number.isFinite(row?.at) && (entry.readAt == null || row.at < entry.readAt)) entry.readAt = row.at;
      let merged = job;
      if (job) {
        const sighting = sightingOf(row);
        entry.sightings.set(JSON.stringify(sighting), sighting);
        for (const index of sighting.pairIndexes) entry.pairs.add(index);
        if (!owesText(job, row.sourceId)) {
          entry.text = Object.fromEntries(TEXT_FIELDS.filter(field => job[field] !== undefined).map(field => [field, job[field]]));
        } else if (entry.text) {
          // Destructured only to leave these fields out of `rest`.
          // eslint-disable-next-line no-unused-vars
          const { _diceId, descriptionDeferredReason, descriptionDeferredBy, ...rest } = job;
          merged = { ...rest, ...entry.text };
        }
        if (entry.pairs.size > 0) merged = { ...merged, pairIndexes: [...entry.pairs].sort((a, b) => a - b) };
      }
      entry.row = { ...row, job: merged };
    },
    rows() {
      return [...byKey.values()].map(({ row, queries, sightings, readAt }) => ({
        ...row, queries: [...queries], sightings: [...sightings.values()], ...(readAt == null ? {} : { readAt }),
      }));
    },
  };
}
