/**
 * Between app sessions an app's application-improvement folder lives only in
 * BigQuery (bigQueryFolderStore.js, jobAppBigQueryFolders). A process that did
 * not open that folder (a CLI run while another app is up, a write after the
 * quit's push) must not start fresh files in its place: the next open would
 * find them and, before 2026-12-01, use them instead of BigQuery, so the quit
 * pushed a blank counter and deleted everything else (docs/bigquery-storage-design.md, G0.1).
 */
import path from 'node:path';
import { bigQueryFolderNeedsOpen } from './bigQueryFolderStore.js';
import { SHARED_APP_DATA_FOLDER } from '../ipc/sharedAppData.js';

export const IMPROVEMENT_FOLDER_NOT_OPEN = 'The application improvement folder lives in BigQuery and this process did not open it; not written.';

/** The folder-store name of `<userData>/application-improvement`. */
export function improvementFolderStore(root) {
  return `folder:${path.basename(path.resolve(root))}/application-improvement`;
}

/** True when writing under `<root>/application-improvement` must be refused. */
export function improvementFolderWriteRefused(root) {
  const resolved = path.resolve(root);
  const outboxDir = path.join(path.dirname(resolved), SHARED_APP_DATA_FOLDER, 'bigquery-outbox');
  return bigQueryFolderNeedsOpen({ store: improvementFolderStore(resolved) }, { outboxDir });
}

/** Throws instead of writing into an improvement folder this process did not open. */
export function assertImprovementFolderWritable(root) {
  if (improvementFolderWriteRefused(root)) throw new Error(IMPROVEMENT_FOLDER_NOT_OPEN);
}
