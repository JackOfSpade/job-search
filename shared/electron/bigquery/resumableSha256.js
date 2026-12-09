/**
 * SHA-256 whose working state can be saved and resumed later
 * (docs/job-stream-tail-append-design.md). node:crypto cannot export a hash's
 * state, and a finished digest cannot be continued, so an append-only file's
 * whole-file hash (what a BigQuery append segment row records) could not be
 * computed from the appended bytes alone. With the state saved after hashing
 * a version, the release hashes only the bytes appended since.
 *
 * A state is { h: Uint32Array(8), pending: Buffer (0..63 bytes), length, lastByte }.
 * `serializeSha256` / `parseSha256` turn it into a small JSON-safe object.
 * Large inputs go through `updateSha256Async` in chunks that yield, so the
 * main process never blocks on a big file.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

const W = new Uint32Array(64);

/** Compress the 64-byte blocks of `data` from `start` (a multiple of 64 bytes long) into `h`. */
function blocks(h, data, start, end) {
  let a0 = h[0], b0 = h[1], c0 = h[2], d0 = h[3], e0 = h[4], f0 = h[5], g0 = h[6], h0 = h[7];
  for (let p = start; p < end; p += 64) {
    for (let i = 0; i < 16; i += 1) {
      const q = p + i * 4;
      W[i] = ((data[q] << 24) | (data[q + 1] << 16) | (data[q + 2] << 8) | data[q + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = W[i - 15];
      const w2 = W[i - 2];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = a0, b = b0, c = c0, d = d0, e = e0, f = f0, g = g0, hh = h0;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
    e0 = (e0 + e) | 0; f0 = (f0 + f) | 0; g0 = (g0 + g) | 0; h0 = (h0 + hh) | 0;
  }
  h[0] = a0; h[1] = b0; h[2] = c0; h[3] = d0; h[4] = e0; h[5] = f0; h[6] = g0; h[7] = h0;
}

export function createSha256State() {
  return { h: Uint32Array.from(IV), pending: Buffer.alloc(0), length: 0, lastByte: null };
}

const cloneState = state => ({ h: Uint32Array.from(state.h), pending: Buffer.from(state.pending), length: state.length, lastByte: state.lastByte });

/** A new state: `state` with `bytes` hashed after it (`state` is not changed). */
export function updateSha256(state, bytes) {
  const next = cloneState(state);
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (!data.length) return next;
  next.length += data.length;
  next.lastByte = data[data.length - 1];
  let at = 0;
  if (next.pending.length) {
    const take = Math.min(64 - next.pending.length, data.length);
    next.pending = Buffer.concat([next.pending, data.subarray(0, take)]);
    at = take;
    if (next.pending.length < 64) return next;
    blocks(next.h, next.pending, 0, 64);
    next.pending = Buffer.alloc(0);
  }
  const whole = at + Math.floor((data.length - at) / 64) * 64;
  blocks(next.h, data, at, whole);
  next.pending = Buffer.from(data.subarray(whole));
  return next;
}

const yieldTurn = () => new Promise(resolve => setImmediate(resolve));

/** updateSha256 in `chunk`-byte steps, yielding between them. */
export async function updateSha256Async(state, bytes, { chunk = 4 * 1024 * 1024 } = {}) {
  let next = state;
  for (let at = 0; at < bytes.length; at += chunk) {
    next = updateSha256(next, bytes.subarray(at, Math.min(bytes.length, at + chunk)));
    if (at + chunk < bytes.length) await yieldTurn();
  }
  return bytes.length ? next : cloneState(state);
}

/** The hex digest of everything hashed into `state` (the state is not changed). */
export function digestSha256(state) {
  const h = Uint32Array.from(state.h);
  const bits = BigInt(state.length) * 8n;
  const padLength = state.pending.length < 56 ? 64 : 128;
  const tail = Buffer.alloc(padLength);
  state.pending.copy(tail, 0);
  tail[state.pending.length] = 0x80;
  tail.writeBigUInt64BE(bits, padLength - 8);
  blocks(h, tail, 0, padLength);
  return Array.from(h, word => (word >>> 0).toString(16).padStart(8, '0')).join('');
}

export function serializeSha256(state) {
  return {
    h: Array.from(state.h, word => (word >>> 0).toString(16).padStart(8, '0')).join(''),
    pending: state.pending.toString('hex'),
    length: state.length,
    lastByte: state.lastByte,
  };
}

/** A saved state, or null when it is not a well-formed one. */
export function parseSha256(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.h !== 'string' || !/^[0-9a-f]{64}$/u.test(value.h)) return null;
  if (typeof value.pending !== 'string' || !/^(?:[0-9a-f]{2}){0,63}$/u.test(value.pending)) return null;
  if (!Number.isSafeInteger(value.length) || value.length < 0 || value.length % 64 !== value.pending.length / 2) return null;
  const lastByte = value.lastByte === null ? null : Number(value.lastByte);
  if (value.length > 0 ? !(Number.isInteger(lastByte) && lastByte >= 0 && lastByte <= 255) : lastByte !== null) return null;
  const h = new Uint32Array(8);
  for (let i = 0; i < 8; i += 1) h[i] = Number.parseInt(value.h.slice(i * 8, i * 8 + 8), 16);
  return { h, pending: Buffer.from(value.pending, 'hex'), length: value.length, lastByte };
}

/**
 * A saved state that is really the state after hashing version `sha` of
 * `size` bytes, or null. Every use goes through this check, so a wrong state
 * can never sign a pushed row.
 */
export function sha256StateFor(saved, sha, size) {
  const state = parseSha256(saved);
  if (!state || state.length !== size || digestSha256(state) !== sha) return null;
  return state;
}
