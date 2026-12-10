import dns from 'node:dns';
import net from 'node:net';

/**
 * Keeps Claude's built-in WebFetch on the public internet.
 *
 * The one task offered WebFetch (job-official-posting-match) reads scraped
 * listings and downloaded employer pages, which whoever wrote them controls.
 * Claude Code makes a WebFetch request from the user's own machine, and the
 * stage runs headless with the tool pre-allowed, so text in a page could ask
 * for http://localhost:…, a router's admin page or a cloud metadata address,
 * and nothing else would stop it. The listing text itself is the attacker's
 * own, so public hosts and query strings stay unrestricted: the task must keep
 * reaching any employer or job-board site.
 */

export const WEB_FETCH_DENIED_REASON = 'WebFetch is limited to public internet addresses. This address is local, private, reserved or not a plain http(s) URL, so it was not fetched. Use the employer\'s or job board\'s public site instead.';

// A DNS answer that never comes must not hold the stage; WebFetch resolves
// the name again itself, so a slow lookup is treated like a failed one.
const DNS_TIMEOUT_MS = 5000;

const LOCAL_NAME_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.intranet', '.corp'];

// [first address, prefix length]
const PRIVATE_IPV4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function ipv4ToInt(address) {
  return address.split('.').reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
}

function inIpv4Range(address, [base, bits]) {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((ipv4ToInt(address) & mask) >>> 0) === ((ipv4ToInt(base) & mask) >>> 0);
}

function isPrivateIpv4(address) {
  return PRIVATE_IPV4.some(range => inIpv4Range(address, range));
}

// Eight 16-bit groups, or null. Handles `::` and a trailing dotted IPv4.
function ipv6Groups(address) {
  let value = address.toLowerCase().split('%')[0];
  const dotted = value.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/u);
  if (dotted) {
    if (!net.isIPv4(dotted[2])) return null;
    const n = ipv4ToInt(dotted[2]);
    value = `${dotted[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail].map(group => Number.parseInt(group, 16));
  return groups.length === 8 && groups.every(group => Number.isInteger(group) && group >= 0 && group <= 0xffff) ? groups : null;
}

const groupsToIpv4 = (high, low) => [high >>> 8, high & 0xff, low >>> 8, low & 0xff].join('.');

function isPrivateIpv6(address) {
  const groups = ipv6Groups(address);
  if (!groups) return true;
  const zeroPrefix = count => groups.slice(0, count).every(group => group === 0);
  // ::, ::1, and IPv4-compatible ::a.b.c.d
  if (zeroPrefix(6)) {
    if (groups[6] === 0 && groups[7] <= 1) return true;
    return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  }
  // IPv4-mapped ::ffff:a.b.c.d
  if (zeroPrefix(5) && groups[5] === 0xffff) return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  // IPv4-translated ::ffff:0:a.b.c.d (SIIT)
  if (zeroPrefix(4) && groups[4] === 0xffff && groups[5] === 0) return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  if (groups[0] === 0x100 && groups.slice(1, 4).every(group => group === 0)) return true; // discard-only 100::/64
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true; // documentation 2001:db8::/32
  // NAT64 64:ff9b::a.b.c.d carries an IPv4 destination.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every(group => group === 0)) return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  // 6to4 2002:AABB:CCDD:: tunnels to IPv4 AA.BB.CC.DD.
  if (groups[0] === 0x2002) return isPrivateIpv4(groupsToIpv4(groups[1], groups[2]));
  if ((groups[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((groups[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true; // site-local fec0::/10 (deprecated)
  if ((groups[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/** True for any address that is not a public unicast internet address. */
export function isNonPublicAddress(address) {
  const value = String(address || '');
  if (net.isIPv4(value)) return isPrivateIpv4(value);
  if (net.isIPv6(value.split('%')[0])) return isPrivateIpv6(value);
  return true;
}

function isLocalName(hostname) {
  if (hostname === 'localhost') return true;
  if (LOCAL_NAME_SUFFIXES.some(suffix => hostname.endsWith(suffix))) return true;
  // A single-label name is resolved against the local search domain.
  return !hostname.includes('.');
}

async function resolveAll(hostname, lookup) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), DNS_TIMEOUT_MS); });
  try {
    const answer = await Promise.race([lookup(hostname, { all: true, verbatim: true }), timeout]);
    return Array.isArray(answer) ? answer.map(entry => (typeof entry === 'string' ? entry : entry?.address)) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decides one WebFetch URL. Resolves to `{ allowed: true }` or
 * `{ allowed: false, reason }`. `lookup` is injectable for tests.
 *
 * A name that fails to resolve is allowed: WebFetch then fails on its own,
 * and refusing would turn every transient DNS error into a lost lead. A name
 * that resolves to any non-public address is refused, which also covers a
 * public-looking name pointed at 127.0.0.1.
 */
export async function checkWebFetchUrl(rawUrl, { lookup = dns.promises.lookup } = {}) {
  const deny = { allowed: false, reason: WEB_FETCH_DENIED_REASON };
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return deny;
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return deny;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return deny;
  if (url.username || url.password) return deny;
  // The WHATWG parser already lowercases the host and normalizes IPv4
  // shorthand (0x7f.1, 2130706433) to dotted form.
  const hostname = url.hostname.replace(/\.+$/u, '');
  if (!hostname) return deny;
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return isNonPublicAddress(hostname.slice(1, -1)) ? deny : { allowed: true };
  }
  if (net.isIPv4(hostname)) return isPrivateIpv4(hostname) ? deny : { allowed: true };
  if (isLocalName(hostname)) return deny;
  const addresses = await resolveAll(hostname, lookup);
  if (addresses && addresses.some(isNonPublicAddress)) return deny;
  return { allowed: true };
}

/**
 * The SDK `hooks` option for a stage that offers WebFetch: a PreToolUse hook
 * that refuses a non-public URL. A refusal is told to the model as the tool's
 * answer, so the task carries on with its other leads.
 */
// One hooks object per check function: every stage with the same check gets
// the identical guard, so stage options stay comparable key for key.
const guardHooksByCheck = new WeakMap();

export function webFetchGuardHooks({ check = checkWebFetchUrl } = {}) {
  if (!guardHooksByCheck.has(check)) guardHooksByCheck.set(check, buildGuardHooks(check));
  return guardHooksByCheck.get(check);
}

function buildGuardHooks(check) {
  return {
    PreToolUse: [{
      matcher: 'WebFetch',
      // Above DNS_TIMEOUT_MS, so the guard's own timeout decides first.
      timeout: 30,
      hooks: [async input => {
        const decision = await check(input?.tool_input?.url);
        if (decision.allowed) return { continue: true };
        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: decision.reason,
          },
        };
      }],
    }],
  };
}
