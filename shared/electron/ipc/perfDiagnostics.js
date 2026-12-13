// Process-local timing receipts for "the app feels slow" reports. Numbers and
// fixed labels only: no canvas content, ids, paths or text are retained. A
// step mark carries the node it ran for only as a one-way digest (the report's
// own "#0123456789" label), so concurrent runs' steps can be told apart.
import { STALL_FRAME_RE, STALL_PROFILE_MIN_STALL_MS, stallProfileText } from '../mainStallProfiler.js';
import { sha256Hex } from '../utils/sha256Hex.js';

const MAIN_KINDS = Object.freeze({
  'main-stall': 'App process could not respond (delays every button that asks the app for something)',
  'save-serialize': 'Auto-save: turning the canvas into text on the app process (blocks it)',
  'save-compress': 'Auto-save: removing repeated content and proving it restores (separate process, does not block the app)',
  'save-compress-unpooled': 'Auto-save: separate process finished but kept the plain form (nothing repeated, or the pooled form did not restore identically)',
  'save-compress-failed': 'Auto-save: separate process failed; saved without removing repeated content',
  'save-compress-reused': 'Auto-save: canvas text unchanged since the last save; reused its file text without the separate process',
  'save-request': 'Auto-save: whole request inside the app process, including the disk write',
});
const RENDERER_KINDS = Object.freeze({
  stall: 'Window could not respond (what a person feels as lag)',
  'undo-snapshot': 'Recording an undo step after an edit (blocks the window)',
  'save-prepare': 'Auto-save: gathering the canvas (blocks the window)',
  'save-handoff': 'Auto-save: longest single blocked stretch handing the canvas to the app process (one copy call; a save makes several, so this is not their sum)',
  'save-total': 'Auto-save: whole attempt, from gathering the canvas to the app process\'s reply (includes the blocked stretches; the window can paint in between)',
});
// Fixed reason codes a kind may carry; anything else is dropped.
const MAIN_KIND_REASONS = Object.freeze({
  'save-compress-failed': Object.freeze(['timeout', 'exit', 'no-result', 'other']),
});
// Node type words a receipt may name; the window sends the same list.
const SENT_LARGEST = new Set(['document', 'text', 'group', 'link', 'jobcard', 'jobhub', 'jobboard',
  'jobsourcecard', 'jobgroup', 'part', 'other']);
// Kinds stamped when the stall was reported, which is just after it ended.
const ENDED_KINDS = new Set(['main-stall', 'stall']);
const KEEP_PER_KIND = 30;
const SHOWN_PER_KIND = 8;
const STALL_SAMPLE_MS = 100;
const STALL_MINIMUM_MS = 200;

const rings = new Map(Object.keys(MAIN_KINDS).map(kind => [kind, []]));
const totals = new Map(Object.keys(MAIN_KINDS).map(kind => [kind, {
  count: 0, worstMs: 0, ...(MAIN_KIND_REASONS[kind] ? { reasons: {} } : {}),
}]));
const startedAt = Date.now();

// App-process requests (handleSafe channel names: fixed code constants, never
// content) that were running, started or finished since the previous stall
// tick. A late tick means something blocked the process in that window, so
// these name the likely culprits; replying to a request (copying its result
// to the window) happens just after it finishes, so finished ones count too.
const CHANNEL_RE = /^[a-z0-9][a-z0-9:._-]{0,79}$/u;
const DURING_SHOWN = 4;
const activeChannels = new Map();
const touchedSinceTick = new Set();

/** handleSafe calls this when a request starts (`true`) and ends (`false`). */
export function noteMainRequest(channel, started) {
  if (typeof channel !== 'string' || !CHANNEL_RE.test(channel)) return;
  touchedSinceTick.add(channel);
  const count = (activeChannels.get(channel) || 0) + (started ? 1 : -1);
  if (count > 0) activeChannels.set(channel, count);
  else activeChannels.delete(channel);
  // Step marks belong to a running request. Once nothing runs, the last mark
  // names a step that has ended: report 2026-12-09 blamed stalls hours later,
  // during other requests or none, on a search's last step. Marks carry no
  // owner, so they are dropped only when no request at all is still running,
  // and only at the next tick: a stall is seen after it ends, and the reply is
  // copied after this call, so the window holding the end keeps its last step.
  if (started) stepsEnded = false;
  else if (!activeChannels.size) stepsEnded = true;
}

function requestsInWindow() {
  return [...new Set([...activeChannels.keys(), ...touchedSinceTick])].sort();
}

// A request name says which button's work was running, not which part of it
// blocked: report 2026-12-08 had 341 stalls of about half a second "during:
// board-intake-step", a request that runs for minutes. Long requests therefore
// mark their steps (fixed code labels, never content) as they enter them. The
// process runs one thing at a time, so the longest stretch between two marks
// inside a stall's window is where it was blocked: the earlier mark names it.
const STEP_KEEP = 60;
const stepMarks = [];
// Set when the last running request ends; the next tick then drops the marks.
let stepsEnded = false;

// Several Coordinators run their searches at once, so two runs' steps
// interleave in the one ring. Each mark is tagged with the node it ran for:
// ipcUtils installs a reader of the current request's nodeId (this module
// cannot import ipcUtils, which imports it). Only a digest is kept.
const NODE_TAG_RE = /^#[0-9a-f]{10}$/u;
let stepNodeReader = null;
let crashBreadcrumbWriter = null;

/** Main process installs a local crash-dump breadcrumb sink without coupling this module to Electron. */
export function setMainCrashBreadcrumbWriter(writer) {
  crashBreadcrumbWriter = typeof writer === 'function' ? writer : null;
}

/** ipcUtils calls this once with a function that returns the current request's nodeId (or null). */
export function setMainStepNodeReader(reader) {
  stepNodeReader = typeof reader === 'function' ? reader : null;
}

/** The report digest of a node id ('#' + 10 hex), or null. */
export function mainStepNodeTag(nodeId) {
  return typeof nodeId === 'string' && nodeId ? `#${sha256Hex(nodeId).slice(0, 10)}` : null;
}

function currentStepNodeTag(explicitNodeId) {
  if (typeof explicitNodeId === 'string' && explicitNodeId) return mainStepNodeTag(explicitNodeId);
  if (!stepNodeReader) return null;
  try { return mainStepNodeTag(stepNodeReader()); } catch { return null; }
}

/**
 * A long request calls this as it enters a step. `label` is a fixed code word
 * such as 'intake:save'. The node is read from the request context; a caller
 * outside one may pass `{ nodeId }`.
 */
export function noteMainStep(label, at = Date.now(), { nodeId = null } = {}) {
  if (typeof label !== 'string' || !CHANNEL_RE.test(label) || !Number.isFinite(at)) return;
  const node = currentStepNodeTag(nodeId);
  stepMarks.push({ label, at, ...(node ? { node } : {}) });
  if (stepMarks.length > STEP_KEEP) stepMarks.shift();
  try { crashBreadcrumbWriter?.(label, at); } catch { /* crash breadcrumbs cannot block the operation */ }
}

/** The step most recently entered, `{ label, at }`, or null: what a run that then died was last doing. */
export function latestMainStep() {
  return stepMarks.length ? { ...stepMarks[stepMarks.length - 1] } : null;
}

/**
 * The longest stretch between marks inside [from, to]: `{ step, ms }`, or null
 * with no mark to go by. The last mark before `from` counts from `from` (its
 * step may still have been running), and the last mark runs to `to`.
 */
function longestStepStretch(from, to) {
  let before = null;
  const inside = [];
  for (const mark of stepMarks) {
    if (mark.at < from) before = mark;
    else if (mark.at <= to) inside.push(mark);
  }
  const marks = before ? [{ label: before.label, at: from, ...(before.node ? { node: before.node } : {}) }, ...inside] : inside;
  let longest = null;
  marks.forEach((mark, index) => {
    const ms = (index + 1 < marks.length ? marks[index + 1].at : to) - mark.at;
    if (!longest || ms > longest.ms) longest = { step: mark.label, ms, ...(mark.node ? { node: mark.node } : {}) };
  });
  return longest;
}

/** After a tick only the newest mark matters: its step may still be running at the next one. */
function forgetStepsBeforeTick() {
  if (stepMarks.length > 1) stepMarks.splice(0, stepMarks.length - 1);
}

/** `reason` is kept only when it is one of the kind's fixed codes. */
export function recordMainPerf(kind, ms, megabytes = null, reason = null, during = null, stretch = null) {
  const ring = rings.get(kind);
  const duration = Math.round(Number(ms));
  if (!ring || !Number.isFinite(duration) || duration < 0) return;
  const total = totals.get(kind);
  total.count += 1;
  // The ring keeps only the newest entries, so hundreds of small stalls push
  // the biggest one out; keep its time and size apart so it can be located.
  const code = MAIN_KIND_REASONS[kind]?.includes(reason) ? reason : null;
  if (code) total.reasons[code] = (total.reasons[code] || 0) + 1;
  const entry = {
    at: Date.now(), ms: duration,
    ...(Number.isFinite(megabytes) ? { mb: Math.round(megabytes * 10) / 10 } : {}),
    ...(code ? { reason: code } : {}),
    ...(Array.isArray(during) ? { during: during.filter(name => CHANNEL_RE.test(name)) } : {}),
    ...(stretch && CHANNEL_RE.test(stretch.step) && Number.isFinite(stretch.ms) && stretch.ms >= 0
      ? { step: stretch.step, stepMs: Math.round(stretch.ms), ...(NODE_TAG_RE.test(stretch.node || '') ? { stepNode: stretch.node } : {}) } : {}),
  };
  if (entry.step) {
    total.steps ??= {};
    total.steps[entry.step] = (total.steps[entry.step] || 0) + 1;
    // Which nodes' runs those steps belonged to, so a stall blamed on
    // 'search:browser-phase' while two Coordinators ran can be attributed.
    if (entry.stepNode) {
      total.stepNodes ??= {};
      const key = `${entry.step} ${entry.stepNode}`;
      total.stepNodes[key] = (total.stepNodes[key] || 0) + 1;
    }
  }
  if (Array.isArray(entry.during)) {
    total.during ??= {};
    const names = entry.during.length ? entry.during : ['(no app request)'];
    for (const name of names) total.during[name] = (total.during[name] || 0) + 1;
  }
  if (duration > total.worstMs || !total.worst) total.worst = entry;
  total.worstMs = Math.max(total.worstMs, duration);
  ring.push(entry);
  if (ring.length > KEEP_PER_KIND) ring.shift();
  return entry;
}

// What the app process ran during a stall (mainStallProfiler.js), and what it
// held in memory. Both are set from main.js; a process that sets neither (a
// test, a helper) records stalls as before.
let stallProfiler = null;
let stallLog = null;
const STALL_LOG_MIN_MS = 1000;

/** `profiler` is createMainStallProfiler(); `log` receives one line per stall of a second or more. */
export function setMainStallProfiler(profiler, { log = null } = {}) {
  stallProfiler = profiler && typeof profiler.tick === 'function' && typeof profiler.state === 'function' ? profiler : null;
  stallLog = typeof log === 'function' ? log : null;
}

function profileStall(entry, now, late) {
  if (!stallProfiler) return;
  let pending;
  try { pending = stallProfiler.tick(now, entry ? late : 0); } catch { return; }
  if (!entry || !pending || typeof pending.then !== 'function') return;
  pending.then((summary) => {
    const text = stallProfileText(summary);
    if (!text) return;
    entry.ran = summary;
    const first = summary.ran?.[0]?.frame || summary.inside?.[0]?.frame;
    const total = totals.get('main-stall');
    if (first) {
      total.ran ??= {};
      total.ran[first] = (total.ran[first] || 0) + 1;
    }
    if (late >= STALL_LOG_MIN_MS && stallLog) {
      try { stallLog(`[Hang] during that ${(late / 1000).toFixed(1)}s block the app process ${text}`); } catch { /* logging never stops the monitor */ }
    }
  }, () => {});
}

// Memory the app process holds, sampled by mainMemoryMonitor.js (megabytes only).
const MEMORY_KEEP = 360;
const MEMORY_TREND_POINTS = 9;
const memorySamples = [];
const memoryPeak = { heap: null, rss: null };
const megabytes = value => (Number.isFinite(value) && value >= 0 ? Math.round(value / (1024 * 1024)) : null);

/** One reading of process.memoryUsage() (bytes), with the heap limit when known. */
export function noteMainMemory(usage, at = Date.now(), heapLimitBytes = null) {
  const heap = megabytes(usage?.heapUsed);
  const rss = megabytes(usage?.rss);
  if (heap === null || rss === null || !Number.isFinite(at)) return;
  const sample = { at, heap, rss, external: megabytes(usage?.external), limit: megabytes(heapLimitBytes) };
  memorySamples.push(sample);
  if (memorySamples.length > MEMORY_KEEP) memorySamples.shift();
  if (!memoryPeak.heap || heap > memoryPeak.heap.heap) memoryPeak.heap = sample;
  if (!memoryPeak.rss || rss > memoryPeak.rss.rss) memoryPeak.rss = sample;
}

function heapAtStall() {
  try { return megabytes(process.memoryUsage().heapUsed); } catch { return null; }
}

// A timer that fires late means the app process was busy that whole time,
// unless the computer was asleep: a sleep (and the dark wakes inside one) is
// not a stall, so nothing is recorded from suspend until the tick after resume.
let lastTick = Date.now();
let systemAsleep = false;

/** One stall-timer tick at `now`; returns the stall it recorded in ms, or 0. */
export function mainStallTick(now = Date.now()) {
  const previousTick = lastTick;
  const late = now - lastTick - STALL_SAMPLE_MS;
  lastTick = now;
  const during = requestsInWindow();
  touchedSinceTick.clear();
  const stalled = !systemAsleep && late >= STALL_MINIMUM_MS;
  const stretch = stalled ? longestStepStretch(previousTick, now) : null;
  forgetStepsBeforeTick();
  if (stepsEnded && !activeChannels.size) stepMarks.length = 0;
  stepsEnded = false;
  if (!stalled) {
    // Also lets the profiler drop the samples it no longer needs.
    profileStall(null, now, 0);
    return 0;
  }
  const entry = recordMainPerf('main-stall', late, null, null, during, stretch);
  if (entry && late >= STALL_PROFILE_MIN_STALL_MS) {
    const heap = heapAtStall();
    if (heap !== null) entry.heap = heap;
  }
  profileStall(entry, now, late);
  return late;
}

/** The power monitor's suspend (true) and resume (false). */
export function noteSystemSleep(asleep, now = Date.now()) {
  systemAsleep = asleep === true;
  lastTick = now;
  // Marks from before a sleep say nothing about what runs after it.
  stepMarks.length = 0;
}

const stallTimer = setInterval(() => mainStallTick(), STALL_SAMPLE_MS);
stallTimer.unref?.();

const REASON_CODES = new Set(Object.values(MAIN_KIND_REASONS).flat());

function reasonSummary(reasons) {
  if (!reasons || typeof reasons !== 'object') return '';
  const parts = [...REASON_CODES]
    .filter(code => Number.isInteger(reasons[code]) && reasons[code] > 0)
    .map(code => `${code} ${reasons[code]}`);
  return parts.length ? ` · by reason: ${parts.join(', ')}` : '';
}

function sentSummary(sent) {
  const count = value => (Number.isInteger(value) && value >= 0 ? value : null);
  const records = count(sent?.records);
  const parts = count(sent?.parts);
  const calls = count(sent?.calls);
  if (records === null || parts === null || calls === null) return '';
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const what = sent.whole === true ? 'the whole canvas' : `${plural(records, 'record')} (${plural(parts, 'part')})`;
  const largest = SENT_LARGEST.has(sent.largest) ? ` · largest: ${sent.largest}` : '';
  return ` · sent ${what} in ${plural(calls, 'call')}${largest}`;
}

function duringSummary(during) {
  if (!Array.isArray(during)) return '';
  const names = during.filter(name => typeof name === 'string' && CHANNEL_RE.test(name));
  if (!names.length) return ' · during: no app request';
  const more = names.length > DURING_SHOWN ? ` +${names.length - DURING_SHOWN} more` : '';
  return ` · during: ${names.slice(0, DURING_SHOWN).join(', ')}${more}`;
}

// Across every recorded stall, not only the newest few: which requests were
// running most often when the app process stalled.
function duringTotals(counts) {
  if (!counts || typeof counts !== 'object') return '';
  const top = Object.entries(counts)
    .filter(([name, n]) => (name === '(no app request)' || CHANNEL_RE.test(name)) && Number.isInteger(n) && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  return top.length ? ` · most often during: ${top.map(([name, n]) => `${name} ${n}`).join(', ')}` : '';
}

// Where inside the request the process was blocked, when the request marked its steps.
function stepSummary(record) {
  if (typeof record?.step !== 'string' || !CHANNEL_RE.test(record.step) || !Number.isFinite(record?.stepMs)) return '';
  const node = NODE_TAG_RE.test(record.stepNode || '') ? ` (node ${record.stepNode})` : '';
  return ` · longest stretch: ${Math.round(record.stepMs)} ms after step ${record.step}${node}`;
}

function stepTotals(counts, nodeCounts = null) {
  if (!counts || typeof counts !== 'object') return '';
  const top = Object.entries(counts)
    .filter(([name, n]) => CHANNEL_RE.test(name) && Number.isInteger(n) && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  if (!top.length) return '';
  // Per step, the nodes it ran for when more than one did (concurrent runs).
  const nodesOf = (name) => {
    if (!nodeCounts || typeof nodeCounts !== 'object') return '';
    const nodes = Object.entries(nodeCounts)
      .map(([key, n]) => [key.split(' '), n])
      .filter(([[step, node], n]) => step === name && NODE_TAG_RE.test(node || '') && Number.isInteger(n) && n > 0)
      .sort((a, b) => b[1] - a[1] || a[0][1].localeCompare(b[0][1]));
    return nodes.length > 1 ? ` (${nodes.slice(0, 4).map(([[, node], n]) => `node ${node} ${n}`).join(', ')})` : '';
  };
  return ` · longest stretch most often after step: ${top.map(([name, n]) => `${name} ${n}${nodesOf(name)}`).join(', ')}`;
}

// The functions the app process was in, for a stall long enough to be profiled.
function ranSummary(record) {
  const text = stallProfileText(record?.ran);
  const heap = Number.isInteger(record?.heap) && record.heap >= 0 ? ` · heap ${record.heap} MB` : '';
  return `${heap}${text ? ` · ${text}` : ''}`;
}

function ranTotals(counts) {
  if (!counts || typeof counts !== 'object') return '';
  const top = Object.entries(counts)
    .filter(([frame, n]) => STALL_FRAME_RE.test(frame) && Number.isInteger(n) && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4);
  return top.length ? ` · most often in: ${top.map(([frame, n]) => `${frame} ${n}`).join(', ')}` : '';
}

function profilerLine() {
  if (!stallProfiler) return '- What ran during a stall: not recorded in this process.';
  let state = null;
  try { state = stallProfiler.state(); } catch { state = null; }
  if (state?.active === true) {
    return `- What ran during a stall: recorded for app-process stalls of ${STALL_PROFILE_MIN_STALL_MS} ms or more (the call stack is sampled every 10 ms; function and source file names only).`;
  }
  const code = typeof state?.code === 'string' && /^[a-z-]{1,30}$/u.test(state.code) ? state.code : 'unknown';
  return `- What ran during a stall: not recorded (${code}).`;
}

function memoryLines() {
  if (memorySamples.length === 0) return ['- App process memory: no reading yet.'];
  const latest = memorySamples[memorySamples.length - 1];
  const when = sample => new Date(sample.at).toISOString();
  const lines = [`- **App process memory (main thread heap, read each minute):** now heap ${latest.heap} MB · resident ${latest.rss} MB`
    + `${latest.external !== null ? ` · outside the heap ${latest.external} MB` : ''}`
    + `${latest.limit ? ` · heap limit ${latest.limit} MB` : ''}`
    + `${memoryPeak.heap ? ` · highest heap ${memoryPeak.heap.heap} MB at ${when(memoryPeak.heap)}` : ''}`
    + `${memoryPeak.rss ? ` · highest resident ${memoryPeak.rss.rss} MB at ${when(memoryPeak.rss)}` : ''}`];
  if (memorySamples.length > 1) {
    const picks = [];
    const last = memorySamples.length - 1;
    const steps = Math.min(MEMORY_TREND_POINTS, memorySamples.length);
    for (let index = 0; index < steps; index += 1) picks.push(memorySamples[Math.round((index * last) / (steps - 1))]);
    const ago = (sample) => {
      const mins = Math.round((latest.at - sample.at) / 60000);
      return mins <= 0 ? 'now' : mins < 120 ? `-${mins}m` : `-${Math.floor(mins / 60)}h${String(mins % 60).padStart(2, '0')}m`;
    };
    lines.push(`  - heap over the last ${minutes(latest.at - memorySamples[0].at)}: ${picks.map(sample => `${ago(sample)} ${sample.heap} MB`).join(' → ')}`);
  }
  return lines;
}

function cleanRecord(record) {
  const at = Number(record?.at);
  const ms = Number(record?.ms);
  if (!Number.isFinite(at) || !Number.isFinite(ms) || ms < 0) return null;
  const size = Number.isInteger(record?.nodes) && record.nodes >= 0 ? ` · ${record.nodes} nodes on the open level`
    : Number.isFinite(record?.mb) ? ` · ${record.mb} MB` : '';
  const sent = sentSummary(record?.sent);
  const reason = REASON_CODES.has(record?.reason) ? ` · ${record.reason}` : '';
  const during = duringSummary(record?.during);
  return { at, text: `${new Date(at).toISOString()} · ${Math.round(ms)} ms${size}${sent}${reason}${during}${stepSummary(record)}${ranSummary(record)}` };
}

function kindLines(label, total, records, endedNote = '') {
  // Records come oldest first. Several recorded in the same millisecond (a
  // burst of stalls) must still list newest first, so a tie goes to the later
  // record; a plain time sort kept them oldest first and cut the newest off.
  const rows = (Array.isArray(records) ? records : [])
    .map((record, index) => { const row = cleanRecord(record); return row && { ...row, index }; }).filter(Boolean)
    .sort((a, b) => b.at - a.at || b.index - a.index).slice(0, SHOWN_PER_KIND);
  const count = Number.isInteger(total?.count) && total.count >= 0 ? total.count : rows.length;
  const worst = Number.isFinite(total?.worstMs) ? Math.round(total.worstMs) : 0;
  if (!count) return [`- **${label}:** none recorded.`];
  // The worst entry is printed outside the newest-8 window so it stays visible
  // after newer small entries have evicted it from the ring.
  const worstRow = cleanRecord(total?.worst);
  const worstLine = worstRow ? [`  - worst: ${worstRow.text}`] : [];
  return [`- **${label}:** ${count} recorded · worst ${worst} ms${reasonSummary(total?.reasons)}${duringTotals(total?.during)}${stepTotals(total?.steps, total?.stepNodes)}${ranTotals(total?.ran)} · newest first${endedNote}:`, ...worstLine, ...rows.map(row => `  - ${row.text}`)];
}

const minutes = ms => (Number.isFinite(ms) && ms >= 0 ? `${Math.round(ms / 60000)} min` : 'unknown time');

/** `rendererPerf` is the window's own snapshot; only numbers are read from it. */
export function performanceDiagnosticsMarkdown(rendererPerf = null) {
  const lines = ['', '## Performance (PERF)',
    '> Timings, memory sizes and code locations only, this app run only; no canvas content, ids or paths (a step names the node it ran for only as a one-way digest). A window stall of a few hundred ms is a visible hitch. Stalls under 150 ms (window) or 200 ms (app process) and undo steps under 30 ms are not recorded. Each kind keeps its newest 30 and shows 8; the count and worst cover the whole run.',
    `- Window observed for ${minutes(Number(rendererPerf?.observedForMs))} · stall detection: ${['active', 'unsupported', 'unavailable'].includes(rendererPerf?.stallObserver) ? rendererPerf.stallObserver : 'not reported'}.`];
  for (const [kind, label] of Object.entries(RENDERER_KINDS)) {
    const entry = rendererPerf?.kinds?.[kind];
    lines.push(...kindLines(label, entry, entry?.recent, ENDED_KINDS.has(kind) ? ' · each time is when the stall ended' : ''));
  }
  lines.push(`- App process observed for ${minutes(Date.now() - startedAt)}.`);
  lines.push(profilerLine(), ...memoryLines());
  for (const [kind, label] of Object.entries(MAIN_KINDS)) {
    lines.push(...kindLines(label, totals.get(kind), rings.get(kind), ENDED_KINDS.has(kind) ? ' · each time is when the stall ended' : ''));
  }
  return `${lines.join('\n')}\n`;
}
