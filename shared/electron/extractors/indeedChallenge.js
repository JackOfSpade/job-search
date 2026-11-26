// How an Indeed page shows a security check.

export async function getChallengeSignals(page) {
  const url = page.url();
  const challengeUrl = /__cf_chl|cf_chl|cf-chl/i.test(url);
  if (url.includes('secure.indeed.com/auth') || url.includes('/auth?co=')) {
    return { isChallenge: true, reason: 'indeed-login-wall', interactive: false, autoProgressing: false };
  }
  try {
    return await page.evaluate(() => {
      const body = (document.body?.innerText || '').toLowerCase().slice(0, 3000);
      const loginWall = body.includes('to see more than one page of jobs') ||
        (body.includes('create an account or sign in') && body.includes('indeed'));
      const challengeShell = !!document.querySelector('#challenge-form, #cf-challenge-running');
      const cfFrame = !!document.querySelector('iframe[src*="challenges.cloudflare.com"]');
      const cfText  = (body.includes('verify you are human') || body.includes('additional verification required')) && body.includes('cloudflare');
      const normalContent = !!document.querySelector('.jobsearch-ResultsList, [data-testid="job-title"], .job_seen_beacon, #mosaic-provider-jobcards, #job-search-results');
      let reason = null;
      if (loginWall) reason = 'indeed-login-wall';
      else if (challengeShell) reason = 'challenge-shell';
      else if (cfFrame)  reason = 'cloudflare-challenge-frame';
      else if (cfText)   reason = 'cf-verify-text';
      // normalContent and bodyTextLength ride along so a report can tell a real
      // interstitial from cf-verify-text firing on a page that also had results.
      return {
        bodyChallenge: !!(reason || (!normalContent && (challengeShell || cfFrame))),
        reason,
        interactive: challengeShell || cfFrame,
        normalContent,
        bodyTextLength: (document.body?.innerText || '').length,
      };
    }).then(({ bodyChallenge, reason, interactive, normalContent, bodyTextLength }) => {
      const finalReason = reason || (challengeUrl ? 'cloudflare-challenge-url' : null);
      // URL-only CF hops can complete automatically; a text-only CF hard wall
      // cannot. `cf-verify-text` is deliberately not auto-progressing.
      return {
        isChallenge: !!(bodyChallenge || challengeUrl),
        reason: finalReason,
        interactive,
        autoProgressing: challengeUrl && !reason,
        normalContent: !!normalContent,
        bodyTextLength: bodyTextLength ?? null,
      };
    });
  } catch {
    return challengeUrl
      ? { isChallenge: true, reason: 'cloudflare-challenge-url', interactive: false, autoProgressing: true }
      : { isChallenge: false, reason: null, interactive: false, autoProgressing: false };
  }
}
