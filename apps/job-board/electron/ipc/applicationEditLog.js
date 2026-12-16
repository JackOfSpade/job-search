/** Private, local evidence for batch improvements to application generation. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { JSDOM } from 'jsdom';
import { careerImportReview, careerImportStatus } from '../../../../shared/electron/ipc/careerImportLog.js';
import { watchlistStatus } from './applicationWatchlist.js';
import { sha256Hex } from '../../../../shared/electron/utils/sha256Hex.js';
import { assertImprovementFolderWritable } from '../../../../shared/electron/bigquery/improvementFolderGuard.js';
import { logger } from '../../../../shared/electron/logger.js';

const MAX_PAIRS = 100;
// Saves and notes for a bundle with no record (pruned past MAX_PAIRS, logged
// before logging existed, or lost as on 2026-12-01) are kept here, one entry
// per workspace, instead of being dropped without a word.
const MAX_UNMATCHED = 50;
const SUMMARY_AGE_MS = 183 * 24 * 60 * 60 * 1000;
let queue = Promise.resolve();

const UNREADABLE_LABEL = 'unspecified';

/** The configured label, or null when config/application-model.json cannot be read. */
function configuredModelLabel() {
  const file = process.env.IC_APPLICATION_MODEL_FILE || (process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, 'config/application-model.json'))
    ? path.join(process.resourcesPath, 'config/application-model.json')
    : path.join(process.cwd(), 'config/application-model.json'));
  try {
    const label = JSON.parse(fs.readFileSync(file, 'utf8')).label;
    return typeof label === 'string' && label.trim() ? label.trim().slice(0, 120) : null;
  } catch { return null; }
}

export function modelLabel() { return configuredModelLabel() ?? UNREADABLE_LABEL; }

function storePath(root) { return path.join(root, 'application-improvement'); }
function stateFile(root) { return path.join(storePath(root), 'state.json'); }
function blank(label) { return { version: 1, modelLabel: label, countSinceSession: 0, pairs: [], summaries: [] }; }
function withArrays(state) {
  if (state && typeof state === 'object') {
    if (!Array.isArray(state.pairs)) state.pairs = [];
    if (!Array.isArray(state.summaries)) state.summaries = [];
  }
  return state;
}
async function read(root) {
  try { return withArrays(JSON.parse(await fs.promises.readFile(stateFile(root), 'utf8'))); }
  catch (error) { if (error?.code === 'ENOENT') return blank(modelLabel()); throw error; }
}
async function write(root, state) {
  assertImprovementFolderWritable(root);
  const dir = storePath(root);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const frozen = path.join(dir, 'frozen-regression.json');
  try { await fs.promises.writeFile(frozen, '[]\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error?.code !== 'EEXIST') throw error; }
  const target = stateFile(root);
  const tmp = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
    await fs.promises.rename(tmp, target);
  } finally { await fs.promises.unlink(tmp).catch(() => {}); }
}
function serialize(operation) {
  const result = queue.then(operation);
  queue = result.catch(() => {});
  return result;
}
const digest = value => sha256Hex(String(value));
function idFor(dir) { return digest(path.resolve(dir)); }

export function documentSnapshot(html) {
  const dom = new JSDOM(String(html || ''));
  try {
    const doc = dom.window.document;
    const panel = kind => doc.querySelector(`[data-ic-document-panel="${kind}"] main.page`);
    let bundle = {};
    try { bundle = JSON.parse(doc.getElementById('ic-application-bundle-data')?.textContent || '{}'); } catch { /* no metadata */ }
    return {
      resume: panel('resume')?.outerHTML || '',
      letter: bundle.letterRemoved ? null : (panel('cover')?.outerHTML || null),
      letterRemoved: Boolean(bundle.letterRemoved),
    };
  } finally { dom.window.close(); }
}

/** Build identity stamped by vite.config.js; source runs (tests, scripts) have none. */
export function appBuild() {
  try {
    return fs.readFileSync(path.join(__dirname, 'build-stamp.txt'), 'utf8').trim() || 'unknown build';
  } catch {
    return 'unbundled source';
  }
}

const BLOCKS = 'h1, h2, h3, p, li, dt, dd, article.project';
const squash = value => String(value || '').replace(/\s+/g, ' ').trim();

/**
 * Leaf content blocks in reading order, each tagged with its section heading
 * and list depth. A li nested in a list block (li > ul > li) is its own block
 * (depth 1+), and its parent li's text excludes the nested list; every other
 * nested element stays merged into its block as before.
 */
function contentBlocks(html) {
  if (!html) return [];
  const dom = new JSDOM(html);
  try {
    const rows = [];
    const listDepth = new Map();
    let section = '';
    for (const el of dom.window.document.querySelectorAll(BLOCKS)) {
      const outer = el.parentElement?.closest(BLOCKS);
      let depth = 0;
      if (outer) {
        // Only a li directly inside the list of a block-level li is a nested item.
        if (el.tagName !== 'LI' || !listDepth.has(outer)) continue;
        depth = listDepth.get(outer) + 1;
      }
      if (el.tagName === 'LI') listDepth.set(el, depth);
      let source = el;
      if (el.tagName === 'LI' && el.querySelector('ul, ol')) {
        source = el.cloneNode(true);
        for (const list of [...source.querySelectorAll('ul, ol')]) list.remove();
      }
      const text = squash(source.textContent);
      if (el.tagName === 'H2') section = text;
      if (!text) continue;
      const kind = el.tagName.toLowerCase() + (el.classList[0] ? `.${el.classList[0]}` : '');
      rows.push({ text, section, kind, depth });
    }
    return rows;
  } finally { dom.window.close(); }
}

function commonWords(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table[0][0];
}

/** Indexes of `values` outside one longest increasing run: the entries that changed order. */
function outOfOrder(values) {
  const tails = [];
  const previous = new Array(values.length).fill(-1);
  for (let k = 0; k < values.length; k++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (values[tails[mid]] < values[k]) lo = mid + 1; else hi = mid; }
    if (lo > 0) previous[k] = tails[lo - 1];
    tails[lo] = k;
  }
  const kept = new Set();
  for (let k = tails.at(-1) ?? -1; k >= 0; k = previous[k]) kept.add(k);
  return new Set(values.map((_, k) => k).filter(k => !kept.has(k)));
}

/**
 * Shared block pairing for editSummaries and editDiffs, so the private
 * summaries and the gate's diffs always describe the same edits.
 */
function pairBlocks(before, after) {
  const pairs = [];
  const freeAfter = new Set(after.keys());
  const afterByText = new Map();
  for (const [j, block] of after.entries()) {
    if (!afterByText.has(block.text)) afterByText.set(block.text, []);
    afterByText.get(block.text).push(j);
  }
  const freeBefore = [];
  for (const [i, block] of before.entries()) {
    const j = afterByText.get(block.text)?.shift();
    if (j === undefined) freeBefore.push(i);
    else {
      freeAfter.delete(j);
      // Same text at a different list depth: a pure re-indent, not an edit of wording.
      pairs.push({ i, j, indented: (block.depth || 0) !== (after[j].depth || 0) });
    }
  }
  // A leftover block in the same section and kind that keeps at least half its words is a rewrite.
  const candidates = [];
  for (const i of freeBefore) {
    const a = before[i].text.split(' ');
    for (const j of freeAfter) {
      if (after[j].kind !== before[i].kind || after[j].section !== before[i].section) continue;
      const b = after[j].text.split(' ');
      const kept = commonWords(a, b);
      const score = (2 * kept) / (a.length + b.length);
      if (score >= 0.5) candidates.push({ i, j, score, wordsRemoved: a.length - kept, wordsAdded: b.length - kept });
    }
  }
  const rewrittenBefore = new Set();
  for (const candidate of candidates.sort((x, y) => y.score - x.score)) {
    if (rewrittenBefore.has(candidate.i) || !freeAfter.has(candidate.j)) continue;
    rewrittenBefore.add(candidate.i);
    freeAfter.delete(candidate.j);
    pairs.push({ ...candidate, rewritten: true });
  }
  pairs.sort((x, y) => x.i - y.i);
  const moved = outOfOrder(pairs.map(pair => pair.j));
  return { pairs, moved, freeBefore, rewrittenBefore, freeAfter };
}

/**
 * One row per changed block: what the user did (added, removed, rewritten,
 * moved, markup) and where, without any document text. Classifying the edit
 * (truth, evidence, wording...) is left to the improvement session.
 */
export function editSummaries(generated, saved, id, at) {
  const rows = [];
  for (const document of ['resume', 'letter']) {
    const beforeHtml = generated?.[document] || '';
    const afterHtml = saved?.[document] || '';
    if (beforeHtml === afterHtml) continue;
    const before = contentBlocks(beforeHtml);
    const after = contentBlocks(afterHtml);
    const row = (block, extra) => rows.push({ id, at, document, section: block.section, kind: block.kind, ...extra });
    const { pairs, moved, freeBefore, rewrittenBefore, freeAfter } = pairBlocks(before, after);
    for (const [k, pair] of pairs.entries()) {
      const block = before[pair.i];
      const next = after[pair.j];
      const move = moved.has(k) ? { moved: true, to: next.section } : {};
      if (pair.rewritten) {
        row(block, { op: 'rewritten', chars: [block.text.length, next.text.length], wordsRemoved: pair.wordsRemoved, wordsAdded: pair.wordsAdded, ...move });
      } else {
        // A rewrite that also changed depth stays a single 'rewritten' row (no extra 'indented').
        if (pair.indented) row(block, { op: 'indented' });
        if (moved.has(k)) row(block, { op: 'moved', to: next.section });
      }
    }
    for (const i of freeBefore) if (!rewrittenBefore.has(i)) row(before[i], { op: 'removed', chars: [before[i].text.length, 0] });
    for (const j of freeAfter) row(after[j], { op: 'added', chars: [0, after[j].text.length] });
    if (!rows.some(item => item.document === document)) rows.push({ id, at, document, op: 'markup', section: '', kind: '' });
  }
  return rows;
}

const DIFF_TEXT_MAX = 500;
const cap = value => String(value || '').slice(0, DIFF_TEXT_MAX);

/**
 * The text of each added, removed or rewritten block, for the pre-generation
 * gate's handoff only (never stored). Moved-only blocks are not edits of content.
 */
export function editDiffs(generated, saved) {
  const rows = [];
  for (const document of ['resume', 'letter']) {
    const beforeHtml = generated?.[document] || '';
    const afterHtml = saved?.[document] || '';
    if (beforeHtml === afterHtml) continue;
    const before = contentBlocks(beforeHtml);
    const after = contentBlocks(afterHtml);
    const { pairs, freeBefore, rewrittenBefore, freeAfter } = pairBlocks(before, after);
    for (const pair of pairs) {
      if (pair.indented) {
        // An indentation change keeps its text; before/after carry the list depth instead of a rewrite.
        const block = before[pair.i];
        rows.push({ document, section: block.section, kind: block.kind, op: 'indented', before: `depth ${block.depth || 0}: ${cap(block.text)}`, after: `depth ${after[pair.j].depth || 0}: ${cap(after[pair.j].text)}` });
        continue;
      }
      if (!pair.rewritten) continue;
      const block = before[pair.i];
      rows.push({ document, section: block.section, kind: block.kind, op: 'rewritten', before: cap(block.text), after: cap(after[pair.j].text) });
    }
    for (const i of freeBefore) {
      if (!rewrittenBefore.has(i)) rows.push({ document, section: before[i].section, kind: before[i].kind, op: 'removed', before: cap(before[i].text), after: '' });
    }
    for (const j of freeAfter) rows.push({ document, section: after[j].section, kind: after[j].kind, op: 'added', before: '', after: cap(after[j].text) });
  }
  return rows;
}

function sinceSession(state) {
  return Number.isFinite(Date.parse(state?.lastSessionAt)) ? Date.parse(state.lastSessionAt) : -Infinity;
}

/** Non-superseded pairs generated since the last session, oldest first. */
function livePairsSinceSession(state) {
  const since = sinceSession(state);
  return (state?.pairs || [])
    .filter(pair => !pair.reused && !pair.supersededAt && Date.parse(pair.generatedAt) >= since)
    .sort((left, right) => String(left.generatedAt).localeCompare(String(right.generatedAt)));
}

/** Non-superseded reused pairs since the last session with at least one content edit, oldest first. */
export function reusedPairsSinceSession(state) {
  const since = sinceSession(state);
  return (state?.pairs || [])
    .filter(pair => pair.reused && !pair.supersededAt && Date.parse(pair.generatedAt) >= since)
    .sort((left, right) => String(left.generatedAt).localeCompare(String(right.generatedAt)))
    .map(pair => ({ pair, diffs: editDiffs(pair.generated, pair.saved) }))
    .filter(entry => entry.diffs.length > 0);
}

/** Non-superseded pairs since the last session with at least one content edit, oldest first. */
export function editedPairsSinceSession(state) {
  return livePairsSinceSession(state)
    .map(pair => ({ pair, diffs: editDiffs(pair.generated, pair.saved) }))
    .filter(entry => entry.diffs.length > 0);
}

const GATE_PROMPT_VERSION = 2;
export const GATE_MIN_EDITED_BUNDLES = 3;
export const GATE_RECURRENCE_MIN = 3;

/** Changes exactly when the gate's handoff input could change. */
export function generationGateInputDigest(state, editedPairs) {
  return digest(JSON.stringify([
    GATE_PROMPT_VERSION,
    state?.lastSessionAt || '',
    (editedPairs || []).map(({ pair }) => [pair.id, pair.savedAt, pair.editNotesAt || '', pair.editNotesByDocument || {}, pair.editNotesByDocumentAt || {}]),
  ]));
}

const GATE_KINDS = new Set(['truth', 'evidence', 'wording', 'structure', 'length', 'letter', 'other']);

function normalizeGate(record) {
  if (!record || typeof record !== 'object' || record.version !== 1 || typeof record.inputDigest !== 'string') return null;
  const patterns = (Array.isArray(record.patterns) ? record.patterns : [])
    .map(item => ({
      summary: String(item?.summary || '').trim().slice(0, 200),
      kind: GATE_KINDS.has(item?.kind) ? item.kind : 'other',
      bundles: [...new Set((Array.isArray(item?.bundles) ? item.bundles : []).filter(id => typeof id === 'string' && id))],
    }))
    .filter(item => item.summary && item.bundles.length > 0);
  return {
    version: 1,
    inputDigest: record.inputDigest,
    checkedAt: typeof record.checkedAt === 'string' ? record.checkedAt : null,
    lastSessionAt: typeof record.lastSessionAt === 'string' ? record.lastSessionAt : null,
    blocked: record.blocked === true,
    patterns,
    editedBundleCount: Number.isInteger(record.editedBundleCount) ? record.editedBundleCount : 0,
  };
}

/** The pre-generation gate's last result, or null. */
export async function readGenerationGate(root) {
  return serialize(async () => normalizeGate((await read(root)).generationGate));
}

/** Store (or, with null, clear) the gate record; the rest of the state is kept. */
export async function writeGenerationGate(root, record) {
  return serialize(async () => {
    const state = await alignModel(root, await read(root));
    const normalized = normalizeGate(record);
    if (normalized) state.generationGate = normalized;
    else delete state.generationGate;
    await write(root, state);
    return normalized;
  });
}

const hasEditNotes = pair => (typeof pair?.editNotes === 'string' && pair.editNotes.trim() !== '')
  || Object.values(pair?.editNotesByDocument || {}).some(text => typeof text === 'string' && text.trim() !== '');

/**
 * Bundles since the last session that a session can learn from, the count
 * SESSION_DUE_COUNT is measured against (user decision, 2026-11-26): a bundle
 * the user edited or wrote edit notes on, or a same-build regeneration (a
 * rejected generation). A bundle sent as generated is "kept" evidence for the
 * watch list only; five of them gave a session nothing to review and, under
 * the window-extension rule, blocked generation with no way to clear it.
 * `countSinceSession` still counts every bundle, for information.
 *
 * `editedPairs`, when given, must be editedPairsSinceSession(state): a caller
 * that already holds it passes it so each pair's documents are not parsed and
 * diffed a second time.
 */
export function reviewableBundleCount(state, editedPairs = null) {
  const since = sinceSession(state);
  const editedIds = Array.isArray(editedPairs) ? new Set(editedPairs.map(({ pair }) => pair.id)) : null;
  const hasContentEdit = pair => (editedIds ? editedIds.has(pair.id) : editDiffs(pair.generated, pair.saved).length > 0);
  const ids = new Set();
  const reusedIds = new Set((state?.pairs || []).filter(pair => pair.reused).map(pair => pair.id));
  for (const pair of state?.pairs || []) {
    if (pair.reused) continue;
    if (!(Date.parse(pair.generatedAt) >= since)) continue;
    if (pair.supersededAt) { if (pair.supersededReason === 'same-build') ids.add(pair.id); continue; }
    if (hasEditNotes(pair) || hasContentEdit(pair)) ids.add(pair.id);
  }
  // Summary rows outlive the 100-pair retention, so an edit whose full pair
  // was pruned by later bundles still counts. They also outlive a model
  // change, which resets the count like a session does.
  const modelChangedAt = Date.parse(state?.modelChangedAt);
  const summariesSince = Number.isFinite(modelChangedAt) ? Math.max(since, modelChangedAt) : since;
  for (const row of state?.summaries || []) {
    if (!(Date.parse(row.at) >= summariesSince) || reusedIds.has(row.id)) continue;
    if (EDIT_OPS.has(row.op) || (row.op === 'regenerated' && row.reason === 'same-build')) ids.add(row.id);
  }
  return ids.size;
}

/**
 * Reviewable bundles since the last session (reviewableBundleCount). A model
 * change resets the store the same way generationGateInputs does, so the two
 * never disagree about whether a session is due.
 */
export async function improvementSessionCount(root) {
  return serialize(async () => {
    const stored = await read(root);
    const state = await alignModel(root, stored);
    if (state !== stored) await write(root, state);
    return reviewableBundleCount(state);
  });
}

/** Read the state and its edited pairs in one consistent snapshot. */
export async function generationGateInputs(root) {
  return serialize(async () => {
    const stored = await read(root);
    const state = await alignModel(root, stored);
    if (state !== stored) await write(root, state);
    const editedPairs = editedPairsSinceSession(state);
    return { state, editedPairs, gate: normalizeGate(state.generationGate) };
  });
}

async function alignModel(root, state) {
  const label = configuredModelLabel();
  // A label file that cannot be read (a CLI run from another folder, a missing
  // config) is not a model change: archiving the pairs and zeroing the counter
  // on it would wipe a session's evidence (2026-12-01).
  if (label === null || state.modelLabel === label) return state;
  if (state.pairs?.length) {
    const archive = path.join(storePath(root), 'archive');
    await fs.promises.mkdir(archive, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(path.join(archive, `${Date.now()}-${crypto.randomUUID()}.json`), JSON.stringify({ modelLabel: state.modelLabel, pairs: state.pairs }), { mode: 0o600 });
  }
  return { ...state, modelLabel: label, countSinceSession: 0, pairs: [], reusedBaselines: [], modelChangedAt: new Date().toISOString() };
}
function prune(state) {
  state.pairs = (state.pairs || []).slice(-MAX_PAIRS);
  if (Array.isArray(state.unmatchedSaves)) state.unmatchedSaves = state.unmatchedSaves.slice(-MAX_UNMATCHED);
  state.summaries = (state.summaries || []).filter(row => Date.parse(row.at) >= Date.now() - SUMMARY_AGE_MS);
  return state;
}

const MAX_REUSED_BASELINES = 30;

/**
 * A reused résumé is not a generation, so it is not a pair yet. Its text is kept
 * so that a later edit or note has a baseline, and becomes a pair only then.
 */
export async function logReusedBaseline({ root, workspaceDir, html, posting, appVersion, careerSnapshotId = null, reusedFrom = null }) {
  return serialize(async () => {
    const state = await alignModel(root, await read(root));
    const workspaceId = idFor(workspaceDir);
    const at = new Date().toISOString();
    for (const prior of state.pairs) {
      if (prior.workspaceId !== workspaceId || prior.supersededAt) continue;
      prior.supersededAt = at;
      prior.supersededReason = 'reused';
    }
    state.reusedBaselines = [...(state.reusedBaselines || []).filter(item => item.workspaceId !== workspaceId), {
      workspaceId, posting: String(posting || ''), generated: documentSnapshot(html), generatedAt: at,
      appVersion: String(appVersion || ''), careerSnapshotId,
      reusedFrom: reusedFrom && typeof reusedFrom === 'object'
        ? { jobId: String(reusedFrom.jobId || ''), company: String(reusedFrom.company || ''), title: String(reusedFrom.title || '') } : null,
    }].slice(-MAX_REUSED_BASELINES);
    await write(root, prune(state));
  });
}

const takeReusedBaseline = (state, workspaceId) => (state.reusedBaselines || []).find(item => item.workspaceId === workspaceId) || null;

const dropReusedBaseline = (state, workspaceId) => {
  if (state.reusedBaselines) state.reusedBaselines = state.reusedBaselines.filter(item => item.workspaceId !== workspaceId);
};

function promoteReusedBaseline(state, baseline) {
  const pair = {
    ...baseline, id: crypto.randomUUID(), saved: baseline.generated, savedAt: baseline.generatedAt,
    build: null, modelLabel: state.modelLabel, careerSourceFrozenAt: null, letterRemoved: false, reused: true,
  };
  pair.reusedFrom = baseline.reusedFrom || null;
  state.pairs.push(pair);
  // A reused pair is not a generation: it never raises the counter.
  dropReusedBaseline(state, baseline.workspaceId);
  return pair;
}

export async function logGeneratedBundle({ root, workspaceDir, html, posting, appVersion, careerSnapshotId = null, careerSourceFrozenAt = null, addedDocument = null }) {
  return serialize(async () => {
    const state = await alignModel(root, await read(root));
    const workspaceId = idFor(workspaceDir);
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    const snapshot = documentSnapshot(html);
    if (!snapshot.resume && !snapshot.letter) throw new Error('Cannot log a bundle without a document panel.');
    dropReusedBaseline(state, workspaceId);
    // A second document joining the folder completes the same application. It
    // is not a regeneration, so the kept document's history stays where it is.
    const joined = addedDocument ? state.pairs.findLast(item => item.workspaceId === workspaceId && !item.supersededAt) : null;
    if (joined) {
      joined.generated = { ...joined.generated, [addedDocument === 'cover' ? 'letter' : 'resume']: addedDocument === 'cover' ? snapshot.letter : snapshot.resume, letterRemoved: false };
      joined.saved = snapshot;
      joined.savedAt = at;
      joined.letterRemoved = false;
      await write(root, prune(state));
      return joined;
    }
    const build = appBuild();
    // A regeneration overwrites the folder's bundle, so the earlier pair was never
    // sent. Whether it was REJECTED is a different question: a regeneration under
    // a different build is a re-run of the posting under new code, and says
    // nothing about the earlier text. The reason is kept so a session can tell
    // the two apart (the 2026-10-19 session read five rebuild re-runs as rejections).
    for (const prior of state.pairs) {
      if (prior.workspaceId !== workspaceId || prior.supersededAt) continue;
      prior.supersededAt = at;
      prior.supersededReason = prior.build == null ? 'unknown-build' : prior.build !== build ? 'rebuild' : 'same-build';
      state.summaries.push({ id: prior.id, at, document: 'bundle', op: 'regenerated', section: '', kind: '', reason: prior.supersededReason });
    }
    const pair = {
      id, workspaceId, posting: String(posting || ''), generated: snapshot, saved: snapshot,
      generatedAt: at, savedAt: at, appVersion: String(appVersion || ''), build, modelLabel: state.modelLabel,
      careerSnapshotId: typeof careerSnapshotId === 'string' && /^[a-f0-9]{64}$/.test(careerSnapshotId) ? careerSnapshotId : null,
      careerSourceFrozenAt: typeof careerSourceFrozenAt === 'string' && Number.isFinite(Date.parse(careerSourceFrozenAt))
        && Date.parse(careerSourceFrozenAt) <= Date.parse(at) ? new Date(careerSourceFrozenAt).toISOString() : null,
      letterRemoved: false,
    };
    state.pairs.push(pair);
    state.countSinceSession = (state.countSinceSession || 0) + 1;
    await write(root, prune(state));
    return pair;
  });
}

/**
 * The user's own stated reasons for their hand edits, typed in the workspace
 * sidebar. Kept on the pair only (never in summary rows), capped and stripped
 * of control characters other than newlines.
 */
export const EDIT_NOTES_MAX_CHARS = 4000;

export function normalizeEditNotes(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    // A tab is a word separator the user typed, not noise; keep the gap.
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')
    .trim()
    .slice(0, EDIT_NOTES_MAX_CHARS)
    .trim();
}

function applyEditNotes(pair, editNotes, document) {
  const text = normalizeEditNotes(editNotes);
  if (document !== undefined) {
    if (!['resume', 'cover'].includes(document)) throw new Error('Edit notes need a resume or cover document.');
    pair.editNotesByDocument ||= {};
    pair.editNotesByDocumentAt ||= {};
    pair.editNotesByDocument[document] = text;
    pair.editNotesByDocumentAt[document] = new Date().toISOString();
    return text;
  }
  if (text) {
    pair.editNotes = text;
    pair.editNotesAt = new Date().toISOString();
  } else {
    delete pair.editNotes;
    delete pair.editNotesAt;
  }
  return text;
}

export async function logBundleEditNotes({ root, workspaceDir, editNotes, document }) {
  return serialize(async () => {
    const state = await alignModel(root, await read(root));
    const baseline = takeReusedBaseline(state, idFor(workspaceDir));
    if (baseline && !normalizeEditNotes(editNotes)) return { editNotes: '', ...(document ? { document } : {}) };
    const pair = baseline ? promoteReusedBaseline(state, baseline)
      : state.pairs.findLast(item => item.workspaceId === idFor(workspaceDir));
    if (!pair) {
      const entry = keepUnmatched(state, workspaceDir, {});
      const text = applyEditNotes(entry, editNotes, document);
      await write(root, prune(state));
      warnUnmatched(workspaceDir, 'edit notes');
      return { editNotes: text, ...(document ? { document } : {}), unmatched: true };
    }
    const text = applyEditNotes(pair, editNotes, document);
    await write(root, state);
    return { editNotes: text, ...(document ? { document } : {}) };
  });
}

export async function bundleEditNotes({ root, workspaceDir }) {
  return serialize(async () => {
    const state = await read(root);
    const pair = (state.pairs || []).findLast(item => item.workspaceId === idFor(workspaceDir))
      ?? (state.unmatchedSaves || []).findLast(item => item.workspaceId === idFor(workspaceDir));
    if (!pair || state.modelLabel !== modelLabel()) return { editNotes: '', editNotesAt: null };
    return {
      editNotes: typeof pair.editNotes === 'string' ? pair.editNotes : '',
      editNotesAt: typeof pair.editNotesAt === 'string' ? pair.editNotesAt : null,
      ...(pair.editNotesByDocument ? { editNotesByDocument: { ...pair.editNotesByDocument }, editNotesByDocumentAt: { ...pair.editNotesByDocumentAt } } : {}),
    };
  });
}

/** When each folder's current application last got résumé edit notes (ms, or 0). */
export async function resumeNoteTimes({ root, workspaceDirs }) {
  return serialize(async () => {
    const state = await read(root);
    return workspaceDirs.map(dir => {
      const workspaceId = idFor(dir);
      const entry = (state.pairs || []).findLast(item => item.workspaceId === workspaceId && !item.supersededAt)
        ?? (state.unmatchedSaves || []).findLast(item => item.workspaceId === workspaceId);
      const own = entry?.editNotesByDocument?.resume;
      const [text, at] = typeof own === 'string'
        ? [own, entry.editNotesByDocumentAt?.resume] : [entry?.editNotes, entry?.editNotesAt];
      return text ? Date.parse(at) || 0 : 0;
    });
  });
}

/** The workspace's unmatched-save entry, updated in place and moved to the end. */
function keepUnmatched(state, workspaceDir, fields) {
  const workspaceId = idFor(workspaceDir);
  const list = Array.isArray(state.unmatchedSaves) ? state.unmatchedSaves : [];
  const previous = list.find(item => item.workspaceId === workspaceId);
  const entry = { ...(previous || {}), workspaceId, workspaceDir: path.resolve(workspaceDir), at: new Date().toISOString() };
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) entry[key] = value;
  state.unmatchedSaves = [...list.filter(item => item.workspaceId !== workspaceId), entry];
  return entry;
}

function warnUnmatched(workspaceDir, what) {
  logger.info(`[ApplicationEdits] ${what} for ${path.resolve(workspaceDir)} kept as an unmatched save: the improvement log has no record of this bundle.`);
}

export async function logSavedBundle({ root, workspaceDir, html, letterRemoved = false, editNotes, editNotesDocument }) {
  return serialize(async () => {
    const state = await alignModel(root, await read(root));
    const baseline = takeReusedBaseline(state, idFor(workspaceDir));
    // An untouched reused copy is nothing to record.
    if (baseline && !letterRemoved && !normalizeEditNotes(editNotes)
      && editDiffs(baseline.generated, documentSnapshot(html)).length === 0) return null;
    const pair = baseline ? promoteReusedBaseline(state, baseline)
      : state.pairs.findLast(item => item.workspaceId === idFor(workspaceDir));
    if (!pair) {
      // No generated baseline to compare with: keep the saved document and any
      // notes for the session, and say so, rather than drop them.
      const entry = keepUnmatched(state, workspaceDir, { saved: documentSnapshot(html), letterRemoved: letterRemoved || undefined });
      if (typeof editNotes === 'string') applyEditNotes(entry, editNotes, editNotesDocument);
      await write(root, prune(state));
      warnUnmatched(workspaceDir, typeof editNotes === 'string' && editNotes.trim() ? 'saved application and edit notes' : 'saved application');
      return null;
    }
    const id = pair.id;
    const at = new Date().toISOString();
    pair.saved = documentSnapshot(html);
    pair.savedAt = at;
    if (typeof editNotes === 'string') applyEditNotes(pair, editNotes, editNotesDocument);
    if (letterRemoved || pair.saved.letterRemoved) {
      pair.generated.letter = null;
      pair.saved.letter = null;
      pair.letterRemoved = 'not needed';
    }
    state.pairs = state.pairs.filter(item => item.id !== id);
    state.pairs.push(pair);
    state.summaries = state.summaries.filter(row => row.id !== id || row.op === 'regenerated');
    state.summaries.push(...editSummaries(pair.generated, pair.saved, id, at));
    if (pair.letterRemoved) state.summaries.push({ id, at, document: 'letter', op: 'not needed', section: '', kind: '' });
    await write(root, prune(state));
    return pair;
  });
}

// Review after SESSION_DUE_COUNT reviewable (edited, noted or rejected)
// bundles; collect more if the evidence is
// insufficient for a supported change. A separate signal reads recurrence
// rather than volume: one section of one document edited in
// RECURRING_MIN_BUNDLES of the last RECURRING_WINDOW accepted bundles logged
// since the last session. It suggests a session; it never starts one.
export const SESSION_DUE_COUNT = 5;
export const RECURRING_WINDOW = 8;
export const RECURRING_MIN_BUNDLES = 4;
const EDIT_OPS = new Set(['added', 'removed', 'rewritten', 'moved', 'indented']);

/**
 * Sections edited in at least `min` of the last `window` accepted bundles
 * since the last session, most recurrent first: [{ document, section,
 * bundles, of }]. Superseded pairs never count (a rebuild re-run or a rejected
 * generation was not sent), and neither does a pair reviewed by a past session.
 */
export function recurringEditSections(state, { window = RECURRING_WINDOW, min = RECURRING_MIN_BUNDLES } = {}) {
  const recent = livePairsSinceSession(state).slice(-window);
  if (recent.length < min) return [];
  const ids = new Set(recent.map(pair => pair.id));
  const bundlesByKey = new Map();
  for (const row of state?.summaries || []) {
    if (!ids.has(row.id) || !EDIT_OPS.has(row.op)) continue;
    const key = JSON.stringify([row.document, row.section || '']);
    if (!bundlesByKey.has(key)) bundlesByKey.set(key, new Set());
    bundlesByKey.get(key).add(row.id);
  }
  return [...bundlesByKey]
    .filter(([, bundles]) => bundles.size >= min)
    .map(([key, bundles]) => { const [document, section] = JSON.parse(key); return { document, section, bundles: bundles.size, of: recent.length }; })
    .sort((left, right) => right.bundles - left.bundles || left.document.localeCompare(right.document) || left.section.localeCompare(right.section));
}

export async function improvementStatus(root) {
  return serialize(async () => {
    const stored = await read(root);
    const state = await alignModel(root, stored);
    if (state !== stored) await write(root, state);
    const count = reviewableBundleCount(state);
    const recurring = recurringEditSections(state);
    const gate = normalizeGate(state.generationGate);
    const generationGate = gate
      ? { blocked: gate.blocked, checkedAt: gate.checkedAt, patterns: gate.patterns.map(item => ({ summary: item.summary, count: item.bundles.length })) }
      : null;
    const careerDataHistory = await careerImportStatus(root);
    // A damaged watch list must not hide the counter; the session CLI reports the parse error itself.
    const watchlist = await watchlistStatus(root).catch(() => ({ unreadable: true }));
    const unmatchedSaves = (state.unmatchedSaves || []).length;
    const reusedEntries = reusedPairsSinceSession(state);
    const reusedEdits = {
      count: reusedEntries.length,
      pairs: reusedEntries.map(({ pair, diffs }) => ({
        id: pair.id, jobId: pair.reusedFrom?.jobId ?? null, company: pair.reusedFrom?.company ?? null,
        title: pair.reusedFrom?.title ?? null, diffs: diffs.length,
      })),
    };
    return { reusedEdits, count, bundlesSinceSession: state.countSinceSession || 0, unmatchedSaves, due: count >= SESSION_DUE_COUNT, earlyDue: recurring.length > 0, recurring, modelLabel: state.modelLabel, generationGate, careerDataHistory, watchlist };
  });
}

/** Full private source evidence is available only through the local session CLI. */
export async function applicationCareerHistory({ root, snapshotRoot, pairId }) {
  const pair = await serialize(async () => (await read(root)).pairs?.find(item => item.id === pairId));
  if (!pair) throw new Error('Application improvement pair not found in the retained evidence.');
  return { pairId: pair.id, ...await careerImportReview({ root, snapshotRoot, careerSnapshotId: pair.careerSnapshotId, careerSourceFrozenAt: pair.careerSourceFrozenAt, generatedAt: pair.generatedAt, savedAt: pair.savedAt }) };
}

export async function resetImprovementCounter(root) {
  return serialize(async () => {
    const state = await alignModel(root, await read(root));
    state.countSinceSession = 0;
    state.lastSessionAt = new Date().toISOString();
    // The session reviewed the recurring edits, so the refusal it answered ends here.
    delete state.generationGate;
    await write(root, state);
  });
}

const idList = (value, label) => {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !id)) throw new Error(`Frozen regression set: ${label} must be an array of non-empty pair ids.`);
  return value;
};

/** Replaces the private frozen regression set's pairs: drops by id, then appends full copies of retained pairs by id. */
export async function refreshFrozenRegressionSet(root, { add = [], drop = [] } = {}) {
  return serialize(async () => {
    assertImprovementFolderWritable(root);
    const target = path.join(storePath(root), 'frozen-regression.json');
    let current;
    try { current = JSON.parse(await fs.promises.readFile(target, 'utf8')); }
    catch (error) { if (error?.code === 'ENOENT') current = []; else throw error; }
    if (!Array.isArray(current)) throw new Error('Frozen regression set: frozen-regression.json is not an array.');
    const state = await read(root);
    idList(add, 'add');
    idList(drop, 'drop');
    const frozenIds = new Set(current.map(pair => pair?.id));
    for (const id of drop) if (!frozenIds.has(id)) throw new Error(`Frozen regression set: cannot drop ${id}, it is not in the frozen set.`);
    const kept = current.filter(pair => !drop.includes(pair?.id));
    const keptIds = new Set(kept.map(pair => pair?.id));
    const added = [];
    for (const id of add) {
      const pair = state.pairs.find(item => item.id === id);
      if (!pair) throw new Error(`Frozen regression set: cannot add ${id}, it is not a retained pair.`);
      if (keptIds.has(id)) throw new Error(`Frozen regression set: cannot add ${id}, it is already in the frozen set.`);
      if (pair.reused) throw new Error(`Frozen regression set: cannot add ${id}, it is a reused résumé, not a generation.`);
      keptIds.add(id);
      added.push(structuredClone(pair));
    }
    const result = [...kept, ...added];
    await fs.promises.mkdir(storePath(root), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.promises.writeFile(tmp, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
      await fs.promises.rename(tmp, target);
    } finally { await fs.promises.unlink(tmp).catch(() => {}); }
    return { count: result.length, added: [...add], dropped: [...drop] };
  });
}
