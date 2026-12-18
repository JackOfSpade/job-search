import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);

const diag = await load('shared/electron/ipc/resumeReuseDiagnostics.js');
const section = await load('shared/electron/ipc/bugReport/resumeReuse.js');
const codes = await load('shared/src/utils/bugReportCodes.js');

test.beforeEach(() => diag.resetReuseDiagnosticsForTests());

test('empty snapshot renders none recorded', () => {
  const md = section.buildResumeReuseMarkdown(diag.reuseDiagnosticsSnapshot());
  assert.match(md, /^\n## Résumé Reuse \(REUSE\)\n- none recorded/);
  assert.equal(diag.reuseDiagnosticsSnapshot().events.length, 0);
});

test('events ring is bounded to 20 and keeps newest', () => {
  for (let i = 0; i < 45; i += 1) diag.recordReuseLookup({ listingKey: `k${i}`, outcome: 'none', donorCount: 0, ms: i });
  const snap = diag.reuseDiagnosticsSnapshot();
  assert.equal(snap.events.length, 20);
  assert.equal(snap.events[19].ms, 44);
  assert.equal(snap.lookups.total, 45);
  assert.equal(snap.lookups.distinctListings, 45);
});

test('no job text or listing key is stored', () => {
  diag.recordReuseLookup({ listingKey: 'ACME-Secret-Engineer-123', outcome: 'candidate', donorCount: 2, excluded: { noPdf: 1 }, ms: 5, company: 'Acme', title: 'Engineer' });
  diag.recordReuseAction({ kind: 'ai-check', outcome: 'refused', reason: 'different-role', ms: 9, company: 'Acme' });
  const json = JSON.stringify(diag.reuseDiagnosticsSnapshot());
  assert.equal(/Acme|Secret|Engineer/i.test(json), false);
  assert.equal(diag.reuseDiagnosticsSnapshot().events[0].listing.length, 10);
});

test('reset clears everything', () => {
  diag.recordReuseLookup({ listingKey: 'a', outcome: 'error' });
  diag.resetReuseDiagnosticsForTests();
  const snap = diag.reuseDiagnosticsSnapshot();
  assert.equal(snap.lookups.total, 0);
  assert.deepEqual(snap.events, []);
});

test('populated snapshot renders counts and reasons', () => {
  diag.recordReuseLookup({ listingKey: 'a', outcome: 'candidate', donorCount: 1, excluded: { noStamp: 2, superseded: 1 }, ms: 3 });
  diag.recordReuseLookup({ listingKey: 'a', outcome: 'none', donorCount: 0 });
  diag.recordReuseLookup({ listingKey: 'b', outcome: 'error' });
  diag.recordReuseAction({ kind: 'ai-check', outcome: 'refused', reason: 'mismatch', ms: 7 });
  diag.recordReuseAction({ kind: 'use-anyway', outcome: 'reused', ms: 1 });
  const md = section.buildResumeReuseMarkdown(diag.reuseDiagnosticsSnapshot(), { jobCardCount: 7 });
  assert.match(md, /- Lookups: total 3, distinct listings 2, with candidate 1, none 1, error 1/);
  assert.match(md, /noStamp=2.*superseded=1/);
  assert.match(md, /- AI checks: 1 \(reused 0, refused 1, error 0\); by reason: refused:mismatch=1/);
  assert.match(md, /- Use-anyway copies \(no AI check\): 1/);
  assert.match(md, /2 distinct listing\(s\) looked up vs 7 job card\(s\)/);
  assert.equal(section.buildResumeReuseMarkdown(diag.reuseDiagnosticsSnapshot()).includes('job card(s) shown'), false);
});

test('REUSE code is registered and FULL includes it', () => {
  assert.ok(codes.CODE_DEFINITIONS.REUSE);
  assert.equal(section.codeIncludesResumeReuse('REUSE'), true);
  assert.equal(section.codeIncludesResumeReuse('FULL'), true);
  assert.equal(section.codeIncludesResumeReuse('ERR'), false);
});

test('a refused use-anyway click records whitelisted exclusion counts only', () => {
  diag.recordReuseAction({
    kind: 'use-anyway', outcome: 'refused', reason: 'no-eligible-donor', ms: 4,
    excluded: { ineligibleStamp: 2, sameListing: 1, noPdf: 0, company: 'Acme', title: 'Engineer', bogus: 9 },
  });
  const [event] = diag.reuseDiagnosticsSnapshot().events;
  assert.deepEqual(event.excluded, { ineligibleStamp: 2, sameListing: 1 });
  assert.deepEqual(Object.keys(event).sort(), ['at', 'excluded', 'kind', 'ms', 'outcome', 'reason', 'type']);
  assert.equal(/Acme|Engineer|bogus/i.test(JSON.stringify(event)), false);
  const md = section.buildResumeReuseMarkdown(diag.reuseDiagnosticsSnapshot());
  assert.match(md, /action kind=use-anyway outcome=refused reason=no-eligible-donor excluded=ineligibleStamp=2,sameListing=1 ms=4/);
});

test('an action without exclusion counts has no excluded field', () => {
  diag.recordReuseAction({ kind: 'use-anyway', outcome: 'reused', ms: 1 });
  assert.equal(diag.reuseDiagnosticsSnapshot().events[0].excluded, undefined);
});
