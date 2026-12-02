import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bundleComponent, withDom } from './fixtures/practice-connector/mountComponent.js';

const HUB_ID = 'coordinator-1';
const linkedin = (n) => ({
  source: 'linkedin', jobkey: `li-${n}`, title: `Engineer ${n}`, company: `Company ${n}`,
  url: `https://www.linkedin.com/jobs/view/${1000 + n}`, location: `City ${n}`,
});

async function probeBundle() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'coordinator-solve-merge-'));
  const entry = path.join(directory, 'HookProbe.jsx');
  const source = file => JSON.stringify(path.resolve(file));
  await fs.writeFile(entry, `
import React from ${source('node_modules/react/index.js')};
import { useCoordinatorSourceEvents } from ${source('apps/job-search/src/nodes/jobcoordinator/useCoordinatorSourceEvents.js')};
export function HookProbe({ id, refs, updateGlobal, sendListings, finishRunRef, guard }) {
  useCoordinatorSourceEvents({ id, getNode: () => null, updateGlobal, refs, sendListings, finishRunRef, guard });
  return null;
}
`);
  try { return { bundle: await bundleComponent(entry), directory }; }
  catch (error) { await fs.rm(directory, { recursive: true, force: true }); throw error; }
}

/** Mount the hook with stub refs; `scenario` gets the dispatcher and the recorded state. */
async function withHook(scenario, { electronAPI } = {}) {
  const { bundle, directory } = await probeBundle();
  try {
    const { React, act, createRoot, HookProbe } = bundle.module;
    await withDom(async window => {
      const hadElectronAPI = Object.prototype.hasOwnProperty.call(window, 'electronAPI');
      const previousElectronAPI = window.electronAPI;
      if (electronAPI) window.electronAPI = electronAPI; else delete window.electronAPI;
      const patches = [];
      const existing = [linkedin(1), linkedin(2)];
      const refs = {
        scrapeWarningsRef: { current: [] },
        pendingJobsRef: { current: existing },
        gatheredCountRef: { current: 0 },
        jobRunIdRef: { current: 'run-1' },
        hubStateRef: { current: 'done' },
        warningOverridesRef: { current: new Map() },
        skippedDuringSearchRef: { current: { runId: null, sourceIds: new Set() } },
      };
      const updateGlobal = (id, patch) => {
        patches.push({ id, patch: typeof patch === 'function' ? patch({ data: {} }) : patch });
      };
      const root = createRoot(window.document.getElementById('root'));
      try {
        await act(async () => root.render(React.createElement(HookProbe, {
          id: HUB_ID, refs, updateGlobal, sendListings: () => Promise.resolve(),
          finishRunRef: { current: () => null }, guard: { active: false },
        })));
        const dispatch = detail => act(async () => {
          window.document.dispatchEvent(new window.CustomEvent('job-source-resolved', { detail }));
        });
        await scenario({ dispatch, patches, refs, existing });
      } finally {
        await act(async () => root.unmount());
        if (hadElectronAPI) window.electronAPI = previousElectronAPI; else delete window.electronAPI;
      }
    });
  } finally {
    await bundle.dispose();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

const resolvedDetail = (extra = {}) => ({
  hubId: HUB_ID, sourceId: 'linkedin', jobRunId: 'run-1', resolved: true,
  items: [linkedin(3), linkedin(4), linkedin(5)], ...extra,
});

export default [
  {
    name: 'Coordinator Solve reports the merge outcome once through recordResolveMerge',
    async run() {
      const calls = [];
      await withHook(async ({ dispatch, patches, refs }) => {
        await dispatch(resolvedDetail());
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0], {
          sourceId: 'linkedin', nodeId: HUB_ID, jobRunId: 'run-1', replacedExisting: 0,
          fresh: 3, pendingBefore: 2, pendingAfter: 5,
        });
        assert.equal(refs.pendingJobsRef.current.length, 5);
        assert.equal(patches.at(-1).patch.pendingJobs.length, 5);
      }, { electronAPI: { recordResolveMerge: async payload => { calls.push(payload); } } });
    },
  },
  {
    name: 'Coordinator Solve does not report foreign-hub, stale-run, or unresolved events',
    async run() {
      const calls = [];
      await withHook(async ({ dispatch, refs }) => {
        await dispatch(resolvedDetail({ hubId: 'other-hub' }));
        assert.equal(calls.length, 0);
        await dispatch(resolvedDetail({ jobRunId: 'run-0' }));
        assert.equal(calls.length, 0);
        await dispatch(resolvedDetail({ resolved: false }));
        assert.equal(calls.length, 0);
        assert.equal(refs.pendingJobsRef.current.length, 2);
      }, { electronAPI: { recordResolveMerge: async payload => { calls.push(payload); } } });
    },
  },
  {
    name: 'Coordinator Solve still merges when electronAPI is missing or its IPC call rejects',
    async run() {
      await withHook(async ({ dispatch, patches, refs }) => {
        await dispatch(resolvedDetail());
        assert.equal(refs.pendingJobsRef.current.length, 5);
        assert.equal(patches.at(-1).patch.pendingJobs.length, 5);
      });
      let rejectedCalls = 0;
      await withHook(async ({ dispatch, patches, refs }) => {
        await dispatch(resolvedDetail());
        assert.equal(rejectedCalls, 1);
        assert.equal(refs.pendingJobsRef.current.length, 5);
        assert.equal(patches.at(-1).patch.pendingJobs.length, 5);
      }, { electronAPI: { recordResolveMerge: () => { rejectedCalls += 1; return Promise.reject(new Error('ipc down')); } } });
    },
  },
];
