import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright';
import { buildResumeDocument } from '../apps/job-board/electron/ipc/resumeHtml.js';
import { BACKGROUND_E2E_SHUTDOWN_TIMEOUT_MS } from '../shared/electron/utils/backgroundE2e.js';
import { pollUntil } from './lib/electron-smoke.mjs';

// `applicationPdfReconcile` must leave pdf.js to Electron main's Node resolver.
// If Vite inlines it, pdf.js selects the browser worker path and PDF import
// fails at runtime with a fake-worker `window is not defined` error.
const electronBundleDir = path.resolve('dist-electron');
const electronBundleNames = (await fs.readdir(electronBundleDir))
  .filter(name => name.endsWith('.cjs'));
const electronBundles = await Promise.all(electronBundleNames.map(async name => ({
  name,
  source: await fs.readFile(path.join(electronBundleDir, name), 'utf8'),
})));
const electronBundleSource = electronBundles.map(bundle => bundle.source).join('\n');
assert.match(electronBundleSource, /pdfjs-dist\/legacy\/build\/pdf\.mjs/,
  'the Electron bundle set must retain the native pdf.js runtime specifier');
assert.doesNotMatch(electronBundleSource, /Setting up fake worker/,
  'the Electron bundle set must not inline pdf.js browser-worker implementation');

const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'infinite-canvas-e2e-'));
const previewFixtureRoot = await fs.mkdtemp(path.join(
  process.platform === 'darwin' ? '/private/tmp' : os.tmpdir(),
  'infinite-canvas-preview-e2e-',
));
const workspacePath = path.join(await fs.realpath(previewFixtureRoot), 'roundtrip.json');
const env = { ...process.env };
const modKey = process.platform === 'darwin' ? 'Meta' : 'Control';

// Codex and some CI environments use Electron as a Node runtime. Playwright
// needs the normal Electron runtime for renderer automation.
delete env.ELECTRON_RUN_AS_NODE;
env.INFINITE_CANVAS_E2E = '1';
env.INFINITE_CANVAS_E2E_BACKGROUND = '1';

let app;
const rendererErrors = [];
const execFileAsync = promisify(execFile);

async function expectVisible(page, text) {
  await page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor();
}

function step(label) {
  console.log(`- ${label}`);
}

async function clickToolbar(page, label) {
  const labelNode = page.getByText(label, { exact: true });
  await labelNode.evaluate((node) => {
    const button = node.closest('.relative')?.querySelector('button');
    if (!button) throw new Error(`Toolbar button not found for "${node.textContent}"`);
    button.click();
  });
}

async function nodeCount(page, type) {
  const suffix = type ? `-${type}` : '';
  return page.locator(`.react-flow__node${suffix}`).count();
}

// The ordinary E2E mode must be unable to start a tunnel.  Looking only for a
// socket would miss a child that escaped before binding, so inspect just this
// Electron process tree.  Do not include process command text in an assertion:
// a host command line could itself contain sensitive user data.
async function tunnelDescendants(parentPid) {
  assert(Number.isInteger(parentPid) && parentPid > 1, 'Electron must expose a live pid for descendant inspection');
  const { stdout } = await execFileAsync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], { maxBuffer: 2 * 1024 * 1024 });
  const rows = String(stdout).split('\n').flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+([\s\S]+)$/);
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }] : [];
  });
  const children = new Map();
  for (const row of rows) {
    const siblings = children.get(row.ppid) || [];
    siblings.push(row);
    children.set(row.ppid, siblings);
  }
  const found = [];
  const pending = [parentPid];
  const visited = new Set(pending);
  while (pending.length) {
    const current = pending.shift();
    for (const child of children.get(current) || []) {
      if (visited.has(child.pid)) continue;
      visited.add(child.pid);
      found.push(child);
      pending.push(child.pid);
    }
  }
  return found;
}

async function assertNoTunnelDescendant(application, label) {
  const rows = await tunnelDescendants(application.process().pid);
  assert.equal(
    rows.some(row => /(?:\bcloudflared(?:-|\b)|\btunnel\s+--config\b)/.test(row.command)),
    false,
    `${label}: ordinary E2E must not leave a cloudflared/tunnel descendant`,
  );
}

// Playwright reports the child-process state it observed, but Chromium helpers
// can outlive that handle after Electron main has been reparented.  Scope every
// fallback operation to this run's random user-data directory; never use pkill
// or a name-only process match.
function userDataMarkers(directory) {
  const resolved = path.resolve(directory);
  const markers = new Set([resolved]);
  if (process.platform === 'darwin') {
    if (resolved.startsWith('/var/')) markers.add(`/private${resolved}`);
    if (resolved.startsWith('/private/var/')) markers.add(resolved.slice('/private'.length));
  }
  return markers;
}

async function smokeProcessRows() {
  const { stdout } = await execFileAsync('/bin/ps', ['-axww', '-o', 'pid=,pgid=,command='], { maxBuffer: 2 * 1024 * 1024 });
  return String(stdout).split('\n').flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+([\s\S]+)$/);
    return match ? [{ pid: Number(match[1]), pgid: Number(match[2]), command: match[3] }] : [];
  });
}

function hasSmokeUserDataMarker(command, markers) {
  return [...markers].some((marker) => {
    const needle = `--user-data-dir=${marker}`;
    let offset = command.indexOf(needle);
    while (offset !== -1) {
      const next = command[offset + needle.length];
      // The smoke root is one complete argv value, never merely a prefix of a
      // different path such as <random-root>-other.
      if (next === undefined || /\s/.test(next)) return true;
      offset = command.indexOf(needle, offset + needle.length);
    }
    return false;
  });
}

async function smokeElectronProcesses(directory) {
  const markers = userDataMarkers(directory);
  return (await smokeProcessRows()).filter(row => hasSmokeUserDataMarker(row.command, markers));
}

async function waitForSmokeElectronExit(directory, label, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await smokeElectronProcesses(directory)).length === 0) return;
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const remaining = await smokeElectronProcesses(directory);
  assert.equal(remaining.length, 0, `${label}: smoke-owned Electron processes remain (${remaining.map(row => row.pid).join(', ')})`);
}

async function killSmokeElectronProcesses(directory) {
  const markers = userDataMarkers(directory);
  const rows = await smokeProcessRows();
  const owned = rows.filter(row => hasSmokeUserDataMarker(row.command, markers));
  const killedGroups = new Set();
  for (const row of owned) {
    // Re-read immediately before signalling so a reused PID can never be
    // targeted based on a stale ps snapshot. The group is also read afresh:
    // it may have acquired a non-smoke member after the first snapshot.
    const currentRows = await smokeProcessRows();
    const current = currentRows.find(candidate => candidate.pid === row.pid
      && hasSmokeUserDataMarker(candidate.command, markers));
    if (!current || killedGroups.has(current.pgid)) continue;
    const group = currentRows.filter(candidate => candidate.pgid === current.pgid);
    // A negative PID kills an entire POSIX process group.  It is safe only
    // when every member is independently proven to carry this smoke's random
    // user-data marker; otherwise kill the exact verified members below.
    if (process.platform !== 'win32' && current.pgid > 1 && group.length > 0
      && group.every(candidate => hasSmokeUserDataMarker(candidate.command, markers))) {
      try { process.kill(-current.pgid, 'SIGKILL'); } catch (error) { if (error?.code !== 'ESRCH') throw error; }
      killedGroups.add(current.pgid);
      continue;
    }
    try { process.kill(current.pid, 'SIGKILL'); } catch (error) { if (error?.code !== 'ESRCH') throw error; }
  }
}

async function closeElectron(app) {
  if (app) {
    let timeoutId;
    try {
      // This is the normal path: Electron's app.quit lifecycle performs its
      // own background cleanup before process termination.
      await Promise.race([
        app.close(),
        new Promise(resolve => {
          timeoutId = setTimeout(resolve, BACKGROUND_E2E_SHUTDOWN_TIMEOUT_MS + 5_000);
        }),
      ]);
    } catch (error) {
      console.warn(`Electron smoke shutdown failed: ${error?.message || error}`);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }
  // Do not trust ElectronApplication/ChildProcess exitCode alone.  Give the
  // operating system a short bounded grace, then force only this smoke's
  // verified process group(s) and prove they are actually gone.
  try {
    await waitForSmokeElectronExit(userDataDir, 'Electron lifecycle shutdown', 3_000);
  } catch {
    await killSmokeElectronProcesses(userDataDir);
    await waitForSmokeElectronExit(userDataDir, 'Electron SIGKILL fallback', 3_000);
  }
}

// Poll a locator count until the predicate holds — asserting the instant an
// input event returns races React's commit, which is the e2e's main flake source.
async function waitForCount(locator, predicate, label, timeoutMs = 5000) {
  return pollUntil(() => locator.count(), predicate, label, { timeoutMs, format: (text, n) => `${text} (count=${n})` });
}

async function waitForCheckbox(locator, checked, label, timeoutMs = 5000) {
  await pollUntil(() => locator.isChecked(), value => value === checked, label, { timeoutMs, format: (text, value) => `${text} (checked=${value})` });
}

async function waitForAsync(predicate, label, timeoutMs = 5000) {
  await pollUntil(predicate, Boolean, label, { timeoutMs, format: text => text });
}

async function waitForFileContent(filePath, expected, label, timeoutMs = 5000) {
  await pollUntil(
    () => fs.readFile(filePath, 'utf8').catch(error => `<read failed: ${error?.message || error}>`),
    actual => actual === expected,
    label,
    { timeoutMs, format: (text, actual) => `${text} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})` },
  );
}

let atomicReplaceSequence = 0;
async function replaceFileAtomically(filePath, content) {
  const tmpPath = path.join(
    path.dirname(filePath),
    `.__smoke_${process.pid}_${Date.now()}_${atomicReplaceSequence += 1}.tmp`,
  );
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, filePath);
  } finally {
    await fs.rm(tmpPath, { force: true });
  }
}

// The sidebar expands over 300ms and moves/resizes the React Flow pane with
// it. Playwright can see the module card as soon as its first pixels are
// visible, but a drag begun then can use a stale target rectangle and release
// outside the pane. Wait for two equal layout samples before any sidebar-to-
// canvas drag so this smoke test exercises the actual DnD path deterministically.
async function waitForStableBox(locator, label, timeoutMs = 5000) {
  let previous = null;
  const isStable = box => {
    const stable = !!(box && previous
      && Math.abs(box.x - previous.x) < 1
      && Math.abs(box.y - previous.y) < 1
      && Math.abs(box.width - previous.width) < 1
      && Math.abs(box.height - previous.height) < 1);
    previous = box;
    return stable;
  };
  return pollUntil(() => locator.boundingBox(), isStable, label, { timeoutMs, intervalMs: 75, format: text => `${text} did not reach stable layout` });
}

// Retain the final drop payload in failures: it distinguishes a lost sidebar
// MIME payload from a renderer-side insertion failure without tracing every
// intermediate browser DnD event.
async function beginDndTrace(page) {
  await page.evaluate(() => {
    const trace = [];
    const record = (event) => {
      const types = event.dataTransfer ? Array.from(event.dataTransfer.types || []) : [];
      trace.push({
        type: event.type,
        target: event.target?.className || event.target?.tagName || '',
        clientX: event.clientX,
        clientY: event.clientY,
        types,
        nodeType: event.dataTransfer?.getData('app/node-type') || '',
      });
    };
    document.addEventListener('drop', record, true);
    window.__smokeDndTrace = { trace, record };
  });
}

async function endDndTrace(page) {
  return page.evaluate(() => {
    const state = window.__smokeDndTrace;
    if (!state) return [];
    document.removeEventListener('drop', state.record, true);
    delete window.__smokeDndTrace;
    return state.trace;
  });
}

// Module drops over a nested-canvas group intentionally become children of
// that group. This smoke has already created one parent group by this point,
// so choose a point proved to be outside every visible group rather than
// assuming a historical coordinate remains top-level-safe.
async function findTopLevelModuleDropPosition(page) {
  const position = await page.evaluate(() => {
    const paneElement = document.querySelector('.react-flow__pane');
    if (!paneElement) return null;
    const paneBox = paneElement.getBoundingClientRect();
    const groupBoxes = [...document.querySelectorAll('.react-flow__node-group')]
      .map((element) => element.getBoundingClientRect());
    const candidates = [
      { x: Math.min(600, Math.max(220, Math.floor(paneBox.width - 320))), y: 100 },
      { x: 280, y: 100 },
      { x: 280, y: 520 },
      { x: Math.max(220, Math.floor(paneBox.width - 220)), y: 520 },
    ];
    const withinPane = ({ x, y }) => x >= 0 && y >= 0 && x < paneBox.width && y < paneBox.height;
    const withinGroup = ({ x, y }) => groupBoxes.some((box) => {
      const clientX = paneBox.left + x;
      const clientY = paneBox.top + y;
      return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
    });
    return candidates.find((candidate) => withinPane(candidate) && !withinGroup(candidate)) || null;
  });
  assert.ok(position, 'the smoke needs a visible pane coordinate outside every nested-canvas group');
  return position;
}

async function clickPane(page, x, y) {
  await page.locator('.react-flow__pane').click({ position: { x, y } });
}

async function openNodeMenu(page, node) {
  await node.click({ button: 'right', position: { x: 5, y: 5 } });
  await page.locator('.context-menu-enter').waitFor();
}

// Fixtures deliberately change the persisted workspace out from under the
// renderer. Stop only the app's browser beforeunload guard for the following
// controlled reload; accepting that dialog through Playwright races Chromium's
// reload bookkeeping, while a real user-facing app window remains guarded.
async function reloadFixture(page) {
  await page.evaluate(() => {
    window.addEventListener('beforeunload', event => event.stopImmediatePropagation(), {
      capture: true,
      once: true,
    });
  });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
}

let smokePassed = false;
let primarySmokeFailure = null;
const cleanupFailures = [];
try {
  app = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDir}`],
    env,
  });

  const page = await app.firstWindow();
  const backgroundWindowState = await app.evaluate(({ BrowserWindow, Menu, app: electronApp }) => {
    const windows = BrowserWindow.getAllWindows();
    return {
      windows: windows.map((window) => ({
        visible: window.isVisible(),
        focusable: window.isFocusable(),
        focused: window.isFocused(),
        alwaysOnTop: window.isAlwaysOnTop(),
      })),
      activationPolicy: typeof electronApp.getActivationPolicy === 'function'
        ? electronApp.getActivationPolicy()
        : null,
      applicationMenuNull: Menu.getApplicationMenu() === null,
    };
  });
  assert.equal(backgroundWindowState.windows.length, 1,
    'background smoke must launch exactly one canvas BrowserWindow');
  assert.deepEqual(backgroundWindowState.windows[0], {
    visible: false,
    focusable: false,
    focused: false,
    alwaysOnTop: false,
  }, 'background smoke must not expose or activate its canvas BrowserWindow');
  assert.equal(backgroundWindowState.applicationMenuNull, true,
    'background smoke must not install a native application menu');
  if (process.platform === 'darwin' && backgroundWindowState.activationPolicy !== null) {
    assert.equal(backgroundWindowState.activationPolicy, 'prohibited',
      'background smoke must prohibit macOS app activation when Electron exposes the policy');
  }
  step('no ChatGPT bridge remains');
  const bridgeKeys = await page.evaluate(() => Object.keys(window.electronAPI || {}).filter(key => /handoffBridge/i.test(key)));
  assert.deepEqual(bridgeKeys, [], 'the preload must expose no bridge API');
  await assertNoTunnelDescendant(app, 'initial check');
  // All subsequent renderer documents are test fixtures. Prevent their
  // beforeunload guard from registering so a late Chromium dialog cannot race
  // Playwright's navigation machinery. The initial document is handled by
  // reloadFixture's one-shot capture listener below; this init script applies
  // only after that first controlled reload.
  await page.addInitScript(() => {
    const addEventListener = window.addEventListener.bind(window);
    window.addEventListener = (type, listener, options) => {
      if (type === 'beforeunload') return;
      return addEventListener(type, listener, options);
    };
  });
  page.on('pageerror', (error) => rendererErrors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') rendererErrors.push(`console: ${message.text()}`);
  });
  await page.waitForLoadState('domcontentloaded');
  step('dismiss onboarding');
  await expectVisible(page, 'Welcome to Infinite Canvas');
  await page.getByText('Skip', { exact: true }).click();
  await page.getByText('Welcome to Infinite Canvas', { exact: true }).waitFor({ state: 'hidden' });

  assert.equal(await nodeCount(page), 0, 'new isolated canvas should start empty');
  assert.ok(
    await page.evaluate(() => Object.keys(window.electronAPI || {}).length > 80),
    'preload API should be exposed',
  );

  step('round-trip workspace and settings IPC');
  const ipcRoundTrip = await page.evaluate(async (filePath) => {
    const sample = {
      schemaVersion: 1,
      nodes: [{ id: 'roundtrip-node', type: 'text', position: { x: 1, y: 2 }, data: { text: 'roundtrip' } }],
      edges: [],
      drawings: [],
    };
    const save = await window.electronAPI.saveWorkspace({ data: sample, filePath });
    const load = await window.electronAPI.loadWorkspace({ filePath });
    const updatedSettings = await window.electronAPI.updateSettings({
      jobs: { usajobsEmail: 'e2e@example.com' },
    });
    const settings = await window.electronAPI.getSettings();
    return { save, load, updatedSettings, settings };
  }, workspacePath);
  assert.equal(ipcRoundTrip.save.filePath, workspacePath, 'save-workspace should use the requested path');
  assert.equal(ipcRoundTrip.load.data.nodes[0].data.text, 'roundtrip', 'load-workspace should return saved data');
  assert.equal(ipcRoundTrip.settings.jobs.usajobsEmail, 'e2e@example.com', 'settings update should persist');
  assert.equal(ipcRoundTrip.updatedSettings.jobs.usajobsEmail, 'e2e@example.com', 'settings update should return merged data');

  // ── Shared Markdown-file duplicate sync ─────────────────────────────────
  // This is deliberately a real Electron path, not a registry unit test: two
  // document nodes share one local file, renderer sessions, IPC writing, the
  // main-process watcher, and local-file reads all participate. Everything is
  // under the disposable preview fixture root.
  step('sync duplicated Markdown document nodes through disk and conflicts');
  const markdownSyncDir = path.join(previewFixtureRoot, 'markdown-sync');
  const markdownSyncFile = path.join(markdownSyncDir, 'shared.md');
  const markdownSyncWorkspace = path.join(markdownSyncDir, 'markdown-sync.json');
  // A leading UTF-8 BOM is deliberately part of the CAS baseline. Browser
  // Response.text() would strip it, whereas the validated text-read IPC must
  // retain it exactly for the first full editor replacement below.
  const initialMarkdown = '\uFEFF# Shared draft\r\n\r\nInitial value — café.\r\n';
  const initialMarkdownTextarea = initialMarkdown.replace(/\r\n|\r/g, '\n');
  await fs.mkdir(markdownSyncDir, { recursive: true });
  await fs.writeFile(markdownSyncFile, initialMarkdown, 'utf8');
  await page.evaluate(async ({ filePath, markdownPath }) => {
    const fixture = {
      schemaVersion: 3,
      nodes: [
        {
          id: 'markdown-sync-a', type: 'document', position: { x: 50, y: 80 },
          width: 560, height: 400,
          data: { filename: 'shared.md', filePath: markdownPath, isExpanded: true, expandedWidth: 560, expandedHeight: 400 },
        },
        {
          id: 'markdown-sync-b', type: 'document', position: { x: 650, y: 80 },
          width: 560, height: 400,
          data: { filename: 'shared.md', filePath: markdownPath, isExpanded: true, expandedWidth: 560, expandedHeight: 400 },
        },
      ],
      edges: [],
      drawings: [],
    };
    await window.electronAPI.saveWorkspace({ data: fixture, filePath });
    const KEY = 'infiniteCanvas.settings';
    const settings = JSON.parse(localStorage.getItem(KEY) || '{}');
    settings.lastOpenedWorkspace = filePath;
    localStorage.setItem(KEY, JSON.stringify(settings));
  }, { filePath: markdownSyncWorkspace, markdownPath: markdownSyncFile });
  step('load duplicated Markdown fixture');
  await reloadFixture(page);
  await waitForCount(page.locator('.react-flow__node-document'), (n) => n === 2,
    'Markdown duplicate fixture should load both document nodes');

  const markdownNodeA = page.locator('.react-flow__node-document[data-id="markdown-sync-a"]');
  const markdownNodeB = page.locator('.react-flow__node-document[data-id="markdown-sync-b"]');
  const markdownEditorA = markdownNodeA.getByLabel('Edit shared.md');
  const markdownEditorB = markdownNodeB.getByLabel('Edit shared.md');
  await markdownEditorA.waitFor();
  await markdownEditorB.waitFor();
  step('exercise Markdown duplicate synchronization');
  const waitForSyncedMarkdown = (content, label) => waitForAsync(async () => (
    await markdownEditorA.inputValue() === content && await markdownEditorB.inputValue() === content
  ), label);
  assert.equal(initialMarkdown[0], '\uFEFF', 'the Markdown fixture must begin with a UTF-8 BOM');
  assert.equal(await markdownEditorA.inputValue(), initialMarkdownTextarea, 'first duplicate should present the BOM-prefixed CRLF baseline as textarea LF');
  assert.equal(await markdownEditorB.inputValue(), initialMarkdownTextarea, 'second duplicate should present the same shared textarea baseline');

  step('Markdown: CRLF and BOM survive a real textarea edit');
  const crlfEditedTextarea = `${initialMarkdownTextarea}Edited without changing line endings.`;
  const crlfEditedDisk = `${initialMarkdown}Edited without changing line endings.`;
  await markdownEditorA.fill(crlfEditedTextarea);
  await waitForFileContent(markdownSyncFile, crlfEditedDisk,
    'an actual textarea edit must retain the CRLF disk convention and BOM');
  await waitForSyncedMarkdown(crlfEditedTextarea,
    'both duplicate textarea views must retain the same shared CRLF presentation draft');

  step('Markdown: local edits mirror and persist');
  const editFromA = '# Shared draft\n\nEdited from A.';
  await markdownEditorA.fill(editFromA);
  await waitForSyncedMarkdown(editFromA, 'editing A should immediately mirror in B');
  await waitForFileContent(markdownSyncFile, editFromA.replace(/\n/g, '\r\n'),
    'editing A should persist the shared file using the established CRLF convention');

  const editFromB = '# Shared draft\n\nEdited from B.';
  await markdownEditorB.fill(editFromB);
  await waitForSyncedMarkdown(editFromB, 'editing B should immediately mirror in A');
  await waitForFileContent(markdownSyncFile, editFromB.replace(/\n/g, '\r\n'),
    'editing B should persist the shared file using the established CRLF convention');

  // Exercise the real renderer quit-durability handshake without asking main
  // to close this hidden smoke window. The request is sent immediately after
  // a duplicate edit, while its normal debounce is still eligible to be
  // pending; the renderer must flush the shared session before it replies.
  step('Markdown: quit bridge flushes an immediate shared draft');
  const quitBridgeDraft = '# Shared draft\n\nFlushed by the non-closing quit bridge.';
  await markdownEditorA.fill(quitBridgeDraft);
  const quitBridgeRequestId = `smoke-quit-durability-${Date.now()}`;
  const quitBridgeResponse = await app.evaluate(({ BrowserWindow, ipcMain }, requestId) => {
    const window = BrowserWindow.getAllWindows()[0];
    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        ipcMain.removeListener('quit-response', handler);
        reject(new Error('Timed out waiting for the matching quit durability response'));
      }, 5_000);
      const handler = (event, response = {}) => {
        if (event.sender !== window.webContents || response.requestId !== requestId) return;
        clearTimeout(timeoutId);
        ipcMain.removeListener('quit-response', handler);
        resolve(response);
      };
      ipcMain.on('quit-response', handler);
      window.webContents.send('quit-request', { requestId });
    });
  }, quitBridgeRequestId);
  assert.equal(quitBridgeResponse.documentSaveFailed, false,
    'the non-closing quit bridge should settle the immediate shared Markdown draft');
  await waitForFileContent(markdownSyncFile, quitBridgeDraft.replace(/\n/g, '\r\n'),
    'the quit bridge should persist its final shared Markdown draft using the established CRLF convention');
  await waitForSyncedMarkdown(quitBridgeDraft,
    'the quit bridge should leave both Markdown duplicate views converged');

  step('Markdown: repeated external saves remain observable');
  const externalAtomicOne = '# External\n\nAtomic replacement one.';
  await replaceFileAtomically(markdownSyncFile, externalAtomicOne);
  await waitForSyncedMarkdown(externalAtomicOne, 'first external atomic replacement should reach both views');
  const externalAtomicTwo = '# External\n\nAtomic replacement two.';
  await replaceFileAtomically(markdownSyncFile, externalAtomicTwo);
  await waitForSyncedMarkdown(externalAtomicTwo, 'second external atomic replacement should reach both views');
  const externalDirect = '# External\n\nDirect write.';
  await fs.writeFile(markdownSyncFile, externalDirect, 'utf8');
  await waitForSyncedMarkdown(externalDirect, 'external direct write should reach both views after atomic replacements');

  step('Markdown: collapsed duplicate reloads current disk content');
  await markdownNodeA.getByTitle('Collapse Preview').click();
  await markdownEditorA.waitFor({ state: 'detached' });
  const whileCollapsed = '# External\n\nChanged while A is collapsed.';
  await replaceFileAtomically(markdownSyncFile, whileCollapsed);
  await waitForAsync(async () => await markdownEditorB.inputValue() === whileCollapsed,
    'expanded duplicate should update while the peer is collapsed');
  await markdownNodeA.getByTitle('Preview File').click();
  await markdownEditorA.waitFor();
  await waitForSyncedMarkdown(whileCollapsed, 're-expanded duplicate should load the current shared file');

  step('Markdown: external conflict reload is safe');
  const dirtyBeforeReload = '# Local\n\nKeep this draft until conflict resolution.';
  await markdownEditorA.fill(dirtyBeforeReload);
  await waitForSyncedMarkdown(dirtyBeforeReload, 'dirty shared draft should mirror before the external conflict');
  const externalConflictOne = '# External\n\nDisk version wins on Reload.';
  await replaceFileAtomically(markdownSyncFile, externalConflictOne);
  await markdownNodeA.getByText('File changed on disk', { exact: true }).waitFor();
  await markdownNodeB.getByText('File changed on disk', { exact: true }).waitFor();
  await page.waitForTimeout(1000); // exceed the document debounce: stale draft must remain suspended
  assert.equal(await fs.readFile(markdownSyncFile, 'utf8'), externalConflictOne,
    'an external change during a dirty shared draft must not be overwritten before the user chooses');
  await markdownNodeA.getByText('Reload', { exact: true }).click();
  await waitForSyncedMarkdown(externalConflictOne, 'Reload should converge both duplicates to the disk version');
  await waitForCount(markdownNodeA.getByText('File changed on disk', { exact: true }), (n) => n === 0,
    'Reload should clear A conflict banner');
  await waitForCount(markdownNodeB.getByText('File changed on disk', { exact: true }), (n) => n === 0,
    'Reload should clear B conflict banner');

  step('Markdown: external conflict Keep mine converges');
  const dirtyBeforeKeep = '# Local\n\nKeep mine must win deliberately.';
  await markdownEditorB.fill(dirtyBeforeKeep);
  await waitForSyncedMarkdown(dirtyBeforeKeep, 'B dirty draft should mirror before Keep mine conflict');
  const externalConflictTwo = '# External\n\nDisk version loses on Keep mine.';
  await fs.writeFile(markdownSyncFile, externalConflictTwo, 'utf8');
  await markdownNodeA.getByText('File changed on disk', { exact: true }).waitFor();
  await markdownNodeB.getByText('File changed on disk', { exact: true }).waitFor();
  await markdownNodeB.getByText('Keep mine', { exact: true }).click();
  await waitForFileContent(markdownSyncFile, dirtyBeforeKeep, 'Keep mine should persist the shared draft');
  await waitForSyncedMarkdown(dirtyBeforeKeep, 'Keep mine should converge both duplicates on the persisted draft');
  await waitForCount(markdownNodeA.getByText('File changed on disk', { exact: true }), (n) => n === 0,
    'Keep mine should clear A conflict banner');
  await waitForCount(markdownNodeB.getByText('File changed on disk', { exact: true }), (n) => n === 0,
    'Keep mine should clear B conflict banner');

  step('Markdown: one duplicate can be removed safely');
  await markdownNodeA.click();
  await page.keyboard.press('Delete');
  await markdownNodeA.waitFor({ state: 'detached' });
  await waitForCount(page.getByRole('heading', { name: 'Delete from OS?', exact: true }), (n) => n === 0,
    'deleting one duplicate must not offer to trash the shared local file');
  const afterRemovingA = '# External\n\nB remains subscribed.';
  await fs.writeFile(markdownSyncFile, afterRemovingA, 'utf8');
  await waitForAsync(async () => await markdownEditorB.inputValue() === afterRemovingA,
    'removing one duplicate must leave the remaining watcher subscribed');

  await page.evaluate(() => {
    const KEY = 'infiniteCanvas.settings';
    const settings = JSON.parse(localStorage.getItem(KEY) || '{}');
    settings.lastOpenedWorkspace = null;
    localStorage.setItem(KEY, JSON.stringify(settings));
  });
  await reloadFixture(page);
  await waitForCount(page.locator('.react-flow__node'), (n) => n === 0, 'Markdown sync fixture should cleanly return to a blank canvas');

  // Create and edit a text node, then verify history controls.
  step('create, edit, undo, and redo text');
  await clickToolbar(page, 'Add Text');
  await clickPane(page, 500, 280);
  assert.equal(await nodeCount(page, 'text'), 1, 'text placement should create a node');
  const textEditor = page.locator('.react-flow__node-text [contenteditable="true"]');
  await textEditor.fill('Smoke test text');
  await textEditor.press('Escape');
  await page.locator('.react-flow__node-text').getByText('Smoke test text', { exact: true }).filter({ visible: true }).waitFor();

  await clickToolbar(page, 'Undo');
  assert.equal(await nodeCount(page), 0, 'undo should remove the created node');
  await clickToolbar(page, 'Redo');
  assert.equal(await nodeCount(page, 'text'), 1, 'redo should restore the created node');
  await page.locator('.react-flow__node-text').getByText('Smoke test text', { exact: true }).filter({ visible: true }).waitFor();

  step('exercise search, placement cancel, duplicate, copy, and paste');
  await page.keyboard.press(`${modKey}+f`);
  const searchInput = page.locator('[data-search-bar] input');
  await searchInput.fill('Smoke test text');
  await expectVisible(page, '1 match');
  await page.keyboard.press('Escape');
  assert.equal(await searchInput.inputValue(), '', 'Escape should clear search');

  const countBeforeCanceledPlacement = await nodeCount(page);
  await page.keyboard.press('t');
  await page.keyboard.press('Escape');
  await clickPane(page, 850, 250);
  assert.equal(await nodeCount(page), countBeforeCanceledPlacement, 'Escape should cancel text placement');

  const firstTextNode = page.locator('.react-flow__node-text').first();
  await firstTextNode.click();
  await page.keyboard.press(`${modKey}+d`);
  assert.equal(await nodeCount(page, 'text'), 2, 'duplicate shortcut should clone selected node');
  await page.keyboard.press(`${modKey}+c`);
  await page.keyboard.press(`${modKey}+v`);
  assert.equal(await nodeCount(page, 'text'), 3, 'copy/paste shortcuts should clone selected node');

  step('exercise text node context actions');
  // The three text nodes share identical text, and react-flow re-orders node DOM
  // on selection — a bare .first() can resolve to a DIFFERENT node between
  // actions. Pin one node by its data-id so every context action and assertion
  // targets the same node, and poll for the style commit instead of asserting
  // the instant the click returns.
  const stickyId = await firstTextNode.getAttribute('data-id');
  const stickyNode = page.locator(`.react-flow__node[data-id="${stickyId}"]`);
  await openNodeMenu(page, stickyNode);
  await page.locator('.context-menu-enter').getByText('Make Sticky Note', { exact: true }).click();
  await page.waitForFunction((id) => {
    const el = document.querySelector(`.react-flow__node[data-id="${id}"] > div`);
    return el && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)';
  }, stickyId).catch(() => {
    throw new assert.AssertionError({ message: 'sticky-note action should apply a background' });
  });
  await openNodeMenu(page, stickyNode);
  await page.locator('.context-menu-enter').getByText('Lock Node', { exact: true }).click();
  await openNodeMenu(page, stickyNode);
  assert.ok(
    await page.locator('.context-menu-enter').getByText('Delete', { exact: true }).isDisabled(),
    'locked nodes should disable deletion',
  );
  await page.locator('.context-menu-enter').getByText('Unlock Node', { exact: true }).click();

  // Pane context menu should open, clamp, and dismiss with Escape.
  step('open and dismiss pane context menu');
  await page.locator('.react-flow__pane').click({
    button: 'right',
    position: { x: 700, y: 300 },
  });
  await page.locator('.context-menu-enter').getByText('Add Text', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.context-menu-enter').count(), 0, 'Escape should close context menu');

  // Link creation and URL editing cover node-level context menu + generic Dialog.
  step('create link and edit URL');
  await clickToolbar(page, 'Add Link');
  await clickPane(page, 700, 420);
  assert.equal(await nodeCount(page, 'link'), 1, 'link placement should create a node');
  const linkEditor = page.locator('.react-flow__node-link [contenteditable="true"]');
  await linkEditor.fill('Example');
  const linkId = await linkEditor.evaluate((element) => element.closest('.react-flow__node')?.getAttribute('data-id'));
  assert.ok(linkId, 'the new link editor should belong to a React Flow node with a stable data-id');
  await linkEditor.press('Escape');
  // Escape commits the contentEditable value, then React Flow may reconcile its
  // type class and measurement. Reacquire the known node by ID only after that
  // commit, rather than racing a transient `.react-flow__node-link` wrapper.
  await page.waitForFunction((id) => {
    const node = document.querySelector(`.react-flow__node[data-id="${id}"]`);
    const editor = node?.querySelector('[contenteditable]');
    return editor?.getAttribute('contenteditable') === 'false' && editor.innerText === 'Example';
  }, linkId);
  await openNodeMenu(page, page.locator(`.react-flow__node[data-id="${linkId}"]`));
  await page.locator('.context-menu-enter').getByText('Edit URL', { exact: true }).click();
  await page.getByRole('heading', { name: 'Edit URL', exact: true }).waitFor();
  await page.getByPlaceholder('https://...').fill('example.com');
  await page.getByText('Done', { exact: true }).click();
  await page.getByRole('heading', { name: 'Edit URL', exact: true }).waitFor({ state: 'hidden' });

  step('create and navigate a nested canvas');
  await clickToolbar(page, 'Nested Canvas');
  // `clickToolbar` invokes the button from page context so it does not wait
  // for React's placement-mode commit.  Wait for the visible placement cursor
  // before sending the next, real pointer event; otherwise the pane click can
  // race the state update and be treated as an ordinary deselect click.
  await page.locator('div.fixed.pointer-events-none.z-50:has(svg[viewBox="0 0 24 24"])').waitFor();
  await clickPane(page, 850, 250);
  await waitForCount(page.locator('.react-flow__node-group'), (count) => count === 1,
    'nested-canvas placement should create a group');
  await page.locator('.react-flow__node-group').dblclick();
  const backToParent = page.locator('button[title="Back to parent canvas"]');
  await backToParent.waitFor();
  // The back button mounts at the dive animation's midpoint state swap, while
  // the fade-in is still running — and pane double-click is guarded by
  // navigation.isAnimating. Wait for the transition overlay to unmount.
  await page.locator('.canvas-transition-overlay').waitFor({ state: 'detached' });
  await page.locator('.react-flow__pane').dblclick({ position: { x: 500, y: 260 } });
  assert.equal(await nodeCount(page, 'text'), 1, 'double-click should create text inside nested canvas');
  const nestedTextEditor = page.locator('.react-flow__node-text [contenteditable="true"]');
  await nestedTextEditor.fill('Nested smoke text');
  await nestedTextEditor.press('Escape');
  await backToParent.click();
  await backToParent.waitFor({ state: 'hidden' });
  await page.locator('.canvas-transition-overlay').waitFor({ state: 'detached' });
  assert.equal(await nodeCount(page, 'group'), 1, 'returning to parent should preserve nested canvas');

  // Tool state, option menus, settings, and sidebar panels.
  step('exercise tool options and settings');
  await clickToolbar(page, 'Snap to Grid');
  await clickToolbar(page, 'Pen Tool');
  assert.equal(await page.locator('[data-drawing-mode="pen"]').count(), 1, 'pen tool should activate');
  const drawingPolylines = page.locator('svg.pointer-events-none polyline');
  const drawingCountBefore = await drawingPolylines.count();
  const paneBox = await page.locator('.react-flow__pane').boundingBox();
  assert.ok(paneBox, 'canvas pane should have a bounding box');
  await page.mouse.move(paneBox.x + 450, paneBox.y + 520);
  await page.mouse.down();
  await page.mouse.move(paneBox.x + 500, paneBox.y + 550, { steps: 5 });
  await page.mouse.up();
  await waitForCount(drawingPolylines, (n) => n > drawingCountBefore, 'pen drag should create a drawing');
  await clickToolbar(page, 'Undo');
  await waitForCount(drawingPolylines, (n) => n === drawingCountBefore, 'undo should remove the drawing');
  await clickToolbar(page, 'Redo');
  await waitForCount(drawingPolylines, (n) => n > drawingCountBefore, 'redo should restore the drawing');
  await page.getByText('Pen Tool', { exact: true }).evaluate((node) => {
    node.closest('.relative')?.querySelector('button')?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
    );
  });
  await expectVisible(page, 'Color');
  await clickPane(page, 800, 500);

  await page.getByText('Eraser', { exact: true }).evaluate((node) => {
    node.closest('.relative')?.querySelector('button')?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
    );
  });
  await expectVisible(page, 'Erase whole stroke');
  await page.getByText('Erase whole stroke', { exact: true }).click();
  const protectedNodeCount = await nodeCount(page);
  const protectedEdgeCount = await page.locator('.react-flow__edge').count();
  const groupBox = await page.locator('.react-flow__node-group').first().boundingBox();
  assert.ok(groupBox, 'eraser regression needs an overlapping module');
  // Draw across a real module, then erase that stroke in each eraser mode.
  for (const mode of ['Erase whole stroke', 'Erase part of stroke']) {
    await clickToolbar(page, 'Pen Tool');
    const x = groupBox.x + groupBox.width / 2;
    const y = groupBox.y + groupBox.height / 2;
    await page.mouse.move(x - 20, y);
    await page.mouse.down();
    await page.mouse.move(x + 20, y, { steps: 5 });
    await page.mouse.up();
    await page.getByText('Eraser', { exact: true }).evaluate(node => {
      node.closest('.relative')?.querySelector('button')?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    });
    await page.getByText(mode, { exact: true }).click();
    const before = await drawingPolylines.evaluateAll(nodes => nodes.map(n => n.getAttribute('points')).join('|'));
    await page.mouse.click(x, y);
    await page.waitForFunction(previous => [...document.querySelectorAll('svg.pointer-events-none polyline')]
      .map(n => n.getAttribute('points')).join('|') !== previous, before);
    assert.equal(await nodeCount(page), protectedNodeCount, `${mode} preserves modules`);
    assert.equal(await page.locator('.react-flow__edge').count(), protectedEdgeCount, `${mode} preserves connections`);
  }
  await clickToolbar(page, 'Select / Marquee');

  // This deliberately uses Playwright's real pointer sequence instead of the
  // helper's programmatic .click(). React Flow observes pointer gestures in a
  // native capture handler; a toolbar missing nodrag/nopan can look clickable
  // to DOM tests while the canvas consumes a physical press as a pan.
  await page.getByTestId('canvas-settings-button').click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  await page.waitForFunction(() => {
    const panel = document.querySelector('.onboarding-panel');
    if (!panel) return false;
    const transform = getComputedStyle(panel).transform;
    if (transform === 'none') return true;
    const values = transform.match(/^matrix\(([^)]+)\)$/)?.[1].split(',').map(Number);
    return Array.isArray(values)
      && Math.abs(values[0] - 1) < 0.001
      && Math.abs(values[3] - 1) < 0.001
      && Math.abs(values[4]) < 0.001
      && Math.abs(values[5]) < 0.001;
  });
  const settingsPanel = page.locator('.onboarding-panel').filter({
    has: page.getByRole('heading', { name: 'Settings', exact: true }),
  });
  // Every AI call is a human copy/paste handoff now — there is no provider to
  // pick, no API key to store, and no model family to configure. Settings must
  // therefore expose NO AI-provider surface at all. This asserts the ABSENCE of
  // the whole removed section, so a partially-reinstated control (a stray key
  // field, a leftover family dropdown) fails here rather than shipping a
  // setting that silently governs nothing.
  const removedAIControls = [
    'Gemini API', 'Claude API', 'Local AI', 'Check availability', 'Browse…',
  ];
  for (const name of removedAIControls) {
    assert.equal(
      await settingsPanel.getByRole('button', { name, exact: true }).count(), 0,
      `Settings must not expose the removed AI control "${name}"`,
    );
  }
  const removedAILabels = [
    'AI Models & APIs', 'Judgment', 'Extraction', 'Light', 'Generation',
    'Local AI Handoff', 'Service Account', 'Gemini API Key', 'Anthropic API Key',
  ];
  for (const label of removedAILabels) {
    assert.equal(
      await settingsPanel.getByText(label, { exact: true }).count(), 0,
      `Settings must not expose the removed AI control "${label}"`,
    );
  }
  assert.equal(
    await settingsPanel.getByPlaceholder('sk-ant-api...').count(), 0,
    'Settings must not expose an Anthropic API key field',
  );
  assert.equal(await settingsPanel.getByText(/ChatGPT|bridge/i).count(), 0, 'Settings must show no ChatGPT or bridge controls');
  const originalWindowSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(320, 800));
  await page.waitForFunction(() => window.innerWidth <= 320);
  const narrowSettingsLayout = await settingsPanel.evaluate((panel) => {
    const bounds = panel.getBoundingClientRect();
    return {
      clientWidth: panel.clientWidth,
      scrollWidth: panel.scrollWidth,
      left: bounds.left,
      right: bounds.right,
      viewportWidth: window.innerWidth,
    };
  });
  assert(narrowSettingsLayout.scrollWidth <= narrowSettingsLayout.clientWidth + 1, 'narrow Settings must not create horizontal scroll');
  assert(narrowSettingsLayout.left >= -0.5 && narrowSettingsLayout.right <= narrowSettingsLayout.viewportWidth + 0.5, 'narrow Settings must remain inside the viewport');
  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor({ state: 'hidden' });
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), originalWindowSize);
  await page.waitForFunction(width => window.innerWidth >= width - 1, originalWindowSize[0]);

  step('exercise sidebar drag/drop panels and issue reporter');
  await page.locator('button[title="Jobs"]').click();
  await expectVisible(page, 'Job Search Module');
  const jobModuleCard = page.getByText('Job Search Module', { exact: true }).locator('..');
  const canvasPane = page.locator('.react-flow__pane');
  // Module drops land via HTML5 DnD + a React state commit. The sidebar's
  // width transition shifts the canvas beneath the target position, so settle
  // both endpoints before the gesture; then poll for React's node commit.
  await waitForStableBox(jobModuleCard, 'Job Search module card');
  await waitForStableBox(canvasPane, 'canvas pane after opening Jobs sidebar');
  const jobDropPosition = await findTopLevelModuleDropPosition(page);
  await beginDndTrace(page);
  await jobModuleCard.dragTo(
    canvasPane,
    { targetPosition: jobDropPosition },
  );
  const jobDragTrace = await endDndTrace(page);
  const serialisedJobDragTrace = JSON.stringify(jobDragTrace);
  assert(jobDragTrace.some((event) => event.type === 'drop' && event.nodeType === 'jobhub'),
  `Job Search DnD must carry app/node-type to the pane drop (trace=${serialisedJobDragTrace})`);
  try {
    await waitForCount(
      page.locator('.react-flow__node-jobhub'),
      (n) => n === 1,
      `dragging Job Search module should create a hub (trace=${serialisedJobDragTrace})`,
    );
  } catch (error) {
    assert.fail(`${error.message}; rendererErrors=${JSON.stringify(rendererErrors)}`);
  }

  // This is intentionally UI-only: changing a platform must not initiate a
  // scrape. It proves the real rendered Job Search module exposes every scoped
  // source and that its controlled allow-list commits an off/on selection.
  step('Job Search platform allow-list renders and toggles without scraping');
  const jobHub = page.locator('.react-flow__node-jobhub');
  const jobPlatforms = jobHub.getByRole('group', { name: 'Job platforms', exact: true });
  await jobPlatforms.waitFor();
  const platformCheckboxes = jobPlatforms.getByRole('checkbox');
  assert.equal(await platformCheckboxes.count(), 9, 'Job platforms should render every production-scoped source');
  const indeedPlatform = jobPlatforms.getByRole('checkbox', { name: 'Indeed', exact: true });
  await waitForCheckbox(indeedPlatform, true, 'Indeed should be selected by default on a new Job Search module');
  // The React Flow minimap can overlap this node at some test-window sizes.
  // Keyboard activation is geometry-independent and also covers the accessible
  // interaction path for the native checkbox.
  await indeedPlatform.focus();
  await page.keyboard.press('Space');
  await waitForCheckbox(indeedPlatform, false, 'toggling Indeed off should commit the hub allow-list');
  await page.keyboard.press('Space');
  await waitForCheckbox(indeedPlatform, true, 'toggling Indeed on should restore the hub allow-list');

  // Phase B deleted the standalone Target role box and merged it into one
  // free-text "Search Brief" box (still wired to data.jobPreferences on the
  // wire — only the visible label changed). The Boolean-operator advisory
  // was specific to the old literal single-role gate (a typed "NOT"/"-term"
  // there was broadcast to boards verbatim as a doomed search operator); it
  // was deleted along with the box, so there is nothing left to smoke-test
  // for it. What replaces that guarantee is structural: the merged box must
  // actually be present, under its new name, with the old box gone.
  step('Job Search input is a single merged Search Brief box; the old Target role box is gone');
  const briefInput = jobHub.getByRole('textbox', { name: /^Search Brief/i });
  await briefInput.waitFor();
  assert.equal(
    await jobHub.getByRole('textbox', { name: /^Target role/i }).count(), 0,
    'the standalone Target role box must not exist alongside the merged Search Brief box',
  );

  await briefInput.fill('Senior Product Manager roles at large established companies.');
  assert.equal(
    await briefInput.inputValue(), 'Senior Product Manager roles at large established companies.',
    'the typed brief is written through to the hub',
  );

  await page.getByText('Job Board Module', { exact: true }).locator('..').dragTo(
    page.locator('.react-flow__pane'),
    { targetPosition: { x: 120, y: 150 } },
  );
  await waitForCount(page.locator('.react-flow__node-jobboard'), (n) => n === 1, 'dragging Job Board module should create a board');

  await page.locator('button[title="Stats"]').click();
  await expectVisible(page, 'Dashboard');

  await page.locator('button[title="Report a Bug"]').click();
  await page.getByRole('heading', { name: 'Report an Issue', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: 'Report an Issue', exact: true }).waitFor({ state: 'hidden' });

  // Destructive flow must preserve state on cancel and clear on confirmation.
  step('cancel and confirm clear-canvas flow');
  const countBeforeClear = await nodeCount(page);
  await clickToolbar(page, 'Clear Canvas');
  await page.getByRole('heading', { name: 'Clear Canvas', exact: true }).waitFor();
  await page.getByText('Keep Canvas', { exact: true }).click();
  await page.getByRole('heading', { name: 'Clear Canvas', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await nodeCount(page), countBeforeClear, 'canceling clear should preserve nodes');

  await clickToolbar(page, 'Clear Canvas');
  await page.getByText('Clear Unlocked Content', { exact: true }).dblclick();
  await page.getByRole('heading', { name: 'Clear Canvas', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await nodeCount(page), 0, 'confirming clear should remove all nodes');
  assert.equal(await page.title(), 'Untitled*', 'a cleared untitled workspace should remain marked unsaved');

  await clickToolbar(page, 'Undo');
  assert.equal(
    await nodeCount(page),
    countBeforeClear,
    'a rapid confirmation must execute once so one undo restores the canvas',
  );

  assert.deepEqual(rendererErrors, [], 'renderer should not emit runtime errors');

  // Exercise the generated workspace's screen-pagination script in real
  // Chromium. Fixed-height, break-inside blocks make this deterministic: five
  // 180px blocks fit in the letter type area, so 26 blocks require six shadow
  // columns/pages. This specifically guards the fifth-column undercount that
  // occurs when CSS advances by content width while columnIndexOf divides by
  // the outer paper width.
  step('generated application preview reports every shadow page');
  const paginationBlocks = Array.from(
    { length: 26 },
    (_, index) => `<p id="pagination-block-${index + 1}">Pagination block ${index + 1}</p>`,
  ).join('');
  const paginationHtml = buildResumeDocument({
    resumeMainHtml: `<main class="page" role="document">${paginationBlocks}</main>`,
    variantAttrs: 'data-page="letter" data-density="comfortable"',
    docId: 'pagination-smoke',
  }).replace(
    '</style>',
    'main.page > p { box-sizing:border-box;height:180px;margin:0;break-inside:avoid; }</style>',
  );
  await page.setContent(paginationHtml, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(document.querySelector('#ic-resume-panel .ic-page-stage')?.dataset.icPageCount));
  const paginationState = await page.evaluate(() => {
    const stage = document.querySelector('#ic-resume-panel .ic-page-stage');
    const pageElement = stage?.querySelector('main.page');
    const firstBlock = pageElement?.querySelector('[id^="pagination-block-"]');
    const pageStyle = pageElement ? getComputedStyle(pageElement) : null;
    const blockStyle = firstBlock ? getComputedStyle(firstBlock) : null;
    return {
      count: stage?.dataset.icPageCount || '',
      hasRecompute: typeof window.icPageGuidesRecompute === 'function',
      blockCount: pageElement?.querySelectorAll('[id^="pagination-block-"]').length || 0,
      pageWidth: pageElement?.getBoundingClientRect().width || 0,
      pageMinHeight: pageStyle?.minHeight || '',
      paddingTop: pageStyle?.paddingTop || '',
      paddingSide: pageStyle?.paddingLeft || '',
      blockHeight: blockStyle?.height || '',
    };
  });
  assert.equal(
    paginationState.count,
    '6',
    `screen pagination should retain all six fixed-height shadow columns: ${JSON.stringify(paginationState)}`,
  );
  assert.deepEqual(rendererErrors, [], 'generated pagination workspace should not emit runtime errors');
  await assertNoTunnelDescendant(app, 'final check');
  smokePassed = true;
} catch (error) {
  primarySmokeFailure = error;
} finally {
  // Do not let one teardown failure skip any later teardown. Each failure is
  // retained so a passing test can never conceal an undisposed fixture root.
  try {
    await closeElectron(app);
  } catch (error) {
    cleanupFailures.push(error);
  }
  // The roots are attempted even after close/verification errors; unlike a
  // discarded allSettled result, every rejected removal is surfaced below.
  const removals = await Promise.allSettled([
    fs.rm(userDataDir, { recursive: true, force: true }),
    fs.rm(previewFixtureRoot, { recursive: true, force: true }),
  ]);
  for (const result of removals) {
    if (result.status === 'rejected') cleanupFailures.push(result.reason);
  }
}
if (primarySmokeFailure) {
  if (cleanupFailures.length === 0) throw primarySmokeFailure;
  throw new globalThis.AggregateError([primarySmokeFailure, ...cleanupFailures], 'Electron smoke and cleanup failed');
}
if (cleanupFailures.length > 0) throw new globalThis.AggregateError(cleanupFailures, 'Electron smoke cleanup failed');
if (smokePassed) console.log('Electron smoke test passed');
