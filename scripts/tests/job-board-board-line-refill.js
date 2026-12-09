import assert from 'node:assert/strict';
import { buildJobBoardDiagnostics } from '../../shared/electron/ipc/bugReport/jobsSnapshot.js';

/** The report's Board line for a lone Board with this saved data. */
function boardLine(data) {
  const report = buildJobBoardDiagnostics([{ id: 'refill-board', type: 'jobboard', data: { hubState: 'done', ...data } }], []);
  const line = report.split('\n').find(text => text.startsWith('- Board '));
  assert.ok(line, `the report must have a Board line, got:\n${report}`);
  return line;
}

export default [
  {
    name: 'job board report: the Board line says whether the Board is refilling and since when',
    run() {
      const realNow = Date.now;
      const now = 1_800_000_000_000;
      Date.now = () => now;
      try {
        const on = boardLine({ reserveJobCount: 3, autoFill: { since: now - 90_000, sawRoom: true } });
        assert.ok(on.includes('reserve=3 · refill=on (since 90s ago) · stale='), `refilling Board line, got: ${on}`);
        assert.ok(!on.includes('refill=off'));
        const off = boardLine({ reserveJobCount: 3 });
        assert.ok(off.includes('reserve=3 · refill=off · stale='), `plain Board line, got: ${off}`);
        // Held because the grouping on screen could not be read: said beside the count.
        assert.ok(boardLine({ reserveJobCount: 3, reserveUnreadable: true }).includes('reserve=3 (held: the grouping on screen could not be read) · refill=off · stale='));
        assert.ok(boardLine({ reserveJobCount: 0, reserveUnreadable: true }).includes('reserve=0 · refill=off'));
        // A malformed autoFill is not a refill.
        assert.ok(boardLine({ autoFill: { since: 'soon' } }).includes(' · refill=off'));
        assert.ok(boardLine({ autoFill: true }).includes(' · refill=off'));
        // A start time in the future never prints a negative age.
        assert.ok(boardLine({ autoFill: { since: now + 5000 } }).includes(' · refill=on (since 0s ago)'));
      } finally {
        Date.now = realNow;
      }
    },
  },
  {
    name: 'job board report: the Sources line says whether a cards signature is saved',
    run() {
      const report = (data) => buildJobBoardDiagnostics([{ id: 'sig-board', type: 'jobboard', data }], []);
      assert.ok(report({ combineSignature: 'a', combineCardsSignature: 'b' }).includes(' · combine-signature=present · cards-signature=present · '));
      assert.ok(report({ combineSignature: 'a' }).includes(' · combine-signature=present · cards-signature=absent · '));
    },
  },
];
