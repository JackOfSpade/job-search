// What the Job Search app adds to the shared core: searching job sites and
// writing what it reads to the saved streams.
import { addAppModule } from '../../../shared/electron/appModules.js';
import { registerSearchHandlers } from './ipc/jobs/searchHandlers.js';
import { registerSavedJobHandlers } from './ipc/jobs/savedJobHandlers.js';
import { registerRecoveryHandlers } from './ipc/jobs/recoveryHandlers.js';
import { registerJobCoordinatorRegistryHandlers } from '../../../shared/electron/ipc/jobCoordinatorRegistry.js';
import { fetchHttpSources } from './ipc/jobs/collection.js';
import { retryIndeedJobDescriptions } from './extractors/indeedBrowser.js';
import { followGoogleApplyRedirects } from './ipc/browser/manualScraper.js';

addAppModule({
  name: 'job-search',
  // The Coordinator registry channel is inert until a renderer publishes to it, which
  // only a gated Coordinator does.
  jobHandlerGroups: [registerSavedJobHandlers, registerSearchHandlers, registerRecoveryHandlers, ctx => registerJobCoordinatorRegistryHandlers(ctx.handleSafe)],
  jobHandlerDefaults: { fetchHttpSources, retryIndeedJobDescriptions, retryGoogleApplyLinks: followGoogleApplyRedirects },
});
