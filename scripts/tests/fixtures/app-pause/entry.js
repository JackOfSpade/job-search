// One bundle holding the pause control and the flow it reads, so a render test
// can switch the app-wide pause on in the same module graph the control uses.
export { ClaudePauseControl, JobRunStatusDock } from '../../../../shared/src/components/ClaudeRunStatus.jsx';
export { __resetClaudePauseFlowsForTests, setClaudePauseAppWide, syncAppPauseFromAppProcess } from '../../../../shared/src/utils/claudePauseFlow.js';
export { __resetJobRunStatusForTests } from '../../../../shared/src/utils/jobRunStatusStore.js';
