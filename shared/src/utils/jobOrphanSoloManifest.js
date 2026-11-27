/**
 * A saved run that a single Job Search started on its own (owner a Job Search card, no frozen
 * members). Scraping now starts only from a Job Search Coordinator, so such a run can never be
 * continued against a job site again: nothing may contact a provider for it. The one thing a
 * person can do is local: discard it. It is never taken automatically.
 */

/** A peek result that is this card's own unfinished run with no Coordinator behind it. */
export function isOrphanSoloManifest(offer, hubId) {
  return offer?.found === true
    && offer.incomplete === true
    && !!hubId
    && offer.nodeId === hubId
    && typeof offer.runId === 'string' && offer.runId !== ''
    && offer.memberCount === 0;
}

/**
 * What a hub that has an orphan run says about it, in one sentence. Its saved listings stay on
 * disk; this card cannot finish them (a Coordinator-only path), so the one action offered is discard.
 */
export function orphanSoloManifestMessage(offer) {
  const saved = Math.max(0, Number(offer?.gatheredCount) || 0);
  return saved > 0
    ? `An earlier search saved ${saved} listing${saved === 1 ? '' : 's'}. Searches now start from a Job Search Coordinator, so it cannot continue. You can discard it.`
    : 'An earlier search left a checkpoint with no listings. Searches now start from a Job Search Coordinator, so it cannot continue. You can discard it.';
}
