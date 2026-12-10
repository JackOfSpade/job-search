// The only module-level mutable state of the manual scraper. Importers share these
// objects and assign to their fields; no importer may rebind the exports.

import { AsyncLocalStorage } from 'node:async_hooks';

export const manualScraperTelemetry = {
  active: null,
  events: [],
  // Detail-recovery outcomes need a retention guarantee independent of normal
  // scrape progress. A busy later source can otherwise evict an early detail
  // miss or a provider-confirmed closed listing from the 30-event phase ring
  // before the user opens a FULL report.
  fieldAnomalies: [],
  // This run's Apply-on reads, carried into the durable run receipt.
  googleApplyCapture: null,
  paused: false,  // survives page navigations — source of truth is Node.js, not the page
  consoleLogs: [],   // last 60 browser-side console errors/warnings from the stealth page
  networkErrors: [], // last 30 network failures / 4xx-5xx responses from the stealth page
  // The phase ring is a 30-slot RECENCY window, so on a long walk the rows that
  // establish what this run even is — source-start, query-start, the location
  // resolution/redirect trail — are evicted by per-job anomaly chatter before a
  // reader ever opens the report. These are emitted at most once per source, so
  // retaining them separately costs almost nothing and keeps a report readable.
  origins: [],
  // Last observed sign of life from the scrape loop, refreshed by every overlay
  // paint (see updateOverlay below). Distinct from `active`, which only moves on
  // telemetry PHASES — and Glassdoor's per-card description walk emits no phase
  // on its success path, so `active` legitimately sits on `page-extract` for
  // minutes while the walk is healthy. Without this, a healthy walk and a wedged
  // renderer are the same observation: silence.
  beat: null,
  // What the scrape loop is awaiting right now, and since when. A bug report
  // written mid-walk otherwise names the last COMPLETED phase and leaves the
  // in-flight operation — the one that is actually slow — unnamed.
  inFlight: null,
  // The Chrome the manual scraper launched for itself. scrapeManualSources
  // closes the shared stealthBrowser singleton and spawns its own process, so
  // the singleton-derived "scrape browser" line in a bug report reads "not
  // running" while this one is very much running on the same profile.
  browser: null,
  // Per-source slots: { active, paused, beat, inFlight, browser, consoleLogs,
  // networkErrors } plus who they belong to (sourceId, runId, nodeId, host). A
  // scrape call identifies its source (see runInScrapeCall / setScrapeCallSource),
  // and every per-source write lands here as well as on the flat field above, so
  // two platforms scraping at once cannot see each other's pause, beat, in-flight
  // marker, browser or buffers.
  // Keyed by scrapeScopeKey: the plain sourceId outside a job run (direct callers,
  // tests), or '<runId>|<sourceId>@<host>' inside one, so two Coordinators'
  // runs of the same platform, or two hosts of one platform, never share a slot.
  // The flat fields keep their meaning for a single sequential run.
  sources: {},
  // Fallback source id for writes made OUTSIDE a scrape call: the last sourceId
  // named by recordManualScraperTelemetry. Inside a call the call's own sourceId
  // wins (see effectiveSourceId below).
  currentSourceId: null,
  // Per-source "scrape pace": WHERE a slow run's wall time went, keyed by
  // sourceId. A real ZipRecruiter run (2026-11-10) took 15 minutes to open 16
  // detail pages because Cloudflare served a verification check on 9 of them, and
  // the only way to see that was counting individual log lines by hand. Counts
  // and durations only — no URL, no job title. Reset per source at source start.
  // Keyed like `sources` (scrapeScopeKey).
  pace: {},
};

// Renderer sink for mid-walk progress. A live scrape run carries its own sink in
// its scrape-call store (see runInScrapeCall), so one run finishing can never
// clear another run's sink. This global stays as the fallback for direct callers
// and tests that emit outside a call, and for setActivitySink.
export const activitySinkState = { sink: null, lastEmitAt: 0, lastEmitKey: null };

// Scrape-call context: which source this async chain is scraping and where its
// progress events go. AsyncLocalStorage keeps concurrent scrapeManualSources
// calls apart without any module-level "current run" that a second call would
// overwrite.
const scrapeCallStorage = new AsyncLocalStorage();

/**
 * Run `fn` inside a scrape-call store; absent fields take the defaults.
 *
 * A job run passes `runId` and `nodeId` (and `hostKey`, '<sourceId>@<host>',
 * for a call that scrapes one site). Everything the call writes per source is
 * then kept under that run and site, so a second Coordinator's run of the same
 * platform never reads or resets this one's state. Without a runId the call
 * keeps the plain per-source keys, as direct callers and tests always had.
 */
export function runInScrapeCall(store, fn) {
  const callStore = {
    sourceId: null,
    runId: null,
    nodeId: null,
    hostKey: null,
    sink: null,
    sinkLastEmitAt: 0,
    sinkLastEmitKey: null,
    // Sources this call has written about, so clearManualScraperTelemetry can
    // finish exactly those slots.
    visitedSourceIds: [],
    ...(store || {}),
  };
  return scrapeCallStorage.run(callStore, fn);
}

/** The current scrape-call store, or null outside any call. */
export function currentScrapeCall() {
  return scrapeCallStorage.getStore() || null;
}

/** Point the current call at the source it is scraping; no-op outside a call. */
export function setScrapeCallSource(sourceId) {
  const call = currentScrapeCall();
  if (!call) return null;
  call.sourceId = sourceId || null;
  if (call.sourceId && !call.visitedSourceIds.includes(call.sourceId)) {
    call.visitedSourceIds.push(call.sourceId);
  }
  return call;
}

/** The sourceId a telemetry write belongs to (call source first, else fallback). */
export function effectiveSourceId() {
  const call = currentScrapeCall();
  if (call) return call.sourceId || null;
  return manualScraperTelemetry.currentSourceId || null;
}

// The host part of a call's hostKey ('glassdoor@www.glassdoor.ca' ->
// 'www.glassdoor.ca') when the key belongs to `sourceId`; null otherwise.
function callHostFor(call, sourceId) {
  const hostKey = typeof call?.hostKey === 'string' ? call.hostKey : '';
  const at = hostKey.indexOf('@');
  if (at <= 0 || hostKey.slice(0, at) !== sourceId) return null;
  return hostKey.slice(at + 1) || null;
}

/**
 * The key a source's per-run state lives under (slots, pace, challenge-loop
 * memory). Outside a job run it is the plain sourceId. Inside a call that
 * carries a runId it is '<runId>|<sourceId>@<host>' (host when the call names
 * one for this source, else just '<runId>|<sourceId>'). Null for a falsy id.
 */
export function scrapeScopeKey(sourceId, call = currentScrapeCall()) {
  if (!sourceId) return null;
  const id = String(sourceId);
  if (!call?.runId) return id;
  const host = callHostFor(call, id);
  return `${call.runId}|${host ? `${id}@${host}` : id}`;
}

/** Who a scope key belongs to: { sourceId, runId, nodeId, host } from the current call. */
export function scrapeScopeIdentity(sourceId, call = currentScrapeCall()) {
  return {
    sourceId: sourceId ? String(sourceId) : null,
    runId: call?.runId || null,
    nodeId: call?.nodeId || null,
    host: call?.runId ? callHostFor(call, sourceId ? String(sourceId) : '') : null,
  };
}

/**
 * The slot for `sourceId` in the current call's scope (see scrapeScopeKey),
 * created on first write; null for a falsy id.
 */
export function sourceSlot(sourceId) {
  const key = scrapeScopeKey(sourceId);
  if (!key) return null;
  const sources = manualScraperTelemetry.sources;
  if (!sources[key]) {
    sources[key] = {
      ...scrapeScopeIdentity(sourceId),
      createdAt: Date.now(),
      active: null,
      paused: false,
      beat: null,
      inFlight: null,
      browser: null,
      consoleLogs: [],
      networkErrors: [],
    };
  }
  return sources[key];
}
