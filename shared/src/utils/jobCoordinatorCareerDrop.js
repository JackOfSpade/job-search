/**
 * One drop onto a Job Search Coordinator: every file in that one gesture
 * (Finder, canvas documents, or "Choose files") becomes the whole career data.
 * A later drop replaces it; it never adds to it. Pure, so the rule is tested
 * apart from the card (apps/job-search/src/nodes/jobcoordinator/useCoordinatorCareer.js).
 */
import { isCareerTextFileName } from './careerTextFiles.js';
import { isAppBundlePathOrName } from './hubNodeDrop.js';
import {
  careerChangeRefusal,
  careerDropReplacementRecord,
  COORDINATOR_CAREER_REPLACED_LIMIT,
} from './jobCoordinatorCareer.js';

const fileNameOf = path => (typeof path === 'string' ? path.split(/[\\/]/).pop() || '' : '');

/**
 * What to do with one drop.
 *   refuse-locked  the card is locked
 *   refuse-text    a file in the drop is not .txt/.md (the whole drop is refused; the career data stays)
 *   hold           a search holds the career data: save it as `career.pendingReplacement`
 *   replace        compile these files as the new career data now
 */
export function planCoordinatorCareerDrop({ data, paths, names = [], sourceNodeIds = [], isRunning = false, hasSavedRun = false }) {
  if (data?.locked) return { action: 'refuse-locked', refused: [], replacement: null };
  const valid = [];
  const refused = [];
  (Array.isArray(paths) ? paths : []).forEach((path, index) => {
    if (!path) return;
    const name = names[index] || fileNameOf(path);
    if (isAppBundlePathOrName(name) || isAppBundlePathOrName(path) || !isCareerTextFileName(path)) refused.push(name || path);
    else if (!valid.includes(path)) valid.push(path);
  });
  if (refused.length > 0 || valid.length === 0) return { action: 'refuse-text', refused, replacement: null };
  // A file dragged from a canvas document remembers that document, so the source follows it.
  const nodeIdOf = new Map((paths || []).map((path, index) => [path, sourceNodeIds[index] || null]));
  const replacement = {
    filePaths: valid,
    fileNames: valid.map(fileNameOf),
    sources: valid.map(filePath => ({ filePath, nodeId: nodeIdOf.get(filePath) || null })),
  };
  const held = !!careerChangeRefusal({ data, isRunning, hasSavedRun }) && !!data?.career;
  return { action: held ? 'hold' : 'replace', refused: [], replacement };
}

/** The career record a held drop is saved in; it replaces any drop held before it. */
export function holdCareerReplacementPatch(data, replacement, at = Date.now()) {
  if (!data?.career) return null;
  return { career: { ...data.career, pendingReplacement: { at, ...replacement } } };
}

/**
 * The Coordinator patch that makes one drop the whole career data. The replaced
 * record is listed in `careerReplaced`; its snapshot stays in the career store.
 */
export function buildCareerReplacementPatch(data, replacement, { generation, compilation, trigger = 'drop', at = Date.now() }) {
  const previous = data?.career || null;
  const record = careerDropReplacementRecord(previous, at);
  const replacedList = Array.isArray(data?.careerReplaced) ? data.careerReplaced : [];
  return {
    career: {
      status: 'compiling', source: 'drop', sourceMemberId: null, generation, compilation,
      filePaths: [...replacement.filePaths], fileNames: replacement.filePaths.map(fileNameOf),
      sources: replacement.sources.map(source => ({ filePath: source.filePath, nodeId: source.nodeId || null })),
      error: null, at,
      ...(previous ? { lastChange: { at, trigger, reasons: ['replaced-by-drop'] } } : {}),
    },
    ...(record ? { careerReplaced: [...replacedList, record].slice(-COORDINATOR_CAREER_REPLACED_LIMIT) } : {}),
  };
}
