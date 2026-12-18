// A job card or group deleted on a Job Board during this app run is held back from the Board's
// listing store until the app closes, so Undo can fully restore it. The deleted keys a Board
// already had when it first mounted in this run are the baseline: they come from an earlier app
// run, so their deletion is now permanent and may be sent to the listing store. The next run's
// baseline then makes this run's deletions permanent in turn.

const baselineByBoard = new Map();

const validKeys = (keys) => (Array.isArray(keys)
  ? keys.filter((key) => typeof key === 'string' && key.length > 0)
  : []);

const validBoardId = (boardId) => typeof boardId === 'string' && boardId.length > 0;

// The first call for a Board in this app process stores its start-of-session baseline; later calls do nothing.
export function rememberBoardDeletedKeysAtStart(boardId, keys) {
  if (!validBoardId(boardId) || baselineByBoard.has(boardId)) return;
  baselineByBoard.set(boardId, new Set(validKeys(keys)));
}

// Keys on the canvas-wide shared deleted list when this Board first loaded it in this app run:
// deletions made on any Board (including a deleted one) before now, so they are permanent too.
const sharedByBoard = new Map();

export function rememberSharedDeletedKeysAtStart(boardId, keys) {
  if (!validBoardId(boardId) || sharedByBoard.has(boardId)) return;
  sharedByBoard.set(boardId, new Set(validKeys(keys)));
}

// A listing brought back is no longer deleted anywhere.
export function forgetSharedDeletedKeys(boardId, keys) {
  for (const key of validKeys(keys)) sharedByBoard.get(boardId)?.delete(key);
}

// The subset of `keys` (in order, deduplicated) deleted before this app run started,
// followed by the shared deletions that were already there.
export function permanentBoardDeletedKeys(boardId, keys) {
  if (!validBoardId(boardId)) return [];
  const baseline = baselineByBoard.get(boardId);
  const seen = new Set();
  const out = [];
  for (const key of validKeys(keys)) {
    if (!baseline?.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  for (const key of sharedByBoard.get(boardId) || []) {
    if (!seen.has(key)) out.push(key);
  }
  return out;
}

export function resetBoardDeletionSessionForTests() {
  baselineByBoard.clear();
  sharedByBoard.clear();
}
