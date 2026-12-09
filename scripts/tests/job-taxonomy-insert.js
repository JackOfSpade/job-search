import assert from 'node:assert/strict';
import { JOB_TAXONOMY_CHUNK_SIZE, runJobTaxonomyInsert } from '../../shared/electron/ipc/jobTaxonomy.js';
import { RESEARCH_MIN_FIT_SCORE } from '../../shared/electron/ipc/researchGate.js';

const RANGES = [{ label: '$100k+', minSalary: 100000, maxSalary: 0 }, { label: 'Unspecified', minSalary: 0, maxSalary: 0 }];
const job = (title, careerDirection, matchScore = 85) => ({ title, careerDirection, matchScore, salary: '' });

/** A classifier that answers each chunk with `pick(job, families)` and records what it was asked. */
function classifier(pick) {
  const calls = [];
  const callText = async (prompt, options) => {
    const families = JSON.parse(prompt.split('ROLE FAMILIES')[1].match(/\[[^\n]*\]/)[0]);
    const rows = JSON.parse(prompt.split('JOBS:')[1].match(/\[[^\n]*\]/)[0]);
    calls.push({ task: options.task, families, titles: rows.map(row => row.title), hints: options.hints });
    const answer = { roleByIndex: rows.map(row => pick(row, families)) };
    options.responseValidator?.(answer);
    return answer;
  };
  return { calls, callText };
}

export default [
  {
    name: 'taxonomy insert: shown jobs keep their group without a call, and a new job joins a group in view',
    async run() {
      const { calls, callText } = classifier((row, families) => families.indexOf('Product'));
      const progress = [];
      const result = await runJobTaxonomyInsert(
        [job('Shown A', 'Product management'), job('New B', 'Product owner'), job('Shown C', 'Data analysis')],
        { keptRoles: ['Product', null, 'Data'], roleNames: ['Product', 'Data'], salaryRanges: RANGES, callText, onProgress: p => progress.push(p) },
      );
      assert.deepEqual(result.roleByIndex, ['Product', 'Product', 'Data']);
      assert.equal(result.salaryRanges, RANGES, 'the saved salary ranges are passed through untouched');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].task, 'job-taxonomy-classify-batch');
      assert.deepEqual(calls[0].titles, ['New B'], 'only the job with no card is sent');
      assert.deepEqual(calls[0].families, ['Product', 'Data', 'Other'], 'the groups in view, then the reserved Other');
      assert.deepEqual(result.insert, { kept: 2, added: 1, belowBar: 0, joinedShown: 1, startedRoles: [] });
      assert.deepEqual(progress.map(p => [p.stage, p.processed, p.total]), [['classifying', 2, 3], ['classifying', 3, 3]]);
    },
  },
  {
    name: 'taxonomy insert: a job no group fits starts a group named after its own direction, or joins Other without one',
    async run() {
      const { calls, callText } = classifier((row, families) => families.indexOf('Other'));
      const result = await runJobTaxonomyInsert(
        [job('Shown', 'Product'), job('Nurse 1', 'Clinical  nursing'), job('Nurse 2', 'clinical nursing'), job('No hint', ''), job('Unknown hint', 'N/A'), job('Same as shown', 'product')],
        { keptRoles: ['Product', null, null, null, null, null], roleNames: ['Product'], salaryRanges: RANGES, callText },
      );
      assert.deepEqual(result.roleByIndex, ['Product', 'Clinical nursing', 'Clinical nursing', 'Other', 'Other', 'Product']);
      assert.deepEqual(result.insert, { kept: 1, added: 5, belowBar: 0, joinedShown: 1, startedRoles: ['Clinical nursing'] });
      assert.equal(calls.length, 1);
      // An existing Other group is used under its own spelling and offered once.
      const other = await runJobTaxonomyInsert([job('Shown', ''), job('New', '')],
        { keptRoles: ['other', null], roleNames: ['other'], salaryRanges: RANGES, callText: classifier(() => 0).callText });
      assert.deepEqual(other.roleByIndex, ['other', 'other']);
    },
  },
  {
    name: 'taxonomy insert: a group that is not in view is never offered, and a job below the fit bar costs no call',
    async run() {
      const { calls, callText } = classifier((row, families) => {
        assert.ok(!families.includes('Emptied'), 'a group the person emptied is not offered');
        return families.indexOf('Other');
      });
      const below = RESEARCH_MIN_FIT_SCORE - 1;
      const result = await runJobTaxonomyInsert(
        // The first job is kept but not shown (its group holds no card in view), so its group is not a choice.
        [job('Hidden kept', 'Emptied', below), job('Low new', 'Sales', below), job('New', 'Emptied')],
        { keptRoles: ['Emptied', null, null], roleNames: ['Data'], salaryRanges: RANGES, callText },
      );
      assert.deepEqual(calls.map(call => call.titles), [['New']]);
      assert.deepEqual(calls[0].families, ['Data', 'Other']);
      // Its own direction happens to be the hidden group's name: one group, not two spellings of it.
      assert.deepEqual(result.roleByIndex, ['Emptied', 'Other', 'Emptied']);
      assert.equal(result.insert.belowBar, 1);
      assert.equal(result.insert.joinedShown, 0);
      // A kept Other group that is not in view: new jobs join it under its own spelling, never a second "Other".
      const hiddenOther = await runJobTaxonomyInsert(
        [job('Hidden kept', '', below), job('Low new', 'Sales', below), job('No hint', ''), job('Shown', 'Product')],
        { keptRoles: ['other', null, null, 'Product'], roleNames: ['Product'], salaryRanges: RANGES, callText: classifier((row, families) => families.findIndex(name => /^other$/i.test(name))).callText },
      );
      assert.deepEqual(hiddenOther.roleByIndex, ['other', 'other', 'other', 'Product']);
    },
  },
  {
    name: 'taxonomy insert: with no group in view there is no call, and many new jobs are sent in bounded chunks',
    async run() {
      const none = classifier(() => { throw new Error('no call expected'); });
      const named = await runJobTaxonomyInsert([job('Hidden kept', 'X', 10), job('New', 'Design')],
        { keptRoles: ['Old', null], roleNames: [], salaryRanges: RANGES, callText: none.callText });
      assert.deepEqual(named.roleByIndex, ['Old', 'Design']);
      assert.equal(named.batchCount, 0);
      assert.equal(named.classifiedAssignments, 0);

      const many = classifier(() => 0);
      const count = JOB_TAXONOMY_CHUNK_SIZE + 3;
      const result = await runJobTaxonomyInsert(
        [job('Shown', 'Product'), ...Array.from({ length: count }, (_, index) => job(`New ${index}`, 'Product'))],
        { keptRoles: ['Product', ...Array(count).fill(null)], roleNames: ['Product'], salaryRanges: RANGES, callText: many.callText },
      );
      assert.deepEqual(many.calls.map(call => call.titles.length).sort((a, b) => b - a), [JOB_TAXONOMY_CHUNK_SIZE, 3]);
      assert.ok(result.roleByIndex.every(role => role === 'Product'));
      assert.equal(result.batchCount, 2);
    },
  },
  {
    name: 'taxonomy insert: a malformed classifier answer or a mismatched request fails instead of placing a card',
    async run() {
      const outOfRange = async (prompt, options) => { const answer = { roleByIndex: [7] }; options.responseValidator?.(answer); return answer; };
      await assert.rejects(runJobTaxonomyInsert([job('Shown', 'Product'), job('New', 'Data')],
        { keptRoles: ['Product', null], roleNames: ['Product'], salaryRanges: RANGES, callText: outOfRange }), /Invalid taxonomy chunk 1\/1/);
      await assert.rejects(runJobTaxonomyInsert([job('Shown', 'Product'), job('New', 'Data')],
        { keptRoles: ['Product'], roleNames: ['Product'], salaryRanges: RANGES, callText: classifier(() => 0).callText }), /one kept role \(or null\) per job/);
      await assert.rejects(runJobTaxonomyInsert([job('New', 'Data')], { keptRoles: [null], roleNames: [] }), /requires callText/);
      const aborted = new AbortController();
      aborted.abort(new Error('stopped'));
      await assert.rejects(runJobTaxonomyInsert([job('Shown', 'Product'), job('New', 'Data')],
        { keptRoles: ['Product', null], roleNames: ['Product'], salaryRanges: RANGES, callText: classifier(() => 0).callText, signal: aborted.signal }));
    },
  },
];
