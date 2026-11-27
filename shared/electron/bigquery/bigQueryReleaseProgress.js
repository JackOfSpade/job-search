/**
 * Progress of the quit's BigQuery release (releaseBigQueryFolders), for the
 * "Saving to BigQuery" window. Each store reports the rows it will push
 * (`expect`), the outbox reports each batch it hands to BigQuery and each one
 * that loaded (onBigQueryOutboxBatch), and the store reports the rows BigQuery
 * confirmed holding (`confirm`). Only a store's own rows count: a batch can
 * carry other rows (the mirror's), and those are ignored.
 *
 * `onProgress(snapshot)` gets, after every change:
 *   { stores: [{ store, label, phase, outcome, rows, bytes, sendingRows,
 *     sendingBytes, sentRows, sentBytes, confirmedRows, confirmedBytes }],
 *     overall: { stores, done, rows, bytes, sentRows, sentBytes,
 *     confirmedRows, confirmedBytes, fraction } }
 * phase: 'waiting' | 'checking' | 'sending' | 'confirming' | 'done' | 'failed';
 * outcome (once done): the release outcome ('pushed', 'unchanged', 'in-use', 'kept').
 */
import { onBigQueryOutboxBatch } from './bigQueryOutbox.js';

/** A short name for a store: 'folder:infinite-canvas-shared/jobs-history' -> 'jobs-history'. */
export function bigQueryStoreLabel(store) {
  const name = String(store || '').replace(/^folder:/, '');
  return name.split('/').filter(Boolean).pop() || name;
}

function rowBytes(row) {
  if (Number.isFinite(row?.bytes)) return row.bytes;
  try { return Buffer.byteLength(JSON.stringify(row)) + 1; } catch { return 0; }
}

function rowKey(row) {
  return typeof row === 'string' ? row : (row?.dedup_key ?? row?.key ?? null);
}

export function createBigQueryReleaseProgress({ onProgress = () => {} } = {}) {
  const stores = [];
  const byName = new Map();
  let unsubscribe = null;

  const view = (entry) => {
    let sendingRows = 0; let sendingBytes = 0; let sentRows = 0; let sentBytes = 0; let confirmedRows = 0; let confirmedBytes = 0;
    for (const item of entry.rows.values()) {
      if (item.confirmed) { confirmedRows += 1; confirmedBytes += item.bytes; }
      // A confirmed row was sent (by this quit or an earlier one).
      if (item.sent || item.confirmed) { sentRows += 1; sentBytes += item.bytes; } else if (item.sending) { sendingRows += 1; sendingBytes += item.bytes; }
    }
    return {
      store: entry.store, label: entry.label, phase: entry.phase, outcome: entry.outcome,
      rows: entry.rows.size, bytes: entry.bytes, sendingRows, sendingBytes, sentRows, sentBytes, confirmedRows, confirmedBytes,
    };
  };

  const snapshot = () => {
    const list = stores.map(view);
    const sum = field => list.reduce((total, item) => total + item[field], 0);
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

  const entryFor = (store) => {
    let entry = byName.get(store);
    if (!entry) {
      entry = { store, label: bigQueryStoreLabel(store), phase: 'waiting', outcome: null, rows: new Map(), bytes: 0 };
      byName.set(store, entry);
      stores.push(entry);
    }
    return entry;
  };

  const onBatch = ({ phase, keys = [], bytes = [] } = {}) => {
    let changed = false;
    for (const entry of stores) {
      if (entry.phase === 'done' || entry.phase === 'failed' || !entry.rows.size) continue;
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
    /** The stores the release will go through, in order (shown as waiting). */
    plan(names) {
      for (const name of names) entryFor(name);
      if (!unsubscribe) unsubscribe = onBigQueryOutboxBatch(onBatch);
      emit();
    },
    /** The reporter one store's release is given (see the header). */
    forStore(store) {
      const entry = entryFor(store);
      return {
        phase(name) { if (entry.phase !== name) { entry.phase = name; emit(); } },
        /** Rows (built BigQuery rows, or { key, bytes }) this release pushes. */
        expect(rows) {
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
    finish(store, result) {
      const entry = entryFor(store);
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
