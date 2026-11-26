/**
 * Per-member admission for a Coordinator run. A member that a solo run would
 * refuse (no approved career snapshot, no location, no runnable platform, a
 * pending deletion) refuses the whole run, and the message names the member so
 * the person knows which Job Search to fix.
 */
import { careerImportCompilationAdmission } from '../../../../../shared/src/utils/jobCareerCompilationReceipt.js';
import { hasRequiredLocations, locationValidationMessage } from '../../../../../shared/src/utils/jobSearchLocations.js';
import { isJobWorkflowDeletionPending } from '../../../../../shared/src/utils/nodeDeletionLifecycle.js';
import { memberLabel, memberRunSettings } from './memberSnapshot.js';

function refusal(memberId, data, error) {
  return { ok: false, memberId, label: memberLabel(data), error: `${memberLabel(data)}: ${error}` };
}

/** @returns {{ ok: true, members: object[] } | { ok: false, memberId: string, label: string, error: string }} */
export function admitCoordinatorMembers(memberIds, getNode) {
  if (!Array.isArray(memberIds) || memberIds.length === 0) {
    return { ok: false, memberId: null, label: null, error: 'Connect at least one Job Search before running.' };
  }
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
    const settings = memberRunSettings(data);
    if (!hasRequiredLocations(settings.searchLocation)) {
      return refusal(memberId, data, locationValidationMessage(settings.searchLocation) || 'needs a location.');
    }
    if (settings.sourceIds.length === 0) return refusal(memberId, data, 'has no job platform selected.');
    if (!data.resumeProfile || typeof data.resumeProfile !== 'object') {
      return refusal(memberId, data, 'has no stored career profile.');
    }
    members.push({ memberId, data, careerSnapshotId: compilation.receipt.careerSnapshotId });
  }
  return { ok: true, members };
}
