import electronPkg from 'electron';

// Open cards look once for a reusable résumé, so a saved or edited one is announced.
export function announceResumeLibraryChanged() {
  try {
    for (const window of electronPkg?.BrowserWindow?.getAllWindows?.() || []) {
      if (!window.isDestroyed()) window.webContents.send('resume-library-changed');
    }
  } catch { /* no window to tell */ }
}
