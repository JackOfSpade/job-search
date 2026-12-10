/**
 * The bug report's terms on a Job Board's listing intake: what is left to read,
 * how fast it is read, and which strict preferences filtered listings. Numbers,
 * times and preference ids only (never criterion wording or listings).
 * Pure: the caller passes the intake record (telemetry.js boardIntakeProgress).
 */

const MB = 1048576;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const mb = value => `${(value / MB).toFixed(1)} MB`;
const iso = value => (finite(value) && value > 0 && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toISOString() : 'not recorded');
const age = (value, now) => {
  if (!finite(value) || value <= 0) return 'at an unknown time';
  const seconds = Math.max(0, Math.round((now - value) / 1000));
  return seconds >= 7200 ? `${(seconds / 3600).toFixed(1)} h ago` : seconds >= 120 ? `${Math.round(seconds / 60)} min ago` : `${seconds}s ago`;
};
const hours = value => (value >= 1 ? `${value.toFixed(1)} h` : `${Math.max(1, Math.round(value * 60))} min`);

/** Listings judged per hour over the kept history of finished steps, or null. */
export function boardIntakeReadRate(history) {
  const list = (Array.isArray(history) ? history : []).filter(entry => finite(entry?.ts) && finite(entry?.judged) && entry.judged > 0);
  if (list.length === 0) return null;
  const first = list[0];
  const start = first.ts - (finite(first.durationMs) ? first.durationMs : 0);
  const spanMs = list[list.length - 1].ts - start;
  if (!(spanMs > 0)) return null;
  const judged = list.reduce((sum, entry) => sum + entry.judged, 0);
  const measured = list.filter(entry => finite(entry.bytes));
  const measuredJudged = measured.reduce((sum, entry) => sum + entry.judged, 0);
  const bytesPerListing = measuredJudged > 0 ? measured.reduce((sum, entry) => sum + entry.bytes, 0) / measuredJudged : null;
  return { perHour: judged / (spanMs / 3600000), steps: list.length, judged, spanMs, bytesPerListing };
}

/** What is left to read, from the step's backlog measure. */
function backlogTerm(backlog, now) {
  if (!backlog) return null;
  const parts = [];
  if (finite(backlog.unreadBytes)) parts.push(`${mb(backlog.unreadBytes)} unread in the current day file(s)`);
  else parts.push(`unread bytes not measured (${finite(backlog.notMeasured) ? backlog.notMeasured : '?'} current day file(s) not on this computer)`);
  if (finite(backlog.laterDays)) parts.push(`${backlog.laterDays} later day(s) not started${backlog.laterDays > 0 && finite(backlog.laterDaysBytes) ? ` (${mb(backlog.laterDaysBytes)})` : ''}`);
  const stale = finite(backlog.at) && now - backlog.at >= 60_000 ? `, measured ${age(backlog.at, now)}` : '';
  return `left to read: ${parts.join(', ')}${stale}`;
}

/**
 * The backlog term of the Listing intake line: whether this step caught up or,
 * when it has no answer of its own (running, stopped, failed), the last finished
 * step's answer with its age; then what is left, the read rate and a rough
 * time to catch up, labelled as an estimate.
 */
export function boardIntakeBacklogTerm(intake, { now = Date.now() } = {}) {
  const last = intake?.lastFinished;
  let state;
  if (intake?.caughtUp != null) state = `${intake.caughtUp ? 'caught up with the saved listings' : '⚠️ more saved listings still to read'} · newest search status ${iso(intake.newestStatusAt)}`;
  else if (last && last.caughtUp != null) state = `last finished step ${age(last.at, now)}: ${last.caughtUp ? 'caught up with the saved listings' : '⚠️ more saved listings still to read'} · newest search status ${iso(last.newestStatusAt)}`;
  else state = `backlog not recorded · newest search status ${iso(intake?.newestStatusAt)}`;
  const terms = [state];
  const left = backlogTerm(intake?.backlog, now);
  if (left) terms.push(left);
  const rate = boardIntakeReadRate(intake?.history);
  if (rate) {
    terms.push(`read rate ${Math.round(rate.perHour)} listing(s)/hour over the last ${rate.steps} step(s) (${hours(rate.spanMs / 3600000)})`);
    const backlog = intake?.backlog;
    const caughtUp = intake?.caughtUp ?? last?.caughtUp;
    if (caughtUp === false && backlog && finite(backlog.unreadBytes) && rate.bytesPerListing > 0 && rate.perHour > 0) {
      const partial = !(finite(backlog.laterDaysBytes) || backlog.laterDays === 0);
      const bytes = backlog.unreadBytes + (finite(backlog.laterDaysBytes) ? backlog.laterDaysBytes : 0);
      const listings = bytes / rate.bytesPerListing;
      terms.push(`about ${Math.round(listings)} listing(s) left${partial ? ' in the current day file(s)' : ''}, about ${hours(listings / rate.perHour)} to catch up (estimate; new listings keep arriving)`);
    }
  }
  return terms.join(' · ');
}

/** "strict-3 (listing) 812, ..." for the `max` largest counts, or null. */
export function boardFilteredRulesTerm(byRule, max = 8) {
  const entries = Object.entries(byRule && typeof byRule === 'object' ? byRule : {})
    .filter(([, entry]) => finite(entry?.count) && entry.count > 0)
    .sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1));
  if (entries.length === 0) return null;
  const shown = entries.slice(0, max).map(([id, entry]) => `${id}${entry.category ? ` (${entry.category})` : ''} ${entry.count}`);
  return `${shown.join(', ')}${entries.length > max ? `, ${entries.length - max} more rule(s)` : ''}`;
}

/** Withdrawn, re-judged shown cards and filtered-by-rule terms (each left out when not recorded). */
export function boardIntakeExtraTerms(intake) {
  const terms = [];
  if (finite(intake?.withdrawn)) terms.push(`withdrawn ${intake.withdrawn}`);
  // A cut copy (a list page's teaser) of text the Board holds in full: the held row was kept, not judged again.
  if (finite(intake?.truncated) && intake.truncated > 0) terms.push(`kept fuller text for ${intake.truncated} truncated copy(ies)`);
  if (finite(intake?.shownRejudged)) terms.push(`${intake.shownRejudged} shown card(s) re-judged (${finite(intake.shownRejudgedLost) ? intake.shownRejudgedLost : '?'} now below 70 or filtered)`);
  const total = boardFilteredRulesTerm(intake?.filteredByRuleTotal);
  const step = boardFilteredRulesTerm(intake?.filteredByRule);
  if (total) terms.push(`filtered by rule (this process): ${total}`);
  if (step && step !== total) terms.push(`filtered by rule (this step): ${step}`);
  if (finite(intake?.filteredNoRule) && intake.filteredNoRule > 0) terms.push(`${intake.filteredNoRule} filtered with no failing strict preference named`);
  return terms;
}
