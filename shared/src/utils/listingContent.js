// What a listing SAYS, as text that changes only when the listing does. Both
// sides of the stream use it: the Search side to tell an unchanged row from an
// update, the Board side to tell whether a listing must be judged again. Left
// out on purpose: anything that changes on its own ("2 days ago") or that our
// own steps stamp on a row (title-screen verdicts, applied checks), which
// would otherwise cost a second scoring of the same listing.
const FIELDS = ['title', 'company', 'location', 'salary', 'employmentType', 'description', 'snippet', 'url', 'applyUrl', 'employerUrl'];

const text = value => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');

export function listingContentText(job) {
  if (!job || typeof job !== 'object') return '';
  return JSON.stringify([
    ...FIELDS.map(field => text(job[field])),
    text(job.officialPosting?.contentHash),
    !!job.boardClosed,
    text(job.listingLiveness?.verdict),
  ]);
}

/** True when a listing carries any description text. */
export function listingHasText(job) {
  const hasContent = value => typeof value === 'string' && /\S/u.test(value);
  return hasContent(job?.description) || hasContent(job?.snippet);
}
