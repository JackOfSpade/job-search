function reasonOf(error) {
  return error?.message || String(error);
}

/**
 * Copy text to the clipboard. Prefers the Electron main-process clipboard
 * (no focus requirement) and falls back to navigator.clipboard. Throws only
 * when both fail, naming both reasons.
 */
export async function copyText(text, {
  electronAPI = globalThis.window?.electronAPI,
  navigatorClipboard = globalThis.navigator?.clipboard,
} = {}) {
  let electronReason;
  if (typeof electronAPI?.writeClipboardText === 'function') {
    try {
      const result = await electronAPI.writeClipboardText(text);
      if (result?.success === true) return;
      electronReason = result?.error || 'electron clipboard write was not successful';
    } catch (error) {
      electronReason = reasonOf(error);
    }
  } else {
    electronReason = 'electron clipboard API unavailable';
  }

  let navigatorReason;
  if (typeof navigatorClipboard?.writeText === 'function') {
    try {
      await navigatorClipboard.writeText(text);
      return;
    } catch (error) {
      navigatorReason = reasonOf(error);
    }
  } else {
    navigatorReason = 'navigator clipboard unavailable';
  }

  throw new Error(`Clipboard copy failed. Electron: ${electronReason}; navigator.clipboard: ${navigatorReason}`);
}

export default copyText;
