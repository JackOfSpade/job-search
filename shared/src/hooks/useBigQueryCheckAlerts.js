import { useEffect } from 'react';

export const bigQueryCheckToast = alert => ({
  title: alert.title,
  description: alert.text,
  type: alert.kind === 'cost' ? 'error' : 'info',
  duration: 0,
  dedupeKey: `bigquery-check:${alert.key}:${alert.at}`,
});

const alertId = alert => `${alert.key}:${alert.at}`;

/**
 * Keeps the check toasts equal to the current alerts: adds new ones (oldest
 * first, so the newest is on top), removes those no longer current, and never
 * re-adds one the user dismissed. Returns the reconcile function.
 */
export function createBigQueryCheckToasts({ addToast, removeToastByDedupeKey = null, dismiss = null }) {
  const shown = new Map();
  const dismissed = new Set();
  return (alerts) => {
    const list = (Array.isArray(alerts) ? alerts : []).filter(alert => alert?.title && alert.key);
    const current = new Set(list.map(alertId));
    for (const [id, dedupeKey] of shown) {
      if (!current.has(id)) { removeToastByDedupeKey?.(dedupeKey); shown.delete(id); }
    }
    for (const alert of [...list].sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0))) {
      const id = alertId(alert);
      if (shown.has(id) || dismissed.has(id)) continue;
      const toast = bigQueryCheckToast(alert);
      shown.set(id, toast.dedupeKey);
      addToast({
        ...toast,
        onDismiss: () => {
          shown.delete(id);
          dismissed.add(id);
          void Promise.resolve(dismiss?.(id)).catch(() => {});
        },
      });
    }
  };
}

/**
 * Alerts from the daily anomaly and weekly cost checks over BigQuery
 * (shared/electron/ipc/bigQueryChecks.js): the current ones show on launch,
 * and each check's new list replaces them. A dismissed alert stays dismissed
 * after a restart; each stays on record until that check next runs.
 */
export function useBigQueryCheckAlerts(addToast, removeToastByDedupeKey) {
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getBigQueryCheckAlerts) return undefined;
    let active = true;
    const show = createBigQueryCheckToasts({ addToast, removeToastByDedupeKey, dismiss: id => api.dismissBigQueryCheckAlert?.(id) });
    api.getBigQueryCheckAlerts().then(result => { if (active) show(result?.alerts); }).catch(() => {});
    const stop = api.onBigQueryChecksChanged?.(alerts => { if (active) show(alerts); });
    return () => { active = false; stop?.(); };
  }, [addToast, removeToastByDedupeKey]);
}
