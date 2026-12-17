import {
  getSearchLocations,
  locationToLegacyText,
  locationValidationMessage,
  normalizeSearchLocations,
  normalizeStructuredLocation,
  searchLocationPassKey,
} from '../../../../../shared/src/utils/jobSearchLocations.js';

/** A new extra row: blank city/state, country = whichever of US/Canada no existing row uses, else blank. */
export function newExtraLocation(primary, extras = []) {
  const used = new Set(
    [primary, ...(Array.isArray(extras) ? extras : [])].map(row => normalizeStructuredLocation(row).country),
  );
  const country = ['United States', 'Canada'].find(name => !used.has(name)) || '';
  return { city: '', subdivision: '', country };
}

/**
 * Message when rows[index] (rows = [primary, ...extras]) would be dropped as a
 * duplicate on save: same pass key as another row. Blank countries never collide.
 */
export function duplicateLocationMessage(rows, index) {
  const list = Array.isArray(rows) ? rows : [];
  const self = normalizeStructuredLocation(list[index]);
  if (!self.country) return '';
  const key = searchLocationPassKey(self);
  const clash = list.some((row, i) => i !== index
    && normalizeStructuredLocation(row).country
    && searchLocationPassKey(row) === key);
  if (!clash) return '';
  if (key === 'us' || key === 'ca') return `${self.country} is already added`;
  return 'Location is already added';
}

/** The list that is actually saved for an edited draft (primary never included). */
export function persistableExtraLocations(draft) {
  return normalizeSearchLocations(Array.isArray(draft) ? draft : []);
}

/** First blocking message among the draft's extra rows (conflicts only; blank rows are ignored). */
export function extraLocationsValidationMessage(draft) {
  for (const entry of Array.isArray(draft) ? draft : []) {
    const location = normalizeStructuredLocation(entry);
    if (location.countryConflict) return locationValidationMessage(location);
  }
  return '';
}

/** Every location of a card as display text, joined with ' · '. */
export function searchLocationsDisplayText(data = {}) {
  return getSearchLocations(data).map(location => locationToLegacyText(location)).filter(Boolean).join(' · ');
}

/**
 * The country the card searched while it was still single-location, recorded
 * once at the first none -> some transition of its extra locations so the
 * Board can treat the card's old untagged rows as that country. Returns the
 * value to persist ('US' | 'CA' | '' for another country), or null for "write
 * nothing" (not a conversion, or a value already recorded — never overwritten).
 */
export function legacyCountryOnConversion(prevExtras, nextExtras, primary, existing) {
  if (typeof existing === 'string' && existing) return null;
  if (existing === '') return null;
  const prev = persistableExtraLocations(prevExtras);
  const next = persistableExtraLocations(nextExtras);
  if (prev.length > 0 || next.length === 0) return null;
  const code = String(normalizeStructuredLocation(primary).countryCode || '').trim().toUpperCase();
  return code === 'US' || code === 'CA' ? code : '';
}

export function canAddExtraLocation() {
  return true;
}
