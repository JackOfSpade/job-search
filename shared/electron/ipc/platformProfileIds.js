// Browser-folder ids, folder names and the canonical lock order.
//
// One Chrome folder per job-platform SITE (docs/coordinator-parallel-scrape-design.md):
// - 'shared'  -> browser-data. Everything that is not a platform scrape:
//   LinkedIn enrichment, official-posting render, liveness probes, marketplace,
//   the Dice key harvest and fetchHtmlClean.
// - a platform id ('indeed', 'ziprecruiter', 'google', 'glassdoor') -> the
//   platform's DEFAULT host, folder browser-data-<id>.
// - '<platform>@<host>' for any other host of that platform, e.g.
//   'indeed@ca.indeed.com' -> browser-data-indeed-ca.indeed.com.
// A '<platform>@<default host>' id is the same folder as the plain id and is
// normalized to it, so it never gets a second lock or reservation.
//
// Dependency-free so stealthBrowser.js, platformProfiles.js, the bug report and
// the plain-node tests can all use it.

// The order platform folders are locked in. Matches BROWSER_SCRAPE_ORDER in
// jobs/sourceRules.js (a test checks they agree); kept here so this module does
// not pull in sourceRules.
export const PLATFORM_FOLDER_ORDER = Object.freeze(['indeed', 'ziprecruiter', 'google', 'glassdoor']);

// Every fixed profile id, in lock order: shared first, then the platforms.
export const PLATFORM_PROFILE_IDS = Object.freeze(['shared', ...PLATFORM_FOLDER_ORDER]);

// The host each platform scrapes when nothing picks a regional site. Its folder
// is the plain-id folder.
export const PLATFORM_DEFAULT_HOSTS = Object.freeze({
  indeed: 'www.indeed.com',
  ziprecruiter: 'www.ziprecruiter.com',
  google: 'www.google.com',
  glassdoor: 'www.glassdoor.com',
});

const PLATFORM_LABELS = Object.freeze({
  shared: 'Shared',
  indeed: 'Indeed',
  ziprecruiter: 'ZipRecruiter',
  google: 'Google',
  glassdoor: 'Glassdoor',
});

const SHARED_FOLDER_NAME = 'browser-data';
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

// Indeed's country sites (www.indeed.com, ca.indeed.com, ...) are one Cloudflare
// zone: they share cf_clearance, __cf_bm and _cfuvid on .indeed.com, so a burst
// on one counts against the others (docs/indeed-regional-rate-limit-test.md).
// By default every Indeed site therefore uses the one 'indeed' folder and the
// one 'indeed@*' scrape slot. INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1
// gives each Indeed country site its own folder and slot.
export function indeedSitesSeparate() {
  return process.env.INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS === '1';
}

// Glassdoor's country sites (www.glassdoor.com, www.glassdoor.ca) are separate
// domains, but from a Canadian connection a www.glassdoor.com search is
// redirected to www.glassdoor.ca (manualScraper.js records it), so a .com and a
// .ca walk would be two scrapes of one site at once, from one IP. By default
// they therefore share the one 'glassdoor' folder and the one 'glassdoor@*'
// slot (owner decision 2026-12-10). INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1
// gives each Glassdoor country site its own folder and slot.
export function glassdoorSitesSeparate() {
  return process.env.INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS === '1';
}

/**
 * True when every country site of the platform shares one scrape slot and one
 * browser folder: Indeed and Glassdoor by default, each unless its own split
 * setting is on. Other platforms scrape one host for every country.
 */
export function platformSitesShared(platformId) {
  const id = String(platformId || '').trim().toLowerCase();
  if (id === 'indeed') return !indeedSitesSeparate();
  if (id === 'glassdoor') return !glassdoorSitesSeparate();
  return false;
}

function isPlatformFolderId(value) {
  return PLATFORM_FOLDER_ORDER.includes(value);
}

/**
 * Lower-cased host with no port, from a URL or a bare host. Null when it is not
 * a plain dotted host name (so it can never smuggle a path into a folder name).
 */
export function normalizeProfileHost(urlOrHost) {
  const raw = String(urlOrHost || '').trim().toLowerCase();
  if (!raw) return null;
  let host = raw;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return null;
  }
  host = String(host || '').replace(/\.$/, '');
  return HOST_PATTERN.test(host) ? host : null;
}

// A host belongs to a platform when one of its labels is the platform's name
// (ca.indeed.com, fr.glassdoor.ca, www.google.ca). Anything else is refused so a
// stray host can never name a folder for the wrong site.
function hostBelongsToPlatform(platformId, host) {
  return host.split('.').includes(platformId);
}

// The default host also answers without its "www." (indeed.com is www.indeed.com).
function isDefaultHost(platformId, host) {
  const defaultHost = PLATFORM_DEFAULT_HOSTS[platformId];
  return host === defaultHost || `www.${host}` === defaultHost;
}

/**
 * Parse a profile id into { profileId, platformId, host, regional } or null
 * when it is not valid. `profileId` is the normalized id.
 */
export function parseProfileId(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'shared') return { profileId: 'shared', platformId: null, host: null, regional: false };
  const at = raw.indexOf('@');
  const platformId = at === -1 ? raw : raw.slice(0, at);
  if (!isPlatformFolderId(platformId)) return null;
  if (at === -1) return { profileId: platformId, platformId, host: PLATFORM_DEFAULT_HOSTS[platformId], regional: false };
  const host = normalizeProfileHost(raw.slice(at + 1));
  if (!host || !hostBelongsToPlatform(platformId, host)) return null;
  if (isDefaultHost(platformId, host)) {
    return { profileId: platformId, platformId, host: PLATFORM_DEFAULT_HOSTS[platformId], regional: false };
  }
  return { profileId: `${platformId}@${host}`, platformId, host, regional: true };
}

/** True for 'shared', a platform id, or a valid '<platform>@<host>' id. */
export function isValidProfileId(value) {
  return parseProfileId(value) !== null;
}

/** The normalized id; throws on anything that is not a valid profile id. */
export function normalizeProfileId(value) {
  const parsed = parseProfileId(value);
  if (!parsed) throw new Error(`Unknown browser profile id: ${value}`);
  return parsed.profileId;
}

/**
 * The folder a site's browser scrape uses. A platform without its own folder
 * (LinkedIn, Dice, ...) stays on 'shared'. No host, or the platform's default
 * host, gives the plain platform id; any other host of that platform gives
 * '<platform>@<host>'. A host that does not belong to the platform falls back to
 * the plain platform id rather than inventing a folder.
 */
export function profileIdForSite(sourceId, urlOrHost = null) {
  const platformId = String(sourceId || '').trim().toLowerCase();
  if (!isPlatformFolderId(platformId)) return 'shared';
  if (platformSitesShared(platformId)) return platformId;
  const host = normalizeProfileHost(urlOrHost);
  if (!host) return platformId;
  return parseProfileId(`${platformId}@${host}`)?.profileId || platformId;
}

/** Folder name (not path) under the app's userData folder. */
export function profileFolderName(profileId) {
  const parsed = parseProfileId(profileId);
  if (!parsed) throw new Error(`Unknown browser profile id: ${profileId}`);
  if (parsed.profileId === 'shared') return SHARED_FOLDER_NAME;
  if (!parsed.regional) return `${SHARED_FOLDER_NAME}-${parsed.platformId}`;
  return `${SHARED_FOLDER_NAME}-${parsed.platformId}-${parsed.host}`;
}

/**
 * The profile id a folder name belongs to, or null for anything that is not an
 * app profile folder (seeding temp folders included).
 */
export function profileIdFromFolderName(name) {
  const value = String(name || '');
  if (value === SHARED_FOLDER_NAME) return 'shared';
  const match = /^browser-data-([a-z]+)(?:-(.+))?$/.exec(value);
  if (!match || !isPlatformFolderId(match[1])) return null;
  if (!match[2]) return match[1];
  const parsed = parseProfileId(`${match[1]}@${match[2]}`);
  // Only the exact name this module would give the id counts as owned.
  return parsed?.regional && profileFolderName(parsed.profileId) === value ? parsed.profileId : null;
}

/** True for a seeding temp folder of any platform profile (browser-data-<x>.seeding-<pid>-<ms>). */
export function isProfileSeedingTempFolderName(name) {
  const match = /^(browser-data-.+)\.seeding-\d+-\d+$/.exec(String(name || ''));
  return !!match && profileIdFromFolderName(match[1]) !== null;
}

/**
 * The folder a new profile is copied from: a platform folder from 'shared'; a
 * regional folder from its platform's default folder (the caller falls back to
 * 'shared' when that folder is not seeded yet). 'shared' has no source.
 */
export function preferredSeedSourceProfileId(profileId) {
  const parsed = parseProfileId(profileId);
  if (!parsed || parsed.profileId === 'shared') return null;
  return parsed.regional ? parsed.platformId : 'shared';
}

/** A short human label: 'Shared', 'Indeed', 'Indeed (ca.indeed.com)'. */
export function profileLabel(profileId) {
  const parsed = parseProfileId(profileId);
  if (!parsed) return null;
  if (parsed.profileId === 'shared') return PLATFORM_LABELS.shared;
  const base = PLATFORM_LABELS[parsed.platformId];
  return parsed.regional ? `${base} (${parsed.host})` : base;
}

/**
 * Sort profile ids into the one lock order: 'shared', then platform folders in
 * PLATFORM_FOLDER_ORDER, then regional folders sorted by id. Invalid ids are
 * dropped and duplicates (after normalizing) collapse.
 */
export function sortProfileIdsForLocking(ids) {
  const unique = new Set();
  for (const id of ids || []) {
    const parsed = parseProfileId(id);
    if (parsed) unique.add(parsed.profileId);
  }
  const rank = (id) => {
    if (id === 'shared') return 0;
    const fixed = PLATFORM_FOLDER_ORDER.indexOf(id);
    return fixed === -1 ? 1 + PLATFORM_FOLDER_ORDER.length : 1 + fixed;
  };
  return [...unique].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}
