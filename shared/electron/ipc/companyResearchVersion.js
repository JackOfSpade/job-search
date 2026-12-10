// Bumped whenever company research answers mean something different (v2, 2026-11-08:
// research must identify the organization that posted the job before answering, so a
// same-name company can no longer confirm a recruiter's rule). Board cards carrying an
// older version are researched again instead of being reused. Kept dependency-free so
// renderer code can import it without pulling main-process modules into its bundle.
export const COMPANY_RESEARCH_VERSION = 2;

// A researched company answer changes slowly, so it is kept two weeks: the host's
// company-research cache and a Board's saved research removals expire on this one value.
export const RESEARCH_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * A finished company-research verdict that may still stand in for asking again:
 * current research version and evaluated within RESEARCH_CACHE_TTL_MS. A missing or
 * unparsable evaluatedAt counts as expired.
 */
export function companyResearchStillCurrent(assessment, now = Date.now()) {
  if (!assessment || assessment.companyResearchPending || assessment.companyResearchVersion !== COMPANY_RESEARCH_VERSION) return false;
  const at = Date.parse(assessment.evaluatedAt);
  return Number.isFinite(at) && now - at < RESEARCH_CACHE_TTL_MS;
}
