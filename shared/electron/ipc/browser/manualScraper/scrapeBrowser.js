import { manualScraperTelemetry, currentScrapeCall, effectiveSourceId, runInScrapeCall, scrapeScopeKey, sourceSlot } from './scrapeState.js';
import { recordActivityBeat, isIgnorableManualBrowserTelemetry } from './scrapeTelemetry.js';
import { buildOverlayScript, updateOverlay as paintOverlay, overlayControlPage, overlayTabLayout } from '../scraperOverlay.js';
import { closeOwnedBrowserProcess, launchWithProfileLockRetry } from '../../stealthBrowser.js';
import { prepareBackgroundScrapeLaunchOptions, createBackgroundScrapePage } from '../backgroundScrapeBrowser.js';
import { humanDelay } from '../../../utils/humanDelay.js';
import { measurementFingerprintOverride } from '../scrapeMeasurement.js';

// ── Overlay ───────────────────────────────────────────────────────────────────
// Injected via evaluateOnNewDocument (runs before site JS on every new document)
// AND via an immediate page.evaluate after each URL navigation.
//
// State fields (filled by updateOverlay):
//   srcLabel, srcName, qLabel, qText — source/query identity
//   count — job count (integer)
//   status — current action text
//   challenge — boolean, turns dot amber
//   error — boolean, turns dot red and disables skip
//
// Pause button ON, CDP bridge OFF. page.exposeFunction installs a CDP
// Runtime.addBinding that anti-bots (DataDome on Wellfound) fingerprint, so the
// button only toggles the page-local window.__icPaused; the Node side reads it by
// POLLING (waitIfPaused) and re-asserts it after navigations (injectOverlay).
export const OVERLAY_SCRIPT = buildOverlayScript({ withPause: true });

/**
 * Paint the in-page overlay AND record that the scrape is alive.
 *
 * Every progress signal a user needs already existed at exactly the right
 * granularity — "Opening job 4 of 30 to read", "Extracting page 3…", "Loading more
 * jobs…" — but it was written only into the scraper's own Chrome window and
 * never left it. The app, the main-process log, and the bug report were all
 * blind to work happening on screen, so a healthy multi-minute Glassdoor
 * description walk (whose per-card loop emits telemetry ONLY on failure) was
 * indistinguishable from a wedged renderer. That ambiguity is what "processing
 * stuck" reports look like.
 *
 * Wrapping the imported painter rather than editing ~30 call sites means every
 * existing paint — present and future — becomes a heartbeat for free, and the
 * beat can never drift out of sync with what the window shows.
 */
export async function updateOverlay(page, state) {
  recordActivityBeat({ ...state, tabLayout: overlayTabLayout(page) });
  return paintOverlay(page, state);
}

export async function injectOverlay(page) {
  await page.evaluate(OVERLAY_SCRIPT).catch(() => {});
  // Re-assert Node-side pause state into the freshly (re)injected overlay. The
  // page-local window.__icPaused resets to false on every navigation; with no
  // __icGetPaused CDP bridge to pull it back, we push it from the Node side here.
  // A concurrent run's page must re-assert ITS source's pause, not whichever
  // source moved the shared flat flag last; the flat field is the fallback for a
  // run that has no source slot.
  const slot = sourceSlot(effectiveSourceId());
  const paused = slot ? slot.paused === true : manualScraperTelemetry.paused === true;
  if (paused) {
    await page.evaluate(() => {
      window.__icPaused = true;
      const b = document.getElementById('ic-pause');
      if (b) b.textContent = '▶ Resume';
      const d = document.getElementById('ic-dot');
      if (d) { d.style.background = '#eab308'; d.style.animation = 'none'; }
    }).catch(() => {});
  }
}

// Blocks until the user clicks Resume or the signal is aborted.
// Source of truth is the page-local window.__icPaused (toggled by the overlay's
// Pause button). We POLL it rather than receive a CDP callback — page.exposeFunction
// installs a Runtime.addBinding that anti-bots fingerprint. manualScraperTelemetry
// mirrors it so the rest of the code keeps a Node-side view.
// Returns 'ok' | 'abort'.
export async function waitIfPaused(page, signal) {
  while (true) {
    if (signal?.aborted) return 'abort';
    let paused = false;
    try { paused = await overlayControlPage(page).evaluate(() => !!window.__icPaused); } catch { /* page mid-navigation */ }
    // The wait is the source's own: two platforms running at once must not both
    // report paused because one of them is waiting on the user. The flat field
    // keeps its single-run meaning (getManualScraperTelemetry reads it as true
    // when ANY source is paused).
    manualScraperTelemetry.paused = paused;
    const pauseSlot = sourceSlot(effectiveSourceId());
    if (pauseSlot) pauseSlot.paused = paused;
    if (!paused) return 'ok';
    await new Promise(r => setTimeout(r, humanDelay(500)));
  }
}

/**
 * page.url() that cannot throw. A page torn down mid-walk (navigation, crash,
 * abort) makes url() throw, and a page-turn assertion must never be the thing
 * that kills a scrape.
 */
export function safePageUrl(page) {
  try { return page.url() || null; } catch { return null; }
}

// ── Per-source browser fingerprint policy ───────────────────────────────────
// Cloudflare-fronted boards score the browser itself, not just request pacing.
// On ZipRecruiter (measured live 2026-11-20, same IP, 20 detail pages per arm)
// the "stealth" layer WAS the tell: the puppeteer-extra stealth plugin
// (sec-ch-ua-platform "Mac OS X", stale GREASE brand) plus applyStealthMask's
// own-property navigator getters (hardwareConcurrency 8 on the page vs the real
// core count in workers, getter source `() => 8`). The app's configuration drew
// 7 checks (3 needing a person); the same Chrome for Testing build with neither
// layer drew 0, as did system Chrome. Pacing gaps of 10–30 s never helped.
//
// `plain` = launch through puppeteer-core (no stealth plugin) and skip the
// navigator mask; --disable-blink-features=AutomationControlled already makes
// navigator.webdriver false natively. Other sources keep the stealth layer
// until each is measured — a board that never challenged must not change blind.
export const SCRAPE_FINGERPRINT_POLICY = Object.freeze({
  ziprecruiter: Object.freeze({ plain: true }),
  // Indeed: no fingerprint difference showed at 30 jobs, and every volume run
  // that set its quarter pacing (indeedBrowser.js) was plain — ship what was measured.
  indeed: Object.freeze({ plain: true }),
  // Google: stealth drew a panel 429 at card 32 whatever the pacing; plain read
  // 158/165 with no gaps (2026-11-20). Same Chrome for Testing build, so the
  // Google session rule (login and scrape share one build) still holds.
  google: Object.freeze({ plain: true }),
  // Glassdoor: the app's own walk, back to back on one IP (2026-11-21): stealth
  // drew Cloudflare's "Just a moment…" check on the second job page; plain read
  // 11 job pages with full descriptions and then met only Glassdoor's ordinary
  // 429 (no check). The panel's 10-per-5-minute limit is the same under both.
  glassdoor: Object.freeze({ plain: true }),
});

/** Fixed code for the Chrome build a scrape launched; never the path itself. */
export function scrapeBrowserBuildKind(executablePath) {
  const name = String(executablePath || '');
  if (!name) return 'unknown';
  if (/Google Chrome for Testing/i.test(name)) return 'chrome-for-testing';
  if (/Google Chrome\.app|google-chrome|chrome\.exe$/i.test(name)) return 'google-chrome';
  if (/chromium/i.test(name)) return 'chromium';
  if (/brave/i.test(name)) return 'brave';
  return 'other';
}

export function scrapeFingerprintPolicy(sourceId) {
  return measurementFingerprintOverride(sourceId) || SCRAPE_FINGERPRINT_POLICY[sourceId] || { plain: false };
}

// Stealth navigator/screen masking applied on every document of a page (main
// frame + iframes + post-navigation). Mirrors createStealthPage() in
// stealthBrowser.js — keeps the fingerprint coherent across the session.
export async function applyStealthMask(page) {
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver',           { get: () => false });
    Object.defineProperty(navigator, 'platform',            { get: () => 'MacIntel' });
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
    Object.defineProperty(navigator, 'deviceMemory',        { get: () => 8 });
    Object.defineProperty(navigator, 'maxTouchPoints',      { get: () => 0 });
    if (navigator.connection) {
      Object.defineProperty(navigator.connection, 'rtt',           { get: () => 50 });
      Object.defineProperty(navigator.connection, 'downlink',      { get: () => 10 });
      Object.defineProperty(navigator.connection, 'effectiveType', { get: () => '4g' });
    }
  });
}

// Caps for the browser diagnostics the bug report prints, per source and on the
// shared flat rings (the values these rings have always used).
const CONSOLE_LOG_CAP = 60;
const NETWORK_ERROR_CAP = 30;

// `scope` is captured when the handlers are attached (see pageDiagnosticsHandlers):
// page events fire outside the scrape call's async chain, so the call's run and
// site could not be read when a row arrives. Rows carry the run and node ids so
// a report of two Coordinators can tell their rows apart.
function scopedRow(sourceId, scope, entry) {
  return {
    ...entry,
    sourceId: sourceId || null,
    ...(scope?.runId ? { runId: scope.runId, nodeId: scope.nodeId || null } : {}),
  };
}

function scopeSlot(sourceId, scope) {
  if (!sourceId) return null;
  if (!scope?.key) return sourceSlot(sourceId);
  // The slot may have been dropped by a reset meanwhile; recreate it in the
  // captured scope rather than in whatever call is current now.
  const existing = manualScraperTelemetry.sources[scope.key];
  if (existing) return existing;
  return runInScrapeCall(scope.call, () => sourceSlot(sourceId));
}

function pushBrowserConsoleLog(sourceId, entry, scope = null) {
  const row = scopedRow(sourceId, scope, entry);
  manualScraperTelemetry.consoleLogs.push(row);
  if (manualScraperTelemetry.consoleLogs.length > CONSOLE_LOG_CAP) manualScraperTelemetry.consoleLogs.shift();
  const slot = scopeSlot(sourceId, scope);
  if (!slot) return;
  slot.consoleLogs.push(row);
  if (slot.consoleLogs.length > CONSOLE_LOG_CAP) slot.consoleLogs.shift();
}

function pushBrowserNetworkError(sourceId, entry, scope = null) {
  const row = scopedRow(sourceId, scope, entry);
  manualScraperTelemetry.networkErrors.push(row);
  if (manualScraperTelemetry.networkErrors.length > NETWORK_ERROR_CAP) manualScraperTelemetry.networkErrors.shift();
  const slot = scopeSlot(sourceId, scope);
  if (!slot) return;
  slot.networkErrors.push(row);
  if (slot.networkErrors.length > NETWORK_ERROR_CAP) slot.networkErrors.shift();
}

// The run and site the handlers belong to, read once while still inside the
// scrape call that attaches them. Null outside a job run (plain per-source keys).
function captureDiagnosticsScope(sourceId) {
  const call = currentScrapeCall();
  if (!sourceId || !call?.runId) return null;
  return {
    key: scrapeScopeKey(sourceId, call),
    runId: call.runId,
    nodeId: call.nodeId || null,
    call: { runId: call.runId, nodeId: call.nodeId || null, hostKey: call.hostKey || null, sourceId },
  };
}

/**
 * Attach this app's console/network diagnostics to a page.
 *
 * Every row is tagged with the source that attached these handlers, captured
 * HERE rather than read from the scrape-call context when the event fires: a
 * `console` event can arrive while an unrelated source is the current one, and
 * the row still belongs to the page that produced it. Rows go to the shared flat
 * rings and to the source's own slot, so two platforms scraping at once keep
 * separate console/network sections in a bug report.
 *
 * `navStatusRef.last` is the status of the most recent main-frame document
 * response, which lets the SITE_CHANGED branch tell "200 but selectors stale"
 * from "403 block page".
 */
export function attachPageDiagnostics(page, { sourceId = null, navStatusRef = null } = {}) {
  const handlers = pageDiagnosticsHandlers({ sourceId, page, navStatusRef });
  page.on('console', handlers.console);
  page.on('requestfailed', handlers.requestfailed);
  page.on('response', handlers.response);
  return handlers;
}

/**
 * The handler set `attachPageDiagnostics` installs. Exported so a page that is
 * registered by hand — the replacement tab the detached-frame recovery opens —
 * runs the SAME capture code instead of a copy, while still binding the
 * main-frame status feed to its own page object.
 */
export function pageDiagnosticsHandlers({ sourceId = null, page = null, navStatusRef = null } = {}) {
  const scope = captureDiagnosticsScope(sourceId);
  return {
    // Capture browser-side console errors/warnings for the bug report. Fires for
    // all frames (challenge-page + Turnstile frames included). error/warning only.
    console: msg => {
      const type = msg.type();
      if (type !== 'error' && type !== 'warning') return;
      const loc = msg.location();
      if (isIgnorableManualBrowserTelemetry({ url: loc?.url || '', text: msg.text() })) return;
      pushBrowserConsoleLog(sourceId, {
        ts: Date.now(),
        type,
        text: msg.text().slice(0, 300),
        url: (loc?.url || '').slice(0, 120),
        line: loc?.lineNumber ?? null,
      }, scope);
    },

    // Capture hard network failures (DNS, TCP, TLS, COEP, etc.)
    requestfailed: req => {
      const url = req.url();
      if (isIgnorableManualBrowserTelemetry({ url })) return;
      pushBrowserNetworkError(sourceId, {
        ts: Date.now(),
        method: req.method(),
        url: url.slice(0, 200),
        status: null,
        errorText: req.failure()?.errorText || 'unknown',
      }, scope);
    },

    response: res => {
      const status = res.status();
      try {
        if (navStatusRef && page && res.request().resourceType() === 'document' && res.frame() === page.mainFrame()) {
          navStatusRef.last = status;
        }
      } catch { /* frame may be detached on rapid navigations — skip */ }
      if (status < 400) return;
      const url = res.url();
      if (isIgnorableManualBrowserTelemetry({ url })) return;
      pushBrowserNetworkError(sourceId, {
        ts: Date.now(),
        method: res.request().method(),
        url: url.slice(0, 200),
        status,
        errorText: null,
      }, scope);
    },
  };
}

/**
 * Launch a fresh Chrome dedicated to ONE platform scrape: its own process, a
 * stealth-masked page, and all the console/network/overlay instrumentation the
 * scrape loop relies on. Each browser-based source gets a brand-new browser
 * (closed via teardown() before the next launches) so no single long-lived session
 * carries accumulated automation/anti-bot signal across platforms — e.g. Google,
 * scraped last, no longer inherits the "warmth" of indeed→ziprecruiter→glassdoor.
 * The persistent userDataDir is shared, so logins persist; only the process resets.
 *
 * `onCrash` fires only if the browser disconnects UNEXPECTEDLY (a real crash) — our
 * own teardown() suppresses it so closing between platforms doesn't abort the run.
 *
 * @returns {{ browser:object, page:object, navStatusRef:{last:number|null}, sourceId:string|null, isClosed:()=>boolean, teardown:()=>Promise<void> }}
 */
export async function launchScrapePlatformBrowser({ userDataDir, executablePath, sandboxArgs, onCrash, sourceId = null, fingerprint = { plain: false } }) {
  const plainFingerprint = fingerprint?.plain === true;
  const browser = await launchWithProfileLockRetry(prepareBackgroundScrapeLaunchOptions({
    plainAutomation: plainFingerprint,
    headless: false,
    executablePath,
    userDataDir,
    // Strip --enable-automation (Puppeteer default) and disable the blink
    // AutomationControlled feature flag — the two most-checked automation signals.
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      ...sandboxArgs,
      '--disable-blink-features=AutomationControlled',
      '--disable-infobars',
      '--window-size=1280,900',
      '--lang=en-US,en',
    ],
    defaultViewport: null,
    ignoreHTTPSErrors: true,
    // Do not let a Chromium launch wait forever while holding the FIFO. This is
    // Puppeteer's normal default made explicit so the bound is reviewable.
    timeout: 30_000,
  }), 'manual-browser-scrape');

  // Everything below, up to the overlay injection, runs against the browser we
  // just launched. The caller's `platform` bundle isn't assigned until this
  // function returns, so a throw here (protocol error, hung renderer right
  // after launch) would otherwise leave nothing holding a reference to close
  // it — the just-spawned Chrome leaks and keeps the shared userDataDir's
  // SingletonLock held for every source after this one.
  let page;
  const navStatusRef = { last: null };
  try {
    page = await createBackgroundScrapePage(browser, { width: 1280, height: 900 });
    if (!plainFingerprint) await applyStealthMask(page);

    // Console/network capture (tagged with this platform's source) and the
    // main-frame status tracker the SITE_CHANGED branch reads.
    attachPageDiagnostics(page, { sourceId, navStatusRef });

    // Inject overlay on every new document so it survives navigations
    await page.evaluateOnNewDocument(OVERLAY_SCRIPT);
  } catch (err) {
    await closeOwnedBrowserProcess(browser, { label: 'Manual browser setup', gracefulMs: 3_500 });
    throw err;
  }

  let closed = false;
  let intentional = false;
  // A bug report's "Scrape/stealth browser" line is derived from the
  // stealthBrowser singleton — which scrapeManualSources deliberately closes
  // before spawning THIS process on the same shared profile. Recording it here
  // is what stops a report from stating "not running (profile lock free)" while
  // a visible scrape Chrome holds that very profile.
  // Which build and fingerprint mode a Cloudflare-heavy run used. The report
  // redacts the executable path, so without these a "checks every few pages"
  // report could not say whether the stealth layer or a stale build was in play.
  const browserVersion = await browser.version().catch(() => null);
  // Recorded on the shared flat field AND on this platform's own slot: a report of
  // two platforms running at once must be able to say which Chrome belongs to
  // which one, and must not call a running platform's browser "closed" just
  // because the other platform's launched later.
  const browserRecord = {
    running: true,
    sourceId: sourceId || null,
    launchedAt: Date.now(),
    executablePath: executablePath || null,
    buildKind: scrapeBrowserBuildKind(executablePath),
    browserVersion: typeof browserVersion === 'string' ? browserVersion.slice(0, 60) : null,
    fingerprint: plainFingerprint ? 'plain' : 'stealth',
    profileDir: userDataDir || null,
    pid: browser.process()?.pid ?? null,
  };
  manualScraperTelemetry.browser = browserRecord;
  const browserSlot = sourceSlot(sourceId);
  if (browserSlot) browserSlot.browser = browserRecord;
  // Mark OUR record closed, wherever it is still the one on show. Touching a newer
  // record would report a live browser as shut.
  const markBrowserClosed = (extra) => {
    const closedAt = Date.now();
    const patch = (record) => (record && record.launchedAt === browserRecord.launchedAt && record.sourceId === browserRecord.sourceId
      ? { ...record, running: false, closedAt, ...extra }
      : record);
    manualScraperTelemetry.browser = patch(manualScraperTelemetry.browser);
    if (browserSlot) browserSlot.browser = patch(browserSlot.browser);
  };
  browser.on('disconnected', () => {
    closed = true;
    // The keep-alive below is declared after this handler, and the handler only runs later.
    clearInterval(overlayKeepAlive);
    markBrowserClosed();
    if (!intentional) onCrash?.();
  });

  // Re-inject overlay after any navigation that kills it (CF blocks, redirects).
  // OVERLAY_SCRIPT is a no-op when the panel is already present; skips challenge pages.
  const overlayKeepAlive = setInterval(() => {
    if (closed) return;
    page.evaluate(() => {
      if (typeof window.INDEED_CLOUDFLARE_STATIC_PAGE !== 'undefined') return true;
      return !!document.getElementById('__ic-panel');
    }).then(exists => { if (!exists) page.evaluate(OVERLAY_SCRIPT).catch(() => {}); })
      .catch(() => {});
  }, 1500);

  return {
    browser,
    page,
    navStatusRef,
    sourceId: sourceId || null,
    fingerprint: { plain: plainFingerprint },
    isClosed: () => closed,
    teardown: async () => {
      intentional = true; // suppress onCrash for our own close
      clearInterval(overlayKeepAlive);
      // `disconnected` only means the CDP socket dropped; Chrome can still own
      // SingletonLock. Always run the owned-process close/wait path even if the
      // event handler already set `closed`.
      const closeResult = await closeOwnedBrowserProcess(browser, {
        label: 'Manual browser teardown', gracefulMs: 3_500,
      });
      closed = true;
      // Set here as well as in the 'disconnected' handler. The report claims the
      // shared profile lock is HELD while this reads running, so it must not
      // depend on an event that a failed/forced close might not deliver —
      // over-reporting a live browser would send a reader after a phantom lock.
      markBrowserClosed({
        processExitObserved: closeResult.exited,
        forcedTermination: closeResult.disposition === 'sigterm-exit' ? 'SIGTERM'
          : closeResult.disposition === 'sigkill-fallback' ? 'SIGKILL' : null,
      });
    },
  };
}
