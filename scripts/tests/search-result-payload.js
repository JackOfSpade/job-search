import assert from 'node:assert/strict';
import { compactSearchResult, searchResultSizeLine, ipcBytes } from '../../apps/job-search/electron/ipc/jobs/searchResultPayload.js';

const job = (n, source = 'linkedin') => ({ url: `https://example.test/${n}`, source, description: 'd'.repeat(2000) });

function sampleResult() {
  const jobs = [job(1), job(2), job(3, 'indeed')];
  return {
    jobs,
    descriptionRecoveryJobs: [...jobs, job(4)],
    sourceResults: {
      linkedin: { jobs: [jobs[0], jobs[1], job(5)], errors: 0, warnings: ['w'], pagesWalked: 3, stopReasons: new Set(['end']) },
      indeed: { jobs: [jobs[2]], errors: 1, warnings: [], pagesWalked: 1, stopReasons: new Set() },
      broken: null,
    },
    gatheredCount: 5,
    runId: 'run-1',
  };
}

export default [{
  name: 'search result payload: without compactResult the result is returned unchanged (same object)',
  run() {
    const result = sampleResult();
    assert.equal(compactSearchResult(result), result);
    assert.equal(compactSearchResult(result, { compact: false }), result);
  },
}, {
  name: 'search result payload: compactResult drops the recovery pool and per-source rows and keeps counts and every other field',
  run() {
    const result = sampleResult();
    const compact = compactSearchResult(result, { compact: true });
    assert.equal('descriptionRecoveryJobs' in compact, false);
    assert.equal(compact.descriptionRecoveryJobCount, 4);
    assert.deepEqual(Object.keys(compact.sourceResults), ['linkedin', 'indeed', 'broken']);
    assert.equal('jobs' in compact.sourceResults.linkedin, false);
    assert.equal(compact.sourceResults.linkedin.jobCount, 3);
    assert.equal(compact.sourceResults.indeed.jobCount, 1);
    assert.equal(compact.sourceResults.broken, null);
    assert.deepEqual(compact.sourceResults.linkedin.warnings, ['w']);
    assert.equal(compact.sourceResults.linkedin.pagesWalked, 3);
    assert.deepEqual([...compact.sourceResults.linkedin.stopReasons], ['end']);
    assert.equal(compact.jobs, result.jobs, 'the deduplicated jobs the window uses are kept');
    assert.equal(compact.gatheredCount, 5);
    assert.equal(compact.runId, 'run-1');
    // The input is not mutated.
    assert.equal(result.descriptionRecoveryJobs.length, 4);
    assert.equal(result.sourceResults.linkedin.jobs.length, 3);
  },
}, {
  name: 'search result payload: the compact result no longer carries the rows found only in the dropped lists',
  run() {
    // Rows shared with `jobs` cost a back-reference over IPC; rows 4 and 5
    // exist only in the dropped lists, so at least their descriptions go.
    const result = sampleResult();
    const full = ipcBytes(result);
    const compact = ipcBytes(compactSearchResult(result, { compact: true }));
    assert.ok(full > 0 && compact > 0);
    assert.ok(full - compact >= 2 * 2000, `compact ${compact} bytes vs full ${full} bytes`);
  },
}, {
  name: 'search result payload: the size line names the total and the largest fields, and logging never throws',
  run() {
    const sizes = { jobs: 3 * 1_048_576, descriptionRecoveryJobs: 5 * 1_048_576, runId: 10, broken: null };
    const line = searchResultSizeLine({ jobs: 0, descriptionRecoveryJobs: 0, runId: 0, broken: 0 }, { measure: value => value, top: 2 });
    assert.equal(line, '0.0 MB over 4 fields; largest: jobs 0.0 MB, descriptionRecoveryJobs 0.0 MB');
    const measured = searchResultSizeLine({ jobs: 'jobs', descriptionRecoveryJobs: 'descriptionRecoveryJobs', runId: 'runId', broken: 'broken' }, { measure: key => sizes[key], top: 2 });
    assert.equal(measured, '8.0 MB over 4 fields; largest: descriptionRecoveryJobs 5.0 MB, jobs 3.0 MB');
    const lines = [];
    const compact = compactSearchResult(sampleResult(), { compact: true, log: message => lines.push(message) });
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^search result as built: \d+\.\d MB over 5 fields; largest: /);
    assert.match(lines[1], /^search result sent to the window: \d+\.\d MB over 5 fields; largest: /);
    assert.equal(compact.descriptionRecoveryJobCount, 4);
    assert.doesNotThrow(() => compactSearchResult(sampleResult(), { compact: true, log: () => { throw new Error('log failed'); } }));
  },
}];
