import { sha256Hex } from '../../utils/sha256Hex.js';
import { profileLabel } from '../platformProfileIds.js';

// Shared utilities for bug-report markdown generation. Each is used by more
// than one snapshot builder (jobs, persisted-workspace), so
// they live here rather than being duplicated or buried in one module.

// Providers use several path families for listing/product slugs. Those
// slugs routinely contain a role, employer, item title, or location even
// when the query string has already been removed.
const LISTING_PATH_SEGMENTS = new Set([
  'job', 'jobs', 'job-search', 'search', 'career', 'careers',
  'position', 'positions', 'listing', 'listings', 'item', 'items', 'product', 'products',
]);

function reportUrlPath(parsed) {
  const pathname = parsed.pathname || '/';
  const parts = pathname.split('/').filter(Boolean);
  const listingIndex = parts.findIndex(part => LISTING_PATH_SEGMENTS.has(part.toLowerCase()));
  if (listingIndex >= 0 && parts.length > listingIndex + 1) return '/<listing-path>';
  return pathname;
}

/**
 * Keep the diagnostic identity of a URL while removing query/hash data.
 *
 * Session and challenge URLs routinely carry short-lived OAuth, Cloudflare,
 * redirect, or tracking tokens. A bug report only needs the origin/path to
 * identify the page that was reached; exporting the rest is both unnecessary
 * and unsafe. The fallback also covers malformed/relative URL-shaped strings.
 */
export function redactReportUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^(?:file:\/\/|~\/|\/(?:System\/Volumes\/Data\/)?(?:Users|private|tmp|Applications|opt|Volumes|Library|var|etc|usr|home|root|run|mnt|srv|dev|workspace)(?:\/|$)|[a-z]:[\\/])/i.test(raw)) {
    return '<local-path>';
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}${reportUrlPath(parsed)}`;
    }
    return '<redacted-url>';
  } catch {
    return '<redacted-url>';
  }
}

/** Remove query/hash data from every absolute HTTP(S) URL embedded in prose. */
export function redactReportUrlsInText(value) {
  return String(value || '').replace(/https?:\/\/[^\s`<>"|]+/gi, (match) => {
    // Sentence/table punctuation is not part of the URL. Preserve it after the
    // redacted identity so prose remains readable.
    const suffixMatch = match.match(/[)\]}.,;:]+$/);
    const suffix = suffixMatch?.[0] || '';
    const url = suffix ? match.slice(0, -suffix.length) : match;
    return `${redactReportUrl(url)}${suffix}`;
  });
}

// Reports can be copied outside the app, so a local path is identifying data
// rather than useful support evidence. Keep the fact that a path was present
// while withholding every component, including a user name or workspace name.
const LOCAL_REPORT_PATH = /(^|[\s=:([`'"])(?:file:\/\/[^\r\n|`]*|(?:~\/|[a-z]:[\\/]|\\\\(?:\?\\)?|\/(?:(?:System\/Volumes\/Data\/)?Users|private|tmp|Applications|opt|Volumes|Library|var|etc|usr|home|root|run|mnt|srv|dev|workspace))(?:[^\r\n|`]*)?)/gimu;

export function redactReportPath(value, fallback = '(unavailable)') {
  return typeof value === 'string' && value.trim() ? '<local-path>' : fallback;
}

// Which browser build ran, as a fixed label. Two builds on one profile delete
// each other's cookies, and a fully redacted path hides that. No path is kept.
export function reportBrowserBuildLabel(value, fallback = '(unavailable)') {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const pinned = /\/ms-playwright\/chromium-(\d{1,8})\//u.exec(value.replace(/\\/g, '/'));
  if (pinned) return `Chrome for Testing (pinned ${pinned[1]})`;
  if (/Google Chrome\.app\/Contents\/MacOS\/Google Chrome$/u.test(value)) return 'system Google Chrome';
  return 'other browser';
}

// Which browser profile folder a window used, as a fixed label. Indeed has its
// own folder, and a fully redacted path makes it look the same as the shared
// one. `knownDirs` maps a profile id to its folder; no path is kept.
// A fixed label per profile id, never a path: 'shared profile', 'Indeed profile',
// 'Indeed (ca.indeed.com) profile'.
function reportProfileIdLabel(id) {
  if (id === 'shared') return 'shared profile';
  const label = profileLabel(id);
  return label ? `${label} profile` : null;
}
const normalizeProfileDir = (value) => String(value).trim().replace(/\\/g, '/').replace(/\/+$/u, '');
export function reportBrowserProfileLabel(value, knownDirs = {}, fallback = '(unavailable)') {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const target = normalizeProfileDir(value);
  for (const [id, dir] of Object.entries(knownDirs || {})) {
    if (typeof dir === 'string' && dir.trim() && normalizeProfileDir(dir) === target) {
      return reportProfileIdLabel(id) || 'other profile';
    }
  }
  return 'other profile';
}

export function redactReportLocalPathsInText(value) {
  return String(value ?? '').replace(LOCAL_REPORT_PATH, '$1<local-path>');
}

// Node, job, and run UUIDs are opaque internal correlation tokens. Reports do
// not need their source spelling: a full identifier can be reused to join a
// support export to local state, while the surrounding event/status remains
// actionable without it.
export function redactReportOpaqueIds(value) {
  return String(value ?? '').replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    '<opaque-id>',
  );
}

// The log and Event History rows use this instead: each UUID becomes the same
// one-way `#digest` label the Board, node and run sections print, so a row can
// be tied to the Board it belongs to (two Boards on one canvas otherwise read
// as the same `<opaque-id>`). The digest cannot be joined back to local state,
// so nothing is published that those sections do not already show. Lowercased
// so it matches the digest of the stored (lowercase) id.
export function digestReportOpaqueIds(value) {
  return String(value ?? '').replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    match => reportCorrelationDigest(match.toLowerCase()),
  );
}

/**
 * Project trusted app-authored diagnostics into bounded report text. URLs,
 * paths, credential-bearing forms, and opaque internal identifiers are removed
 * before the text is rendered.
 */
export function projectReportDiagnostic(value, fallback = 'not recorded', max = 240) {
  const normalized = redactReportText(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/`/g, "'")
    .replace(/\|/g, '\\|')
    .trim();
  if (!normalized) return fallback;
  return normalized.length > max ? `${normalized.slice(0, Math.max(1, max - 1))}…` : normalized;
}

/** URLs, then local paths, then credential forms, then opaque ids. */
 function redactReportText(value) {
  return redactReportOpaqueIds(redactReportLogSecrets(redactReportLocalPathsInText(redactReportUrlsInText(value))));
}

/** Upper-cased filter-code tokens, split on plus, whitespace and comma. */
export function reportFilterCodes(filterCode) {
  return String(filterCode || '').trim().toUpperCase().split(/[+\s,]+/).filter(Boolean);
}

/**
 * Redacted, literal prose for a report: control characters are removed and
 * line endings become LF. Trailing spaces before a newline are stripped only
 * when asked.
 */
export function sanitizeReportProse(value, { stripTrailingSpaces = false } = {}) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const text = redactReportText(value).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '');
  return (stripTrailingSpaces ? text.replace(/[ \t]+\n/g, '\n') : text).trim();
}

/** Indented Markdown code cannot be closed by its content, so model markup stays literal. */
export function indentedReportCode(text, indent) {
  const pad = ' '.repeat(indent);
  return text.split('\n').map(line => `${pad}${line}`).join('\n');
}

/** Browser/provider/page-derived text is untrusted account content; retain only presence. */
export function closeReportDiagnostic(value, fallback = 'not recorded') {
  return String(value ?? '').trim() ? 'recorded' : fallback;
}

/** Preserve log structure while removing high-confidence credential forms. */
export function redactReportLogSecrets(value) {
  return String(value ?? '')
    .replace(/\b"?(?:cookie|set[-_ ]?cookie)"?\s*(?:=|:)\s*[^\r\n|]+/gi, 'credential=<redacted>')
    .replace(/\b"?(?:(?:proxy[-_ ]?)?authorization(?:[-_ ]?key)?|password|passphrase|api[-_ ]?key|client[-_ ]?secret|access[-_ ]?token|refresh[-_ ]?token|id[-_ ]?token|session[-_ ]?(?:id|token|key)|token|key)"?\s*(?:=|:)\s*(?:(?:Bearer|Basic)\s+)?(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[[^\]]*\]|\{[^}]*\}|[^\s,;|]+)/gi, () => 'credential=<redacted>')
    .replace(/\bBearer\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[[^\]]*\]|\{[^}]*\}|[^\s,;|]+)/gi, 'Bearer <redacted>')
    .replace(/\beyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+\b/g, '<redacted-jwt>');
}

// Renderer events are deliberately a human-readable ring rather than a rigid
// schema. That makes them useful during a failure, but it also means a legacy
// or future producer can accidentally interpolate a search query, target role,
// or Google Jobs document id. Keep this at the report boundary: the reporter
// may send old in-memory rows, and every current/future EventLogger producer
// reaches this formatter before an Event History block is written to disk or
// copied as an inline fallback.
const SAFE_EVENT_DIAGNOSTIC_VALUES = new Set([
  'present', 'missing', 'empty', 'unknown', 'invalid', 'none', 'yes', 'no', 'true', 'false', '?',
]);

const EVENT_SENSITIVE_ASSIGNMENT = /\b(q|query|rawquery|searchquery|careerquery|targetrole|careertarget|preferences?|htidocid|documentid|document|docid|title|company|location|jobtitle|joblocation)(\s*(?:=|:)\s*)("[^"\r\n]*"|'[^'\r\n]*'|`[^`\r\n]*`|.*?)(?=(?:\s*(?:[,;|]\s*)?[A-Za-z][A-Za-z0-9_-]{0,40}\s*[=:])|[\r\n]|$)/gi;

function eventSensitiveValueKind(key) {
  return /^(?:htidocid|documentid|document|docid)$/i.test(key)
    ? 'document identifier'
    : /^(?:targetrole|careertarget)$/i.test(key)
      ? 'target role'
      : /^preferences?$/i.test(key)
        ? 'preferences'
        : 'query';
}

function redactEventAssignment(_match, key, separator, rawValue) {
  const bare = String(rawValue).trim().replace(/^(?:"|'|`)|(?:"|'|`)$/g, '');
  if (SAFE_EVENT_DIAGNOSTIC_VALUES.has(bare.toLowerCase()) || /^\[redacted [^\]]+\]$/i.test(bare)) {
    return `${key}${separator}${rawValue}`;
  }
  return `${key}${separator}[redacted ${eventSensitiveValueKind(key)}]`;
}

/**
 * Redact private renderer-event values while preserving timestamps, event
 * names, stages, source ids, and bounded diagnostic fields around them.
 */
export function redactReportEventHistoryLine(value) {
  // Match the old event export's String(value) coercion exactly; malformed
  // mocked/legacy rows remain visible as "null"/"undefined" rather than
  // silently disappearing from a timeline.
  let text = digestReportOpaqueIds(redactReportLocalPathsInText(redactReportUrlsInText(String(value))));

  // These are the prose forms emitted by JobSearchNode / JobGroupNode. Match
  // only an explicit sensitive cue and quoted value; ordinary quoted event
  // labels remain intact.
  text = text
    // The value itself can contain a quote (for example a search for
    // `"Staff" engineer`), so consume through the last quote on this event
    // line rather than exposing the suffix after its first embedded quote.
    .replace(/(\b(?:for\s+query|search\s+query)\s*:\s*)"[^\r\n]*"/gi, '$1"[redacted query]"')
    .replace(/(\b(?:job\s+)?(?:title|company|location)\s*:\s*)"[^\r\n]*"/gi, '$1"[redacted value]"')
    .replace(/(\bsearching\s+exactly\s*)"[^\r\n]*"/gi, '$1"[redacted target role]"')
    .replace(/(\bshow\s+more\s+in\s+role\s*)"[^\r\n]*"/gi, '$1"[redacted role]"')
    .replace(/(\b(?:expanded|collapsed)\s+(?:role|salary|category|bucket|branch)\s*)"[^\r\n]*"/gi, '$1"[redacted taxonomy label]"')
    // FIX 10: JobSearchNode's Search-Preferences-driven title resolution logs
    // "...skipping query generation and searching them directly: <titles>"
    // with the resolved titles UNQUOTED and comma-joined, running to end of
    // line (see the EventLogger.log call in apps/job-search/src/nodes/JobSearchNode.jsx).
    // Unlike the two prose forms above, there is no closing quote to anchor
    // on, so this clause must consume the rest of the line after the colon.
    .replace(/(\bskipping\s+query\s+generation\s+and\s+searching\s+them\s+directly\s*:\s*)[^\r\n]*/gi, '$1[redacted titles]');

  // Key/value forms cover JobCard's q=/htidocid= diagnostics and compatible
  // future event producers. Known metadata-only values (for example the
  // current q=present / htidocid=missing) remain readable.
  return text.replace(EVENT_SENSITIVE_ASSIGNMENT, redactEventAssignment);
}

// "(Ns ago)" suffix for a timestamp — shared by the pipeline snapshot builders.
export const ago = (ts) => {
  if (!ts) return '';
  const s = Math.round((Date.now() - ts) / 1000);
  return Number.isFinite(s) ? ` (${s}s ago)` : '';
};

/** Bounded free text with an explicit truncation marker — a silent cut reads as corrupted evidence rather than a clipped line. */
export function clipReportText(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

// The window's inner size line for the viewport block, or '' when the renderer did not report a usable size.
export function buildWindowSizeLine(frontEndState) {
  const w = frontEndState?.windowInnerWidth;
  const h = frontEndState?.windowInnerHeight;
  if (typeof w === 'number' && typeof h === 'number' && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return `- Window: ${Math.round(w)}×${Math.round(h)} (inner, CSS px)`;
  }
  return '';
}

// Human age ("32s ago" / "5m ago" / "2h14m ago" / "never") for a timestamp.
export function formatAge(ts) {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return `${s}s ago`;
  const h = Math.floor(s / 3600);
  const mn = Math.floor((s % 3600) / 60);
  return h ? `${h}h${mn}m ago` : `${mn}m ago`;
}

// Absolute ISO time plus whole seconds ago. A missing, zero or out-of-range
// timestamp (a hand-edited or corrupt cache value) returns the fallback instead
// of throwing from toISOString and aborting the report.
function isoWithAge(ts, fallback) {
  const date = ts ? new Date(ts) : null;
  if (!date || !Number.isFinite(date.getTime())) return fallback;
  return `${date.toISOString()} (${Math.round((Date.now() - ts) / 1000)}s ago)`;
}

// Depth-first walk over a canvas node tree, descending into every node's nested
// `data.canvasData.nodes` (grouped sub-canvases) — the same type-agnostic
// recursion the navigation/serialization layers use. Invokes `fn(node)` for each
// node. Lets any report section that needs "find every node of type X anywhere on
// the canvas" share one traversal (so the result can't drift between sections).
// Non-array input is a no-op.
export function visitCanvasNodes(nodes, fn) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node) continue;
    fn(node);
    const inner = node.data?.canvasData?.nodes;
    if (Array.isArray(inner) && inner.length) visitCanvasNodes(inner, fn);
  }
}

// Renders the model that actually served an AI stage (recorded per stage via the
// LLM layer's `meta` out-param). `fallback` (optional, `{ attempts, reason,
// counts, preferredModel }`) describes earlier models that failed before this one
// served the call. Job scoring still fills it from the call's `meta.fallback`,
// and a missing `fallback` simply renders the bare model.
export const modelTag = (model, fallback) => {
  if (!model) return '';
  const preferredModel = fallback?.preferredModel || '';
  const weak = /lite/.test(model) && (!preferredModel || !/lite/.test(preferredModel));
  const fellBack = fallback && fallback.attempts > 0;
  // Distinct-cause breakdown when the chain was mixed; else the single reason.
  const causeLabel = (fb) => {
    const c = fb && fb.counts;
    if (c && typeof c === 'object') {
      const parts = Object.entries(c).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
      if (parts.length > 1) return parts.map(([k, n]) => `${k}×${n}`).join(' + ');
    }
    return fb ? fb.reason : '';
  };
  const why = fellBack ? `${causeLabel(fallback)}: ${fallback.attempts} earlier model(s) failed` : '';
  let suffix = '';
  if (weak) suffix = ` ⚠️ weak fallback${why ? ` (${why})` : ''}`;
  else if (fellBack) suffix = ` ↪ fell back (${why})`;
  return ` · model: \`${model}\`${suffix}`;
};

// Reports need to relate rows from the same export without publishing a node,
// job, or run token that can be joined back to local state.  Keep this here so
// every report renderer uses the same stable, one-way label rather than
// accidentally reintroducing a UUID prefix.
// The ten-hex-character digest behind every such label. It always hashes its
// input, so an empty string still gives a digest.
export const reportDigestHex = value => sha256Hex(value).slice(0, 10);
export const reportCorrelationDigest = (value, fallback = 'not recorded') => {
  if (typeof value !== 'string' || !value) return fallback;
  return `#${reportDigestHex(value)}`;
};

// Decides whether a pipeline's telemetry belongs to the current canvas window
// and produces the section-header note that explains the attribution. The
// telemetry singletons (jobs) are shared across every open window
// — without this scope check, the most recent run from window B would appear
// in window A's bug report. The originating window id (webContents id) is the
// authoritative scope: if it differs from the window that requested the
// report, the run is another canvas's and is OMITTED — the report only
// reflects the canvas it was triggered from.
//
// Node presence alone can't decide this: a node missing from the current canvas
// could be another window's node OR this window's hub that the user DELETED after
// the run (the telemetry deliberately outlives the hub — that's its whole point).
// So node presence only refines the wording for same-window runs; windowId
// decides inclusion. Unknown ids (older telemetry / no sender) → treat as local.
export const pipelineScope = (nodeId, windowId, currentNodeIds, reportWindowId, options = {}) => {
  if (windowId != null && reportWindowId != null && windowId !== reportWindowId) {
    return {
      foreign: true,
      note: "> (No run recorded for this canvas this session — these pipeline tallies are a main-process singleton shared by every open window, and the most recent run was in a DIFFERENT window/canvas, so it is omitted here rather than misattributed to this one.)\n",
    };
  }
  if (!nodeId) return { foreign: false, note: '' };
  const short = reportCorrelationDigest(nodeId);
  const deleted = currentNodeIds && currentNodeIds.size > 0 && !currentNodeIds.has(nodeId);
  const label = options.label || 'Source node';
  const deletedNoun = options.deletedNoun || 'hub';
  return {
    foreign: false,
    note: `> ${label}: \`${short}\`${deleted ? ` (${deletedNoun} since deleted from this canvas — telemetry retained so the run still reports)` : ''}.\n`,
  };
};

// ── Session snapshot rendering ────────────────────────────────────────────────
// The Job-Platform-Sessions report section renders a table + per-platform verify
// trace from the session cache.
// These helpers own that rendering
// so a new trace field is added in one place.

/** Markdown table rows for a platform list against the session cache. */
export const renderSessionRows = (platforms, cache) => platforms.map(p => {
  const entry = cache[p.id];
  const traceStatus = entry?.lastTrace?.status;
  const staleMismatch = entry?.connected && traceStatus != null && traceStatus >= 400;
  const mustContain = p.connectedFinalUrlMustContain;
  const traceFinalUrl = (entry?.lastTrace?.finalUrl || '').toLowerCase();
  // connectedFinalUrlMustContain is an HTTP-verify contract. A trusted puppeteer
  // login window auto-detects the session and stamps a non-HTTP trace
  // (status: 'auto-detected', finalUrl = the detection URL or undefined), which
  // the HTTP redirect check would otherwise flag as a bogus "redirected to
  // undefined". Skip the check for auto-detected traces — they were already
  // proven logged-in by a different (DOM/cookie/auth-gated) signal.
  const isAutoDetected = traceStatus === 'auto-detected';
  // A mismatch is only observable when a final URL was actually recorded. A
  // disk-restored entry (or a trace that only carries an error) has none, and
  // claiming "redirected to " from an absent URL would assert a cause from no
  // evidence — and dereference a missing trace below.
  const redirectMismatch = !staleMismatch && !isAutoDetected && entry?.connected && mustContain && traceFinalUrl && !traceFinalUrl.includes(mustContain.toLowerCase());
  const ambiguousShell = entry?.connected && entry?.lastTrace?.ambiguousShell;
  const connected = entry?.connected
    ? (staleMismatch ? `⚠️ true (last verify ${traceStatus} — URL may have changed)`
      : redirectMismatch ? `⚠️ true (redirected to ${redactReportUrl(entry.lastTrace.finalUrl)} — expected path containing "${mustContain}")`
        : ambiguousShell ? '⚠️ true (AMBIGUOUS shell — no positive logged-in signal; may be a client-rendered login page)'
          : entry?.restoredFromDisk ? '✅ true (restored from prior process)' : '✅ true')
    : entry ? '❌ false' : '— (no entry)';
  const lastConfirmed = isoWithAge(entry?.ts, '—');
  const reason = entry?.lastReason ? closeReportDiagnostic(entry.lastReason, 'recorded') : '—';
  return `| \`${p.id}\` | ${p.name} | ${connected} | ${lastConfirmed} | ${reason} |`;
}).join('\n');

// A definitive connected:false verify is preserved in `lastNegative`
// (accounts.js writeStatusCache) even after a later connected:true write
// overwrites `lastTrace` with the positive verdict — otherwise the ONE
// platform whose verify actually misbehaved (a real "not connected" silently
// clobbered by an auto-detected login minutes later) is the one platform a
// bug report can't diagnose. Only surface it here when it tells the reader
// something the current verdict does not: the platform now reads connected,
// but a prior DEFINITIVE not-connected verdict is on record. A currently
// disconnected platform already prints its own reason/trace via `lastTrace`,
// so repeating `lastNegative` there would just restate it. The disk-restored
// shape (selectRestorableStatuses/persistStatusCache) keeps only
// `{ reason, ts }` — never a `trace` — so this must tolerate a traceless
// negative rather than assume the in-memory `{ reason, trace, ts }` shape.
const preservedNegativeVerdict = (entry) => (
  entry?.connected === true && entry?.lastNegative && typeof entry.lastNegative.reason === 'string'
    ? entry.lastNegative
    : null
);

// A verify trace's status is an HTTP code for a page fetch, but a cookie or
// native-login verdict stamps a marker such as 'auth-cookie' or
// 'auto-detected'. Only a number is an HTTP status.
const traceStatusLabel = (status) => (
  Number.isFinite(Number(status)) && String(status).trim() !== '' ? `HTTP ${status}` : `verdict: ${status}`
);

// A trace target is a URL for a page fetch, but cookie and native-login checks
// use an internal label such as 'indeed-profile-cookie'. A bare label has no
// scheme, slash or query, so it cannot carry a token or a path and is shown
// as is. Anything else still goes through URL redaction.
const traceTargetLabel = (value) => {
  const raw = String(value ?? '').trim();
  if (/^[a-z0-9][a-z0-9-]{0,63}$/i.test(raw)) return raw;
  return redactReportUrl(raw);
};

/** Per-platform verify-trace blocks (only platforms with a recorded trace, or a preserved negative worth surfacing). */
export const renderSessionTraceBlocks = (platforms, cache) => platforms.map(p => {
  const entry = cache[p.id];
  const t = entry?.lastTrace;
  const negative = preservedNegativeVerdict(entry);
  if (!t && !negative) return '';
  const lines = [`**${p.name}** (\`${p.id}\`):`];
  if (t) {
    lines.push(
      ...[
        `  - target: \`${traceTargetLabel(t.target) || '—'}\``,
        t.finalUrl != null ? `  - finalUrl: \`${redactReportUrl(t.finalUrl)}\`` : null,
        t.status != null ? (Number.isFinite(Number(t.status)) && String(t.status).trim() !== '' ? `  - HTTP status: \`${t.status}\`` : `  - verdict: \`${t.status}\``) : null,
        t.htmlBytes != null ? `  - htmlBytes: \`${t.htmlBytes}\`` : null,
        t.softWallMatch ? '  - softWall: detected' : null,
        t.error ? '  - error: recorded' : null,
        typeof t.authCookiePresent === 'boolean' ? `  - authCookiePresent: \`${t.authCookiePresent}\` (names only; values never exported)` : null,
        Array.isArray(t.authCookieNames) && t.authCookieNames.length > 0 ? `  - authCookieNames: \`${t.authCookieNames.join(', ')}\`` : null,
        Array.isArray(t.authCookies) && t.authCookies.length > 0 ? `  - authCookies: ${t.authCookies.map(String).join('; ')}` : null,
        t.ambiguousShell ? '  - ⚠️ ambiguousShell: detected' : null,
        t.bodyHead ? '  - pageText: captured (content withheld)' : null,
      ].filter(Boolean),
    );
    if (Array.isArray(t.checks) && t.checks.length > 0) {
      lines.push('  - checks:');
      for (const check of t.checks) {
        const parts = [
          traceTargetLabel(check.target) || '—',
          check.status != null ? traceStatusLabel(check.status) : null,
          check.finalUrl ? redactReportUrl(check.finalUrl) : null,
          check.softWallMatch ? 'softWall=detected' : null,
          check.antiBot ? `antiBot=${check.antiBot}` : null,
          check.error ? 'error=recorded' : null,
        ].filter(Boolean);
        lines.push(`    - ${clipReportText(parts.join(' | ').replace(/`/g, "'"), 320)}`);
        // A captured page-text fact distinguishes a body-sniffed verdict from
        // a redirect/status-only verdict. The text itself can be authenticated
        // account content, so it never crosses the report boundary.
        if (!t.bodyHead && check.bodyHead) {
          lines.push('      pageText: captured (content withheld)');
        }
      }
    }
  }
  if (negative) {
    // Same absolute-ISO + relative-seconds style renderSessionRows uses for
    // "Last confirmed" a few lines above in the same report section — keeps a
    // three-week-old preserved negative from reading as if it happened this
    // session, and keeps the two timestamp styles in this section consistent.
    const negTs = Number(negative.ts) || null;
    const negAge = isoWithAge(negTs, 'time not recorded');
    // This is historical evidence, not a second current verdict. The current
    // row above is connected, but that state may be freshly verified, restored,
    // or defaulted from the absence of a logout signal. Describe only the cache
    // fact shared by all three shapes so a healthy session (notably Indeed in
    // the reported run) does not look contradictory or partially disconnected.
    // `negAge` is the age of the HISTORICAL verdict, so it has to sit beside
    // that clause. Trailing "current cached status is connected" it read as
    // the age of the CURRENT status instead, and on 2026-09-23 that put a
    // 17-day-old stamp (2026-09-06, 1516273s ago) on a LinkedIn row the
    // session table three lines above had verified 6890s ago — two
    // timestamps for one status, apparently contradicting each other, with
    // nothing in the sentence saying they describe different things.
    lines.push(`  - ℹ️ historical NOT-CONNECTED verdict (${negAge}); current cached status is connected.`);
    // The disk-restored shape never carries `trace` (persistStatusCache strips
    // it) — only render this when the in-memory write kept it.
    if (negative.trace && typeof negative.trace === 'object') {
      const nt = negative.trace;
      const negTraceParts = [
        nt.target ? traceTargetLabel(nt.target) : null,
        nt.finalUrl != null ? `finalUrl=${redactReportUrl(nt.finalUrl)}` : null,
        nt.status != null ? traceStatusLabel(nt.status) : null,
        nt.htmlBytes != null ? `htmlBytes=${nt.htmlBytes}` : null,
        nt.softWallMatch ? 'softWall=detected' : null,
        nt.error ? 'error=recorded' : null,
        typeof nt.authCookiePresent === 'boolean' ? `authCookiePresent=${nt.authCookiePresent}` : null,
        Array.isArray(nt.authCookieNames) && nt.authCookieNames.length > 0 ? `authCookieNames=${nt.authCookieNames.join(', ')}` : null,
      ].filter(Boolean);
      // Its own line: on the joined line the clip would cut the list off.
      if (Array.isArray(nt.authCookies) && nt.authCookies.length > 0) {
        lines.push(`    - authCookies: ${clipReportText(nt.authCookies.map(String).join('; ').replace(/`/g, "'"), 600)}`);
      }
      if (negTraceParts.length > 0) {
        lines.push(`    - ${clipReportText(negTraceParts.join(' | ').replace(/`/g, "'"), 320)}`);
      }
      if (nt.bodyHead) lines.push('    - pageText: captured (content withheld)');
    }
  }
  return lines.join('\n');
}).filter(Boolean).join('\n\n');
