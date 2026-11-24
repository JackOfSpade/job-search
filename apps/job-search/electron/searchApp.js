// What the Job Search app adds to the shared core: searching job sites and
// writing what it reads to the saved streams.
import { addAppModule } from '../../../shared/electron/appModules.js';
import { registerSearchHandlers } from './ipc/jobs/searchHandlers.js';
import { registerSavedJobHandlers } from './ipc/jobs/savedJobHandlers.js';
import { registerRecoveryHandlers } from './ipc/jobs/recoveryHandlers.js';
import { fetchHttpSources } from './ipc/jobs/collection.js';
import { retryIndeedJobDescriptions } from './extractors/indeedBrowser.js';
import { followGoogleApplyRedirects } from './ipc/browser/manualScraper.js';

addAppModule({
  name: 'job-search',
  jobHandlerGroups: [registerSavedJobHandlers, registerSearchHandlers, registerRecoveryHandlers],
  jobHandlerDefaults: { fetchHttpSources, retryIndeedJobDescriptions, retryGoogleApplyLinks: followGoogleApplyRedirects },
});
