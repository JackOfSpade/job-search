/**
 * Seen history for Job Search Coordinator runs: which member brief has shown
 * or judged a listing. Built on the v2 history file (jobsHistory.js).
 *
 * A listing counts as already seen for a member when a legacy (brief-less)
 * row covers it, which counts for every brief, or when a v2 row for that
 * member carries one of the member's CURRENT keys. So editing a brief
 * re-opens listings the new wording never judged. Used by the Search run, by
 * source recovery and by Board intake.
 */
import {
  appendJudgedJobsHistory,
  appendShownJobsHistoryV2,
  briefKeyFor,
  createBriefSeenMatcher,
  loadJobsHistory,
  loadJobsHistoryV2,
} from './jobsHistory.js';
import { logger } from '../logger.js';

const CURRENT = 'current';

/** A member snapshot as briefKeyFor expects it. */
function keyInput(member) {
  const plan = member?.jobPreferencePlan || member?.plan || null;
  return {
    plan,
    titles: plan?.titles,
    jobPreferences: member?.jobPreferences || '',
    jobPreferencePlan: plan,
    countryScope: member?.countryScope || '',
    canonicalLocation: member?.canonicalLocation || '',
  };
}

/** The key each kind of verdict is recorded under for this member, as of now. */
export function memberHistoryKey(kind, member) {
  return briefKeyFor(kind, keyInput(member)) || '';
}

export function memberHistoryKeys(member) {
  return new Set(['role', 'preference', 'country', 'language'].map(kind => memberHistoryKey(kind, member)).filter(Boolean));
}

const memberIdOf = member => (typeof member?.memberId === 'string' ? member.memberId : null);

/** Both history files, read once. Fails open: unreadable history hides nothing. */
export async function loadCoordinatorHistory(canvasFilePath) {
  const [legacy, v2] = await Promise.all([
    loadJobsHistory(canvasFilePath).catch(() => []),
    loadJobsHistoryV2(canvasFilePath).catch(() => []),
  ]);
  return { legacy: Array.isArray(legacy) ? legacy : [], v2: Array.isArray(v2) ? v2 : [] };
}

/**
 * job => { seen, unseenMembers } where `seen` means every member has seen it.
 * Only v2 rows whose key is still current for their member count.
 */
export function coordinatorSeenMatcher(members, { legacy = [], v2 = [] } = {}) {
  const list = (Array.isArray(members) ? members : []).filter(memberIdOf);
  const keysByMember = new Map(list.map(member => [member.memberId, memberHistoryKeys(member)]));
  const currentRows = v2
    .filter(row => keysByMember.get(row.brief)?.has(row.briefKey))
    .map(row => ({ ...row, briefKey: CURRENT }));
  const match = createBriefSeenMatcher(legacy, currentRows, list.map(member => ({ brief: member.memberId, briefKey: CURRENT })));
  return job => {
    if (list.length === 0) return { seen: false, unseenMembers: [] };
    const result = match(job);
    return { seen: result?.seen === true, unseenMembers: Array.isArray(result?.unseenMembers) ? result.unseenMembers : [] };
  };
}

/** Split rows into those every member has already seen and the rest. */
export function partitionCoordinatorSeen(rows, members, history) {
  const seenBy = coordinatorSeenMatcher(members, history);
  const kept = [];
  const removed = [];
  const unseenByRow = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const result = seenBy(row);
    if (result.seen) removed.push(row);
    else { kept.push(row); unseenByRow.set(row, result.unseenMembers); }
  }
  return { kept, removed, unseenByRow };
}

const historyRow = job => ({
  source: String(job?.source || ''), company: String(job?.company || ''),
  title: String(job?.title || ''), location: String(job?.location || ''), url: String(job?.url || job?.link || ''),
});

/**
 * Record verdicts that depend on the listing itself (role, preference,
 * country, language). Entries: { job, member, kind }. Never call this for a
 * failed read, a cap, a date-window or a platform drop.
 */
export async function recordCoordinatorJudged(canvasFilePath, entries) {
  if (!canvasFilePath) return { written: 0 };
  const groups = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const memberId = memberIdOf(entry?.member);
    if (!memberId || !['role', 'preference', 'country', 'language'].includes(entry.kind)) continue;
    const briefKey = memberHistoryKey(entry.kind, entry.member);
    if (!briefKey) continue;
    const groupKey = `${memberId}\u0000${briefKey}`;
    if (!groups.has(groupKey)) groups.set(groupKey, { brief: memberId, briefKey, rows: [] });
    const row = historyRow(entry.job);
    if (row.title || row.url) groups.get(groupKey).rows.push(row);
  }
  let written = 0;
  for (const group of groups.values()) {
    if (group.rows.length === 0) continue;
    try {
      const result = await appendJudgedJobsHistory(canvasFilePath, group.rows, { brief: group.brief, briefKey: group.briefKey });
      written += Number(result?.written) || 0;
    } catch (error) {
      logger.warn(`[CoordinatorHistory] judged rows for one member were not recorded: ${error?.message || error}`);
    }
  }
  return { written };
}

/** Record listings a Board showed, for the member briefs that matched them. Entries: { job, member }. */
export async function recordCoordinatorShown(canvasFilePath, entries) {
  if (!canvasFilePath) return { written: 0 };
  const groups = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const memberId = memberIdOf(entry?.member);
    if (!memberId) continue;
    const briefKey = memberHistoryKey('preference', entry.member);
    if (!briefKey) continue;
    const groupKey = `${memberId}\u0000${briefKey}`;
    if (!groups.has(groupKey)) groups.set(groupKey, { brief: memberId, briefKey, rows: [] });
    const row = historyRow(entry.job);
    if (row.title || row.url) groups.get(groupKey).rows.push(row);
  }
  let written = 0;
  for (const group of groups.values()) {
    if (group.rows.length === 0) continue;
    const result = await appendShownJobsHistoryV2(canvasFilePath, group.rows, { brief: group.brief, briefKey: group.briefKey });
    written += Number(result?.written) || 0;
  }
  return { written };
}
