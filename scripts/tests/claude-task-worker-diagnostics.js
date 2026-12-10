import assert from 'node:assert/strict';
import { claudeTaskWaitLogLines, claudeTaskWorkerDiagnosticsMarkdown } from '../../shared/electron/ipc/claudeTaskWorkerDiagnostics.js';
import { claudeTaskWorkerDiagnostics } from '../../shared/electron/ipc/claudeTaskWorker.js';
import { reportCorrelationDigest } from '../../shared/electron/ipc/bugReport/helpers.js';
import { generateMarkdown } from '../../shared/electron/ipc/bugReport.js';
import { applyBugReportCode } from '../../shared/src/utils/bugReportCodes.js';

const HEADING = '## Claude Task Worker (CLAUDEWORK)';
const NOW = 1_800_000_000_000;
const BOARD = 'b70e8242-0000-4000-8000-000000000001';
const SENTINEL = 'PRIVATE-SENTINEL site:example.com /Users/me/secret';

/** The state report 2026-12-08 could not show: three scoring calls unanswered for 18 minutes. */
function snapshot(overrides = {}) {
  return {
    started: true,
    concurrency: 4,
    taskIds: ['job-scoring', 'job-preference-evaluation'],
    status: { running: 2, retrying: 1, paused: false, pauseCode: null },
    held: [],
    queue: { pending: 4, offered: 3, excluded: { ending: 0, settling: 0, cooldown: 0, person_editing: 1, task_not_allowed: 0 }, retryAfterMs: 0 },
    activity: {
      tasks: {
        a: { state: 'running', phase: 'thinking', task: 'job-scoring', nodeId: BOARD, model: 'opus', effort: 'low',
          firstStartedAt: NOW - 18 * 60_000, phaseStartedAt: NOW - 17 * 60_000, lastActivityAt: NOW - 16 * 60_000, round: 1, rejections: 0,
          target: SENTINEL, tool: SENTINEL, steps: [{ at: NOW, label: SENTINEL }] },
        b: { state: 'running', phase: 'writing', task: 'job-scoring', nodeId: BOARD, model: 'opus', effort: 'low',
          firstStartedAt: NOW - 40_000, phaseStartedAt: NOW - 5_000, lastActivityAt: NOW - 1_000, round: 2, rejections: 1 },
        c: { state: 'retrying', phase: 'starting', task: 'job-preference-evaluation', nodeId: BOARD, model: 'opus', effort: 'low',
          firstStartedAt: NOW - 9 * 60_000, phaseStartedAt: NOW - 20_000, round: 1,
          failure: { code: 'CLAUDE_STALLED', label: SENTINEL, attempts: 1, retryAt: NOW + 10_000 } },
        d: { state: 'queued', phase: 'starting', task: SENTINEL, nodeId: null, firstStartedAt: NOW - 3_000, phaseStartedAt: NOW - 3_000 },
      },
    },
    ...overrides,
  };
}

export default [
  {
    name: 'claude worker diagnostics: each unanswered call shows its state, ages and the time since Claude last sent anything',
    run() {
      const report = claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: snapshot() });
      assert.ok(report.includes(HEADING));
      assert.ok(report.includes('- Worker: 2 call(s) running of 4 at once · 1 request(s) with a failed attempt · not paused by a usage limit.'), report);
      assert.ok(report.includes('- Handoffs: 4 pending in this process · 3 offered to the worker · not offered: person_editing=1.'), report);
      assert.ok(report.includes('- Held by Pause (no new call starts for these until Resume): none.'), report);
      const rows = report.split('\n').filter(line => line.startsWith('  - task'));
      assert.equal(rows.length, 4);
      const digest = reportCorrelationDigest(BOARD);
      // The stalled one: running, but silent for 16 minutes.
      assert.ok(rows[0].includes('task `job-scoring`') && rows[0].includes(`node \`${digest}\``) && rows[0].includes('**running** (thinking)')
        && rows[0].includes('opus low') && rows[0].includes('first seen 18m00s ago') && rows[0].includes('last heard from Claude 16m00s ago ⚠️ silent'), rows[0]);
      // A healthy one is not marked.
      assert.ok(rows[1].includes('last heard from Claude 1s ago') && !rows[1].includes('silent') && rows[1].includes('attempt 2') && rows[1].includes('1 rejected answer(s)'), rows[1]);
      assert.ok(rows[2].includes('**retrying**') && rows[2].includes('last attempt failed CLAUDE_STALLED (1 so far) · next try in 10s'), rows[2]);
      // A task id outside the worker's list is never printed.
      assert.ok(rows[3].includes('task `other`') && rows[3].includes('**queued**'), rows[3]);
      assert.ok(!report.includes('PRIVATE-SENTINEL') && !report.includes('example.com') && !report.includes('/Users/'), 'no target, step label, failure label or unlisted task id is exported');
      assert.ok(!report.includes(BOARD), 'node ids are digests only');
    },
  },
  {
    name: 'claude worker diagnostics: the Worker line names the Pause & save hold apart from the usage-limit pause',
    run() {
      const report = claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: snapshot({ held: ['all'] }) });
      const worker = report.split('\n').find(line => line.startsWith('- Worker:'));
      // The app the person paused must not read as plain "not paused".
      assert.ok(worker.endsWith('· not paused by a usage limit · held by Pause & save (whole app).'), worker);
      assert.ok(report.includes('everything in this app (Pause & save)'), report);
    },
  },
  {
    name: 'claude worker diagnostics: a Pause hold, a worker pause and a call nothing was heard from are named',
    run() {
      const held = claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: snapshot({
        held: [`node:${BOARD}`, 'application:job-77', 'bogus'],
        status: { running: 0, retrying: 0, paused: true, pauseCode: 'CLAUDE_USAGE_LIMIT' },
        queue: { pending: 1, offered: 1, excluded: {}, retryAfterMs: 42_000 },
        activity: { tasks: { a: { state: 'queued', task: 'job-scoring', nodeId: BOARD, firstStartedAt: NOW - 600_000, phaseStartedAt: NOW - 600_000 } } },
      }) });
      const digest = reportCorrelationDigest(BOARD);
      assert.ok(held.includes('paused by a usage limit (CLAUDE_USAGE_LIMIT)'), held);
      assert.ok(!held.includes('held by Pause & save (whole app)'), 'a node hold is not the whole-app hold');
      assert.ok(held.includes(`node \`${digest}\`, application \``) && held.includes('3 key(s) in all'), held);
      assert.ok(held.includes(`node \`${digest}\` (held by Pause) · **queued**`), held);
      assert.ok(held.includes('not offered: none · earliest cooldown ends in 42s.'), held);
      assert.ok(!held.includes('job-77') && !held.includes('bogus'));

      const fresh = claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: snapshot({
        activity: { tasks: { a: { state: 'running', phase: 'starting', task: 'job-scoring', firstStartedAt: NOW - 5_000, phaseStartedAt: NOW - 5_000, lastActivityAt: null,
          apiRetry: { attempt: 2, maxRetries: 10, status: 529 } } } },
      }) });
      assert.ok(fresh.includes('nothing heard from Claude yet in this attempt') && fresh.includes('Claude service retry 2 of 10 (HTTP 529)'), fresh);

      // Nothing is asserted that is not known.
      assert.ok(claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: null }).includes('- The worker is not running in this process.'));
      assert.ok(claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: { started: false } }).includes('- The worker is not running in this process.'));
      const bare = claudeTaskWorkerDiagnosticsMarkdown({ now: NOW, snapshot: { started: true } });
      assert.ok(bare.includes('- Worker: ? call(s) running of ? at once') && bare.includes('- Handoffs: the pending list could not be read.')
        && bare.includes('- No unanswered call is known to the worker.'), bare);
    },
  },
  {
    name: 'claude worker diagnostics: included in FULL and CLAUDEWORK reports only, and safe without a worker',
    run() {
      assert.deepEqual(claudeTaskWorkerDiagnostics(), { started: false }, 'no worker is started in tests');
      const payload = { nodes: [], edges: [], drawings: [], eventLogs: [], description: 'Synthetic worker check' };
      for (const filterCode of ['FULL', 'CLAUDEWORK']) {
        const report = generateMarkdown({ ...payload, filterCode }).markdown;
        assert.ok(report.includes(HEADING) && report.includes('- The worker is not running in this process.'), `${filterCode} includes the worker section`);
      }
      assert.ok(!generateMarkdown({ ...payload, filterCode: 'APPOUTPUT' }).markdown.includes(HEADING), 'unrelated narrow reports omit the section');
      assert.ok(applyBugReportCode([], {}, 'CLAUDEWORK').matchedCodes.includes('CLAUDEWORK'), 'CLAUDEWORK is a recognized filter');
    },
  },
  {
    name: 'claude worker wait log: a call still unanswered leaves a line at 3 minutes, then 6, 12, 24; a withheld handoff likewise; nothing private',
    run() {
      const memory = new Map();
      const digest = reportCorrelationDigest(BOARD);
      // First look: the 18-minute call and the 9-minute one are past three minutes; the young ones are not.
      const first = claudeTaskWaitLogLines({ now: NOW, snapshot: snapshot(), memory });
      assert.equal(first.length, 2, first.join('\n'));
      assert.equal(first[0], `[Claude tasks] still unanswered: task job-scoring · node ${digest} · running (thinking) · opus low · first seen 18m00s ago · in this phase 17m00s · `
        + 'last heard from Claude 16m00s ago silent · attempt 1 · worker 2/4 running');
      assert.ok(first[1].includes('task job-preference-evaluation') && first[1].includes('retrying') && first[1].includes('last attempt failed CLAUDE_STALLED (1 so far) · next try in 10s'), first[1]);
      // The same minute again: each call has said its line for this wait (one line, though 18 minutes is past three marks).
      assert.deepEqual(claudeTaskWaitLogLines({ now: NOW, snapshot: snapshot(), memory }), []);
      // The next marks: 24 minutes for the first call, 12 for the second.
      assert.deepEqual(claudeTaskWaitLogLines({ now: NOW + 2 * 60_000, snapshot: snapshot(), memory }), []);
      const twelve = claudeTaskWaitLogLines({ now: NOW + 3 * 60_000, snapshot: snapshot(), memory });
      // By then the two young calls have reached their 3-minute mark as well.
      assert.equal(twelve.length, 4, twelve.join('\n'));
      assert.ok(twelve[0].includes('first seen 3m40s ago') && twelve[1].includes('job-preference-evaluation') && twelve[1].includes('first seen 12m00s ago')
        && twelve[2].includes('task other') && twelve[3].includes('not offered'), twelve.join('\n'));
      assert.ok(!twelve.some(line => line.includes('first seen 21m')), 'the 18-minute call waits for 24');
      const later = claudeTaskWaitLogLines({ now: NOW + 6 * 60_000, snapshot: snapshot(), memory });
      assert.equal(later.filter(line => line.includes('first seen 24m00s ago')).length, 1);
      // A handoff the registry is not offering: timed from when it was first seen withheld.
      assert.ok(!first.some(line => line.includes('not offered')), 'not on first sight');
      const withheld = later.filter(line => line.includes('not offered'));
      assert.deepEqual(withheld, ['[Claude tasks] 1 pending handoff(s) not offered to the worker for 6m00s: person_editing · worker 2/4 running'], 'said at 3 minutes (above) and again at 6');
      assert.equal(twelve[3], '[Claude tasks] 1 pending handoff(s) not offered to the worker for 3m00s: person_editing · worker 2/4 running');
      // A held node and a paused worker are said on the line.
      const held = claudeTaskWaitLogLines({ now: NOW, memory: new Map(),
        snapshot: snapshot({ held: [`node:${BOARD}`], status: { running: 0, retrying: 0, paused: true, pauseCode: 'CLAUDE_USAGE_LIMIT' } }) });
      assert.ok(held[0].includes(`node ${digest} (held by Pause)`) && held[0].endsWith('worker 0/4 running, paused (CLAUDE_USAGE_LIMIT)'), held[0]);
      // An answered call is forgotten, so the same request id starts over.
      const answered = snapshot();
      delete answered.activity.tasks.a;
      claudeTaskWaitLogLines({ now: NOW, snapshot: answered, memory });
      assert.equal(memory.has('call:a'), false);
      const all = [...first, ...twelve, ...later, ...held].join('\n');
      assert.ok(!all.includes('PRIVATE-SENTINEL') && !all.includes('example.com') && !all.includes('/Users/') && !all.includes(BOARD), all);
      assert.deepEqual(claudeTaskWaitLogLines({ now: NOW, snapshot: { started: false }, memory }), []);
      assert.equal(memory.size, 0, 'no worker, nothing remembered');
    },
  },
];
