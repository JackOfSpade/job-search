// Recognizes the same job listed on ANOTHER job site, so a job deleted from a
// Board does not come back through a second site's copy. All of these must
// hold: same title, same company, same city (and no conflicting state), a
// different site, and nearly identical full descriptions. Each key carries a
// small fingerprint of the description instead of its text.
const PREFIX = 'copy:';
const MIN_WORDS = 80;
const SLOTS = 64;
/** Share of three-word phrases two descriptions must have in common (estimated). */
export const COPY_MIN_OVERLAP = 0.8;
const COMPANY_SUFFIXES = new Set(['inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company']);

const words = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/gu, '').toLowerCase().match(/[\p{L}\p{N}+#]+/gu) || [];

function hash32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function mix(value, slot) {
  let h = (value ^ Math.imul(slot + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function signature(job) {
  const texts = [job?.description, job?.snippet].filter(text => typeof text === 'string');
  // "#LI-Hybrid" tags are added by the site, not the employer.
  const list = words(texts.sort((a, b) => b.length - a.length)[0]?.replace(/#LI-[A-Za-z0-9]+/gu, ' '));
  if (list.length < MIN_WORDS) return null;
  const lows = new Array(SLOTS).fill(0xffffffff);
  for (let i = 0; i + 2 < list.length; i += 1) {
    const phrase = hash32(`${list[i]} ${list[i + 1]} ${list[i + 2]}`);
    for (let slot = 0; slot < SLOTS; slot += 1) {
      const value = mix(phrase, slot);
      if (value < lows[slot]) lows[slot] = value;
    }
  }
  return lows.map(value => value.toString(36));
}

function postingOf(job) {
  const title = words(job?.title).join(' ');
  const company = words(job?.company);
  while (company.length > 1 && COMPANY_SUFFIXES.has(company.at(-1))) company.pop();
  const [place = '', area = ''] = String(job?.location || '').split(',');
  const city = words(place).join(' ');
  const source = words(job?.source).join(' ');
  if (!title || company.length === 0 || !city || city === 'multiple locations' || !source) return null;
  const region = words(area)[0] || '';
  return { id: `${title}|${company.join(' ')}|${city}`, region: region.length === 2 ? region : '', source };
}

/** The postings a row stands for, each with the row's own title, company and text. */
function postingsOf(job) {
  const variants = Array.isArray(job?.postingVariants) ? job.postingVariants : [];
  return [job, ...variants.map(variant => ({ ...job, ...variant }))].map(postingOf).filter(Boolean);
}

export function listingCopyKeys(job) {
  const postings = postingsOf(job);
  const sig = postings.length > 0 ? signature(job) : null;
  if (!sig) return [];
  return [...new Set(postings.map(p => `${PREFIX}${JSON.stringify([p.id, p.region, p.source, sig.join('.')])}`))];
}

export function isListingCopyKey(key) {
  return typeof key === 'string' && key.startsWith(PREFIX);
}

function readCopyKeys(keys) {
  const byId = new Map();
  for (const key of Array.isArray(keys) ? keys : []) {
    if (!isListingCopyKey(key)) continue;
    try {
      const [id, region, source, sig] = JSON.parse(key.slice(PREFIX.length));
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ key, region, source, sig: String(sig).split('.') });
    } catch { /* not a key this version can read */ }
  }
  return byId;
}

/** Each saved key in `byId` that `job` is another site's copy of; stops at the first when `first`. */
function copiesMatchedBy(job, byId, first) {
  const matched = [];
  let own;
  for (const posting of postingsOf(job)) {
    for (const saved of byId.get(posting.id) || []) {
      if (saved.source === posting.source) continue;
      if (saved.region && posting.region && saved.region !== posting.region) continue;
      own ??= signature(job) || [];
      if (own.length !== SLOTS || saved.sig.length !== SLOTS) continue;
      if (own.filter((value, slot) => value === saved.sig[slot]).length >= COPY_MIN_OVERLAP * SLOTS) {
        matched.push(saved.key);
        if (first) return matched;
      }
    }
  }
  return matched;
}

/** Reads copy keys once and returns a test for whether a row is another site's copy of one of them. */
export function createListingCopyMatcher(keys) {
  const byId = readCopyKeys(keys);
  if (byId.size === 0) return () => false;
  return job => copiesMatchedBy(job, byId, true).length > 0;
}

/**
 * The copy keys among `keys` that one of `jobs` is another site's copy of.
 * Reads each key and each job once, so a long saved list stays cheap.
 */
export function listingCopyKeysMatchedBy(keys, jobs) {
  const byId = readCopyKeys(keys);
  const matched = new Set();
  if (byId.size === 0) return matched;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    for (const key of copiesMatchedBy(job, byId, false)) matched.add(key);
  }
  return matched;
}
