import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  prepareMemberRun,
  buildLocationResolutionKey,
  readLocationResolutionCache,
  buildLocationResolutionRecord,
} from '../../shared/src/utils/jobSearchRunPrep.js';

const A = 'a'.repeat(64);
const FP = 'c'.repeat(64);
const mkApi = () => {
  const calls = [];
  return {
    calls,
    resolveSearchRoles: async () => ({ success: true, plan: { titles: ['Data Analyst'] }, roleAudit: null }),
    resolveJobSearchLocation: async (args) => { calls.push(args); return { success: true, canonicalLocation: 'Toronto, ON', canonicalCountry: 'Canada' }; },
    generateJobQueries: async () => ({ success: true, queries: {} }),
  };
};
const prep = (data, api, preferredLocation = 'Toronto') => prepareMemberRun({
  data, nodeId: 'm1', careerSnapshotId: A, profile: {}, careerData: 'c', resumeFingerprint: FP, preferredLocation, api,
});

export default [
  {
    name: 'location cache: key normalizes text, falls back to snapshot, else null',
    async run() {
      assert.equal(buildLocationResolutionKey({ preferredLocation: '  Toronto,   ON ', careerSnapshotId: A }), 'loc:toronto, on');
      assert.equal(buildLocationResolutionKey({ preferredLocation: '', careerSnapshotId: A }), `snap:${A}`);
      assert.equal(buildLocationResolutionKey({}), null);
    },
  },
  {
    name: 'location cache: read only on matching key; record only on success',
    async run() {
      const rec = buildLocationResolutionRecord('loc:x', { success: true, canonicalLocation: 'X', canonicalCountry: 'Y' }, 5);
      assert.deepEqual(rec, { key: 'loc:x', canonicalLocation: 'X', canonicalCountry: 'Y', at: 5 });
      assert.equal(buildLocationResolutionRecord('loc:x', { success: false }), null);
      assert.equal(buildLocationResolutionRecord(null, { success: true, canonicalLocation: 'X' }), null);
      assert.equal(readLocationResolutionCache({ locationResolution: rec }, 'loc:other'), null);
      assert.equal(readLocationResolutionCache({ locationResolution: rec }, 'loc:x').canonicalLocation, 'X');
      assert.equal(readLocationResolutionCache({}, 'loc:x'), null);
    },
  },
  {
    name: 'location cache: prepareMemberRun resolves once, returns the patch, then reuses it',
    async run() {
      const api = mkApi();
      const first = await prep({ jobPreferences: 'data' }, api);
      assert.equal(api.calls.length, 1);
      const cached = first.memberPatch.locationResolution;
      assert.equal(cached.key, 'loc:toronto');
      const second = await prep({ jobPreferences: 'data', locationResolution: cached }, api, ' TORONTO ');
      assert.equal(api.calls.length, 1, 'no second resolver call');
      assert.equal(second.canonicalLocation, 'Toronto, ON');
      assert.equal(second.canonicalCountry, 'Canada');
      const third = await prep({ jobPreferences: 'data', locationResolution: cached }, api, 'Vancouver');
      assert.equal(api.calls.length, 2, 'changed location resolves again');
      assert.equal(third.memberPatch.locationResolution.key, 'loc:vancouver');
    },
  },
  {
    name: 'location cache: JobSearchNode Step 2 consults the cache before the resolver',
    async run() {
      const src = fs.readFileSync('apps/job-search/src/nodes/JobSearchNode.jsx', 'utf8');
      assert.ok(/readLocationResolutionCache\(laneTurnData,[^)]*\);\s*const locationResult = cachedLocation \|\| await window\.electronAPI\.resolveJobSearchLocation/.test(src));
    },
  },
];
