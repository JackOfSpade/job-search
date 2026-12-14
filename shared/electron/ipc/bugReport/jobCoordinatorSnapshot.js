/**
 * Job Search Coordinator section of a bug report.
 *
 * A Coordinator owns the scrape, so "why did a member get these listings" can
 * only be answered with the Coordinator's own facts: who its members are, what
 * each member dropped and how its role screen judged, which platforms were
 * inside their 24-hour cooldown, the saved last-run savings record and where the
 * listing stream stands. Counts, fixed codes and one-way digests only: no preferences
 * text, query text, listing titles, links or companies.
 *
 * The stream half is read asynchronously by the report handlers
 * (collectJobCoordinatorStreamEvidence) and handed in as `evidence`; the
 * markdown builder itself is synchronous and states plainly when the evidence
 * was not collected.
 */
import { readJobListingStream, readLatestJobListingStreamStatus, jobListingStreamTailPosition } from '../jobListingStream.js';
import { reportCorrelationDigest } from './helpers.js';
import { getCoordinatorMembers, JOB_COORDINATOR_TYPE } from '../../../src/utils/jobCoordinatorTopology.js';
import { jobSearchRescrapeAvailability } from '../../../src/utils/jobSearchSourceCoverage.js';
import { completionTimestampIso } from '../../../src/utils/completionTimestamp.js';
import {
  AUTO_SOLVE_MAX_IDLE_PRESSES, AUTO_SOLVE_MAX_NO_PROGRESS, AUTO_SOLVE_MAX_UNMEASURED_PRESSES, autoSolveNextAction,
} from '../../../src/utils/autoSolvePolicy.js';
import { isJobSourceWarningGating } from '../../../src/utils/jobSourceWarningPolicy.js';
import { careerChangeReasonText, careerCompileReuseText, careerLastCompileText } from '../../../src/utils/jobCoordinatorCareer.js';

const CAREER_STATES = new Set(['approved', 'compiling', 'failed']);

/**
 * The Coordinator's one career data, which every member uses: where it came
 * from, which snapshot, and which members do not carry it. Digests and counts
 * only; no file names or career text.
 */
export function coordinatorCareerLines(data, memberIds, byId) {
  const career = data?.career && typeof data.career === 'object' ? data.career : null;
  const lines = [];
  if (!career) {
    lines.push(`  - Career data: ${'career' in (data || {}) ? 'none on this Coordinator' : 'not recorded (saved before Coordinators held career data)'} · members use only the Coordinator's career data.`);
  } else {
    const status = CAREER_STATES.has(career.status) ? career.status : 'other';
    const source = career.source === 'member' ? `taken from member \`${digest(career.sourceMemberId)}\`` : career.source === 'drop' ? 'files dropped on the Coordinator' : 'not recorded';
    const fileCount = Number.isFinite(career.fileCount) ? career.fileCount : (Array.isArray(career.filePaths) ? career.filePaths.length : 0);
    lines.push(`  - Career data: \`${status}\` · source ${source} · snapshot ${digest(career.snapshotId)} · files ${fileCount}.`);
    const reasons = Array.isArray(career.lastChange?.reasons) ? career.lastChange.reasons : [];
    if (reasons.length > 0) {
      lines.push(`    - Last recompile cause: ${careerChangeReasonText(reasons)} (trigger \`${safeCode(career.lastChange?.trigger || 'unknown')}\`) · ${timestamp(career.lastChange?.at)}.`);
    }
    const reuse = career.lastCompileReuse || career.lastCompile?.reuse || null;
    const unchanged = career.lastCompileProfileUnchanged === true || career.lastCompile?.profileUnchanged === true;
    const compileText = [unchanged ? careerLastCompileText({ profileUnchanged: true }) : '', careerCompileReuseText(reuse)].filter(Boolean).join(' · ');
    if (compileText) lines.push(`    - Last compile: ${compileText}.`);
    const superseded = Number(career.supersededCompiles) || 0;
    if (superseded > 0) lines.push(`    - Superseded compiles: ${superseded} (a newer source edit arrived mid-compile; nothing from them was kept).`);
    if (career.pendingChange) {
      lines.push(`    - Pending recompile (held while a search holds the career data): ${careerChangeReasonText(career.pendingChange.reasons) || 'change'} · since ${timestamp(career.pendingChange.at)}.`);
    }
    const pendingFiles = Number.isFinite(career.pendingReplacementFileCount) ? career.pendingReplacementFileCount
      : (Array.isArray(career.pendingReplacement?.filePaths) ? career.pendingReplacement.filePaths.length : null);
    if (pendingFiles != null) lines.push(`    - Pending replacement drop (applies when the search ends): ${pendingFiles} file(s).`);
    if (career.sourcesMissing) lines.push('    - Every career source is deleted or removed from the canvas: runs are refused until new files are dropped.');
    const removedCount = Number.isFinite(career.removedSourceCount) ? career.removedSourceCount : (Array.isArray(career.removedSources) ? career.removedSources.length : 0);
    if (removedCount > 0) lines.push(`    - Last recompile left out ${removedCount} deleted or removed source(s).`);
  }
  const snapshotId = career?.status === 'approved' ? career.snapshotId : null;
  if (snapshotId) {
    const missing = memberIds.filter(memberId => byId.get(memberId)?.data?.careerSnapshotId !== snapshotId);
    lines.push(`    - Members carrying it: ${memberIds.length - missing.length} of ${memberIds.length}${missing.length ? ` · not yet: ${missing.map(memberId => `\`${digest(memberId)}\``).join(', ')} (a run is refused until they do)` : ''}.`);
  }
  const replaced = Array.isArray(data?.careerReplaced) ? data.careerReplaced.slice(-8) : [];
  for (const entry of replaced) {
    if (entry?.reason === 'replaced-by-drop') {
      lines.push(`    - Career data replaced by a new drop: snapshot ${digest(entry?.replacedSnapshotId)} (${safeCode(entry?.replacedStatus || 'unknown')}, kept in the career store) · ${timestamp(entry?.at)}.`);
      continue;
    }
    lines.push(`    - Replaced member career data: member \`${digest(entry?.memberId)}\` had snapshot ${digest(entry?.replacedSnapshotId)}, now ${digest(entry?.keptSnapshotId)} · ${safeCode(entry?.reason || 'unknown')} · ${timestamp(entry?.at)}.`);
  }
  return lines;
}

/** The most stream records one report reads per Coordinator. */
export const COORDINATOR_REPORT_MAX_STREAM_RECORDS = 40_000;
/** One deadline for reading every Coordinator's stream in a report (a day file can be slow to fetch from BigQuery). */
export const COORDINATOR_REPORT_STREAM_DEADLINE_MS = 10_000;
const READ_PAGE = 5000;
const MAX_COORDINATORS = 20;
const MAX_MEMBERS = 64;
const SAFE_CODE = /^[A-Za-z0-9._:-]{1,60}$/u;

// reportCorrelationDigest already returns the `#`-prefixed label (or 'not recorded').
const digest = value => reportCorrelationDigest(value);
const safeCode = value => (typeof value === 'string' && SAFE_CODE.test(value) ? value : 'other');
const timestamp = value => completionTimestampIso(value) || 'not recorded';

/** Every Coordinator on the canvas, nested canvases included, with the edges of its own canvas level. */
export function findCoordinatorLevels(nodes, edges) {
  const out = [];
  const pending = [{ nodes, edges }];
  const visited = new WeakSet();
  let scanned = 0;
  while (pending.length && scanned < 20_000) {
    const level = pending.pop();
    if (!Array.isArray(level?.nodes) || visited.has(level.nodes)) continue;
    visited.add(level.nodes);
    for (const node of level.nodes) {
      scanned += 1;
      if (Array.isArray(node?.data?.canvasData?.nodes)) pending.push({ nodes: node.data.canvasData.nodes, edges: node.data.canvasData.edges });
      if (node?.type === JOB_COORDINATOR_TYPE && typeof node.id === 'string' && node.id && out.length < MAX_COORDINATORS) {
        out.push({ node, nodes: level.nodes, edges: Array.isArray(level.edges) ? level.edges : [] });
      }
    }
  }
  return out;
}

function countBy(target, key) {
  target[key] = (target[key] || 0) + 1;
}

/** Stream record types that each name one row of a run by its `key`. */
const ROW_RECORD_TYPES = new Set(['listing', 'update', 'member-outcomes']);

/**
 * What the Coordinator's stream holds for its latest run: the newest status, and per member the settings drops
 * and role-screen outcomes. Bounded; a failure to read one stream never fails the report.
 */
export async function collectJobCoordinatorStreamEvidence(nodes, edges, { root, maxRecords = COORDINATOR_REPORT_MAX_STREAM_RECORDS, deadlineMs = COORDINATOR_REPORT_STREAM_DEADLINE_MS } = {}) {
  const evidence = {};
  if (typeof root !== 'string' || !root) return evidence;
  // One deadline for every Coordinator: a day file fetched from BigQuery can be slow, and the report must not wait on it.
  const deadline = Date.now() + (Number.isFinite(deadlineMs) ? deadlineMs : COORDINATOR_REPORT_STREAM_DEADLINE_MS);
  const levels = findCoordinatorLevels(nodes, edges);
  for (const [index, { node }] of levels.entries()) {
    const streamId = node.id;
    // A fair share: the remaining time divided by the Coordinators still to read, so a slow first cannot use it all.
    const localDeadline = Date.now() + Math.max(0, deadline - Date.now()) / (levels.length - index);
    const partial = { build: null };
    const readOne = async () => {
    try {
      const status = await readLatestJobListingStreamStatus(root, streamId);
      const tail = await jobListingStreamTailPosition(root, streamId);
      let position = tail?.position ?? null;
      // The newest status names the latest run when it can; otherwise the last run-started seen does.
      const statusRunId = typeof status?.runId === 'string' && status.runId ? status.runId : null;
      let latestRunId = statusRunId;
      // Only the latest run's tallies are kept: per member, the FINAL entry for each row (listing, update and
      // member-outcomes records of one row all carry `members`; the last one is what the member got).
      let finals = new Map();
      // Rows of the latest run, by key, from every record that names one: listing, update and the bulk
      // member-outcomes records written after the post-gather screen.
      let listingKeys = new Set();
      let runsInWindow = 0;
      // Whether the latest run's own first run-started record was read. A Resume writes another run-started
      // (marked `resumed`) under the same runId, so only an unresumed one proves the run began in the window.
      // When it was not read and the read was bounded, every count below covers only part of the run.
      let runStartInWindow = false;
      let read = 0;
      let truncated = tail ? !tail.complete : false;
      const build = (timedOut) => {
      const members = {};
      for (const { memberId, drop, role } of finals.values()) {
        const entry = members[memberId] || (members[memberId] = { drops: {}, roleScreen: {}, rows: 0 });
        entry.rows += 1;
        if (drop) countBy(entry.drops, drop);
        if (role) countBy(entry.roleScreen, role);
      }
      // A run-paused record names its stage by its shape: the gathered-stage pause (sources left to Solve) lists the
      // unfinished sources; a pause while searching (Stop, quit) carries no detail.
      const pausedStage = status?.code === 'run-paused' ? (Array.isArray(status.unfinishedSourceIds) ? 'gathered' : 'searching') : null;
      return {
        status: status ? { code: safeCode(status.code), at: Number.isFinite(status.at) ? status.at : null, runId: statusRunId, ...(pausedStage ? { pausedStage } : {}) } : null,
        runId: latestRunId,
        runsInStream: runsInWindow,
        runStartInWindow,
        records: read,
        listings: listingKeys.size,
        members,
        truncated: truncated || timedOut === true,
        ...(timedOut === true ? { timedOut: true } : {}),
      };
      };
      partial.build = build;
      for (let atEnd = !tail; !atEnd;) {
        const batch = await readJobListingStream(root, streamId, position, { limit: READ_PAGE });
        for (const record of batch.records) {
          read += 1;
          if (record.type === 'status' && record.code === 'run-started') {
            runsInWindow += 1;
            if (statusRunId === null && record.runId !== latestRunId) {
              latestRunId = record.runId ?? null;
              finals = new Map();
              listingKeys = new Set();
            }
            if (latestRunId !== null && record.runId === latestRunId && record.run?.resumed !== true) runStartInWindow = true;
            continue;
          }
          if (latestRunId === null || record.runId !== latestRunId) continue;
          if (ROW_RECORD_TYPES.has(record.type) && typeof record.key === 'string') listingKeys.add(record.key);
          if (!record.members || typeof record.members !== 'object' || typeof record.key !== 'string') continue;
          for (const [memberId, outcome] of Object.entries(record.members)) {
            finals.set(`${memberId}\u0000${record.key}`, {
              memberId,
              drop: outcome?.drop ? safeCode(outcome.drop) : null,
              role: outcome?.roleScreen?.outcome ? safeCode(outcome.roleScreen.outcome) : null,
            });
          }
        }
        position = batch.position;
        atEnd = batch.atEnd || batch.records.length === 0;
        if (!atEnd && Date.now() >= localDeadline) return build(true);
        if (read >= maxRecords && !atEnd) { truncated = true; break; }
      }
      return build(false);
    } catch (error) {
      return { error: safeCode(error?.code || 'read-failed') };
    }
    };
    const pending = readOne();
    pending.catch(() => {});
    let timer;
    const timeout = new Promise((resolve) => {
      // The records read so far are returned, marked truncated; only a read that got nowhere is an error.
      timer = setTimeout(() => resolve(partial.build ? partial.build(true) : { error: 'read-timeout' }), Math.max(0, localDeadline - Date.now()));
    });
    try { evidence[streamId] = await Promise.race([pending, timeout]); } finally { clearTimeout(timer); }
  }
  return evidence;
}

const countText = counts => {
  const entries = Object.entries(counts || {}).sort(([a], [b]) => a.localeCompare(b));
  return entries.length > 0 ? entries.map(([code, count]) => `${code} ${count}`).join(', ') : 'none';
};

/** Only numbers and fixed platform ids from the saved savings record. */
function savingsLines(savings) {
  if (!savings || typeof savings !== 'object') return ['  - Last-run savings: not recorded.'];
  const lines = [`  - Last-run savings: complete ${savings.complete === true ? 'yes' : 'no'} · run ${digest(savings.runId)}.`];
  const platforms = savings.platforms && typeof savings.platforms === 'object' ? savings.platforms : {};
  for (const sourceId of Object.keys(platforms).sort()) {
    const entry = platforms[sourceId];
    if (!entry || typeof entry !== 'object') continue;
    const numbers = Object.entries(entry).filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
      .map(([key, value]) => `${safeCode(key)} ${Math.round(value * 100) / 100}`);
    lines.push(`    - \`${safeCode(sourceId)}\`: ${numbers.join(' · ') || 'no numbers'}`);
  }
  const overlap = savings.overlap && typeof savings.overlap === 'object' ? savings.overlap : null;
  if (overlap) {
    lines.push(`    - overlap: passed ${Number(overlap.passedListings) || 0} · in more than one member ${Number(overlap.multiMember) || 0}`);
  }
  const archive = savings.archive && typeof savings.archive === 'object' ? savings.archive : null;
  if (archive) {
    const written = archive.written && typeof archive.written === 'object' ? archive.written : {};
    const count = value => (Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0);
    lines.push(`    - listing archive (BigQuery): ${archive.available === true ? 'snapshot read' : `unavailable (${safeCode(archive.unavailableReason || 'unknown')})`} · rows ${count(archive.snapshotRows)} · ${count(archive.snapshotMs)} ms`
      + ` · queued listings ${count(written.listings)} · tombstones ${count(written.tombstones)} · sightings ${count(written.sightings)} · claims ${count(written.claims)} · skipped (no read time ${count(written.skippedNoReadTime)}, weak key ${count(written.skippedWeakKey)}, derived ${count(written.skippedDerived)})`);
    const failedPlatforms = Array.isArray(archive.snapshotPlatformsFailed) ? archive.snapshotPlatformsFailed.slice(0, 12) : [];
    if (failedPlatforms.length > 0) {
      const reasons = archive.snapshotPlatformFailureReasons && typeof archive.snapshotPlatformFailureReasons === 'object' ? archive.snapshotPlatformFailureReasons : {};
      // A platform listed here answers every detail-reuse lookup "snapshot unavailable" below.
      lines.push(`      - snapshot not loaded for ${failedPlatforms.map(id => `\`${safeCode(id)}\` (${safeCode(reasons[id] || 'unrecorded')})`).join(', ')}`);
    }
    const reuse = archive.detailReuse && typeof archive.detailReuse === 'object' ? archive.detailReuse : null;
    if (reuse) {
      const enabled = Array.isArray(reuse.enabledPlatforms) ? reuse.enabledPlatforms.map(id => `\`${safeCode(id)}\``).join(', ') : '';
      lines.push(`      - detail reuse: on for ${enabled || 'no platform'} · audit 1 in ${count(reuse.auditEvery)} hits read live`);
      for (const [sourceId, entry] of Object.entries(reuse.platforms && typeof reuse.platforms === 'object' ? reuse.platforms : {}).slice(0, 12)) {
        const misses = Object.entries(entry?.missReasons && typeof entry.missReasons === 'object' ? entry.missReasons : {}).map(([code, n]) => `${safeCode(code)} ${count(n)}`).join(', ');
        const hasFields = ['auditMismatchTitle', 'auditMismatchCompany', 'auditMismatchLocation', 'auditMismatchText'].every(name => Number.isFinite(Number(entry?.[name])));
        const fieldCounts = hasFields
          ? ` (title ${count(entry.auditMismatchTitle)}, company ${count(entry.auditMismatchCompany)}, location ${count(entry.auditMismatchLocation)}, text ${count(entry.auditMismatchText)})`
          : '';
        lines.push(`        - \`${safeCode(sourceId)}\`: lookups ${count(entry?.lookups)} · hits ${count(entry?.hits)} · misses ${count(entry?.misses)}${misses ? ` (${misses})` : ''} · served ${count(entry?.servedKept)} · snapshot unavailable for ${count(entry?.unavailable)} · audit reads ${count(entry?.audits)} (same ${count(entry?.auditMatches)}, different ${count(entry?.auditMismatches)}${fieldCounts}, unreadable ${count(entry?.auditUnreadable)})`);
      }
    }
    for (const [sourceId, entry] of Object.entries(archive.evidence?.e1 && typeof archive.evidence.e1 === 'object' ? archive.evidence.e1 : {}).slice(0, 12)) {
      lines.push(`      - E1 \`${safeCode(sourceId)}\`: sighted ${count(entry?.sighted)} · known closed ${count(entry?.knownClosed)} · still listed ${count(entry?.knownClosedStillListed)}`);
    }
    for (const [name, entry] of Object.entries(archive.evidence?.e2 && typeof archive.evidence.e2 === 'object' ? archive.evidence.e2 : {}).slice(0, 12)) {
      lines.push(`      - E2 \`${safeCode(name)}\`: archived in window ${count(entry?.archived)} · missing now ${count(entry?.missingNow)}`);
    }
    const coverage = archive.coverage && typeof archive.coverage === 'object' ? archive.coverage : null;
    if (coverage) {
      const on = Array.isArray(coverage.enabledPlatforms) ? coverage.enabledPlatforms.map(id => `\`${safeCode(id)}\``).join(', ') : '';
      lines.push(`      - coverage claims: gap lowering on for ${on || 'no platform'}${coverage.evidenceOnly === true ? ' · evidence only' : ''}${coverage.unavailableReason ? ` · unavailable (${safeCode(coverage.unavailableReason)})` : ''} · ${count(coverage.ms)} ms`);
      for (const [sourceId, entry] of Object.entries(coverage.platforms && typeof coverage.platforms === 'object' ? coverage.platforms : {}).slice(0, 12)) {
        const reasons = Object.entries(entry?.reasons && typeof entry.reasons === 'object' ? entry.reasons : {}).map(([code, n]) => `${safeCode(code)} ${count(n)}`).join(', ');
        lines.push(`        - \`${safeCode(sourceId)}\`: ${entry?.applied === true ? 'applied' : 'shadow'} · pairs ${count(entry?.pairs)} (with a proof ${count(entry?.pairsWithClaim)}) · claims ${count(entry?.claims)} · sightings ${count(entry?.sightings)} · ${entry?.lowered === true ? `lowered by ${count(entry?.wouldLowerDays)} day(s), ${count(entry?.servedRows)} archived listing(s) taken` : `not lowered (${safeCode(entry?.reason || 'unknown')})`}${reasons ? ` · pair reasons ${reasons}` : ''}`);
      }
      for (const [name, entry] of Object.entries(coverage.evidence?.claims && typeof coverage.evidence.claims === 'object' ? coverage.evidence.claims : {}).slice(0, 12)) {
        lines.push(`      - E2 claim \`${safeCode(name.replace(/:/g, '_'))}\`: claimed ${count(entry?.claimed)} · missing now ${count(entry?.missingNow)} · late indexed ${count(entry?.lateIndexed)}`);
      }
    }
    const e6 = archive.evidence?.e6;
    if (e6 && typeof e6 === 'object') lines.push(`      - E6: crossed local midnight ${e6.crossedLocalMidnight === true ? 'yes' : 'no'} · UTC offset changed ${e6.utcOffsetChangedDuringRun === true ? 'yes' : 'no'}`);
  }
  return lines;
}

const NEXT_ACTION_TEXT = {
  done: 'nothing (not blocked)',
  solve: 'press Solve',
  wait: 'wait, then press Solve',
  skip: 'press Skip',
  park: 'leave it for you',
};

/**
 * Auto-Solve's saved record for the Coordinator's current run: per blocked
 * source, its state, presses (no total limit; stops are the no-progress,
 * could-not-start and unmeasured streaks), each press's
 * recorded outcome, and what the driver will do next with the warnings as
 * saved. Answers "is it looping, and will it try again?" without the UI.
 */
/**
 * Whether the current run's listings were sealed for Solve when it paused.
 * Not sealed means every Solve on the run is refused at begin, so a source
 * left "needs you" or "stalled" there is not a platform that made no progress.
 */
export function solveParentSealLines(data) {
  const seal = data?.solveParentSeal;
  const runId = data?.jobRunId || null;
  if (seal && typeof seal === 'object' && seal.runId && seal.runId === runId) {
    return [seal.sealed === true
      ? `  - Solve parent for run ${digest(runId)}: sealed (Solve can begin).`
      : `  - Solve parent for run ${digest(runId)}: NOT sealed (\`${safeCode(seal.reason || 'unknown')}\`) — every Solve on this run is refused at begin, by hand too; Finish with listings gathered or Skip.`];
  }
  // Records saved before the seal was recorded: the paused card's error is
  // the only trace (its text is not printed).
  if (data?.hubState === 'sources-ready' && typeof data?.errorMessage === 'string' && data.errorMessage) {
    return ['  - Solve parent: no seal record for this run · Coordinator error shown on card: yes.'];
  }
  return [];
}

export function autoSolveLines(data, now = Date.now()) {
  const record = data?.autoSolve;
  if (!record || typeof record !== 'object') return ['  - Auto-Solve: no record on this Coordinator.'];
  const current = record.runId && record.runId === (data.jobRunId || null);
  // With no current run id the old wording read "not the current run not recorded; ignored".
  const notCurrent = data.jobRunId ? `not the current run ${digest(data.jobRunId)}; ignored` : 'an earlier run; this Coordinator holds no current run id; ignored';
  const lines = [`  - Auto-Solve: record for run ${digest(record.runId)} (${current ? 'the current run' : notCurrent}) · started ${timestamp(record.startedAt)}${record.stopped ? ` · stopped by you ${timestamp(record.stoppedAt)}` : ''} · Solve presses repeat with a wait between them, with no total limit, while each press leaves fewer listings or queries to recover than the fewest seen before; a source stops after ${AUTO_SOLVE_MAX_NO_PROGRESS} presses in a row that make no progress, ${AUTO_SOLVE_MAX_IDLE_PRESSES} presses in a row that could not start, or ${AUTO_SOLVE_MAX_UNMEASURED_PRESSES} presses in a row whose progress could not be measured.`];
  if (!current) return lines;
  const warnings = (Array.isArray(data.scrapeWarnings) ? data.scrapeWarnings : []).filter(warning => warning && isJobSourceWarningGating(warning));
  const sources = record.sources && typeof record.sources === 'object' ? record.sources : {};
  const ids = [...new Set([...warnings.map(warning => warning.sourceId), ...Object.keys(sources)])].filter(Boolean).sort().slice(0, 12);
  if (ids.length === 0) lines.push('    - No source has an Auto-Solve state and none is blocked.');
  for (const sourceId of ids) {
    const entry = sources[sourceId] && typeof sources[sourceId] === 'object' ? sources[sourceId] : {};
    const warning = warnings.find(item => item.sourceId === sourceId) || null;
    let next = { action: 'done' };
    try { next = record.stopped ? { action: 'done' } : autoSolveNextAction(warning, entry, now, { startedAt: record.startedAt }); } catch { next = { action: 'unknown' }; }
    const presses = Number.isFinite(entry.presses) ? entry.presses : 0;
    lines.push(`    - \`${safeCode(sourceId)}\`: state ${safeCode(entry.state || 'none')}${entry.reason ? ` (${safeCode(entry.reason)})` : ''} · presses ${presses}${Number.isFinite(entry.noProgress) ? ` · no-progress streak ${entry.noProgress}` : ''}${Number.isFinite(entry.idle) && entry.idle > 0 ? ` · could-not-start streak ${entry.idle}` : ''}${Number.isFinite(entry.unmeasured) && entry.unmeasured > 0 ? ` · unmeasured streak ${entry.unmeasured}` : ''} · warning ${warning ? `\`${safeCode(warning.code)}\` gating` : 'none gating'} · updated ${timestamp(entry.updatedAt)}${Number.isFinite(entry.retryAt) ? ` · retry at ${timestamp(entry.retryAt)}` : ''} · next: ${record.stopped ? 'nothing (Auto-Solve stopped)' : (next.action === 'done' && warning ? (entry.reason === 'solve-unavailable' ? 'nothing more: Solve is refused on this run, by hand too; left for you to Finish with listings gathered or Skip' : 'nothing more: left for you on its card (Solve or Skip by hand)') : (NEXT_ACTION_TEXT[next.action] || safeCode(next.action)))}${next.reason ? ` (${safeCode(next.reason)})` : ''}.`);
    const history = Array.isArray(entry.history) ? entry.history.slice(-8) : [];
    if (history.length === 0 && presses > 0) lines.push('      - Per-press outcomes: not recorded (pressed before this was recorded).');
    for (const press of history) {
      lines.push(`      - ${timestamp(press?.at)} · ${safeCode(press?.outcome)} → ${safeCode(press?.state)}${press?.reason ? ` (${safeCode(press.reason)})` : ''}${press?.refused ? ` · refused at begin \`${safeCode(press.refused)}\`` : ''}${Number.isFinite(press?.remaining) ? ` · blocked queries left ${press.remaining}` : ''}${Number.isFinite(press?.recovered) ? ` · recovered ${press.recovered}` : ''}${press?.stalled === true ? ' · backend: no progress' : ''}${press?.recommendation ? ` · backend recommends ${safeCode(press.recommendation)}` : ''}`);
    }
  }
  return lines;
}

export function buildJobCoordinatorReport(nodes, edges, evidence = null, { now = Date.now() } = {}) {
  const lines = ['\n## Job Search Coordinators (COORDINATOR)',
    '> Observation-only. A Coordinator is the only place a Job Search scrape starts. Per member: its platforms and 24-hour cooldown (from saved bookmarks; the career-data comparison that can lift a cooldown is not re-run here), and, from the Coordinator\'s listing stream for its latest run, how many rows each member dropped for each fixed settings reason and how its role screen judged. Counts and fixed codes only; module ids are one-way digests.'];
  if (!Array.isArray(nodes)) {
    lines.push('- Canvas nodes were not included in this report (omitted by the report filter), so Coordinators could not be listed.');
    return `${lines.join('\n')}\n`;
  }
  const levels = findCoordinatorLevels(nodes, edges);
  if (levels.length === 0) {
    lines.push('- No Job Search Coordinator on this canvas.');
    return `${lines.join('\n')}\n`;
  }
  for (const { node, nodes: levelNodes, edges: levelEdges } of levels) {
    const data = node.data || {};
    const memberIds = getCoordinatorMembers(node.id, levelNodes, levelEdges).slice(0, MAX_MEMBERS);
    const byId = new Map(levelNodes.map(entry => [entry?.id, entry]));
    const run = evidence?.[node.id] || null;
    // A Stop puts the card back to `done` when an earlier run left a summary, so `done` alone reads as finished
    // while the card shows the earlier run's results above the paused run's Resume. The stream's newest status
    // says whether the latest run paused; a card that holds a different run id is not that run.
    const pausedStatus = run && !run.error && run.status?.code === 'run-paused' && (!data.jobRunId || data.jobRunId === run.status.runId) ? run.status : null;
    const pausedNote = pausedStatus && (data.hubState === 'done' || data.hubState === 'empty')
      // From the stream only: the card's actual offer (Resume, or Solve/Skip for a run paused on unfinished
      // sources) is renderer state this builder does not see.
      ? ` · latest run paused per its listing stream (stage ${safeCode(pausedStatus.pausedStage || 'unknown')})`
      : '';
    lines.push(`- Coordinator \`${digest(node.id)}\` · hubState \`${safeCode(data.hubState || 'unknown')}\`${pausedNote} · members ${memberIds.length} · locked ${data.locked ? 'yes' : 'no'}.`);
    lines.push(...coordinatorCareerLines(data, memberIds, byId));
    // A bounded read that never saw the latest run's start holds only the run's later records.
    const partialRun = Boolean(run && !run.error && run.truncated && run.runStartInWindow !== true);
    for (const memberId of memberIds) {
      const memberData = byId.get(memberId)?.data || {};
      let availability = null;
      try { availability = jobSearchRescrapeAvailability(memberData, now); } catch { availability = null; }
      lines.push(`  - Member \`${digest(memberId)}\` · hubState \`${safeCode(memberData.hubState || 'empty')}\``
        + (availability
          ? ` · platforms ${availability.sourceIds.join(', ') || 'none'}`
          : ' · platforms not readable'));
      if (availability) {
        const fresh = availability.fresh.map(entry => `${safeCode(entry.sourceId)} until ${timestamp(entry.nextEligibleAt)}`);
        lines.push(`    - Cooldown plan: due ${availability.due.join(', ') || 'none'} · fresh (skipped this run) ${fresh.join('; ') || 'none'}.`);
      }
      const outcome = run?.members?.[memberId] || null;
      if (outcome) {
        lines.push(`    - Latest run rows with a member outcome ${outcome.rows} · settings drops: ${countText(outcome.drops)} · role screen: ${countText(outcome.roleScreen)}${partialRun ? ' (read window only; the run began before it)' : ''}.`);
      } else if (run && !run.error) {
        lines.push('    - Latest run: no member outcome rows in the stream.');
      }
    }
    lines.push(...savingsLines(data.lastRunSavings));
    lines.push(...solveParentSealLines(data));
    lines.push(...autoSolveLines(data, now));
    if (!run) {
      lines.push('  - Stream: evidence not collected for this report.');
    } else if (run.error) {
      lines.push(`  - Stream: could not be read (\`${run.error}\`).`);
    } else {
      const status = run.status;
      if (run.timedOut) lines.push(`  - Stream read timed out: counts below are partial (truncated) — ${run.records} record(s) read before the time share ran out.`);
      lines.push(`  - Stream: newest status ${status ? `\`${status.code}\` at ${timestamp(status.at)}` : 'none'} · latest run ${run.runId ? digest(run.runId) : 'none'} · runs in the read window ${run.runsInStream} · records read ${run.records}${run.truncated ? ' (older records were outside the bounded read)' : ''} · ${partialRun ? `listings seen in the read window ${run.listings} (the run began before the window)` : `listings in latest run ${run.listings}`}.`);
    }
  }
  return `${lines.join('\n')}\n`;
}
