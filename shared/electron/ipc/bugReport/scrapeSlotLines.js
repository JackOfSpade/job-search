// Bug-report lines for the one-scrape-per-site rule (scrapeSlots.js) and the
// browser folder per site (platformProfiles.js). With several Job Search
// Coordinators running at once, "why is this Coordinator not scraping?" is
// answered here: which site slot it waits on, who holds that slot and for how
// long, and which browser folder lock or reservation is in the way.
//
// Pure: the callers pass the snapshots in, so tests drive these functions
// with fixtures. Ids are printed only as one-way digests (reportCorrelationDigest,
// the same "#0123456789" labels the rest of the report uses), never raw.
import { clipReportText, digestReportOpaqueIds, reportCorrelationDigest } from './helpers.js';

export const SCRAPE_SLOTS_HEADING = '## Scrape Slots and Browser Folders (SCRAPESLOTS)';

// The owner kinds scrapeSlots.js callers record. Anything else is "owner".
const OWNER_KINDS = Object.freeze({ coordinator: 'Coordinator', search: 'Job Search' });
// A slot key is '<source>@<host>' (or '<source>@*'); anything else is withheld.
const SLOT_KEY_RE = /^[a-z][a-z0-9-]{0,39}@(?:\*|[a-z0-9.-]{1,253})$/u;
const PROFILE_ID_RE = /^[a-z][a-z0-9-]{0,39}(?:@[a-z0-9.-]{1,253})?$/u;
const LOGIN_REASON_RE = /^[a-z][a-z0-9-]{0,59}$/u;

/** "3m 12s" / "45s" / "1h 02m": a duration a person can read at a glance. */
export function slotDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'unknown time';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/**
 * Lock labels are app-authored, but many name the node they run for
 * ("job Indeed scrape on www.indeed.com (<nodeId>)"). Replace every id the
 * report knows of with its digest, then any UUID-shaped id, then clip.
 */
export function redactSlotLabel(label, knownIds = []) {
  if (typeof label !== 'string' || !label.trim()) return null;
  let text = label;
  const ids = [...new Set((knownIds || []).filter(id => typeof id === 'string' && id.length >= 4))]
    .sort((a, b) => b.length - a.length);
  for (const id of ids) text = text.split(id).join(reportCorrelationDigest(id));
  text = digestReportOpaqueIds(text).replace(/`/g, "'").replace(/\s+/g, ' ').trim();
  return clipReportText(text, 120);
}

function ownerText(owner) {
  if (!owner || typeof owner !== 'object') return 'owner not recorded';
  const kind = OWNER_KINDS[owner.kind] || 'owner';
  const bits = [
    owner.nodeId ? `${kind} ${reportCorrelationDigest(String(owner.nodeId))}` : `${kind} (node not recorded)`,
    owner.runId ? `run ${reportCorrelationDigest(String(owner.runId))}` : null,
  ].filter(Boolean);
  return bits.join(', ');
}

/** Every id a slot snapshot names: for label redaction elsewhere in the section. */
export function idsNamedBySlots(slots) {
  const ids = [];
  for (const slot of Array.isArray(slots) ? slots : []) {
    const owners = [slot?.holder?.owner, ...(Array.isArray(slot?.waiters) ? slot.waiters.map(w => w?.owner) : [])];
    for (const owner of owners) {
      if (owner?.nodeId) ids.push(String(owner.nodeId));
      if (owner?.runId) ids.push(String(owner.runId));
    }
  }
  return ids;
}

/** "Coordinator #a, Job Search #b (1m 05s)": each queued caller by digest, oldest first. */
function waitersText(waiters) {
  const list = (Array.isArray(waiters) ? waiters : []).filter(w => w && typeof w === 'object');
  if (list.length === 0) return '';
  const shown = list.slice(0, 5).map(w => {
    const owner = w.owner && typeof w.owner === 'object' ? w.owner : null;
    const who = owner?.nodeId
      ? `${OWNER_KINDS[owner.kind] || 'owner'} ${reportCorrelationDigest(String(owner.nodeId))}`
      : 'owner not recorded';
    return Number.isFinite(w.waitingMs) ? `${who} (${slotDuration(w.waitingMs)})` : who;
  });
  const more = list.length > shown.length ? `, +${list.length - shown.length} more` : '';
  return ` (${shown.join(', ')}${more})`;
}

/**
 * Every node that is queued for a site slot (getScrapeSlotSnapshot's
 * `waiters`), keyed by its raw node id for lookup only: Map nodeId ->
 * { key, waitingMs, holderOwner, holdsSlot }. A node waiting on several slots
 * keeps its longest wait. `holdsSlot` is true when the same node also holds a
 * site slot (another of its branches is scraping): that branch must keep
 * beating, so the wait does NOT excuse the node's silence. Never print the
 * map's keys; slotWaitActivityText prints digests.
 */
export function slotWaitsByNode(slots) {
  const out = new Map();
  const holderNodes = new Set();
  for (const slot of Array.isArray(slots) ? slots : []) {
    if (slot?.holder?.owner?.nodeId) holderNodes.add(String(slot.holder.owner.nodeId));
  }
  for (const slot of Array.isArray(slots) ? slots : []) {
    if (!slot || typeof slot !== 'object') continue;
    const key = SLOT_KEY_RE.test(String(slot.key || '')) ? slot.key : '(withheld key)';
    for (const waiter of Array.isArray(slot.waiters) ? slot.waiters : []) {
      const nodeId = waiter?.owner?.nodeId;
      if (!nodeId) continue;
      const waitingMs = Number.isFinite(waiter.waitingMs) ? waiter.waitingMs : null;
      const prior = out.get(String(nodeId));
      if (prior && (prior.waitingMs ?? -1) >= (waitingMs ?? -1)) continue;
      out.set(String(nodeId), { key, waitingMs, holderOwner: slot.holder?.owner || null, holdsSlot: holderNodes.has(String(nodeId)) });
    }
  }
  return out;
}

/**
 * The Active IPC Tasks note for a node queued behind a site slot, e.g.
 * "⏳ waiting for site slot `indeed@*` (held by Coordinator #0123456789, waiting 4m 10s)".
 * A queued node is silent by design, so this replaces the hung flag.
 */
export function slotWaitActivityText(wait) {
  if (!wait || typeof wait !== 'object') return '';
  const owner = wait.holderOwner && typeof wait.holderOwner === 'object' ? wait.holderOwner : null;
  const holder = owner?.nodeId
    ? `held by ${OWNER_KINDS[owner.kind] || 'owner'} ${reportCorrelationDigest(String(owner.nodeId))}`
    : 'holder not recorded';
  const age = Number.isFinite(wait.waitingMs) ? `, waiting ${slotDuration(wait.waitingMs)}` : '';
  return `⏳ waiting for site slot \`${wait.key || '(withheld key)'}\` (${holder}${age})`;
}

/**
 * One line per busy site slot (getScrapeSlotSnapshot): the key, who holds it
 * (label, Coordinator and run digests), how long it has been held and how long
 * the holder waited for it, and how many callers wait behind it.
 */
export function scrapeSlotLines(slots, { knownIds = [] } = {}) {
  const list = (Array.isArray(slots) ? slots : []).filter(slot => slot && typeof slot === 'object');
  if (list.length === 0) return ['- Site slots: none busy (no site is being scraped or waited for).'];
  const ids = [...knownIds, ...idsNamedBySlots(list)];
  const lines = [`- Site slots busy: ${list.length}`];
  for (const slot of list) {
    const key = SLOT_KEY_RE.test(String(slot.key || '')) ? slot.key : '(withheld key)';
    const waiting = Number.isSafeInteger(slot.waiting) && slot.waiting > 0 ? slot.waiting : 0;
    const waitingText = `${waiting} waiting${waiting > 0 ? waitersText(slot.waiters) : ''}`;
    const holder = slot.holder;
    if (!holder) {
      // The lock has callers but the holder record is not there yet (it is
      // being granted) or was already removed (it is being released).
      lines.push(`  - \`${key}\`: holder not recorded (being granted or released) · ${waitingText}`);
      continue;
    }
    const label = redactSlotLabel(holder.label, ids);
    const held = Number.isFinite(holder.heldMs) ? `held ${slotDuration(holder.heldMs)}` : 'held for an unknown time';
    const waited = Number.isFinite(holder.waitedMs) ? `waited ${slotDuration(holder.waitedMs)} for it` : 'wait not recorded';
    lines.push(`  - \`${key}\`: ${label ? `\`${label}\`` : '(no label)'} · ${ownerText(holder.owner)} · ${held} · ${waited} · ${waitingText}`);
  }
  return lines;
}

function yesNo(value) {
  return value === true ? 'yes' : value === false ? 'no' : 'n/a';
}

/**
 * One line per browser folder (getPlatformProfileDiagnostics): id, whether it is
 * on disk and seeded, its reservation, and its lock holder and queue. Folder
 * paths are never printed.
 */
export function browserFolderLines(diagnostics, { knownIds = [], now = Date.now() } = {}) {
  const entries = diagnostics && typeof diagnostics === 'object' && !Array.isArray(diagnostics)
    ? Object.entries(diagnostics)
    : [];
  if (entries.length === 0) return ['- Browser folders: not readable in this process.'];
  const lines = ['- Browser folders (lock order):'];
  for (const [rawId, folder] of entries) {
    const id = PROFILE_ID_RE.test(rawId) ? rawId : '(withheld id)';
    const bits = [];
    bits.push(id === 'shared' ? 'shared folder' : `on disk ${yesNo(folder?.exists)}`);
    if (id !== 'shared') bits.push(`seeded ${yesNo(folder?.seeded)}`);
    const reservation = folder?.reservation;
    if (reservation) {
      const reason = redactSlotLabel(String(reservation.reason || ''), knownIds) || 'no reason recorded';
      const since = Number.isFinite(reservation.since) ? `${slotDuration(Math.max(0, now - reservation.since))} ago` : 'at an unknown time';
      bits.push(`reserved \`${reason}\` (${since})`);
    } else {
      bits.push('not reserved');
    }
    const lock = folder?.lock;
    const depth = Number.isSafeInteger(lock?.queueDepth) && lock.queueDepth > 0 ? lock.queueDepth : 0;
    if (lock?.active) {
      const label = redactSlotLabel(lock.active.label, knownIds);
      const since = Number.isFinite(lock.active.since) ? ` for ${slotDuration(Math.max(0, now - lock.active.since))}` : '';
      bits.push(`lock held by ${label ? `\`${label}\`` : '(no label)'}${since} · ${Math.max(0, depth - 1)} waiting`);
    } else if (depth > 0) {
      bits.push(`lock: ${depth} queued, holder not recorded`);
    } else {
      bits.push('lock free');
    }
    const login = folder?.loginStatus;
    if (login) {
      const state = login.connected === true ? 'signed in' : login.connected === false ? 'needs login' : 'unknown';
      const reason = LOGIN_REASON_RE.test(String(login.reason || '')) ? ` (${login.reason})` : '';
      bits.push(`own login: ${state}${reason}`);
    }
    lines.push(`  - \`${id}\`: ${bits.join(' · ')}`);
  }
  return lines;
}

/**
 * The whole section. `slots` is getScrapeSlotSnapshot(), `folders` is
 * getPlatformProfileDiagnostics(), `indeedHostsShareSlot` whether
 * INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1 is NOT set, `glassdoorHostsShareSlot`
 * the same for INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS, `knownIds` node/run ids
 * the report knows of (only ever printed as digests).
 */
export function scrapeSlotsMarkdown({ slots = [], folders = null, indeedHostsShareSlot = false, glassdoorHostsShareSlot = false, sequentialSources = false, knownIds = [], now = Date.now() } = {}) {
  const ids = [...knownIds, ...idsNamedBySlots(slots)];
  const settings = [
    `Indeed hosts ${indeedHostsShareSlot ? 'share one slot and folder (`indeed@*`, the default)' : 'each have their own slot and folder (INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1)'}`,
    `Glassdoor hosts ${glassdoorHostsShareSlot ? 'share one slot and folder (`glassdoor@*`, the default)' : 'each have their own slot and folder (INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1)'}`,
    `browser sources ${sequentialSources ? 'run one after another (INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES=1)' : 'run at the same time'}`,
  ];
  return [
    '',
    SCRAPE_SLOTS_HEADING,
    '> At most one scrape per job-platform site runs at a time across the whole app; a site is the host the scrape opens (`<source>@<host>`), except that the country sites of Indeed, and of Glassdoor, each share one slot (`<source>@*`) by default. A Coordinator whose source shows "Waiting for <site>" is behind the holder named here. Lock order: site slot, then the shared folder, then platform folders, then regional folders. Module and run ids are one-way digests; folder paths are not printed.',
    `- Settings: ${settings.join(' · ')}`,
    ...scrapeSlotLines(slots, { knownIds: ids }),
    ...browserFolderLines(folders, { knownIds: ids, now }),
    '',
  ].join('\n');
}

/**
 * The browser-scrape liveness of ONE node, for the Active IPC Tasks hang check.
 * `scrape` is getManualScraperTelemetry(). With several Coordinators scraping
 * at once, the flat beat and pause flag belong to whichever run wrote last, so
 * they are read per node: a slot, or the flat beat, stamped with this nodeId.
 * Rows a scrape wrote outside any job run carry no nodeId; they keep the old
 * rule and count only for the node the window's latest telemetry names
 * (`latestNodeId`). Returns `{ beatTs, paused }` (beatTs null when none).
 */
export function scrapeLivenessForNode(scrape, nodeId, latestNodeId = null) {
  const out = { beatTs: null, paused: false };
  if (!scrape || typeof scrape !== 'object' || !nodeId) return out;
  const legacyOwner = latestNodeId === nodeId;
  const takeBeat = (beat) => {
    const ts = Number(beat?.ts);
    if (Number.isFinite(ts) && (out.beatTs === null || ts > out.beatTs)) out.beatTs = ts;
  };
  const slots = scrape.bySource && typeof scrape.bySource === 'object' ? Object.values(scrape.bySource) : [];
  for (const slot of slots) {
    if (!slot || typeof slot !== 'object') continue;
    const mine = slot.nodeId ? slot.nodeId === nodeId : legacyOwner;
    if (!mine) continue;
    takeBeat(slot.beat);
    if (slot.paused === true) out.paused = true;
  }
  const flat = scrape.beat;
  if (flat && (flat.nodeId ? flat.nodeId === nodeId : legacyOwner)) takeBeat(flat);
  // A process with no per-source slots at all (an older build, or a scrape
  // outside any slot) has only the flat flag; it keeps its old meaning.
  if (slots.length === 0 && legacyOwner && scrape.paused === true) out.paused = true;
  return out;
}

const sameMarker = (a, b) => !!a && !!b && a.since === b.since && a.label === b.label && (a.sourceId || null) === (b.sourceId || null);
const sameBrowser = (a, b) => !!a && !!b && a.pid === b.pid && a.launchedAt === b.launchedAt;
const stamp = record => Number(record?.ts) || Number(record?.since) || Number(record?.launchedAt) || 0;

/**
 * Narrow the browser-scrape telemetry (getManualScraperTelemetry) to the hubs
 * a report is about. Every row a job run wrote carries its runId and nodeId;
 * a row of a module that is not the reported hub (`hubNodeId`), or, when no
 * single hub is reported, not one of the report's hubs (`reportNodeIds`), is
 * left out, so one Coordinator's report never shows another's walk, pause,
 * console or network rows. Rows written outside any job run carry no nodeId
 * and are kept, as before.
 *
 * The flat fields (current phase, beat, pause, in-flight step, Chrome) name
 * whichever run wrote last; when that run is left out they are taken from the
 * newest kept slot instead. `omittedRuns` counts the runs left out. When
 * nothing is left out the snapshot is returned unchanged.
 */
export function scopeBrowserScrapeToReport(scrape, { hubNodeId = null, reportNodeIds = [] } = {}) {
  if (!scrape || typeof scrape !== 'object') return scrape;
  const allowed = new Set(hubNodeId ? [hubNodeId] : [...(reportNodeIds || [])]);
  const belongs = record => !record?.nodeId || allowed.has(record.nodeId);
  const omitted = new Set();
  const note = record => { omitted.add(record?.runId || record?.nodeId); return false; };
  const keepRows = list => (Array.isArray(list) ? list.filter(row => belongs(row) || note(row)) : list);
  const keepMap = map => (map && typeof map === 'object' && !Array.isArray(map)
    ? Object.fromEntries(Object.entries(map).filter(([, record]) => belongs(record) || note(record)))
    : map);
  const scoped = {
    ...scrape,
    events: keepRows(scrape.events),
    origins: keepRows(scrape.origins),
    fieldAnomalies: keepRows(scrape.fieldAnomalies),
    consoleLogs: keepRows(scrape.consoleLogs),
    networkErrors: keepRows(scrape.networkErrors),
    bySource: keepMap(scrape.bySource),
    pace: keepMap(scrape.pace),
    liveRuns: keepRows(scrape.liveRuns),
  };
  if (omitted.size === 0) return scrape;
  const allSlots = Object.values(scrape.bySource || {}).filter(Boolean);
  const keptSlots = Object.values(scoped.bySource || {}).filter(Boolean);
  const foreignSlots = allSlots.filter(slot => !keptSlots.includes(slot));
  const newestOf = pick => keptSlots.map(pick).filter(Boolean).sort((a, b) => stamp(b) - stamp(a))[0] || null;
  if (scrape.active && !belongs(scrape.active)) scoped.active = newestOf(slot => slot.active);
  if (scrape.beat && !belongs(scrape.beat)) scoped.beat = newestOf(slot => slot.beat);
  if (scrape.inFlight && foreignSlots.some(slot => sameMarker(slot.inFlight, scrape.inFlight))) {
    scoped.inFlight = newestOf(slot => slot.inFlight);
  }
  if (scrape.browser && foreignSlots.some(slot => sameBrowser(slot.browser, scrape.browser))) {
    scoped.browser = newestOf(slot => (slot.browser?.running ? slot.browser : null)) || newestOf(slot => slot.browser);
  }
  if (allSlots.length > 0) scoped.paused = keptSlots.some(slot => slot.paused === true);
  scoped.omittedRuns = omitted.size;
  return scoped;
}
