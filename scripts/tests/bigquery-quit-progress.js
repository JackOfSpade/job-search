// The quit's "Saving to BigQuery" progress: the per-store tracker fed by the
// outbox's batch events (shared/electron/bigquery/bigQueryReleaseProgress.js)
// and the small window that shows it (shared/electron/quitSavingWindow.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bigQueryFlushCannotProceed, buildBigQueryRow, configureBigQueryOutbox, enqueueBigQueryRows, flushBigQueryOutbox, onBigQueryOutboxBatch } from '../../shared/electron/bigquery/bigQueryOutbox.js';
import { bigQueryReleaseEntryId, bigQueryStoreLabel, createBigQueryReleaseProgress } from '../../shared/electron/bigquery/bigQueryReleaseProgress.js';
import {
  QUIT_SAVING_TITLE, SAVING_PAGE_SCRIPT, createQuitSavingWindow, formatBytes, savingDetailText, savingPageHtml, savingStatusText, savingView,
} from '../../shared/electron/quitSavingWindow.js';

const row = (key, bytes = 100) => ({ key, bytes });

// A minimal DOM, enough for the page's render function.
function fakeDocument() {
  const make = tag => ({
    tag, className: '', textContent: '', style: {}, children: [],
    get firstChild() { return this.children[0] || null; },
    appendChild(child) { this.children.push(child); return child; },
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1); return child; },
  });
  const byId = { 'overall-fill': make('div'), summary: make('div'), stores: make('ul') };
  return { byId, document: { getElementById: id => byId[id], createElement: make } };
}

export default [{
  name: 'quit progress: rows count as sent only when their own batch loads, then as confirmed',
  async run() {
    const snapshots = [];
    const progress = createBigQueryReleaseProgress({ onProgress: snapshot => snapshots.push(snapshot) });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bigquery-quit-progress-'));
    try {
      configureBigQueryOutbox({ root: dir, app: 'test' });
      progress.plan(['role-screen-verdicts', 'folder:infinite-canvas-shared/jobs-history']);
      assert.deepEqual(snapshots.at(-1).stores.map(store => [store.label, store.phase]), [['role-screen-verdicts', 'waiting'], ['jobs-history', 'waiting']]);
      const verdicts = progress.forStore('role-screen-verdicts');
      verdicts.phase('checking');
      const rows = [1, 2, 3].map(n => buildBigQueryRow('hot_records', { identity: { n }, recordedAt: '2026-11-27T00:00:00Z', columns: { store: 'role-screen-verdicts', text: 'x'.repeat(n * 10) } }));
      verdicts.expect(rows);
      let current = snapshots.at(-1).stores[0];
      assert.equal(current.phase, 'sending');
      assert.equal(current.rows, 3);
      assert.ok(current.bytes > 0);
      // Another table's rows in the same flush do not count for this store.
      enqueueBigQueryRows('hot_records', rows.slice(0, 2));
      enqueueBigQueryRows('records', [buildBigQueryRow('records', { identity: { other: 1 }, recordedAt: '2026-11-27T00:00:00Z', columns: {} })]);
      const loading = [];
      const stop = onBigQueryOutboxBatch(event => loading.push(event.phase));
      await flushBigQueryOutbox({ force: true, loader: { async load() { return { ok: true }; } } });
      stop();
      assert.ok(loading.includes('loading') && loading.includes('loaded'), 'each batch is reported as handed over and as loaded');
      current = snapshots.at(-1).stores[0];
      assert.equal(current.sentRows, 2, 'only its own two loaded rows');
      assert.equal(current.confirmedRows, 0);
      verdicts.confirm(new Set([rows[0].dedup_key, rows[1].dedup_key, 'unrelated']));
      current = snapshots.at(-1).stores[0];
      assert.equal(current.confirmedRows, 2);
      assert.ok(snapshots.at(-1).overall.fraction > 0 && snapshots.at(-1).overall.fraction < 0.5);
      progress.finish('role-screen-verdicts', { outcome: 'kept' });
      progress.finish('folder:infinite-canvas-shared/jobs-history', null);
      const last = snapshots.at(-1);
      assert.deepEqual(last.stores.map(store => [store.phase, store.outcome]), [['done', 'kept'], ['failed', null]]);
      assert.equal(last.overall.done, 2);
      assert.equal(last.overall.fraction, 1);
      progress.close();
      const before = snapshots.length;
      enqueueBigQueryRows('hot_records', rows.slice(2));
      await flushBigQueryOutbox({ force: true, loader: { async load() { return { ok: true }; } } });
      assert.equal(snapshots.length, before, 'no updates once the release is over');
    } finally {
      configureBigQueryOutbox({ root: null });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
}, {
  name: 'quit progress: a confirmed row counts as sent; a listener error never stops a release',
  async run() {
    const progress = createBigQueryReleaseProgress({ onProgress: () => { throw new Error('window gone'); } });
    progress.plan(['s']);
    const store = progress.forStore('s');
    store.expect([row('a', 10), row('b', 30), row('a', 10)]);
    store.confirm(['a']);
    const view = progress.snapshot().stores[0];
    assert.equal(view.rows, 2, 'a key is counted once');
    assert.equal(view.bytes, 40);
    assert.equal(view.sentRows, 1);
    assert.equal(view.sentBytes, 10);
    assert.equal(view.confirmedBytes, 10);
    progress.close();
    assert.equal(bigQueryStoreLabel('folder:infinite-canvas-shared/career-snapshot-store'), 'career-snapshot-store');
    assert.equal(bigQueryStoreLabel('board-listings'), 'board-listings');
  },
}, {
  name: 'quit progress: two Boards of one store are two entries; the first stays done while the second sends, and done never goes down',
  async run() {
    const snapshots = [];
    const progress = createBigQueryReleaseProgress({ onProgress: snapshot => snapshots.push(snapshot) });
    const boardA = { store: 'board-listings', scope: `job-board.board-listings.${'a'.repeat(24)}.0123abcd${'0'.repeat(16)}.jsonl` };
    const boardB = { store: 'board-listings', scope: `job-board.board-listings.${'a'.repeat(24)}.9876fedc${'0'.repeat(16)}.jsonl` };
    progress.plan([boardA, boardB, { store: 'folder:infinite-canvas-shared/jobs-history', scope: null }]);
    let last = snapshots.at(-1);
    assert.deepEqual(last.stores.map(store => store.label), ['board-listings · Board 0123abcd', 'board-listings · Board 9876fedc', 'jobs-history']);
    assert.deepEqual(last.stores.map(store => store.store), ['board-listings', 'board-listings', 'folder:infinite-canvas-shared/jobs-history'], 'the store name is unchanged');
    assert.equal(last.stores[2].id, 'folder:infinite-canvas-shared/jobs-history', 'an unscoped id is the store name');
    assert.equal(new Set(last.stores.map(store => store.id)).size, 3);
    const a = progress.forStore(boardA);
    a.phase('checking');
    a.expect([row('k1', 50), row('k2', 50)]);
    a.confirm(['k1', 'k2']);
    progress.finish(boardA, { outcome: 'pushed' });
    last = snapshots.at(-1);
    assert.equal(last.overall.done, 1);
    assert.ok(last.overall.fraction < 1, 'one Board of two (and a folder) finished is not the whole save');
    const b = progress.forStore(boardB);
    b.phase('checking');
    last = snapshots.at(-1);
    assert.deepEqual(last.stores.slice(0, 2).map(store => store.phase), ['done', 'checking'], 'the second Board does not move the first back');
    b.expect([row('k1', 70), row('k3', 30)]);
    last = snapshots.at(-1);
    assert.deepEqual(last.stores.slice(0, 2).map(store => [store.phase, store.rows, store.bytes]), [['done', 2, 100], ['sending', 2, 100]], 'rows are not merged across Boards');
    // A late report to a finished entry changes nothing.
    a.phase('sending'); a.expect([row('late', 10)]);
    progress.finish(boardA, null);
    assert.deepEqual([progress.snapshot().stores[0].phase, progress.snapshot().stores[0].outcome, progress.snapshot().stores[0].rows], ['done', 'pushed', 2]);
    progress.finish(bigQueryReleaseEntryId(boardB), null);
    progress.finish('folder:infinite-canvas-shared/jobs-history', { outcome: 'unchanged' });
    last = snapshots.at(-1);
    assert.deepEqual(last.stores.map(store => store.phase), ['done', 'failed', 'done']);
    assert.equal(last.overall.done, 3);
    assert.equal(last.overall.fraction, 1);
    for (let i = 1; i < snapshots.length; i += 1) assert.ok(snapshots[i].overall.done >= snapshots[i - 1].overall.done, 'overall.done never goes down');
    progress.close();
    // The window lists both Boards as their own rows.
    const view = savingView(last);
    assert.deepEqual(view.stores.map(store => store.label), ['board-listings · Board 0123abcd', 'board-listings · Board 9876fedc', 'jobs-history']);
    const { byId, document } = fakeDocument();
    const window = {};
    new Function('window', 'document', SAVING_PAGE_SCRIPT)(window, document);
    window.renderSaving(view);
    assert.equal(byId.stores.children.length, 3);
    // One Board alone, or a plain store name, keeps the old label.
    const single = createBigQueryReleaseProgress();
    single.plan([boardA, 'role-screen-verdicts']);
    assert.deepEqual(single.snapshot().stores.map(store => [store.id, store.label]), [[bigQueryReleaseEntryId(boardA), 'board-listings'], ['role-screen-verdicts', 'role-screen-verdicts']]);
    single.close();
  },
}, {
  name: 'saving window: worded per store, rows and bytes of the total, confirmed, and an overall bar',
  async run() {
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(1536), '1.5 KB');
    assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
    assert.equal(savingStatusText({ phase: 'sending' }), 'Sending');
    assert.equal(savingStatusText({ phase: 'done', outcome: 'pushed' }), 'Saved');
    assert.equal(savingStatusText({ phase: 'done', outcome: 'in-use' }), 'Still open in the other app');
    assert.match(savingStatusText({ phase: 'done', outcome: 'kept' }), /saved next time/);
    assert.match(savingStatusText({ phase: 'failed' }), /kept on this Mac/);
    const sending = { store: 'x', label: 'jobs-history', phase: 'sending', rows: 2000, bytes: 4 * 1024 * 1024, sendingRows: 500, sendingBytes: 1024, sentRows: 1000, sentBytes: 2 * 1024 * 1024, confirmedRows: 0, confirmedBytes: 0 };
    assert.equal(savingDetailText(sending), '1,000 of 2,000 rows · 2.0 MB of 4.0 MB sent (500 on the way) · 0 confirmed');
    const view = savingView({ stores: [sending, { ...sending, label: 'verdicts', phase: 'done', outcome: 'pushed', sendingRows: 0, sentRows: 2000, confirmedRows: 2000 }], overall: { stores: 2, done: 1, bytes: 8 * 1024 * 1024, sentBytes: 6 * 1024 * 1024, fraction: 0.7 } });
    assert.equal(view.title, QUIT_SAVING_TITLE);
    assert.equal(view.title, 'Saving to BigQuery');
    assert.equal(view.summary, '1 of 2 stores done · 6.0 MB of 8.0 MB sent');
    assert.equal(view.stores[0].fraction, 0.4);
    assert.equal(view.stores[1].fraction, 1);
    // The page renders it with text nodes only.
    const { byId, document } = fakeDocument();
    const window = {};
    new Function('window', 'document', SAVING_PAGE_SCRIPT)(window, document);
    window.renderSaving(view);
    assert.equal(byId['overall-fill'].style.width, '70.0%');
    assert.equal(byId.summary.textContent, view.summary);
    assert.equal(byId.stores.children.length, 2);
    assert.equal(byId.stores.children[0].children[0].children[0].textContent, 'jobs-history');
    window.renderSaving({ ...view, stores: view.stores.slice(1) });
    assert.equal(byId.stores.children.length, 1, 'each update redraws the list');
    const html = savingPageHtml(savingView({ stores: [{ ...sending, label: '</script><b>x' }], overall: { stores: 1 } }));
    assert.match(html, /<title>Saving to BigQuery<\/title>/);
    assert.equal(html.includes('</script><b>x'), false, 'a store name cannot close the script');
  },
}, {
  name: 'saving window: shown only when the release outlasts its delay, updates throttled to the latest, closed at the end',
  async run() {
    const timers = [];
    const setTimer = (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; };
    const clearTimer = (timer) => { if (timer) timer.cleared = true; };
    const runTimers = () => { for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn(); };
    const made = [];
    const createWindow = (options) => {
      const handlers = {};
      const win = {
        options, shownCount: 0, destroyed: false, url: null, scripts: [],
        isDestroyed() { return this.destroyed; },
        once(event, fn) { handlers[event] = fn; },
        show() { this.shownCount += 1; this.focused = true; },
        showInactive() { this.shownCount += 1; },
        destroy() { this.destroyed = true; },
        loadURL(url) { this.url = url; return Promise.resolve(); },
        webContents: { once(event, fn) { handlers[`wc:${event}`] = fn; }, executeJavaScript(code) { win.scripts.push(code); return Promise.resolve(); } },
        fire(event) { handlers[event]?.(); },
      };
      made.push(win);
      return win;
    };
    const snapshot = n => ({ stores: [{ store: 's', label: 's', phase: 'sending', rows: 10, bytes: 1000, sendingRows: 0, sendingBytes: 0, sentRows: n, sentBytes: n * 100, confirmedRows: 0, confirmedBytes: 0 }], overall: { stores: 1, done: 0, bytes: 1000, sentBytes: n * 100, fraction: n / 10 } });

    // A quick release: closed before the delay, no window ever.
    const quick = createQuitSavingWindow({ createWindow, setTimer, clearTimer });
    quick.update(snapshot(0));
    quick.close();
    runTimers();
    assert.equal(made.length, 0, 'nothing flashes on a quit with nothing to push');

    // A slow release that never finds rows to push (the plan, then long checks): no window.
    const idle = createQuitSavingWindow({ createWindow, setTimer, clearTimer });
    const checking = { stores: [{ store: 's', label: 's', phase: 'checking', rows: 0, bytes: 0, sendingRows: 0, sendingBytes: 0, sentRows: 0, sentBytes: 0, confirmedRows: 0, confirmedBytes: 0 }], overall: { stores: 1, done: 0, bytes: 0, sentBytes: 0, fraction: 0 } };
    idle.update(checking);
    idle.update({ ...checking, stores: [{ ...checking.stores[0], phase: 'done', outcome: 'unchanged' }] });
    assert.equal(timers.length, 0, 'no show timer without rows to push');
    runTimers();
    idle.close();
    assert.equal(made.length, 0, 'a slow quit with nothing to push shows nothing');

    const saving = createQuitSavingWindow({ createWindow, setTimer, clearTimer, showAfterMs: 300 });
    saving.update(snapshot(1));
    assert.equal(timers[0].ms, 300);
    runTimers();
    assert.equal(made.length, 1);
    const win = made[0];
    assert.equal(win.options.title, 'Saving to BigQuery');
    assert.equal(win.options.closable, false);
    assert.equal(win.options.alwaysOnTop, false, 'never floats above other apps during a long push');
    assert.equal(win.options.minimizable, true);
    assert.equal(win.options.webPreferences.nodeIntegration, false);
    assert.match(decodeURIComponent(win.url), /Saving to BigQuery/);
    win.fire('ready-to-show');
    assert.equal(win.shownCount, 1);
    assert.equal(win.focused, undefined, 'shown without taking focus');
    saving.update(snapshot(2));
    assert.equal(win.scripts.length, 0, 'no update before the page loaded');
    win.fire('wc:did-finish-load');
    saving.update(snapshot(3));
    saving.update(snapshot(4));
    runTimers();
    assert.equal(win.scripts.length, 1, 'updates are coalesced');
    assert.match(win.scripts[0], /"fraction":0\.4/, 'the latest snapshot is shown');
    saving.update(snapshot(5));
    saving.close();
    runTimers();
    assert.equal(win.scripts.length, 1, 'nothing is sent after close');
    assert.equal(win.destroyed, true);
    saving.update(snapshot(6));
    assert.equal(made.length, 1, 'a closed window never reopens');
  },
}, {
  name: 'quit: the release runs under the saving window in main.js, with no 20 s cap left',
  async run() {
    const main = fs.readFileSync(path.resolve('shared/electron/main.js'), 'utf8');
    assert.match(main, /const saving = createQuitSavingWindow\(\{[\s\S]*?await releaseBigQueryFolders\(\{[\s\S]*?onProgress: saving\.update[\s\S]*?\} finally \{ saving\.close\(\); \}/);
    const store = fs.readFileSync(path.resolve('shared/electron/bigquery/bigQueryFolderStore.js'), 'utf8');
    assert.match(store, /export async function releaseBigQueryFolders\(\{ budgetMs = Infinity,/);
    // With no short cap, a flush that can never load stops the retry loop instead of waiting out the backstop.
    assert.equal(bigQueryFlushCannotProceed({ skipped: 'not-configured' }), true);
    assert.equal(bigQueryFlushCannotProceed({ skipped: 'no-loader' }), true);
    assert.equal(bigQueryFlushCannotProceed({ skipped: 'another-flush-running' }), false, 'another app flushing: worth waiting for');
    assert.equal(bigQueryFlushCannotProceed(await flushBigQueryOutbox({ force: true, loader: {} })), true);
    const gate = fs.readFileSync(path.resolve('shared/electron/quitWorkGate.js'), 'utf8');
    assert.doesNotMatch(gate, /maxBudgetMs/, 'the 20 s ceiling on the release budget is gone');
  },
}];
