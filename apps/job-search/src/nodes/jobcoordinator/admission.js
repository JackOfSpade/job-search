/**
 * Per-member admission for a Coordinator run. A member that a solo run would
 * refuse (no approved career snapshot, no location, no runnable platform, a
 * pending deletion) refuses the whole run, and the message names the member so
 * the person knows which Job Search to fix.
 */
import { careerImportCompilationAdmission } from '../../../../../shared/src/utils/jobCareerCompilationReceipt.js';
import { hasRequiredLocations, locationValidationMessage } from '../../../../../shared/src/utils/jobSearchLocations.js';
import { buildPassMemberData, cardTagsSearchCountry, listCardPasses, passMemberId } from '../../../../../shared/src/utils/jobSearchPasses.js';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle.js';
import { coordinatorCareerOf, coordinatorCareerState } from '../../../../../shared/src/utils/jobCoordinatorCareer.js';
import { coordinatorLabel, memberLabel, memberRunSettings } from './memberSnapshot.js';

function refusal(memberId, data, error) {
  return { ok: false, memberId, label: memberLabel(data), error: `${memberLabel(data)}: ${error}` };
}

/**
 * The Coordinator's own career data must be approved, and every member must
 * carry that one career data (the Coordinator copies it onto its members; a
 * member busy with its own work when the copy was due has not got it yet).
 */
export function coordinatorCareerRefusal(coordinatorData) {
  const state = coordinatorCareerState(coordinatorData);
  const name = coordinatorLabel(coordinatorData);
  // Every source was deleted: the old snapshot is not passed off as current career data.
  if (state === 'approved' && coordinatorData?.career?.sourcesMissing) {
    return { ok: false, memberId: null, label: name, error: `${name}: its career data needs a source. Every career file was deleted or removed from the canvas; drop career files on the Coordinator.` };
  }
  if (state === 'approved') return null;
  const error = state === 'compiling' ? 'career files are still compiling.'
    : state === 'failed' ? (coordinatorData?.career?.error || 'career compilation failed. Retry it before searching.')
      : 'has no career data. Drop career files on the Coordinator first.';
  return { ok: false, memberId: null, label: name, error: `${name}: ${error}` };
}

/**
 * @param {string[]} memberIds
 * @param {(id: string) => object} getNode
 * @param {{ coordinatorData?: object }} [options]  the Coordinator's data; its career data is used for every member
 * @returns {{ ok: true, members: object[], career?: object } | { ok: false, memberId: string|null, label: string|null, error: string }}
 */
export function admitCoordinatorMembers(memberIds, getNode, { coordinatorData } = {}) {
  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    return { ok: false, memberId: null, label: null, error: 'Connect at least one Job Search before running.' };
  }
  const usesCoordinatorCareer = coordinatorData !== undefined;
  if (usesCoordinatorCareer) {
    const refused = coordinatorCareerRefusal(coordinatorData);
    if (refused) return refused;
  }
  const career = usesCoordinatorCareer ? coordinatorCareerOf(coordinatorData) : null;
  const members = [];
  for (const memberId of memberIds) {
    const data = getNode(memberId)?.data;
    if (!data) return { ok: false, memberId, label: null, error: 'A connected Job Search is no longer on the canvas.' };
    if (isJobWorkflowDeletionPending(memberId)) return refusal(memberId, data, 'is pending deletion.');
    const compilation = careerImportCompilationAdmission(data, { generation: data.careerImportGeneration });
    if (compilation.kind === 'compiling') return refusal(memberId, data, 'career files are still compiling.');
    if (compilation.kind === 'failed') {
      return refusal(memberId, data, compilation.receipt?.error || 'career compilation failed. Retry it before searching.');
    }
    if (compilation.kind !== 'approved') {
      return refusal(memberId, data, 'has no approved career snapshot. Import or recompile career files first.');
    }
    const passes = listCardPasses(data);
    const passViews = [];
    for (const pass of passes) {
      const view = buildPassMemberData(data, pass.passKey);
      const settings = memberRunSettings(view);
      if (!hasRequiredLocations(settings.searchLocation)) {
        const message = locationValidationMessage(settings.searchLocation) || 'needs a location.';
        const named = passes.length > 1 ? `${message} (${settings.locationText || 'empty location'})` : message;
        return refusal(memberId, view, named);
      }
      passViews.push({ pass, view, runnable: settings.sourceIds.length > 0 });
    }
    if (!passViews.some(entry => entry.runnable)) return refusal(memberId, data, 'has no job platform selected.');
    if (!data.resumeProfile || typeof data.resumeProfile !== 'object') {
      return refusal(memberId, data, 'has no stored career profile.');
    }
    if (career && (compilation.receipt.careerSnapshotId !== career.snapshotId || data.careerSnapshotId !== career.snapshotId)) {
      return refusal(memberId, data, `does not have ${coordinatorLabel(coordinatorData)}'s career data yet. Wait until it is idle, then run again.`);
    }
    for (const { pass, view, runnable } of passViews) {
      if (!runnable) continue;
      members.push({
        memberId: passMemberId(memberId, pass.passKey, pass.index),
        cardId: memberId,
        passKey: pass.index === 0 ? null : pass.passKey,
        data: view,
        careerSnapshotId: compilation.receipt.careerSnapshotId,
        multiLocation: cardTagsSearchCountry(data, passes.length),
      });
    }
  }
  return { ok: true, members, ...(career ? { career } : {}) };
}
