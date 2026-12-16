import { createHash } from 'node:crypto';

// Process-memory only. Stores counts, fixed reason codes, durations and short
// hashed listing keys. Never job text, company or title.
const MAX_EVENTS = 20;
const MAX_LISTINGS = 5000;
const MAX_REASONS = 50;

const LOOKUP_OUTCOMES = ['candidate', 'none', 'error'];
const EXCLUDED_KEYS = ['noStamp', 'ineligibleStamp', 'sameListing', 'noPdf', 'superseded', 'unreadable'];
const ACTION_KINDS = ['ai-check', 'use-anyway'];
const ACTION_OUTCOMES = ['reused', 'refused', 'error'];

function fresh() {
  return {
    lookups: { total: 0, candidate: 0, none: 0, error: 0, donors: 0, totalMs: 0 },
    listings: new Set(),
    listingsOverflow: 0,
    excluded: Object.fromEntries(EXCLUDED_KEYS.map(key => [key, 0])),
    actions: {
      'ai-check': { total: 0, reused: 0, refused: 0, error: 0, checkedDonor: 0, reasons: new Map() },
      'use-anyway': { total: 0, reused: 0, refused: 0, error: 0, checkedDonor: 0, reasons: new Map() },
    },
    marks: { get: 0, set: 0, checkedTrue: 0, checkedFalse: 0 },
    events: [],
  };
}

let state = fresh();

const count = value => (Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 1_000_000) : 0);
const duration = value => (Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), 3_600_000) : 0);

function reasonCode(value) {
  const text = typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') : '';
  return text.slice(0, 40) || 'none';
}

function hashKey(listingKey) {
  if (typeof listingKey !== 'string' || !listingKey) return null;
  return createHash('sha256').update(listingKey).digest('hex').slice(0, 10);
}

function pushEvent(event) {
  state.events.push({ at: new Date().toISOString(), ...event });
  while (state.events.length > MAX_EVENTS) state.events.shift();
}

const isoTime = value => {
  if (!Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

// Whitelist of what explains the pick: two times, a flag and a count.
function pickSummary(pick) {
  if (!pick || typeof pick !== 'object') return null;
  return {
    savedAt: isoTime(pick.savedAt),
    editedAt: isoTime(pick.editedAt),
    untouchedCopy: pick.untouchedCopy === true,
    sameTextCount: count(pick.sameTextCount),
  };
}

export function recordReuseLookup({ listingKey, outcome, donorCount, excluded, ms, pick } = {}) {
  const kind = LOOKUP_OUTCOMES.includes(outcome) ? outcome : 'error';
  const key = hashKey(listingKey);
  state.lookups.total += 1;
  state.lookups[kind] += 1;
  state.lookups.donors += count(donorCount);
  state.lookups.totalMs += duration(ms);
  if (key) {
    if (state.listings.has(key) || state.listings.size < MAX_LISTINGS) state.listings.add(key);
    else state.listingsOverflow += 1;
  }
  const ex = {};
  for (const name of EXCLUDED_KEYS) {
    const n = count(excluded?.[name]);
    state.excluded[name] += n;
    if (n) ex[name] = n;
  }
  const picked = kind === 'candidate' ? pickSummary(pick) : null;
  pushEvent({
    type: 'lookup', listing: key, outcome: kind, donorCount: count(donorCount), excluded: ex, ms: duration(ms),
    ...(picked ? { pick: picked } : {}),
  });
}

export function recordReuseAction({ kind, outcome, reason, checkedDonor, ms } = {}) {
  const k = ACTION_KINDS.includes(kind) ? kind : 'ai-check';
  const o = ACTION_OUTCOMES.includes(outcome) ? outcome : 'error';
  const code = reasonCode(reason);
  const bucket = state.actions[k];
  bucket.total += 1;
  bucket[o] += 1;
  if (checkedDonor === true) bucket.checkedDonor += 1;
  const key = `${o}:${code}`;
  if (bucket.reasons.has(key) || bucket.reasons.size < MAX_REASONS) bucket.reasons.set(key, (bucket.reasons.get(key) || 0) + 1);
  pushEvent({ type: 'action', kind: k, outcome: o, reason: code, checkedDonor: checkedDonor === true, ms: duration(ms) });
}

export function recordResumeCheckMark({ op, checked } = {}) {
  const o = op === 'set' ? 'set' : 'get';
  state.marks[o] += 1;
  if (checked === true) state.marks.checkedTrue += 1;
  else if (checked === false) state.marks.checkedFalse += 1;
  pushEvent({ type: 'check-mark', op: o, checked: typeof checked === 'boolean' ? checked : null });
}

export function reuseDiagnosticsSnapshot() {
  const action = bucket => ({
    total: bucket.total,
    reused: bucket.reused,
    refused: bucket.refused,
    error: bucket.error,
    checkedDonor: bucket.checkedDonor,
    reasons: Object.fromEntries(bucket.reasons),
  });
  return {
    lookups: { ...state.lookups, distinctListings: state.listings.size, listingsOverflow: state.listingsOverflow },
    excluded: { ...state.excluded },
    aiChecks: action(state.actions['ai-check']),
    useAnyway: action(state.actions['use-anyway']),
    checkMarks: { ...state.marks },
    events: state.events.map(event => ({ ...event, excluded: event.excluded ? { ...event.excluded } : undefined, ...(event.pick ? { pick: { ...event.pick } } : {}) })),
  };
}

export function resetReuseDiagnosticsForTests() {
  state = fresh();
}
