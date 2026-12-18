import assert from 'node:assert/strict';
import {
  _resetSharedBrowserIdleReleaseForTests, _sharedBrowserIdleStateForTests, holdSharedBrowser,
  releaseSharedBrowserIfIdle, useSharedBrowser,
} from '../../shared/electron/ipc/sharedBrowserIdleRelease.js';
import { createListingLivenessProbe } from '../../apps/job-board/electron/ipc/listingLivenessProbe.js';

// A stand-in for stealthBrowser.js: getStealthBrowser launches a new generation when none is up.
const fakeStealth = ({ connected = false, blocker = null } = {}) => {
  const state = { connected, generation: connected ? 1 : 0, closed: 0, blocker, launches: 0 };
  const launch = () => { if (!state.connected) { state.connected = true; state.generation += 1; state.launches += 1; } };
  const page = { setExtraHTTPHeaders: async () => {}, goto: async () => ({ status: () => 404 }),
    url: () => 'https://www.ziprecruiter.com/c/Northwind/Job/synthetic', close: async () => {} };
  const browser = { createBrowserContext: async () => ({ newPage: async () => page, close: async () => {} }), newPage: async () => page };
  return { state,
    getStealthBrowserInfo: () => ({ connected: state.connected, generation: state.generation }),
    getStealthBrowser: async () => { launch(); return browser; },
    fetchHtmlClean: async url => { launch(); return { ok: true, status: 404, finalUrl: url, html: '' }; },
    getBrowserSessionResetBlocker: async () => state.blocker,
    closeStealthBrowser: async () => { state.closed += 1; state.connected = false; } };
};
const noLock = fn => fn();
// eslint-disable-next-line react-hooks/rules-of-hooks -- useSharedBrowser is not a React hook
const visit = (stealth, fn = async open => open()) => useSharedBrowser(stealth, fn, { withLock: noLock, label: 'test' });
const job = { title: 'Synthetic Platform Builder', company: 'Northwind Labs', location: 'Lakeview, Ontario', source: 'ziprecruiter' };

export default [
  {
    name: 'A browser a use started closes once idle; one already running or since replaced is left alone',
    async run() {
      _resetSharedBrowserIdleReleaseForTests();
      const started = fakeStealth();
      await visit(started);
      assert.equal(_sharedBrowserIdleStateForTests().timerSet, true, 'the idle timer is set when the use ends');
      assert.equal(await releaseSharedBrowserIfIdle(), true);
      assert.equal(started.state.closed, 1);
      assert.equal(await releaseSharedBrowserIfIdle(), false, 'nothing is left to close');
      const alreadyUp = fakeStealth({ connected: true });
      await visit(alreadyUp);
      assert.equal(_sharedBrowserIdleStateForTests().started, null);
      assert.equal(await releaseSharedBrowserIfIdle(), false);
      assert.equal(alreadyUp.state.closed, 0);
      const replaced = fakeStealth();
      await visit(replaced);
      replaced.state.generation += 1;
      assert.equal(await releaseSharedBrowserIfIdle(), false);
      assert.equal(replaced.state.closed, 0);
      _resetSharedBrowserIdleReleaseForTests();
    },
  },
  {
    name: 'A blocked release tries again later instead of giving up, and a use in flight keeps the browser',
    async run() {
      _resetSharedBrowserIdleReleaseForTests();
      const blocked = fakeStealth({ blocker: 'A browser operation is still running.' });
      await visit(blocked);
      assert.equal(await releaseSharedBrowserIfIdle(), false);
      assert.equal(blocked.state.closed, 0);
      assert.deepEqual(_sharedBrowserIdleStateForTests().started, { generation: 1, label: 'test' }, 'the release is still owed');
      assert.equal(_sharedBrowserIdleStateForTests().timerSet, true, 'and rescheduled');
      blocked.state.blocker = null;
      const done = holdSharedBrowser();
      assert.equal(_sharedBrowserIdleStateForTests().timerSet, false, 'a new use stops the timer');
      assert.equal(await releaseSharedBrowserIfIdle(), false, 'another lookup is still reading');
      assert.equal(blocked.state.closed, 0);
      done();
      assert.equal(await releaseSharedBrowserIfIdle(), true);
      assert.equal(blocked.state.closed, 1);
      _resetSharedBrowserIdleReleaseForTests();
    },
  },
  {
    name: 'Two overlapping uses: the one that started the browser does not close it under the other',
    async run() {
      _resetSharedBrowserIdleReleaseForTests();
      const stealth = fakeStealth();
      let finishSecond;
      const second = visit(stealth, async open => { await open(); await new Promise(resolve => { finishSecond = resolve; }); });
      await visit(stealth);
      assert.equal(await releaseSharedBrowserIfIdle(), false);
      finishSecond();
      await second;
      assert.equal(await releaseSharedBrowserIfIdle(), true);
      assert.equal(stealth.state.closed, 1);
      _resetSharedBrowserIdleReleaseForTests();
    },
  },
  {
    name: 'Listing rechecks release a shared browser they started, for browser visits and HTML fetches alike',
    async run() {
      const cases = [
        ['ziprecruiter', 'https://www.ziprecruiter.com/c/Northwind/Job/synthetic'],
        ['linkedin', 'https://www.linkedin.com/jobs/view/synthetic-one'],
        ['dice', 'https://www.dice.com/job-detail/synthetic-one'],
      ];
      for (const [source, url] of cases) {
        _resetSharedBrowserIdleReleaseForTests();
        const stealth = fakeStealth();
        const probe = createListingLivenessProbe({ job: { ...job, source, url }, stealth, withProfileLock: noLock,
          paceLinkedIn: async () => {} });
        await probe.probe(url);
        assert.equal(stealth.state.launches, 1, `${source} visit opened the browser`);
        assert.deepEqual(_sharedBrowserIdleStateForTests(), { inUse: 0, started: { generation: 1, label: 'listing rechecks' }, timerSet: true },
          `${source} visit owes a release`);
        assert.equal(await releaseSharedBrowserIfIdle(), true, `${source} visit's browser closes once idle`);
        assert.equal(stealth.state.closed, 1);

        _resetSharedBrowserIdleReleaseForTests();
        const alreadyUp = fakeStealth({ connected: true });
        await createListingLivenessProbe({ job: { ...job, source, url }, stealth: alreadyUp, withProfileLock: noLock,
          paceLinkedIn: async () => {} }).probe(url);
        assert.equal(_sharedBrowserIdleStateForTests().started, null, `${source} visit leaves a running browser to its owner`);
        assert.equal(await releaseSharedBrowserIfIdle(), false);
        assert.equal(alreadyUp.state.closed, 0);
      }
      _resetSharedBrowserIdleReleaseForTests();
    },
  },
];
