import electronPkg from 'electron';
import { handleSafe } from './ipcUtils.js';

// Renderer navigator.clipboard.writeText rejects with "Document is not
// focused" whenever the page lacks focus. The main-process clipboard has no
// such requirement, so renderer copy buttons go through this channel first.
export const MAX_CLIPBOARD_TEXT_BYTES = 50 * 1024 * 1024;

/** Pure core: never throws, always returns `{ success, error? }`. */
export function writeClipboardText(clipboard, text) {
  try {
    if (typeof text !== 'string') {
      return { success: false, error: 'Clipboard text must be a string' };
    }
    if (text.length > MAX_CLIPBOARD_TEXT_BYTES || Buffer.byteLength(text, 'utf8') > MAX_CLIPBOARD_TEXT_BYTES) {
      return { success: false, error: 'Clipboard text exceeds the 50 MB limit' };
    }
    clipboard.writeText(text);
    return { success: true };
  } catch (error) {
    return { success: false, error: error?.message || String(error) };
  }
}

export function registerClipboardHandlers({ clipboard = electronPkg.clipboard } = {}) {
  handleSafe('write-clipboard-text', async (_event, payload) => {
    return writeClipboardText(clipboard, payload?.text);
  });
}
