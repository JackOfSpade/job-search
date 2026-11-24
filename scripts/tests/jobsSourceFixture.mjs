import fs from 'node:fs';
import { appSourceFolder, appSourcePath } from '../lib/app-source.mjs';

// The Jobs IPC handlers are an entry file plus a folder of cohesive modules.
// A POSITIVE source assertion reads the single module that holds the text
// (readJobsSource('state')); a NEGATIVE one (text that must appear nowhere)
// scans the entry and every module (readAllJobsSources()).
const ENTRY = 'electron/ipc/jobs.js';
const FOLDER = 'electron/ipc/jobs';

// name: 'jobs' (the all-in-one test entry) or a module name in a jobs/ folder, with or without '.js'.
export function readJobsSource(name = 'jobs') {
  const base = String(name).replace(/\.js$/, '');
  return fs.readFileSync(appSourcePath(base === 'jobs' ? ENTRY : `${FOLDER}/${base}.js`), 'utf8');
}

export function readAllJobsSources() {
  return [appSourcePath(ENTRY), ...appSourceFolder(FOLDER)].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}

// Several modules, concatenated in the order given (a slice taken from one
// module to a later marker still reads in that order).
export function readJobsSources(...names) {
  return names.map((name) => readJobsSource(name)).join('\n');
}
