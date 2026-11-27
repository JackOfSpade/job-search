// The sticky toast a full Job Board shows (docs/bigquery-storage-design.md,
// "Live-state cap", Toast). Pure, so it is tested directly.
//
// One toast per Board per full episode. The host keeps the episode's start
// (`capacity.fullSince`, saved with the Board's record), and the Board node
// keeps `boardFullToast` = { episode, shownAt, dismissedAt } in its own data,
// so a dismissal survives a restart and a restart shows the same toasts. A new
// episode toasts at most once a day, so a Board that hovers at the cap does
// not raise one every hour.

export const BOARD_FULL_TOAST_EVERY_MS = 24 * 60 * 60 * 1000;

export const boardFullToastKey = boardId => `board-full:${boardId}`;

/**
 * The toast's words. Until the stop at the cap is switched on (owner decision
 * T2) the Board still takes listings up to a hard limit, and says so.
 */
export function boardFullToastContent(capacity) {
  const waiting = 'New listings wait in the job stream and are added, oldest first, once there is space.';
  return {
    title: 'Board is full',
    description: capacity?.stopAtCap === false
      ? `This Board holds as many listings as memory safely allows. Delete cards to make room. It still adds new listings up to a hard limit; past it, they wait in the job stream and are added, oldest first, once there is space.`
      : `This Board holds as many listings as memory safely allows. Delete cards to make room. ${waiting}`,
    type: 'warning',
  };
}

/**
 * Whether the toast shows now. `saved` is the Board node's `boardFullToast`.
 * Returns { show, episode, markShown }: `markShown` asks the caller to save
 * that this episode's toast was shown (`episode`, `shownAt`).
 */
export function boardFullToastPlan({ capacity, saved = null, now = Date.now() } = {}) {
  const episode = capacity?.full === true && Number.isFinite(Number(capacity.fullSince)) && Number(capacity.fullSince) > 0 ? Number(capacity.fullSince) : null;
  if (episode === null) return { show: false, episode: null, markShown: false };
  const dismissedAt = Number(saved?.dismissedAt) || 0;
  // Dismissed in this episode (a dismissal after it began): it stays dismissed, after a restart too.
  if (dismissedAt >= episode) return { show: false, episode, markShown: false };
  if (Number(saved?.episode) === episode) return { show: true, episode, markShown: false };
  // A new episode: at most one a day.
  const shownAt = Number(saved?.shownAt) || 0;
  if (shownAt > 0 && now - shownAt < BOARD_FULL_TOAST_EVERY_MS) return { show: false, episode, markShown: false };
  return { show: true, episode, markShown: true };
}
