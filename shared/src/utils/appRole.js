// The role of the app this window belongs to (see appRoleRules.js). The app
// process passes it to the window; a window with none (tests, a plain browser)
// is 'all'.
import { APP_ROLE_FIRST_STEP, APP_ROLE_NAMES, APP_ROLE_PURPOSE, appRoleAllowsModule, appRoleHas, appRoleSidebarTabs, normalizeAppRole } from './appRoleRules.js';

export const APP_ROLE = normalizeAppRole(typeof window !== 'undefined' ? window.electronAPI?.appRole : null);

export const appHas = feature => appRoleHas(APP_ROLE, feature);
export const appAllowsModule = nodeType => appRoleAllowsModule(APP_ROLE, nodeType);
export const appSidebarTabs = () => appRoleSidebarTabs(APP_ROLE);

/** The name this app shows for itself. */
export const APP_NAME = APP_ROLE_NAMES[APP_ROLE];
export const APP_PURPOSE = APP_ROLE_PURPOSE[APP_ROLE];
export const APP_FIRST_STEP = APP_ROLE_FIRST_STEP[APP_ROLE];
