/**
 * Which Job Search members belong to which Coordinator, shared by both apps.
 *
 * The Job Search app writes it whenever a Coordinator's member list changes; a
 * Job Board reads it to know that a member it is connected to also has its
 * listings on the Coordinator's stream. It lives in the shared folder
 * (sharedAppData.js) as `job-coordinators.json`:
 *   { version: 1, coordinators: { [coordinatorId]: { members: [memberId...], updatedAt } } }
 * Writes take a lock shared by the two processes and replace the file whole
 * (temp file, then rename), so a reader never sees a half-written file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { sharedAppDataRoot } from './sharedAppData.js';
import { withCrossProcessLock } from '../utils/crossProcessLock.js';
import { mirrorCoordinatorRegistry } from '../bigquery/bigQueryStoreHooks.js';

export const JOB_COORDINATOR_REGISTRY_FILE = 'job-coordinators.json';
const MAX_COORDINATORS = 200;
const MAX_MEMBERS = 16;
const MAX_ID_LENGTH = 300;

const validId = value => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

export function jobCoordinatorRegistryPath() {
  const root = sharedAppDataRoot();
  return root ? path.join(root, JOB_COORDINATOR_REGISTRY_FILE) : null;
}

function normalizeRegistry(value) {
  const registry = { version: 1, coordinators: {} };
  const source = value && typeof value === 'object' && value.coordinators && typeof value.coordinators === 'object' && !Array.isArray(value.coordinators)
    ? value.coordinators : {};
  const valid = Object.entries(source)
    .filter(([id, entry]) => validId(id) && entry && typeof entry === 'object' && Array.isArray(entry.members))
    .map(([id, entry]) => [id, { members: [...new Set(entry.members.filter(validId))].slice(0, MAX_MEMBERS), updatedAt: Number(entry.updatedAt) || 0 }]);
  // Past the cap, the least recently updated Coordinators go. A newly published
  // one is added last, so cutting by file order would drop it on the next read.
  const kept = valid.length > MAX_COORDINATORS
    ? new Set([...valid].sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, MAX_COORDINATORS).map(([id]) => id))
    : null;
  for (const [id, entry] of valid) if (!kept || kept.has(id)) registry.coordinators[id] = entry;
  return registry;
}

/** The saved registry; a missing, unreadable or corrupt file reads as empty. */
export async function readJobCoordinatorRegistry() {
  const file = jobCoordinatorRegistryPath();
  if (!file) return normalizeRegistry(null);
  try {
    return normalizeRegistry(JSON.parse(await fs.promises.readFile(file, 'utf8')));
  } catch {
    return normalizeRegistry(null);
  }
}

/**
 * Record a Coordinator's members, or remove it when `members` is null.
 * Returns the registry as written.
 */
export async function publishJobCoordinator({ coordinatorId, members } = {}) {
  if (!validId(coordinatorId)) throw new Error('A Coordinator id is required.');
  if (members !== null && !Array.isArray(members)) throw new Error('Members must be a list, or null to remove the Coordinator.');
  const file = jobCoordinatorRegistryPath();
  if (!file) throw new Error('The shared app data folder is not available.');
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  return withCrossProcessLock(`${file}.lock`, async () => {
    const read = await readJobCoordinatorRegistry();
    if (members === null) delete read.coordinators[coordinatorId];
    else read.coordinators[coordinatorId] = { members: [...new Set(members.filter(validId))].slice(0, MAX_MEMBERS), updatedAt: Date.now() };
    // Apply the cap before writing, so the file and its mirror never hold more than it.
    const registry = normalizeRegistry(read);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.promises.writeFile(temp, JSON.stringify(registry), 'utf8');
      await fs.promises.rename(temp, file);
    } catch (error) {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
    mirrorCoordinatorRegistry(registry);
    return registry;
  });
}

/**
 * The Coordinator ids whose members include any of `streamIds`, for a Board
 * that reads those streams.
 */
export async function coordinatorIdsForStreams(streamIds) {
  const wanted = new Set(Array.isArray(streamIds) ? streamIds : []);
  if (wanted.size === 0) return [];
  const { coordinators } = await readJobCoordinatorRegistry();
  return Object.entries(coordinators).filter(([, entry]) => entry.members.some(id => wanted.has(id))).map(([id]) => id);
}

/** Registers `publish-job-coordinator`; call once from the Job Search app's handler registration. */
export function registerJobCoordinatorRegistryHandlers(handleSafe) {
  handleSafe('publish-job-coordinator', async (_event, { coordinatorId, members = null } = {}) => {
    try {
      await publishJobCoordinator({ coordinatorId, members });
      return { success: true };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  }, { logTaskRegistration: false });
}
