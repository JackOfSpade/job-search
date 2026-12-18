// Offline replay of the cover-letter paragraph grounding gate (pasteUnitGroundingErrors) over stored
// convert answers, to measure a gate change on real letters before it ships (built 2026-12-08; see the
// second 2026-12-08 entry in docs/ai-model-selection.md). It re-execs itself under the repo's test stubs and
// imports this checkout's localAiApplication.js (or --repo <dir>, e.g. a git archive of HEAD).
//
//   node scripts/cover-grounding-replay.mjs --label before
//   (change the gate)
//   node scripts/cover-grounding-replay.mjs --label after
//   then compare perParagraph[].replay in <out>/out-before.json and <out>/out-after.json.
//
// Options: --out <dir> (default ~/Library/Application Support/Job Board/ai-test-runs/cover-replay),
// --since YYYY-MM-DD (production calls from this date, default 2026-11-28),
// --live <name>=<.local-ai dir> (repeatable; harness run dirs to include), --prod <.local-ai dir>,
// --repo <dir>, --no-authority, --job-from-prompt, --no-clean, --notes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
// --repo <dir> replays another checkout (e.g. a git-archive of HEAD); default is the CURRENT working tree.
const REPO = (() => { const i = argv.indexOf('--repo'); return i >= 0 ? argv[i + 1] : DEFAULT_REPO; })();
if (!process.env.COVER_REPLAY_CHILD) {
  const r = spawnSync(process.execPath, ['--max-old-space-size=4096', '--import', path.join(REPO, 'scripts/test-stubs/register.mjs'), fileURLToPath(import.meta.url), ...argv],
    { cwd: REPO, stdio: 'inherit', env: { ...process.env, COVER_REPLAY_CHILD: '1' } });
  process.exit(r.status ?? 1);
}
const arg = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const label = arg('label', 'run');
const SINCE = arg('since', '2026-11-28');
const AS = path.join(os.homedir(), 'Library', 'Application Support');
const AI = `${AS}/Job Board/ai-test-runs`;
const HERE = arg('out', path.join(AI, 'cover-replay'));
fs.mkdirSync(HERE, { recursive: true });
const liveArgs = argv.flatMap((value, index) => (value === '--live' ? [argv[index + 1]] : []));
// Default: the 2026-12-08 two-document harness runs (each a "<name>=<.local-ai dir>").
const LIVE_RUNS = (liveArgs.length ? liveArgs : [
  `two-doc-close-fix/runA=${AI}/two-doc-close-fix-2026-12-08/runA/canvas/.local-ai`,
  `two-doc-close-fix/runB=${AI}/two-doc-close-fix-2026-12-08/runB/canvas/.local-ai`,
  `live-confirm/prodA=${AI}/live-confirm-2026-12-08/prodA/canvas/.local-ai`,
  `live-confirm/prodB=${AI}/live-confirm-2026-12-08/prodB/canvas/.local-ai`,
]).map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]).filter(([, dir]) => fs.existsSync(dir));
const PROD_DIR = arg('prod', path.join(os.homedir(), 'Desktop', 'Job Search', '.local-ai'));

const app = await import(pathToFileURL(path.join(REPO, 'apps/job-board/electron/ipc/localAiApplication.js')).href);
const snap = await import(pathToFileURL(path.join(REPO, 'shared/electron/ipc/careerSnapshot.js')).href);
const auth = await import(pathToFileURL(path.join(REPO, 'shared/electron/ipc/applicationCareerAuthority.js')).href);
const gate = app.__pasteUnitGroundingErrorsForTests;
const cleanMod = await import(pathToFileURL(path.join(REPO, 'shared/electron/ipc/careerCleanLayer.js')).href);
const UNIT_LABEL = 'Cover-letter paragraph';

// ---- snapshot pool: any career-snapshots dir under Application Support, merged into one store -------------
const STORE = path.join(HERE, 'snapstore', 'career-snapshot-store');
fs.mkdirSync(path.join(STORE, 'career-snapshots'), { recursive: true });
function collectSnapshotDirs(dir, depth = 0, out = []) {
  if (depth > 8) return out;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (!e.isDirectory() || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.name === 'career-snapshots') out.push(p); else collectSnapshotDirs(p, depth + 1, out);
  }
  return out;
}
for (const d of [...collectSnapshotDirs(AS)]) {
  for (const f of fs.readdirSync(d)) {
    const dst = path.join(STORE, 'career-snapshots', f);
    if (/^[a-f0-9]{64}\.json$/.test(f) && !fs.existsSync(dst)) fs.copyFileSync(path.join(d, f), dst);
  }
}
fs.mkdirSync(path.join(STORE, 'clean-layers'), { recursive: true });
function collectDirs(dir, name, depth = 0, out = []) {
  if (depth > 8) return out;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (!e.isDirectory() || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.name === name) out.push(p); else collectDirs(p, name, depth + 1, out);
  }
  return out;
}
for (const d of collectDirs(AS, 'clean-layers')) {
  for (const f of fs.readdirSync(d)) {
    const dst = path.join(STORE, 'clean-layers', f);
    if (/^[a-f0-9]{64}\.json$/.test(f) && !fs.existsSync(dst)) fs.copyFileSync(path.join(d, f), dst);
  }
}
const snapshotCache = new Map();
async function loadSnapshot(id) {
  if (snapshotCache.has(id)) return snapshotCache.get(id);
  let v = null;
  try {
    const s = await snap.readPinnedCareerSnapshot(STORE, id, { readOnly: true });
    if (s) {
      const catalog = snap.approvedCareerEvidenceCatalog(s);
      const layer = argv.includes('--no-clean') ? null : await cleanMod.readCareerCleanLayer(STORE, id, catalog);
      v = { snapshot: s, authority: auth.buildApplicationCareerAuthority(s), catalog, cleanById: layer ? new Map(layer.catalog.map(r => [r.id, r.cleanQuote])) : null };
    }
  } catch (e) { v = { error: String(e?.message || e) }; }
  snapshotCache.set(id, v);
  return v;
}
const idsSig = ids => crypto.createHash('sha256').update([...ids].sort().join('\n')).digest('hex');
let sigIndex = null;
async function snapshotBySignature(ids) {
  if (!sigIndex) {
    sigIndex = new Map();
    for (const f of fs.readdirSync(path.join(STORE, 'career-snapshots'))) {
      const id = f.replace(/\.json$/, '');
      const s = await loadSnapshot(id);
      if (s?.catalog) { const k = idsSig(s.catalog.map(r => r.id)); if (!sigIndex.has(k)) sigIndex.set(k, []); sigIndex.get(k).push(id); }
    }
  }
  return sigIndex.get(idsSig(ids)) || [];
}

// ---- prompt parsing ----------------------------------------------------------------------------------------
function sectionBetween(text, startMarker, endMarkers) {
  const s = text.indexOf(startMarker);
  if (s < 0) return null;
  const from = s + startMarker.length;
  let end = text.length;
  for (const m of endMarkers) { const e = text.indexOf(m, from); if (e >= 0 && e < end) end = e; }
  return text.slice(from, end);
}
function parseCatalog(prompt) {
  const sec = sectionBetween(prompt, 'FULL APPROVED CATALOG', ['\n\nINDEX-ELIGIBLE SKILLS', '\n\nPLAIN-TEXT WRITER RESULT', '\n\nCONVERSION TASK']);
  if (!sec) return [];
  const lines = sec.split('\n').slice(1);
  const out = [];
  for (const line of lines) {
    const m = /^\[(host\.[^\]\s]+)\] (.*)$/.exec(line);
    if (m) out.push({ id: m[1], sourceId: 'career-data', quote: m[2] });
    else if (out.length && line && !line.startsWith('## ')) out[out.length - 1].quote += `\n${line}`;
  }
  return out;
}
function parseJsonAfter(prompt, marker) {
  const s = prompt.indexOf(marker); if (s < 0) return null;
  const b = prompt.indexOf('{', s); if (b < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = b; i < prompt.length; i++) {
    const c = prompt[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) { try { return JSON.parse(prompt.slice(b, i + 1)); } catch { return null; } }
  }
  return null;
}
function unescapeMd(s) { return String(s || '').replace(/\\([\\`*_{}[\]()#+\-.!|<>~$])/g, '$1'); }
function parsePromptJob(prompt) {
  const sec = sectionBetween(prompt, 'FROZEN POSTING:\n', ['\n\nTRUSTED IDENTITY']) || '';
  const title = /^# (.*)$/m.exec(sec)?.[1];
  const company = /^\*\*Company:\*\* (.*)$/m.exec(sec)?.[1];
  const location = /^\*\*Location:\*\* (.*)$/m.exec(sec)?.[1];
  const fs0 = sec.indexOf('```text\n');
  let description = '';
  if (fs0 >= 0) { const e = sec.indexOf('\n```', fs0 + 8); description = sec.slice(fs0 + 8, e >= 0 ? e : undefined); }
  return { title: unescapeMd(title), company: unescapeMd(company), location: unescapeMd(location), description };
}
const jobTextForCoverLetter = (job = {}) => [job?.title, job?.company, job?.location, job?.snippet, job?.description,
  job?.fullDescription, job?.rawDescription, job?.details].filter(Boolean).join('\n');
function parseAnswer(answer) {
  if (answer && typeof answer === 'object') return answer;
  let t = String(answer || '').trim();
  const f = /```(?:json)?\s*([\s\S]*?)```/.exec(t); if (f) t = f[1].trim();
  try { return JSON.parse(t); } catch { /* try the outermost braces next */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* unparseable: null below */ } }
  return null;
}
const collapse = s => String(s || '').replace(/\s+/gu, ' ').trim();

// ---- corpus --------------------------------------------------------------------------------------------------
function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
const calls = [];
function collect(source, base) {
  const dir = path.join(base, 'claude-runs');
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const L = readJsonl(path.join(dir, f));
    const byRun = new Map();
    for (const r of L) { if (r.stage !== 'convert' || !r.runId) continue; if (!byRun.has(r.runId)) byRun.set(r.runId, {}); byRun.get(r.runId)[r.event] = r; }
    for (const [runId, ev] of byRun) {
      if (!ev.response || !ev.submission) continue;
      if (source !== 'live' && (ev.response.at || '') < SINCE) continue;
      if (!/"paragraphs"/.test(typeof ev.response.answer === 'string' ? ev.response.answer : JSON.stringify(ev.response.answer))) continue;
      calls.push({ source, base, runId, jobId: ev.response.jobId, prompt: ev.started?.prompt || '', answer: ev.response.answer, submit: ev.submission.submit, at: ev.response.at });
    }
  }
}
for (const [name, base] of LIVE_RUNS) { const n = calls.length; collect('live', base); for (const c of calls.slice(n)) c.run = name; }
collect('production', PROD_DIR);
for (const c of calls) if (c.source === 'production') c.run = 'production';

// ---- replay ----------------------------------------------------------------------------------------------------
const perParagraph = []; const callNotes = [];
const stats = { calls: calls.length, callsSkipped: 0, snapshotMissing: 0, snapshotFromInput: 0, snapshotBySignature: 0, jobFromInput: 0, jobFromPrompt: 0 };
for (const c of calls) {
  const note = { source: c.source, run: c.run, runId: c.runId, jobId: c.jobId };
  const response = parseAnswer(c.answer);
  const rawParas = Array.isArray(response?.coverLetter?.paragraphs) ? response.coverLetter.paragraphs : null;
  if (!rawParas) { stats.callsSkipped++; note.skipped = 'answer has no parseable coverLetter.paragraphs'; callNotes.push(note); continue; }
  const accepted = parseCatalog(c.prompt);
  const promptRoles = parseJsonAfter(c.prompt, 'TRUSTED IDENTITY AND ROLE FIELDS:')?.sourceRoles || [];
  // job + input
  let job = null, input = null;
  if (c.source === 'live' && !argv.includes('--job-from-prompt')) {
    try { input = JSON.parse(fs.readFileSync(path.join(c.base, 'jobs', c.jobId, 'input.json'), 'utf8')); job = input.job; stats.jobFromInput++; } catch { /* falls back to the prompt's posting below */ }
  }
  if (!job) { job = parsePromptJob(c.prompt); stats.jobFromPrompt++; }
  // authority snapshot
  let authority = null, snapNote = 'none';
  const snapId = input?.careerAuthority?.snapshotId;
  if (snapId) { const s = await loadSnapshot(snapId); if (s?.authority) { authority = s.authority; snapNote = 'input.json'; stats.snapshotFromInput++; } }
  if (!authority) {
    const ids = await snapshotBySignature(accepted.map(r => r.id));
    if (ids.length) { const s = await loadSnapshot(ids[0]); authority = s.authority; snapNote = `catalog-match(${ids.length})`; stats.snapshotBySignature++; }
  }
  if (argv.includes('--no-authority')) { authority = null; snapNote = 'forced-none'; }
  if (!authority) stats.snapshotMissing++;
  note.snapshot = snapNote; note.catalogItems = accepted.length;
  // Write-verify jobs bind each career row with the snapshot's exact quote plus its verified clean spelling
  // (localAiApplication.js ~5127: evidencePlan rows get cleanQuote). Rebuild that from the pinned snapshot.
  const pinned = authority ? [...snapshotCache.values()].find(v => v?.authority === authority) : null;
  note.cleanLayer = !!pinned?.cleanById;
  if (pinned) {
    const exact = new Map(pinned.catalog.map(r => [r.id, r]));
    let quoteDiff = 0;
    for (const row of accepted) {
      const ex = exact.get(row.id); if (!ex) continue;
      if (collapse(ex.quote) !== collapse(row.quote)) quoteDiff++;
      row.quote = ex.quote;
      if (pinned.cleanById?.has(row.id)) row.cleanQuote = pinned.cleanById.get(row.id);
    }
    note.promptQuoteDiffs = quoteDiff;
  }
  // rendered-resume evidence: roles/projects as the résumé in this very answer carries them
  const resume = response.resume || {};
  const evidence = {
    roles: (resume.roles || []).map(r => ({ title: r.title, company: r.company })),
    projects: (resume.projects || []).map(p => ({ name: p.name })),
  };
  // identityTokens exactly as localAiApplication.careerIdentityTokens(evidence) via the exported test seam when present
  const identityTokens = app.__careerIdentityTokensForTests ? app.__careerIdentityTokensForTests(evidence) : fallbackIdentityTokens(evidence);
  const recorded = (c.submit?.validationErrors || []).map(String);
  // A recorded rejection that carries only a structural résumé-authority error (education/certification field) shows the
  // cover-letter twin never ran in that round (nothing recorded about the letter either way), so those paragraphs are not gradable.
  const hasLetterError = recorded.some(e => e.includes(UNIT_LABEL));
  const letterGateRan = !!c.submit?.accepted || hasLetterError || !recorded.some(e => /^education-field-occurs-in-cited-career-evidence: /.test(e));
  const postingText = jobTextForCoverLetter(job);
  rawParas.forEach((p, index) => {
    const id = p?.id;
    const text = collapse(p?.text);
    let replay = []; let threw = null;
    try {
      replay = gate({
        unitLabel: UNIT_LABEL, unitId: id, finalText: text, evidenceIds: p?.evidenceIds, acceptedEvidence: accepted,
        identityTokens, label: 'coverLetterParagraphs', sourceRoles: promptRoles, careerData: authority ? '' : parseCareerDataFallback(accepted), authority,
        projects: evidence.projects, targetCompany: job?.company || '', targetTitle: job?.title || '',
        postingText, paragraphIndex: index,
      });
    } catch (e) { threw = String(e?.message || e); }
    const key = `${UNIT_LABEL} ${JSON.stringify(String(id ?? ''))}`;
    // The prefix names the check; the attribution-scope errors ("claims the user population ...") carry none.
    const rec = recorded.filter(e => e.includes(key)).map(e => e.replace(/^unit-source-grounding: /, ''));
    perParagraph.push({ source: c.source, run: c.run, job: job?.company || c.jobId, jobId: c.jobId, runId: c.runId, paragraphId: id, index, text, postingText, quotes: (Array.isArray(p?.evidenceIds)?p.evidenceIds:[]).map(e=>(accepted.find(a=>a.id===e)||{}).quote),
      callAccepted: !!c.submit?.accepted, letterGateRan, recordedCallChecks: [...new Set(recorded.map(e => /^([a-z0-9-]+): /.exec(e)?.[1] || 'unprefixed'))], recorded: rec, replay: replay.map(e => String(e).replace(/^unit-source-grounding: /, '')), ...(threw ? { threw } : {}) });
  });
  callNotes.push(note);
}
// Only used when no snapshot could be found (or --no-authority): the catalog quotes joined, as a stand-in for state.careerData.
function parseCareerDataFallback(accepted) { return accepted.map(r => r.quote).join('\n'); }
function fallbackIdentityTokens(evidence) {
  const stop = new Set(['the', 'and', 'inc', 'llc', 'corp', 'corporation', 'company', 'ltd']);
  return [...new Set((evidence.roles || []).flatMap(r => `${r.title || ''} ${r.company || ''}`.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) || []).filter(t => !stop.has(t) && t.length > 2))];
}

// ---- summary -----------------------------------------------------------------------------------------------------
const norm = a => a.map(collapse).sort();
const sameText = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const gradable = perParagraph.filter(p => p.letterGateRan);
const by = fn => { const m = { paragraphs: 0, rejectedRecorded: 0, rejectedReplay: 0, agree: 0, textAgree: 0 };
  for (const p of perParagraph.filter(fn)) { m.paragraphs++; const r = p.recorded.length > 0, y = p.replay.length > 0; if (r) m.rejectedRecorded++; if (y) m.rejectedReplay++; if (r === y) m.agree++; if (sameText(p.recorded, p.replay)) m.textAgree++; } return m; };
const summary = {
  label, generatedAt: new Date().toISOString(),
  paragraphs: perParagraph.length,
  rejectedRecorded: perParagraph.filter(p => p.recorded.length).length,
  rejectedReplay: perParagraph.filter(p => p.replay.length).length,
  agree: perParagraph.filter(p => (p.recorded.length > 0) === (p.replay.length > 0)).length,
  errorTextAgree: perParagraph.filter(p => sameText(p.recorded, p.replay)).length,
  gradable: {
    paragraphs: gradable.length,
    rejectedRecorded: gradable.filter(p => p.recorded.length).length,
    rejectedReplay: gradable.filter(p => p.replay.length).length,
    agree: gradable.filter(p => (p.recorded.length > 0) === (p.replay.length > 0)).length,
    errorTextAgree: gradable.filter(p => sameText(p.recorded, p.replay)).length,
    falseAccept: gradable.filter(p => p.recorded.length && !p.replay.length).length,
    falseReject: gradable.filter(p => !p.recorded.length && p.replay.length).length,
    note: 'gradable = calls where the cover-letter twin demonstrably ran (accepted, or a letter error recorded, or no résumé education-field structural error)',
  },
  falseAccept: perParagraph.filter(p => p.recorded.length && !p.replay.length).length,
  falseReject: perParagraph.filter(p => !p.recorded.length && p.replay.length).length,
  bySource: { live: by(p => p.source === 'live'), production: by(p => p.source === 'production') },
  stats, callNotes: process.argv.includes('--notes') ? callNotes : undefined,
  perParagraph,
};
const out = path.join(HERE, `out-${label}.json`);
fs.writeFileSync(out, JSON.stringify(summary, null, 1));
const { perParagraph: _pp, callNotes: _cn, ...head } = summary;
console.log(JSON.stringify(head, null, 1)); console.log('wrote', out);
