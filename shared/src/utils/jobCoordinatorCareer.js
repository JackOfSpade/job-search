/**
 * One career data per Job Search Coordinator.
 *
 * Career files are dropped on the Coordinator, compiled once into an immutable
 * career snapshot, and saved on the Coordinator as `data.career`. Every Job
 * Search joined to it (its members) carries a copy of that one career data, so
 * the member-level run code (preparation, admission, coverage) keeps reading
 * the same fields it always read. Members joined to a Coordinator take no
 * career files of their own.
 *
 * `planCoordinatorCareer` is the one rule for both a saved canvas being opened
 * (the schema migration) and a member being joined at runtime:
 *   - A Coordinator with approved career data copies it onto every member whose
 *     copy differs. A member's own, different career data is replaced, and the
 *     replacement is recorded on the Coordinator (never silently).
 *   - A Coordinator with no career data (field absent or null) takes one from
 *     its members: the career snapshot held by the most members, ties broken
 *     by canvas edge order. Members holding a different snapshot are replaced
 *     and recorded the same way.
 *   - A Coordinator whose career files are compiling, or failed, changes
 *     nothing until they are approved.
 * Pure: no React, no IPC.
 */
import { getCoordinatorMembers, getMemberCoordinatorId, JOB_COORDINATOR_TYPE } from './jobCoordinatorTopology.js';
import { careerImportCompilationAdmission } from './jobCareerCompilationReceipt.js';
import { buildJobHubCareerClearPatch } from './hubDropEligibility.js';

/** At most this many replacement records are kept on a Coordinator. */
export const COORDINATOR_CAREER_REPLACED_LIMIT = 20;

/** Member hub states during which a copy is not written (the member is mid-way through its own work). */
const MEMBER_BUSY_STATES = new Set([
  'analyzing', 'parsing', 'querying', 'researching', 'scoring', 'searching',
  'queued', 'interpreting-preferences', 'evaluating-preferences',
]);

/** Coordinator hub states during which its members are frozen into a run. */
const COORDINATOR_RUNNING_STATES = new Set(['queued', 'interpreting-preferences', 'querying', 'searching']);

const SNAPSHOT_ID = /^[a-f0-9]{64}$/u;

const text = value => (typeof value === 'string' && value.trim() ? value.trim() : null);
const snapshotId = value => {
  const id = text(value);
  return id && SNAPSHOT_ID.test(id) ? id : null;
};
const fileNameOf = path => (typeof path === 'string' ? path.split(/[\\/]/).pop() || '' : '');

function filePathsOf(data) {
  const paths = [];
  for (const value of [data?.careerFilePaths, data?.filePaths, data?.filePath]) {
    for (const path of Array.isArray(value) ? value : [value]) {
      if (typeof path === 'string' && path && !paths.includes(path)) paths.push(path);
    }
  }
  return paths;
}

/** The career data a Job Search holds, when it holds an approved snapshot and its stored profile; else null. */
export function memberCareerOf(data) {
  if (!data || typeof data !== 'object') return null;
  const admission = careerImportCompilationAdmission(data, { generation: data.careerImportGeneration });
  if (admission.kind !== 'approved') return null;
  const id = snapshotId(admission.receipt?.careerSnapshotId);
  if (!id || !data.resumeProfile || typeof data.resumeProfile !== 'object') return null;
  const filePaths = filePathsOf(data);
  return {
    status: 'approved',
    snapshotId: id,
    generation: data.careerImportGeneration,
    compilation: admission.receipt,
    profile: data.resumeProfile,
    careerData: typeof data.careerData === 'string' ? data.careerData : '',
    summary: data.resumeSummary ?? null,
    fingerprint: typeof data.resumeFingerprint === 'string' ? data.resumeFingerprint : '',
    context: data.resumeContext ?? null,
    filePaths,
    fileNames: filePaths.map(fileNameOf).filter(Boolean),
  };
}

/** The Coordinator's approved career data, or null (none, compiling, failed, or malformed). */
export function coordinatorCareerOf(data) {
  const career = data?.career;
  if (!career || typeof career !== 'object' || career.status !== 'approved') return null;
  const id = snapshotId(career.snapshotId);
  if (!id || !text(career.generation) || !career.profile || typeof career.profile !== 'object') return null;
  if (career.compilation?.status !== 'approved' || snapshotId(career.compilation.careerSnapshotId) !== id) return null;
  return career;
}

/** What admission and the card say about the Coordinator's career data. */
export function coordinatorCareerState(data) {
  const career = data?.career;
  if (!career || typeof career !== 'object') return 'none';
  if (career.status === 'compiling') return 'compiling';
  if (career.status === 'failed') return 'failed';
  return coordinatorCareerOf(data) ? 'approved' : 'none';
}

// The career clear patch also moves the analysis clear watermark, which fences
// the member's own saved analyses; a copy from the Coordinator must not.
function careerClearFields() {
  const patch = buildJobHubCareerClearPatch();
  delete patch.jobAnalysisClearedAt;
  delete patch.jobAnalysisClearedRunId;
  return patch;
}

/**
 * The patch that makes a member carry the Coordinator's career data: the same
 * clear a "Clear career data" makes (so nothing derived from the member's old
 * career survives), then the Coordinator's career fields.
 */
export function buildMemberCareerCopyPatch(career, coordinatorId) {
  return {
    ...careerClearFields(),
    inputLocked: true,
    careerImportGeneration: career.generation,
    careerImportCompilation: career.compilation,
    careerSnapshotId: career.snapshotId,
    resumeProfile: career.profile,
    careerData: career.careerData || '',
    resumeSummary: career.summary ?? null,
    resumeFingerprint: career.fingerprint || '',
    resumeContext: career.context ?? null,
    careerFilePaths: Array.isArray(career.filePaths) ? [...career.filePaths] : [],
    careerFromCoordinatorId: coordinatorId,
  };
}

/** The patch that removes a member's copy when the Coordinator's career data is cleared. */
export function buildMemberCareerCopyClearPatch(coordinatorId) {
  return { ...careerClearFields(), careerFromCoordinatorId: coordinatorId };
}

/** The Coordinator's `career` record taken from a member's career data. */
export function coordinatorCareerFromMember(memberCareer, memberId, at = Date.now()) {
  return {
    ...memberCareer,
    source: 'member',
    sourceMemberId: memberId,
    at,
  };
}

function replacementRecord({ memberId, memberCareer, keptSnapshotId, reason, at }) {
  return {
    at,
    memberId,
    reason,
    replacedSnapshotId: memberCareer.snapshotId,
    replacedFileNames: memberCareer.fileNames.slice(0, 12),
    keptSnapshotId,
  };
}

/** The member whose career the Coordinator takes: most members first, then canvas edge order. */
export function pickMemberCareer(entries) {
  const counts = new Map();
  for (const entry of entries) {
    if (!entry.career) continue;
    counts.set(entry.career.snapshotId, (counts.get(entry.career.snapshotId) || 0) + 1);
  }
  let picked = null;
  for (const entry of entries) {
    if (!entry.career) continue;
    if (!picked || counts.get(entry.career.snapshotId) > counts.get(picked.career.snapshotId)) picked = entry;
  }
  return picked;
}

/**
 * @param {object} args
 * @param {string} args.coordinatorId
 * @param {object} args.coordinatorData
 * @param {{ memberId: string, data: object, busy?: boolean }[]} args.members  in canvas edge order
 * @returns {{
 *   coordinatorPatch: object|null,
 *   memberPatches: Record<string, object>,
 *   adoptedFromMemberId: string|null,
 *   replaced: object[],
 *   skippedBusy: string[],
 * }}
 */
export function planCoordinatorCareer({ coordinatorId, coordinatorData, members, now = Date.now() }) {
  const plan = { coordinatorPatch: null, memberPatches: {}, adoptedFromMemberId: null, replaced: [], skippedBusy: [] };
  if (COORDINATOR_RUNNING_STATES.has(coordinatorData?.hubState)) return plan;
  const state = coordinatorCareerState(coordinatorData);
  if (state === 'compiling' || state === 'failed') return plan;
  const entries = (Array.isArray(members) ? members : []).map(member => ({
    ...member,
    career: memberCareerOf(member.data),
    busy: member.busy === true || MEMBER_BUSY_STATES.has(member.data?.hubState) || !!member.data?.locked,
  }));

  let career = coordinatorCareerOf(coordinatorData);
  let reason = 'coordinator-career';
  if (!career) {
    // Only a Coordinator with no career record at all (absent or null) takes one from its members.
    if (coordinatorData?.career && typeof coordinatorData.career === 'object') return plan;
    // A copy this Coordinator wrote (and has since cleared) is not a member's own career data.
    const picked = pickMemberCareer(entries.filter(entry => entry.data?.careerFromCoordinatorId !== coordinatorId));
    if (!picked) return plan;
    career = coordinatorCareerFromMember(picked.career, picked.memberId, now);
    plan.adoptedFromMemberId = picked.memberId;
    reason = 'members-differed';
  }

  for (const entry of entries) {
    if (entry.career?.snapshotId === career.snapshotId
      && entry.career.generation === career.generation
      && entry.data?.careerFromCoordinatorId === coordinatorId) continue;
    // A member that already holds exactly this snapshot (the one taken from, or
    // an identical import) is only re-bound to the Coordinator's generation.
    if (entry.busy) { plan.skippedBusy.push(entry.memberId); continue; }
    // An older copy of this Coordinator's own career data (it was recompiled) is updated, not "replaced".
    if (entry.career && entry.career.snapshotId !== career.snapshotId && entry.data?.careerFromCoordinatorId !== coordinatorId) {
      plan.replaced.push(replacementRecord({
        memberId: entry.memberId, memberCareer: entry.career, keptSnapshotId: career.snapshotId, reason, at: now,
      }));
    }
    plan.memberPatches[entry.memberId] = entry.career?.snapshotId === career.snapshotId
      // Same snapshot: keep everything derived from it, only re-bind the receipt.
      ? {
        inputLocked: true,
        careerImportGeneration: career.generation,
        careerImportCompilation: career.compilation,
        careerFromCoordinatorId: coordinatorId,
      }
      : buildMemberCareerCopyPatch(career, coordinatorId);
  }

  if (plan.adoptedFromMemberId || plan.replaced.length > 0) {
    const previous = Array.isArray(coordinatorData?.careerReplaced) ? coordinatorData.careerReplaced : [];
    plan.coordinatorPatch = {
      ...(plan.adoptedFromMemberId ? { career } : {}),
      ...(plan.replaced.length > 0
        ? { careerReplaced: [...previous, ...plan.replaced].slice(-COORDINATOR_CAREER_REPLACED_LIMIT) }
        : {}),
    };
  }
  return plan;
}

/** The note the Coordinator card shows after it replaced career data; empty when nothing was replaced. */
export function careerReplacedNote(replaced, labelOf = id => id) {
  if (!Array.isArray(replaced) || replaced.length === 0) return '';
  const fileList = entries => [...new Set(entries.flatMap(entry => entry.replacedFileNames || []))].join(', ') || 'not recorded';
  const members = replaced.filter(entry => entry?.reason !== 'replaced-by-drop');
  const drops = replaced.filter(entry => entry?.reason === 'replaced-by-drop');
  const parts = [];
  if (members.length > 0) {
    const names = [...new Set(members.map(entry => labelOf(entry.memberId)))];
    parts.push(`This Coordinator's career data now applies to ${names.join(', ')}; ${names.length === 1 ? 'its' : 'their'} own different career data was replaced (files: ${fileList(members)}). Drop those files here instead if they were the ones you meant.`);
  }
  if (drops.length > 0) {
    parts.push(`Your new drop replaced the earlier career data (files: ${fileList(drops)}). Its compiled snapshot is kept; drop those files again to use it.`);
  }
  return parts.join(' ');
}

/** The record of career data a new drop replaced. Its snapshot stays in the career store. */
export function careerDropReplacementRecord(previous, at = Date.now()) {
  if (!previous || typeof previous !== 'object') return null;
  const fileNames = Array.isArray(previous.fileNames) ? previous.fileNames
    : (Array.isArray(previous.filePaths) ? previous.filePaths.map(path => String(path).split(/[\\/]/).pop()) : []);
  return {
    at,
    memberId: null,
    reason: 'replaced-by-drop',
    replacedSnapshotId: previous.snapshotId || null,
    replacedStatus: previous.status || null,
    replacedFileNames: fileNames.slice(0, 12),
    keptSnapshotId: null,
  };
}

/**
 * Migration for saved canvases (schema version 14), one canvas level: each
 * Coordinator saved before it held career data gets one from its members by
 * the rule above, and every member gets the copy. Coordinators that already
 * have a `career` field (even null) are left alone, so it is idempotent.
 */
export function migrateCoordinatorCareerInput(nodes, edges = []) {
  if (!Array.isArray(nodes)) return nodes;
  const coordinators = nodes.filter(node => node?.type === JOB_COORDINATOR_TYPE && node.data && !('career' in node.data));
  if (coordinators.length === 0) return nodes;
  const patches = new Map();
  const byId = new Map(nodes.map(node => [node?.id, node]));
  const now = Date.now();
  for (const coordinator of coordinators) {
    const memberIds = getCoordinatorMembers(coordinator.id, nodes, edges)
      // A member already copied from an earlier Coordinator in this pass keeps that copy.
      .filter(memberId => !patches.has(memberId));
    const plan = planCoordinatorCareer({
      coordinatorId: coordinator.id,
      coordinatorData: { ...coordinator.data, career: undefined, hubState: 'empty' },
      members: memberIds.map(memberId => ({ memberId, data: byId.get(memberId)?.data || {}, busy: false })),
      now,
    });
    patches.set(coordinator.id, {
      career: plan.coordinatorPatch?.career ?? null,
      ...(plan.replaced.length > 0 ? { careerReplaced: plan.coordinatorPatch.careerReplaced } : {}),
    });
    for (const [memberId, patch] of Object.entries(plan.memberPatches)) patches.set(memberId, patch);
  }
  return nodes.map(node => (patches.has(node?.id) ? { ...node, data: { ...node.data, ...patches.get(node.id) } } : node));
}

/** The members this Coordinator copies career data to: joined to it, and not first joined to another Coordinator. */
export function ownCareerMembers(coordinatorId, nodes, edges) {
  return getCoordinatorMembers(coordinatorId, nodes, edges)
    .filter(memberId => getMemberCoordinatorId(memberId, nodes, edges) === coordinatorId);
}

/** Why a drop or Clear is refused right now, or null. */
export function careerChangeRefusal({ data, isRunning, hasSavedRun }) {
  if (data?.locked) return 'Unlock this Coordinator to change its career data.';
  if (isRunning || data?.hubState === 'sources-ready') return 'Finish or stop this Coordinator\'s search before changing its career data.';
  if (hasSavedRun) return 'Resume or stop the saved search before changing career data: it belongs to the current career data.';
  return null;
}

/** How long a burst of file-change events settles before the career sources are checked. */
export const CAREER_SOURCE_CHECK_DEBOUNCE_MS = 1500;

/**
 * The Coordinator's career sources: one entry per file, with the canvas
 * document it was dragged from (nodeId) when it came from one. Records saved
 * before sources were kept list only their file paths.
 */
export function careerSourcesOf(career) {
  if (Array.isArray(career?.sources) && career.sources.length > 0) {
    return career.sources.filter(source => typeof source?.filePath === 'string' && source.filePath)
      .map(source => ({ filePath: source.filePath, nodeId: typeof source.nodeId === 'string' && source.nodeId ? source.nodeId : null }));
  }
  return (Array.isArray(career?.filePaths) ? career.filePaths : []).filter(Boolean).map(filePath => ({ filePath, nodeId: null }));
}

/**
 * Where the career sources are now. A source dragged from a canvas document
 * follows that document: a document pointed at another file replaces the
 * source, and a document removed from the canvas removes it.
 */
export function resolveCareerSources(career, nodes) {
  const byId = new Map((Array.isArray(nodes) ? nodes : []).map(node => [node?.id, node]));
  const sources = [];
  const removed = [];
  const replaced = [];
  for (const source of careerSourcesOf(career)) {
    if (!source.nodeId) { sources.push(source); continue; }
    const node = byId.get(source.nodeId);
    const filePath = node?.type === 'document' && typeof node.data?.filePath === 'string' ? node.data.filePath.trim() : '';
    if (!filePath) { removed.push({ ...source, reason: 'document-removed' }); continue; }
    if (filePath !== source.filePath) replaced.push({ ...source, newFilePath: filePath });
    if (!sources.some(entry => entry.filePath === filePath)) sources.push({ filePath, nodeId: source.nodeId });
  }
  return { sources, filePaths: sources.map(source => source.filePath), removed, replaced };
}

/**
 * Whether the career sources changed since the last compile.
 * `fingerprint` is the main process's answer for `resolved.filePaths`
 * ({ inputFingerprint, missing }). Actions:
 *   none        nothing changed
 *   baseline    no fingerprint was saved (older record): save this one, no compile
 *   recompile   files were added, removed, replaced or edited
 *   all-missing every source is gone: nothing to compile, the last snapshot stays
 */
export function decideCareerSourceChange({ career, resolved, fingerprint }) {
  const missing = new Set(Array.isArray(fingerprint?.missing) ? fingerprint.missing : []);
  const sources = resolved.sources.filter(source => !missing.has(source.filePath));
  const reasons = [
    ...resolved.removed.map(() => 'document-removed'),
    ...resolved.replaced.map(() => 'document-replaced'),
    ...[...missing].map(() => 'file-missing'),
  ];
  const result = { sources, filePaths: sources.map(source => source.filePath), inputFingerprint: fingerprint?.inputFingerprint || null };
  if (sources.length === 0) return { ...result, action: 'all-missing', reasons: [...new Set(reasons)] };
  if (reasons.length > 0) return { ...result, action: 'recompile', reasons: [...new Set(reasons)] };
  if (!career?.inputFingerprint) return { ...result, action: result.inputFingerprint ? 'baseline' : 'none', reasons: [] };
  if (result.inputFingerprint && result.inputFingerprint !== career.inputFingerprint) {
    return { ...result, action: 'recompile', reasons: ['content-changed'] };
  }
  return { ...result, action: 'none', reasons: [] };
}

const fileCountText = count => `${count} ${count === 1 ? 'file' : 'files'}`;

/** What the card says about a career-source change it is holding, or one it applied. */
export function careerSourceNote(career) {
  const notes = [];
  if (career?.pendingReplacement) {
    const count = Array.isArray(career.pendingReplacement.filePaths) ? career.pendingReplacement.filePaths.length : 0;
    notes.push(`Your new career files (${fileCountText(count)}) will replace this career data when this Coordinator's search is finished or stopped.`);
  } else if (career?.pendingChange) {
    notes.push('Career files changed. They will be recompiled when this Coordinator\'s search is finished or stopped.');
  }
  if (career?.sourcesMissing) {
    notes.push('This career data needs a source: every career file is missing or was removed from the canvas. Drop career files on this Coordinator. Runs are refused until then.');
  } else if (Array.isArray(career?.removedSources) && career.removedSources.length > 0) {
    const names = career.removedSources.map(entry => entry?.name).filter(Boolean);
    notes.push(`Recompiled without ${names.join(', ') || 'a removed file'}: ${names.length === 1 ? 'it was' : 'they were'} deleted or removed from the canvas.`);
  }
  return notes.join(' ');
}

/** The reasons a source change recompiled, in the words the card and the bug report use. */
export const CAREER_CHANGE_REASON_WORDS = Object.freeze({
  'content-changed': 'source edited',
  'document-removed': 'source deleted from the canvas',
  'document-replaced': 'source document replaced',
  'file-missing': 'source file deleted',
  'replaced-by-drop': 'replaced by a new drop',
});
export function careerChangeReasonText(reasons) {
  const list = Array.isArray(reasons) ? reasons : [];
  return [...new Set(list.map(reason => CAREER_CHANGE_REASON_WORDS[reason] || 'other'))].join(', ');
}

/** "2 of 14 pages recompiled" for an incremental compile; empty when nothing is known. */
export function careerCompileReuseText(reuse) {
  if (!reuse || typeof reuse !== 'object') return '';
  if (reuse.cached) return 'already compiled: no pages recompiled';
  const recompiled = Number(reuse.recompiledPages) || 0;
  const total = recompiled + (Number(reuse.reusedPages) || 0);
  if (total <= 0) return '';
  return reuse.incremental ? `${recompiled} of ${total} pages recompiled` : `all ${total} pages compiled`;
}

/** The drop cue label: one drop is the whole career data, and a later drop replaces it. */
export function careerDropAcceptLabel({ count = 1, hasCareer = false, afterSearch = false } = {}) {
  const n = Math.max(1, Number(count) || 1);
  if (afterSearch) return n === 1 ? 'Replace career data after this search' : `Replace career data after this search (${n} files)`;
  if (hasCareer) return n === 1 ? 'Replace career data' : `Replace career data (${n} files)`;
  return n === 1 ? 'Use as career data' : `Use ${n} files as career data`;
}

/** The drag cue for files over a Coordinator (the text-only rule is checked by the caller, for the whole selection). */
export function coordinatorCareerDropVerdict(data, count = 1) {
  if (data?.locked) return { kind: 'reject', label: 'Locked' };
  const hasCareer = coordinatorCareerState(data) !== 'none';
  const afterSearch = COORDINATOR_RUNNING_STATES.has(data?.hubState) || data?.hubState === 'sources-ready';
  return { kind: 'accept', label: careerDropAcceptLabel({ count, hasCareer, afterSearch }) };
}

/** The cue on a Job Search joined to a Coordinator: like a Finder drop there, career files go on the Coordinator. */
export const MEMBER_CAREER_DROP_REJECT_LABEL = 'Drop on the Coordinator';


/**
 * The binding a recompile after a source change keeps, so an unchanged result can return to it:
 * the approved snapshot, its receipt, and its content fingerprint. A recompile that supersedes
 * another keeps the binding the first one saved.
 */
export function careerBindingBeforeRecompile(current) {
  if (current?.status === 'approved' && current.snapshotId && current.contentFingerprint) {
    return {
      snapshotId: current.snapshotId, generation: current.generation, compilation: current.compilation,
      fingerprint: current.fingerprint, contentFingerprint: current.contentFingerprint,
    };
  }
  return current?.previousBinding || null;
}

/**
 * The approved career record after a compile.
 *
 * `profileContentFingerprint` covers the profile (without its snapshot id) and
 * the career text, which is every source's full text. When it equals the
 * binding's, every source reads exactly as before (only file bytes a reader
 * drops differ), so the bound snapshot's evidence is already the current text.
 * The binding is kept: members keep their copy, their prepared queries, plans
 * and scores, and nothing reruns. Every consumer keyed by the snapshot id sees
 * no change. The new id is recorded only as `lastCompile.equivalentSnapshotId`.
 * Any change of wording changes the career text, so it is copied to the members
 * as a new snapshot, as before.
 */
export function approvedCareerAfterCompile(current, { approved, result, inputFingerprint = null, previousSnapshotId = null, at = Date.now() }) {
  const contentFingerprint = typeof result?.profileContentFingerprint === 'string' ? result.profileContentFingerprint : '';
  const binding = current?.previousBinding || null;
  const reuse = result?.reuse && typeof result.reuse === 'object' ? result.reuse : null;
  const { previousBinding: _drop, ...rest } = current || {};
  void _drop;
  if (binding?.contentFingerprint && contentFingerprint && binding.contentFingerprint === contentFingerprint) {
    return {
      ...rest,
      status: 'approved',
      error: null,
      snapshotId: binding.snapshotId,
      generation: binding.generation,
      compilation: binding.compilation,
      fingerprint: binding.fingerprint,
      contentFingerprint: binding.contentFingerprint,
      inputFingerprint,
      lastCompile: { at, previousSnapshotId, reuse, profileUnchanged: true, equivalentSnapshotId: approved.careerSnapshotId },
      at,
    };
  }
  const profile = result.profile;
  return {
    ...rest,
    status: 'approved',
    error: null,
    snapshotId: approved.careerSnapshotId,
    compilation: approved,
    profile,
    careerData: result.careerData || '',
    summary: careerProfileSummary(profile),
    fingerprint: String(result?.fingerprint || ''),
    contentFingerprint: contentFingerprint || null,
    context: { skills: profile?.skills, experience: profile?.experience_years },
    inputFingerprint,
    lastCompile: { at, previousSnapshotId, reuse, profileUnchanged: false },
    at,
  };
}

/** The one-line summary the card and the members show for a career profile. */
export function careerProfileSummary(profile) {
  if (!profile || typeof profile !== 'object') return '';
  const skills = Array.isArray(profile.skills) ? profile.skills.slice(0, 3).join(', ') : '';
  return `${skills}${profile.experience_years ? `${skills ? ' · ' : ''}${profile.experience_years}y exp` : ''}`.trim();
}

/** What the card and the bug report say about the last compile. */
export function careerLastCompileText(lastCompile) {
  if (lastCompile?.profileUnchanged) return 'career profile unchanged, scores kept';
  return careerCompileReuseText(lastCompile?.reuse);
}
