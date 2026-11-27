import { assert } from './testHelpers.js';
import { readFileSync } from 'node:fs';

const readSource = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');

// A Job Search card no longer starts a search at all: scraping starts only from a Job Search
// Coordinator (docs/coordinator-only-scraping-and-listing-archive.md). The Job Board only reads the
// saved stream. These tests pin what is left on the Search card.
export default [
  {
    name: 'a Job Search hands nothing to a Job Board, and starts nothing itself',
    run() {
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      assert(!search.includes('deferDirectSearchToBoard'), 'no start is deferred to a Board');
      assert(!search.includes('Run from Job Board') && !search.includes('runForJobBoard'), 'no "run it from the Board" toast survives');
      assert(search.includes('const connectedToJobBoard = useStore('), 'the connection is still known, for wording only');
      return { searchOwnsStart: true };
    },
  },
  {
    name: 'a Job Search run ends once its listings are sent: no preference check and no scoring on the Search side',
    run() {
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      const evaluateStart = search.indexOf('const evaluatePreferencesForRun = useCallback');
      const evaluate = search.slice(evaluateStart, search.indexOf('window.electronAPI.evaluateJobPreferences', evaluateStart));
      assert(evaluate.includes('return unevaluatedPreferenceResult(fallbackJobs);'),
        'preferences are not judged on the Search side');
      const scoreStart = search.indexOf('const runScoringAndSpawn = useCallback');
      const score = search.slice(scoreStart, search.indexOf('const compileCareerFiles = useCallback', scoreStart));
      assert(scoreStart >= 0, 'runScoringAndSpawn must exist');
      assert(/const scoreResult = \{\s+success: true, scoredJobs: \[\], collectionOnly: true/u.test(score),
        'the run ends with no scored rows of its own');
      assert(score.includes("listingsOnly: true, listingsSent: sentToBoard?.sent ?? null, resultDisposition: 'collection-only'"),
        'the finished run is recorded as listings only');
      const finish = search.slice(search.indexOf('const finishScoringAndSpawn = useCallback'), scoreStart);
      assert(finish.includes("listingsOnly || displayed.length > 0 ? 'completed' : 'failed',")
        && finish.includes("listingsOnly ? 'collection-only' : displayed.length > 0 ? 'populated' : 'incomplete',"),
        'a run with no rows of its own ends cleanly, not as incomplete');
      return { listingsOnly: true };
    },
  },
  {
    name: 'no legacy auto-start or stale re-scan copy survives on the card',
    run() {
      const search = readSource('../../apps/job-search/src/nodes/JobSearchNode.jsx');
      const autoStartAt = search.indexOf('Legacy file auto-start suppressed');
      assert(autoStartAt >= 0, 'the suppressed legacy file auto-start still logs why the persisted path did not start');
      const autoStartEnd = search.indexOf('const continueSavedJobsRescore = useCallback', autoStartAt);
      const autoStartEffect = search.slice(search.lastIndexOf('useEffect(() => {', autoStartAt), autoStartEnd);
      assert(!autoStartEffect.includes('startProcessing(') && !autoStartEffect.includes('runPipeline('),
        'a search never starts from a saved file path');
      assert(!search.includes('handleClearScrape') && !search.includes('canClearScrape'), 'Clear Scrape is gone from the card');
      return { autoStartRetired: true };
    },
  },
];
