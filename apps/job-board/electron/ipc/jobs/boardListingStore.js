/**
 * A Job Board's own saved record of every listing it has taken from the
 * listing streams it reads (jobListingStream.js), and how far it has read.
 *
 * One append-only file per Board. Each line is one record; the newest record
 * for a key wins:
 *
 *   row     { key, streamId, runId, state, reason?, mark, planKey?, job?, verdicts?, scores?, originMemberId? }
 *           A listing and what the Board decided about it:
 *             scored    judged and scored; `job` is the scored row a card is built from
 *             filtered  the search's (or the Board's) preferences ruled it out; `job` kept
 *                       so different preferences can judge it again
 *             waiting   no readable description yet; `job` kept until an update brings one
 *             unscored  could not be scored yet (no approved career data, or scoring failed)
 *             dropped   will not be shown: already seen, applied to, deleted from this
 *                       Board, wrong language or wrong role. No `job` is kept.
 *           `mark` is what the listing said when it was judged, so the same
 *           listing arriving again unchanged costs nothing and a changed one is
 *           judged again.
 *           A listing from a Job Search Coordinator is judged once per member
 *           brief: `verdicts` holds each member's own result, `scores` each
 *           career snapshot's score, and the row-level state is derived from
 *           the verdicts (scored > filtered > waiting > unscored > dropped).
 *           Rows from a single Job Search carry no `verdicts`; rowVerdicts()
 *           folds them to one entry keyed by their stream.
 *   pos     { streamId, position }   how far this Board has read that stream
 *   run     { streamId, runId, run } the inputs of a search run (its preferences,
 *                                    career data, location), kept so a listing can be
 *                                    judged by the search that found it after a restart
 *   status  { streamId, status }     the latest status line from that stream
 *
 * A position record is always written AFTER the row records it covers, in the
 * same durable append. So a crash can leave rows without their position (the
 * same stream records are read again and found unchanged) but never a position
 * without its rows: no listing is skipped.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { listingContentText } from '../../../../../shared/src/utils/listingContent.js';
import { normalizeJobListingStreamPosition } from '../../../../../shared/electron/ipc/jobListingStream.js';
import { BOARD_CARD_MIN_SCORE, isLegacyUnscoredPlaceholder, isUnscoredPlaceholderCard } from '../../../../../shared/src/utils/jobCardFilters.js';

export const BOARD_LISTING_STATES = Object.freeze(['scored', 'filtered', 'waiting', 'unscored', 'dropped']);
// 'withdrawn': the search that sent the listing took it back (a later Solve replaced it or found it closed).
// 'expired': kept 14 days without ever being shown on a card (boardExpiredRowRecords); its text goes, its mark stays.
export const BOARD_LISTING_DROP_REASONS = Object.freeze(['seen', 'applied', 'deleted', 'language', 'role', 'settings', 'withdrawn', 'expired']);
/** States whose listing text is kept, because it may be judged again. */
const STATES_WITH_JOB = new Set(['scored', 'filtered', 'waiting', 'unscored']);
/** A row's state when its member verdicts disagree: the most useful one wins. */
export const BOARD_VERDICT_STATE_ORDER = Object.freeze(['scored', 'filtered', 'waiting', 'unscored', 'dropped']);
const MAX_VERDICT_MEMBERS = 64;
const MAX_SCORE_SNAPSHOTS = 16;
const SNAPSHOT_ID = /^[a-f0-9]{64}$/u;

const shortString = (value, max = 300) => (typeof value === 'string' && value && value.length <= max ? value : null);

/** One member's verdict, kept only when it is well formed. */
function normalizeVerdict(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!BOARD_LISTING_STATES.includes(value.state)) return null;
  const objectOrNull = item => (item && typeof item === 'object' && !Array.isArray(item) ? item : null);
  const verdict = {
    state: value.state,
    reason: shortString(value.reason, 80),
    mark: shortString(value.mark, 80),
    streamId: shortString(value.streamId),
    runId: shortString(value.runId),
    planKey: shortString(value.planKey, 80),
    targetsKey: shortString(value.targetsKey, 80),
    settingsKey: shortString(value.settingsKey, 80),
    careerSnapshotId: typeof value.careerSnapshotId === 'string' && SNAPSHOT_ID.test(value.careerSnapshotId) ? value.careerSnapshotId : null,
    preferenceAssessment: objectOrNull(value.preferenceAssessment),
    roleScreen: objectOrNull(value.roleScreen),
    // Scored by the intake screen alone, below its cutoff: hidden, and no member's match.
    screenOnly: value.screenOnly === true ? true : null,
  };
  return Object.fromEntries(Object.entries(verdict).filter(([, item]) => item != null));
}

export function normalizeBoardVerdicts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value).slice(0, MAX_VERDICT_MEMBERS)
    .map(([memberId, verdict]) => [shortString(memberId), normalizeVerdict(verdict)])
    .filter(([memberId, verdict]) => memberId && verdict);
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

export function normalizeBoardScores(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value).slice(0, MAX_SCORE_SNAPSHOTS)
    .filter(([snapshotId, score]) => SNAPSHOT_ID.test(snapshotId) && score && typeof score === 'object' && !Array.isArray(score)
      && Number.isFinite(Number(score.matchScore)));
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/**
 * Each member's verdict on a row. A row from a single Job Search has none
 * saved; it is read as one verdict, keyed by the stream that delivered it.
 */
export function rowVerdicts(row) {
  if (!row || typeof row !== 'object') return {};
  if (row.verdicts && typeof row.verdicts === 'object') return row.verdicts;
  const memberId = row.streamId || '';
  return {
    [memberId]: {
      state: row.state,
      ...(row.reason ? { reason: row.reason } : {}),
      ...(row.mark ? { mark: row.mark } : {}),
      ...(row.streamId ? { streamId: row.streamId } : {}),
      ...(row.runId ? { runId: row.runId } : {}),
      ...(row.planKey ? { planKey: row.planKey } : {}),
      ...(row.job?.careerSnapshotId ? { careerSnapshotId: row.job.careerSnapshotId } : {}),
      ...(row.job?.screenOnly ? { screenOnly: true } : {}),
    },
  };
}

/** The row-level state of a set of member verdicts. */
export function derivedBoardRowState(verdicts) {
  const states = new Set(Object.values(verdicts || {}).map(verdict => verdict?.state).filter(Boolean));
  return BOARD_VERDICT_STATE_ORDER.find(state => states.has(state)) || 'dropped';
}

const finiteScore = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/**
 * The score a Board card is shown or hidden by. A Coordinator row takes the
 * best score among the members that matched it (each member's score is saved
 * per career snapshot in `row.scores`), not `row.job.matchScore`, which is the
 * origin member's and can be 60 while another member scored 80. A row from a
 * single Job Search takes its own score. Null when the row is not a scored
 * listing or carries no finite score.
 */
export function boardRowBestScore(row) {
  if (row?.state !== 'scored' || !row.job) return null;
  let best = null;
  if (row.verdicts && typeof row.verdicts === 'object') {
    for (const verdict of Object.values(row.verdicts)) {
      if (verdict?.state !== 'scored' || typeof verdict.careerSnapshotId !== 'string') continue;
      const score = finiteScore(row.scores?.[verdict.careerSnapshotId]?.matchScore);
      if (score !== null && (best === null || score > best)) best = score;
    }
  }
  return best ?? finiteScore(row.job.matchScore);
}

/**
 * True when a scored row is a card on the Board: its best score is at least
 * the research threshold (70). Its score and state stay saved either way, so a
 * hidden listing is never scored again. An unscored placeholder (its 50 is not
 * a score) and a row with no score at all are not "below 70" and stay shown.
 */
export function boardRowShown(row) {
  if (row?.state !== 'scored' || !row.job) return false;
  if (isUnscoredPlaceholderCard(row.job) || isLegacyUnscoredPlaceholder(row.job)) return true;
  const best = boardRowBestScore(row);
  return best === null || best >= BOARD_CARD_MIN_SCORE;
}

/**
 * A card, or a former one: the intake screen never judges it. `formerCard` is
 * carried when a card is saved again without a card's score (a failed re-score,
 * or ruled out by changed text).
 */
export function boardRowScreenExempt(row) {
  return row?.formerCard === true
    || (boardRowShown(row) && !!row.boardCommittedAt)
    || [row?.job, ...Object.values(row?.scores || {})].some(score => !!score && !score.screenOnly && finiteScore(score.matchScore) >= BOARD_CARD_MIN_SCORE);
}

/**
 * A resumed search announces its run again. Earlier builds left the preference
 * plan out of that second record, so every listing after it had the same
 * preferences interpreted anew and skipped the title check. The plan governs the
 * whole run, so a record of the same run and preferences without one keeps it.
 */
export function continuedBoardRun(previous, next) {
  const run = next && typeof next === 'object' ? next : {};
  return run.resumed === true && !run.jobPreferencePlan && previous?.jobPreferencePlan
    && (previous.jobPreferences || '') === (run.jobPreferences || '')
    ? { ...run, jobPreferencePlan: previous.jobPreferencePlan } : run;
}

/**
 * The listing text a Board row may hand back to BigQuery once BigQuery is
 * confirmed to hold it (boardBodyTrim.js): a row that is never shown keeps its
 * identity and judgement, and its job carries `bodyTrim` in place of these.
 */
export const BOARD_BODY_FIELDS = Object.freeze(['description', 'snippet', 'fullText']);

/** True when a row's job had its text trimmed (it is fetched back from BigQuery before any judgement). */
export function boardJobBodyTrimmed(job) {
  return !!job && typeof job === 'object' && !!job.bodyTrim && typeof job.bodyTrim === 'object' && !Array.isArray(job.bodyTrim);
}

/** The text fields a job carries (only those present), as trimming removes and a restore puts back. */
export function boardJobBodyOf(job) {
  const body = {};
  for (const field of BOARD_BODY_FIELDS) if (job && job[field] !== undefined) body[field] = job[field];
  return body;
}

/** True when `job` carries exactly `body` in its text fields. */
export function boardSameBody(job, body) {
  return BOARD_BODY_FIELDS.every(field => (job?.[field] === undefined ? body?.[field] === undefined : job[field] === body?.[field]));
}

/** A job without its text fields, carrying `bodyTrim` (where BigQuery holds them) instead. */
export function boardTrimmedJob(job, bodyTrim) {
  const rest = {};
  for (const [key, value] of Object.entries(job || {})) if (!BOARD_BODY_FIELDS.includes(key) && key !== 'bodyTrim') rest[key] = value;
  return { ...rest, bodyTrim };
}

/** A trimmed job with its text fields back (the marker goes). */
export function boardRestoredJob(job, body) {
  const rest = {};
  for (const [key, value] of Object.entries(job || {})) if (!BOARD_BODY_FIELDS.includes(key) && key !== 'bodyTrim') rest[key] = value;
  return { ...rest, ...body };
}

/**
 * What a stub keeps of a hidden row's job (owner decision T2): the fields the
 * Board reads from a row it does not show, and nothing else. Identity (seen
 * history, the deletion keys, location siblings, the archive key), the score
 * the card floor reads (the shown score: a capped card is hidden too) and
 * whether it is an unscored placeholder. The whole job stays in
 * hot_board_records (its record id is the sha256 of its text, pinned in
 * `bodyTrim.from.jobSha`) and comes back before any judgement or display.
 * The row itself (state, reason, mark, runId, planKey, verdicts, scores) is
 * kept as it is, so selection and a Coordinator member's verdicts read the
 * same values with or without the stub.
 */
export const BOARD_STUB_JOB_FIELDS = Object.freeze([
  'source', 'jobkey', 'id', 'url', 'googleCardUrl', 'title', 'company', 'location', 'listingStreamKey',
  'matchScore', 'rawScore', 'scoreStatus', 'unscored', 'careerSnapshotId', 'screenOnly', 'searchCountry',
]);
const STUB_VARIANT_FIELDS = Object.freeze(['url', 'googleCardUrl', 'title', 'company', 'location', 'source', 'jobkey', 'searchCountry']);
const scalar = value => value === null || ['string', 'number', 'boolean'].includes(typeof value);
const pickScalars = (value, fields) => Object.fromEntries(fields.filter(field => value?.[field] !== undefined && scalar(value[field])).map(field => [field, value[field]]));

/**
 * True when `job` is text-trimmed to the listing archive or the job stream
 * (not a stub): what a nested stub's pushed job is. Its text comes back from there.
 */
export function boardJobNestedTrimmed(job) {
  return boardJobBodyTrimmed(job) && job.bodyTrim.stub !== true && ['archive', 'stream'].includes(job.bodyTrim.from?.kind)
    && !job.bodyTrim.unavailable;
}

/** True when a row's job is a stub: only `bodyTrim.from.jobSha`'s record in BigQuery holds the whole job. */
export function boardJobStubbed(job) {
  return boardJobBodyTrimmed(job) && job.bodyTrim.stub === true && job.bodyTrim.from?.kind === 'board';
}

const STUB_CRITERION_CHARS = 300;
/**
 * A criterion name as a stub keeps it: the first 12 hex of the sha256 of its
 * first 300 characters. A run's plan has a few dozen criteria, and every stub
 * repeated their full names (2026-12-04: 32 MB of a full Board's 160 MB, 60
 * distinct names); the other-plan selector only asks whether a name is the
 * plan's, which the hash answers (boardCriterionKnown).
 */
export function boardCriterionHash(name) {
  return crypto.createHash('sha256').update(String(name).slice(0, STUB_CRITERION_CHARS), 'utf8').digest('hex').slice(0, 12);
}

/** A matched criterion as a stub keeps it: `{ ch }` (its hash), or `{ criterion: null }` for one without a name. */
function stubCriterion(match) {
  if (typeof match?.ch === 'string' && match.ch) return { ch: match.ch };
  return typeof match?.criterion === 'string' ? { ch: boardCriterionHash(match.criterion) } : { criterion: null };
}

/** The matched criteria a stub keeps (at most 200), by hash. */
export function boardStubCriteria(matches) {
  return Array.isArray(matches) ? matches.slice(0, 200).map(stubCriterion) : [];
}

/** True when a stub's matches still name criteria in full (written before they were kept by hash). */
export function boardCriteriaNamed(matches) {
  return Array.isArray(matches) && matches.some(match => typeof match?.criterion === 'string');
}

/** The plan's known criteria as hashes, cached on the Set. */
const knownHashCache = new WeakMap();
/** True when a match (named, or a stub's hash) is one of `known` (a Set of criterion names). */
export function boardCriterionKnown(match, known) {
  if (typeof match?.ch === 'string') {
    let hashes = knownHashCache.get(known);
    if (!hashes) {
      hashes = new Set([...known].filter(name => typeof name === 'string').map(boardCriterionHash));
      knownHashCache.set(known, hashes);
    }
    return hashes.has(match.ch);
  }
  return known.has(match?.criterion);
}

/**
 * True when every judgement on a row carries its plan's key: the row's own (a
 * solo row) or each member verdict's (a Coordinator row). The other-plan
 * selector (boardRowJudgedByOtherPlan) never reads the criteria of such a row,
 * so its stub keeps none (2026-12-10: the criteria lists, kept twice per stub,
 * were 28 MB of a Board's 92 MB of stubs, and every stub was plan-keyed).
 */
export function boardStubRowPlanKeyed(row) {
  if (isPlainObject(row?.verdicts) && Object.keys(row.verdicts).length > 0) {
    return Object.values(row.verdicts).every(verdict => typeof verdict?.planKey === 'string' && verdict.planKey);
  }
  return typeof row?.planKey === 'string' && !!row.planKey;
}

/**
 * The stub of a hidden row's job. The other-plan selector reads only the
 * criteria its preference check matched, so those stay (by hash), unless the
 * row is plan-keyed (`planKeyed`, boardStubRowPlanKeyed): then none stay.
 */
export function boardStubJob(job, bodyTrim, { planKeyed = false } = {}) {
  const stub = pickScalars(job, BOARD_STUB_JOB_FIELDS);
  if (Array.isArray(job?.postingVariants)) stub.postingVariants = job.postingVariants.slice(0, 50).map(variant => pickScalars(variant, STUB_VARIANT_FIELDS));
  const matches = job?.preferenceAssessment?.matches;
  if (!planKeyed && Array.isArray(matches) && matches.length > 0) stub.preferenceAssessment = { matches: boardStubCriteria(matches) };
  return { ...stub, bodyTrim };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
function slimAssessmentWith(assessment, criteria) {
  // Short scalar fields (status, by, ...) stay: they are tiny, and a stub that is judged again without a fetch needs them.
  const out = { status: assessment?.status };
  for (const [field, value] of Object.entries(isPlainObject(assessment) ? assessment : {})) {
    if (field === 'matches' || field === 'status') continue;
    if (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 300)) out[field] = value;
  }
  if (Array.isArray(assessment?.matches)) out.matches = criteria(assessment.matches);
  return out;
}

/**
 * The slim form of a preference assessment a stub row keeps: its status, short scalars and the criteria by hash;
 * without the criteria (`planKeyed`) when its verdict carries its plan's key, as nothing reads them then.
 */
export function slimStubAssessment(assessment, { planKeyed = false } = {}) {
  if (planKeyed) {
    const { matches: _matches, ...rest } = slimAssessmentWith(assessment, () => undefined);
    return rest;
  }
  return slimAssessmentWith(assessment, boardStubCriteria);
}

/** The slim form written before criteria were kept by hash (names, cut at 300 characters). */
function namedSlimStubAssessment(assessment) {
  return slimAssessmentWith(assessment, matches => matches.slice(0, 200)
    .map(match => ({ criterion: typeof match?.criterion === 'string' ? match.criterion.slice(0, STUB_CRITERION_CHARS) : null })));
}

/** True when `slim` is the slim form of `full`, in either the hashed or the earlier named form. */
export function boardSlimAssessmentOf(slim, full) {
  if (!isPlainObject(slim) || !isPlainObject(full)) return false;
  return sameJson(slim, slimStubAssessment(full)) || sameJson(slim, slimStubAssessment(full, { planKeyed: true }))
    || sameJson(slim, namedSlimStubAssessment(full));
}

/**
 * A stub row with its criteria kept by hash instead of by name (the stub job's
 * matches and the slimmed member assessments `bodyTrim.rowDetail` lists), or
 * null when it has none by name. A named slim assessment becomes exactly the
 * hashed slim form of the same whole assessment, so a restore still finds it.
 */
export function boardStubRowWithHashedCriteria(row) {
  if (!boardJobStubbed(row?.job)) return null;
  let changed = false;
  let job = row.job;
  // A plan-keyed row's stub keeps no criteria at all (boardStubJob).
  if (boardStubRowPlanKeyed(row) && job.preferenceAssessment !== undefined) {
    const { preferenceAssessment: _dropped, ...rest } = job;
    job = rest;
    changed = true;
  } else if (boardCriteriaNamed(job.preferenceAssessment?.matches)) {
    job = { ...job, preferenceAssessment: { ...job.preferenceAssessment, matches: boardStubCriteria(job.preferenceAssessment.matches) } };
    changed = true;
  }
  let verdicts = row.verdicts;
  const slimmed = Array.isArray(job.bodyTrim.rowDetail?.assessments) ? job.bodyTrim.rowDetail.assessments : [];
  for (const memberId of slimmed) {
    const verdict = verdicts?.[memberId];
    const assessment = verdict?.preferenceAssessment;
    if (!isPlainObject(assessment) || !Array.isArray(assessment.matches)) continue;
    // Only a slim form (criteria by name or hash alone) is rewritten: a full assessment keeps every field.
    const slimForm = assessment.matches.every(match => isPlainObject(match) && Object.keys(match).length === 1
      && (Object.hasOwn(match, 'criterion') || Object.hasOwn(match, 'ch')));
    if (!slimForm) continue;
    let next = null;
    if (typeof verdict.planKey === 'string' && verdict.planKey) {
      const { matches: _matches, ...rest } = assessment;
      next = rest;
    } else if (boardCriteriaNamed(assessment.matches)) {
      next = { ...assessment, matches: boardStubCriteria(assessment.matches) };
    }
    if (!next) continue;
    if (verdicts === row.verdicts) verdicts = { ...row.verdicts };
    verdicts[memberId] = { ...verdict, preferenceAssessment: next };
    changed = true;
  }
  return changed ? { ...row, job, verdicts } : null;
}
const SLIM_SCORE_FIELDS = Object.freeze(['matchScore', 'careerSnapshotId', 'screenOnly']);
// A stub is always fetched back before it is judged again, so only a field too small to be worth naming stays whole.
const SLIM_FIELD_CHARS = 512;

/**
 * What a stub row's verdicts and scores shrink to when they are reproducible from the whole job
 * (`wholeJob`, as BigQuery holds it): a member verdict whose preferenceAssessment is the whole job's
 * keeps only a slim one, and a score whose every field is the whole job's keeps only its matchScore and
 * careerSnapshotId. `rowDetail` (kept in `bodyTrim.rowDetail`) names what was slimmed, so
 * boardRestoredStubRowDetail can put it back. Returns { verdicts, scores, rowDetail }, or null when
 * nothing can be slimmed.
 */
export function boardSlimStubRowDetail(row, wholeJob) {
  if (!isPlainObject(wholeJob)) return null;
  const verdicts = isPlainObject(row?.verdicts) ? { ...row.verdicts } : row?.verdicts;
  const scores = isPlainObject(row?.scores) ? { ...row.scores } : row?.scores;
  const rowDetail = { v: 1, assessments: [], scores: {} };
  if (isPlainObject(verdicts) && isPlainObject(wholeJob.preferenceAssessment)) {
    for (const [memberId, verdict] of Object.entries(verdicts)) {
      if (!isPlainObject(verdict) || !isPlainObject(verdict.preferenceAssessment) || !sameJson(verdict.preferenceAssessment, wholeJob.preferenceAssessment)) continue;
      // A tiny assessment is not worth listing in rowDetail.
      if (JSON.stringify(verdict.preferenceAssessment).length <= SLIM_FIELD_CHARS) continue;
      verdicts[memberId] = { ...verdict, preferenceAssessment: slimStubAssessment(verdict.preferenceAssessment, { planKeyed: !!verdict.planKey }) };
      rowDetail.assessments.push(memberId);
    }
  }
  if (isPlainObject(scores)) {
    for (const [career, score] of Object.entries(scores)) {
      const fields = isPlainObject(score) ? Object.keys(score) : [];
      if (fields.length === 0 || !fields.every(field => wholeJob[field] !== undefined && sameJson(score[field], wholeJob[field]))) continue;
      // A tiny score is not worth listing in rowDetail.
      if (JSON.stringify(score).length <= SLIM_FIELD_CHARS) continue;
      scores[career] = Object.fromEntries(SLIM_SCORE_FIELDS.filter(field => score[field] !== undefined).map(field => [field, score[field]]));
      rowDetail.scores[career] = fields;
    }
  }
  if (rowDetail.assessments.length === 0 && Object.keys(rowDetail.scores).length === 0) return null;
  return { verdicts, scores, rowDetail };
}

/**
 * A stub row's verdicts and scores as they were before boardSlimStubRowDetail, rebuilt from
 * `bodyTrim.rowDetail` and `wholeJob` (the job as it was pushed, not with a member overlay).
 * Without a rowDetail they are the row's own. Returns null when a listed field is not in the whole job.
 */
export function boardRestoredStubRowDetail(row, wholeJob) {
  const detail = row?.job?.bodyTrim?.rowDetail;
  if (detail === undefined || detail === null) return { verdicts: row?.verdicts, scores: row?.scores };
  if (!isPlainObject(detail) || !isPlainObject(wholeJob) || !Array.isArray(detail.assessments) || !isPlainObject(detail.scores)) return null;
  const verdicts = isPlainObject(row.verdicts) ? { ...row.verdicts } : row.verdicts;
  const scores = isPlainObject(row.scores) ? { ...row.scores } : row.scores;
  if (isPlainObject(verdicts) && isPlainObject(wholeJob.preferenceAssessment)) {
    for (const memberId of detail.assessments) {
      const verdict = verdicts[memberId];
      if (isPlainObject(verdict) && verdict.preferenceAssessment !== undefined && boardSlimAssessmentOf(verdict.preferenceAssessment, wholeJob.preferenceAssessment)) {
        verdicts[memberId] = { ...verdict, preferenceAssessment: wholeJob.preferenceAssessment };
      }
    }
  } else if (detail.assessments.length > 0 && isPlainObject(verdicts) && detail.assessments.some(memberId => verdicts[memberId]?.preferenceAssessment !== undefined)) {
    return null;
  }
  for (const [career, fields] of Object.entries(detail.scores)) {
    if (!Array.isArray(fields) || !isPlainObject(scores?.[career])) continue;
    const rebuilt = {};
    for (const field of fields) {
      if (wholeJob[field] !== undefined) rebuilt[field] = wholeJob[field];
      else if (SLIM_SCORE_FIELDS.includes(field) && scores[career][field] !== undefined) rebuilt[field] = scores[career][field];
      else return null;
    }
    // `fields` is the score's own key list in its own order, so the rebuilt score is the original exactly.
    scores[career] = rebuilt;
  }
  return { verdicts, scores };
}

/**
 * The mark a stub's job gives as BigQuery holds it (`bodyTrim.from.jobSha`).
 * A stub of a job whose own text moved on after the listing was read (a
 * description fetched later, for one), or of a job already text-trimmed
 * (`bodyTrim.nested`), carries that job's own mark in `bodyTrim.jobMark`:
 * the pushed job is proved by its sha, and gives that mark, not the row's.
 */
export function boardStubFetchedMark(row) {
  const jobMark = row?.job?.bodyTrim?.jobMark;
  return row?.job?.bodyTrim?.stub === true && typeof jobMark === 'string' && jobMark ? jobMark : row?.mark;
}

/**
 * The mark a trimmed row's job gives once it is whole again. A nested stub's
 * pushed job is itself text-trimmed: its text comes from the archive or the
 * stream, which hold the listing as read, so the whole job gives the row's mark.
 */
export function boardTrimmedJobMark(row) {
  return row?.job?.bodyTrim?.stub === true && row.job.bodyTrim.nested === true ? row.mark : boardStubFetchedMark(row);
}

/** What a listing says, for telling an unchanged re-read from a real change. */
export function boardListingMark(job) {
  return crypto.createHash('sha1').update(listingContentText(job)).digest('hex');
}

/** A text as cut copies are compared: whitespace collapsed, runs of three or more identical characters removed (a list preview drops them). */
export function boardCanonicalText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim().replace(/(.)\1{2,}/gsu, '').replace(/\s+/gu, ' ').trim();
}

export const BOARD_TEXT_CUT_HEAD_CHARS = 300;
export const BOARD_TEXT_CUT_MIN_CHARS = 600;

export function boardTextHead(text) {
  return crypto.createHash('sha1').update(String(text).slice(0, BOARD_TEXT_CUT_HEAD_CHARS)).digest('hex');
}

/** The signature of the full text a job was judged on: { chars, head }, or null when it is short or has no text in memory. */
export function boardTextCutOf(job) {
  if (!job || typeof job !== 'object' || boardJobBodyTrimmed(job)) return null;
  const texts = [boardCanonicalText(job.description), boardCanonicalText(job.snippet)].filter(Boolean);
  if (texts.length === 0) return null;
  const longest = texts.reduce((a, b) => (b.length > a.length ? b : a));
  if (longest.length < BOARD_TEXT_CUT_MIN_CHARS) return null;
  return { chars: longest.length, head: boardTextHead(longest) };
}

function normalizedTextCut(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const chars = Number(value.chars);
  if (!Number.isFinite(chars) || chars < BOARD_TEXT_CUT_MIN_CHARS || typeof value.head !== 'string' || !value.head || value.head.length > 80) return null;
  return { chars: Math.floor(chars), head: value.head };
}

function hash(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex').slice(0, 24);
}

/**
 * Where a Board's record lives: beside the canvas that holds the Board, named
 * by fixed-length hashes so no id can escape the folder.
 */
export function boardListingStorePath(canvasFilePath, boardId) {
  if (typeof canvasFilePath !== 'string' || !path.isAbsolute(canvasFilePath)) return null;
  if (typeof boardId !== 'string' || !boardId) return null;
  const base = path.basename(canvasFilePath).replace(/\.json$/iu, '');
  return path.join(path.dirname(canvasFilePath), `${base}.board-listings.${hash(canvasFilePath)}.${hash(boardId)}.jsonl`);
}

/** States whose listings are sent to the window. */
const SHOWN_STATES = new Set(['scored', 'filtered']);
let stateCounter = 0;
/**
 * `id` names this fold of the file; `revision` counts changes a Board could show
 * (never a moved read position alone) and `rowsRevision` those to its listings.
 */
export function emptyBoardListingState() {
  stateCounter += 1;
  return {
    id: stateCounter, revision: 0, rowsRevision: 0, rows: new Map(), positions: new Map(), runs: new Map(), statuses: new Map(), records: 0,
    // The Board's live size (docs/bigquery-storage-design.md, "Live-state cap"): the UTF-8 length of the
    // newest line of each live key (a row line embeds its job), with its newline. One number per key.
    liveBytes: 0, lineBytes: new Map(),
  };
}

/** The live size of `id` is now `bytes` (null: the key is gone). Ids are prefixed by type, so they never collide. */
function setLiveLine(state, id, bytes) {
  if (!state.lineBytes) return;
  const before = state.lineBytes.get(id) || 0;
  if (bytes == null) state.lineBytes.delete(id);
  else state.lineBytes.set(id, bytes);
  state.liveBytes = (Number(state.liveBytes) || 0) - before + (bytes || 0);
}

/** The bytes one saved line takes in the file, with its newline. */
export function boardLineBytes(line) {
  return Buffer.byteLength(line, 'utf8') + 1;
}

/**
 * When the Board first took this listing, kept only while it is older than
 * the row's own `at` (a listing judged again keeps its first time). A listing
 * that comes back after it was dropped is new again.
 */
function boardRowFirstAt(previous, record) {
  const at = Number(record.at) || 0;
  const candidates = [Number(record.firstAt) || 0];
  if (previous && previous.state !== 'dropped') candidates.push(Number(previous.firstAt) || 0, Number(previous.at) || 0);
  if (previous?.state === 'dropped' && record.state === 'dropped') candidates.push(Number(previous.firstAt) || 0, Number(previous.at) || 0);
  const earliest = Math.min(...candidates.filter(value => value > 0), Infinity);
  return Number.isFinite(earliest) && at > 0 && earliest < at ? earliest : null;
}

/** When the Board first took a folded row's listing. */
export function boardRowTakenAt(row) {
  return Number(row?.firstAt) || Number(row?.at) || 0;
}

/** `bytes`: the length of the record's line in the file (with its newline), counted toward `liveBytes`. */
function applyRecord(state, record, bytes = null) {
  if (!record || typeof record !== 'object') return;
  const size = Number.isFinite(bytes) && bytes > 0 ? bytes : null;
  state.records += 1;
  if (record.t !== 'pos') state.revision += 1;
  if (record.t === 'row' && (SHOWN_STATES.has(record.state) || SHOWN_STATES.has(state.rows.get(record.key)?.state))) state.rowsRevision += 1;
  if (record.t === 'row' && typeof record.key === 'string' && record.key && BOARD_LISTING_STATES.includes(record.state)) {
    const verdicts = normalizeBoardVerdicts(record.verdicts);
    const scores = normalizeBoardScores(record.scores);
    const previous = state.rows.get(record.key);
    const firstAt = boardRowFirstAt(previous, record);
    const sourcePosition = record.sourcePosition && typeof record.sourcePosition.day === 'string'
      ? normalizeJobListingStreamPosition(record.sourcePosition) : previous?.sourcePosition;
    // A screened row's stamp was never a display: it does not follow a later judgement.
    const boardCommittedAt = Number(record.boardCommittedAt) > 0 ? Number(record.boardCommittedAt)
      : (record.sourcePosition || (previous?.job?.screenOnly && !record.job?.screenOnly) ? null : previous?.boardCommittedAt);
    // A rewrite while the job is a stub keeps the signature of the text it was judged on.
    const textCut = record.job && boardJobBodyTrimmed(record.job)
      ? (normalizedTextCut(record.textCut) || normalizedTextCut(previous?.textCut) || boardTextCutOf(previous?.job))
      : null;
    const row = {
      key: record.key,
      streamId: typeof record.streamId === 'string' ? record.streamId : null,
      runId: typeof record.runId === 'string' ? record.runId : null,
      state: record.state,
      reason: typeof record.reason === 'string' ? record.reason : null,
      mark: typeof record.mark === 'string' ? record.mark : null,
      ...(typeof record.planKey === 'string' ? { planKey: record.planKey } : {}),
      ...(verdicts ? { verdicts } : {}),
      ...(scores ? { scores } : {}),
      ...(shortString(record.originMemberId) ? { originMemberId: record.originMemberId } : {}),
      ...(sourcePosition ? { sourcePosition } : {}),
      ...(boardCommittedAt ? { boardCommittedAt } : {}),
      ...(textCut ? { textCut } : {}),
      job: STATES_WITH_JOB.has(record.state) && record.job && typeof record.job === 'object' ? record.job : null,
      at: Number(record.at) || 0,
      ...(firstAt ? { firstAt } : {}),
    };
    if (record.formerCard === true || (boardRowScreenExempt(previous) && !boardRowScreenExempt(row))) row.formerCard = true;
    state.rows.set(record.key, row);
    // Live size as a compaction writes the line: with the `firstAt` and `formerCard` the row carries, whether or not this line had them.
    const firstAtBytes = value => (value ? `,"firstAt":${JSON.stringify(value)}`.length : 0);
    const formerCardBytes = value => (value === true ? ',"formerCard":true'.length : 0);
    if (size) setLiveLine(state, `r${record.key}`, size + firstAtBytes(firstAt) - firstAtBytes(record.firstAt) + formerCardBytes(row.formerCard) - formerCardBytes(record.formerCard));
  } else if (record.t === 'pos' && typeof record.streamId === 'string') {
    state.positions.set(record.streamId, normalizeJobListingStreamPosition(record.position));
    if (size) setLiveLine(state, `p${record.streamId}`, size);
  } else if (record.t === 'run' && typeof record.streamId === 'string' && typeof record.runId === 'string') {
    const runKey = `${record.streamId}\n${record.runId}`;
    state.runs.set(runKey, continuedBoardRun(state.runs.get(runKey), record.run));
    if (size) setLiveLine(state, `u${runKey}`, size);
  } else if (record.t === 'status' && typeof record.streamId === 'string' && record.status && typeof record.status === 'object') {
    state.statuses.set(record.streamId, record.status);
    if (size) setLiveLine(state, `s${record.streamId}`, size);
  } else if (record.t === 'forget' && typeof record.streamId === 'string') {
    // The Board stopped reading this stream: its position and status go, its
    // listings stay (cards already shown are not taken away).
    state.positions.delete(record.streamId);
    state.statuses.delete(record.streamId);
    setLiveLine(state, `p${record.streamId}`, null);
    setLiveLine(state, `s${record.streamId}`, null);
  }
}

// The folded record is kept in memory while the file is unchanged, so a Board
// with thousands of listings is not re-read on every intake step.
const cache = new Map();

async function fileSignature(filePath) {
  const stat = await fs.promises.stat(filePath).catch(() => null);
  return stat ? `${stat.size}:${stat.mtimeMs}` : 'absent';
}

// Bytes read from the file at a time. Each read is a turn of the event loop,
// so a large file is folded in many short steps and the app keeps answering.
const FOLD_CHUNK_BYTES = 1024 * 1024;

function foldLineBytes(state, bytes) {
  // Each line becomes a string of its own. Read as one text, a 400 MB file was
  // an 800 MB string that every kept listing pointed into (JSON.parse returns
  // pieces of the text it is given), so the folded record held the whole file.
  const line = bytes.toString('utf8');
  if (!line.trim()) return;
  try { applyRecord(state, JSON.parse(line), bytes.length + 1); } catch { /* a line torn by a crash */ }
}

/**
 * Fold a Board file into `state` a piece at a time (newest record per key
 * wins; a torn line is skipped), never holding the file as one string: on
 * 2026-12-09 hashing a 400 MB file's text ended the app at quit. Resolves to
 * false when there is no file.
 */
export async function foldBoardListingFile(storePath, state, { chunkBytes = FOLD_CHUNK_BYTES } = {}) {
  let handle;
  try { handle = await fs.promises.open(storePath, 'r'); } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  try {
    const chunk = Buffer.allocUnsafe(chunkBytes);
    // The start of a line whose end is in a later read (copied: `chunk` is reused).
    let carry = null;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      const view = chunk.subarray(0, bytesRead);
      let start = 0;
      for (;;) {
        const end = view.indexOf(0x0a, start);
        if (end === -1) break;
        const piece = view.subarray(start, end);
        foldLineBytes(state, carry ? Buffer.concat([carry, piece]) : piece);
        carry = null;
        start = end + 1;
      }
      if (start < bytesRead) carry = Buffer.concat(carry ? [carry, view.subarray(start)] : [view.subarray(start)]);
    }
    if (carry) foldLineBytes(state, carry);
  } finally {
    await handle.close();
  }
  return true;
}

// A fold under way, so two callers that find the same file unread share one read of it.
const loading = new Map();

/** The Board's current record, folded from its file (newest record per key wins). */
export async function loadBoardListingState(storePath) {
  if (typeof storePath !== 'string' || !storePath) return emptyBoardListingState();
  const signature = await fileSignature(storePath);
  const cached = cache.get(storePath);
  if (cached?.signature === signature) return cached.state;
  const underWay = loading.get(storePath);
  if (underWay?.signature === signature) return underWay.read;
  const read = (async () => {
    const state = emptyBoardListingState();
    if (signature !== 'absent') await foldBoardListingFile(storePath, state);
    cache.set(storePath, { signature, state });
    return state;
  })();
  const entry = { signature, read };
  loading.set(storePath, entry);
  const done = () => { if (loading.get(storePath) === entry) loading.delete(storePath); };
  read.then(done, done);
  return read;
}

/** Tests: forget the folded copy of one Board, as a new app process would. */
export function __dropBoardListingStateForTests(storePath) {
  cache.delete(storePath);
}

const writeChains = new Map();
function serialized(storePath, work) {
  const previous = writeChains.get(storePath) || Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  writeChains.set(storePath, next);
  const clear = () => { if (writeChains.get(storePath) === next) writeChains.delete(storePath); };
  next.then(clear, clear);
  return next;
}

/** Append the records' lines durably (after a newline when the last line was torn); returns the lines written. */
async function appendLines(storePath, records) {
  const lines = records.map(record => JSON.stringify(record));
  const handle = await fs.promises.open(storePath, 'a+', 0o600);
  try {
    const { size } = await handle.stat();
    let separator = '';
    if (size > 0) {
      const last = Buffer.alloc(1);
      await handle.read(last, 0, 1, size - 1);
      if (last[0] !== 0x0a) separator = '\n';
    }
    await handle.writeFile(`${separator}${lines.join('\n')}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  return lines;
}

/**
 * Append records durably, in the order given, and return the updated record.
 * Row records must come before the position record that covers them.
 */
export async function appendBoardListingRecords(storePath, records, { now } = {}) {
  const at = Number(now);
  if (typeof storePath !== 'string' || !storePath) throw new Error('A Board listing store path is required.');
  if (!Number.isFinite(at)) throw new Error('A timestamp is required to save Board listings.');
  const list = (Array.isArray(records) ? records : []).filter(record => record && typeof record === 'object' && typeof record.t === 'string');
  return serialized(storePath, async () => {
    const state = await loadBoardListingState(storePath);
    if (list.length === 0) return state;
    const stamped = list.map(record => ({ ...record, at }));
    const lines = await appendLines(storePath, stamped);
    stamped.forEach((record, index) => applyRecord(state, record, boardLineBytes(lines[index])));
    cache.set(storePath, { signature: await fileSignature(storePath), state });
    return state;
  });
}

/**
 * Append records built from the current record inside the same serialized
 * write as every other append, so `build(state)` sees exactly the record the
 * lines land on (a compare and set). A record with its own `at` keeps it (a
 * trimmed body is not a new judgement); the others are stamped `now`.
 * Resolves to { state, appended }.
 */
export async function appendBoardListingRecordsWith(storePath, build, { now } = {}) {
  const at = Number(now);
  if (typeof storePath !== 'string' || !storePath) throw new Error('A Board listing store path is required.');
  if (!Number.isFinite(at)) throw new Error('A timestamp is required to save Board listings.');
  return serialized(storePath, async () => {
    const state = await loadBoardListingState(storePath);
    const built = await build(state);
    const list = (Array.isArray(built) ? built : []).filter(record => record && typeof record === 'object' && typeof record.t === 'string');
    if (list.length === 0) return { state, appended: 0 };
    const stamped = list.map(record => ({ ...record, at: Number(record.at) > 0 ? Number(record.at) : at }));
    const lines = await appendLines(storePath, stamped);
    stamped.forEach((record, index) => applyRecord(state, record, boardLineBytes(lines[index])));
    cache.set(storePath, { signature: await fileSignature(storePath), state });
    return { state, appended: stamped.length };
  });
}

/** The row line of a folded row, as a compaction writes it (with its own `at`). */
export function boardRowRecord(row) {
  const textCut = row.job && boardJobBodyTrimmed(row.job) ? normalizedTextCut(row.textCut) : null;
  return {
    ...(textCut ? { textCut } : {}),
    t: 'row', key: row.key, streamId: row.streamId, runId: row.runId, state: row.state,
    ...(row.reason ? { reason: row.reason } : {}), mark: row.mark, ...(row.planKey ? { planKey: row.planKey } : {}),
    ...(row.verdicts ? { verdicts: row.verdicts } : {}), ...(row.scores ? { scores: row.scores } : {}),
    ...(row.originMemberId ? { originMemberId: row.originMemberId } : {}),
    ...(row.sourcePosition ? { sourcePosition: row.sourcePosition } : {}),
    ...(row.boardCommittedAt ? { boardCommittedAt: row.boardCommittedAt } : {}),
    ...(row.formerCard ? { formerCard: true } : {}),
    ...(row.job ? { job: row.job } : {}), ...(row.at ? { at: row.at } : {}),
    ...(row.firstAt && row.firstAt < row.at ? { firstAt: row.firstAt } : {}),
  };
}

/**
 * The newest record per key of a folded Board record, in the order a compacted
 * file holds them: runs, rows, statuses, then positions (never a position
 * ahead of its rows). Records with no time of their own are stamped `at`.
 * Compaction writes these lines, and the BigQuery codec
 * (boardListingRecordSet.js) maps them to records and back, so a Board rebuilt
 * from BigQuery is exactly a compacted file.
 */
export function compactedBoardListingRecords(state, at) {
  const lines = [];
  for (const [key, run] of state.runs) {
    const [streamId, runId] = key.split('\n');
    lines.push({ t: 'run', streamId, runId, run, at });
  }
  for (const row of state.rows.values()) lines.push({ ...boardRowRecord(row), at: row.at || at });
  for (const [streamId, status] of state.statuses) lines.push({ t: 'status', streamId, status, at });
  // Positions last, as in every append: never a position ahead of its rows.
  for (const [streamId, position] of state.positions) lines.push({ t: 'pos', streamId, position, at });
  return lines;
}

/** Fold the text of a Board file (newest record per key wins; a torn line is skipped). */
export function foldBoardListingText(text, state = emptyBoardListingState()) {
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    try { applyRecord(state, JSON.parse(line), boardLineBytes(line)); } catch { /* a line torn by a crash */ }
  }
  return state;
}

/**
 * Run `work` in turn with this process's writes to the Board file, then drop
 * the folded copy (the file may have been rebuilt, pushed or deleted).
 * The BigQuery record set reads, rebuilds and deletes the file through it.
 */
export function withBoardListingStoreFile(storePath, work) {
  return serialized(storePath, async () => {
    const before = await fileSignature(storePath);
    try { return await work(); } finally {
      // A push that only read the file leaves the folded copy good; dropping it made the next intake step fold the whole file again.
      if (before === 'absent' || cache.get(storePath)?.signature !== before || await fileSignature(storePath).catch(() => null) !== before) cache.delete(storePath);
    }
  });
}

const COMPACT_WRITE_LINES = 500;
/** A file this large is compacted whatever its ratio, so it stays far under the 536,870,888-character limit of one string. */
export const BOARD_COMPACT_FILE_BYTES = 400 * 1024 * 1024;
/** A file at least this many times its live size is compacted (byte-based, so a few large re-judged rows count). */
export const BOARD_COMPACT_BYTES_RATIO = 2;

/**
 * Rewrite the file with only the newest record per key. Called when the file
 * holds far more than it needs: `ratio` times the records it needs, at least
 * twice its live bytes, or 400 MB with anything to gain. The content it folds
 * to is unchanged.
 */
export async function compactBoardListingStore(storePath, { now, minRecords = 2000, ratio = 3, bytesRatio = BOARD_COMPACT_BYTES_RATIO, maxFileBytes = BOARD_COMPACT_FILE_BYTES } = {}) {
  const at = Number(now);
  if (typeof storePath !== 'string' || !storePath || !Number.isFinite(at)) return false;
  return serialized(storePath, async () => {
    const state = await loadBoardListingState(storePath);
    const needed = state.rows.size + state.positions.size + state.runs.size + state.statuses.size;
    const fileBytes = (await fs.promises.stat(storePath).catch(() => null))?.size || 0;
    const live = Number(state.liveBytes) || 0;
    const byRecords = state.records >= minRecords && state.records >= needed * ratio;
    const byBytes = state.records >= minRecords && live > 0 && fileBytes >= live * bytesRatio;
    // Past the size limit only when there is something to gain (a file that is all live lines stays).
    const bySize = fileBytes >= maxFileBytes && state.records > needed;
    if (!byRecords && !byBytes && !bySize) return false;
    const lines = compactedBoardListingRecords(state, at);
    const tmp = `${storePath}.${process.pid}.compact.tmp`;
    const handle = await fs.promises.open(tmp, 'w', 0o600);
    try {
      // In slices: the whole compacted file as one string is as large as everything the Board holds.
      for (let index = 0; index < lines.length; index += COMPACT_WRITE_LINES) {
        await handle.appendFile(`${lines.slice(index, index + COMPACT_WRITE_LINES).map(record => JSON.stringify(record)).join('\n')}\n`, 'utf8');
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.promises.rename(tmp, storePath);
    cache.delete(storePath);
    await loadBoardListingState(storePath);
    return true;
  });
}

/** Remove a Board's record entirely (the Board was deleted). */
export async function removeBoardListingStore(storePath) {
  if (typeof storePath !== 'string' || !storePath) return false;
  // In turn with this process's writes, so an append already queued (a trim
  // pass, an intake batch) cannot land after the file is gone and recreate it.
  return serialized(storePath, async () => {
    cache.delete(storePath);
    await fs.promises.rm(storePath, { force: true });
    return true;
  });
}

/**
 * What holds the Board's live bytes, by row category (bytes; pure, for the bug report).
 * Ids in `lineBytes` are type-prefixed: `r<rowKey>` is a listing row, anything else is not a row.
 * A stubbed row counts as a stub, whatever its state.
 */
export function summarizeBoardLiveBytes(state) {
  const bytes = { total: Number(state?.liveBytes) || 0, shownCards: 0, hiddenScored: 0, filtered: 0, waiting: 0, unscored: 0, dropped: 0, stubbedRows: 0, otherRows: 0, nonRow: 0 };
  for (const [id, size] of state?.lineBytes?.entries?.() || []) {
    if (!id.startsWith('r')) { bytes.nonRow += size; continue; }
    const row = state.rows?.get?.(id.slice(1));
    if (row && boardJobStubbed(row.job)) bytes.stubbedRows += size;
    else if (row?.state === 'scored') bytes[boardRowShown(row) ? 'shownCards' : 'hiddenScored'] += size;
    else if (row?.state === 'filtered' || row?.state === 'waiting' || row?.state === 'unscored' || row?.state === 'dropped') bytes[row.state] += size;
    else bytes.otherRows += size;
  }
  return bytes;
}

/** Counts by state, and by drop reason, for the Board's own display and the bug report. */
export function summarizeBoardListingState(state) {
  const counts = { scored: 0, filtered: 0, waiting: 0, unscored: 0, dropped: 0 };
  const dropped = {};
  // Scored listings kept but not shown as cards (best score below 70).
  let hiddenBelowThreshold = 0;
  // Rows whose text BigQuery holds instead, and those whose text could not be fetched back.
  let bodyTrimmed = 0;
  let bodyStubbed = 0;
  let bodyUnavailable = 0;
  for (const row of state?.rows?.values?.() || []) {
    counts[row.state] = (counts[row.state] || 0) + 1;
    if (row.state === 'dropped' && row.reason) dropped[row.reason] = (dropped[row.reason] || 0) + 1;
    if (row.state === 'scored' && row.job && !boardRowShown(row)) hiddenBelowThreshold += 1;
    if (boardJobBodyTrimmed(row.job)) {
      bodyTrimmed += 1;
      if (boardJobStubbed(row.job)) bodyStubbed += 1;
      if (row.job.bodyTrim.unavailable) bodyUnavailable += 1;
    }
  }
  return { ...counts, droppedByReason: dropped, hiddenBelowThreshold, bodyTrimmed, bodyStubbed, bodyUnavailable, total: state?.rows?.size || 0 };
}
