/**
 * The bug report's line on how full a Job Board is (numbers only, no listing content).
 * Pure: the caller passes the capacity a Board intake step recorded.
 */

const MB = 1048576;

const finite = value => typeof value === 'number' && Number.isFinite(value);
const mb = value => (finite(value) ? `${(value / MB).toFixed(1)} MB` : '? MB');
const iso = (value) => {
  if (!finite(value) || value <= 0) return 'an unknown time';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'an unknown time' : date.toISOString();
};

function trimTerm(lastTrim, now) {
  if (!lastTrim || typeof lastTrim !== 'object') return 'no text trim in this process';
  const ago = finite(lastTrim.ts) ? `${Math.max(0, Math.round((now - lastTrim.ts) / 1000))}s ago` : 'at an unknown time';
  if (lastTrim.ok !== true) return `last text trim ${ago}: failed`;
  const count = value => (finite(value) ? value : '?');
  if (lastTrim.skipped === 'not-ready') return `last text trim ${ago}: skipped (BigQuery not ready)${slimTerm(lastTrim.slim)}`;
  const base = `last text trim ${ago}: freed text of ${count(lastTrim.trimmed)} listing(s) (${count(lastTrim.stubbed)} as stubs; ${count(lastTrim.candidates)} checked, ${count(lastTrim.confirmed)} confirmed in BigQuery)`;
  const hashed = finite(lastTrim.hashed) && lastTrim.hashed > 0 ? `; ${lastTrim.hashed} stub(s) now keep their criteria by hash` : '';
  return `${base}${excludedTerm(lastTrim.excluded)}${slimTerm(lastTrim.slim)}${hashed}`;
}

/** Why hidden rows that still hold their text were not checked (counts only), or '' for an old receipt. */
function excludedTerm(excluded) {
  if (!excluded || typeof excluded !== 'object') return '';
  const n = value => (finite(value) ? value : '?');
  return `; of ${n(excluded.inTrimSet)} hidden row(s) that could become stubs, kept whole: card ${n(excluded.protectedCard)}, location sibling ${n(excluded.locationSibling)}, re-judge by another plan ${n(excluded.otherPlan)}, preference override ${n(excluded.override)}`;
}

const SLIM_SKIPS = new Set(['no-fetch', 'override', 'not-ready', 'none-eligible']);

/** The stub-slimming clause of a trim receipt (fixed codes and numbers only), or '' for an old receipt. */
function slimTerm(slim) {
  if (!slim || typeof slim !== 'object') return '';
  if (slim.skipped) return `; stub slimming skipped (${SLIM_SKIPS.has(slim.skipped) ? slim.skipped : 'unknown'})`;
  const n = value => (finite(value) ? value : '?');
  const failure = typeof slim.failure === 'string' && slim.failure ? `, failed: ${slim.failure}` : (slim.failed === true ? ', a fetch failed' : '');
  return `; stub slimming: ${n(slim.eligible)} eligible, ${n(slim.fetched)} fetched, ${n(slim.slimmed)} slimmed, ${n(slim.remaining)} still to slim (missing ${n(slim.missing)}, not matching ${n(slim.notMatching)}, nothing to slim ${n(slim.nothingToSlim)}, changed ${n(slim.changed)})${failure}`;
}

/**
 * The Board's file on disk beside what it needs to hold (numbers only), or
 * nothing for an old record. A file several times its live size is listings
 * written again and again between two clean-ups (report 2026-12-09: 420 MB on
 * disk for 129 MB held, which nothing in the report showed).
 */
function fileTerm(capacity) {
  const file = capacity.file;
  if (!file || typeof file !== 'object' || !finite(file.bytes)) return [];
  const lines = finite(file.lines) && finite(file.needed) ? ` in ${file.lines} line(s) for ${file.needed} kept` : '';
  const heavy = capacity.liveBytes > 0 && file.bytes >= capacity.liveBytes * 3 ? ' ⚠️ over three times what it holds' : '';
  return [`file on disk ${mb(file.bytes)}${lines}${heavy}`];
}

/** `  - Capacity: ...` for one Board's recorded capacity, or null when it is missing or invalid. */
export function boardCapacityReportLine(capacity, { now = Date.now() } = {}) {
  if (!capacity || typeof capacity !== 'object' || !finite(capacity.liveBytes) || !finite(capacity.cap) || !finite(capacity.stopAt)) return null;
  const bytes = capacity.bytes && typeof capacity.bytes === 'object' ? capacity.bytes : {};
  const parts = [
    `holds ${mb(capacity.liveBytes)} of the ${mb(capacity.cap)} cap (stops reading new listings at ${mb(capacity.stopAt)})`,
    capacity.full ? `full since ${iso(capacity.fullSince)}` : 'not full',
    capacity.stopped ? `⚠️ new listings waiting in the job stream since ${iso(capacity.stoppedSince)}` : 'reading new listings',
    `held by: shown cards ${mb(bytes.shownCards)}, hidden scored ${mb(bytes.hiddenScored)}, filtered ${mb(bytes.filtered)}, waiting for a description ${mb(bytes.waiting)}, unscored ${mb(bytes.unscored)}, deleted/dropped ${mb(bytes.dropped)}, stubs ${mb(bytes.stubbedRows)}, other ${mb(bytes.otherRows)}`,
    trimTerm(capacity.lastTrim, now),
    ...fileTerm(capacity),
    ...(finite(capacity.at) && now - capacity.at >= 60_000 ? [`measured ${Math.round((now - capacity.at) / 1000)}s ago`] : []),
  ];
  return `  - Capacity: ${parts.join(' · ')}`;
}
