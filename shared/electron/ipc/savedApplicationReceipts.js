// Saved application bundles as their receipts record them: read-only, used by both apps.
import { applicationListingKeys, officialPostingUrlKeys } from '../../src/utils/applicationBundleIdentity.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { rawCanvasRecoveryPath, resolveCanvasRecoveryPath } from './canvasRecoveryPaths.js';
import { isWithinDirectory } from '../utils/pathSafety.js';
import { savedDocumentsFromHtml } from './applicationDocumentScope.js';

export const JOB_ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export const MAX_RESULT_BYTES = 1_000_000;

export const LOCAL_AI_HANDOFF_RECEIPTS_DIR = 'handoff-receipts';

export const MAX_SAVED_APPLICATION_HTML_BYTES = 8 * 1024 * 1024;

export function contentHash(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

export async function resolveCanvasProject(canvasFilePath) {
  if (typeof canvasFilePath !== 'string' || !canvasFilePath.trim() || !path.isAbsolute(canvasFilePath)) {
    throw new Error('Save this canvas to a file before using Local AI.');
  }
  const rawRequested = rawCanvasRecoveryPath(canvasFilePath);
  const aliased = resolveCanvasRecoveryPath(canvasFilePath);
  // A Finder rename preserves the same local project root, so legacy manifests
  // carrying the old spelling can keep polling/importing. Do not redirect a
  // cross-directory Save As into another application's .local-ai root.
  const requested = rawRequested && aliased && path.dirname(rawRequested) === path.dirname(aliased)
    ? aliased
    : rawRequested;
  const stat = await fs.promises.lstat(requested);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('The active canvas must be a regular saved file for Local AI.');
  const canonicalCanvasFilePath = await fs.promises.realpath(requested);
  return { canonicalCanvasFilePath, canvasRoot: await fs.promises.realpath(path.dirname(canonicalCanvasFilePath)) };
}

// READ-ONLY resolver for saved bundles. A workspace file that was renamed or
// removed leaves receipts recording its old path; when the file is missing
// (ENOENT) but its parent is a real directory, the old path is still a valid
// owner identity inside that folder. Every other failure (non-regular file,
// symlink, missing folder) keeps resolveCanvasProject's behaviour. Never use
// this for queueing, importing, saving or discarding.
export async function resolveCanvasProjectForRead(canvasFilePath) {
  try {
    return await resolveCanvasProject(canvasFilePath);
  } catch (error) {
    if (error?.code !== 'ENOENT' || typeof canvasFilePath !== 'string' || !path.isAbsolute(canvasFilePath)) throw error;
    const requested = path.resolve(rawCanvasRecoveryPath(canvasFilePath) || canvasFilePath);
    const parent = path.dirname(requested);
    const parentStat = await fs.promises.lstat(parent).catch(() => null);
    if (!parentStat || !parentStat.isDirectory() || parentStat.isSymbolicLink()) throw error;
    const canvasRoot = await fs.promises.realpath(parent);
    return { canonicalCanvasFilePath: path.join(canvasRoot, path.basename(requested)), canvasRoot, missing: true };
  }
}

// The private job folder is removed as soon as a completed application is
// saved. Keep this compact, app-authored receipt beside it so the same manual
// coding-agent session can observe the terminal import and its final measurements.
// It intentionally contains no candidate or document content.
export function localAiHandoffReceiptsRoot(canvasRoot) {
  return path.join(canvasRoot, '.local-ai', LOCAL_AI_HANDOFF_RECEIPTS_DIR);
}

// What a saved folder holds now. Reading the file rather than remembering what
// was generated is what lets a letter removed from the page free its button.
// null means the folder could not answer; callers then keep their current view.
export async function readSavedApplicationDocuments(canvas, receipt) {
  try {
    const dir = await resolveTrustedSavedApplicationOutputDirectory(canvas, receipt);
    return savedDocumentsFromHtml(await readOwnedFile(dir, path.join(dir, 'Application.html'), { maxBytes: MAX_SAVED_APPLICATION_HTML_BYTES }));
  } catch { return null; }
}

export async function readLocalAiTerminalReceipt(canvasRoot, canvasFilePath, jobId) {
  const receiptsRoot = path.resolve(localAiHandoffReceiptsRoot(canvasRoot));
  try {
    const raw = await readOwnedFile(receiptsRoot, path.join(receiptsRoot, `${jobId}.json`), { maxBytes: 64_000 });
    let receipt;
    try { receipt = JSON.parse(raw); }
    catch { return null; }
    return (receipt?.version === 1 || receipt?.version === 2) && receipt?.jobId === jobId && receipt?.status === 'imported'
      && typeof receipt?.canvasFilePath === 'string' && path.isAbsolute(receipt.canvasFilePath)
      && path.resolve(receipt.canvasFilePath) === path.resolve(canvasFilePath)
      && typeof receipt?.resultSha256 === 'string' && /^[a-f0-9]{64}$/i.test(receipt.resultSha256)
      ? receipt
      : null;
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

// The shared containment boundary behind BOTH the reveal-after-the-fact call
// above and the status poll's missing-output check below. It re-derives the
// exact directory from the durable, app-authored receipt (never a path a
// caller supplies) and revalidates it against the canvas root: resolved
// containment, a real (non-symlink, non-root) directory, and a realpath that
// stays inside the canvas root. A missing folder surfaces as the native
// ENOENT code (fs.promises.realpath), which is how the status caller
// distinguishes a genuinely deleted bundle from a tampered/escaped path that
// must never be presented as a healthy save.
export async function resolveTrustedSavedApplicationOutputDirectory(canvas, receipt) {
  if (!receipt || typeof receipt.outputDir !== 'string' || !receipt.outputDir) {
    throw new Error('No saved application bundle is recorded for this job.');
  }
  const resolvedRoot = path.resolve(canvas.canvasRoot);
  const resolvedDir = path.resolve(receipt.outputDir);
  if (!isWithinDirectory(resolvedRoot, resolvedDir) || resolvedDir === resolvedRoot) {
    throw new Error('Saved application bundle path escaped the canvas folder.');
  }
  const [realRoot, realDir] = await Promise.all([
    fs.promises.realpath(resolvedRoot),
    fs.promises.realpath(resolvedDir),
  ]);
  if (realRoot !== resolvedRoot || !isWithinDirectory(realRoot, realDir) || realDir === realRoot) {
    throw new Error('Saved application bundle directory is not trusted.');
  }
  const stat = await fs.promises.lstat(realDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('Saved application bundle directory is not trusted.');
  }
  return realDir;
}

// `label` names the file in every sentence this function raises. It used to
// say "result" for all of them, so a manifest too large to open, an input
// record replaced by a symlink and a corrupted career corpus all reported
// themselves as a defect in a result the reader had not got to yet.
export async function readOwnedFile(root, candidate, { maxBytes = MAX_RESULT_BYTES, label = 'result', encoding = 'utf8' } = {}) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  if (!isWithinDirectory(resolvedRoot, resolved)) throw new Error(`Local AI ${label} escaped its job folder.`);
  const [rootStat, stat] = await Promise.all([
    fs.promises.lstat(resolvedRoot),
    fs.promises.lstat(resolved),
  ]);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Local AI job root is not trusted.');
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Local AI ${label} must be a regular file, not a link.`);
  if (stat.size > maxBytes) throw new Error(`Local AI ${label} is too large.`);
  const [realRoot, realFile] = await Promise.all([
    fs.promises.realpath(resolvedRoot),
    fs.promises.realpath(resolved),
  ]);
  if (realRoot !== resolvedRoot || !isWithinDirectory(realRoot, realFile)) {
    throw new Error(`Local AI ${label} resolved outside its trusted job folder.`);
  }

  const noFollow = Number.isInteger(fs.constants.O_NOFOLLOW) ? fs.constants.O_NOFOLLOW : 0;
  let handle;
  try {
    handle = await fs.promises.open(resolved, fs.constants.O_RDONLY | noFollow);
    const openedStat = await handle.stat();
    if (!openedStat.isFile()
      || openedStat.dev !== stat.dev
      || openedStat.ino !== stat.ino) {
      throw new Error(`Local AI ${label} changed while it was being validated.`);
    }
    if (openedStat.size > maxBytes) throw new Error(`Local AI ${label} is too large.`);
    return await handle.readFile(encoding == null ? undefined : { encoding });
  } finally {
    await handle?.close().catch(() => {});
  }
}

// Read-only restoration after Board Clear/rebuild, including hidden/nested cards.
export async function readVerifiedSavedApplicationBundles(canvas) {
  const root = localAiHandoffReceiptsRoot(canvas.canvasRoot);
  const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const bundles = [];
  let unavailable = 0;
  let otherCanvas = 0;
  const receiptsRoot = path.resolve(root);
  // Sibling canvases share this folder's receipts. Resolve each distinct
  // canvas path once; null means it is not a sibling (missing, elsewhere, link).
  const ownerCache = new Map();
  const resolveSiblingOwner = (canvasFilePath) => {
    if (!ownerCache.has(canvasFilePath)) {
      ownerCache.set(canvasFilePath, resolveCanvasProjectForRead(canvasFilePath)
        .then(owner => (owner.canvasRoot === canvas.canvasRoot ? owner.canonicalCanvasFilePath : null), () => null));
    }
    return ownerCache.get(canvasFilePath);
  };
  for (const entry of entries) {
    const jobId = entry.name.slice(0, -5);
    if (!entry.isFile() || !entry.name.endsWith('.json') || !JOB_ID_RE.test(jobId)) continue;
    try {
      let recorded;
      try { recorded = JSON.parse(await readOwnedFile(receiptsRoot, path.join(receiptsRoot, entry.name), { maxBytes: 64_000 }))?.canvasFilePath; }
      catch (error) {
        if (error instanceof SyntaxError || error?.code === 'ENOENT') continue;
        throw error;
      }
      if (typeof recorded !== 'string' || !recorded || !path.isAbsolute(recorded)) continue;
      let ownerCanvasFilePath = canvas.canonicalCanvasFilePath;
      if (path.resolve(recorded) !== path.resolve(canvas.canonicalCanvasFilePath)) {
        ownerCanvasFilePath = await resolveSiblingOwner(recorded);
        if (!ownerCanvasFilePath) continue;
      }
      const receipt = await readLocalAiTerminalReceipt(canvas.canvasRoot, ownerCanvasFilePath, jobId);
      if (!receipt || receipt.version !== 2) continue;
      const dir = await resolveTrustedSavedApplicationOutputDirectory(canvas, receipt);
      let listingKeys = receipt.listingKeys;
      let audit = null;
      let listing = null;
      if (!Array.isArray(listingKeys) || !listingKeys.length) {
        // Legacy receipts lack identity. Require the generation audit to bind
        // both the receipt and exact listing bytes before using its header URL.
        audit = JSON.parse(await readOwnedFile(dir, path.join(dir, 'Generation Audit.json'), { maxBytes: 4 * 1024 * 1024 }));
        listing = await readOwnedFile(dir, path.join(dir, 'Original Job Listing.md'), { maxBytes: 4 * 1024 * 1024 });
        if (audit.jobId !== jobId || audit.finalArtifacts?.resultSha256 !== receipt.resultSha256
          || audit.finalArtifacts?.originalJobListingSha256 !== contentHash(listing)) continue;
        const header = listing.split(/\r?\n---\r?\n/)[0];
        const url = /^\*\*Listing URL:\*\*[ \t]+<([^>\r\n]+)>[ \t]*$/m.exec(header)?.[1];
        listingKeys = applicationListingKeys({ url });
      }
      // A regenerated folder must never adopt an older receipt's job id.
      audit ??= JSON.parse(await readOwnedFile(dir, path.join(dir, 'Generation Audit.json'), { maxBytes: 4 * 1024 * 1024 }));
      if (audit.jobId !== jobId || audit.finalArtifacts?.resultSha256 !== receipt.resultSha256) continue;
      // Receipts written before the employer posting joined the listing
      // identity lack its key. The saved listing header records it, and the
      // audit binds that file's exact bytes. A bundle whose header cannot be
      // read keeps the keys it has.
      try {
        listing ??= await readOwnedFile(dir, path.join(dir, 'Original Job Listing.md'), { maxBytes: 4 * 1024 * 1024 });
        if (audit.finalArtifacts?.originalJobListingSha256 === contentHash(listing)) {
          const header = listing.split(/\r?\n---\r?\n/)[0];
          const official = /^\*\*Official posting:\*\*[ \t]+<([^>\r\n]+)>[ \t]*$/m.exec(header)?.[1];
          if (official && /^\*\*Official posting check:\*\*[ \t]+(?:Exact official posting verified|Previously verified official posting)/m.test(header)) {
            listingKeys = [...new Set([...listingKeys, ...officialPostingUrlKeys(official)])].sort();
          }
        }
      } catch { /* scraped-link keys still identify this bundle */ }
      const auditJob = audit.job && typeof audit.job === 'object' ? audit.job : {};
      const str = value => (typeof value === 'string' ? value : '');
      bundles.push({ listingKeys, importedAt: receipt.importedAt,
        role: { company: str(auditJob.company), title: str(auditJob.title), location: str(auditJob.location) },
        listingUrl: listingKeys.find(key => typeof key === 'string' && /^https:\/\//i.test(key)) || '',
        localApplication: {
        id: jobId, status: 'saved', canvasFilePath: ownerCanvasFilePath,
        savedDir: dir, receipt, message: 'Application bundle restored from its saved receipt.',
        ...(await readSavedApplicationDocuments(canvas, receipt).then(savedDocuments => savedDocuments ? { savedDocuments } : {})),
      } });
      if (ownerCanvasFilePath !== canvas.canonicalCanvasFilePath) otherCanvas++;
    } catch { unavailable++; }
  }
  return { bundles, unavailable, otherCanvas };
}

export async function loadAppliedListingKeys(canvasFilePath) {
  const canvas = await resolveCanvasProject(canvasFilePath);
  const { bundles } = await readVerifiedSavedApplicationBundles(canvas);
  return new Set(bundles.flatMap(bundle => bundle.listingKeys));
}
