import crypto from 'node:crypto';
import { ipcBytes } from './searchResultPayload.js';

const CHUNK_BYTES = 4 * 1024 * 1024;
const KEEP_MS = 15 * 60 * 1000;
const transfers = new Map();

function prune(now) {
  for (const [token, transfer] of transfers) {
    if (now - transfer.createdAt > KEEP_MS) transfers.delete(token);
  }
}

export function createSearchResultTransfer(ownerId, jobs, { now = Date.now } = {}) {
  if (!Number.isInteger(ownerId) || !Array.isArray(jobs)) return null;
  const at = now();
  prune(at);
  const token = crypto.randomBytes(24).toString('hex');
  const jobBytes = jobs.map(job => ipcBytes(job) ?? CHUNK_BYTES);
  transfers.set(token, { ownerId, jobs, jobBytes, createdAt: at, nextOffset: 0 });
  return { token, total: jobs.length, estimatedBytes: jobBytes.reduce((sum, bytes) => sum + bytes, 16), maxChunkBytes: CHUNK_BYTES };
}

export function takeSearchResultJobsChunk(ownerId, token, offset, { now = Date.now } = {}) {
  const at = now();
  prune(at);
  const transfer = transfers.get(token);
  if (!transfer || transfer.ownerId !== ownerId) return { ok: false, reason: 'unavailable' };
  if (!Number.isSafeInteger(offset) || offset !== transfer.nextOffset) return { ok: false, reason: 'out-of-order' };
  const jobs = [];
  let bytes = 0;
  for (let index = offset; index < transfer.jobs.length; index += 1) {
    const row = transfer.jobs[index];
    const rowBytes = transfer.jobBytes[index];
    if (jobs.length > 0 && bytes + rowBytes > CHUNK_BYTES) break;
    jobs.push(row);
    bytes += rowBytes;
  }
  const nextOffset = offset + jobs.length;
  const done = nextOffset >= transfer.jobs.length;
  if (done) transfers.delete(token);
  else transfer.nextOffset = nextOffset;
  return { ok: true, jobs, nextOffset, done };
}

