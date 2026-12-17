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
 *            each member about a listing already written (or dropped
 *            from the run). It has no `job`; a reader that expects one skips it.
 *   withdraw { key, runId, sourceId, reason? }
 *            The run takes back a listing it wrote: a later Solve replaced
 *            the source's set, or found the listing closed. It has no `job`.
 *            The reader takes that run's card down; a later listing record
 *            of the same key brings it back.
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
 * from the oldest file that is left. The one exception: a Job Board that is
 * full holds its oldest unread day (`board-stream-holds.json` at the root), and
 * that day and every later one are kept until it reads past them.
 *
 * Each stream folder also holds `send-index.ndjson`, a small append-only
 * index the writer keeps beside its appends: for every run its first and last
 * day, and for every day the listing keys that had text, each key's content
 * mark (its newest record that day), the keys each run wrote and the runs that
 * started. A Solve or a run's end reads it instead of the whole stream
 * (readJobListingStreamIndex), so a run's days held only in BigQuery are not
 * fetched just to learn what was already sent (2026-11-27: a run's end fetched
 * 91 MB for nothing new). Version 1 lines lack the marks; they still serve
 * runStart and keysWithText, and the next append rewrites the index whole.
 *
 * Between app sessions the streams live only in BigQuery (Store 3 in
 * docs/bigquery-storage-design.md). While the folder is open in this process,
 * bigquery/jobStreamFolderStore.js installs storage hooks: a day that is only
 * in BigQuery is listed with the local ones and fetched just before it is
 * read, and a removed day is recorded so its release writes a tombstone. A
 * process that did not open the store writes nothing to the real root while
 * the store's state file exists (G0.1). With no hooks (tests, BigQuery off)
 * the streams are plain local files.
 *
 * Tails: an append to a day only
 * BigQuery holds does not fetch it. It goes to a local tail beside it,
 * `<day>.jsonl.<baseSize>.<baseSha>.tail`, and the day reads as that base
 * version followed by the tail. Every offset (reader positions, `next`, the
 * send index's `through`) is an offset into that whole day, so it means the
 * same bytes before and after the release pushes the tail. A read from before
 * the tail fetches the base once into a cache beside it; the tail itself is
 * only ever appended to.
 *
 * No Electron imports: the root is always passed in, so this is testable in
 * the plain-node test runner and usable from either app.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sourceJobKey } from '../../src/utils/jobIdentity.js';
import { countryKeySuffix } from '../../src/nodes/jobboard/mergeJobs.js';
import { listingContentText, listingHasText } from '../../src/utils/listingContent.js';
import { folderStateFileIn, jobStreamsStore, parseFolderTail } from '../bigquery/bigQueryFolderPaths.js';

export const JOB_LISTING_STREAM_VERSION = 1;
export const JOB_LISTING_STREAM_RECORD_TYPES = Object.freeze(['listing', 'update', 'status', 'member-outcomes', 'withdraw']);
/**
 * The content mark the send index keeps for a withdrawn key, in place of its
 * last listing's mark: a later send of the same listing is then new again.
 */
export const JOB_LISTING_WITHDRAWN_MARK = 'withdrawn';
/** Day files older than this are removed (about 30 days). */
export const JOB_LISTING_STREAM_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Most records one read returns, so a long backlog is taken in steps. */
export const JOB_LISTING_STREAM_READ_LIMIT = 500;

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u;
const META_FILE = 'stream.json';
/** The send index beside each stream's day files (see the header). */
export const JOB_LISTING_STREAM_INDEX_FILE = 'send-index.ndjson';
const INDEX_VERSION = 2;
/** Index lines this build reads; only version 2 lines carry content marks. */
const READABLE_INDEX_VERSIONS = new Set([1, 2]);

/**
 * What a listing says, as one short digest: a row that comes round again with
 * the same mark is unchanged. The sender and the send index both use this.
 */
export function jobListingContentMark(job) {
  return crypto.createHash('sha1').update(listingContentText(job)).digest('hex');
}
const dayName = day => `${day}.jsonl`;

// ---------------------------------------------------------------- storage hooks

let storage = null;

/**
 * Main process: route this root's reads through the BigQuery-only folder
 * (bigquery/jobStreamFolderStore.js). `hooks` is { root, view(dir), ensure(dir,
 * name), markRemoved(dir, names), markStreamRemoved(dir) }; null removes them.
 */
export function configureJobListingStreamStorage(hooks) {
  storage = hooks && typeof hooks.root === 'string' ? hooks : null;
}

export function jobListingStreamStorageRoot() {
  return storage?.root ?? null;
}

/**
 * The tail a day has while only BigQuery holds its start, or null:
 * { file, baseSha, baseSize, size } (size: the tail's own bytes, now).
 */
async function dayTail(dir, day, view) {
  if (!view?.hooks) return null;
  let names;
  try { names = await fs.promises.readdir(dir); } catch { return null; }
  for (const name of names.sort()) {
    const tail = parseFolderTail(name);
    if (!tail || tail.name !== dayName(day)) continue;
    const stat = await fs.promises.stat(path.join(dir, name)).catch(() => null);
    if (stat?.isFile()) return { file: path.join(dir, name), baseSha: tail.baseSha, baseSize: tail.baseSize, size: stat.size };
  }
  return null;
}

const hooksFor = dir => (storage && typeof dir === 'string' && dir.startsWith(`${storage.root}${path.sep}`) ? storage : null);

/**
 * G0.1: true when this process must not write the streams under `root`: it
 * is the real shared root, the streams live in BigQuery there (the store's
 * state file exists), and this process has not opened them.
 */
export function jobListingStreamWriteRefused(root) {
  if (typeof root !== 'string' || path.basename(root) !== 'job-streams') return false;
  if (storage && storage.root === root) return false;
  const sharedRoot = path.dirname(root);
  try { return fs.existsSync(folderStateFileIn(jobStreamsStore(sharedRoot), path.join(sharedRoot, 'bigquery-outbox'))); } catch { return false; }
}

let warnedRefused = false;
function refuseWrite(root) {
  if (!jobListingStreamWriteRefused(root)) return false;
  if (!warnedRefused) {
    warnedRefused = true;
    console.warn('[JobListingStream] the listing streams live in BigQuery and this process did not open them; nothing is written.');
  }
  return true;
}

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
  return typeof key === 'string' && key ? `${key}${countryKeySuffix(job)}` : null;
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
/** Resolves once every append queued so far has settled (the streams' release waits for it at quit). */
export async function drainJobListingStreamWrites() {
  for (let round = 0; appendChains.size && round < 100; round += 1) await Promise.allSettled([...appendChains.values()]);
}

// How many serialized steps are waiting or running, and when each fetch an
// append is blocked on began: a run whose stream writes wait behind a day
// file only BigQuery holds (2026-12-09: 84 s for 195 MB) can say so in a
// bug report instead of looking stuck (jobListingStreamWriteState).
let queuedSteps = 0;
const pendingEnsures = new Map();
let ensureTokens = 0;
// The same counts per stream directory, so a report of several Coordinators
// writing at once can say which one's stream is blocked.
const queuedByDir = new Map();

// A stream folder is named by the first 32 hex characters of the SHA-256 of
// its stream id (jobListingStreamKey), and a Coordinator's stream id is its
// node id. The report labels a node '#' + the first 10 of the same digest, so
// the folder name's first 10 characters give that label without the id.
function streamReportTag(dir) {
  const name = typeof dir === 'string' ? path.basename(dir) : '';
  return /^[a-f0-9]{32}$/u.test(name) ? `#${name.slice(0, 10)}` : null;
}

/**
 * What this process's stream writes are waiting on, cheap enough for a bug
 * report: `queued` serialized steps (appends, index refreshes, removals,
 * prunes) not yet settled, over every stream, and `waitingSince`, when the
 * oldest fetch from BigQuery that an append is blocked on began (epoch ms;
 * null when none is). `byStream` splits both by stream: `stream` is the
 * report label of the stream's module ('#0123456789'), or null for a step
 * that is not one stream's (a prune of the whole root).
 */
export function jobListingStreamWriteState() {
  let waitingSince = null;
  const byDir = new Map();
  const entryFor = (dir) => {
    if (!byDir.has(dir)) byDir.set(dir, { stream: streamReportTag(dir), queued: 0, waitingSince: null });
    return byDir.get(dir);
  };
  for (const [dir, count] of queuedByDir) if (count > 0) entryFor(dir).queued = count;
  for (const { since, dir } of pendingEnsures.values()) {
    if (waitingSince === null || since < waitingSince) waitingSince = since;
    const entry = entryFor(dir);
    if (entry.waitingSince === null || since < entry.waitingSince) entry.waitingSince = since;
  }
  const byStream = [...byDir.values()].sort((a, b) => (a.waitingSince ?? Infinity) - (b.waitingSince ?? Infinity) || b.queued - a.queued);
  return { queued: queuedSteps, waitingSince, byStream };
}

// A write's wait on BigQuery (a fetch, or finding where a tail goes) shows in
// jobListingStreamWriteState as waitingSince.
async function whileWaitingForWrite(work, dir = null) {
  const token = ensureTokens += 1;
  pendingEnsures.set(token, { since: Date.now(), dir });
  try { return await work(); } finally { pendingEnsures.delete(token); }
}

function ensureForWrite(hooks, dir, name) {
  return whileWaitingForWrite(() => hooks.ensure(dir, name), dir);
}

function serialized(dir, work) {
  const previous = appendChains.get(dir) || Promise.resolve();
  queuedSteps += 1;
  queuedByDir.set(dir, (queuedByDir.get(dir) || 0) + 1);
  const next = previous.catch(() => {}).then(work);
  appendChains.set(dir, next);
  const clear = () => {
    queuedSteps -= 1;
    const left = (queuedByDir.get(dir) || 1) - 1;
    if (left > 0) queuedByDir.set(dir, left);
    else queuedByDir.delete(dir);
    if (appendChains.get(dir) === next) appendChains.delete(dir);
  };
  next.then(clear, clear);
  return next;
}

// Each removal of a stream asked so far, by stream directory. An append takes
// the count when it is queued; if a removal was asked after that, the append
// is dropped when its turn comes instead of writing (or fetching from
// BigQuery) into a stream that is about to go. The removal itself runs in the
// same queue, after every step queued before it, so nothing queued earlier
// can re-create the folder once it is gone. On plain disk an append queued
// after the removal starts a new stream, as a first append always does. (With
// the BigQuery hooks only the day names BigQuery already held are marked
// removed until the folder's release; an append queued after the removal can
// still write a new local day and stream.json. Nothing in the app removes a
// stream today.)
const removalsAsked = new Map();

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
 * A Coordinator record names each member and what the search already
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
  if (record.type === 'withdraw') {
    if (typeof record.key !== 'string' || !record.key) return null;
    return {
      ...base,
      key: record.key,
      runId: typeof record.runId === 'string' ? record.runId : null,
      sourceId: typeof record.sourceId === 'string' ? record.sourceId : null,
      ...(typeof record.reason === 'string' && record.reason ? { reason: record.reason.slice(0, 60) } : {}),
    };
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
  const members = normalizeJobListingStreamMembers(record.members);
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
    ...(members ? { members } : {}),
    job,
  };
}

/**
 * Append records to a stream and make them durable before returning.
 * Returns `{ appended, skipped }`, or `{ appended: 0, skipped, removed: true }`
 * when a removal asked after this append was queued dropped it (then `skipped`
 * counts every record, well-formed or not). Records that are not well-formed are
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
  if (refuseWrite(root)) throw new Error('The listing streams live in BigQuery and this process did not open them; not written.');
  const removalsBefore = removalsAsked.get(dir) || 0;
  const removedSince = () => (removalsAsked.get(dir) || 0) !== removalsBefore;
  const dropped = () => ({ appended: 0, skipped: list.length, removed: true });
  return serialized(dir, async () => {
    if (removedSince()) return dropped();
    const hooks = hooksFor(dir);
    // Readers and the send index take the day files oldest first, so a record
    // must never land in a day older than the newest one: a clock that stepped
    // back (or a caller's older timestamp) would otherwise order a later
    // record (a listing sent again after its withdraw) BEFORE the earlier one.
    // Such a record joins the newest day, after everything already written.
    const newestDay = (await streamDays(dir)).days.at(-1) || null;
    const ownDay = jobListingStreamDay(at);
    const writeDay = newestDay && newestDay > ownDay ? newestDay : ownDay;
    // An append never starts a new file over one that is only in BigQuery:
    // the day is fetched, or (with a saved hash of the version BigQuery holds)
    // the append goes to a tail on that version without fetching it.
    if (hooks) for (const name of [META_FILE, JOB_LISTING_STREAM_INDEX_FILE]) await ensureForWrite(hooks, dir, name);
    // Hooks without appendTarget (an older store) fetch the day first.
    if (hooks && typeof hooks.appendTarget !== 'function') await ensureForWrite(hooks, dir, dayName(writeDay));
    const target = typeof hooks?.appendTarget === 'function'
      ? await whileWaitingForWrite(() => hooks.appendTarget(dir, dayName(writeDay)), dir)
      : { path: path.join(dir, dayName(writeDay)) };
    // A fetch can take a minute; a removal asked meanwhile wins.
    if (removedSince()) return dropped();
    await ensureStreamMeta(dir, streamId, label, at);
    const handle = await fs.promises.open(target.path, 'a+', 0o600);
    try {
      // A crash can leave an unterminated last line. Start on a fresh line so
      // that torn line swallows nothing of this append. An empty tail follows
      // its base's last byte (from the base's saved hash; unknown: a newline,
      // which readers pass over as an empty line).
      const { size } = await handle.stat();
      let separator = '';
      if (size > 0) {
        const last = Buffer.alloc(1);
        await handle.read(last, 0, 1, size - 1);
        if (last[0] !== 0x0a) separator = '\n';
      } else if (target.tail && target.tail.baseSize > 0 && target.tail.lastByte !== 0x0a) separator = '\n';
      await handle.writeFile(`${separator}${good.map(record => JSON.stringify(record)).join('\n')}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await updateSendIndex(dir);
    return { appended: good.length, skipped };
  });
}

/**
 * The stream's kept days, oldest first: the local day files plus, while the
 * streams live in BigQuery, the days only BigQuery holds, minus removed ones.
 * `remote` (day -> size) and `removed` are null without storage hooks.
 */
async function streamDays(dir) {
  let names;
  try { names = await fs.promises.readdir(dir); } catch { names = []; }
  const local = names.map(name => DAY_FILE.exec(name)?.[1]).filter(Boolean);
  const hooks = hooksFor(dir);
  if (!hooks) return { days: local.sort(), hooks: null, remote: null, removed: null };
  // A day with a tail is kept, whatever BigQuery's manifest says.
  for (const name of names) {
    const day = DAY_FILE.exec(parseFolderTail(name)?.name || '')?.[1];
    if (day) local.push(day);
  }
  const view = await hooks.view(dir);
  const remote = new Map();
  for (const [name, size] of view.remote) { const day = DAY_FILE.exec(name)?.[1]; if (day) remote.set(day, size); }
  const removed = new Set([...view.removed].map(name => DAY_FILE.exec(name)?.[1]).filter(Boolean));
  const days = [...new Set([...local, ...remote.keys()])].filter(day => !removed.has(day)).sort();
  return { days, hooks, remote, removed };
}

/**
 * A day read from `offset` at or past its end where that needs no read: a day
 * only BigQuery holds (an append makes it local or starts a tail first), or a
 * day with a tail, read at or past base + tail. A buffer of the day's size
 * stands in without a fetch. Null when the day must be read.
 */
async function remoteOnlyAtEnd(dir, day, view, offset) {
  if (!view.hooks) return null;
  const tail = await dayTail(dir, day, view);
  const size = tail ? tail.baseSize + tail.size : view.remote?.get(day);
  if (!Number.isSafeInteger(size) || offset < size) return null;
  if (!tail && await fs.promises.stat(path.join(dir, dayName(day))).catch(() => null)) return null;
  return { length: size, indexOf: () => -1, toString: () => '' };
}

/** A day's size: the local file's, base + tail, else the one BigQuery holds; null when none. */
async function daySize(dir, day, view) {
  const stat = await fs.promises.stat(path.join(dir, dayName(day))).catch(() => null);
  if (stat) return stat.size;
  const tail = await dayTail(dir, day, view);
  if (tail) return tail.baseSize + tail.size;
  return view.remote?.has(day) ? view.remote.get(day) : null;
}

/** Bytes [from, end) of a local file (fewer when it is shorter). */
async function readFileRange(file, from, end) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const start = Math.min(Math.max(0, from), size);
    const buffer = Buffer.alloc(Math.max(0, Math.min(size, end) - start));
    let read = 0;
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, start + read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return read === buffer.length ? buffer : buffer.subarray(0, read);
  } finally {
    await handle.close();
  }
}

/**
 * Bytes of a day from `offset` (at most `length` of them), fetched first when
 * only BigQuery holds them. Returns { buffer, start }: `start` is the day
 * offset of buffer[0] (`offset`, or the day's end when that is before it). A
 * day with a tail reads as its base followed by the tail; only a read from
 * before the tail needs the base, which is fetched once into a cache.
 * A missing file reads as empty only when it is really gone: removed, or never
 * in BigQuery. One BigQuery holds but that could not be fetched throws, so a
 * reader never moves past listings nobody has read.
 */
async function readDayRange(dir, day, view, offset = 0, length = Infinity, retried = false) {
  const from = Math.max(0, offset);
  const tail = await dayTail(dir, day, view);
  if (tail) {
    const size = tail.baseSize + tail.size;
    const start = Math.min(from, size);
    const end = Math.min(size, start + length);
    const parts = [];
    if (start < tail.baseSize) {
      const base = await view.hooks.ensureBase(dir, dayName(day), { baseSha: tail.baseSha, baseSize: tail.baseSize });
      parts.push(await readFileRange(base, start, Math.min(end, tail.baseSize)));
    }
    if (end > tail.baseSize) parts.push(await readFileRange(tail.file, Math.max(0, start - tail.baseSize), end - tail.baseSize));
    return { buffer: parts.length === 1 ? parts[0] : Buffer.concat(parts), start };
  }
  if (view.hooks) await view.hooks.ensure(dir, dayName(day));
  const gone = async (error) => {
    if (error?.code !== 'ENOENT') throw error;
    // An append started a tail while this read's fetch ran: the fetched bytes
    // became the tail's base, and the day now reads as base + tail.
    if (view.hooks && !retried && await dayTail(dir, day, view)) return readDayRange(dir, day, view, offset, length, true);
    if (view.hooks && view.remote?.has(day) && !view.removed?.has(day)) throw new Error(`Listing stream day ${day} is in BigQuery but could not be fetched.`);
    return { buffer: Buffer.alloc(0), start: 0 };
  };
  const file = path.join(dir, dayName(day));
  if (from <= 0 && length === Infinity) {
    try { return { buffer: await fs.promises.readFile(file), start: 0 }; } catch (error) { return gone(error); }
  }
  let size;
  try { ({ size } = await fs.promises.stat(file)); } catch (error) { return gone(error); }
  const start = Math.min(from, size);
  try { return { buffer: await readFileRange(file, start, Math.min(size, start + length)), start }; } catch (error) { return gone(error); }
}

/** A day file's bytes from `offset` (see readDayRange). */
async function readDay(dir, day, view, offset = 0) {
  return (await readDayRange(dir, day, view, offset)).buffer;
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
  const view = await streamDays(dir);
  const { days } = view;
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
    // Only a file that is really gone is passed over (readDay). Any other
    // failure must not move the position past listings nobody has read. A
    // position already at the end of a day only BigQuery holds needs no fetch.
    // Only the bytes from the position are read: with a tail, a reader that
    // was at the end of what BigQuery holds reads the tail alone.
    const stub = await remoteOnlyAtEnd(dir, day, view, current.offset);
    const { buffer, start } = stub ? { buffer: Buffer.alloc(0), start: Math.min(current.offset, stub.length) } : await readDayRange(dir, day, view, current.offset);
    let at = 0;
    let fileDone = false;
    while (records.length < max) {
      if (at >= buffer.length) { fileDone = true; break; }
      const end = buffer.indexOf(0x0a, at);
      if (end === -1) {
        // No newline yet. In the newest file the writer may still be writing
        // this line, so leave it for the next read. In an older file the
        // writer has moved on: the line was torn by a crash and is passed over.
        if (!isNewest) at = buffer.length;
        fileDone = true;
        break;
      }
      const line = buffer.toString('utf8', at, end).trim();
      at = end + 1;
      if (!line) continue;
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { parsed = null; }
      if (!parsed || !JOB_LISTING_STREAM_RECORD_TYPES.includes(parsed.type)) continue;
      records.push({ ...parsed, next: { day, offset: start + at } });
    }
    current = { day, offset: start + at };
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
  const view = await streamDays(dir);
  const { days } = view;
  if (days.length === 0) return null;
  let total = 0;
  let chosen = null;
  for (let i = days.length - 1; i >= 0 && days.length - i <= maxDays; i -= 1) {
    // Sizes of days only BigQuery holds come from its manifest; nothing is fetched to size them.
    const size = await daySize(dir, days[i], view);
    if (size === null) continue;
    if (chosen !== null && total + size > maxBytes) break;
    if (chosen === null && size > maxBytes) {
      // One oversized newest file: start at the first line start inside its last `maxBytes`.
      const from = size - maxBytes;
      const { buffer } = await readDayRange(dir, days[i], view, from, Math.min(1024 * 1024, maxBytes));
      const newline = buffer.indexOf(0x0a);
      return { position: { day: days[i], offset: newline === -1 ? size : from + newline + 1 }, complete: false };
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
  const view = await streamDays(dir);
  for (const day of [...view.days].reverse()) {
    // A day only BigQuery holds is fetched as the search goes back; if it
    // cannot be, what the search is doing is not known (no older status is shown).
    // A day with a tail is searched in its tail first: a run's first append is
    // its status, so the base is fetched only when the tail names none.
    const size = await daySize(dir, day, view);
    if (!size) continue;
    const windowStart = Math.max(0, size - STATUS_TAIL_BYTES);
    const tail = await dayTail(dir, day, view);
    const tries = tail && windowStart < tail.baseSize ? [tail.baseSize, windowStart] : [windowStart];
    for (const start of tries) {
      let buffer;
      try { ({ buffer } = await readDayRange(dir, day, view, start, size - start)); } catch { return null; }
      const text = buffer.toString('utf8');
      // Only complete lines: the first may be cut by the window (the tail's start is a line start), the last may still be being written.
      const cut = start > 0 && !(tail && start === tail.baseSize);
      const lines = text.slice(cut ? text.indexOf('\n') + 1 : 0, text.lastIndexOf('\n') + 1).split('\n');
      for (const line of lines.reverse()) {
        if (!line.includes('"type":"status"')) continue;
        try {
          const { run: _run, ...status } = JSON.parse(line);
          if (status.type === 'status' && typeof status.code === 'string' && status.code) return status;
        } catch { /* not a whole record */ }
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------- send index
//
// send-index.ndjson: one line per append (or one after a rewrite), each
// { v, through: {day, offset}, runs: {runId: [firstDay, lastDay]}, text: {day: [keys]} }
// covering the records between the previous line's `through` and its own.
// `runs` names every run with a record in that span; `text` the listing keys
// whose job had text, by the day file they are in. The writer adds a line in
// the same serialized step as its append, scanning from the last `through`,
// so a line a crash lost is made up by the next one. A missing, unreadable or
// mismatched index makes readers fall back to the full read.

const validPosition = value => typeof value?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value.day) && Number.isSafeInteger(value.offset) && value.offset >= 0;

/**
 * Records after `from` (null: from the start) to the end of the stream, read
 * line for line the way readJobListingStream reads them. Returns
 * { records: [{ record, day }], through } where `through` is the position
 * after the last complete line.
 */
async function scanStreamFrom(dir, view, from) {
  const { days } = view;
  const records = [];
  let through = from ? { day: from.day, offset: from.offset } : jobListingStreamStart();
  let index = from ? days.findIndex(day => day >= from.day) : 0;
  if (index === -1 || days.length === 0) return { records, through };
  let offset = from && days[index] === from.day ? from.offset : 0;
  for (; index < days.length; index += 1) {
    const day = days[index];
    const isNewest = index === days.length - 1;
    const atEnd = await remoteOnlyAtEnd(dir, day, view, offset);
    if (atEnd) offset = Math.min(offset, atEnd.length);
    const buffer = atEnd ? Buffer.alloc(0) : await readDay(dir, day, view, offset);
    let at = 0;
    while (at < buffer.length) {
      const end = buffer.indexOf(0x0a, at);
      if (end === -1) {
        // As readJobListingStream: an unterminated line waits in the newest file and is passed over in an older one.
        if (!isNewest) at = buffer.length;
        break;
      }
      const line = buffer.toString('utf8', at, end).trim();
      at = end + 1;
      if (!line) continue;
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { parsed = null; }
      if (parsed && JOB_LISTING_STREAM_RECORD_TYPES.includes(parsed.type)) records.push({ record: parsed, day });
    }
    through = { day, offset: offset + at };
    offset = 0;
  }
  return { records, through };
}

function indexDelta(scanned) {
  const runs = {};
  const text = {};
  const marks = {};
  const sent = {};
  const started = {};
  for (const { record, day } of scanned) {
    if (typeof record.runId === 'string' && record.runId) {
      const known = runs[record.runId];
      runs[record.runId] = known ? [known[0] < day ? known[0] : day, known[1] > day ? known[1] : day] : [day, day];
      if (record.type === 'status' && record.code === 'run-started') (started[day] ||= new Set()).add(record.runId);
    }
    if (record.type === 'withdraw' && typeof record.key === 'string') {
      // In read order, so a listing sent again after it was withdrawn reads as new.
      (marks[day] ||= {})[record.key] = JOB_LISTING_WITHDRAWN_MARK;
      continue;
    }
    if (record.job && typeof record.key === 'string') {
      if (listingHasText(record.job)) (text[day] ||= new Set()).add(record.key);
      // A later record of the same key that day replaces the earlier mark, as a read in order would.
      (marks[day] ||= {})[record.key] = jobListingContentMark(record.job);
      if (typeof record.runId === 'string' && record.runId) ((sent[day] ||= {})[record.runId] ||= new Set()).add(record.key);
    }
  }
  const lists = map => Object.fromEntries(Object.entries(map).map(([day, keys]) => [day, [...keys]]));
  return {
    runs,
    text: lists(text),
    marks,
    sent: Object.fromEntries(Object.entries(sent).map(([day, byRun]) => [day, lists(byRun)])),
    started: lists(started),
  };
}

/** Fold index lines (or deltas) into { runs: Map, text: Map(day -> Set), oldest }. */
function foldIndex(into, entry) {
  for (const [runId, span] of Object.entries(entry.runs || {})) {
    if (!Array.isArray(span) || span.length !== 2) continue;
    const known = into.runs.get(runId);
    into.runs.set(runId, known ? [known[0] < span[0] ? known[0] : span[0], known[1] > span[1] ? known[1] : span[1]] : [span[0], span[1]]);
    if (!into.oldest || span[0] < into.oldest) into.oldest = span[0];
  }
  for (const [day, keys] of Object.entries(entry.text || {})) {
    if (!Array.isArray(keys)) continue;
    if (!into.text.has(day)) into.text.set(day, new Set());
    for (const key of keys) into.text.get(day).add(key);
    if (!into.oldest || day < into.oldest) into.oldest = day;
  }
  for (const [day, byKey] of Object.entries(entry.marks || {})) {
    if (!byKey || typeof byKey !== 'object') continue;
    if (!into.marks.has(day)) into.marks.set(day, new Map());
    const dayMarks = into.marks.get(day);
    for (const [key, mark] of Object.entries(byKey)) if (typeof mark === 'string') dayMarks.set(key, mark);
  }
  for (const [day, byRun] of Object.entries(entry.sent || {})) {
    if (!byRun || typeof byRun !== 'object') continue;
    if (!into.sent.has(day)) into.sent.set(day, new Map());
    const daySent = into.sent.get(day);
    for (const [runId, keys] of Object.entries(byRun)) {
      if (!Array.isArray(keys)) continue;
      if (!daySent.has(runId)) daySent.set(runId, new Set());
      for (const key of keys) daySent.get(runId).add(key);
    }
  }
  for (const [day, runIds] of Object.entries(entry.started || {})) {
    if (!Array.isArray(runIds)) continue;
    if (!into.started.has(day)) into.started.set(day, new Set());
    for (const runId of runIds) into.started.get(day).add(runId);
  }
  return into;
}

const emptyIndex = () => ({ runs: new Map(), text: new Map(), marks: new Map(), sent: new Map(), started: new Map(), oldest: null, marked: true });

async function readSendIndex(dir) {
  let text;
  try { text = await fs.promises.readFile(path.join(dir, JOB_LISTING_STREAM_INDEX_FILE), 'utf8'); } catch (error) {
    if (error?.code === 'ENOENT') return { missing: true };
    throw error;
  }
  const lines = text.split('\n');
  const torn = lines[lines.length - 1] !== '';
  const index = emptyIndex();
  let through = null;
  for (const line of lines.slice(0, -1)) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { return { invalid: true }; }
    if (!READABLE_INDEX_VERSIONS.has(entry?.v) || !validPosition(entry.through)) return { invalid: true };
    if (entry.v !== INDEX_VERSION) index.marked = false;
    foldIndex(index, entry);
    through = entry.through;
  }
  if (!through) return { missing: true };
  return { ...index, through, torn };
}

/** The index's position is still inside the stream as it is now. */
async function indexFits(dir, view, through) {
  const { days } = view;
  if (days.includes(through.day)) {
    const size = await daySize(dir, through.day, view);
    return size !== null && through.offset <= size;
  }
  // Its day was pruned: fine while a later day is kept (the scan continues there).
  return days.length === 0 || through.day < days[days.length - 1];
}

const shiftDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// The writer's last view of each index (its stat, `through`, `oldest`), so an
// append does not parse the whole index again when nobody else changed it.
const indexHeads = new Map();
const indexStamp = async file => {
  const stat = await fs.promises.stat(file).catch(() => null);
  return stat ? `${stat.size}:${stat.mtimeMs}` : null;
};

/** Inside the append's serialized step: bring the send index up to the stream's end. Never throws. */
async function updateSendIndex(dir) {
  const file = path.join(dir, JOB_LISTING_STREAM_INDEX_FILE);
  try {
    const view = await streamDays(dir);
    const stamp = await indexStamp(file);
    const head = indexHeads.get(dir);
    let index = head && stamp && head.stamp === stamp ? { through: head.through, oldest: head.oldest, lazy: true } : await readSendIndex(dir);
    let usable = !index.missing && !index.invalid && !index.torn && await indexFits(dir, view, index.through);
    // Rewritten whole when unusable, and now and then to drop days pruned long ago.
    const rewrite = !usable || index.marked === false
      || (view.days.length > 0 && !!index.oldest && index.oldest < shiftDay(view.days[0], -7));
    if (rewrite && index.lazy) {
      index = await readSendIndex(dir);
      usable = !index.missing && !index.invalid && !index.torn && await indexFits(dir, view, index.through);
    }
    // Marks cannot be added to an old index from its tail: scan it whole.
    const extend = usable && index.marked !== false;
    const scanned = await scanStreamFrom(dir, view, extend ? index.through : null);
    const delta = indexDelta(scanned.records);
    if (rewrite) {
      const merged = foldIndex(extend ? index : emptyIndex(), delta);
      const oldest = view.days[0];
      const runs = {};
      for (const [runId, [first, last]] of merged.runs) if (!oldest || last >= oldest) runs[runId] = [oldest && first < oldest ? oldest : first, last];
      const kept = new Set(view.days);
      const text = {};
      for (const [day, keys] of merged.text) if (kept.has(day)) text[day] = [...keys];
      // An old (version 1) index has no marks to keep: they come only from a
      // scan of the whole stream, so a rewrite from it scans from the start.
      const marks = {};
      const sent = {};
      const started = {};
      for (const [day, byKey] of merged.marks) if (kept.has(day)) marks[day] = Object.fromEntries(byKey);
      for (const [day, byRun] of merged.sent) if (kept.has(day)) sent[day] = Object.fromEntries([...byRun].map(([runId, keys]) => [runId, [...keys]]));
      for (const [day, runIds] of merged.started) if (kept.has(day)) started[day] = [...runIds];
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.promises.writeFile(tmp, `${JSON.stringify({ v: INDEX_VERSION, through: scanned.through, runs, text, marks, sent, started })}\n`, { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmp, file);
      const oldestNow = [...Object.values(runs).map(span => span[0]), ...Object.keys(text)].sort()[0] || null;
      indexHeads.set(dir, { stamp: await indexStamp(file), through: scanned.through, oldest: oldestNow });
      return;
    }
    const moved = scanned.through.day !== index.through.day || scanned.through.offset !== index.through.offset;
    if (!moved && !Object.keys(delta.runs).length && !Object.keys(delta.text).length) return;
    await fs.promises.appendFile(file, `${JSON.stringify({ v: INDEX_VERSION, through: scanned.through, ...delta })}\n`, { encoding: 'utf8', mode: 0o600 });
    const deltaOldest = [...Object.values(delta.runs).map(span => span[0]), ...Object.keys(delta.text)].sort()[0] || null;
    const oldest = [index.oldest, deltaOldest].filter(Boolean).sort()[0] || null;
    indexHeads.set(dir, { stamp: await indexStamp(file), through: scanned.through, oldest });
  } catch {
    // The next append scans from the last good line; readers fall back to a full read.
    indexHeads.delete(dir);
  }
}

/**
 * Bring a stream's send index up to its end (building it from the whole
 * stream when it is missing), in the writer's serialized step. The migration
 * uses it for streams written before the index existed. Resolves true when the
 * index exists afterwards.
 */
export async function refreshJobListingStreamIndex(root, streamId) {
  const dir = streamDir(root, streamId);
  if (!dir || refuseWrite(root)) return false;
  await serialized(dir, async () => {
    // The index is fetched before it is read or rebuilt, or the rebuild would conflict with BigQuery's copy.
    const hooks = hooksFor(dir);
    if (hooks) await ensureForWrite(hooks, dir, JOB_LISTING_STREAM_INDEX_FILE);
    return updateSendIndex(dir);
  });
  return fs.existsSync(path.join(dir, JOB_LISTING_STREAM_INDEX_FILE));
}

/**
 * What a sender needs from the whole stream, from its send index: `runStart(runId)`
 * is the first kept day holding a record of that run (null: none is kept), and
 * `keysWithText` the listing keys with a text record in a kept day. The index
 * is brought up to the stream's end first. Null when there is no usable index
 * (the caller then reads the whole stream).
 */
export async function readJobListingStreamIndex(root, streamId) {
  const dir = streamDir(root, streamId);
  if (!dir) return null;
  const view = await streamDays(dir);
  if (view.hooks) await view.hooks.ensure(dir, JOB_LISTING_STREAM_INDEX_FILE);
  const index = await readSendIndex(dir);
  if (index.missing || index.invalid || !(await indexFits(dir, view, index.through))) return null;
  const scanned = await scanStreamFrom(dir, view, index.through);
  const merged = foldIndex(index, indexDelta(scanned.records));
  const kept = new Set(view.days);
  const keysWithText = new Set();
  for (const [day, keys] of merged.text) if (kept.has(day)) for (const key of keys) keysWithText.add(key);
  const oldest = view.days[0] || null;
  const runStart = (runId) => {
    const span = merged.runs.get(runId);
    return span && oldest && span[1] >= oldest ? span[0] : null;
  };
  return {
    runStart,
    keysWithText,
    // What a read of the kept days from runStart(runId) would learn, without
    // reading them: each key's newest mark there, the keys this run wrote and
    // whether it started. Null when an old index line has no marks.
    runRecords: merged.marked === false ? null : (runId) => {
      const marks = new Map();
      const sent = new Set();
      let started = false;
      const start = runStart(runId);
      if (!start) return { marks, sent, started };
      for (const day of view.days) {
        if (day < start) continue;
        for (const [key, mark] of merged.marks.get(day) || []) marks.set(key, mark);
        for (const key of merged.sent.get(day)?.get(runId) || []) sent.add(key);
        if (merged.started.get(day)?.has(runId)) started = true;
      }
      return { marks, sent, started };
    },
  };
}

const KEY_FIELD = /"key":("(?:[^"\\]|\\.)*")/gu;

/**
 * Where listings with text sit in the stream's local day files, for the Job
 * Board's body trimmer (apps/job-board/electron/ipc/jobs/boardBodyTrim.js).
 * For each of `keys`, the first record with text that `accept(key, job)`
 * takes: { day, relPath, offset, end } (bytes; `end` is just past its newline;
 * relPath is the day file's path under `root`). Only the days the send index
 * names for a key are read, and a day only BigQuery holds is not fetched: its
 * keys are simply not found. Null without a usable send index.
 */
export async function locateJobListingStreamRecords(root, streamId, keys, { accept = () => true } = {}) {
  const dir = streamDir(root, streamId);
  if (!dir) return null;
  const wanted = new Set((Array.isArray(keys) ? keys : [...(keys || [])]).filter(key => typeof key === 'string' && key));
  const view = await streamDays(dir);
  if (view.hooks) await view.hooks.ensure(dir, JOB_LISTING_STREAM_INDEX_FILE);
  const index = await readSendIndex(dir);
  if (index.missing || index.invalid || !(await indexFits(dir, view, index.through))) return null;
  const merged = foldIndex(index, indexDelta((await scanStreamFrom(dir, view, index.through)).records));
  const found = new Map();
  const prefix = path.basename(dir);
  for (const day of view.days) {
    const dayKeys = merged.text.get(day);
    if (!dayKeys || ![...wanted].some(key => !found.has(key) && dayKeys.has(key))) continue;
    let buffer;
    try { buffer = await fs.promises.readFile(path.join(dir, dayName(day))); } catch { continue; }
    for (let start = 0; start < buffer.length;) {
      const end = buffer.indexOf(0x0a, start);
      if (end === -1) break;
      const line = buffer.toString('utf8', start, end);
      const lineStart = start;
      start = end + 1;
      let named = false;
      for (const match of line.matchAll(KEY_FIELD)) {
        try { const key = JSON.parse(match[1]); if (wanted.has(key) && !found.has(key)) { named = true; break; } } catch { /* not a key */ }
      }
      if (!named) continue;
      let record = null;
      try { record = JSON.parse(line); } catch { record = null; }
      if (!record || typeof record.key !== 'string' || !wanted.has(record.key) || found.has(record.key) || !record.job || !listingHasText(record.job)) continue;
      if (!accept(record.key, record.job)) continue;
      found.set(record.key, { day, relPath: `${prefix}/${dayName(day)}`, offset: lineStart, end: end + 1 });
    }
    if (found.size === wanted.size) break;
  }
  return found;
}

// ---------------------------------------------------------------- board holds

/**
 * `<root>/board-stream-holds.json`: `{ boardScope: { streamId: { day, at } } }`.
 * A Job Board that is full (it reads nothing while its live record is at its
 * limit) holds its oldest unread day of each stream it reads, so pruning keeps
 * the listings waiting for it. `day` null holds the whole stream (the Board
 * has not read it yet). A hold is a position, not data; it never expires by
 * age, and goes when the Board reads past it or is removed.
 */
export const JOB_LISTING_STREAM_HOLDS_FILE = 'board-stream-holds.json';
const HOLD_SCOPE = /^[A-Za-z0-9._-]{1,200}$/u;

function normalizeHolds(value) {
  const holds = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return holds;
  for (const [scope, streams] of Object.entries(value)) {
    if (!HOLD_SCOPE.test(scope) || !streams || typeof streams !== 'object' || Array.isArray(streams)) continue;
    const kept = {};
    for (const [streamId, hold] of Object.entries(streams)) {
      if (!validStreamId(streamId) || !hold || typeof hold !== 'object') continue;
      const day = typeof hold.day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(hold.day) ? hold.day : null;
      kept[streamId] = { day, at: Number(hold.at) || 0 };
    }
    if (Object.keys(kept).length > 0) holds[scope] = kept;
  }
  return holds;
}

/** Every Board's stream holds under `root` (empty when none, or unreadable). */
export async function readJobListingStreamHolds(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return {};
  try { return normalizeHolds(JSON.parse(await fs.promises.readFile(path.join(root, JOB_LISTING_STREAM_HOLDS_FILE), 'utf8'))); } catch { return {}; }
}

/**
 * Replace one Board's holds (`{ streamId: { day } }`; empty removes them),
 * written atomically, in turn with this process's other writes to the root.
 * Returns false when this process must not write the streams (G0.1).
 */
export async function setJobListingStreamHolds(root, boardScope, holds, { now } = {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || !HOLD_SCOPE.test(String(boardScope || ''))) return false;
  if (refuseWrite(root)) return false;
  const at = Number(now) || 0;
  return serialized(root, async () => {
    const all = await readJobListingStreamHolds(root);
    const next = normalizeHolds({ [boardScope]: Object.fromEntries(Object.entries(holds || {}).map(([streamId, hold]) => [streamId, { day: hold?.day ?? null, at }])) });
    if (next[boardScope]) all[boardScope] = next[boardScope];
    else delete all[boardScope];
    const file = path.join(root, JOB_LISTING_STREAM_HOLDS_FILE);
    if (Object.keys(all).length === 0) {
      await fs.promises.rm(file, { force: true });
      return true;
    }
    await fs.promises.mkdir(root, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmp, `${JSON.stringify(all)}\n`, { mode: 0o600 });
    await fs.promises.rename(tmp, file);
    return true;
  });
}

/**
 * The oldest day any Board holds of a stream: a day, null when a Board holds
 * the whole stream, undefined when none holds it.
 */
export function jobListingStreamHeldFrom(holds, streamId) {
  let from;
  for (const streams of Object.values(holds || {})) {
    const hold = streams?.[streamId];
    if (!hold) continue;
    if (hold.day === null) return null;
    if (from === undefined || hold.day < from) from = hold.day;
  }
  return from;
}

/** Remove day files older than the retention age, except days a full Board still holds. Returns how many were removed. */
export async function pruneJobListingStream(root, streamId, { now, maxAgeMs = JOB_LISTING_STREAM_RETENTION_MS, holds = null } = {}) {
  const dir = streamDir(root, streamId);
  const at = Number(now);
  if (!dir || !Number.isFinite(at) || refuseWrite(root)) return 0;
  const cutoffDay = jobListingStreamDay(at - Math.max(0, Number(maxAgeMs) || 0));
  const view = await streamDays(dir);
  // A held day, and every day after it, is kept: it is neither removed nor
  // recorded as removed in BigQuery, so it stays readable for the Board.
  const heldFrom = jobListingStreamHeldFrom(holds || await readJobListingStreamHolds(root), streamId);
  if (heldFrom === null) return 0;
  // A day file is removed only once the whole day is older than the cutoff.
  const old = view.days.filter(day => day < cutoffDay && (heldFrom === undefined || day < heldFrom));
  if (!old.length) return 0;
  // In turn with the stream's appends, so a removal never runs while an
  // append is between its fetch and its write.
  return serialized(dir, async () => {
    const current = await streamDays(dir);
    return removeDays(dir, old.filter(day => current.days.includes(day)), current);
  });
}

/**
 * Remove day files; a day only BigQuery holds is recorded as removed (first,
 * so no reader takes the gap for a fetch failure) without being downloaded.
 * Returns how many days were removed.
 */
async function removeDays(dir, days, view) {
  if (!days.length) return 0;
  if (view.hooks) await view.hooks.markRemoved(dir, days.map(dayName));
  let removed = 0;
  for (const day of days) {
    const tails = typeof view.hooks?.removeTails === 'function' ? await view.hooks.removeTails(dir, dayName(day)).catch(() => 0) : 0;
    try { await fs.promises.unlink(path.join(dir, dayName(day))); removed += 1; } catch {
      if (view.remote?.has(day) || tails) removed += 1; /* only in BigQuery (or a tail on it), now removed */
    }
  }
  return removed;
}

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
    if (!Number.isFinite(at) || refuseWrite(root)) return result;
    const streams = await listJobListingStreams(root);
    result.streams = streams.length;
    const holds = await readJobListingStreamHolds(root);
    for (const { streamId } of streams) {
      try { result.ageRemoved += await pruneJobListingStream(root, streamId, { now: at, maxAgeMs, holds }); } catch { /* next stream */ }
    }
    const files = [];
    for (const { streamId } of streams) {
      const dir = streamDir(root, streamId);
      const view = await streamDays(dir);
      const { days } = view;
      for (let i = 0; i < days.length; i += 1) {
        // Days only BigQuery holds count at the size it holds; nothing is fetched.
        const size = await daySize(dir, days[i], view);
        if (size === null) continue;
        result.bytesBefore += size;
        files.push({ dir, day: days[i], size, newest: i === days.length - 1, view });
      }
    }
    let total = result.bytesBefore;
    // The byte cap is opt-in: readers keep their positions elsewhere, so a cap here could delete days a reader
    // has not consumed yet. Default maintenance removes by age only.
    const limit = maxBytes == null ? Infinity : Math.max(0, Number(maxBytes) || 0);
    // Oldest first across all streams; the newest day of a stream stays.
    for (const file of files.filter(entry => !entry.newest).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : (a.dir < b.dir ? -1 : 1)))) {
      if (total <= limit) break;
      // In turn with the stream's appends; a day that became the newest since it was listed stays.
      const removed = await serialized(file.dir, async () => {
        const current = await streamDays(file.dir);
        return current.days.includes(file.day) && current.days.at(-1) !== file.day ? removeDays(file.dir, [file.day], current) : 0;
      }).catch(() => 0);
      if (removed) { total -= file.size; result.capRemoved += 1; }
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

/**
 * Remove a stream entirely (its Search module was deleted). Appends queued
 * before this are dropped, not written, and the removal runs in their queue,
 * so none of them re-creates the stream afterwards.
 */
export async function removeJobListingStream(root, streamId) {
  const dir = streamDir(root, streamId);
  if (!dir || refuseWrite(root)) return false;
  removalsAsked.set(dir, (removalsAsked.get(dir) || 0) + 1);
  return serialized(dir, async () => {
    await hooksFor(dir)?.markStreamRemoved(dir);
    await fs.promises.rm(dir, { recursive: true, force: true });
    indexHeads.delete(dir);
    return true;
  });
}

/**
 * What a reader at `position` has left to read, measured without reading or
 * fetching anything: the current day file's size (a stat; null when only
 * BigQuery holds it, so "not measured") less the position's offset, and the
 * later days not started (their sizes from a stat or BigQuery's manifest; null
 * when any is unknown). Null for an unknown stream.
 */
export async function measureJobListingStreamBacklog(root, streamId, position) {
  const dir = streamDir(root, streamId);
  if (!dir) return null;
  const view = await streamDays(dir);
  const { days } = view;
  const current = normalizeJobListingStreamPosition(position);
  const index = current.day ? days.findIndex(day => day >= current.day) : (days.length > 0 ? 0 : -1);
  if (index === -1) return { currentDay: null, unreadBytes: 0, laterDays: 0, laterDaysBytes: 0 };
  const day = days[index];
  const offset = day === current.day ? current.offset : 0;
  const stat = await fs.promises.stat(path.join(dir, dayName(day))).catch(() => null);
  const later = days.slice(index + 1);
  let laterDaysBytes = 0;
  for (const name of later) {
    const size = await daySize(dir, name, view);
    if (size === null) { laterDaysBytes = null; break; }
    laterDaysBytes += size;
  }
  return { currentDay: day, unreadBytes: stat ? Math.max(0, stat.size - offset) : null, laterDays: later.length, laterDaysBytes };
}
