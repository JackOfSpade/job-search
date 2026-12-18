import strictAssert from 'node:assert/strict';
import fs from 'node:fs';
import { __resetInRunSolveForTests, createInRunSolveGate, listInRunSolveSources, requestInRunSolve } from '../../shared/electron/ipc/jobs/inRunSolve.js';
import { mergeSourceProgress } from '../../shared/src/utils/sourceProgress.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const track = (promise) => {
  const state = { done: false, value: undefined };
  promise.then((value) => { state.done = true; state.value = value; });
  return state;
};
const gateFor = (overrides = {}) => createInRunSolveGate({ nodeId: 'n1', runId: 'r1', enabled: true, logger: null, ...overrides });
const fresh = async (fn) => {
  __resetInRunSolveForTests();
  try { await fn(); } finally { __resetInRunSolveForTests(); }
};

export default [
  {
    name: 'in-run solve: a waiting source gets the Solve request, and settle resolves the IPC caller with accepted:true',
    run: () => fresh(async () => {
      const gate = gateFor();
      const other = gate.enter();
      const unit = gate.enter();
      const waiting = track(unit.waitForSolve({ sourceId: 'indeed', warning: { severity: 'block' }, signal: new AbortController().signal }));
      await tick();
      strictAssert.equal(waiting.done, false, 'waits while another unit is active');
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), ['indeed']);
      const ipc = track(requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'indeed', autoSolve: false }));
      await tick();
      strictAssert.equal(waiting.done, true);
      strictAssert.equal(waiting.value.kind, 'solve');
      strictAssert.equal(ipc.done, false, 'the IPC caller waits for settle');
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), [], 'slot removed once handed off');
      waiting.value.request.settle({ outcome: 'cleared' });
      await tick();
      strictAssert.deepEqual(ipc.value, { accepted: true, outcome: 'cleared' });
      other.leave();
      unit.leave();
    }),
  },
  {
    name: 'in-run solve: a second request while the first is in flight is refused busy; settle is idempotent',
    run: () => fresh(async () => {
      const gate = gateFor();
      const other = gate.enter();
      const unit = gate.enter();
      const waiting = unit.waitForSolve({ sourceId: 'google', signal: new AbortController().signal });
      const first = requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'google' });
      const { request } = await waiting;
      strictAssert.deepEqual(await requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'google' }), { accepted: false, reason: 'busy' });
      request.settle({ outcome: 'not-cleared' });
      request.settle({ outcome: 'cleared' });
      strictAssert.deepEqual(await first, { accepted: true, outcome: 'not-cleared' }, 'the first settle wins');
      other.leave();
      unit.leave();
    }),
  },
  {
    name: 'in-run solve: no waiting slot is refused no-slot, and auto-solve is refused even with a slot',
    run: () => fresh(async () => {
      strictAssert.deepEqual(await requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'indeed' }), { accepted: false, reason: 'no-slot' });
      const gate = gateFor();
      const other = gate.enter();
      const unit = gate.enter();
      const waiting = track(unit.waitForSolve({ sourceId: 'indeed', signal: new AbortController().signal }));
      await tick();
      strictAssert.deepEqual(await requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'indeed', autoSolve: true }), { accepted: false, reason: 'auto-solve' });
      strictAssert.equal(waiting.done, false, 'an auto-solve refusal leaves the slot waiting');
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), ['indeed']);
      other.leave();
      await tick();
      strictAssert.deepEqual(waiting.value, { kind: 'quiet' });
      unit.leave();
    }),
  },
  {
    name: 'in-run solve: two blocked sources never wait on each other (both go quiet)',
    run: () => fresh(async () => {
      const gate = gateFor();
      const a = gate.enter();
      const b = gate.enter();
      const signal = new AbortController().signal;
      const waitA = track(a.waitForSolve({ sourceId: 'indeed', signal }));
      await tick();
      strictAssert.equal(waitA.done, false, 'b is still active');
      const waitB = track(b.waitForSolve({ sourceId: 'zip_recruiter', signal }));
      await tick();
      strictAssert.deepEqual(waitA.value, { kind: 'quiet' });
      strictAssert.deepEqual(waitB.value, { kind: 'quiet' });
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), []);
    }),
  },
  {
    name: 'in-run solve: a waiting source stays waiting while another unit is active, and goes quiet when it leaves',
    run: () => fresh(async () => {
      const gate = gateFor();
      const http = gate.enter();
      const browser = gate.enter();
      const waiting = track(browser.waitForSolve({ sourceId: 'glassdoor', signal: new AbortController().signal }));
      await tick();
      await tick();
      strictAssert.equal(waiting.done, false);
      http.leave();
      await tick();
      strictAssert.deepEqual(waiting.value, { kind: 'quiet' });
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), []);
    }),
  },
  {
    name: 'in-run solve: a unit working on a Solve counts as active, so another waiter is not released quiet',
    run: () => fresh(async () => {
      const gate = gateFor();
      const a = gate.enter();
      const b = gate.enter();
      const signal = new AbortController().signal;
      const waitA = a.waitForSolve({ sourceId: 'indeed', signal });
      const ipc = requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'indeed' });
      const { request } = await waitA; // a is active again, working the Solve
      const waitB = track(b.waitForSolve({ sourceId: 'google', signal }));
      await tick();
      strictAssert.equal(waitB.done, false, 'b waits while a works the Solve');
      request.settle({ outcome: 'cleared' });
      await ipc;
      a.leave();
      await tick();
      strictAssert.deepEqual(waitB.value, { kind: 'quiet' });
    }),
  },
  {
    name: 'in-run solve: aborting the signal resolves aborted and removes the slot',
    run: () => fresh(async () => {
      const gate = gateFor();
      const other = gate.enter();
      const unit = gate.enter();
      const controller = new AbortController();
      const waiting = track(unit.waitForSolve({ sourceId: 'indeed', signal: controller.signal }));
      await tick();
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), ['indeed']);
      controller.abort();
      await tick();
      strictAssert.deepEqual(waiting.value, { kind: 'aborted' });
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), []);
      strictAssert.deepEqual(await requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'indeed' }), { accepted: false, reason: 'no-slot' });
      // An already-aborted signal does not register a slot at all.
      strictAssert.deepEqual(await unit.waitForSolve({ sourceId: 'indeed', signal: controller.signal }), { kind: 'aborted' });
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), []);
      other.leave();
      unit.leave();
    }),
  },
  {
    name: 'in-run solve: a disabled gate answers quiet at once and registers no slot',
    run: () => fresh(async () => {
      const gate = gateFor({ enabled: false });
      const other = gate.enter();
      const unit = gate.enter();
      strictAssert.deepEqual(await unit.waitForSolve({ sourceId: 'indeed', signal: new AbortController().signal }), { kind: 'quiet' });
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), []);
      strictAssert.deepEqual(await requestInRunSolve({ nodeId: 'n1', runId: 'r1', sourceId: 'indeed' }), { accepted: false, reason: 'no-slot' });
      other.leave();
      unit.leave();
    }),
  },
  {
    name: 'in-run solve: listing is scoped by node and run, sorted, and leave() twice is harmless',
    run: () => fresh(async () => {
      const gate = gateFor();
      const keeper = gate.enter();
      const a = gate.enter();
      const b = gate.enter();
      const signal = new AbortController().signal;
      const waitB = track(b.waitForSolve({ sourceId: 'zip_recruiter', signal }));
      const waitA = track(a.waitForSolve({ sourceId: 'indeed', signal }));
      await tick();
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r1'), ['indeed', 'zip_recruiter']);
      strictAssert.deepEqual(listInRunSolveSources('n1', 'r2'), [], 'another run sees nothing');
      strictAssert.deepEqual(listInRunSolveSources('n2', 'r1'), [], 'another node sees nothing');
      strictAssert.deepEqual(listInRunSolveSources('n1', null), []);
      strictAssert.deepEqual(await requestInRunSolve({ nodeId: 'n1', runId: 'r2', sourceId: 'indeed' }), { accepted: false, reason: 'no-slot' });
      keeper.leave();
      keeper.leave();
      await tick();
      strictAssert.deepEqual(waitA.value, { kind: 'quiet' });
      strictAssert.deepEqual(waitB.value, { kind: 'quiet' });
      // A second leave must not drive the count negative: a new unit still waits for the next one.
      keeper.leave();
      const next = gate.enter();
      const peer = gate.enter();
      const waiting = track(next.waitForSolve({ sourceId: 'google', signal }));
      await tick();
      strictAssert.equal(waiting.done, false, 'peer is still active');
      peer.leave();
      peer.leave();
      await tick();
      strictAssert.deepEqual(waiting.value, { kind: 'quiet' });
    }),
  },
  {
    name: 'in-run solve: search-jobs waits for a Solve before marking Indeed and the manual sources terminal, and always leaves the gate',
    run: () => {
      const source = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      const indeedStart = source.indexOf('const runIndeedBranch = async (unit) =>');
      const manualStart = source.indexOf('const runManualSourceBranch = async (sid, orderIndex, unit) =>');
      const hasIndeed = source.indexOf('const hasIndeed = browserOrder.includes');
      strictAssert.ok(indeedStart > 0 && manualStart > indeedStart && hasIndeed > manualStart);
      const indeed = source.slice(indeedStart, manualStart);
      const manual = source.slice(manualStart, hasIndeed);
      const waitAt = indeed.indexOf('unit.waitForSolve(');
      const terminalAt = indeed.lastIndexOf("markGatheredSourceTerminal('indeed', [indeedResult])");
      strictAssert.ok(waitAt > 0 && terminalAt > waitAt, 'indeed waits before its terminal mark');
      const manualWaitAt = manual.indexOf('unit.waitForSolve(');
      const manualTerminalAt = manual.indexOf('markGatheredSourceTerminal(sid, r)');
      strictAssert.ok(manualWaitAt > 0 && manualTerminalAt > manualWaitAt, 'manual sources wait before their terminal mark');
      strictAssert.match(source, /const unit = inRunSolveGate\.enter\(\);[\s\S]*?finally \{\s*unit\.leave\(\);/, 'each browser branch leaves in finally');
      strictAssert.match(source, /const httpUnit = inRunSolveGate\.enter\(\);[\s\S]*?finally \{ httpUnit\.leave\(\); \}/, 'the HTTP branch leaves in finally');
      strictAssert.match(source, /enabled: !!canvasFilePath && process\.env\.INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES !== '1'/, 'unsaved canvases and sequential mode disable the gate');
    },
  },
  {
    name: 'in-run solve: the progress that restarts a cleared source drops the blocked warning from its card',
    run: () => {
      const source = fs.readFileSync(new URL('../../apps/job-search/electron/ipc/jobs/searchHandlers.js', import.meta.url), 'utf8');
      const restarts = [...source.matchAll(/request\.settle\(\{ outcome: 'cleared' \}\);[\s\S]*?emitProgress\((\{[^\n]*\})\);/g)].map(match => match[1]);
      strictAssert.equal(restarts.length, 2, 'the Indeed and manual-source restarts');
      for (const restart of restarts) strictAssert.match(restart, /warning: null/);
      const blocked = { status: 'error', warning: { code: 'needs-login', severity: 'block' } };
      strictAssert.equal(mergeSourceProgress(blocked, { status: 'searching', warning: null }).warning, null);
    },
  },
];
