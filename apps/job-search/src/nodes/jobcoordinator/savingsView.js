/**
 * Pure formatting for the Coordinator's savings statistics (design: "Savings
 * statistics"). The main process returns `coordinatorSavings`; everything here
 * turns it into the plain sentences the Savings panel shows. Estimates only.
 */

export const SAVINGS_HINT_TEXT = 'These Job Searches barely overlap. Running them separately may cost the same or less, because each search\'s extra matches cost page loads.';

const PLATFORM_NAMES = {
  indeed: 'Indeed',
  glassdoor: 'Glassdoor',
  ziprecruiter: 'ZipRecruiter',
  google: 'Google',
  linkedin: 'LinkedIn',
  dice: 'Dice',
  usajobs: 'USAJobs',
  remoteok: 'RemoteOK',
  weworkremotely: 'We Work Remotely',
};

// Seconds one detail open costs (same figures as coordinatorSavings.js PACING), for the reuse line only.
const DETAIL_SECONDS = { glassdoor: 30, indeed: 2.5, ziprecruiter: 6, google: 0.85 };
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const plural = (count, one, many) => (count === 1 ? one : many);

export function platformName(sourceId) {
  return PLATFORM_NAMES[sourceId] || String(sourceId);
}

/** The panel shows only for a complete, current-run savings record. */
export function savingsShouldShow({ hubState, savings, runId }) {
  return hubState === 'done'
    && !!savings && typeof savings === 'object'
    && savings.complete === true
    && typeof savings.runId === 'string' && savings.runId !== ''
    && savings.runId === runId;
}

export function formatMinutes(seconds) {
  const minutes = Math.round(Math.abs(num(seconds)) / 60);
  return minutes < 1 ? 'under 1 min' : `${minutes} min`;
}

/** Per-platform pages (panels for Glassdoor) saved or added, and the time that is worth. */
export function platformSavings(sourceId, entry) {
  const e = entry || {};
  const pages = num(e.resultsPagesSolo) - num(e.resultsPagesActual);
  const details = num(e.detailSolo) - num(e.detailActual);
  const savedUnits = pages + details;
  const savedSeconds = pages * num(e.secondsPerPage) + details * num(e.secondsPerDetail);
  const allZero = [e.resultsPagesActual, e.resultsPagesSolo, e.detailActual, e.detailSolo, e.extraDetail].every(v => num(v) === 0);
  return {
    sourceId, name: platformName(sourceId), savedUnits, savedSeconds, allZero,
    unit: sourceId === 'glassdoor' ? 'panel' : 'page',
    extraDetail: num(e.extraDetail),
    secondsPerDetail: num(e.secondsPerDetail),
  };
}

function savingLine(row) {
  const count = Math.abs(row.savedUnits);
  const unit = plural(count, row.unit, `${row.unit}s`);
  if (row.savedSeconds < 0 || (row.savedSeconds === 0 && row.savedUnits < 0)) {
    return `${row.name}: ${count} extra ${unit} ≈ ${formatMinutes(row.savedSeconds)}`;
  }
  return `${row.name}: ${count} ${unit} saved ≈ ${formatMinutes(row.savedSeconds)}`;
}

/**
 * @param {object} savings the `coordinatorSavings` record
 * @param {Object<string,string>} memberLabels memberId -> label
 */
export function buildSavingsView(savings, memberLabels = {}) {
  if (!savings || typeof savings !== 'object') return null;
  const rows = Object.entries(savings.platforms || {})
    .map(([sourceId, entry]) => platformSavings(sourceId, entry))
    .filter(row => !row.allZero);
  const platformLines = rows.map(savingLine);
  const totalSeconds = rows.reduce((sum, row) => sum + row.savedSeconds, 0);
  const totalLine = rows.length === 0 ? null
    : totalSeconds < 0 ? `Total: ≈ ${formatMinutes(totalSeconds)} extra`
      : `Total: ≈ ${formatMinutes(totalSeconds)} saved`;

  const extraDetailLines = rows.filter(row => row.extraDetail > 0).map(row => (
    `${row.name}: ${row.extraDetail} extra detail ${plural(row.extraDetail, row.unit, `${row.unit}s`)} ≈ ${formatMinutes(row.extraDetail * row.secondsPerDetail)}`
  ));

  // Detail text served from the listing archive (not part of the solo comparison above).
  const reuse = savings.archive?.detailReuse?.platforms && typeof savings.archive.detailReuse.platforms === 'object' ? savings.archive.detailReuse.platforms : {};
  const reuseLines = Object.entries(reuse).map(([sourceId, entry]) => {
    const served = Math.max(0, Math.round(num(entry?.servedKept)));
    if (served === 0) return null;
    const unit = sourceId === 'glassdoor' ? 'panel' : 'page';
    const seconds = served * num(DETAIL_SECONDS[sourceId]);
    return `${platformName(sourceId)}: ${served} ${plural(served, unit, `${unit}s`)} reused from earlier runs${seconds > 0 ? ` ≈ ${formatMinutes(seconds)}` : ''}`;
  }).filter(Boolean);

  const extraAiLines = Math.max(0, Math.round(num(savings.extraAiLines)));
  const extraAiLine = extraAiLines > 0 ? `Up to ${extraAiLines} extra title ${plural(extraAiLines, 'check', 'checks')}` : null;

  const extraCoverageLines = Object.entries(savings.extraCoverage || {})
    .filter(([, count]) => num(count) > 0)
    .map(([memberId, count]) => `${memberLabels[memberId] || 'Job Search'}: ${num(count)} extra ${plural(num(count), 'match', 'matches')} from the other searches' queries`);

  const overlap = savings.overlap || {};
  const passed = num(overlap.passedListings);
  const overlapLine = passed > 0
    ? `${Math.round((num(overlap.multiMember) / passed) * 100)}% of matched listings matched two or more searches`
    : null;

  return {
    platformLines, totalLine, extraDetailLines, extraAiLine, extraCoverageLines, overlapLine, reuseLines,
    hint: savings.hint === true ? SAVINGS_HINT_TEXT : null,
    caveats: Array.isArray(savings.caveats) ? savings.caveats.filter(c => typeof c === 'string' && c.trim()) : [],
  };
}
