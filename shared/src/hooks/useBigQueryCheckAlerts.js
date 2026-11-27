import { useEffect } from 'react';

export const bigQueryCheckToast = alert => ({
  title: alert.title,
  description: alert.text,
  type: alert.kind === 'cost' ? 'error' : 'info',
  duration: 0,
  dedupeKey: `bigquery-check:${alert.key}:${alert.at}`,
});

/**
 * Alerts from the daily anomaly and weekly cost checks over BigQuery
 * (shared/electron/ipc/bigQueryChecks.js): the saved ones show on launch, new
 * ones when a check finishes. Each stays on record until that check next runs.
 */
export function useBigQueryCheckAlerts(addToast) {
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getBigQueryCheckAlerts) return undefined;
    let active = true;
    const show = alerts => { for (const alert of Array.isArray(alerts) ? alerts : []) if (alert?.title) addToast(bigQueryCheckToast(alert)); };
    api.getBigQueryCheckAlerts().then(result => { if (active) show(result?.alerts); }).catch(() => {});
    const stop = api.onBigQueryChecksChanged?.(show);
    return () => { active = false; stop?.(); };
  }, [addToast]);
}
