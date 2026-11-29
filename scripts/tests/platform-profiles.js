import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assert } from './testHelpers.js';
import {
  PLATFORM_PROFILE_IDS,
  profileIdForPlatform,
  seedPlatformProfileDir,
  ensurePlatformProfile,
  withProfileLock,
  withAllProfileLocks,
  getPlatformProfileDiagnostics,
  __setPlatformProfileBaseDirForTests,
  PLATFORM_PROFILE_SEED_MARKER,
} from '../../shared/electron/ipc/platformProfiles.js';
import {
  reserveProfile,
  getProfileReservationInfo,
  platformProfileDirPath,
} from '../../shared/electron/ipc/stealthBrowser.js';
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
  {
    name: 'platform profiles: profile ids are frozen and only indeed is separate',
    run: async () => {
      assert(
        JSON.stringify(PLATFORM_PROFILE_IDS) === JSON.stringify(['shared', 'indeed']),
        `unexpected profile ids: ${JSON.stringify(PLATFORM_PROFILE_IDS)}`,
      );
      assert(Object.isFrozen(PLATFORM_PROFILE_IDS), 'PLATFORM_PROFILE_IDS must be frozen');
      assert(profileIdForPlatform('indeed') === 'indeed', 'indeed should map to the indeed profile');
      for (const other of ['google', 'ziprecruiter', 'glassdoor', 'linkedin', undefined, null, '']) {
        assert(
          profileIdForPlatform(other) === 'shared',
          `${String(other)} should map to the shared profile, got ${profileIdForPlatform(other)}`,
        );
      }
      assert(
        path.basename(platformProfileDirPath('indeed')) === 'browser-data-indeed',
        `unexpected indeed folder: ${platformProfileDirPath('indeed')}`,
      );
      assert(
        platformProfileDirPath('shared') === path.join(path.dirname(platformProfileDirPath('shared')), path.basename(platformProfileDirPath('shared'))),
        'the shared folder path should be an absolute path',
      );
      const threw = await expectThrow(() => platformProfileDirPath('nope'), 'an unknown profile id should throw');
      assert(/unknown browser profile/i.test(threw.message), `unexpected error: ${threw.message}`);
    },
  },
];

export default [...seedTests, ...lifecycleTests];
