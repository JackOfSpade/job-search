// What the Job Board app adds to the shared core: taking listings from the saved
// streams, scoring and combining them, and building application bundles.
import electronPkg from 'electron';
import path from 'node:path';
import { addAppModule } from '../../../shared/electron/appModules.js';
import { appHas } from '../../../shared/electron/appRole.js';
import { logger } from '../../../shared/electron/logger.js';
import { handleSafe } from '../../../shared/electron/ipc/ipcUtils.js';
import { reportClaudeUsageLimit, waitForClaudeUsage } from '../../../shared/electron/ipc/claudePause.js';
import { registerBoardHandlers } from './ipc/jobs/boardHandlers.js';
import { registerBoardIntakeHandlers } from './ipc/jobs/boardIntakeHandlers.js';
import { resolveCompensationCareerInputs } from './ipc/jobs/compensationResearch.js';
import { registerJobApplicationHandlers } from './ipc/jobApplication.js';
import { getLocalApplicationHandoff, registerLocalAiApplicationHandlers, submitLocalApplicationHandoff, stopLocalApplicationJob, subscribeLocalApplicationDiscards } from './ipc/localAiApplication.js';
import { createClaudeApplicationRunner, registerClaudeApplicationRunnerHandlers } from './ipc/claudeApplicationRunner.js';
import { registerApplicationGenerationGateHandlers } from './ipc/applicationGenerationGate.js';
import { registerApplicationBundleWatchHandlers } from './ipc/applicationBundleWatch.js';
import { startApplicationSyncServer, stopApplicationSyncServer } from './ipc/applicationSync.js';
import { assertDesignSystemIntact } from './ipc/resumeHtml.js';

const { app, BrowserWindow } = electronPkg;
let claudeApplicationRunner;

function startClaudeApplicationRunner() {
  if (!appHas('jobBoard')) return;
  try {
    const claudeRunnerRoot = path.join(app.getPath('userData'), 'claude-application-runner');
    let claudeRunnerNotify = () => {};
    claudeApplicationRunner = createClaudeApplicationRunner({
      usage: { report: reportClaudeUsageLimit, wait: waitForClaudeUsage },
      api: {
        getHandoff: getLocalApplicationHandoff,
        submitHandoff: submitLocalApplicationHandoff,
        stopHandoff: stopLocalApplicationJob,
        subscribeDiscards: subscribeLocalApplicationDiscards,
      },
      stateFile: path.join(claudeRunnerRoot, 'state.json'),
      workspaceDir: path.join(claudeRunnerRoot, 'workspace'),
      logger,
      notify: state => claudeRunnerNotify(state),
    });
    claudeRunnerNotify = registerClaudeApplicationRunnerHandlers({
      handleSafe,
      runner: claudeApplicationRunner,
      getAllWindows: () => BrowserWindow.getAllWindows(),
    });
    claudeApplicationRunner.load().catch(error => logger.warn(`[main] Claude application runner state failed to load: ${error?.message || error}`));
  } catch (error) {
    logger.error(`[main] Claude application runner failed to start: ${error?.message || error}`);
  }
}

addAppModule({
  name: 'job-board',
  jobHandlerGroups: [registerBoardHandlers, registerBoardIntakeHandlers],
  jobHandlerDefaults: { resolveCompensationCareerInputs },
  register() {
    registerJobApplicationHandlers();
    registerLocalAiApplicationHandlers();
    startClaudeApplicationRunner();
    registerApplicationGenerationGateHandlers();
    registerApplicationBundleWatchHandlers();
    if (appHas('jobBoard')) startApplicationSyncServer().catch((err) => logger.warn(`[main] Application sync service failed to start: ${err?.message || err}`));
    // Startup assertion for the résumé design-system coupling surface (design
    // doc §9). Job Application Design System/ is owned by an external design source and replaced
    // wholesale from time to time; this never throws or blocks startup — its
    // only job is to log "a reconnect is needed" instead of letting the app
    // silently generate résumés/cover letters against a stale contract.
    Promise.resolve(assertDesignSystemIntact()).catch((err) => {
      logger.warn(`[main] assertDesignSystemIntact() rejected unexpectedly (should be impossible — it must log and return, not throw): ${err?.message || err}`);
    });
  },
  stop: () => stopApplicationSyncServer(),
  shutdown: async () => { if (claudeApplicationRunner) await claudeApplicationRunner.shutdown(); },
});
