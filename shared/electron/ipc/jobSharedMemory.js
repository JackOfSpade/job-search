/**
 * Scan memory and Board deletions, shared by Job Search and Job Board.
 * Two JSON files in the shared app data folder (or beside the canvas file when
 * no shared root is configured). A file that exists but cannot be read or
 * parsed is never overwritten.
 */
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../logger.js';
import { atomicWriteFile } from '../utils/atomicWrite.js';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { historyPathForCanvas } from './jobsHistory.js';
import { mergeScanEntry, scanEntryRecency } from '../../src/utils/jobSharedMemory.js';

export const SCAN_MEMORY_FILE = 'job-scan-memory.json';
export const BOARD_DELETIONS_FILE = 'job-board-deletions.json';
export const MAX_SCAN_ENTRIES = 500;
export const MAX_BOARD_DELETIONS = 20000;

const isObj = value => !!value && typeof value === 'object' && !Array.isArray(value);
const cleanKeys = keys => [...new Set((Array.isArray(keys) ? keys : []).filter(k => typeof k === 'string' && k))];

function fileFor(canvasFilePath, name) {
  const history = historyPathForCanvas(canvasFilePath);
  return history ? path.join(path.dirname(history), name) : null;
}

/** { ok: true, data } (data null when missing) or { ok: false, error }. */
async function readJson(file, valid) {
  let text;
  try {
    text = await fs.promises.readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { ok: true, data: null };
    return { ok: false, error };
  }
  try {
    const data = JSON.parse(text);
    if (!valid(data)) return { ok: false, error: new Error('unexpected shape') };
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error };
  }
}

const validScan = data => isObj(data) && isObj(data.entries);
const validDeletions = data => isObj(data) && Array.isArray(data.keys);

async function update(file, valid, empty, change) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  return withCrossProcessLock(`${file}.lock`, async () => {
    const read = await readJson(file, valid);
    if (!read.ok) {
      logger.error?.(`Refusing to overwrite unreadable ${file}: ${read.error?.message || read.error}`);
      return { ok: false, reason: 'unreadable' };
    }
    const next = change(read.data || empty());
    await atomicWriteFile(file, JSON.stringify(next));
    return { ok: true };
  });
}

export async function loadScanMemory(canvasFilePath, keys) {
  const file = fileFor(canvasFilePath, SCAN_MEMORY_FILE);
  if (!file) return {};
  const read = await readJson(file, validScan);
  if (!read.ok) { logger.error?.(`Unreadable ${file}: ${read.error?.message || read.error}`); return {}; }
  const entries = read.data?.entries || {};
  const wanted = Array.isArray(keys) ? cleanKeys(keys) : Object.keys(entries);
  const out = {};
  for (const key of wanted) if (Object.hasOwn(entries, key) && isObj(entries[key])) out[key] = entries[key];
  return out;
}

export async function saveScanMemory(canvasFilePath, entriesByKey) {
  const file = fileFor(canvasFilePath, SCAN_MEMORY_FILE);
  if (!file || !isObj(entriesByKey)) return { ok: false, reason: 'invalid' };
  return update(file, validScan, () => ({ version: 1, entries: {} }), data => {
    const entries = { ...data.entries };
    for (const [key, entry] of Object.entries(entriesByKey)) {
      if (!key || !isObj(entry)) continue;
      entries[key] = mergeScanEntry(Object.hasOwn(entries, key) ? entries[key] : {}, entry);
    }
    const newest = Object.entries(entries)
      .sort((a, b) => scanEntryRecency(b[1]) - scanEntryRecency(a[1]))
      .slice(0, MAX_SCAN_ENTRIES);
    return { version: 1, entries: Object.fromEntries(newest) };
  });
}

export async function loadBoardDeletions(canvasFilePath) {
  const file = fileFor(canvasFilePath, BOARD_DELETIONS_FILE);
  if (!file) return [];
  const read = await readJson(file, validDeletions);
  if (!read.ok) { logger.error?.(`Unreadable ${file}: ${read.error?.message || read.error}`); return []; }
  return cleanKeys(read.data?.keys);
}

export async function addBoardDeletions(canvasFilePath, keys) {
  const file = fileFor(canvasFilePath, BOARD_DELETIONS_FILE);
  const add = cleanKeys(keys);
  if (!file || add.length === 0) return { ok: !!file };
  return update(file, validDeletions, () => ({ version: 1, keys: [] }), data => {
    const addSet = new Set(add);
    const kept = cleanKeys(data.keys).filter(k => !addSet.has(k));
    return { version: 1, keys: [...kept, ...add].slice(-MAX_BOARD_DELETIONS) };
  });
}

export async function removeBoardDeletions(canvasFilePath, keys) {
  const file = fileFor(canvasFilePath, BOARD_DELETIONS_FILE);
  const drop = new Set(cleanKeys(keys));
  if (!file || drop.size === 0) return { ok: !!file };
  return update(file, validDeletions, () => ({ version: 1, keys: [] }), data => (
    { version: 1, keys: cleanKeys(data.keys).filter(k => !drop.has(k)) }
  ));
}

/** Handler bodies for the two channels (registered in main.js for both apps). */
export async function handleJobScanMemory({ canvasFilePath, op, keys, entries } = {}) {
  if (op === 'load') return { entries: await loadScanMemory(canvasFilePath, keys) };
  if (op === 'save') return saveScanMemory(canvasFilePath, entries);
  throw new Error('job-scan-memory: unknown op');
}

export async function handleJobBoardDeletions({ canvasFilePath, op, keys } = {}) {
  if (op === 'load') return { keys: await loadBoardDeletions(canvasFilePath) };
  if (op === 'add') return addBoardDeletions(canvasFilePath, keys);
  if (op === 'remove') return removeBoardDeletions(canvasFilePath, keys);
  throw new Error('job-board-deletions: unknown op');
}
