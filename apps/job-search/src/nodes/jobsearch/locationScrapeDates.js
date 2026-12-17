import { JOB_SOURCE_BY_ID } from '../../../../../shared/src/utils/constants.js';
import { formatCompletionTimestamp } from '../../../../../shared/src/utils/completionTimestamp.js';
import { getSearchLocation, locationToLegacyText } from '../../../../../shared/src/utils/jobSearchLocations.js';
import { buildPassMemberData, listCardPasses } from '../../../../../shared/src/utils/jobSearchPasses.js';
import {
  jobSearchHistoricalAnchor,
} from '../../../../../shared/src/utils/jobSearchDateWindow.js';
import {
  coverageSourceIdsForLocation,
  formatCatchUpText,
  latestSourceCompletedAt,
  partitionSourcesByRescrapeAge,
  resolveJobSearchSourceWindows,
  sourcesBehindLatest,
} from '../../../../../shared/src/utils/jobSearchSourceCoverage.js';
import {
  initialJobSearchLookbackDays,
  nextJobSearchWindow,
} from '../../../../../shared/src/utils/jobSearchRunPrep.js';

/**
 * Date information for ONE location's view of the card data (the card itself
 * for the first location, buildPassMemberData's view for the others). Pure
 * apart from its inputs; nothing is stored.
 */
export function computeLocationScrapeDates({ data, nodeId, enabledSourceIds, now = Date.now() }) {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const coverageSourceIds = coverageSourceIdsForLocation(
    enabledSourceIds,
    locationToLegacyText(getSearchLocation(data)),
  );
  const lastCompletedRunAtText = formatCompletionTimestamp(latestSourceCompletedAt(data, coverageSourceIds));
  const doneLastCompletedRunAtText = formatCompletionTimestamp(latestSourceCompletedAt(data) || null);
  const behindSources = sourcesBehindLatest(data, nodeId, coverageSourceIds);
  const catchUpFreshEntries = behindSources.length === 0
    ? []
    : partitionSourcesByRescrapeAge(data, behindSources.map(entry => entry.sourceId), nowMs).fresh;
  const catchUpText = formatCatchUpText(behindSources, catchUpFreshEntries, {
    sourceName: sourceId => JOB_SOURCE_BY_ID[sourceId]?.name || sourceId,
    formatDate: timestamp => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(timestamp)),
    formatDateTime: timestamp => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp)),
  });
  const hasRetainedSearchHistory = jobSearchHistoricalAnchor(data, nodeId).timestamp != null;
  const upcomingSearchWindow = nextJobSearchWindow(data, nodeId);
  const upcomingSourceWindows = resolveJobSearchSourceWindows(
    data,
    nodeId,
    coverageSourceIds,
    new Date(nowMs),
    initialJobSearchLookbackDays(data),
  );
  const upcomingBroadestWindow = upcomingSourceWindows.runWindow;
  const upcomingWindowStarts = new Set([
    upcomingBroadestWindow.startTimestamp,
    ...Object.values(upcomingSourceWindows.sourceWindows).map(window => window.startTimestamp),
  ]);
  const upcomingWindowsDiffer = upcomingWindowStarts.size > 1;
  const upcomingSearchBoundary = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
    .format(new Date(upcomingBroadestWindow.startTimestamp));
  const nextSearchWindowDescription = `from ${upcomingSearchBoundary}${
    upcomingBroadestWindow.capped
      ? upcomingSearchWindow.anchor.timestamp == null
        ? ` (${initialJobSearchLookbackDays(data)}-day first scan)`
        : ' (365-day safety cap)'
      : upcomingSearchWindow.anchor.source === 'legacy-run-start'
        ? ' (safe legacy overlap)'
        : ''
  }${upcomingWindowsDiffer ? ' (only catching-up platforms go back that far)' : ''}`;
  return {
    lastCompletedRunAtText,
    doneLastCompletedRunAtText,
    catchUpText,
    hasRetainedSearchHistory,
    nextSearchWindowDescription,
  };
}

function countryLabel(location) {
  const code = String(location?.countryCode || '').toUpperCase();
  if (code === 'US') return 'USA';
  if (code === 'CA') return 'Canada';
  return String(location?.country || '').trim() || 'Unknown country';
}

/** Headings for each location; same-country locations are told apart. */
export function locationScrapeHeadings(locations) {
  const labels = locations.map(countryLabel);
  const detail = (location, mode) => {
    const city = String(location?.city || '').trim();
    const sub = String(location?.subdivision || '').trim();
    if (mode === 'sub') return sub || city;
    if (mode === 'city') return city || sub;
    return [city, sub].filter(Boolean).join(', ');
  };
  const headings = [...labels];
  for (const label of new Set(labels)) {
    const idxs = labels.map((entry, index) => (entry === label ? index : -1)).filter(index => index >= 0);
    if (idxs.length < 2) continue;
    for (const mode of ['sub', 'city', 'both']) {
      const candidates = idxs.map(index => {
        const text = detail(locations[index], mode);
        return text ? `${label} – ${text}` : label;
      });
      if (new Set(candidates).size === candidates.length) {
        idxs.forEach((index, at) => { headings[index] = candidates[at]; });
        break;
      }
      idxs.forEach((index, at) => { headings[index] = candidates[at]; });
    }
  }
  return headings;
}

/**
 * One entry per location, in card order. A single-location card yields one
 * entry with heading null (rendered exactly as before).
 */
export function buildLocationScrapeGroups({ data, nodeId, enabledSourceIds, now = Date.now() }) {
  const listed = listCardPasses(data);
  const passes = listed.length > 0 ? listed : [{ passKey: null, location: getSearchLocation(data) }];
  const multi = passes.length > 1;
  const headings = multi ? locationScrapeHeadings(passes.map(pass => pass.location)) : [null];
  return passes.map((pass, index) => {
    const memberData = buildPassMemberData(data, pass.passKey) || data;
    return {
      passKey: pass.passKey,
      heading: headings[index],
      ...computeLocationScrapeDates({ data: memberData, nodeId, enabledSourceIds, now }),
    };
  });
}
