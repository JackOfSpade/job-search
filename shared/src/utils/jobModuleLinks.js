// Job Search modules live in the Job Search app and Job Boards in the Job
// Board app. Each app shows a simple box for every module that lives in the
// other one, so the two can still be connected on a canvas. A box is not the
// module: it has no controls and holds only what the other app published
// about it. It keeps the module's own id, so a connection drawn to the box is
// a connection to that module.

export const JOB_SEARCH_LINK_TYPE = 'jobhublink';
export const JOB_BOARD_LINK_TYPE = 'jobboardlink';
export const JOB_MODULE_LINK_TYPES = Object.freeze([JOB_SEARCH_LINK_TYPE, JOB_BOARD_LINK_TYPE]);

/** A Job Search, whether the real module or the box standing for one in the other app. */
export function isJobSearchModuleNode(node) {
  return node?.type === 'jobhub' || node?.type === JOB_SEARCH_LINK_TYPE;
}

/** A Job Board, whether the real module or the box standing for one in the other app. */
export function isJobBoardModuleNode(node) {
  return node?.type === 'jobboard' || node?.type === JOB_BOARD_LINK_TYPE;
}

export function isJobModuleLinkNode(node) {
  return JOB_MODULE_LINK_TYPES.includes(node?.type);
}

// What a Job Board needs to know about a Job Search to judge its listings and
// label it. Copied onto the box, never the search's results or career text.
export const JOB_SEARCH_LINK_FIELDS = Object.freeze([
  'preferredLocation', 'canonicalLocation', 'searchLocation', 'locationSnapshot',
  // Legacy: saved Searches may still hold remote residences, which the Board
  // fingerprint folds in. Copied verbatim so linked-box fingerprints stay equal.
  'remoteResidences',
  'resolvedRoles', 'pinnedTitles', 'jobPreferences', 'searchBriefPlan', 'careerSnapshotId',
]);

/** The box a Job Board app shows for a Job Search that lives in the Job Search app. */
export function jobSearchLinkNode(searchNode) {
  const data = searchNode?.data || {};
  const picked = {};
  for (const field of JOB_SEARCH_LINK_FIELDS) if (data[field] !== undefined) picked[field] = data[field];
  return {
    id: searchNode.id,
    type: JOB_SEARCH_LINK_TYPE,
    position: { x: Number(searchNode.position?.x) || 0, y: Number(searchNode.position?.y) || 0 },
    data: { ...picked, linkedModuleType: 'jobhub', linkedApp: 'job-search' },
  };
}

/** The box a Job Search app shows for a Job Board that lives in the Job Board app. */
export function jobBoardLinkNode(boardNode) {
  return {
    id: boardNode.id,
    type: JOB_BOARD_LINK_TYPE,
    position: { x: Number(boardNode.position?.x) || 0, y: Number(boardNode.position?.y) || 0 },
    data: { linkedModuleType: 'jobboard', linkedApp: 'job-board' },
  };
}

/** The words on a box: the module's name and where it really lives. */
export function jobModuleLinkLabel(node) {
  const data = node?.data || {};
  if (node?.type === JOB_BOARD_LINK_TYPE) return { title: 'Job Board', where: 'In the Job Board app' };
  const roles = Array.isArray(data.resolvedRoles) && data.resolvedRoles.length > 0 ? data.resolvedRoles
    : Array.isArray(data.pinnedTitles) ? data.pinnedTitles : [];
  const role = typeof roles[0] === 'string' ? roles[0].trim() : '';
  const location = String(data.preferredLocation || data.canonicalLocation || '').trim();
  return { title: [role, location].filter(Boolean).join(' · ') || 'Job Search', where: 'In the Job Search app' };
}
