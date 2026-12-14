// Main-process half of "reuse an existing résumé": find-reusable-resume (free,
// no AI) and reuse-saved-resume (one AI check, then a copy that is saved by the
// unchanged save-application handler like any generated document).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { handleSafe } from '../../../../shared/electron/ipc/ipcUtils.js';
import { logger } from '../../../../shared/electron/logger.js';
import {
  localAiHandoffReceiptsRoot, readOwnedFile, readVerifiedSavedApplicationBundles, MAX_SAVED_APPLICATION_HTML_BYTES,
  resolveTrustedSavedApplicationOutputDirectory,
} from '../../../../shared/electron/ipc/savedApplicationReceipts.js';
import { applicationListingKeys } from '../../../../shared/src/utils/applicationBundleIdentity.js';
import { ensureDirectoryWithinRoot } from '../../../../shared/electron/utils/pathSafety.js';
import { applicationVariantAttrsForJob, registerPendingApplicationWorkspace, targetPageCountForJob } from './jobApplication.js';
import { buildResumeDocument } from './resumeHtml.js';
import { resolveApplicationPdfPaths } from './applicationPdfFileNames.js';
import {
  buildReuseAuditArtifact, buildReuseCheckPrompt, evaluateReuseAnswer, extractResumeMainHtml, isReuseEligible,
  rankReuseCandidates, resumeRulesDigest, reuseResultRaw, reuseResumeTextFromHtml,
} from './resumeReuse.js';

const scanCache = new Map();
const donorTextCache = new Map();
const careerTextCache = new Map();

async function hasStampedReceipt(receiptsRoot) {
  const entries = await fs.promises.readdir(receiptsRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const raw = await fs.promises.readFile(path.join(receiptsRoot, entry.name), 'utf8');
      if (raw.length > 64_000) continue;
      const receipt = JSON.parse(raw);
      if (receipt?.reuseStamp && receipt.documentScope !== 'cover') return true;
    } catch { /* unreadable receipts are never donors */ }
  }
  return false;
}

async function scanStampedBundles(canvas, receiptsRoot) {
  if (!await hasStampedReceipt(receiptsRoot)) return [];
  const verified = await readVerifiedSavedApplicationBundles(canvas);
  return verified.bundles.filter(bundle => bundle.localApplication?.receipt?.reuseStamp
    && bundle.localApplication.receipt.documentScope !== 'cover');
}

// Every card asks on mount, so one scan is shared until the receipts folder
// changes (receipts are written by rename, which moves its mtime).
async function stampedBundles(canvas) {
  const receiptsRoot = localAiHandoffReceiptsRoot(canvas.canvasRoot);
  const stat = await fs.promises.stat(receiptsRoot).catch(() => null);
  if (!stat) return [];
  const key = `${canvas.canonicalCanvasFilePath}\n${stat.mtimeMs}`;
  const cached = scanCache.get(receiptsRoot);
  if (cached?.key === key) return cached.bundles;
  const bundles = scanStampedBundles(canvas, receiptsRoot);
  scanCache.set(receiptsRoot, { key, bundles });
  bundles.catch(() => scanCache.delete(receiptsRoot));
  return bundles;
}

// The saved file can be hand-edited and synced, so its text is re-read only
// when the file itself changes.
async function donorDocument(dir) {
  const file = path.join(dir, 'Application.html');
  const stat = await fs.promises.lstat(file);
  const key = `${stat.mtimeMs}:${stat.size}`;
  const cached = donorTextCache.get(file);
  if (cached?.key === key) return cached;
  const html = await readOwnedFile(dir, file, { maxBytes: MAX_SAVED_APPLICATION_HTML_BYTES });
  const entry = { key, resumeText: reuseResumeTextFromHtml(html), main: extractResumeMainHtml(html) };
  donorTextCache.set(file, entry);
  return entry;
}

async function eligibleDonors(canvas, job, careerSnapshotId, { donorJobId = null } = {}) {
  const wanted = {
    careerSnapshotId, rulesDigest: resumeRulesDigest(),
    variantAttrs: applicationVariantAttrsForJob(job), targetPageCount: targetPageCountForJob(job),
  };
  const ownKeys = new Set(applicationListingKeys(job || {}));
  const donors = [];
  for (const bundle of await stampedBundles(canvas)) {
    const receipt = bundle.localApplication.receipt;
    if (donorJobId && bundle.localApplication.id !== donorJobId) continue;
    if (!isReuseEligible(receipt.reuseStamp, wanted)) continue;
    if ((bundle.listingKeys || []).some(key => ownKeys.has(key))) continue;
    try {
      const dir = await resolveTrustedSavedApplicationOutputDirectory(canvas, receipt);
      const pdfPath = resolveApplicationPdfPaths(dir, '').resume;
      const pdfStat = await fs.promises.lstat(pdfPath);
      if (!pdfStat.isFile() || pdfStat.isSymbolicLink()) continue;
      const { resumeText, main } = await donorDocument(dir);
      if (!resumeText || !main) continue;
      donors.push({
        donorJobId: bundle.localApplication.id, company: bundle.role.company, title: bundle.role.title,
        importedAt: bundle.importedAt, resumeText, main, dir, pdfPath, receipt,
      });
    } catch { /* a donor whose folder cannot be read is skipped */ }
  }
  return donors;
}

const donorInfo = donor => (donor ? { donorJobId: donor.donorJobId, company: donor.company, title: donor.title } : null);

async function defaultRunCheck({ prompt, signal }) {
  const runner = await import('./claudeApplicationRunner.js');
  const binary = runner.resolveClaudeBinary({ env: process.env, homedir: os.homedir() });
  const env = runner.claudeChildEnv(process.env, path.dirname(binary));
  const result = await runner.runClaudeStage({ text: prompt, signal, binary, env, cwd: os.tmpdir(), model: 'opus', effort: 'low', tools: '' });
  return result.text;
}

export function createResumeReuseHandlers(deps) {
  const runCheck = deps.runCheck || defaultRunCheck;

  async function findReusableResume(_event, { canvasFilePath, job, careerSnapshotId } = {}) {
    const canvas = await deps.resolveCanvasProject(canvasFilePath);
    if (typeof careerSnapshotId !== 'string' || !careerSnapshotId) return { candidate: null };
    const donors = await eligibleDonors(canvas, job, careerSnapshotId);
    if (!donors.length) return { candidate: null };
    // A snapshot id names immutable content, so its text is loaded once.
    if (!careerTextCache.has(careerSnapshotId)) {
      const loading = deps.loadReuseCareerText(careerSnapshotId);
      careerTextCache.set(careerSnapshotId, loading);
      loading.catch(() => careerTextCache.delete(careerSnapshotId));
    }
    const careerText = await careerTextCache.get(careerSnapshotId);
    const [best] = rankReuseCandidates({ postingText: deps.formatOriginalJobListingMarkdown(job), careerText, candidates: donors });
    return { candidate: donorInfo(best) };
  }

  async function reuseSavedResume(event, args = {}, signal = null) {
    const { canvasFilePath, careerSnapshotId, donorJobId = null, useAnyway = false } = args;
    const canvas = await deps.resolveCanvasProject(canvasFilePath);
    const frozen = deps.validateReuseJobAuthority({ job: args.job, resolutionId: args.resolutionId });
    const donors = await eligibleDonors(canvas, frozen.job, careerSnapshotId, { donorJobId: useAnyway ? donorJobId : null });
    if (!donors.length) return { reused: false, donor: null, missing: [], reason: 'no-eligible-donor' };
    let donor;
    if (useAnyway) {
      if (!donorJobId) return { reused: false, donor: null, missing: [], reason: 'donor-required' };
      donor = donors[0];
    } else {
      const careerText = await deps.loadReuseCareerText(careerSnapshotId);
      const postingText = deps.formatOriginalJobListingMarkdown(frozen.job, { audience: 'bundle' });
      const ranked = rankReuseCandidates({ postingText, careerText, candidates: donors });
      const resumeTexts = ranked.map(candidate => candidate.resumeText);
      const prompt = buildReuseCheckPrompt({ postingText, careerText, resumeTexts });
      const raw = await runCheck({ prompt, signal });
      const verdict = evaluateReuseAnswer({ raw, resumeTexts });
      if (!verdict.valid || verdict.pickId == null) {
        const best = verdict.valid
          ? verdict.resumes.reduce((a, b) => (b.missingRequired.length < a.missingRequired.length ? b : a))
          : null;
        const bestIndex = best ? verdict.resumes.indexOf(best) : 0;
        return {
          reused: false, donor: donorInfo(ranked[bestIndex] || ranked[0] || null),
          missing: best ? best.missingRequired : [],
          reason: verdict.valid ? 'missing-requirements' : (verdict.empty ? 'nothing-in-common' : 'unusable-check'),
        };
      }
      donor = ranked[verdict.resumes.findIndex(entry => entry.id === verdict.pickId)];
    }
    return copyDonor({ event, canvas, frozen, donor, careerSnapshotId });
  }

  async function copyDonor({ event, canvas, frozen, donor, careerSnapshotId }) {
    const jobId = crypto.randomUUID();
    const reuseRoot = await ensureDirectoryWithinRoot(canvas.canvasRoot, path.join(canvas.canvasRoot, '.local-ai', 'reuse'), {
      mode: 0o700, label: 'The canvas .local-ai/reuse folder',
    });
    const workDir = await ensureDirectoryWithinRoot(reuseRoot, path.join(reuseRoot, jobId), { mode: 0o700, label: 'Résumé reuse workspace' });
    try {
      const { main } = donor;
      const resumePdf = await fs.promises.readFile(donor.pdfPath);
      const job = frozen.job;
      const candidateName = path.basename(donor.pdfPath).endsWith(' Resume.pdf')
        ? path.basename(donor.pdfPath).slice(0, -' Resume.pdf'.length) : '';
      const jobListingMarkdown = deps.formatOriginalJobListingMarkdown(job, { audience: 'bundle' });
      const applicationHtml = buildResumeDocument({
        documentScope: 'resume', resumeMainHtml: main, variantAttrs: donor.receipt.reuseStamp.renderVariantAttrs ?? donor.receipt.reuseStamp.variantAttrs, docId: jobId,
        jobContext: { title: job.title || '', company: job.company || '', location: job.location || '' },
        downloadBundle: {
          company: job.company || job.postedBy || '', candidateName, jobUrl: job.url || '', listingLinkUrl: job.listingLinkUrl || '',
          officialPosting: job.officialPosting || undefined, jobMarkdown: jobListingMarkdown, postingVariants: job.postingVariants || [],
        },
      });
      const resultRaw = reuseResultRaw({ jobId, donorJobId: donor.donorJobId, applicationHtml });
      const reusedFrom = { jobId: donor.donorJobId, company: donor.company, title: donor.title };
      const audit = buildReuseAuditArtifact({
        jobId, job, donor, applicationHtml, resumePdf, jobListingMarkdown, scrapedListingMarkdown: frozen.scrapedListingMarkdown, resultRaw,
      });
      const staged = await deps.stageLocalApplicationWorkspaceArtifacts({
        outDir: workDir, applicationHtml, resumePdf, coverLetterPdf: null, jobListingMarkdown,
        scrapedListingMarkdown: frozen.scrapedListingMarkdown, generationAuditArtifact: audit, generationLog: null,
      });
      const pageCount = donor.receipt.resume?.pageCount;
      const stamp = donor.receipt.reuseStamp;
      registerPendingApplicationWorkspace({
        workDir, senderId: event.sender.id, company: job.company || job.postedBy, candidateName, documentScope: 'resume',
        location: typeof job.location === 'string' ? job.location : '',
        resumeHtmlPath: staged.resumeHtmlPath, resumePdfPath: staged.resumePdfPath, coverLetterPdfPath: null,
        jobListingPath: staged.jobListingPath, scrapedListingPath: staged.scrapedListingPath, generationAuditPath: staged.generationAuditPath,
        generationLogPath: null,
        resumePdfPageCount: Number.isSafeInteger(pageCount) && pageCount > 0 ? pageCount : null,
        generationAuditJobId: jobId, generationAuditRequired: false, careerSnapshotId, skipEditLog: true,
        attemptId: `reuse-${jobId}`,
        cleanupOnDiscard: true, cleanupOnSaveFailure: true,
        onSuccessfulSave: async ({ dir: savedOutputDir } = {}) => {
          await deps.writeLocalAiTerminalReceipt({
            canvasRoot: canvas.canvasRoot, canvasFilePath: canvas.canonicalCanvasFilePath, jobId, resultRaw,
            resumeFit: { pageCount: Number.isFinite(pageCount) ? pageCount : null, attempts: [] }, coverLetterFit: {},
            targetPageCount: stamp.targetPageCount, outputDir: savedOutputDir, job, documentScope: 'resume',
            reuseStamp: stamp, reusedFrom,
          });
        },
        artifactData: {
          resumeHtml: applicationHtml, resumePdf, coverLetterPdf: null, jobListing: jobListingMarkdown,
          scrapedListing: frozen.scrapedListingMarkdown, generationAudit: audit, generationLog: null,
        },
      });
      logger.info(`[ResumeReuse] Prepared reused résumé ${jobId} from ${donor.donorJobId}`);
      return {
        reused: true, donor: donorInfo(donor),
        localJob: {
          id: jobId, company: job.company || job.postedBy || '', candidateName, workDir,
          resumeHtmlPath: staged.resumeHtmlPath, resumePdfPath: staged.resumePdfPath, coverLetterPdfPath: null,
          jobListingPath: staged.jobListingPath, scrapedListingPath: staged.scrapedListingPath,
          generationAuditPath: staged.generationAuditPath, generationLogPath: null,
        },
      };
    } catch (error) {
      await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  return { findReusableResume, reuseSavedResume };
}

export function registerResumeReuseHandlers(deps) {
  const handlers = createResumeReuseHandlers(deps);
  handleSafe('find-reusable-resume', handlers.findReusableResume);
  handleSafe('reuse-saved-resume', handlers.reuseSavedResume);
}
