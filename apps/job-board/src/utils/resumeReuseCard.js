// Pure view-state for "Use résumé from <company>" on the job card.

const text = (value) => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');

// Counts résumés saved since the app opened. All cards share one app listener.
let libraryRevision = 0;
let stopListening = null;
const libraryWatchers = new Set();

export const resumeLibraryRevision = () => libraryRevision;

export function subscribeResumeLibrary(watcher) {
  libraryWatchers.add(watcher);
  if (!stopListening) {
    stopListening = globalThis.window?.electronAPI?.onResumeLibraryChanged?.(() => {
      libraryRevision += 1;
      for (const notify of libraryWatchers) notify();
    }) || null;
  }
  return () => {
    libraryWatchers.delete(watcher);
    if (!libraryWatchers.size && stopListening) { stopListening(); stopListening = null; }
  };
}

// The lookup key for one card: asked once, and again only when the snapshot
// changes or another résumé is saved.
// Returns null when no lookup should run now.
export function reuseLookupKey({ resumeDisabled, running, careerSnapshotId, canvasFilePath, lastKey, revision = 0 }) {
  const snapshot = text(careerSnapshotId);
  if (resumeDisabled || running || !snapshot || !text(canvasFilePath)) return null;
  const key = revision ? `${snapshot}#${revision}` : snapshot;
  return key === lastKey ? null : key;
}

export function normalizeCandidate(response) {
  const candidate = response && response.candidate;
  if (!candidate || typeof candidate !== 'object') return null;
  const donorJobId = text(candidate.donorJobId);
  const company = text(candidate.company);
  if (!donorJobId || !company) return null;
  return { donorJobId, company, title: text(candidate.title), checked: candidate.checked === true };
}

// What the secondary button shows. Null means: render nothing.
export function reuseButtonView({ candidate, resumeDisabled, running, busy }) {
  if (!candidate) return null;
  if (!busy && (resumeDisabled || running)) return null;
  return {
    label: busy ? 'Reusing résumé…' : `Use ${candidate.checked ? 'checked ' : ''}résumé from ${candidate.company}`,
    title: `${candidate.title || candidate.company}`,
    disabled: Boolean(busy),
    busy: Boolean(busy),
  };
}

// Interprets reuseSavedResume's answer (handleSafe style: success/error may wrap it).
export function interpretReuseResponse(response) {
  if (!response || typeof response !== 'object') {
    return { kind: 'error', message: 'Could not reuse the résumé.' };
  }
  if (response.success === false || (response.error && response.reused !== true && response.reused !== false)) {
    return { kind: 'error', message: text(response.error) || 'Could not reuse the résumé.', code: response.errorCode };
  }
  if (response.reused === true && response.localJob && typeof response.localJob === 'object') {
    return { kind: 'reused', donor: response.donor || null, localJob: response.localJob };
  }
  if (response.reused === false) {
    const missing = Array.isArray(response.missing) ? response.missing.map(text).filter(Boolean) : [];
    return { kind: 'refused', donor: response.donor || null, missing, reason: text(response.reason) };
  }
  return { kind: 'error', message: 'Could not reuse the résumé.' };
}

// True when an error outcome/exception is a cancellation (message or code says so).
export function isReuseCancelled(failure) {
  if (!failure || typeof failure !== 'object') return false;
  return /cancel/iu.test(`${text(failure.code)} ${text(failure.errorCode)} ${text(failure.message)} ${text(failure.error)}`);
}

const REFUSAL_TEXT = {
  'nothing-in-common': 'This posting has nothing in common with your career data',
  'unusable-check': 'The résumé check failed',
  'no-eligible-donor': 'That résumé can no longer be reused',
};

// The refusal panel: the missing items (or why there are none) and its actions.
export function refusalView(refusal) {
  if (!refusal) return null;
  const missing = Array.isArray(refusal.missing) ? refusal.missing : [];
  return {
    missingText: missing.length ? `Missing: ${missing.join(', ')}` : (REFUSAL_TEXT[refusal.reason] || 'The résumé check failed'),
    items: missing,
    actions: [
      // There is nothing to copy once the saved résumé is gone.
      ...(refusal.reason === 'no-eligible-donor' ? [] : [{ id: 'use-anyway', label: 'Use it anyway' }]),
      { id: 'generate-fresh', label: 'Generate fresh' },
    ],
  };
}

export function reusedFromNote(reusedFrom) {
  const company = text(reusedFrom && reusedFrom.company);
  return company ? `Résumé reused from ${company}` : null;
}

export function buildReusedFrom(donor, candidate) {
  const source = { ...(candidate || {}), ...(donor || {}) };
  const company = text(source.company);
  if (!company) return null;
  return { donorJobId: text(source.donorJobId || source.jobId || source.id), company, title: text(source.title) };
}

// The saved localApplication pointer for a reused résumé.
export function savedReuseApplication({ localJob, saved, receipt, canvasFilePath }) {
  return {
    ...localJob,
    canvasFilePath: localJob.canvasFilePath || canvasFilePath,
    documentScope: 'resume',
    status: 'saved',
    savedDir: saved.dir,
    ...(saved.savedDocuments ? { savedDocuments: saved.savedDocuments } : {}),
    ...(receipt ? { receipt } : {}),
    message: `Saved to ${saved.dir}`,
    missingArtifacts: [],
    intermediateCleaned: true,
  };
}
