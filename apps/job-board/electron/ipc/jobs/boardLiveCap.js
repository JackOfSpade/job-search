/**
 * How much a Board may hold in memory (docs/bigquery-storage-design.md, "Board
 * size and start latency", section 3 "Live-state cap").
 *
 * `state.liveBytes` (boardListingStore.js) is the size of the Board's live
 * record: the newest line of each key, as a compaction writes it. Main and
 * every worker thread share one 4,192 MB heap, and a release or rebuild holds
 * about 6x the live size, so:
 *
 *   cap      160 MB  the Board is "full": reading stops here and the sticky
 *                    toast shows. On with owner decision T2 (2026-11-27): hidden
 *                    rows BigQuery holds keep only a stub, so the cap is reached
 *                    only by rows the user can delete. The handler applies it
 *                    wherever the Board is held in BigQuery (stubs can be made);
 *                    INFINITE_CANVAS_BOARD_STOP_AT_CAP=0 switches it off.
 *   ceiling  240 MB  the safety net: where no stub can be made (BigQuery off),
 *                    or with the stop switched off, reading stops here instead.
 *
 * Stopped, a step reads no stream records: positions hold, new listings wait
 * in the job stream unread, and are taken oldest first (the stream's
 * `(day, offset)` order) once there is room. Reading resumes below 95 % of the
 * limit, so it does not flap. While stopped the Board holds its oldest unread
 * day of each stream (board-stream-holds.json), so pruning never drops a
 * waiting listing.
 *
 * Both episodes are kept in the Board's own record as pseudo positions (as the
 * Coordinator's member mark is), so a restart sees the same episode: the
 * offset is the time it began. They are not stream positions: their keys start
 * with a newline, which no stream id does.
 */
export const BOARD_LIVE_CAP_BYTES = 160 * 1024 * 1024;
export const BOARD_LIVE_CEILING_BYTES = 240 * 1024 * 1024;
/** Reading (and the full episode) resumes below this share of its limit. */
export const BOARD_LIVE_RESUME_RATIO = 0.95;
/** Above this share of the cap a trim pass need not wait for a caught-up step. */
export const BOARD_LIVE_TRIM_RATIO = 0.9;

/** The episode the full toast follows (live size at or above the cap). */
export const BOARD_FULL_SINCE_KEY = '\nboard-full';
/** The episode in which the Board reads no stream records. */
export const BOARD_STOPPED_SINCE_KEY = '\nboard-stopped';
const EPISODE_DAY = '2000-01-01';

/** True unless the admission stop at the cap (owner decision T2, on by default) is switched off; then the ceiling applies. */
export function boardLiveStopAtCap(env = process.env) {
  return env?.INFINITE_CANVAS_BOARD_STOP_AT_CAP !== '0';
}

/** The limits a Board runs under. */
export function boardLiveLimits({ stopAtCap = boardLiveStopAtCap(), cap = BOARD_LIVE_CAP_BYTES, ceiling = BOARD_LIVE_CEILING_BYTES } = {}) {
  return { cap, stopAt: stopAtCap ? cap : Math.max(cap, ceiling), stopAtCap: !!stopAtCap };
}

/**
 * The limits the handlers apply to one Board: the stop at the cap once its
 * hidden rows can become stubs (`canStub`), the ceiling where they cannot.
 * While Board preferences are on (`overrideActive`) their pool, every
 * filtered and scored row, is kept whole because it is read in full, so the
 * ceiling applies then too: switching them on does not stop the Board at once.
 */
export function boardLiveLimitsFor({ canStub = false, overrideActive = false, stopAtCap = boardLiveStopAtCap() } = {}) {
  return boardLiveLimits({ stopAtCap: !!stopAtCap && !!canStub && !overrideActive });
}

function episodeStart(state, key) {
  const position = state?.positions?.get?.(key);
  const at = Number(position?.offset);
  return position?.day === EPISODE_DAY && Number.isSafeInteger(at) && at > 0 ? at : null;
}

/** In an episode at `limit`: at or above it, or still above 95 % of it while one already began. */
function inEpisode(liveBytes, limit, since) {
  return liveBytes >= limit || (since !== null && liveBytes >= limit * BOARD_LIVE_RESUME_RATIO);
}

/**
 * Where a Board stands against its limits now. `stoppedNow` says a step just
 * stopped reading at the limit (its estimate reached it before the saved size
 * did), which begins a stop episode too.
 * Returns { liveBytes, cap, stopAt, stopAtCap, full, fullSince, stopped, stoppedSince }.
 */
export function boardLiveCapacity(state, { limits = boardLiveLimits(), stoppedNow = false } = {}) {
  const liveBytes = Math.max(0, Number(state?.liveBytes) || 0);
  const fullSince = episodeStart(state, BOARD_FULL_SINCE_KEY);
  const stoppedSince = episodeStart(state, BOARD_STOPPED_SINCE_KEY);
  return {
    liveBytes,
    cap: limits.cap,
    stopAt: limits.stopAt,
    stopAtCap: limits.stopAtCap,
    full: inEpisode(liveBytes, limits.cap, fullSince),
    fullSince,
    stopped: stoppedNow || inEpisode(liveBytes, limits.stopAt, stoppedSince),
    stoppedSince,
  };
}

/** The bytes a step may still read up to: none while stopped. */
export function boardLiveReadLimit(capacity) {
  return capacity.stopped ? 0 : capacity.stopAt;
}

/**
 * The records that save a change of episode (begun: a pseudo position whose
 * offset is `now`; ended: a forget of it). Empty when nothing changed.
 */
export function boardCapacityRecords(capacity, now) {
  const records = [];
  const at = Math.floor(Number(now));
  const track = (key, inside, since) => {
    if (inside && since === null) records.push({ t: 'pos', streamId: key, position: { day: EPISODE_DAY, offset: at } });
    else if (!inside && since !== null) records.push({ t: 'forget', streamId: key });
  };
  track(BOARD_FULL_SINCE_KEY, capacity.full, capacity.fullSince);
  track(BOARD_STOPPED_SINCE_KEY, capacity.stopped, capacity.stoppedSince);
  return records;
}

/** The capacity as the window reads it (with the episode starts just saved). */
export function boardCapacityForWindow(capacity, now) {
  const at = Math.floor(Number(now));
  return {
    liveBytes: capacity.liveBytes,
    cap: capacity.cap,
    stopAt: capacity.stopAt,
    stopAtCap: capacity.stopAtCap,
    full: capacity.full,
    fullSince: capacity.full ? (capacity.fullSince ?? at) : null,
    stopped: capacity.stopped,
    stoppedSince: capacity.stopped ? (capacity.stoppedSince ?? at) : null,
  };
}

/**
 * The stream holds a Board needs after a step (`{ streamId: { day } }`, day
 * null for "from the start"): while it reads nothing, its unread position of
 * every stream; afterwards each hold follows the position until that stream is
 * caught up. `previous` is the Board's holds before the step.
 */
export function boardStreamHoldsAfterStep({ stopped, streams, previous = {} }) {
  const next = {};
  for (const [streamId, stream] of Object.entries(streams || {})) {
    if (!stream || typeof stream !== 'object') continue;
    const day = typeof stream.position?.day === 'string' ? stream.position.day : null;
    if (stopped) next[streamId] = { day };
    else if (previous?.[streamId] && stream.atEnd !== true) next[streamId] = { day };
  }
  return next;
}

/** Keep a processed stream day until every scored listing from it is committed to the Board. */
export function boardPendingDisplayHolds(state) {
  const holds = {};
  for (const row of state?.rows?.values?.() || []) {
    const day = row?.sourcePosition?.day;
    const streamId = row?.streamId;
    // A screened row is never displayed, so no source day waits for it.
    if (row?.state !== 'scored' || !row.job || row.job.screenOnly || row.boardCommittedAt || typeof streamId !== 'string' || typeof day !== 'string') continue;
    if (!holds[streamId] || day < holds[streamId].day) holds[streamId] = { day };
  }
  return holds;
}
