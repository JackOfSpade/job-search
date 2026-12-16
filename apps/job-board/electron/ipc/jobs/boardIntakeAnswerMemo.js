// Finished per-listing AI answers of a Board intake step, kept when the step is
// stopped (Pause & save) or fails, so the next step does not buy them again.
// Kept in memory per listing store and in a sidecar file beside the store (a
// quit may follow Pause & save). An uninterrupted step writes no file.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const ANSWER_MEMO_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const ANSWER_MEMO_MAX_ENTRIES = 3000;
export const answerMemoPath = storePath => `${storePath}.paused-answers.json`;

const text = value => (typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value));

/** Hash of the stage and of everything the stage's prompt judges; a changed listing, career or preference misses. */
export function answerKey({ stage, careerSnapshotId = null, job, identity = '', jobPreferences = null, preferencePlan = null }) {
  const j = job || {};
  const parts = [stage, careerSnapshotId || '', identity, text(j.title), text(j.company), text(j.location),
    text(j.salary ?? j.salaryRange ?? j.compensation), text(j.description ?? j.descriptionText ?? j.jobDescription ?? j.snippet)];
  if (stage === 'preference') parts.push(text(jobPreferences), JSON.stringify(preferencePlan ?? null));
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** A hash of any other text (a whole prompt), for the stage that has no per-listing form. */
export const answerKeyOfText = (stage, ...values) => crypto.createHash('sha256').update(JSON.stringify([stage, ...values.map(text)])).digest('hex');

const registry = new Map();

export function boardAnswerMemo(storePath, { now = () => Date.now() } = {}) {
  let memo = registry.get(storePath);
  if (memo) { memo.now = now; return memo; }
  const entries = new Map();
  const onDisk = new Set();
  let loaded = false;
  let touched = new Set();
  let reused = 0;
  const file = answerMemoPath(storePath);
  const prune = () => {
    const cutoff = memo.now() - ANSWER_MEMO_MAX_AGE_MS;
    for (const [key, entry] of entries) if (!(entry.at > cutoff)) entries.delete(key);
    if (entries.size > ANSWER_MEMO_MAX_ENTRIES) {
      const newest = [...entries].sort((a, b) => b[1].at - a[1].at).slice(0, ANSWER_MEMO_MAX_ENTRIES);
      entries.clear();
      for (const [key, entry] of newest) entries.set(key, entry);
    }
  };
  const write = async () => {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify({ version: 1, entries: Object.fromEntries(entries) }));
    await fs.promises.rename(tmp, file);
    onDisk.clear();
    for (const key of entries.keys()) onDisk.add(key);
  };
  const remove = async () => { await fs.promises.rm(file, { force: true }).catch(() => {}); onDisk.clear(); };
  memo = {
    now,
    /** Start of a step: reads the sidecar once per process; a corrupt or unreadable file is ignored. */
    async beginStep() {
      touched = new Set();
      reused = 0;
      if (loaded) return;
      loaded = true;
      try {
        const parsed = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        if (parsed?.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
          for (const [key, entry] of Object.entries(parsed.entries)) {
            if (entry && typeof entry === 'object' && Number.isFinite(entry.at) && 'value' in entry && !entries.has(key)) { entries.set(key, entry); onDisk.add(key); }
          }
        }
      } catch { /* absent, corrupt or unreadable: no kept answers */ }
      prune();
    },
    get(key) {
      const entry = entries.get(key);
      if (!entry || !(entry.at > memo.now() - ANSWER_MEMO_MAX_AGE_MS)) return undefined;
      touched.add(key);
      reused += 1;
      return { value: structuredClone(entry.value) };
    },
    /** `call: true` marks a raw AI response kept only to resume a stage; a finished step no longer needs it. */
    set(key, value, { call = false } = {}) {
      if (value === undefined) return;
      entries.set(key, call ? { at: memo.now(), value, call: true } : { at: memo.now(), value });
      touched.add(key);
    },
    /** The step ended by throwing: keep what it has, in the sidecar too. Returns the count kept. */
    async keep() {
      prune();
      try {
        if (entries.size > 0) await write();
        else if (onDisk.size > 0) await remove();
      } catch { /* the in-memory answers still serve the next step */ }
      return entries.size;
    },
    /** The step finished: the answers it used or made are in the store now. Nothing is written unless a file exists. */
    async complete() {
      let changed = false;
      for (const key of touched) { entries.delete(key); if (onDisk.delete(key)) changed = true; }
      touched = new Set();
      for (const [key, entry] of entries) if (entry.call) { entries.delete(key); if (onDisk.delete(key)) changed = true; }
      try {
        if (entries.size === 0) { if (changed || onDisk.size > 0) await remove(); }
        else if (changed) await write();
      } catch { /* a leftover file only holds answers that expire */ }
      return entries.size;
    },
    stats: () => ({ kept: entries.size, reused }),
    size: () => entries.size,
  };
  registry.set(storePath, memo);
  return memo;
}

/** The Board's listing store was removed: drop its in-memory memo and its sidecar file. */
export async function removeBoardAnswerMemo(storePath) {
  registry.delete(storePath);
  await fs.promises.rm(answerMemoPath(storePath), { force: true }).catch(() => {});
}

/** For tests: forget the in-memory memo, as a restart does. */
export function __dropAnswerMemosForTests() { registry.clear(); }
