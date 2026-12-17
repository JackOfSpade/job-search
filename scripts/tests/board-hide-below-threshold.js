// The Job Board hides cards below 70 (the research threshold) and keeps their
// scores (docs/bigquery-storage-design.md, "Board size and start latency",
// section 1). These tests pin: the best score over a Coordinator's matched
// members; what board-intake-state sends (shown rows, location siblings, the
// hidden keys and count); the preference override's pool through
// board-intake-candidates equal to the pool before hiding; seen history equal
// to recording every scored row as a card; the renderer floor and its
// exemptions; and that visibility after a restart is the same.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configureSharedAppDataRoot } from '../../shared/electron/ipc/sharedAppData.js';
import { RESEARCH_MIN_FIT_SCORE } from '../../shared/electron/ipc/resultCaps.js';
import { loadCoordinatorHistory } from '../../shared/electron/ipc/jobCoordinatorHistory.js';
import { appendBoardListingRecords, boardListingStorePath, loadBoardListingState, summarizeBoardListingState } from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { boardRowBestScore, boardRowMatchedMembers, boardRowShown } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { registerBoardIntakeHandlers } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import {
  BOARD_CARD_MIN_SCORE, boardCardFloorScore, hubCardFilter, isJobCardVisible,
} from '../../shared/src/utils/jobCardFilters.js';
import { consolidateJobLocations } from '../../shared/src/utils/jobLocationConsolidation.js';
import { buildJobTreeNodes } from '../../shared/src/nodes/jobsearch/buildJobTree.js';
import { jobBoardOverrideListings } from '../../shared/src/utils/jobBoardPreferenceOverride.js';
import {
  forgetJobBoardIntake, jobBoardHiddenKeysWithoutCombine, jobBoardIntakeHasCandidates, jobBoardIntakeModuleInput, jobBoardIntakeSnapshot,
  setJobBoardIntakeCandidates, setJobBoardIntakeState,
} from '../../apps/job-board/src/utils/jobBoardIntakeCache.js';

const T0 = Date.UTC(2026, 10, 27, 12, 0, 0);
const CAREER_A = 'a'.repeat(64);
const CAREER_B = 'b'.repeat(64);
const DESCRIPTION = 'Owns the analytics roadmap, builds dashboards with stakeholders and models revenue data in SQL. '.repeat(10);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'board-hide-below-threshold-'));

const listing = (n, extra = {}) => ({
  title: `Analyst ${n}`, company: `Company ${n}`, location: 'Austin, TX', source: 'indeed',
  url: `https://www.indeed.com/viewjob?jk=${String(n).padStart(16, '0')}`, description: DESCRIPTION, ...extra,
});
const soloRow = (key, score, job = {}, extra = {}) => ({
  t: 'row', key, streamId: 'search-1', runId: 'r1', state: 'scored', mark: `m-${key}`,
  job: { ...listing(key.replace(/\D/gu, '') || 1), matchScore: score, careerSnapshotId: CAREER_A, ...job }, ...extra,
});
/** A Coordinator row scored by A at `scoreA` and by B at `scoreB`; A is the origin member. */
const memberRow = (key, scoreA, scoreB, job = {}) => ({
  t: 'row', key, streamId: 'coord-1', runId: 'rc', state: 'scored', mark: `m-${key}`,
  verdicts: {
    A: { state: 'scored', careerSnapshotId: CAREER_A },
    B: { state: scoreB === null ? 'filtered' : 'scored', careerSnapshotId: CAREER_B },
  },
  scores: {
    [CAREER_A]: { matchScore: scoreA, careerSnapshotId: CAREER_A },
    ...(scoreB === null ? {} : { [CAREER_B]: { matchScore: scoreB, careerSnapshotId: CAREER_B } }),
  },
  originMemberId: 'A',
  job: { ...listing(key.replace(/\D/gu, '') || 1), matchScore: scoreA, careerSnapshotId: CAREER_A, ...job },
});

function harness(dir) {
  configureSharedAppDataRoot(dir);
  const handlers = new Map();
  registerBoardIntakeHandlers({ handleSafe: (channel, fn) => handlers.set(channel, fn), resolvePinnedScoringInputForHandler: async () => null, runScoreBatch: async () => [], runGapReview: async () => null });
  const canvas = name => {
    const canvasFilePath = path.join(dir, `${name}.json`);
    const storePath = boardListingStorePath(canvasFilePath, 'board-1');
    return {
      canvasFilePath, storePath,
      append: records => appendBoardListingRecords(storePath, records, { now: T0 }),
      call: (channel, args = {}) => handlers.get(channel)({}, { canvasFilePath, nodeId: 'board-1', ...args }),
    };
  };
  return { handlers, canvas };
}

/** The window's row before cards below 70 were hidden: what board-intake-state sent for every scored and filtered row. */
function previousWindowRow(row) {
  return {
    ...row.job, originHubId: (row.verdicts && row.originMemberId) || row.streamId, listingStreamKey: row.key,
    ...(row.verdicts ? { originMemberId: row.originMemberId || null, matchedMembers: boardRowMatchedMembers(row) } : {}),
  };
}
const withoutNewFields = (job) => {
  const copy = { ...job };
  delete copy.boardBestScore;
  delete copy.consolidationOnly;
  delete copy.listingStreamMark;
  return copy;
};
/** The card's identity rows as the Board window sends them (postingVariants or the card itself). */
const shownEntry = job => ({
  key: job.listingStreamKey,
  mark: job.listingStreamMark,
  rows: [{ source: job.source, company: job.company, title: job.title, location: job.location, url: job.url }],
});
/** Seen history without its write times, comparable across two canvases. */
async function seenView(canvasFilePath) {
  const history = await loadCoordinatorHistory(canvasFilePath);
  const strip = row => JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key]) => !/date|_at$|^at$|time/iu.test(key))));
  return { legacy: history.legacy.map(strip).sort(), v2: history.v2.map(strip).sort() };
}

export default [
  {
    name: 'board hide below 70: the floor is the research threshold, and the best score reads every matched member',
    run() {
      assert.equal(BOARD_CARD_MIN_SCORE, RESEARCH_MIN_FIT_SCORE, 'the card floor is the research threshold');
      const solo = { ...soloRow('k1', 69) };
      assert.equal(boardRowBestScore(solo), 69);
      assert.equal(boardRowShown(solo), false);
      assert.equal(boardRowShown(soloRow('k2', 70)), true, '70 itself is shown');
      // A scored 60, B scored 80: the card is shown, for B's score, not the origin member's.
      const both = memberRow('k3', 60, 80);
      assert.equal(both.job.matchScore, 60, 'the row job carries the origin member\'s score');
      assert.equal(boardRowBestScore(both), 80);
      assert.equal(boardRowShown(both), true);
      // A ruled out by B's preferences and 60 for A: hidden.
      const onlyA = memberRow('k4', 60, null);
      assert.equal(boardRowBestScore(onlyA), 60);
      assert.equal(boardRowShown(onlyA), false);
      // An unscored placeholder's 50 is not a score; a row with no score is not "below 70".
      assert.equal(boardRowShown(soloRow('k5', 50, { scoreStatus: 'unscored:format' })), true);
      assert.equal(boardRowShown(soloRow('k6', undefined, { matchScore: undefined })), true);
      // Rows that are not cards are never "shown".
      for (const state of ['filtered', 'waiting', 'unscored', 'dropped']) {
        assert.equal(boardRowShown({ ...soloRow('k7', 90), state }), false, state);
        assert.equal(boardRowBestScore({ ...soloRow('k7', 90), state }), null, state);
      }
      // The summary counts hidden rows and leaves every other count as it was.
      const rows = new Map([solo, both, onlyA, soloRow('k8', 75), { ...soloRow('k9', 40), state: 'filtered' }].map(row => [row.key, row]));
      const summary = summarizeBoardListingState({ rows });
      assert.equal(summary.scored, 4);
      assert.equal(summary.filtered, 1);
      assert.equal(summary.hiddenBelowThreshold, 2);
    },
  },
  {
    name: 'board hide below 70: board-intake-state sends shown rows with their best score, location siblings and the hidden keys; the record keeps every score',
    async run() {
      const dir = tempDir();
      try {
        const { canvas } = harness(dir);
        const board = canvas('canvas');
        const sibling = soloRow('k3', 55, { title: 'Analyst 2', company: 'Company 2', location: 'Denver, CO', url: 'https://www.indeed.com/viewjob?jk=sibling000000003' });
        await board.append([
          soloRow('k1', 85),
          soloRow('k2', 72),
          sibling,
          soloRow('k4', 40),
          memberRow('k5', 60, 80),
          memberRow('k6', 61, null),
          { ...soloRow('k7', 30), state: 'filtered' },
        ]);
        const before = await loadBoardListingState(board.storePath);
        const state = await board.call('board-intake-state', { includeRows: true });
        assert.equal(state.success, true);
        const byKey = Object.fromEntries(state.rows.map(row => [row.listingStreamKey, row]));
        assert.deepEqual(Object.keys(byKey).sort(), ['k1', 'k2', 'k3', 'k5'], 'shown rows and the sibling of a shown row');
        assert.equal(byKey.k5.boardBestScore, 80);
        assert.equal(byKey.k5.matchScore, 60, 'the card keeps the origin member\'s score fields');
        assert.deepEqual(byKey.k5.matchedMembers, ['A', 'B']);
        assert.equal(byKey.k1.boardBestScore, 85);
        assert.equal(byKey.k3.consolidationOnly, true, 'a sub-70 posting of a shown title and company is sent for consolidation');
        assert.equal(byKey.k1.consolidationOnly, undefined);
        assert.deepEqual(state.filtered, [], 'ruled-out listings are not sent without the override');
        assert.deepEqual(state.hiddenKeys, [{ key: 'k4', originHubId: 'search-1' }, { key: 'k6', originHubId: 'A' }]);
        assert.equal(state.summary.hiddenBelowThreshold, 3, 'the sibling is hidden too: it is never a card above the floor');
        // Nothing in the record changed: hidden rows keep their state and score, so they are never scored again.
        const after = await loadBoardListingState(board.storePath);
        assert.deepEqual([...after.rows.entries()], [...before.rows.entries()]);
        // Rows unchanged: nothing is sent again.
        const again = await board.call('board-intake-state', { includeRows: true, known: { id: state.revision.id, all: -1, rows: state.revision.rows } });
        assert.equal(again.rowsUnchanged, true);
        assert.deepEqual(again.rows, []);
        assert.deepEqual(again.hiddenKeys, []);
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board intake keeps processed listings pending until a matching card version is confirmed',
    async run() {
      const dir = tempDir();
      try {
        const { canvas } = harness(dir);
        const board = canvas('pending-display');
        await board.append([soloRow('k1', 85, {}, { sourcePosition: { day: '2026-11-27', offset: 150 }, at: T0 })]);
        const pending = await board.call('board-intake-state', { includeRows: true });
        assert.deepEqual(pending.pendingDisplayKeys, [{ key: 'k1', mark: 'm-k1' }]);
        const listing = pending.rows.find(row => row.listingStreamKey === 'k1');
        assert.equal(listing.listingStreamMark, 'm-k1');
        const stale = await board.call('record-board-shown-listings', { shown: [{ ...shownEntry(listing), mark: 'older-version' }] });
        assert.equal(stale.acknowledged, 0, 'a stale card cannot acknowledge a newer stream update');
        assert.deepEqual((await board.call('board-intake-state')).pendingDisplayKeys, [{ key: 'k1', mark: 'm-k1' }]);
        const committed = await board.call('record-board-shown-listings', { shown: [shownEntry(listing)] });
        assert.equal(committed.acknowledged, 1);
        assert.deepEqual((await board.call('board-intake-state')).pendingDisplayKeys, []);
        const restored = await loadBoardListingState(board.storePath);
        assert.equal(restored.rows.get('k1').boardCommittedAt > 0, true, 'the commit receipt survives reload');
        await board.append([{ ...soloRow('k1', 85), mark: 'm-k1-new', sourcePosition: { day: '2026-11-28', offset: 25 }, at: T0 + 1 }]);
        assert.deepEqual((await board.call('board-intake-state')).pendingDisplayKeys, [{ key: 'k1', mark: 'm-k1-new' }], 'a newer stream version needs a fresh display receipt');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board hide below 70: a shown card consolidates with its sub-70 location sibling exactly as before',
    async run() {
      const dir = tempDir();
      try {
        const { canvas } = harness(dir);
        const board = canvas('canvas');
        const shared = { title: 'Data Analyst', company: 'Harbor', description: DESCRIPTION };
        await board.append([
          soloRow('k1', 82, { ...shared, location: 'Austin, TX', url: 'https://www.indeed.com/viewjob?jk=harbor0000000001' }),
          soloRow('k2', 64, { ...shared, location: 'Denver, CO', url: 'https://www.indeed.com/viewjob?jk=harbor0000000002' }),
          soloRow('k3', 50, { title: 'Other Analyst', company: 'Slate', location: 'Remote' }),
        ]);
        const state = await board.call('board-intake-state', { includeRows: true });
        const stored = await loadBoardListingState(board.storePath);
        const previous = [...stored.rows.values()].filter(row => row.state === 'scored').map(previousWindowRow);
        const before = consolidateJobLocations(previous).jobs;
        const now = consolidateJobLocations(state.rows).jobs;
        const card = jobs => jobs.find(job => job.title === 'Data Analyst');
        assert.equal(card(before).postingVariants.length, 2, 'the fixture consolidates two locations');
        assert.deepEqual(withoutNewFields(card(now)), withoutNewFields(card(before)), 'the shown card lists the same locations as before');
        // The cards above the floor are the cards of before that were at or above 70.
        const visible = jobs => jobs.filter(job => isJobCardVisible(job, hubCardFilter({}))).map(job => job.title).sort();
        assert.deepEqual(visible(now), ['Data Analyst']);
        assert.deepEqual(visible(now), before.filter(job => job.matchScore >= 70).map(job => job.title).sort());
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board hide below 70: the preference override reads the same pool as before through board-intake-candidates, page by page',
    async run() {
      const dir = tempDir();
      const boardId = 'board-hide-candidates';
      try {
        const { canvas } = harness(dir);
        const board = canvas('canvas');
        await board.append([
          soloRow('k1', 85), soloRow('k2', 40), { ...soloRow('k3', 30), state: 'filtered' },
          memberRow('k4', 60, 80), memberRow('k5', 61, null), { ...soloRow('k6', 20), state: 'filtered' },
          { ...soloRow('k7', 90), state: 'waiting' }, soloRow('k8', 69),
        ]);
        // Read now: the loaded state is the store's live copy and takes later appends.
        const storedRows = [...(await loadBoardListingState(board.storePath)).rows.values()];
        const previousModule = streamId => ({
          preferenceCandidatePool: storedRows.filter(row => row.state === 'filtered' && row.job).map(previousWindowRow).filter(job => job.originHubId === streamId),
          scoredJobs: storedRows.filter(row => row.state === 'scored' && row.job).map(previousWindowRow).filter(job => job.originHubId === streamId),
        });
        // Read in pages of two.
        const pool = { revision: null, filtered: [], scored: [] };
        let offset = 0;
        let pages = 0;
        let snapshotId = null;
        while (offset !== null) {
          const page = await board.call('board-intake-candidates', { offset, limit: 2, snapshotId });
          assert.equal(page.success, true);
          assert.notEqual(page.stale, true);
          pool.revision = page.revision;
          snapshotId = page.snapshotId || null;
          pool.filtered.push(...page.filtered);
          pool.scored.push(...page.scored);
          offset = page.next;
          pages += 1;
          // A row that arrives mid-read does not change the pages of a read already under way.
          if (pages === 1) await board.append([soloRow('k9', 77)]);
        }
        assert.equal(pages, 4, 'seven rows in pages of two, all from the snapshot the first page took');
        assert.equal(snapshotId, null, 'the last page releases its snapshot');
        // A page asked for a snapshot that is gone (expired, released or unknown) says so, and the reader starts again.
        const stale = await board.call('board-intake-candidates', { offset: 2, snapshotId: 'gone' });
        assert.equal(stale.stale, true);
        // Into the window's copy, and through the same module input a Combine reads.
        forgetJobBoardIntake(boardId);
        const state = await board.call('board-intake-state', { includeRows: true });
        setJobBoardIntakeState(boardId, { ...state, revision: pool.revision });
        assert.equal(setJobBoardIntakeCandidates(boardId, pool), true);
        assert.equal(jobBoardIntakeHasCandidates(jobBoardIntakeSnapshot(boardId)), true);
        for (const streamId of ['search-1', 'A']) {
          const input = jobBoardIntakeModuleInput(jobBoardIntakeSnapshot(boardId), streamId, { overrideActive: true });
          const previous = previousModule(streamId);
          assert.deepEqual(jobBoardOverrideListings(input).map(withoutNewFields), jobBoardOverrideListings(previous), `${streamId}: the override pool is the one before hiding`);
          assert.deepEqual(input.hiddenKeys, [], 'under the override every scored listing is an input, none only a key');
        }
        // Without the override: only the cards' listings and the hidden keys.
        const plain = jobBoardIntakeModuleInput(jobBoardIntakeSnapshot(boardId), 'search-1', { overrideActive: false });
        assert.deepEqual(plain.scoredJobs.map(job => job.listingStreamKey), ['k1', 'k9']);
        assert.deepEqual(plain.preferenceCandidatePool, []);
        assert.deepEqual(plain.hiddenKeys, ['k2', 'k8']);
        assert.ok(plain.hiddenSignature, 'a change in the hidden set changes the Combine fingerprint');
        // A pool read at another rows revision is not kept.
        assert.equal(setJobBoardIntakeCandidates(boardId, { ...pool, revision: { ...pool.revision, rows: -5 } }), false);
        // New rows drop the pool: it is read again for them.
        setJobBoardIntakeState(boardId, { ...state, revision: { ...pool.revision, rows: pool.revision.rows + 1 } });
        assert.equal(jobBoardIntakeHasCandidates(jobBoardIntakeSnapshot(boardId)), false);
      } finally { forgetJobBoardIntake(boardId); configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board hide below 70: hidden keys reach seen history exactly as their cards did, and a deleted one is left out',
    async run() {
      const dir = tempDir();
      try {
        const { canvas } = harness(dir);
        const records = [soloRow('k1', 85), soloRow('k2', 40), memberRow('k3', 60, 80), memberRow('k4', 61, null), soloRow('k5', 50, { scoreStatus: 'unscored:format' })];
        const cards = canvas('cards');
        const split = canvas('split');
        await cards.append(records);
        await split.append(records);
        // Before: every scored row was a card and was recorded from it (placeholders never were).
        const stored = await loadBoardListingState(cards.storePath);
        const everyCard = [...stored.rows.values()].filter(row => row.state === 'scored' && row.job && row.job.scoreStatus !== 'unscored:format').map(previousWindowRow).map(shownEntry);
        const before = await cards.call('record-board-shown-listings', { shown: everyCard });
        assert.equal(before.refused, 0);
        // Now: the cards above the floor as cards, the rest by key.
        const state = await split.call('board-intake-state', { includeRows: true });
        const shown = state.rows.filter(job => job.scoreStatus !== 'unscored:format').map(shownEntry);
        const now = await split.call('record-board-shown-listings', { shown, hiddenKeys: state.hiddenKeys.map(entry => entry.key) });
        assert.equal(now.refused, 0);
        assert.equal(now.hidden, 2);
        assert.equal(now.written, before.written);
        const seenNow = await seenView(split.canvasFilePath);
        assert.ok(seenNow.legacy.length === 2 && seenNow.v2.length === 3, 'solo rows (k1, k2) and Coordinator member rows (k3 for A and B, k4 for A) are both covered');
        assert.deepEqual(seenNow, await seenView(cards.canvasFilePath), 'identity rows from rows equal those from cards');
        // The Board sends every hidden key again each time one changes. A listing already recorded is
        // not written to the Board's file again (2026-12-09: 7,836 of them, 28 MB a call, 400 MB in all).
        assert.equal(now.hiddenAlready, 0);
        assert.equal(now.acknowledged, shown.length + 2);
        const sizeAfterFirst = fs.statSync(split.storePath).size;
        const again = await split.call('record-board-shown-listings', { shown, hiddenKeys: state.hiddenKeys.map(entry => entry.key) });
        assert.deepEqual([again.refused, again.hidden, again.hiddenAlready, again.acknowledged, again.written], [0, 0, 2, 0, 0]);
        assert.equal(fs.statSync(split.storePath).size, sizeAfterFirst, 'nothing was appended');
        assert.deepEqual(await seenView(split.canvasFilePath), seenNow);
        // Judged again from the stream, a hidden listing is new to the Board once more: it alone is recorded.
        const k2 = (await loadBoardListingState(split.storePath)).rows.get('k2');
        assert.ok(k2.boardCommittedAt > 0);
        await split.append([{ ...soloRow('k2', 45), sourcePosition: { day: '2026-12-01', offset: 9 } }]);
        assert.equal((await loadBoardListingState(split.storePath)).rows.get('k2').boardCommittedAt, undefined);
        const rejudged = await split.call('record-board-shown-listings', { shown: [], hiddenKeys: state.hiddenKeys.map(entry => entry.key) });
        assert.deepEqual([rejudged.hidden, rejudged.hiddenAlready, rejudged.acknowledged], [1, 1, 1]);
        // A hidden listing the user deleted is not recorded, as a deleted card is not.
        const deleted = canvas('deleted');
        await deleted.append([soloRow('k2', 40)]);
        const deletedState = await deleted.call('board-intake-state', { includeRows: true });
        const skipped = await deleted.call('record-board-shown-listings', { shown: [], hiddenKeys: deletedState.hiddenKeys.map(entry => entry.key), deletedKeys: ['stream:k2'] });
        assert.equal(skipped.hidden, 0);
        assert.deepEqual((await seenView(deleted.canvasFilePath)).legacy, []);
        // A key this Board does not hold as scored is refused, as a stale shown key is.
        const refused = await deleted.call('record-board-shown-listings', { hiddenKeys: ['nope'] });
        assert.equal(refused.refused, 1);
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board hide below 70: the card floor reads the best score, exempts placeholders but not applied cards, and sits under the slider',
    run() {
      const filter = hubCardFilter({ scoreThreshold: 3 });
      assert.equal(filter.cardFloor, 70);
      assert.equal(isJobCardVisible({ matchScore: 69 }, filter), false);
      assert.equal(isJobCardVisible({ matchScore: 70 }, filter), true);
      // A Coordinator card shown for another member's 80 stays, though its own score is the origin member's 60.
      assert.equal(isJobCardVisible({ matchScore: 60, boardBestScore: 80 }, filter), true);
      assert.equal(boardCardFloorScore({ matchScore: 60, boardBestScore: 80 }), 80);
      // A card scored again later is held to its newer, higher score.
      assert.equal(isJobCardVisible({ matchScore: 75, boardBestScore: 62 }, filter), true);
      // Rescored on the official posting from 70 to 66: the listing's 70 no longer holds it up (2026-12-04 report).
      assert.equal(isJobCardVisible({ matchScore: 66, boardBestScore: 70, officialRescore: { previousScore: 70 } }, filter), false);
      assert.equal(boardCardFloorScore({ matchScore: 66, boardBestScore: 70, officialRescore: { previousScore: 70 } }), 66);
      // Another member's higher score still does.
      assert.equal(isJobCardVisible({ matchScore: 66, boardBestScore: 82, officialRescore: { previousScore: 70 } }, filter), true);
      assert.equal(isJobCardVisible({ matchScore: 66, boardBestScore: 70, officialRescore: { previousScore: 70 }, localApplication: { id: 'a2' } }, filter), false);
      // Exempt: an unscored placeholder (fallback 50), a legacy placeholder, a card with no score. A card holding an application is held to the floor too.
      assert.equal(isJobCardVisible({ matchScore: 50, scoreStatus: 'unscored:format' }, filter), true);
      assert.equal(isJobCardVisible({ matchScore: 50, reasoning: 'Unable to score' }, filter), true);
      assert.equal(isJobCardVisible({ matchScore: 40, localApplication: { id: 'a1' } }, filter), false);
      assert.equal(isJobCardVisible({ matchScore: null }, hubCardFilter({ scoreThreshold: 0 })), true);
      // The slider still works above the floor; a capped card below 70 is hidden (owner decision H1 open).
      assert.equal(isJobCardVisible({ matchScore: 75 }, hubCardFilter({ scoreThreshold: 80 })), false);
      assert.equal(isJobCardVisible({ matchScore: 65, rawScore: 75 }, hubCardFilter({ scoreThreshold: 70 })), false);
      // Without the Board's floor (a filter not made by hubCardFilter) nothing changes.
      assert.equal(isJobCardVisible({ matchScore: 10 }, { scoreThreshold: 0 }), true);
    },
  },
  {
    name: 'board hide below 70: a restart shows the same cards (visibility is a function of saved card and Board data)',
    run() {
      const board = { scoreThreshold: 3, sourceFilter: null, showReviewCards: true };
      const cards = [
        { matchScore: 85 }, { matchScore: 40 }, { matchScore: 60, boardBestScore: 80 }, { matchScore: 50, scoreStatus: 'unscored:x' },
        { matchScore: 30, localApplication: { id: 'a' } }, { matchScore: 69, boardBestScore: 69, consolidationOnly: true },
      ];
      const visible = (hub, list) => list.map(card => isJobCardVisible(card, hubCardFilter(hub)));
      const restarted = JSON.parse(JSON.stringify({ board, cards }));
      assert.deepEqual(visible(restarted.board, restarted.cards), visible(board, cards));
      assert.deepEqual(visible(board, cards), [true, false, true, true, false, false]);
    },
  },
  {
    name: 'board hide below 70: built cards carry the best score to the floor, and a merged card led by a sub-70 sibling stays shown',
    async run() {
      const dir = tempDir();
      try {
        const { canvas } = harness(dir);
        const board = canvas('canvas');
        const shared = { title: 'Data Analyst', company: 'Harbor', description: DESCRIPTION };
        const open = { verdict: 'open', basis: 'open-marker', board: 'indeed', at: new Date(T0).toISOString() };
        await board.append([
          // X scores 78 with no liveness verdict; its sibling Y scores 62 and is known open, so Y leads the merged card.
          soloRow('k1', 78, { ...shared, location: 'Austin, TX', url: 'https://www.indeed.com/viewjob?jk=harbor0000000001' }),
          soloRow('k2', 62, { ...shared, location: 'Denver, CO', url: 'https://www.indeed.com/viewjob?jk=harbor0000000002', listingLiveness: open }),
          // A Coordinator listing: origin member A scored 60, B (connected, matched) 82.
          memberRow('k3', 60, 82, { title: 'Platform Analyst', company: 'Slate' }),
        ]);
        const state = await board.call('board-intake-state', { includeRows: true });
        const consolidated = consolidateJobLocations(state.rows).jobs;
        const merged = consolidated.find(job => job.title === 'Data Analyst');
        assert.equal(merged.postingVariants.length, 2);
        assert.equal(merged.matchScore, 62, 'the sibling leads the merged card, as before hiding');
        assert.equal(merged.boardBestScore, 78);
        const built = buildJobTreeNodes({
          displayedJobs: consolidated,
          bucketTree: {
            roles: [{ name: 'Analytics', jobIndices: consolidated.map((_, index) => index) }],
            likelihoodBands: [{ label: 'Strong (70-100%)', minScore: 70, maxScore: 100 }],
            salaryRanges: [{ label: 'Any', minSalary: 0, maxSalary: null }],
          },
          originalPos: { x: 0, y: 0 }, hubId: 'board-1', baseNodeId: 'base',
        });
        const cards = built.newNodes.filter(node => node.type === 'jobcard');
        const visible = cards.filter(node => isJobCardVisible(node.data, hubCardFilter({}))).map(node => node.data.title).sort();
        assert.deepEqual(visible, ['Data Analyst', 'Platform Analyst'], 'every listing scored 70 or more is a card, on the built cards too');
        assert.equal(cards.find(node => node.data.title === 'Platform Analyst').data.boardBestScore, 82);
        assert.equal(state.summary.hiddenBelowThreshold, 1, 'only the sibling counts as hidden');
      } finally { configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'board hide below 70: a Board whose every listing is below 70 runs no Combine, so its hidden listings are recorded as seen without one',
    async run() {
      const dir = tempDir();
      const boardId = 'board-all-hidden';
      try {
        const { canvas } = harness(dir);
        const board = canvas('canvas');
        await board.append([soloRow('k1', 40), soloRow('k2', 65)]);
        const state = await board.call('board-intake-state', { includeRows: true });
        setJobBoardIntakeState(boardId, state);
        const input = jobBoardIntakeModuleInput(jobBoardIntakeSnapshot(boardId), 'search-1');
        assert.equal(input.scoredJobs.length, 0, 'no card to build');
        const module = { id: 'search-1', count: input.scoredJobs.length, hiddenKeys: input.hiddenKeys };
        // No ready module: nothing would combine, so the keys are recorded here.
        const keys = jobBoardHiddenKeysWithoutCombine({ completed: [module], ready: [] });
        assert.deepEqual(keys, ['k1', 'k2']);
        // A ready module: the Combine records them itself.
        assert.deepEqual(jobBoardHiddenKeysWithoutCombine({ completed: [module, { id: 'search-2', count: 1, hiddenKeys: ['k9'] }], ready: [{ id: 'search-2' }] }), []);
        const recorded = await board.call('record-board-shown-listings', { shown: [], hiddenKeys: keys });
        assert.equal(recorded.hidden, 2);
        assert.equal((await seenView(board.canvasFilePath)).legacy.length, 2, 'as the two cards below 70 were recorded before hiding');
      } finally { forgetJobBoardIntake(boardId); configureSharedAppDataRoot(null); fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
];
