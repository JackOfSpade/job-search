// What each Job Board currently holds from the listing streams it reads, kept
// in the window so the Board can decide what to show without asking the app
// process on every render. The app process owns the saved record
// (apps/job-board/electron/ipc/jobs/boardListingStore.js); this is only its latest copy.
//
// While a Board is building its cards from a snapshot, that snapshot is held
// still: listings that arrive meanwhile wait, and are picked up by the next
// build. Without this a long scrape, which adds listings all the time, would
// make every build look out of date before it could finish.

// `rowsByStream` holds the cards' listings (best score at least 70, and their
// location siblings); `hiddenByStream` the keys of the scored listings kept
// below 70. `candidates` is the Board preference override's pool, read only
// while the override is on: every ruled-out listing (`filteredByStream`, kept
// under that name for the member boxes) and every scored one, shown or not
// (`scoredByStream`), for the `rows` revision it was read at.
const EMPTY = Object.freeze({
  version: 0,
  revision: null,
  rowsByStream: new Map(),
  hiddenByStream: new Map(),
  screenedByStream: new Map(),
  deletedRowKeys: new Set(),
  filteredByStream: new Map(),
  candidates: null,
  statuses: {},
  summary: null,
});

const boards = new Map(); // boardId -> { current, pending, holds }
const listeners = new Set();

function entry(boardId) {
  let value = boards.get(boardId);
  if (!value) {
    value = { current: EMPTY, pending: null, holds: 0 };
    boards.set(boardId, value);
  }
  return value;
}

function emit() {
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* a listener must not stop the others */ }
  }
}

function group(rows) {
  const byStream = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const streamId = typeof row?.originHubId === 'string' ? row.originHubId : '';
    if (!streamId) continue;
    if (!byStream.has(streamId)) byStream.set(streamId, []);
    byStream.get(streamId).push(row);
  }
  return byStream;
}

/** The snapshot a Board reads from. Stable identity until something changes. */
export function jobBoardIntakeSnapshot(boardId) {
  return boards.get(boardId)?.current || EMPTY;
}

/** Version of everything, for subscribing a component. */
export function jobBoardIntakeVersion(boardId) {
  const value = boards.get(boardId);
  return value ? `${value.current.version}:${value.pending ? value.pending.version : ''}:${value.holds}` : '0::0';
}

/** True when listings arrived while a build held the snapshot still. */
export function jobBoardIntakeHasWaiting(boardId) {
  return !!boards.get(boardId)?.pending;
}

export function subscribeJobBoardIntake(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function groupKeys(entries) {
  const byStream = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const streamId = typeof entry?.originHubId === 'string' ? entry.originHubId : '';
    if (!streamId || typeof entry?.key !== 'string' || !entry.key) continue;
    if (!byStream.has(streamId)) byStream.set(streamId, []);
    byStream.get(streamId).push(entry.key);
  }
  return byStream;
}

const sameRevision = (left, right) => !!left && !!right && left.id === right.id && left.rows === right.rows;

/**
 * Replace a Board's copy with what the app process returned (`board-intake-state`).
 * `rowsUnchanged` keeps the listings already held: the same arrays, so nothing
 * reads every listing's text again because a status line changed.
 * The override pool is kept while the rows are unchanged.
 */
export function setJobBoardIntakeState(boardId, { rows = [], filtered = [], hiddenKeys = [], deletedRowKeys = [], statuses = {}, summary = null, rowsUnchanged = false, revision = null } = {}) {
  if (typeof boardId !== 'string' || !boardId) return;
  const value = entry(boardId);
  const latest = value.pending || value.current;
  const nextRevision = rowsUnchanged ? latest.revision : (revision ? { id: revision.id, rows: revision.rows } : null);
  // The override pool belongs to the rows it was read with (setJobBoardIntakeCandidates).
  const nextCandidates = rowsUnchanged ? latest.candidates : null;
  const next = {
    version: latest.version + 1,
    revision: nextRevision,
    rowsByStream: rowsUnchanged ? latest.rowsByStream : group(rows),
    hiddenByStream: rowsUnchanged ? latest.hiddenByStream : groupKeys(hiddenKeys),
    // How many of those the intake screen rejected: not counted as listings held.
    screenedByStream: rowsUnchanged ? latest.screenedByStream : groupKeys((Array.isArray(hiddenKeys) ? hiddenKeys : []).filter(entry => entry?.screenOnly)),
    // Listings whose row was dropped after their card was deleted: a card brought back for one is kept from its own data.
    deletedRowKeys: rowsUnchanged ? (latest.deletedRowKeys || new Set()) : new Set((Array.isArray(deletedRowKeys) ? deletedRowKeys : []).filter(key => typeof key === 'string')),
    // An older app process sent the ruled-out listings with every state; the override pool replaces them.
    filteredByStream: nextCandidates ? nextCandidates.filteredByStream : (rowsUnchanged ? latest.filteredByStream : group(filtered)),
    candidates: nextCandidates,
    statuses: statuses && typeof statuses === 'object' ? statuses : {},
    summary,
  };
  if (value.holds > 0) {
    // Status lines are display only, so they pass through a held snapshot.
    value.current = { ...value.current, statuses: next.statuses, summary: next.summary };
    value.pending = next;
  } else {
    value.current = next;
    value.pending = null;
  }
  emit();
}

/** Listing keys whose row the host dropped after its card was deleted (owner decision D1). */
export function jobBoardIntakeDeletedRowKeys(boardId) {
  const snapshot = jobBoardIntakeSnapshot(boardId);
  return snapshot?.deletedRowKeys instanceof Set ? snapshot.deletedRowKeys : new Set();
}

/**
 * Put the override pool read through `board-intake-candidates` on a Board's
 * latest copy. Dropped when it was read at another rows revision. Returns
 * true when it was kept.
 */
export function setJobBoardIntakeCandidates(boardId, candidates) {
  if (typeof boardId !== 'string' || !boardId || !candidates) return false;
  const value = entry(boardId);
  const latest = value.pending || value.current;
  if (latest.revision && !sameRevision(candidates.revision, latest.revision)) return false;
  const pool = { revision: candidates.revision || null, filteredByStream: group(candidates.filtered), scoredByStream: group(candidates.scored) };
  const next = { ...latest, version: latest.version + 1, candidates: pool, filteredByStream: pool.filteredByStream };
  if (value.pending) value.pending = next;
  else value.current = next;
  emit();
  return true;
}

/** True when the snapshot holds the override pool read at its own rows revision. */
export function jobBoardIntakeHasCandidates(snapshot) {
  return !!snapshot?.candidates && (!snapshot.revision || sameRevision(snapshot.candidates.revision, snapshot.revision));
}

/**
 * What one connected Job Search gives a Combine from a Board's snapshot.
 * Without the preference override: the cards' listings and the keys of those
 * kept below 70 (recorded as seen by the Combine that would have shown them).
 * With it: the same pool as before cards below 70 were hidden, every ruled-out
 * listing and every scored one, because the override can score a hidden
 * listing at 70 or more. `hiddenSignature` lets a change in the hidden set
 * start a Combine, as a new card below 70 did.
 */
export function jobBoardIntakeModuleInput(snapshot, moduleId, { overrideActive = false } = {}) {
  const source = snapshot || EMPTY;
  if (overrideActive && source.candidates) {
    const scoredJobs = source.candidates.scoredByStream.get(moduleId) || [];
    return {
      scoredJobs,
      screened: scoredJobs.filter(job => job?.screenOnly).length,
      preferenceCandidatePool: source.candidates.filteredByStream.get(moduleId) || [],
      hiddenKeys: [],
      hiddenSignature: '',
    };
  }
  const hiddenKeys = source.hiddenByStream?.get(moduleId) || [];
  return {
    scoredJobs: source.rowsByStream.get(moduleId) || [],
    preferenceCandidatePool: overrideActive ? (source.filteredByStream.get(moduleId) || []) : [],
    hiddenKeys,
    screened: source.screenedByStream?.get(moduleId)?.length || 0,
    hiddenSignature: hiddenKeys.length > 0 ? `h${hiddenKeys.length}:${keySignature(hiddenKeys)}` : '',
  };
}

/**
 * The listings below 70 to record as seen when no Combine can run: a Board
 * with no module that has a card to build (nor, under the preference
 * override, a pool to judge) never combines, so the Combine that would have
 * recorded them as seen never comes. `inputs` is a Combine's input snapshot
 * ({ completed, ready }). Empty when a Combine will record them itself.
 */
export function jobBoardHiddenKeysWithoutCombine(inputs) {
  if (!inputs || (Array.isArray(inputs.ready) && inputs.ready.length > 0)) return [];
  return [...new Set((Array.isArray(inputs.completed) ? inputs.completed : []).flatMap(module => module?.hiddenKeys || []))]
    .filter(key => typeof key === 'string' && key);
}

// FNV-1a over the keys, in order: cheap, stable, and only compared with itself.
function keySignature(keys) {
  let hash = 0x811c9dc5;
  for (const key of keys) {
    for (let index = 0; index < key.length; index += 1) {
      hash ^= key.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= 10;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/**
 * Hold a Board's listings still while it builds cards. Returns the release
 * function; releasing applies whatever arrived meanwhile. Safe to call twice.
 */
export function holdJobBoardIntake(boardId) {
  const value = entry(boardId);
  value.holds += 1;
  let released = false;
  emit();
  return () => {
    if (released) return;
    released = true;
    value.holds = Math.max(0, value.holds - 1);
    if (value.holds === 0 && value.pending) {
      value.current = value.pending;
      value.pending = null;
    }
    emit();
  };
}

export function forgetJobBoardIntake(boardId) {
  if (boards.delete(boardId)) emit();
}
