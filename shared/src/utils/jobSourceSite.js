// Which job-platform SITE a source card's work touches, for the renderer.
//
// Owner rule (2026-12-10, docs/coordinator-parallel-scrape-design.md): every
// Coordinator runs at the same time, and only one scrape per site runs at a
// time. A site is the host the scrape opens, so www.indeed.com and
// ca.indeed.com are different sites. The main process enforces that rule with
// its scrape slots (shared/electron/ipc/scrapeSlots.js). The renderer uses the
// same idea for its own queue lanes, so two Coordinators' Solves of different
// sites no longer wait on each other.
//
// Indeed and Glassdoor are the exceptions: by default main gives every country
// site of each one slot ('indeed@*', 'glassdoor@*') and one browser folder,
// splitting them only under INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1 /
// INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1. The renderer cannot read
// those settings, so its lane key is always the shared '<platform>@*'
// ("Indeed", "Glassdoor"). That mirrors the default exactly; in split mode it
// only makes those Solves take turns in the renderer a little more than
// needed, which is always safe.
//
// Pure and dependency-light so the plain-node tests can load it.
import { JOB_SOURCE_BY_ID } from './constants.js';

// The host a platform's scrape opens when nothing says otherwise. Regional
// hosts (ca.indeed.com, www.glassdoor.ca) come from the card's own URL.
export const JOB_SOURCE_DEFAULT_SITE_HOSTS = Object.freeze({
  indeed: 'www.indeed.com',
  glassdoor: 'www.glassdoor.com',
  google: 'www.google.com',
  ziprecruiter: 'www.ziprecruiter.com',
  linkedin: 'www.linkedin.com',
  dice: 'www.dice.com',
  usajobs: 'www.usajobs.gov',
  remoteok: 'remoteok.com',
  weworkremotely: 'weworkremotely.com',
});

function hostOf(urlOrHost) {
  const raw = String(urlOrHost || '').trim();
  if (!raw) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * The site a source's work runs on: the host of the given URL when that URL is
 * on the platform's own site (any country), otherwise the platform's default
 * host. A URL on another site (a sign-in page, a redirect) never decides it.
 * Returns null only for an unknown source with no usable URL.
 */
export function jobSourceSiteHost(sourceId, ...urlsOrHosts) {
  const source = String(sourceId || '').trim().toLowerCase();
  const fallback = JOB_SOURCE_DEFAULT_SITE_HOSTS[source] || null;
  const domain = JOB_SOURCE_BY_ID[source]?.domain || null;
  // The platform's name label ("indeed" in indeed.com), so ca.indeed.com and
  // www.glassdoor.ca both count as the platform's own site.
  const brand = domain ? domain.split('.')[0] : source;
  for (const candidate of urlsOrHosts) {
    const host = hostOf(candidate);
    if (!host || !brand) continue;
    const labels = host.split('.');
    const at = labels.indexOf(brand);
    // Only the platform's search sites count: the bare domain (indeed.com,
    // glassdoor.ca), its www host, or a two-letter country host
    // (ca.indeed.com). A sign-in or service host of the same platform
    // (secure.indeed.com, accounts.google.com) is not where the scrape runs,
    // so it never decides the site.
    if (at === -1 || at > 1) continue;
    if (at === 1 && labels[0] !== 'www' && !/^[a-z]{2}$/.test(labels[0])) continue;
    // The bare domain is the same site as its www host.
    if (host === domain && fallback === `www.${domain}`) return fallback;
    return host;
  }
  return fallback;
}

/** Every Indeed country site shares one renderer lane key (see the header). */
export const INDEED_SHARED_SITE_KEY = 'indeed@*';
export const INDEED_SHARED_SITE_NAME = 'Indeed';
// Platforms whose country sites share one renderer lane, and the name the
// wait text uses for them.
const SHARED_SITE_NAMES = Object.freeze({ indeed: INDEED_SHARED_SITE_NAME, glassdoor: 'Glassdoor' });

/**
 * '<sourceId>@<host>', the same shape as the main process's scrape slot key.
 * Indeed is always 'indeed@*', matching main's default shared Indeed slot.
 */
export function jobSourceSiteKey(sourceId, ...urlsOrHosts) {
  const source = String(sourceId || '').trim().toLowerCase();
  if (!source) return null;
  if (SHARED_SITE_NAMES[source]) return `${source}@*`;
  return `${source}@${jobSourceSiteHost(source, ...urlsOrHosts) || '*'}`;
}

/**
 * The renderer queue lane a source card's Solve takes.
 *
 * A Coordinator's Solve gets a lane per site ('job-source:<sourceId>@<host>';
 * every Indeed host shares 'job-source:indeed@*', every Glassdoor host
 * 'job-source:glassdoor@*'):
 * its recovered listings go straight to the Job Board, and no AI step runs
 * under the Solve, so it only has to take turns with Solves of the same site.
 *
 * A plain Job Search card's Solve keeps the lanes it always had. Its result can
 * continue straight into that Search's scoring, which may open a manual AI
 * hand-off, and those must stay one at a time behind the shared 'job-search'
 * lane (Indeed kept its own lane, as before).
 */
export function jobSourceSolveLane({ sourceId, hubType = null, urls = [] } = {}) {
  if (hubType === 'jobcoordinator') {
    const source = String(sourceId || '').trim().toLowerCase();
    // Indeed: one lane for every country site, named "Indeed" in the wait text
    // ('Waiting for Indeed — another Solve is using it'), as main shares one
    // Indeed slot and folder by default.
    const site = SHARED_SITE_NAMES[source]
      || jobSourceSiteHost(sourceId, ...(Array.isArray(urls) ? urls : [urls]));
    return { lane: `job-source:${jobSourceSiteKey(sourceId, site)}`, site };
  }
  return { lane: sourceId === 'indeed' ? 'job-search-indeed' : 'job-search', site: null };
}

/**
 * A source that waits because another Coordinator is scraping its site. The
 * main process reports it as a progress beat with status 'queued' (or any
 * status carrying `siteWait`), and the detail text says which site. Returns
 * { site, text } or null. This is a wait, never an error or a stall.
 */
export function jobSourceSiteWait(progress) {
  if (!progress || typeof progress !== 'object') return null;
  // A finished, failed or skipped source is not waiting, even if an earlier
  // beat's siteWait was carried along by a renderer-side spread of the old
  // progress.
  if (['done', 'error', 'skipped'].includes(progress.status)) return null;
  const wait = progress.siteWait && typeof progress.siteWait === 'object' ? progress.siteWait : null;
  if (!wait && progress.status !== 'queued') return null;
  const detail = typeof progress.detail === 'string' ? progress.detail.trim() : '';
  const site = (typeof wait?.site === 'string' && wait.site.trim())
    || (detail.match(/^Waiting for (\S+)/)?.[1] || null);
  const text = detail || (site ? `Waiting for ${site} — in use by another Coordinator` : 'Waiting for its site');
  return { site, text };
}
