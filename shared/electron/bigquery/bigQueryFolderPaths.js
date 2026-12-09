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

// Tails of append-only lazy files (docs/job-stream-tail-append-design.md). A
// tail holds the bytes appended to a file that only BigQuery holds, without
// fetching it first; its name says which version it extends:
//   <name>.<baseSize>.<baseSha>.tail
// The fetched bytes of that base version, when a reader needs them, sit beside
// it as <name>.<baseSha>.base (immutable, never pushed).
const TAIL_NAME = /^(.+)\.(\d+)\.([0-9a-f]{64})\.tail$/u;
export const FOLDER_BASE_CACHE = /\.[0-9a-f]{64}\.base$/u;

/** The tail file name for `name` (a file name or relPath) extending version `sha` of `size` bytes. */
export function folderTailName(name, size, sha) {
  return `${name}.${size}.${sha}.tail`;
}

/** { name, baseSize, baseSha } of a tail file name (or relPath), or null. */
export function parseFolderTail(name) {
  const match = TAIL_NAME.exec(String(name || ''));
  if (!match) return null;
  const baseSize = Number(match[2]);
  return Number.isSafeInteger(baseSize) ? { name: match[1], baseSize, baseSha: match[3] } : null;
}

/** The base cache file name for `name` at version `sha`. */
export function folderBaseCacheName(name, sha) {
  return `${name}.${sha}.base`;
}
