// A Solve that replaces or removes rows takes them off the Job Board: the
// Search side writes a `withdraw` record for each listing this run sent and no
// longer has; the Board drops that stream's row as 'withdrawn' (its card comes
// down), and a later send of the same listing brings it back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendJobListingStreamRecords, readJobListingStream, readJobListingStreamIndex } from '../../shared/electron/ipc/jobListingStream.js';
import { appendBoardListingRecords, boardListingStorePath, loadBoardListingState } from '../../apps/job-board/electron/ipc/jobs/boardListingStore.js';
import { applyWithdraw, runBoardIntakeStep } from '../../apps/job-board/electron/ipc/jobs/boardIntake.js';
import { boardShownRows } from '../../apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js';
import { sendListingsToStream } from '../../apps/job-search/electron/ipc/jobs/listingStreamEmitter.js';
import { nextPendingWithdraws, withdrawnSourceKeys, withdrawsToSend } from '../../apps/job-search/src/utils/jobSourceResolveMerge.js';
import { sourceJobKey } from '../../shared/src/utils/jobIdentity.js';

const CAREER = 'c'.repeat(64);
const T0 = Date.UTC(2026, 10, 29, 12, 0, 0);
const TEXT = 'Builds data pipelines and dashboards with the analytics team, owns SQL models end to end. '.repeat(6);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'listing-withdraw-'));
const job = (n, extra = {}) => ({
  title: `Analyst ${n}`, company: `Company ${n}`, location: 'Austin, TX', source: 'google',
  url: `https://example.com/jobs/${n}`, description: TEXT, ...extra,
});

function deps(streamRoot, storePath) {
  let clock = T0;
  return {
    readStream: (streamId, position, options) => readJobListingStream(streamRoot, streamId, position, options),
    loadSeen: async () => ({ dropSeen: () => ({ seen: [], applied: [] }) }),
    hasDescription: j => String(j.description || '').length >= 200,
    filterLanguage: jobs => jobs,
    evaluate: async ({ jobs }) => ({ accepted: jobs.map((j, index) => ({ index, job: j })), filtered: [], wrongRole: [] }),
    score: async ({ jobs }) => jobs.map(j => ({ ...j, matchScore: 90 })),
    save: records => appendBoardListingRecords(storePath, records, { now: (clock += 1) }),
  };
}

async function intakeToEnd(streamIds, streamRoot, storePath) {
  const d = deps(streamRoot, storePath);
  for (let step = 0; step < 10; step += 1) {
    const result = await runBoardIntakeStep({ streamIds, state: await loadBoardListingState(storePath), deps: d, careerSnapshotId: CAREER });
    if (result.done) return result;
  }
  throw new Error('intake did not reach the end of the stream');
}

const shownKeys = async storePath => boardShownRows(await loadBoardListingState(storePath)).rows.map(row => row.listingStreamKey).sort();

export default [
  {
    name: 'listing withdraw: the stream writes a withdraw only for a key this run sent, once, and a later send is a new listing',
    async run() {
      const dir = tempDir();
      try {
        const root = path.join(dir, 'streams');
        const run = { runId: 'run-1' };
        const a = job(1);
        const b = job(2);
        await sendListingsToStream({ root, streamId: 'coord', runId: 'run-1', jobs: [a, b], run });
        const first = await sendListingsToStream({ root, streamId: 'coord', runId: 'run-1', jobs: [], withdrawKeys: [sourceJobKey(a), 'never-sent', sourceJobKey(a)], withdrawReason: 'replaced', run });
        assert.equal(first.withdrawn, 1, 'only the key this run sent is withdrawn, and only once');
        const again = await sendListingsToStream({ root, streamId: 'coord', runId: 'run-1', jobs: [], withdrawKeys: [sourceJobKey(a)], run });
        assert.equal(again.withdrawn, undefined, 'a key already withdrawn is not withdrawn twice');
        // Through the send index, and through a full read: the same answer.
        for (const fullRead of [false, true]) {
          const resend = await sendListingsToStream({ root, streamId: 'coord', runId: 'run-1', jobs: [a], run, fullRead, now: () => T0 + (fullRead ? 2 : 1) });
          if (!fullRead) assert.equal(resend.listings, 1, 'a withdrawn listing sent again is new to the reader');
          else assert.equal(resend.listings, 0, 'and once sent again it is not sent a second time');
        }
        const read = await readJobListingStream(root, 'coord', null, { limit: 100 });
        const withdraws = read.records.filter(record => record.type === 'withdraw');
        assert.equal(withdraws.length, 1);
        assert.equal(withdraws[0].key, sourceJobKey(a));
        assert.equal(withdraws[0].reason, 'replaced');
        assert.equal(read.records.filter(record => record.type === 'listing' && record.key === sourceJobKey(a)).length, 2);
        assert.ok(await readJobListingStreamIndex(root, 'coord'), 'the send index stays usable with withdraw records in it');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'listing withdraw: the Board takes the card down, ignores another stream, and shows it again when it is sent back',
    async run() {
      const dir = tempDir();
      try {
        const streamRoot = path.join(dir, 'job-streams');
        const storePath = boardListingStorePath(path.join(dir, 'canvas.json'), 'board-1');
        await appendJobListingStreamRecords(streamRoot, 'coord', [
          { type: 'listing', key: 'k1', runId: 'r1', job: job(1) },
          { type: 'listing', key: 'k2', runId: 'r1', job: job(2) },
        ], { now: T0 });
        await intakeToEnd(['coord', 'other'], streamRoot, storePath);
        assert.deepEqual(await shownKeys(storePath), ['k1', 'k2']);

        // Another stream cannot take down a row it did not send.
        await appendJobListingStreamRecords(streamRoot, 'other', [{ type: 'withdraw', key: 'k2', runId: 'r9' }], { now: T0 + 1 });
        await appendJobListingStreamRecords(streamRoot, 'coord', [{ type: 'withdraw', key: 'k1', runId: 'r1', reason: 'removed' }], { now: T0 + 2 });
        const step = await runBoardIntakeStep({ streamIds: ['coord', 'other'], state: await loadBoardListingState(storePath), deps: deps(streamRoot, storePath), careerSnapshotId: CAREER });
        assert.equal(step.counts.withdrawn, 1, 'one row withdrawn: the other stream\'s withdraw changed nothing');
        assert.deepEqual(await shownKeys(storePath), ['k2']);
        const row = (await loadBoardListingState(storePath)).rows.get('k1');
        assert.equal(row.state, 'dropped');
        assert.equal(row.reason, 'withdrawn');
        assert.equal(row.mark, null);

        // Sent back by a later Solve: judged again and shown.
        await appendJobListingStreamRecords(streamRoot, 'coord', [{ type: 'listing', key: 'k1', runId: 'r1', job: job(1) }], { now: T0 + 3 });
        await intakeToEnd(['coord', 'other'], streamRoot, storePath);
        assert.deepEqual(await shownKeys(storePath), ['k1', 'k2']);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: 'listing withdraw: a shown, applied or deleted row keeps its reason, and member verdicts are withdrawn too',
    run() {
      assert.equal(applyWithdraw({ row: { key: 'k', streamId: 's', state: 'dropped', reason: 'applied' }, streamId: 's' }), null);
      assert.equal(applyWithdraw({ row: { key: 'k', streamId: 's', state: 'dropped', reason: 'withdrawn' }, streamId: 's' }), null, 'once is enough');
      assert.equal(applyWithdraw({ row: { key: 'k', streamId: 'other', state: 'scored', mark: 'm' }, streamId: 's' }), null);
      const result = applyWithdraw({
        row: {
          key: 'k', streamId: 's', runId: 'r', state: 'scored', mark: 'm', job: job(1),
          verdicts: { a: { state: 'scored', mark: 'm' }, b: { state: 'dropped', reason: 'seen', mark: 'm' } },
        },
        streamId: 's',
      });
      assert.equal(result.record.state, 'dropped');
      assert.equal(result.record.reason, 'withdrawn');
      assert.deepEqual(result.record.verdicts.a, { state: 'dropped', mark: null, reason: 'withdrawn' });
      assert.deepEqual(result.record.verdicts.b, { state: 'dropped', reason: 'seen', mark: 'm' }, 'a member that already saw it keeps that');
      assert.equal(result.record.job, undefined, 'a dropped row keeps no job');
    },
  },
  {
    name: 'listing withdraw: a replacing Solve withdraws the source rows it no longer lists, not rows it sends again or other sources',
    run() {
      const kept = job(1);
      const gone = job(2);
      const resent = job(3);
      const other = job(4, { source: 'linkedin' });
      const previous = [kept, gone, resent, other];
      const incoming = [{ ...resent }];
      const merged = [kept, other, ...incoming];
      assert.deepEqual(withdrawnSourceKeys(previous, merged, incoming, 'google'), [sourceJobKey(gone)]);
      assert.deepEqual(withdrawnSourceKeys(previous, previous, [], 'google'), [], 'nothing left the pending set');
    },
  },
  {
    name: 'listing withdraw: a withdraw whose send failed waits on the hub and goes with the next send, then clears',
    run() {
      // First send fails: its keys wait for this run.
      const first = withdrawsToSend(null, 'run-1', ['k1', 'k2'], 'replaced');
      assert.deepEqual(first.keys, ['k1', 'k2']);
      const waiting = nextPendingWithdraws(null, 'run-1', { failedReasons: first.reasons });
      assert.deepEqual(waiting, { runId: 'run-1', keys: { k1: 'replaced', k2: 'replaced' } });
      // The end-of-run send has no withdraws of its own and carries the waiting ones.
      const final = withdrawsToSend(waiting, 'run-1');
      assert.deepEqual(final.keys, ['k1', 'k2']);
      assert.equal(final.reason, 'replaced');
      // Another Solve's withdraw joins them, with its own reason.
      const mixed = withdrawsToSend(waiting, 'run-1', ['k3'], 'removed');
      assert.deepEqual(mixed.keys, ['k1', 'k2', 'k3']);
      assert.equal(mixed.reasons.k3, 'removed');
      // Success clears what was sent and keeps a key queued meanwhile.
      const later = { runId: 'run-1', keys: { ...waiting.keys, k4: 'removed' } };
      assert.deepEqual(nextPendingWithdraws(later, 'run-1', { sentKeys: final.keys }), { runId: 'run-1', keys: { k4: 'removed' } });
      assert.equal(nextPendingWithdraws(waiting, 'run-1', { sentKeys: final.keys }), null, 'nothing left to wait');
      // Another run never carries them.
      assert.deepEqual(withdrawsToSend(waiting, 'run-2').keys, []);
    },
  },
];
