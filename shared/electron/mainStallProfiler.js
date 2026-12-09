// What the app process was running while it could not respond.
//
// A stall is noticed only after it ends (a timer fires late), and by then the
// code that held the process has returned: report 2026-12-08 showed a
// 6.1-second stall with nothing to say which function it was in. So the
// process samples its own call stack at a low rate the whole time (V8's CPU
// profiler, through the inspector, in this thread). After a stall the samples
// taken during it name the functions; the rest is thrown away each minute.
//
// Only code locations leave here: function names and source file names with a
// line. No arguments, values, paths, or anything the functions worked on.
import inspector from 'node:inspector';

export const STALL_PROFILE_SAMPLE_US = 10_000;
export const STALL_PROFILE_ROTATE_MS = 60_000;
export const STALL_PROFILE_MIN_STALL_MS = 500;
const FRAMES_SHOWN = 4;
const CALLERS_SHOWN = 3;
// The stall timer measures how late it fired; the block itself began up to one timer interval before that.
const WINDOW_LEAD_US = 120_000;

const UNAVAILABLE_CODES = new Set(['off', 'no-inspector', 'connect-failed', 'start-failed', 'stopped']);
/** A frame as it may be printed: `name (file.js:12)`, or a V8 bucket such as `(garbage collector)`. */
export const STALL_FRAME_RE = /^[\w$.<>#\- ]{1,80}(?: \([\w$.\-@+]{1,60}:\d{1,7}\))?$|^\([a-z ]{1,40}\)$/u;

function baseName(url) {
  if (typeof url !== 'string' || !url) return '';
  const clean = url.split(/[?#]/u)[0];
  return clean.slice(Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\')) + 1);
}

function frameLabel(callFrame) {
  const name = typeof callFrame?.functionName === 'string' && callFrame.functionName ? callFrame.functionName : '(anonymous)';
  // V8's own buckets: (program), (idle), (garbage collector), (root).
  if (name.startsWith('(') && !callFrame?.url) return name;
  const file = baseName(callFrame?.url);
  const line = Number.isInteger(callFrame?.lineNumber) && callFrame.lineNumber >= 0 ? callFrame.lineNumber + 1 : null;
  const label = file && line !== null ? `${name === '(anonymous)' ? 'anonymous' : name} (${file}:${line})` : name;
  return STALL_FRAME_RE.test(label) ? label : null;
}

/** App code is what the project wrote: a file that is not Node's own and not an installed package. */
function isAppFrame(callFrame) {
  const url = typeof callFrame?.url === 'string' ? callFrame.url : '';
  return url !== '' && !url.startsWith('node:') && !url.includes('/node_modules/') && !url.includes('\\node_modules\\');
}

/**
 * What ran during the last `stallMs` of a finished profile.
 * Returns null without samples in that window, else:
 *   { samples, ran: [{ frame, share }], inside: [{ frame, share }], callers: [frame] }
 * `ran` is the app's own function nearest the top of each sampled stack (where
 * the app's code was); `inside` is the function actually executing, which may
 * be a package's or V8's own work (a regular expression, the garbage
 * collector); `callers` is the chain of app functions that led to the first of
 * `ran`, nearest first.
 */
export function stallProfileSummary(profile, stallMs) {
  const nodes = Array.isArray(profile?.nodes) ? profile.nodes : [];
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const deltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const startTime = Number(profile?.startTime);
  const endTime = Number(profile?.endTime);
  if (!nodes.length || !samples.length || !Number.isFinite(startTime) || !Number.isFinite(endTime) || !(stallMs > 0)) return null;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const parent = new Map();
  for (const node of nodes) for (const childId of node.children || []) parent.set(childId, node.id);
  const from = endTime - stallMs * 1000 - WINDOW_LEAD_US;
  const to = endTime;
  const appFrameOf = new Map();
  const nearestApp = (id) => {
    if (appFrameOf.has(id)) return appFrameOf.get(id);
    let found = null;
    const walked = new Set();
    for (let at = id; at !== undefined && !walked.has(at); at = parent.get(at)) {
      walked.add(at);
      const node = byId.get(at);
      if (node && isAppFrame(node.callFrame) && frameLabel(node.callFrame)) { found = at; break; }
    }
    appFrameOf.set(id, found);
    return found;
  };
  const ranCounts = new Map();
  const insideCounts = new Map();
  let counted = 0;
  let at = startTime;
  for (let index = 0; index < samples.length; index += 1) {
    at += Number(deltas[index]) || 0;
    if (at < from || at > to) continue;
    const node = byId.get(samples[index]);
    if (!node) continue;
    const leaf = frameLabel(node.callFrame);
    // Waiting for work is not a stall's content: an idle sample inside the window is the slack at its edges.
    if (leaf === '(idle)') continue;
    counted += 1;
    if (leaf) insideCounts.set(leaf, (insideCounts.get(leaf) || 0) + 1);
    const appId = nearestApp(node.id);
    if (appId !== null) ranCounts.set(appId, (ranCounts.get(appId) || 0) + 1);
  }
  if (counted === 0) return null;
  const share = count => Math.round((count / counted) * 100);
  const top = (counts, labelOf) => [...counts].sort((a, b) => b[1] - a[1]).slice(0, FRAMES_SHOWN)
    .map(([key, count]) => ({ frame: labelOf(key), share: share(count) })).filter(entry => entry.frame && entry.share > 0);
  // The same function reached by two call paths is two profile nodes: add them up.
  const ranByLabel = new Map();
  let firstId = null;
  for (const [id, count] of [...ranCounts].sort((a, b) => b[1] - a[1])) {
    const label = frameLabel(byId.get(id).callFrame);
    if (firstId === null) firstId = id;
    ranByLabel.set(label, (ranByLabel.get(label) || 0) + count);
  }
  const callers = [];
  if (firstId !== null) {
    const walked = new Set([firstId]);
    for (let up = parent.get(firstId); up !== undefined && !walked.has(up) && callers.length < CALLERS_SHOWN; up = parent.get(up)) {
      walked.add(up);
      const node = byId.get(up);
      const label = node && isAppFrame(node.callFrame) ? frameLabel(node.callFrame) : null;
      if (label && !label.startsWith('(') && label !== callers[callers.length - 1]) callers.push(label);
    }
  }
  return { samples: counted, ran: top(ranByLabel, label => label), inside: top(insideCounts, label => label), callers };
}

/** One line for the log and the report: `ran: a (x.js:1) 80%, … · inside: … · called from: …`. */
export function stallProfileText(summary) {
  if (!summary || typeof summary !== 'object') return '';
  const list = entries => (Array.isArray(entries) ? entries : [])
    .filter(entry => typeof entry?.frame === 'string' && STALL_FRAME_RE.test(entry.frame) && Number.isInteger(entry.share) && entry.share > 0 && entry.share <= 100)
    .slice(0, FRAMES_SHOWN).map(entry => `${entry.frame} ${entry.share}%`);
  const ran = list(summary.ran);
  const inside = list(summary.inside);
  const callers = (Array.isArray(summary.callers) ? summary.callers : []).filter(frame => typeof frame === 'string' && STALL_FRAME_RE.test(frame)).slice(0, CALLERS_SHOWN);
  const parts = [];
  if (ran.length) parts.push(`ran: ${ran.join(', ')}`);
  if (inside.length) parts.push(`inside: ${inside.join(', ')}`);
  if (callers.length) parts.push(`called from: ${callers.join(' < ')}`);
  return parts.join(' · ');
}

/**
 * The sampler. `tick(now, stallMs)` is called by the stall timer on every
 * tick, in order with the stall detection itself, so a rotation can never
 * throw away the samples of a stall that has not been read yet.
 *   state()  -> { active, code }   code is one of the fixed reasons when not active
 *   tick()   -> a promise of the stall's summary (null when there is none to give)
 */
// The name of the short profile that is open while the main one is stopped and started again.
const BRIDGE_PROFILE = 'stall-profile-bridge';

export function createMainStallProfiler({
  createSession = () => new inspector.Session(),
  // The inspector's own console (not the app's): its profile()/profileEnd() open a second, named profile.
  consoleApi = inspector.console,
  sampleUs = STALL_PROFILE_SAMPLE_US,
  rotateMs = STALL_PROFILE_ROTATE_MS,
  minStallMs = STALL_PROFILE_MIN_STALL_MS,
  enabled = process.env.INFINITE_CANVAS_STALL_PROFILER !== '0',
} = {}) {
  let session = null;
  let active = false;
  let code = enabled ? 'stopped' : 'off';
  let startedAt = 0;
  let busy = false;
  // stop() was called: a start or a read still under way must not report itself as a failure or as running.
  let halted = false;
  const post = (method, params) => new Promise((resolve, reject) => {
    try {
      session.post(method, params, (error, result) => (error ? reject(error) : resolve(result)));
    } catch (error) {
      reject(error);
    }
  });
  const fail = (reason) => {
    active = false;
    code = reason;
    try { session?.disconnect(); } catch { /* already gone */ }
    session = null;
  };
  const begin = async (now) => {
    await post('Profiler.start');
    startedAt = now;
  };
  // Starting the profiler when no profile is open makes V8 list every compiled
  // function, a walk of the whole heap: measured 240 ms at a 330 MB heap, 450 ms
  // at 650 MB, 1 s at 1.4 GB, with the process blocked throughout. Stopping and
  // starting each minute was therefore itself a stall each minute (report
  // 2026-12-09: 371 of 924 recorded stalls were in this file). With a second
  // profile open across the stop and the start, V8 keeps what it has and the
  // pair takes under a millisecond. Without the console the old cost remains.
  const bridge = (open) => {
    try {
      const call = open ? consoleApi?.profile : consoleApi?.profileEnd;
      if (typeof call !== 'function') return false;
      call.call(consoleApi, BRIDGE_PROFILE);
      return true;
    } catch {
      return false;
    }
  };
  return Object.freeze({
    async start(now = Date.now()) {
      if (!enabled || active) return active;
      halted = false;
      try {
        session = createSession();
      } catch {
        fail('no-inspector');
        return false;
      }
      try {
        session.connect();
      } catch {
        fail('connect-failed');
        return false;
      }
      try {
        await post('Profiler.enable');
        await post('Profiler.setSamplingInterval', { interval: sampleUs });
        await begin(now);
      } catch {
        if (!halted) fail('start-failed');
        return false;
      }
      if (halted) return false;
      active = true;
      code = null;
      return true;
    },
    async tick(now = Date.now(), stallMs = 0) {
      if (!active || busy) return null;
      const stalled = stallMs >= minStallMs;
      if (!stalled && now - startedAt < rotateMs) return null;
      busy = true;
      const bridged = bridge(true);
      try {
        const stopped = await post('Profiler.stop');
        const summary = stalled ? stallProfileSummary(stopped?.profile, stallMs) : null;
        await begin(now);
        return summary;
      } catch {
        if (!halted) fail('start-failed');
        return null;
      } finally {
        if (bridged) bridge(false);
        busy = false;
      }
    },
    stop() {
      if (!session) return;
      halted = true;
      try { session.post('Profiler.stop', () => {}); } catch { /* best effort */ }
      fail(enabled ? 'stopped' : 'off');
    },
    state: () => ({ active, code: active ? null : (UNAVAILABLE_CODES.has(code) ? code : 'stopped') }),
  });
}
