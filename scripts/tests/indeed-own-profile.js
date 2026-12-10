import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { retryIndeedJobDescriptions } from '../../apps/job-search/electron/extractors/indeedBrowser.js';
import { createListingLivenessProbe } from '../../apps/job-board/electron/ipc/listingLivenessProbe.js';
import { __setPlatformProfileBaseDirForTests, seedPlatformProfileDir } from '../../shared/electron/ipc/platformProfiles.js';

const REPO_ROOT = new URL('../../', import.meta.url);

const retryRow = () => ({
  source: 'indeed', title: 'Platform Engineer', company: 'Northwind Labs', location: 'Remote',
  url: 'https://www.indeed.com/viewjob?jk=ownprofile1', jobkey: 'ownprofile1', snippet: '', description: '',
});

function retryRuntime(overrides = {}) {
  const launches = [];
  const page = {
    setExtraHTTPHeaders: async () => {}, evaluateOnNewDocument: async () => {},
    goto: async () => { throw new Error('synthetic navigation failure'); },
  };
  const runtime = {
    getSharedProfileReservationInfo: () => null,
    findSharedProfileChromePath: async () => '/synthetic/chrome',
    reserveSharedProfile: () => () => {},
    launchBrowser: async (options) => { launches.push(options); return {}; },
    createPage: async () => page,
    injectOverlay: async () => {}, updateOverlay: async () => {},
    sleep: async () => {}, closeBrowser: async () => {},
    ...overrides,
  };
  return { runtime, launches };
}

async function withTempRoot(run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-indeed-own-profile-'));
  try { return await run(root); } finally {
    __setPlatformProfileBaseDirForTests(null);
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function probeLockUse(url, extraOptions) {
  const used = [];
  const lockFor = name => async (fn) => { used.push(name); return fn(); };
  const { probe } = createListingLivenessProbe({
    job: { source: 'indeed', title: 'Platform Engineer', company: 'Northwind Labs', location: 'Remote', url },
    visitIndeed: async () => ({ unknown: 'challenge' }),
    visitLinkedIn: async () => ({ unknown: 'challenge' }),
    withProfileLock: lockFor('shared'),
    withIndeedProfileLock: lockFor('indeed'),
    ...extraOptions,
  });
  const result = await probe(url, {});
  return { used, result };
}

function browserSourcesSlice(source) {
  const start = source.indexOf('const runBrowserSourcesInOrder = async () => {');
  const endMarker = 'return { manualResults, indeedResult };';
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, 'runBrowserSourcesInOrder is sliced from its declaration to its return');
  return source.slice(start, end + endMarker.length);
}

export default [
  {
    name: 'indeed own profile: the description retry launches on browser-data-indeed, never the shared folder',
    run: () => withTempRoot(async (root) => {
      __setPlatformProfileBaseDirForTests(root);
      const indeedDir = path.join(root, 'browser-data-indeed');
      const sharedDir = path.join(root, 'browser-data');
      await fs.mkdir(sharedDir, { recursive: true });
      await fs.writeFile(path.join(sharedDir, 'Local State'), '{}');
      await seedPlatformProfileDir({ sourceDir: sharedDir, targetDir: indeedDir });
      const { runtime, launches } = retryRuntime();
      const result = await retryIndeedJobDescriptions([retryRow()], null, null, runtime);
      assert.equal(result.attempted, 1, 'the one low-evidence row was attempted');
      assert.equal(launches.length, 1, 'the browser launched exactly once');
      assert.equal(launches[0].userDataDir, indeedDir, 'Indeed launches on its own folder');
      assert.notEqual(launches[0].userDataDir, sharedDir, 'Indeed never launches on the shared folder');
    }),
  },
  {
    name: 'indeed own profile: a reserved Indeed profile defers the description retry without launching',
    run: async () => {
      const { runtime, launches } = retryRuntime({ getSharedProfileReservationInfo: () => ({ reason: 'indeed-login-window' }) });
      const result = await retryIndeedJobDescriptions([retryRow()], null, null, runtime);
      assert.equal(result.challengeReason, 'shared-profile-reserved');
      assert.equal(result.attempted, 0);
      assert.equal(launches.length, 0, 'a reserved profile is never launched');
    },
  },
  {
    name: 'indeed own profile: the listing probe queues Indeed on its own lock and LinkedIn on the shared one',
    run: async () => {
      const indeed = await probeLockUse('https://www.indeed.com/viewjob?jk=abc123', {});
      assert.deepEqual(indeed.used, ['indeed'], 'an Indeed URL takes only the Indeed lock');
      assert.deepEqual(indeed.result, { unknown: 'challenge' });
      const linkedin = await probeLockUse('https://www.linkedin.com/jobs/view/123', { paceLinkedIn: async () => {} });
      assert.deepEqual(linkedin.used, ['shared'], 'a LinkedIn URL takes only the shared lock');
      assert.deepEqual(linkedin.result, { unknown: 'challenge' });
    },
  },
  {
    name: 'indeed own profile: a description retry named for a regional Indeed folder launches there',
    run: () => withTempRoot(async (root) => {
      __setPlatformProfileBaseDirForTests(root);
      const sharedDir = path.join(root, 'browser-data');
      const indeedDir = path.join(root, 'browser-data-indeed');
      const caDir = path.join(root, 'browser-data-indeed-ca.indeed.com');
      await fs.mkdir(sharedDir, { recursive: true });
      await fs.writeFile(path.join(sharedDir, 'Local State'), '{}');
      await seedPlatformProfileDir({ sourceDir: sharedDir, targetDir: indeedDir });
      await seedPlatformProfileDir({ sourceDir: indeedDir, targetDir: caDir });
      const { runtime, launches } = retryRuntime({ profileId: 'indeed@ca.indeed.com' });
      await retryIndeedJobDescriptions([retryRow()], null, null, runtime);
      assert.equal(launches.length, 1);
      assert.equal(launches[0].userDataDir, caDir, 'the regional folder is the one launched');
    }),
  },
  {
    name: 'indeed own profile: the browser-source phase runs every site group through the site-group runner',
    run: async () => {
      const source = await fs.readFile(new URL('apps/job-search/electron/ipc/jobs/searchHandlers.js', REPO_ROOT), 'utf8');
      const phase = browserSourcesSlice(source);
      for (const needle of [
        'createSiteGroupRunner({', 'withSiteSlotAndFolder(', 'prepareFolder: ensurePlatformProfileWaiting',
        'withFolderLock: withProfileLock', 'sequential: sequentialBrowserSources',
        'groupIndeedPlanByHost(plan, indeedHostOfQuery)', 'groupTasksByHost(sid, sourceTasks)', 'runIndeed(group.plan,',
        'INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES', 'pipelineAbort.abort(',
        'resetManualSolveTracking(activeRunId)',
      ]) assert.ok(phase.includes(needle), `the browser-source phase contains ${needle}`);
      // The slot-then-folder order and sibling abort are exercised by
      // scripts/tests/coordinator-parallel-dispatch.js against the real slots.
      // No run holds the shared folder around its whole browser phase any more,
      // and Indeed no longer seeds under a shared hold it does not have.
      assert.ok(!phase.includes('sharedLockHeld: true'), 'no seeding under an outer shared hold');
      assert.ok(!phase.includes('withSharedProfileLock'), 'the browser phase takes no shared-folder lock');
      assert.ok(!phase.includes('resetManualScraperDiagnostics'), 'no process-wide diagnostics reset at a run start');
      assert.ok(!phase.includes('for (let i = 0; i < browserOrder.length; i++)'), 'the single sequential loop over every browser source is gone');
    },
  },
];
