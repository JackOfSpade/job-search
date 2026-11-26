import assert from 'node:assert/strict';
import fs from 'node:fs';
import { screenJobRolesByTitle } from '../../shared/electron/ipc/jobPreferences.js';
import { mergeRoleScreenedJobs } from '../../shared/electron/ipc/jobs/sourceRules.js';
import { sourceReceiptWindowParts } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';

const stamped = (title, stamp, extra = {}) => ({ title, company: 'Acme', description: 'x'.repeat(300), ...extra, roleScreen: stamp });
const fakeCaller = (calls) => async (_prompt, options) => {
  calls.push(options.task);
  return options.task === 'job-role-snippet-screen-batch'
    ? { remove: [{ reason: 'sales job', indexes: [0] }] }
    : { remove: [], unsure: [] };
};

export default [
  {
    name: 'screenJobRolesByTitle skips the title pass for titlePassDone rows and keeps order',
    async run() {
      const calls = [];
      const jobs = [
        { title: 'Data Analyst', company: 'Acme' },
        stamped('Account Executive', { outcome: 'unclear', via: 'page-title', titlePassDone: true }),
        stamped('Analyst II', { outcome: 'unclear' }),
      ];
      const out = await screenJobRolesByTitle({ jobs, titles: ['Data Analyst'], callText: fakeCaller(calls) });
      assert.equal(out.counts.titleChecked, 2, 'only the unstamped and the bare-unclear rows get the title pass');
      assert.equal(out.verdictsByIndex[1].outcome, 'mismatch');
      assert.equal(out.verdictsByIndex[1].via, 'snippet');
      assert.deepEqual(Object.keys(out.verdictsByIndex), ['0', '1', '2']);
      assert.equal(out.droppedJobs.length, 1);
      assert.equal(out.acceptedJobs.length, 2);
      assert.deepEqual(calls.filter(task => task === 'job-role-screen-batch').length, 1);
    },
  },
  {
    name: 'screenJobRolesByTitle reads the member stamp when a memberId is passed',
    async run() {
      const calls = [];
      const job = { title: 'Account Executive', company: 'Acme', description: 'y'.repeat(300), roleScreens: { m1: { outcome: 'unclear', titlePassDone: true } } };
      const out = await screenJobRolesByTitle({ jobs: [job], titles: ['Data Analyst'], callText: fakeCaller(calls), memberId: 'm1' });
      assert.equal(out.counts.titleChecked, 0);
      assert.equal(calls.includes('job-role-screen-batch'), false);
      assert.equal(out.droppedJobs.length, 1);
    },
  },
  {
    name: 'mergeRoleScreenedJobs gives stamped-unclear rows the fresh verdict and leaves settled rows alone',
    async run() {
      const pool = [
        stamped('A', { outcome: 'match' }),
        stamped('B', { outcome: 'unclear', titlePassDone: true }),
        { title: 'C' },
      ];
      const merged = mergeRoleScreenedJobs(pool, { verdictsByIndex: { 0: { outcome: 'mismatch', reason: 'other job', via: 'snippet' }, 1: { outcome: 'unclear' } } });
      assert.deepEqual(merged.map(job => job.title), ['A', 'C']);
      assert.equal(merged[1].roleScreen.outcome, 'unclear');
    },
  },
  {
    name: 'bug report renders the new already-handled reasons',
    async run() {
      const parts = sourceReceiptWindowParts({ readElsewhereSkipped: 4, shownElsewhereDropped: 2, officialPostingSkipped: 1 });
      assert.deepEqual(parts, [
        '4 card(s): read on another platform this run',
        '2 card(s): shown earlier on another platform',
        '1 card(s): official posting text already saved',
      ]);
      assert.deepEqual(sourceReceiptWindowParts({}), []);
    },
  },
  {
    name: 'run receipt telemetry carries the already-handled counters',
    async run() {
      const source = fs.readFileSync(new URL('../../shared/electron/ipc/jobs/telemetry.js', import.meta.url), 'utf8');
      for (const field of ['readElsewhereSkipped', 'shownElsewhereDropped', 'officialPostingSkipped']) {
        assert.ok(source.includes(`${field}: source?.${field},`), `${field} must pass through the per-source receipt`);
      }
    },
  },
];
