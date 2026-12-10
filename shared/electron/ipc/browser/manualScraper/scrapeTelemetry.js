// Everything that writes or reads manualScraperTelemetry: event/origin/anomaly rings,
// per-source scrape pace, the liveness beat and in-flight marker, the console/network
// noise filter, run resets and the public snapshot getter.

import {
  manualScraperTelemetry,
  activitySinkState,
  currentScrapeCall,
  effectiveSourceId,
  scrapeScopeIdentity,
  scrapeScopeKey,
  sourceSlot,
} from './scrapeState.js';
import { logger } from '../../../logger.js';
import { PLATFORM_DEFAULT_HOSTS } from '../../platformProfileIds.js';

// Sizes of the recency windows kept in the telemetry below.
const EVENT_RING_MAX = 30;

// Three manual sources x ten queries x (started + finished), plus source rows.
const ORIGIN_RING_MAX = 72;

// Origin rows that are pinned in the origin ring: each source's FIRST
// source-start and the first row of each location-* phase. Per-query rows
// (query-start, reveal-finished) and source-finished can be evicted on a long
// run; pinned rows only when every retained row is pinned. Keys are
// `${scope key}\u0000${phase}` (scrapeScopeKey: the run and site inside a job
// run), so a second Coordinator's run of the same platform pins its own rows.
// Reset with the rest of the run telemetry.
const pinnedOriginKeys = new Set();
const pinnedOriginEntries = new WeakSet();

function isPinnableOriginPhase(phase) {
  return phase === 'source-start' || (typeof phase === 'string' && phase.startsWith('location-'));
}

function pushOriginRow(entry) {
  const origins = manualScraperTelemetry.origins;
  if (isPinnableOriginPhase(entry.phase)) {
    const key = `${scrapeScopeKey(entry.sourceId || effectiveSourceId() || 'unknown')}\u0000${entry.phase}`;
    if (!pinnedOriginKeys.has(key)) {
      pinnedOriginKeys.add(key);
      pinnedOriginEntries.add(entry);
    }
  }
  origins.push(entry);
  while (origins.length > ORIGIN_RING_MAX) {
    const evictAt = origins.findIndex(row => !pinnedOriginEntries.has(row));
    origins.splice(evictAt >= 0 ? evictAt : 0, 1);
    manualScraperTelemetry.originsDropped = (Number(manualScraperTelemetry.originsDropped) || 0) + 1;
  }
}

const ANOMALY_RING_MAX = 20;

// ── Per-source scrape pace ────────────────────────────────────────────────────
// Diagnostics ONLY. Each record answers: how many list pages and detail pages
// were opened, how many verification checks appeared (list vs detail), how many
// detail pages opened between consecutive checks, and where wall time went.
// Every writer below funnels through updateScrapePace and swallows its own
// errors: a telemetry fault must never unwind a scrape's await chain.
const PACE_BETWEEN_CHALLENGES_LIMIT = 20;

const PACE_DETAIL_PAGE_LOG_EVERY = 10;

// A pace record is kept per run and site (scrapeScopeKey), so two Coordinators,
// or www.indeed.com and ca.indeed.com, never add to one another's counts.
function paceRecordFor(sourceId, meta = {}) {
  const id = String(sourceId || 'unknown');
  const key = scrapeScopeKey(id);
  let pace = manualScraperTelemetry.pace[key];
  if (!pace) {
    const identity = scrapeScopeIdentity(id);
    pace = {
      sourceId: id,
      ...(identity.runId ? { runId: identity.runId, nodeId: identity.nodeId } : {}),
      ...(identity.host ? { host: identity.host } : {}),
      srcName: null,
      startedAt: Date.now(),
      queryIndex: 1,
      queryTotal: null,
      listPages: 0,
      detailOpened: 0,
      challenges: { list: 0, detail: 0 },
      challengeWaitMs: 0,
      spacingWaitMs: 0,
      detailLoadMs: 0,
      // Detail pages opened since the LAST check started — one value per check
      // (only the last PACE_BETWEEN_CHALLENGES_LIMIT are kept).
      opensBetweenChallenges: [],
      opensSinceLastChallenge: 0,
      lastChallengeAt: null,
      // Non-null while a check is on screen but unsolved: its elapsed time is
      // reported as ongoing rather than silently dropped from the totals.
      openChallengeSince: null,
      // How each finished check ended, by what input reached the page meanwhile
      // (challengeInputProbe.js): 'input' | 'movement' | 'none' | 'unknown'.
      checkInput: { input: 0, movement: 0, none: 0, unknown: 0 },
      // What was on screen when a card-walk failure streak STARTED
      // (panelWalkInterrupt.js). Only the first failure of a streak is counted,
      // so three failing cards behind one check is one interruption, not three.
      // 'none'/'unknown' are counted but never printed.
      panelInterrupts: { check: 0, popup: 0, covered: 0, none: 0, unknown: 0 },
    };
    manualScraperTelemetry.pace[key] = pace;
  }
  // Identity is refreshed by whichever hook knows it; the record itself is
  // normally created by resetScrapePace at source start.
  if (meta.srcName) pace.srcName = meta.srcName;
  if (Number(meta.queryIndex) > 0) pace.queryIndex = Number(meta.queryIndex);
  if (Number(meta.queryTotal) > 0) pace.queryTotal = Number(meta.queryTotal);
  return pace;
}

function updateScrapePace(sourceId, meta = {}, mutate = () => {}) {
  try {
    const pace = paceRecordFor(sourceId, meta);
    mutate(pace);
    return pace;
  } catch {
    return null; // fail-soft by contract
  }
}

export function formatWaitDuration(ms) {
  const sec = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m${String(sec % 60).padStart(2, '0')}s`;
}

// Wall time spent on verification checks, INCLUDING the one on screen right now:
// an open check is ongoing, not completed — a report written mid-challenge must
// still show where the time went.
function paceChallengeWaitMs(pace, now = Date.now()) {
  const completed = Math.max(0, Number(pace?.challengeWaitMs) || 0);
  const open = pace?.openChallengeSince ? Math.max(0, Number(now) - Number(pace.openChallengeSince)) : 0;
  return completed + open;
}

function logScrapePaceSummary(pace) {
  try {
    const line = formatScrapePaceLine(pace);
    if (line) logger.info(`[BrowserScraper] ${line}`);
  } catch {
    // fail-soft: logging must never break a scrape
  }
}

// Reset (create) a source's record — called at source start so a re-dispatched
// source cannot inherit an earlier attempt's counts.
export function resetScrapePace(sourceId, meta = {}) {
  try {
    delete manualScraperTelemetry.pace[scrapeScopeKey(String(sourceId || 'unknown'))];
  } catch {
    // ignore — the record is rebuilt below regardless
  }
  return updateScrapePace(sourceId, meta);
}

export function notePaceListPage(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    pace.listPages += 1;
    const at = Number(meta.now) || Date.now();
    pace.firstListPageAt ||= at;
    pace.lastListPageAt = at;
  });
}

// Cards the per-page title screen removed before they were opened. Skipped
// cards shorten the time spent on each results page, so the next results page
// is requested sooner; the pace line prints both so a check can be read
// against the page rate that preceded it.
export function notePaceTitleScreen(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    pace.titleScreenChecked = (Number(pace.titleScreenChecked) || 0) + Math.max(0, Number(meta.checked) || 0);
    pace.titleScreenSkipped = (Number(pace.titleScreenSkipped) || 0) + Math.max(0, Number(meta.skipped) || 0);
  });
}

// A check that ended a source's walk on a results page (Indeed stops there for
// a person to solve). Keeps how many results pages had been read and how long
// they took, so the page rate at the moment of the check survives the run.
export function notePaceListCheckStop(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    const at = Number(meta.now) || Date.now();
    pace.challenges.list = (Number(pace.challenges.list) || 0) + 1;
    pace.listCheckStop = {
      listPages: Math.max(0, Number(pace.listPages) || 0),
      elapsedMs: pace.firstListPageAt ? Math.max(0, at - Number(pace.firstListPageAt)) : 0,
    };
  });
}

export function notePaceDetailOpened(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    pace.detailOpened += 1;
    pace.opensSinceLastChallenge += 1;
    pace.detailLoadMs += Math.max(0, Number(meta.loadMs) || 0);
    if (pace.detailOpened % PACE_DETAIL_PAGE_LOG_EVERY === 0) logScrapePaceSummary(pace);
  });
}

// Glassdoor's description route (glassdoorJobPage.js): running source totals of
// descriptions read from job pages vs the panel fallback, and the fixed code
// for why the job-page route stopped. Counts and codes only.
const DESCRIPTION_ROUTE_STOP_CODES = new Set(['none', 'unreadable', 'no-reads', '429-first', '429-second', 'challenge']);
// Why rows could not use their own job page: fixed codes and counts only.
const DESCRIPTION_ROUTE_INELIGIBLE_LABELS = Object.freeze({
  'other-country': 'on another Glassdoor country site than the search',
  'not-job-listing': 'not a Glassdoor job page link',
  'not-https': 'not an https link',
  'bad-url': 'unreadable link',
  'list-unknown': 'search page address unknown',
});

export function descriptionRouteIneligibleCounts(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const code of Object.keys(DESCRIPTION_ROUTE_INELIGIBLE_LABELS)) {
    const n = Math.max(0, Math.floor(Number(value[code]) || 0));
    if (n > 0) out[code] = n;
  }
  return out;
}

/** "12 not a Glassdoor job page link, …" or '' when every row could use its job page. */
export function describeDescriptionRouteIneligible(value) {
  return Object.entries(descriptionRouteIneligibleCounts(value))
    .map(([code, n]) => `${n} ${DESCRIPTION_ROUTE_INELIGIBLE_LABELS[code]}`)
    .join(', ');
}

export function notePaceDescriptionRoute(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    pace.descriptionRoute = {
      fromJobPage: Math.max(0, Number(meta.fromJobPage) || 0),
      fromPanel: Math.max(0, Number(meta.fromPanel) || 0),
      stopReason: DESCRIPTION_ROUTE_STOP_CODES.has(meta.stopReason) ? meta.stopReason : 'none',
      ineligible: descriptionRouteIneligibleCounts(meta.ineligible),
    };
  });
}

export function notePaceSpacingWait(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    pace.spacingWaitMs += Math.max(0, Number(meta.waitMs) || 0);
  });
}

// `challengeOnly` is how waitForReady was entered: true means a DETAIL page is on
// screen (detail-page gate), false means list navigation/extraction.
export function notePaceChallengeStart(sourceId, meta = {}) {
  const at = Number(meta.now) || Date.now();
  return updateScrapePace(sourceId, meta, pace => {
    const context = meta.challengeOnly ? 'detail' : 'list';
    pace.challenges[context] = (Number(pace.challenges[context]) || 0) + 1;
    pace.opensBetweenChallenges.push(pace.opensSinceLastChallenge);
    if (pace.opensBetweenChallenges.length > PACE_BETWEEN_CHALLENGES_LIMIT) {
      pace.opensBetweenChallenges.splice(0, pace.opensBetweenChallenges.length - PACE_BETWEEN_CHALLENGES_LIMIT);
    }
    pace.opensSinceLastChallenge = 0;
    pace.lastChallengeAt = at;
    pace.openChallengeSince = at;
    pace.openChallenge = null;
  });
}

// What the input probe has counted on the check that is open right now, so a
// report written DURING a wait can say whether anyone clicked and how often the
// site loaded its check page again. Counts only.
export function notePaceChallengeProgress(sourceId, meta = {}) {
  const c = meta.counts && typeof meta.counts === 'object' ? meta.counts : null;
  if (!c) return null;
  const n = value => Math.max(0, Number(value) || 0);
  return updateScrapePace(sourceId, meta, pace => {
    if (!pace.openChallengeSince) return;
    pace.openChallenge = {
      clicks: n(c.clicks), keys: n(c.keys), frameFocus: n(c.frameFocus),
      documents: n(c.documents), failedAttempts: n(c.failedAttempts),
    };
  });
}

export function notePaceChallengeEnd(sourceId, meta = {}) {
  const at = Number(meta.now) || Date.now();
  return updateScrapePace(sourceId, meta, pace => {
    if (pace.openChallengeSince) {
      pace.challengeWaitMs += Math.max(0, at - Number(pace.openChallengeSince));
      pace.openChallengeSince = null;
    }
    pace.openChallenge = null;
    if (meta.input) {
      const kind = ['input', 'movement', 'none'].includes(meta.input) ? meta.input : 'unknown';
      pace.checkInput ||= { input: 0, movement: 0, none: 0, unknown: 0 };
      pace.checkInput[kind] = (Number(pace.checkInput[kind]) || 0) + 1;
    }
    logScrapePaceSummary(pace);
  });
}

// Glassdoor panel request-limit waits (expandByPanel waitForPanelWindow): the
// walk paused to keep panel requests under the site's 5-minute limit. Counted
// per source so the pace line shows the time even when no batch summary
// survives in the recency ring.
export function notePacePanelWindowWait(sourceId, meta = {}) {
  return updateScrapePace(sourceId, meta, pace => {
    pace.panelWindowWaits = (Number(pace.panelWindowWaits) || 0) + 1;
    pace.panelWindowWaitMs = (Number(pace.panelWindowWaitMs) || 0) + Math.max(0, Number(meta.waitMs) || 0);
  });
}

// Diagnostics-only companion to the card walk: what was on screen when a click
// or panel-read failure streak STARTED. Counted at stage 'first' only, so one
// covered page cannot turn into one count per failing card.
export function notePacePanelInterrupt(sourceId, meta = {}) {
  const verdict = ['check', 'popup', 'covered', 'none', 'unknown'].includes(meta.verdict) ? meta.verdict : 'unknown';
  return updateScrapePace(sourceId, meta, pace => {
    pace.panelInterrupts ||= { check: 0, popup: 0, covered: 0, none: 0, unknown: 0 };
    pace.panelInterrupts[verdict] = (Number(pace.panelInterrupts[verdict]) || 0) + 1;
  });
}

// One-line summary shared by the log stream and the bug report, e.g.
// "ZipRecruiter pace: query 1/11 · 16 detail pages · 2 list pages · 9 checks
//  (9 detail, 0 list) · detail pages between checks 1,1,2,1,4 · waiting on you
//  7m12s · spacing 4m03s · page loads 1m10s · 54s per detail page"
export function formatScrapePaceLine(pace, now = Date.now()) {
  if (!pace || typeof pace !== 'object') return '';
  const at = Number(now) || Date.now();
  const duration = formatWaitDuration;
  const detailChecks = Math.max(0, Number(pace.challenges?.detail) || 0);
  const listChecks = Math.max(0, Number(pace.challenges?.list) || 0);
  const checks = detailChecks + listChecks;
  const detailOpened = Math.max(0, Number(pace.detailOpened) || 0);
  const listPages = Math.max(0, Number(pace.listPages) || 0);
  const between = Array.isArray(pace.opensBetweenChallenges)
    ? pace.opensBetweenChallenges.map(n => String(Number(n) || 0)).join(',')
    : '';
  const waitMs = paceChallengeWaitMs(pace, at);
  const spacingMs = Math.max(0, Number(pace.spacingWaitMs) || 0);
  const loadMs = Math.max(0, Number(pace.detailLoadMs) || 0);
  const perDetailMs = detailOpened > 0 ? (waitMs + spacingMs + loadMs) / detailOpened : 0;
  const queryTotal = Number(pace.queryTotal) || 0;
  const bits = [
    `query ${Number(pace.queryIndex) || 1}${queryTotal > 0 ? `/${queryTotal}` : ''}`,
    `${detailOpened} detail page${detailOpened === 1 ? '' : 's'}`,
    `${listPages} list page${listPages === 1 ? '' : 's'}`,
    ...(() => {
      // Average gap between results pages, first read to last read.
      const span = Number(pace.lastListPageAt) - Number(pace.firstListPageAt);
      return listPages >= 2 && span > 0 ? [`one list page per ${Math.round(span / (listPages - 1) / 1000)}s`] : [];
    })(),
    ...(() => {
      const checked = Math.max(0, Number(pace.titleScreenChecked) || 0);
      return checked > 0 ? [`title screen skipped ${Math.max(0, Number(pace.titleScreenSkipped) || 0)} of ${checked} cards before opening`] : [];
    })(),
    ...(() => {
      const stop = pace.listCheckStop;
      if (!stop || typeof stop !== 'object') return [];
      const pages = Math.max(0, Number(stop.listPages) || 0);
      const elapsed = Math.max(0, Number(stop.elapsedMs) || 0);
      return [`check stopped the walk after ${pages} list page${pages === 1 ? '' : 's'} in ${duration(elapsed)}${pages >= 2 && elapsed > 0 ? ` (${Math.round(elapsed / (pages - 1) / 1000)}s per page)` : ''}`];
    })(),
    `${checks} check${checks === 1 ? '' : 's'} (${detailChecks} detail, ${listChecks} list)`,
    `detail pages between checks ${between || 'n/a'}`,
    `waiting on you ${duration(waitMs)}${pace.openChallengeSince ? ` (check still open${(() => {
      const open = pace.openChallenge;
      if (!open || typeof open !== 'object') return '';
      const n = value => Math.max(0, Number(value) || 0);
      return `: ${n(open.clicks)} click(s), ${n(open.keys)} key press(es), ${n(open.frameFocus)} into-check focus, check page loaded ${n(open.documents)} time(s), served again after input ${n(open.failedAttempts)} time(s)`;
    })()})` : ''}`,
    ...(() => {
      const input = pace.checkInput || {};
      const counts = ['input', 'movement', 'none', 'unknown'].map(kind => Math.max(0, Number(input[kind]) || 0));
      const finished = counts.reduce((a, b) => a + b, 0);
      if (!finished) return [];
      const [touched, moved, untouched, unknown] = counts;
      const parts = [`${touched} with clicks or keys`, `${moved + untouched} without`];
      if (unknown) parts.push(`${unknown} unknown`);
      return [`checks cleared: ${parts.join(', ')}`];
    })(),
    ...(() => {
      const interrupts = pace.panelInterrupts || {};
      const [check, popup, covered] = ['check', 'popup', 'covered'].map(kind => Math.max(0, Number(interrupts[kind]) || 0));
      const parts = [];
      if (check) parts.push(`${check} check(s)`);
      if (popup) parts.push(`${popup} popup(s)`);
      if (covered) parts.push(`${covered} covered`);
      return parts.length ? [`panel walk interruptions: ${parts.join(', ')}`] : [];
    })(),
    ...(() => {
      const waits = Math.max(0, Number(pace.panelWindowWaits) || 0);
      return waits ? [`panel request limit waits ${waits} (${duration(pace.panelWindowWaitMs)})`] : [];
    })(),
    ...(() => {
      const route = pace.descriptionRoute;
      if (!route || typeof route !== 'object') return [];
      const stop = DESCRIPTION_ROUTE_STOP_CODES.has(route.stopReason) ? route.stopReason : 'none';
      const notAllowed = describeDescriptionRouteIneligible(route.ineligible);
      return [`descriptions: ${Math.max(0, Number(route.fromJobPage) || 0)} from job pages, ${Math.max(0, Number(route.fromPanel) || 0)} from panel fallback · job-page route stop ${stop}${notAllowed ? ` · job pages not allowed: ${notAllowed}` : ''}`];
    })(),
    `spacing ${duration(spacingMs)}`,
    `page loads ${duration(loadMs)}`,
    `${duration(perDetailMs)} per detail page`,
  ];
  return `${paceSourceLabel(pace)} pace: ${bits.join(' · ')}`;
}

// The pace line's name: the platform, plus its host when the scrape ran on a
// regional site (so www.indeed.com and ca.indeed.com read apart).
function paceSourceLabel(pace) {
  const name = pace.srcName || pace.sourceId || 'source';
  const host = typeof pace.host === 'string' ? pace.host : '';
  if (!host || PLATFORM_DEFAULT_HOSTS[pace.sourceId] === host) return name;
  return `${name} (${host})`;
}

// Overlay paints are cheap and frequent (every scroll tick in preloadContent);
// renderer IPC should not be. One second is far below the ~5-7s Glassdoor card
// cadence, so no real progress step is ever coalesced away.
const ACTIVITY_SINK_MIN_INTERVAL_MS = 1000;

// How long a single awaited scrape step may run before it is worth a log line.
// Well under puppeteer-core's 180s CDP protocolTimeout so a wedged renderer is
// NAMED long before the protocol gives up on it and the retry loop restarts it.
const IN_FLIGHT_WARN_MS = 30_000;

// Rows that establish the identity and setup of a source's walk. source-start,
// source-finished and the location-* rows are normally once per source, while
// query-start, query-finished and reveal-finished are once per QUERY — so on a long run they
// are the first casualties of the 30-slot recency ring and the last thing a
// reader can afford to lose (query, requested location, any host redirect).
// They get their own bounded ring; each source's first source-start and
// location-* rows are pinned there (pushOriginRow) and every other eviction is
// counted in `originsDropped`.
const ORIGIN_PHASES = new Set([
  'source-start', 'query-start', 'query-finished', 'source-finished', 'reveal-finished',
  'location-nation-tier-unenforced', 'location-resolution-failed',
  'location-not-applied', 'location-proof-unavailable', 'location-host-redirected',
]);

// Browser job boards routinely emit failed ad/analytics requests and CSP/ORB
// console errors that have no bearing on whether the listing scraper worked.
// These buffers are deliberately small, so allowing a burst of that traffic to
// consume them can evict the first-party failure that actually explains a bad
// scrape. Keep the allowlist URL-shaped and narrow: unfamiliar third parties and
// every ordinary first-party URL remain reportable.
function isKnownTelemetryNoiseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.replace(/[),.;:'"]+$/g, ''));
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    const hostIs = domain => host === domain || host.endsWith(`.${domain}`);

    if (hostIs('siteintercept.qualtrics.com')) return true;
    if (hostIs('impactradius-event.com')) return true;
    if (hostIs('doubleclick.net')) return true;
    if (hostIs('googleadservices.com') || hostIs('googlesyndication.com')) return true;
    if (host === 'www.google.com' && (pathname.startsWith('/rmkt/') || pathname.startsWith('/ccm/collect'))) return true;
    if (host === 'csp.withgoogle.com' && pathname === '/csp/identityrotatecookieshttp') return true;
    // Glassdoor embeds Indeed company-spotlight pixels. Chromium rejects these
    // cross-origin images/fetches on every card transition, producing duplicate
    // requestfailed + console entries even though the job-details request and
    // panel both succeed. Keep the allowlist path-exact so real Indeed job/API
    // failures remain visible.
    if (hostIs('indeed.com') && pathname === '/rc/gd/png') return true;
    if (host === 'itad.indeed.com' && pathname === '/ita/v1/publisher') return true;

    // Preserve the pre-existing low-value telemetry exclusions in one shared
    // predicate so request failures and HTTP failures cannot drift apart.
    if (host === 't.indeed.com' && pathname.startsWith('/signals')) return true;
    if (hostIs('googletagmanager.com') || hostIs('google-analytics.com') || host.includes('.analytics.')) return true;
    if (hostIs('sift.com') || hostIs('intercom.io') || hostIs('clarity.ms')) return true;
    if (hostIs('bat.bing.com') || hostIs('munchkin.marketo.net') || hostIs('cdn.branch.io')) return true;
    if (hostIs('cloudflareinsights.com') && pathname.startsWith('/cdn-cgi/rum')) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * True only when a browser console/network diagnostic targets a known
 * non-functional ad/tracker endpoint. Console CSP messages often originate in
 * a first-party bundle (`url`) while naming the blocked request in `text`, so we
 * inspect the first embedded URL as the target. We intentionally do not scan
 * every URL in the message: CSP directive text may list tracker domains after a
 * genuine first-party failure, and that failure must stay visible.
 *
 * Exported for deterministic regression tests.
 */
export function isIgnorableManualBrowserTelemetry({ url = '', text = '' } = {}) {
  if (isKnownTelemetryNoiseUrl(url)) return true;
  const target = String(text || '').match(/https?:\/\/[^\s'"<>]+/i)?.[0] || '';
  return isKnownTelemetryNoiseUrl(target);
}

// A stuck single-card retry loop can emit dozens of byte-identical card-walk
// batch summaries in a row — same source/strategy/attempted/expanded/timeout
// counts, same failureSamples keys+reasons, nothing different except the
// timestamp. Left alone, the plain oldest-first `events` ring treats each
// retry as new history, so ~13 identical retries evicted 13 DISTINCT earlier
// batches before anyone read the report ("5 earlier card-walk batch
// summary(s) omitted"). Compare everything except the bookkeeping fields
// (`ts`, `repeatCount`, `firstTs`, `lastTs`) — a JSON-identical match is
// deliberately conservative: any real difference (even one more failed card)
// serializes differently and is never folded.
function cardWalkFingerprint(entry) {
  // `_`-prefixed to match the repo's destructure-to-omit convention (the lint
  // config's varsIgnorePattern allows it); these four are dropped, never read.
  const { ts: _ts, repeatCount: _repeatCount, firstTs: _firstTs, lastTs: _lastTs, ...rest } = entry;
  try {
    return JSON.stringify(rest);
  } catch {
    return null; // circular/unserializable — never collapse, never crash
  }
}

/**
 * Folds `entry` into the previous ring slot IN PLACE when it is a
 * byte-identical repeat of the last card-walk event, returning true. Returns
 * false (no mutation) for the first occurrence of a batch, for any batch that
 * differs from the previous one, or when the previous slot isn't a card-walk
 * event at all — so the caller can push normally in every one of those cases.
 */
function collapseRepeatedCardWalk(events, entry) {
  if (entry.phase !== 'card-walk') return false;
  const prev = events[events.length - 1];
  if (!prev || prev.phase !== 'card-walk') return false;
  const prevKey = cardWalkFingerprint(prev);
  const nextKey = cardWalkFingerprint(entry);
  if (prevKey === null || nextKey === null || prevKey !== nextKey) return false;
  prev.repeatCount = (prev.repeatCount || 1) + 1;
  prev.firstTs = prev.firstTs || prev.ts;
  prev.lastTs = entry.ts;
  // Re-anchor `ts` to the latest occurrence so the report's age ("-Ns ago")
  // reflects when the loop last repeated, not when it first started — a
  // repeat that is STILL happening must not read as old.
  prev.ts = entry.ts;
  return true;
}

const FIELD_ANOMALY_PHASES = new Set([
  'desc-miss', 'date-miss', 'detail-unavailable', 'detail-challenge', 'detail-offsite-challenge', 'detail-navigation-abort', 'detail-appcast-restriction', 'detail-panel-rate-limit', 'detail-panel-http-error', 'google-apply-links-rate-limited', 'detail-block-reprobe', 'detail-block-reprobe-partial', 'detail-block-reprobe-failed', 'detail-block-cleared', 'challenge-text-suppressed', 'challenge-resolved', 'challenge-loop', 'panel-walk-interrupt',
]);

const ACTIVE_CONTEXT_RESET_PHASES = new Set(['source-start', 'query-start', 'page-extract', 'source-finished', 'recovery-start']);

// `updateActive: false` records an event into the trail WITHOUT advancing the
// "current phase". Per-job outcomes (desc-miss / date-miss / detail-unavailable)
// are not scrape phases: `active` is a merge that never deletes fields, so
// folding one in would leave its `key` pinned to every later render — reporting
// one job's outcome as though it belonged to whatever the scraper is doing at
// report time.
// Exported for unit testing.
export function recordManualScraperTelemetry(event, { updateActive = true } = {}) {
  const call = currentScrapeCall();
  const entry = {
    ts: Date.now(),
    ...event,
  };
  // Inside a scrape call, a row that names no source belongs to the call's own
  // source (the Indeed driver writes rows without one), and a job run's rows say
  // which run and Coordinator they came from, so a report of two runs can tell
  // them apart and a run's start can drop only its own rows.
  if (call) {
    if (!entry.sourceId && call.sourceId) entry.sourceId = call.sourceId;
    if (call.runId) {
      entry.runId = call.runId;
      entry.nodeId = call.nodeId || null;
    }
  }
  if (!collapseRepeatedCardWalk(manualScraperTelemetry.events, entry)) {
    manualScraperTelemetry.events.push(entry);
    if (manualScraperTelemetry.events.length > EVENT_RING_MAX) manualScraperTelemetry.events.shift();
  }
  // Outside a scrape call, the last phase to name a source names the source
  // every subsequent write belongs to; this is the fallback that lets the beat
  // below carry a sourceId without threading one through ~30 call sites. Inside
  // a call, the call's own sourceId wins (see effectiveSourceId), so two
  // platforms scraping at once cannot reassign each other's writes; a write
  // inside a call therefore never moves the fallback either.
  if (entry.sourceId && !call) manualScraperTelemetry.currentSourceId = entry.sourceId;
  if (ORIGIN_PHASES.has(entry.phase)) pushOriginRow(entry);
  // The 30-slot `events` ring is a recency window: after a source-wide detail
  // block, every later page emits two rows, so 18 pages of skip chatter evicted
  // the single `detail-panel-rate-limit` event that explained the whole run.
  // The rate-limit / panel-HTTP phases are the CAUSE rows — keep them in the
  // longer-lived anomaly ring so a report written an hour later still has them.
  if (FIELD_ANOMALY_PHASES.has(entry.phase)) {
    manualScraperTelemetry.fieldAnomalies.push(entry);
    if (manualScraperTelemetry.fieldAnomalies.length > ANOMALY_RING_MAX) manualScraperTelemetry.fieldAnomalies.shift();
  }
  if (!updateActive) return entry;
  // A source/query/page boundary is a new diagnostic context, not an update to
  // the prior listing. Replacing at those boundaries prevents a Glassdoor
  // detail key/reason/evidence from being reported as the current Google item
  // after the next source starts. Fine-grained phases within one context still
  // merge so browser/challenge metadata can accumulate while it is current.
  // 'recovery-start' is the same kind of boundary for a post-completion
  // recovery pass (Solve/Continue re-opening a stalled source): every per-card
  // phase inside that pass passes updateActive:false by design (see
  // expandDescriptions), so without a reset here `active` stays pinned to
  // whatever the main run last recorded — naming the WRONG source while a
  // different one silently recovers.
  const active = ACTIVE_CONTEXT_RESET_PHASES.has(entry.phase)
    ? entry
    : { ...(manualScraperTelemetry.active || {}), ...entry };
  manualScraperTelemetry.active = active;
  // The row's own source slot gets the same rule applied to ITS previous value,
  // so a report of two platforms running at once can name each one's current
  // phase without one platform's fields merged into the other's. The flat field
  // keeps its meaning for a single sequential run.
  const activeSlot = sourceSlot(entry.sourceId || effectiveSourceId());
  if (activeSlot) {
    activeSlot.active = ACTIVE_CONTEXT_RESET_PHASES.has(entry.phase)
      ? entry
      : { ...(activeSlot.active || {}), ...entry };
  }
  return entry;
}

// Records the challenge-detected event at once, then fills in the egress fields
// when the lookup settles, so the user-solve wait never waits on a network call.
// The lookup never rejects; a failed one leaves the fields null.
export function recordChallengeDetectedTelemetry(event, egressLookup) {
  const entry = recordManualScraperTelemetry({
    ...event,
    egressIp: null, egressIsp: null, egressOrg: null, egressHosting: null,
  });
  Promise.resolve(egressLookup).then((egress) => {
    if (!egress) return;
    const fields = {
      egressIp: egress.ip ?? null,
      egressIsp: egress.isp ?? null,
      egressOrg: egress.org ?? null,
      egressHosting: egress.hosting ?? null,
    };
    Object.assign(entry, fields);
    const active = manualScraperTelemetry.active;
    if (active && active !== entry && active.phase === entry.phase && active.ts === entry.ts) Object.assign(active, fields);
  }, () => {});
  return entry;
}

/** Record a query only when Chrome accepted the location-assignment command. */
export function recordIssuedManualQuery(executedQueries, entry, navigationIssued) {
  if (navigationIssued && Array.isArray(executedQueries)) executedQueries.push(entry);
  return executedQueries;
}

// A terminal phase (finished/idle/aborted) must not keep vouching for the
// PRIOR active entry's source/count/URL/reason as though it were still
// current. That is exactly what let a bug report read "Current: phase
// finished · source Glassdoor · count 722" hours after Glassdoor's own run
// had ended, while a DIFFERENT source's post-completion recovery was the
// thing actually running — the reader had no way to tell the number was
// inherited rather than live. `ts` already tells a reader this is over; keep
// only phase + ts and drop every field that names a specific source's
// in-progress state.
// Active phases that mean "this source is not running any more". Used by the
// scrape-call aware clear below to decide whether the shared flat phase may move.
const TERMINAL_ACTIVE_PHASES = new Set(['idle', 'finished', 'aborted', 'disabled']);

export function clearManualScraperTelemetry(status = 'idle') {
  const call = currentScrapeCall();
  const ended = { phase: status, ts: Date.now() };
  const finishFlat = () => {
    manualScraperTelemetry.active = manualScraperTelemetry.active ? { ...ended } : null;
  };
  if (!call) {
    finishFlat();
    return;
  }
  // Inside a call, finish the sources THIS call visited and leave a concurrent
  // call's slots alone (another run's slot of the same platform included).
  const ownKeys = new Set();
  for (const id of call.visitedSourceIds) {
    const slot = sourceSlot(id);
    ownKeys.add(scrapeScopeKey(id, call));
    if (slot && slot.active) slot.active = { ...ended };
  }
  // A call that never named a source owns nothing a concurrent run could hold
  // (an empty probe, or one that bailed before its first row), so it closes the
  // flat phase exactly as an outside-call clear does.
  if (!call.sourceId) {
    finishFlat();
    return;
  }
  // The flat phase is shared, so it may only move when no OTHER source still
  // holds a live phase.
  const otherSourceLive = Object.entries(manualScraperTelemetry.sources || {}).some(([key, slot]) => (
    !ownKeys.has(key) && slot.active && !TERMINAL_ACTIVE_PHASES.has(slot.active.phase)
  ));
  if (!otherSourceLive) finishFlat();
}

// The browser of a slot that is still running, newest launch first — a report of
// two platforms must name a Chrome that is actually up, not whichever launch
// happened to write the shared flat field last.
function runningSlotBrowser() {
  let best = null;
  for (const slot of Object.values(manualScraperTelemetry.sources || {})) {
    const browser = slot.browser;
    if (!browser || browser.running !== true) continue;
    if (!best || (Number(browser.launchedAt) || 0) >= (Number(best.launchedAt) || 0)) best = browser;
  }
  return best;
}

export function getManualScraperTelemetry() {
  return {
    active: manualScraperTelemetry.active ? { ...manualScraperTelemetry.active } : null,
    events: manualScraperTelemetry.events.map(e => ({ ...e })),
    origins: manualScraperTelemetry.origins.map(e => ({ ...e })),
    // Origin rows evicted from the bounded origin ring this run (pinned rows
    // are never among them unless every retained row is pinned).
    originsDropped: Math.max(0, Number(manualScraperTelemetry.originsDropped) || 0),
    fieldAnomalies: manualScraperTelemetry.fieldAnomalies.map(e => ({ ...e })),
    consoleLogs: manualScraperTelemetry.consoleLogs.map(e => ({ ...e })),
    networkErrors: manualScraperTelemetry.networkErrors.map(e => ({ ...e })),
    // `paused` was tracked on every ~500ms waitIfPaused poll but dropped here,
    // so a scrape a user had deliberately paused reported as a hang — with the
    // pause button, and the reason for the silence, invisible in a FULL report.
    // True when ANY source is paused: with two platforms running, the report must
    // not say "not paused" while the other one is waiting on the user.
    paused: manualScraperTelemetry.paused === true
      || Object.values(manualScraperTelemetry.sources || {}).some(slot => slot.paused === true),
    beat: manualScraperTelemetry.beat ? { ...manualScraperTelemetry.beat } : null,
    inFlight: manualScraperTelemetry.inFlight ? { ...manualScraperTelemetry.inFlight } : null,
    browser: (() => {
      // Prefer a source's browser that is still running, so a report never names
      // a closed Chrome while another platform's is up.
      const running = runningSlotBrowser();
      if (running) return { ...running };
      return manualScraperTelemetry.browser ? { ...manualScraperTelemetry.browser } : null;
    })(),
    // Per-source view of the same fields. Defensive copies: a caller must not be
    // able to mutate the live slots the scrape loop writes into. Keyed by
    // sourceId when only one slot of that platform exists (a single run reads
    // exactly as before); when two runs, or two hosts, have a slot of the same
    // platform, each is keyed by its own scope key so neither hides the other.
    bySource: Object.fromEntries(Object.entries(manualScraperTelemetry.sources || {}).map(([key, slot]) => [
      readableScopeKey(key, slot, manualScraperTelemetry.sources),
      {
        ...(slot.runId ? { runId: slot.runId, nodeId: slot.nodeId || null } : {}),
        ...(slot.host ? { host: slot.host } : {}),
        active: slot.active ? { ...slot.active } : null,
        paused: slot.paused === true,
        beat: slot.beat ? { ...slot.beat } : null,
        inFlight: slot.inFlight ? { ...slot.inFlight } : null,
        browser: slot.browser ? { ...slot.browser } : null,
        consoleLogs: slot.consoleLogs.map(e => ({ ...e })),
        networkErrors: slot.networkErrors.map(e => ({ ...e })),
      },
    ])),
    // Defensive copies here too: the report and any caller must not be able to
    // mutate the live rings the next pace hook writes into.
    // A pace record also holds nested counters (checkInput, panelInterrupts,
    // openChallenge, listCheckStop, descriptionRoute), so it is deep-copied.
    // Keyed like bySource.
    pace: Object.fromEntries(Object.entries(manualScraperTelemetry.pace || {}).map(([key, pace]) => {
      const copy = structuredClone(pace ?? {});
      return [
        readableScopeKey(key, pace, manualScraperTelemetry.pace),
        {
          ...copy,
          challenges: copy.challenges || {},
          opensBetweenChallenges: Array.isArray(copy.opensBetweenChallenges) ? copy.opensBetweenChallenges : [],
        },
      ];
    })),
    // Job runs whose browser phase is going on now (ids only).
    liveRuns: [...liveScraperRuns.entries()].map(([runId, run]) => ({ runId, nodeId: run.nodeId, startedAt: run.startedAt })),
  };
}

// The key a snapshot reader sees for a slot or pace record: its sourceId when it
// is the only one of that platform, else its full scope key.
function readableScopeKey(key, record, all) {
  const sourceId = record?.sourceId || key;
  const sameSource = Object.entries(all || {}).filter(([, other]) => (other?.sourceId || null) === (record?.sourceId || null));
  return record?.sourceId && sameSource.length === 1 ? sourceId : key;
}

/**
 * Record one liveness beat and forward it to the renderer sink.
 *
 * Split out of updateOverlay so the throttle/emit contract is unit-testable
 * without a live page. Exported for tests only.
 */
export function recordActivityBeat(state) {
  const call = currentScrapeCall();
  const sourceId = effectiveSourceId();
  const beat = {
    ts:         Date.now(),
    sourceId,
    ...(call?.runId ? { runId: call.runId, nodeId: call.nodeId || null } : {}),
    srcName:    state?.srcName ?? null,
    status:     state?.status ?? null,
    // By default every different overlay message is a meaningful progress
    // step. Tight loops can provide one stable key while their copy/count
    // changes, so the renderer limiter remains effective.
    activityKey: state?.activityKey ?? state?.activityKind ?? state?.status ?? null,
    count:      Number.isFinite(state?.count) ? state.count : null,
    queryIndex: state?.queryIndex ?? null,
    queryTotal: state?.queryTotal ?? null,
    pageNum:    state?.pageNum ?? null,
    tabLayout: state?.tabLayout === 'results-and-details' ? 'results-and-details' : 'single-page',
  };
  manualScraperTelemetry.beat = beat;
  const slot = sourceSlot(sourceId);
  if (slot) slot.beat = beat;
  // Throttled so a scroll loop cannot flood the renderer, but ordinary callers
  // still emit a changed status immediately because the fallback key is status.
  // Tight loops opt into a stable key when their changing count is not a new
  // semantic step.
  // The sink and its throttle state belong to ONE run: a scrape call carries its
  // own in its call store, so a second run's beats can never be swallowed by the
  // first, and one run finishing cannot clear the other's sink. Outside any call
  // the global fallback sink (setActivitySink) is used, exactly as before.
  const sink = call ? call.sink : activitySinkState.sink;
  if (typeof sink !== 'function') return beat;
  const lastEmitAt = call ? (Number(call.sinkLastEmitAt) || 0) : activitySinkState.lastEmitAt;
  const lastEmitKey = call ? call.sinkLastEmitKey : activitySinkState.lastEmitKey;
  const changed = beat.activityKey !== lastEmitKey;
  if (changed || Date.now() - lastEmitAt >= ACTIVITY_SINK_MIN_INTERVAL_MS) {
    const now = Date.now();
    if (call) {
      call.sinkLastEmitAt = now;
      call.sinkLastEmitKey = beat.activityKey;
    } else {
      activitySinkState.lastEmitAt = now;
      activitySinkState.lastEmitKey = beat.activityKey;
    }
    try { sink(beat); } catch { /* a reporting sink must never break a scrape */ }
  }
  return beat;
}

/** Install the global activity sink. Exported for tests and direct callers. */
export function setActivitySink(sink) {
  activitySinkState.sink = typeof sink === 'function' ? sink : null;
  activitySinkState.lastEmitAt = 0;
  activitySinkState.lastEmitKey = null;
}

/**
 * Run one awaited scrape step with its identity recorded while it is in flight.
 *
 * A report written mid-walk otherwise names only the last COMPLETED phase, so
 * the operation that is actually slow is the one thing it cannot name. Records
 * a bounded marker, logs once if the step outlives IN_FLIGHT_WARN_MS, and always
 * clears — including on throw, so a failure cannot leave a phantom marker that
 * makes the next report claim a step is still running.
 */
export async function withInFlight(label, detail, run) {
  const started = Date.now();
  const sourceId = effectiveSourceId();
  // The marker names its source so a finishing run can tell its own marker from
  // a concurrently running platform's.
  const marker = { label, detail: detail || null, since: started, sourceId: sourceId || null };
  manualScraperTelemetry.inFlight = marker;
  const slot = sourceSlot(sourceId);
  if (slot) slot.inFlight = marker;
  const warn = setTimeout(() => {
    logger.warn(`[BrowserScraper] still awaiting ${label}${detail ? ` (${detail})` : ''} after ${Math.round(IN_FLIGHT_WARN_MS / 1000)}s — the page may be unresponsive; puppeteer gives up on a wedged evaluate at 180s and this step is then retried`);
  }, IN_FLIGHT_WARN_MS);
  try {
    return await run();
  } finally {
    clearTimeout(warn);
    // Clear only what THIS step set: with two platforms running, the flat marker
    // may already belong to the other one, and clearing it blind would hide a
    // step that is still awaited.
    if (manualScraperTelemetry.inFlight === marker) manualScraperTelemetry.inFlight = null;
    if (slot && slot.inFlight === marker) slot.inFlight = null;
  }
}

// Clears the per-run browser diagnostic buffers (console/network) so a bug report
// shows only THIS run. Process-wide: a job run uses beginManualScraperRun, which
// clears only its own entries while another Coordinator's run is going on.
export function resetManualScraperDiagnostics() {
  manualScraperTelemetry.consoleLogs = [];
  manualScraperTelemetry.networkErrors = [];
  // The per-source buffers hold the same entries, so a reset that emptied only
  // the flat arrays would let a report print the previous run's console noise
  // under a source heading.
  for (const slot of Object.values(manualScraperTelemetry.sources || {})) {
    slot.consoleLogs = [];
    slot.networkErrors = [];
  }
  manualScraperTelemetry.fieldAnomalies = [];
  manualScraperTelemetry.googleApplyCapture = null;
}

// Browser-scrape progress is run-scoped just like the console/network buffers.
// In particular, an API-only follow-up search never enters this module's normal
// browser loop, so leaving `active` or the phase ring intact would make a prior
// Google/Glassdoor scrape look like activity in that new LinkedIn-only run.
// Call this once at the beginning of every job-search run; per-source dispatch
// deliberately uses resetManualScraperDiagnostics() instead so sibling browser
// sources in the SAME run keep their shared diagnostic trail.
export function resetManualScraperTelemetry() {
  manualScraperTelemetry.active = null;
  manualScraperTelemetry.events = [];
  manualScraperTelemetry.origins = [];
  manualScraperTelemetry.originsDropped = 0;
  pinnedOriginKeys.clear();
  // A new run must not report the previous run's pace. Per-source dispatch uses
  // resetScrapePace (source start) and keeps sibling sources' records.
  manualScraperTelemetry.pace = {};
  manualScraperTelemetry.paused = false;
  manualScraperTelemetry.beat = null;
  manualScraperTelemetry.inFlight = null;
  manualScraperTelemetry.currentSourceId = null;
  // Per-source slots are run-scoped too: a stale slot would keep a previous
  // run's running browser and console buffers visible to every later report.
  manualScraperTelemetry.sources = {};
  // Cleared at the RUN boundary, not at teardown: a report written after a run
  // finishes should still show which Chrome that run used and that it closed,
  // but a NEW run must not display the previous run's process as its own.
  manualScraperTelemetry.browser = null;
  resetManualScraperDiagnostics();
}

// ── Run-scoped reset (several Coordinators at once) ──────────────────────────
// Job runs whose browser phase is going on now, by runId.
const liveScraperRuns = new Map();
// Runs that ended, oldest first. Their entries stay readable for a later bug
// report until MAX_RETAINED_ENDED_RUNS newer runs have ended.
const endedScraperRuns = [];
const MAX_RETAINED_ENDED_RUNS = 4;
// Runs whose Solve/Continue walk is writing telemetry now, by runId -> number
// of holds. A Solve of a paused Coordinator scrapes outside that run's browser
// phase (the run is not live), so without a hold a second Coordinator starting
// its run would do the full reset, or a later run end would evict it, and the
// Solve would lose its slot, pace record and console/network evidence mid-walk.
const heldScraperRuns = new Map();

/**
 * Drop the oldest ended runs beyond MAX_RETAINED_ENDED_RUNS. A run that is live
 * again or held by a Solve is skipped and kept in the list (it is cleared once
 * its hold ends and it is among the oldest).
 */
function trimEndedScraperRuns() {
  let index = 0;
  while (endedScraperRuns.length > MAX_RETAINED_ENDED_RUNS && index < endedScraperRuns.length) {
    const runId = endedScraperRuns[index];
    if (liveScraperRuns.has(runId)) {
      endedScraperRuns.splice(index, 1);
      continue;
    }
    if (heldScraperRuns.has(runId)) {
      index++;
      continue;
    }
    endedScraperRuns.splice(index, 1);
    clearManualScraperRun(runId);
  }
}

const belongsToRun = (runId) => (record) => record?.runId === runId;

function dropRows(list, predicate) {
  return Array.isArray(list) ? list.filter(row => !predicate(row)) : [];
}

/**
 * Remove everything one job run wrote: its slots, pace records, pinned origins,
 * rows in the shared rings, and the flat fields when they are still its own.
 * Nothing another run wrote is touched.
 */
export function clearManualScraperRun(runId) {
  if (!runId) return;
  const own = belongsToRun(runId);
  for (const [key, slot] of Object.entries(manualScraperTelemetry.sources || {})) {
    if (own(slot)) delete manualScraperTelemetry.sources[key];
  }
  for (const [key, pace] of Object.entries(manualScraperTelemetry.pace || {})) {
    if (own(pace)) delete manualScraperTelemetry.pace[key];
  }
  const prefix = `${runId}|`;
  for (const key of [...pinnedOriginKeys]) {
    if (key.startsWith(prefix)) pinnedOriginKeys.delete(key);
  }
  manualScraperTelemetry.events = dropRows(manualScraperTelemetry.events, own);
  manualScraperTelemetry.origins = dropRows(manualScraperTelemetry.origins, own);
  manualScraperTelemetry.fieldAnomalies = dropRows(manualScraperTelemetry.fieldAnomalies, own);
  manualScraperTelemetry.consoleLogs = dropRows(manualScraperTelemetry.consoleLogs, own);
  manualScraperTelemetry.networkErrors = dropRows(manualScraperTelemetry.networkErrors, own);
  if (own(manualScraperTelemetry.active)) manualScraperTelemetry.active = null;
  if (own(manualScraperTelemetry.beat)) manualScraperTelemetry.beat = null;
}

/**
 * Start a job run's browser telemetry. When no other run's browser phase is
 * going on, this is the old full reset (a run never shows the previous run's
 * scrape as its own). While another Coordinator is scraping, it clears only this
 * run's own entries (a resume reuses its runId), so it can never erase the other
 * run's slots, pace, pause state or console/network evidence.
 * Returns a function that ends the run (idempotent).
 */
export function beginManualScraperRun({ runId = null, nodeId = null } = {}) {
  if (!runId) {
    resetManualScraperTelemetry();
    return () => {};
  }
  const otherRunLive = [...liveScraperRuns.keys(), ...heldScraperRuns.keys()].some(id => id !== runId);
  if (otherRunLive) clearManualScraperRun(runId);
  else resetManualScraperTelemetry();
  const startedAt = Date.now();
  liveScraperRuns.set(runId, { nodeId: nodeId || null, startedAt });
  const endedAt = endedScraperRuns.indexOf(runId);
  if (endedAt !== -1) endedScraperRuns.splice(endedAt, 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    endManualScraperRun(runId, startedAt);
  };
}

/** A run's browser phase is over. Its entries are kept for a few more runs. */
export function endManualScraperRun(runId, startedAt = null) {
  const live = liveScraperRuns.get(runId);
  // A newer begin of the same run (a resume) owns the entry now.
  if (!live || (startedAt != null && live.startedAt !== startedAt)) return;
  liveScraperRuns.delete(runId);
  endedScraperRuns.push(runId);
  trimEndedScraperRuns();
}

/**
 * A Solve or Continue of run `runId` is scraping (outside the run's own
 * browser phase). Until the returned release is called, that run counts as
 * scraping: another run's begin does not do the full reset, and the run's
 * entries are not evicted when other runs end. Nothing is reset or cleared
 * here. Holds nest (one per walk); release is idempotent. Once the last hold
 * ends, the run joins the ended runs (unless live) so it is evicted in turn.
 */
export function holdManualScraperRun(runId) {
  if (!runId) return () => {};
  heldScraperRuns.set(runId, (heldScraperRuns.get(runId) || 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (heldScraperRuns.get(runId) || 1) - 1;
    if (left > 0) {
      heldScraperRuns.set(runId, left);
      return;
    }
    heldScraperRuns.delete(runId);
    if (!liveScraperRuns.has(runId) && !endedScraperRuns.includes(runId)) endedScraperRuns.push(runId);
    trimEndedScraperRuns();
  };
}

/** Test seam: forget every run (the telemetry itself is left alone). */
export function __resetManualScraperRunsForTests() {
  liveScraperRuns.clear();
  heldScraperRuns.clear();
  endedScraperRuns.length = 0;
}
