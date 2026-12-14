// Logins, login checks,
// cookie reads and Solve open the browser folder of the site they belong to;
// native (AppleScript) windows take one lock per app bundle; login status and
// the recent-login stamp are kept per folder.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assert, indeedSitesSeparateFor } from './testHelpers.js';
import { __setPlatformProfileBaseDirForTests, getPlatformProfileLockSnapshot, withProfileLock } from '../../shared/electron/ipc/platformProfiles.js';
import { getProfileReservationInfo, reserveProfile } from '../../shared/electron/ipc/stealthBrowser.js';
import {
  readPlatformAuthCookieState,
  formatAuthCookieStates,
  INDEED_WATCHED_COOKIES,
  folderCookieDomains,
  __setProfileCookieReadLauncherForTests,
  withNativeWindowLock,
  getNativeWindowLockSnapshot,
  nativeTabBaselineIds,
  excludeBaselineNativeTabs,
} from '../../shared/electron/ipc/browser/authWindows.js';
import { verifyPlatformLogin } from '../../shared/electron/ipc/accounts.js';
import {
  recordFolderLoginStatus,
  getFolderLoginStatus,
  clearFolderLoginStatus,
  isRegionalLoginFolder,
} from '../../shared/electron/ipc/folderLoginStatus.js';
import {
  indeedLoginConfirmedAt,
  stampIndeedLoginConfirmed,
  forgetIndeedLoginConfirmation,
} from '../../shared/electron/ipc/jobs/state.js';
import { syncIndeedSessionStatusFromScrape } from '../../shared/electron/ipc/jobs/telemetry.js';
import { __resetScrapeSlotsForTests, withScrapeSlot } from '../../shared/electron/ipc/scrapeSlots.js';
import {
  solveSiteFor,
  createSolveSiteRunner,
  groupRowsBySite,
  mergeDescriptionRetryResults,
  readFolderWhenFree,
} from '../../apps/job-search/electron/ipc/jobs/solveSiteFolder.js';

const tick = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));

async function withTempRoot(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-site-folder-logins-'));
  try {
    await fs.mkdir(path.join(root, 'browser-data'), { recursive: true });
    await fs.writeFile(path.join(root, 'browser-data', 'Cookies'), 'shared');
    __setPlatformProfileBaseDirForTests(root);
    return await run(root);
  } finally {
    __setPlatformProfileBaseDirForTests(null);
    __setProfileCookieReadLauncherForTests(null);
    await fs.rm(root, { recursive: true, force: true });
  }
}

// A fake short-lived Chrome: records the folder it was opened on and answers
// cookies and page reads from fixed data.
function fakeFolderBrowser({ cookies = [], page = null } = {}) {
  const launches = [];
  const cookieUrls = [];
  const launcher = async (options) => {
    launches.push(options);
    return {
      async newPage() {
        return {
          async cookies(...urls) { cookieUrls.push(urls); return cookies; },
          async close() {},
          ...(page || {}),
        };
      },
      async close() {},
      process() { return null; },
    };
  };
  return { launcher, launches, cookieUrls };
}

const tests = [
  {
    name: 'indeed diagnostics: formatter lists presence and expiry per cookie, never a value',
    run: async () => {
      const now = 1_000_000_000_000;
      const at = (s) => now / 1000 + s;
      const out = formatAuthCookieStates([
        { name: 'PPID', value: 'SECRET-PPID', expires: at(30 * 60) },
        { name: '__Secure-PassportAuthProxy-RefreshToken', value: 'SECRET-RT', expires: at(400 * 86400) },
        { name: 'SHOE', value: 'SECRET-SHOE', expires: at(5 * 3600) },
        { name: 'SOCK', value: 'SECRET-SOCK', expires: -1, session: true },
      ], INDEED_WATCHED_COOKIES, now);
      assert(out.length === 6, JSON.stringify(out));
      assert(out[0] === 'PPID: present, expires in 30m', out[0]);
      assert(out[1] === '__Secure-PassportAuthProxy-BearerToken: absent', out[1]);
      assert(out[2] === '__Secure-PassportAuthProxy-RefreshToken: present, expires in 400d', out[2]);
      assert(out[3] === '__Secure-PassportAuthProxy-OauthExpires: absent', out[3]);
      assert(out[4] === 'SHOE: present, expires in 5h', out[4]);
      assert(out[5] === 'SOCK: present, session cookie', out[5]);
      assert(!JSON.stringify(out).includes('SECRET'), 'a cookie value leaked');
    },
  },
  {
    name: 'indeed sign-in: trace carries authCookies; a renewable session without PPID is inconclusive',
    run: () => withTempRoot(async () => {
      const soon = Date.now() / 1000 + 600;
      const withPpid = fakeFolderBrowser({ cookies: [{ name: 'PPID', value: 'SECRET', domain: '.indeed.com', expires: soon }] });
      __setProfileCookieReadLauncherForTests(withPpid.launcher);
      const yes = await verifyPlatformLogin('indeed');
      assert(yes.connected === true, JSON.stringify(yes));
      assert(Array.isArray(yes.trace.authCookies) && yes.trace.authCookies.length === 6, JSON.stringify(yes.trace));
      assert(/^PPID: present, expires in \d+m$/.test(yes.trace.authCookies[0]), yes.trace.authCookies[0]);
      assert(!JSON.stringify(yes).includes('SECRET'), 'value leaked');
      const none = fakeFolderBrowser({ cookies: [] });
      __setProfileCookieReadLauncherForTests(none.launcher);
      const no = await verifyPlatformLogin('indeed');
      assert(no.connected === false && !no.inconclusive, JSON.stringify(no));
      assert(no.trace.authCookies[0] === 'PPID: absent', JSON.stringify(no.trace));
      const renewing = fakeFolderBrowser({ cookies: [{ name: '__Secure-PassportAuthProxy-RefreshToken', value: 'SECRET', domain: '.indeed.com', expires: soon + 86400 }] });
      __setProfileCookieReadLauncherForTests(renewing.launcher);
      const maybe = await verifyPlatformLogin('indeed');
      assert(maybe.connected === false && maybe.inconclusive === true, JSON.stringify(maybe));
      assert(!JSON.stringify(maybe).includes('SECRET'), 'value leaked');
    }),
  },
  {
    name: 'site folders: a Solve picks the folder of the site it shows; sign-in hosts never name a folder',
    run: async () => {
      const www = solveSiteFor('indeed', 'https://www.indeed.com/jobs?q=x');
      assert(www.host === 'www.indeed.com' && www.profileId === 'indeed', JSON.stringify(www));
      const ca = solveSiteFor('indeed', 'https://ca.indeed.com/jobs?q=x');
      assert(ca.host === 'ca.indeed.com' && ca.profileId === 'indeed@ca.indeed.com', JSON.stringify(ca));
      const secure = solveSiteFor('indeed', 'https://secure.indeed.com/auth');
      assert(secure.profileId === 'indeed', `a sign-in host falls back to the default folder, got ${JSON.stringify(secure)}`);
      // An Indeed Continue passes the challenge URL, then the owed walk's host:
      // a ca.indeed.com walk challenged on secure.indeed.com keeps its folder.
      const caViaSignIn = solveSiteFor('indeed', 'https://secure.indeed.com/auth', 'ca.indeed.com');
      assert(caViaSignIn.profileId === 'indeed@ca.indeed.com', `the owed site decides after a sign-in host, got ${JSON.stringify(caViaSignIn)}`);
      assert(solveSiteFor('indeed', 'https://ca.indeed.com/jobs?q=x', 'www.indeed.com').profileId === 'indeed@ca.indeed.com',
        'a challenge on a search site wins over the owed walk');
      assert(solveSiteFor('indeed', null, 'ca.indeed.com').profileId === 'indeed@ca.indeed.com', 'no challenge URL: the owed site');
      const continueSource = await fs.readFile(new URL('../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js', import.meta.url), 'utf8');
      assert(continueSource.includes("return solveSiteFor('indeed', challengeAt || null, owedHost);"),
        'the Indeed Continue falls back to the owed site when the challenge is on a sign-in host');
      const gdCa = solveSiteFor('glassdoor', 'https://www.glassdoor.ca/Job/jobs.htm');
      assert(gdCa.profileId === 'glassdoor@www.glassdoor.ca', JSON.stringify(gdCa));
      assert(solveSiteFor('ziprecruiter', 'https://www.ziprecruiter.com/jobs').profileId === 'ziprecruiter');
      assert(solveSiteFor('google', 'https://www.google.com/search?q=x').profileId === 'google');
      assert(solveSiteFor('linkedin', 'https://www.linkedin.com/jobs').profileId === 'shared', 'LinkedIn stays on shared');
      assert(solveSiteFor('dice', 'https://www.dice.com/jobs').profileId === 'shared', 'Dice stays on shared');
      assert(solveSiteFor('indeed').profileId === 'indeed', 'no URL is the default site');
    },
  },
  {
    name: 'site folders: description retry rows split by site and merge back without losing a stopped site',
    run: () => {
      const rows = [
        { key: 'a', location: 'Toronto, ON' },
        { key: 'b', location: 'Austin, TX' },
        { key: 'c', location: 'Ottawa, ON' },
      ];
      const hostOf = row => (/, ON$/.test(row.location) ? 'ca.indeed.com' : 'www.indeed.com');
      const groups = groupRowsBySite(rows, hostOf);
      assert(groups.length === 2 && groups[0].host === 'ca.indeed.com' && groups[0].rows.map(r => r.key).join() === 'a,c'
        && groups[1].host === 'www.indeed.com' && groups[1].rows.map(r => r.key).join() === 'b', JSON.stringify(groups));
      const merged = mergeDescriptionRetryResults(groups, [
        { jobs: [{ key: 'a', ok: true }, { key: 'c' }], attempted: 2, recovered: 1, remaining: 1, unavailable: [{ key: 'x' }], challengeReason: null },
        null,
      ]);
      assert(merged.jobs.map(r => r.key).join() === 'a,c,b', 'a stopped site gives its rows back unchanged');
      assert(merged.attempted === 2 && merged.recovered === 1 && merged.remaining === 2, JSON.stringify(merged));
      assert(merged.unavailable.length === 1 && merged.challengeReason === null);
      const blocked = mergeDescriptionRetryResults(groups, [
        { jobs: [], attempted: 1, recovered: 0, remaining: 2, challengeReason: 'cloudflare' },
        { jobs: [], attempted: 1, recovered: 0, remaining: 1, challengeReason: 'captcha' },
      ]);
      assert(blocked.challengeReason === 'cloudflare', 'the first challenge reason is kept');
    },
  },
  {
    name: 'site folders: a Solve waits for the site another run scrapes, then opens that site\'s folder under its lock',
    run: async () => {
      __resetScrapeSlotsForTests();
      const beats = [];
      const folderCalls = [];
      const runner = createSolveSiteRunner({
        nodeId: 'coord-b',
        jobRunId: 'run-b',
        emitProgress: beat => beats.push(beat),
        prepareFolder: async (profileId) => { folderCalls.push(`prepare:${profileId}`); return `/folders/${profileId}`; },
        withFolderLock: async (profileId, fn) => { folderCalls.push(`lock:${profileId}`); return fn(); },
      });
      let release;
      const holder = withScrapeSlot('glassdoor@www.glassdoor.com', () => new Promise(resolve => { release = resolve; }), {
        owner: { nodeId: 'coord-a', runId: 'run-a', kind: 'coordinator' },
      });
      await tick();
      let ran = null;
      const solve = runner({ sourceId: 'glassdoor', host: 'www.glassdoor.com', url: 'https://www.glassdoor.com/Job/x', label: 'job source resolve:glassdoor' },
        async (folder) => { ran = folder; return 'resolved'; });
      await tick();
      assert(ran === null, 'the Solve does not open while another Coordinator scrapes the site');
      assert(beats[0]?.status === 'queued' && beats[0]?.siteWait?.site === 'www.glassdoor.com'
        && /another Coordinator/.test(beats[0]?.detail || ''), `wait beat: ${JSON.stringify(beats[0])}`);
      release();
      await holder;
      assert(await solve === 'resolved');
      assert(ran?.profileId === 'glassdoor' && ran?.userDataDir === '/folders/glassdoor', JSON.stringify(ran));
      assert(folderCalls.join() === 'prepare:glassdoor,lock:glassdoor', `site slot, then seed, then folder lock: ${folderCalls.join()}`);
      assert(beats.some(beat => beat.status === 'searching'), 'the grant ends the wait with a searching beat');

      // A different site of the same platform never waits on it.
      let releaseWww;
      const wwwHolder = withScrapeSlot('indeed@www.indeed.com', () => new Promise(resolve => { releaseWww = resolve; }));
      await tick();
      const caFolder = await runner({ sourceId: 'indeed', host: 'ca.indeed.com' }, async folder => folder.profileId);
      assert(caFolder === 'indeed@ca.indeed.com', 'ca.indeed.com runs while www.indeed.com is held, in its own folder');
      releaseWww();
      await wwwHolder;

      // Stopped while waiting: nothing opens, the runner answers null.
      const controller = new AbortController();
      const stopRunner = createSolveSiteRunner({
        signal: controller.signal,
        prepareFolder: async () => '/x',
        withFolderLock: async (_id, fn) => fn(),
      });
      let releaseZip;
      const zipHolder = withScrapeSlot('ziprecruiter@www.ziprecruiter.com', () => new Promise(resolve => { releaseZip = resolve; }));
      await tick();
      let opened = false;
      const stopped = stopRunner({ sourceId: 'ziprecruiter', host: 'www.ziprecruiter.com' }, async () => { opened = true; });
      await tick();
      controller.abort();
      assert(await stopped === null && !opened, 'a Solve stopped while waiting opens nothing');
      releaseZip();
      await zipHolder;

      // Stopped AFTER the window opened: the window's own abort is the caller's
      // (the IPC failure it always was), never "nothing started".
      const lateController = new AbortController();
      const lateRunner = createSolveSiteRunner({
        signal: lateController.signal,
        prepareFolder: async () => '/x',
        withFolderLock: async (_id, fn) => fn(),
      });
      let lateError = null;
      await lateRunner({ sourceId: 'ziprecruiter', host: 'www.ziprecruiter.com' }, async () => {
        lateController.abort();
        throw Object.assign(new Error('Captcha window cancelled'), { name: 'AbortError' });
      }).catch((error) => { lateError = error; });
      assert(lateError?.message === 'Captcha window cancelled', `a started Solve's abort propagates, got ${lateError}`);
    },
  },
  {
    name: 'native windows: one at a time per app bundle, different bundles at once',
    run: async () => {
      const order = [];
      let releaseFirst;
      const first = withNativeWindowLock('/Applications/Google Chrome.app', async () => {
        order.push('chrome-1:start');
        await new Promise(resolve => { releaseFirst = resolve; });
        order.push('chrome-1:end');
      }, null, 'test native 1');
      await tick();
      const second = withNativeWindowLock('/Applications/Google Chrome.app', async () => { order.push('chrome-2'); }, null, 'test native 2');
      const other = withNativeWindowLock('/Applications/Google Chrome for Testing.app', async () => { order.push('cft'); }, null, 'test native 3');
      await other;
      await tick();
      const snapshot = getNativeWindowLockSnapshot();
      assert(snapshot.some(entry => entry.appTarget === '/Applications/Google Chrome.app' && entry.queueDepth === 2),
        `the bug report sees the held bundle and its waiter: ${JSON.stringify(snapshot)}`);
      assert(order.join() === 'chrome-1:start,cft', `another bundle is not blocked: ${order.join()}`);
      releaseFirst();
      await Promise.all([first, second]);
      assert(order.join() === 'chrome-1:start,cft,chrome-1:end,chrome-2', `the same bundle waits its turn: ${order.join()}`);
    },
  },
  {
    name: 'native windows: tabs open before the window launched are never its tab',
    run: () => {
      const before = [
        { tabId: '11', url: 'https://www.indeed.com/jobs?q=scrape' },
        { tabId: '12', url: 'https://mail.example.com/' },
      ];
      const baseline = nativeTabBaselineIds(before);
      assert(baseline instanceof Set && baseline.size === 2);
      const after = [
        ...before,
        { tabId: '40', url: 'https://ca.indeed.com/jobs?q=check' },
        { tabId: null, url: 'https://www.indeed.com/old-build-tab' },
        { url: '', title: '', error: 'osascript failed' },
      ];
      const kept = excludeBaselineNativeTabs(after, baseline);
      assert(kept.length === 3 && !kept.some(tab => tab.tabId === '11' || tab.tabId === '12'),
        `another folder's scrape tab is dropped: ${JSON.stringify(kept)}`);
      assert(kept.some(tab => tab.tabId === null), 'a tab without an id cannot be told apart and is kept');
      assert(kept.some(tab => tab.error), 'an inventory error is kept for the poll diagnostics');
      assert(nativeTabBaselineIds([{ error: 'denied' }]) === null, 'an unreadable baseline excludes nothing');
      assert(excludeBaselineNativeTabs(after, null).length === after.length);
    },
  },
  {
    name: 'site folders: a cookie read opens the site\'s own folder; a regional folder starts with the platform\'s session',
    run: () => withTempRoot(async (root) => {
      const { launcher, launches } = fakeFolderBrowser({ cookies: [{ name: 'at', value: 'token', domain: '.glassdoor.com' }] });
      __setProfileCookieReadLauncherForTests(launcher);
      const glassdoor = await readPlatformAuthCookieState('glassdoor');
      assert(glassdoor.known === true && glassdoor.present === true, JSON.stringify(glassdoor));
      assert(launches[0]?.userDataDir === path.join(root, 'browser-data-glassdoor'), `opened ${launches[0]?.userDataDir}`);
      assert(getProfileReservationInfo('glassdoor') === null, 'the folder is released after the read');

      // Indeed's default folder has a session; a ca.indeed.com read seeds the
      // regional copy from it, so the first scrape there starts signed in.
      await fs.mkdir(path.join(root, 'browser-data-indeed'), { recursive: true });
      await fs.writeFile(path.join(root, 'browser-data-indeed', 'Cookies'), 'indeed-session');
      await fs.writeFile(path.join(root, 'browser-data-indeed', '.ic-profile-seed.json'), '{}');
      const ppid = fakeFolderBrowser({ cookies: [{ name: 'PPID', value: 'p', domain: '.indeed.com' }] });
      __setProfileCookieReadLauncherForTests(ppid.launcher);
      const ca = await readPlatformAuthCookieState('indeed', { host: 'ca.indeed.com' });
      assert(ca.known && ca.present, JSON.stringify(ca));
      const caDir = path.join(root, 'browser-data-indeed-ca.indeed.com');
      assert(ppid.launches[0]?.userDataDir === caDir, `opened ${ppid.launches[0]?.userDataDir}`);
      // The regional folder's own host is read too (a host-only cookie there is
      // not returned for indeed.com).
      assert(ppid.cookieUrls[0]?.includes('https://ca.indeed.com') && ppid.cookieUrls[0]?.includes('https://indeed.com'),
        `regional cookie read urls: ${JSON.stringify(ppid.cookieUrls[0])}`);
      assert(await fs.readFile(path.join(caDir, 'Cookies'), 'utf8') === 'indeed-session', 'the regional folder is a copy of Indeed\'s session');

      // A folder in use by another window reads as unknown, never as logged out.
      const release = reserveProfile('indeed@ca.indeed.com', 'test-window');
      try {
        const busy = await readPlatformAuthCookieState('indeed', { host: 'ca.indeed.com' });
        assert(busy.known === false, JSON.stringify(busy));
      } finally {
        release();
      }
    }),
  },
  {
    name: 'site folders: a login check of a platform with its own folder reads that folder, not the shared browser',
    run: () => withTempRoot(async (root) => {
      const html = '<html><head><title>Google Account</title></head><body>Welcome, Manage your Google Account</body></html>';
      const { launcher, launches } = fakeFolderBrowser({
        page: {
          async setUserAgent() {}, async setViewport() {}, async setExtraHTTPHeaders() {},
          setDefaultNavigationTimeout() {},
          async goto() { return { status: () => 200 }; },
          url() { return 'https://myaccount.google.com/'; },
          async content() { return html; },
        },
      });
      __setProfileCookieReadLauncherForTests(launcher);
      const verdict = await verifyPlatformLogin('google');
      assert(launches.length === 1 && launches[0].userDataDir === path.join(root, 'browser-data-google'),
        `the check opened ${launches[0]?.userDataDir}`);
      assert(verdict.connected === true, `verdict: ${JSON.stringify(verdict)}`);
      assert(getProfileReservationInfo('google') === null, 'the folder is released after the check');

      // Busy folder: inconclusive, prior status kept.
      const release = reserveProfile('google', 'test-window');
      try {
        const busy = await verifyPlatformLogin('google');
        assert(busy.connected === false && busy.inconclusive === true, JSON.stringify(busy));
      } finally {
        release();
      }
    }),
  },
  {
    name: 'site folders: a regional folder\'s login status and login stamp are its own',
    run: async () => {
      clearFolderLoginStatus();
      forgetIndeedLoginConfirmation('test start');
      assert(isRegionalLoginFolder('indeed@ca.indeed.com') && !isRegionalLoginFolder('indeed') && !isRegionalLoginFolder('shared'));
      assert(recordFolderLoginStatus('indeed', { connected: false }) === false, 'a default folder reports through the platform status');

      await syncIndeedSessionStatusFromScrape(null, { code: 'needs-login', evidence: 'ca folder signed out' }, { profileId: 'indeed@ca.indeed.com' });
      const status = getFolderLoginStatus('indeed@ca.indeed.com');
      assert(status?.connected === false && status.host === 'ca.indeed.com' && /signed out/.test(status.reason), JSON.stringify(status));
      assert(getFolderLoginStatus('indeed') === null);

      await syncIndeedSessionStatusFromScrape({ preflightStatus: 'authenticated', hasPPID: true }, null, { profileId: 'indeed@ca.indeed.com' });
      assert(getFolderLoginStatus('indeed@ca.indeed.com')?.connected === true, 'an authenticated preflight marks only that folder signed in');

      stampIndeedLoginConfirmed('indeed', 1000);
      stampIndeedLoginConfirmed('indeed@ca.indeed.com', 2000);
      assert(indeedLoginConfirmedAt('indeed') === 1000 && indeedLoginConfirmedAt('indeed@ca.indeed.com') === 2000);
      assert(indeedLoginConfirmedAt('indeed@uk.indeed.com') === 0, 'a folder nobody signed in to has no stamp');
      forgetIndeedLoginConfirmation('ca folder lost its session', 'indeed@ca.indeed.com');
      assert(indeedLoginConfirmedAt('indeed@ca.indeed.com') === 0 && indeedLoginConfirmedAt('indeed') === 1000,
        'forgetting one folder keeps the other');
      forgetIndeedLoginConfirmation('reset');
      assert(indeedLoginConfirmedAt('indeed') === 0, 'a reset forgets every folder');
      clearFolderLoginStatus({ platformId: 'indeed' });
      assert(getFolderLoginStatus('indeed@ca.indeed.com') === null);
    },
  },
  {
    name: 'site folders: Auto-Solve\'s cookie read never takes a folder from a walk that holds its lock, and never waits for it',
    run: () => withTempRoot(async (root) => {
      await fs.mkdir(path.join(root, 'browser-data-indeed'), { recursive: true });
      await fs.writeFile(path.join(root, 'browser-data-indeed', 'Cookies'), 'indeed-session');
      await fs.writeFile(path.join(root, 'browser-data-indeed', '.ic-profile-seed.json'), '{}');
      const ppid = fakeFolderBrowser({ cookies: [{ name: 'PPID', value: 'p', domain: '.indeed.com' }] });
      __setProfileCookieReadLauncherForTests(ppid.launcher);
      const autoSolveRead = () => readFolderWhenFree({
        profileId: 'indeed',
        read: () => readPlatformAuthCookieState('indeed', { profileId: 'indeed', host: 'www.indeed.com' }),
        getLockSnapshot: getPlatformProfileLockSnapshot,
        withFolderLock: withProfileLock,
        label: 'test auto-solve cookie read',
      });

      // Another Coordinator's walk holds the folder lock and has not reserved
      // the folder yet (pre-launch work). The read must not launch or reserve.
      let releaseWalk;
      let walkReserveError = null;
      const walk = withProfileLock('indeed', async () => {
        await new Promise(resolve => { releaseWalk = resolve; });
        try {
          reserveProfile('indeed', 'indeed-browser-scrape')();
        } catch (error) {
          walkReserveError = error;
        }
      }, null, 'test walk');
      await tick();
      const startedAt = Date.now();
      const busy = await autoSolveRead();
      assert(busy.known === false && busy.folderBusy === true, `a held folder reads as not known: ${JSON.stringify(busy)}`);
      assert(Date.now() - startedAt < 200, 'the read answered at once instead of waiting out the walk');
      assert(ppid.launches.length === 0 && getProfileReservationInfo('indeed') === null, 'nothing was launched or reserved');
      // A caller queued behind the walk also makes the read answer at once.
      const queued = withProfileLock('indeed', async () => {}, null, 'test queued');
      const busyQueued = await autoSolveRead();
      assert(busyQueued.folderBusy === true, 'a queued folder reads as not known');
      releaseWalk();
      await walk;
      await queued;
      assert(walkReserveError === null, `the walk kept its folder: ${walkReserveError?.message}`);

      // Free folder: the read runs under the folder lock.
      let heldDuringRead = null;
      const free = await readFolderWhenFree({
        profileId: 'indeed',
        read: async () => {
          heldDuringRead = getPlatformProfileLockSnapshot('indeed').active?.label || null;
          return readPlatformAuthCookieState('indeed', { profileId: 'indeed' });
        },
        getLockSnapshot: getPlatformProfileLockSnapshot,
        withFolderLock: withProfileLock,
        label: 'test auto-solve cookie read',
      });
      assert(free.known === true && free.present === true && !free.folderBusy, JSON.stringify(free));
      assert(heldDuringRead === 'test auto-solve cookie read', `the read holds the folder lock: ${heldDuringRead}`);
      assert(getPlatformProfileLockSnapshot('indeed').queueDepth === 0 && getProfileReservationInfo('indeed') === null, 'lock and folder released');
      // A failing read is "not known", never a throw.
      const failed = await readFolderWhenFree({
        profileId: 'indeed', read: async () => { throw new Error('boom'); },
        getLockSnapshot: getPlatformProfileLockSnapshot, withFolderLock: withProfileLock,
      });
      assert(failed.known === false && !failed.folderBusy, JSON.stringify(failed));
    }),
  },
  {
    name: 'site folders: a cookie read for a ca.indeed.com walk on the shared Indeed folder also reads ca.indeed.com',
    run: () => withTempRoot(async (root) => {
      // Default mode: every Indeed country site shares the one 'indeed' folder.
      assert(solveSiteFor('indeed', null, 'ca.indeed.com').profileId === 'indeed', 'default mode: ca.indeed.com uses the indeed folder');
      await fs.mkdir(path.join(root, 'browser-data-indeed'), { recursive: true });
      await fs.writeFile(path.join(root, 'browser-data-indeed', 'Cookies'), 'indeed-session');
      await fs.writeFile(path.join(root, 'browser-data-indeed', '.ic-profile-seed.json'), '{}');
      // PPID host-only on ca.indeed.com: returned only when ca.indeed.com is asked for.
      const urlsSeen = [];
      __setProfileCookieReadLauncherForTests(async () => ({
        async newPage() {
          return {
            async cookies(...urls) {
              urlsSeen.push(urls);
              return urls.includes('https://ca.indeed.com') ? [{ name: 'PPID', value: 'p', domain: 'ca.indeed.com' }] : [];
            },
            async close() {},
          };
        },
        async close() {},
        process() { return null; },
      }));
      const site = solveSiteFor('indeed', null, 'ca.indeed.com');
      const state = await readPlatformAuthCookieState('indeed', { profileId: site.profileId, host: site.host });
      assert(state.known && state.present, `a ca.indeed.com session in the shared folder reads as signed in: ${JSON.stringify(state)} ${JSON.stringify(urlsSeen)}`);
      // Without the host the old read missed it (the reason for the fix).
      const withoutHost = await readPlatformAuthCookieState('indeed', { profileId: 'indeed' });
      assert(withoutHost.known && !withoutHost.present, JSON.stringify(withoutHost));
      const domains = ['.indeed.com', 'www.indeed.com', 'secure.indeed.com'];
      assert(folderCookieDomains('indeed', domains, 'www.indeed.com').length === 3, 'a host already listed is not added twice');
      assert(!folderCookieDomains('indeed', domains, 'example.com').includes('example.com'), 'a host of another site is ignored');
      assert(folderCookieDomains('indeed@ca.indeed.com', domains).includes('ca.indeed.com'), 'a regional folder still reads its own host');
      const recovery = await fs.readFile(new URL('../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js', import.meta.url), 'utf8');
      assert(recovery.includes("readPlatformAuthCookieState('indeed', { profileId: indeedContinueSite.profileId, host: indeedContinueSite.host })"),
        'Auto-Solve passes the walk\'s host to the cookie read');
    }),
  },
  {
    name: 'site folders: a Solve of one site never waits for a folder lock held by another site',
    run: async () => {
      let releaseWww;
      const held = withProfileLock('indeed', () => new Promise(resolve => { releaseWww = resolve; }), null, 'test www holder');
      await tick();
      let ran = false;
      await withProfileLock('indeed@ca.indeed.com', async () => { ran = true; }, null, 'test ca Solve');
      assert(ran, 'the ca.indeed.com folder lock is free while www.indeed.com\'s is held');
      releaseWww();
      await held;
    },
  },
];

// These check per-country Indeed sites, which need the split setting.
export default indeedSitesSeparateFor(tests, [
    "site folders: a Solve picks the folder of the site it shows; sign-in hosts never name a folder",
    "site folders: a Solve waits for the site another run scrapes, then opens that site's folder under its lock",
    "site folders: a cookie read opens the site's own folder; a regional folder starts with the platform's session"
  ]);
