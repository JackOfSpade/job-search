// Where a source file lives: shared/, one app's folder, or dev/. Names are given
// without that folder ('electron/ipc/llm.js'), so a caller need not know the owner.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SOURCE_ROOTS = ['shared', 'apps/job-search', 'apps/job-board', 'dev'];

export function appSourcePath(name) {
  const found = SOURCE_ROOTS.map(root => path.join(ROOT, root, name)).find(file => fs.existsSync(file));
  if (!found) throw new Error(`No source file named ${name} in ${SOURCE_ROOTS.join(', ')}.`);
  return found;
}

export const appSourceUrl = name => pathToFileURL(appSourcePath(name)).href;

/** Every file of a source folder across its owners, by name. */
export function appSourceFolder(name) {
  return SOURCE_ROOTS.map(root => path.join(ROOT, root, name)).filter(dir => fs.existsSync(dir))
    .flatMap(dir => fs.readdirSync(dir).filter(file => file.endsWith('.js')).map(file => path.join(dir, file)))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}
