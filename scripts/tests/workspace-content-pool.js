import assert from 'node:assert/strict';
import {
  parseWorkspaceText,
  poolWorkspaceContent,
  restoreWorkspaceContent,
  WORKSPACE_POOL_KEY,
  WORKSPACE_REF_KEY,
  WORKSPACE_POOLED_HEADER,
  WORKSPACE_SHARED_HEADER,
  WORKSPACE_SHARED_KEY,
  formatPlainWorkspace,
  stringifyWorkspaceSharingValues,
} from '../../shared/electron/ipc/workspaceContentPool.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serializeWorkspaceForSave, serializeWorkspaceForSaveOffThread } from '../../shared/electron/ipc/filesystem.js';
import { mainStallTick, noteMainRequest, noteMainStep, noteSystemSleep, performanceDiagnosticsMarkdown, recordMainPerf } from '../../shared/electron/ipc/perfDiagnostics.js';
import { perfDiagnosticsSnapshot, recordPerf } from '../../shared/src/utils/perfDiagnostics.js';
import { fingerprint, persistenceContentFingerprint } from '../../shared/src/utils/serializationUtils.js';
import { undoHistoryLimit } from '../../shared/src/utils/undoMemoryBudget.js';

const longText = label => `${label} `.repeat(200);
const roundTrip = data => restoreWorkspaceContent(JSON.parse(JSON.stringify(poolWorkspaceContent(data))));

function repeatedCanvas() {
  const assessment = { matches: [{ detail: longText('match') }], score: 7 };
  const snippet = longText('snippet');
  return {
    schemaVersion: 11,
    nodes: [{
      id: 'hub', type: 'jobhub', data: {
        scoredJobs: [{ title: 'A', snippet, preferenceAssessment: { ...assessment } }],
        preferenceCandidatePool: [{ title: 'A', snippet, preferenceAssessment: { ...assessment } }],
        preferenceEvaluation: { audits: [{ index: 0, matches: assessment.matches.map(item => ({ ...item })) }] },
      },
    }],
    edges: [], drawings: [],
  };
}

// Reads one app-process PERF kind's run count and reason counts from the report.
function perfKind(labelStart) {
  const line = performanceDiagnosticsMarkdown().split('\n').find(row => row.startsWith(`- **${labelStart}`)) || '';
  const count = /:\*\* (\d+) recorded/u.exec(line)?.[1];
  const reasons = Object.fromEntries([...(/by reason: ([^·]+)/u.exec(line)?.[1] || '').matchAll(/([a-z-]+) (\d+)/gu)]
    .map(([, code, n]) => [code, Number(n)]));
  return { line, count: count ? Number(count) : 0, reasons };
}
const POOLED = 'Auto-save: removing repeated content';
const UNPOOLED = 'Auto-save: separate process finished but kept the plain form';
const FAILED = 'Auto-save: separate process failed';

export default [
  { name: 'Canvas pool stores repeated content once and restores the exact saved text', run() {
    const data = repeatedCanvas();
    const plain = JSON.stringify(data);
    const pooled = JSON.stringify(poolWorkspaceContent(data));
    assert.ok(pooled.length < plain.length * 0.6, 'repeats are not stored again');
    assert.equal(pooled.split('snippet snippet snippet').length > 1, true);
    assert.equal(JSON.stringify(restoreWorkspaceContent(JSON.parse(pooled))), plain);
  } },
  { name: 'Restored canvas copies are independent, so editing one job cannot change another', run() {
    const restored = roundTrip(repeatedCanvas());
    const { scoredJobs, preferenceCandidatePool } = restored.nodes[0].data;
    assert.deepEqual(scoredJobs[0].preferenceAssessment, preferenceCandidatePool[0].preferenceAssessment);
    assert.notEqual(scoredJobs[0].preferenceAssessment, preferenceCandidatePool[0].preferenceAssessment);
    scoredJobs[0].preferenceAssessment.matches[0].detail = 'edited';
    assert.notEqual(preferenceCandidatePool[0].preferenceAssessment.matches[0].detail, 'edited');
  } },
  { name: 'Canvas pool keeps JSON meaning for key order, odd values and __proto__ keys', run() {
    const text = longText('value');
    const hostileKey = JSON.parse(`{"__proto__":{"text":${JSON.stringify(text)}},"after":1}`);
    const data = {
      nodes: [
        { a: text, b: 1 }, { b: 1, a: text },
        { skipped: undefined, fn: () => 1, nan: Number.NaN, list: [undefined, Number.POSITIVE_INFINITY], when: new Date(0), repeat: text },
        hostileKey, JSON.parse(JSON.stringify(hostileKey)),
      ],
    };
    const restored = roundTrip(data);
    assert.equal(JSON.stringify(restored), JSON.stringify(data));
    assert.equal(Object.getPrototypeOf(restored.nodes[3]), Object.prototype);
  } },
  { name: 'Canvas pool leaves unrepeated or reserved-key data in the plain form', run() {
    assert.equal(poolWorkspaceContent({ nodes: [{ text: longText('once') }] }), null);
    const collision = { nodes: [{ a: longText('x'), b: longText('x'), c: { [WORKSPACE_REF_KEY]: 0 } }] };
    assert.equal(poolWorkspaceContent(collision), null);
    assert.equal(JSON.parse(serializeWorkspaceForSave(collision)).nodes[0].c[WORKSPACE_REF_KEY], 0);
    assert.equal(WORKSPACE_POOL_KEY in JSON.parse(serializeWorkspaceForSave(collision)), false);
  } },
  { name: 'A plain older canvas loads unchanged, and a damaged or newer pool is refused', run() {
    const older = { nodes: [{ id: 'n' }], edges: [] };
    assert.equal(restoreWorkspaceContent(older), older);
    assert.throws(() => restoreWorkspaceContent({ nodes: [], [WORKSPACE_POOL_KEY]: { version: 2, values: [] } }), /newer or unknown/);
    assert.throws(() => restoreWorkspaceContent({ nodes: [{ [WORKSPACE_REF_KEY]: 5 }], [WORKSPACE_POOL_KEY]: { version: 1, values: [] } }), /broken content reference/);
  } },
  { name: 'A saved canvas with repeats is written pooled and restores to the same content', run() {
    const data = repeatedCanvas();
    const saved = serializeWorkspaceForSave(data);
    assert.equal(JSON.stringify(parseWorkspaceText(saved)), JSON.stringify(data));
    assert.throws(() => JSON.parse(saved), SyntaxError, 'a build without the pool refuses this file instead of saving references back');
  } },
  { name: 'Saving in the worker process writes exactly what saving on the main thread writes', async run() {
    const repeated = repeatedCanvas();
    const pooledBefore = perfKind(POOLED).count;
    const unpooledBefore = perfKind(UNPOOLED).count;
    assert.equal(await serializeWorkspaceForSaveOffThread(repeated), serializeWorkspaceForSave(repeated));
    assert.equal(perfKind(POOLED).count, pooledBefore + 1, 'a pooled save is recorded as pooled');
    const plain = { schemaVersion: 11, nodes: [{ id: 'n', data: { text: 'short' } }], edges: [] };
    assert.equal(await serializeWorkspaceForSaveOffThread(plain), JSON.stringify(plain));
    assert.equal(perfKind(POOLED).count, pooledBefore + 1, 'a plain result is not counted as a pooled save');
    assert.equal(perfKind(UNPOOLED).count, unpooledBefore + 1, 'a plain result has its own PERF kind');
  } },
  { name: 'A save worker that dies (out of memory, crash, timeout) saves the canvas plain and leaves the app running', async run() {
    // 2026-11-22: a save worker *thread* that ran out of memory aborted the whole
    // app, because Electron shares one heap between all threads. The worker is
    // now a separate process; whatever happens to it, this process carries on.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-save-worker-'));
    try {
      const repeated = repeatedCanvas();
      // The fixture shares one `matches` array between two rows, so the plain
      // form writes it once under the v2 header.
      const { text: sharedText, shared } = stringifyWorkspaceSharingValues(repeated);
      const plainText = formatPlainWorkspace(sharedText, { shared });
      const failedBefore = perfKind(FAILED);
      const aborts = path.join(dir, 'aborts.mjs');
      fs.writeFileSync(aborts, "process.stdin.resume(); process.stdin.on('end', () => process.abort());\n");
      assert.equal(await serializeWorkspaceForSaveOffThread(repeated, { workerPath: aborts }), plainText, 'an aborted worker means a plain save');
      const garbled = path.join(dir, 'garbled.mjs');
      fs.writeFileSync(garbled, "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('?'));\n");
      assert.equal(await serializeWorkspaceForSaveOffThread(repeated, { workerPath: garbled }), plainText, 'an unreadable reply means a plain save');
      const stuck = path.join(dir, 'stuck.mjs');
      fs.writeFileSync(stuck, 'setInterval(() => {}, 1000);\n');
      assert.equal(await serializeWorkspaceForSaveOffThread(repeated, { workerPath: stuck, timeoutMs: 300 }), plainText, 'a stuck worker is killed and the save goes out plain');
      assert.equal(await serializeWorkspaceForSaveOffThread(repeated, { workerPath: path.join(dir, 'missing.mjs') }), plainText, 'a missing worker file means a plain save');
      assert.equal(parseWorkspaceText(plainText).nodes.length, repeated.nodes.length, 'the plain save restores the same canvas');
      const failed = perfKind(FAILED);
      assert.equal(failed.count, failedBefore.count + 4, 'every failed process leaves a PERF row');
      const grew = code => (failed.reasons[code] || 0) - (failedBefore.reasons[code] || 0);
      assert.deepEqual({ exit: grew('exit'), 'no-result': grew('no-result'), timeout: grew('timeout'), other: grew('other') },
        { exit: 2, 'no-result': 1, timeout: 1, other: 0 }, 'each failure is filed under its fixed reason');
      assert.match(failed.line, /by reason: /u);
      assert.doesNotMatch(performanceDiagnosticsMarkdown(), /app process because the worker failed|worker thread/u, 'the removed retry and the old worker thread are not described');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } },
  { name: 'An object in several places is written once and loads back as one object', run() {
    // The 2026-11-23 failure: a Board plan held the same 160MB rollback under
    // three keys, so plain JSON wrote it three times and outgrew the string limit.
    const rollback = { version: 1, sourceId: 'hub', previousData: { scoredJobs: [{ title: 'A', snippet: longText('row') }] } };
    const data = {
      nodes: [{ id: 'board', type: 'jobboard', data: { boardScanResume: {
        activeSourceRollback: rollback,
        activeSourceRollbacks: { hub: rollback },
        rescoreFollowUps: { hub: { capability: 'c', rollback } },
      } } }],
      edges: [],
    };
    const plain = JSON.stringify(data);
    const { text, shared } = stringifyWorkspaceSharingValues(data);
    assert.equal(shared, true);
    assert.equal(text.split(longText('row')).length - 1, 1, 'the shared rollback is written once');
    assert(text.length < plain.length / 2);
    const saved = serializeWorkspaceForSave(data);
    assert(saved.startsWith(WORKSPACE_SHARED_HEADER), 'shared values need the v2 header');
    assert.throws(() => JSON.parse(saved), 'a reader without this format refuses the file instead of loading references as data');
    const loaded = parseWorkspaceText(saved);
    assert.equal(JSON.stringify(loaded), plain, 'the loaded canvas is the same canvas');
    const plan = loaded.nodes[0].data.boardScanResume;
    assert.equal(plan.activeSourceRollback, plan.activeSourceRollbacks.hub, 'one object again, as memory held it');
    assert.equal(plan.activeSourceRollback, plan.rescoreFollowUps.hub.rollback);
    assert(!Object.hasOwn(loaded, WORKSPACE_SHARED_KEY));
  } },
  { name: 'Shared values nest, empty and repeated-free canvases stay plain JSON', run() {
    const inner = { text: longText('inner') };
    const outer = { inner, again: inner, label: 'outer' };
    const data = { nodes: [{ a: outer }, { b: outer }, { c: inner }], empty: [], emptyAgain: [] };
    data.emptyAgain = data.empty;
    const { text, shared } = stringifyWorkspaceSharingValues(data);
    assert.equal(shared, true);
    const loaded = parseWorkspaceText(WORKSPACE_SHARED_HEADER + text);
    assert.equal(JSON.stringify(loaded), JSON.stringify(data));
    assert.equal(loaded.nodes[0].a, loaded.nodes[1].b);
    assert.equal(loaded.nodes[0].a.inner, loaded.nodes[2].c);
    assert.equal(loaded.nodes[0].a.inner, loaded.nodes[0].a.again);
    const unshared = { nodes: [{ id: 'x', data: { when: new Date(0), list: [1, 2] } }] };
    assert.deepEqual(stringifyWorkspaceSharingValues(unshared), { text: JSON.stringify(unshared), shared: false });
    assert.equal(serializeWorkspaceForSave(unshared), JSON.stringify(unshared), 'nothing shared, nothing repeated: the file is plain JSON as before');
    const reserved = { nodes: [outer, outer], [WORKSPACE_SHARED_KEY]: 'user data' };
    assert.deepEqual(stringifyWorkspaceSharingValues(reserved), { text: JSON.stringify(reserved), shared: false }, 'a reserved key keeps the plain form');
    assert.throws(() => parseWorkspaceText(`${WORKSPACE_SHARED_HEADER}{"a":{"$canvasShared":3},"${WORKSPACE_SHARED_KEY}":[]}`), /broken shared-value reference/);
  } },
  { name: 'Shared values survive content pooling in the save process and a plain fallback', async run() {
    const rollback = { version: 1, previousData: { pool: [{ snippet: longText('pool') }], other: longText('other') } };
    const data = { nodes: [{ id: 'board', data: { plan: { one: rollback, two: { hub: rollback } } } }, { id: 'hub', data: { pool: [{ snippet: longText('pool') }] } }] };
    const plain = JSON.stringify(data);
    const pooled = await serializeWorkspaceForSaveOffThread(data);
    assert(pooled.startsWith(WORKSPACE_SHARED_HEADER), 'pooled text with shared values carries the v2 header');
    const loaded = parseWorkspaceText(pooled);
    assert.equal(JSON.stringify(loaded), plain);
    assert.equal(loaded.nodes[0].data.plan.one, loaded.nodes[0].data.plan.two.hub);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-shared-'));
    try {
      const fails = path.join(dir, 'fails.mjs');
      fs.writeFileSync(fails, "process.stdin.resume(); process.stdin.on('end', () => process.exit(3));\n");
      const fallback = await serializeWorkspaceForSaveOffThread(data, { workerPath: fails });
      assert(fallback.startsWith(WORKSPACE_SHARED_HEADER) && !fallback.startsWith(WORKSPACE_POOLED_HEADER));
      const back = parseWorkspaceText(fallback);
      assert.equal(JSON.stringify(back), plain);
      assert.equal(back.nodes[0].data.plan.one, back.nodes[0].data.plan.two.hub);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } },
  { name: 'The load-time fingerprint writes a shared object once, like the save', run() {
    const rollback = { version: 1, sourceId: 'hub', previousData: { snippet: longText('fp') } };
    const board = { id: 'board', type: 'jobboard', position: { x: 0, y: 0 }, data: { boardScanResume: {
      activeSourceRollback: rollback, activeSourceRollbacks: { hub: rollback }, rescoreFollowUps: { hub: { rollback } },
    } } };
    const text = persistenceContentFingerprint({ nodes: [board], edges: [], drawings: [] });
    assert.equal(text.split(longText('fp')).length - 1, 1, 'not expanded, so a canvas the save can write the window can also compare');
    const loaded = parseWorkspaceText(serializeWorkspaceForSave({ nodes: [board], edges: [], drawings: [] }));
    assert.equal(persistenceContentFingerprint(loaded), text, 'the reopened canvas fingerprints the same as the one saved');
    const edited = structuredClone(board);
    edited.data.boardScanResume.activeSourceRollback.previousData.snippet += '!';
    assert.notEqual(persistenceContentFingerprint({ nodes: [edited], edges: [], drawings: [] }), text);
  } },
  { name: 'Undo fingerprint and size are remembered per node and still see every edit', run() {
    const card = { id: 'a', type: 'jobcard', position: { x: 0, y: 0 }, data: { description: longText('listing') } };
    const other = { id: 'b', type: 'text', position: { x: 5, y: 5 }, data: { text: 'note' } };
    const before = fingerprint({ nodes: [card, other], edges: [], drawings: [] });
    assert.equal(fingerprint({ nodes: [structuredClone(card), other], edges: [], drawings: [] }), before, 'equal content in a new object fingerprints the same');
    assert.notEqual(fingerprint({ nodes: [{ ...card, position: { x: 1, y: 0 } }, other], edges: [], drawings: [] }), before);
    assert.notEqual(fingerprint({ nodes: [{ ...card, data: { ...card.data, description: `${card.data.description}!` } }, other], edges: [], drawings: [] }), before);
    assert.notEqual(fingerprint({ nodes: [other, card], edges: [], drawings: [] }), before);
    const big = { id: 'big', data: { payload: 'x'.repeat(4 * 1024 * 1024) } };
    const first = undoHistoryLimit({ nodes: [big, other], edges: [], drawings: [] }, 100);
    assert.equal(undoHistoryLimit({ nodes: [big, other], edges: [], drawings: [] }, 100), first);
    assert(first < 100 && undoHistoryLimit({ nodes: [other], edges: [], drawings: [] }, 100) === 100);
  } },

  { name: 'PERF lines say what a save sent, name the stall time basis and label the hand-over accurately', run() {
    const at = Date.UTC(2026, 10, 23, 7, 0, 0);
    const report = performanceDiagnosticsMarkdown({
      observedForMs: 60000, stallObserver: 'active',
      kinds: {
        'save-handoff': { count: 2, worstMs: 12601, recent: [
          { at, ms: 12601, nodes: 872, sent: { records: 3, parts: 2, calls: 1, largest: 'jobhub' } },
          { at: at - 1000, ms: 2, sent: { records: 1, parts: 0, calls: 1, largest: 'secret title' } },
          { at: at - 2000, ms: 3, sent: { records: 0, parts: 0, calls: 2, whole: true } },
        ] },
        stall: { count: 1, worstMs: 400, recent: [{ at, ms: 400 }] },
      },
    });
    assert.match(report, /12601 ms · 872 nodes on the open level · sent 3 records \(2 parts\) in 1 call · largest: jobhub/u);
    assert.match(report, /2 ms · sent 1 record \(0 parts\) in 1 call\n/u, 'a type word outside the list is dropped');
    assert.match(report, /3 ms · sent the whole canvas in 2 calls/u);
    assert.match(report, /Window could not respond[^\n]*newest first · each time is when the stall ended:/u);
    assert.match(report, /longest single blocked stretch/u);
    assert.doesNotMatch(report, /start to confirmed write|does not block\)\n.*start/u);
  } },

  { name: 'PERF keeps the worst app-process entry visible after newer small ones evict it from the ring', run() {
    recordMainPerf('save-request', 34655, 108);
    for (let i = 0; i < 40; i++) recordMainPerf('save-request', 5);
    const line = performanceDiagnosticsMarkdown().split('\n').find(row => row.startsWith('  - worst: ') && row.includes('34655 ms')) || '';
    assert.match(line, /worst: \d{4}-\d\d-\d\dT[^ ]+ · 34655 ms · 108 MB/u);
  } },
  { name: 'PERF keeps the worst window-side entry visible after newer small ones push it out of the shown rows', run() {
    // Bug report 2026-12-06: "worst 26493 ms" for whole auto-saves with no worst row to place it in time.
    recordPerf('save-total', 26493, 812);
    for (let i = 0; i < 40; i++) recordPerf('save-total', 900 + i, 812);
    const snapshot = perfDiagnosticsSnapshot();
    assert.equal(snapshot.kinds['save-total'].worst.ms, 26493);
    assert.equal(snapshot.kinds['save-total'].recent.some(entry => entry.ms === 26493), false, 'the ring no longer holds it');
    const line = performanceDiagnosticsMarkdown(snapshot).split('\n').find(row => row.startsWith('  - worst: ') && row.includes('26493 ms')) || '';
    assert.match(line, /worst: \d{4}-\d\d-\d\dT[^ ]+ · 26493 ms · 812 nodes on the open level/u);
  } },
  { name: 'PERF does not count the time the computer slept as an app-process stall', run() {
    // Bug report 2026-12-04: a 933676 ms "could not respond" ended inside a suspend/resume pair.
    const t = 1_000_000_000;
    noteSystemSleep(false, t);
    assert.equal(mainStallTick(t + 100), 0, 'an on-time tick');
    assert.equal(mainStallTick(t + 700), 500, 'a busy app process is still a stall');
    noteSystemSleep(true, t + 800);
    assert.equal(mainStallTick(t + 800 + 933_776), 0, 'a dark-wake tick during sleep records nothing');
    noteSystemSleep(false, t + 2_000_000);
    assert.equal(mainStallTick(t + 2_000_100), 0, 'the first tick after resume measures from the resume, not from before sleep');
    assert.equal(mainStallTick(t + 2_000_500), 300);
  } },
  { name: 'PERF names the app requests that ran during an app-process stall', run() {
    // Bug report 2026-12-05: 122 stalls of 200-550 ms with nothing saying what the process was doing.
    const t = 3_000_000_000;
    noteSystemSleep(false, t);
    noteMainRequest('board-intake-state', true);
    noteMainRequest('board-intake-state', false);
    assert.equal(mainStallTick(t + 100), 0, 'an on-time tick forgets requests that ended before it');
    noteMainRequest('board-intake-step', true);
    noteMainRequest('non-api-ai-submit', true);
    noteMainRequest('non-api-ai-submit', false);
    noteMainRequest('Not A Channel/with path', true);
    assert.equal(mainStallTick(t + 600), 400);
    assert.equal(mainStallTick(t + 1_100), 400, 'a request still running is named again');
    noteMainRequest('board-intake-step', false);
    assert.equal(mainStallTick(t + 1_200), 0);
    assert.equal(mainStallTick(t + 1_700), 400, 'a stall with nothing running says so');
    const report = performanceDiagnosticsMarkdown();
    assert.ok(report.includes('400 ms · during: board-intake-step, non-api-ai-submit'), report);
    assert.ok(report.includes('400 ms · during: board-intake-step\n'), 'the next stall names only what was still running');
    assert.ok(report.includes('400 ms · during: no app request'), 'an empty window is reported, not omitted');
    assert.ok(!report.includes('board-intake-state'), 'a request that ended before the stall window is not blamed');
    assert.ok(!/with path|Not A Channel/u.test(report), 'only code channel names are recorded');
    assert.match(report, /most often during: [^\n]*board-intake-step 2[,· ]/u, "the header counts every stall a request ran in");
  } },
  { name: 'PERF names the step of a long request the app process was blocked in', run() {
    // Bug report 2026-12-08: 341 stalls "during: board-intake-step", a request that runs for minutes.
    const t = 5_000_000_000;
    noteSystemSleep(false, t);
    noteMainRequest('board-intake-step', true);
    // A step entered long before the stall, and steps entered while a healthy process ticked on time.
    noteMainStep('intake:evaluate', t + 10);
    assert.equal(mainStallTick(t + 100), 0);
    noteMainStep('intake:score', t + 150);
    assert.equal(mainStallTick(t + 200), 0);
    // The block: save is entered, nothing else runs for 520 ms, then the next step is entered.
    noteMainStep('intake:save', t + 230);
    noteMainStep('intake:evaluate', t + 750);
    noteMainStep('not a step/with path', t + 760);
    assert.equal(mainStallTick(t + 800), 500);
    // A stall with no new mark: the step entered last is still the one running,
    // even after another request starts and ends beside it.
    noteMainRequest('save-workspace', true);
    noteMainRequest('save-workspace', false);
    assert.equal(mainStallTick(t + 1_300), 400);
    noteMainRequest('board-intake-step', false);
    assert.equal(mainStallTick(t + 1_400), 0);
    const report = performanceDiagnosticsMarkdown();
    assert.ok(report.includes('500 ms · during: board-intake-step · longest stretch: 520 ms after step intake:save'), report);
    assert.ok(report.includes('400 ms · during: board-intake-step, save-workspace · longest stretch: 500 ms after step intake:evaluate'), report);
    assert.match(report, /longest stretch most often after step: [^\n]*intake:evaluate 1[^\n]*intake:save 1/u);
    assert.ok(!/with path|not a step/u.test(report), 'only code step labels are recorded');
    // Report 2026-12-09: once the marking request ended, its last step was blamed for
    // every later stall, hours later and in other requests. A request that marks
    // nothing, and a stall with no request, name no step and add to no step's count.
    assert.equal(mainStallTick(t + 1_500), 0);
    noteMainRequest('save-workspace', true);
    assert.equal(mainStallTick(t + 2_200), 600);
    noteMainRequest('save-workspace', false);
    assert.equal(mainStallTick(t + 2_300), 0);
    assert.equal(mainStallTick(t + 2_700), 300);
    const later = performanceDiagnosticsMarkdown();
    assert.match(later, /600 ms · during: save-workspace · heap \d+ MB\n/u, 'no step is claimed when none was marked');
    assert.match(later, /300 ms · during: no app request(?: · heap \d+ MB)?\n/u, 'a stall with nothing running names no step');
    // Other test files record real stalls into the same counters in a full run,
    // so check only that these two steps were not counted again.
    const stepTotals = later.split('\n').find(l => l.includes('most often after step')) || '';
    assert.match(stepTotals, /after step: [^\n]*\bintake:evaluate 1\b/u, stepTotals);
    assert.match(stepTotals, /after step: [^\n]*\bintake:save 1\b/u, `later stalls do not raise the step totals: ${stepTotals}`);
  } },
  { name: 'PERF lists stalls recorded in the same millisecond newest first, so a burst never hides the latest', run() {
    const t = 7_000_000_000;
    noteSystemSleep(false, t);
    for (let i = 0; i < 12; i += 1) assert.equal(mainStallTick(t + (i + 1) * 300), 200);
    noteMainRequest('save-workspace', true);
    assert.equal(mainStallTick(t + 12 * 300 + 410), 310);
    noteMainRequest('save-workspace', false);
    // One quiet tick so the ended request leaves the window for the next test.
    assert.equal(mainStallTick(t + 12 * 300 + 510), 0);
    const report = performanceDiagnosticsMarkdown();
    const section = report.slice(Math.max(0, report.indexOf('App process could not respond')));
    const shown = section.split('\n').filter(line => / ms · during: /u.test(line) && !line.includes('worst:'));
    assert.match(shown[0] || '', /310 ms · during: save-workspace/u, `the newest stall is listed first: ${shown.slice(0, 3).join(' | ')}`);
  } },
  { name: 'PERF keeps the last step of a request that ended inside the stalled window', run() {
    // A stall is seen at the next tick, after the request has already ended and while its
    // reply is copied: that window still credits the request's last step; the next does not.
    const t = 6_000_000_000;
    noteSystemSleep(false, t);
    noteMainRequest('board-intake-step', true);
    noteMainStep('intake:reply', t + 20);
    noteMainRequest('board-intake-step', false);
    assert.equal(mainStallTick(t + 400), 300);
    assert.equal(mainStallTick(t + 900), 400);
    const report = performanceDiagnosticsMarkdown();
    assert.match(report, /300 ms · during: board-intake-step · longest stretch: 380 ms after step intake:reply/u, report);
    assert.match(report, /400 ms · during: no app request(?: · heap \d+ MB)?\n/u, 'the following stall names no step');
  } },
];
