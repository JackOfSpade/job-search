import assert from 'node:assert/strict';
import {
  inRunSolveRunIdFromPeek,
  isJobSourceResolveBusyHubState,
} from '../../shared/src/utils/jobSourceWarningPolicy.js';

const BUSY_STATES = [
  'queued',
  'parsing',
  'querying',
  'interpreting-preferences',
  'searching',
  'scoring',
  'evaluating-preferences',
];

const peek = (overrides = {}) => ({
  found: true,
  nodeId: 'hub-1',
  runId: 'run-1',
  inRunSolveSources: ['indeed', 'glassdoor'],
  ...overrides,
});
const ctx = (overrides = {}) => ({
  hubId: 'hub-1',
  runId: 'run-1',
  sourceId: 'indeed',
  hubState: 'searching',
  ...overrides,
});

export default [
  {
    name: 'in-run solve: searching hub with matching inRunSolveRunId is not busy',
    run: async () => {
      assert.equal(
        isJobSourceResolveBusyHubState('searching', { jobRunId: 'run-1', inRunSolveRunId: 'run-1' }),
        false,
      );
    },
  },
  {
    name: 'in-run solve: mismatched or null inRunSolveRunId keeps searching busy',
    run: async () => {
      assert.equal(
        isJobSourceResolveBusyHubState('searching', { jobRunId: 'run-1', inRunSolveRunId: 'run-2' }),
        true,
      );
      assert.equal(
        isJobSourceResolveBusyHubState('searching', { jobRunId: 'run-1', inRunSolveRunId: null }),
        true,
      );
      assert.equal(isJobSourceResolveBusyHubState('searching', { jobRunId: 'run-1' }), true);
      // Two missing ids must not count as a match.
      assert.equal(isJobSourceResolveBusyHubState('searching', { jobRunId: null, inRunSolveRunId: null }), true);
      assert.equal(isJobSourceResolveBusyHubState('searching', { inRunSolveRunId: 'run-1' }), true);
    },
  },
  {
    name: 'in-run solve: other hub states are unaffected by inRunSolveRunId',
    run: async () => {
      for (const state of BUSY_STATES.filter(s => s !== 'searching')) {
        assert.equal(
          isJobSourceResolveBusyHubState(state, { jobRunId: 'run-1', inRunSolveRunId: 'run-1' }),
          true,
          `${state} stays busy`,
        );
      }
      for (const state of ['done', 'idle', 'error', null, undefined]) {
        assert.equal(
          isJobSourceResolveBusyHubState(state, { jobRunId: 'run-1', inRunSolveRunId: 'run-1' }),
          false,
          `${String(state)} stays not busy`,
        );
      }
    },
  },
  {
    name: 'in-run solve: providerGatheredRunId exception still works alongside the new option',
    run: async () => {
      assert.equal(
        isJobSourceResolveBusyHubState('searching', { jobRunId: 'run-1', providerGatheredRunId: 'run-1' }),
        false,
      );
      assert.equal(
        isJobSourceResolveBusyHubState('searching', {
          jobRunId: 'run-1', providerGatheredRunId: 'run-2', inRunSolveRunId: 'run-3',
        }),
        true,
      );
    },
  },
  {
    name: 'inRunSolveRunIdFromPeek: matching peek returns the run id',
    run: async () => {
      assert.equal(inRunSolveRunIdFromPeek(peek(), ctx()), 'run-1');
      assert.equal(inRunSolveRunIdFromPeek(peek(), ctx({ sourceId: 'glassdoor' })), 'run-1');
    },
  },
  {
    name: 'inRunSolveRunIdFromPeek: wrong run, wrong hub or not found returns null',
    run: async () => {
      assert.equal(inRunSolveRunIdFromPeek(peek({ runId: 'run-2' }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(peek({ nodeId: 'hub-2' }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(peek({ found: false }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(peek({ found: undefined }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(null, ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(undefined, ctx()), null);
    },
  },
  {
    name: 'inRunSolveRunIdFromPeek: missing/non-array list or absent source returns null',
    run: async () => {
      assert.equal(inRunSolveRunIdFromPeek(peek({ inRunSolveSources: undefined }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(peek({ inRunSolveSources: 'indeed' }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(peek({ inRunSolveSources: [] }), ctx()), null);
      assert.equal(inRunSolveRunIdFromPeek(peek({ inRunSolveSources: ['glassdoor'] }), ctx()), null);
    },
  },
  {
    name: 'inRunSolveRunIdFromPeek: hub not searching returns null',
    run: async () => {
      for (const hubState of ['done', 'scoring', 'queued', null, undefined]) {
        assert.equal(
          inRunSolveRunIdFromPeek(peek(), ctx({ hubState })),
          null,
          `${String(hubState)} yields null`,
        );
      }
    },
  },
];
