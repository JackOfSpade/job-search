import { getScopedJobSourceIds } from './jobSourceScope.js';

export const DEFAULT_EDGE_OPTIONS = { type: 'smoothstep', animated: true, style: { strokeWidth: 3, opacity: 0.8 } };
export const EDGE_STYLE = { stroke: '#a855f7', strokeWidth: 3 };
export const CANVAS_ZOOM_LIMITS = {
  min: 0.01, // 1%
  max: 9.99, // 999%
};

/** Job search sources.
 *  `color` is sampled from the live favicon so card outlines match. */
export const JOB_SOURCES = [
  { id: 'google',         name: 'Google for Jobs', letter: 'GJ', color: '#4285f4', domain: 'google.com' },
  { id: 'indeed',         name: 'Indeed',      letter: 'IN', color: '#2164f3', domain: 'indeed.com' },
  { id: 'linkedin',       name: 'LinkedIn',    letter: 'Li', color: '#0a66c2', domain: 'linkedin.com' },
  { id: 'remoteok',       name: 'RemoteOK',    letter: 'RO', color: '#1a1a1a', domain: 'remoteok.com' },
  { id: 'weworkremotely', name: 'WWRemotely',  letter: 'WW', color: '#1a1a1a', domain: 'weworkremotely.com' },
  { id: 'ziprecruiter',   name: 'ZipRecruiter',letter: 'ZR', color: '#50c878', domain: 'ziprecruiter.com' },
  { id: 'glassdoor',      name: 'Glassdoor',   letter: 'GD', color: '#0caa41', domain: 'glassdoor.com' },
  { id: 'dice',           name: 'Dice',        letter: 'Di', color: '#eb1c26', domain: 'dice.com' },
  { id: 'usajobs',        name: 'USAJobs',     letter: 'US', color: '#003366', domain: 'usajobs.gov' },
];

export const JOB_SOURCE_BY_ID = Object.fromEntries(JOB_SOURCES.map(source => [source.id, source]));
export const ALL_JOB_SOURCE_IDS = JOB_SOURCES.map(source => source.id);
export const ACTIVE_JOB_SOURCES = getScopedJobSourceIds(ALL_JOB_SOURCE_IDS);

export const MINIMAP_NODE_COLORS = {
  group: '#3b82f6',
  document: '#8b5cf6',
  text: '#10b981',
  link: '#60a5fa',
  listing: '#f59e0b',
  jobcard: '#22c55e',
  jobhub: '#4285f4',
  // Matches JobBoardNode's own header accent (bg-indigo-500/15 / text-indigo-300).
  jobboard: '#6366f1',
  // Matches InterviewHelperNode's violet evidence rail.
  interviewhelper: '#a78bfa',
  // Matches JobGroupNode's 'role' (leaf/most common) kind accent border #14b8a655.
  jobgroup: '#14b8a6',
  // No single brand color (JobSourceCardNode's accent is per-platform/dynamic);
  // rose keeps it visually distinct from every other entry above.
  jobsourcecard: '#f43f5e',
};

/** Default dimensions per node type */
const NODE_DIMS = {
  text:     { w: 180, h: 36  },
  link:     { w: 180, h: 50  },
  document: { w: 180, h: 36  },
  group:    { w: 160, h: 160 },
  listing:  { w: 240, h: 180 },
  jobcard:  { w: 180, h: 90  },
  jobhub:   { w: 280, h: 350 },
  // JobBoardNode's HubContainer is a fixed width={260} (JobBoardNode.jsx). Height
  // is content-driven (no fixed prop) — estimated from a typical connected+done
  // render: header (~56px) + JobBoardSearchSelection (legend + a source list
  // capped at max-h-44 = 176px, JobBoardSearchSelection.jsx) + JobBoardDoneState's
  // result summary (~110px), matching the jobhub height convention above.
  jobboard: { w: 260, h: 320 },
  // InterviewHelperNode is a 740px two-column card. Its first actionable setup state (four configuration sections plus
  // the optional evidence-question panel) splits across them. 560px was the
  // measured single-column setup height and stays as a safe upper bound (an
  // overestimate only leaves a gap; an underestimate overlaps neighbours) until
  // React Flow has a measured DOM size. Prepared brief/rail/feedback states
  // remain content-sized after measurement.
  interviewhelper: { w: 740, h: 560 },
};

/** Extracts or estimates width/height of a node */
function resolveNodeDimension(...values) {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return value;
    }
    if (
      typeof value === 'string'
      && /^\s*(?:\d+\.?\d*|\.\d+)(?:px)?\s*$/i.test(value)
    ) {
      const parsed = Number.parseFloat(value);
      if (parsed > 0) return parsed;
    }
  }
  return 0;
}

export function getNodeDims(node) {
  const fallback = NODE_DIMS[node?.type];
  return {
    w: resolveNodeDimension(node?.width, node?.measured?.width, node?.style?.width, fallback?.w, 120),
    h: resolveNodeDimension(node?.height, node?.measured?.height, node?.style?.height, fallback?.h, 40),
  };
}

/**
 * Axis-aligned bounding box of a node set, using each node's estimated dims.
 * Pure. For an empty set returns Infinity/-Infinity bounds, so callers that may
 * pass an empty array should guard (every current caller has ≥1 node).
 * @returns {{ minX: number, minY: number, maxX: number, maxY: number }}
 */
export function getNodesBounds(nodes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    const { w, h } = getNodeDims(n);
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + w);
    maxY = Math.max(maxY, n.position.y + h);
  }
  return { minX, minY, maxX, maxY };
}
