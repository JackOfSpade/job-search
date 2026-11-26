import { classifyResearchEligibility, RESEARCH_ELIGIBILITY } from '../../electron/ipc/researchGate.js';
import {
  normalizeOfficialPosting, officialPostingExhausted, officialPostingLookupStatus, officialResearchSettled,
  OFFICIAL_POSTING_LEVELS, OFFICIAL_POSTING_OUTCOMES, OFFICIAL_POSTING_TRAIL,
  OFFICIAL_FETCH_FAILURE_REASONS, OFFICIAL_FETCH_FAILURE_LIMIT,
} from '../../electron/ipc/officialPostingFields.js';

export const OFFICIAL_REPORT_MAX_NODES = 20_000;
export const OFFICIAL_REPORT_MAX_CARDS = 1000;
// A due lookup that has no settled answer yet; verified, not-found and closed are settled.
const ACTIONABLE_STATES = new Set(['ambiguous', 'incomplete', 'exhausted', 'unchecked']);
export const OFFICIAL_REPORT_STATES = Object.freeze(['verified', 'not-found', 'ambiguous', 'closed', 'incomplete', 'exhausted', 'unchecked', 'not-researched']);
export const OFFICIAL_REPORT_FETCH_CODES = Object.freeze(['fetch-failed', 'fetch-timeout', 'unsafe-url', 'unsafe-address', 'unsupported-content-type', 'oversize', 'invalid-text']);
export const OFFICIAL_REPORT_PROOFS = Object.freeze(['complete', 'input-only', 'absent']);

// This is also the main-process boundary for renderer-supplied snapshots. Never
// spread a row or a fetch failure: each can carry listing text or a private URL.
export function sanitizeOfficialPostingReportRow(value) {
  const id = typeof value?.id === 'string' ? value.id.slice(0, 256) : '';
  const valid = value?.record === 'valid' && OFFICIAL_POSTING_LEVELS.includes(value.level)
    && OFFICIAL_POSTING_OUTCOMES.includes(value.outcome) && OFFICIAL_REPORT_STATES.includes(value.state)
    && typeof value.retryable === 'boolean' && typeof value.settled === 'boolean';
  if (!valid) return { id, record: value?.record === 'absent' ? 'absent' : 'invalid',
    level: 'none', outcome: 'none', ...(value?.record === 'absent' && value.state === 'not-researched'
      ? { state: 'not-researched', retryable: false } : { state: 'unchecked', retryable: true }), settled: false,
    trail: [], fetchFailures: [], semanticProof: 'absent' };
  const trail = [...new Set((Array.isArray(value.trail) ? value.trail.slice(0, 32) : [])
    .filter(code => OFFICIAL_POSTING_TRAIL.includes(code)))];
  const fetchFailures = (Array.isArray(value.fetchFailures) ? value.fetchFailures.slice(0, OFFICIAL_FETCH_FAILURE_LIMIT) : [])
    .flatMap(failure => {
      if (!OFFICIAL_REPORT_FETCH_CODES.includes(failure?.code)) return [];
      return [{ code: failure.code,
        ...(failure.code === 'fetch-failed' && OFFICIAL_FETCH_FAILURE_REASONS.includes(failure.reason) ? { reason: failure.reason } : {}),
        ...(Number.isInteger(failure.statusCode) && failure.statusCode >= 100 && failure.statusCode <= 599 ? { statusCode: failure.statusCode } : {}),
      }];
    });
  return { id, record: 'valid', level: value.level, outcome: value.outcome, state: value.state,
    retryable: value.retryable, settled: value.settled, trail, fetchFailures,
    semanticProof: OFFICIAL_REPORT_PROOFS.includes(value.semanticProof) ? value.semanticProof : 'absent' };
}

// Capture before report filters omit nodes. The global flat graph includes
// collapsed cards and parent navigation levels; direct callers can pass a tree.
export function collectOfficialPostingReport(nodes, { flat = false } = {}) {
  const pending = [nodes]; const visited = new WeakSet();
  // Shown first: lookups that were due but are missing or unsettled; then
  // settled researched cards; last, cards below the research gate.
  // Each tier is capped as it fills, so 3000 verified cards cannot crowd out a missed lookup.
  const actionableTier = []; const researchedTier = []; const notResearchedTier = [];
  const pushCapped = (tier, row) => { if (tier.length < OFFICIAL_REPORT_MAX_CARDS) tier.push(row); };
  const totals = { record: {}, state: {}, level: {}, outcome: {}, retryable: 0 };
  const finish = (scanTruncated) => ({ rows: [...actionableTier, ...researchedTier, ...notResearchedTier].slice(0, OFFICIAL_REPORT_MAX_CARDS), inspectedCards, scanTruncated, totals });
  let inspectedNodes = 0; let inspectedCards = 0;
  while (pending.length && inspectedNodes < OFFICIAL_REPORT_MAX_NODES) {
    const level = pending.pop();
    if (!Array.isArray(level) || visited.has(level)) continue;
    visited.add(level);
    for (const node of level) {
      if (inspectedNodes++ >= OFFICIAL_REPORT_MAX_NODES) return finish(true);
      if (!flat && node?.data?.canvasData?.nodes) pending.push(node.data.canvasData.nodes);
      if (node?.type !== 'jobcard') continue;
      inspectedCards++;
      const raw = node.data?.officialPosting;
      const posting = normalizeOfficialPosting(raw);
      const status = officialPostingLookupStatus(posting);
      // Matches the Board's Retry count, which never includes a job below the threshold.
      const belowGate = (typeof node.data?.matchScore === 'number' || typeof node.data?.scoreStatus === 'string')
        && classifyResearchEligibility(node.data) !== RESEARCH_ELIGIBILITY.eligible;
      // Below the fit threshold, no automatic lookup is a decision rather than a failed
      // one, and the same goes for a lookup left unfinished from before the gate.
      // A lookup that reached a verdict (ambiguous outcome or a comparative trail) ran; it keeps its real state.
      const hasResearch = Boolean(posting) && (posting.outcome === 'ambiguous'
        || (posting.trail || []).some(code => code.startsWith('comparative-') || code === 'semantic-uncertain'));
      const notResearched = (raw == null || (status.state === 'incomplete' && !hasResearch)) && belowGate;
      const row = sanitizeOfficialPostingReportRow({ id: node.id,
        record: posting ? 'valid' : raw == null ? 'absent' : 'invalid',
        level: posting?.level, outcome: posting?.outcome, state: notResearched ? 'not-researched' : status.state,
        retryable: notResearched || officialPostingExhausted(posting) || belowGate ? false : status.retryable, settled: officialResearchSettled(posting),
        trail: posting?.trail, fetchFailures: posting?.fetchFailures,
        semanticProof: posting?.semanticMatch?.sourceHash ? 'complete' : posting?.semanticMatch ? 'input-only' : 'absent',
      });
      for (const key of ['record', 'state', 'level', 'outcome']) totals[key][row[key]] = (totals[key][row[key]] || 0) + 1;
      if (row.retryable) totals.retryable++;
      // Researched cards outrank absent and not-researched ones when the sample fills.
      if (row.state === 'not-researched') pushCapped(notResearchedTier, row);
      else if (row.record !== 'valid' || ACTIONABLE_STATES.has(row.state)) pushCapped(actionableTier, row);
      else pushCapped(researchedTier, row);
    }
  }
  return finish(pending.length > 0);
}
