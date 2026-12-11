import { assert, buildJobScoringRequestParts } from '../test-dependencies.js';
import { __scoreRowsOnCareerRecordForReplay } from '../../shared/electron/ipc/jobs/scoring.js';
import { clearClaudeUsageLimit, reportClaudeUsageLimit } from '../../shared/electron/ipc/claudePause.js';

export default [
  {
    name: 'job scoring uses smaller batches only while Claude usage is limited',
    run: async () => {
      const jobs = Array.from({ length: 6 }, (_, index) => ({
        title: `Engineer ${index}`,
        company: `Company ${index}`,
        location: 'Remote',
        description: `Distinct role description ${index}`,
      }));
      let itemCount = null;
      reportClaudeUsageLimit({ resetsAt: Date.now() + 60_000, task: 'job-scoring' });
      try {
        await __scoreRowsOnCareerRecordForReplay({
          jobs,
          careerSnapshotId: 'offload-batch-test',
          nodeId: 'offload-batch-test',
          readPinned: async () => ({ profile: { workHistory: [] }, careerData: 'Career evidence', pinned: null }),
          callScore: async (_prompt, options) => {
            itemCount = options.hints.itemCount;
            throw new Error('stop-after-batch-size-check');
          },
          runGapReview: async () => {},
        });
      } catch (error) {
        assert(error.message === 'stop-after-batch-size-check', 'the scoring stub stops after observing the first batch');
      } finally {
        clearClaudeUsageLimit();
      }
      assert(itemCount === 5, `DeepSeek fallback should receive at most five scoring rows, got ${itemCount}`);
      return { fallbackBatchSize: itemCount };
    },
  },
  {
    name: 'job scoring cache: single-batch runs merge the rubric into one prompt',
    run: () => {
      const cachedPrefix = 'SCORING RUBRIC\nCANDIDATE EVIDENCE';
      const dynamicPrompt = 'JOBS TO SCORE: [{"index":0}]';
      const parts = buildJobScoringRequestParts(dynamicPrompt, cachedPrefix, 1);
      assert(parts.cachedPrefix === null,
        'one top-level batch has no separately reusable prefix');
      assert(parts.prompt === `${cachedPrefix}\n\n${dynamicPrompt}`,
        'one-batch request preserves the complete rubric, evidence, and jobs payload in order');
      return { cached: false };
    },
  },
  {
    name: 'job scoring cache: repeated top-level batches keep the reusable prefix separate',
    run: () => {
      const cachedPrefix = 'SCORING RUBRIC\nCANDIDATE EVIDENCE';
      const dynamicPrompt = 'JOBS TO SCORE: [{"index":0}]';
      const parts = buildJobScoringRequestParts(dynamicPrompt, cachedPrefix, 2);
      assert(parts.prompt === dynamicPrompt && parts.cachedPrefix === cachedPrefix,
        'two top-level batches retain the separate reusable prefix');

      const noBatchParts = buildJobScoringRequestParts(dynamicPrompt, cachedPrefix, Number.NaN);
      assert(noBatchParts.cachedPrefix === null && noBatchParts.prompt === `${cachedPrefix}\n\n${dynamicPrompt}`,
        'zero/invalid batch counts cannot create a prefix-only split');
      const noPrefixParts = buildJobScoringRequestParts(dynamicPrompt, '', 2);
      assert(noPrefixParts.cachedPrefix === null && noPrefixParts.prompt === dynamicPrompt,
        'an empty prefix leaves the dynamic prompt unchanged');
      return { cached: true };
    },
  },
];
