import assert from 'node:assert/strict';
import { aiDraftKey, mergeScanEntry, scanEntryRecency } from '../../shared/src/utils/jobSharedMemory.js';
import { adoptAiDraft, aiDraftAdoptionKey, adoptEntries, adoptRoleLock, findQueryBundle, passScanKeys, publishEntries, roleLockAdoptionKey, roleTitlesOf } from '../../apps/job-search/src/nodes/jobsearch/scanMemoryCard.js';
import { nextJobSearchWindow } from '../../shared/src/utils/jobSearchRunPrep.js';

const US = { city: 'Austin', subdivision: 'TX', country: 'United States' };
const CA = { city: 'Toronto', subdivision: 'ON', country: 'Canada' };
const ROLES = ['Data Engineer', 'Analyst'];
const TEXT = 'Austin, Texas, United States';
const PREFS = 'data engineering roles in Austin';
const SNAP = 'a'.repeat(64);
const SNAP2 = 'b'.repeat(64);

const cardA = (over = {}) => ({
  searchLocation: US,
  resolvedRoles: ROLES,
  sourceCoverage: { indeed: { coverageStartedAt: 1000, completedAt: 5000 } },
  sourceReadLedger: { indeed: { keys: ['a'], readContextKey: '', locationKey: 'old text' } },
  sourceOwedListings: { indeed: { listings: [{ key: 'o', scans: 0 }], locationKey: 'old text' } },
  lastCompletedRunAt: 5000,
  lastSearchCoverageStartedAt: 4000,
  queryCacheKey: 'ck1',
  queries: ['q1'],
  queryModel: 'm',
  queryCount: 1,
  queryCareerSnapshotId: 's1',
  ...over,
});
const cardB = (over = {}) => ({ searchLocation: US, resolvedRoles: ROLES, ...over });
const apply = (card, patch) => ({ ...card, ...patch });

export default [
  {
    name: 'roleTitlesOf prefers resolvedRoles, then pinnedTitles, then plan titles',
    run() {
      assert.deepEqual(roleTitlesOf({ resolvedRoles: ['A'], pinnedTitles: ['B'] }), ['A']);
      assert.deepEqual(roleTitlesOf({ resolvedRoles: [], pinnedTitles: ['B'] }), ['B']);
      assert.deepEqual(roleTitlesOf({ jobPreferencePlan: { titles: ['C'] } }), ['C']);
      assert.deepEqual(roleTitlesOf({}), []);
      assert.deepEqual(passScanKeys({ searchLocation: US }), []);
      const keys = passScanKeys(cardA());
      assert.equal(keys.length, 1);
      assert.equal(keys[0].passKey, 'us');
      assert.equal(keys[0].locationText, TEXT);
    },
  },
  {
    name: 'publish from A and adopt into B gives the same next scan window, not a first scan',
    run() {
      const a = cardA();
      const entries = publishEntries(a);
      const [{ key }] = passScanKeys(a);
      assert.equal(entries[key].lastCompletedRunAt, 5000);
      assert.equal(entries[key].queryBundles.ck1.queryCount, 1);
      const b = cardB();
      assert.equal(nextJobSearchWindow(b, 'n').anchor.timestamp, null);
      const patch = adoptEntries(b, entries);
      assert.ok(patch);
      const adopted = apply(b, patch);
      assert.equal(nextJobSearchWindow(adopted, 'n').anchor.timestamp, nextJobSearchWindow(a, 'n').anchor.timestamp);
      assert.equal(nextJobSearchWindow(adopted, 'n').anchor.timestamp, 4000);
      assert.equal(adopted.sourceReadLedger.indeed.locationKey, TEXT);
      assert.equal(adopted.sourceOwedListings.indeed.locationKey, TEXT);
      assert.equal(adopted.queries, undefined);
    },
  },
  {
    name: 'different titles or country adopt nothing',
    run() {
      const entries = publishEntries(cardA());
      assert.equal(adoptEntries(cardB({ resolvedRoles: ['Nurse'] }), entries), null);
      assert.equal(adoptEntries(cardB({ searchLocation: CA }), entries), null);
    },
  },
  {
    name: 'newer local data is kept and a second adopt returns null',
    run() {
      const entries = publishEntries(cardA());
      const newer = cardB({
        sourceCoverage: { indeed: { coverageStartedAt: 9000, completedAt: 9500 } },
        lastCompletedRunAt: 9500,
        lastSearchCoverageStartedAt: 9000,
      });
      const patch = adoptEntries(newer, entries);
      const after = apply(newer, patch || {});
      assert.equal(after.sourceCoverage.indeed.completedAt, 9500);
      assert.equal(after.lastCompletedRunAt, 9500);
      assert.equal(after.lastSearchCoverageStartedAt, 9000);
      const b = cardB();
      const next = apply(b, adoptEntries(b, entries));
      assert.equal(adoptEntries(next, entries), null);
    },
  },
  {
    name: 'query bundle is copied only on an equal cache key and when the pass has no queries',
    run() {
      const entries = publishEntries(cardA());
      const [{ key }] = passScanKeys(cardA());
      assert.equal(findQueryBundle(entries, key, 'ck1').queries[0], 'q1');
      assert.equal(findQueryBundle(entries, key, 'other'), null);
      const same = apply(cardB({ queryCacheKey: 'ck1' }), adoptEntries(cardB({ queryCacheKey: 'ck1' }), entries));
      assert.deepEqual(same.queries, ['q1']);
      assert.equal(same.queryModel, 'm');
      assert.equal(same.queryCareerSnapshotId, 's1');
      const diff = apply(cardB({ queryCacheKey: 'ck2' }), adoptEntries(cardB({ queryCacheKey: 'ck2' }), entries));
      assert.equal(diff.queries, undefined);
      const own = cardB({ queryCacheKey: 'ck1', queries: ['mine'] });
      assert.deepEqual(apply(own, adoptEntries(own, entries)).queries, ['mine']);
    },
  },
  {
    name: 'an extra ca pass adopts what a primary Canada card published',
    run() {
      const published = publishEntries(cardA({ searchLocation: CA, queryCacheKey: undefined, queries: undefined }));
      const b = cardB({ searchLocations: [CA] });
      const patch = adoptEntries(b, published);
      assert.ok(patch);
      const after = apply(b, patch);
      assert.equal(after.passStates.ca.lastSearchCoverageStartedAt, 4000);
      assert.equal(after.passStates.ca.sourceCoverage.indeed.completedAt, 5000);
      assert.equal(after.passStates.ca.sourceReadLedger.indeed.locationKey, 'Toronto, Ontario, Canada');
      assert.equal(after.lastCompletedRunAt, undefined);
      assert.equal(adoptEntries(after, published), null);
    },
  },
  {
    name: 'a new card with the same preferences and snapshot adopts the role lock, scan key and window',
    run() {
      const lockedA = cardA({
        jobPreferences: PREFS,
        careerSnapshotId: SNAP,
        searchBriefPlan: { titles: ROLES },
        resolvedRolesMeta: { careerSnapshotId: SNAP, briefFingerprint: PREFS, derivedAt: 10 },
      });
      const entries = publishEntries(lockedA);
      const lockKey = JSON.stringify(['roles', SNAP, PREFS]);
      assert.deepEqual(entries[lockKey].roleLock.resolvedRoles, ROLES);
      const b = { searchLocation: US, jobPreferences: PREFS, careerSnapshotId: SNAP };
      assert.deepEqual(passScanKeys(b), []);
      assert.equal(roleLockAdoptionKey(b), lockKey);
      const patch = adoptRoleLock(b, entries);
      assert.ok(patch);
      assert.deepEqual(patch.resolvedRoles, ROLES);
      assert.deepEqual(patch.pinnedTitles, ROLES);
      const withLock = apply(b, patch);
      assert.equal(passScanKeys(withLock)[0].key, passScanKeys(lockedA)[0].key);
      const adopted = apply(withLock, adoptEntries(withLock, entries));
      assert.equal(nextJobSearchWindow(adopted, 'n').anchor.timestamp, nextJobSearchWindow(lockedA, 'n').anchor.timestamp);
      assert.equal(nextJobSearchWindow(adopted, 'n').anchor.timestamp, 4000);
      assert.equal(adoptRoleLock(withLock, entries), null);
    },
  },
  {
    name: 'other preferences, another snapshot or empty preferences adopt no role lock',
    run() {
      const entries = publishEntries(cardA({
        jobPreferences: PREFS,
        careerSnapshotId: SNAP,
        resolvedRolesMeta: { careerSnapshotId: SNAP, briefFingerprint: PREFS, derivedAt: 10 },
      }));
      const base = { searchLocation: US, jobPreferences: PREFS, careerSnapshotId: SNAP };
      assert.equal(adoptRoleLock({ ...base, jobPreferences: 'something else' }, entries), null);
      assert.equal(adoptRoleLock({ ...base, careerSnapshotId: SNAP2 }, entries), null);
      assert.equal(adoptRoleLock({ ...base, jobPreferences: '  ' }, entries), null);
      assert.ok(adoptRoleLock({ searchLocation: US, jobPreferences: PREFS }, entries, SNAP));
    },
  },
  {
    name: 'a new empty card adopts the AI draft, role lock, scan key and window',
    run() {
      const draft = { text: PREFS, careerSnapshotId: SNAP, draftedAt: '2024-01-01T00:00:00.000Z' };
      const a = cardA({
        jobPreferences: PREFS,
        careerSnapshotId: SNAP,
        aiSearchPreferences: draft,
        resolvedRolesMeta: { careerSnapshotId: SNAP, briefFingerprint: PREFS, derivedAt: 10 },
      });
      const entries = publishEntries(a);
      const dKey = JSON.stringify(['draft', SNAP]);
      assert.equal(aiDraftKey(SNAP), dKey);
      assert.equal(aiDraftKey('  '), '');
      assert.deepEqual(entries[dKey].aiSearchPreferences, draft);
      const b = { searchLocation: US, careerSnapshotId: SNAP };
      assert.equal(aiDraftAdoptionKey(b), dKey);
      const dPatch = adoptAiDraft(b, entries);
      assert.deepEqual(dPatch, { jobPreferences: PREFS, aiSearchPreferences: draft });
      const withDraft = apply(b, dPatch);
      const lockPatch = adoptRoleLock(withDraft, entries);
      assert.ok(lockPatch);
      const withLock = apply(withDraft, lockPatch);
      assert.equal(passScanKeys(withLock)[0].key, passScanKeys(a)[0].key);
      const adopted = apply(withLock, adoptEntries(withLock, entries));
      assert.equal(nextJobSearchWindow(adopted, 'n').anchor.timestamp, nextJobSearchWindow(a, 'n').anchor.timestamp);
      assert.equal(adoptAiDraft(withLock, entries), null);
    },
  },
  {
    name: 'a cleared box, another snapshot, typed text or an edited AI text gets no shared draft',
    run() {
      const draft = { text: PREFS, careerSnapshotId: SNAP, draftedAt: '2024-01-01T00:00:00.000Z' };
      const entries = publishEntries(cardA({ jobPreferences: PREFS, careerSnapshotId: SNAP, aiSearchPreferences: draft }));
      const b = { searchLocation: US, careerSnapshotId: SNAP };
      assert.ok(adoptAiDraft(b, entries));
      assert.equal(adoptAiDraft({ ...b, aiSearchPreferences: draft }, entries), null);
      assert.equal(adoptAiDraft({ ...b, careerSnapshotId: SNAP2 }, entries), null);
      assert.equal(adoptAiDraft({ ...b, jobPreferences: 'my own' }, entries), null);
      assert.equal(adoptAiDraft({ ...b, careerSnapshotId: undefined }, entries), null);
      assert.ok(adoptAiDraft({ ...b, careerSnapshotId: undefined }, entries, SNAP));
      const edited = publishEntries(cardA({ jobPreferences: `${PREFS} edited`, careerSnapshotId: SNAP, aiSearchPreferences: draft }));
      assert.equal(edited[JSON.stringify(['draft', SNAP])], undefined);
    },
  },
  {
    name: 'merging scan entries keeps the newest AI draft',
    run() {
      const old = { text: 'old', careerSnapshotId: SNAP, draftedAt: '2024-01-01T00:00:00.000Z' };
      const fresh = { text: 'new', careerSnapshotId: SNAP, draftedAt: '2025-01-01T00:00:00.000Z' };
      assert.equal(mergeScanEntry({ aiSearchPreferences: fresh }, { aiSearchPreferences: old }).aiSearchPreferences.text, 'new');
      assert.equal(mergeScanEntry({ aiSearchPreferences: old }, { aiSearchPreferences: fresh }).aiSearchPreferences.text, 'new');
      assert.equal(scanEntryRecency({ aiSearchPreferences: fresh }), Date.parse(fresh.draftedAt));
    },
  },
];
