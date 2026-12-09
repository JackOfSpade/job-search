// The Job Board's one Pause & save: a press holds every AI call in the app, lets
// the running ones finish, asks every Board to stop and save, and stays paused
// until Resume. These tests cover the hold in the app process, the worker under
// it, and the window's flow.
import assert from 'node:assert/strict';
import {
  CLAUDE_PAUSE_ALL_KEY, drainClaudeCalls, heldClaudeKeys, holdClaude, isAllClaudeHeld, isClaudeHeld, isClaudePauseKey,
  releaseClaude, trackClaudeCall, waitForClaudeRelease,
} from '../../shared/electron/ipc/claudePause.js';
import { claudePauseDiagnosticsMarkdown, resetClaudePauseDiagnosticsForTest } from '../../shared/electron/ipc/claudePauseDiagnostics.js';
import { createClaudeTaskWorker } from '../../shared/electron/ipc/claudeTaskWorker.js';
import { claudeTaskWorkerDiagnosticsMarkdown } from '../../shared/electron/ipc/claudeTaskWorkerDiagnostics.js';
import {
  APP_PAUSE_STATUS_ID, __resetClaudePauseFlowsForTests, getAppPauseFlow, isAppPauseActive, isClaudePauseAppWide,
  registerAppPauseSaver, resumeApp, setClaudePauseAppWide, startAppPause, syncAppPauseFromAppProcess,
} from '../../shared/src/utils/claudePauseFlow.js';
import { __resetJobRunStatusForTests, getJobRunStatus, publishJobRunStatus, runStatusTimeLines, showsOwnPauseButton } from '../../shared/src/utils/jobRunStatusStore.js';
import { SAFE_NON_API_AI_CANCEL_CAUSES } from '../../shared/electron/ipc/nonApiAi.js';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 20; i += 1) await tick(); };
const settled = async (promise) => {
  let done = false;
  promise.then(() => { done = true; });
  await settle();
  return done;
};

function releaseEverything() {
  releaseClaude(CLAUDE_PAUSE_ALL_KEY);
  for (const key of heldClaudeKeys()) releaseClaude(key);
}

function withWindow(calls, extra = {}) {
  const previous = globalThis.window;
  globalThis.window = { electronAPI: {
    holdClaude: async key => { calls.push(`hold ${key}`); },
    drainClaude: async key => { calls.push(`drain ${key}`); },
    releaseClaude: async key => { calls.push(`release ${key}`); },
    ...extra,
  } };
  return () => { globalThis.window = previous; };
}

function workerHarness(entries) {
  const pending = new Map(entries.map(entry => [entry.requestId, entry]));
  const stages = [];
  const gates = new Map();
  const seam = {
    list: () => ({ handoffs: [...pending.values()], settlingRequestIds: [], retryAfterMs: 0 }),
    read: args => (pending.has(args.requestId) ? { ok: true, prompt: `prompt ${args.requestId}` } : { ok: false }),
    assigned: () => true,
    attachments: async () => ({ attachments: [] }),
    submit: async (args) => { pending.delete(args.requestId); return { outcome: 'accepted' }; },
    returnToPerson: (args) => { pending.delete(args.requestId); return true; },
    fail: (args) => { pending.delete(args.requestId); return true; },
    onEvent: () => () => {},
  };
  const worker = createClaudeTaskWorker({
    seam,
    binding: () => ({ binary: 'claude', env: {}, cwd: '/tmp' }),
    setTimer: () => ({}),
    clearTimer: () => {},
    // Each call waits for its test to let it finish.
    runStage: options => new Promise((resolve) => {
      stages.push(options);
      gates.set(stages.length - 1, () => resolve({ text: 'answer', model: 'claude-sonnet-5-5', usage: {}, costUsd: 0 }));
    }),
    parallel: { enabled: async () => true, plainLeads: async () => [] },
  });
  return { worker, stages, finish: index => gates.get(index)?.(), pending };
}

const entry = (requestId, nodeId) => ({ requestId, handoffCode: `code-${requestId}`, task: 'job-scoring', hasAttachments: false, nodeId });

export default [
  {
    name: 'app pause: the whole-app hold reads as a hold on every key and waits until Resume',
    async run() {
      releaseEverything();
      resetClaudePauseDiagnosticsForTest();
      try {
        assert.equal(isClaudePauseKey(CLAUDE_PAUSE_ALL_KEY), true);
        assert.equal(isClaudeHeld('node:board-a'), false);
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        assert.equal(isAllClaudeHeld(), true);
        for (const key of ['node:board-a', 'node:board-b', 'application:job-1', 'interview:run-1']) {
          assert.equal(isClaudeHeld(key), true, `${key} is held by the whole-app pause`);
        }
        assert.deepEqual(heldClaudeKeys(), [CLAUDE_PAUSE_ALL_KEY]);

        const application = waitForClaudeRelease('application:job-1');
        assert.equal(await settled(application), false, 'a bundle waits while the app is paused');
        // A card paused on its own as well stays paused when the app resumes.
        holdClaude('node:board-b');
        const ownHold = waitForClaudeRelease('node:board-b');
        releaseClaude(CLAUDE_PAUSE_ALL_KEY);
        assert.equal(await settled(application), true, 'Resume lets the bundle continue');
        assert.equal(isClaudeHeld('node:board-a'), false);
        assert.equal(await settled(ownHold), false, 'its own hold still stands');
        releaseClaude('node:board-b');
        assert.equal(await settled(ownHold), true);

        // Releasing a key of its own does not lift the whole-app pause.
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        holdClaude('node:board-a');
        const both = waitForClaudeRelease('node:board-a');
        releaseClaude('node:board-a');
        assert.equal(await settled(both), false, 'the app is still paused');
        releaseClaude(CLAUDE_PAUSE_ALL_KEY);
        assert.equal(await settled(both), true);

        // An abort ends the wait, so a discard still works while paused.
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        const controller = new AbortController();
        const aborted = waitForClaudeRelease('application:job-2', controller.signal);
        controller.abort();
        assert.equal(await settled(aborted), true);
      } finally { releaseEverything(); }
    },
  },
  {
    name: 'app pause: draining the whole app waits for every call outside the worker',
    async run() {
      releaseEverything();
      const endA = trackClaudeCall('application:job-a');
      const endB = trackClaudeCall('interview:run-b');
      const drained = drainClaudeCalls(CLAUDE_PAUSE_ALL_KEY);
      assert.equal(await settled(drained), false);
      endA();
      assert.equal(await settled(drained), false, 'one call is still running');
      endB();
      assert.equal(await settled(drained), true);
      assert.equal(await settled(drainClaudeCalls(CLAUDE_PAUSE_ALL_KEY)), true, 'nothing running drains at once');
    },
  },
  {
    name: 'app pause: the report says the app is paused and lists the pause and the resume',
    run() {
      releaseEverything();
      resetClaudePauseDiagnosticsForTest();
      try {
        assert.match(claudePauseDiagnosticsMarkdown({ appPaused: isAllClaudeHeld() }), /- Pause & save: not paused/u);
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        const paused = claudePauseDiagnosticsMarkdown({ appPaused: isAllClaudeHeld() });
        assert.match(paused, /- Pause & save: the whole app is paused; no new AI call starts until Resume/u);
        assert.equal(paused.split('\n').filter(line => line.includes(' · app-paused')).length, 1, 'a repeated press is one pause');
        releaseClaude(CLAUDE_PAUSE_ALL_KEY);
        const resumed = claudePauseDiagnosticsMarkdown({ appPaused: isAllClaudeHeld() });
        assert.match(resumed, /- Pause & save: not paused/u);
        assert.match(resumed, / · app-resumed · Resume pressed · paused \d+ ms/u);
        // The worker section names the whole-app hold in words, and marks each waiting call as held.
        const worker = claudeTaskWorkerDiagnosticsMarkdown({ snapshot: {
          started: true, concurrency: 4, taskIds: ['job-scoring'], status: { running: 0, retrying: 0, paused: false },
          held: [CLAUDE_PAUSE_ALL_KEY], queue: { pending: 1, offered: 1, excluded: {}, retryAfterMs: 0 },
          activity: { tasks: { r1: { state: 'queued', task: 'job-scoring', nodeId: 'board-a' } } },
        } });
        assert.match(worker, /Held by Pause \(no new call starts for these until Resume\): everything in this app \(Pause & save\)/u);
        assert.match(worker, /\(held by Pause\)/u);
      } finally { releaseEverything(); resetClaudePauseDiagnosticsForTest(); }
    },
  },
  {
    name: 'app pause: the worker starts nothing while the app is paused, and drains every running call',
    async run() {
      releaseEverything();
      const { worker, stages, finish, pending } = workerHarness([entry('r1', 'board-a'), entry('r2', 'board-b')]);
      try {
        worker.start();
        await settle();
        assert.equal(stages.length, 2, 'both Boards have a call running');
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        const drained = worker.drainAll();
        assert.equal(await settled(drained), false, 'running calls are allowed to finish');
        pending.set('r3', entry('r3', 'board-c'));
        finish(0);
        assert.equal(await settled(drained), false, 'the other Board still has a call running');
        finish(1);
        assert.equal(await settled(drained), true, 'drained once every call has ended');
        worker.pump();
        await settle();
        assert.equal(stages.length, 2, 'no new call starts on any card while the app is paused');
        releaseClaude(CLAUDE_PAUSE_ALL_KEY);
        await settle();
        assert.equal(stages.length, 3, 'Resume starts the waiting call');
        finish(2);
        await settle();
      } finally { worker.stop(); releaseEverything(); }
    },
  },
  {
    name: 'app pause: Stop now ends every running call',
    async run() {
      releaseEverything();
      const { worker, stages } = workerHarness([entry('r1', 'board-a'), entry('r2', 'board-b')]);
      try {
        worker.start();
        await settle();
        assert.equal(stages.length, 2);
        holdClaude(CLAUDE_PAUSE_ALL_KEY);
        worker.stopRunningAll();
        assert.equal(stages.every(stage => stage.signal?.aborted === true), true, 'both calls were told to stop');
      } finally { worker.stop(); releaseEverything(); }
    },
  },
  {
    name: 'app pause: a press holds everything, waits for running calls, stops every owner, and stays paused',
    async run() {
      const calls = [];
      const restore = withWindow(calls);
      __resetJobRunStatusForTests();
      __resetClaudePauseFlowsForTests();
      try {
        setClaudePauseAppWide(true);
        assert.equal(isClaudePauseAppWide(), true);
        registerAppPauseSaver('board-a', async () => { calls.push(`save board-a (${getAppPauseFlow().phase})`); return { success: true }; });
        const removeB = registerAppPauseSaver('board-b', async () => { calls.push('save board-b'); return { success: true }; });
        const removeGone = registerAppPauseSaver('board-gone', async () => { calls.push('save board-gone'); return { success: true }; });
        removeGone();
        assert.equal(isAppPauseActive(), false);
        await startAppPause();
        assert.deepEqual(calls, ['hold all', 'drain all', 'save board-a (saving)', 'save board-b'],
          'order: hold everything, let running calls finish, then every mounted Board stops and saves');
        assert.deepEqual({ ...getAppPauseFlow() }, { phase: 'paused', error: null });
        assert.equal(isAppPauseActive(), true);
        assert.equal(calls.some(call => call.startsWith('release')), false, 'a paused app stays paused: nothing releases the hold');

        // The side panel keeps a card with Resume on it, with no running clock.
        const card = getJobRunStatus(APP_PAUSE_STATUS_ID);
        assert.equal(card.headline, 'Paused');
        assert.equal(showsOwnPauseButton(card), true, 'the card carries the button that becomes Resume');
        assert.deepEqual(runStatusTimeLines(card, Date.now() + 10 * 60_000), { lines: [], stale: false }, 'a paused app never reads as a stalled run');

        await resumeApp();
        assert.deepEqual(calls.slice(-1), ['release all']);
        assert.equal(isAppPauseActive(), false);
        assert.equal(getJobRunStatus(APP_PAUSE_STATUS_ID), null, 'the card goes when the app resumes');
        // A Board removed from the canvas is no longer asked.
        removeB();
        calls.length = 0;
        await startAppPause();
        assert.deepEqual(calls, ['hold all', 'drain all', 'save board-a (saving)']);
      } finally { restore(); __resetClaudePauseFlowsForTests(); __resetJobRunStatusForTests(); }
    },
  },
  {
    name: 'app pause: a Board that does not confirm leaves the app paused and says so',
    async run() {
      const calls = [];
      const restore = withWindow(calls);
      __resetJobRunStatusForTests();
      __resetClaudePauseFlowsForTests();
      try {
        setClaudePauseAppWide(true);
        registerAppPauseSaver('board-a', async () => ({ success: false, error: 'A Job Board did not confirm that its work stopped.' }));
        registerAppPauseSaver('board-b', async () => { throw new Error('The Job Board pause was not committed.'); });
        registerAppPauseSaver('board-c', async () => { calls.push('save board-c'); return { success: true }; });
        await startAppPause();
        assert.equal(calls.includes('save board-c'), true, 'one Board failing does not stop the others from being stopped');
        assert.deepEqual({ ...getAppPauseFlow() }, { phase: 'paused', error: 'A Job Board did not confirm that its work stopped. (and 1 more)' });
        assert.equal(calls.some(call => call.startsWith('release')), false, 'the hold stays: nothing new starts');

        // The app process failing to answer leaves the window paused too.
        __resetClaudePauseFlowsForTests();
        setClaudePauseAppWide(true);
        restore();
        const restoreBroken = withWindow(calls, { drainClaude: async () => { throw new Error('The app did not answer.'); } });
        try {
          await startAppPause();
          assert.deepEqual({ ...getAppPauseFlow() }, { phase: 'paused', error: 'The app did not answer.' });
        } finally { restoreBroken(); }
      } finally { globalThis.window = undefined; __resetClaudePauseFlowsForTests(); __resetJobRunStatusForTests(); }
    },
  },
  {
    name: 'app pause: a second press while pausing is ignored, and a reloaded window adopts the pause only in an app-wide app',
    async run() {
      const calls = [];
      let finishDrain = null;
      const restore = withWindow(calls, { drainClaude: () => new Promise((resolve) => { calls.push('drain all'); finishDrain = resolve; }) });
      __resetJobRunStatusForTests();
      __resetClaudePauseFlowsForTests();
      try {
        // An app with a pause per card (Job Search) never adopts a whole-app pause.
        syncAppPauseFromAppProcess(true);
        assert.equal(isAppPauseActive(), false);
        setClaudePauseAppWide(true);
        const first = startAppPause();
        await settle();
        assert.equal(getAppPauseFlow().phase, 'finishing');
        assert.equal(getJobRunStatus(APP_PAUSE_STATUS_ID).headline, 'Pausing');
        await startAppPause();
        assert.deepEqual(calls, ['hold all', 'drain all'], 'the second press started nothing');
        finishDrain();
        await first;
        assert.equal(getAppPauseFlow().phase, 'paused');
        // The window reloads: its flow is gone but the app process still holds everything.
        __resetClaudePauseFlowsForTests();
        setClaudePauseAppWide(true);
        syncAppPauseFromAppProcess(true);
        assert.deepEqual({ ...getAppPauseFlow() }, { phase: 'paused', error: null });
        assert.equal(getJobRunStatus(APP_PAUSE_STATUS_ID).headline, 'Paused');
        // Resume: the app process's last report still says held for a moment. It must not pause the window again.
        await resumeApp();
        syncAppPauseFromAppProcess(true);
        assert.equal(isAppPauseActive(), false, 'a stale report after Resume does not pause again');
        syncAppPauseFromAppProcess(false);
        syncAppPauseFromAppProcess(true);
        assert.equal(isAppPauseActive(), true, 'a later hold (another window paused the app) is adopted');
        // A Board that mounts while the app is paused stops its own work at once; so does one mounted before the pause was adopted.
        const stopped = [];
        registerAppPauseSaver('board-late', async () => { stopped.push('board-late'); return { success: true }; });
        await settle();
        assert.deepEqual(stopped, ['board-late']);
        await resumeApp();
        syncAppPauseFromAppProcess(false);
        registerAppPauseSaver('board-early', async () => { stopped.push('board-early'); return { success: true }; });
        await settle();
        assert.deepEqual(stopped, ['board-late'], 'nothing is stopped while the app runs');
        syncAppPauseFromAppProcess(true);
        await settle();
        assert.deepEqual(stopped, ['board-late', 'board-late', 'board-early'], 'an adopted pause stops every mounted owner');
      } finally { restore(); __resetClaudePauseFlowsForTests(); __resetJobRunStatusForTests(); }
    },
  },
  {
    name: 'app pause: every Pause & save button on screen pauses the whole app, and the panel keeps Resume',
    async run() {
      const bundle = await bundleComponent('scripts/tests/fixtures/app-pause/entry.js');
      try {
        await withDom(async (window) => {
          const { React, createRoot, act, ClaudePauseControl, JobRunStatusDock, __resetClaudePauseFlowsForTests: resetFlows,
            __resetJobRunStatusForTests: resetStatuses, setClaudePauseAppWide: setAppWide } = bundle.module;
          const calls = [];
          let saved = 0;
          window.electronAPI = {
            holdClaude: async key => { calls.push(`hold ${key}`); },
            drainClaude: async key => { calls.push(`drain ${key}`); },
            releaseClaude: async key => { calls.push(`release ${key}`); },
            getClaudeTaskActivity: async () => null,
          };
          resetFlows();
          resetStatuses();
          setAppWide(true);
          const root = createRoot(window.document.getElementById('root'));
          const buttons = () => [...window.document.querySelectorAll('button')];
          const button = label => buttons().find(each => each.textContent.trim() === label);
          const flush = async () => { await act(async () => { for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve)); }); };
          try {
            // A card's own button, as the handoff tab draws it: its key and its save are one Board's.
            await act(async () => root.render(React.createElement('div', null,
              React.createElement(ClaudePauseControl, { pauseKeys: ['node:board-a'], onSave: async () => { saved += 1; return { success: true }; }, disabledReason: 'This run is queued.' }),
              React.createElement(JobRunStatusDock, null))));
            const pause = button('Pause & save');
            assert(pause && !pause.disabled, 'the whole-app pause is never disabled by one card');
            await act(async () => { pause.click(); });
            await flush();
            assert.deepEqual(calls, ['hold all', 'drain all'], 'the press held and drained the whole app, not one card');
            assert.equal(saved, 0, 'no single card was saved and released on its own');
            assert.equal(button('Pause & save'), undefined);
            const resumes = buttons().filter(each => each.textContent.trim() === 'Resume');
            assert.equal(resumes.length, 2, 'the card and the panel both offer Resume');
            assert(window.document.body.textContent.includes('Everything in this app is stopped. Nothing new starts until you press Resume.'));
            assert(window.document.body.textContent.includes('Paused'));
            assert(!/Running: |No change for/u.test(window.document.body.textContent), 'the paused card has no running clock');
            await act(async () => { resumes[1].click(); });
            await flush();
            assert.deepEqual(calls.slice(-1), ['release all']);
            assert(button('Pause & save'), 'after Resume the button is back');
            assert.equal(window.document.querySelector('[data-run-status-dock]'), null, 'the panel closes when nothing is running');
          } finally {
            await act(async () => root.unmount());
            resetFlows();
            resetStatuses();
          }
        });
      } finally { await bundle.dispose(); }
    },
  },
  {
    name: 'app pause: an ordinary run keeps its clock, and the pause has its own handoff cancel cause',
    run() {
      __resetJobRunStatusForTests();
      try {
        publishJobRunStatus('board-a', { label: 'Job Board', headline: 'Researching pay' }, 1_000);
        const lines = runStatusTimeLines(getJobRunStatus('board-a'), 1_000 + 5 * 60_000);
        assert.equal(lines.stale, true, 'a run with no change for five minutes still says so');
        assert.equal(SAFE_NON_API_AI_CANCEL_CAUSES.includes('user-paused-board'), true,
          'a prompt stopped by Pause & save is counted under its own cause, not unknown');
      } finally { __resetJobRunStatusForTests(); }
    },
  },
];
