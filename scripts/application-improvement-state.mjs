import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applicationCareerHistory, improvementStatus, refreshFrozenRegressionSet, resetImprovementCounter } from '../apps/job-board/electron/ipc/applicationEditLog.js';
import { readCareerImportHistory } from '../shared/electron/ipc/careerImportLog.js';
import { careerSnapshotStorageRoot } from '../shared/electron/ipc/careerSnapshot.js';
import { SHARED_APP_DATA_FOLDER } from '../shared/electron/ipc/sharedAppData.js';
import { applyWatchlistReview, watchlistReport } from '../apps/job-board/electron/ipc/applicationWatchlist.js';
import { configureBigQueryOutbox } from '../shared/electron/bigquery/bigQueryOutbox.js';
import { bigQueryMirrorDisabledByEnv } from '../shared/electron/bigquery/bigQueryMirror.js';
import { jobAppBigQueryFolders, openBigQueryFolder, releaseBigQueryFolder } from '../shared/electron/bigquery/bigQueryFolderStore.js';
import { isAppRunning } from '../shared/electron/ipc/appPresence.js';

// The app reads the model label relative to its working folder. This script
// can be run from anywhere, so point it at the repo's own label file.
process.env.IC_APPLICATION_MODEL_FILE ||= fileURLToPath(new URL('../config/application-model.json', import.meta.url));

// The improvement folder and the career snapshots live only in BigQuery while
// the apps are closed (docs/bigquery-storage-design.md, "BigQuery-only
// folders"): rebuild them for this command, then push and remove them again.
// A folder a running app holds opens as shared and its release leaves it to
// that app. Skipping the open whenever either app ran wrote a blank counter
// into the other app's empty folder, and that app's next quit pushed it over
// BigQuery's copy (2026-12-01).
async function withBigQueryFolders(dataRoot, run) {
  const sharedRoot = path.join(path.dirname(path.resolve(dataRoot)), SHARED_APP_DATA_FOLDER);
  if (bigQueryMirrorDisabledByEnv() || !existsSync(sharedRoot)) return run();
  const otherAppRunning = () => ['job-search', 'job-board'].some(role => isAppRunning(sharedRoot, role));
  configureBigQueryOutbox({ root: sharedRoot, app: 'improvement-cli' });
  const { getBigQueryClient } = await import('../shared/electron/bigquery/bigQueryClient.js');
  const client = getBigQueryClient();
  const specs = jobAppBigQueryFolders({ sharedRoot, userData: path.resolve(dataRoot) })
    .filter(spec => spec.store.endsWith('/application-improvement') || spec.store.endsWith('/career-snapshot-store'));
  const openedSpecs = [];
  try {
    for (const spec of specs) {
      const opened = await openBigQueryFolder(spec, { client, app: 'improvement-cli', log: line => console.error(line) });
      openedSpecs.push(spec);
      console.error(`[bigquery] ${spec.store}: opened from ${opened.source} (${opened.files} files)`);
    }
    return await run();
  } finally {
    // Every opened folder is released, even when an earlier release fails.
    for (const spec of openedSpecs) {
      try {
        const result = await releaseBigQueryFolder(spec, { client, otherAppRunning, log: line => console.error(line) });
        if (result.outcome === 'kept') process.exitCode ||= 1;
      } catch (error) {
        console.error(`Could not release ${spec.store}: ${error?.message || error}`);
        process.exitCode ||= 1;
      }
    }
  }
}

// The Job Board keeps its snapshots in the folder it shares with Job Search, beside its own;
// an older data folder holds them itself.
function snapshotRootFor(dataRoot) {
  const own = careerSnapshotStorageRoot(dataRoot);
  return existsSync(own) ? own : careerSnapshotStorageRoot(path.join(path.dirname(path.resolve(dataRoot)), SHARED_APP_DATA_FOLDER));
}

const [action, flag, root, optionFlag, optionValue, ...extra] = process.argv.slice(2);
const option = { 'career-history': '--pair', 'watch-review': '--file', 'frozen-set': '--file' }[action];
if (!['status', 'reset', 'career-history', 'watch', 'watch-review', 'frozen-set'].includes(action) || flag !== '--data-root' || !root || !path.isAbsolute(root)
  || extra.length || (optionFlag !== undefined && (optionFlag !== option || !optionValue)) || ((action === 'watch-review' || action === 'frozen-set') && !optionValue)) {
  console.error('Usage: node scripts/application-improvement-state.mjs <status|reset|watch> --data-root <absolute Electron userData path>\n'
    + '       node scripts/application-improvement-state.mjs career-history --data-root <path> [--pair <pair-id>]\n'
    + '       node scripts/application-improvement-state.mjs watch-review --data-root <path> --file <session review JSON>\n'
    + '       node scripts/application-improvement-state.mjs frozen-set --data-root <path> --file <{"add":[pairId],"drop":[pairId]} JSON>');
  process.exitCode = 2;
} else {
  await withBigQueryFolders(root, async () => {
    if (action === 'status') {
      console.log(JSON.stringify(await improvementStatus(root), null, 2));
    } else if (action === 'career-history') {
      console.log(JSON.stringify(optionValue ? await applicationCareerHistory({ root, snapshotRoot: snapshotRootFor(root), pairId: optionValue }) : await readCareerImportHistory(root), null, 2));
    } else if (action === 'watch') {
      console.log(JSON.stringify(await watchlistReport(root), null, 2));
    } else if (action === 'watch-review') {
      console.log(JSON.stringify(await applyWatchlistReview(root, JSON.parse(await fs.readFile(optionValue, 'utf8'))), null, 2));
    } else if (action === 'frozen-set') {
      console.log(JSON.stringify(await refreshFrozenRegressionSet(root, JSON.parse(await fs.readFile(optionValue, 'utf8'))), null, 2));
    } else {
      await resetImprovementCounter(root);
      console.log(JSON.stringify(await improvementStatus(root), null, 2));
    }
  });
}
