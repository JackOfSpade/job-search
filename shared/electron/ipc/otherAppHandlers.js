// Shared window code can name a handler that belongs to the other job app.
// Each app answers those with a plain refusal, so the call settles instead of
// rejecting with "no handler registered".
import { handleSafe } from './ipcUtils.js';

export const OTHER_APP_HANDLER = 'OTHER_APP_HANDLER';

export function registerOtherAppHandlers(channels, appName) {
  for (const channel of channels) {
    handleSafe(channel, async () => ({ success: false, code: OTHER_APP_HANDLER, error: `This belongs to the ${appName} app.` }));
  }
}
