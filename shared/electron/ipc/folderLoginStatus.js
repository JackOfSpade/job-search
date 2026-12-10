// Login status of a REGIONAL browser folder (stage 3 of
// docs/coordinator-parallel-scrape-design.md).
//
// The account-status cache in accounts.js has one entry per platform, and it
// describes the platform's default folder (browser-data-indeed for
// www.indeed.com, ...). A regional folder (browser-data-indeed-ca.indeed.com) is
// a seeded copy with its own cookie jar, so a scrape there that reads
// needs-login says that folder has no session, not that the platform is logged
// out everywhere. That verdict is kept here, per folder, so it never flips the
// platform's status, the Coordinator's login preflight or another site's card.
//
// In memory only: a regional folder is re-checked by its next scrape, which is
// the only thing that writes here. Dependency-free so the plain-node tests and
// the bug report can read it.
import { parseProfileId } from './platformProfileIds.js';

const statuses = new Map();
const REASON_MAX_CHARS = 240;

/** True when `profileId` is a regional folder ('<platform>@<host>' of a non-default host). */
export function isRegionalLoginFolder(profileId) {
  return parseProfileId(profileId)?.regional === true;
}

/**
 * Record what a scrape or login observed about one regional folder's session.
 * `connected` is true (an authenticated preflight or a confirmed login), false
 * (needs-login) or null (nothing could be read). Ignored for a non-regional id:
 * those folders report through the platform's own status cache.
 */
export function recordFolderLoginStatus(profileId, { connected = null, reason = null, source = null, now = Date.now() } = {}) {
  const parsed = parseProfileId(profileId);
  if (!parsed?.regional) return false;
  statuses.set(parsed.profileId, {
    profileId: parsed.profileId,
    platformId: parsed.platformId,
    host: parsed.host,
    connected: connected === true ? true : connected === false ? false : null,
    reason: reason ? String(reason).replace(/\s+/g, ' ').slice(0, REASON_MAX_CHARS) : null,
    source: source ? String(source).slice(0, 40) : null,
    at: now,
  });
  return true;
}

/** The last recorded status of a regional folder, or null when none was recorded. */
export function getFolderLoginStatus(profileId) {
  const parsed = parseProfileId(profileId);
  if (!parsed?.regional) return null;
  const entry = statuses.get(parsed.profileId);
  return entry ? { ...entry } : null;
}

/** Every recorded regional folder status, sorted by id (bug report view). */
export function listFolderLoginStatuses() {
  return [...statuses.values()].map(entry => ({ ...entry })).sort((a, b) => a.profileId.localeCompare(b.profileId));
}

/**
 * Forget recorded statuses: one folder, every folder of a platform
 * (`{ platformId }`), or all of them. A session reset or a full clear deletes
 * the regional folders, so their old verdicts no longer describe anything.
 */
export function clearFolderLoginStatus({ profileId = null, platformId = null } = {}) {
  if (profileId) {
    const parsed = parseProfileId(profileId);
    if (parsed) statuses.delete(parsed.profileId);
    return;
  }
  for (const [id, entry] of statuses) {
    if (!platformId || entry.platformId === platformId) statuses.delete(id);
  }
}
