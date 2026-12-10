// Per-site Chrome profile folders.
//
// Chrome OS-locks a userDataDir per process, so two browsers cannot run on the
// SAME folder at once. Every Chrome the app launches used to share
// `<userData>/browser-data`, which kept platform scrapes from running side by
// side. Each platform therefore gets its own folder, and each non-default host
// of a platform its own too, so two Coordinators can scrape different sites at
// once (docs/coordinator-parallel-scrape-design.md). Ids and folder names are in
// platformProfileIds.js:
//   'shared'               -> browser-data (everything that is not a platform scrape)
//   'indeed', 'google', …  -> browser-data-<id>, the platform's default host
//   'indeed@ca.indeed.com' -> browser-data-indeed-ca.indeed.com
// A platform folder is seeded once from browser-data; a regional folder from its
// platform's folder when that is seeded, else from browser-data.
//
// Lock order rule, everywhere: a scrape site slot (scrapeSlots.js) first, then
// the 'shared' folder lock, then platform folder locks in PLATFORM_FOLDER_ORDER
// (= BROWSER_SCRAPE_ORDER), then regional folder locks sorted by id. Never the
// reverse, never the same lock twice. Code that needs several uses
// withProfileLocks() / withAllProfileLocks(); code that needs one uses
// withProfileLock(). The one exception is seeding, which may briefly take its
// source folder's lock while the caller holds a later one; that wait is bounded
// (SEED_SOURCE_LOCK_WAIT_MS) and gives "busy" instead of a deadlock.
//
// Kept importable from the plain-node test runner: the only stealthBrowser
// import is of hoisted function declarations, and it is never called at module
// init time.
import fs from 'fs';
import path from 'path';
import { logger } from '../logger.js';
import { createFifoLock } from './asyncMutex.js';
import { withSharedProfileLock, getSharedProfileLockSnapshot } from './sharedProfileLock.js';
import { getFolderLoginStatus } from './folderLoginStatus.js';
import {
  platformProfileDirPath,
  getProfileReservationInfo,
  closeStealthBrowser,
  getBrowserSessionResetBlocker,
  getUserDataDir,
  listOnDiskProfileIds,
  listReservedProfileIds,
} from './stealthBrowser.js';
import {
  PLATFORM_PROFILE_IDS,
  PLATFORM_FOLDER_ORDER,
  PLATFORM_DEFAULT_HOSTS,
  normalizeProfileId,
  parseProfileId,
  isValidProfileId,
  profileIdForSite,
  profileFolderName,
  profileLabel,
  preferredSeedSourceProfileId,
  sortProfileIdsForLocking,
} from './platformProfileIds.js';

export {
  PLATFORM_PROFILE_IDS,
  PLATFORM_FOLDER_ORDER,
  PLATFORM_DEFAULT_HOSTS,
  normalizeProfileId,
  parseProfileId,
  isValidProfileId,
  profileIdForSite,
  profileFolderName,
  profileLabel,
  sortProfileIdsForLocking,
};

export const PLATFORM_PROFILE_SEED_MARKER = '.ic-profile-seed.json';

/**
 * The profile folder a platform's login, login check, cookie read, Solve window
 * or description recovery opens: the same folder its scrape of that site uses
 * (docs/coordinator-parallel-scrape-design.md, stage 3). Indeed, ZipRecruiter,
 * Google and Glassdoor have their own folder; a regional host
 * (ca.indeed.com, www.glassdoor.ca) has its own copy. Every other platform
 * (LinkedIn, Dice, marketplaces) stays on 'shared'. No host means the
 * platform's default site.
 */
export function profileIdForPlatform(platformId, host = null) {
  return profileIdForSite(platformId, host);
}

/** The normalized id; throws on anything that is not a valid profile id. */
export function assertPlatformProfileId(profileId) {
  return normalizeProfileId(profileId);
}

// Tests run without Electron, so the app-paths-based folder resolution can be
// pointed at a temp root. null clears the override.
let _testBaseDir = null;
export function __setPlatformProfileBaseDirForTests(dir = null) {
  _testBaseDir = dir ? path.resolve(dir) : null;
}

function profileDirPath(profileId) {
  const id = normalizeProfileId(profileId);
  if (!_testBaseDir) return platformProfileDirPath(id);
  return path.join(_testBaseDir, profileFolderName(id));
}

function profileDirPathSync(profileId) {
  try {
    return profileDirPath(profileId);
  } catch {
    return null;
  }
}

function onDiskProfileIds() {
  return _testBaseDir ? listOnDiskProfileIds(_testBaseDir) : listOnDiskProfileIds();
}

// ── Per-profile locks ───────────────────────────────────────────────────────
// Every non-shared folder gets its own FIFO queue, created on first use, so
// work on one folder never waits behind (and never blocks) another folder.
// 'shared' delegates to sharedProfileLock.js so all shared-profile callers keep
// serializing against each other.
const _profileLocks = new Map();

function profileLockFor(profileId) {
  let lock = _profileLocks.get(profileId);
  if (!lock) {
    lock = createFifoLock({ name: `${profileId} profile lock`, supportsAbort: true });
    _profileLocks.set(profileId, lock);
  }
  return lock;
}

/**
 * Run `fn` exclusively on one profile's folder. `profileId` is any valid id
 * ('shared', a platform id or '<platform>@<host>'); a '<platform>@<default
 * host>' id is the same folder, and the same lock, as the plain platform id.
 *
 * Lock order: see the top of this file.
 */
export function withProfileLock(profileId, fn, signal = null, label = 'platform-profile workflow') {
  const id = normalizeProfileId(profileId);
  if (id === 'shared') return withSharedProfileLock(fn, signal, label);
  return profileLockFor(id).withLock(fn, signal, { label });
}

/**
 * Take every lock in `profileIds` in the one lock order and run `fn` while
 * holding them all. Duplicates collapse, so no lock is ever taken twice.
 */
export function withProfileLocks(profileIds, fn, signal = null, label = 'platform-profile workflow') {
  const ordered = sortProfileIdsForLocking(profileIds);
  const invalid = (profileIds || []).filter(id => !isValidProfileId(id));
  if (invalid.length) throw new Error(`Unknown browser profile id: ${invalid[0]}`);
  const run = ordered.reduceRight(
    (inner, profileId) => () => withProfileLock(profileId, inner, signal, label),
    () => fn(),
  );
  return run();
}

/**
 * Every profile id the app knows of right now: the fixed ids, every folder on
 * disk, every folder with a lock or a reservation. In lock order.
 */
export function listKnownProfileIds() {
  return sortProfileIdsForLocking([
    ...PLATFORM_PROFILE_IDS,
    ...onDiskProfileIds(),
    ..._profileLocks.keys(),
    ...listReservedProfileIds(),
  ]);
}

/**
 * Take every folder lock (shared, the platforms, then each known regional
 * folder) and run `fn` between them. The regional set is read when the call
 * starts. A regional folder first used after that cannot be seeded meanwhile:
 * seeding needs its source folder's lock (or the shared lock), which this call
 * holds, so it answers "busy".
 */
export function withAllProfileLocks(fn, signal = null, label = 'platform-profile workflow') {
  return withProfileLocks(listKnownProfileIds(), fn, signal, label);
}

export function getPlatformProfileLockSnapshot(profileId) {
  const id = normalizeProfileId(profileId);
  if (id === 'shared') return getSharedProfileLockSnapshot();
  const lock = _profileLocks.get(id);
  // A lock that was never created has never had a holder or a waiter.
  return lock ? lock.getSnapshot() : { queueDepth: 0, active: null };
}

// ── Diagnostics ────────────────────────────────────────────────────────────
// Seeding flips `seeded` from false to true exactly once per install, so the
// marker read is cached briefly instead of hitting the disk on every report.
const SEED_MARKER_CACHE_MS = 15_000;
const _seedMarkerCache = new Map();

function readSeedMarker(dir) {
  const now = Date.now();
  const cached = _seedMarkerCache.get(dir);
  if (cached && now - cached.checkedAt < SEED_MARKER_CACHE_MS) return cached.seeded;
  let seeded = false;
  try {
    seeded = fs.statSync(path.join(dir, PLATFORM_PROFILE_SEED_MARKER)).isFile();
  } catch {
    seeded = false;
  }
  _seedMarkerCache.set(dir, { checkedAt: now, seeded });
  return seeded;
}

/**
 * Cheap, synchronous per-profile state for bug reports, keyed by profile id:
 * every fixed id plus every regional folder that exists, is locked or is
 * reserved. `exists` is whether the folder is on disk.
 */
export function getPlatformProfileDiagnostics() {
  const diagnostics = {};
  const onDisk = new Set(onDiskProfileIds());
  for (const profileId of listKnownProfileIds()) {
    const dir = profileDirPathSync(profileId);
    diagnostics[profileId] = {
      dir,
      label: profileLabel(profileId),
      exists: profileId === 'shared' ? null : onDisk.has(profileId),
      // The shared folder is not seeded from anything — null, not false.
      seeded: profileId === 'shared' || !dir ? null : readSeedMarker(dir),
      reservation: getProfileReservationInfo(profileId),
      lock: getPlatformProfileLockSnapshot(profileId),
      // A regional folder's own login verdict (folderLoginStatus.js); null when
      // none was recorded or the folder reports through the platform status.
      loginStatus: getFolderLoginStatus(profileId),
    };
  }
  return diagnostics;
}

// ── Seeding ────────────────────────────────────────────────────────────────
// Chromium's per-profile ownership markers are meaningless (or actively wrong)
// in a copy: the lock files are symlinks naming a live process, and the caches
// are rebuildable. Copying them would either leak another profile's identity or
// make the new folder look busy the moment it is created.
const SEED_SKIPPED_FILES = Object.freeze([
  'SingletonLock',
  'SingletonSocket',
  'SingletonCookie',
  'lockfile',
  'RunningChromeVersion',
]);

const SEED_SKIPPED_DIRS = Object.freeze([
  'Cache',
  'Code Cache',
  'GPUCache',
  'ShaderCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'CacheStorage',
  'ScriptCache',
  'component_crx_cache',
  'Crashpad',
]);

const SEED_SKIP_NAMES = new Set([...SEED_SKIPPED_FILES, ...SEED_SKIPPED_DIRS]);

async function pathExists(target) {
  try {
    await fs.promises.lstat(target);
    return true;
  } catch {
    return false;
  }
}

async function directoryEntries(dir) {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

// Byte total of what actually landed in the temp copy (regular files only;
// symlinks are reported as 0 rather than followed).
async function measureCopiedBytes(dir) {
  let total = 0;
  for (const entry of await directoryEntries(dir)) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await measureCopiedBytes(entryPath);
    else if (entry.isFile()) {
      try {
        total += (await fs.promises.lstat(entryPath)).size;
      } catch {
        // A file that vanished mid-measure contributes nothing.
      }
    }
  }
  return total;
}

async function removePath(target) {
  await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3 });
}

/**
 * Copy `sourceDir` into `targetDir` for a fresh platform profile.
 *
 * Pure filesystem work (no Electron, no Chrome) so it is unit-testable. The
 * copy lands in a sibling temp folder, gets its seed marker there, and is only
 * then renamed onto `targetDir` — a reader never sees a half-copied profile.
 * A pre-existing `targetDir` without a marker is a leftover from an interrupted
 * earlier attempt and is replaced; one WITH a marker is left for the caller's
 * marker check (renaming onto it fails, and the temp copy is cleaned up).
 */
export async function seedPlatformProfileDir({ sourceDir, targetDir, now = Date.now, sourceLabel = null } = {}) {
  if (!sourceDir || !targetDir) throw new Error('seedPlatformProfileDir requires sourceDir and targetDir');
  const resolvedSource = path.resolve(sourceDir);
  const resolvedTarget = path.resolve(targetDir);
  await fs.promises.mkdir(path.dirname(resolvedTarget), { recursive: true });

  if (await pathExists(resolvedTarget)) {
    const hasMarker = await pathExists(path.join(resolvedTarget, PLATFORM_PROFILE_SEED_MARKER));
    if (!hasMarker) await removePath(resolvedTarget);
  }

  const tempDir = `${resolvedTarget}.seeding-${process.pid}-${now()}`;
  const skipped = new Set();
  try {
    const sourceIsDir = await fs.promises.stat(resolvedSource).then(stat => stat.isDirectory(), () => false);
    if (sourceIsDir) {
      await fs.promises.cp(resolvedSource, tempDir, {
        recursive: true,
        // Lock files are symlinks; following them would copy whatever they
        // point at (or fail on a dangling target) instead of skipping them.
        dereference: false,
        filter: (src) => {
          const name = path.basename(src);
          if (src === resolvedSource) return true;
          if (!SEED_SKIP_NAMES.has(name)) return true;
          skipped.add(name);
          return false;
        },
      });
    } else {
      await fs.promises.mkdir(tempDir, { recursive: true });
    }

    const bytesCopied = await measureCopiedBytes(tempDir);
    const marker = {
      seededAt: now(),
      // The source folder's name (browser-data, browser-data-indeed, …).
      from: sourceLabel || path.basename(resolvedSource),
      skipped: [...skipped].sort(),
    };
    await fs.promises.writeFile(
      path.join(tempDir, PLATFORM_PROFILE_SEED_MARKER),
      `${JSON.stringify(marker, null, 2)}\n`,
      'utf8',
    );
    await fs.promises.rename(tempDir, resolvedTarget);
    return { targetDir: resolvedTarget, bytesCopied, skipped: marker.skipped };
  } catch (error) {
    await removePath(tempDir).catch(() => {});
    throw error;
  }
}

// ── Ensure / single-flight seeding ─────────────────────────────────────────
const _seedInFlight = new Map();
const SEED_SOURCE_LOCK_WAIT_MS = 5_000;

function seedBusyError(reason) {
  const error = new Error(reason);
  error.code = 'profile-seed-busy';
  return error;
}

function seedFailedError(profileId, cause) {
  const error = new Error(`Could not seed the ${profileLabel(profileId) || profileId} browser profile: ${cause?.message || cause}`);
  error.code = 'profile-seed-failed';
  error.cause = cause;
  return error;
}

async function sharedProfileDir() {
  if (_testBaseDir) return profileDirPath('shared');
  return getUserDataDir();
}

async function isSeeded(dir) {
  return pathExists(path.join(dir, PLATFORM_PROFILE_SEED_MARKER));
}

/**
 * Which folder a new profile is copied from: a platform folder from 'shared';
 * a regional folder from its platform's default folder when that folder exists
 * and is seeded, else from 'shared'.
 */
export async function chooseSeedSourceProfileId(profileId) {
  const preferred = preferredSeedSourceProfileId(profileId);
  if (!preferred || preferred === 'shared') return preferred;
  return (await isSeeded(profileDirPath(preferred))) ? preferred : 'shared';
}

/**
 * Absolute folder path for `profileId`, seeding a platform or regional folder
 * on first use. 'shared' is never seeded.
 *
 * Seeding copies the source folder (chooseSeedSourceProfileId), so it must run
 * while nothing can launch a Chrome on that source: it takes the source
 * folder's lock (unless the caller already holds it, see below), waiting at
 * most SEED_SOURCE_LOCK_WAIT_MS, and refuses with code 'profile-seed-busy' when
 * the lock is not free in time or the source folder is reserved or otherwise
 * busy. It never takes the target folder's lock, so a caller that already holds
 * it (an Indeed login, an Indeed scrape) is safe: nothing can be using the
 * target before it exists, and the single-flight map keeps two seeds apart.
 * Concurrent callers share one attempt; a failure clears it so the next call
 * retries.
 *
 * `sharedLockHeld: true` says the caller holds the shared lock, so a seed from
 * 'shared' does not take it again. `sourceLockHeld: true` says the caller holds
 * the source folder's lock, whichever it is.
 */
export async function ensurePlatformProfile(profileId, { sharedLockHeld = false, sourceLockHeld = false } = {}) {
  const id = normalizeProfileId(profileId);
  if (id === 'shared') return sharedProfileDir();

  const targetDir = profileDirPath(id);
  if (await isSeeded(targetDir)) return targetDir;

  const inFlight = _seedInFlight.get(id);
  if (inFlight) return inFlight;

  const attempt = (async () => {
    const sourceId = await chooseSeedSourceProfileId(id);
    const sourceDir = sourceId === 'shared' ? await sharedProfileDir() : profileDirPath(sourceId);
    const targetLabel = profileLabel(id);
    const sourceLabel = profileLabel(sourceId);
    const runSeed = async () => {
      const sourceReservation = getProfileReservationInfo(sourceId);
      if (sourceReservation) {
        throw seedBusyError(`The ${sourceLabel} browser profile is in use by an open window (${sourceReservation.reason}); cannot seed the ${targetLabel} profile until it closes.`);
      }
      // The source was chosen before its lock was granted. A platform folder
      // can be cleared meanwhile (Clear browser session deletes it under every
      // lock), and copying a missing or half-reset folder would seed a logged
      // out copy marked as done. Ask for a retry instead; the next try picks
      // the source again.
      if (sourceId !== 'shared' && !(await isSeeded(sourceDir))) {
        throw seedBusyError(`The ${sourceLabel} browser profile changed while waiting; the ${targetLabel} profile will be seeded on the next try.`);
      }
      if (sourceId === 'shared') {
        const blocker = await getBrowserSessionResetBlocker();
        if (blocker) throw seedBusyError(blocker);
        // No Chrome may be holding browser-data while it is being copied. Only
        // the shared folder has an app-wide retained browser to close; every
        // other folder's Chrome lives inside its reservation, checked above.
        await closeStealthBrowser(false);
      }
      // Chromium's live lock marker is a symlink, so lstat rather than access.
      if (await pathExists(path.join(sourceDir, 'SingletonLock'))) {
        throw seedBusyError(`The ${sourceLabel} browser profile is still locked by a running Chrome; cannot seed the ${targetLabel} profile yet.`);
      }
      const startedAt = Date.now();
      const result = await seedPlatformProfileDir({ sourceDir, targetDir, sourceLabel: profileFolderName(sourceId) });
      logger.info(`[PlatformProfiles] Seeded ${profileFolderName(id)} from ${profileFolderName(sourceId)} (${(result.bytesCopied / 1024 / 1024).toFixed(1)} MB, ${result.skipped.length} skipped entries, ${Date.now() - startedAt}ms)`);
      return result.targetDir;
    };
    // Only the source folder's lock is taken, never the target's. Taking the
    // target lock here would throw for a caller that already holds it, such as
    // an Indeed login. The source lock is waited for only briefly: a caller that
    // holds a later lock while another holder of the source waits for that
    // later lock must get "busy" rather than a deadlock.
    const callerHoldsSource = sourceLockHeld || (sourceId === 'shared' && sharedLockHeld);
    try {
      return callerHoldsSource
        ? await runSeed()
        : await withProfileLock(sourceId, runSeed, AbortSignal.timeout(SEED_SOURCE_LOCK_WAIT_MS), 'platform-profile-seed');
    } catch (error) {
      if (error?.code === 'profile-seed-busy') throw error;
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || /reentrant withLock/.test(String(error?.message))) {
        throw seedBusyError(`The ${sourceLabel} browser profile is busy; the ${targetLabel} profile will be seeded on the next try.`);
      }
      throw seedFailedError(id, error);
    }
  })();

  _seedInFlight.set(id, attempt);
  try {
    return await attempt;
  } finally {
    if (_seedInFlight.get(id) === attempt) _seedInFlight.delete(id);
  }
}

/**
 * Like ensurePlatformProfile, but when the folder it copies from is busy (its
 * lock is held, e.g. by another Coordinator's scrape of the platform's default
 * site, or the shared folder by a LinkedIn enrichment pass), wait for that
 * folder's lock instead of answering "busy", then seed while holding it.
 *
 * Call it while holding NO browser-folder lock (a site slot is fine): the wait
 * takes the source folder's lock, and the one lock order allows that only
 * before the target folder's lock. A source reserved by an open window still
 * answers 'profile-seed-busy'. `signal` ends the wait (AbortError).
 */
export async function ensurePlatformProfileWaiting(profileId, signal = null, label = 'platform-profile-seed') {
  try {
    return await ensurePlatformProfile(profileId);
  } catch (error) {
    if (error?.code !== 'profile-seed-busy') throw error;
  }
  const sourceId = await chooseSeedSourceProfileId(profileId);
  if (!sourceId) return ensurePlatformProfile(profileId);
  return withProfileLock(sourceId, async () => {
    // The source is picked again inside ensurePlatformProfile. If it changed
    // while this waited (the platform folder got seeded meanwhile), the lock
    // held here is not that folder's, so the copy must not run under it.
    if (await chooseSeedSourceProfileId(profileId) !== sourceId) return ensurePlatformProfile(profileId);
    return ensurePlatformProfile(profileId, { sourceLockHeld: true });
  }, signal, label);
}
