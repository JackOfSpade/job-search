/**
 * Node types that run a job search and own its source cards, staging, stream
 * and recovery: a Job Search and a Job Search Coordinator. Code that used to
 * test `type === 'jobhub'` for those concerns tests this instead.
 */
export const JOB_SEARCH_RUN_OWNER_TYPES = Object.freeze(['jobhub', 'jobcoordinator']);

export function isJobSearchRunOwnerType(type) {
  return type === 'jobhub' || type === 'jobcoordinator';
}

export function isJobSearchRunOwnerNode(node) {
  return isJobSearchRunOwnerType(node?.type);
}
