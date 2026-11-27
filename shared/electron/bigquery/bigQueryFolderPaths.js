/**
 * Where a BigQuery-only folder's state file lives, without importing the
 * folder store itself (that pulls in Electron through the record sets). Used
 * by writers that must refuse to write a store this process did not open
 * (G0.1 in docs/bigquery-storage-design.md), such as ipc/jobListingStream.js.
 */
import path from 'node:path';
import crypto from 'node:crypto';

/** <outboxDir>/folders/<sha256(store)[0:24]>.json */
export function folderStateFileIn(store, outboxDir) {
  return path.join(outboxDir, 'folders', `${crypto.createHash('sha256').update(store).digest('hex').slice(0, 24)}.json`);
}

/** The job streams' store name for a shared folder (Store 3). */
export function jobStreamsStore(sharedRoot) {
  return `folder:${path.basename(sharedRoot)}/job-streams`;
}
