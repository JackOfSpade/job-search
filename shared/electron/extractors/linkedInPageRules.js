// LinkedIn page facts both apps read a posting with.

/**
 * LinkedIn detail-page pacing. Guest SEO pages are especially sensitive to a
 * short burst: the captured failure reached an auth wall after only 3–4 rapid
 * navigations. Authenticated pages keep the per-request floor but do not need
 * the guest rolling-window checkpoint.
 */
export function linkedInDescriptionPacing({ mode = 'guest', requestsIssued = 0 } = {}) {
  const issued = Math.max(0, Number(requestsIssued) || 0);
  const checkpointEvery = mode === 'guest' ? 3 : null;
  return {
    requestDelayMs: 2500,
    checkpointEvery,
    checkpointDue: Boolean(checkpointEvery && issued > 0 && issued % checkpointEvery === 0),
    checkpointCooldownMs: mode === 'guest' ? 15000 : 0,
  };
}

/** Exact auth routes only; a job slug containing these words is not a wall. */
export const LINKEDIN_LOGIN_WALL_RE = /^https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\/(?:login|uas|checkpoint|authwall|signup|join|session)(?:\/|[?#]|$)/i;
