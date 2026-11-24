/**
 * Whether the other job app is running, so a box that stands for one of its
 * modules can be shown greyed while it is closed.
 *
 * Each app writes a small file to the shared folder while it runs and removes
 * it when it quits. A file left behind by a crash is not believed: it also
 * names the process, and a process that is gone means the app is closed.
 * Nothing here commands the other app.
 */
import fs from 'node:fs';
import path from 'node:path';

const PRESENCE_FOLDER = 'apps';
export const APP_PRESENCE_INTERVAL_MS = 10_000;
/** A file not refreshed for this long is stale even if its process id is in use again. */
export const APP_PRESENCE_MAX_AGE_MS = 45_000;

function presencePath(sharedRoot, role) {
  if (typeof sharedRoot !== 'string' || !path.isAbsolute(sharedRoot)) return null;
  if (!/^[a-z-]{1,32}$/u.test(String(role || ''))) return null;
  return path.join(sharedRoot, PRESENCE_FOLDER, `${role}.json`);
}

export function writeAppPresence(sharedRoot, role, { pid = process.pid, now = Date.now() } = {}) {
  const filePath = presencePath(sharedRoot, role);
  if (!filePath) return false;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.${pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ role, pid, at: now }), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

export function clearAppPresence(sharedRoot, role, { pid = process.pid } = {}) {
  const filePath = presencePath(sharedRoot, role);
  if (!filePath) return;
  try {
    // Only this process's own file: a second copy of the app must not erase the first's.
    const current = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (current?.pid === pid) fs.unlinkSync(filePath);
  } catch { /* nothing to clear */ }
}

function processIsAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

export function isAppRunning(sharedRoot, role, { now = Date.now(), isAlive = processIsAlive } = {}) {
  const filePath = presencePath(sharedRoot, role);
  if (!filePath) return false;
  try {
    const current = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Number.isSafeInteger(current?.pid) || current.pid <= 0) return false;
    if (!Number.isFinite(current.at) || now - current.at > APP_PRESENCE_MAX_AGE_MS) return false;
    return isAlive(current.pid);
  } catch {
    return false;
  }
}

/** Keep this app's file fresh while it runs. Returns the stop function. */
export function startAppPresence(sharedRoot, role) {
  if (!presencePath(sharedRoot, role)) return () => {};
  writeAppPresence(sharedRoot, role);
  const timer = setInterval(() => writeAppPresence(sharedRoot, role), APP_PRESENCE_INTERVAL_MS);
  timer.unref?.();
  return () => { clearInterval(timer); clearAppPresence(sharedRoot, role); };
}
