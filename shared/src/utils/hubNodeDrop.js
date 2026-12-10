import { isCareerTextFileName } from './careerTextFiles.js';
import { getHubDropRejectLabel } from './hubDropEligibility.js';
import { jobBoardCareerDropVerdict } from './jobBoardCareerOverride.js';
import { coordinatorCareerDropVerdict, MEMBER_CAREER_DROP_REJECT_LABEL } from './jobCoordinatorCareer.js';

export function filePayloadFromDraggedNodes(nodes) {
  return (nodes || [])
    .filter(n => n?.type === 'document' && typeof n.data?.filePath === 'string' && n.data.filePath.trim())
    .map(n => ({
      nodeId: n.id,
      filePath: n.data.filePath,
      filename: n.data.filename || n.data.filePath.split(/[\\/]/).pop() || 'file',
    }));
}

// Display names are editable and native paths sometimes carry a harmless
// trailing separator/whitespace. Normalize only that suffix before checking
// the final extension; do not resolve or touch the filesystem here.
export function isAppBundlePathOrName(value) {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().replace(/[\\/]+$/, '');
  return /\.app$/i.test(normalized);
}

export function fileSupportedByHub(hubType, file) {
  // A DocumentNode display name is editable and may be stale. Treat an app
  // bundle as unsupported when either visible name OR actual path says .app;
  // accepting a disguised bundle here would bypass the same policy enforced by
  // Job Search's final admission filter.
  const names = [file?.filename, file?.filePath].filter(value => typeof value === 'string');
  // Career data is plain text only: the real path must be .txt or .md.
  // A Job Board's career override uses the identical career-text rule.
  if (hubType === 'jobhub' || hubType === 'jobboard' || hubType === 'interviewhelper' || hubType === 'jobcoordinator') {
    return !names.some(isAppBundlePathOrName) && isCareerTextFileName(file?.filePath);
  }
  return false;
}

export function buildHubHoverState(targetHub, dragSet, { memberOfCoordinator = false } = {}) {
  if (!targetHub) return null;
  if (targetHub.data?.locked) {
    return { kind: 'reject', label: 'Locked' };
  }
  // A Job Search joined to a Coordinator takes no career files of its own: it says
  // where they go, exactly as its Finder-drop cue does.
  if (targetHub.type === 'jobhub' && memberOfCoordinator && filePayloadFromDraggedNodes(dragSet).length > 0) {
    return { kind: 'reject', label: MEMBER_CAREER_DROP_REJECT_LABEL };
  }

  const filePayload = filePayloadFromDraggedNodes(dragSet);
  if (filePayload.length === 0) {
    const draggedJobBoard = (dragSet || []).some(node => node?.type === 'jobboard');
    return {
      kind: 'reject',
      label: targetHub.type === 'jobhub' && draggedJobBoard
        ? 'Drop a career file instead'
        : 'Unsupported component',
    };
  }

  const acceptedFiles = filePayload.filter(file => fileSupportedByHub(targetHub.type, file));
  // A Job Board takes canvas career files as its career override: the whole
  // selection must be text, then the Board's own override lifecycle decides.
  if (targetHub.type === 'jobboard') {
    if (acceptedFiles.length !== filePayload.length) {
      return { kind: 'reject', label: 'Text files only (.txt, .md)' };
    }
    return jobBoardCareerDropVerdict(targetHub.data);
  }
  // A Job Search Coordinator takes canvas career files as its one career data, by
  // the Job Search's text rule for the whole selection. One drop is the whole
  // career data; a later drop replaces it (held until a running search ends).
  if (targetHub.type === 'jobcoordinator') {
    if (acceptedFiles.length !== filePayload.length) {
      return { kind: 'reject', label: 'Text files only (.txt, .md)' };
    }
    return coordinatorCareerDropVerdict(targetHub.data, filePayload.length);
  }
  // An Interview Helper takes canvas career files (text only, never .app) as
  // its career data; the whole selection must be text, so a mixed drop cannot
  // promise "Use as career data".
  if (targetHub.type === 'interviewhelper') {
    if (acceptedFiles.length !== filePayload.length) {
      return { kind: 'reject', label: 'Text files only (.txt, .md)' };
    }
    return { kind: 'accept', label: 'Use as career data' };
  }
  // Job Search refuses a whole drop that holds any non-text file, so the cue
  // must not promise "Use as resume" for a mixed selection.
  if (targetHub.type === 'jobhub' && acceptedFiles.length !== filePayload.length) {
    return { kind: 'reject', label: 'Text files only (.txt, .md)' };
  }
  if (acceptedFiles.length === 0) {
    return {
      kind: 'reject',
      label: 'Unsupported resume file',
    };
  }

  const lockLabel = getHubDropRejectLabel(targetHub);
  if (lockLabel) {
    return { kind: 'reject', label: lockLabel };
  }

  return {
    kind: 'accept',
    label: 'Use as resume',
  };
}
