import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { packageFingerprint, APP_VARIANTS, variantBuilderConfig } from '../build-macos.mjs';

const ROOT = process.cwd();
const sources = folder => fs.globSync(`${folder}/**/*.{js,jsx,css}`, { cwd: ROOT }).sort();
const SPECIFIER = /(?:from\s+|import\s+|import\(\s*|@import\s+|@source\s+)(['"])(\.{1,2}\/[^'"]+)\1/gu;

function importsOutOf(folder, forbidden) {
  return sources(folder).flatMap(file => [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(SPECIFIER)]
    .map(match => path.normalize(path.join(path.dirname(file), match[2])))
    .filter(target => forbidden.some(prefix => target.startsWith(prefix)))
    .map(target => `${file} -> ${target}`));
}

export default [
  {
    name: 'app boundary: neither app uses the other app\'s files, and shared code uses neither app\'s',
    run() {
      assert.ok(sources('apps/job-search').length > 20 && sources('apps/job-board').length > 60 && sources('shared').length > 300);
      assert.deepEqual(importsOutOf('apps/job-search', ['apps/job-board/', 'dev/']), []);
      assert.deepEqual(importsOutOf('apps/job-board', ['apps/job-search/', 'dev/']), []);
      assert.deepEqual(importsOutOf('shared', ['apps/', 'dev/']), []);
    },
  },
  {
    name: 'app boundary: every handler shared window code can name settles in both apps',
    run() {
      const channels = files => new Set(files.flatMap(file => [...fs.readFileSync(path.join(ROOT, file), 'utf8')
        .matchAll(/\b(?:handleSafe|ipcMain\.handle|ipcMain\.on|registerIpcHandler|handle)\(\s*'([^']+)'/gu)].map(match => match[1])));
      const refused = file => [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/'([a-z-]+(?::[a-z-]+)?)'/gu)].map(match => match[1]);
      const shared = channels(sources('shared/electron'));
      for (const [app, other] of [['job-search', 'job-board'], ['job-board', 'job-search']]) {
        const own = channels(sources(`apps/${app}/electron`));
        const answers = new Set([...own, ...shared, ...refused(`apps/${app}/electron/otherApp.js`)]);
        const preload = fs.readFileSync(path.join(ROOT, 'shared/electron/preload.js'), 'utf8');
        const window = sources('shared/src').concat(sources(`apps/${app}/src`)).map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
        const missing = [...channels(sources(`apps/${other}/electron`))].filter(channel => !answers.has(channel)
          && [...preload.matchAll(new RegExp(`(\\w+): [^\\n]*invoke\\('${channel}'`, 'gu'))].some(match => new RegExp(`\\b${match[1]}\\b`, 'u').test(window)));
        assert.deepEqual(missing, [], `${app} has no answer for a ${other} handler its window names`);
        assert.deepEqual([...own].filter(channel => refused(`apps/${app}/electron/otherApp.js`).includes(channel)), [], `${app} never refuses its own handler`);
      }
    },
  },
  {
    name: 'app boundary: an app\'s package changes with its own output and resources only',
    run() {
      const root = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'app-boundary-'));
      const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
      try {
        fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(root, 'package.json'));
        for (const name of Object.keys(APP_VARIANTS)) write(`build-output/${name}/dist-electron/main.cjs`, name);
        write('local_ai/routine.md', 'one');
        const of = name => packageFingerprint(root, { ...APP_VARIANTS[name], name });
        const before = { search: of('job-search'), board: of('job-board') };
        write('build-output/job-search/dist-electron/main.cjs', 'changed');
        assert.notEqual(of('job-search'), before.search);
        assert.equal(of('job-board'), before.board, 'a Job Search change leaves Job Board as it was');
        const search = of('job-search');
        write('build-output/job-search/dist-electron/build-stamp.txt', 'another commit');
        assert.equal(of('job-search'), search, 'the commit stamp alone is not a change');
        write('local_ai/routine.md', 'two');
        assert.equal(of('job-search'), search, 'application routine files are Job Board only');
        assert.notEqual(of('job-board'), before.board);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
      const config = variantBuilderConfig(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')), { ...APP_VARIANTS['job-search'], name: 'job-search' });
      assert.ok(!JSON.stringify(config).includes('job-board') && config.files.includes('package.json'), 'never the whole repository, never the other app');
    },
  },
  {
    name: 'app boundary: an app without application bundles never drives a saved card, and a refused history close is not a warning',
    run() {
      const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
      assert.match(read('shared/src/hooks/useLocalAiFallbackManager.js'), /const tick = async \(\) => \{\s*(?:\/\/[^\n]*\s*)*if \(disposed \|\| tickBusyRef\.current \|\| !appHas\('jobBoard'\)\) return;/u);
      assert.match(read('shared/src/hooks/useApplicationHandoffDock.js'), /getLocalApplicationHandoff \|\| !appHas\('jobBoard'\)\) return;/u);
      assert.match(read('shared/src/utils/canvasInteractions.js'), /result\?\.success === false && result\.code !== 'OTHER_APP_HANDLER'\) onFailure/u);
    },
  },
  {
    name: 'app boundary: career snapshots are read from the folder both apps share, never from one app\'s own data',
    run() {
      // careerImportLog keeps it as the default for a data folder that holds its own snapshots.
      const allowed = ['shared/electron/ipc/careerImportLog.js', 'shared/electron/ipc/careerSnapshot.js', 'shared/electron/ipc/jobs/careerInput.js'];
      const users = [...sources('apps'), ...sources('shared')]
        .filter(file => /careerSnapshotStorageRoot\(/u.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
      assert.deepEqual(users, allowed);
    },
  },
];
