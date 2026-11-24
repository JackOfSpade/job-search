import './index.css';
import { setAppNodeTypesLoader } from '../../../shared/src/appNodeTypes.js';
import '../../../shared/src/main.jsx';

setAppNodeTypesLoader(() => import('./nodeTypes.js'));
