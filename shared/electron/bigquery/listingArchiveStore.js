/**
 * BigQuery side of the listing archive (the archive itself — its local index
 * and the reuse of past-date results — belongs to the Coordinator work).
 *
 * An archive key names one search: platform + query + location + search
 * filters, normalized and hashed. Three record kinds:
 *   coverage  a date range of that search that a run fully covered
 *   cards     results-page card data seen for that search
 *   details   a listing's detail (description) text, one row per distinct text
 *
 * Writes are outbox rows (no network, never throw, no-op when the mirror is
 * off). Reads are batch queries against the permanent copy and see rows once
 * the outbox has flushed (minutes), so a run's own hot path should read the
 * local archive and use these for history beyond local retention.
 */
import crypto from 'node:crypto';
import { buildBigQueryRow, enqueueBigQueryRows, isBigQueryOutboxConfigured, stableStringify } from './bigQueryOutbox.js';
import { getBigQueryClient } from './bigQueryClient.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value) => {
  if (typeof value === 'string' && ISO_DAY.test(value)) return value;
  const time = value instanceof Date ? value.getTime() : Date.parse(value ?? '') || Number(value);
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString().slice(0, 10) : null;
};
const text = value => (value === undefined || value === null || value === '' ? null : String(value));
const norm = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Filters with empty values dropped and keys sorted, so equal searches compare equal. */
export function normalizeArchiveFilters(filters) {
  if (!filters || typeof filters !== 'object') return {};
  const out = {};
  for (const key of Object.keys(filters).sort()) {
    const value = filters[key];
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue;
    out[key] = Array.isArray(value) ? [...value].map(String).sort() : value;
  }
  return out;
}

export function listingArchiveSearch({ platform, query, location, filters } = {}) {
  const search = { platform: norm(platform), query: norm(query), location: norm(location), filters: normalizeArchiveFilters(filters) };
  if (!search.platform) throw new Error('A listing archive search needs a platform.');
  return search;
}

/** Stable 32-hex id of one search (platform, query, location, filters). */
export function listingArchiveKey(search) {
  const normal = listingArchiveSearch(search);
  return crypto.createHash('sha256').update(stableStringify(normal)).digest('hex').slice(0, 32);
}

const filtersHash = filters => crypto.createHash('sha256').update(stableStringify(filters)).digest('hex').slice(0, 16);

/**
 * Record that a run fully covered [coveredFrom, coveredTo] (inclusive ISO
 * days) of a search. `complete: false` records a partial pass.
 */
export function recordListingArchiveCoverage({ platform, query, location, filters, coveredFrom, coveredTo, runId = null, cardCount = null, complete = true, extra = null } = {}) {
  if (!isBigQueryOutboxConfigured()) return 0;
  try {
    const search = listingArchiveSearch({ platform, query, location, filters });
    const archiveKey = listingArchiveKey(search);
    const from = day(coveredFrom);
    const to = day(coveredTo);
    if (!from || !to || from > to) throw new Error('Coverage needs coveredFrom <= coveredTo (ISO days).');
    return enqueueBigQueryRows('listing_archive_coverage', [buildBigQueryRow('listing_archive_coverage', {
      identity: { archiveKey, from, to, runId, complete: Boolean(complete) },
      columns: {
        archive_key: archiveKey, platform: search.platform, query: search.query || null, location: search.location || null,
        filters: search.filters, filters_hash: filtersHash(search.filters), covered_from: from, covered_to: to,
        run_id: text(runId), card_count: Number.isFinite(Number(cardCount)) && cardCount !== null ? Math.trunc(Number(cardCount)) : null,
        complete: Boolean(complete), payload: extra && typeof extra === 'object' ? extra : null,
      },
    })]);
  } catch { return 0; }
}

/**
 * Record results-page cards of a search. Each card: { listingKey, postedDate?,
 * page?, title?, company?, location?, url?, card (the full card object) }.
 * A card seen again with the same content on the same day is one row.
 */
export function recordListingArchiveCards({ platform, query, location, filters, runId = null, seenAt = Date.now(), cards = [] } = {}) {
  if (!isBigQueryOutboxConfigured()) return 0;
  try {
    const search = listingArchiveSearch({ platform, query, location, filters });
    const archiveKey = listingArchiveKey(search);
    const seenDate = day(seenAt);
    const rows = (Array.isArray(cards) ? cards : []).filter(card => card && text(card.listingKey)).map(card => buildBigQueryRow('listing_archive_cards', {
      identity: { archiveKey, listingKey: String(card.listingKey), seenDate, card: card.card ?? null },
      recordedAt: seenAt,
      columns: {
        archive_key: archiveKey, platform: search.platform, listing_key: String(card.listingKey),
        posted_date: day(card.postedDate), seen_date: seenDate, run_id: text(runId),
        page: Number.isInteger(card.page) ? card.page : null, title: text(card.title), company: text(card.company),
        location: text(card.location), url: text(card.url), card: card.card && typeof card.card === 'object' ? card.card : null,
      },
    }));
    return enqueueBigQueryRows('listing_archive_cards', rows);
  } catch { return 0; }
}

/** Record a listing's detail text; the same text for the same listing is one row. */
export function recordListingArchiveDetail({ platform, listingKey, detailText, fetchedAt = Date.now(), extra = null } = {}) {
  if (!isBigQueryOutboxConfigured()) return 0;
  try {
    const plat = norm(platform);
    const key = text(listingKey);
    const body = typeof detailText === 'string' ? detailText : '';
    if (!plat || !key || !body) return 0;
    const sha = crypto.createHash('sha256').update(body).digest('hex');
    return enqueueBigQueryRows('listing_archive_details', [buildBigQueryRow('listing_archive_details', {
      identity: { platform: plat, listingKey: key, sha },
      recordedAt: fetchedAt,
      columns: {
        platform: plat, listing_key: key, detail_sha256: sha, detail_text: body,
        fetched_at: new Date(Number(fetchedAt) || Date.parse(fetchedAt) || Date.now()).toISOString(),
        payload: extra && typeof extra === 'object' ? extra : null,
      },
    })]);
  } catch { return 0; }
}

// ---------------------------------------------------------------- reads (batch)

/** Covered ranges of a search that overlap [from, to], oldest first. */
export async function queryListingArchiveCoverage(search, { from = null, to = null, client = getBigQueryClient() } = {}) {
  const archiveKey = listingArchiveKey(search);
  const { rows } = await client.query({
    query: `SELECT archive_key, covered_from, covered_to, run_id, card_count, complete, recorded_at
      FROM ${client.tableRef('listing_archive_coverage_dedup')}
      WHERE archive_key = @archiveKey AND complete
        AND (@from IS NULL OR covered_to >= DATE(@from)) AND (@to IS NULL OR covered_from <= DATE(@to))
      ORDER BY covered_from, covered_to`,
    params: { archiveKey, from: day(from), to: day(to) },
    types: { from: 'STRING', to: 'STRING' },
  });
  return rows.map(row => ({ ...row, covered_from: row.covered_from?.value ?? row.covered_from, covered_to: row.covered_to?.value ?? row.covered_to }));
}

/** The newest card per listing of a search, optionally limited to a posted-date range. */
export async function queryListingArchiveCards(search, { postedFrom = null, postedTo = null, limit = 5000, client = getBigQueryClient() } = {}) {
  const archiveKey = listingArchiveKey(search);
  const { rows } = await client.query({
    query: `SELECT listing_key, posted_date, seen_date, title, company, location, url, TO_JSON_STRING(card) AS card
      FROM ${client.tableRef('listing_archive_cards')}
      WHERE archive_key = @archiveKey
        AND (@postedFrom IS NULL OR posted_date >= DATE(@postedFrom)) AND (@postedTo IS NULL OR posted_date <= DATE(@postedTo))
      QUALIFY ROW_NUMBER() OVER (PARTITION BY listing_key ORDER BY recorded_at DESC) = 1
      ORDER BY posted_date DESC LIMIT @limit`,
    params: { archiveKey, postedFrom: day(postedFrom), postedTo: day(postedTo), limit: Math.max(1, Math.min(100000, Math.trunc(limit))) },
    types: { postedFrom: 'STRING', postedTo: 'STRING' },
  });
  return rows.map(row => ({
    ...row,
    posted_date: row.posted_date?.value ?? row.posted_date,
    seen_date: row.seen_date?.value ?? row.seen_date,
    card: row.card ? JSON.parse(row.card) : null,
  }));
}

/** The newest detail text per listing key of a platform. */
export async function queryListingArchiveDetails(platform, listingKeys, { client = getBigQueryClient() } = {}) {
  const keys = [...new Set((Array.isArray(listingKeys) ? listingKeys : []).map(String))].slice(0, 10000);
  if (!keys.length) return [];
  const { rows } = await client.query({
    query: `SELECT listing_key, detail_text, detail_sha256, fetched_at
      FROM ${client.tableRef('listing_archive_details')}
      WHERE platform = @platform AND listing_key IN UNNEST(@keys)
      QUALIFY ROW_NUMBER() OVER (PARTITION BY listing_key ORDER BY fetched_at DESC) = 1`,
    params: { platform: norm(platform), keys },
  });
  return rows.map(row => ({ ...row, fetched_at: row.fetched_at?.value ?? row.fetched_at }));
}
