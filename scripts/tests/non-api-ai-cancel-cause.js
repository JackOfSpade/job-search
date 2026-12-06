import nodeAssert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { abortNodeTasksAndWait, cancellationError, handleSafe } from '../../shared/electron/ipc/ipcUtils.js';
import { CANCEL_CAUSE_LABELS } from '../../shared/electron/ipc/jobs/analysisStore.js';
import { SAFE_NON_API_AI_CANCEL_CAUSES, __allowDurableTaskIdsForTests, _resetNonApiAiHandoffLifecycle, getNonApiAiHandoffLifecycleSnapshot } from '../../shared/electron/ipc/nonApiAi.js';
import {
  buildNonApiAiHandoffLifecycleMarkdown,
  ipcMain,
  registerNonApiAiHandlers,
  requestNonApiAi,
} from '../test-dependencies.js';

// Synthetic task ids are not in the real task list; keep their durable steps
// like a production task so each probe handoff behaves exactly like a real one.
__allowDurableTaskIdsForTests(['test-cancel-cause-official', 'test-cancel-cause-unknown', 'test-cancel-cause-node-deleted', 'test-cancel-cause-user-stopped']);

/**
 * Leave one local handoff pending on `nodeId`, then cancel it with the exact
 * sentinel main builds for a card's Cancel — `cancellationError('Node deleted',
 * cause)`. The message is the same for a deleted card and a plain Cancel, so
 * the recorded cause has to come from the label, which is what the bug report
 * reads. Returns the lifecycle aggregate and the rendered report line.
 */
async function cancelPendingHandoff({ cause, nodeId, windowId, task }) {
  ipcMain.__clearInvokeHandlers();
  registerNonApiAiHandlers();
  _resetNonApiAiHandoffLifecycle();
  const sent = [];
  const sender = new EventEmitter();
  sender.id = windowId;
  sender.isDestroyed = () => false;
  sender.send = (channel, payload) => sent.push({ channel, payload });
  const channel = `${nodeId}-probe`;
  handleSafe(channel, async (_event, _args, signal) => ({
    result: await requestNonApiAi({
      prompt: 'SYNTHETIC cancel-cause label probe',
      task,
      responseSchema: { type: 'object', required: ['result'], properties: { result: { type: 'string' } } },
      signal,
    }),
  }));
  try {
    const running = ipcMain.__getInvokeHandler(channel)({ sender }, { nodeId });
    let request = null;
    for (let attempt = 0; attempt < 200 && !request; attempt += 1) {
      request = sent.find(item => item.channel === 'non-api-ai-request')?.payload || null;
      if (!request) await new Promise(resolve => setTimeout(resolve, 5));
    }
    nodeAssert.ok(request?.requestId, 'the probe leaves one handoff pending for the person');
    const reason = cause === undefined ? cancellationError('Node deleted') : cancellationError('Node deleted', cause);
    const abort = await abortNodeTasksAndWait(nodeId, sender, reason, 5_000);
    const outcome = await running;
    nodeAssert.equal(abort.abortedCount, 1, 'the pending handoff was the one task cancelled');
    nodeAssert.equal(outcome?.success, false, 'the cancelled handoff never reports success');
    return {
      snapshot: getNonApiAiHandoffLifecycleSnapshot({ windowId }),
      markdown: buildNonApiAiHandoffLifecycleMarkdown(new Set(), windowId),
    };
  } finally {
    ipcMain.removeHandler?.(channel);
  }
}

export default [
  {
    name: 'non-API AI: a card official-posting Cancel records official-posting-cancelled, never node-deleted',
    run: async () => {
      const { snapshot, markdown } = await cancelPendingHandoff({
        cause: 'official-posting-cancelled',
        nodeId: 'cancel-cause-official-node',
        windowId: 9_401,
        task: 'test-cancel-cause-official',
      });
      const cancelledByCause = snapshot.aggregate.cancelledByCause;
      nodeAssert.equal(cancelledByCause['official-posting-cancelled'], 1,
        'the supplied card cause is the one counted for the settled handoff');
      nodeAssert.equal(cancelledByCause['node-deleted'], 0,
        'no card was deleted, so nothing is attributed to a deleted node');
      nodeAssert.equal(cancelledByCause.unknown, 0, 'a recognised cause is never demoted to unknown');
      // The report line is what a bug report shows the person, so pin the
      // rendered cause as well as the counter.
      nodeAssert.match(markdown, /\*\*cancelled\(official-posting-cancelled\)\*\* in /u,
        'the receipt names the card cancel');
      nodeAssert.match(markdown, /official-posting-cancelled=1/u, 'the aggregate lists the card cancel count');
    },
  },
  {
    name: 'non-API AI: an unrecognised supplied cancel cause settles as unknown rather than a deleted node',
    run: async () => {
      const { snapshot, markdown } = await cancelPendingHandoff({
        cause: 'some-new-cause',
        nodeId: 'cancel-cause-unrecognised-node',
        windowId: 9_402,
        task: 'test-cancel-cause-unknown',
      });
      const cancelledByCause = snapshot.aggregate.cancelledByCause;
      nodeAssert.equal(cancelledByCause.unknown, 1,
        'a cause label outside the frozen safe set is recorded as unknown');
      nodeAssert.equal(cancelledByCause['node-deleted'], 0,
        'the Node deleted sentinel message alone never means a card was deleted');
      nodeAssert.equal(cancelledByCause['official-posting-cancelled'], 0,
        'another task\'s label is not invented for this one');
      nodeAssert.match(markdown, /\*\*cancelled\(unknown\)\*\* in /u, 'the receipt names the unknown cause');
    },
  },
  {
    name: 'non-API AI: a genuine deletion with no supplied cause still records node-deleted',
    run: async () => {
      const { snapshot, markdown } = await cancelPendingHandoff({
        nodeId: 'cancel-cause-no-label-node',
        windowId: 9_403,
        task: 'test-cancel-cause-node-deleted',
      });
      const cancelledByCause = snapshot.aggregate.cancelledByCause;
      nodeAssert.equal(cancelledByCause['node-deleted'], 1,
        'the Node deleted sentinel still infers a deleted node when nothing named the cause');
      nodeAssert.equal(cancelledByCause.unknown, 0, 'an inferable deletion is not left unexplained');
      nodeAssert.match(markdown, /\*\*cancelled\(node-deleted\)\*\* in /u, 'the receipt names the deleted node');
    },
  },
  {
    name: 'non-API AI: a Job Search Stop records user-stopped, never unknown',
    run: async () => {
      const { snapshot, markdown } = await cancelPendingHandoff({
        cause: 'user-stopped',
        nodeId: 'cancel-cause-user-stopped-node',
        windowId: 9_404,
        task: 'test-cancel-cause-user-stopped',
      });
      const cancelledByCause = snapshot.aggregate.cancelledByCause;
      nodeAssert.equal(cancelledByCause['user-stopped'], 1, 'the Stop is the cause counted for the handoff');
      nodeAssert.equal(cancelledByCause.unknown, 0, 'a search-run Stop is never demoted to unknown');
      nodeAssert.equal(cancelledByCause['node-deleted'], 0, 'no card was deleted');
      nodeAssert.match(markdown, /\*\*cancelled\(user-stopped\)\*\* in /u, 'the receipt names the Stop');
      nodeAssert.match(markdown, /user-stopped=1/u, 'the aggregate lists the Stop count');
    },
  },
  {
    name: 'non-API AI: every search-run cancel cause label is a recognised handoff cancel cause',
    run: () => {
      const missing = Object.keys(CANCEL_CAUSE_LABELS).filter(cause => !SAFE_NON_API_AI_CANCEL_CAUSES.includes(cause));
      nodeAssert.deepEqual(missing, [],
        'a cause in CANCEL_CAUSE_LABELS must also be in SAFE_NON_API_AI_CANCEL_CAUSES, or its handoffs are counted as unknown');
    },
  },
];
