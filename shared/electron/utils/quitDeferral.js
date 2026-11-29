/**
 * Records a Cmd/Ctrl+Q that arrives while one window already owns its close
 * handshake. The handshake gets exactly one chance to finish: success resumes
 * the app-wide quit; cancel/save failure consumes the intent so a later,
 * unrelated close cannot unexpectedly terminate the app.
 */
export function createPendingGlobalQuitDeferral() {
  let pending = false;

  return {
    defer() {
      pending = true;
    },
    consumeAfterClose(succeeded) {
      const shouldResume = pending && Boolean(succeeded);
      pending = false;
      return shouldResume;
    },
    isPending() {
      return pending;
    },
  };
}

/**
 * Closing the last canvas window ends the app, on macOS too. The app's saved
 * state reaches BigQuery only at quit (and its "Saving to BigQuery" window
 * only shows then), so a window-less app left in the Dock looked hung and kept
 * its stores unsaved until a later Quit. Only a close that actually destroyed
 * the window counts: Cancel or a failed save leaves the app open, and an app
 * that is already quitting or a background test run is left to its own owner.
 */
export function quitsAfterWindowClose({ closeSucceeded, otherCanvasWindows, quitting = false, backgroundE2E = false }) {
  return Boolean(closeSucceeded) && Number(otherCanvasWindows) === 0 && !quitting && !backgroundE2E;
}
