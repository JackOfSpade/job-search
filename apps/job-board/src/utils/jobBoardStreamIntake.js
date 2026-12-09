// Rules for a Job Board that takes its listings from saved streams
// (shared/electron/ipc/jobListingStream.js). Pure, so they are tested directly.

/** A stream has no search run to name; Board inputs built from one carry this id instead. */
export const JOB_BOARD_STREAM_RUN_PREFIX = 'stream:';

export function jobBoardStreamRunId(streamId) {
  return typeof streamId === 'string' && streamId ? `${JOB_BOARD_STREAM_RUN_PREFIX}${streamId}` : null;
}

export function isJobBoardStreamRunId(runId) {
  return typeof runId === 'string' && runId.startsWith(JOB_BOARD_STREAM_RUN_PREFIX);
}

/** How long a status line may be the latest and still mean "searching now". */
export const JOB_BOARD_STREAM_ACTIVE_STATUS_MAX_AGE_MS = 30 * 60 * 1000;

const SOURCE_NAMES = Object.freeze({
  indeed: 'Indeed', glassdoor: 'Glassdoor', ziprecruiter: 'ZipRecruiter', linkedin: 'LinkedIn', google: 'Google Jobs',
  dice: 'Dice', usajobs: 'USAJobs', remoteok: 'RemoteOK', weworkremotely: 'We Work Remotely',
});

function sourceName(sourceId) {
  if (typeof sourceId !== 'string' || !sourceId) return 'A platform';
  return SOURCE_NAMES[sourceId] || `${sourceId.charAt(0).toUpperCase()}${sourceId.slice(1)}`;
}

/**
 * The words a Board shows for the latest status line of a stream. The Search
 * side sends fixed codes and numbers only; every sentence is written here.
 * Returns `{ label, detail, active }`; `active` means the search is still
 * sending, so more listings should be expected.
 */
export function describeJobBoardStreamStatus(status, { now = Date.now(), held = 0 } = {}) {
  if (!status || typeof status !== 'object' || typeof status.code !== 'string') {
    if (held > 0) return { label: 'Nothing new', detail: `This Board holds ${held} listing(s) from this Job Search. Start it from its own card to find more.`, active: false };
    return { label: 'No listings yet', detail: 'Nothing has arrived from this Job Search yet. Start it from its own card.', active: false };
  }
  const at = Number(status.at);
  const recent = Number.isFinite(at) && now - at <= JOB_BOARD_STREAM_ACTIVE_STATUS_MAX_AGE_MS;
  const name = sourceName(status.sourceId);
  const number = value => (Number.isSafeInteger(value) ? value : null);
  switch (status.code) {
    case 'run-started':
      return { label: 'Searching', detail: 'This Job Search has started. Listings appear here as it reads them.', active: recent };
    case 'source-progress': {
      const queryIndex = number(status.queryIndex);
      const queryTotal = number(status.queryTotal);
      const page = number(status.page);
      const where = [
        queryIndex != null ? `query ${queryIndex + 1}${queryTotal ? ` of ${queryTotal}` : ''}` : '',
        page != null ? `page ${page}` : '',
      ].filter(Boolean).join(', ');
      return {
        label: where ? `${name}: ${where}` : `${name}: reading`,
        detail: `${name} has sent ${number(status.sent) ?? 0} listing(s) in this run so far.`,
        active: recent,
      };
    }
    case 'source-finished':
      return { label: `${name} finished`, detail: `${name} has no more listings for this run. Other platforms may still be reading.`, active: recent };
    case 'source-stopped':
      return { label: `${name} stopped`, detail: `${name} stopped before it finished. See the Job Search card for what it needs.`, active: recent };
    case 'run-gathered':
      return { label: 'Search finishing', detail: 'Every platform has been read. Late descriptions may still arrive.', active: recent };
    case 'run-paused':
      return { label: 'Search paused', detail: 'This Job Search stopped with platforms unfinished. Continue it from its own card.', active: false };
    case 'run-finished':
      return { label: 'Search finished', detail: 'This Job Search finished. Everything it found has been sent.', active: false };
    case 'run-failed':
      return { label: 'Search failed', detail: 'This Job Search ended with an error. See its own card.', active: false };
    default:
      return { label: 'Search status unknown', detail: 'The latest status from this Job Search is not one this Board knows.', active: false };
  }
}

/**
 * Wait before the next intake step: at once while there is a backlog, slower when idle, slower still after failures.
 * A full Board (it reads nothing until there is room) waits as an idle one does.
 */
export function nextJobBoardIntakeDelayMs({ done = true, failures = 0, full = false } = {}) {
  if (failures > 0) return Math.min(15 * 60 * 1000, 30_000 * 2 ** Math.min(failures - 1, 5));
  return done || full ? 15_000 : 250;
}

/**
 * A member box while the Board reads nothing because it is full: its listings
 * wait in the job stream, so it is not "caught up" (nor searching, as far as
 * this Board shows).
 */
export function jobBoardFullModuleStatus(module) {
  return {
    ...module,
    statusLabel: 'Waiting: Board full',
    readinessReason: 'This Board holds as much as memory safely allows. New listings from this Job Search wait in the job stream and are added, oldest first, once there is room.',
    streamActive: false,
  };
}

/**
 * True when a Board that reads nothing (stopped at its limit) has deleted
 * cards whose rows still wait for a finished Combine before the host drops
 * them (and frees their space). While stopped no listing arrives, so nothing
 * else starts that Combine: the Board starts one itself. `deletedKeys` are the
 * deleted keys no live card holds (boardDeletedJobKeys); `settledKeys` those
 * the last finished Combine started with. After a restart none are settled,
 * so a stopped Board combines once and then frees the space.
 */
export function jobBoardDeletionsAwaitCombine({ stopped = false, deletedKeys = [], settledKeys = [] } = {}) {
  if (!stopped || !Array.isArray(deletedKeys) || deletedKeys.length === 0) return false;
  const settled = new Set(Array.isArray(settledKeys) ? settledKeys : []);
  return deletedKeys.some(key => typeof key === 'string' && key && !settled.has(key));
}

/**
 * A module fingerprint without its hidden part. Listings kept below 70 add
 * `.h<count>:<hash>` to the end; they show no card, so a change there alone
 * leaves the cards as they were.
 */
export function stripHiddenFingerprintSuffix(fingerprint) {
  return String(fingerprint ?? '').replace(/\.h\d+:[0-9a-zA-Z_-]+$/u, '');
}

/**
 * True when the live inputs differ from the last Combine's only in the hidden
 * (below 70) part of the fingerprints: the full signatures differ, a cards
 * signature was saved, and it equals the live one. A Board saved without a
 * cards signature is never treated so (it gets one normal Combine, which saves it).
 */
export function jobBoardBehindOnlyHidden({ savedCardsSignature = null, liveCardsSignature = null, savedSignature = null, liveSignature = null } = {}) {
  const text = value => typeof value === 'string' && value.length > 0;
  if (!text(savedCardsSignature) || !text(liveCardsSignature) || !text(liveSignature)) return false;
  if (savedSignature === liveSignature) return false;
  return savedCardsSignature === liveCardsSignature;
}

/**
 * While listings are still being judged, one rebuild starts at least this long
 * after the last one ended. It is short so a listing reaches the Board (as a
 * card on an empty Board, otherwise in the reserve count) soon after it is
 * scored, not minutes later; it only keeps listings scored together in one
 * rebuild. A rebuild is asked for only when a card would change (a change in
 * the listings kept below 70 alone starts none: jobBoardBehindOnlyHidden), and
 * an automatic rebuild keeps the shown grouping, so a short gap regroups nothing.
 */
export const JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS = 30 * 1000;
/** Quiet time after the newest listing before a rebuild starts. */
export const JOB_BOARD_REBUILD_SETTLE_MS = 5_000;

/**
 * When a Board that is behind its listings should next rebuild its cards, as a
 * delay from now; null when it should not (nothing new, or it cannot build).
 * While listings are still arriving, rebuilds keep a short distance
 * (JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS); once the search stops sending, the
 * Board catches up at once.
 */
export function jobBoardRebuildDelayMs({ behind = false, canBuild = false, streamActive = false, lastBuildEndedAt = 0, failures = 0, now = Date.now() } = {}) {
  if (!behind || !canBuild) return null;
  const sinceBuild = Number.isFinite(lastBuildEndedAt) && lastBuildEndedAt > 0 ? now - lastBuildEndedAt : Infinity;
  if (failures > 0) {
    const backoff = Math.min(15 * 60 * 1000, 60_000 * 2 ** Math.min(failures - 1, 4));
    return Math.max(JOB_BOARD_REBUILD_SETTLE_MS, backoff - sinceBuild);
  }
  if (!streamActive) return JOB_BOARD_REBUILD_SETTLE_MS;
  return Math.max(JOB_BOARD_REBUILD_SETTLE_MS, JOB_BOARD_REBUILD_MIN_GAP_ACTIVE_MS - sinceBuild);
}

/**
 * Whether a Board's reserve comes in by itself on its next automatic rebuild.
 * New cards are added to the grouping on screen, so a reserve is only still
 * needed when that grouping could not be read (`unreadable`, set by the build
 * that held it): then it waits for the person, unless the Board is refilling
 * (no card in view, so nothing can move). A reserve saved by an older build has
 * no such mark and comes in.
 */
export function jobBoardReserveComesIn({ reserve = 0, refilling = false, unreadable = false } = {}) {
  return Number(reserve) > 0 && (refilling === true || unreadable !== true);
}

/**
 * Refilling a Board the person emptied. An empty Board has no shown ordering
 * to preserve, so it brings in any reserve (listings a build could not add to
 * an unreadable grouping) and frees hidden-row space if full, then continues
 * adding cards until full again.
 *
 * `autoFill` is the saved state ({ since, sawRoom } or null). It starts when
 * the settled Board has no cards and has a reserve or is full; `sawRoom`
 * records that it has had room since, and the next time it is full the
 * refill ends (a Board emptied while full first has to make room).
 * Returns { autoFill, changed, holdReserve, bringIn, urgentTrim }.
 */
export function jobBoardAutoFillStep({ autoFill = null, visibleCards = 0, reserve = 0, stopped = false, settled = true, now = Date.now() } = {}) {
  const was = autoFill && typeof autoFill === 'object' && Number.isFinite(autoFill.since) ? autoFill : null;
  let next = was;
  if (!next && settled && visibleCards === 0 && (reserve > 0 || stopped)) next = { since: now, sawRoom: !stopped };
  if (next && !stopped && next.sawRoom !== true) next = { ...next, sawRoom: true };
  else if (next && stopped && next.sawRoom === true) next = null;
  const active = !!next;
  return {
    autoFill: next,
    changed: next !== was,
    holdReserve: !active,
    bringIn: active && reserve > 0,
    urgentTrim: active && stopped,
  };
}
