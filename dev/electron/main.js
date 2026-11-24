// Both apps in one process: tests, smoke checks and `npm run dev` only. Never packaged
// as an app of its own.
import '../../apps/job-search/electron/searchApp.js';
import '../../apps/job-board/electron/boardApp.js';
import '../../shared/electron/main.js';
