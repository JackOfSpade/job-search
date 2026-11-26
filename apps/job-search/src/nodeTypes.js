import { addAppNodeTypes } from '../../../shared/src/appNodeTypes.js';
import { JobSearchNode } from './nodes/JobSearchNode.jsx';
import { JobSourceCardNode } from './nodes/JobSourceCardNode.jsx';
import { JobCoordinatorNode } from './nodes/JobCoordinatorNode.jsx';

// 'jobhub' is the legacy persisted type key for the Job Search Module (kept for saved-canvas compat).
addAppNodeTypes({ jobhub: JobSearchNode, jobsourcecard: JobSourceCardNode, jobcoordinator: JobCoordinatorNode });
