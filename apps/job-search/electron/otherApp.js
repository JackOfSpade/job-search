// Handlers shared window code can name that only the Job Board has.
import { addAppModule } from '../../../shared/electron/appModules.js';
import { registerOtherAppHandlers } from '../../../shared/electron/ipc/otherAppHandlers.js';

addAppModule({
  name: 'job-board-refusals',
  register: () => registerOtherAppHandlers([
    'append-jobs-history', 'bucket-jobs', 'check-application-generation-gate', 'check-application-session-due',
    'claude-application:ensure',
    'claude-application:retry', 'claude-application:status', 'delete-local-application-output',
    'discard-application', 'discard-local-application', 'discover-local-applications',
    'find-saved-application-links', 'get-local-application-handoff',
    'get-local-application-status', 'import-local-application', 'open-local-application-folder',
    'open-local-application-output', 'queue-local-application', 'save-application',
    'submit-local-application-handoff', 'update-local-application-draft', 'watch-application-bundles',
  ], 'Job Board'),
});
