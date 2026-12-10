import assert from 'node:assert/strict';
import { jobCardOfficialPostingClosed } from '../../shared/src/utils/jobCardFilters.js';
import { officialPostingSemanticInputHash } from '../../shared/electron/ipc/officialPostingSemantic.js';
import { decideGenerationListingCheck } from '../../apps/job-board/electron/ipc/listingLivenessProbe.js';
import { planJobCardDeletionCleanup } from '../../shared/src/utils/jobCardDeletionCleanup.js';
import { splitBoardDeletedJobs } from '../../shared/src/utils/jobListingIdentity.js';
import { MAX_OFFICIAL_CLOSED_REMOVALS, addOfficialClosedRemovals, officialClosedCardsToRemove, officialClosedRemovalToast }
  from '../../apps/job-board/src/nodes/jobboard/officialClosedCardRemoval.js';

const HASH = 'b'.repeat(64);
const OFFICIAL = 'https://careers.babel.test/job/7';
const row = (extra = {}) => ({ title: 'Mission Engineer', company: 'Babel Street', location: 'Reston, VA', source: 'glassdoor', matchScore: 74,
  url: 'https://www.glassdoor.com/job-listing/7', sourceJobKey: 'gd7', snippet: 'Build mission systems.', ...extra });
const official = (job, extra = {}) => ({ level: 'L1', outcome: 'found', employer: 'Babel Street', title: 'Mission Engineer', sourceUrl: OFFICIAL,
  officialApplyUrl: OFFICIAL, salary: { text: '', provenance: 'unknown' }, fetchedAt: '2026-12-01T00:00:00.000Z',
  trail: ['worker-research', 'comparative-match', 'semantic-match-v1'],
  semanticMatch: { version: 1, inputHash: officialPostingSemanticInputHash(job), sourceHash: HASH }, ...extra });
const closed = job => official(job, { outcome: 'closed', trail: ['worker-research', 'closed', 'closure-page-read', 'semantic-match-v1'] });
const withPosting = (make, extra = {}) => { const job = row(extra); return { ...job, officialPosting: make(job) }; };
const notice = basis => ({ listingGenerationNotice: { action: basis === 'official-closed' ? 'refuse-final' : 'refuse-retry', verdict: 'closed', basis,
  message: basis === 'official-closed' ? 'Official posting closed — no current exact open posting found' : 'Official posting lookup incomplete', at: '2026-12-01T00:00:00.000Z' } });
const notFound = job => official(job, { level: 'L5', outcome: 'not-found', sourceUrl: '', officialApplyUrl: '', trail: ['worker-research', 'comparative-none'] });
const card = (id, data, extra = {}) => ({ id, type: 'jobcard', data: { hubId: 'board', ...data }, ...extra });

export default [
  {
    name: 'Closed official posting: only a confirmed close removes the card',
    run() {
      const confirmed = withPosting(closed);
      assert.equal(jobCardOfficialPostingClosed(confirmed), true, 'confirmed official posting says closed');
      // Generate stamps official-closed only from that same confirmed state.
      assert.equal(decideGenerationListingCheck({ job: confirmed, posting: confirmed.officialPosting }).listingCheck.basis, 'official-closed');
      // The reported card: Generate concluded closed, a later lookup no longer finds the posting.
      assert.equal(jobCardOfficialPostingClosed({ ...withPosting(notFound), ...notice('official-closed') }), true);
      assert.equal(jobCardOfficialPostingClosed({ ...row(), ...notice('official-closed') }), true);
    },
  },
  {
    name: 'Closed official posting: uncertain or open results keep the card',
    run() {
      assert.equal(jobCardOfficialPostingClosed(withPosting(official)), false, 'open official posting');
      // A later lookup verified the posting open again: it outranks an older closed notice.
      assert.equal(jobCardOfficialPostingClosed({ ...withPosting(official), ...notice('official-closed') }), false);
      assert.equal(jobCardOfficialPostingClosed({ ...withPosting(notFound) }), false, 'no exact posting found');
      assert.equal(jobCardOfficialPostingClosed({ ...withPosting(notFound), ...notice('official-lookup') }), false, 'unfinished lookup');
      const blocked = withPosting(job => official(job, { level: 'L5', outcome: 'failed', sourceUrl: '', officialApplyUrl: '', trail: ['access-denied'] }));
      assert.equal(jobCardOfficialPostingClosed(blocked), false, 'block page / access denied');
      const timedOut = withPosting(job => official(job, { level: 'L5', outcome: 'failed', sourceUrl: '', officialApplyUrl: '', trail: ['worker-timeout'] }));
      assert.equal(jobCardOfficialPostingClosed(timedOut), false, 'research timed out');
      const unreadClosure = withPosting(job => official(job, { outcome: 'closed', trail: ['worker-research', 'closed', 'semantic-match-v1'] }));
      assert.equal(jobCardOfficialPostingClosed(unreadClosure), false, 'closure judged without reading the full page');
      assert.equal(jobCardOfficialPostingClosed(row({ listingLiveness: { verdict: 'closed', basis: 'structural', board: 'glassdoor', at: '2026-12-01T00:00:00.000Z' } })),
        false, 'only the job board says closed');
      assert.equal(jobCardOfficialPostingClosed({ ...withPosting(closed), localApplication: { status: 'done' } }), false, 'a generated application keeps its card');
    },
  },
  {
    name: 'Closed official posting: the Board picks its own unlocked closed cards',
    run() {
      const nodes = [
        card('closed', withPosting(closed)),
        card('noticed', { ...row({ title: 'Analyst' }), ...notice('official-closed') }),
        card('open', withPosting(official)),
        card('locked', { ...withPosting(closed), locked: true }),
        card('other-board', { ...withPosting(closed), hubId: 'elsewhere' }),
        { id: 'group', type: 'jobgroup', data: { hubId: 'board', ...notice('official-closed') } },
      ];
      assert.deepEqual(officialClosedCardsToRemove(nodes, 'board').map(node => node.id), ['closed', 'noticed']);
      assert.deepEqual(officialClosedCardsToRemove(nodes, null), []);
    },
  },
  {
    name: 'Closed official posting: the toast names each removed job',
    run() {
      const one = officialClosedRemovalToast([card('a', row())]);
      assert.equal(one.title, 'Job removed: official posting closed');
      assert.equal(one.description, 'Mission Engineer at Babel Street was removed from the Board because its official posting is closed.');
      const two = officialClosedRemovalToast([card('a', row()), card('b', row({ title: 'Analyst', company: 'Northwind' }))]);
      assert.equal(two.title, '2 jobs removed: official postings closed');
      assert.ok(two.description.includes('Mission Engineer at Babel Street') && two.description.includes('Analyst at Northwind'));
      assert.equal(officialClosedRemovalToast([]), null);
    },
  },
  {
    name: 'Closed official posting: the removal is recorded with its reason and the listing stays off the Board',
    run() {
      const removed = card('closed', withPosting(closed));
      const record = addOfficialClosedRemovals(null, [removed], '2026-12-10T00:00:00.000Z');
      assert.deepEqual(record, [{ reason: 'official-posting-closed', title: 'Mission Engineer', company: 'Babel Street', source: 'glassdoor',
        officialUrl: OFFICIAL, at: '2026-12-10T00:00:00.000Z' }]);
      const many = Array.from({ length: MAX_OFFICIAL_CLOSED_REMOVALS + 5 }, (_value, index) => card(`c${index}`, row({ title: `Role ${index}` })));
      const bounded = addOfficialClosedRemovals(record, many);
      assert.equal(bounded.length, MAX_OFFICIAL_CLOSED_REMOVALS);
      assert.equal(bounded.at(-1).title, `Role ${MAX_OFFICIAL_CLOSED_REMOVALS + 4}`);
      // The removal is an ordinary card deletion: the Board saves the listing's keys, so a refill leaves the row out.
      const board = { id: 'board', type: 'jobboard', data: { dismissedJobKeys: [] } };
      const { boardUpdates } = planJobCardDeletionCleanup([removed], [board], hubId => (hubId === 'board' ? board : null));
      const keys = boardUpdates[0].stats.dismissedJobKeys;
      assert.ok(keys.length > 0);
      const refill = splitBoardDeletedJobs([row(), row({ title: 'Other', sourceJobKey: 'gd8', url: 'https://www.glassdoor.com/job-listing/8' })], keys);
      assert.deepEqual(refill.removed.map(job => job.sourceJobKey), ['gd7']);
      assert.deepEqual(refill.kept.map(job => job.sourceJobKey), ['gd8']);
    },
  },
];
