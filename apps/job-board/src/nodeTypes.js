import { addAppNodeTypes } from '../../../shared/src/appNodeTypes.js';
import { JobBoardNode } from './nodes/JobBoardNode.jsx';
import { JobCardNode } from './nodes/JobCardNode.jsx';
import { JobGroupNode } from './nodes/JobGroupNode.jsx';

addAppNodeTypes({ jobboard: JobBoardNode, jobcard: JobCardNode, jobgroup: JobGroupNode });
