import { mostOfficialSource, officialPostingStatesClosed } from '../../electron/ipc/officialPostingFields.js';
// The board's card filter: a single source pill, a min-score slider, and one
// review-bucket switch. Job cards are deliberately disposable (anti-CRM) —
// there is no status field to filter on, so the filter contract is exactly
// these knobs.
//
// The review bucket exists because the slider compares a single number, and
// two kinds of card carry a number that does not mean "assessed and found
// low":
//   - an UNSCORED placeholder: the AI never returned a usable score, so the
//     scorer stored a fixed sentinel (50) with scoreStatus 'unscored…';
//   - a CAPPED card: the deterministic evidence-gap rule lowered the model's
//     own score (rawScore) to the displayed matchScore, and the cap crossed
//     the slider's threshold — the model said "apply", the rule said "don't".
// Hiding either at a 70 slider would make a scoring failure or a
// classification error look like a confident rejection. They stay visible
// (with a card badge) unless the board explicitly switches review cards off.

// Mirrors UNSCORED_SCORE_STATUS in shared/electron/ipc/jobBatchReconcile.js. Detection
// is a prefix test on the structural field — never on the sentinel number,
// which an honestly assessed job can also score.
export const UNSCORED_SCORE_STATUS = 'unscored';

// The fixed floor under a Job Board's cards: a listing whose best score is
// below the research threshold (RESEARCH_MIN_FIT_SCORE in
// shared/electron/ipc/resultCaps.js, pinned equal by a test) is kept with its
// score but not shown. The slider works above it.
export const BOARD_CARD_MIN_SCORE = 70;

// What a placeholder looked like BEFORE scoreStatus existed: the scorer's
// fixed fallback number plus one of its two fixed explanations, and no audit.
// Only the load-time migration (serializationUtils.js) reads these, to stamp
// scoreStatus onto cards saved by an older build; live detection never does.
// A test pins both values to the scorer's exports (jobs.js /
// jobBatchReconcile.js) so the two sides cannot drift apart silently.
export const LEGACY_UNSCORED_PLACEHOLDER_SCORE = 50;
export const LEGACY_UNSCORED_PLACEHOLDER_REASONS = Object.freeze(['AI format error', 'Unable to score']);

export function isLegacyUnscoredPlaceholder(jobData = {}) {
  if (!jobData || typeof jobData !== 'object') return false;
  if (typeof jobData.scoreStatus === 'string') return false; // already stamped
  if (jobData.matchScore !== LEGACY_UNSCORED_PLACEHOLDER_SCORE) return false;
  if (jobData.fitAssessment || jobData.rawScore !== undefined) return false; // an audited, honest 50
  return LEGACY_UNSCORED_PLACEHOLDER_REASONS.includes(jobData.reasoning);
}

export function isUnscoredPlaceholderCard(jobData = {}) {
  const status = jobData?.scoreStatus;
  return typeof status === 'string' && status.startsWith(UNSCORED_SCORE_STATUS);
}

function finiteScore(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// True when the evidence-gap calibration moved this card from at-or-above the
// threshold to below it. A card without an audited rawScore (legacy or
// placeholder) can never be "capped".
export function isCappedAcrossThreshold(jobData = {}, scoreThreshold = 0) {
  if (isUnscoredPlaceholderCard(jobData)) return false;
  const raw = finiteScore(jobData?.rawScore);
  const shown = finiteScore(jobData?.matchScore);
  if (raw === null || shown === null) return false;
  return raw >= scoreThreshold && shown < scoreThreshold;
}

// Why a card belongs to the review bucket at this threshold: 'unscored',
// 'capped', or null when it is an ordinary scored card.
export function jobCardReviewReason(jobData = {}, scoreThreshold = 0) {
  if (isUnscoredPlaceholderCard(jobData)) return 'unscored';
  if (isCappedAcrossThreshold(jobData, scoreThreshold)) return 'capped';
  return null;
}

// A confirmed official posting that says closed. Rechecks use this: such a card's own button is out of reach.
export function jobCardClosedOfficially(jobData = {}) {
  return jobData.officialPosting?.outcome === 'closed' && !jobData.localApplication && officialPostingStatesClosed(jobData.officialPosting);
}

// The Board removes a card whose official posting is confirmed closed: a confirmed official posting that says closed,
// or a Generate check that concluded so (`official-closed` is stamped only from that confirmed state) and no later
// lookup verified the posting open. A failed or blocked lookup, an uncertain match, no exact posting found or a
// board-only closed marker is not a confirmation. A card holding a generated application is never removed.
export function jobCardOfficialPostingClosed(jobData = {}) {
  if (!jobData || typeof jobData !== 'object' || jobData.localApplication) return false;
  const source = mostOfficialSource(jobData);
  if (source.kind === 'official') return source.closed;
  return jobData.listingGenerationNotice?.basis === 'official-closed';
}

// A card leaves view when its most official source is closed. It only leaves view: its data stays, so a later lookup that
// finds the posting open brings it back. A card holding a generated application stays reachable.
export function jobCardClosedAtMostOfficialSource(jobData = {}) {
  if (jobData.localApplication) return false;
  if (jobData.officialPosting?.outcome !== 'closed' && jobData.listingLiveness?.verdict !== 'closed') return false;
  return mostOfficialSource(jobData).closed;
}

// The score a Board card is held to the floor by: its best score over the
// Coordinator members that matched it (`boardBestScore`, sent by the Board's
// app process) or its own score, whichever is higher, so a card scored again
// later is not held to an older number. Null when the card has no score.
const scoreOrNull = value => (value === null || value === undefined || value === '' ? null : finiteScore(value));

export function boardCardFloorScore(jobData = {}) {
  const own = scoreOrNull(jobData?.matchScore);
  let best = scoreOrNull(jobData?.boardBestScore);
  // A rescore on the official posting replaced the score `boardBestScore` was
  // taken from (it is the pre-rescore listing score): that number no longer
  // holds the card up. Only another member's higher score still does.
  const previous = scoreOrNull(jobData?.officialRescore?.previousScore);
  if (best !== null && previous !== null && best <= previous) best = null;
  if (own === null) return best;
  return best === null ? own : Math.max(own, best);
}

// True when the Board's floor hides this card. Exempt: an unscored placeholder
// (its 50 is not a score) and a card with no score.
export function isBelowBoardCardFloor(jobData = {}, cardFloor = BOARD_CARD_MIN_SCORE) {
  if (!Number.isFinite(cardFloor) || !jobData || typeof jobData !== 'object') return false;
  if (isUnscoredPlaceholderCard(jobData) || isLegacyUnscoredPlaceholder(jobData)) return false;
  const score = boardCardFloorScore(jobData);
  return score !== null && score < cardFloor;
}

// A card the Board can show whatever the person's own slider and source filter
// say: not below the fixed floor and not closed at its most official source.
// A Board whose every card fails this looks empty, and the person cannot bring
// those cards back by changing a filter, so the Board counts as having no card:
// it refills and its next build plans a new grouping (jobBoardAutoFillStep, automaticRebuildGrouping).
export function isBoardCardShowable(jobData = {}) {
  if (!jobData || typeof jobData !== 'object') return false;
  return !jobCardClosedAtMostOfficialSource(jobData) && !isBelowBoardCardFloor(jobData, BOARD_CARD_MIN_SCORE);
}

/** How many of a Board's job card nodes it can show (isBoardCardShowable). */
export function countShowableBoardCards(nodes, hubId) {
  if (!Array.isArray(nodes) || !hubId) return 0;
  let count = 0;
  for (const node of nodes) {
    if (node?.type === 'jobcard' && node.data?.hubId === hubId && isBoardCardShowable(node.data)) count += 1;
  }
  return count;
}

/**
 * How many of a Board's job card nodes the fixed floor hides (scored below 70).
 * A closed card is left out: the Board already counts it as closed.
 */
export function countBoardCardsBelowFloor(nodes, hubId) {
  if (!Array.isArray(nodes) || !hubId) return 0;
  let count = 0;
  for (const node of nodes) {
    if (node?.type !== 'jobcard' || node.data?.hubId !== hubId) continue;
    if (!jobCardClosedAtMostOfficialSource(node.data) && isBelowBoardCardFloor(node.data, BOARD_CARD_MIN_SCORE)) count += 1;
  }
  return count;
}

/**
 * The scores the Board's slider ranges over: those of cards the Board can show.
 * The floor hides the others whatever the slider says, so counting them made
 * a slider whose low end moved nothing. With no showable card, every score.
 */
export function boardSliderScores(jobs, scoreOf = job => job?.matchScore) {
  const list = Array.isArray(jobs) ? jobs : [];
  const pick = items => items.map(scoreOf).map(Number).filter(Number.isFinite);
  const showable = pick(list.filter(job => isBoardCardShowable(job)));
  return showable.length ? showable : pick(list);
}

export function isJobCardVisible(jobData = {}, {
  sourceFilter = null,
  countryFilter = null,
  scoreThreshold = 0,
  showReviewCards = true,
  cardFloor = null,
} = {}) {
  if (jobCardClosedAtMostOfficialSource(jobData)) return false;
  if (cardFloor !== null && isBelowBoardCardFloor(jobData, cardFloor)) return false;
  const sourceOk = !sourceFilter || jobData.source === sourceFilter;
  if (!sourceOk) return false;
  const countryOk = !countryFilter || jobData.searchCountry === countryFilter;
  if (!countryOk) return false;
  const scoreOk = (jobData.matchScore ?? 0) >= scoreThreshold;
  if (scoreOk) return true;
  return showReviewCards && jobCardReviewReason(jobData, scoreThreshold) !== null;
}

// Canonical { scoreThreshold, sourceFilter, showReviewCards } shape derived
// from a hub's own persisted data, mirroring isJobCardVisible's defaults.
// Every call site that feeds a hub's filter into computeJobTreeView should
// build it through here instead of reconstructing the object literal by hand.
// `showReviewCards` defaults ON: only an explicit false hides the bucket, so a
// board saved before the switch existed keeps its review cards visible.
// `cardFloor` is the Board's fixed floor: cards below 70 are hidden whatever
// the slider says (a threshold below 70 has no further effect).
export function hubCardFilter(hubData = {}) {
  return {
    scoreThreshold: hubData.scoreThreshold ?? 0,
    sourceFilter: hubData.sourceFilter ?? null,
    countryFilter: hubData.countryFilter ?? null,
    showReviewCards: hubData.showReviewCards !== false,
    cardFloor: BOARD_CARD_MIN_SCORE,
  };
}

// hubCardFilter(hubData) with the given overrides applied where they are not
// undefined (null is a real value: it clears the source filter). Always keeps
// `cardFloor`, so a relayout hides the same cards the group badge does not count.
export function hubCardFilterWithOverrides(hubData = {}, { sourceFilter, countryFilter, scoreThreshold, showReviewCards } = {}) {
  const filter = hubCardFilter(hubData);
  if (countryFilter !== undefined) filter.countryFilter = countryFilter;
  if (sourceFilter !== undefined) filter.sourceFilter = sourceFilter;
  if (scoreThreshold !== undefined) filter.scoreThreshold = scoreThreshold;
  if (showReviewCards !== undefined) filter.showReviewCards = showReviewCards;
  return filter;
}
