import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {
  __applicationSyncWorkspaceTokensForTests,
  __loadApplicationSyncWorkspacesForTests,
  __applicationSyncStatePathForTests,
  __resetApplicationSyncWorkspacesForTests,
  applicationSyncStatusSnapshot,
  startApplicationSyncServer,
  stopApplicationSyncServer,
} from '../../apps/job-board/electron/ipc/applicationSync.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}

async function withSyncServerFixture(run) {
  await stopApplicationSyncServer();
  await __resetApplicationSyncWorkspacesForTests();
  const originalCreateServer = http.createServer;
  const originalReadFile = fs.promises.readFile;
  const servers = [];
  let stateReader = async () => { throw Object.assign(new Error('No saved state'), { code: 'ENOENT' }); };
  let nextListen = deferred();
  fs.promises.readFile = (target, ...args) => String(target) === __applicationSyncStatePathForTests()
    ? stateReader() : originalReadFile.call(fs.promises, target, ...args);
  http.createServer = () => {
    const current = new EventEmitter();
    current.listening = false;
    current.closed = 0;
    current.listen = (_port, _host, callback) => {
      current.finishListen = () => { current.listening = true; callback(); };
      nextListen.resolve(current);
      return current;
    };
    current.close = callback => { current.listening = false; current.closed += 1; callback(); };
    servers.push(current);
    return current;
  };
  try {
    await run({
      servers,
      setStateReader: reader => { stateReader = reader; },
      waitForListen: () => nextListen.promise,
      nextListen: () => { nextListen = deferred(); },
    });
  } finally {
    await stopApplicationSyncServer();
    http.createServer = originalCreateServer;
    fs.promises.readFile = originalReadFile;
    await __resetApplicationSyncWorkspacesForTests();
  }
}

async function withSavedWorkspaceFixture(platform, records, run) {
  await stopApplicationSyncServer();
  await __resetApplicationSyncWorkspacesForTests();
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sync-identity-')));
  const dir = path.join(root, 'app');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'Application.html'), '<html></html>');
  const stat = fs.lstatSync(dir);
  const statePath = __applicationSyncStatePathForTests();
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform });
  const originalState = fs.existsSync(statePath) ? fs.readFileSync(statePath) : null;
  try {
    fs.writeFileSync(statePath, JSON.stringify({ version: 2, workspaces: records({ dir, stat }) }));
    await __loadApplicationSyncWorkspacesForTests();
    await run({ dir, stat, saved: () => JSON.parse(fs.readFileSync(statePath, 'utf8')).workspaces });
  } finally {
    Object.defineProperty(process, 'platform', originalPlatform);
    await __resetApplicationSyncWorkspacesForTests();
    if (originalState) fs.writeFileSync(statePath, originalState); else fs.rmSync(statePath, { force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const identityOf = (dir, stat, overrides = {}) => ({
  realWorkspaceDir: dir, dev: String(stat.dev), ino: String(stat.ino), ...overrides,
});

export default [
  {
    name: 'application Sync lifecycle: a changed dev with the same realpath and inode is loaded and re-persisted on macOS',
    async run() {
      const token = 'a'.repeat(64);
      await withSavedWorkspaceFixture('darwin', ({ dir, stat }) => [
        { token, workspaceDir: dir, identity: identityOf(dir, stat, { dev: String(stat.dev + 12345) }) },
      ], async ({ stat, saved }) => {
        assert.deepEqual(__applicationSyncWorkspaceTokensForTests(), [token]);
        assert.equal(saved().length, 1);
        assert.equal(saved()[0].identity.dev, String(stat.dev), 'the newly captured dev is persisted');
      });
    },
  },
  {
    name: 'application Sync lifecycle: a changed inode is not served but its record survives in the state file',
    async run() {
      const token = 'b'.repeat(64);
      let original;
      await withSavedWorkspaceFixture('darwin', ({ dir, stat }) => {
        original = { token, workspaceDir: dir, identity: identityOf(dir, stat, { ino: String(stat.ino + 99) }) };
        return [original];
      }, async ({ saved }) => {
        assert.deepEqual(__applicationSyncWorkspaceTokensForTests(), []);
        assert.deepEqual(saved(), [original]);
      });
    },
  },
  {
    name: 'application Sync lifecycle: a saved workspace whose folder is gone is still discarded',
    async run() {
      const token = 'c'.repeat(64);
      await withSavedWorkspaceFixture('darwin', ({ dir, stat }) => [
        { token, workspaceDir: path.join(dir, 'missing'), identity: identityOf(dir, stat) },
      ], async ({ saved }) => {
        assert.deepEqual(__applicationSyncWorkspaceTokensForTests(), []);
        assert.deepEqual(saved(), []);
      });
    },
  },
  {
    name: 'application Sync lifecycle: runtime accept errors remain contained and visible in diagnostics',
    async run() {
      await withSyncServerFixture(async ({ waitForListen }) => {
        const starting = startApplicationSyncServer();
        const current = await waitForListen();
        current.finishListen();
        assert.equal(await starting, true);
        assert.doesNotThrow(() => current.emit('error', new Error('accept EMFILE')),
          'an HTTP server error after bind must not crash the main process');
        assert.equal(applicationSyncStatusSnapshot().lastError, 'accept EMFILE');
      });
    },
  },
  {
    name: 'application Sync lifecycle: concurrent startup callers share the actual bind result',
    async run() {
      await withSyncServerFixture(async ({ servers, waitForListen }) => {
        const first = startApplicationSyncServer();
        let secondSettled = false;
        const second = startApplicationSyncServer().then(result => { secondSettled = true; return result; });
        const current = await waitForListen();
        await Promise.resolve();
        assert.equal(servers.length, 1, 'startup creates only one HTTP server');
        assert.equal(secondSettled, false, 'no caller reports success while the bind is still pending');
        current.emit('error', Object.assign(new Error('Port already in use'), { code: 'EADDRINUSE' }));
        assert.deepEqual(await Promise.all([first, second]), [false, false], 'every caller observes the same bind failure');
        assert.equal(applicationSyncStatusSnapshot().serverListening, false);
      });
    },
  },
  {
    name: 'application Sync lifecycle: quitting during registry loading cannot start a late server',
    async run() {
      await withSyncServerFixture(async ({ servers, setStateReader }) => {
        const read = deferred();
        const entered = deferred();
        setStateReader(() => { entered.resolve(); return read.promise; });
        const starting = startApplicationSyncServer();
        await entered.promise;
        const stopping = stopApplicationSyncServer();
        read.reject(Object.assign(new Error('No saved state'), { code: 'ENOENT' }));
        assert.equal(await starting, false, 'a startup predating shutdown is cancelled');
        await stopping;
        assert.equal(servers.length, 0, 'the cancelled startup never binds a new HTTP server');
      });
    },
  },
  {
    name: 'application Sync lifecycle: quitting during bind closes that exact server and permits a clean restart',
    async run() {
      await withSyncServerFixture(async ({ servers, waitForListen, nextListen }) => {
        const starting = startApplicationSyncServer();
        const current = await waitForListen();
        const stopping = stopApplicationSyncServer();
        assert.doesNotThrow(() => current.finishListen(), 'the delayed bind callback never dereferences a cleared global server');
        assert.equal(await starting, false, 'a shutdown-bound startup cannot report an available service');
        await stopping;
        assert.equal(current.closed, 1, 'shutdown closes the server created by its pending startup');
        assert.equal(applicationSyncStatusSnapshot().serverListening, false);
        nextListen();
        const restarted = startApplicationSyncServer();
        const replacement = await waitForListen();
        replacement.finishListen();
        assert.equal(await restarted, true);
        assert.equal(servers.length, 2);
        assert.equal(applicationSyncStatusSnapshot().serverListening, true, 'a later startup remains usable');
      });
    },
  },
];
