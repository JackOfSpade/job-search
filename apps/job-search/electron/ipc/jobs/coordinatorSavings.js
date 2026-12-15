/**
 * Savings statistics for a Job Search Coordinator run: what the shared scrape
 * loaded against what each member would have loaded running alone. That solo
 * run never happened, so every number is an estimate (design: "Savings
 * statistics").
 *
 * It is built only from rows the run actually opened and saved, which is why a
 * resume can rebuild it from the staging ledger. A card every member rejected
 * on its results page was never opened, and a member running alone would have
 * rejected it too, so it counts on neither side. Each opened row says which
 * (query, location) pairs found it (`pairIndexes`) and how each member's page
 * title screen answered (`roleScreens`).
 */
import { sourceJobKey } from '../../../../../shared/src/utils/jobIdentity.js';

/** Platforms where a saved row cost its own detail page or panel. */
const DETAIL_PLATFORMS = new Set(['glassdoor', 'indeed', 'ziprecruiter', 'google']);

/**
 * Rough pacing, seconds per load, used only for the "≈ N min" estimate. From
 * the 2026-11 pacing notes: Glassdoor allows 10 panels per 5 minutes; the
 * others are the paced averages the scrapers wait for.
 */
const PACING = {
  glassdoor: { page: 6, detail: 30 },
  indeed: { page: 5, detail: 2.5 },
  ziprecruiter: { page: 5, detail: 6 },
  google: { page: 3, detail: 0.85 },
  linkedin: { page: 2, detail: 0 },
  dice: { page: 1, detail: 0 },
};
const DEFAULT_PACING = { page: 1, detail: 0 };

const CAVEATS = [
  'Estimate: it assumes each search, run alone, would have found the same listings on the same pages. Seen history and ordering can make a real solo run differ a little.',
  'Results pages are shared only where the query and the location both match.',
  'Searches with different page depths or job limits are counted only to their own depth and limit.',
  'LinkedIn and Dice description reads are not counted.',
];

function finiteCap(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : Infinity;
}

export function createCoordinatorSavingsRecorder(ctx) {
  const members = Array.isArray(ctx?.members) ? ctx.members : [];
  const pairMembers = Array.isArray(ctx?.pairMembers) ? ctx.pairMembers : [];
  const pairsByMember = new Map(members.map(member => [member.memberId, new Set(
    pairMembers.map((ids, index) => (ids.includes(member.memberId) ? index : -1)).filter(index => index >= 0),
  )]));
  // sourceId -> pairIndex -> Set(page)
  const pages = new Map();
  // sourceId -> Map(listingKey -> { pairs: Set, rejectedBy: Set }) in first-saved order
  const opened = new Map();
  // listingKey -> { passed: Set(memberId), pairs: Set }
  const screened = new Map();
  // sourceId -> Map(listingKey -> Set(pair)): every pair whose results page
  // showed the card, including copies the cross-query dedup dropped.
  const sighted = new Map();
  const notePage = (sourceId, pair, page) => {
    if (!pages.has(sourceId)) pages.set(sourceId, new Map());
    const byPair = pages.get(sourceId);
    if (!byPair.has(pair)) byPair.set(pair, new Set());
    if (Number.isSafeInteger(page)) byPair.get(pair).add(page);
  };

  /** Cards a results page showed, before dedup. Credits ownership and pages, never a detail open. */
  const recordSighting = ({ sourceId, queryIndex, page, jobs }) => {
    if (typeof sourceId !== 'string' || !sourceId || !Number.isSafeInteger(queryIndex)) return;
    notePage(sourceId, queryIndex, page);
    if (!sighted.has(sourceId)) sighted.set(sourceId, new Map());
    const byKey = sighted.get(sourceId);
    for (const job of Array.isArray(jobs) ? jobs : []) {
      const key = sourceJobKey({ ...job, source: sourceId });
      if (!key) continue;
      if (!byKey.has(key)) byKey.set(key, new Set());
      byKey.get(key).add(queryIndex);
    }
  };

  const recordPage = ({ sourceId, page, jobs }) => {
    if (typeof sourceId !== 'string' || !sourceId) return;
    for (const job of Array.isArray(jobs) ? jobs : []) {
      const pairs = Array.isArray(job?.pairIndexes) ? job.pairIndexes.filter(Number.isSafeInteger) : [];
      if (pairs.length === 0) continue;
      for (const pair of pairs) notePage(sourceId, pair, page);
      const key = sourceJobKey({ ...job, source: sourceId });
      if (!key) continue;
      if (!opened.has(sourceId)) opened.set(sourceId, new Map());
      const rows = opened.get(sourceId);
      const entry = rows.get(key) || { pairs: new Set(), rejectedBy: new Set() };
      for (const pair of pairs) entry.pairs.add(pair);
      for (const [memberId, verdict] of Object.entries(job?.roleScreens || {})) {
        if (verdict?.outcome === 'mismatch') entry.rejectedBy.add(memberId);
      }
      rows.set(key, entry);
    }
  };

  /**
   * Rows after the post-gather role screen: who passed each listing, for
   * coverage and overlap. A member passes unless its settings dropped the row
   * or its screen said mismatch; a member with no titles screens nothing and
   * so passes everything it was not dropped for.
   */
  const recordScreened = (jobs, isDropped = () => false) => {
    for (const job of Array.isArray(jobs) ? jobs : []) {
      const key = sourceJobKey(job);
      if (!key) continue;
      const entry = screened.get(key) || { passed: new Set(), pairs: new Set() };
      for (const pair of Array.isArray(job?.pairIndexes) ? job.pairIndexes : []) entry.pairs.add(pair);
      for (const member of members) {
        const verdict = job?.roleScreens?.[member.memberId];
        if (!isDropped(job, member.memberId) && verdict?.outcome !== 'mismatch') entry.passed.add(member.memberId);
      }
      screened.set(key, entry);
    }
  };

  const ownsAny = (memberId, pairs) => {
    const own = pairsByMember.get(memberId);
    for (const pair of pairs) if (own?.has(pair)) return true;
    return false;
  };

  const summary = ({ complete = false } = {}) => {
    const platforms = {};
    const sources = new Set([...pages.keys(), ...opened.keys()]);
    for (const sourceId of sources) {
      const byPair = pages.get(sourceId) || new Map();
      const resultsPagesActual = [...byPair.values()].reduce((sum, set) => sum + set.size, 0);
      let resultsPagesSolo = 0;
      for (const member of members) {
        const depth = finiteCap(member?.collectionLimits?.pagesPerPlatform);
        for (const pair of pairsByMember.get(member.memberId) || []) {
          resultsPagesSolo += Math.min(depth, byPair.get(pair)?.size || 0);
        }
      }
      const rows = opened.get(sourceId) || new Map();
      // Fold in the pairs that saw a card the dedup kept from them.
      for (const [key, pairSet] of sighted.get(sourceId) || []) {
        const entry = rows.get(key);
        if (entry) for (const pair of pairSet) entry.pairs.add(pair);
      }
      const isDetail = DETAIL_PLATFORMS.has(sourceId);
      const detailActual = isDetail ? rows.size : 0;
      let detailSolo = 0;
      let extraDetail = 0;
      if (isDetail) {
        for (const member of members) {
          const cap = finiteCap(member?.collectionLimits?.jobsPerPlatform);
          let count = 0;
          for (const entry of rows.values()) {
            if (count >= cap) break;
            if (ownsAny(member.memberId, entry.pairs) && !entry.rejectedBy.has(member.memberId)) count += 1;
          }
          detailSolo += count;
        }
        for (const entry of rows.values()) {
          const passers = members.filter(member => !entry.rejectedBy.has(member.memberId)).map(member => member.memberId);
          if (passers.length > 0 && !passers.some(memberId => ownsAny(memberId, entry.pairs))) extraDetail += 1;
        }
      }
      const pacing = PACING[sourceId] || DEFAULT_PACING;
      platforms[sourceId] = {
        resultsPagesActual, resultsPagesSolo, detailActual, detailSolo, extraDetail,
        secondsPerPage: pacing.page, secondsPerDetail: pacing.detail,
      };
    }

    // Title-screen lines sent for a group none of whose members asked for the listing's query.
    let extraAiLines = 0;
    const groups = Array.isArray(ctx?.titleGroups) ? ctx.titleGroups : [];
    for (const rows of opened.values()) {
      for (const entry of rows.values()) {
        for (const group of groups) {
          if (!(group.memberIds || []).some(memberId => ownsAny(memberId, entry.pairs))) extraAiLines += 1;
        }
      }
    }

    const extraCoverage = Object.fromEntries(members.map(member => [member.memberId, 0]));
    let passedListings = 0;
    let multiMember = 0;
    for (const entry of screened.values()) {
      if (entry.passed.size === 0) continue;
      passedListings += 1;
      if (entry.passed.size >= 2) multiMember += 1;
      for (const memberId of entry.passed) if (!ownsAny(memberId, entry.pairs)) extraCoverage[memberId] += 1;
    }
    const share = passedListings > 0 ? multiMember / passedListings : 0;
    return {
      version: 1,
      complete: complete === true,
      platforms,
      extraAiLines,
      extraCoverage,
      overlap: { passedListings, multiMember, share },
      hint: passedListings >= 20 && share < 0.05,
      caveats: CAVEATS,
    };
  };

  return { recordPage, recordSighting, recordScreened, summary };
}

/**
 * Adds how many hours of postings each platform's walk reached back (run start minus the platform's
 * window start) to a savings summary, so run telemetry can compare cost per new listing across
 * rescrape intervals. Platforms without a usable window keep their record unchanged.
 */
export function withWalkWindowHours(summary, windowStartFor, collectionStartedAt) {
  const runStart = Number(collectionStartedAt);
  if (!summary?.platforms || !Number.isFinite(runStart) || typeof windowStartFor !== 'function') return summary;
  const platforms = {};
  for (const [sourceId, entry] of Object.entries(summary.platforms)) {
    const start = Number(windowStartFor(sourceId));
    platforms[sourceId] = Number.isFinite(start) && runStart >= start
      ? { ...entry, windowHours: Math.round((runStart - start) / 3600000) }
      : entry;
  }
  return { ...summary, platforms };
}
