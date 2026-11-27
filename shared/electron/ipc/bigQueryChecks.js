import path from 'node:path';
import electronPkg from 'electron';
import logger from '../logger.js';
import { atomicWriteJson } from '../utils/pathSafety.js';
import { CHECK_RETRY_MS, CHECK_TICK_MS, bigQueryChecksMarkdown as checksMarkdown, createBigQueryChecksStore, currentCheckAlerts, dismissCheckAlert, runDueBigQueryChecks } from '../bigquery/runTelemetryChecks.js';

/**
 * The Job Search app's daily anomaly and weekly cost checks over BigQuery
 * (shared/electron/bigquery/runTelemetryChecks.js). Started once at app start,
 * then looked at hourly while the app stays open; each check runs only when
 * due (by local day), so most looks send no query. The
 * last results stay in userData, so the same sticky toasts and bug-report
 * lines come back after a restart.
 */
const FILE_NAME = 'bigquery-checks.json';
// After the folder rebuild and the outbox's first flush, so start-up reads go first.
const START_DELAY_MS = 90 * 1000;
export const BIGQUERY_CHECKS_CHANGED_CHANNEL = 'bigquery-checks-changed';

let store = null;
let timer = null;
let ticker = null;
let running = false;
function sharedStore() {
  if (!store) {
    store = createBigQueryChecksStore(path.join(electronPkg.app.getPath('userData'), FILE_NAME), {
      writeJson: (target, data) => atomicWriteJson(target, data, { ensureDir: true }),
      warn: line => logger.warn(line),
    });
  }
  return store;
}

// The renderer gets the whole current list each time and reconciles: it adds
// the new alerts and drops toasts whose alert is no longer current.
const broadcast = (alerts) => {
  for (const window of electronPkg.BrowserWindow?.getAllWindows?.() || []) {
    if (!window.isDestroyed()) window.webContents.send(BIGQUERY_CHECKS_CHANGED_CHANNEL, alerts);
  }
};

async function runDueChecks({ retryAfterMs }) {
  if (running) return;
  running = true;
  try {
    const { getBigQueryClient } = await import('../bigquery/bigQueryClient.js');
    const { state, ran } = await runDueBigQueryChecks({ client: getBigQueryClient(), store: sharedStore(), retryAfterMs, log: line => logger.info(line) });
    if (ran.length) broadcast(currentCheckAlerts(state));
  } catch (error) {
    logger.warn(`[bigquery-checks] not run: ${error?.message || error}`);
  } finally {
    running = false;
  }
}

/**
 * Run the due checks a little after start, then look again hourly, so an app
 * left open for days still checks each day. Never throws.
 */
export function startBigQueryChecks({ delayMs = START_DELAY_MS, tickMs = CHECK_TICK_MS } = {}) {
  if (timer) return;
  timer = setTimeout(() => {
    void runDueChecks({ retryAfterMs: 0 });
    ticker = setInterval(() => { void runDueChecks({ retryAfterMs: CHECK_RETRY_MS }); }, tickMs);
    ticker.unref?.();
  }, delayMs);
  timer.unref?.();
}

export function listBigQueryCheckAlerts() {
  try { return currentCheckAlerts(sharedStore().read()); } catch { return []; }
}

/** The user dismissed a check toast: it stays dismissed after a restart. */
export async function dismissBigQueryCheckAlert(id) {
  try { return await dismissCheckAlert(sharedStore(), id); } catch (error) {
    logger.warn(`[bigquery-checks] dismissal not saved: ${error?.message || error}`);
    return false;
  }
}

/** For the bug report: what the last checks found. */
export function bigQueryChecksMarkdown() {
  try { return checksMarkdown(sharedStore().read()); } catch (error) { return `\n## BigQuery Checks\n- Could not read: ${error?.message || error}\n`; }
}
