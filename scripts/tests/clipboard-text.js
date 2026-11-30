import assert from 'node:assert/strict';
import { writeClipboardText } from '../../shared/electron/ipc/clipboardText.js';
import { copyText } from '../../shared/src/utils/copyText.js';

function fakeClipboard() {
  const writes = [];
  return { writes, writeText(text) { writes.push(text); } };
}

function fakeNavigator({ fail = null } = {}) {
  const writes = [];
  return {
    writes,
    async writeText(text) {
      if (fail) throw new Error(fail);
      writes.push(text);
    },
  };
}

export default [{
  name: 'writeClipboardText writes a string through the injected clipboard',
  run() {
    const clipboard = fakeClipboard();
    assert.deepEqual(writeClipboardText(clipboard, 'hello'), { success: true });
    assert.deepEqual(clipboard.writes, ['hello']);
  },
}, {
  name: 'writeClipboardText rejects non-strings without touching the clipboard',
  run() {
    const clipboard = fakeClipboard();
    for (const value of [undefined, null, 5, {}, ['a']]) {
      const result = writeClipboardText(clipboard, value);
      assert.equal(result.success, false);
      assert.equal(typeof result.error, 'string');
    }
    assert.deepEqual(clipboard.writes, []);
  },
}, {
  name: 'writeClipboardText rejects strings over 50 MB and accepts exactly 50 MB',
  run() {
    const clipboard = fakeClipboard();
    const limit = 50 * 1024 * 1024;
    const over = writeClipboardText(clipboard, 'a'.repeat(limit + 1));
    assert.equal(over.success, false);
    assert.equal(clipboard.writes.length, 0);
    assert.deepEqual(writeClipboardText(clipboard, 'a'.repeat(limit)), { success: true });
    assert.equal(clipboard.writes.length, 1);
  },
}, {
  name: 'writeClipboardText reports a throwing clipboard as success:false',
  run() {
    const clipboard = { writeText() { throw new Error('clipboard busy'); } };
    assert.deepEqual(writeClipboardText(clipboard, 'x'), { success: false, error: 'clipboard busy' });
  },
}, {
  name: 'copyText uses electronAPI first and leaves navigator untouched on success',
  async run() {
    const calls = [];
    const electronAPI = { async writeClipboardText(text) { calls.push(text); return { success: true }; } };
    const nav = fakeNavigator();
    const result = await copyText('abc', { electronAPI, navigatorClipboard: nav });
    assert.equal(result, undefined);
    assert.deepEqual(calls, ['abc']);
    assert.deepEqual(nav.writes, []);
  },
}, {
  name: 'copyText falls back to navigator when electronAPI is missing',
  async run() {
    const nav = fakeNavigator();
    await copyText('abc', { electronAPI: undefined, navigatorClipboard: nav });
    assert.deepEqual(nav.writes, ['abc']);
  },
}, {
  name: 'copyText falls back to navigator when electronAPI returns success:false',
  async run() {
    const nav = fakeNavigator();
    const electronAPI = { async writeClipboardText() { return { success: false, error: 'nope' }; } };
    await copyText('abc', { electronAPI, navigatorClipboard: nav });
    assert.deepEqual(nav.writes, ['abc']);
  },
}, {
  name: 'copyText falls back to navigator when electronAPI throws',
  async run() {
    const nav = fakeNavigator();
    const electronAPI = { async writeClipboardText() { throw new Error('ipc down'); } };
    await copyText('abc', { electronAPI, navigatorClipboard: nav });
    assert.deepEqual(nav.writes, ['abc']);
  },
}, {
  name: 'copyText throws naming both reasons when both paths fail',
  async run() {
    const electronAPI = { async writeClipboardText() { return { success: false, error: 'main refused' }; } };
    const nav = fakeNavigator({ fail: 'Document is not focused' });
    await assert.rejects(
      copyText('abc', { electronAPI, navigatorClipboard: nav }),
      (error) => error instanceof Error
        && error.message.includes('main refused')
        && error.message.includes('Document is not focused'),
    );
  },
}];
