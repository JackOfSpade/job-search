// Salary amounts remain exactly as a job platform supplied them. This helper
// labels an explicitly stated currency first. An ambiguous value may use the
// job location as a clearly marked fallback; it never converts amounts.

import { US_STATES, CA_PROVINCES } from './jobLocation.js';

// Subdivision NAMES from the same canonical tables the code alternations below
// use, so a spelled-out "Tamuning, Guam" infers USD for the same reason
// "Tamuning, GU" does. Country-level tokens stay hand-written next to each
// entry — they are not subdivisions and carry their own spelling variants.
const US_STATE_NAMES = Object.values(US_STATES).join('|');

const EXPLICIT_CURRENCIES = [
  // Besides codes and prefixed symbols, a posting often names the currency in
  // words: "The annual US base salary range for this role is $156,800 -
  // $235,200", "U.S. dollars", "Canadian base pay". The country word must sit
  // directly before a pay noun (or "dollars"), so a place ("New York, US") or
  // a sentence that merely mentions the country is never read as a currency.
  ['CAD', /(?:\bCAD\b|(?<![a-z])(?:CA\$|C\$)|\bcanadian\s+(?:(?:annual|yearly|hourly|base)\s+)*(?:salary|pay|compensation|wages?|dollars?)\b)/i],
  // The words form of USD is case-sensitive ("US", not the pronoun "us"); the
  // code and symbol stay case-insensitive as before.
  ['USD', /(?:\b[Uu][Ss][Dd]\b|(?<![a-zA-Z])[Uu][Ss]\$|(?<![a-zA-Z.])(?:U\.S\.(?:A\.)?|USA?|[Aa]merican)\s+(?:(?:[Aa]nnual|[Yy]early|[Hh]ourly|[Bb]ase)\s+)*(?:[Ss]alary|[Pp]ay|[Cc]ompensation|[Ww]ages?|[Dd]ollars?)\b)/],
  ['AUD', /(?:\bAUD\b|(?<![a-z])(?:AU\$|A\$))/i],
  ['NZD', /(?:\bNZD\b|(?<![a-z])NZ\$)/i],
  ['HKD', /(?:\bHKD\b|(?<![a-z])HK\$)/i],
  ['SGD', /(?:\bSGD\b|(?<![a-z])(?:SG\$|S\$))/i],
  ['MXN', /(?:\bMXN\b|(?<![a-z])MX\$)/i],
  ['BRL', /(?:\bBRL\b|(?<![a-z])R\$)/i],
  ['EUR', /(?:\bEUR\b|€)/i],
  ['GBP', /(?:\bGBP\b|£)/i],
  ['INR', /(?:\bINR\b|₹)/i],
  ['KRW', /(?:\bKRW\b|₩)/i],
  ['JPY', /(?:\bJPY\b|JP¥)/i],
  ['CNY', /(?:\bCNY\b|CN¥)/i],
  ['CHF', /\bCHF\b/i],
  ['AED', /\bAED\b/i],
  ['ZAR', /\bZAR\b/i],
  ['SEK', /\bSEK\b/i],
  ['NOK', /\bNOK\b/i],
  ['DKK', /\bDKK\b/i],
  ['PLN', /\bPLN\b/i],
  ['TRY', /\bTRY\b/i],
  ['PHP', /\bPHP\b/i],
  ['VND', /\bVND\b/i],
];

const LOCATION_CURRENCIES = [
  ['CAD', /\b(?:canada|ontario|quebec|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland(?: and labrador)?|prince edward island|northwest territories|nunavut|yukon)\b/i],
  ['USD', new RegExp(`\\b(?:united states(?: of america)?|u\\.?s\\.?a?\\.?|san francisco bay area|${US_STATE_NAMES})\\b`, 'i')],
  ['GBP', /\b(?:united kingdom|great britain|england|scotland|wales|northern ireland)\b/i],
  ['EUR', /\b(?:ireland|germany|deutschland|france|spain|italy|netherlands|belgium|austria|portugal|finland|greece|luxembourg|estonia|latvia|lithuania|slovakia|slovenia|croatia|cyprus|malta)\b/i],
  ['AUD', /\b(?:australia|new south wales|queensland|victoria,? australia|western australia|south australia|tasmania|australian capital territory)\b/i],
  ['NZD', /\bnew zealand\b/i], ['INR', /\bindia\b/i], ['SGD', /\bsingapore\b/i], ['JPY', /\bjapan\b/i],
  ['CNY', /\bchina\b/i], ['HKD', /\bhong kong\b/i], ['KRW', /\b(?:south korea|republic of korea)\b/i],
  ['CHF', /\bswitzerland\b/i], ['MXN', /\bmexico\b/i], ['BRL', /\bbrazil\b/i],
  ['AED', /\b(?:united arab emirates|uae|dubai|abu dhabi)\b/i], ['ZAR', /\bsouth africa\b/i],
  ['SEK', /\bsweden\b/i], ['NOK', /\bnorway\b/i], ['DKK', /\bdenmark\b/i], ['PLN', /\bpoland\b/i],
  ['TRY', /\b(?:turkey|türkiye)\b/i], ['PHP', /\bphilippines\b/i], ['VND', /\bvietnam\b/i],
];

// These are accepted only after a comma so normal words such as "in" and
// "or" cannot be mistaken for U.S. state abbreviations.
const CANADIAN_PROVINCE_CODE_RE = new RegExp(`,\\s*(?:${Object.keys(CA_PROVINCES).map((code) => code.toUpperCase()).join('|')})\\b`, 'i');
// Alternation built from jobLocation.js's US_STATES rather than hand-typed
// here a second time — that table already documents why a second copy is a
// correctness hazard (two tables drifting apart silently breaks matching),
// and already carries the USPS territory codes (AS/GU/MP/PR/VI) a plain
// 50-states-plus-DC list would miss.
const US_STATE_CODE_RE = new RegExp(`,\\s*(?:${Object.keys(US_STATES).map((code) => code.toUpperCase()).join('|')})\\b`, 'i');

/** Return an explicitly stated salary currency, or null when the listing is ambiguous. */
export function explicitSalaryCurrency(salary) {
  const currencies = explicitSalaryCurrencies(salary);
  return currencies.length === 1 ? currencies[0] : null;
}

export function explicitSalaryCurrencies(salary) {
  const pay = String(salary || '');
  return EXPLICIT_CURRENCIES.filter(([, pattern]) => pattern.test(pay)).map(([currency]) => currency);
}

/**
 * Identify the salary currency without changing the source amount. Listing text
 * always wins; a location fallback is deliberately exposed as an inference.
 */
export function inferSalaryCurrency(salary, location) {
  const explicit = explicitSalaryCurrencies(salary);
  if (explicit.length > 1) return null;
  if (explicit.length === 1) return { currency: explicit[0], inferred: false };

  const place = String(location || '');
  if (!place.trim()) return null;
  const currency = locationCurrency(place);
  return currency ? { currency, inferred: true } : null;
}

function locationCurrency(place) {
  const currencies = new Set();
  if (CANADIAN_PROVINCE_CODE_RE.test(place)) currencies.add('CAD');
  if (US_STATE_CODE_RE.test(place)) currencies.add('USD');
  for (const [currency, pattern] of LOCATION_CURRENCIES) {
    if (pattern.test(place)) currencies.add(currency);
  }
  return currencies.size === 1 ? [...currencies][0] : null;
}

// Work-mode words are not places and carry no currency of their own.
const PLACEHOLDER_LOCATION_RE = /^(?:remote|hybrid|on[-\s]?site|in[-\s]?office|anywhere|worldwide|global|flexible|multiple locations?)$/i;

/**
 * Split a posting's list of work locations. Only list separators are used
 * ("|", ";", "•", newline); a comma separates parts of ONE place
 * ("Toronto, ON, Canada") and is never a list separator here.
 */
export function locationListSegments(location) {
  return String(location || '')
    .split(/\s*(?:\||;|•|\n)\s*/)
    .map((segment) => segment.replace(/\((?:remote|hybrid|on[-\s]?site)\)/ig, '').trim())
    .filter((segment) => segment && !PLACEHOLDER_LOCATION_RE.test(segment));
}

const LIST_SEPARATOR_RE = /\s*(?:\||;|•|\n)\s*/;
const COUNTRY_CODE_CURRENCIES = { US: 'USD', CA: 'CAD', GB: 'GBP', UK: 'GBP', AU: 'AUD', NZ: 'NZD', IN: 'INR', SG: 'SGD' };
const cityOf = (place) => String(place || '').split(',')[0].replace(/\((?:remote|hybrid|on[-\s]?site)\)/ig, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

/**
 * A posting's list of places with the ones this listing is about first: the
 * listing's own city, then every place in the listing's country (or, when the
 * listing names none, the country the search was for), each group in the
 * posting's own order. An employer page that lists "Toronto, Canada | Chicago,
 * United States | ..." for a role a United States search found then leads with
 * Chicago instead of reading as a Canadian job. Only the order changes; a
 * single place, or a list already in that order, comes back untouched.
 */
export function locationListNearestFirst(location, { listingLocation = '', searchCountryCode = '' } = {}) {
  const raw = String(location || '');
  const places = raw.split(LIST_SEPARATOR_RE).map((place) => place.trim()).filter(Boolean);
  if (places.length < 2) return raw;
  const listingCity = locationListSegments(listingLocation).length === 1 ? cityOf(listingLocation) : '';
  const wanted = locationCurrency(String(listingLocation || ''))
    || COUNTRY_CODE_CURRENCIES[String(searchCountryCode || '').trim().toUpperCase()] || '';
  const rank = (place) => {
    if (listingCity && cityOf(place) === listingCity) return 0;
    return wanted && locationCurrency(place) === wanted ? 1 : 2;
  };
  const ordered = places.map((place, index) => ({ place, index, rank: rank(place) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  if (ordered.every((entry, index) => entry.index === index)) return raw;
  return ordered.map((entry) => entry.place).join(' | ');
}

/**
 * For a posting whose places span more than one country's currency, the one
 * place a pay comparison should use: the first of locationListNearestFirst,
 * when the listing or its search actually prefers it. Null when the list is a
 * single country, or nothing says which of its places this listing is about
 * (the caller then keeps its existing handling).
 */
export function preferredListedPlace(location, { listingLocation = '', searchCountryCode = '' } = {}) {
  const raw = String(location || '');
  if (locationListCurrencies(raw).size < 2) return null;
  const listingCity = locationListSegments(listingLocation).length === 1 ? cityOf(listingLocation) : '';
  const wanted = locationCurrency(String(listingLocation || ''))
    || COUNTRY_CODE_CURRENCIES[String(searchCountryCode || '').trim().toUpperCase()] || '';
  const ordered = locationListNearestFirst(raw, { listingLocation, searchCountryCode }).split(LIST_SEPARATOR_RE)
    .map((place) => place.trim()).filter(Boolean);
  const [place, ...others] = ordered;
  const preferred = place && ((listingCity && cityOf(place) === listingCity) || (wanted && locationCurrency(place) === wanted));
  return preferred ? { place, others } : null;
}

/** The currencies named by the individual places of a posting's location list. */
export function locationListCurrencies(location) {
  return new Set(locationListSegments(location).map(locationCurrency).filter(Boolean));
}

/**
 * Whether a bare-symbol amount posted for this list of places cannot be tied
 * to one currency: its places name more than one country's currency, or one
 * that differs from the currency the amount is being read in. A place that
 * names no country ("Ottawa", "Seattle") neither confirms nor contradicts.
 * Example: "San Francisco | Toronto | New York | Montreal" read as CAD for a
 * Montreal comparison — "New York" points to USD.
 */
export function salaryCurrencyAmbiguousAcrossLocations(salary, location, readCurrency = '') {
  if (explicitSalaryCurrencies(salary).length) return false;
  if (locationListSegments(location).length < 2) return false;
  const currencies = locationListCurrencies(location);
  if (readCurrency) currencies.add(String(readCurrency).trim().toUpperCase());
  return currencies.size > 1;
}

export function formatSalaryCurrencyLabel(salary, location) {
  if (explicitSalaryCurrencies(salary).length > 1) return 'Multiple currencies · see listing';
  const info = inferSalaryCurrency(salary, location);
  if (!info && salaryCurrencyAmbiguousAcrossLocations(salary, location)) return 'Currency not stated · multiple countries';
  if (!info) return 'Currency not specified';
  return info.inferred ? `${info.currency} · inferred from location` : info.currency;
}

/**
 * The currency label beside a card's salary. The listing's own text and place
 * come first. When they name no currency but the pay check read the same offer
 * in one (a city-only Glassdoor.ca listing found by a Canada search reads as
 * CAD), show that reading, marked as inferred, instead of "not specified".
 */
export function salaryCurrencyChipLabel(salary, location, assessment = null) {
  const label = formatSalaryCurrencyLabel(salary, location);
  if (label !== 'Currency not specified') return label;
  const currency = String(assessment?.offered?.currency || '').trim().toUpperCase();
  return assessment?.currencyInferredFromLocation === true && /^[A-Z]{3}$/.test(currency)
    ? `${currency} · inferred by the pay check`
    : label;
}
