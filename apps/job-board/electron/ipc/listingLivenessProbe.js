// Generate-time listing check. Page evidence exists only for this click; the
// prepared record receives the bounded liveness pair and audit fact.
import { getChallengeSignals as getManualChallengeSignals } from '../../../../shared/electron/ipc/browser/manualScraper/pageReadiness.js';
import { isAppcastTemporaryRestriction, isZipRecruiterClosedDetailRedirect, isZipRecruiterDetailErrorShell } from '../../../../shared/electron/ipc/browser/manualScraper/detailParsing.js';
import { prepareBackgroundScrapeLaunchOptions, createBackgroundScrapePage } from '../../../../shared/electron/ipc/browser/backgroundScrapeBrowser.js';
import { detectAntiBotSignal } from '../../../../shared/electron/ipc/antiBotDetector.js';
import { normaliseJobPostingVariants } from './applicationBundle.js';
import { buildListingLivenessRequest, validateListingLivenessResponse } from './listingLivenessAi.js';
import { getListingLivenessCalibrationStore } from '../../../../shared/electron/ipc/listingLivenessCalibration.js';
import {
  LISTING_LIVENESS_RULES, classifyListingLiveness, evidenceFromHtml,
  finalizeListingEvidence, listingLivenessPageProbe,
} from '../../../../shared/electron/ipc/listingLiveness.js';
import { withListingClosed, withListingLiveness } from '../../../../shared/electron/ipc/officialPostingBoardClosed.js';
import {
  boardClosedBoardLabel, normalizeBoardClosed, normalizeListingLiveness,
  mostOfficialSource, normalizeOfficialPosting, officialPostingExhausted, officialResearchSettled,
} from '../../../../shared/electron/ipc/officialPostingFields.js';
import { cappedHandoff } from '../../../../shared/electron/ipc/officialPostingService.js';
import { callLLMText } from '../../../../shared/electron/ipc/llm.js';
import { withSharedProfileLock } from '../../../../shared/electron/ipc/sharedProfileLock.js';
import { useSharedBrowser } from '../../../../shared/electron/ipc/sharedBrowserIdleRelease.js';
import { provideReportSource } from '../../../../shared/electron/ipc/reportSources.js';

const LISTING_PROBE_LOCK_WAIT_MS = 120_000;
const LISTING_PROBE_VISIT_MS = 60_000;
const LISTING_GENERATION_AI_MS = 5 * 60_000;
const FRESH_OPEN_MS = 24 * 60 * 60_000;
const AI_MIN_REMAINING_MS = 90_000;
const MAX_GENERATION_VARIANT_PROBES = 4;
const PROBE_HOST_RE = /^https?:\/\/(?:[a-z0-9-]+\.)*(?:linkedin\.com|ziprecruiter\.com|dice\.com|indeed\.[a-z.]{2,}|remoteok\.(?:com|io)|weworkremotely\.com)(?:[/:?#]|$)/i;
const AUDIT_OUTCOMES = new Set(['open', 'unobservable', 'override', 'unavailable', 'official', 'alternate']);
const AUDIT_BASES = new Set(['open-marker', 'structural', 'ai', 'closed-marker', 'neither', 'both', 'official', 'unobservable', 'unavailable']);
const INDEED_ROOT_HOSTS = new Set(['indeed.com', 'indeed.co.uk', 'indeed.com.au', 'indeed.co.nz',
  'indeed.co.in', 'indeed.ca', 'indeed.ie', 'indeed.de', 'indeed.fr', 'indeed.sg']);
const GENERIC_HTML_HOSTS = new Set(['remoteok', 'weworkremotely']);
const countNames = ['checked', 'proceedOfficial', 'refusedFinal', 'refusedRetry', 'refusedPossiblyClosed', 'held', 'override', 'unobservable'];
const counts = Object.fromEntries(countNames.map(key => [key, 0]));

// Why a Generate visit could not read its listing, by board. Without it a held
// application only said "unknown"; the 2026-11-26 Indeed holds were a stealth
// launch walled by Cloudflare, which only a live visit could show.
const UNKNOWN_REASON_RE = /^[a-z][a-z0-9-]{0,39}$/u;
const MAX_UNKNOWN_REASON_KEYS = 64;
const unknownReasons = new Map();
function recordUnknownReason(board, reason) {
  const key = `${UNKNOWN_REASON_RE.test(board) ? board : 'listing'}:${UNKNOWN_REASON_RE.test(reason) ? reason : 'other'}`;
  if (!unknownReasons.has(key) && unknownReasons.size >= MAX_UNKNOWN_REASON_KEYS) return;
  unknownReasons.set(key, (unknownReasons.get(key) || 0) + 1);
}
export function getListingLivenessProbeCounts() { return { ...counts }; }
/** `{ 'indeed:challenge': 2, ... }` for this process; fixed codes only. */
export function getListingLivenessProbeUnknownReasons() { return Object.fromEntries(unknownReasons); }
export function recordGenerationFallbackHold(result) {
  if (result?.listingCheck?.action === 'hold') counts.held += 1;
  return result;
}
export function normalizeListingAudit(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !AUDIT_OUTCOMES.has(value.outcome)) return null;
  if (value.outcome === 'unavailable' && Object.keys(value).length === 1) return { outcome: 'unavailable' };
  if (Object.keys(value).length !== 3 || !AUDIT_BASES.has(value.basis)
    || typeof value.at !== 'string' || value.at.length > 40 || !Number.isFinite(Date.parse(value.at))) return null;
  return { outcome: value.outcome, basis: value.basis, at: new Date(Date.parse(value.at)).toISOString() };
}

function hostKind(url) {
  if (typeof url !== 'string' || !PROBE_HOST_RE.test(url)) return '';
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) return 'linkedin';
    if (host === 'ziprecruiter.com' || host.endsWith('.ziprecruiter.com')) return 'ziprecruiter';
    if (host === 'dice.com' || host.endsWith('.dice.com')) return 'dice';
    if ([...INDEED_ROOT_HOSTS].some(root => host === root || host.endsWith(`.${root}`))) return 'indeed';
    if (['remoteok.com', 'remoteok.io'].some(root => host === root || host.endsWith(`.${root}`))) return 'remoteok';
    if (host === 'weworkremotely.com' || host.endsWith('.weworkremotely.com')) return 'weworkremotely';
  } catch { /* Bad URLs are unobservable. */ }
  return '';
}
/** The card regex is a conservative fallback; this host guard protects navigation. */
export function isProbeableListingHost(url) { return Boolean(hostKind(url)); }
const unknown = reason => ({ unknown: String(reason || 'probe-unavailable').slice(0, 80) });
const codeError = code => Object.assign(new Error(code), { code });
const aborted = signal => { if (signal?.aborted) throw signal.reason || codeError('listing-probe-aborted'); };
const statusOf = response => typeof response?.status === 'function' ? response.status() : null;

function withDeadlineSignal(parent, milliseconds, code) {
  const controller = new AbortController();
  const onAbort = () => controller.abort(parent.reason || codeError('listing-probe-aborted'));
  if (parent?.aborted) onAbort();
  else parent?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(codeError(code)), Math.max(1, milliseconds));
  return { signal: controller.signal, close() { clearTimeout(timer); parent?.removeEventListener('abort', onAbort); } };
}
async function abortable(promise, signal) {
  aborted(signal);
  let rejectAbort;
  const cancelled = new Promise((_, reject) => { rejectAbort = () => reject(signal.reason || codeError('listing-probe-aborted')); });
  signal?.addEventListener('abort', rejectAbort, { once: true });
  try { return await Promise.race([promise, cancelled]); }
  finally { signal?.removeEventListener('abort', rejectAbort); }
}
async function delay(ms, signal) {
  if (ms <= 0) return;
  let timer;
  try { await abortable(new Promise(resolve => { timer = setTimeout(resolve, ms); }), signal); }
  finally { clearTimeout(timer); }
}

// One gate across rapid Generate clicks, including separate prepare invocations.
let linkedInPacingTail = Promise.resolve();
let linkedInRequestsIssued = 0;
let linkedInLastDispatchAt = 0;
async function pacedLinkedIn(signal, now = Date.now) {
  const task = linkedInPacingTail.then(async () => {
    aborted(signal);
    const { linkedInDescriptionPacing } = await import('../../../../shared/electron/extractors/linkedInPageRules.js');
    aborted(signal);
    const pacing = linkedInDescriptionPacing({ mode: 'guest', requestsIssued: linkedInRequestsIssued });
    const floor = pacing.checkpointDue ? pacing.checkpointCooldownMs : pacing.requestDelayMs;
    if (linkedInRequestsIssued) await delay(Math.max(0, linkedInLastDispatchAt + floor - now()), signal);
    aborted(signal);
    linkedInLastDispatchAt = now();
    linkedInRequestsIssued += 1;
  });
  linkedInPacingTail = task.catch(() => {});
  return abortable(task, signal);
}

// Probe visits borrow the shared browser. A recheck that had to start it closes it again once idle
// (sharedBrowserIdleRelease.js); before that, a Board recheck left a headless Chrome holding the shared profile all session.
const loadStealth = () => import('../../../../shared/electron/ipc/stealthBrowser.js');
async function borrowSharedBrowser(stealth, fn) {
  // Not a React hook: a Node helper whose name happens to start with "use".
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useSharedBrowser(stealth || await loadStealth(), fn, { label: 'listing rechecks' });
}

async function singletonPageVisit(url, { signal, job, rules, guest = false, stealth }) {
  return borrowSharedBrowser(stealth, getBrowser => singletonPageRead(url, { signal, job, rules, guest, getBrowser }));
}
async function singletonPageRead(url, { signal, job, rules, guest, getBrowser }) {
  const { LINKEDIN_LOGIN_WALL_RE } = guest ? await import('../../../../shared/electron/extractors/linkedInPageRules.js') : {};
  let context; let page;
  try {
    const browser = await abortable(getBrowser(), signal);
    aborted(signal);
    context = guest ? await abortable(browser.createBrowserContext(), signal) : null;
    page = await abortable(guest ? context.newPage() : browser.newPage(), signal);
    await abortable(page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' }), signal);
    const response = await abortable(page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }), signal);
    const finalUrl = page.url() || url;
    const httpStatus = statusOf(response);
    if (guest && LINKEDIN_LOGIN_WALL_RE.test(finalUrl)) return unknown('login-wall');
    if ([404, 410].includes(httpStatus)) return { requestedUrl: url, finalUrl, httpStatus, title: '', chromeText: '' };
    const raw = await abortable(page.evaluate(listingLivenessPageProbe, { rules, expectedTitle: job.title }), signal);
    return { ...raw, requestedUrl: url, finalUrl, httpStatus };
  } finally {
    if (context) await context.close().catch(() => {});
    else await page?.close().catch(() => {});
  }
}

async function defaultLinkedInVisit(url, options) {
  return singletonPageVisit(url, { ...options, guest: true });
}
async function defaultZipRecruiterVisit(url, options) {
  return borrowSharedBrowser(options.stealth, getBrowser => zipRecruiterRead(url, { ...options, getBrowser }));
}
async function zipRecruiterRead(url, options) {
  let context; let page;
  try {
    const browser = await abortable(options.getBrowser(), options.signal);
    context = await abortable(browser.createBrowserContext(), options.signal);
    page = await abortable(context.newPage(), options.signal);
    const response = await abortable(page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }), options.signal);
    const finalUrl = page.url() || url;
    const httpStatus = statusOf(response);
    if (httpStatus === 429) return unknown('rate-limit');
    if (isZipRecruiterClosedDetailRedirect(finalUrl)) {
      return { requestedUrl: url, finalUrl, httpStatus, title: '', chromeText: '',
        zipRecruiterClosedJobRedirect: true };
    }
    if ([404, 410].includes(httpStatus)) return { requestedUrl: url, finalUrl, httpStatus, title: '', chromeText: '' };
    const challenge = await abortable(getManualChallengeSignals(page), options.signal);
    if (challenge?.isChallenge || challenge?.isHardBlock || challenge?.reason === 'evaluate-failed') return unknown('challenge');
    const raw = await abortable(page.evaluate(listingLivenessPageProbe, {
      rules: options.rules, expectedTitle: options.job.title,
    }), options.signal);
    const visibleText = `${raw?.title || ''} ${raw?.chromeText || ''}`;
    if (isAppcastTemporaryRestriction({ url: finalUrl, visibleText })) return unknown('appcast');
    if (isZipRecruiterDetailErrorShell({ url: finalUrl, visibleText })) return unknown('error-shell');
    return { ...raw, requestedUrl: url, finalUrl, httpStatus };
  } finally {
    if (context) await context.close().catch(() => {});
    else await page?.close().catch(() => {});
  }
}

// Indeed's Cloudflare front first answers a fresh visit with a short
// "Performing additional browser verification..." page (HTTP 403) and then
// reloads into the listing by itself. Measured 2026-11-26 on a viewjob link:
// the plain launch reached the listing about 2 s after that page; the stealth
// launch drew the "Additional Verification Required" wall and never cleared in
// 16 s. Reading the page the moment the first load ended saw only the 403, so
// every Generate check on Indeed came back unknown and held the application.
// Cloudflare can also answer with the "Additional Verification Required" wall,
// which waits for a person and never clears by itself (seen on about half of
// rapid fresh-profile visits the same day); a wall stops the wait at once.
const INDEED_VERIFICATION_SETTLE_MS = 15_000;
const INDEED_VERIFICATION_POLL_MS = 250;

/** Follows the committed main-frame documents of `page` (via `latestResponse`)
 * until the verification page has reloaded into a non-403 answer or `settleMs`
 * passes. Returns that response (the first one when nothing newer committed). */
export async function waitForIndeedVerification(page, firstResponse, {
  signal, settleMs = INDEED_VERIFICATION_SETTLE_MS, pollMs = INDEED_VERIFICATION_POLL_MS,
  now = Date.now, latestResponse = () => null, isHardWall = async () => false,
} = {}) {
  let response = latestResponse() || firstResponse;
  const until = now() + Math.max(0, settleMs);
  const walled = async () => { try { return await abortable(Promise.resolve(isHardWall()), signal) === true; } catch { aborted(signal); return false; } };
  while (statusOf(response) === 403 && now() < until) {
    if (await walled()) break;
    await delay(Math.min(pollMs, Math.max(1, until - now())), signal);
    response = latestResponse() || response;
  }
  if (statusOf(response) !== 403) {
    // The reload's response arrives before its document exists; let it parse.
    await abortable(page.waitForFunction(() => document.readyState !== 'loading', {
      timeout: Math.max(1, Math.min(5_000, until - now() + 5_000)),
    }).catch(() => {}), signal);
  }
  return response;
}

async function defaultIndeedVisit(url, { signal, job, rules }) {
  const { closeOwnedBrowserProcess,
    findSharedProfileChromePath, launchWithProfileLockRetry,
    reserveProfile } = await import('../../../../shared/electron/ipc/stealthBrowser.js');
  const { ensurePlatformProfile } = await import('../../../../shared/electron/ipc/platformProfiles.js');
  const { getChallengeSignals: getIndeedChallengeSignals } = await import('../../../../shared/electron/extractors/indeedChallenge.js');
  const { scrapeFingerprintPolicy } = await import('../../../../shared/electron/ipc/browser/manualScraper/scrapeBrowser.js');
  let releaseReservation; let browser; let page;
  try {
    // Indeed has its own folder and slot: the shared singleton (used by the
    // other sources) is neither needed nor closed here.
    aborted(signal);
    releaseReservation = reserveProfile('indeed', 'listing-liveness-indeed');
    const executablePath = await abortable(findSharedProfileChromePath(), signal);
    const userDataDir = await abortable(ensurePlatformProfile('indeed'), signal);
    browser = await launchWithProfileLockRetry(prepareBackgroundScrapeLaunchOptions({
      headless: false, executablePath, userDataDir,
      ignoreDefaultArgs: ['--enable-automation'],
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled',
        '--disable-infobars', '--window-size=1400,900', '--lang=en-US,en'],
      defaultViewport: { width: 1400, height: 900 }, ignoreHTTPSErrors: true, signal,
      // The same measured per-source launch as the Indeed scrapes: the stealth
      // layer is what drew the verification wall that never cleared.
      plainAutomation: scrapeFingerprintPolicy('indeed').plain,
    }), 'listing-liveness-indeed', url);
    page = await abortable(createBackgroundScrapePage(browser, { width: 1400, height: 900 }), signal);
    // A response arrives with its headers, before its document replaces the
    // check page, and a redirect hop is not a document at all. Only a final
    // main-frame response whose document has committed (framenavigated) may
    // end the wait; otherwise the read would land on the old check page.
    let arrivedMainFrameResponse = null;
    let committedMainFrameResponse = null;
    page.on?.('response', candidate => {
      try {
        const status = statusOf(candidate);
        if (status >= 300 && status < 400) return;
        if (candidate.request().isNavigationRequest() && candidate.frame() === page.mainFrame()) arrivedMainFrameResponse = candidate;
      } catch { /* A response from a closing page cannot change the read. */ }
    });
    page.on?.('framenavigated', frame => {
      try {
        if (frame === page.mainFrame() && arrivedMainFrameResponse) committedMainFrameResponse = arrivedMainFrameResponse;
      } catch { /* A closing page cannot change the read. */ }
    });
    const firstResponse = await abortable(page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }), signal);
    const response = await waitForIndeedVerification(page, firstResponse, {
      signal, latestResponse: () => committedMainFrameResponse,
      // Only the wall that needs a person ends the wait; the auto-clearing
      // check page carries no challenge reason.
      isHardWall: async () => {
        const challenge = await getIndeedChallengeSignals(page);
        return Boolean(challenge?.reason && !challenge.autoProgressing);
      },
    });
    const finalUrl = page.url() || url;
    const httpStatus = statusOf(response);
    if ([404, 410].includes(httpStatus)) return { requestedUrl: url, finalUrl, httpStatus, title: '', chromeText: '' };
    const challenge = await abortable(getIndeedChallengeSignals(page), signal);
    if (challenge?.isChallenge) return unknown('challenge');
    const raw = await abortable(page.evaluate(listingLivenessPageProbe, { rules, expectedTitle: job.title }), signal);
    return { ...raw, requestedUrl: url, finalUrl, httpStatus };
  } finally {
    await page?.close().catch(() => {});
    if (browser) await closeOwnedBrowserProcess(browser, { label: 'Listing liveness Indeed probe', gracefulMs: 5_000 });
    releaseReservation?.();
  }
}

async function defaultHtmlFetch(url, { stealth, ...options } = {}) {
  const module = stealth || await loadStealth();
  // fetchHtmlClean opens the browser itself; the borrow compares the generation around the whole fetch.
  return borrowSharedBrowser(module, () => module.fetchHtmlClean(url, options));
}
const ruleKeyForHost = kind => GENERIC_HTML_HOSTS.has(kind) ? 'generic' : kind;

/** A one-page, no-retry visit. Inject visits to test dispatch without browsers. */
export function createListingLivenessProbe({
  job, visitLinkedIn = defaultLinkedInVisit, visitIndeed = defaultIndeedVisit,
  visitZipRecruiter = defaultZipRecruiterVisit, fetchDiceHtml = defaultHtmlFetch,
  fetchGenericHtml = defaultHtmlFetch,
  withProfileLock = withSharedProfileLock,
  // Indeed runs on its own folder, so it queues on the Indeed lock, not the shared one.
  withIndeedProfileLock = async (fn, lockSignal, label) => {
    const { withProfileLock: lockProfile } = await import('../../../../shared/electron/ipc/platformProfiles.js');
    return lockProfile('indeed', fn, lockSignal, label);
  },
  paceLinkedIn = pacedLinkedIn,
  rulesFor = key => LISTING_LIVENESS_RULES[key], now = Date.now,
  lockWaitMs = LISTING_PROBE_LOCK_WAIT_MS, visitMs = LISTING_PROBE_VISIT_MS,
  // The stealth browser module the default visits borrow; tests pass a stand-in.
  stealth,
} = {}) {
  if (!job || typeof job !== 'object') throw new TypeError('Listing probe requires a job.');
  async function probe(url, { signal } = {}) {
    const kind = hostKind(url);
    if (!kind) return unknown('unobservable');
    aborted(signal);
    const { getSharedProfileReservationInfo, getProfileReservationInfo } = await import('../../../../shared/electron/ipc/stealthBrowser.js');
    if ((kind === 'indeed' ? getProfileReservationInfo('indeed') : getSharedProfileReservationInfo())) return unknown('profile-reserved');
    let lock;
    try {
      // Guest cadence may wait; the profile lock (Indeed's own for Indeed, the
      // shared one otherwise) is held only for the visit.
      if (kind === 'linkedin') await paceLinkedIn(signal, now);
      aborted(signal);
      lock = withDeadlineSignal(signal, Math.min(LISTING_PROBE_LOCK_WAIT_MS, lockWaitMs), 'listing-lock-timeout');
      return await (kind === 'indeed' ? withIndeedProfileLock : withProfileLock)(async () => {
        aborted(lock.signal);
        // The wait deadline covers queueing only; the visit gets its own budget.
        lock.close();
        const visit = withDeadlineSignal(signal, Math.min(LISTING_PROBE_VISIT_MS, visitMs), 'listing-visit-timeout');
        try {
          const ruleKey = ruleKeyForHost(kind);
          const rules = rulesFor(ruleKey) || LISTING_LIVENESS_RULES[ruleKey];
          const options = { signal: visit.signal, job, rules, ...(stealth ? { stealth } : {}) };
          let raw;
          if (kind === 'linkedin') raw = await visitLinkedIn(url, options);
          else if (kind === 'indeed') raw = await visitIndeed(url, options);
          else if (kind === 'ziprecruiter') raw = await visitZipRecruiter(url, options);
          else raw = await abortable((kind === 'dice' ? fetchDiceHtml : fetchGenericHtml)(url,
            { signal: visit.signal, timeoutMs: 55_000, ...(stealth ? { stealth } : {}) }), visit.signal);
          aborted(visit.signal);
          if (raw?.unknown) return unknown(raw.unknown);
          if (kind === 'dice' || GENERIC_HTML_HOSTS.has(kind)) {
            if (raw?.ok === false) return unknown('browser-failure');
            const page = evidenceFromHtml(raw?.html || '', { board: job.source || kind, ruleKey,
              requestedUrl: url, finalUrl: raw?.finalUrl || url, httpStatus: raw?.status ?? null,
              expectedTitle: job.title, expectedCompany: job.company, expectedLocation: job.location,
              rules });
            if (GENERIC_HTML_HOSTS.has(kind)) {
              const wall = detectAntiBotSignal({ status: raw?.status ?? 0, finalUrl: raw?.finalUrl || url,
                html: `${page.title} ${page.chromeText}`, title: page.title });
              if (wall?.severity === 'block' || wall?.code === 'http-429') return unknown('challenge');
            }
            raw = page;
          }
          const evidence = finalizeListingEvidence(raw, { board: job.source || kind, ruleKey,
            requestedUrl: url, finalUrl: raw?.finalUrl || url, httpStatus: raw?.httpStatus ?? null,
            expectedTitle: job.title, expectedCompany: job.company, expectedLocation: job.location });
          const status = Number(evidence.httpStatus);
          if (status === 0 || status === 401 || status === 403 || status === 429 || status >= 500) return unknown('http-wall');
          if ([404, 410].includes(status) && evidence.finalHostClass === 'other') return unknown('other-host-not-found');
          if (![404, 410].includes(status) && !raw?.zipRecruiterClosedJobRedirect
            && evidence.workdayPostingAvailable !== false
            && !`${evidence.title}${evidence.h1}${evidence.chromeText}${evidence.descriptionText}`.trim()) return unknown('empty-body');
          if (kind === 'linkedin') {
            const { LINKEDIN_LOGIN_WALL_RE } = await import('../../../../shared/electron/extractors/linkedInPageRules.js');
            if (LINKEDIN_LOGIN_WALL_RE.test(evidence.finalUrl || '')) return unknown('login-wall');
          }
          if (kind === 'ziprecruiter') {
            if (isAppcastTemporaryRestriction({
              url: evidence.finalUrl || '', visibleText: `${evidence.title} ${evidence.chromeText}`,
            })) return unknown('appcast');
            if (isZipRecruiterDetailErrorShell({
              url: evidence.finalUrl || '', visibleText: `${evidence.title} ${evidence.chromeText}`,
            })) return unknown('error-shell');
          }
          return evidence;
        } finally { visit.close(); }
      }, lock.signal, 'listing liveness one-page visit');
    } catch (error) {
      aborted(signal);
      return unknown(error?.code === 'listing-lock-timeout' ? 'lock-timeout'
        : error?.code === 'listing-visit-timeout' ? 'visit-timeout' : 'browser-failure');
    } finally { lock?.close(); }
  }
  return Object.freeze({ probe });
}

const boardOf = job => normalizeListingLiveness(job?.listingLiveness)?.board
  || normalizeBoardClosed(job?.boardClosed)?.board || job?.source || 'listing';
const pairOf = job => ({
  listingLiveness: normalizeListingLiveness(job?.listingLiveness),
  boardClosed: normalizeBoardClosed(job?.boardClosed),
});
// The Board's rule, so Generate and the Board always agree on which source decides.
const officialSource = posting => { const source = mostOfficialSource({ officialPosting: posting }); return source.kind === 'official' ? source : null; };
const isOfficialLive = posting => officialSource(posting)?.closed === false;
const isOfficialClosed = posting => officialSource(posting)?.closed === true;
const hasClosedMarker = basis => basis === 'closed-marker' || basis === 'both';
function fixedMessage(action, verdict, basis, board, posting) {
  const label = boardClosedBoardLabel(board) || 'Listing';
  if (action === 'refuse-final') return 'Listing closed — no open posting found';
  if (action === 'refuse-retry' && verdict === 'closed') {
    return posting?.outcome === 'ambiguous' || posting?.trail?.includes('comparative-disagree')
      ? `Closed on ${label} — several official postings match`
      : `Closed on ${label} — official posting not checked yet`;
  }
  if (action === 'refuse-retry' && hasClosedMarker(basis)) return `Possibly closed on ${label} — not confirmed yet`;
  if (action === 'hold') return "Couldn't confirm the listing is still open";
  return '';
}

/** Pure matrix; the caller supplies the resolved current state. */
export function decideGenerationListingCheck({
  job, posting, verdict = 'unknown', basis = 'neither', at = Date.now(), listingOverride = false,
} = {}) {
  const official = normalizeOfficialPosting(posting);
  const board = boardOf(job);
  const timestamp = new Date(at).toISOString();
  if (isOfficialClosed(official)) return {
    listingCheck: { action: 'refuse-final', verdict: 'closed', basis: 'official-closed', board, at: timestamp, override: false },
    message: 'Official posting closed — no current exact open posting found', listingAudit: null,
  };
  let action = 'hold';
  if (isOfficialLive(official) || verdict === 'open' || verdict === 'unobservable') action = 'proceed';
  else if (verdict === 'closed') {
    // Another lookup will not change an exhausted result, so "retry" would loop. The override stays available.
    action = officialPostingExhausted(official) || officialResearchSettled(official) && ['not-found', 'closed'].includes(official.outcome)
      ? 'refuse-final' : 'refuse-retry';
  } else if (hasClosedMarker(basis)) action = 'refuse-retry';
  // A deliberate user override bypasses board-only listing-status pauses. Keep the
  // observed verdict and basis intact for the audit and card display.
  const override = listingOverride === true && action !== 'proceed';
  if (override) action = 'proceed';
  const listingCheck = { action, verdict: isOfficialLive(official) ? 'unobservable' : verdict,
    basis: isOfficialLive(official) ? 'official' : basis, board, at: timestamp, override };
  const message = fixedMessage(action, verdict, basis, board, official).slice(0, 160);
  const outcome = action !== 'proceed' ? null : isOfficialLive(official) ? 'official'
    : override ? 'override' : verdict === 'unobservable' ? 'unobservable'
      : verdict === 'open' ? 'open' : 'unavailable';
  const listingAudit = outcome ? normalizeListingAudit({
    outcome, basis: isOfficialLive(official) ? 'official' : verdict === 'unobservable' ? 'unobservable'
      : override ? basis : verdict === 'open' ? basis : 'unavailable', at: timestamp,
  }) : null;
  return { listingCheck, message, listingAudit };
}

function stampedResult(job, posting, verdict, basis, at, listingOverride) {
  return { ...decideGenerationListingCheck({ job, posting, verdict, basis, at, listingOverride }), ...pairOf(job) };
}

/** Official-first Generate decision, with a single-row AI handoff when useful. */
export async function checkListingForGeneration({
  job, posting, probe, callText = callLLMText, calibrationStore,
  signal, now = Date.now, deadline = null,
  manualAiRunId = null, nodeId = null, listingOverride = false,
} = {}) {
  if (!job || typeof job !== 'object') throw new TypeError('Listing check requires a job.');
  const expiresAt = deadline ?? now() + 15 * 60_000;
  counts.checked += 1;
  const official = normalizeOfficialPosting(posting);
  const stored = pairOf(job);
  const board = boardOf(job);
  const finish = (row, verdict, basis) => {
    const result = stampedResult(row, official, verdict, basis, now(), listingOverride);
    if (result.listingCheck.action === 'refuse-final') counts.refusedFinal += 1;
    else if (result.listingCheck.action === 'refuse-retry') {
      counts.refusedRetry += 1;
      if (verdict !== 'closed' && hasClosedMarker(basis)) counts.refusedPossiblyClosed += 1;
    } else if (result.listingCheck.action === 'hold') counts.held += 1;
    if (result.listingAudit?.outcome === 'official') counts.proceedOfficial += 1;
    if (result.listingAudit?.outcome === 'unobservable') counts.unobservable += 1;
    if (result.listingAudit?.outcome === 'override') counts.override += 1;
    return result;
  };
  const storedVerdict = stored.listingLiveness?.verdict || (stored.boardClosed ? 'pending' : 'unknown');
  const storedBasis = stored.listingLiveness?.basis || (stored.boardClosed ? 'closed-marker' : 'neither');
  const source = mostOfficialSource({ officialPosting: official, listingLiveness: stored.listingLiveness });
  if (source.kind === 'official') return source.closed ? finish(job, 'closed', 'official-closed') : finish(job, storedVerdict, storedBasis);
  if (source.closed) return finish(job, 'closed', storedBasis);
  const latestDemotedAt = async () => {
    try {
      const store = calibrationStore || getListingLivenessCalibrationStore();
      return await store.latestDemotedAt?.(ruleKeyForHost(hostKind(job.url)) || board) || null;
    } catch { return null; }
  };
  if (storedVerdict === 'open' && ['open-marker', 'ai'].includes(storedBasis)) {
    const age = now() - Date.parse(stored.listingLiveness.at);
    const demotedAt = await latestDemotedAt();
    aborted(signal);
    if (age >= 0 && age < FRESH_OPEN_MS && (!demotedAt || Date.parse(stored.listingLiveness.at) > Date.parse(demotedAt))) {
      return finish(job, 'open', storedBasis);
    }
  }
  if (!isProbeableListingHost(job.url)) return finish(job, 'unobservable', 'unobservable');
  if (listingOverride) return finish(job, storedVerdict === 'closed' ? 'closed'
    : storedVerdict === 'pending' && hasClosedMarker(storedBasis) ? 'pending' : 'unknown', storedBasis);
  if (now() >= expiresAt) return GENERIC_HTML_HOSTS.has(hostKind(job.url))
    ? finish(job, 'unobservable', 'unobservable') : finish(job, 'pending', storedBasis);
  let evidence;
  try {
    evidence = await (probe || createListingLivenessProbe({ job })).probe(job.url, { signal });
    aborted(signal);
  } catch (error) {
    aborted(signal);
    throw error;
  }
  const kind = hostKind(job.url);
  if (evidence?.unknown) recordUnknownReason(kind, String(evidence.unknown));
  if (evidence?.unknown) return GENERIC_HTML_HOSTS.has(kind)
    ? finish(job, 'unobservable', 'unobservable') : finish(job, 'unknown', storedBasis);
  const ruleKey = ruleKeyForHost(kind) || 'generic';
  let rules;
  try {
    const snapshot = await (calibrationStore || getListingLivenessCalibrationStore()).snapshot();
    rules = snapshot.rulesFor(ruleKey);
  }
  catch { rules = LISTING_LIVENESS_RULES[ruleKey]; }
  aborted(signal);
  const classification = classifyListingLiveness(evidence, rules);
  if (classification.verdict === 'unknown') return GENERIC_HTML_HOSTS.has(kind)
    ? finish(job, 'unobservable', 'unobservable') : finish(job, 'unknown', storedBasis);
  if (classification.verdict === 'closed') {
    const stamped = withListingClosed(job, { board, basis: 'structural',
      reason: evidence.workdayPostingAvailable === false ? 'workday-posting-unavailable'
        : [404, 410].includes(Number(evidence.httpStatus)) ? 'http-not-found'
          : 'ziprecruiter-closed-job-redirect', now: new Date(now()) });
    return finish(stamped, 'closed', 'structural');
  }
  if (classification.verdict === 'open') {
    return finish(withListingLiveness(job, { board, verdict: 'open', basis: 'open-marker', now: new Date(now()) }),
      'open', 'open-marker');
  }
  const pending = withListingLiveness(job, {
    board, verdict: 'pending', basis: classification.basis, now: new Date(now()),
  });
  const remaining = expiresAt - now();
  if (remaining < AI_MIN_REMAINING_MS || typeof callText !== 'function') {
    return finish(pending, 'pending', classification.basis);
  }
  const members = [{ row: pending, evidence }];
  const request = buildListingLivenessRequest(members);
  const stats = { handoffs: 0, handoffMs: 0 };
  try {
    const raw = await cappedHandoff(request, { call: callText, signal,
      timeoutMs: Math.min(LISTING_GENERATION_AI_MS, remaining),
      manualAiRunId, nodeId, now, stats });
    aborted(signal);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const answer = validateListingLivenessResponse(parsed, members).rows[0];
    try {
      const store = calibrationStore || getListingLivenessCalibrationStore();
      await store.recordAiAnswer?.({ ruleKey, evidence, verdict: answer.verdict, now: now() });
    } catch { /* Calibration availability cannot discard a valid page decision. */ }
    aborted(signal);
    const stamped = answer.verdict === 'closed'
      ? withListingClosed(pending, { board, reason: 'ai-confirmed-closed', basis: 'ai', now: new Date(now()) })
      : withListingLiveness(pending, { board, verdict: answer.verdict, basis: 'ai', now: new Date(now()) });
    return finish(stamped, answer.verdict, 'ai');
  } catch {
    aborted(signal);
    return finish(pending, 'pending', classification.basis);
  }
}

/** Keep variant links unless this visit confirms that exact variant is closed.
 * The primary listing decision is deliberately outside this helper. */
export async function checkPostingVariantsForGeneration({
  job, variants = job?.postingVariants, probe, callText = callLLMText,
  calibrationStore, signal, now = Date.now, deadline = null, manualAiRunId = null, nodeId = null,
} = {}) {
  if (!job || typeof job !== 'object') throw new TypeError('Variant check requires a job.');
  const retained = [];
  const bounded = normaliseJobPostingVariants(variants);
  const expiresAt = deadline ?? now() + 15 * 60_000;
  const store = calibrationStore || getListingLivenessCalibrationStore();
  let snapshot; let snapshotAttempted = false; let probes = 0;
  for (const variant of bounded) {
    if (variant.liveness === 'closed') continue;
    const url = variant.url || variant.googleCardUrl;
    const kind = hostKind(url);
    if (!kind || probes >= MAX_GENERATION_VARIANT_PROBES || now() >= expiresAt || signal?.aborted) {
      retained.push(variant);
      continue;
    }
    probes += 1;
    const row = { ...job, url, source: variant.source || job.source,
      location: variant.location || job.location };
    const visit = withDeadlineSignal(signal, expiresAt - now(), 'listing-variant-timeout');
    let raw;
    try { raw = await (probe || createListingLivenessProbe({ job: row })).probe(url, { signal: visit.signal }); }
    catch { retained.push(variant); continue; }
    finally { visit.close(); }
    if (raw?.unknown || signal?.aborted || now() >= expiresAt) { retained.push(variant); continue; }
    const ruleKey = ruleKeyForHost(kind);
    let evidence; let classification;
    try {
      evidence = finalizeListingEvidence(raw, { board: row.source || kind, ruleKey,
        requestedUrl: url, finalUrl: raw?.finalUrl || url, httpStatus: raw?.httpStatus ?? null,
        expectedTitle: row.title, expectedCompany: row.company, expectedLocation: row.location });
      if (!snapshotAttempted) {
        snapshotAttempted = true;
        try { snapshot = await store.snapshot(); } catch { /* Static rules remain available. */ }
      }
      const rules = snapshot?.rulesFor(ruleKey) || LISTING_LIVENESS_RULES[ruleKey];
      classification = classifyListingLiveness(evidence, rules);
    } catch { retained.push(variant); continue; }
    if (classification.verdict === 'closed') continue;
    if (classification.verdict !== 'needs-ai' || typeof callText !== 'function'
      || expiresAt - now() < AI_MIN_REMAINING_MS) {
      retained.push(variant);
      continue;
    }
    const members = [{ row, evidence }];
    const remaining = expiresAt - now();
    try {
      const request = buildListingLivenessRequest(members);
      const answerRaw = await cappedHandoff(request, { call: callText, signal,
        timeoutMs: Math.min(LISTING_GENERATION_AI_MS, remaining), manualAiRunId, nodeId, now,
        stats: { handoffs: 0, handoffMs: 0 } });
      if (signal?.aborted || now() >= expiresAt) { retained.push(variant); continue; }
      const answer = validateListingLivenessResponse(typeof answerRaw === 'string' ? JSON.parse(answerRaw) : answerRaw,
        members).rows[0];
      try { await store.recordAiAnswer?.({ ruleKey, evidence, verdict: answer.verdict, now: now() }); }
      catch { /* Calibration availability cannot discard a valid page decision. */ }
      if (answer.verdict !== 'closed') retained.push(variant);
    } catch { retained.push(variant); }
  }
  return retained;
}

provideReportSource('listingProbe', { getListingLivenessProbeCounts, getListingLivenessProbeUnknownReasons });
