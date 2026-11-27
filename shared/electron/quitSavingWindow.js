/**
 * The small "Saving to BigQuery" window shown while the quit pushes the stores
 * kept only in BigQuery (releaseBigQueryFolders). It lists each store with its
 * rows and bytes sent of its total and how many BigQuery confirmed, under one
 * overall bar, and updates live from the release's progress snapshots
 * (bigquery/bigQueryReleaseProgress.js).
 *
 * It appears only when the release is still running `showAfterMs` after the
 * first store found rows to push, so a quit with nothing to push shows nothing
 * however long its checks take. It has no controls: the quit owns
 * the end. If the app is force-quit meanwhile, what was not confirmed stays on
 * disk and is pushed again after the next start, as before.
 */

export const QUIT_SAVING_TITLE = 'Saving to BigQuery';

const PHASE_TEXT = {
  waiting: 'Waiting',
  checking: 'Checking for changes',
  sending: 'Sending',
  confirming: 'Confirming',
};
const OUTCOME_TEXT = {
  pushed: 'Saved',
  unchanged: 'No changes',
  'in-use': 'Still open in the other app',
  kept: 'Kept on this Mac; saved next time',
};

/** The line shown beside a store's name. */
export function savingStatusText(store) {
  if (store.phase === 'failed') return 'Not saved; kept on this Mac, saved next time';
  if (store.phase === 'done') return OUTCOME_TEXT[store.outcome] || 'Done';
  return PHASE_TEXT[store.phase] || 'Working';
}

/** 1234567 -> '1.2 MB'. */
export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** The detail line of a store: rows and bytes sent of its total, and confirmed. */
export function savingDetailText(store) {
  if (!store.rows) return store.phase === 'done' || store.phase === 'failed' ? '' : 'No rows to send yet';
  const rows = n => Number(n).toLocaleString('en-US');
  const sending = store.sendingRows ? ` (${rows(store.sendingRows)} on the way)` : '';
  return `${rows(store.sentRows)} of ${rows(store.rows)} rows · ${formatBytes(store.sentBytes)} of ${formatBytes(store.bytes)} sent${sending} · ${rows(store.confirmedRows)} confirmed`;
}

/** A store's own bar: sent counts most, confirmation finishes it. */
export function storeFraction(store) {
  if (store.phase === 'done' || store.phase === 'failed') return 1;
  if (!store.bytes) return 0;
  return Math.min(1, 0.8 * (store.sentBytes / store.bytes) + 0.2 * (store.confirmedBytes / store.bytes));
}

/** Plain data the page renders (text already worded, so the page holds no rules). */
export function savingView(snapshot) {
  const stores = (snapshot?.stores || []).map(store => ({
    label: String(store.label || store.store || ''),
    status: savingStatusText(store),
    detail: savingDetailText(store),
    fraction: storeFraction(store),
    done: store.phase === 'done' || store.phase === 'failed',
    failed: store.phase === 'failed' || store.outcome === 'kept',
  }));
  const overall = snapshot?.overall || { stores: 0, done: 0, fraction: 0 };
  return {
    title: QUIT_SAVING_TITLE,
    fraction: Math.min(1, Math.max(0, Number(overall.fraction) || 0)),
    summary: `${overall.done || 0} of ${overall.stores || 0} stores done · ${formatBytes(overall.sentBytes)} of ${formatBytes(overall.bytes)} sent`,
    stores,
  };
}

const json = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** The page's render function (kept as source so the page and a test share it). */
export const SAVING_PAGE_SCRIPT = `
window.renderSaving = function renderSaving(view) {
  document.getElementById('overall-fill').style.width = (view.fraction * 100).toFixed(1) + '%';
  document.getElementById('summary').textContent = view.summary;
  var list = document.getElementById('stores');
  while (list.firstChild) list.removeChild(list.firstChild);
  view.stores.forEach(function (store) {
    var item = document.createElement('li');
    item.className = 'store' + (store.done ? ' done' : '') + (store.failed ? ' failed' : '');
    var head = document.createElement('div'); head.className = 'head';
    var name = document.createElement('span'); name.className = 'name'; name.textContent = store.label;
    var status = document.createElement('span'); status.className = 'status'; status.textContent = store.status;
    head.appendChild(name); head.appendChild(status);
    var bar = document.createElement('div'); bar.className = 'bar small';
    var fill = document.createElement('div'); fill.className = 'fill'; fill.style.width = (store.fraction * 100).toFixed(1) + '%';
    bar.appendChild(fill);
    item.appendChild(head); item.appendChild(bar);
    if (store.detail) { var detail = document.createElement('div'); detail.className = 'detail'; detail.textContent = store.detail; item.appendChild(detail); }
    list.appendChild(item);
  });
};
`;

/** The window's page, rendering `view` at once. */
export function savingPageHtml(view) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${QUIT_SAVING_TITLE}</title>
<style>
:root { --bg: #f6f6f4; --fg: #1d1d1b; --muted: #6b6b66; --track: #deded9; --fill: #2f6fdf; --done: #2e8b57; --warn: #b26b00; }
@media (prefers-color-scheme: dark) { :root { --bg: #1e1e1d; --fg: #ececea; --muted: #a3a39e; --track: #3a3a38; --fill: #6b9cff; --done: #5cc08a; --warn: #e0a040; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 16px 18px; background: var(--bg); color: var(--fg); font: 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; -webkit-user-select: none; cursor: default; }
h1 { font-size: 15px; font-weight: 600; margin: 0 0 10px; }
.bar { height: 8px; border-radius: 4px; background: var(--track); overflow: hidden; }
.bar.small { height: 4px; margin-top: 4px; }
.fill { height: 100%; background: var(--fill); width: 0; transition: width 0.2s linear; }
#summary { color: var(--muted); margin: 6px 0 12px; font-variant-numeric: tabular-nums; }
ul { list-style: none; margin: 0; padding: 0; }
.store { padding: 6px 0; border-top: 1px solid var(--track); }
.head { display: flex; justify-content: space-between; gap: 8px; }
.name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { color: var(--muted); white-space: nowrap; }
.store.done .fill { background: var(--done); }
.store.failed .status { color: var(--warn); }
.store.failed .fill { background: var(--warn); }
.detail { color: var(--muted); font-size: 11px; margin-top: 3px; font-variant-numeric: tabular-nums; }
.note { color: var(--muted); font-size: 11px; margin-top: 12px; }
</style></head><body>
<h1>${QUIT_SAVING_TITLE}</h1>
<div class="bar"><div class="fill" id="overall-fill"></div></div>
<div id="summary"></div>
<ul id="stores"></ul>
<div class="note">The app closes when this finishes. Anything not confirmed stays on this Mac and is saved next time.</div>
<script>${SAVING_PAGE_SCRIPT}
window.renderSaving(${json(view)});
</script></body></html>`;
}

/**
 * `createWindow(options)` makes the BrowserWindow (main.js passes Electron's).
 * Returns { update(snapshot), close(), shown() }.
 */
export function createQuitSavingWindow({ createWindow, showAfterMs = 300, throttleMs = 150, setTimer = setTimeout, clearTimer = clearTimeout, log = () => {} } = {}) {
  let latest = null;
  let win = null;
  let loaded = false;
  let closed = false;
  let showTimer = null;
  let pushTimer = null;
  let lastPushAt = 0;

  const alive = () => win && !(typeof win.isDestroyed === 'function' && win.isDestroyed());

  const push = () => {
    pushTimer = null;
    if (closed || !alive() || !loaded || !latest) return;
    lastPushAt = Date.now();
    try {
      void Promise.resolve(win.webContents.executeJavaScript(`window.renderSaving(${json(savingView(latest))})`, false)).catch(() => {});
    } catch { /* the window went away */ }
  };

  const schedulePush = () => {
    if (pushTimer || !loaded) return;
    const wait = Math.max(0, throttleMs - (Date.now() - lastPushAt));
    pushTimer = setTimer(push, wait);
  };

  const show = () => {
    showTimer = null;
    if (closed || win) return;
    try {
      const rows = Math.max(1, latest?.stores?.length || 1);
      win = createWindow({
        width: 480,
        height: Math.min(640, 150 + rows * 58),
        title: QUIT_SAVING_TITLE,
        show: false,
        resizable: false,
        // Minimisable and not on top: the push can take minutes, and the user
        // may switch to another app meanwhile (it must not cover that app).
        minimizable: true,
        maximizable: false,
        fullscreenable: false,
        closable: false,
        center: true,
        alwaysOnTop: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
      });
      // showInactive: appearing never takes key focus from whatever app the user is typing in.
      win.once?.('ready-to-show', () => { if (alive() && !closed) (typeof win.showInactive === 'function' ? win.showInactive() : win.show()); });
      win.webContents.once?.('did-finish-load', () => { loaded = true; schedulePush(); });
      void Promise.resolve(win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(savingPageHtml(savingView(latest)))}`)).catch((error) => log(`[bigquery] saving window did not load: ${error?.message || error}`));
    } catch (error) {
      log(`[bigquery] saving window not shown: ${error?.message || error}`);
      win = null;
    }
  };

  return {
    /** A new progress snapshot from the release. */
    update(snapshot) {
      if (closed) return;
      latest = snapshot;
      if (!win && !showTimer) {
        // Nothing to push yet (the plan, the checks): no window.
        if (!(snapshot?.stores || []).some(store => Number(store?.rows) > 0)) return;
        showTimer = setTimer(show, showAfterMs);
      }
      else if (win) schedulePush();
    },
    /** The window is (being) shown. */
    shown() { return Boolean(win); },
    /** The release ended: close the window (never throws). */
    close() {
      closed = true;
      if (showTimer) clearTimer(showTimer);
      if (pushTimer) clearTimer(pushTimer);
      showTimer = null;
      pushTimer = null;
      try { if (alive()) win.destroy(); } catch { /* quitting anyway */ }
    },
  };
}
