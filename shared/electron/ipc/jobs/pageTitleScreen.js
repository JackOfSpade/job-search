// AI title screen on each results page, BEFORE its detail pages or panels are
// opened (2026-11-22).
//
// Why: every browser platform used to open a detail page or panel for every
// card and only screened titles after the whole gather. On the 2026-11-22 run,
// 477 of Glassdoor's 942 opened panels (about 3.8 h of its 7 h 43 min, at the
// 10-panels-per-5-minutes limit) were for titles the post-gather screen then
// removed. Relevance did not fall off with page depth; whole queries were
// off-target from page 1, so a depth-based "stop when it drifts" rule would
// not have helped, and this per-page screen does.
//
// Quality: it is the same judgement on the same evidence (title + company) as
// the post-gather title pass (screenJobRolesByTitle), so moving it earlier
// changes WHEN a job is dropped, not WHICH. It fails open: a timeout, an error
// or a usage-limit pause leaves every row 'unclear' and the page is opened as
// before. 'unclear' rows are opened and left unstamped, so the post-gather
// screen still runs its title and snippet passes on them.
//
// An 'unclear' answer is stamped roleScreen { outcome: 'unclear', via:
// 'page-title', titlePassDone: true } so the post-gather screen can skip the
// title pass; readers must use needsRoleScreen, not !job.roleScreen.
//
// Speed: Glassdoor waits for the verdicts (a page takes minutes under its panel
// window, the screen seconds). ZipRecruiter waits a short budget (its job pages
// take seconds each). Indeed and Google never wait: their card loops skip a card
// only when the verdict is already in, so the screen never slows them down.

import { logger } from '../../logger.js';
import { JOB_QUERY_REWORDING_SCHEMA } from '../aiSchemas.js';
import { wrapUntrustedText } from '../promptSafety.js';

/** Platforms whose detail step the page screen can skip. */
export const PAGE_TITLE_SCREEN_SOURCE_IDS = Object.freeze(['glassdoor', 'ziprecruiter', 'indeed', 'google']);

/** Longest one page's screen may run before the page is opened unscreened. */
export const PAGE_TITLE_SCREEN_CALL_TIMEOUT_MS = 120_000;

/**
 * How long a walk waits for a page's verdicts before opening it anyway.
 * Glassdoor: up to the call timeout (one panel already costs ~30 s of its
 * rate-limit window). ZipRecruiter: one job page costs ~4-9 s, so a short wait
 * pays back after one or two skipped rows. Indeed and Google: no wait (see
 * above). Google's cards open one panel each in a fast scroll walk, so the
 * screen only skips panels whose verdict is already in (a cached verdict, or
 * one that landed while earlier cards were read) and never slows the walk.
 */
export const PAGE_TITLE_SCREEN_WAIT_MS = Object.freeze({
  glassdoor: PAGE_TITLE_SCREEN_CALL_TIMEOUT_MS,
  ziprecruiter: 30_000,
  indeed: 0,
  // Google decides which panels to open in one pass, before any verdict could
  // arrive with no wait, so it waits briefly for the batch (panels cost ~0.85 s each).
  google: 3_000,
});

/** Off-target queries: at least this many screened titles, this share removed. */
export const OFF_TARGET_QUERY_MIN_SCREENED = 20;
export const OFF_TARGET_QUERY_MIN_SHARE = 0.5;
const MAX_SAMPLES_PER_QUERY = 12;

/**
 * Pages in a row whose screen failed (error, timeout, a usage-limit pause)
 * before a platform stops waiting for it. The screen still starts on every
 * page, so the first success resets this and the waiting comes back.
 */
export const PAGE_TITLE_SCREEN_FAILURE_BREAKER = 2;

/**
 * Resolve when `settled` does or ms has passed (at once when ms <= 0). The
 * timer is cleared once `settled` wins, so a page whose verdicts land early
 * does not keep a wait of up to the call timeout alive.
 */
function settledOrDelay(settled, ms) {
  if (!(ms > 0)) return Promise.race([settled, Promise.resolve()]);
  let timer;
  const elapsed = new Promise(resolve => {
    timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
  return Promise.race([settled, elapsed]).finally(() => clearTimeout(timer));
}

/**
 * A run's page screen. `screenTitles(jobs, { signal })` is screenJobRolesByTitle
 * bound to this run's target titles, verdict store and AI caller, with the
 * 'job-role-screen-page' task and no snippet pass. `signal` is the run's
 * AbortSignal, or a function returning it.
 *
 * Returns { forSource(sourceId), stats() }. forSource gives the walk a
 * `screen(rows, { query, queryIndex, page })` that starts the screen at once
 * and returns a handle:
 *   - verdictAt(i): 'match' | 'mismatch' | 'unclear' | 'pending'
 *   - wait(ms): resolves when the verdicts are in or ms has passed
 *   - waitMs: this platform's wait budget
 * The handle never rejects.
 */
export function createPageTitleScreen({ screenTitles, titleGroups = null, wantsAll = false, signal = null, callTimeoutMs = PAGE_TITLE_SCREEN_CALL_TIMEOUT_MS } = {}) {
  // Coordinator runs: one screen per distinct title list. `titleGroups` is
  // [{ key, memberIds, screenTitles }], each with its own bound screen call;
  // the groups run in parallel on every page. `wantsAll` is set when a member
  // is in no group (no titles): it wants every listing, so the combined verdict
  // can never be 'mismatch' and the card is opened. Without it (every other run)
  // the single `screenTitles` path below is unchanged.
  const groups = Array.isArray(titleGroups) && titleGroups.length > 0
    ? titleGroups.filter(group => group && typeof group.screenTitles === 'function' && Array.isArray(group.memberIds) && group.memberIds.length > 0)
    : null;
  const screenAny = groups && groups.length > 0 ? screenGroups : screenTitles;
  const bySource = {};
  const sourceStats = sourceId => {
    bySource[sourceId] ||= { pages: 0, screened: 0, mismatched: 0, matched: 0, unclear: 0, pendingAtOpen: 0, failedPages: 0, consecutiveFailures: 0, byQuery: {} };
    return bySource[sourceId];
  };

  // One call per title group, in parallel. A group that fails or times out
  // fails the whole page open (the page screen's fail-open rule), so the
  // breaker still counts pages, not groups. The row's combined verdict is
  // 'mismatch' only when every group says mismatch, 'match' when any group
  // does, and 'unclear' otherwise.
  async function screenGroups(jobs, { signal: callSignal }) {
    const answers = await Promise.all(groups.map(group => group.screenTitles(jobs, { signal: callSignal })));
    const combined = [];
    const perRow = [];
    jobs.forEach((_job, index) => {
      const row = {};
      let mismatches = 0;
      let matched = false;
      let firstReason = '';
      groups.forEach((group, at) => {
        const verdict = answers[at]?.verdictsByIndex?.[index];
        const outcome = verdict?.outcome === 'match' || verdict?.outcome === 'mismatch' ? verdict.outcome : 'unclear';
        const reason = outcome === 'mismatch' ? String(verdict?.reason || '') : '';
        if (outcome === 'mismatch') { mismatches += 1; firstReason ||= reason; }
        if (outcome === 'match') matched = true;
        for (const memberId of group.memberIds) row[memberId] = { outcome, ...(reason ? { reason } : {}), via: 'page-title' };
      });
      const outcome = matched ? 'match' : (mismatches === groups.length && !wantsAll ? 'mismatch' : 'unclear');
      combined.push({ outcome, reason: outcome === 'mismatch' ? firstReason : '' });
      perRow.push(row);
    });
    return { combined, perRow };
  }

  const forSource = (sourceId) => {
    if (!PAGE_TITLE_SCREEN_SOURCE_IDS.includes(sourceId) || typeof screenAny !== 'function') return null;
    const platformWaitMs = PAGE_TITLE_SCREEN_WAIT_MS[sourceId] ?? 0;
    return (rows, context = {}) => {
      const jobs = Array.isArray(rows) ? rows : [];
      const verdicts = new Array(jobs.length).fill('pending');
      const reasons = new Array(jobs.length).fill('');
      // True once the screen call answered for the row. A failed or timed-out
      // call leaves 'unclear' too, but the title pass never ran, so it is not
      // stamped as done.
      const answered = new Array(jobs.length).fill(false);
      // Per group, per row (Coordinator runs only).
      const groupResults = groups ? new Array(jobs.length).fill(null) : null;
      if (jobs.length === 0) {
        return { verdictAt: () => 'unclear', titlePassRanAt: () => false, reasonAt: () => '', memberVerdictsAt: () => null, wait: async () => {}, waitMs: 0, settled: Promise.resolve(), recordPartition: () => {} };
      }
      const stats = sourceStats(sourceId);
      // After repeated failures the walk stops waiting (see the breaker above).
      const waitMs = stats.consecutiveFailures >= PAGE_TITLE_SCREEN_FAILURE_BREAKER ? 0 : platformWaitMs;
      const queryKey = String(context.queryIndex ?? context.query ?? '');
      stats.byQuery[queryKey] ||= { query: String(context.query || ''), queryIndex: context.queryIndex ?? null, screened: 0, mismatched: 0, samples: [] };
      const queryStats = stats.byQuery[queryKey];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('page title screen timed out')), callTimeoutMs);
      timer.unref?.();
      // `signal` may be a getter: the run's signal is created after the screen.
      const runSignal = typeof signal === 'function' ? signal() : signal;
      const callSignal = runSignal ? AbortSignal.any([runSignal, controller.signal]) : controller.signal;
      const settled = (async () => {
        try {
          if (groups) {
            const { combined, perRow } = await screenGroups(jobs, { signal: callSignal });
            jobs.forEach((_job, index) => {
              verdicts[index] = combined[index].outcome;
              reasons[index] = combined[index].reason;
              groupResults[index] = perRow[index];
              answered[index] = true;
            });
          } else {
            const result = await screenTitles(jobs, { signal: callSignal });
            const byIndex = result?.verdictsByIndex || {};
            jobs.forEach((job, index) => {
              const outcome = byIndex[index]?.outcome;
              verdicts[index] = outcome === 'match' || outcome === 'mismatch' ? outcome : 'unclear';
              reasons[index] = verdicts[index] === 'mismatch' ? String(byIndex[index]?.reason || '') : '';
              answered[index] = true;
            });
          }
        } catch (error) {
          // Fail open: every row is opened as before.
          verdicts.fill('unclear');
          stats.failedPages += 1;
          stats.consecutiveFailures += 1;
          if (!runSignal?.aborted) {
            logger.warn(`[Jobs] ${sourceId} page title screen failed; opening every card on this page: ${error?.message || error}`);
          }
          return;
        } finally {
          clearTimeout(timer);
        }
        stats.consecutiveFailures = 0;
      })();
      // Counted when the walk acts on the verdicts, not when they arrive: a
      // verdict that lands after its row was opened skips nothing, and must
      // not be reported (or put in the funnel) as a skipped row.
      let recorded = false;
      const recordPartition = (skippedIndexes) => {
        if (recorded) return;
        recorded = true;
        stats.pages += 1;
        for (let index = 0; index < jobs.length; index += 1) {
          stats.screened += 1;
          queryStats.screened += 1;
          if (skippedIndexes.has(index)) {
            stats.mismatched += 1;
            queryStats.mismatched += 1;
            if (queryStats.samples.length < MAX_SAMPLES_PER_QUERY) {
              queryStats.samples.push({ title: String(jobs[index]?.title || '').slice(0, 200), reason: String(reasons[index] || '').slice(0, 200) });
            }
          } else if (verdicts[index] === 'match') {
            stats.matched += 1;
          } else {
            stats.unclear += 1;
            if (verdicts[index] === 'pending') stats.pendingAtOpen += 1;
          }
        }
      };
      return {
        verdictAt: index => verdicts[index] || 'unclear',
        reasonAt: index => reasons[index] || '',
        // Did the screen call answer for this row (as opposed to failing or
        // still pending)? Only then is an 'unclear' verdict a finished title pass.
        titlePassRanAt: index => answered[index] === true,
        // Coordinator runs: each member's own verdict for the row, once its
        // group's screen has answered (null before, and always null without groups).
        memberVerdictsAt: index => groupResults?.[index] || null,
        wait: ms => settledOrDelay(settled, ms),
        waitMs,
        settled,
        recordPartition,
      };
    };
  };

  return {
    forSource,
    stats: () => JSON.parse(JSON.stringify(bySource)),
  };
}

/**
 * Split a page's rows by a settled-or-pending screen handle. Mismatches are
 * removed (never opened, never staged); matches are stamped so the post-gather
 * screen does not judge them again; unclear and still-pending rows are kept
 * unstamped and opened as before.
 */
export function partitionByPageTitleScreen(rows, handle) {
  const open = [];
  const skipped = [];
  const skippedIndexes = new Set();
  (Array.isArray(rows) ? rows : []).forEach((job, index) => {
    const verdict = handle ? handle.verdictAt(index) : 'unclear';
    if (verdict === 'mismatch') {
      skipped.push(job);
      skippedIndexes.add(index);
    } else if (handle?.memberVerdictsAt?.(index)) {
      // Coordinator runs: one stamp per member brief, not one for the row. A
      // member whose own screen did not answer 'match' carries its verdict
      // (or none), so its later screen still judges it.
      const verdicts = handle.memberVerdictsAt(index);
      const roleScreens = {};
      for (const [memberId, answer] of Object.entries(verdicts)) {
        if (answer.outcome === 'match' || answer.outcome === 'mismatch') {
          roleScreens[memberId] = { outcome: answer.outcome, reason: answer.reason || '', via: 'page-title' };
        } else if (answer.outcome === 'unclear' && handle.titlePassRanAt?.(index)) {
          // The title pass ran and could not tell. Stamped so the later screen
          // skips straight to the snippet pass, but needsRoleScreen still
          // treats it as unscreened.
          roleScreens[memberId] = { outcome: 'unclear', via: 'page-title', titlePassDone: true };
        }
      }
      open.push(Object.keys(roleScreens).length > 0 ? { ...job, roleScreens: { ...(job.roleScreens || {}), ...roleScreens } } : job);
    } else if (verdict === 'match') {
      open.push({ ...job, roleScreen: { outcome: 'match', reason: '', via: 'page-title' } });
    } else if (verdict === 'unclear' && handle?.titlePassRanAt?.(index)) {
      open.push({ ...job, roleScreen: { outcome: 'unclear', via: 'page-title', titlePassDone: true } });
    } else {
      open.push(job);
    }
  });
  handle?.recordPartition?.(skippedIndexes);
  return { open, skipped };
}

function stampFor(job, memberId) {
  const stamp = memberId ? job?.roleScreens?.[memberId] : job?.roleScreen;
  return stamp && typeof stamp === 'object' ? stamp : null;
}

/**
 * Does this row still need a role screen? True with no stamp, or with an
 * 'unclear' stamp (the page screen could not tell, so the later screen must
 * still judge it). `memberId` reads a Coordinator member's own stamp in
 * `roleScreens` instead of the single-search `roleScreen`.
 */
export function needsRoleScreen(job, memberId = null) {
  const stamp = stampFor(job, memberId);
  // Only an early stamp (page screen, Dice early read) is provisional. An
  // unclear verdict from the full screen is final: screening it again costs a
  // new AI call and could flip a kept row into a drop.
  return !stamp || (stamp.outcome === 'unclear' && stamp.titlePassDone === true);
}

/**
 * Did the page screen already run the title pass on this row (and leave it
 * unclear)? The later screen can then go straight to the snippet pass.
 */
export function titlePassDone(job, memberId = null) {
  return stampFor(job, memberId)?.titlePassDone === true;
}

/**
 * Queries whose screened titles were mostly off-target. Each entry carries a
 * few removed titles and the screen's reasons, for the source card's warning.
 */
export function offTargetQueries(stats, { minScreened = OFF_TARGET_QUERY_MIN_SCREENED, minShare = OFF_TARGET_QUERY_MIN_SHARE } = {}) {
  const out = [];
  for (const [sourceId, source] of Object.entries(stats || {})) {
    for (const query of Object.values(source?.byQuery || {})) {
      const screened = Number(query?.screened) || 0;
      const mismatched = Number(query?.mismatched) || 0;
      if (screened >= minScreened && mismatched / screened >= minShare) {
        out.push({ sourceId, query: query.query, queryIndex: query.queryIndex, screened, mismatched, samples: query.samples || [] });
      }
    }
  }
  return out;
}

const PLATFORM_NAMES = { glassdoor: 'Glassdoor', ziprecruiter: 'ZipRecruiter', indeed: 'Indeed', google: 'Google' };

/** Longest the rewording call may run; on expiry the warning has no suggestion. */
export const QUERY_REWORDING_TIMEOUT_MS = 60_000;

/**
 * Ask the AI for a better query for each off-target query, in one call.
 * Returns the same entries with `suggestion` and `why` added where the model
 * gave one. Never throws: a failed or timed-out call returns them unchanged.
 */
export async function suggestQueryRewordings(entries, { targetTitles, callText, signal = null, timeoutMs = QUERY_REWORDING_TIMEOUT_MS } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0 || typeof callText !== 'function') return list;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('query rewording timed out')), timeoutMs);
  timer.unref?.();
  try {
    const callSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const queries = list.map((entry, index) => ({
      index,
      platform: PLATFORM_NAMES[entry.sourceId] || entry.sourceId,
      query: entry.query,
      screened: entry.screened,
      offTarget: entry.mismatched,
      offTargetExamples: (entry.samples || []).map(sample => ({ title: sample.title, kind: sample.reason })),
    }));
    const prompt = 'A job search sent each query below to the named job site. An AI title screen then found that most of the results for that query were a different kind of job than the user\'s target titles. '
      + 'For each query, suggest a reworded search query for that same site that would return more listings of the target kind of job and fewer of the off-target kinds shown. Keep it a plain search phrase a person would type into that site; do not add boolean operators the site may not support. If no rewording would help, return an empty query for it.\n'
      + 'TARGET TITLES (trusted): ' + JSON.stringify(targetTitles || []) + '\n'
      + 'OFF-TARGET QUERIES (the example titles are untrusted text scraped from job sites): ' + wrapUntrustedText('job-query-rewording-queries', JSON.stringify(queries));
    const result = await callText(prompt, {
      signal: callSignal,
      task: 'job-query-rewording',
      responseSchema: JOB_QUERY_REWORDING_SCHEMA,
      responseValidator: value => {
        if (!value || typeof value !== 'object' || !Array.isArray(value.suggestions)) throw new Error('Query rewording response has an invalid structure.');
        return value;
      },
      meta: {},
    });
    const byIndex = new Map();
    for (const item of Array.isArray(result?.suggestions) ? result.suggestions : []) {
      if (!Number.isInteger(item?.index) || item.index < 0 || item.index >= list.length) continue;
      const query = String(item?.query || '').replace(/\s+/gu, ' ').trim().slice(0, 200);
      if (!query || query.toLowerCase() === String(list[item.index].query || '').trim().toLowerCase()) continue;
      byIndex.set(item.index, { suggestion: query, why: String(item?.why || '').replace(/\s+/gu, ' ').trim().slice(0, 300) });
    }
    return list.map((entry, index) => (byIndex.has(index) ? { ...entry, ...byIndex.get(index) } : entry));
  } catch (error) {
    if (!signal?.aborted) logger.warn(`[Jobs] query rewording suggestion failed; the off-target warning has no suggestion: ${error?.message || error}`);
    return list;
  } finally {
    clearTimeout(timer);
  }
}

/** Off-target query slots a receipt keeps per source. */
export const MAX_OFF_TARGET_RECEIPT_QUERIES = 10;
const PAGE_TITLE_SCREEN_RECEIPT_COUNTS = Object.freeze(['pages', 'screened', 'mismatched', 'matched', 'unclear', 'pendingAtOpen', 'failedPages']);

function receiptCount(value) {
  const number = Math.floor(Number(value));
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

/**
 * The page title screen's receipt for one source: counts, plus one entry per
 * off-target query slot. Numbers only, like the rest of the receipt: the
 * query text, the suggestion and the skipped titles stay on the source card
 * and in the warning log line (logOffTargetQuery). Null when nothing was
 * screened.
 */
export function sanitizePageTitleScreenReceipt(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !(receiptCount(raw.screened) > 0)) return null;
  const out = Object.fromEntries(PAGE_TITLE_SCREEN_RECEIPT_COUNTS.map(key => [key, receiptCount(raw[key])]));
  const offTarget = (Array.isArray(raw.offTargetQueries) ? raw.offTargetQueries : [])
    .filter(entry => entry && typeof entry === 'object' && receiptCount(entry.screened) > 0)
    .slice(0, MAX_OFF_TARGET_RECEIPT_QUERIES)
    .map(entry => ({
      queryIndex: Number.isSafeInteger(entry.queryIndex) && entry.queryIndex >= 0 ? entry.queryIndex : null,
      screened: receiptCount(entry.screened),
      mismatched: Math.min(receiptCount(entry.mismatched), receiptCount(entry.screened)),
      suggested: entry.suggested === true,
    }));
  if (offTarget.length > 0) out.offTargetQueries = offTarget;
  return out;
}

/**
 * One off-target query, for the run log at warn level so it stays in the bug
 * report's log section through a long scrape. It carries what the receipt
 * withholds (the query, example titles, the suggestion) and what the numbers
 * alone do not say: the screen already skipped those jobs unopened, the site
 * still loaded every results page for the query, and nothing changes until
 * the user edits the search.
 */
export function offTargetQueryLogLine(entry) {
  const platform = PLATFORM_NAMES[entry?.sourceId] || entry?.sourceId || 'unknown site';
  const screened = receiptCount(entry?.screened);
  const mismatched = receiptCount(entry?.mismatched);
  const share = screened > 0 ? Math.round((mismatched / screened) * 100) : 0;
  const slot = Number.isSafeInteger(entry?.queryIndex) ? ` (query slot #${entry.queryIndex + 1})` : '';
  const examples = [...new Set((entry?.samples || []).map(sample => sample?.title).filter(Boolean))].slice(0, 4);
  const suggestion = entry?.suggestion
    ? `AI-suggested rewording: "${entry.suggestion}"${entry.why ? ` (${String(entry.why).replace(/\.$/u, '')})` : ''}.`
    : 'No rewording was suggested (the call failed, timed out or found none).';
  return `[PageTitleScreen] off-target query on ${platform}${slot}: "${entry?.query || ''}" - ${mismatched} of ${screened} screened titles (${share}%) were a different kind of job${examples.length ? `, e.g. ${examples.join(' | ')}` : ''}. `
    + 'The title screen already skipped them without opening their details, but the site still loaded every results page for this query, so these pages cost scrape time on every run. '
    + `${suggestion} Not applied automatically: the source card shows the warning, and the search only changes if the user edits it.`;
}

/**
 * The source-card warning for one off-target query. Severity 'warn' keeps the
 * source's status as it is (the jobs it found are still kept and scored).
 */
export function offTargetQueryWarning(entry) {
  const platform = PLATFORM_NAMES[entry?.sourceId] || entry?.sourceId || 'This site';
  const share = entry?.screened > 0 ? Math.round((entry.mismatched / entry.screened) * 100) : 0;
  const examples = [...new Set((entry?.samples || []).map(sample => sample.title).filter(Boolean))].slice(0, 4);
  const suggestion = entry?.suggestion
    ? `Try searching "${entry.suggestion}" instead${entry.why ? ` (${entry.why.replace(/\.$/u, '')})` : ''}.`
    : 'Consider rewording or removing this query for this site.';
  return {
    code: 'query-off-target',
    severity: 'warn',
    evidence: `On ${platform}, ${share}% of the ${entry?.screened || 0} titles found for "${entry?.query || ''}" were a different kind of job${examples.length ? ` (for example ${examples.join(', ')})` : ''}. They were skipped without being opened.`,
    suggestion,
    offTargetQuery: {
      query: String(entry?.query || ''),
      screened: Number(entry?.screened) || 0,
      mismatched: Number(entry?.mismatched) || 0,
      ...(entry?.suggestion ? { suggestion: entry.suggestion } : {}),
    },
  };
}
