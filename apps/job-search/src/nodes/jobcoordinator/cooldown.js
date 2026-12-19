/**
 * The 24-hour per-platform re-scrape cooldown for a Coordinator run, decided
 * per member exactly as a solo Job Search decides it for itself (the shared
 * partitionSourcesWithCareerComparison). A member's fresh platform leaves that
 * member's run; the run's union keeps a platform only while some member is
 * still due for it; a member with nothing due sits the run out, as its solo
 * click would have been refused.
 */
import { JOB_SOURCE_BY_ID } from '../../../../../shared/src/utils/constants.js';
import { partitionSourcesWithCareerComparison, savedCareerDifferences } from '../../../../../shared/src/utils/jobSearchSourceCoverage.js';
import { memberRunSettings } from './memberSnapshot.js';

const sourceName = (sourceId) => JOB_SOURCE_BY_ID[sourceId]?.name || sourceId;

/**
 * @param members admitted members ({ memberId, data, ... })
 * @param options.compareCareerSnapshots IPC call or null; options.isCurrent(memberId, data)
 * @returns {{ dueByMember, freshByMember, careerChangedByMember, careerChangeNote, unionDue, earliestNextEligibleAt }}
 */
export async function planMemberCooldowns(members, { now = () => new Date(), compareCareerSnapshots = null, isCurrent = () => true, log = () => {} } = {}) {
  const dueByMember = {};
  const freshByMember = {};
  const careerChangedByMember = {};
  const catchingUpByMember = {};
  const editedSettingsByMember = {};
  const keptDifferences = [];
  for (const member of members) {
    const data = member.data;
    const settings = memberRunSettings(data);
    const partition = await partitionSourcesWithCareerComparison(data, settings.sourceIds, {
      now,
      compareCareerSnapshots,
      isCurrent: () => isCurrent(member.memberId, data),
      onCompareError: (error) => log(`[JobCoordinator] Career data comparison failed for ${member.memberId}; the 24-hour cooldown applies: ${error?.message || error}`),
    });
    dueByMember[member.memberId] = partition.due;
    freshByMember[member.memberId] = partition.fresh;
    careerChangedByMember[member.memberId] = partition.careerChanged;
    catchingUpByMember[member.memberId] = partition.catchingUp || [];
    editedSettingsByMember[member.memberId] = partition.editedSettings || [];
    keptDifferences.push(...Object.values({ ...savedCareerDifferences(data), ...(partition.careerDifferences || {}) }).filter(Number.isFinite));
  }
  const unionDue = [...new Set(Object.values(dueByMember).flat())];
  const allFresh = Object.values(freshByMember).flat();
  const careerChangeNote = keptDifferences.length > 0
    ? ` Your career data is ${Math.round(Math.max(...keptDifferences) * 100)}% different from the last search; more than 50% would allow an earlier search.`
    : '';
  return {
    dueByMember,
    freshByMember,
    careerChangedByMember,
    catchingUpByMember,
    editedSettingsByMember,
    careerChangeNote,
    unionDue,
    earliestNextEligibleAt: allFresh.length > 0 ? Math.min(...allFresh.map(entry => entry.nextEligibleAt)) : null,
  };
}

/** The log lines a plan deserves: lifted cooldowns and skipped platforms, per member. */
export function describeCooldownPlan(plan, memberIds) {
  const lines = [];
  for (const memberId of memberIds) {
    const changed = plan.careerChangedByMember[memberId] || [];
    if (changed.length > 0) {
      lines.push(`Career data changed since the last search, so the 24-hour cooldown is lifted for ${memberId}: `
        + changed.map(entry => `${sourceName(entry.sourceId)} (${Math.round(entry.difference * 100)}% different)`).join(', '));
    }
    const edited = plan.editedSettingsByMember?.[memberId] || [];
    if (edited.length > 0) {
      lines.push(`Search settings changed since the last search, so the 24-hour cooldown is lifted for ${memberId}: `
        + edited.map(entry => `${sourceName(entry.sourceId)} (${entry.reason === 'location' ? 'new location' : 'preferences changed'})`).join(', '));
    }
    const catchingUp = plan.catchingUpByMember?.[memberId] || [];
    if (catchingUp.length > 0) {
      lines.push(`Still catching up, so the 24-hour cooldown does not apply for ${memberId}: `
        + catchingUp.map(entry => `${sourceName(entry.sourceId)} (from ${new Date(entry.coverageStartedAt).toISOString()})`).join(', '));
    }
    const fresh = plan.freshByMember[memberId] || [];
    if (fresh.length > 0) {
      lines.push(`Skipped recently scraped platforms for ${memberId}: `
        + fresh.map(entry => `${sourceName(entry.sourceId)} (next eligible ${new Date(entry.nextEligibleAt).toISOString()})`).join(', '));
    }
  }
  return lines;
}
