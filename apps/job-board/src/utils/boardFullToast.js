// The sticky toast a full Job Board shows (docs/bigquery-storage-design.md,
// "Live-state cap", Toast). Pure, so it is tested directly.
//
// One toast per Board per episode in which it reads no new listings (the
// owner's "full": new listings wait in the job stream). That is the stop
// episode (`capacity.stopped`, `capacity.stoppedSince`, saved with the Board's
// record): at the 160 MB cap since owner decision T2 (hidden rows BigQuery
// holds are stubs, so deleting cards does free room), at the 240 MB ceiling
// where no stub can be made. Reaching the cap alone, while the
// Board still adds listings, raises no toast. The Board node keeps
// `boardFullToast` = { episode, shownAt, dismissedAt } in its own data, so a
// dismissal survives a restart and a restart shows the same toasts. A new
// episode toasts at most once a day, so a Board that hovers at the limit does
// not raise one every hour. A new episode held back by that rule says when
// it may show (`recheckAt`), so the Board shows it then without waiting for a
// change of state (or a restart): the toasts match a restart's.

export const BOARD_FULL_TOAST_EVERY_MS = 24 * 60 * 60 * 1000;

export const boardFullToastKey = boardId => `board-full:${boardId}`;

/**
 * The toast's words (docs/bigquery-storage-design.md, "Live-state cap", Toast).
 * While Board preferences are on they read every saved listing in full, so
 * the text of the listings kept below 70 stays on this computer and takes the
 * room: clearing them is what makes room then, more than deleting cards.
 */
export function boardFullToastContent({ overrideActive = false } = {}) {
  return {
    title: 'Board is full',
    description: overrideActive
      ? 'This Board holds as many listings as memory safely allows. Your Board preferences read every saved listing in full, so their text is kept on this computer: clear the Board preferences to make room. New listings wait in the job stream and are added, oldest first, once there is space.'
      : 'This Board holds as many listings as memory safely allows. Delete cards to make room. New listings wait in the job stream and are added, oldest first, once there is space.',
    type: 'warning',
  };
}

/**
 * Whether the toast shows now. `saved` is the Board node's `boardFullToast`.
 * Returns { show, episode, markShown, recheckAt? }: `markShown` asks the
 * caller to save that this episode's toast was shown (`episode`, `shownAt`);
 * `recheckAt` is when a new episode held back by the once-a-day rule may show.
 */
export function boardFullToastPlan({ capacity, saved = null, now = Date.now() } = {}) {
  const episode = capacity?.stopped === true && Number.isFinite(Number(capacity.stoppedSince)) && Number(capacity.stoppedSince) > 0 ? Number(capacity.stoppedSince) : null;
  if (episode === null) return { show: false, episode: null, markShown: false };
  const dismissedAt = Number(saved?.dismissedAt) || 0;
  // Dismissed in this episode (a dismissal after it began): it stays dismissed, after a restart too.
  if (dismissedAt >= episode) return { show: false, episode, markShown: false };
  if (Number(saved?.episode) === episode) return { show: true, episode, markShown: false };
  // A new episode: at most one a day.
  const shownAt = Number(saved?.shownAt) || 0;
  if (shownAt > 0 && now - shownAt < BOARD_FULL_TOAST_EVERY_MS) return { show: false, episode, markShown: false, recheckAt: shownAt + BOARD_FULL_TOAST_EVERY_MS };
  return { show: true, episode, markShown: true };
}
