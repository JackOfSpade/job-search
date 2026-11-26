/**
 * Seen history for Job Search Coordinator runs: which member brief has shown
 * or judged a listing. Built on the v2 history file (jobsHistory.js).
 *
 * A listing counts as already seen for a member when a legacy (brief-less)
 * row covers it, which counts for every brief; when a v2 'shown' row for that
 * member covers it, whatever the member's brief now says (solo's history is
 * brief-less too, so editing a brief never re-shows a listing); or when a v2
 * 'judged' row for that member carries one of the member's CURRENT keys, so
 * editing a brief re-opens listings the new wording never judged. Used by the
 * Search run, by source recovery and by Board intake.
 */
import fs from 'node:fs';
import {
  appendJudgedJobsHistory,
  appendShownJobsHistoryV2,
  briefKeyFor,
  createBriefSeenMatcher,
  historyPathV2ForCanvas,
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
  // A canvas that never ran a Coordinator has no v2 file: skip the v2 read, which
  // takes a cross-process lock and writes lock files in the (synced) canvas folder.
  const v2Path = historyPathV2ForCanvas(canvasFilePath);
  const hasV2 = v2Path ? await fs.promises.access(v2Path).then(() => true, () => false) : false;
  const [legacy, v2] = await Promise.all([
    loadJobsHistory(canvasFilePath).catch(() => []),
    hasV2 ? loadJobsHistoryV2(canvasFilePath).catch(() => []) : [],
  ]);
  return { legacy: Array.isArray(legacy) ? legacy : [], v2: Array.isArray(v2) ? v2 : [] };
}

/**
 * The history rows a SOLO run of Job Search node `nodeId` must treat as seen:
 * the legacy rows plus the v2 'shown' rows the Coordinator recorded for that
 * node (a member id is its Job Search node id), so a member detached from its
 * Coordinator does not forget what the Coordinator showed. 'judged' rows stay
 * out: they are brief-keyed and a solo run never records them.
 */
export function soloSeenRows({ legacy = [], v2 = [] } = {}, nodeId) {
  const base = Array.isArray(legacy) ? legacy : [];
  if (typeof nodeId !== 'string' || !nodeId) return base;
  const shown = (Array.isArray(v2) ? v2 : []).filter(row => row?.brief === nodeId && row.state === 'shown')
    .map(({ seen_date, source, company, title, location, url }) => ({ seen_date, source, company, title, location, url }));
  return shown.length > 0 ? [...base, ...shown] : base;
}

/** loadSoloSeenHistory(canvasFilePath, nodeId) => rows a solo run of that node treats as seen (see soloSeenRows). */
export async function loadSoloSeenHistory(canvasFilePath, nodeId) {
  return soloSeenRows(await loadCoordinatorHistory(canvasFilePath), nodeId);
}

/**
 * job => { seen, unseenMembers } where `seen` means every member has seen it.
 * A member's 'shown' rows always count; its 'judged' rows only while their key
 * is still current for it. `shownOnly` ignores 'judged' rows (a listing the Board
 * already holds is not hidden by an earlier verdict about its older content);
 * `judgedKinds` keeps only those kinds of 'judged' row.
 */
export function coordinatorSeenMatcher(members, { legacy = [], v2 = [] } = {}, { shownOnly = false, judgedKinds = null } = {}) {
  const list = (Array.isArray(members) ? members : []).filter(memberIdOf);
  // `judgedKinds` (['role']) narrows which kinds of 'judged' row still count.
  const keysByMember = new Map(list.map(member => [member.memberId, Array.isArray(judgedKinds)
    ? new Set(judgedKinds.map(kind => memberHistoryKey(kind, member)).filter(Boolean))
    : memberHistoryKeys(member)]));
  const currentRows = v2
    .filter(row => keysByMember.has(row.brief) && !(shownOnly && row.state !== 'shown') && (row.state === 'shown' || keysByMember.get(row.brief).has(row.briefKey)))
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
