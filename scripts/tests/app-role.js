import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_ROLE_NAMES, appRoleAllowsModule, appRoleHas, appRoleSidebarTabs, appRoleVerifiesPlatform, normalizeAppRole } from '../../shared/src/utils/appRoleRules.js';
import { __setAppRoleForTests, appHas, appRole, resolveAppRole } from '../../shared/electron/appRole.js';
import { APP_VARIANTS, appVariant, variantBuilderConfig } from '../build-macos.mjs';

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');

export default [
  {
    name: 'app role: each app has only its own modules, logins and sidebar tabs',
    run() {
      assert.deepEqual(['job-search', 'job-board', 'canvas', 'all', 'nonsense', null].map(normalizeAppRole),
        ['job-search', 'job-board', 'canvas', 'all', 'all', 'all']);
      // Job Search searches; it has no Board, cards or selling.
      assert.deepEqual(['jobhub', 'jobsourcecard', 'jobboard', 'jobcard', 'jobgroup', 'sellhub', 'document', 'text', 'group'].map(type => appRoleAllowsModule('job-search', type)),
        [true, true, false, false, false, false, true, true, true]);
      // Job Board scores and shows; it cannot hold a Job Search.
      assert.deepEqual(['jobhub', 'jobsourcecard', 'jobboard', 'jobcard', 'jobgroup', 'sellhub', 'document'].map(type => appRoleAllowsModule('job-board', type)),
        [false, false, true, true, true, false, true]);
      // Infinite Canvas keeps productivity and selling, no job modules.
      assert.deepEqual(['jobhub', 'jobboard', 'jobcard', 'sellhub', 'marketplacecard', 'document'].map(type => appRoleAllowsModule('canvas', type)),
        [false, false, false, true, true, true]);
      assert.ok(['jobhub', 'jobboard', 'sellhub'].every(type => appRoleAllowsModule('all', type)), 'tests and an unnamed run keep every module');
      assert.deepEqual(appRoleSidebarTabs('job-search'), ['jobs']);
      assert.deepEqual(appRoleSidebarTabs('job-board'), ['jobs']);
      assert.deepEqual(appRoleSidebarTabs('canvas'), ['sell', 'dashboard']);
      assert.deepEqual(appRoleSidebarTabs('all'), ['sell', 'jobs', 'dashboard']);
      // Only the app that uses a login checks it at startup; the Job Board signs in nowhere.
      assert.deepEqual(['job-search', 'job-board', 'canvas'].map(role => appRoleVerifiesPlatform(role, { isJobPlatform: true })), [true, false, false]);
      assert.deepEqual(['job-search', 'job-board', 'canvas'].map(role => appRoleVerifiesPlatform(role, { isJobPlatform: false })), [false, false, true]);
      assert.deepEqual([appRoleHas('job-board', 'jobBoard'), appRoleHas('job-search', 'jobBoard'), appRoleHas('job-board', 'unknown')], [true, false, false]);
      assert.equal(APP_ROLE_NAMES['job-board'], 'Job Board');
    },
  },
  {
    name: 'app role: a packaged app reads its role from its own package, a development run from the environment',
    run() {
      assert.equal(resolveAppRole({ env: { INFINITE_CANVAS_APP_ROLE: 'job-board' }, readPackage: () => ({ appRole: 'job-search' }) }), 'job-board');
      assert.equal(resolveAppRole({ env: {}, readPackage: () => ({ appRole: 'job-search' }) }), 'job-search');
      assert.equal(resolveAppRole({ env: {}, readPackage: () => ({}) }), 'all');
      assert.equal(resolveAppRole({ env: {}, readPackage: () => { throw new Error('no package'); } }), 'all');
      assert.equal(resolveAppRole({ env: { INFINITE_CANVAS_APP_ROLE: 'made-up' } }), 'all');
      try {
        __setAppRoleForTests('job-board');
        assert.deepEqual([appRole(), appHas('jobBoard'), appHas('jobSearch'), appHas('marketplace')], ['job-board', true, false, false]);
      } finally { __setAppRoleForTests(null); }
    },
  },
  {
    name: 'app role: both apps are packaged from one build with their own name, bundle id, data folder and role',
    run() {
      assert.deepEqual(Object.keys(APP_VARIANTS), ['job-search', 'job-board']);
      assert.equal(appVariant(undefined).name, 'job-search');
      assert.equal(appVariant('job-board').releaseDirectory, 'release-job-board');
      assert.throws(() => appVariant('canvas'), /Unknown APP_VARIANT/u);
      const ids = new Set();
      const packageConfig = JSON.parse(read('../../package.json'));
      for (const name of Object.keys(APP_VARIANTS)) {
        const variant = appVariant(name);
        const config = variantBuilderConfig(packageConfig, variant);
        assert.equal(config.extraMetadata.appRole, name, `${name} names its role`);
        assert.equal(config.extraMetadata.name, name, `${name} has its own package name, and so its own data folder`);
        assert.equal(config.directories.output, variant.releaseDirectory, `${name} has its own output folder`);
        assert.ok(config.appId && !ids.has(config.appId), `${name} has its own bundle id`);
        ids.add(config.appId);
      }
      const main = read('../../shared/electron/main.js');
      assert.ok(main.includes('additionalArguments: [`--app-role=${appRole()}`]'), 'the window is told which app it belongs to');
      assert.equal(main.includes('--job-coordinator'), false, 'the Coordinator gate flag is gone: Coordinators are always enabled');
      const board = read('../../apps/job-board/electron/boardApp.js');
      assert.ok(board.includes("if (appHas('jobBoard')) startApplicationSyncServer()") && /if \(!appHas\('jobBoard'\)\) return;\s*try \{/u.test(board),
        'application bundle services start only in the Job Board app');
      assert.ok(main.includes("(appHas('jobSearch') || appHas('marketplace'))"), 'startup login checks run only in an app that signs in');
      const launcher = read('../launch-app.command');
      assert.ok(launcher.includes('BUILD_SCRIPT="build:job-search"') && launcher.includes('BUILD_SCRIPT="build:job-board"')
        && launcher.includes('APP_PROC_PATTERN="$APP_BUNDLE_NAME.app/Contents/MacOS/$APP_BUNDLE_NAME"'),
      'one launcher serves both apps, each with its own build and process name');
      for (const variant of ['job-search', 'job-board']) {
        assert.ok(read(`../launch-${variant}.command`).includes(`export APP_VARIANT="${variant}"`), `${variant} has its own launcher`);
      }
    },
  },
];
