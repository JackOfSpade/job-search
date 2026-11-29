// Per-platform Chrome profile folders.
//
// Chrome OS-locks a userDataDir per process, so two browsers cannot run on the
// SAME folder at once. Every Chrome the app launches used to share
// `<userData>/browser-data`, which meant Indeed's own browser could never run
// beside Google / ZipRecruiter / Glassdoor. Indeed therefore gets a second
// folder, `<userData>/browser-data-indeed`, seeded once from `browser-data`.
//
// Lock order rule: the shared profile lock is always taken BEFORE the Indeed
// profile lock, never the reverse. Code that needs both uses
// withAllProfileLocks(); code that needs one uses withProfileLock().
//
// Kept importable from the plain-node test runner: the only stealthBrowser
// import is of hoisted function declarations, and it is never called at module
// init time.
import fs from 'fs';
import path from 'path';
import { logger } from '../logger.js';
import { createFifoLock } from './asyncMutex.js';
import { withSharedProfileLock, getSharedProfileLockSnapshot } from './sharedProfileLock.js';
import {
  platformProfileDirPath,
  getProfileReservationInfo,
  closeStealthBrowser,
  getBrowserSessionResetBlocker,
  getUserDataDir,
} from './stealthBrowser.js';

export const PLATFORM_PROFILE_IDS = Object.freeze(['shared', 'indeed']);

export const PLATFORM_PROFILE_SEED_MARKER = '.ic-profile-seed.json';

/** The profile folder a platform's browser work belongs to. */
export function profileIdForPlatform(platformId) {
  return platformId === 'indeed' ? 'indeed' : 'shared';
}

export function assertPlatformProfileId(profileId) {
  if (!PLATFORM_PROFILE_IDS.includes(profileId)) {
    throw new Error(`Unknown platform profile id: ${profileId}`);
  }
  return profileId;
}

// Tests run without Electron, so the app-paths-based folder resolution can be
// pointed at a temp root. null clears the override.
let _testBaseDir = null;
export function __setPlatformProfileBaseDirForTests(dir = null) {
  _testBaseDir = dir ? path.resolve(dir) : null;
}

function profileDirPath(profileId) {
  assertPlatformProfileId(profileId);
  if (!_testBaseDir) return platformProfileDirPath(profileId);
  return path.join(_testBaseDir, profileId === 'indeed' ? 'browser-data-indeed' : 'browser-data');
}

function profileDirPathSync(profileId) {
  try {
    return profileDirPath(profileId);
  } catch {
    return null;
  }
}

// ── Per-profile locks ───────────────────────────────────────────────────────
// The Indeed folder gets its own FIFO queue so Indeed work never waits behind
// (and never blocks) the shared profile's job scrapes.
const indeedProfileLock = createFifoLock({ name: 'indeedProfileLock', supportsAbort: true });

/**
 * Run `fn` exclusively on one profile's folder. 'shared' delegates to the
 * existing shared-profile lock so all shared-profile callers keep serializing
 * against each other; 'indeed' uses its own queue.
 *
 * Lock order: shared before indeed, never the reverse.
 */
export function withProfileLock(profileId, fn, signal = null, label = 'platform-profile workflow') {
  assertPlatformProfileId(profileId);
  if (profileId === 'shared') return withSharedProfileLock(fn, signal, label);
  return indeedProfileLock.withLock(fn, signal, { label });
}

/** Take the shared lock, then the Indeed lock, and run `fn` between them. */
export function withAllProfileLocks(fn, signal = null, label = 'platform-profile workflow') {
  return withSharedProfileLock(() => withProfileLock('indeed', fn, signal, label), signal, label);
}

export function getPlatformProfileLockSnapshot(profileId) {
  assertPlatformProfileId(profileId);
  return profileId === 'shared' ? getSharedProfileLockSnapshot() : indeedProfileLock.getSnapshot();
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

/** Cheap, synchronous per-profile state for bug reports, keyed by profile id. */
export function getPlatformProfileDiagnostics() {
  const diagnostics = {};
  for (const profileId of PLATFORM_PROFILE_IDS) {
    const dir = profileDirPathSync(profileId);
    diagnostics[profileId] = {
      dir,
      // The shared folder is not seeded from anything — null, not false.
      seeded: profileId === 'shared' || !dir ? null : readSeedMarker(dir),
      reservation: getProfileReservationInfo(profileId),
      lock: profileId === 'shared' ? getSharedProfileLockSnapshot() : indeedProfileLock.getSnapshot(),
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
export async function seedPlatformProfileDir({ sourceDir, targetDir, now = Date.now } = {}) {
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
      from: 'browser-data',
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
const SEED_SHARED_LOCK_WAIT_MS = 5_000;

function seedBusyError(reason) {
  const error = new Error(reason);
  error.code = 'profile-seed-busy';
  return error;
}

function seedFailedError(profileId, cause) {
  const error = new Error(`Could not seed the ${profileId} browser profile: ${cause?.message || cause}`);
  error.code = 'profile-seed-failed';
  error.cause = cause;
  return error;
}

async function sharedProfileDir() {
  if (_testBaseDir) return profileDirPath('shared');
  return getUserDataDir();
}

/**
 * Absolute folder path for `profileId`, seeding the Indeed folder on first use.
 *
 * Seeding copies the shared profile, so it must run while nothing can launch a
 * Chrome on the shared folder: it takes the shared lock (unless the caller
 * already holds it — the lock throws on reentrant use), waiting at most
 * SEED_SHARED_LOCK_WAIT_MS, and refuses with code 'profile-seed-busy' when the
 * lock is not free in time or the shared folder is reserved or otherwise busy.
 * It never takes the Indeed lock, so an Indeed caller that already holds it is
 * safe. Concurrent callers share one attempt; a failure clears it so the next
 * call retries.
 */
export async function ensurePlatformProfile(profileId, { sharedLockHeld = false } = {}) {
  assertPlatformProfileId(profileId);
  if (profileId === 'shared') return sharedProfileDir();

  const targetDir = profileDirPath('indeed');
  if (await pathExists(path.join(targetDir, PLATFORM_PROFILE_SEED_MARKER))) return targetDir;

  const inFlight = _seedInFlight.get(profileId);
  if (inFlight) return inFlight;

  const attempt = (async () => {
    const sourceDir = await sharedProfileDir();
    const runSeed = async () => {
      if (getProfileReservationInfo('shared')) {
        throw seedBusyError('The shared browser profile is in use by an open window; cannot seed the Indeed profile until it closes.');
      }
      const blocker = await getBrowserSessionResetBlocker();
      if (blocker) throw seedBusyError(blocker);
      // No Chrome may be holding browser-data while it is being copied.
      await closeStealthBrowser(false);
      // Chromium's live lock marker is a symlink, so lstat rather than access.
      if (await pathExists(path.join(sourceDir, 'SingletonLock'))) {
        throw seedBusyError('The shared browser profile is still locked by a running Chrome; cannot seed the Indeed profile yet.');
      }
      const startedAt = Date.now();
      const result = await seedPlatformProfileDir({ sourceDir, targetDir });
      logger.info(`[PlatformProfiles] Seeded browser-data-indeed from browser-data (${(result.bytesCopied / 1024 / 1024).toFixed(1)} MB, ${result.skipped.length} skipped entries, ${Date.now() - startedAt}ms)`);
      return result.targetDir;
    };
    // Only the shared lock is taken. Nothing can be using browser-data-indeed
    // before it exists, and the single-flight map above keeps two seeds apart.
    // Taking the Indeed lock here would break the lock order (shared first)
    // and throw for a caller that already holds it, such as an Indeed login.
    // The shared lock is waited for only briefly: a caller that holds the
    // Indeed lock while the browser phase holds the shared lock and waits for
    // Indeed must get "busy" rather than a deadlock.
    try {
      return sharedLockHeld
        ? await runSeed()
        : await withSharedProfileLock(runSeed, AbortSignal.timeout(SEED_SHARED_LOCK_WAIT_MS), 'platform-profile-seed');
    } catch (error) {
      if (error?.code === 'profile-seed-busy') throw error;
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || /reentrant withLock/.test(String(error?.message))) {
        throw seedBusyError('The shared browser profile is busy; the Indeed profile will be seeded on the next try.');
      }
      throw seedFailedError(profileId, error);
    }
  })();

  _seedInFlight.set(profileId, attempt);
  try {
    return await attempt;
  } finally {
    if (_seedInFlight.get(profileId) === attempt) _seedInFlight.delete(profileId);
  }
}
