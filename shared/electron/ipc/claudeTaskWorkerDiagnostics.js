// The bug report's view of the Claude task worker: what it is doing with each
// AI call that is still unanswered. A pending handoff alone cannot say whether
// its call is running, waiting for a free slot, backing off after a failure,
// held by Pause, or left to the person; report 2026-12-08 showed three scoring
// calls pending for 18 minutes and nothing that told those apart.
//
// Fixed codes, counts and ages only. A task id is printed only when it is one
// of the worker's own; node ids become the report's usual short digest; step
// labels and targets (which can carry a query or a page) are never read.
import { reportCorrelationDigest } from './bugReport/helpers.js';

const STATES = new Set(['queued', 'running', 'checking', 'retrying']);
const PHASES = new Set(['starting', 'thinking', 'writing', 'tool', 'waiting', 'api-retry']);
const CODE = /^[A-Z][A-Z0-9_]{1,60}$/u;
const WORD = /^[a-z0-9][a-z0-9._-]{0,60}$/u;
const MAX_ROWS = 40;
// Past this much silence a running call is marked: a call that is answering sends events continuously.
const SILENT_MARK_MS = 120_000;

const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const code = value => (typeof value === 'string' && CODE.test(value) ? value : null);
const word = value => (typeof value === 'string' && WORD.test(value) ? value : null);

function age(now, at) {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return null;
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 120) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 120 ? `${minutes}m${String(seconds % 60).padStart(2, '0')}s` : `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}m`;
}

function heldLabel(key) {
  if (typeof key !== 'string') return null;
  // The whole app's Pause & save: every call is held, whichever card it belongs to.
  if (key === 'all') return 'everything in this app (Pause & save)';
  const at = key.indexOf(':');
  const kind = at > 0 ? key.slice(0, at) : '';
  if (!['node', 'application', 'interview'].includes(kind)) return null;
  return `${kind} \`${reportCorrelationDigest(key.slice(at + 1), 'unknown')}\``;
}

function taskRow(now, task, knownTasks, heldNodes) {
  const state = STATES.has(task?.state) ? task.state : 'unknown';
  const taskId = typeof task?.task === 'string' && knownTasks.has(task.task) ? task.task : 'other';
  const parts = [`task \`${taskId}\``];
  if (typeof task?.nodeId === 'string' && task.nodeId) {
    parts.push(`node \`${reportCorrelationDigest(task.nodeId)}\`${heldNodes.has(task.nodeId) || heldNodes.has('*') ? ' (held by Pause)' : ''}`);
  }
  parts.push(`**${state}**${state === 'running' && PHASES.has(task?.phase) ? ` (${task.phase})` : ''}`);
  const model = word(task?.model);
  const effort = word(task?.effort);
  if (model) parts.push(`${model}${effort ? ` ${effort}` : ''}`);
  const first = age(now, task?.firstStartedAt);
  if (first) parts.push(`first seen ${first} ago`);
  const inState = age(now, task?.phaseStartedAt);
  if (inState) parts.push(`in this ${state === 'running' ? 'phase' : 'state'} ${inState}`);
  if (state === 'running' || state === 'checking') {
    const heard = age(now, task?.lastActivityAt);
    const silentMs = Number.isFinite(task?.lastActivityAt) ? now - task.lastActivityAt : null;
    parts.push(heard
      ? `last heard from Claude ${heard} ago${state === 'running' && silentMs > SILENT_MARK_MS ? ' ⚠️ silent' : ''}`
      : 'nothing heard from Claude yet in this attempt');
  }
  if (count(task?.round) > 0) parts.push(`attempt ${task.round}`);
  if (count(task?.rejections) > 0) parts.push(`${task.rejections} rejected answer(s)`);
  const retry = task?.apiRetry;
  if (retry && typeof retry === 'object') {
    parts.push(`Claude service retry ${count(retry.attempt) ?? '?'} of ${count(retry.maxRetries) ?? '?'}${count(retry.status) ? ` (HTTP ${retry.status})` : ''}`);
  }
  const failure = task?.failure;
  if (failure && typeof failure === 'object') {
    const wait = Number.isFinite(failure.retryAt) ? Math.round((failure.retryAt - now) / 1000) : null;
    parts.push(`last attempt failed ${code(failure.code) || 'with an unlisted code'}${count(failure.attempts) ? ` (${failure.attempts} so far)` : ''}`
      + `${wait === null ? '' : wait > 0 ? ` · next try in ${wait}s` : ' · next try due'}`);
  }
  return `- ${parts.join(' · ')}`;
}

/**
 * `snapshot` is claudeTaskWorkerDiagnostics() (claudeTaskWorker.js): plain data
 * read from the worker at report time, or null when this process has no worker.
 */
export function claudeTaskWorkerDiagnosticsMarkdown({ now = Date.now(), snapshot = null } = {}) {
  const lines = [
    '\n## Claude Task Worker (CLAUDEWORK)',
    '> What the worker is doing, at report time, with each AI call it has not answered. Process-local. Task ids from the worker\'s own list, states, ages and fixed codes only; no prompts, answers, searches, paths or error text. A pending handoff with no row here was never offered to the worker (see the counts).',
  ];
  if (!snapshot || snapshot.started !== true) {
    lines.push('- The worker is not running in this process.');
    return `${lines.join('\n')}\n`;
  }
  const knownTasks = new Set(Array.isArray(snapshot.taskIds) ? snapshot.taskIds : []);
  const status = snapshot.status && typeof snapshot.status === 'object' ? snapshot.status : {};
  const pauseCode = code(status.pauseCode);
  // status.paused is only the usage-limit back-off; the person's Pause & save
  // hold lives in snapshot.held, so the Worker line names both separately.
  const heldKeys = Array.isArray(snapshot.held) ? snapshot.held : [];
  lines.push(`- Worker: ${count(status.running) ?? '?'} call(s) running of ${count(snapshot.concurrency) ?? '?'} at once · ${count(status.retrying) ?? '?'} request(s) with a failed attempt · `
    + `${status.paused === true ? `paused by a usage limit (${pauseCode || 'unlisted code'})` : `not paused by a usage limit${pauseCode ? ` (last pause code ${pauseCode}, cleared by the next answer)` : ''}`}`
    + `${heldKeys.includes('all') ? ' · held by Pause & save (whole app)' : ''}.`);
  const queue = snapshot.queue && typeof snapshot.queue === 'object' ? snapshot.queue : null;
  if (queue) {
    const excluded = queue.excluded && typeof queue.excluded === 'object' ? queue.excluded : {};
    const reasons = Object.entries(excluded).filter(([reason, value]) => word(reason.replace(/_/gu, '-')) && count(value) > 0)
      .map(([reason, value]) => `${reason}=${value}`);
    lines.push(`- Handoffs: ${count(queue.pending) ?? '?'} pending in this process · ${count(queue.offered) ?? '?'} offered to the worker · `
      + `not offered: ${reasons.length ? reasons.join(', ') : 'none'}`
      + `${count(queue.retryAfterMs) > 0 ? ` · earliest cooldown ends in ${Math.round(queue.retryAfterMs / 1000)}s` : ''}.`);
  } else {
    lines.push('- Handoffs: the pending list could not be read.');
  }
  const heldNodes = new Set(heldKeys.filter(key => typeof key === 'string' && key.startsWith('node:')).map(key => key.slice('node:'.length)));
  // `*` marks the whole-app hold for taskRow: every node's call is held.
  if (heldKeys.includes('all')) heldNodes.add('*');
  const heldLabels = heldKeys.map(heldLabel).filter(Boolean);
  lines.push(`- Held by Pause (no new call starts for these until Resume): ${heldLabels.length ? heldLabels.slice(0, 20).join(', ') : 'none'}`
    + `${heldKeys.length > heldLabels.length || heldLabels.length > 20 ? ` · ${heldKeys.length} key(s) in all` : ''}.`);
  const tasks = snapshot.activity?.tasks && typeof snapshot.activity.tasks === 'object' ? Object.values(snapshot.activity.tasks) : [];
  if (tasks.length === 0) {
    lines.push('- No unanswered call is known to the worker.');
  } else {
    const order = { running: 0, checking: 1, retrying: 2, queued: 3 };
    const sorted = tasks.filter(task => task && typeof task === 'object')
      .sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9) || (a.firstStartedAt || 0) - (b.firstStartedAt || 0));
    lines.push(`- Unanswered calls: ${sorted.length}${sorted.length > MAX_ROWS ? ` (first ${MAX_ROWS} shown)` : ''}.`);
    for (const task of sorted.slice(0, MAX_ROWS)) lines.push(`  ${taskRow(now, task, knownTasks, heldNodes)}`);
  }
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// AI usage: a small in-memory aggregate of the worker's usage rows, per task,
// for this app process. Numbers and fixed words only.

const usageByTask = new Map();
const MAX_USAGE_TASKS = 100;
const num = (...values) => {
  for (const value of values) if (Number.isFinite(Number(value)) && value !== null && value !== '' && Number(value) >= 0) return Number(value);
  return 0;
};

/** Add one worker usage row to the aggregate. Never throws. */
export function noteClaudeUsageForReport(row) {
  try {
    if (!row || typeof row !== 'object') return;
    const rawTask = typeof row.task === 'string' && WORD.test(row.task.toLowerCase()) ? row.task : 'other';
    const task = usageByTask.size >= MAX_USAGE_TASKS && !usageByTask.has(rawTask) ? 'other' : rawTask;
    const entry = usageByTask.get(task) || { calls: 0, failed: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, costUsd: 0, noCacheRead: 0, model: null, effort: null };
    const usage = row.usage && typeof row.usage === 'object' ? row.usage : {};
    const cacheRead = num(usage.cache_read_input_tokens, usage.cacheReadInputTokens, usage.cacheRead);
    entry.calls += 1;
    if (row.outcome === 'failed') entry.failed += 1;
    entry.input += num(usage.input_tokens, usage.inputTokens, usage.input);
    entry.cacheWrite += num(usage.cache_creation_input_tokens, usage.cacheCreationInputTokens, usage.cacheWrite);
    entry.cacheRead += cacheRead;
    entry.output += num(usage.output_tokens, usage.outputTokens, usage.output);
    entry.costUsd += num(row.costUsd);
    if (cacheRead === 0) entry.noCacheRead += 1;
    const model = word(row.model);
    const effort = word(row.effort);
    if (model) entry.model = model;
    if (effort) entry.effort = effort;
    usageByTask.set(task, entry);
  } catch { /* usage reporting never disturbs a task */ }
}

/** Plain copy of the aggregate, keyed by task. */
export function claudeUsageReportSnapshot() {
  return { tasks: Object.fromEntries([...usageByTask].map(([task, entry]) => [task, { ...entry }])) };
}

export function resetClaudeUsageForReport() { usageByTask.clear(); }

/** The AI Usage (AIUSAGE) section. `snapshot` is claudeUsageReportSnapshot(). */
export function claudeUsageMarkdown({ snapshot = claudeUsageReportSnapshot() } = {}) {
  const lines = [
    '\n## AI Usage (AIUSAGE)',
    '> Claude calls recorded by the worker in this app process, per task. Token counts, cost, call counts and fixed codes only; no prompts, answers or ids.',
  ];
  const rows = Object.entries(snapshot?.tasks && typeof snapshot.tasks === 'object' ? snapshot.tasks : {}).sort(([a], [b]) => a.localeCompare(b));
  if (rows.length === 0) {
    lines.push('- No AI call has been recorded in this process.');
    return `${lines.join('\n')}\n`;
  }
  const total = { calls: 0, failed: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, costUsd: 0, noCacheRead: 0 };
  for (const [task, e] of rows) {
    for (const key of Object.keys(total)) total[key] += num(e[key]);
    const model = word(e.model);
    lines.push(`- task \`${word(task.toLowerCase()) ? task : 'other'}\`${model ? ` · ${model}${word(e.effort) ? ` ${e.effort}` : ''}` : ''} · calls ${num(e.calls)} (failed ${num(e.failed)}) · input ${num(e.input)} · cache-write ${num(e.cacheWrite)} · cache-read ${num(e.cacheRead)} · output ${num(e.output)} · cost $${num(e.costUsd).toFixed(4)}`);
  }
  lines.push(`- Total: calls ${total.calls} (failed ${total.failed}) · input ${total.input} · cache-write ${total.cacheWrite} · cache-read ${total.cacheRead} · output ${total.output} · cost $${total.costUsd.toFixed(4)}`);
  lines.push(`- Calls with no cache read: ${total.noCacheRead} of ${total.calls}.`);
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// The same view, written to the session log while a call is still waiting.
// The report section above is one moment; a call unanswered for 18 minutes
// needs the minutes before it: when it last heard from Claude, whether Pause
// held it, whether the handoff was being withheld. Each call is logged when it
// has waited 3 minutes, then 6, 12, 24 (doubling), so a stuck call leaves a
// short trail instead of a line every minute.

export const CLAUDE_WAIT_FIRST_LOG_MS = 3 * 60_000;

const plain = row => row.replace(/^- /u, '').replace(/[`*]/gu, '').replace(/ ⚠️/gu, '');

/** The wait (ms) at which the nth line for one call is due: 3 min, 6, 12, … */
const dueAt = logged => CLAUDE_WAIT_FIRST_LOG_MS * (2 ** logged);
/** How many of those marks a wait has passed, so a call first seen late says one line, not one per mark. */
const marksPassed = (waited) => { let passed = 0; while (waited >= dueAt(passed)) passed += 1; return passed; };

/**
 * Lines for calls and withheld handoffs that have now waited long enough for
 * their next line. `memory` is a Map the caller keeps between calls; entries
 * for calls that are answered are dropped from it here.
 */
export function claudeTaskWaitLogLines({ now = Date.now(), snapshot = null, memory = new Map() } = {}) {
  if (!snapshot || snapshot.started !== true) { memory.clear(); return []; }
  const lines = [];
  const knownTasks = new Set(Array.isArray(snapshot.taskIds) ? snapshot.taskIds : []);
  const heldKeys = Array.isArray(snapshot.held) ? snapshot.held : [];
  const heldNodes = new Set(heldKeys.filter(key => typeof key === 'string' && key.startsWith('node:')).map(key => key.slice('node:'.length)));
  // `*` marks the whole-app hold for taskRow: every node's call is held.
  if (heldKeys.includes('all')) heldNodes.add('*');
  const tasks = snapshot.activity?.tasks && typeof snapshot.activity.tasks === 'object' ? snapshot.activity.tasks : {};
  const status = snapshot.status && typeof snapshot.status === 'object' ? snapshot.status : {};
  const worker = `worker ${count(status.running) ?? '?'}/${count(snapshot.concurrency) ?? '?'} running${status.paused === true ? `, paused (${code(status.pauseCode) || 'unlisted code'})` : ''}`;
  const live = new Set();
  for (const [requestId, task] of Object.entries(tasks)) {
    if (!task || typeof task !== 'object' || !Number.isFinite(task.firstStartedAt)) continue;
    const key = `call:${requestId}`;
    live.add(key);
    const logged = memory.get(key) || 0;
    if (now - task.firstStartedAt < dueAt(logged)) continue;
    memory.set(key, marksPassed(now - task.firstStartedAt));
    lines.push(`[Claude tasks] still unanswered: ${plain(taskRow(now, task, knownTasks, heldNodes))} · ${worker}`);
  }
  // Handoffs the registry is not offering the worker, by its fixed reason.
  const excluded = snapshot.queue?.excluded && typeof snapshot.queue.excluded === 'object' ? snapshot.queue.excluded : {};
  for (const [reason, value] of Object.entries(excluded)) {
    if (!word(reason.replace(/_/gu, '-')) || !(count(value) > 0)) continue;
    const key = `withheld:${reason}`;
    live.add(key);
    const entry = memory.get(key) || { since: now, logged: 0 };
    if (now - entry.since >= dueAt(entry.logged)) {
      lines.push(`[Claude tasks] ${value} pending handoff(s) not offered to the worker for ${age(now, entry.since)}: ${reason} · ${worker}`);
      entry.logged = marksPassed(now - entry.since);
    }
    memory.set(key, entry);
  }
  for (const key of [...memory.keys()]) if (!live.has(key)) memory.delete(key);
  return lines;
}
