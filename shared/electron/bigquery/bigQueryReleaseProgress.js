/**
 * Progress of the quit's BigQuery release (releaseBigQueryFolders), for the
 * "Saving to BigQuery" window. Each store reports the rows it will push
 * (`expect`), the outbox reports each batch it hands to BigQuery and each one
 * that loaded (onBigQueryOutboxBatch), and the store reports the rows BigQuery
 * confirmed holding (`confirm`). Only a store's own rows count: a batch can
 * carry other rows (the mirror's), and those are ignored.
 *
 * `onProgress(snapshot)` gets, after every change:
 *   { stores: [{ id, store, scope, label, phase, outcome, rows, bytes, sendingRows,
 *     sendingBytes, sentRows, sentBytes, confirmedRows, confirmedBytes }],
 *     overall: { stores, done, rows, bytes, sentRows, sentBytes,
 *     confirmedRows, confirmedBytes, fraction } }
 * phase: 'waiting' | 'checking' | 'sending' | 'confirming' | 'done' | 'failed';
 * outcome (once done): the release outcome ('pushed', 'unchanged', 'in-use', 'kept').
 *
 * One store name can hold several record sets told apart by `scope` (each
 * Board's 'board-listings' set). Those are separate entries: `id` is
 * `store + '\n' + scope` and, when two entries share a store name, the label
 * adds the Board's short tag. An
 * unscoped store (every folder) keeps `id === store` and its plain label.
 * plan/forStore/finish take a store name, { store, scope }, or an entry's id.
 * A finished entry stays finished, so `overall.done` never goes down.
 */
import { onBigQueryOutboxBatch } from './bigQueryOutbox.js';
import { bigQueryScopeTag } from './bigQueryQuitLog.js';

export { bigQueryScopeTag };

/** A short name for a store: 'folder:infinite-canvas-shared/jobs-history' -> 'jobs-history'. */
export function bigQueryStoreLabel(store) {
  const name = String(store || '').replace(/^folder:/, '');
  return name.split('/').filter(Boolean).pop() || name;
}

/** The label of a store, with its Board tag when the set is scoped: 'board-listings · Board 0123abcd'. */
export function bigQueryScopedStoreLabel(store, scope) {
  const tag = scope ? bigQueryScopeTag(scope) : null;
  return tag ? `${bigQueryStoreLabel(store)} · Board ${tag}` : bigQueryStoreLabel(store);
}

/** The entry id of a store or scoped record set: the store name, or store + '\n' + scope. */
export function bigQueryReleaseEntryId(target) {
  if (target && typeof target === 'object') {
    const store = String(target.store || '');
    return target.scope ? `${store}\n${target.scope}` : store;
  }
  return String(target ?? '');
}

function targetOf(target) {
  if (target && typeof target === 'object') return { store: String(target.store || ''), scope: target.scope ? String(target.scope) : null };
  const id = String(target ?? '');
  const cut = id.indexOf('\n');
  return cut < 0 ? { store: id, scope: null } : { store: id.slice(0, cut), scope: id.slice(cut + 1) || null };
}

const finished = entry => entry.phase === 'done' || entry.phase === 'failed';

function rowBytes(row) {
  if (Number.isFinite(row?.bytes)) return row.bytes;
  try { return Buffer.byteLength(JSON.stringify(row)) + 1; } catch { return 0; }
}

function rowKey(row) {
  return typeof row === 'string' ? row : (row?.dedup_key ?? row?.key ?? null);
}

export function createBigQueryReleaseProgress({ onProgress = () => {} } = {}) {
  const stores = [];
  const byId = new Map();
  let unsubscribe = null;

  // The Board tag is added only when two entries share a store name, so a quit with one Board keeps its plain label.
  const labelOf = entry => (entry.scope && stores.some(other => other !== entry && other.store === entry.store)
    ? bigQueryScopedStoreLabel(entry.store, entry.scope) : bigQueryStoreLabel(entry.store));

  const view = (entry) => {
    let sendingRows = 0; let sendingBytes = 0; let sentRows = 0; let sentBytes = 0; let confirmedRows = 0; let confirmedBytes = 0;
    for (const item of entry.rows.values()) {
      if (item.confirmed) { confirmedRows += 1; confirmedBytes += item.bytes; }
      // A confirmed row was sent (by this quit or an earlier one).
      if (item.sent || item.confirmed) { sentRows += 1; sentBytes += item.bytes; } else if (item.sending) { sendingRows += 1; sendingBytes += item.bytes; }
    }
    return {
      id: entry.id, store: entry.store, scope: entry.scope, label: labelOf(entry), phase: entry.phase, outcome: entry.outcome,
      rows: entry.rows.size, bytes: entry.bytes, sendingRows, sendingBytes, sentRows, sentBytes, confirmedRows, confirmedBytes,
    };
  };

  const snapshot = () => {
    const list = stores.map(view);
    const sum = field => list.reduce((total, item) => total + item[field], 0);
    // A finished entry stays finished (phase/finish below), so this never goes down.
    const done = list.filter(item => item.phase === 'done' || item.phase === 'failed').length;
    // Each store is one equal share; a store under way counts by its bytes sent and confirmed.
    const partial = list.filter(item => item.phase !== 'done' && item.phase !== 'failed' && item.bytes > 0)
      .reduce((total, item) => total + 0.8 * (item.sentBytes / item.bytes) + 0.2 * (item.confirmedBytes / item.bytes), 0);
    const fraction = list.length ? Math.min(1, (done + partial) / list.length) : 1;
    return {
      stores: list,
      overall: {
        stores: list.length, done, rows: sum('rows'), bytes: sum('bytes'),
        sentRows: sum('sentRows'), sentBytes: sum('sentBytes'), confirmedRows: sum('confirmedRows'), confirmedBytes: sum('confirmedBytes'),
        fraction,
      },
    };
  };

  const emit = () => { try { onProgress(snapshot()); } catch { /* progress never stops a release */ } };

  const entryFor = (target) => {
    const { store, scope } = targetOf(target);
    const id = bigQueryReleaseEntryId({ store, scope });
    let entry = byId.get(id);
    if (!entry) {
      entry = { id, store, scope, phase: 'waiting', outcome: null, rows: new Map(), bytes: 0 };
      byId.set(id, entry);
      stores.push(entry);
    }
    return entry;
  };

  const onBatch = ({ phase, keys = [], bytes = [] } = {}) => {
    let changed = false;
    for (const entry of stores) {
      if (finished(entry) || !entry.rows.size) continue;
      keys.forEach((key, index) => {
        const item = entry.rows.get(key);
        if (!item) return;
        if (!item.bytes && Number.isFinite(bytes[index])) { item.bytes = bytes[index]; entry.bytes += bytes[index]; }
        if (phase === 'loading' && !item.sending && !item.sent) { item.sending = true; changed = true; }
        if (phase === 'loaded' && !item.sent) { item.sent = true; item.sending = false; changed = true; }
      });
    }
    if (changed) emit();
  };

  return {
    /** The stores (names, { store, scope } or ids) the release will go through, in order (shown as waiting). */
    plan(targets) {
      for (const target of targets) entryFor(target);
      if (!unsubscribe) unsubscribe = onBigQueryOutboxBatch(onBatch);
      emit();
    },
    /** The reporter one store's release is given (see the header). */
    forStore(target) {
      const entry = entryFor(target);
      return {
        // A finished entry is never moved back by a late report.
        phase(name) { if (!finished(entry) && entry.phase !== name) { entry.phase = name; emit(); } },
        /** Rows (built BigQuery rows, or { key, bytes }) this release pushes. */
        expect(rows) {
          if (finished(entry)) return;
          let added = false;
          for (const row of rows || []) {
            const key = rowKey(row);
            if (!key || entry.rows.has(key)) continue;
            const bytes = rowBytes(row);
            entry.rows.set(key, { bytes, sending: false, sent: false, confirmed: false });
            entry.bytes += bytes;
            added = true;
          }
          if (entry.phase === 'waiting' || entry.phase === 'checking') entry.phase = 'sending';
          if (added) emit();
        },
        /** Keys (a Set or a list) BigQuery confirmed holding. */
        confirm(keys) {
          if (finished(entry)) return;
          const held = keys instanceof Set ? keys : new Set(keys || []);
          let changed = false;
          for (const [key, item] of entry.rows) {
            if (!item.confirmed && held.has(key)) { item.confirmed = true; item.sending = false; changed = true; }
          }
          if (changed) emit();
        },
      };
    },
    /** The store's release ended (`result` is its outcome; none: it failed). */
    finish(target, result) {
      const entry = entryFor(target);
      if (finished(entry)) return;
      entry.phase = result ? 'done' : 'failed';
      entry.outcome = result?.outcome ?? null;
      for (const item of entry.rows.values()) item.sending = false;
      emit();
    },
    snapshot,
    /** Stop listening to the outbox. */
    close() { unsubscribe?.(); unsubscribe = null; },
  };
}
