import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reuseLookupKey, resumeLibraryRevision, subscribeResumeLibrary, normalizeCandidate, reuseButtonView, interpretReuseResponse,
  refusalView, reusedFromNote, buildReusedFrom, savedReuseApplication, isReuseCancelled,
} from '../apps/job-board/src/utils/resumeReuseCard.js';

const candidate = { donorJobId: 'd1', company: 'Acme', title: 'Engineer' };

test('lookup runs once per snapshot and only when idle', () => {
  const base = { resumeDisabled: false, running: false, careerSnapshotId: 's1', canvasFilePath: '/c.canvas', lastKey: null };
  assert.equal(reuseLookupKey(base), 's1');
  assert.equal(reuseLookupKey({ ...base, lastKey: 's1' }), null);
  assert.equal(reuseLookupKey({ ...base, lastKey: 's1', careerSnapshotId: 's2' }), 's2');
  assert.equal(reuseLookupKey({ ...base, resumeDisabled: true }), null);
  assert.equal(reuseLookupKey({ ...base, running: true }), null);
  assert.equal(reuseLookupKey({ ...base, careerSnapshotId: '' }), null);
  assert.equal(reuseLookupKey({ ...base, canvasFilePath: null }), null);
});

test('a saved résumé makes cards look again through one app listener', () => {
  const base = { resumeDisabled: false, running: false, careerSnapshotId: 's1', canvasFilePath: '/c.canvas' };
  assert.equal(reuseLookupKey({ ...base, lastKey: 's1', revision: 1 }), 's1#1');
  assert.equal(reuseLookupKey({ ...base, lastKey: 's1#1', revision: 1 }), null);
  let listeners = 0;
  let announce;
  globalThis.window = { electronAPI: { onResumeLibraryChanged: (callback) => { listeners += 1; announce = callback; return () => { listeners -= 1; }; } } };
  try {
    let notified = 0;
    const stopA = subscribeResumeLibrary(() => { notified += 1; });
    const stopB = subscribeResumeLibrary(() => { notified += 1; });
    assert.equal(listeners, 1);
    const before = resumeLibraryRevision();
    announce();
    assert.equal(resumeLibraryRevision(), before + 1);
    assert.equal(notified, 2);
    stopA();
    stopB();
    assert.equal(listeners, 0);
  } finally { delete globalThis.window; }
});

test('candidate normalisation rejects empty answers', () => {
  assert.equal(normalizeCandidate({ candidate: null }), null);
  assert.equal(normalizeCandidate(undefined), null);
  assert.equal(normalizeCandidate({ candidate: { company: 'A' } }), null);
  assert.deepEqual(normalizeCandidate({ candidate }), { ...candidate, checked: false });
  assert.equal(reuseButtonView({ candidate: { ...candidate, checked: true } }).label, 'Use checked résumé from Acme');
});

test('button appears only with a candidate and an enabled résumé button', () => {
  const view = reuseButtonView({ candidate, resumeDisabled: false, running: false, busy: false });
  assert.equal(view.label, 'Use résumé from Acme');
  assert.match(view.title, /Engineer/);
  assert.doesNotMatch(view.title, /AI check/);
  assert.equal(view.disabled, false);
  assert.equal(reuseButtonView({ candidate: null, resumeDisabled: false, running: false }), null);
  assert.equal(reuseButtonView({ candidate, resumeDisabled: true, running: false }), null);
  assert.equal(reuseButtonView({ candidate, resumeDisabled: false, running: true, busy: false }), null);
});

test('busy state stays visible and disabled', () => {
  const view = reuseButtonView({ candidate, resumeDisabled: true, running: true, busy: true });
  assert.equal(view.busy, true);
  assert.equal(view.disabled, true);
  assert.notEqual(view.label, 'Use résumé from Acme');
});

test('responses are classified', () => {
  assert.equal(interpretReuseResponse(null).kind, 'error');
  assert.deepEqual(interpretReuseResponse({ success: false, error: 'boom' }), { kind: 'error', message: 'boom', code: undefined });
  const refused = interpretReuseResponse({ success: true, reused: false, donor: candidate, missing: ['Python', ' Go '], reason: 'r' });
  assert.equal(refused.kind, 'refused');
  assert.deepEqual(refused.missing, ['Python', 'Go']);
  const reused = interpretReuseResponse({ success: true, reused: true, donor: candidate, localJob: { id: 'j' } });
  assert.equal(reused.kind, 'reused');
  assert.equal(reused.localJob.id, 'j');
  assert.equal(interpretReuseResponse({ reused: true }).kind, 'error');
});

test('refusal lists missing items with both actions', () => {
  const view = refusalView({ missing: ['Python', 'Go'] });
  assert.equal(view.missingText, 'Missing: Python, Go');
  assert.deepEqual(view.actions.map(a => a.label), ['Use it anyway', 'Generate fresh']);
  assert.equal(refusalView(null), null);
});

test('reused note and saved pointer', () => {
  assert.equal(reusedFromNote({ company: 'Acme' }), 'Résumé reused from Acme');
  assert.equal(reusedFromNote(null), null);
  assert.deepEqual(buildReusedFrom({ company: 'Beta' }, candidate), { donorJobId: 'd1', company: 'Beta', title: 'Engineer' });
  const app = savedReuseApplication({
    localJob: { id: 'j', workDir: '/w' }, saved: { dir: '/out', savedDocuments: { resume: true, cover: false } },
    receipt: { id: 'r' }, canvasFilePath: '/c.canvas',
  });
  assert.equal(app.status, 'saved');
  assert.equal(app.savedDir, '/out');
  assert.deepEqual(app.receipt, { id: 'r' });
  assert.deepEqual(app.savedDocuments, { resume: true, cover: false });
  assert.equal(app.canvasFilePath, '/c.canvas');
});

test('refusal without a list says why, and offers no copy when the resume is gone', () => {
  assert.equal(refusalView({ missing: [], reason: 'nothing-in-common' }).missingText, 'This posting has nothing in common with your career data');
  assert.equal(refusalView({ missing: [], reason: 'unusable-check' }).missingText, 'The résumé check failed');
  assert.deepEqual(refusalView({ missing: [], reason: 'no-eligible-donor' }).actions.map(a => a.id), ['generate-fresh']);
});

test('isReuseCancelled recognises cancellations only', () => {
  assert.equal(isReuseCancelled({ message: 'Operation cancelled' }), true);
  assert.equal(isReuseCancelled({ code: 'TASK_CANCELLED' }), true);
  assert.equal(isReuseCancelled(interpretReuseResponse({ success: false, error: 'Operation cancelled', errorCode: 'CANCELLED' })), true);
  assert.equal(isReuseCancelled({ message: 'Could not reuse the résumé.' }), false);
  assert.equal(isReuseCancelled(null), false);
});
