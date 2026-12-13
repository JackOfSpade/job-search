import { assert } from './testHelpers.js';
import { w4Jobs } from '../test-dependencies.js';

const { completedJobSourceIds, listWalkStoppedByPageError } = w4Jobs;

const complete = (stopReasons) => {
  const data = { stopReasons };
  return completedJobSourceIds({
    activeSourceIds: ['dice', 'indeed'],
    sourceStatuses: { dice: 'done', indeed: 'done' },
    pageErrorSourceIds: listWalkStoppedByPageError(data) ? ['dice'] : [],
  });
};

export default [
  {
    name: 'dice page-error stop is excluded from completedSourceIds',
    run: () => {
      for (const reasons of [['page-error'], new Set(['empty-page', 'page-error']), [{ page: 2, stopReason: 'page-error' }]]) {
        const out = complete(reasons);
        assert(out.join(',') === 'indeed', `page-error must drop dice, got ${out.join(',')}`);
      }
    },
  },
  {
    name: 'dice truncated only by a configured limit stays completed',
    run: () => {
      for (const reason of ['jobs-per-platform', 'auto-jobs-per-platform', 'pages-per-platform', 'page-ceiling', 'provider-total', 'empty-page', 'short-page']) {
        const out = complete([reason]);
        assert(out.join(',') === 'dice,indeed', `${reason} must stay completed, got ${out.join(',')}`);
      }
    },
  },
];
