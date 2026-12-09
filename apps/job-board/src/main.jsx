import './index.css';
import { setAppNodeTypesLoader } from '../../../shared/src/appNodeTypes.js';
import { setClaudePauseAppWide } from '../../../shared/src/utils/claudePauseFlow.js';
import '../../../shared/src/main.jsx';

setAppNodeTypesLoader(() => import('./nodeTypes.js'));
// One Pause & save for the whole Job Board app: every button stops every Board
// and every AI call, and the app stays stopped until Resume.
setClaudePauseAppWide(true);
