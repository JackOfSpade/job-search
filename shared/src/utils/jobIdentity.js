/**
 * Job identity keys — the dedup vocabulary for the whole pipeline.
 *
 * WHICH KEY TO USE (policy — keep new call sites consistent):
 *
 *   jobTitleCompanyKey (title|company)
 *     "Same posting, any board." The SAME job scraped from two boards has two
 *     different URLs, so this is the only key that collapses cross-source
 *     copies. It is the key for every SAME-RUN merge in the renderer
 *     (post-Solve resolve items, the late USAJobs append) — anything the
 *     backend would have collapsed had it arrived in the main gather must
 *     collapse the same way when it arrives late. The backend's own
 *     cross-source dedup (dedupJobsAcrossSources, below, which jobs.js wraps) additionally
 *     considers location — see dedupJobsAcrossSources for why title+company
 *     alone over-collapses distinct same-title/company reqs in different
 *     cities.
 *
 *   jobTitleCompanyUrlKey (title|company|url)
 *     "Same listing." Used by the Job Board union across SEVERAL search
 *     modules (mergeJobs.js): different modules may target different
 *     locations, where same title+company can be genuinely distinct reqs —
 *     the conservative key keeps them apart (a visible duplicate beats a
 *     silently-collapsed distinct opening).
 *
 *   jobTitleCompanyLocationKey (title|company|location)
 *     Multi-req-aware identity for persistent records (history CSV uses its
 *     own equivalent) — same title at Google NYC vs Google SF are separate
 *     opportunities.
 *
 *   sourceJobKey (native id → source-stable URL id → url → title|company|location)
 *     WITHIN-SOURCE dedup of one source's own multi-page / multi-query gather
 *     (the Indeed extractors and manual browser scraper). Prefers the source's
 *     stable native id (Indeed's `jobkey`); when the raw URL embeds a stable
 *     listing id, preserves that instead of query-specific URL noise (Google
 *     for Jobs' `htidocid`, ZipRecruiter's host-validated `jid`); then uses the raw URL and finally the
 *     location-aware composed key — so a nationwide search's genuinely distinct
 *     same-title/same-company reqs in different cities stay separate when no
 *     native id is present.
 */
import { googleJobsDocumentId } from './jobListingUrl.js';

function keyPart(value) {
  return String(value || '').toLowerCase().trim();
}

export function jobTitleCompanyKey(job) {
  return `${keyPart(job?.title)}|${keyPart(job?.company)}`;
}

export function jobTitleCompanyUrlKey(job) {
  return `${jobTitleCompanyKey(job)}|${keyPart(job?.url || job?.googleCardUrl)}`;
}

export function jobTitleCompanyLocationKey(job) {
  return `${jobTitleCompanyKey(job)}|${keyPart(job?.location)}`;
}

function parsedHttpUrlOrNull(url) {
  const text = String(url || '').trim();
  // An empty string never parses; skip the exception a missing URL would throw.
  if (!text) return null;
  try {
    const parsed = new URL(text);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function isZipRecruiterHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'ziprecruiter.com' || host.endsWith('.ziprecruiter.com');
}

function sourceStableUrlKey(url, source = '') {
  const raw = String(url || '').trim();
  if (!raw) return '';
  // Google For Jobs' cards all use the shared `/search` path. Their opaque
  // htidocid is the per-listing identity, while q/shmd/hash are specific to
  // the query that happened to surface the card. The shared parser also reads
  // ids from legacy fragments and rejects Google-shaped lookalike hosts.
  // Keep the opaque id's case: it is not ordinary display text and
  // lowercasing it could merge two ids.
  const htidocid = googleJobsDocumentId(raw);
  if (htidocid) return `google-htidocid:${htidocid}`;
  // ZipRecruiter listing URLs can differ in their company/title/location path
  // segments while their `jid` remains the actual posting identity. Only trust
  // that parameter on a real ZipRecruiter host: arbitrary URLs are allowed to
  // carry a `jid` query parameter and must never impersonate a listing.
  const parsed = parsedHttpUrlOrNull(raw);
  if (keyPart(source) === 'ziprecruiter' && parsed && isZipRecruiterHost(parsed.hostname)) {
    const jid = String(parsed.searchParams.get('jid') || '').trim();
    if (/^[a-z0-9][a-z0-9_-]{5,127}$/i.test(jid)) {
      // `www.ziprecruiter.com` and `ziprecruiter.com` are the same first-party
      // listing namespace. Host validation above prevents an arbitrary `jid`
      // from claiming that identity; once validated, retaining the host here
      // would make a harmless canonical-host redirect defeat the dedup.
      return `ziprecruiter-jid:${jid.toLowerCase()}`;
    }
  }
  return raw;
}

/**
 * Per-listing dedup key for a single source's own gather (see policy above).
 * Both Indeed extractors share this one definition so they can't drift — the
 * browser path previously fell back to title|company and could over-collapse a
 * nationwide search's distinct-location reqs that share a title and company.
 */
export function sourceJobKey(job) {
  return job?.jobkey
    || sourceStableUrlKey(job?.source === 'google' ? (job?.googleCardUrl || job?.url) : job?.url, job?.source)
    || jobTitleCompanyLocationKey(job);
}

export function dedupeJobsByKey(jobs, keyFn) {
  const seen = new Set();
  const deduped = [];
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const key = keyFn(job);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(job);
  }
  return deduped;
}

export function uniqueJobsNotIn(existingJobs, candidateJobs, keyFn) {
  const seen = new Set((Array.isArray(existingJobs) ? existingJobs : []).map(keyFn));
  const unique = [];
  for (const job of Array.isArray(candidateJobs) ? candidateJobs : []) {
    const key = keyFn(job);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(job);
  }
  return unique;
}

function normalizedLocationOrNull(job) {
  const loc = keyPart(job?.location);
  return loc ? loc : null;
}

function normalizedUrlOrNull(job) {
  const url = keyPart(job?.url || job?.googleCardUrl);
  return url || null;
}

function normalizedNativeIdOrNull(job) {
  const id = keyPart(job?.jobkey || job?.jobKey || job?.jobId || job?.id);
  return id || null;
}

// A source-scoped listing key is stronger than title/company metadata and is
// intentionally checked before title/company grouping. Explicit native IDs are
// source-scoped: the source already names the issuing platform, and redirects
// or a missing URL must not split one platform's stable ID. URL-derived
// identities additionally retain their validated/canonical host namespace so
// an untrusted host cannot claim ZipRecruiter's `jid` identity.
export function sourceListingIdentityKey(job) {
  const source = keyPart(job?.source);
  const rawUrl = String((job?.source === 'google' ? (job?.googleCardUrl || job?.url) : job?.url) || '').trim();
  const parsed = parsedHttpUrlOrNull(rawUrl);
  const host = parsed?.hostname?.toLowerCase() || '';
  // ZipRecruiter's two first-party host spellings can serve the same jid. Keep
  // them in one trusted host namespace while retaining host isolation for every
  // other source/URL identity.
  const identityHost = source === 'ziprecruiter' && isZipRecruiterHost(host)
    ? 'ziprecruiter.com'
    : host;
  const namespace = source
    ? `source:${source}|host:${identityHost || '?'}`
    : (identityHost ? `host:${identityHost}` : '');
  const nativeId = normalizedNativeIdOrNull(job);
  if (nativeId) {
    const nativeNamespace = source
      ? `source:${source}`
      : (identityHost ? `host:${identityHost}` : '');
    return nativeNamespace ? `${nativeNamespace}|native:${nativeId}` : '';
  }
  if (!namespace) return '';
  const stableUrl = sourceStableUrlKey(rawUrl, source);
  if (stableUrl && stableUrl !== rawUrl) return `${namespace}|stable:${stableUrl}`;
  // Exact URLs remain a valid within-source identity, but only after parsing
  // their host; malformed or hostless strings are deliberately not elevated to
  // a global listing identity.
  return parsed ? `${namespace}|url:${parsed.href}` : '';
}

// Query overlap can make one source return the same card twice. That narrow,
// exact listing check must stay distinct from the title/company cross-board
// heuristic: two concurrent requisitions can legitimately share title,
// employer, and location while carrying different IDs / URLs.
// The one exception is a repost with an identical full description (see
// `repostMatch` in dedupJobsAcrossSources).
// The check: two rows with a parsed listing identity match when the identities
// are equal; otherwise they match on the same non-empty URL.
// dedupJobsAcrossSources applies it through two indexes (sourceListingReps and
// sourceUrlReps) instead of comparing rows pairwise.

// Boards write one employer with or without its legal ending ("Acme Software"
// on one, "Acme Software, LLC" on another). Only the cross-board grouping
// ignores it; a name that is nothing but an ending is left as it is.
const LEGAL_ENDING_RE = /[\s,]+(?:incorporated|inc|l\.l\.c|llc|limited|ltd|corporation|corp|plc|gmbh|pbc|ulc|llp|lp)\.?$/;

function crossSourceGroupKey(job) {
  let company = keyPart(job?.company);
  while (LEGAL_ENDING_RE.test(company)) company = company.replace(LEGAL_ENDING_RE, '');
  return `${keyPart(job?.title)}|${company}`;
}

// The page's own expand/reviews buttons, captured after the description's last
// line. Only the comparison drops them; the stored text stays as scraped.
const TRAILING_PAGE_BUTTONS_RE = /(?:\s*(?:show (?:more|less)|see company reviews))+\s*$/i;

// A secondary, deliberately high-confidence cross-board identity signal. Some
// boards decorate the employer ("Town of …, Ontario") or location ("Surrey"
// vs "Surrey, BC V4N 4C5") differently, so the ordinary title+company+location
// key cannot recognize the same posting. When two DIFFERENT sources carry the
// same substantial full JD, title, and city, they are the same listing despite
// that metadata decoration. Strip punctuation/whitespace because HTML-to-text
// paths differ there; keep letters+digits so dates, requisition ids, and pay
// still distinguish otherwise templated postings. Short snippets are excluded
// because a shared boilerplate teaser is not strong enough evidence.
function descriptionFingerprint(job) {
  // "#LI-Hybrid", "#LI-DNI": LinkedIn distribution tags an employer's posting
  // tool appends. Copies of one posting carry different ones.
  const text = String(job?.snippet || job?.description || '')
    .replace(/#LI-[A-Za-z0-9]+/g, ' ')
    .replace(TRAILING_PAGE_BUTTONS_RE, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return text.length >= 500 ? text : '';
}

function locationCityOrNull(job) {
  const raw = String(job?.location || '').split(',')[0];
  const city = raw.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return city || null;
}

/**
 * Cross-source dedup: collapses the SAME posting scraped from two different
 * boards (which necessarily have two different URLs) while still keeping
 * genuinely distinct same-title/same-company reqs in different cities apart
 * (e.g. a nationwide search legitimately turning up "Software Engineer" at
 * Google in both NYC and SF).
 *
 * Grouped by title+company, then within each group two jobs are treated as
 * the same posting only when their locations match OR at least one side's
 * location couldn't be read — plain title+company alone can't express this
 * (it always collapses), and a strict title+company+location key can't
 * either (it would fail to collapse the same posting when one source omits
 * location and the other doesn't). First-seen order within each source's
 * gather is preserved, matching the old dedupByTitleCompany's semantics.
 *
 * Each kept representative tracks its OWN best-known location (`rep.loc`),
 * upgraded the first time it absorbs a job that has a real location. Without
 * this, a group's first entry landing with an unknown location would match
 * (and swallow) every later job via the "either side unknown" leniency
 * regardless of THAT job's own known location — collapsing two genuinely
 * different cities onto the one unresolved entry instead of onto each other.
 * Upgrading means only the FIRST location-bearing job merges into it; from
 * then on the representative has a real location and behaves like any other
 * exact-match comparison, so a second, different city still starts its own
 * group entry instead of being swallowed too.
 */
export function dedupJobsAcrossSources(jobs, { onDuplicate } = {}) {
  const groups = new Map(); // title/company -> retained representatives
  // title/full description -> representatives with their city. `all` keeps
  // first-seen order; `byCity` and `unknownCity` split it so a lookup reads only
  // the entries whose city can match, `seq` restoring the first-seen order.
  const contentGroups = new Map();
  const sourceListingReps = new Map(); // source listing identity -> representative
  // source + normalized URL -> representatives holding a row with that URL, for
  // rows with no parseable listing identity (compared by raw URL instead).
  const sourceUrlReps = new Map();
  const result = [];
  const firstIn = (entries, accepts) => {
    for (const entry of entries || []) if (accepts(entry)) return entry;
    return undefined;
  };

  // Every index points to a retained representative, including aliases learned
  // from dropped cross-board copies. Remember all represented sources: once an
  // Indeed row absorbs one LinkedIn listing, another distinct LinkedIn listing
  // cannot use that same cross-board heuristic to disappear into it too.
  const remember = (rep, job, source, listingIdentity, contentKey, city) => {
    if (source) {
      // `sourceRows` holds, per source, the raw URLs of the rows with no parsed
      // identity (a row with no URL can never match another, so it is not kept).
      let urls = rep.sourceRows.get(source);
      if (!urls) { urls = new Set(); rep.sourceRows.set(source, urls); }
      // Parsed/native identities are already indexed above. Only unparseable
      // legacy URLs need the fallback comparison, and repeated pages must not
      // grow that set with copies of the same row.
      const url = listingIdentity ? null : normalizedUrlOrNull(job);
      if (url && !urls.has(url)) {
        urls.add(url);
        const indexKey = `${source}\u0000${url}`;
        const reps = sourceUrlReps.get(indexKey);
        if (reps) reps.push(rep); else sourceUrlReps.set(indexKey, [rep]);
      }
    }
    const loc = normalizedLocationOrNull(job);
    if (rep.loc === null && loc !== null) rep.loc = loc;
    if (listingIdentity) sourceListingReps.set(listingIdentity, rep);
    const groupKey = crossSourceGroupKey(job);
    const group = groups.get(groupKey) || [];
    if (!rep.groupPositions.has(groupKey)) { rep.groupPositions.set(groupKey, group.length); group.push(rep); }
    groups.set(groupKey, group);
    if (contentKey) {
      let content = contentGroups.get(contentKey);
      if (!content) {
        content = { all: [], byCity: new Map(), unknownCity: [], byRep: new Map() };
        contentGroups.set(contentKey, content);
      }
      const entry = content.byRep.get(rep);
      if (!entry) {
        const added = { rep, city, seq: content.all.length };
        content.byRep.set(rep, added);
        content.all.push(added);
        if (city === null) content.unknownCity.push(added);
        else if (content.byCity.has(city)) content.byCity.get(city).push(added);
        else content.byCity.set(city, [added]);
      } else if (entry.city === null && city !== null) {
        // The first location-bearing copy gives the entry its city; keep first-seen order in the new bucket.
        entry.city = city;
        content.unknownCity.splice(content.unknownCity.indexOf(entry), 1);
        const bucket = content.byCity.get(city) || [];
        let at = bucket.length;
        while (at > 0 && bucket[at - 1].seq > entry.seq) at -= 1;
        bucket.splice(at, 0, entry);
        content.byCity.set(city, bucket);
      }
    }
  };

  for (const job of Array.isArray(jobs) ? jobs : []) {
    const source = keyPart(job?.source);
    const listingIdentity = sourceListingIdentityKey(job);
    const content = descriptionFingerprint(job);
    const contentKey = content ? `${keyPart(job?.title)}|${content}` : '';
    const city = locationCityOrNull(job);
    const loc = normalizedLocationOrNull(job);
    const groupKey = crossSourceGroupKey(job);
    const group = groups.get(groupKey) || [];
    const sameSource = rep => !!source && rep.sourceRows.has(source);
    // The retained rows carry no parsed identity, so a row matches this job
    // exactly when both hold the same non-empty URL. The first representative
    // of this title/company group holding such a row wins.
    const sameUrlRep = () => {
      const url = source ? normalizedUrlOrNull(job) : null;
      if (!url) return undefined;
      let best;
      let bestPosition = Infinity;
      for (const rep of sourceUrlReps.get(`${source}\u0000${url}`) || []) {
        const position = rep.groupPositions.get(groupKey);
        if (position !== undefined && position < bestPosition) { best = rep; bestPosition = position; }
      }
      return best;
    };
    const listingMatch = (listingIdentity && sourceListingReps.get(listingIdentity)) || sameUrlRep();
    const contentGroup = contentKey ? contentGroups.get(contentKey) : undefined;
    const acceptsContent = entry => !sameSource(entry.rep) && (source || entry.rep.sourceRows.size > 0);
    let contentEntry;
    if (!listingMatch && contentGroup) {
      if (city === null) contentEntry = firstIn(contentGroup.all, acceptsContent);
      else {
        const known = firstIn(contentGroup.byCity.get(city), acceptsContent);
        const unknown = firstIn(contentGroup.unknownCity, acceptsContent);
        contentEntry = known && unknown ? (known.seq < unknown.seq ? known : unknown) : (known || unknown);
      }
    }
    const contentMatch = contentEntry?.rep || null;
    // A repost on the SAME board: another listing id, but the same title, the
    // same full description and the same city. Boards list one opening under
    // several employer profiles ("Nesto", "Nesto Cloud", "Nesto Group") or
    // twice a few hours apart; each copy was scored and shown as its own card.
    // The city must be the same on both sides (two unread locations count as
    // the same), so one description posted for several cities stays separate.
    const repostMatch = !listingMatch && !contentMatch && contentKey && source
      ? firstIn(city === null ? contentGroup?.unknownCity : contentGroup?.byCity.get(city), entry => sameSource(entry.rep))?.rep
      : null;
    const metadataMatch = !listingMatch && !contentMatch && !repostMatch
      ? group.find(rep => !sameSource(rep) && (loc === null || rep.loc === null || loc === rep.loc))
      : null;
    const match = listingMatch || contentMatch || repostMatch || metadataMatch;
    if (match) {
      remember(match, job, source, listingIdentity, contentKey, city);
      onDuplicate?.({
        reason: listingMatch ? 'same-source-listing-id'
          : contentMatch ? 'cross-source-full-description'
            : repostMatch ? 'same-source-full-description' : 'cross-source-title-company-location',
        kept: match.job,
        dropped: job,
      });
      continue;
    }
    const rep = { job, loc, sourceRows: new Map(), groupPositions: new Map() };
    result.push(job);
    remember(rep, job, source, listingIdentity, contentKey, city);
  }
  return result;
}

/**
 * Location-aware sibling of uniqueJobsNotIn, for the same "candidate is unique
 * against an existing set" shape but using dedupJobsAcrossSources's
 * title+company+location-tolerant matching instead of a location-blind
 * keyFn. Every current caller wants exactly this: "mirror the backend's
 * cross-source dedup for a job arriving outside the main gather" (a late
 * USAJobs append, a captcha/paste-resolved item) — a location-blind key
 * would over-collapse a genuinely distinct same-title/company job in a
 * different city onto an existing one, the same bug dedupJobsAcrossSources
 * exists to prevent.
 *
 * Implemented by deduping the concatenation (existing first, so existing
 * entries always win any group) and returning only the candidates that
 * survived and aren't reference-identical to an original existing job.
 */
export function uniqueJobsAcrossSources(existingJobs, candidateJobs) {
  const existing = Array.isArray(existingJobs) ? existingJobs : [];
  const existingSet = new Set(existing);
  const deduped = dedupJobsAcrossSources([...existing, ...(Array.isArray(candidateJobs) ? candidateJobs : [])]);
  return deduped.filter((job) => !existingSet.has(job));
}
