import { assert } from './testHelpers.js';
import {
  approveCareerImportCompilation,
  beginCareerImportCompilation,
} from '../../shared/src/utils/jobCareerCompilationReceipt.js';
import { classifyJobBoardSourceAdmission } from '../../shared/src/utils/jobBoardSourceAdmission.js';

const SNAPSHOT_ID = 'a'.repeat(64);
const OTHER_SNAPSHOT_ID = 'b'.repeat(64);
const GENERATION = 'career-import:hub-saved-analysis:one';
const HUB_ID = 'hub-saved-analysis';

// A real consumed-career-import hub: an approved snapshot for this generation
// whose Board import capability was already spent by a cancelled Board run, so
// the only fresh-import escape the classifier can offer is a destructive Clear.
function buildConsumedHub(overrides = {}) {
  const compiling = beginCareerImportCompilation({
    generation: GENERATION,
    attemptId: 'attempt-one',
  });
  const approved = approveCareerImportCompilation(compiling, {
    generation: GENERATION,
    attemptId: 'attempt-one',
    careerSnapshotId: SNAPSHOT_ID,
  });
  return {
    id: HUB_ID,
    type: 'jobhub',
    data: {
      hubState: 'empty',
      careerSnapshotId: SNAPSHOT_ID,
      careerImportGeneration: GENERATION,
      careerImportCompilation: approved,
      careerImportFreshCapability: null,
      careerImportConsumption: {
        capability: GENERATION,
        generation: GENERATION,
        origin: 'job-board',
        boardRunId: 'board-run-one',
        admissionVersion: 2,
      },
      resumeProfile: { targetTitles: ['Reliability Engineer'] },
      ...overrides,
    },
  };
}

const SAVED_ENTRY = { careerSnapshotId: SNAPSHOT_ID, jobCount: 4213 };

export default [
  {
    name: 'the saved-analysis fixture hub really classifies as fresh-import-requires-clear',
    run() {
      const hub = buildConsumedHub();
      const admission = classifyJobBoardSourceAdmission(hub);
      assert(admission.kind === 'fresh-import-requires-clear',
        `fixture must prove the deadlock admission, got ${admission.kind}`);
      assert(typeof admission.reason === 'string' && admission.reason.length > 0,
        'the deadlock admission carries the Clear-and-import reason');
      assert(hub.data.hubState === 'empty' && !hub.data.manualAiResume,
        'fixture is the empty, cancelled hub shape');
      return { kind: admission.kind };
    },
  },
];
