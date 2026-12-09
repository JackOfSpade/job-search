import { useEffect } from 'react';

export const abnormalEndToast = notice => ({
  title: notice.title,
  description: notice.text,
  type: 'info',
  dedupeKey: notice.key,
});

/**
 * On launch, says when the run before this one ended without quitting (a
 * crash, a force quit or a power loss; shared/electron/runRecord.js), with
 * when it was last running and the memory it held. Shown once per start;
 * dismissed, it does not return when the window reloads.
 */
export function useAbnormalEndNotice(addToast) {
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getAbnormalEndNotice) return undefined;
    let active = true;
    api.getAbnormalEndNotice().then((result) => {
      const notice = result?.notice;
      if (!active || !notice?.title || !notice.key) return;
      addToast({ ...abnormalEndToast(notice), onDismiss: () => { void Promise.resolve(api.dismissAbnormalEndNotice?.()).catch(() => {}); } });
    }).catch(() => {});
    return () => { active = false; };
  }, [addToast]);
}
