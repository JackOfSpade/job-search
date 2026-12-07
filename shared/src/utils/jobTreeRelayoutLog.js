import { EventLogger } from './EventLogger';
import { summarizeJobTreeRelayout } from '../nodes/jobsearch/buildJobTree';

/**
 * One event-log line per automatic Board re-layout that changed anything on
 * screen, so a report shows cards and groups the Board moved by itself (a drag
 * is logged separately as "node moved"). Silent when nothing moved, appeared or
 * disappeared. Returns the summary it logged, or null.
 */
export function logJobTreeRelayout({ before, after, hubId, reason }) {
  const s = summarizeJobTreeRelayout(before, after, hubId);
  const total = s.cardsMoved + s.groupsMoved + s.cardsShown + s.cardsHidden + s.groupsShown + s.groupsHidden;
  if (total === 0) return null;
  EventLogger.log(`[JobTree] board re-laid out id=${hubId} reason=${reason || 'unknown'}`
    + ` moved cards=${s.cardsMoved} groups=${s.groupsMoved}`
    + ` shown cards=${s.cardsShown} groups=${s.groupsShown}`
    + ` hidden cards=${s.cardsHidden} groups=${s.groupsHidden}`);
  return s;
}
