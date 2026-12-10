import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assert, indeedSitesSeparateFor } from './testHelpers.js';
import {
  PLATFORM_PROFILE_IDS,
  PLATFORM_FOLDER_ORDER,
  profileIdForPlatform,
  profileIdForSite,
  normalizeProfileId,
  seedPlatformProfileDir,
  ensurePlatformProfile,
  chooseSeedSourceProfileId,
  withProfileLock,
  withProfileLocks,
  withAllProfileLocks,
  listKnownProfileIds,
  getPlatformProfileLockSnapshot,
  getPlatformProfileDiagnostics,
  __setPlatformProfileBaseDirForTests,
  PLATFORM_PROFILE_SEED_MARKER,
} from '../../shared/electron/ipc/platformProfiles.js';
import {
  profileFolderName,
  profileIdFromFolderName,
  isProfileSeedingTempFolderName,
  sortProfileIdsForLocking,
  profileLabel,
} from '../../shared/electron/ipc/platformProfileIds.js';
import {
  reserveProfile,
  getProfileReservationInfo,
  getProfileReservationBlocker,
  platformProfileDirPath,
  listOnDiskProfileIds,
  ownedProfileIdForDir,
  clearBrowserSession,
} from '../../shared/electron/ipc/stealthBrowser.js';
import { BROWSER_SCRAPE_ORDER } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { reportBrowserProfileLabel } from '../../shared/electron/ipc/bugReport/helpers.js';
import {
  readPlatformAuthCookieState,
  __setIndeedCookieReadLauncherForTests,
} from '../../shared/electron/ipc/browser/authWindows.js';

async function withTempRoot(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-platform-profiles-'));
  try {
    return await run(root);
  } finally {
    __setPlatformProfileBaseDirForTests(null);
    __setIndeedCookieReadLauncherForTests(null);
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function writeFiles(rootDir, files) {
  for (const [rel, contents] of Object.entries(files)) {
    const file = path.join(rootDir, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents);
  }
}

async function exists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function expectThrow(run, message) {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error(message);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const LOCK_FILES = ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'lockfile', 'RunningChromeVersion'];
// Every basename seedPlatformProfileDir documents as skipped.
const CACHE_DIRS = [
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
];

const seedTests = [
  {
    name: 'platform profiles: seeding copies browser data and skips lock files, caches and symlinks',
    run: () => withTempRoot(async root => {
      const source = path.join(root, 'browser-data');
      const target = path.join(root, 'browser-data-indeed');
      await writeFiles(source, {
        Cookies: 'cookie-db',
        Preferences: '{"profile":{}}',
        'Default/Preferences': '{"default":true}',
        'Default/Cookies': 'nested-cookie-db',
        'Default/Service Worker/CacheStorage/abc/0': 'cache-storage',
        'Default/Local Storage/leveldb/000001.log': 'local-storage',
        'GPUCache/y': 'root-gpu-cache',
        'Crashpad/reports/x': 'crashpad',
        ...Object.fromEntries(CACHE_DIRS.map(name => [`Default/${name}/entry`, 'cache'])),
      });
      // Chromium's lock files are symlinks; copy them as symlinks so a copy that
      // followed them would visibly land a wrong file in the new folder.
      for (const lockFile of LOCK_FILES) {
        await fs.symlink(path.join(root, 'no-such-target'), path.join(source, lockFile));
      }

      const result = await seedPlatformProfileDir({ sourceDir: source, targetDir: target });

      assert(result.targetDir === target, `seed returned ${result.targetDir}, expected ${target}`);
      assert(result.bytesCopied > 0, `bytesCopied should be positive, got ${result.bytesCopied}`);
      assert(
        await fs.readFile(path.join(target, 'Cookies'), 'utf8') === 'cookie-db',
        'top-level Cookies file was not copied',
      );
      assert(
        await fs.readFile(path.join(target, 'Preferences'), 'utf8') === '{"profile":{}}',
        'top-level Preferences file was not copied',
      );
      assert(
        await fs.readFile(path.join(target, 'Default/Cookies'), 'utf8') === 'nested-cookie-db',
        'nested Cookies file was not copied',
      );
      assert(
        await fs.readFile(path.join(target, 'Default/Local Storage/leveldb/000001.log'), 'utf8') === 'local-storage',
        'nested LevelDB file was not copied',
      );

      for (const lockFile of LOCK_FILES) {
        assert(!(await exists(path.join(target, lockFile))), `${lockFile} should be skipped, not copied`);
        assert(result.skipped.includes(lockFile), `marker should report skipped ${lockFile}, got ${result.skipped.join(',')}`);
      }
      for (const name of CACHE_DIRS) {
        assert(!(await exists(path.join(target, 'Default', name))), `Default/${name} should be skipped, not copied`);
      }
      assert(!(await exists(path.join(target, 'GPUCache'))), 'a root-level GPUCache should be skipped too');
      assert(!(await exists(path.join(target, 'Crashpad'))), 'a root-level Crashpad should be skipped too');
      for (const name of CACHE_DIRS) {
        assert(result.skipped.includes(name), `marker should report skipped ${name}, got ${result.skipped.join(',')}`);
      }

      const marker = await readJson(path.join(target, PLATFORM_PROFILE_SEED_MARKER));
      assert(typeof marker.seededAt === 'number', 'marker should record seededAt as a number');
      assert(marker.from === 'browser-data', `marker.from should be browser-data, got ${marker.from}`);
      assert(Array.isArray(marker.skipped), 'marker.skipped should be an array');
      assert(
        !(await fs.readdir(root)).some(name => name.includes('.seeding-')),
        'no .seeding- temp sibling should be left behind',
      );
    }),
  },
  {
    name: 'platform profiles: an unmarked target is replaced, a marked target is left alone',
    run: () => withTempRoot(async root => {
      __setPlatformProfileBaseDirForTests(root);
      const source = path.join(root, 'browser-data');
      const target = path.join(root, 'browser-data-indeed');
      await writeFiles(source, { Cookies: 'first-copy' });
      // A target without a marker is a half-finished earlier attempt.
      await writeFiles(target, { 'half-copied.txt': 'leftover from an interrupted seed' });

      const seeded = await ensurePlatformProfile('indeed');
      assert(seeded === target, `ensure returned ${seeded}, expected ${target}`);
      assert(
        await fs.readFile(path.join(target, 'Cookies'), 'utf8') === 'first-copy',
        'the interrupted target was not replaced by a fresh copy',
      );
      assert(!(await exists(path.join(target, 'half-copied.txt'))), 'the unmarked leftover file should be gone');

      // A marked target is left alone: no re-copy even though the source moved on.
      await writeFiles(source, { Cookies: 'second-copy' });
      await writeFiles(target, { 'indeed-only.txt': 'keep me' });
      const again = await ensurePlatformProfile('indeed');
      assert(again === target, `ensure returned ${again} on the second call`);
      assert(
        await fs.readFile(path.join(target, 'Cookies'), 'utf8') === 'first-copy',
        'a marked target must not be re-seeded',
      );
      assert(
        await fs.readFile(path.join(target, 'indeed-only.txt'), 'utf8') === 'keep me',
        'a marked target must keep the data Indeed has added since seeding',
      );

      const diagnostics = getPlatformProfileDiagnostics();
      assert(
        diagnostics.indeed?.dir === target && diagnostics.indeed.seeded === true,
        `diagnostics should report the seeded indeed folder, got ${JSON.stringify(diagnostics.indeed)}`,
      );
      assert(diagnostics.shared?.seeded === null, 'the shared folder is never "seeded" — null, not false');
      assert(diagnostics.indeed.reservation === null, 'an idle indeed folder reports no reservation');
      assert(
        diagnostics.indeed.lock?.queueDepth === 0 && diagnostics.indeed.lock?.active === null,
        `an idle indeed lock should report no holder, got ${JSON.stringify(diagnostics.indeed.lock)}`,
      );
    }),
  },
  {
    name: 'platform profiles: seeding inside the Indeed lock works, and a held shared lock gives busy instead of a deadlock',
    run: () => withTempRoot(async root => {
      __setPlatformProfileBaseDirForTests(root);
      const source = path.join(root, 'browser-data');
      const target = path.join(root, 'browser-data-indeed');
      await writeFiles(source, { Cookies: 'from-shared' });

      // An Indeed login holds the Indeed lock and then opens its window, which
      // seeds on first use. That must neither throw as reentrant nor wait.
      const seeded = await withProfileLock('indeed', () => ensurePlatformProfile('indeed'), null, 'test indeed login');
      assert(seeded === target, `seed inside the Indeed lock returned ${seeded}`);

      // Unseed, then hold the shared lock (the browser phase) while an Indeed
      // holder asks for a seed: it must give up as busy, not wait forever.
      await fs.rm(target, { recursive: true, force: true });
      let releaseShared;
      const sharedHeld = new Promise(resolve => { releaseShared = resolve; });
      let sharedAcquired;
      const sharedIsHeld = new Promise(resolve => { sharedAcquired = resolve; });
      const holder = withProfileLock('shared', async () => { sharedAcquired(); await sharedHeld; }, null, 'test browser phase');
      await sharedIsHeld;
      const startedAt = Date.now();
      let code = null;
      try {
        await withProfileLock('indeed', () => ensurePlatformProfile('indeed'), null, 'test indeed login');
      } catch (error) {
        code = error?.code;
      }
      releaseShared();
      await holder;
      assert(code === 'profile-seed-busy', `expected profile-seed-busy while the shared lock was held, got ${code}`);
      assert(Date.now() - startedAt < 15_000, 'the busy answer must come after a bounded wait');
      assert(!(await exists(path.join(target, PLATFORM_PROFILE_SEED_MARKER))), 'no seed may happen while the shared lock is held elsewhere');
    }),
  },
  {
    name: 'platform profiles: a missing source still seeds an empty marked folder',
    run: () => withTempRoot(async root => {
      __setPlatformProfileBaseDirForTests(root);
      const dir = await ensurePlatformProfile('indeed');
      assert(dir === path.join(root, 'browser-data-indeed'), `ensure returned ${dir}`);
      assert(
        JSON.stringify(await fs.readdir(dir)) === JSON.stringify([PLATFORM_PROFILE_SEED_MARKER]),
        `a missing source should seed only the marker, got ${(await fs.readdir(dir)).join(',')}`,
      );
      const marker = await readJson(path.join(dir, PLATFORM_PROFILE_SEED_MARKER));
      assert(Array.isArray(marker.skipped) && marker.skipped.length === 0, 'no entries are skipped for an empty source');
    }),
  },
];
const lifecycleTests = [
  {
    name: 'platform profiles: a failed seed removes its temp folder and leaves the marked target untouched',
    run: () => withTempRoot(async root => {
      const source = path.join(root, 'browser-data');
      const target = path.join(root, 'browser-data-indeed');
      await writeFiles(source, { Cookies: 'copy-me' });
      // A target that IS marked is never replaced, so the final rename fails
      // (renaming onto a non-empty folder) — the copy itself already succeeded.
      await writeFiles(target, { [PLATFORM_PROFILE_SEED_MARKER]: '{"seededAt":1}' });

      const error = await expectThrow(
        () => seedPlatformProfileDir({ sourceDir: source, targetDir: target }),
        'seeding onto a marked target should fail rather than silently replace it',
      );
      assert(!!error, 'the failed seed threw an error');

      const siblings = await fs.readdir(root);
      assert(
        !siblings.some(name => name.includes('.seeding-')),
        `the temp copy should be removed on failure, found ${siblings.join(',')}`,
      );
      assert(
        await fs.readFile(path.join(target, PLATFORM_PROFILE_SEED_MARKER), 'utf8') === '{"seededAt":1}',
        'the marked target should be left as it was',
      );
    }),
  },
  {
    name: 'platform profiles: indeed and shared locks do not block each other, two indeed holders serialize',
    run: async () => {
      const events = [];
      let releaseShared;
      const sharedGate = new Promise(resolve => { releaseShared = resolve; });
      const sharedTask = withProfileLock('shared', async () => {
        events.push('shared:start');
        await sharedGate;
        events.push('shared:end');
      }, null, 'platform-profiles-test');
      await sleep(50);
      assert(events.length === 1, `the shared holder should be running, got ${events.join(',')}`);

      // The indeed lock is a different queue: it must not wait for shared.
      await withProfileLock('indeed', async () => { events.push('indeed:start'); }, null, 'platform-profiles-test');
      assert(!events.includes('shared:end'), 'indeed work must run while the shared holder is still holding');
      assert(events.includes('indeed:start'), 'indeed work did not run');
      releaseShared();
      await sharedTask;
      assert(events[events.length - 1] === 'shared:end', `shared did not finish: ${events.join(',')}`);

      // withAllProfileLocks takes shared then indeed and releases both.
      let allRan = false;
      await withAllProfileLocks(async () => { allRan = true; }, null, 'platform-profiles-test');
      assert(allRan, 'withAllProfileLocks did not run its function');

      // Two indeed holders run one after another, never interleaved.
      const order = [];
      const first = withProfileLock('indeed', async () => {
        order.push('a:start');
        await sleep(50);
        order.push('a:end');
      }, null, 'platform-profiles-test');
      const second = withProfileLock('indeed', async () => {
        order.push('b:start');
        order.push('b:end');
      }, null, 'platform-profiles-test');
      await Promise.all([first, second]);
      assert(
        JSON.stringify(order) === JSON.stringify(['a:start', 'a:end', 'b:start', 'b:end']),
        `indeed holders interleaved: ${order.join(',')}`,
      );
    },
  },
  {
    name: 'platform profiles: indeed reservations refuse a second holder, are independent of shared, and ignore stale releases',
    run: () => withTempRoot(async () => {
      const releaseIndeed = reserveProfile('indeed', 'indeed-test-window');
      assert(
        getProfileReservationInfo('indeed')?.reason === 'indeed-test-window',
        'the indeed slot should be reserved',
      );
      const refusal = await expectThrow(
        () => reserveProfile('indeed', 'indeed-second-window'),
        'a second indeed reservation should be refused',
      );
      assert(/already reserved/i.test(refusal.message), `unexpected refusal message: ${refusal.message}`);

      // The shared slot is a separate object: holding indeed leaves shared free.
      assert(getProfileReservationInfo('shared') === null, 'indeed must not reserve the shared slot');
      const releaseShared = reserveProfile('shared', 'shared-test-window');
      assert(
        getProfileReservationInfo('indeed')?.reason === 'indeed-test-window',
        'a shared reservation must not disturb the indeed slot',
      );
      releaseShared();

      // A stale release token must not clear a newer reservation.
      releaseIndeed();
      assert(getProfileReservationInfo('indeed') === null, 'release should clear the indeed slot');
      const releaseNew = reserveProfile('indeed', 'indeed-newer-window');
      releaseIndeed();
      assert(
        getProfileReservationInfo('indeed')?.reason === 'indeed-newer-window',
        'a stale release cleared a newer indeed reservation',
      );
      releaseNew();
      assert(getProfileReservationInfo('indeed') === null, 'the newer reservation should release cleanly');
    }),
  },
  {
    name: 'platform profiles: Indeed auth-cookie read uses its own browser and always releases the slot',
    run: () => withTempRoot(async root => {
      await writeFiles(path.join(root, 'browser-data'), { Cookies: 'seeded' });
      __setPlatformProfileBaseDirForTests(root);

      let launched = null;
      let closed = false;
      __setIndeedCookieReadLauncherForTests(async options => {
        launched = options;
        return {
          async newPage() {
            return {
              async cookies() { return [{ name: 'PPID', value: 'secret', domain: '.indeed.com' }]; },
              async close() {},
            };
          },
          async close() { closed = true; },
          process() { return null; },
        };
      });

      const present = await readPlatformAuthCookieState('indeed');
      assert(present.known === true && present.present === true, `expected known/present, got ${JSON.stringify(present)}`);
      assert(
        launched?.userDataDir === path.join(root, 'browser-data-indeed'),
        `the read must open the Indeed folder, got ${launched?.userDataDir}`,
      );
      assert(launched?.headless === 'new', 'the read should be headless');
      assert(getProfileReservationInfo('indeed') === null, 'the indeed slot must be released after the read');
      await sleep(20);
      assert(closed, 'the short-lived read browser must be closed');

      // No auth cookie → known, but not present.
      __setIndeedCookieReadLauncherForTests(async () => ({
        async newPage() {
          return {
            async cookies() { return [{ name: 'SOMETHING_ELSE', value: 'x', domain: '.indeed.com' }]; },
            async close() {},
          };
        },
        async close() {},
        process() { return null; },
      }));
      const absent = await readPlatformAuthCookieState('indeed');
      assert(absent.known === true && absent.present === false, `expected known/absent, got ${JSON.stringify(absent)}`);

      // Reserved indeed folder → known:false, and the launcher is never called.
      let called = false;
      __setIndeedCookieReadLauncherForTests(async () => {
        called = true;
        return null;
      });
      const release = reserveProfile('indeed', 'indeed-visible-window');
      try {
        const reserved = await readPlatformAuthCookieState('indeed');
        assert(reserved.known === false && reserved.present === false, `expected unknown, got ${JSON.stringify(reserved)}`);
      } finally {
        release();
      }
      assert(!called, 'a reserved indeed folder must not be read through a second browser');

      // A failed launch releases the slot too.
      __setIndeedCookieReadLauncherForTests(async () => { throw new Error('chrome would not start'); });
      const failed = await readPlatformAuthCookieState('indeed');
      assert(failed.known === false && failed.present === false, `expected unknown on failure, got ${JSON.stringify(failed)}`);
      assert(getProfileReservationInfo('indeed') === null, 'a failed read must still release the indeed slot');
    }),
  },
];

// Hold a lock until the returned release() is called; resolves once it is held.
async function holdLock(profileId, label = 'platform-profiles-test holder') {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let acquired;
  const held = new Promise(resolve => { acquired = resolve; });
  const task = withProfileLock(profileId, async () => { acquired(); await gate; }, null, label);
  await held;
  return async () => { release(); await task; };
}

const siteFolderTests = [
  {
    name: 'platform profiles: fixed ids, folder names and the platform mapping callers still use',
    run: async () => {
      assert(
        JSON.stringify(PLATFORM_PROFILE_IDS) === JSON.stringify(['shared', 'indeed', 'ziprecruiter', 'google', 'glassdoor']),
        `unexpected profile ids: ${JSON.stringify(PLATFORM_PROFILE_IDS)}`,
      );
      assert(Object.isFrozen(PLATFORM_PROFILE_IDS), 'PLATFORM_PROFILE_IDS must be frozen');
      assert(
        JSON.stringify(PLATFORM_FOLDER_ORDER) === JSON.stringify(BROWSER_SCRAPE_ORDER),
        `platform folder lock order must match BROWSER_SCRAPE_ORDER, got ${JSON.stringify(PLATFORM_FOLDER_ORDER)}`,
      );
      // Stage 3: logins, login checks, cookie reads and Solve windows open the
      // folder the site's scrape uses. Without a host, the platform's default site.
      for (const platform of ['indeed', 'ziprecruiter', 'google', 'glassdoor']) {
        assert(profileIdForPlatform(platform) === platform, `${platform} should map to its own folder, got ${profileIdForPlatform(platform)}`);
      }
      for (const other of ['linkedin', 'dice', 'facebook', undefined, null, '']) {
        assert(
          profileIdForPlatform(other) === 'shared',
          `${String(other)} should stay on the shared profile, got ${profileIdForPlatform(other)}`,
        );
      }
      // A regional host names its regional folder; the default host (with or
      // without www.) is the plain folder.
      assert(profileIdForPlatform('indeed', 'ca.indeed.com') === 'indeed@ca.indeed.com', 'ca.indeed.com has its own Indeed folder');
      assert(profileIdForPlatform('indeed', 'https://www.indeed.com/jobs?q=x') === 'indeed', 'www.indeed.com is the default Indeed folder');
      assert(profileIdForPlatform('glassdoor', 'www.glassdoor.ca') === 'glassdoor@www.glassdoor.ca', 'www.glassdoor.ca has its own Glassdoor folder');
      assert(profileIdForPlatform('linkedin', 'www.linkedin.com') === 'shared', 'LinkedIn stays on shared whatever the host');
      assert(
        path.basename(platformProfileDirPath('indeed')) === 'browser-data-indeed',
        `unexpected indeed folder: ${platformProfileDirPath('indeed')}`,
      );
      for (const id of ['google', 'ziprecruiter', 'glassdoor']) {
        assert(path.basename(platformProfileDirPath(id)) === `browser-data-${id}`, `unexpected ${id} folder: ${platformProfileDirPath(id)}`);
        assert(path.dirname(platformProfileDirPath(id)) === path.dirname(platformProfileDirPath('shared')), `${id} folder must sit beside browser-data`);
      }
      assert(path.basename(platformProfileDirPath('shared')) === 'browser-data', 'the shared folder stays browser-data');
      assert(path.isAbsolute(platformProfileDirPath('shared')), 'the shared folder path should be absolute');
      const threw = await expectThrow(() => platformProfileDirPath('nope'), 'an unknown profile id should throw');
      assert(/unknown browser profile/i.test(threw.message), `unexpected error: ${threw.message}`);
    },
  },
  {
    name: 'platform profiles: regional site ids, their folders and the default-host fold',
    run: async () => {
      const cases = [
        [['indeed', 'https://ca.indeed.com/jobs?q=x'], 'indeed@ca.indeed.com'],
        [['indeed', 'ca.indeed.com'], 'indeed@ca.indeed.com'],
        [['indeed', 'https://www.indeed.com/jobs'], 'indeed'],
        [['indeed', 'indeed.com'], 'indeed'],
        [['indeed', null], 'indeed'],
        [['glassdoor', 'https://www.glassdoor.ca/Job/x.htm'], 'glassdoor@www.glassdoor.ca'],
        [['glassdoor', 'www.glassdoor.com'], 'glassdoor'],
        [['google', 'https://www.google.com/search?q=x'], 'google'],
        [['ziprecruiter', 'https://www.ziprecruiter.com/jobs-search'], 'ziprecruiter'],
        // A platform without its own folder, or a host of another platform.
        [['linkedin', 'https://www.linkedin.com/jobs'], 'shared'],
        [['dice', null], 'shared'],
        [['indeed', 'https://www.glassdoor.ca/'], 'indeed'],
        [['indeed', 'not a host'], 'indeed'],
      ];
      for (const [[sourceId, host], expected] of cases) {
        const got = profileIdForSite(sourceId, host);
        assert(got === expected, `profileIdForSite(${sourceId}, ${host}) = ${got}, expected ${expected}`);
      }
      assert(normalizeProfileId('indeed@www.indeed.com') === 'indeed', 'the default host is the plain id');
      assert(normalizeProfileId('INDEED@CA.Indeed.com:443') === 'indeed@ca.indeed.com', 'ids are lower case with no port');
      for (const bad of ['indeed@evil.example', 'indeed@../x', 'indeed@', 'linkedin', 'linkedin@www.linkedin.com', 'shared@x.com', '']) {
        await expectThrow(() => normalizeProfileId(bad), `${bad} should not be a valid profile id`);
      }
      assert(profileFolderName('indeed@ca.indeed.com') === 'browser-data-indeed-ca.indeed.com', profileFolderName('indeed@ca.indeed.com'));
      assert(profileFolderName('glassdoor@www.glassdoor.ca') === 'browser-data-glassdoor-www.glassdoor.ca', profileFolderName('glassdoor@www.glassdoor.ca'));
      assert(
        path.basename(platformProfileDirPath('indeed@ca.indeed.com')) === 'browser-data-indeed-ca.indeed.com',
        `unexpected regional folder: ${platformProfileDirPath('indeed@ca.indeed.com')}`,
      );
      // Folder names map back to ids; anything else is not an app folder.
      for (const id of ['shared', 'indeed', 'google', 'indeed@ca.indeed.com', 'glassdoor@www.glassdoor.ca']) {
        assert(profileIdFromFolderName(profileFolderName(id)) === id, `${id} should round-trip through its folder name`);
      }
      for (const name of ['browser-data-other', 'browser-data-indeed-www.indeed.com', 'browser-data-indeed-evil.example', 'browser-data-indeed.seeding-1-2', 'Cookies']) {
        assert(profileIdFromFolderName(name) === null, `${name} must not be read as an app profile folder`);
      }
      assert(isProfileSeedingTempFolderName('browser-data-indeed-ca.indeed.com.seeding-123-456'), 'a regional seeding temp folder is recognised');
      assert(!isProfileSeedingTempFolderName('browser-data-other.seeding-123-456'), 'a foreign folder is never a seeding temp folder');
      assert(profileLabel('indeed@ca.indeed.com') === 'Indeed (ca.indeed.com)', profileLabel('indeed@ca.indeed.com'));
      assert(
        reportBrowserProfileLabel(platformProfileDirPath('indeed@ca.indeed.com'), { 'indeed@ca.indeed.com': platformProfileDirPath('indeed@ca.indeed.com') }) === 'Indeed (ca.indeed.com) profile',
        'the bug report names a regional folder by label',
      );
      assert(ownedProfileIdForDir(platformProfileDirPath('glassdoor@www.glassdoor.ca')) === 'glassdoor@www.glassdoor.ca', 'a regional folder is app-owned');
      assert(ownedProfileIdForDir(path.join(os.tmpdir(), 'browser-data-indeed')) === null, 'a same-named folder elsewhere is not app-owned');
    },
  },
  {
    name: 'platform profiles: lock order is shared, platforms in scrape order, then regional folders sorted',
    run: async () => {
      const sorted = sortProfileIdsForLocking([
        'indeed@uk.indeed.com', 'glassdoor', 'glassdoor@www.glassdoor.ca', 'indeed@ca.indeed.com',
        'google', 'shared', 'indeed', 'ziprecruiter', 'indeed@www.indeed.com', 'bogus',
      ]);
      assert(
        JSON.stringify(sorted) === JSON.stringify([
          'shared', 'indeed', 'ziprecruiter', 'google', 'glassdoor',
          'glassdoor@www.glassdoor.ca', 'indeed@ca.indeed.com', 'indeed@uk.indeed.com',
        ]),
        `unexpected lock order: ${JSON.stringify(sorted)}`,
      );

      // withProfileLocks takes locks in that order whatever order it is given:
      // with glassdoor held elsewhere it holds shared and indeed, and has not
      // yet taken the regional one that sorts after glassdoor.
      const releaseGlassdoor = await holdLock('glassdoor');
      let ran = false;
      const multi = withProfileLocks(['indeed@ca.indeed.com', 'glassdoor', 'indeed', 'shared', 'indeed@www.indeed.com'], async () => { ran = true; }, null, 'multi-lock test');
      await sleep(30);
      assert(!ran, 'the multi-lock call must wait for glassdoor');
      assert(getPlatformProfileLockSnapshot('shared').active?.label === 'multi-lock test', 'shared should be held while waiting for glassdoor');
      assert(getPlatformProfileLockSnapshot('indeed').active?.label === 'multi-lock test', 'indeed should be held while waiting for glassdoor');
      assert(getPlatformProfileLockSnapshot('indeed@ca.indeed.com').active === null, 'the regional lock must not be taken before glassdoor');
      await releaseGlassdoor();
      await multi;
      assert(ran, 'the multi-lock call ran once glassdoor was free');
      for (const id of ['shared', 'indeed', 'glassdoor', 'indeed@ca.indeed.com']) {
        assert(getPlatformProfileLockSnapshot(id).active === null, `${id} must be released after the multi-lock call`);
      }

      // withAllProfileLocks covers every fixed folder and every regional folder
      // that has a lock, so a regional holder makes it wait.
      assert(listKnownProfileIds().includes('indeed@ca.indeed.com'), 'a regional folder with a lock is known');
      const releaseRegional = await holdLock('indeed@ca.indeed.com');
      let allRan = false;
      const all = withAllProfileLocks(async () => { allRan = true; }, null, 'all-locks test');
      await sleep(30);
      assert(!allRan, 'withAllProfileLocks must wait for a held regional folder');
      for (const id of PLATFORM_PROFILE_IDS) {
        assert(getPlatformProfileLockSnapshot(id).active?.label === 'all-locks test', `${id} should already be held by the all-locks call`);
      }
      await releaseRegional();
      await all;
      assert(allRan, 'withAllProfileLocks ran once the regional folder was free');
    },
  },
  {
    name: 'platform profiles: each site folder has its own lock and reservation slot',
    run: async () => {
      const releaseIndeed = await holdLock('indeed');
      const releaseGoogle = await holdLock('google');
      // Different folders never wait on each other.
      const order = [];
      await Promise.all([
        withProfileLock('indeed@ca.indeed.com', async () => { order.push('ca'); }, null, 'independence test'),
        withProfileLock('glassdoor@www.glassdoor.ca', async () => { order.push('gd-ca'); }, null, 'independence test'),
        withProfileLock('ziprecruiter', async () => { order.push('zip'); }, null, 'independence test'),
        withProfileLock('shared', async () => { order.push('shared'); }, null, 'independence test'),
      ]);
      assert(order.length === 4, `every other folder should run while indeed and google are held, got ${order.join(',')}`);
      // The default-host spelling is the same folder, so it waits.
      let defaultHostRan = false;
      const sameFolder = withProfileLock('indeed@www.indeed.com', async () => { defaultHostRan = true; }, null, 'same folder test');
      await sleep(30);
      assert(!defaultHostRan, 'indeed@www.indeed.com is the indeed folder and must wait for its holder');
      await releaseIndeed();
      await sameFolder;
      await releaseGoogle();

      const releaseCa = reserveProfile('indeed@ca.indeed.com', 'regional-window');
      try {
        assert(getProfileReservationInfo('indeed@ca.indeed.com')?.reason === 'regional-window', 'the regional slot should be reserved');
        assert(getProfileReservationInfo('indeed') === null, 'a regional reservation must not reserve the default folder');
        const refusal = await expectThrow(() => reserveProfile('INDEED@ca.indeed.com', 'second'), 'a second reservation of the same folder should be refused');
        assert(/Indeed \(ca\.indeed\.com\) browser profile is already reserved/.test(refusal.message), `unexpected refusal: ${refusal.message}`);
        const releaseGlassdoor = reserveProfile('glassdoor', 'glassdoor-window');
        releaseGlassdoor();
        assert(
          /Indeed \(ca\.indeed\.com\) browser window \(regional-window\)/.test(getProfileReservationBlocker(['indeed', 'indeed@ca.indeed.com']) || ''),
          'the reset blocker names the reserved regional folder',
        );
        assert(getProfileReservationBlocker(['indeed', 'google']) === null, 'free folders give no blocker');
      } finally {
        releaseCa();
      }
      assert(getProfileReservationInfo('indeed@ca.indeed.com') === null, 'the regional slot releases');
      assert(getProfileReservationInfo('not-a-profile') === null, 'an unknown id reads as free, not as an error');
    },
  },
  {
    name: 'platform profiles: a platform folder seeds from browser-data, a regional one from its platform folder when seeded',
    run: () => withTempRoot(async root => {
      __setPlatformProfileBaseDirForTests(root);
      await writeFiles(path.join(root, 'browser-data'), { Cookies: 'from-shared' });

      // The Indeed folder is not seeded yet, so a regional Indeed folder falls
      // back to browser-data.
      assert(await chooseSeedSourceProfileId('indeed@ca.indeed.com') === 'shared', 'an unseeded platform folder is not a seed source');
      assert(await chooseSeedSourceProfileId('google') === 'shared', 'a platform folder seeds from shared');
      assert(await chooseSeedSourceProfileId('shared') === null, 'shared has no seed source');

      const googleDir = await ensurePlatformProfile('google');
      assert(googleDir === path.join(root, 'browser-data-google'), `google seeded at ${googleDir}`);
      assert((await readJson(path.join(googleDir, PLATFORM_PROFILE_SEED_MARKER))).from === 'browser-data', 'google records browser-data as its source');

      const indeedDir = await ensurePlatformProfile('indeed');
      await writeFiles(indeedDir, { Cookies: 'from-indeed' });
      assert(await chooseSeedSourceProfileId('indeed@ca.indeed.com') === 'indeed', 'a seeded Indeed folder is the regional seed source');
      const caDir = await ensurePlatformProfile('indeed@ca.indeed.com');
      assert(caDir === path.join(root, 'browser-data-indeed-ca.indeed.com'), `regional folder at ${caDir}`);
      assert(await fs.readFile(path.join(caDir, 'Cookies'), 'utf8') === 'from-indeed', 'the regional folder copies the Indeed folder');
      const marker = await readJson(path.join(caDir, PLATFORM_PROFILE_SEED_MARKER));
      assert(marker.from === 'browser-data-indeed', `the regional marker should name its source, got ${marker.from}`);

      // A glassdoor.ca folder before glassdoor.com is seeded comes from browser-data.
      const gdCaDir = await ensurePlatformProfile('glassdoor@www.glassdoor.ca');
      assert(await fs.readFile(path.join(gdCaDir, 'Cookies'), 'utf8') === 'from-shared', 'an unseeded platform folder falls back to browser-data');

      assert(
        JSON.stringify(listOnDiskProfileIds(root)) === JSON.stringify(['shared', 'indeed', 'google', 'glassdoor@www.glassdoor.ca', 'indeed@ca.indeed.com']),
        `unexpected on-disk ids: ${JSON.stringify(listOnDiskProfileIds(root))}`,
      );
      const diagnostics = getPlatformProfileDiagnostics();
      assert(diagnostics['indeed@ca.indeed.com']?.seeded === true && diagnostics['indeed@ca.indeed.com'].exists === true,
        `diagnostics should list the seeded regional folder, got ${JSON.stringify(diagnostics['indeed@ca.indeed.com'])}`);
      assert(diagnostics.ziprecruiter?.exists === false && diagnostics.ziprecruiter.seeded === false,
        `a fixed folder not yet created is reported as missing, got ${JSON.stringify(diagnostics.ziprecruiter)}`);
      assert(diagnostics.shared?.seeded === null, 'the shared folder is never seeded');
    }),
  },
  {
    name: 'platform profiles: a regional seed takes only its source folder lock, briefly',
    run: () => withTempRoot(async root => {
      __setPlatformProfileBaseDirForTests(root);
      await writeFiles(path.join(root, 'browser-data'), { Cookies: 'from-shared' });
      await ensurePlatformProfile('indeed');

      // Holding the shared lock does not block a regional Indeed seed: its
      // source is the Indeed folder.
      const releaseShared = await holdLock('shared');
      try {
        const dir = await withProfileLock('indeed@ca.indeed.com', () => ensurePlatformProfile('indeed@ca.indeed.com'), null, 'regional scrape');
        assert(dir === path.join(root, 'browser-data-indeed-ca.indeed.com'), `regional seed returned ${dir}`);
      } finally {
        await releaseShared();
      }

      // Another holder of the Indeed folder makes a regional seed answer busy
      // after a bounded wait, and nothing is copied.
      const releaseIndeed = await holdLock('indeed', 'other Coordinator Indeed scrape');
      const startedAt = Date.now();
      let code = null;
      try {
        await ensurePlatformProfile('indeed@uk.indeed.com');
      } catch (error) {
        code = error?.code;
      } finally {
        await releaseIndeed();
      }
      assert(code === 'profile-seed-busy', `expected profile-seed-busy while the Indeed folder was held, got ${code}`);
      assert(Date.now() - startedAt < 15_000, 'the busy answer must come after a bounded wait');
      assert(!(await exists(path.join(root, 'browser-data-indeed-uk.indeed.com', PLATFORM_PROFILE_SEED_MARKER))), 'no seed while the source is held');

      // A reserved source folder (an open Indeed window) is busy too.
      const releaseWindow = reserveProfile('indeed', 'indeed-visible-window');
      try {
        const error = await expectThrow(() => ensurePlatformProfile('indeed@uk.indeed.com'), 'a reserved source must refuse the seed');
        assert(error.code === 'profile-seed-busy' && /indeed-visible-window/.test(error.message), `unexpected error: ${error.code} ${error.message}`);
      } finally {
        releaseWindow();
      }

      // A caller that already holds the source lock says so and seeds inline.
      const dir = await withProfileLock('indeed', () => ensurePlatformProfile('indeed@uk.indeed.com', { sourceLockHeld: true }), null, 'indeed holder');
      assert(await exists(path.join(dir, PLATFORM_PROFILE_SEED_MARKER)), 'seeding with sourceLockHeld must work inside the source lock');

      // The source is picked before its lock is granted. If the Indeed folder is
      // cleared while the seed waits, the seed answers busy instead of copying
      // a missing folder and marking the copy as done.
      const releaseForClear = await holdLock('indeed', 'clear browser session');
      const pending = ensurePlatformProfile('indeed@au.indeed.com').then(() => null, error => error);
      await sleep(50);
      await fs.rm(path.join(root, 'browser-data-indeed'), { recursive: true, force: true });
      await releaseForClear();
      const changed = await pending;
      assert(changed?.code === 'profile-seed-busy' && /changed while waiting/.test(changed.message),
        `a source cleared while waiting must give busy, got ${changed?.code} ${changed?.message}`);
      assert(!(await exists(path.join(root, 'browser-data-indeed-au.indeed.com', PLATFORM_PROFILE_SEED_MARKER))), 'no seed from a cleared source');

      // Reset Indeed session deletes the regional Indeed folders, so its handler
      // holds every Indeed folder's lock, not only the default one.
      const coreSource = await fs.readFile(new URL('../../shared/electron/ipc/jobs/coreHandlers.js', import.meta.url), 'utf8');
      const resetHandler = coreSource.slice(coreSource.indexOf("handleSafe('reset-platform-session'"), coreSource.indexOf("handleSafe('clear-browser-session'"));
      assert(resetHandler.includes('withProfileLocks(listIndeedProfileIds(), async () => {'),
        'the Indeed reset must lock every Indeed folder it may delete');
    }),
  },
  {
    name: 'platform profiles: clearing the browser session deletes every app folder and leaves others',
    run: async () => {
      const base = path.dirname(platformProfileDirPath('shared'));
      const appFolders = ['browser-data', 'browser-data-indeed', 'browser-data-google', 'browser-data-indeed-ca.indeed.com', 'browser-data-glassdoor-www.glassdoor.ca', 'browser-data-indeed-uk.indeed.com.seeding-1-2'];
      const otherFolders = ['browser-data-other', 'keep-me'];
      try {
        for (const name of [...appFolders, ...otherFolders]) await writeFiles(path.join(base, name), { Cookies: name });

        // A reserved regional folder refuses the clear and nothing is deleted.
        const release = reserveProfile('indeed@ca.indeed.com', 'regional-window');
        let busy = null;
        try {
          await clearBrowserSession();
        } catch (error) {
          busy = error;
        } finally {
          release();
        }
        assert(busy?.code === 'browser-busy', `a reserved regional folder should make the clear busy, got ${busy?.code}`);
        for (const name of appFolders) assert(await exists(path.join(base, name)), `${name} must survive a refused clear`);
        for (const id of ['shared', 'indeed', 'google', 'glassdoor', 'indeed@ca.indeed.com']) {
          assert(getProfileReservationInfo(id) === null, `a refused clear must release ${id}`);
        }

        await clearBrowserSession();
        for (const name of appFolders) assert(!(await exists(path.join(base, name))), `${name} should be deleted by the clear`);
        for (const name of otherFolders) assert(await exists(path.join(base, name)), `${name} is not an app folder and must stay`);
        assert(listOnDiskProfileIds().length === 0, `no app folder should be left, got ${listOnDiskProfileIds().join(',')}`);
      } finally {
        for (const name of [...appFolders, ...otherFolders]) await fs.rm(path.join(base, name), { recursive: true, force: true });
      }
    },
  },
];

// These check the per-country Indeed folders, which need the split setting.
export default indeedSitesSeparateFor([...seedTests, ...lifecycleTests, ...siteFolderTests], [
    "platform profiles: fixed ids, folder names and the platform mapping callers still use",
    "platform profiles: regional site ids, their folders and the default-host fold"
  ]);
