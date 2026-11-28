// Marketplace price sources read over plain HTTP, and the request helpers they share with the job sources.
import { logger } from '../logger.js';
import { JSDOM } from 'jsdom';
import { resolveBudget } from '../ipc/scrapeBudget.js';
import { safeApiFetch } from '../ipc/antiBotDetector.js';
import { aptDecoShapeMissing, priceChartingShapeMissing, reverbShapeMissing } from '../ipc/marketplaceScrapeHealth.js';
import { isPriceChartingApplicable, isAptDecoApplicable } from '../../src/utils/compSourceScope.js';

// Per-source API fetch timeouts. These are SEEDS / ceilings, read through the
// shared scrapeBudget store so they live in one place and share the budget
// machinery used by the browser scrape path. NOTE: unlike the browser path
// these are single-shot fetches with no "time to stable" to learn from, so
// they're not actively learned yet — this indirection removes the scattered
// magic literals and leaves a single hook to switch on learning later.
// This is a hard ceiling, not a retry window: an unresponsive request still
// has one bounded attempt, and provider blocks retain their no-retry behavior.
export const DICE_SEARCH_REQUEST_TIMEOUT_SEED_MS = 25_000;

export const API_TIMEOUT_SEEDS = {
  'linkedin-api':   10000,
  'usajobs-api':    10000,
  'remoteok-api':   10000,
  'wwr-api':        10000,
  'reverb-api':     12000,
  'pricecharting-api': 10000,
  'aptdeco-api':    10000,
  // Dice search pages can carry 1,000 rows and arrive while up to four paced
  // fan-out queries are in flight. The old 10s ceiling aborted otherwise
  // healthy siblings immediately after a successful key warm. Detail-page
  // enrichment keeps its shorter, independent budget below.
  'dice-search-api': DICE_SEARCH_REQUEST_TIMEOUT_SEED_MS,
  'dice-api':       10000,
};

/** Resolve an API fetch timeout from its seed via the shared budget store. */
export function apiTimeout(key) {
  return resolveBudget(key, API_TIMEOUT_SEEDS[key] ?? 10000).timeoutMs;
}

export const DESKTOP_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Combines an IPC abort signal (for window closes) with a hard timeout.
 * Prevents fetch requests from hanging forever if the backend drops connection.
 */
export function createTimeoutSignal(baseSignal, timeoutMs) {
  // Electron's bundled Chromium/Node always provides AbortSignal.any/.timeout, so
  // combine the IPC abort signal (window close) with a hard timeout directly.
  // (A legacy manual-AbortController fallback used to live here but was both
  // unreachable on supported runtimes and leaked its setTimeout on the happy path.)
  return AbortSignal.any([baseSignal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
}

// A request the caller cancelled is not a source result: returning an empty or
// failed result here would let the caller checkpoint it as this source's answer,
// and a resumed run would restore that instead of fetching again. A hard timeout
// (AbortSignal.timeout above) leaves the caller's signal untouched, so it stays a
// reportable failure.
function rethrowIfCallerCancelled(signal, error) {
  if (!signal?.aborted) return;
  throw error ?? signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' });
}

// ── Reverb Internal REST API (ACTIVE listings) ──────────────────────────────
// Reverb PERMANENTLY retired its public Price Guide (sold-transaction) API in
// mid-2026: /api/priceguide AND /api/priceguide/<id>/transactions now return
// HTTP 403 `{"Error":"This endpoint is no longer publicly available."}` on every
// path probed (verified live 2026-07-09 — this is the api-endpoint-deprecated
// signal in antiBotDetector.js). Sold prices survive ONLY on the Cloudflare-
// walled Price Guide *web* pages, which can't be fetched reliably or unit-tested,
// so Reverb was reclassified from a SOLD source to an ACTIVE one:
//   • /api/listings/all (keyless; Accept-Version: 3.0 + Accept: application/hal+json)
//     is still live and returns for-sale inventory (asking prices). CRITICAL:
//     it ONLY ever returns state=live — `state=sold`/`state=ended` AND the
//     `condition` filter are SILENTLY IGNORED (verified live: identical result
//     set with/without either param; a "sold" query returns brand-new dealer
//     listings at full retail). So it is an ACTIVE asking-price source only —
//     category:active in constants.js + marketplace.js, mirroring swappa /
//     ebay-active. Each listing keeps its `condition` so synthesis can discount
//     new-retail vs used; no client-side filter is applied because Reverb
//     ignores it (adding one would be a silent no-op, the exact bug class that
//     hid the priceguide deprecation).
export const REVERB_HEADERS = {
  'Accept': 'application/hal+json',
  'Accept-Version': '3.0',
  'Content-Type': 'application/hal+json',
  'User-Agent': DESKTOP_CHROME_UA,
};

/**
 * Map Reverb /api/listings/all live listings to the standard ACTIVE-comp shape.
 * Guards price > 0 (like every other extractor here) and dedups by listing id
 * (falling back to the web URL). Pure (no I/O) for testability.
 */
export function reverbListingsToComps(listings) {
  const out = [];
  const seen = new Set();
  for (const l of (Array.isArray(listings) ? listings : [])) {
    const amount = l?.price?.amount;
    const price = amount != null ? parseFloat(amount) : 0;
    if (!(price > 0)) continue;
    const web = l?._links?.web?.href || '';
    const key = l?.id != null ? String(l.id) : web;
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const condition = typeof l?.condition === 'string'
      ? l.condition
      : (l?.condition?.display_name || '');
    out.push({
      title: l?.title || `${l?.make || ''} ${l?.model || ''}`.trim(),
      price,
      priceText: l?.price?.display || `$${price}`,
      condition,
      url: web,
      source: 'reverb',
    });
  }
  return out;
}

/**
 * Reverb ACTIVE comps via the live-listings API (asking prices — the sold Price
 * Guide API was retired; see the section header). Returns the standard
 * { items, warning } envelope so a block/throttle surfaces in the UI.
 */
export async function fetchReverbActiveListings(query, signal) {
  const res = await safeApiFetch(
    `https://api.reverb.com/api/listings/all?query=${encodeURIComponent(query)}&per_page=40`,
    { headers: REVERB_HEADERS, signal: createTimeoutSignal(signal, apiTimeout('reverb-api')) },
    'reverb',
  );
  if (!res.ok) {
    rethrowIfCallerCancelled(signal, res.error);
    if (res.warning) logger.warn(`[Reverb] ${res.warning.code}: ${res.warning.evidence}`);
    else logger.warn(`[Reverb] listings API returned ${res.status}`);
    return { items: [], warning: res.warning };
  }
  const items = reverbListingsToComps(res.json?.listings || []);
  logger.info(`[Reverb] "${query}" → ${items.length} active listing(s)`);
  // A 200 with no listings array is not an honest zero; a response the detector already flagged is left to its own warning.
  return { items, warning: null, ...(res.warning ? {} : { shapeMissing: reverbShapeMissing(res.json) }) };
}

/**
 * Fetch ACTIVE-comp marketplace data from Reverb's live-listings API. (The prior
 * Price Guide sold path was permanently deprecated by Reverb — see the section
 * header; this is the honest, still-working replacement, reclassified as active.)
 */
export async function fetchReverbListings(query, signal = null) {
  return fetchReverbActiveListings(query, signal);
}

// ── PriceCharting (direct HTTP, NOT the stealth browser) ────────────────────
// PriceCharting's per-product price columns are SERVER-RENDERED into
// <span class="js-price"> (verified by curl), but its CLIENT-SIDE JS BLANKS them
// when it detects automation (navigator.webdriver / CDP) — so the Puppeteer scrape
// always read "N rows, 0 prices" no matter how long it waited. A plain HTTP GET
// with a browser UA runs no JS, so the server-rendered prices survive. Same
// direct-HTTP pattern as Reverb.
//
// CAUTION — PriceCharting's /search-products is a FUZZY, WHOLE-CATALOG keyword
// match that does NOT return [] for off-catalog queries (an earlier comment here
// wrongly claimed it did). A non-game query fuzzily matches dozens of unrelated
// catalog entries on stray single tokens — a "BISSELL … Crosswave 80 oz" vacuum
// query returns "Azur Lane: Crosswave", "Formula One 99", "Wizard of Oz", … (137
// "matches"). Two guards keep that noise out of the comp pool: (1) the caller
// SKIPS the request for a clearly-non-collectible category (isPriceChartingApplicable),
// and (2) filterPriceChartingByRelevance drops any returned row that doesn't share
// enough of the query's distinctive tokens with its title — a genuine match shares
// most, a fuzzy junk match shares one.
export const PRICECHARTING_HEADERS = {
  'User-Agent': DESKTOP_CHROME_UA,
  'Accept': 'text/html,application/xhtml+xml',
};

// Parse the search-results table out of PriceCharting HTML. PURE (no I/O) for
// testability. Each result row (`#games_table tbody tr`) carries a title link
// (`td.title a` → name + /game/ URL) and three price columns in order:
// loose/used | CIB | new. We take the FIRST (loose/used) as the FMV anchor — the
// right comp for a typical used/refurbished listing. Rows without a parseable
// price (unpriced accessories) are skipped; de-duped by URL. JSDOM does not run
// scripts or load resources, so the anti-automation JS can't blank the prices here.
export function parsePriceChartingHtml(html) {
  const dom = new JSDOM(String(html || ''));
  try { return parsePriceChartingDocument(dom.window.document); }
  finally { dom.window.close(); }
}

export function parsePriceChartingDocument(doc) {
  const parsePrice = (txt) => {
    const m = String(txt || '').replace(/[,\s]/g, '').match(/\$?(\d+(?:\.\d{1,2})?)/);
    return m ? parseFloat(m[1]) : 0;
  };
  const items = [];
  const seen = new Set();
  for (const row of doc.querySelectorAll('#games_table tbody tr')) {
    const a = row.querySelector('td.title a');
    if (!a) continue;
    const title = (a.textContent || '').trim();
    const href = a.getAttribute('href') || '';
    if (!title || !href) continue;
    const priceEl = row.querySelector('td.price .js-price') || row.querySelector('td.price');
    const price = parsePrice(priceEl && priceEl.textContent);
    if (!(price > 0)) continue;   // unpriced row (e.g. an accessory with no loose price)
    const url = href.startsWith('http')
      ? href
      : 'https://www.pricecharting.com' + (href.startsWith('/') ? href : '/' + href);
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ title, price, priceText: '$' + price.toFixed(2), url, condition: 'Loose (cart-only)', source: 'pricecharting' });
  }
  return items;
}

// Distinctive query tokens (≥2 chars, common stopwords + units removed) used to
// score a PriceCharting row's relevance. Units like "oz"/"lb" are dropped so the
// "80 oz" in a vacuum query can't pull in "Wizard of Oz".
export const PC_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'of', 'a', 'an', 'to', 'in', 'on', 'by', 'or', 'at', 'it', 'is',
  'oz', 'lb', 'lbs', 'ml', 'pack', 'set', 'new', 'used', 'piece', 'pcs', 'count', 'ct',
]);

export function pcTokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !PC_STOPWORDS.has(t));
}

/**
 * Drop PriceCharting rows that don't genuinely match the query. PriceCharting's
 * search fuzzily matches the WHOLE catalog on any single shared token, so a
 * non-game query returns dozens of unrelated games/cards/comics. A real match
 * shares MOST of the query's distinctive tokens with the result title; a junk
 * fuzzy match shares one. Keep a row only when it clears a token-overlap bar:
 * a 1–2-token query must match ALL its tokens; a longer query must match ≥2
 * tokens AND ≥40% of them. Applies ONLY to PriceCharting (the fuzzy source) —
 * other comp sources are unaffected. PURE for testability.
 */
export function filterPriceChartingByRelevance(items, query) {
  const list = Array.isArray(items) ? items : [];
  const qToks = [...new Set(pcTokens(query))];
  if (qToks.length === 0) return list;                 // nothing to match on → don't over-filter
  const need = qToks.length <= 2 ? qToks.length : 2;
  return list.filter(it => {
    const tToks = new Set(pcTokens(it?.title));
    let hits = 0;
    for (const t of qToks) if (tToks.has(t)) hits++;
    return hits >= need && hits / qToks.length >= 0.4;
  });
}

export async function fetchPriceChartingComps(query, signal = null, { category } = {}) {
  const q = String(query || '').trim();
  if (!q) return { items: [], warning: null };
  // Skip the request entirely for a clearly-non-collectible category — saves a
  // wasted round-trip and stops a game-price site from appearing as a source for
  // a vacuum/appliance/etc. Unknown/blank category falls through (still fetched,
  // then relevance-filtered). `skipped` lets the caller distinguish "n/a here"
  // from a genuine empty result.
  if (category !== undefined && !isPriceChartingApplicable(category)) {
    return { items: [], url: null, warning: null, skipped: true };
  }
  const url = `https://www.pricecharting.com/search-products?q=${encodeURIComponent(q)}&type=prices`;
  let res;
  try {
    res = await fetch(url, { headers: PRICECHARTING_HEADERS, signal: createTimeoutSignal(signal, apiTimeout('pricecharting-api')) });
  } catch (e) {
    rethrowIfCallerCancelled(signal, e);
    logger.warn(`[PriceCharting] fetch failed: ${String(e?.message || e).slice(0, 160)}`);
    return { items: [], url, warning: { code: 'task-failed', severity: 'block', evidence: `fetch failed: ${String(e?.message || e).slice(0, 200)}` } };
  }
  if (!res.ok) {
    logger.warn(`[PriceCharting] HTTP ${res.status}`);
    return { items: [], url, warning: { code: 'task-failed', severity: 'block', evidence: `HTTP ${res.status} (server bot-gate or rate-limit)` } };
  }
  let html;
  try {
    html = await res.text();
  } catch (e) {
    rethrowIfCallerCancelled(signal, e);
    logger.warn(`[PriceCharting] body read failed: ${String(e?.message || e).slice(0, 160)}`);
    return { items: [], url, warning: { code: 'task-failed', severity: 'block', evidence: `fetch failed: ${String(e?.message || e).slice(0, 200)}` } };
  }
  const parsed = parsePriceChartingHtml(html);
  const shapeMissing = priceChartingShapeMissing({ html, finalUrl: res.url, parsedCount: parsed.length });
  const items = filterPriceChartingByRelevance(parsed, q);
  if (parsed.length > 0 && items.length < parsed.length) {
    logger.info(`[PriceCharting] relevance filter kept ${items.length}/${parsed.length} row(s) for "${q.slice(0, 80)}"`);
  }
  return { items, url, warning: null, shapeMissing };
}

// ── AptDeco (direct HTTP, NOT the stealth browser) ──────────────────────────
// AptDeco is a secondhand FURNITURE / home-furnishings marketplace. Its
// /catalog?q= page is a Next.js App-Router route whose server-rendered HTML
// EMBEDS the full first page of Algolia search results as literal JSON (a
// `"hits":[ ... ]` array of ~57 records, relevance-ranked). A plain HTTP GET with
// a browser UA gets them — no browser/JS needed. These are ACTIVE asking prices
// (each record's `price` is the current ask; `original_price` is retail context),
// so the source is classified category:'active' (like swappa/ebay-active), NOT
// sold. Same direct-HTTP pattern as Reverb/PriceCharting; the caller SKIPS the
// request for a non-furniture category (isAptDecoApplicable) since AptDeco's
// fuzzy Algolia returns loose matches even for off-category queries.
export const APTDECO_HEADERS = {
  'User-Agent': DESKTOP_CHROME_UA,
  'Accept': 'text/html,application/xhtml+xml',
};

// Extract the first `"hits":[ … ]` JSON array from a blob of HTML and parse it.
// String-aware: tracks quote/escape state so a `[` or `]` INSIDE a record's string
// value (e.g. a title "Sofa [Floor Model]") can't unbalance the bracket counter.
// Returns [] on any miss/parse failure — a malformed or restructured page yields
// no comps rather than throwing. PURE (no I/O) for testability.
export function extractAlgoliaHits(html) {
  const s = String(html || '');
  const marker = '"hits":[';
  const at = s.indexOf(marker);
  if (at < 0) return [];
  const open = at + marker.length - 1;   // index of the '['
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let k = open; k < s.length; k++) {
    const c = s[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = k + 1; break; } }
  }
  if (end < 0) return [];
  try {
    const arr = JSON.parse(s.slice(open, end));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function compsFromAlgoliaHits(hits) {
  const items = [];
  const seen = new Set();
  for (const rec of hits) {
    if (!rec || typeof rec !== 'object') continue;
    // Skip sold/unavailable inventory — these are ACTIVE asking-price comps.
    if (rec.is_available === false || rec.is_saleable === false) continue;
    const title = String(rec.title || '').trim();
    const price = Number(rec.price);
    const slug = String(rec.page_url || '').trim();
    if (!title || !slug || !(price > 0)) continue;
    const url = `https://www.aptdeco.com/product/${slug}`;
    if (seen.has(url)) continue;
    seen.add(url);
    const condition = String(rec.condition_title || '').trim();
    items.push({
      title,
      price,
      priceText: '$' + price.toFixed(2),
      url,
      source: 'aptdeco-active',
      ...(condition ? { condition } : {}),
    });
  }
  return items;
}

export async function fetchAptDecoComps(query, signal = null, { category } = {}) {
  const q = String(query || '').trim();
  if (!q) return { items: [], url: null, warning: null };
  // Skip the request for a clearly non-furniture category — AptDeco's fuzzy
  // Algolia returns loose matches that would pollute an electronics/fashion item.
  // `skipped` lets the caller tell "n/a here" apart from a genuine empty result.
  if (category !== undefined && !isAptDecoApplicable(category)) {
    return { items: [], url: null, warning: null, skipped: true };
  }
  const url = `https://www.aptdeco.com/catalog?q=${encodeURIComponent(q)}`;
  let res;
  try {
    res = await fetch(url, { headers: APTDECO_HEADERS, signal: createTimeoutSignal(signal, apiTimeout('aptdeco-api')) });
  } catch (e) {
    rethrowIfCallerCancelled(signal, e);
    logger.warn(`[AptDeco] fetch failed: ${String(e?.message || e).slice(0, 160)}`);
    return { items: [], url, warning: { code: 'task-failed', severity: 'block', evidence: `fetch failed: ${String(e?.message || e).slice(0, 200)}` } };
  }
  // 202 with a 2KB body is what AptDeco's firewall answered live on 2026-11-05: a challenge, not a page.
  if (!res.ok || res.status === 202) {
    logger.warn(`[AptDeco] HTTP ${res.status}`);
    return { items: [], url, warning: { code: 'task-failed', severity: 'block', evidence: `HTTP ${res.status} (server bot-gate or rate-limit)` } };
  }
  let html;
  try {
    html = await res.text();
  } catch (e) {
    rethrowIfCallerCancelled(signal, e);
    logger.warn(`[AptDeco] body read failed: ${String(e?.message || e).slice(0, 160)}`);
    return { items: [], url, warning: { code: 'task-failed', severity: 'block', evidence: `fetch failed: ${String(e?.message || e).slice(0, 200)}` } };
  }
  const hits = extractAlgoliaHits(html);
  return { items: compsFromAlgoliaHits(hits), url, warning: null, shapeMissing: aptDecoShapeMissing(html, hits.length) };
}
