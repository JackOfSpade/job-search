import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';
import {
  AUTO_SOLVE_MAX_TIMED_WAIT_MS, autoSolveAfterSolve, autoSolveHasPendingWork, autoSolveLaneForSource, autoSolveNextAction,
} from '../../shared/src/utils/autoSolvePolicy.js';
import { AUTO_SOLVE_PARK_AFTER_MS, AUTO_SOLVE_UNATTENDED_IDLE_MS, autoSolveWindowCloseDecision } from '../../shared/electron/ipc/browser/authWindows.js';
import { sendListingsToStream } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';
import { readJobListingStream } from '../../shared/electron/ipc/jobListingStream.js';

const NOW = 1_800_000_000_000;
const captcha = (sourceId) => ({ sourceId, code: 'captcha', severity: 'block', action: 'resolve' });
const linkedinRateLimited = { sourceId: 'linkedin', code: 'linkedin-rate-limited', severity: 'throttle' };
const hardBlock = (sourceId, retryAfterAt) => ({ sourceId, code: 'cloudflare-hard-block', severity: 'block', retryAfterAt });
const waitFor = async (predicate, label, ms = 4000) => {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > ms) throw new Error(`timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

/**
 * Mount useCoordinatorAutoSolve against a fake hub and fake source cards. Each
 * card answers over the same DOM protocol as JobSourceCardNode: a synchronous
 * ack, then one job-source-solve-done; Skip acks and clears the warning.
 */
const MAX_UNAPPLIED_UPDATES = 200;

async function withAutoSolve({ warnings, sourceIds, record = undefined, cards, deferUpdates = false }, run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-auto-solve-test-'));
  const entry = path.join(directory, 'AutoSolveProbe.jsx');
  await fs.writeFile(entry, `import { useCoordinatorAutoSolve } from ${JSON.stringify(path.resolve('apps/job-search/src/nodes/jobcoordinator/useCoordinatorAutoSolve.js'))};
export function Probe(props) { const value = useCoordinatorAutoSolve(props); props.onValue?.(value); return null; }`);
  let bundle;
  try {
    bundle = await bundleComponent(entry);
    await withDom(async (window) => {
      const { React, act, createRoot, Probe } = bundle.module;
      const root = createRoot(window.document.getElementById('root'));
      // Built at mount, after the bundle step, so a short wait is measured from here.
      const savedRecord = typeof record === 'function' ? record() : record;
      const hub = { id: 'hub', data: { hubState: 'sources-ready', jobRunId: 'run-1', ...(savedRecord !== undefined ? { autoSolve: savedRecord } : {}) } };
      const scrapeWarningsRef = { current: (typeof warnings === 'function' ? warnings() : warnings).slice() };
      const events = { solves: [], skips: [], stops: [], outstanding: new Set(), maxOutstanding: 0 };
      let latest = null;
      let render;
      let updateCalls = 0;
      let unapplied = 0;
      let closed = false;
      const applyUpdate = (patch) => {
        const next = typeof patch === 'function' ? patch(hub) : patch;
        if (!next) return;
        hub.data = { ...hub.data, ...next };
        void Promise.resolve(render?.()).catch(() => {});
      };
      const updateGlobal = (nodeId, patch) => {
        if (nodeId !== 'hub') return;
        updateCalls += 1;
        if (deferUpdates) {
          // Like React's setNodes: the patch is queued and only reaches the hub on a later macrotask.
          unapplied += 1;
          if (unapplied > MAX_UNAPPLIED_UPDATES) throw new Error(`more than ${MAX_UNAPPLIED_UPDATES} updateGlobal calls queued without React committing`);
          setTimeout(() => {
            unapplied -= 1;
            if (!closed) applyUpdate(patch);
          }, 0);
          return;
        }
        const next = typeof patch === 'function' ? patch(hub) : patch;
        if (!next) return;
        hub.data = { ...hub.data, ...next };
        void Promise.resolve(render?.()).catch(() => {});
      };
      const removeWarning = (sourceId) => {
        scrapeWarningsRef.current = scrapeWarningsRef.current.filter(warning => warning.sourceId !== sourceId);
      };
      const replaceWarning = (sourceId, warning) => {
        removeWarning(sourceId);
        scrapeWarningsRef.current = [...scrapeWarningsRef.current, warning];
      };
      const onSolve = (event) => {
        const { hubId, sourceId, requestId, auto } = event.detail;
        if (hubId !== 'hub' || !cards[sourceId]) return;
        document.dispatchEvent(new CustomEvent('job-source-solve-ack', { detail: { hubId, sourceId, requestId } }));
        events.solves.push({ sourceId, auto: auto === true });
        events.outstanding.add(sourceId);
        events.maxOutstanding = Math.max(events.maxOutstanding, events.outstanding.size);
        const answer = cards[sourceId];
        void (async () => {
          const result = await answer({ attempt: events.solves.filter(entry => entry.sourceId === sourceId).length, removeWarning, replaceWarning });
          events.outstanding.delete(sourceId);
          document.dispatchEvent(new CustomEvent('job-source-solve-done', { detail: { hubId, sourceId, requestId, outcome: result.outcome, ...(result.extra || {}) } }));
        })();
      };
      const onSkip = (event) => {
        const { hubId, sourceId, requestId } = event.detail;
        if (hubId !== 'hub' || !cards[sourceId]) return;
        events.skips.push(sourceId);
        document.dispatchEvent(new CustomEvent('job-source-skip-ack', { detail: { hubId, sourceId, requestId, pressed: true } }));
        setTimeout(() => removeWarning(sourceId), 20);
      };
      const onStop = (event) => { if (event.detail?.hubId === 'hub') events.stops.push(event.detail); };
      document.addEventListener('job-source-solve-request', onSolve);
      document.addEventListener('job-source-skip-request', onSkip);
      document.addEventListener('job-source-solve-stop', onStop);
      const props = () => ({
        id: 'hub',
        getNode: (nodeId) => (nodeId === 'hub' ? hub : null),
        updateGlobal,
        scrapeWarningsRef,
        sourceIds,
        ensureBlockedSourceCards: () => {},
        guard: { active: false },
        hubState: hub.data.hubState,
        jobRunId: hub.data.jobRunId,
        record: hub.data.autoSolve || null,
        manualSolveRunning: false,
        onValue: (value) => { latest = value; },
      });
      render = () => act(async () => root.render(React.createElement(Probe, props())));
      try {
        await render();
        await run({ hub, events, scrapeWarningsRef, latest: () => latest, removeWarning, updates: () => updateCalls });
      } finally {
        closed = true;
        await act(async () => root.unmount());
        document.removeEventListener('job-source-solve-request', onSolve);
        document.removeEventListener('job-source-skip-request', onSkip);
        document.removeEventListener('job-source-solve-stop', onStop);
      }
    });
  } finally {
    await bundle?.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

const state = (hub, sourceId) => hub.data.autoSolve?.sources?.[sourceId]?.state;

export default [
  {
    name: 'auto-solve policy: a check that needs a person parks the source; a person action is never pressed',
    run() {
      assert.deepEqual(autoSolveAfterSolve({ outcome: 'needs-person' }), { presses: 1, state: 'needs-you', reason: 'needs-person' });
      const login = { sourceId: 'glassdoor', code: 'login-required', severity: 'block', action: 'login-platform' };
      assert.equal(autoSolveNextAction(login, null, NOW).action, 'park');
      assert.equal(autoSolveNextAction(login, null, NOW).state, 'needs-you');
      assert.equal(autoSolveNextAction(captcha('google'), null, NOW).action, 'solve');
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'needs-you' }, NOW).action, 'done', 'a parked source is not pressed again this run');
      assert.equal(autoSolveNextAction(null, null, NOW).action, 'done');
    },
  },
  {
    name: 'auto-solve policy: recommended Skip skips, a stall stops without Skip, and the recommendation wins when both are set',
    run() {
      assert.equal(autoSolveAfterSolve({ outcome: 'still-blocked', extra: { recoveryGuidance: { recommendation: 'skip' } } }).skip, true);
      const stalled = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { recoveryGuidance: { recommendation: 'retry', stalled: true } } });
      assert.equal(stalled.state, 'stalled');
      assert.equal(stalled.skip, undefined, 'a stall is left for the person, never skipped');
      assert.equal(autoSolveAfterSolve({ outcome: 'still-blocked', extra: { recoveryGuidance: { recommendation: 'skip', stalled: true } } }).skip, true);
      assert.equal(autoSolveAfterSolve({ outcome: 'resolved' }).state, 'resolved');
      assert.equal(autoSolveAfterSolve({ outcome: 'stale-run' }).state, 'failed');
    },
  },
  {
    name: 'auto-solve policy: a timed block waits, retries once, then skips; a wait past 60 minutes skips',
    run() {
      const wait = autoSolveNextAction(hardBlock('glassdoor', NOW + 15 * 60_000), null, NOW);
      assert.equal(wait.action, 'wait');
      assert.equal(wait.retryAt, NOW + 15 * 60_000);
      assert.equal(autoSolveNextAction(hardBlock('glassdoor', NOW + AUTO_SOLVE_MAX_TIMED_WAIT_MS + 1), null, NOW).action, 'skip');
      assert.equal(autoSolveNextAction(hardBlock('glassdoor', NOW + AUTO_SOLVE_MAX_TIMED_WAIT_MS), null, NOW).action, 'wait', 'exactly 60 minutes is still waited');
      const due = autoSolveNextAction(hardBlock('glassdoor', NOW - 1), null, NOW);
      assert.deepEqual(due, { action: 'solve', timedRetry: true });
      const after = autoSolveAfterSolve({ outcome: 'still-blocked', timedRetry: true });
      assert.equal(after.timedRetryUsed, true);
      assert.equal(autoSolveNextAction(hardBlock('glassdoor', NOW + 60_000), after, NOW).action, 'skip', 'blocked again after its one retry: Skip');
    },
  },
  {
    name: 'auto-solve policy: presses are capped, restart resumes an open press or Skip, and lanes follow the folders',
    run() {
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'pending', presses: 3 }, NOW).action, 'park');
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'solving', presses: 1 }, NOW).action, 'solve');
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'skipping', reason: 'recommended-skip' }, NOW).action, 'skip');
      const rated = { sourceId: 'google', code: 'description-rate-limited', severity: 'block', action: 'resolve' };
      assert.equal(autoSolveNextAction(rated, null, NOW, { startedAt: NOW - 1000 }).action, 'wait', 'a refusal gets its rest before the first press');
      assert.equal(autoSolveNextAction(rated, null, NOW, { startedAt: NOW - 200_000 }).action, 'solve');
      assert.equal(autoSolveLaneForSource('indeed'), 'indeed');
      assert.equal(autoSolveLaneForSource('glassdoor'), 'shared');
      const record = { runId: 'r', stopped: false, sources: { google: { state: 'needs-you' } } };
      assert.equal(autoSolveHasPendingWork(record, [captcha('google')], NOW), false);
      assert.equal(autoSolveHasPendingWork(record, [captcha('google'), captcha('glassdoor')], NOW), true);
      assert.equal(autoSolveHasPendingWork({ ...record, stopped: true }, [captcha('glassdoor')], NOW), false);
    },
  },
  {
    name: 'auto-solve policy: a source that can only be parked still counts as pending work until it is parked',
    run() {
      const solving = { runId: 'r', stopped: false, startedAt: NOW - 60_000, sources: { linkedin: { state: 'solving', presses: 3 } } };
      assert.equal(autoSolveNextAction(linkedinRateLimited, solving.sources.linkedin, NOW).action, 'park');
      assert.equal(autoSolveHasPendingWork(solving, [linkedinRateLimited], NOW), true, 'a solving source at the press limit still needs its park recorded');
      const login = { sourceId: 'glassdoor', code: 'login-required', severity: 'block', action: 'login-platform' };
      const pending = { runId: 'r', stopped: false, sources: { glassdoor: { state: 'pending' } } };
      assert.equal(autoSolveNextAction(login, pending.sources.glassdoor, NOW).action, 'park');
      assert.equal(autoSolveHasPendingWork(pending, [login], NOW), true, 'a pending person-action source still needs its park recorded');
      for (const parked of ['failed', 'needs-you']) {
        assert.equal(autoSolveHasPendingWork({ ...pending, sources: { glassdoor: { state: parked } } }, [login], NOW), false, `already ${parked}`);
      }
      assert.equal(autoSolveHasPendingWork({ ...solving, sources: { linkedin: { state: 'failed', reason: 'press-limit', presses: 3 } } }, [linkedinRateLimited], NOW), false, 'an already parked press-limit source');
      assert.equal(autoSolveHasPendingWork({ ...solving, stopped: true }, [linkedinRateLimited], NOW), false, 'a stopped record has no pending work');
    },
  },
  {
    name: 'auto-solve window: closes on a human check that stays 15 s, and on a page with nothing to wait for',
    run() {
      assert.equal(autoSolveWindowCloseDecision({ challengeVisibleSince: NOW - AUTO_SOLVE_PARK_AFTER_MS, now: NOW })?.reason, 'needs-person');
      assert.equal(autoSolveWindowCloseDecision({ challengeVisibleSince: NOW - AUTO_SOLVE_PARK_AFTER_MS + 1, sawChallenge: true, now: NOW }), null, 'an automatic check that clears within 15 s is waited for');
      assert.equal(autoSolveWindowCloseDecision({ openedAt: NOW - AUTO_SOLVE_UNATTENDED_IDLE_MS, now: NOW })?.reason, 'unattended-idle');
      assert.equal(autoSolveWindowCloseDecision({ openedAt: NOW - AUTO_SOLVE_UNATTENDED_IDLE_MS, hasExtractor: true, now: NOW }), null, 'an extractor page settles itself');
      assert.equal(autoSolveWindowCloseDecision({ openedAt: NOW - AUTO_SOLVE_UNATTENDED_IDLE_MS, sawChallenge: true, now: NOW }), null);
    },
  },
  {
    name: 'auto-solve driver: a captcha source parks as Needs you and the next source is still solved',
    run: () => withAutoSolve({
      warnings: [captcha('google'), captcha('glassdoor')],
      sourceIds: ['google', 'glassdoor'],
      cards: {
        google: async () => ({ outcome: 'needs-person' }),
        glassdoor: async ({ removeWarning }) => { removeWarning('glassdoor'); return { outcome: 'resolved' }; },
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'glassdoor') === 'resolved', 'glassdoor resolved');
      assert.equal(state(hub, 'google'), 'needs-you');
      assert.deepEqual(events.solves.map(entry => entry.sourceId), ['google', 'glassdoor']);
      assert.ok(events.solves.every(entry => entry.auto), 'every press is marked as Auto-Solve');
      assert.deepEqual(events.skips, [], 'a parked source is not skipped');
    }),
  },
  {
    name: 'auto-solve driver: recommended Skip presses the card Skip; a stall stops without Skip',
    run: () => withAutoSolve({
      warnings: [captcha('google'), captcha('glassdoor')],
      sourceIds: ['google', 'glassdoor'],
      cards: {
        google: async () => ({ outcome: 'still-blocked', extra: { recoveryGuidance: { recommendation: 'skip', stalled: false } } }),
        glassdoor: async () => ({ outcome: 'still-blocked', extra: { recoveryGuidance: { recommendation: 'retry', stalled: true } } }),
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'google') === 'skipped' && state(hub, 'glassdoor') === 'stalled', 'skip and stall settled');
      assert.deepEqual(events.skips, ['google']);
      assert.equal(events.solves.filter(entry => entry.sourceId === 'glassdoor').length, 1, 'a stalled source is pressed once');
    }),
  },
  {
    name: 'auto-solve driver: a timed block gets one retry, then Skip when it blocks again',
    run: () => withAutoSolve({
      warnings: () => [hardBlock('glassdoor', Date.now() + 400)],
      sourceIds: ['glassdoor'],
      cards: {
        glassdoor: async ({ replaceWarning }) => { replaceWarning('glassdoor', hardBlock('glassdoor', Date.now() + 15 * 60_000)); return { outcome: 'still-blocked' }; },
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'glassdoor') === 'waiting', 'waiting before the retry');
      assert.equal(events.solves.length, 0, 'nothing is pressed during the wait');
      await waitFor(() => state(hub, 'glassdoor') === 'skipped', 'skipped after its one retry');
      assert.equal(events.solves.length, 1, 'exactly one timed retry');
      assert.deepEqual(events.skips, ['glassdoor']);
    }),
  },
  {
    name: 'auto-solve driver: an Indeed Solve and a shared-folder Solve run at the same time',
    run: () => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      return withAutoSolve({
        warnings: [captcha('indeed'), captcha('google')],
        sourceIds: ['google', 'indeed'],
        cards: {
          google: async ({ removeWarning }) => { await gate; removeWarning('google'); return { outcome: 'resolved' }; },
          indeed: async ({ removeWarning }) => { await gate; removeWarning('indeed'); return { outcome: 'resolved' }; },
        },
      }, async ({ hub, events }) => {
        await waitFor(() => events.outstanding.size === 2, 'both lanes pressed');
        assert.equal(events.maxOutstanding, 2);
        release();
        await waitFor(() => state(hub, 'google') === 'resolved' && state(hub, 'indeed') === 'resolved', 'both resolved');
      });
    },
  },
  {
    name: 'auto-solve driver: Stop ends the run after the open pass and presses nothing else',
    run: () => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      return withAutoSolve({
        warnings: [captcha('google'), captcha('glassdoor')],
        sourceIds: ['google', 'glassdoor'],
        cards: {
          google: async () => { await gate; return { outcome: 'still-blocked' }; },
          glassdoor: async () => ({ outcome: 'resolved' }),
        },
      }, async ({ hub, events, latest }) => {
        await waitFor(() => events.solves.length === 1, 'first press open');
        latest().stop();
        assert.equal(hub.data.autoSolve.stopped, true);
        assert.equal(events.stops.length, 1, 'the scoped job-source-solve-stop was sent');
        assert.equal(events.stops[0].sourceId, null);
        release();
        await waitFor(() => state(hub, 'google') === 'pending', 'the open pass ended');
        assert.equal(hub.data.autoSolve.sources.google.reason, 'stopped');
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.deepEqual(events.solves.map(entry => entry.sourceId), ['google'], 'no source is pressed after Stop');
      });
    },
  },
  {
    name: 'auto-solve driver: after a restart a parked source stays parked and a waiting one is pressed when its wait ends',
    run: () => withAutoSolve({
      warnings: () => [captcha('google'), hardBlock('glassdoor', Date.now() + 400)],
      sourceIds: ['google', 'glassdoor'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { google: { state: 'needs-you' }, glassdoor: { state: 'waiting', retryAt: Date.now() + 400 } } }),
      cards: {
        google: async () => ({ outcome: 'resolved' }),
        glassdoor: async ({ removeWarning }) => { removeWarning('glassdoor'); return { outcome: 'resolved' }; },
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'glassdoor') === 'resolved', 'waiting source pressed after its wait');
      assert.equal(state(hub, 'google'), 'needs-you');
      assert.deepEqual(events.solves.map(entry => entry.sourceId), ['glassdoor'], 'the parked source is not pressed again');
    }),
  },
  {
    name: 'auto-solve driver (deferred updates): a saved press-limit linkedin source parks failed without a Solve and without an update storm',
    run: () => withAutoSolve({
      deferUpdates: true,
      // google is only here so the saved record has work and the driver starts.
      warnings: [linkedinRateLimited, captcha('google')],
      sourceIds: ['linkedin', 'google'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { linkedin: { state: 'resolved', presses: 3 } } }),
      cards: {
        linkedin: async () => ({ outcome: 'resolved' }),
        google: async ({ removeWarning }) => { removeWarning('google'); return { outcome: 'resolved' }; },
      },
    }, async ({ hub, events, latest, updates }) => {
      await waitFor(() => state(hub, 'google') === 'resolved', 'google resolved');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(state(hub, 'linkedin'), 'failed');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'press-limit');
      assert.deepEqual(events.solves.map(entry => entry.sourceId), ['google'], 'linkedin is never pressed');
      assert.ok(updates() <= 5, `expected at most 5 updateGlobal calls, saw ${updates()}`);
    }),
  },
  {
    name: 'auto-solve driver (deferred updates): a resolved pass that leaves the warning presses once, then parks failed at the press limit and finishes',
    run: () => withAutoSolve({
      deferUpdates: true,
      warnings: [linkedinRateLimited],
      sourceIds: ['linkedin'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { linkedin: { state: 'pending', presses: 2 } } }),
      cards: { linkedin: async () => ({ outcome: 'resolved' }) },
    }, async ({ hub, events, latest, updates }) => {
      await waitFor(() => state(hub, 'linkedin') === 'failed', 'linkedin parked failed');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'press-limit');
      assert.equal(hub.data.autoSolve.sources.linkedin.presses, 3);
      assert.deepEqual(events.solves.map(entry => entry.sourceId), ['linkedin'], 'exactly one Solve');
      assert.ok(updates() <= 6, `expected at most 6 updateGlobal calls, saw ${updates()}`);
    }),
  },
  {
    name: 'auto-solve driver (deferred updates): a person-action source parks as Needs you once and the driver finishes',
    run: () => withAutoSolve({
      deferUpdates: true,
      // google is only here so the saved record has work and the driver starts.
      warnings: [{ sourceId: 'glassdoor', code: 'login-required', severity: 'block', action: 'login-platform' }, captcha('google')],
      sourceIds: ['glassdoor', 'google'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: {} }),
      cards: {
        glassdoor: async () => ({ outcome: 'resolved' }),
        google: async ({ removeWarning }) => { removeWarning('google'); return { outcome: 'resolved' }; },
      },
    }, async ({ hub, events, latest, updates }) => {
      await waitFor(() => state(hub, 'google') === 'resolved', 'google resolved');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(state(hub, 'glassdoor'), 'needs-you');
      assert.equal(hub.data.autoSolve.sources.glassdoor.reason, 'person-action');
      assert.deepEqual(events.solves.map(entry => entry.sourceId), ['google'], 'the person-action source is never pressed');
      assert.ok(updates() <= 5, `expected at most 5 updateGlobal calls, saw ${updates()}`);
    }),
  },
  {
    name: 'auto-solve driver (deferred updates): a saved solving linkedin source at the press limit is parked failed on mount without a Solve',
    run: () => withAutoSolve({
      deferUpdates: true,
      warnings: [linkedinRateLimited],
      sourceIds: ['linkedin'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { linkedin: { state: 'solving', presses: 3 } } }),
      cards: { linkedin: async () => ({ outcome: 'resolved' }) },
    }, async ({ hub, events, latest }) => {
      await waitFor(() => state(hub, 'linkedin') === 'failed', 'linkedin parked failed');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'press-limit');
      assert.deepEqual(events.solves, [], 'no Solve is pressed');
    }),
  },
  {
    name: 'auto-solve driver: a stopped saved run does not start again after a restart',
    run: () => withAutoSolve({
      warnings: [captcha('google')],
      sourceIds: ['google'],
      record: { runId: 'run-1', startedAt: Date.now(), stopped: true, sources: {} },
      cards: { google: async () => ({ outcome: 'resolved' }) },
    }, async ({ events }) => {
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(events.solves.length, 0);
    }),
  },
  {
    name: 'auto-solve stream: a parked source solved later reaches the Board once, and the run end sends no duplicate',
    async run() {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-auto-solve-stream-'));
      try {
        const streamId = 'stream-auto-solve';
        const run = { runId: 'run-1' };
        const ready = { source: 'linkedin', title: 'Platform Engineer', company: 'Northwind', url: 'https://www.linkedin.com/jobs/view/1', description: 'Build the platform.' };
        const late = { source: 'google', title: 'Data Engineer', company: 'Contoso', url: 'https://example.com/jobs/2', description: 'Own the data platform.' };
        await sendListingsToStream({ root, streamId, runId: 'run-1', jobs: [ready], run });
        const solved = await sendListingsToStream({ root, streamId, runId: 'run-1', jobs: [late], run });
        assert.equal(solved.listings, 1, 'the late Solve batch is sent as a new listing');
        const finish = await sendListingsToStream({ root, streamId, runId: 'run-1', jobs: [ready, late], run, finished: true });
        assert.equal(finish.listings, 0, 'the run end resends nothing already sent');
        assert.equal(finish.updates, 0);
        const read = await readJobListingStream(root, streamId, null, { limit: 100 });
        const listings = read.records.filter(record => record.type === 'listing');
        assert.equal(listings.length, 2);
        assert.equal(new Set(listings.map(record => record.key)).size, 2, 'one record per listing');
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    },
  },
];
