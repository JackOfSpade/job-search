/**
 * One-time move of the on-disk Board listing files into BigQuery
 * (docs/bigquery-storage-design.md, "Migration of on-disk data", step 4). Run
 * by scripts/bigquery-move-hot.mjs; never at app start. (The new build's own
 * quits move a Board too: it opens as 'disk' and its release pushes it, a big
 * first push over more than one quit. This does it in one go, with no budget.)
 *
 *   - Refuses while Job Search, Job Board or the legacy canvas app runs, while
 *     the outbox holds rows, and until the Job Board has opened the hot stores
 *     once on this build (the verdict set's state file names it), so the G0
 *     guards are in place before any copy is deleted.
 *   - For each `*.board-listings.*.jsonl` in the given workspace folders: folds
 *     it, checks the codec gives the same fold back, opens it through the
 *     record-set code under the store's lock ('disk'), and releases it as the
 *     next generation with no deadline. That leaves the state file as any
 *     release would (manifest, seqMax, revMax, generation, pushedAt).
 *   - Before anything is deleted, the Board is rebuilt from BigQuery and its
 *     fold compared with the original's (rows, positions, runs and statuses,
 *     in Map order); the release deletes the file only after BigQuery returned
 *     every row and that comparison passed.
 * Safe to repeat. `dryRun` lists what it would move and changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { countBigQueryOutboxRows } from '../../../../../shared/electron/bigquery/bigQueryOutbox.js';
import { forgetBigQueryRecordSet, openBigQueryRecordSet, readBigQueryRecordSet, recordSetStateFile, releaseBigQueryRecordSet, RECORD_SET_SCHEMA } from '../../../../../shared/electron/bigquery/bigQueryRecordSet.js';
import { roleScreenVerdictRecordSetSpec } from '../../../../../shared/electron/bigquery/roleScreenVerdictRecordSet.js';
import { foldBoardListingText } from './boardListingStore.js';
import { boardListingCodec, boardListingRecordSetSpec } from './boardListingRecordSet.js';

export const BOARD_LISTING_FILE = /\.board-listings\.[a-f0-9]{24}\.[a-f0-9]{24}\.jsonl$/;

/** What a Board shows and judges from: its four Maps, in Map order. */
export function boardListingFoldsEqual(a, b) {
  return ['rows', 'positions', 'runs', 'statuses'].every(name => isDeepStrictEqual([...a[name].entries()], [...b[name].entries()]));
}

const foldOfRecords = records => foldBoardListingText(boardListingCodec.encode(records) || '');

async function readJson(file) {
  try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return null; }
}

/** Board files in `dirs` (top level only; backup folders are left alone). */
export async function boardListingFilesIn(dirs) {
  const files = [];
  for (const dir of dirs) {
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      if (BOARD_LISTING_FILE.test(name)) files.push(path.join(dir, name));
    }
  }
  return files.sort();
}

/**
 * Move the Board files. Returns { moved, deleted: [files], kept: [files], boards, reason? }.
 * `appsRunning()` returns the names of running apps (an empty list to proceed).
 */
export async function moveBoardListingsToBigQuery({ sharedRoot, workspaceDirs = [], client, dryRun = false, appsRunning = () => [], log = () => {}, pid = process.pid, isAlive = undefined }) {
  const refuse = reason => ({ moved: false, deleted: [], kept: [], boards: 0, reason });
  const running = await appsRunning();
  if (running.length) return refuse(`close ${running.join(', ')} first`);
  const outbox = await countBigQueryOutboxRows();
  if (outbox.open + outbox.sealed + outbox.buffered > 0) return refuse(`the outbox still holds ${outbox.open + outbox.sealed + outbox.buffered} rows; let an app load them (or run scripts/bigquery-backfill.mjs --load-only) first`);
  const verdictState = await readJson(recordSetStateFile(roleScreenVerdictRecordSetSpec({ sharedRoot })));
  if (!(Number(verdictState?.openedBy?.['job-board']) >= RECORD_SET_SCHEMA)) return refuse('start Job Board once on this build first');

  // A copy the app kept at its last quit is already in BigQuery.
  const files = [];
  for (const file of await boardListingFilesIn(workspaceDirs)) {
    if (!(await readJson(recordSetStateFile(boardListingRecordSetSpec(file))))?.kept) files.push(file);
  }
  for (const file of files) log(`board listings: ${path.basename(file)} (${(await fs.promises.stat(file).catch(() => ({ size: 0 }))).size} bytes)`);
  if (!files.length) return { moved: true, deleted: [], kept: [], boards: 0, reason: 'nothing to move' };
  if (dryRun) return { moved: false, deleted: [], kept: files, boards: files.length, reason: 'dry run' };

  const deleted = [];
  const kept = [];
  for (const file of files) {
    // A migration empties the old local store: nothing is kept on disk.
    const spec = { ...boardListingRecordSetSpec(file), keepLocal: false };
    let original;
    let roundTrip;
    try {
      const text = await fs.promises.readFile(file, 'utf8');
      original = foldBoardListingText(text);
      roundTrip = foldOfRecords(boardListingCodec.decode(text));
    } catch (error) { log(`board listings: ${path.basename(file)} cannot be read (${error?.message || error}); kept`); kept.push(file); continue; }
    // The codec must give this very fold back before anything is pushed.
    if (!boardListingFoldsEqual(roundTrip, original)) {
      log(`board listings: ${path.basename(file)} does not round-trip through the codec; kept`);
      kept.push(file);
      continue;
    }
    let released;
    try {
      const opened = await openBigQueryRecordSet(spec, { client, pid, ...(isAlive ? { isAlive } : {}) });
      log(`board listings: ${path.basename(file)} opened from ${opened.source} (${opened.records} records)`);
      released = await releaseBigQueryRecordSet(spec, {
        client, pid, log, forceGeneration: true, ...(isAlive ? { isAlive } : {}),
        // The Board as BigQuery now rebuilds it must fold to what was pushed, and
        // (when the file was taken as it was) to the original file.
        verify: async (records) => {
          const rebuilt = foldOfRecords((await readBigQueryRecordSet(spec, { client })).records);
          const pushed = foldOfRecords(records);
          return boardListingFoldsEqual(rebuilt, pushed) && (opened.source !== 'disk' || boardListingFoldsEqual(rebuilt, original));
        },
      });
    } catch (error) {
      log(`board listings: ${path.basename(file)} not moved: ${error?.message || error}`);
      kept.push(file);
      continue;
    } finally {
      forgetBigQueryRecordSet(spec);
    }
    log(`board listings: ${path.basename(file)} release ${released.outcome}, ${released.pushed} rows confirmed`);
    if (released.deleted) deleted.push(file);
    else kept.push(file);
  }
  return { moved: kept.length === 0, deleted, kept, boards: files.length, ...(kept.length ? { reason: `${kept.length} Board file(s) kept` } : {}) };
}
