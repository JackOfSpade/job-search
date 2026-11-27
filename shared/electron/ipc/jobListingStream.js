/**
 * Saved listing stream: the one boundary between the Job Search side (which
 * scrapes) and the Job Board side (which scores and shows cards).
 *
 * The Search side appends a record for each listing as soon as it has it. The
 * Board side reads from its own saved position, whenever it runs. Nothing is
 * commanded across this boundary and nothing is shared in memory, so either
 * side can be closed, restarted or rebuilt without stopping the other: the
 * stream on disk is the buffer.
 *
 * Layout, under one stream root:
 *
 *   <root>/<streamKey>/stream.json         { version, streamId, label, createdAt }
 *   <root>/<streamKey>/<YYYY-MM-DD>.jsonl  append-only, one record per line (UTC day)
 *
 * `streamKey` is a fixed-length hash of the stream id (a Job Search module's
 * id), so an unusual id can never escape the root or exceed a name limit.
 *
 * Records (every record has `v`, `type`, `at`):
 *
 *   listing  { key, runId, sourceId, query, queryIndex, page, job }
 *            A listing as scraped. `key` is its stable identity: a later
 *            record with the same key is the same listing, so reading a record
 *            twice is harmless.
 *   update   { key, runId, sourceId, job }
 *            The same listing with more known about it (a description that
 *            arrived later, for example). The reader re-evaluates that card.
 *   member-outcomes { key, runId, sourceId, members }
 *            Coordinator runs only. What the post-gather screen decided for
 *            each member brief about a listing already written (or dropped
 *            from the run). It has no `job`; a reader that expects one skips it.
 *   status   { code, runId?, sourceId?, ... }
 *            What the Search side is doing ("Glassdoor query 3 of 10", "Indeed
 *            stopped for a check"). Shown read-only by the reader; never a
 *            command. `run-started` carries the run's inputs under `run`.
 *
 * One writer per stream (the app that owns the Search module); any number of
 * readers, each with its own position `{ day, offset }` (a byte offset into
 * that day's file). A reader only consumes complete lines, so a line the
 * writer is still writing is simply read on the next pass. Old day files are
 * removed by age, never by reader confirmation: several readers may be at
 * different positions. A reader whose position names a removed file continues
 * from the oldest file that is left.
 *
 * No Electron imports: the root is always passed in, so this is testable in
 * the plain-node test runner and usable from either app.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sourceJobKey } from '../../src/utils/jobIdentity.js';
import { mirrorListingStreamRecords } from '../bigquery/bigQueryMirror.js';

export const JOB_LISTING_STREAM_VERSION = 1;
export const JOB_LISTING_STREAM_RECORD_TYPES = Object.freeze(['listing', 'update', 'status', 'member-outcomes']);
/** Day files older than this are removed (about 30 days). */
export const JOB_LISTING_STREAM_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Most records one read returns, so a long backlog is taken in steps. */
export const JOB_LISTING_STREAM_READ_LIMIT = 500;

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const META_FILE = 'stream.json';

function validStreamId(streamId) {
  return typeof streamId === 'string' && streamId.trim().length > 0 && streamId.length <= 512;
}

/** Folder name for a stream id: fixed length, safe for any id. */
export function jobListingStreamKey(streamId) {
  if (!validStreamId(streamId)) return null;
  return crypto.createHash('sha256').update(streamId, 'utf8').digest('hex').slice(0, 32);
}

function streamDir(root, streamId) {
  const key = jobListingStreamKey(streamId);
  if (!key || typeof root !== 'string' || !path.isAbsolute(root)) return null;
  return path.join(root, key);
}

/** UTC day of a timestamp, as used for day-file names. */
export function jobListingStreamDay(at) {
  const time = Number(at);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * The stable identity of a listing in the stream. Two records with the same
 * key are the same listing, whichever run or page they came from.
 */
export function jobListingStreamKeyFor(job) {
  const key = sourceJobKey(job);
  return typeof key === 'string' && key ? key : null;
}

/** The position a new reader starts from: the beginning of everything kept. */
export function jobListingStreamStart() {
  return { day: null, offset: 0 };
}

export function normalizeJobListingStreamPosition(position) {
  const day = typeof position?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(position.day) ? position.day : null;
  const offset = Number.isSafeInteger(position?.offset) && position.offset >= 0 ? position.offset : 0;
  return day ? { day, offset } : jobListingStreamStart();
}

// One append at a time per stream directory within this process. Another
// process never writes the same stream (one writer per stream).
const appendChains = new Map();
function serialized(dir, work) {
  const previous = appendChains.get(dir) || Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  appendChains.set(dir, next);
  const clear = () => { if (appendChains.get(dir) === next) appendChains.delete(dir); };
  next.then(clear, clear);
  return next;
}

async function ensureStreamMeta(dir, streamId, label, at) {
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const metaPath = path.join(dir, META_FILE);
  let meta = null;
  try { meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')); } catch { meta = null; }
  const wantedLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 200) : (meta?.label || '');
  if (meta?.streamId === streamId && meta.label === wantedLabel) return;
  const next = {
    version: JOB_LISTING_STREAM_VERSION,
    streamId,
    label: wantedLabel,
    createdAt: Number.isFinite(meta?.createdAt) ? meta.createdAt : at,
  };
  const tmp = `${metaPath}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 });
  await fs.promises.rename(tmp, metaPath);
}

const MAX_RECORD_MEMBERS = 64;
const MEMBER_OUTCOME_DROPS = new Set(['country', 'window', 'platform', 'cap', 'read']);

/**
 * A Coordinator record names each member brief and what the search already
 * decided for it (its page title screen, a settings drop). Anything else in
 * the field is not kept, and the field stays small.
 */
export function normalizeJobListingStreamMembers(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [memberId, outcome] of Object.entries(value).slice(0, MAX_RECORD_MEMBERS)) {
    if (typeof memberId !== 'string' || !memberId || memberId.length > 300) continue;
    const source = outcome && typeof outcome === 'object' && !Array.isArray(outcome) ? outcome : {};
    const role = source.roleScreen && typeof source.roleScreen === 'object' && !Array.isArray(source.roleScreen)
      && typeof source.roleScreen.outcome === 'string'
      ? {
          outcome: source.roleScreen.outcome.slice(0, 40),
          ...(typeof source.roleScreen.reason === 'string' ? { reason: source.roleScreen.reason.slice(0, 400) } : {}),
          ...(typeof source.roleScreen.via === 'string' ? { via: source.roleScreen.via.slice(0, 40) } : {}),
        }
      : null;
    out[memberId] = {
      ...(role ? { roleScreen: role } : {}),
      ...(MEMBER_OUTCOME_DROPS.has(source.drop) ? { drop: source.drop } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeRecord(record, at) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (!JOB_LISTING_STREAM_RECORD_TYPES.includes(record.type)) return null;
  const base = { v: JOB_LISTING_STREAM_VERSION, type: record.type, at };
  if (record.type === 'status') {
    if (typeof record.code !== 'string' || !record.code) return null;
    const { v: _v, type: _type, at: _at, ...rest } = record;
    return { ...base, ...rest };
  }
  if (record.type === 'member-outcomes') {
    const members = normalizeJobListingStreamMembers(record.members);
    if (!members || typeof record.key !== 'string' || !record.key) return null;
    return {
      ...base,
      key: record.key,
      runId: typeof record.runId === 'string' ? record.runId : null,
      sourceId: typeof record.sourceId === 'string' ? record.sourceId : null,
      members,
    };
  }
  const job = record.job && typeof record.job === 'object' && !Array.isArray(record.job) ? record.job : null;
  if (!job) return null;
  // A row with neither a title nor a link is not a listing anyone can read.
  const named = value => typeof value === 'string' && value.trim().length > 0;
  if (!named(job.title) && !named(job.url)) return null;
  const key = typeof record.key === 'string' && record.key ? record.key : jobListingStreamKeyFor(job);
  if (!key) return null;
  return {
    ...base,
    key,
    runId: typeof record.runId === 'string' ? record.runId : null,
    sourceId: typeof record.sourceId === 'string' ? record.sourceId : (typeof job.source === 'string' ? job.source : null),
    ...(record.type === 'listing' ? {
      query: typeof record.query === 'string' ? record.query : '',
      queryIndex: Number.isSafeInteger(record.queryIndex) ? record.queryIndex : null,
      page: Number.isSafeInteger(record.page) ? record.page : null,
    } : {}),
    ...(normalizeJobListingStreamMembers(record.members) ? { members: normalizeJobListingStreamMembers(record.members) } : {}),
    job,
  };
}

/**
 * Append records to a stream and make them durable before returning.
 * Returns `{ appended, skipped }`. Records that are not well-formed are
 * skipped and counted, never written. `now` is the caller's timestamp.
 */
export async function appendJobListingStreamRecords(root, streamId, records, { now, label = '' } = {}) {
  const dir = streamDir(root, streamId);
  const at = Number(now);
  if (!dir) throw new Error('A stream root and stream id are required.');
  if (!Number.isFinite(at)) throw new Error('A timestamp is required to append to a listing stream.');
  const list = (Array.isArray(records) ? records : []).map(record => normalizeRecord(record, at));
  const good = list.filter(Boolean);
  const skipped = list.length - good.length;
  if (good.length === 0) return { appended: 0, skipped };
  return serialized(dir, async () => {
    await ensureStreamMeta(dir, streamId, label, at);
    const filePath = path.join(dir, `${jobListingStreamDay(at)}.jsonl`);
    const handle = await fs.promises.open(filePath, 'a+', 0o600);
    try {
      // A crash can leave an unterminated last line. Start on a fresh line so
      // that torn line swallows nothing of this append.
      const { size } = await handle.stat();
      let separator = '';
      if (size > 0) {
        const last = Buffer.alloc(1);
        await handle.read(last, 0, 1, size - 1);
        if (last[0] !== 0x0a) separator = '\n';
      }
      await handle.writeFile(`${separator}${good.map(record => JSON.stringify(record)).join('\n')}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    mirrorListingStreamRecords(streamId, good);
    return { appended: good.length, skipped };
  });
}

async function dayFiles(dir) {
  let names;
  try { names = await fs.promises.readdir(dir); } catch { return []; }
  return names.map(name => DAY_FILE.exec(name)?.[1]).filter(Boolean).sort();
}

/**
 * Read complete records after `position`.
 *
 * Returns `{ records, position, atEnd }`. Each returned record carries
 * `next`: the position just after it, which is what a reader saves once it
 * has fully handled that record. `position` is the position after the last
 * returned record (unchanged when nothing was read). A line that does not
 * parse is passed over; a last line with no newline yet is left for later.
 */
export async function readJobListingStream(root, streamId, position, { limit = JOB_LISTING_STREAM_READ_LIMIT } = {}) {
  const dir = streamDir(root, streamId);
  const max = Math.max(1, Math.floor(Number(limit) || JOB_LISTING_STREAM_READ_LIMIT));
  let current = normalizeJobListingStreamPosition(position);
  const records = [];
  if (!dir) return { records, position: current, atEnd: true };
  const days = await dayFiles(dir);
  if (days.length === 0) return { records, position: current, atEnd: true };
  // A position before the oldest kept file (first read, or its file was
  // removed by age) continues from the oldest file that is left.
  let index = current.day ? days.findIndex(day => day >= current.day) : 0;
  if (index === -1) return { records, position: current, atEnd: true };
  if (days[index] !== current.day) current = { day: days[index], offset: 0 };
  let atEnd = false;
  while (records.length < max) {
    const day = days[index];
    const isNewest = index === days.length - 1;
    let buffer;
    try { buffer = await fs.promises.readFile(path.join(dir, `${day}.jsonl`)); } catch (error) {
      // Only a file that is really gone is passed over. Any other failure must
      // not move the position past listings nobody has read.
      if (error?.code !== 'ENOENT') throw error;
      buffer = Buffer.alloc(0);
    }
    let offset = Math.min(current.offset, buffer.length);
    let fileDone = false;
    while (records.length < max) {
      if (offset >= buffer.length) { fileDone = true; break; }
      const end = buffer.indexOf(0x0a, offset);
      if (end === -1) {
        // No newline yet. In the newest file the writer may still be writing
        // this line, so leave it for the next read. In an older file the
        // writer has moved on: the line was torn by a crash and is passed over.
        if (!isNewest) offset = buffer.length;
        fileDone = true;
        break;
      }
      const line = buffer.toString('utf8', offset, end).trim();
      offset = end + 1;
      if (!line) continue;
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { parsed = null; }
      if (!parsed || !JOB_LISTING_STREAM_RECORD_TYPES.includes(parsed.type)) continue;
      records.push({ ...parsed, next: { day, offset } });
    }
    current = { day, offset };
    if (!fileDone) break; // the read limit was reached inside this file
    if (isNewest) { atEnd = true; break; }
    // The newest file stays the position so later appends to it are read;
    // an older, finished file is left behind.
    index += 1;
    current = { day: days[index], offset: 0 };
  }
  return { records, position: current, atEnd };
}

/**
 * Where a bounded report read should start so it covers the newest records:
 * the oldest of the newest `maxDays` day files that still fits `maxBytes` in
 * total, or, when the newest file alone is larger, a line start near its end.
 * Returns `{ position, complete }` (`complete` is true when the window begins
 * at the start of the oldest kept file), or null for an empty or missing stream.
 */
export async function jobListingStreamTailPosition(root, streamId, { maxDays = 3, maxBytes = 32 * 1024 * 1024 } = {}) {
  const dir = streamDir(root, streamId);
  if (!dir) return null;
  const days = await dayFiles(dir);
  if (days.length === 0) return null;
  let total = 0;
  let chosen = null;
  for (let i = days.length - 1; i >= 0 && days.length - i <= maxDays; i -= 1) {
    let size;
    try { size = (await fs.promises.stat(path.join(dir, `${days[i]}.jsonl`))).size; } catch { continue; }
    if (chosen !== null && total + size > maxBytes) break;
    if (chosen === null && size > maxBytes) {
      // One oversized newest file: start at the first line start inside its last `maxBytes`.
      const handle = await fs.promises.open(path.join(dir, `${days[i]}.jsonl`), 'r');
      try {
        const from = size - maxBytes;
        const buffer = Buffer.alloc(Math.min(1024 * 1024, maxBytes));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
        const newline = buffer.subarray(0, bytesRead).indexOf(0x0a);
        return { position: { day: days[i], offset: newline === -1 ? size : from + newline + 1 }, complete: false };
      } finally {
        await handle.close();
      }
    }
    total += size;
    chosen = i;
  }
  if (chosen === null) return null;
  return { position: { day: days[chosen], offset: 0 }, complete: chosen === 0 };
}

/** How much of the newest file's end is searched for its last status. */
const STATUS_TAIL_BYTES = 1024 * 1024;

/**
 * The newest status record in a stream (without its run inputs), or null. Only
 * the end of each day file is read, newest first until one names a status, so a reader far
 * behind can still say what the search is doing now.
 */
export async function readLatestJobListingStreamStatus(root, streamId) {
  const dir = streamDir(root, streamId);
  if (!dir) return null;
  for (const day of (await dayFiles(dir)).reverse()) {
    let handle;
    try { handle = await fs.promises.open(path.join(dir, `${day}.jsonl`), 'r'); } catch { continue; }
    let lines;
    try {
      const { size } = await handle.stat();
      if (size === 0) continue;
      const start = Math.max(0, size - STATUS_TAIL_BYTES);
      const buffer = Buffer.alloc(size - start);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
      const text = buffer.toString('utf8', 0, bytesRead);
      // Only complete lines: the first may be cut by the window, the last may still be being written.
      lines = text.slice(start > 0 ? text.indexOf('\n') + 1 : 0, text.lastIndexOf('\n') + 1).split('\n');
    } finally {
      await handle.close();
    }
    for (const line of lines.reverse()) {
      if (!line.includes('"type":"status"')) continue;
      try {
        const { run: _run, ...status } = JSON.parse(line);
        if (status.type === 'status' && typeof status.code === 'string' && status.code) return status;
      } catch { /* not a whole record */ }
    }
  }
  return null;
}

/** Remove day files older than the retention age. Returns how many were removed. */
export async function pruneJobListingStream(root, streamId, { now, maxAgeMs = JOB_LISTING_STREAM_RETENTION_MS } = {}) {
  const dir = streamDir(root, streamId);
  const at = Number(now);
  if (!dir || !Number.isFinite(at)) return 0;
  const cutoffDay = jobListingStreamDay(at - Math.max(0, Number(maxAgeMs) || 0));
  let removed = 0;
  for (const day of await dayFiles(dir)) {
    // A day file is removed only once the whole day is older than the cutoff.
    if (day >= cutoffDay) continue;
    try { await fs.promises.unlink(path.join(dir, `${day}.jsonl`)); removed += 1; } catch { /* already gone */ }
  }
  return removed;
}

/** A suggested total for an explicit `maxBytes` (about 1 GiB). Not applied by default. */
export const JOB_LISTING_STREAM_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

/**
 * Keep the streams small: remove day files past the retention age. Only when a
 * caller passes `maxBytes` (never by default: reader positions are unknown
 * here) are the oldest day files of all streams removed while they together
 * exceed it. The newest day file of each stream is never removed (it may be
 * written to or about to be read). A reader behind a removed file continues
 * from the oldest one left, as for age pruning. Never throws.
 * Returns `{ ageRemoved, capRemoved, bytesBefore, bytesAfter, streams }`.
 */
export async function runJobListingStreamMaintenance(root, { now, maxAgeMs = JOB_LISTING_STREAM_RETENTION_MS, maxBytes = null } = {}) {
  const result = { ageRemoved: 0, capRemoved: 0, bytesBefore: 0, bytesAfter: 0, streams: 0 };
  try {
    const at = Number(now);
    if (!Number.isFinite(at)) return result;
    const streams = await listJobListingStreams(root);
    result.streams = streams.length;
    for (const { streamId } of streams) {
      try { result.ageRemoved += await pruneJobListingStream(root, streamId, { now: at, maxAgeMs }); } catch { /* next stream */ }
    }
    const files = [];
    for (const { streamId } of streams) {
      const dir = streamDir(root, streamId);
      const days = await dayFiles(dir);
      for (let i = 0; i < days.length; i += 1) {
        let size = 0;
        try { size = (await fs.promises.stat(path.join(dir, `${days[i]}.jsonl`))).size; } catch { continue; }
        result.bytesBefore += size;
        files.push({ dir, day: days[i], size, newest: i === days.length - 1 });
      }
    }
    let total = result.bytesBefore;
    // The byte cap is opt-in: readers keep their positions elsewhere, so a cap here could delete days a reader
    // has not consumed yet. Default maintenance removes by age only.
    const limit = maxBytes == null ? Infinity : Math.max(0, Number(maxBytes) || 0);
    // Oldest first across all streams; the newest day of a stream stays.
    for (const file of files.filter(entry => !entry.newest).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : (a.dir < b.dir ? -1 : 1)))) {
      if (total <= limit) break;
      try { await fs.promises.unlink(path.join(file.dir, `${file.day}.jsonl`)); total -= file.size; result.capRemoved += 1; } catch { /* already gone */ }
    }
    result.bytesAfter = Math.max(0, total);
  } catch { /* maintenance is best effort */ }
  return result;
}

/** Every stream under the root: `{ streamId, label, createdAt }`, oldest first. */
export async function listJobListingStreams(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return [];
  let names;
  try { names = await fs.promises.readdir(root); } catch { return []; }
  const streams = [];
  for (const name of names) {
    if (!/^[a-f0-9]{32}$/u.test(name)) continue;
    try {
      const meta = JSON.parse(await fs.promises.readFile(path.join(root, name, META_FILE), 'utf8'));
      if (validStreamId(meta?.streamId) && jobListingStreamKey(meta.streamId) === name) {
        streams.push({ streamId: meta.streamId, label: typeof meta.label === 'string' ? meta.label : '', createdAt: Number(meta.createdAt) || 0 });
      }
    } catch { /* not a stream folder */ }
  }
  return streams.sort((a, b) => a.createdAt - b.createdAt || (a.streamId < b.streamId ? -1 : 1));
}

/** Remove a stream entirely (its Search module was deleted). */
export async function removeJobListingStream(root, streamId) {
  const dir = streamDir(root, streamId);
  if (!dir) return false;
  await fs.promises.rm(dir, { recursive: true, force: true });
  return true;
}
