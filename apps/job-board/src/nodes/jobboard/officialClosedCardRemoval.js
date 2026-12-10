import { jobCardOfficialPostingClosed } from '../../../../../shared/src/utils/jobCardFilters.js';

// Cards on this Board whose official posting is confirmed closed (jobCardOfficialPostingClosed).
// A locked card stays: deletion refuses it anyway.
export function officialClosedCardsToRemove(nodes, hubId) {
  if (!Array.isArray(nodes) || !hubId) return [];
  return nodes.filter(node => node?.type === 'jobcard' && node.data?.hubId === hubId
    && !node.data?.locked && jobCardOfficialPostingClosed(node.data));
}

export function officialClosedJobName(data = {}) {
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  const company = typeof data?.company === 'string' ? data.company.trim() : '';
  return title && company ? `${title} at ${company}` : title || company || 'A job';
}

export function officialClosedRemovalToast(cards) {
  const names = (Array.isArray(cards) ? cards : []).map(card => officialClosedJobName(card?.data));
  if (names.length === 0) return null;
  if (names.length === 1) {
    return { title: 'Job removed: official posting closed',
      description: `${names[0]} was removed from the Board because its official posting is closed.` };
  }
  return { title: `${names.length} jobs removed: official postings closed`,
    description: `Removed from the Board because their official postings are closed: ${names.join('; ')}.` };
}

export const MAX_OFFICIAL_CLOSED_REMOVALS = 200;

// The Board's record of what it removed and why. Bounded; newest last.
export function addOfficialClosedRemovals(saved, cards, at = new Date().toISOString()) {
  const prior = Array.isArray(saved) ? saved.filter(entry => entry && typeof entry === 'object') : [];
  const added = (Array.isArray(cards) ? cards : []).map(card => ({
    reason: 'official-posting-closed',
    title: typeof card?.data?.title === 'string' ? card.data.title.slice(0, 200) : '',
    company: typeof card?.data?.company === 'string' ? card.data.company.slice(0, 200) : '',
    source: typeof card?.data?.source === 'string' ? card.data.source.slice(0, 40) : '',
    ...(typeof card?.data?.officialPosting?.sourceUrl === 'string' ? { officialUrl: card.data.officialPosting.sourceUrl.slice(0, 500) } : {}),
    at,
  }));
  return [...prior, ...added].slice(-MAX_OFFICIAL_CLOSED_REMOVALS);
}
