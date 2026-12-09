// Dice's list API only returns a short teaser for each listing (~500 chars of
// company boilerplate).  A scoring pass that runs without a fresh search (for
// example the Job Board's "resume scoring" of saved jobs) never passes through
// the search pipeline's enrichDiceDescriptions step, so the scorer and its
// evidence validator have no requirement text to cite.  This module refreshes
// only those teaser rows before scoring, without dropping or reordering any
// row: closed listings that the enricher omits keep their original row.
export const DICE_TEASER_MAX_CHARS = 600;

const textLength = value => String(value || '').length;

const rowTextLength = row => Math.max(textLength(row?.description), textLength(row?.snippet));

export function isDiceTeaserRow(job) {
  if (!job || typeof job !== 'object' || job.source !== 'dice') return false;
  if (!String(job.url || '').trim()) return false;
  return rowTextLength(job) <= DICE_TEASER_MAX_CHARS;
}

/**
 * True when a Dice row already holds more text than a list summary can: its
 * detail page was read by an earlier pass, so reading it again gains nothing.
 */
export function hasDiceDetailText(job) {
  return !!job && typeof job === 'object' && job.source === 'dice' && rowTextLength(job) > DICE_TEASER_MAX_CHARS;
}

/**
 * Which kept Dice rows a search pass still has to read. `early` is what this
 * run already read (`byUrl`) or found closed (`closedUrls`); a row holding its
 * full text from an earlier attempt of the run is not read again, as for
 * LinkedIn. A resumed run brings back every saved Dice row: on 2026-12-08 one
 * Resume fetched 4,159 detail pages, 12 of which gave anything new.
 */
export function diceRowsToRead(rows, early = null) {
  const unread = (Array.isArray(rows) ? rows : []).filter(job => !early?.byUrl?.has(job?.url) && !early?.closedUrls?.has(job?.url));
  const toRead = unread.filter(job => !hasDiceDetailText(job));
  return { toRead, alreadyFull: unread.length - toRead.length };
}

export async function refreshDiceTeaserRows(jobs, { enrich, signal } = {}) {
  const input = Array.isArray(jobs) ? jobs : [];
  const untouched = { jobs: [...input], attempted: 0, lengthened: 0 };
  if (signal?.aborted || typeof enrich !== 'function') return untouched;
  const teaserRows = input.filter(isDiceTeaserRow);
  if (teaserRows.length === 0) return untouched;

  let enrichedRows;
  try {
    enrichedRows = await enrich(teaserRows, signal);
  } catch {
    enrichedRows = null;
  }
  if (!Array.isArray(enrichedRows)) {
    return { jobs: [...input], attempted: teaserRows.length, lengthened: 0 };
  }

  const byUrl = new Map();
  for (const row of enrichedRows) {
    if (!row || typeof row !== 'object') continue;
    const key = String(row.url || '').trim();
    if (key) byUrl.set(key, row);
  }

  let lengthened = 0;
  const refreshed = input.map(job => {
    if (!isDiceTeaserRow(job)) return job;
    const enriched = byUrl.get(String(job.url || '').trim());
    if (!enriched) return job;
    const enrichedDescription = String(enriched.description || '');
    const enrichedSnippet = String(enriched.snippet || '');
    // When only one of the two enriched fields is present, use it for both so
    // the replacement never loses the freshly fetched requirement text.
    const description = enrichedDescription || enrichedSnippet;
    const snippet = enrichedSnippet || enrichedDescription;
    if (Math.max(description.length, snippet.length) <= rowTextLength(job)) return job;
    lengthened += 1;
    return { ...job, description, snippet };
  });
  return { jobs: refreshed, attempted: teaserRows.length, lengthened };
}
