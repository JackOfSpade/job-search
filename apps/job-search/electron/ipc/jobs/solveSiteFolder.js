// Solve, Continue and description recovery on a platform SITE's own browser
// folder (stage 3 of docs/coordinator-parallel-scrape-design.md).
//
// A source card's Solve, its Indeed Continue and its description retries open
// the same folder the site's scrape uses (browser-data-glassdoor for every
// Glassdoor site and browser-data-indeed for every Indeed site by default; a
// regional copy per country only under the split settings), under that
// folder's lock. When the flow walks the site the way a scrape does (a resume
// scrape, a description retry, a captcha window that reads the listings), it
// also holds the site's scrape slot first, so it never overlaps another
// Coordinator's scrape of that site. Lock order is the one used everywhere:
// site slot, then the folder (seeded before its lock is taken, then locked).
//
// The waiting and folder work is createSiteGroupRunner's, run one at a time.
// No Electron here beyond what the injected folder helpers do, so the pure parts
// run in the plain-node tests.
import { createSiteGroupRunner } from './browserSiteGroups.js';
import { profileIdForSite } from '../../../../../shared/electron/ipc/platformProfileIds.js';
import { jobSourceSiteHost } from '../../../../../shared/src/utils/jobSourceSite.js';

/**
 * The site and folder a Solve of `sourceId` works on, from the card's URL(s):
 * the URL's host when it is one of the platform's search sites (any country),
 * else the platform's default site. A sign-in or service host
 * (secure.indeed.com) never names a folder.
 */
export function solveSiteFor(sourceId, ...urls) {
  const host = jobSourceSiteHost(sourceId, ...urls);
  return { host, profileId: profileIdForSite(sourceId, host) };
}

/**
 * Runs Solve work on a site: `run({ sourceId, host, url, label }, fn)` holds the
 * site's scrape slot, prepares the folder, holds its lock, and calls
 * `fn({ profileId, userDataDir, profileError })`. Resolves null when the
 * request was stopped while waiting (nothing started).
 *
 * `emitProgress(payload)` gets the "Waiting for <site>" beat while another run
 * holds the site, and a 'searching' beat once it is granted.
 *
 * `holdRun(jobRunId)` -> release: marks the run as scraping for the walk's
 * lifetime (scrapeTelemetry's holdManualScraperRun). A Solve scrapes while its
 * Coordinator's own browser phase is over, so without the hold another
 * Coordinator starting would reset the shared scrape telemetry mid-walk.
 */
export function createSolveSiteRunner({
  signal = null,
  nodeId = null,
  jobRunId = null,
  emitProgress = () => {},
  prepareFolder,
  withFolderLock,
  holdRun = null,
  logger = null,
} = {}) {
  const { withSiteSlotAndFolder } = createSiteGroupRunner({
    signal,
    nodeId,
    sequential: true,
    // Ids only: who holds the slot, for the bug report and another run's wait text.
    owner: () => ({ nodeId, runId: jobRunId, kind: 'coordinator' }),
    emitProgress,
    prepareFolder,
    withFolderLock,
    logger,
  });
  if (typeof holdRun !== 'function' || !jobRunId) return withSiteSlotAndFolder;
  return (spec, fn) => withSiteSlotAndFolder(spec, async (...args) => {
    const release = holdRun(jobRunId);
    try {
      return await fn(...args);
    } finally {
      if (typeof release === 'function') release();
    }
  });
}

/**
 * A short folder read (Auto-Solve's session-cookie check) that never waits
 * behind a walk and never pre-empts one. Reading launches a headless Chrome on
 * the folder and reserves it; a walk that already holds the folder's lock but
 * has not reserved it yet would then fail with "busy browser profile". So the
 * read takes the folder lock, but only when nobody holds or waits for it: a
 * held or queued lock answers `{ known: false, present: false, folderBusy: true }`
 * at once (the caller treats that as "not known", so the card stays parked for
 * the person) instead of waiting out a whole walk. The check and the enqueue run
 * in one synchronous step, so no other caller can slip in between.
 *
 * `getLockSnapshot(profileId)` -> `{ queueDepth, active }`;
 * `withFolderLock(profileId, fn, signal, label)` runs fn under the lock.
 */
export function readFolderWhenFree({
  profileId,
  read,
  getLockSnapshot,
  withFolderLock,
  signal = null,
  label = 'folder read',
} = {}) {
  const unknown = { known: false, present: false };
  const snapshot = getLockSnapshot(profileId) || {};
  if (snapshot.active || Number(snapshot.queueDepth) > 0) {
    return Promise.resolve({ ...unknown, folderBusy: true });
  }
  let pending;
  try {
    pending = withFolderLock(profileId, () => read(), signal, label);
  } catch {
    return Promise.resolve(unknown);
  }
  return Promise.resolve(pending).catch(() => unknown);
}

/**
 * Split rows by the Indeed site each one is read on (`hostOf(row)`), keeping
 * first-seen order of hosts and each host's row order.
 */
export function groupRowsBySite(rows, hostOf) {
  const groups = [];
  const byHost = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const host = hostOf(row) || null;
    if (!byHost.has(host)) {
      const group = { host, rows: [] };
      byHost.set(host, group);
      groups.push(group);
    }
    byHost.get(host).rows.push(row);
  }
  return groups;
}

/**
 * One description-retry result out of several sites' results (each shaped like
 * retryIndeedJobDescriptions' answer). Rows and counts add up; the first
 * challenge reason is kept. A site that was stopped before it ran (null) gives
 * its rows back unchanged and counts them as remaining, so nothing is lost.
 */
export function mergeDescriptionRetryResults(groups, results) {
  const out = { jobs: [], attempted: 0, recovered: 0, remaining: 0, unavailable: [], challengeReason: null };
  (Array.isArray(groups) ? groups : []).forEach((group, index) => {
    const result = results?.[index];
    if (!result) {
      out.jobs.push(...group.rows);
      out.remaining += group.rows.length;
      return;
    }
    out.jobs.push(...(Array.isArray(result.jobs) ? result.jobs : group.rows));
    out.attempted += Number(result.attempted) || 0;
    out.recovered += Number(result.recovered) || 0;
    out.remaining += Number(result.remaining) || 0;
    if (Array.isArray(result.unavailable)) out.unavailable.push(...result.unavailable);
    if (!out.challengeReason && result.challengeReason) out.challengeReason = result.challengeReason;
  });
  return out;
}
