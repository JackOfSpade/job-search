#!/usr/bin/env node
// Re-test triage helper for docs/ai-model-selection.md (Policy, "Re-test triage").
//
// For every call it reads the recorded Baseline commit from "Results by call",
// lists the commits since that baseline that touched the call's prompt-building
// files, and marks each commit the doc does not mention anywhere (a change that
// still needs a level and a one-line reason in the Log). It also lists task ids
// in code with no doc row. It never decides the level: that stays a reading of
// the diff, as the policy says.
//
//   node scripts/ai-retest-triage.mjs                 all calls, unlogged commits only
//   node scripts/ai-retest-triage.mjs --all           every commit since each baseline
//   node scripts/ai-retest-triage.mjs --call write    one call
//   node scripts/ai-retest-triage.mjs --json
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const DOC = 'docs/ai-model-selection.md';
const IPC = 'shared/electron/ipc';
const APP_IPC = 'apps/job-board/electron/ipc';

// Files shared by every background task prompt (untrusted-data wrapping, the
// structured-task hardening, schemas and caps).
const TASK_SHARED = [`${IPC}/promptSafety.js`, `${IPC}/aiSchemas.js`, `${IPC}/resultCaps.js`];
const CAREER = [`${IPC}/careerSnapshot.js`, `${IPC}/careerProfileEdits.js`, ...TASK_SHARED];
const A = name => `${APP_IPC}/${name}`;
// Writer-side stages share the brief, the output shapes and the gates on the
// written documents. Other stages map only to the files their prompts and
// validators actually live in, so a writer change does not flag them.
const WRITER = [A('localAiApplication.js'), A('applicationWriteVerify.js'), A('applicationUnitPatches.js'), A('applicationGateFindings.js'),
  A('applicationTruthGates.js'), A('applicationWriterGuidance.js'), A('coverLetterChecks.js'), A('applicationV2LengthBudget.js'),
  A('applicationV2WriterShortlist.js'), A('applicationEmploymentGuard.js'), A('applicationRoleStrength.js'), A('applicationClaimGrounding.js'),
  A('jobApplication.js'), `${IPC}/structuredResume.js`];
const REQUIREMENTS = [A('localAiApplication.js'), A('applicationRequirementsAuditPolicy.js')];
export const APPLICATION_STAGES = ['requirements', 'requirements-audit', 'requirements-adjudication', 'editorial-plan', 'write', 'pick',
  'convert', 'verify-correction', 'fit-correction', 'fact-check', 'fact-correction', 'fact-recheck'];
const STAGE_FILES = {
  requirements: REQUIREMENTS, 'requirements-audit': REQUIREMENTS, 'requirements-adjudication': REQUIREMENTS,
  'editorial-plan': [A('applicationEditorialPlan.js'), A('applicationWriterGuidance.js')],
  write: WRITER, convert: WRITER, 'verify-correction': WRITER, 'fit-correction': WRITER,
  'fact-correction': [...WRITER, `${IPC}/careerWritingCore.js`],
  pick: [A('applicationWriteVerify.js'), A('applicationWriterGuidance.js'), A('resumeHtml.js'), A('resumeRender.js')],
  'fact-check': [A('applicationWriteVerify.js'), `${IPC}/careerWritingCore.js`],
  'fact-recheck': [A('applicationWriteVerify.js'), `${IPC}/careerWritingCore.js`],
};
// Background tasks whose prompt is built in a file that does not name the id.
const EXTRA_TASK_FILES = {
  'application-edit-recurrence': [A('applicationEditLog.js')],
  'job-role-screen-page': [`${IPC}/jobPreferences.js`],
};

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();

export function parseResultRows(markdown) {
  const start = markdown.indexOf('## Results by call'), end = markdown.indexOf('\n## ', start + 5);
  const rows = new Map();
  for (const line of markdown.slice(start, end < 0 ? undefined : end).split('\n')) {
    if (!line.startsWith('| `')) continue;
    const cells = line.split(' | ');
    if (cells.length < 4) continue;
    const ids = [...cells[0].matchAll(/`([a-z][a-z0-9-]*)`/g)].map(match => match[1]);
    const baselineCell = cells[3];
    // "-grounding" style suffixes in the career audits row share the first id's prefix.
    const prefix = ids[0]?.replace(/-[a-z]+$/, '');
    const suffixes = [...cells[0].matchAll(/`(-[a-z]+)`/g)].map(match => `${prefix}${match[1]}`);
    for (const id of [...ids, ...suffixes]) {
      if (rows.has(id)) continue;
      const own = baselineCell.match(new RegExp(`${id.replace(/-/g, '\\-')}[^;]*?:\\s*([0-9a-f]{8})`));
      const first = baselineCell.match(/\b([0-9a-f]{8})\b/);
      const untested = /none \(untested\)/.test(baselineCell);
      rows.set(id, { id, baseline: untested ? null : (own?.[1] || first?.[1] || null), untested, current: cells[1].replace(/\*\*/g, '').trim() });
    }
  }
  return rows;
}

export function codeTaskIds() {
  const source = fs.readFileSync(path.join(ROOT, IPC, 'claudeTaskProfiles.js'), 'utf8');
  return [...source.matchAll(/^\s{2}'([a-z0-9-]+)':\s*profile\(/gm)].map(match => match[1]);
}

export function filesFor(id) {
  if (APPLICATION_STAGES.includes(id)) return STAGE_FILES[id];
  if (id === 'career-profile-clean') return [`${IPC}/careerCleanLayer.js`, ...TASK_SHARED];
  if (id.startsWith('career-profile-')) return CAREER;
  // Background tasks: every non-test file that names the task id, plus the shared prompt files.
  let named = [];
  try { named = git('grep', '-l', `'${id}'`, '--', 'shared', 'apps').split('\n').filter(Boolean); } catch { named = []; }
  named = named.filter(file => !/\/(tests?|__tests__)\//.test(file) && !/\.test\./.test(file)
    && !/(knownTasks|claudeTaskProfiles|aiCallProviders|llm|nonApiAi|aiReplaySamples)\.js$/.test(file) && !/\/src\//.test(file));
  return [...new Set([...named, ...(EXTRA_TASK_FILES[id] || []), ...TASK_SHARED])];
}

// Before the 2026-11 split the same files lived under electron/ipc/ (and
// electron/ipc/jobs/); include those paths so a baseline older than the move
// still sees its commits.
const withLegacyPaths = files => [...new Set(files.flatMap(file => [file,
  file.replace(/^shared\/electron\/ipc\//, 'electron/ipc/').replace(/^apps\/job-board\/electron\/ipc\//, 'electron/ipc/')]))];

function commitsSince(baseline, files) {
  let out = '';
  try { out = git('log', '--format=%h%x09%ad%x09%s', '--date=short', `${baseline}..HEAD`, '--', ...withLegacyPaths(files)); } catch { return null; }
  return out.split('\n').filter(Boolean).map(line => { const [hash, date, subject] = line.split('\t'); return { hash, date, subject }; });
}

export function triage({ only = null, all = false } = {}) {
  const markdown = fs.readFileSync(path.join(ROOT, DOC), 'utf8');
  const rows = parseResultRows(markdown);
  const ids = [...new Set([...codeTaskIds(), ...APPLICATION_STAGES])].filter(id => !only || id === only);
  const report = [];
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) { report.push({ id, status: 'no-doc-row', commits: [] }); continue; }
    if (row.untested) { report.push({ id, status: 'untested', commits: [] }); continue; }
    if (!row.baseline) { report.push({ id, status: 'no-baseline', commits: [] }); continue; }
    const commits = commitsSince(row.baseline, filesFor(id));
    if (commits === null) { report.push({ id, baseline: row.baseline, status: 'baseline-not-in-history', commits: [] }); continue; }
    const marked = commits.map(commit => ({ ...commit, logged: markdown.includes(commit.hash.slice(0, 8)) || markdown.includes(commit.hash.slice(0, 7)) }));
    const shown = all ? marked : marked.filter(commit => !commit.logged);
    report.push({ id, baseline: row.baseline, status: marked.some(commit => !commit.logged) ? 'unlogged-changes' : 'ok', total: commits.length, commits: shown });
  }
  return report;
}

function main(argv) {
  const json = argv.includes('--json'), all = argv.includes('--all');
  const callAt = argv.indexOf('--call'), only = callAt >= 0 ? argv[callAt + 1] : null;
  const report = triage({ only, all });
  if (json) { process.stdout.write(`${JSON.stringify(report, null, 2)}\n`); return; }
  for (const row of report) {
    if (row.status === 'ok' && !all) continue;
    console.log(`${row.id}  [${row.status}]${row.baseline ? ` baseline ${row.baseline}, ${row.total} commit(s) since on its prompt files` : ''}`);
    for (const commit of row.commits) console.log(`  ${commit.logged ? '  logged ' : 'UNLOGGED '} ${commit.hash} ${commit.date} ${commit.subject}`);
  }
  const open = report.filter(row => row.status !== 'ok');
  console.log(`\n${report.length} calls; ${open.length} need attention (no doc row, untested, or commits since the baseline the doc does not mention).`);
  console.log('Read each listed commit with git show <hash> -- <files> and record its level (1, 2 or 3) in the Log of docs/ai-model-selection.md.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
