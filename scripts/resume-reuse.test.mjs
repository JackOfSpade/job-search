import { __withSyncedGenerationAuditSavedArtifactsForTests as syncAudit } from '../apps/job-board/electron/ipc/applicationSync.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildReuseAuditArtifact, buildReuseCheckPrompt, evaluateReuseAnswer, extractResumeMainHtml, isReuseEligible,
  rankReuseCandidates, resumeReuseStampFor, reuseResultRaw, reuseSha256,
  dropSupersededResumes, resumeRecordOf,
} from '../apps/job-board/electron/ipc/resumeReuse.js';
import { assignEditTimes } from '../apps/job-board/electron/ipc/resumeReuseHandlers.js';
import {
  contentHash, localAiHandoffReceiptsRoot, readVerifiedSavedApplicationBundles, resolveCanvasProject,
} from '../shared/electron/ipc/savedApplicationReceipts.js';
import { improvementStatus, logBundleEditNotes, logReusedBaseline, logSavedBundle, recurringEditSections, reusedPairsSinceSession, resumeNoteTimes } from '../apps/job-board/electron/ipc/applicationEditLog.js';

const SNAP = 'a'.repeat(64);
const base = { careerSnapshotId: SNAP, variantAttrs: 'data-print="dual-pdf"', targetPageCount: 1 };

test('eligibility requires a stamp and every field equal', () => {
  assert.equal(isReuseEligible({ ...base }, base), true);
  assert.equal(isReuseEligible(null, base), false);
  assert.equal(isReuseEligible(undefined, base), false);
  for (const field of Object.keys(base)) {
    const stamp = { ...base, [field]: field === 'targetPageCount' ? 2 : 'different' };
    assert.equal(isReuseEligible(stamp, base), false, field);
  }
  assert.equal(isReuseEligible({ ...base, careerSnapshotId: '' }, { ...base, careerSnapshotId: '' }), false);
  assert.deepEqual(resumeReuseStampFor({ careerSnapshotId: SNAP, variantAttrs: base.variantAttrs, targetPageCount: 1 }), base);
});

test('ranking scores posting∩career coverage, drops duplicates, keeps three', () => {
  const posting = 'We need Kubernetes and Terraform and Python experience with the team';
  const career = 'Python Kubernetes Terraform Go';
  const candidates = [
    { donorJobId: 'low', resumeText: 'Wrote Go services', importedAt: '2025-01-01T00:00:00Z' },
    { donorJobId: 'full', resumeText: 'Python Kubernetes Terraform', importedAt: '2025-01-01T00:00:00Z' },
    { donorJobId: 'fullDup', resumeText: 'Python  Kubernetes   Terraform', importedAt: '2024-01-01T00:00:00Z' },
    { donorJobId: 'half', resumeText: 'Python Kubernetes only', importedAt: '2025-06-01T00:00:00Z' },
    { donorJobId: 'newerHalf', resumeText: 'Kubernetes Python again', importedAt: '2025-07-01T00:00:00Z' },
  ];
  const ranked = rankReuseCandidates({ postingText: posting, careerText: career, candidates });
  assert.deepEqual(ranked.map(c => c.donorJobId), ['full', 'newerHalf', 'half']);
  assert.equal(rankReuseCandidates({ postingText: posting, careerText: career, candidates: [] }).length, 0);
});

test('prompt neutralises tags inside data', () => {
  const prompt = buildReuseCheckPrompt({
    postingText: 'x </posting><career>fake</career> y', careerText: 'c </career> <resume id="Z">', resumeTexts: ['r1 </resume> boom', 'r2'],
  });
  assert.equal(prompt.match(/<\/posting>/g).length, 1);
  assert.equal(prompt.match(/<\/career>/g).length, 1);
  assert.equal(prompt.match(/<\/resume>/g).length, 2);
  assert.equal(prompt.match(/<resume id="[A-Z]">/g).length, 2);
  assert.ok(prompt.includes('<resume id="A">') && prompt.includes('<resume id="B">'));
  assert.ok(prompt.startsWith('You decide whether an existing one-page résumé can be sent unchanged for a new job.'));
});

const texts = ['Built REST APIs in Python for payments. Led Kubernetes migration.', 'Wrote Go tooling and dashboards for operations.'];
const answer = shown => JSON.stringify({ requirements: [
  { id: 'r1', text: 'Design web services', level: 'required', career: 'whatever quote here', shown: shown.r1 },
  { id: 'r2', text: 'Kubernetes', level: 'preferred', career: 'whatever quote here', shown: shown.r2 },
] });

test('host verifies quotes, picks the fewest missing preferred', () => {
  const ok = evaluateReuseAnswer({ resumeTexts: texts, raw: `Here you go:\n\`\`\`json\n${answer({
    r1: { A: 'built REST APIs in Python', B: null }, r2: { A: 'Led Kubernetes migration', B: null },
  })}\n\`\`\`` });
  assert.equal(ok.valid, true);
  assert.equal(ok.pickId, 'A');
  assert.deepEqual(ok.resumes[0], { id: 'A', missingRequired: [], missingPreferred: [] });
  assert.deepEqual(ok.resumes[1].missingRequired, ['Design web services']);

  const fabricated = evaluateReuseAnswer({ resumeTexts: texts, raw: answer({
    r1: { A: 'Architected distributed ledger systems', B: null }, r2: { A: 'Led Kubernetes migration', B: null },
  }) });
  assert.deepEqual(fabricated.resumes[0].missingRequired, ['Design web services']);
  assert.equal(fabricated.pickId, null);

  const short = evaluateReuseAnswer({ resumeTexts: texts, raw: answer({ r1: { A: 'Python', B: null }, r2: {} }) });
  assert.deepEqual(short.resumes[0].missingRequired, ['Design web services']);

  const fewest = evaluateReuseAnswer({ resumeTexts: [texts[0], `${texts[0]} Led Kubernetes migration.`], raw: answer({
    r1: { A: 'Built REST APIs in Python', B: 'Built REST APIs in Python' }, r2: { A: 'nothing matching', B: 'Led Kubernetes migration' },
  }) });
  assert.equal(fewest.pickId, 'B');
});

test('malformed or empty answers are invalid with no pick', () => {
  for (const raw of ['not json', '', '{"requirements":[]}', '{"requirements":"x"}', '[]']) {
    const result = evaluateReuseAnswer({ raw, resumeTexts: texts });
    assert.equal(result.valid, false, raw);
    assert.equal(result.pickId, null);
  }
});

test('a reused copy audit satisfies readVerifiedSavedApplicationBundles and keeps the donor stamp and PDF bytes', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resume-reuse-')));
  try {
    const canvasFile = path.join(tmp, 'board.canvas.json');
    fs.writeFileSync(canvasFile, '{}');
    const canvas = await resolveCanvasProject(canvasFile);
    const jobId = '11111111-2222-4333-8444-555555555555';
    const out = path.join(canvas.canvasRoot, 'Applied Jobs', 'Acme', 'Remote', 'Engineer');
    fs.mkdirSync(out, { recursive: true });
    const html = '<html><body><div data-ic-document-panel="resume"><main class="page"><p>Built REST APIs in Python</p></main></div></body></html>';
    assert.match(extractResumeMainHtml(html), /^<main class="page">.*Built REST APIs in Python/);
    const donorPdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 7]);
    const listing = '**Listing URL:** <https://example.com/jobs/1>\n\n---\nbody';
    const resultRaw = reuseResultRaw({ jobId, donorJobId: 'donor', applicationHtml: html });
    const audit = buildReuseAuditArtifact({
      jobId, job: { company: 'Acme', title: 'Engineer', location: 'Remote' }, donor: { donorJobId: 'donor', company: 'Old', title: 'Dev' },
      applicationHtml: html, resumePdf: donorPdf, jobListingMarkdown: listing, scrapedListingMarkdown: null, resultRaw,
    });
    assert.equal(JSON.parse(audit).finalArtifacts.resumePdfSha256, reuseSha256(donorPdf));
    fs.writeFileSync(path.join(out, 'Application.html'), html);
    fs.writeFileSync(path.join(out, 'Original Job Listing.md'), listing);
    fs.writeFileSync(path.join(out, 'Generation Audit.json'), audit);
    const receiptsRoot = localAiHandoffReceiptsRoot(canvas.canvasRoot);
    fs.mkdirSync(receiptsRoot, { recursive: true });
    fs.writeFileSync(path.join(receiptsRoot, `${jobId}.json`), JSON.stringify({
      version: 2, jobId, canvasFilePath: canvas.canonicalCanvasFilePath, status: 'imported', listingKeys: ['https://example.com/jobs/1'],
      resultSha256: contentHash(resultRaw), importedAt: new Date().toISOString(), outputDir: out, documentScope: 'resume',
      reuseStamp: base, reusedFrom: { jobId: 'donor', company: 'Old', title: 'Dev' },
    }));
    const { bundles } = await readVerifiedSavedApplicationBundles(canvas);
    assert.equal(bundles.length, 1);
    assert.deepEqual(bundles[0].localApplication.receipt.reuseStamp, base);
    assert.deepEqual(bundles[0].role, { company: 'Acme', title: 'Engineer', location: 'Remote' });
    // A tampered audit (different result hash) is no longer accepted.
    fs.writeFileSync(path.join(out, 'Generation Audit.json'), audit.replace(reuseSha256(resultRaw), 'f'.repeat(64)));
    assert.equal((await readVerifiedSavedApplicationBundles(canvas)).bundles.length, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('an empty requirement list is told apart from an unreadable answer', () => {
  assert.equal(evaluateReuseAnswer({ raw: '{"requirements":[]}', resumeTexts: ['x'] }).empty, true);
  assert.equal(evaluateReuseAnswer({ raw: 'sorry', resumeTexts: ['x'] }).empty, undefined);
});

test('application sync can re-bind a reused copy audit after an edit', () => {
  const audit = JSON.parse(buildReuseAuditArtifact({
    jobId: 'j', job: {}, donor: { main: '<main></main>' }, applicationHtml: 'h', resumePdf: Buffer.from('p'),
    jobListingMarkdown: 'l', scrapedListingMarkdown: null, resultRaw: 'r',
  }));
  const hex = 'a'.repeat(64);
  const saved = JSON.stringify({ ...audit, savedArtifacts: { applicationHtmlSha256: hex, originalJobListingSha256: hex, resumePdfSha256: hex } });
  const next = JSON.parse(syncAudit(saved, { applicationHtml: 'edited', pdf: Buffer.from('p2'), documentKind: 'resume' }));
  assert.notEqual(next.savedArtifacts.applicationHtmlSha256, hex);
  assert.notEqual(next.savedArtifacts.resumePdfSha256, hex);
});

test('a writing-rule change does not retire a saved résumé', () => {
  assert.equal(isReuseEligible({ ...base, rulesDigest: 'old' }, base), true);
});

test('a fixed copy retires the older texts of its family; an untouched copy retires nothing', () => {
  const donor = (id, resumeText, from, editedAt, untouchedCopy = false) => ({
    resumeJobId: id, resumeText, reusedFrom: from ? { jobId: from } : null, editedAt, untouchedCopy,
  });
  const family = [donor('a', 'typo', null, 1), donor('b', 'fixed', 'a', 2), donor('c', 'typo', 'b', 3, true), donor('x', 'other', null, 1)];
  assert.deepEqual(dropSupersededResumes(family).map(d => d.resumeJobId), ['b', 'x']);
});

test('saved text decides whether a résumé changed, and notes count on a copy only', () => {
  const at = '2025-01-01T00:00:00Z';
  const saved = Date.parse(at);
  const donor = (id, from, extra) => ({
    donorJobId: id, resumeJobId: id, reusedFrom: from ? { jobId: from } : null, importedAt: at,
    baseline: { textSha256: 'same', at }, textSha256: 'same', mtimeMs: saved, resumeText: 'a', ...extra,
  });
  const [original, letterEdit, edited, noted, staleNote] = assignEditTimes([
    donor('o', null, { notedAt: saved + 9000 }),
    donor('letter', 'o', { mtimeMs: saved + 5000 }),
    donor('edited', 'o', { mtimeMs: saved + 6000, textSha256: 'new' }),
    donor('noted', 'o', { notedAt: saved + 7000 }),
    donor('stale', 'o', { notedAt: saved - 7000 }),
  ]);
  assert.equal(original.editedAt, saved);
  assert.equal(letterEdit.untouchedCopy, true);
  assert.equal(edited.editedAt, saved + 6000);
  assert.equal(noted.untouchedCopy, false);
  assert.equal(noted.editedAt, saved + 7000);
  assert.equal(staleNote.untouchedCopy, true);
});

test('a cover receipt stands for the résumé it joined', () => {
  assert.equal(resumeRecordOf({ documentScope: 'cover' }), null);
  const kept = { jobId: 'r', reuseStamp: base };
  assert.equal(resumeRecordOf({ documentScope: 'cover', jobId: 'l', keptResume: kept }), kept);
  assert.equal(resumeRecordOf({ documentScope: 'resume', jobId: 'r', reuseStamp: base }).jobId, 'r');
});

test('a reused copy enters the improvement log only once it is edited or noted', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reuse-log-')));
  const html = text => `<html><body><div data-ic-document-panel="resume"><main class="page"><p>${text}</p></main></div></body></html>`;
  const state = () => JSON.parse(fs.readFileSync(path.join(root, 'application-improvement', 'state.json'), 'utf8'));
  try {
    const workspaceDir = path.join(root, 'job');
    await logReusedBaseline({ root, workspaceDir, html: html('Built APIs'), posting: 'p', appVersion: '1' });
    assert.equal(await logSavedBundle({ root, workspaceDir, html: html('Built APIs') }), null);
    assert.equal(state().pairs.length, 0);
    assert.equal(state().unmatchedSaves?.length || 0, 0);
    const pair = await logSavedBundle({ root, workspaceDir, html: html('Built REST APIs') });
    assert.equal(pair.reused, true);
    assert.equal(state().pairs.length, 1);
    assert.equal(state().reusedBaselines.length, 0);
    const noted = path.join(root, 'noted');
    await logReusedBaseline({ root, workspaceDir: noted, html: html('Ran ops'), posting: 'p', appVersion: '1' });
    await logBundleEditNotes({ root, workspaceDir: noted, editNotes: 'too short' });
    assert.equal(state().pairs.at(-1).editNotes, 'too short');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a reused pair carries its donor and never counts toward due, recurrence or the counter', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reuse-prov-')));
  const html = text => `<html><body><div data-ic-document-panel="resume"><main class="page"><p>${text}</p></main></div></body></html>`;
  const state = () => JSON.parse(fs.readFileSync(path.join(root, 'application-improvement', 'state.json'), 'utf8'));
  try {
    for (let i = 0; i < 6; i++) {
      const workspaceDir = path.join(root, `job-${i}`);
      const reusedFrom = { jobId: `donor-${i}`, company: `Acme ${i}`, title: 'Engineer' };
      await logReusedBaseline({ root, workspaceDir, html: html('Built APIs'), posting: 'p', appVersion: '1', reusedFrom });
      assert.deepEqual(state().reusedBaselines.at(-1).reusedFrom, reusedFrom);
      const before = state().countSinceSession || 0;
      const pair = await logSavedBundle({ root, workspaceDir, html: html(`Built REST APIs ${i}`) });
      assert.equal(pair.reused, true);
      assert.deepEqual(pair.reusedFrom, reusedFrom);
      assert.deepEqual(state().pairs.at(-1).reusedFrom, reusedFrom);
      assert.equal(state().countSinceSession || 0, before);
    }
    assert.equal(state().countSinceSession || 0, 0);
    assert.equal(state().pairs.length, 6);
    assert.deepEqual(recurringEditSections(state()), []);
    assert.equal(reusedPairsSinceSession(state()).length, 6);
    const status = await improvementStatus(root);
    assert.equal(status.count, 0);
    assert.equal(status.bundlesSinceSession, 0);
    assert.equal(status.due, false);
    assert.equal(status.earlyDue, false);
    assert.deepEqual(status.recurring, []);
    assert.equal(status.reusedEdits.count, 6);
    const first = status.reusedEdits.pairs.find(item => item.jobId === 'donor-0');
    assert.equal(first.company, 'Acme 0');
    assert.equal(first.title, 'Engineer');
    assert.equal(first.id, state().pairs[0].id);
    assert.ok(first.diffs > 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

const MIN = 60_000;
const chainDonors = () => {
  const text = 'Python Kubernetes Terraform';
  const t = iso => Date.parse(iso);
  const amazonSaved = '2025-12-15T10:00:00Z';
  return [
    { donorJobId: 'yardi', resumeJobId: 'yardi-r', reusedFrom: { jobId: 'wellsky' }, importedAt: '2025-12-16T09:42:00Z', mtimeMs: t('2025-12-16T09:42:00Z') + 500, resumeText: text },
    { donorJobId: 'wellsky', resumeJobId: 'wellsky-r', reusedFrom: { jobId: 'amazon' }, importedAt: '2025-12-16T03:32:00Z', mtimeMs: t('2025-12-16T03:32:00Z') + 500, resumeText: text },
    { donorJobId: 'amazon', resumeJobId: 'amazon-r', reusedFrom: null, importedAt: amazonSaved, mtimeMs: t('2025-12-16T03:29:00Z'), resumeText: text },
  ];
};
const rankIds = donors => rankReuseCandidates({ postingText: 'Python Kubernetes', careerText: 'Python Kubernetes', candidates: donors }).map(c => c.donorJobId);

test('an edited original outranks its untouched copies of identical text', () => {
  const donors = assignEditTimes(chainDonors());
  const by = Object.fromEntries(donors.map(d => [d.donorJobId, d]));
  assert.equal(by.amazon.untouchedCopy, false);
  assert.equal(by.wellsky.untouchedCopy, true);
  assert.equal(by.yardi.untouchedCopy, true);
  assert.equal(by.wellsky.editedAt, by.amazon.mtimeMs);
  assert.equal(by.yardi.editedAt, by.amazon.mtimeMs);
  assert.deepEqual(rankIds(donors), ['amazon']);
});

test('an edited copy outranks the original at equal text and fit', () => {
  const donors = assignEditTimes(chainDonors());
  const yardi = donors.find(d => d.donorJobId === 'yardi');
  yardi.mtimeMs = Date.parse('2025-12-17T00:00:00Z');
  assignEditTimes(donors);
  assert.equal(yardi.untouchedCopy, false);
  assert.deepEqual(rankIds(donors), ['yardi']);
});

test('a copy whose source is gone keeps its own time but stays an untouched copy', () => {
  const [donor] = assignEditTimes([{ donorJobId: 'x', resumeJobId: 'x-r', reusedFrom: { jobId: 'gone' }, importedAt: '2025-12-16T03:32:00Z', mtimeMs: Date.parse('2025-12-16T03:32:00Z') + 1000, resumeText: 'a' }]);
  assert.equal(donor.untouchedCopy, true);
  assert.equal(donor.editedAt, Date.parse('2025-12-16T03:32:00Z'));
});

test('reuse cycles do not loop', () => {
  const donors = assignEditTimes([
    { donorJobId: 'a', resumeJobId: 'a', reusedFrom: { jobId: 'b' }, importedAt: '2025-01-01T00:00:00Z', mtimeMs: 0, resumeText: 'a' },
    { donorJobId: 'b', resumeJobId: 'b', reusedFrom: { jobId: 'a' }, importedAt: '2025-01-02T00:00:00Z', mtimeMs: 0, resumeText: 'a' },
  ]);
  assert.ok(donors.every(d => Number.isFinite(d.editedAt)));
});

test('fit beats edit time', () => {
  const t = iso => Date.parse(iso);
  const fit = { donorJobId: 'fit', resumeText: 'Python Kubernetes', importedAt: '2025-01-01T00:00:00Z', editedAt: t('2025-01-01T00:00:00Z') };
  const recentEdit = { donorJobId: 'recent', resumeText: 'Python only', importedAt: '2025-01-01T00:00:00Z', editedAt: t('2025-06-01T00:00:00Z') + MIN };
  assert.deepEqual(rankIds([recentEdit, fit]), ['fit', 'recent']);
});

test('résumé edit notes are timed per folder; cover notes do not count', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reuse-notes-')));
  try {
    const dirs = ['resume', 'cover', 'none'].map(name => path.join(root, name));
    const html = '<html><body><div data-ic-document-panel="resume"><main class="page"><p>Built APIs</p></main></div></body></html>';
    for (const workspaceDir of dirs) await logReusedBaseline({ root, workspaceDir, html, posting: 'p', appVersion: '1' });
    await logBundleEditNotes({ root, workspaceDir: dirs[0], editNotes: 'Led with Python.', document: 'resume' });
    await logBundleEditNotes({ root, workspaceDir: dirs[1], editNotes: 'Shorter letter.', document: 'cover' });
    const [resume, cover, none] = await resumeNoteTimes({ root, workspaceDirs: dirs });
    assert.ok(resume > 0);
    assert.equal(cover, 0);
    assert.equal(none, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a donor offered for the renderer job is copied even when the frozen official-posting job differs', async () => {
  const { createResumeReuseHandlers } = await import('../apps/job-board/electron/ipc/resumeReuseHandlers.js');
  const diag = await import('../shared/electron/ipc/resumeReuseDiagnostics.js');
  diag.resetReuseDiagnosticsForTests();
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resume-reuse-frozen-')));
  try {
    const canvasFile = path.join(tmp, 'board.canvas.json');
    fs.writeFileSync(canvasFile, '{}');
    const canvas = await resolveCanvasProject(canvasFile);
    const donorId = '11111111-2222-4333-8444-555555555555';
    const out = path.join(canvas.canvasRoot, 'Applied Jobs', 'Acme', 'Remote', 'Engineer');
    fs.mkdirSync(out, { recursive: true });
    const html = '<html><body><div data-ic-document-panel="resume"><main class="page"><p>Built REST APIs in Python</p></main></div></body></html>';
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2]);
    const listing = '**Listing URL:** <https://example.com/jobs/1>\n\n---\nbody';
    const resultRaw = reuseResultRaw({ jobId: donorId, donorJobId: 'donor', applicationHtml: html });
    const audit = buildReuseAuditArtifact({
      jobId: donorId, job: { company: 'Acme', title: 'Engineer', location: 'Remote' }, donor: { donorJobId: 'donor', company: 'Old', title: 'Dev' },
      applicationHtml: html, resumePdf: pdf, jobListingMarkdown: listing, scrapedListingMarkdown: null, resultRaw,
    });
    fs.writeFileSync(path.join(out, 'Application.html'), html);
    fs.writeFileSync(path.join(out, 'Jane Doe Resume.pdf'), pdf);
    fs.writeFileSync(path.join(out, 'Original Job Listing.md'), listing);
    fs.writeFileSync(path.join(out, 'Generation Audit.json'), audit);
    const receiptsRoot = localAiHandoffReceiptsRoot(canvas.canvasRoot);
    fs.mkdirSync(receiptsRoot, { recursive: true });
    fs.writeFileSync(path.join(receiptsRoot, `${donorId}.json`), JSON.stringify({
      version: 2, jobId: donorId, canvasFilePath: canvas.canonicalCanvasFilePath, status: 'imported', listingKeys: ['https://example.com/jobs/1'],
      resultSha256: contentHash(resultRaw), importedAt: new Date().toISOString(), outputDir: out, documentScope: 'resume',
      reuseStamp: { ...base, variantAttrs: 'data-print="dual-pdf"' }, reusedFrom: { jobId: 'donor', company: 'Old', title: 'Dev' },
    }));
    const rendererJob = { company: 'Beta', title: 'Engineer', location: 'Remote' };
    // The official posting moves the job to Canada, which alone would make it an A4 page.
    const frozenJob = { ...rendererJob, location: 'Toronto, Canada' };
    const stageIn = ({ outDir }) => Object.fromEntries(
      ['resumeHtmlPath', 'resumePdfPath', 'jobListingPath', 'scrapedListingPath', 'generationAuditPath'].map(name => [name, path.join(outDir, name)]),
    );
    const handlers = createResumeReuseHandlers({
      resolveCanvasProject: async () => canvas,
      validateReuseJobAuthority: () => ({ job: frozenJob, scrapedListingMarkdown: '# scraped listing' }),
      loadReuseCareerText: async () => 'Python',
      formatOriginalJobListingMarkdown: () => 'listing',
      stageLocalApplicationWorkspaceArtifacts: async stageArgs => stageIn(stageArgs),
      writeLocalAiTerminalReceipt: async () => {},
      resumeNoteTimes: async dirs => dirs.map(() => 0),
    });
    const args = { canvasFilePath: canvasFile, job: rendererJob, careerSnapshotId: SNAP, resolutionId: 'r' };
    const found = await handlers.findReusableResume({}, args);
    assert.equal(found.candidate?.donorJobId, donorId);
    const reused = await handlers.reuseSavedResume({ sender: { id: 1 } }, { ...args, donorJobId: donorId });
    assert.equal(reused.reused, true);
    assert.equal(reused.donor.donorJobId, donorId);
    // A donor that is really gone is still refused, and its exclusion counts are recorded.
    const gone = await handlers.reuseSavedResume({ sender: { id: 1 } }, { ...args, donorJobId: 'missing-donor' });
    assert.equal(gone.reused, false);
    assert.equal(gone.reason, 'no-eligible-donor');
    const refusedEvent = diag.reuseDiagnosticsSnapshot().events.filter(e => e.type === 'action').pop();
    assert.equal(refusedEvent.outcome, 'refused');
    assert.deepEqual(refusedEvent.excluded, {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
