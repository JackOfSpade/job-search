import { reportFilterCodes } from './helpers.js';

const RESUME_REUSE_FILTER_CODE = 'REUSE';

export function codeIncludesResumeReuse(filterCode) {
  const codes = reportFilterCodes(filterCode);
  return codes.includes(RESUME_REUSE_FILTER_CODE) || codes.includes('FULL');
}

const num = value => (Number.isFinite(value) && value >= 0 ? value : 0);

function reasonList(reasons) {
  const entries = Object.entries(reasons && typeof reasons === 'object' ? reasons : {});
  return entries.length ? entries.map(([key, n]) => `${key}=${num(n)}`).join(', ') : 'none';
}

function eventLine(event) {
  const base = `- ${event.at} ${event.type}`;
  if (event.type === 'lookup') {
    const ex = Object.entries(event.excluded || {}).map(([k, n]) => `${k}=${n}`).join(',') || 'none';
    const p = event.pick && typeof event.pick === 'object' ? event.pick : null;
    const iso = value => (typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? value : 'n/a');
    const pick = p
      ? ` pickedSaved=${iso(p.savedAt)} pickedEdited=${iso(p.editedAt)} untouchedCopy=${p.untouchedCopy === true} sameText=${num(p.sameTextCount)}`
      : '';
    return `${base} listing=${event.listing || 'n/a'} outcome=${event.outcome} donors=${event.donorCount} excluded=${ex} ms=${event.ms}${pick}`;
  }
  if (event.type === 'action') {
    return `${base} kind=${event.kind} outcome=${event.outcome} reason=${event.reason} checkedDonor=${event.checkedDonor} ms=${event.ms}`;
  }
  return `${base} op=${event.op} checked=${event.checked}`;
}

/**
 * @param snapshot reuseDiagnosticsSnapshot() result
 * @param options.jobCardCount number of job cards shown on boards, only when known
 */
export function buildResumeReuseMarkdown(snapshot, { jobCardCount = null } = {}) {
  const head = '\n## Résumé Reuse (REUSE)\n';
  const s = snapshot && typeof snapshot === 'object' ? snapshot : null;
  const empty = !s || (num(s.lookups?.total) === 0 && num(s.aiChecks?.total) === 0
    && num(s.useAnyway?.total) === 0 && num(s.checkMarks?.get) + num(s.checkMarks?.set) === 0);
  if (empty) return `${head}- none recorded: no reuse lookup, AI check, use-anyway copy or checked-mark access happened in this app process.\n`;

  const l = s.lookups || {};
  const ex = s.excluded || {};
  const ai = s.aiChecks || {};
  const ua = s.useAnyway || {};
  const cm = s.checkMarks || {};
  const lines = [
    '- Scope: process-local counts, reason codes, durations and hashed listing keys only; no job text, company or title.',
    `- Lookups: total ${num(l.total)}, distinct listings ${num(l.distinctListings)}, with candidate ${num(l.candidate)}, none ${num(l.none)}, error ${num(l.error)}`,
    `- Donors excluded by reason: ${['noStamp', 'ineligibleStamp', 'sameListing', 'noPdf', 'superseded', 'unreadable'].map(k => `${k}=${num(ex[k])}`).join(', ')}`,
    `- AI checks: ${num(ai.total)} (reused ${num(ai.reused)}, refused ${num(ai.refused)}, error ${num(ai.error)}; checked a donor ${num(ai.checkedDonor)}); by reason: ${reasonList(ai.reasons)}`,
    `- Use-anyway copies (no AI check): ${num(ua.total)} (reused ${num(ua.reused)}, error ${num(ua.error)})`,
    `- Checked-mark reads: ${num(cm.get)}, writes: ${num(cm.set)}`,
  ];
  if (Number.isSafeInteger(jobCardCount) && jobCardCount >= 0) {
    lines.push(`- Coverage: ${num(l.distinctListings)} distinct listing(s) looked up vs ${jobCardCount} job card(s) shown on boards.`);
  }
  const events = Array.isArray(s.events) ? s.events.slice(-20) : [];
  lines.push(`- Last ${events.length} event(s), oldest first:`);
  events.forEach(event => lines.push(eventLine(event)));
  return `${head}${lines.join('\n')}\n`;
}
