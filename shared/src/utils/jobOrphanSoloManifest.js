/**
 * A saved run that a single Job Search started on its own (owner a Job Search card, no frozen
 * members). Scraping now starts only from a Job Search Coordinator, so such a run can never be
 * continued against a job site again: nothing may contact a provider for it. The two things a
 * person can still do are local: finish it with the listings it already saved, or discard it.
 * Neither is ever taken automatically.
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
 * The one local action offered for an orphan run: finish with the saved listings when it
 * holds any, otherwise discard it. (Discard is always offered beside the finish.)
 */
export function orphanSoloManifestAction(offer) {
  const saved = Math.max(0, Number(offer?.gatheredCount) || 0);
  return { kind: saved > 0 ? 'finish-with-saved' : 'discard', savedListings: saved };
}

/** What a hub that has an orphan run says about it, in one sentence. */
export function orphanSoloManifestMessage(offer) {
  const action = orphanSoloManifestAction(offer);
  return action.kind === 'finish-with-saved'
    ? `An earlier search saved ${action.savedListings} listing${action.savedListings === 1 ? '' : 's'}. Searches now start from a Job Search Coordinator, so it cannot continue scraping. You can finish with the saved listings or discard it.`
    : 'An earlier search left a checkpoint with no listings. Searches now start from a Job Search Coordinator, so it cannot continue. You can discard it.';
}
