/**
 * A lock shared by separate app processes (Job Search and Job Board both run
 * from the same shared folder). An in-process mutex cannot exclude another
 * process, so the lock is a file created exclusively (O_EXCL) that records its
 * owner. A lock whose owner process is gone, or which is older than `staleMs`,
 * is taken over. Only the owner's own file is ever removed.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function ownerAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

async function readLock(lockPath) {
  try { return JSON.parse(await fs.promises.readFile(lockPath, 'utf8')); } catch { return null; }
}

export async function withCrossProcessLock(lockPath, fn, { staleMs = 30000, pollMs = 50, timeoutMs = 15000 } = {}) {
  if (typeof lockPath !== 'string' || !lockPath) throw new Error('A lock path is required.');
  const token = crypto.randomBytes(12).toString('hex');
  const body = JSON.stringify({ pid: process.pid, t: Date.now(), token });
  const started = Date.now();
  for (;;) {
    // The lock appears with its owner already written: the body goes to a
    // private temp file that is then hard-linked into place, which fails if a
    // lock exists. A half-written lock would otherwise read as stale.
    const tmp = `${lockPath}.${process.pid}.${token}.tmp`;
    try {
      await fs.promises.writeFile(tmp, body, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { await fs.promises.link(tmp, lockPath); } finally { await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const held = await readLock(lockPath);
      const stale = !held || !ownerAlive(held.pid) || !(Date.now() - Number(held.t) < staleMs);
      if (stale) {
        // Remove only the exact stale file we read; a fresh owner's file differs.
        const again = await readLock(lockPath);
        if (JSON.stringify(again) === JSON.stringify(held)) await fs.promises.rm(lockPath, { force: true }).catch(() => {});
        continue;
      }
      if (Date.now() - started > timeoutMs) {
        const timeout = new Error('Timed out waiting for a shared file lock.');
        timeout.code = 'CROSS_PROCESS_LOCK_TIMEOUT';
        throw timeout;
      }
      await sleep(pollMs);
    }
  }
  try {
    return await fn();
  } finally {
    const held = await readLock(lockPath);
    if (held?.token === token) await fs.promises.rm(lockPath, { force: true }).catch(() => {});
  }
}
