import { normalizeCountry, normalizeLocationInput } from './jobLocation.js';

// Job-search locations are deliberately stored as fields, rather than one
// comma-separated phrase.  This keeps the UI unambiguous and lets the salary
// research pipeline use an exact residence without re-parsing user input.

function stringField(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// `normalizeCountry` deliberately leaves `CA` alone because it is ambiguous in
// a free-form location phrase (California vs. Canada). In this UI, however,
// Country is its own field, so `CA` / `CAN` can only sensibly mean Canada.
// Keep this small and deliberately limited to the two countries for which the
// product owns deterministic geography; every other country stays AI-resolved.
function normalizeStructuredCountry(value) {
  const raw = stringField(value);
  const key = raw.toLowerCase().replace(/[.\s]/g, '');
  if (key === 'ca' || key === 'can') return 'Canada';
  if (key === 'us' || key === 'usa') return 'United States';
  return normalizeCountry(raw);
}

/**
 * Normalizes only the deterministic U.S./Canadian cases.  Other countries are
 * intentionally left field-shaped for the backend's batched AI validation;
 * guessing foreign subdivisions here would be costly to maintain and wrong
 * often enough to be harmful.
 */
export function normalizeStructuredLocation(value, fallbackText = '') {
  const raw = value && typeof value === 'object' ? value : null;
  if (!raw) {
    const legacy = normalizeLocationInput(fallbackText);
    return {
      city: legacy.city || '',
      subdivision: legacy.subdivision || '',
      country: legacy.country || '',
      countryCode: legacy.countryCode || null,
      legacyLocationText: stringField(fallbackText),
    };
  }

  const country = normalizeStructuredCountry(raw.country);
  const city = stringField(raw.city);
  // `stateCode` / `region` were the pre-structured canonical-location shape.
  // Reading them here keeps saved snapshots and canvases usable after upgrade.
  let subdivision = stringField(raw.subdivision || raw.stateCode || raw.region);
  let countryConflict = false;
  // Reuse the existing deterministic US/CA tables.  Supplying a country keeps
  // an Ontario/USA mistake from silently becoming a plausible place.
  if (country === 'United States' || country === 'Canada') {
    const parsed = normalizeLocationInput([city, subdivision, country].filter(Boolean).join(', '));
    countryConflict = !!parsed.countryConflict;
    if (!countryConflict && parsed.subdivision) subdivision = parsed.subdivision;
  }
  return {
    city,
    subdivision,
    country,
    countryCode: country === 'United States' ? 'US' : country === 'Canada' ? 'CA' : null,
    countryConflict,
    ...(stringField(raw.legacyLocationText) ? { legacyLocationText: stringField(raw.legacyLocationText) } : {}),
  };
}

/**
 * BACKWARD COMPATIBILITY ONLY. The remote-residence inputs are gone and pay
 * comparison ignores them, but the Board's combine fingerprint and paused-run
 * identity fold the residence map saved in a Search's locationSnapshot. A card
 * saved before the removal keeps refreshing that snapshot exactly as before so
 * its fingerprint bytes never change; a card that never had residences adds
 * nothing.
 */
export function legacyResidenceSnapshotFields(data = {}) {
  const had = (data?.remoteResidences && typeof data.remoteResidences === 'object')
    || (data?.locationSnapshot?.remoteResidences && typeof data.locationSnapshot.remoteResidences === 'object');
  return had ? { remoteResidences: normalizeRemoteResidences(data.remoteResidences) } : {};
}

function normalizeRemoteResidences(value) {
  const source = value && typeof value === 'object' ? value : {};
  // The group label—not a legacy stored country string—is authoritative for
  // these two residences. Re-normalize subdivision under that fixed country so
  // `Ontario` in the USA group (or `Colorado` in Canada) is caught before an AI
  // call instead of becoming a plausible-but-wrong location.
  const usa = normalizeStructuredLocation({ ...(source.usa || {}), country: 'United States' });
  const canada = normalizeStructuredLocation({ ...(source.canada || {}), country: 'Canada' });
  const other = normalizeStructuredLocation(source.other);
  return {
    usa: { ...usa, country: 'United States', countryCode: 'US' },
    canada: { ...canada, country: 'Canada', countryCode: 'CA' },
    other,
  };
}

export function locationToLegacyText(value, fallbackText = '') {
  const location = normalizeStructuredLocation(value, fallbackText);
  const fields = [location.city, location.subdivision, location.country].filter(Boolean);
  return fields.join(', ') || location.legacyLocationText || '';
}

export function getSearchLocation(data = {}) {
  const firstText = [data.searchLocation, data.preferredLocation, data.canonicalLocation]
    .find(value => typeof value === 'string' && value.trim());
  const fallbackText = firstText || '';
  let structured = normalizeStructuredLocation(
    data.searchLocation && typeof data.searchLocation === 'object'
      ? data.searchLocation
      : (data.canonicalLocation && typeof data.canonicalLocation === 'object' ? data.canonicalLocation : null),
    fallbackText,
  );
  // A short-lived migration wrote an empty new-field shell while retaining the
  // old structured canonical object. Prefer a populated canonical object over
  // that shell; otherwise reopening the canvas makes its saved location blank.
  if (!structured.city && !structured.subdivision && !structured.country
    && data.searchLocation && typeof data.searchLocation === 'object'
    && data.canonicalLocation && typeof data.canonicalLocation === 'object') {
    const canonical = normalizeStructuredLocation(data.canonicalLocation);
    if (canonical.city || canonical.subdivision || canonical.country) structured = canonical;
  }
  // Some early migrations wrote an empty structured shell alongside the old
  // text field. Treat that shell as absent so a saved canvas never loses its
  // existing location or becomes impossible to rerun after updating.
  if (!structured.city && !structured.subdivision && !structured.country && fallbackText) {
    return normalizeStructuredLocation(null, fallbackText);
  }
  return structured;
}

export const MAX_SEARCH_LOCATIONS = Infinity; // deliberately unbounded: no per-card location limit

/** Stable key of one search location: 'us', 'ca', or a lowercase slug of its text. */
export function searchLocationPassKey(location) {
  const normalized = normalizeStructuredLocation(location);
  if (normalized.country === 'United States') return 'us';
  if (normalized.country === 'Canada') return 'ca';
  return locationToLegacyText(normalized)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function normalizeSearchLocations(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const location = normalizeStructuredLocation(entry);
    if (!hasRequiredLocations(location) || location.countryConflict) continue;
    const key = searchLocationPassKey(location);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(location);
  }
  return out;
}

/** The card's own location first (always), then its extra locations. */
export function getSearchLocations(data = {}) {
  const primary = getSearchLocation(data);
  if (!hasRequiredLocations(primary)) return [];
  const primaryKey = searchLocationPassKey(primary);
  const extras = normalizeSearchLocations(data?.searchLocations)
    .filter(location => searchLocationPassKey(location) !== primaryKey);
  return [primary, ...extras];
}

// Remote residence entries are optional salary-comparison inputs. They must
// never prevent a job search from running, even when a saved entry is partial
// or internally inconsistent.
export function hasRequiredLocations(searchLocation) {
  const search = normalizeStructuredLocation(searchLocation);
  return Boolean(search.country && !search.countryConflict);
}

export function locationValidationMessage(searchLocation) {
  const search = normalizeStructuredLocation(searchLocation);
  if (search.countryConflict) return 'The search location combines a U.S. state or Canadian province with the wrong country. Correct the state / province or country.';
  if (!search.country) return 'Enter a country for the search location before starting the job search.';
  return '';
}


