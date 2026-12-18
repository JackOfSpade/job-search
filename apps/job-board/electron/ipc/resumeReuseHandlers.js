// Main-process half of "reuse an existing résumé": find-reusable-resume (free,
// no AI) and reuse-saved-resume (a direct copy of the donor, with no AI check,
// saved by the unchanged save-application handler like any generated document).
import fs from 'node:fs';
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
import { recordReuseAction, recordReuseLookup } from '../../../../shared/electron/ipc/resumeReuseDiagnostics.js';
import { buildResumeDocument } from './resumeHtml.js';
import { resolveApplicationPdfPaths } from './applicationPdfFileNames.js';
import {
  buildReuseAuditArtifact, extractResumeMainHtml, isReuseEligible,
  rankReuseCandidates, reuseResultRaw, reuseResumeTextFromHtml, dropSupersededResumes, resumeRecordOf,
  resumeTextSha256,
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
      if (resumeRecordOf(receipt)) return true;
    } catch { /* unreadable receipts are never donors */ }
  }
  return false;
}

async function scanStampedBundles(canvas, receiptsRoot) {
  if (!await hasStampedReceipt(receiptsRoot)) return [];
  const verified = await readVerifiedSavedApplicationBundles(canvas);
  return verified.bundles.filter(bundle => resumeRecordOf(bundle.localApplication?.receipt));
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
  const entry = { key, mtimeMs: stat.mtimeMs, resumeText: reuseResumeTextFromHtml(html), main: extractResumeMainHtml(html) };
  donorTextCache.set(file, entry);
  return entry;
}

const EDIT_SLACK_MS = 2000;

// Gives each saved résumé the time the user last read or changed its text
// (`editedAt`) and whether it is an untouched copy. A generated résumé is read
// when it is saved; a copy only once it is edited or given edit notes, and until
// then it inherits its source's time.
export function assignEditTimes(saved) {
  const byId = new Map();
  for (const donor of saved) {
    if (donor.resumeJobId) byId.set(donor.resumeJobId, donor);
    if (donor.donorJobId) byId.set(donor.donorJobId, donor);
  }
  const savedAt = donor => Date.parse(donor.baseline?.at) || Date.parse(donor.importedAt) || 0;
  // Receipts written before the saved text's hash was kept only have the file time.
  const changed = donor => Number.isFinite(donor.mtimeMs) && (donor.baseline?.textSha256
    ? donor.textSha256 !== donor.baseline.textSha256
    : savedAt(donor) > 0 && donor.mtimeMs > savedAt(donor) + EDIT_SLACK_MS);
  // Notes older than the save belong to an earlier application in the folder.
  const noted = donor => !!donor.reusedFrom?.jobId && donor.notedAt > savedAt(donor);
  const ownTime = donor => {
    const times = [changed(donor) ? donor.mtimeMs : 0, noted(donor) ? donor.notedAt : 0];
    return Math.max(...times);
  };
  const sourceOf = donor => {
    const from = donor.reusedFrom?.jobId;
    const source = from ? byId.get(from) : null;
    return source && source !== donor ? source : null;
  };
  const timeOf = (donor, seen) => {
    if (ownTime(donor)) return ownTime(donor);
    const source = sourceOf(donor);
    if (!source || seen.has(source)) return savedAt(donor);
    seen.add(source);
    return timeOf(source, seen);
  };
  for (const donor of saved) {
    donor.editedAt = timeOf(donor, new Set([donor]));
    donor.untouchedCopy = !!donor.reusedFrom?.jobId && !ownTime(donor);
  }
  return saved;
}

async function eligibleDonors(canvas, job, careerSnapshotId, { donorJobId = null, excluded = {}, noteTimes = null } = {}) {
  const bump = key => { excluded[key] = (excluded[key] || 0) + 1; };
  const wanted = {
    careerSnapshotId,
    variantAttrs: applicationVariantAttrsForJob(job), targetPageCount: targetPageCountForJob(job),
  };
  const ownKeys = new Set(applicationListingKeys(job || {}));
  // Every saved résumé is read first: a fixed copy supersedes its relatives
  // even when this job cannot use it.
  const saved = [];
  for (const bundle of await stampedBundles(canvas)) {
    const receipt = bundle.localApplication.receipt;
    const record = resumeRecordOf(receipt);
    try {
      const dir = await resolveTrustedSavedApplicationOutputDirectory(canvas, receipt);
      const { resumeText, main, mtimeMs } = await donorDocument(dir);
      if (!resumeText || !main) continue;
      saved.push({
        donorJobId: bundle.localApplication.id, resumeJobId: record.jobId, reusedFrom: record.reusedFrom,
        company: bundle.role.company, title: bundle.role.title, listingKeys: bundle.listingKeys || [],
        importedAt: bundle.importedAt, resumeText, main, dir, record, mtimeMs,
        baseline: record.baseline, textSha256: resumeTextSha256(resumeText),
      });
    } catch { bump('unreadable'); /* a donor whose folder cannot be read is skipped */ }
  }
  const notedAt = noteTimes ? await noteTimes(saved.map(donor => donor.dir)).catch(() => []) : [];
  saved.forEach((donor, index) => { donor.notedAt = notedAt[index] || 0; });
  assignEditTimes(saved);
  const donors = [];
  const kept = dropSupersededResumes(saved);
  excluded.superseded = (excluded.superseded || 0) + (saved.length - kept.length);
  for (const donor of kept) {
    if (donorJobId && donor.donorJobId !== donorJobId) continue;
    if (!isReuseEligible(donor.record.reuseStamp, wanted)) { bump('ineligibleStamp'); continue; }
    if (donor.listingKeys.some(key => ownKeys.has(key))) { bump('sameListing'); continue; }
    try {
      const pdfPath = resolveApplicationPdfPaths(donor.dir, '').resume;
      const pdfStat = await fs.promises.lstat(pdfPath);
      if (!pdfStat.isFile() || pdfStat.isSymbolicLink()) continue;
      donors.push({ ...donor, pdfPath });
    } catch { bump('noPdf'); /* a donor without its PDF cannot be copied */ }
  }
  return donors;
}

const donorInfo = donor => (donor
  ? { donorJobId: donor.donorJobId, company: donor.company, title: donor.title }
  : null);

export function createResumeReuseHandlers(deps) {
  async function findReusableResume(_event, args = {}) {
    const startedAt = Date.now();
    const excluded = {};
    let outcome = 'error';
    let donorCount = 0;
    const pick = {};
    try {
      const result = await lookupReusableResume(args, excluded, count => { donorCount = count; }, pick);
      outcome = result.candidate ? 'candidate' : 'none';
      return result;
    } finally {
      recordReuseLookup({
        listingKey: applicationListingKeys(args.job || {})[0], outcome, donorCount, excluded, ms: Date.now() - startedAt,
        pick: outcome === 'candidate' ? pick : null,
      });
    }
  }

  async function lookupReusableResume({ canvasFilePath, job, careerSnapshotId } = {}, excluded, setDonorCount, pick = {}) {
    const canvas = await deps.resolveCanvasProject(canvasFilePath);
    if (typeof careerSnapshotId !== 'string' || !careerSnapshotId) return { candidate: null };
    const donors = await eligibleDonors(canvas, job, careerSnapshotId, { excluded, noteTimes: deps.resumeNoteTimes });
    setDonorCount(donors.length);
    if (!donors.length) return { candidate: null };
    // A snapshot id names immutable content, so its text is loaded once.
    if (!careerTextCache.has(careerSnapshotId)) {
      const loading = deps.loadReuseCareerText(careerSnapshotId);
      careerTextCache.set(careerSnapshotId, loading);
      loading.catch(() => careerTextCache.delete(careerSnapshotId));
    }
    const careerText = await careerTextCache.get(careerSnapshotId);
    const [best] = rankReuseCandidates({ postingText: deps.formatOriginalJobListingMarkdown(job), careerText, candidates: donors });
    if (best) {
      const text = best.resumeText.replace(/\s+/g, ' ').trim();
      Object.assign(pick, {
        savedAt: Date.parse(best.importedAt) || null,
        editedAt: best.editedAt,
        untouchedCopy: !!best.untouchedCopy,
        sameTextCount: donors.filter(d => d.resumeText.replace(/\s+/g, ' ').trim() === text).length,
      });
    }
    return { candidate: donorInfo(best) };
  }

  async function reuseSavedResume(event, args = {}) {
    const startedAt = Date.now();
    const action = { kind: 'use-anyway', outcome: 'error', reason: 'error' };
    const excluded = {};
    try {
      const result = await runReuseSavedResume(event, args, excluded);
      action.outcome = result.reused ? 'reused' : 'refused';
      action.reason = result.reused ? 'copied' : result.reason;
      if (!result.reused) action.excluded = excluded;
      return result;
    } finally {
      recordReuseAction({ ...action, ms: Date.now() - startedAt });
    }
  }

  async function runReuseSavedResume(event, args = {}, excluded = {}) {
    const { canvasFilePath, careerSnapshotId, donorJobId = null } = args;
    const canvas = await deps.resolveCanvasProject(canvasFilePath);
    const frozen = deps.validateReuseJobAuthority({ job: args.job, resolutionId: args.resolutionId });
    if (!donorJobId) return { reused: false, donor: null, missing: [], reason: 'donor-required' };
    // Eligibility is judged on the renderer's job (args.job), the same input the
    // free lookup used to offer this donor. frozen.job overlays the official
    // posting's location/title/description, which can change variantAttrs and
    // refuse an offered résumé. It is refused only if the library really changed.
    const donors = await eligibleDonors(canvas, args.job, careerSnapshotId, { donorJobId, excluded, noteTimes: deps.resumeNoteTimes });
    if (!donors.length) return { reused: false, donor: null, missing: [], reason: 'no-eligible-donor' };
    return copyDonor({ event, canvas, frozen, donor: donors[0], careerSnapshotId });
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
        documentScope: 'resume', resumeMainHtml: main, variantAttrs: donor.record.reuseStamp.renderVariantAttrs ?? donor.record.reuseStamp.variantAttrs, docId: jobId,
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
      const pageCount = donor.record.pageCount;
      const stamp = donor.record.reuseStamp;
      registerPendingApplicationWorkspace({
        workDir, senderId: event.sender.id, company: job.company || job.postedBy, candidateName, documentScope: 'resume',
        location: typeof job.location === 'string' ? job.location : '',
        resumeHtmlPath: staged.resumeHtmlPath, resumePdfPath: staged.resumePdfPath, coverLetterPdfPath: null,
        jobListingPath: staged.jobListingPath, scrapedListingPath: staged.scrapedListingPath, generationAuditPath: staged.generationAuditPath,
        generationLogPath: null,
        resumePdfPageCount: Number.isSafeInteger(pageCount) && pageCount > 0 ? pageCount : null,
        generationAuditJobId: jobId, generationAuditRequired: false, careerSnapshotId, skipEditLog: true, reusedFrom,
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
