// Handlers shared window code can name that only the Job Search has.
import { addAppModule } from '../../../shared/electron/appModules.js';
import { registerOtherAppHandlers } from '../../../shared/electron/ipc/otherAppHandlers.js';

addAppModule({
  name: 'job-search-refusals',
  register: () => registerOtherAppHandlers([
    'finalize-displayed-job-history', 'record-resolve-merge', 'resolve-job-source', 'resume-job-source', 'search-jobs',
    'search-jobs-single-source', 'send-search-listings',
  ], 'Job Search'),
});
