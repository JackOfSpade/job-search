/**
 * What the workspace's startup scan says about one Coordinator. The scan peeks every
 * nested Job Search owner on load and plans a Coordinator's saved run as
 * awaiting-mounted-recovery, deliberately without a request: a hidden canvas must
 * never rebuild a Coordinator run from node data. A mounted Coordinator uses the
 * entry only to look at its own manifest again and to focus Resume. Resume itself
 * is always an explicit click.
 */
export function coordinatorStartupOfferFor(plan, coordinatorId) {
  const entry = (Array.isArray(plan) ? plan : []).find(candidate => (
    candidate?.kind === 'jobhub'
    && candidate.nodeId === coordinatorId
    && candidate.state === 'awaiting-mounted-recovery'
    && typeof candidate.runId === 'string' && candidate.runId !== ''
    && candidate.offer?.autoResumeEligible !== false
  ));
  return entry ? { runId: entry.runId, offer: entry.offer || null } : null;
}
