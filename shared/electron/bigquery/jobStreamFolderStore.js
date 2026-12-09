/**
 * The job listing streams kept only in BigQuery between app sessions (Store 3
 * in docs/bigquery-storage-design.md): the hooks ipc/jobListingStream.js reads
 * through while the lazy folder (jobStreamsFolderSpec in
 * bigQueryFolderStore.js) is open in this process.
 *
 *   view(dir)              the stream's files BigQuery holds (name -> size) and
 *                          the ones removed since (pruned, not yet tombstoned)
 *   ensure(dir, name)      fetch that file if it is only in BigQuery (a day
 *                          with a tail is not fetched: it reads as base + tail)
 *   appendTarget(dir, name) where an append goes: the whole file, or a tail
 *                          when only BigQuery holds the day
 *                          (docs/job-stream-tail-append-design.md)
 *   ensureBase(dir, name, tail) the path of the tail's base bytes, fetched once
 *   removeTails(dir, name) remove a removed day's tail and base cache
 *   markRemoved(dir, names) / markStreamRemoved(dir)
 *                          record removals, so the release tombstones them
 *
 * Installed by the folder's open and removed by its release; with no hooks
 * (tests, INFINITE_CANVAS_BIGQUERY=0) the streams are plain local files.
 */
import path from 'node:path';
import { configureJobListingStreamStorage, jobListingStreamStorageRoot } from '../ipc/jobListingStream.js';
import { ensureFolderBase, ensureFolderFiles, folderAppendTarget, lazyFolderView, markFolderFilesRemoved, removeFolderTails } from './bigQueryFolderStore.js';

const posix = rel => rel.split(path.sep).join('/');

export function createJobStreamStorage(spec, { client } = {}) {
  const prefixOf = dir => `${posix(path.relative(spec.dir, dir))}/`;
  const relOf = (dir, name) => `${prefixOf(dir)}${name}`;
  return {
    root: spec.dir,
    async view(dir) {
      const view = await lazyFolderView(spec);
      const prefix = prefixOf(dir);
      const remote = new Map();
      const removed = new Set();
      for (const rel of Object.keys(view.manifest)) {
        const name = rel.startsWith(prefix) ? rel.slice(prefix.length) : null;
        if (name && !name.includes('/')) remote.set(name, Number(view.sizes[rel]) || 0);
      }
      for (const rel of view.removed) if (rel.startsWith(prefix)) removed.add(rel.slice(prefix.length));
      return { remote, removed };
    },
    ensure: (dir, name) => ensureFolderFiles(spec, [relOf(dir, name)], { client }),
    appendTarget: (dir, name) => folderAppendTarget(spec, relOf(dir, name), { client }),
    ensureBase: (dir, name, tail) => ensureFolderBase(spec, relOf(dir, name), tail, { client }),
    removeTails: (dir, name) => removeFolderTails(spec, relOf(dir, name)),
    markRemoved: (dir, names) => markFolderFilesRemoved(spec, names.map(name => relOf(dir, name))),
    async markStreamRemoved(dir) {
      const prefix = prefixOf(dir);
      await markFolderFilesRemoved(spec, Object.keys((await lazyFolderView(spec)).manifest).filter(rel => rel.startsWith(prefix)));
    },
  };
}

export function installJobStreamStorage(spec, options = {}) {
  configureJobListingStreamStorage(createJobStreamStorage(spec, options));
}

export function uninstallJobStreamStorage(spec) {
  if (jobListingStreamStorageRoot() === spec.dir) configureJobListingStreamStorage(null);
}
