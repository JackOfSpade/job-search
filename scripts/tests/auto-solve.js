import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';
import {
  AUTO_SOLVE_HISTORY_LIMIT, AUTO_SOLVE_MAX_IDLE_PRESSES, AUTO_SOLVE_MAX_NO_PROGRESS, AUTO_SOLVE_MAX_REPEAT_WAIT_MS, AUTO_SOLVE_MAX_TIMED_WAIT_MS, AUTO_SOLVE_MAX_TIMED_RETRIES,
  AUTO_SOLVE_MAX_UNMEASURED_PRESSES,
  AUTO_SOLVE_REPEAT_WAIT_MS, autoSolveRepeatWaitMs, autoSolveAfterSolve, autoSolvePressHistory, autoSolveHasPendingWork, autoSolveLaneForSource, autoSolveNextAction,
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

async function withAutoSolve({ warnings, sourceIds, record = undefined, cards, deferUpdates = false, skipBusy = 0, hubData = {} }, run) {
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
      const hub = { id: 'hub', data: { hubState: 'sources-ready', jobRunId: 'run-1', ...hubData, ...(savedRecord !== undefined ? { autoSolve: savedRecord } : {}) } };
      const scrapeWarningsRef = { current: (typeof warnings === 'function' ? warnings() : warnings).slice() };
      const events = { solves: [], skips: [], skipRequests: 0, stops: [], outstanding: new Set(), maxOutstanding: 0 };
      let busyAcksLeft = skipBusy;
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
        events.skipRequests += 1;
        if (busyAcksLeft > 0) {
          // The card has not repainted after its Solve: it declines to press.
          busyAcksLeft -= 1;
          document.dispatchEvent(new CustomEvent('job-source-skip-ack', { detail: { hubId, sourceId, requestId, pressed: false, busy: true } }));
          return;
        }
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
        recoveryChecked: true,
        manualRecoveryRequired: false,
        onValue: (value) => { latest = value; },
      });
      render = () => act(async () => root.render(React.createElement(Probe, props())));
      try {
        await render();
        await run({ hub, events, scrapeWarningsRef, latest: () => latest, removeWarning, updates: () => updateCalls });
      } finally {
        closed = true;
        // A lane still on a wait outlives the unmount and its ref'd timer keeps node
        // alive (up to 15 minutes): stop the driver first, even when the test failed.
        await act(async () => latest?.stop());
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
    // Report 2026-12-09: every press on an unsealed run was refused at begin,
    // and each refusal counted as a no-progress pass (4/8/15-minute waits,
    // then "stalled (no-progress) · Solve or Skip by hand").
    name: 'auto-solve policy: a refusal no retry can fix parks Needs you; a begin refusal is a could-not-start press, never no-progress',
    run() {
      assert.deepEqual(autoSolveAfterSolve({ outcome: 'solve-unavailable', extra: { refusalCode: 'parent-artifact-unsealed' }, sourceState: { presses: 1 } }),
        { presses: 2, state: 'needs-you', reason: 'solve-unavailable' });
      const refused = autoSolveAfterSolve({
        outcome: 'failed', extra: { refusalCode: 'ipc-error' }, sourceState: { presses: 1, noProgress: 1, idle: 2, lastRemaining: 7 }, now: NOW,
      });
      assert.equal(refused.state, 'waiting');
      assert.equal(refused.reason, 'repeat-wait');
      assert.equal(refused.noProgress, 1, 'the no-progress streak is kept, not raised');
      assert.equal(refused.idle, 3, 'it counts as a press that could not start');
      assert.equal(refused.lastRemaining, 7);
      assert.equal(refused.retryAt, NOW + autoSolveRepeatWaitMs(1));
      const ran = autoSolveAfterSolve({ outcome: 'failed', sourceState: { noProgress: 1 }, now: NOW });
      assert.equal(ran.noProgress, 2, 'a failed pass that ran (no refusal code) still counts as no progress');
      const history = autoSolvePressHistory(undefined, {
        outcome: 'solve-unavailable', at: NOW, detail: { refusalCode: 'parent-artifact-mismatch' }, after: { state: 'needs-you', reason: 'solve-unavailable' },
      });
      assert.deepEqual(history, [{ at: NOW, outcome: 'solve-unavailable', state: 'needs-you', reason: 'solve-unavailable', refused: 'parent-artifact-mismatch' }]);
      assert.equal(autoSolvePressHistory(undefined, { outcome: 'failed', at: NOW, detail: { refusalCode: 'Free Text!' } })[0].refused, undefined,
        'only a fixed code is recorded');
    },
  },
  {
    name: 'auto-solve driver: a run whose listings were not sealed is never pressed; every blocked source is left for the person at once',
    run: () => withAutoSolve({
      warnings: [captcha('indeed'), linkedinRateLimited],
      sourceIds: ['indeed', 'linkedin'],
      hubData: { solveParentSeal: { runId: 'run-1', sealed: false, reason: 'artifact-too-large' } },
      cards: {
        indeed: async () => ({ outcome: 'failed' }),
        linkedin: async () => ({ outcome: 'failed' }),
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'indeed') === 'needs-you' && state(hub, 'linkedin') === 'needs-you', 'both parked');
      assert.equal(hub.data.autoSolve.sources.indeed.reason, 'solve-unavailable');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'solve-unavailable');
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.deepEqual(events.solves, [], 'no Solve is pressed on an unsealed run');
      assert.deepEqual(events.skips, [], 'nothing is skipped for the person');
    }),
  },
  {
    name: 'auto-solve driver: a seal record for an older run does not stop presses on the current run',
    run: () => withAutoSolve({
      warnings: [captcha('glassdoor')],
      sourceIds: ['glassdoor'],
      hubData: { solveParentSeal: { runId: 'run-0', sealed: false, reason: 'artifact-too-large' } },
      cards: { glassdoor: async ({ removeWarning }) => { removeWarning('glassdoor'); return { outcome: 'resolved' }; } },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'glassdoor') === 'resolved', 'glassdoor resolved');
      assert.equal(events.solves.length, 1);
    }),
  },
  {
    name: 'auto-solve driver: a press refused as solve-unavailable parks the source after one press, with the refusal in its history',
    run: () => withAutoSolve({
      warnings: [linkedinRateLimited],
      sourceIds: ['linkedin'],
      cards: { linkedin: async () => ({ outcome: 'solve-unavailable', extra: { refusalCode: 'parent-artifact-unsealed' } }) },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'linkedin') === 'needs-you', 'linkedin parked');
      const entry = hub.data.autoSolve.sources.linkedin;
      assert.equal(entry.reason, 'solve-unavailable');
      assert.equal(entry.history.at(-1).refused, 'parent-artifact-unsealed');
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(events.solves.length, 1, 'pressed once, never again');
    }),
  },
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
      // A resolved press that left the source gating counts toward the streak,
      // so it parks after AUTO_SOLVE_MAX_NO_PROGRESS presses instead of looping.
      let resolvedState = null;
      for (let i = 0; i < AUTO_SOLVE_MAX_NO_PROGRESS; i += 1) {
        assert.equal(autoSolveNextAction(linkedinRateLimited, resolvedState, NOW).action, 'solve', `resolved press ${i + 1} may run`);
        resolvedState = { ...resolvedState, ...autoSolveAfterSolve({ outcome: 'resolved', sourceState: resolvedState, now: NOW }) };
      }
      assert.deepEqual(autoSolveNextAction(linkedinRateLimited, resolvedState, NOW), { action: 'park', state: 'stalled', reason: 'no-progress' });
      assert.equal(autoSolveAfterSolve({ outcome: 'stale-run' }).state, 'failed');
    },
  },
  {
    name: 'auto-solve policy: a timed block waits, retries up to four times, then skips; a wait past 60 minutes skips',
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
      assert.equal(after.timedRetries, 1);
      assert.equal(autoSolveNextAction(hardBlock('glassdoor', NOW + 60_000), after, NOW).action, 'wait', 'blocked again after one retry: wait and retry again');
      let chained = null;
      for (let i = 1; i <= 4; i += 1) {
        chained = autoSolveAfterSolve({ outcome: 'still-blocked', timedRetry: true, sourceState: chained });
        assert.equal(chained.timedRetries, i);
        if (i < 4) assert.equal(autoSolveNextAction(hardBlock('glassdoor', NOW + 60_000), chained, NOW).action, 'wait');
      }
      assert.deepEqual(autoSolveNextAction(hardBlock('glassdoor', NOW + 60_000), chained, NOW), { action: 'skip', reason: 'timed-retry-used' });
      assert.equal(autoSolveNextAction(hardBlock('glassdoor', NOW + 60_000), { timedRetryUsed: true }, NOW).action, 'wait', 'a legacy record counts as one retry used');
    },
  },
  {
    name: 'auto-solve policy: the timed retry limit is four and captcha parking is unchanged',
    run() {
      assert.equal(AUTO_SOLVE_MAX_TIMED_RETRIES, 4);
      const parked = autoSolveNextAction({ ...captcha('glassdoor'), action: 'login-platform' }, { timedRetries: 4, timedRetryUsed: true }, NOW);
      assert.deepEqual(parked, { action: 'park', state: 'needs-you', reason: 'person-action' });
    },
  },
  {
    name: 'auto-solve policy: presses are capped, restart resumes an open press or Skip, and lanes follow the job sites',
    run() {
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'pending', presses: 40 }, NOW).action, 'solve', 'presses alone never cap a source');
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'pending', presses: 5, idle: AUTO_SOLVE_MAX_IDLE_PRESSES }, NOW).action, 'park');
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'solving', presses: 1 }, NOW).action, 'solve');
      assert.equal(autoSolveNextAction(captcha('google'), { state: 'skipping', reason: 'recommended-skip' }, NOW).action, 'skip');
      const rated = { sourceId: 'google', code: 'description-rate-limited', severity: 'block', action: 'resolve' };
      assert.equal(autoSolveNextAction(rated, null, NOW, { startedAt: NOW - 1000 }).action, 'wait', 'a refusal gets its rest before the first press');
      assert.equal(autoSolveNextAction(rated, null, NOW, { startedAt: NOW - 200_000 }).action, 'solve');
      // One lane per job site: each platform's own, and a regional host is its
      // own site, except Indeed, whose country sites share one slot and folder
      // in main by default and so one lane here.
      assert.equal(autoSolveLaneForSource('indeed'), 'indeed@*');
      assert.equal(autoSolveLaneForSource('indeed', 'https://ca.indeed.com/jobs?q=x'), 'indeed@*');
      // Glassdoor's country sites share one lane, as main shares one slot.
      assert.equal(autoSolveLaneForSource('glassdoor', 'https://www.glassdoor.ca/Job/x'), 'glassdoor@*');
      assert.equal(autoSolveLaneForSource('glassdoor'), 'glassdoor@*');
      assert.notEqual(autoSolveLaneForSource('google'), autoSolveLaneForSource('glassdoor'));
      const record = { runId: 'r', stopped: false, sources: { google: { state: 'needs-you' } } };
      assert.equal(autoSolveHasPendingWork(record, [captcha('google')], NOW), false);
      assert.equal(autoSolveHasPendingWork(record, [captcha('google'), captcha('glassdoor')], NOW), true);
      assert.equal(autoSolveHasPendingWork({ ...record, stopped: true }, [captcha('glassdoor')], NOW), false);
    },
  },
  {
    name: 'auto-solve policy: a source that can only be parked still counts as pending work until it is parked',
    run() {
      const solving = { runId: 'r', stopped: false, startedAt: NOW - 60_000, sources: { linkedin: { state: 'solving', presses: 5, idle: AUTO_SOLVE_MAX_IDLE_PRESSES } } };
      assert.equal(autoSolveNextAction(linkedinRateLimited, solving.sources.linkedin, NOW).action, 'park');
      assert.equal(autoSolveHasPendingWork(solving, [linkedinRateLimited], NOW), true, 'a solving source that never became ready still needs its park recorded');
      const login = { sourceId: 'glassdoor', code: 'login-required', severity: 'block', action: 'login-platform' };
      const pending = { runId: 'r', stopped: false, sources: { glassdoor: { state: 'pending' } } };
      assert.equal(autoSolveNextAction(login, pending.sources.glassdoor, NOW).action, 'park');
      assert.equal(autoSolveHasPendingWork(pending, [login], NOW), true, 'a pending person-action source still needs its park recorded');
      for (const parked of ['failed', 'needs-you']) {
        assert.equal(autoSolveHasPendingWork({ ...pending, sources: { glassdoor: { state: parked } } }, [login], NOW), false, `already ${parked}`);
      }
      assert.equal(autoSolveHasPendingWork({ ...solving, sources: { linkedin: { state: 'failed', reason: 'press-limit', presses: 40 } } }, [linkedinRateLimited], NOW), false, 'an already parked press-limit source');
      assert.equal(autoSolveHasPendingWork({ ...solving, stopped: true }, [linkedinRateLimited], NOW), false, 'a stopped record has no pending work');
    },
  },
  {
    name: 'auto-solve policy: a legacy failed/recovery-not-ready source is pressed again; press-limit and unknown failures stay done',
    run() {
      const startedAt = NOW - 200_000;
      const rated = { sourceId: 'google', code: 'description-rate-limited', severity: 'block', action: 'resolve' };
      const legacy = { state: 'failed', reason: 'recovery-not-ready', presses: 1 };
      assert.equal(autoSolveNextAction(rated, legacy, NOW, { startedAt }).action, 'solve', 'a legacy recovery-not-ready source is pressable');
      assert.equal(autoSolveNextAction(captcha('google'), legacy, NOW, { startedAt }).action, 'solve');
      // Its counters still apply once it is pressable.
      assert.deepEqual(
        autoSolveNextAction(captcha('google'), { ...legacy, noProgress: AUTO_SOLVE_MAX_NO_PROGRESS }, NOW, { startedAt }),
        { action: 'park', state: 'stalled', reason: 'no-progress' },
        'the saved no-progress streak is kept',
      );
      const record = { runId: 'r', stopped: false, startedAt, sources: { glassdoor: legacy } };
      assert.equal(autoSolveHasPendingWork(record, [captcha('glassdoor')], NOW), true, 'a legacy recovery-not-ready source is pending work');
      assert.equal(autoSolveHasPendingWork({ ...record, stopped: true }, [captcha('glassdoor')], NOW), false, 'a stopped record still has none');
      for (const reason of ['press-limit', 'unknown']) {
        const failed = { state: 'failed', reason, presses: 1 };
        assert.equal(autoSolveNextAction(captcha('glassdoor'), failed, NOW, { startedAt }).action, 'done', `failed/${reason} stays terminal`);
        assert.equal(autoSolveHasPendingWork({ ...record, sources: { glassdoor: failed } }, [captcha('glassdoor')], NOW), false, `failed/${reason} is not pending work`);
      }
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
    name: 'auto-solve driver: a card that acks Skip busy is asked again until it presses',
    run: () => withAutoSolve({
      warnings: [captcha('glassdoor')],
      sourceIds: ['glassdoor'],
      skipBusy: 2,
      cards: {
        glassdoor: async () => ({ outcome: 'still-blocked', extra: { recoveryGuidance: { recommendation: 'skip', stalled: false } } }),
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'glassdoor') === 'skipped', 'skipped after busy acks');
      assert.equal(events.skipRequests, 3, 'two busy answers, then the press');
      assert.deepEqual(events.skips, ['glassdoor'], 'the card was pressed exactly once, after it stopped being busy');
    }),
  },
  {
    name: 'requestSkip answers busy for a busy ack and keeps its other answers',
    run: async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-request-skip-test-'));
      const entry = path.join(directory, 'RequestSkipProbe.jsx');
      await fs.writeFile(entry, `export { requestSkip } from ${JSON.stringify(path.resolve('apps/job-search/src/nodes/jobcoordinator/useCoordinatorSolveAll.js'))};`);
      let bundle;
      try {
        bundle = await bundleComponent(entry);
        await withDom(async () => {
          const { requestSkip } = bundle.module;
          const answerWith = (detail) => {
            const onRequest = (event) => {
              if (!detail) return;
              document.dispatchEvent(new CustomEvent('job-source-skip-ack', { detail: { hubId: 'hub', sourceId: 'glassdoor', requestId: event.detail.requestId, ...detail } }));
            };
            document.addEventListener('job-source-skip-request', onRequest);
            try { return requestSkip('hub', 'glassdoor'); } finally { document.removeEventListener('job-source-skip-request', onRequest); }
          };
          assert.equal(answerWith({ pressed: false, busy: true }), 'busy');
          assert.equal(answerWith({ pressed: true }), 'pressed');
          assert.equal(answerWith({ pressed: false }), 'not-pressable');
          assert.equal(answerWith(null), 'not-delivered');
        });
      } finally {
        await bundle?.dispose();
        await fs.rm(directory, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'auto-solve driver: a timed block keeps waiting and retrying when it blocks again',
    run: () => withAutoSolve({
      warnings: () => [hardBlock('glassdoor', Date.now() + 400)],
      sourceIds: ['glassdoor'],
      cards: {
        glassdoor: async ({ replaceWarning }) => { replaceWarning('glassdoor', hardBlock('glassdoor', Date.now() + 15 * 60_000)); return { outcome: 'still-blocked' }; },
      },
    }, async ({ hub, events }) => {
      await waitFor(() => state(hub, 'glassdoor') === 'waiting', 'waiting before the retry');
      assert.equal(events.solves.length, 0, 'nothing is pressed during the wait');
      await waitFor(() => events.solves.length === 1, 'the first timed retry');
      await waitFor(() => state(hub, 'glassdoor') === 'waiting', 'waiting again after the retry blocked again');
      assert.equal(events.solves.length, 1, 'one retry so far; the new 15 minute wait is not pressed');
      assert.deepEqual(events.skips, []);
    }),
  },
  {
    name: 'auto-solve driver: an Indeed Solve and a Google Solve (different sites) run at the same time',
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
          // Its own site lane: pressed beside Google, then it sleeps on its repeat-wait.
          glassdoor: async () => ({ outcome: 'still-blocked' }),
        },
      }, async ({ hub, events, latest }) => {
        await waitFor(() => events.solves.length === 2 && state(hub, 'glassdoor') === 'waiting', 'both site lanes pressed; Glassdoor waits');
        latest().stop();
        assert.equal(hub.data.autoSolve.stopped, true);
        assert.equal(events.stops.length, 1, 'the scoped job-source-solve-stop was sent');
        assert.equal(events.stops[0].sourceId, null);
        release();
        await waitFor(() => state(hub, 'google') === 'pending', 'the open pass ended');
        assert.equal(hub.data.autoSolve.sources.google.reason, 'stopped');
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.deepEqual(events.solves.map(entry => entry.sourceId).sort(), ['glassdoor', 'google'], 'no source is pressed after Stop, not even the waiting one Stop woke');
      });
    },
  },
  {
    name: 'auto-solve driver: each job site is its own lane, so two shared-folder platforms are pressed at the same time',
    run: () => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      return withAutoSolve({
        warnings: [captcha('google'), captcha('glassdoor')],
        sourceIds: ['google', 'glassdoor'],
        cards: {
          google: async ({ removeWarning }) => { await gate; removeWarning('google'); return { outcome: 'resolved' }; },
          glassdoor: async ({ removeWarning }) => { await gate; removeWarning('glassdoor'); return { outcome: 'resolved' }; },
        },
      }, async ({ hub, events }) => {
        await waitFor(() => events.outstanding.size === 2, 'both site lanes pressed');
        assert.equal(events.maxOutstanding, 2);
        release();
        await waitFor(() => state(hub, 'google') === 'resolved' && state(hub, 'glassdoor') === 'resolved', 'both resolved');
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
    name: 'auto-solve driver (deferred updates): a saved linkedin source at the no-progress limit parks stalled without a Solve and without an update storm',
    run: () => withAutoSolve({
      deferUpdates: true,
      // google is only here so the saved record has work and the driver starts.
      warnings: [linkedinRateLimited, captcha('google')],
      sourceIds: ['linkedin', 'google'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { linkedin: { state: 'resolved', presses: 40, noProgress: 3 } } }),
      cards: {
        linkedin: async () => ({ outcome: 'resolved' }),
        google: async ({ removeWarning }) => { removeWarning('google'); return { outcome: 'resolved' }; },
      },
    }, async ({ hub, events, latest, updates }) => {
      await waitFor(() => state(hub, 'google') === 'resolved', 'google resolved');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(state(hub, 'linkedin'), 'stalled');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'no-progress');
      assert.deepEqual(events.solves.map(entry => entry.sourceId), ['google'], 'linkedin is never pressed');
      assert.ok(updates() <= 5, `expected at most 5 updateGlobal calls, saw ${updates()}`);
    }),
  },
  {
    name: 'auto-solve driver (deferred updates): a resolved pass that leaves the warning presses once, then parks stalled for no progress and finishes',
    run: () => withAutoSolve({
      deferUpdates: true,
      warnings: [linkedinRateLimited],
      sourceIds: ['linkedin'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { linkedin: { state: 'pending', presses: 39, noProgress: 2 } } }),
      cards: { linkedin: async () => ({ outcome: 'resolved' }) },
    }, async ({ hub, events, latest, updates }) => {
      await waitFor(() => state(hub, 'linkedin') === 'stalled', 'linkedin parked stalled');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'no-progress');
      assert.equal(hub.data.autoSolve.sources.linkedin.presses, 40);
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
    name: 'auto-solve driver (deferred updates): a saved solving linkedin source that never became ready is parked stalled on mount without a Solve',
    run: () => withAutoSolve({
      deferUpdates: true,
      warnings: [linkedinRateLimited],
      sourceIds: ['linkedin'],
      record: () => ({ runId: 'run-1', startedAt: Date.now() - 60_000, stopped: false, sources: { linkedin: { state: 'solving', presses: 5, idle: AUTO_SOLVE_MAX_IDLE_PRESSES } } }),
      cards: { linkedin: async () => ({ outcome: 'resolved' }) },
    }, async ({ hub, events, latest }) => {
      await waitFor(() => state(hub, 'linkedin') === 'stalled', 'linkedin parked stalled');
      await waitFor(() => latest().running === false, 'driver finished');
      assert.equal(hub.data.autoSolve.sources.linkedin.reason, 'never-ready');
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
  {
    name: 'auto-solve policy: each press records its outcome and the backend\'s progress facts, newest entries kept, codes only',
    run() {
      let history = autoSolvePressHistory(undefined, {
        outcome: 'still-blocked', at: NOW, after: { state: 'pending', reason: 'still-blocked' },
        detail: { remainingBlockedCount: 4, recoveryGuidance: { stalled: true, recommendation: 'skip' }, nextBlockedUrl: 'https://example.test/secret?q=x' },
      });
      assert.deepEqual(history, [{ at: NOW, outcome: 'still-blocked', state: 'pending', reason: 'still-blocked', remaining: 4, stalled: true, recommendation: 'skip' }]);
      for (let i = 0; i < AUTO_SOLVE_HISTORY_LIMIT + 3; i += 1) {
        history = autoSolvePressHistory(history, { outcome: 'resolved', at: NOW + i + 1, after: { state: 'resolved' } });
      }
      assert.equal(history.length, AUTO_SOLVE_HISTORY_LIMIT, 'bounded');
      assert.equal(history.at(-1).at, NOW + AUTO_SOLVE_HISTORY_LIMIT + 3, 'the newest press is kept');
      const odd = autoSolvePressHistory(null, { outcome: 'Weird Outcome!', after: { state: 'x y' }, at: NOW });
      assert.deepEqual(odd, [{ at: NOW, outcome: 'other', state: 'other' }], 'free text never enters the record');
      assert.ok(!JSON.stringify(history).includes('example.test'), 'no URL is recorded');
      const withRecovered = autoSolvePressHistory(undefined, {
        outcome: 'still-blocked', at: NOW, after: { state: 'waiting', reason: 'repeat-wait' }, detail: { solveProgress: { recovered: 16, remaining: 9 } },
      });
      assert.equal(withRecovered[0].recovered, 16, 'the recovered count is recorded');
    },
  },
  {
    name: 'auto-solve policy: a press that recovered something waits (repeat-wait) and the next press comes after the wait',
    run() {
      assert.equal(AUTO_SOLVE_MAX_IDLE_PRESSES, 10);
      assert.equal(AUTO_SOLVE_MAX_UNMEASURED_PRESSES, 40);
      assert.equal(AUTO_SOLVE_MAX_NO_PROGRESS, 3);
      assert.equal(AUTO_SOLVE_REPEAT_WAIT_MS, 120_000);
      const after = autoSolveAfterSolve({
        outcome: 'still-blocked', extra: { solveProgress: { recovered: 16, remaining: 30 } }, sourceState: { presses: 2, noProgress: 2 }, now: NOW,
      });
      assert.equal(after.state, 'waiting');
      assert.equal(after.reason, 'repeat-wait');
      assert.equal(after.retryAt, NOW + 120_000);
      assert.equal(after.noProgress, 0, 'progress resets the streak');
      assert.equal(after.lastRemaining, 30);
      assert.equal(after.presses, 3);
      const sourceState = { state: after.state, reason: after.reason, retryAt: after.retryAt, presses: after.presses, noProgress: 0 };
      const during = autoSolveNextAction(linkedinRateLimited, sourceState, NOW + 60_000);
      assert.deepEqual(during, { action: 'wait', state: 'waiting', retryAt: NOW + 120_000, reason: 'repeat-wait' });
      assert.equal(autoSolveNextAction(linkedinRateLimited, sourceState, NOW + 120_000).action, 'solve');
      const failed = autoSolveAfterSolve({ outcome: 'failed', now: NOW });
      assert.equal(failed.state, 'waiting', 'a failed pass also waits and retries');
      const busy = autoSolveAfterSolve({ outcome: 'busy', sourceState: { noProgress: 2 }, now: NOW });
      assert.deepEqual({ state: busy.state, reason: busy.reason, noProgress: busy.noProgress, retryAt: busy.retryAt }, { state: 'pending', reason: 'busy', noProgress: undefined, retryAt: undefined });
    },
  },
  {
    name: 'auto-solve policy: a recovery-not-ready press still checking saved recovery waits without counting as no-progress',
    run() {
      const after = autoSolveAfterSolve({
        outcome: 'recovery-not-ready', extra: { recoveryReadiness: 'pending' }, sourceState: { presses: 1, noProgress: 1, lastRemaining: 4 }, now: NOW,
      });
      assert.equal(after.state, 'waiting');
      assert.equal(after.reason, 'repeat-wait');
      assert.equal(after.presses, 2, 'the press still counts toward the cap');
      assert.equal(after.noProgress, 1, 'noProgress is unchanged');
      assert.equal(after.lastRemaining, 4);
      assert.equal(after.retryAt, NOW + autoSolveRepeatWaitMs(1));
      const sourceState = { state: after.state, reason: after.reason, retryAt: after.retryAt, presses: after.presses, noProgress: after.noProgress };
      const next = autoSolveNextAction(linkedinRateLimited, sourceState, NOW + 1000);
      assert.equal(next.action, 'wait');
      assert.equal(next.retryAt, after.retryAt);
    },
  },
  {
    name: 'auto-solve policy: a recovery-not-ready press awaiting a Resume, or without readiness detail, needs the person and never fails',
    run() {
      for (const extra of [{ recoveryReadiness: 'awaiting-resume' }, undefined]) {
        const after = autoSolveAfterSolve({ outcome: 'recovery-not-ready', extra, sourceState: { presses: 1, noProgress: 1 }, now: NOW });
        assert.equal(after.state, 'needs-you');
        assert.equal(after.reason, 'recovery-not-ready');
        assert.notEqual(after.state, 'failed');
        assert.equal(after.presses, 2);
      }
    },
  },
  {
    name: 'auto-solve policy: fewer queries left than the last press counts as progress, equal does not',
    run() {
      const fewer = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { remainingBlockedCount: 3 }, sourceState: { lastRemaining: 5, noProgress: 1 }, now: NOW });
      assert.equal(fewer.noProgress, 0);
      assert.equal(fewer.lastRemaining, 3);
      const same = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 0, remaining: 5 } }, sourceState: { lastRemaining: 5, noProgress: 1 }, now: NOW });
      assert.equal(same.noProgress, 2);
      assert.equal(same.retryAt, NOW + autoSolveRepeatWaitMs(2));
    },
  },
  {
    name: 'auto-solve policy: three presses in a row without progress park as stalled, and the wait doubles up to 15 minutes',
    run() {
      let sourceState = { presses: 0 };
      const waits = [];
      for (let i = 0; i < AUTO_SOLVE_MAX_NO_PROGRESS; i += 1) {
        const after = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 0, remaining: 7 } }, sourceState, now: NOW });
        waits.push(after.retryAt - NOW);
        sourceState = after;
      }
      assert.deepEqual(waits, [240_000, 480_000, 960_000].map(ms => Math.min(ms, AUTO_SOLVE_MAX_REPEAT_WAIT_MS)));
      assert.equal(sourceState.noProgress, 3);
      assert.deepEqual(autoSolveNextAction(linkedinRateLimited, sourceState, NOW + AUTO_SOLVE_MAX_REPEAT_WAIT_MS + 1), { action: 'park', state: 'stalled', reason: 'no-progress' });
      assert.equal(autoSolveNextAction(linkedinRateLimited, { ...sourceState, noProgress: 2 }, NOW + AUTO_SOLVE_MAX_REPEAT_WAIT_MS + 1).action, 'solve');
      assert.equal(autoSolveRepeatWaitMs(0), 120_000);
      assert.equal(autoSolveRepeatWaitMs(1), 240_000);
      assert.equal(autoSolveRepeatWaitMs(2), 480_000);
      assert.equal(autoSolveRepeatWaitMs(3), 900_000, 'capped at 15 minutes');
      assert.equal(autoSolveRepeatWaitMs(30), AUTO_SOLVE_MAX_REPEAT_WAIT_MS);
      assert.equal(AUTO_SOLVE_MAX_REPEAT_WAIT_MS, 15 * 60_000);
    },
  },
  {
    name: 'auto-solve policy: a source that keeps making progress has no cap on presses',
    run() {
      assert.deepEqual(autoSolveNextAction(linkedinRateLimited, { state: 'pending', presses: 500, noProgress: 0 }, NOW), { action: 'solve' });
    },
  },
  {
    name: 'auto-solve policy: recovering but with the remaining count not below the lowest seen is not progress',
    run() {
      const same = autoSolveAfterSolve({
        outcome: 'still-blocked', extra: { solveProgress: { recovered: 2, remaining: 3 } }, sourceState: { lastRemaining: 3, noProgress: 0 }, now: NOW,
      });
      assert.equal(same.noProgress, 1, 'recovered 2 but still 3 left is the real LinkedIn case: no progress');
      assert.equal(same.lastRemaining, 3);
      assert.equal(same.unmeasured, 0);
      const fewer = autoSolveAfterSolve({
        outcome: 'still-blocked', extra: { solveProgress: { recovered: 0, remaining: 2 } }, sourceState: { lastRemaining: 3, noProgress: 2 }, now: NOW,
      });
      assert.equal(fewer.noProgress, 0);
      assert.equal(fewer.lastRemaining, 2);
      const bounced = autoSolveAfterSolve({
        outcome: 'still-blocked', extra: { solveProgress: { recovered: 4, remaining: 5 } }, sourceState: { lastRemaining: 3, noProgress: 0 }, now: NOW,
      });
      assert.equal(bounced.noProgress, 1, 'a count that rose again is not progress');
      assert.equal(bounced.lastRemaining, 3, 'the lowest count seen is kept');
      const afterBounce = autoSolveAfterSolve({
        outcome: 'still-blocked', extra: { solveProgress: { recovered: 0, remaining: 4 } }, sourceState: bounced, now: NOW,
      });
      assert.equal(afterBounce.noProgress, 2, '4 is below the last count (5) but not below the lowest seen (3)');
      assert.equal(afterBounce.lastRemaining, 3);
    },
  },
  {
    name: 'auto-solve policy: progress with no remaining count is unmeasured and parks stalled at the unmeasured limit',
    run() {
      let sourceState = { presses: 0 };
      for (let i = 0; i < AUTO_SOLVE_MAX_UNMEASURED_PRESSES; i += 1) {
        assert.equal(autoSolveNextAction(linkedinRateLimited, { ...sourceState, state: 'pending' }, NOW).action, 'solve', `press ${i + 1} is allowed`);
        sourceState = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 1 } }, sourceState, now: NOW });
        assert.equal(sourceState.unmeasured, i + 1);
        assert.equal(sourceState.noProgress, 0, 'recovering something is progress when there is no count');
      }
      assert.deepEqual(
        autoSolveNextAction(linkedinRateLimited, { ...sourceState, state: 'pending' }, NOW),
        { action: 'park', state: 'stalled', reason: 'unmeasured-progress' },
      );
      assert.equal(autoSolveNextAction(linkedinRateLimited, { ...sourceState, state: 'pending', unmeasured: AUTO_SOLVE_MAX_UNMEASURED_PRESSES - 1 }, NOW).action, 'solve');
      const nothing = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 0 } }, sourceState, now: NOW });
      assert.equal(nothing.unmeasured, 0, 'a press that recovered nothing resets the unmeasured streak');
      assert.equal(nothing.noProgress, 1);
      const measured = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 1, remaining: 8 } }, sourceState, now: NOW });
      assert.equal(measured.unmeasured, 0, 'a measured press resets the unmeasured streak');
    },
  },
  {
    name: 'auto-solve policy: presses that could not start count as idle, park stalled at the idle limit, and a still-blocked press resets idle',
    run() {
      let sourceState = { presses: 0 };
      for (let i = 0; i < AUTO_SOLVE_MAX_IDLE_PRESSES; i += 1) {
        assert.equal(autoSolveNextAction(linkedinRateLimited, { ...sourceState, state: 'pending' }, NOW).action, 'solve', `press ${i + 1} is allowed`);
        sourceState = autoSolveAfterSolve({ outcome: 'busy', sourceState, now: NOW });
        assert.equal(sourceState.state, 'pending');
        assert.equal(sourceState.reason, 'busy');
        assert.equal(sourceState.idle, i + 1);
      }
      assert.deepEqual(
        autoSolveNextAction(linkedinRateLimited, sourceState, NOW),
        { action: 'park', state: 'stalled', reason: 'never-ready' },
      );
      assert.equal(autoSolveNextAction(linkedinRateLimited, { ...sourceState, idle: AUTO_SOLVE_MAX_IDLE_PRESSES - 1 }, NOW).action, 'solve');
      const later = autoSolveAfterSolve({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 1, remaining: 6 } }, sourceState, now: NOW });
      assert.equal(later.idle, 0, 'a press that ran resets idle');
    },
  },
  {
    name: 'auto-solve policy: a recovery-not-ready press still checking saved recovery counts as idle',
    run() {
      const first = autoSolveAfterSolve({ outcome: 'recovery-not-ready', extra: { recoveryReadiness: 'pending' }, sourceState: { presses: 1, noProgress: 1 }, now: NOW });
      assert.equal(first.idle, 1);
      assert.equal(first.noProgress, 1);
      const second = autoSolveAfterSolve({ outcome: 'recovery-not-ready', extra: { recoveryReadiness: 'pending' }, sourceState: first, now: NOW });
      assert.equal(second.idle, 2);
      const parked = autoSolveNextAction(linkedinRateLimited, { state: 'pending', idle: AUTO_SOLVE_MAX_IDLE_PRESSES }, NOW);
      assert.deepEqual(parked, { action: 'park', state: 'stalled', reason: 'never-ready' });
    },
  },
  {
    name: 'auto-solve driver: a still-blocked press that recovered something is pressed again only after its wait',
    run: () => withAutoSolve({
      warnings: [linkedinRateLimited],
      sourceIds: ['linkedin'],
      record: () => ({
        runId: 'run-1', startedAt: Date.now() - 600_000, stopped: false,
        sources: { linkedin: { state: 'waiting', reason: 'repeat-wait', retryAt: Date.now() + 400, presses: 1, noProgress: 0 } },
      }),
      cards: { linkedin: async () => ({ outcome: 'still-blocked', extra: { solveProgress: { recovered: 5, remaining: 20 } } }) },
    }, async ({ hub, events, latest }) => {
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(events.solves.length, 0, 'the lane sleeps on the repeat-wait instead of pressing at once');
      await waitFor(() => events.solves.length === 1, 'the press after the wait');
      await waitFor(() => hub.data.autoSolve.sources.linkedin.presses === 2, 'the press result is recorded');
      const saved = hub.data.autoSolve.sources.linkedin;
      assert.equal(saved.state, 'waiting');
      assert.equal(saved.reason, 'repeat-wait');
      assert.equal(saved.noProgress, 0);
      assert.ok(saved.retryAt > Date.now() + 100_000, 'the next wait is about two minutes');
      assert.equal(saved.history.at(-1).recovered, 5);
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(events.solves.length, 1, 'no second press during the new wait');
      latest().stop();
      await waitFor(() => latest().running === false, 'driver finished');
    }),
  },
  {
    name: 'Indeed needs-login: Auto-Solve presses it, resumes when signed in, and parks otherwise (bug report 2026-12-06)',
    async run() {
      const needsLogin = { sourceId: 'indeed', code: 'needs-login', severity: 'block', resumeState: { mode: 'native-login', remainingQueries: ['q'] } };
      assert.equal(autoSolveNextAction(needsLogin, null, NOW).action, 'solve', 'a sign-in with a continuation is pressed, not parked up front');
      assert.equal(autoSolveAfterSolve({ outcome: 'needs-person', sourceState: null, now: NOW }).state, 'needs-you');
      const source = await fs.readFile(new URL('../../apps/job-search/electron/ipc/jobs/recoveryHandlers.js', import.meta.url), 'utf8');
      const shortcut = source.indexOf("Auto-Solve found Indeed signed in (session cookie present)");
      const park = source.indexOf('Auto-Solve left Indeed for the person');
      assert.ok(shortcut > 0 && park > shortcut, 'the session-cookie check runs before the park');
      assert.ok(source.includes("readPlatformAuthCookieState('indeed', { profileId: indeedContinueSite.profileId, host: indeedContinueSite.host })"),
        'it reads the folder of the Indeed site the Continue belongs to, and that site\'s host');
      // The read takes the folder lock only when free, so it never pre-empts a
      // walk that holds the folder and never waits behind one (review 2026-12-09).
      const read = source.indexOf('const cookie = await readFolderWhenFree({');
      assert.ok(read > 0 && read < shortcut, 'the cookie read goes through readFolderWhenFree');
      assert.ok(source.slice(read, shortcut).includes('withFolderLock: withProfileLock')
        && source.slice(read, shortcut).includes('getLockSnapshot: getPlatformProfileLockSnapshot'),
        'it uses the folder lock and its snapshot');
    },
  },
];
