import './index.css';
import { setAppNodeTypesLoader } from '../../shared/src/appNodeTypes.js';
import '../../shared/src/main.jsx';

setAppNodeTypesLoader(() => Promise.all([import('../../apps/job-search/src/nodeTypes.js'), import('../../apps/job-board/src/nodeTypes.js')]));
