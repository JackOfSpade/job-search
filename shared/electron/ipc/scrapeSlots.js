// One scrape slot per job-platform site, shared by every Job Search Coordinator.
//
// Owner rule (2026-12-10): Coordinators run at the same time, but at most ONE
// scrape of a given site runs at a time across the whole app. A site is the
// host the scrape opens (www.glassdoor.com and www.glassdoor.ca are separate
// sites). Indeed is the exception: its country sites share one Cloudflare zone,
// so they share one slot unless INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1.
// See docs/coordinator-parallel-scrape-design.md.
//
// A slot is a FIFO lock that runs `fn` inline in the caller's async chain, so
// the per-request telemetry context (AsyncLocalStorage) the caller set up is
// kept. A central dispatcher would lose it.
//
// Lock order: a site slot is always taken BEFORE any browser-folder lock
// (platformProfiles.js), never inside one. Two slots are never nested by one
// caller; a branch that covers several sites takes them in sorted order through
// withScrapeSlots.
//
// Kept dependency-free apart from asyncMutex so it runs in the plain-node tests.
import { createFifoLock } from './asyncMutex.js';
import { platformSitesShared } from './platformProfileIds.js';

const slots = new Map();

// Every Indeed country site shares one slot by default: they are one Cloudflare
// zone (docs/indeed-regional-rate-limit-test.md). The setting
// INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1 splits them per host.
export function indeedHostsShareSlot() {
  return platformSitesShared('indeed');
}

// Glassdoor .com and .ca share one slot by default too: a Canadian connection
// is redirected from .com to .ca. INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1
// splits them per host.
export function glassdoorHostsShareSlot() {
  return platformSitesShared('glassdoor');
}

/** Normalized host of a URL or bare host: lower case, no port. Null when there is none. */
export function siteHostOf(urlOrHost) {
  const raw = String(urlOrHost || '').trim();
  if (!raw) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * The slot key for one source on one host: `<sourceId>@<host>`. The host is
 * NOT folded into a registrable domain (ca.indeed.com stays its own site).
 */
export function scrapeSlotKey(sourceId, urlOrHost) {
  const source = String(sourceId || '').trim().toLowerCase();
  if (!source) throw new Error('scrapeSlotKey needs a source id');
  if (platformSitesShared(source)) return `${source}@*`;
  const host = siteHostOf(urlOrHost);
  return `${source}@${host || '*'}`;
}

// The one host each HTTP source talks to. Dice is keyed by its search API host
// for both its API search and its www.dice.com detail reads: they share one key
// and one request-rate window, so they are one site for this rule.
export const HTTP_SOURCE_SITE_HOSTS = Object.freeze({
  linkedin: 'www.linkedin.com',
  dice: 'job-search-api.svc.dhigroupinc.com',
  usajobs: 'data.usajobs.gov',
  remoteok: 'remoteok.com',
  weworkremotely: 'weworkremotely.com',
});

/** The slot key of an HTTP source ('linkedin@www.linkedin.com'), or null for any other source. */
export function httpSourceSlotKey(sourceId) {
  const host = HTTP_SOURCE_SITE_HOSTS[String(sourceId || '').toLowerCase()];
  return host ? scrapeSlotKey(sourceId, host) : null;
}

/**
 * The card text for a source waiting on its site, e.g. "Waiting for
 * www.indeed.com — in use by another Coordinator". Says only what the holder's
 * owner record shows: its kind ('coordinator' | 'search') and node. A holder
 * with no owner record is "another run".
 */
export function siteWaitDetail(host, { holderOwner = null, nodeId = null } = {}) {
  const site = String(host || '').trim() || 'its site';
  let who = 'another run';
  if (holderOwner?.nodeId && nodeId && holderOwner.nodeId === nodeId) who = 'another site of this run';
  else if (holderOwner?.kind === 'coordinator') who = 'another Coordinator';
  else if (holderOwner?.kind === 'search') who = 'another Job Search';
  return `Waiting for ${site} — in use by ${who}`;
}

/**
 * The progress beat for a source waiting on its site (the renderer contract in
 * docs/coordinator-parallel-scrape-design.md): status 'queued', the detail
 * above, and `siteWait: { site }`. The next beat without siteWait ends the wait.
 */
export function siteWaitProgress({ nodeId = null, sourceId, host, holderOwner = null, url = null } = {}) {
  return {
    nodeId,
    sourceId,
    status: 'queued',
    detail: siteWaitDetail(host, { holderOwner, nodeId }),
    siteWait: { site: String(host || '').trim() || null },
    ...(url ? { url } : {}),
  };
}

function slotFor(key) {
  let slot = slots.get(key);
  if (!slot) {
    slot = { lock: createFifoLock({ name: `scrape slot ${key}`, supportsAbort: true }), holders: [], waiters: [] };
    slots.set(key, slot);
  }
  return slot;
}

/**
 * Run `fn` holding the slot for `key`. While another holder has it,
 * `onWait({ key, holder })` is called once (holder = that holder's label, or null)
 * so the caller can show "Waiting for <site>"; it also gets `holderOwner`, the
 * holder's owner record. `owner` (e.g. { nodeId, runId, kind }) is kept for the
 * bug report and the wait text; it must carry ids only, never user text.
 */
export async function withScrapeSlot(key, fn, { signal = null, label = null, owner = null, onWait = null } = {}) {
  if (typeof key !== 'string' || !key.includes('@')) throw new Error(`withScrapeSlot needs a slot key, got ${key}`);
  const slot = slotFor(key);
  const busy = slot.lock.getQueueDepth() > 0;
  if (busy && typeof onWait === 'function') {
    const active = slot.lock.getSnapshot().active;
    const holderOwner = slot.holders[0]?.owner ? { ...slot.holders[0].owner } : null;
    try { onWait({ key, holder: active?.label || null, holderOwner }); } catch { /* diagnostics only */ }
  }
  const waitingSince = Date.now();
  const cleanLabel = label ? String(label).slice(0, 120) : null;
  // Every queued caller is recorded until it is granted or gives up (abort,
  // failure), so the bug report can tell a Coordinator queued behind a site
  // from a hung one: a waiter is silent by design until its turn.
  const waiter = { label: cleanLabel, owner: owner ? { ...owner } : null, since: waitingSince };
  slot.waiters.push(waiter);
  const dropWaiter = () => {
    const index = slot.waiters.indexOf(waiter);
    if (index >= 0) slot.waiters.splice(index, 1);
  };
  try {
    return await slot.lock.withLock(async () => {
      dropWaiter();
      const entry = { label: cleanLabel, owner: owner ? { ...owner } : null, since: Date.now(), waitedMs: Date.now() - waitingSince };
      slot.holders.push(entry);
      try {
        return await fn({ waitedMs: entry.waitedMs });
      } finally {
        slot.holders.splice(slot.holders.indexOf(entry), 1);
      }
    }, signal, { label });
  } finally {
    dropWaiter();
  }
}

/** Hold several slots at once, always in sorted key order (no deadlock between two callers). */
export async function withScrapeSlots(keys, fn, options = {}) {
  const ordered = [...new Set((keys || []).filter(Boolean))].sort();
  const take = (index) => (index >= ordered.length
    ? fn()
    : withScrapeSlot(ordered[index], () => take(index + 1), options));
  return take(0);
}

/**
 * Bug-report view: every slot with a holder or a queue. Ids and labels only.
 * `waiters` lists each queued caller ({ label, owner, waitingMs }), oldest first.
 */
export function getScrapeSlotSnapshot() {
  const out = [];
  for (const [key, slot] of slots) {
    const depth = slot.lock.getQueueDepth();
    if (depth === 0) continue;
    const holder = slot.holders[0] || null;
    out.push({
      key,
      holder: holder ? { label: holder.label, owner: holder.owner, heldMs: Date.now() - holder.since, waitedMs: holder.waitedMs } : null,
      waiting: Math.max(0, depth - (holder ? 1 : 0)),
      // Who waits, oldest first: owner ids and label only, like the holder.
      waiters: slot.waiters.map(w => ({ label: w.label, owner: w.owner ? { ...w.owner } : null, waitingMs: Date.now() - w.since })),
    });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export function __resetScrapeSlotsForTests() {
  slots.clear();
}
