// Listing identity shared by seen-history and Board dismissal. Keep both paths
// on the same key so a dismissed consolidated card covers every posting variant.
import { createListingCopyMatcher, isListingCopyKey, listingCopyKeys, listingCopyKeysMatchedBy } from './jobListingCopies.js';
import { googleJobsDocumentId } from './jobListingUrl.js';

// Preserve a provider's listing identity while dropping search/session noise.
// Many employer boards serve every requisition through one shared URL path.
const IDENTITY_PARAMS = ['jk', 'htidocid', 'jid', 'gh_jid', 'jobId', 'jobid', 'job_id', 'requisitionId', 'requisitionid', 'reqId'];

function normUrl(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    // URL paths and opaque ATS ids can be case-sensitive; only hosts and the
    // known case-insensitive Indeed key are safe to fold.
    const path = u.pathname.replace(/\/+$/, '');
    const googleId = googleJobsDocumentId(url);
    if (googleId) return `https://${host}/search?htidocid=${encodeURIComponent(googleId)}`;
    const identity = IDENTITY_PARAMS.find(p => u.searchParams.get(p));
    if (identity) {
      const raw = u.searchParams.get(identity);
      const value = identity === 'jk' ? raw.toLowerCase() : raw;
      return `https://${host}${path}?${identity}=${encodeURIComponent(value)}`;
    }
    if (/\/(?:rc|pagead)\/clk$/i.test(path)) return '';
    return `https://${host}${path}`;
  } catch {
    return String(url).split('?')[0].trim().toLowerCase()
      .replace(/^https?:\/\//, 'https://')
      .replace(/^https:\/\/www\./, 'https://')
      .replace(/\/+$/, '');
  }
}

function normText(value) {
  return String(value || '')
    .replace(/&(?:amp|#0*38);/gi, '&')
    .replace(/&(?:quot|#0*34);/gi, '"')
    .replace(/&(?:apos|#0*39);|&#x0*27;/gi, "'")
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

export function dedupKeysFor(item) {
  const url = normUrl(item?.url || item?.googleCardUrl);
  if (url) return [`u:${url}`];
  const title = normText(item?.title);
  const company = normText(item?.company);
  const location = normText(item?.location);
  if (!title || !company) return [];
  return [location ? `tcl:${title}|${company}|${location}` : `tc:${title}|${company}`];
}

export function jobAndVariantKeys(item) {
  const variants = Array.isArray(item?.postingVariants) ? item.postingVariants : [];
  return [...new Set([item, ...variants].flatMap(dedupKeysFor))];
}

// A card the user deletes from a Job Board stays deleted on that Board: the
// Board saves the card's listing keys (`dismissedJobKeys`) and later Combines
// leave matching rows out. A listing that still has a card on the Board is
// never treated as deleted, so a card that came back another way (Undo, a
// restored save) cannot be dropped by a stale key.
// A listing also keeps its stream key: its link can change after the card was
// deleted (a Google card later resolves to the employer's page).
export function boardDeletionKeys(item) {
  const streamKey = item?.listingStreamKey;
  const officialKey = officialPostingDeletionKey(item);
  return [
    ...jobAndVariantKeys(item),
    ...(typeof streamKey === 'string' && streamKey ? [`stream:${streamKey}`] : []),
    ...(officialKey ? [officialKey] : []),
  ];
}

// The employer posting a row resolved to. Rows from different sites that share
// it are one job, so a deleted card also deletes the others. Kept out of
// dedupKeysFor/jobAndVariantKeys, which seen-history uses too.
export function officialPostingDeletionKey(item) {
  const official = item?.officialPosting;
  if (!official || typeof official !== 'object') return '';
  if (official.outcome !== 'found' && official.outcome !== 'link-only') return '';
  if (typeof official.sourceUrl !== 'string' || !official.sourceUrl) return '';
  const url = normUrl(official.sourceUrl);
  return url ? `official:${url}` : '';
}

export function boardDeletedJobKeys(savedKeys, liveCards) {
  const cards = Array.isArray(liveCards) ? liveCards : [];
  const live = new Set(cards.flatMap(card => boardDeletionKeys(card?.data)));
  const keys = [...new Set((Array.isArray(savedKeys) ? savedKeys : [])
    .filter(key => typeof key === 'string' && key && !live.has(key)))];
  if (!keys.some(isListingCopyKey)) return keys;
  // Deleting one of two cards for the same job must not take the other away.
  const liveCopies = new Set(cards.flatMap(card => listingCopyKeys(card?.data)));
  const copyKeys = keys.filter(key => isListingCopyKey(key) && !liveCopies.has(key));
  const copiedByLiveCard = listingCopyKeysMatchedBy(copyKeys, cards.map(card => card?.data));
  return keys.filter(key => !isListingCopyKey(key) || (!liveCopies.has(key) && !copiedByLiveCard.has(key)));
}

export function addBoardDeletedJobKeys(savedKeys, deletedCards) {
  return [...new Set([
    ...(Array.isArray(savedKeys) ? savedKeys : []).filter(key => typeof key === 'string' && key),
    ...(Array.isArray(deletedCards) ? deletedCards : []).flatMap(card => [...boardDeletionKeys(card?.data), ...listingCopyKeys(card?.data)]),
  ])];
}

/** Reads the saved keys once; `copies: false` leaves out matches to another site's copy. */
export function createBoardDeletedMatcher(deletedKeys) {
  const deleted = new Set(Array.isArray(deletedKeys) ? deletedKeys : []);
  const isCopy = createListingCopyMatcher([...deleted]);
  return (job, { copies = true } = {}) => boardDeletionKeys(job).some(key => deleted.has(key)) || (copies && isCopy(job));
}

export function splitBoardDeletedJobs(jobs, deletedKeys) {
  const rows = Array.isArray(jobs) ? jobs : [];
  if (!Array.isArray(deletedKeys) || deletedKeys.length === 0) return { kept: rows, removed: [] };
  const isDeleted = createBoardDeletedMatcher(deletedKeys);
  const kept = [];
  const removed = [];
  for (const job of rows) (isDeleted(job) ? removed : kept).push(job);
  return { kept, removed };
}

/**
 * Leave out of a finished build the rows whose cards the user deleted while it
 * ran. Role groups point at rows by position, so they are renumbered. `usable`
 * is false when the build cannot simply drop them: a row also stands for
 * postings the user did not delete, or nothing is left. It is then built again.
 */
export function dropDeletedFromBuild(rows, bucketTree, deletedKeys) {
  const { kept, removed } = splitBoardDeletedJobs(rows, deletedKeys);
  if (removed.length === 0) return { rows, bucketTree, removed, usable: true };
  const isDeleted = createBoardDeletedMatcher(deletedKeys);
  const partly = removed.some(job => [job, ...(Array.isArray(job?.postingVariants) ? job.postingVariants : [])]
    // A variant never carries the row's own listing key.
    .some(posting => !isDeleted(posting === job ? { ...job, postingVariants: undefined }
      : { ...job, listingStreamKey: undefined, url: undefined, googleCardUrl: undefined, ...posting, postingVariants: undefined })));
  if (partly || kept.length === 0) return { rows, bucketTree, removed, usable: false };
  const keptSet = new Set(kept);
  const positions = new Map();
  rows.forEach((job, index) => { if (keptSet.has(job)) positions.set(index, positions.size); });
  const roles = bucketTree.roles
    .map(role => ({ ...role, jobIndices: role.jobIndices.filter(index => positions.has(index)).map(index => positions.get(index)) }))
    .filter(role => role.jobIndices.length > 0);
  return { rows: kept, bucketTree: { ...bucketTree, roles }, removed, usable: true };
}
