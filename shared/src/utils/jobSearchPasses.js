import { getSearchLocation, getSearchLocations, locationToLegacyText, searchLocationPassKey } from './jobSearchLocations.js';

// A multi-location Job Search card runs one Coordinator "pass member" per
// location. Pass 0 is the card itself; extra passes keep their
// location-dependent state under data.passStates[passKey].
export const PASS_ID_SEPARATOR = '#';

function primaryKeyOf(cardData) {
  const primary = getSearchLocation(cardData || {});
  return primary.country ? searchLocationPassKey(primary) : null;
}

const isPrimaryPass = (cardData, passKey) => passKey == null || passKey === primaryKeyOf(cardData);

export function passMemberId(cardId, passKey, index) {
  if (!passKey || !index) return cardId;
  return `${cardId}${PASS_ID_SEPARATOR}${passKey}`;
}

export function splitPassMemberId(memberId) {
  const text = String(memberId ?? '');
  const at = text.indexOf(PASS_ID_SEPARATOR);
  if (at < 0) return { cardId: text, passKey: null };
  return { cardId: text.slice(0, at), passKey: text.slice(at + 1) || null };
}

// Card fields whose value depends on the search location text.
export const PASS_STATE_FIELDS = Object.freeze([
  'sourceCoverage', // per-platform scan bookmarks (buildSourceCoverageCommitPatch)
  'sourceQueryProgress', // per-platform finished queries, keyed to a location
  'sourceReadLedger', // listings already read, per location
  'sourceOwedListings', // listings owed another scan, keyed to a location
  'pendingSourceCoverage', // staged coverage awaiting commit
  'lastCompletedRunAt', // hub date anchor moved by commit
  'lastSearchCoverageStartedAt', // hub coverage start moved by commit
  'searchWindow', // member's own window kept by commit
  'queries', // query bundle reused by prepareMemberRun
  'queryModel', // model that produced the queries
  'queryCount', // count of flattened queries
  'queryCacheKey', // cache key includes the preferred location
  'queryCareerSnapshotId', // snapshot binding of the query cache
  'canonicalLocation', // resolved location written by prepareMemberRun
  'canonicalCountry', // resolved country written by prepareMemberRun
  'locationResolution', // cached AI location resolution record
  'locationSnapshot', // locations the run was configured with
]);

export function buildPassMemberData(cardData, passKey) {
  if (isPrimaryPass(cardData, passKey)) return cardData;
  const location = getSearchLocations(cardData).find(entry => searchLocationPassKey(entry) === passKey);
  if (!location) return null;
  const view = { ...cardData };
  delete view.searchLocations;
  delete view.passStates;
  const state = cardData.passStates?.[passKey];
  for (const field of PASS_STATE_FIELDS) view[field] = state?.[field];
  view.searchLocation = location;
  view.preferredLocation = locationToLegacyText(location);
  return view;
}

export function passPatchToCardPatch(cardData, passKey, memberPatch) {
  if (isPrimaryPass(cardData, passKey)) return memberPatch;
  const picked = {};
  const rest = {};
  for (const [field, value] of Object.entries(memberPatch || {})) {
    if (PASS_STATE_FIELDS.includes(field)) picked[field] = value;
    else rest[field] = value;
  }
  if (Object.keys(picked).length === 0) return rest;
  const existing = cardData?.passStates?.[passKey] || {};
  return {
    ...rest,
    passStates: { ...(cardData?.passStates || {}), [passKey]: { ...existing, ...picked } },
  };
}

export function listCardPasses(cardData) {
  return getSearchLocations(cardData).map((location, index) => {
    const passKey = searchLocationPassKey(location);
    return {
      passKey,
      index,
      location,
      memberSuffix: index === 0 ? '' : `${PASS_ID_SEPARATOR}${passKey}`,
    };
  });
}

/**
 * Does this card's rows carry a searchCountry tag? True while it has several
 * passes, and for good once it ever had several locations
 * (data.legacySearchCountry is a string, even ''): every untagged row from such
 * a card is then from before its conversion, so reverting to one location must
 * not stop tagging. Cards that never had several locations stay untagged.
 */
export function cardTagsSearchCountry(cardData, passCount) {
  return passCount > 1 || typeof cardData?.legacySearchCountry === 'string';
}

export function multiLocationSearchCountry(location) {
  const code = String(location?.countryCode || '').toUpperCase();
  return code === 'US' || code === 'CA' ? code : null;
}
