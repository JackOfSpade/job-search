// How a Solve window reads each browser-backed job source.
import { ZIPRECRUITER_EXTRACTOR, GLASSDOOR_EXTRACTOR, GOOGLE_JOBS_EXTRACTOR } from '../../extractors/jobs.js';

// A Solve window has to use the same list extractor and description-evidence
// path as its ordinary browser scrape.  Omitting a browser source here makes
// authWindows treat any substantial page body as a cleared challenge and close
// immediately, without collecting a single row.  Google was omitted when the
// description-first resolver was added for Glassdoor/ZipRecruiter, which is why
// a Google Jobs Solve on an already-clean result page closed as `body-text`.
export const JOB_SOURCE_RESOLVE_CONFIG = Object.freeze({
  google: Object.freeze({
    extractorJS: GOOGLE_JOBS_EXTRACTOR,
    requiresDescriptionEnrichment: true,
  }),
  ziprecruiter: Object.freeze({
    extractorJS: ZIPRECRUITER_EXTRACTOR,
    requiresDescriptionEnrichment: true,
  }),
  glassdoor: Object.freeze({
    extractorJS: GLASSDOOR_EXTRACTOR,
    requiresDescriptionEnrichment: true,
  }),
});

/**
 * Resolve-window capabilities for a browser-backed job source.  Kept pure so
 * the Google resolver wiring is regression-tested without opening Chrome.
 */
export function getJobSourceResolveConfig(sourceId) {
  return JOB_SOURCE_RESOLVE_CONFIG[String(sourceId || '').toLowerCase()] || null;
}
