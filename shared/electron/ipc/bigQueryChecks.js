import path from 'node:path';
import electronPkg from 'electron';
import logger from '../logger.js';
import { atomicWriteJson } from '../utils/pathSafety.js';
import { bigQueryChecksMarkdown as checksMarkdown, checkAlerts, createBigQueryChecksStore, runDueBigQueryChecks } from '../bigquery/runTelemetryChecks.js';

/**
 * The Job Search app's daily anomaly and weekly cost checks over BigQuery
 * (shared/electron/bigquery/runTelemetryChecks.js). Started once at app start;
 * each check runs only when due, so this costs nothing on most starts. The
 * last results stay in userData, so the same sticky toasts and bug-report
 * lines come back after a restart.
 */
const FILE_NAME = 'bigquery-checks.json';
// After the folder rebuild and the outbox's first flush, so start-up reads go first.
const START_DELAY_MS = 90 * 1000;
export const BIGQUERY_CHECKS_CHANGED_CHANNEL = 'bigquery-checks-changed';

let store = null;
let timer = null;
function sharedStore() {
  if (!store) {
    store = createBigQueryChecksStore(path.join(electronPkg.app.getPath('userData'), FILE_NAME), {
      writeJson: (target, data) => atomicWriteJson(target, data, { ensureDir: true }),
      warn: line => logger.warn(line),
    });
  }
  return store;
}

const broadcast = (alerts) => {
  for (const window of electronPkg.BrowserWindow?.getAllWindows?.() || []) {
    if (!window.isDestroyed()) window.webContents.send(BIGQUERY_CHECKS_CHANGED_CHANNEL, alerts);
  }
};

/** Schedule the due checks once, a little after start. Never throws. */
export function startBigQueryChecks({ delayMs = START_DELAY_MS } = {}) {
  if (timer) return;
  timer = setTimeout(async () => {
    try {
      const { getBigQueryClient } = await import('../bigquery/bigQueryClient.js');
      const { state, ran } = await runDueBigQueryChecks({ client: getBigQueryClient(), store: sharedStore(), log: line => logger.info(line) });
      if (ran.length) broadcast(checkAlerts(state));
    } catch (error) {
      logger.warn(`[bigquery-checks] not run: ${error?.message || error}`);
    }
  }, delayMs);
  timer.unref?.();
}

export function listBigQueryCheckAlerts() {
  try { return checkAlerts(sharedStore().read()); } catch { return []; }
}

/** For the bug report: what the last checks found. */
export function bigQueryChecksMarkdown() {
  try { return checksMarkdown(sharedStore().read()); } catch (error) { return `\n## BigQuery Checks\n- Could not read: ${error?.message || error}\n`; }
}
