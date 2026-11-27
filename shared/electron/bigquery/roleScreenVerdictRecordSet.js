/**
 * The role-screen verdict cache as a hot record set (docs/bigquery-storage-design.md,
 * "Store 1: role-screen verdict cache"). The runtime store
 * (ipc/jobRoleScreenVerdicts.js) keeps using <shared>/job-role-screen-verdicts.json
 * unchanged; this codec maps that file to records and back:
 *
 *   one record per entry: type 'verdict', id = the entry key, text = the
 *   entry's own JSON text ([key, outcome, reason, usedAt, companies]).
 *
 * encode() joins the texts in seq order, which is the pushed file's entry
 * order, so a rebuilt file is byte-identical to the pushed one, and the LRU
 * order and its tie-breaks survive a restart.
 */
import path from 'node:path';
import { BIGQUERY_STORES } from './bigQueryStoreHooks.js';
import { mergeRoleScreenVerdictDocs, ROLE_SCREEN_VERDICT_FILE_NAME, ROLE_SCREEN_VERDICT_FILE_VERSION } from '../ipc/jobRoleScreenVerdicts.js';

export const VERDICT_RECORD_TYPE = 'verdict';

function decode(text) {
  const doc = JSON.parse(text);
  if (!doc || doc.version !== ROLE_SCREEN_VERDICT_FILE_VERSION || !Array.isArray(doc.entries)) {
    // Not a file this build writes: keep it on disk rather than read it as empty.
    throw new Error(`job-role-screen-verdicts.json has version ${doc?.version ?? 'none'}, not ${ROLE_SCREEN_VERDICT_FILE_VERSION}`);
  }
  const records = [];
  for (const row of doc.entries) {
    // Rows the runtime itself skips carry no key; they are not kept.
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    records.push({ type: VERDICT_RECORD_TYPE, id: row[0], text: JSON.stringify(row) });
  }
  return records;
}

function encode(records) {
  if (!records.length) return null;
  // Same bytes as the runtime's `${JSON.stringify(doc)}\n` for the same rows.
  return `{"version":${ROLE_SCREEN_VERDICT_FILE_VERSION},"entries":[${records.map(record => record.text).join(',')}]}\n`;
}

const docOf = records => ({ version: ROLE_SCREEN_VERDICT_FILE_VERSION, entries: records.map(record => JSON.parse(record.text)) });

/** G0.2: a stray file is folded into the rebuilt store with the legacy-merge rule. */
function merge(base, stray) {
  return decode(JSON.stringify(mergeRoleScreenVerdictDocs([docOf(base), docOf(stray)])));
}

export const roleScreenVerdictCodec = Object.freeze({ decode, encode, merge });

/** The shared verdict file's record-set spec. */
export function roleScreenVerdictRecordSetSpec({ sharedRoot }) {
  const file = path.join(sharedRoot, ROLE_SCREEN_VERDICT_FILE_NAME);
  return {
    store: BIGQUERY_STORES.roleScreenVerdicts,
    scope: '',
    file,
    // The runtime's read-modify-write lock on the same file.
    fileLock: `${file}.lock`,
    shared: true,
    // Released first at quit (G1.8): small and used by both apps.
    rank: 0,
    codec: roleScreenVerdictCodec,
  };
}
