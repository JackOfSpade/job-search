/**
 * The discrete request parameters a search sends to each platform, as data.
 *
 * A listing archive (and a bug report) has to know exactly which parameters
 * decided a result set: radius, remote, job type, sort and country. Until now
 * they lived only inside the URL builders. The two platforms that send them
 * take their values from the constants below, so this record cannot drift from
 * the request. A platform with no value for a parameter reports null, meaning
 * "not sent: the platform's own default applies".
 *
 * Pure, with no provider contact.
 */

/** Dice's fixed request parameters (the builder in apiExtractors.js spreads these). */
export const DICE_REQUEST_PARAMETERS = Object.freeze({
  countryCode2: 'US',
  radius: '30',
  radiusUnit: 'mi',
  sortBy: 'relevance',
});

/** LinkedIn's explicit sort (its own default). */
export const LINKEDIN_SORT_BY = 'R';

/** Bump when a URL builder starts sending a parameter this record does not describe. */
export const SEARCH_REQUEST_PARAMETERS_VERSION = 1;

const MAX_PLACES = 16;

const NOT_SENT = Object.freeze({ radius: null, radiusUnit: null, remote: null, jobType: null, sort: null });

/** Dice excludes remote postings unless asked; the builder asks only when no location is sent. */
export const diceIncludesRemote = (location) => !location;

function sourceParameters(sourceId, { location, countryScope }) {
  const scope = typeof countryScope === 'string' && countryScope ? countryScope : null;
  if (sourceId === 'dice') {
    return {
      radius: Number(DICE_REQUEST_PARAMETERS.radius), radiusUnit: DICE_REQUEST_PARAMETERS.radiusUnit,
      remote: diceIncludesRemote(location || '') ? 'included' : 'platform-default',
      jobType: null, sort: DICE_REQUEST_PARAMETERS.sortBy, country: DICE_REQUEST_PARAMETERS.countryCode2,
    };
  }
  if (sourceId === 'linkedin') return { ...NOT_SENT, sort: LINKEDIN_SORT_BY, country: scope };
  return { ...NOT_SENT, country: scope };
}

/**
 * @param sourceIds platforms of the run
 * @param places [{ location, country }]: the run's place, or one per (query, location) pair of a Coordinator
 * @returns {{ version, places: [{ location, country, sources: { [sourceId]: { radius, radiusUnit, remote, jobType, sort, country } } }], placesOmitted }}
 *   `location` is kept as a request fact for archive keys; a bug report prints only its presence.
 */
export function describeSearchRequestContext({ sourceIds = [], places = [] } = {}) {
  const seen = new Set();
  const out = [];
  for (const place of Array.isArray(places) ? places : []) {
    const location = typeof place?.location === 'string' ? place.location.trim() : '';
    const country = typeof place?.country === 'string' ? place.country : '';
    const key = `${location.toLowerCase()}\u0000${country}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ location, country, sources: Object.fromEntries((Array.isArray(sourceIds) ? sourceIds : []).map(sourceId => [sourceId, sourceParameters(sourceId, { location, countryScope: country })])) });
  }
  return { version: SEARCH_REQUEST_PARAMETERS_VERSION, places: out.slice(0, MAX_PLACES), placesOmitted: Math.max(0, out.length - MAX_PLACES) };
}
