import assert from 'node:assert/strict';
import {
  JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS,
  JOB_BOARD_REBUILD_SETTLE_MS,
  JOB_BOARD_STREAM_ACTIVE_STATUS_MAX_AGE_MS,
  describeJobBoardStreamStatus,
  isJobBoardStreamRunId,
  jobBoardBehindOnlyHidden,
  stripHiddenFingerprintSuffix,
  jobBoardRebuildDelayMs,
  jobBoardStreamRunId,
  nextJobBoardIntakeDelayMs,
  jobBoardAutoFillStep,
  jobBoardReserveComesIn,
} from '../../apps/job-board/src/utils/jobBoardStreamIntake.js';

const NOW = 1_800_000_000_000;

export default [
  {
    name: 'job board refill: an emptied Board brings in its reserve, frees space when full, and fills until it is full again',
    run() {
      const T = 1000;
      // Cards on screen: the reserve waits (the old rule).
      assert.deepEqual(jobBoardAutoFillStep({ visibleCards: 3, reserve: 4, now: T }),
        { autoFill: null, changed: false, holdReserve: true, bringIn: false, urgentTrim: false });
      // Not settled (a build is running): nothing starts.
      assert.equal(jobBoardAutoFillStep({ visibleCards: 0, reserve: 4, settled: false, now: T }).autoFill, null);
      // Empty, nothing in reserve, not full: nothing to do.
      assert.equal(jobBoardAutoFillStep({ visibleCards: 0, reserve: 0, now: T }).autoFill, null);
      // Emptied with a reserve, room to spare: bring it in; listings now come in as cards.
      const started = jobBoardAutoFillStep({ visibleCards: 0, reserve: 4, now: T });
      assert.deepEqual(started, { autoFill: { since: T, sawRoom: true }, changed: true, holdReserve: false, bringIn: true, urgentTrim: false });
      // Cards are back on screen: the refill goes on (nothing new in reserve meanwhile).
      const filling = jobBoardAutoFillStep({ autoFill: started.autoFill, visibleCards: 5, reserve: 0, now: T + 1 });
      assert.deepEqual(filling, { autoFill: started.autoFill, changed: false, holdReserve: false, bringIn: false, urgentTrim: false });
      // Full again: the refill ends and new cards wait in reserve again.
      assert.deepEqual(jobBoardAutoFillStep({ autoFill: started.autoFill, visibleCards: 40, reserve: 0, stopped: true, now: T + 2 }),
        { autoFill: null, changed: true, holdReserve: true, bringIn: false, urgentTrim: false });
      // Emptied while full: clean up at once (urgent trim), and do not end before it has had room.
      const whileFull = jobBoardAutoFillStep({ visibleCards: 0, reserve: 0, stopped: true, now: T });
      assert.deepEqual(whileFull, { autoFill: { since: T, sawRoom: false }, changed: true, holdReserve: false, bringIn: false, urgentTrim: true });
      assert.deepEqual(jobBoardAutoFillStep({ autoFill: whileFull.autoFill, visibleCards: 0, reserve: 2, stopped: true, now: T + 1 }).autoFill, whileFull.autoFill);
      const room = jobBoardAutoFillStep({ autoFill: whileFull.autoFill, visibleCards: 0, reserve: 2, stopped: false, now: T + 2 });
      assert.deepEqual(room, { autoFill: { since: T, sawRoom: true }, changed: true, holdReserve: false, bringIn: true, urgentTrim: false });
      assert.equal(jobBoardAutoFillStep({ autoFill: room.autoFill, visibleCards: 30, reserve: 0, stopped: true, now: T + 3 }).autoFill, null);
      // A malformed saved state is no refill.
      assert.equal(jobBoardAutoFillStep({ autoFill: { sawRoom: true }, visibleCards: 2, reserve: 1 }).holdReserve, true);
    },
  },
  {
    name: 'job board reserve: comes in by itself unless the build that held it could not read the grouping on screen',
    run() {
      // Nothing held: nothing to bring in.
      assert.equal(jobBoardReserveComesIn({ reserve: 0 }), false);
      assert.equal(jobBoardReserveComesIn(), false);
      // Held by an older build (no mark): the next automatic rebuild adds them to the shown grouping.
      assert.equal(jobBoardReserveComesIn({ reserve: 4 }), true);
      assert.equal(jobBoardReserveComesIn({ reserve: 4, unreadable: null }), true);
      // Held because the grouping could not be read: waits for the person, or the rebuild would hold them again.
      assert.equal(jobBoardReserveComesIn({ reserve: 4, unreadable: true }), false);
      // An emptied Board has no card to move, so it comes in either way.
      assert.equal(jobBoardReserveComesIn({ reserve: 4, unreadable: true, refilling: true }), true);
      assert.equal(jobBoardReserveComesIn({ reserve: 0, refilling: true }), false);
    },
  },
  {
    name: 'board stream rules: status lines are shown in the Board\'s own words, and only a recent one means "searching now"',
    run() {
      const at = NOW - 60_000;
      assert.deepEqual(describeJobBoardStreamStatus(null), {
        label: 'No listings yet', detail: 'Nothing has arrived from this Job Search yet. Start it from its own card.', active: false,
      });
      const progress = describeJobBoardStreamStatus({ code: 'source-progress', sourceId: 'glassdoor', queryIndex: 2, queryTotal: 10, page: 17, sent: 721, at }, { now: NOW });
      assert.deepEqual(progress, { label: 'Glassdoor: query 3 of 10, page 17', detail: 'Glassdoor has sent 721 listing(s) in this run so far.', active: true });
      assert.equal(describeJobBoardStreamStatus({ code: 'source-stopped', sourceId: 'indeed', at }, { now: NOW }).label, 'Indeed stopped');
      assert.equal(describeJobBoardStreamStatus({ code: 'source-finished', sourceId: 'newboard', at }, { now: NOW }).label, 'Newboard finished');
      assert.deepEqual([describeJobBoardStreamStatus({ code: 'run-finished', at }, { now: NOW }).active, describeJobBoardStreamStatus({ code: 'run-paused', at }, { now: NOW }).active], [false, false]);
      // A search that died mid-run leaves "reading" as its last word; that must not read as active for ever.
      const stale = describeJobBoardStreamStatus({ code: 'source-progress', sourceId: 'glassdoor', queryIndex: 0, page: 1, at: NOW - JOB_BOARD_STREAM_ACTIVE_STATUS_MAX_AGE_MS - 1 }, { now: NOW });
      assert.equal(stale.active, false);
      // Text from the stream is never shown: an unknown code gets the Board's own sentence.
      const unknown = describeJobBoardStreamStatus({ code: 'do-something', label: 'Injected text', at }, { now: NOW });
      assert.equal(unknown.label, 'Search status unknown');
      assert.equal(jobBoardStreamRunId('search-1'), 'stream:search-1');
      assert.equal(jobBoardStreamRunId(''), null);
      assert.deepEqual([isJobBoardStreamRunId('stream:search-1'), isJobBoardStreamRunId('search-1-1795'), isJobBoardStreamRunId(null)], [true, false, false]);
    },
  },
  {
    name: 'board stream rules: intake runs at once through a backlog and the Board rebuilds on its own, spaced out while a search is sending',
    run() {
      assert.equal(nextJobBoardIntakeDelayMs({ done: false }), 250);
      assert.equal(nextJobBoardIntakeDelayMs({ done: true }), 15_000);
      assert.deepEqual([1, 2, 3, 20].map(failures => nextJobBoardIntakeDelayMs({ done: true, failures })), [30_000, 60_000, 120_000, 15 * 60 * 1000]);
      // Nothing new, or the Board cannot build right now: no rebuild is planned.
      assert.equal(jobBoardRebuildDelayMs({ behind: false, canBuild: true, now: NOW }), null);
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: false, now: NOW }), null);
      // The search has stopped sending: catch up after a short quiet period.
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, streamActive: false, lastBuildEndedAt: NOW - 1000, now: NOW }), JOB_BOARD_REBUILD_SETTLE_MS);
      // Still sending: the first build is prompt, later ones keep their distance.
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, streamActive: true, lastBuildEndedAt: 0, now: NOW }), JOB_BOARD_REBUILD_SETTLE_MS);
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, streamActive: true, lastBuildEndedAt: NOW - 10_000, now: NOW }), JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS - 10_000);
      // A listing scored while others are still being judged reaches the Board within a minute, not after a five-minute wait.
      assert.ok(JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS <= 60_000 && JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS > JOB_BOARD_REBUILD_SETTLE_MS);
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, streamActive: true, lastBuildEndedAt: NOW - JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS - 1, now: NOW }), JOB_BOARD_REBUILD_SETTLE_MS);
      // A build that keeps failing waits longer each time rather than repeating at once.
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, failures: 1, lastBuildEndedAt: NOW, now: NOW }), 60_000);
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, failures: 3, lastBuildEndedAt: NOW, now: NOW }), 240_000);
      assert.equal(jobBoardRebuildDelayMs({ behind: true, canBuild: true, failures: 30, lastBuildEndedAt: NOW, now: NOW }), 15 * 60 * 1000);
    },
  },
  {
    name: 'job board hidden-only rebuild: only a change in the below-70 part of the fingerprints skips the Combine',
    run() {
      assert.equal(stripHiddenFingerprintSuffix('7:164:2033685575.h6891:abc123'), '7:164:2033685575');
      assert.equal(stripHiddenFingerprintSuffix('7:164:2033685575'), '7:164:2033685575');
      assert.equal(stripHiddenFingerprintSuffix(undefined), '');
      const base = { savedCardsSignature: 'hub|7:164:2033685575', liveCardsSignature: 'hub|7:164:2033685575', savedSignature: 'hub|7:164:2033685575.h6886:aa', liveSignature: 'hub|7:164:2033685575.h6891:bb' };
      assert.equal(jobBoardBehindOnlyHidden(base), true);
      // A scored row changed: a real Combine must run.
      assert.equal(jobBoardBehindOnlyHidden({ ...base, liveCardsSignature: 'hub|7:165:1111111111', liveSignature: 'hub|7:165:1111111111.h6891:bb' }), false);
      // Saved before cards signatures existed: one normal Combine saves it.
      assert.equal(jobBoardBehindOnlyHidden({ ...base, savedCardsSignature: null }), false);
      assert.equal(jobBoardBehindOnlyHidden({ ...base, savedCardsSignature: '' }), false);
      // Nothing differs at all: not behind.
      assert.equal(jobBoardBehindOnlyHidden({ ...base, liveSignature: base.savedSignature }), false);
    },
  },
];
