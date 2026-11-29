import { visitCanvasNodes } from '../test-dependencies.js';
import { PLATFORM_LOGIN_URLS, RESUMABLE_MAX_AGE_MS, appendJobsHistory, assert, classifyUnparseableSalary, clearRun, computeResumeStartPagesByQuery, createNonOverlappingRunner, dedupAgainstHistory, dedupKeysFor, fs, getBrowserPoolQueueState, getSharedProfileLockSnapshot, hasMojibake, isConfirmedDisconnectedVerdict, loadJobsHistory, looksLikeMoney, markSourceStatus, modelTag, mojibakeExcerpt, os, parseSalaryToNumeric, path, pauseBrowserPool, queueScrape, readPageContentBounded, readRunState, readStagedJobs, recordSourcePage, selectRestorableStatuses, setStage, startRun, summarizeJobLanguages, withSharedProfileLock } from '../test-dependencies.js';
import { BATCH_OUTPUT_TOKEN_BUDGET } from '../../shared/electron/ipc/resultCaps.js';

export default [
{
    name: 'lock factory: reentrant withLock call throws instead of deadlocking, and does not wedge the queue',
    run: async () => {
      // A caller invoking the SAME lock again from inside its own critical
      // section used to deadlock forever (jobs.js hit this once and worked
      // around it only via a "don't nest this call" comment). It must now
      // throw immediately instead of hanging.
      let innerErrName = null;
      const outerResult = await withSharedProfileLock(async () => {
        try {
          await withSharedProfileLock(async () => 'should-not-run');
        } catch (err) {
          innerErrName = err.message;
        }
        return 'outer-done';
      });
      assert(outerResult === 'outer-done', 'the outer critical section still completes normally');
      assert(typeof innerErrName === 'string' && innerErrName.includes('reentrant'),
        `nested call rejects with a reentrancy error — got ${innerErrName}`);
      // The guard must not leak across unrelated, non-nested calls afterward.
      const afterNested = await withSharedProfileLock(async () => 'after-nested');
      assert(afterNested === 'after-nested', 'the lock keeps working normally for later, non-nested callers');
      // AsyncLocalStorage deliberately follows resources created in a lock.
      // Once the originating owner has released, that inherited context must
      // not poison a later timer callback as permanently reentrant.
      let settleDeferred;
      const deferredResult = new Promise(resolve => { settleDeferred = resolve; });
      await withSharedProfileLock(async () => {
        setTimeout(() => {
          withSharedProfileLock(async () => 'deferred-after-release')
            .then(settleDeferred, error => settleDeferred(error));
        }, 0);
      });
      const deferred = await deferredResult;
      assert(deferred === 'deferred-after-release',
        `a deferred descendant may acquire after its original owner releases — got ${deferred?.message || deferred}`);
      return { ok: true };
    },
  },
{
    name: 'auth polling: async interval ticks never overlap slow CDP/osascript work',
    run: async () => {
      let release;
      let active = 0;
      let maxActive = 0;
      let calls = 0;
      const gate = new Promise(resolve => { release = resolve; });
      const poll = createNonOverlappingRunner(async () => {
        calls += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (calls === 1) await gate;
        active -= 1;
      });
      const first = poll();
      await Promise.resolve();
      const skipped = await poll();
      assert(skipped === false && calls === 1 && maxActive === 1,
        'a cadence tick arriving during a slow poll must be skipped');
      release();
      assert(await first === true, 'the original poll completes normally');
      assert(await poll() === true && calls === 2 && maxActive === 1,
        'the runner admits a later tick after the prior one settles');
      return { calls, maxActive };
    },
  },
{
    name: 'summarizeJobLanguages: counts tagged non-English rows with a bounded sample',
    run: () => {
      const jobs = [
        { title: 'Data Engineer', snippet: 'We are looking for an engineer to join our team and build pipelines with SQL and Python.', source: 'ziprecruiter', location: 'Toronto, ON' },
        { title: 'Développeur', snippet: "Nous recherchons un développeur pour rejoindre notre équipe et travailler sur des applications avec une bonne expérience du poste.", source: 'glassdoor', location: 'Montréal, QC' },
      ];
      jobs[1].language = 'fr';
      const sum = summarizeJobLanguages(jobs);
      assert(sum.total === 2 && sum.nonEnglish === 1 && sum.byLang.fr === 1, `summary: 2 total, 1 fr → ${JSON.stringify(sum)}`);
      assert(/Montréal/.test(sum.samples.fr?.label || ''), `fr sample names the listing → ${JSON.stringify(sum.samples.fr)}`);
      assert(/Nous recherchons/.test(sum.samples.fr?.evidence || ''),
        `fr sample carries bounded language evidence → ${JSON.stringify(sum.samples.fr)}`);
      return { ok: true, summary: sum };
    },
  },
{
    name: 'login auth gate: only conclusive disconnects become needs-login',
    run: () => {
      assert(isConfirmedDisconnectedVerdict({ connected: false, reason: 'redirected to login' }) === true,
        'an explicit disconnected verdict is a needs-login');
      assert(isConfirmedDisconnectedVerdict({ connected: false, inconclusive: true, reason: 'network timeout' }) === false,
        'inconclusive transport failure must not masquerade as logout');
      assert(isConfirmedDisconnectedVerdict({ connected: true }) === false, 'connected verdict is not a disconnect');
      assert(isConfirmedDisconnectedVerdict(null) === false, 'missing verifier result is not proof of logout');
      return { ok: true };
    },
  },
{
    name: 'check-and-login uses the shared post-login verifier',
    run: () => {
      const src = fs.readFileSync(path.join(process.cwd(), 'shared/electron/ipc/accounts.js'), 'utf8');
      const start = src.indexOf("handleSafe('check-and-login'");
      const end = src.indexOf('\n  handleSafe(', start + 1);
      const handler = src.slice(start, end);
      assert(start !== -1 && end !== -1, 'check-and-login handler must be present');
      assert(/completeLoginWindowVerification\(platformId,\s*loginResult\)/.test(handler),
        'check-and-login must use the same post-window verifier as open-login-window');
      return { ok: true };
    },
  },
{
    // Session-cache persistence (fixes "have to log in every restart"): only RECENT
    // connected statuses are restored across launches, so the existing inconclusive-
    // preserve logic survives a restart. Stale/not-connected/garbage entries must NOT
    // be restored — a fresh verify must decide those.
    name: 'session persistence: selectRestorableStatuses keeps only recent connected entries',
    run: () => {
      const now = 1_000_000_000_000;
      const day = 24 * 60 * 60 * 1000;
      const stored = {
        ebay:     { connected: true,  ts: now - 2 * day,  lastReason: 'reached summary' }, // recent connected → restore
        swappa:   { connected: true,  ts: now - 30 * day, lastReason: 'old' },             // too old → drop
        facebook: { connected: false, ts: now - 1 * day,  lastReason: 'logged out' },      // not-connected → drop
        depop:    { connected: true,  ts: 0 },                                             // no ts → drop
        junk:     null,                                                                    // garbage → skip
      };
      const out = selectRestorableStatuses(stored, now, 14 * day);
      assert(Object.keys(out).length === 1 && out.ebay, `only the recent connected entry restored (got ${JSON.stringify(out)})`);
      assert(out.ebay.connected === true && out.ebay.restoredFromDisk === true, 'restored entry is flagged restoredFromDisk so the bug report can tell it apart');
      assert(out.ebay.ts === now - 2 * day, 'restored entry preserves the original confirmation timestamp (so its age shows it is a prior-session status)');
      assert(Object.keys(selectRestorableStatuses(null, now)).length === 0, 'no persisted blob → nothing restored');
      assert(Object.keys(selectRestorableStatuses({}, now)).length === 0, 'empty blob → nothing restored');
      return { ok: true };
    },
  },
{
    name: 'modelTag fallback reason',
    run: () => {
      // No model recorded → empty (older telemetry).
      assert(modelTag(null) === '', 'modelTag: null model is empty');
      // Top model, no fallback → bare model, no flags.
      assert(modelTag('gemini-3.5-flash') === ' · model: `gemini-3.5-flash`', 'modelTag: top model bare');
      // Lite model with no recorded reason → legacy bare weak-fallback flag.
      assert(modelTag('gemini-3.1-flash-lite') === ' · model: `gemini-3.1-flash-lite` ⚠️ weak fallback', 'modelTag: lite without reason');
      // Lite model WITH reason → reason is surfaced (the gap this closes): a
      // reader sees quota (external) vs truncation (our cap) without the logs.
      const quota = modelTag('gemini-3.1-flash-lite', { attempts: 3, reason: 'rate-limit' });
      assert(quota.includes('⚠️ weak fallback (rate-limit: 3 earlier model(s) failed)'), `modelTag: lite with reason → ${quota}`);
      // Non-lite model that still fell back → lighter "↪ fell back" note.
      const partial = modelTag('gemini-3.5-flash', { attempts: 1, reason: 'truncation' });
      assert(partial.includes('↪ fell back (truncation: 1 earlier model(s) failed)'), `modelTag: non-lite partial fallback → ${partial}`);
      assert(!partial.includes('weak fallback'), 'modelTag: non-lite is not flagged weak');
      // MIXED chain (the reported trap): 2 quota + 1 truncation. `reason` alone
      // would say only "rate-limit" and hide the truncation (whose fix — raise our
      // cap — is the opposite of quota's). counts must drive a breakdown.
      const mixed = modelTag('gemini-3.1-flash-lite', { attempts: 3, reason: 'rate-limit', counts: { 'rate-limit': 2, truncation: 1 } });
      assert(mixed.includes('rate-limit×2 + truncation×1: 3 earlier model(s) failed'), `modelTag: mixed chain must show breakdown → ${mixed}`);
      // Single-cause counts → no ×N noise, falls back to the plain reason.
      const single = modelTag('gemini-3.1-flash-lite', { attempts: 3, reason: 'rate-limit', counts: { 'rate-limit': 3 } });
      assert(single.includes('(rate-limit: 3 earlier model(s) failed)'), `modelTag: single-cause stays plain → ${single}`);
      assert(modelTag('gemini-3.1-flash-lite', { attempts: 0, preferredModel: 'gemini-3.1-flash-lite' })
        === ' · model: `gemini-3.1-flash-lite`', 'a preferred Lite model is not mislabeled as weak fallback');
      return { ok: true };
    },
  },
{
    name: 'jobQualityChecks: looksLikeMoney/hasMojibake/mojibakeExcerpt — previously only reachable via a full bug-report payload',
    run: () => {
      assert(looksLikeMoney('$50,000'), 'looksLikeMoney: dollar sign');
      assert(looksLikeMoney('USD55 - USD65'), 'looksLikeMoney: compact ISO currency prefix from live Dice data');
      assert(looksLikeMoney('70,000 - 95,000'), 'looksLikeMoney: comma-grouped thousands range, no currency symbol');
      assert(looksLikeMoney('$45/hr'), 'looksLikeMoney: hourly rate');
      assert(looksLikeMoney('120k'), 'looksLikeMoney: k-suffix');
      assert(!looksLikeMoney('40 - 50'), 'looksLikeMoney: ambiguous tiny range (no grouping) is NOT monetary');
      assert(!looksLikeMoney('Full-time, remote'), 'looksLikeMoney: schedule text is NOT monetary');
      // A bare "401k" (no "$") is a retirement-plan term, not salary shorthand —
      // parseSalaryToNumeric already special-cases it as "never pay". Without the
      // matching exclusion here, classifyUnparseableSalary below would call this
      // benefits blurb a fixable cadence-lost extractor bug instead of prose.
      assert(!looksLikeMoney('401k matching'), 'looksLikeMoney: bare "401k" benefits term is NOT monetary');
      assert(looksLikeMoney('$401k matching'), 'looksLikeMoney: an explicit "$" still makes a 401k-shaped figure monetary');

      assert(!hasMojibake('Ingénieur logiciel — Paris, France'), 'hasMojibake: legit accented text is not flagged');
      const corrupted = 'na' + String.fromCharCode(0x80) + String.fromCharCode(0x99) + 've';
      assert(hasMojibake(corrupted), 'hasMojibake: C1 control chars are flagged');
      assert(mojibakeExcerpt('clean text') === null, 'mojibakeExcerpt: no corruption → null');
      const excerpt = mojibakeExcerpt(corrupted);
      assert(typeof excerpt === 'string' && excerpt.includes('�'), `mojibakeExcerpt: replaces bad bytes with U+FFFD — got ${JSON.stringify(excerpt)}`);
      return { ok: true };
    },
  },
{
    // classifyUnparseableSalary is the helper that replaced looksLikeMoney as the
    // bug report's salary-health arbiter (see jobQualityChecks.js). It only makes
    // sense to call on a salary the REAL annualizer (parseSalaryToNumeric)
    // couldn't turn into a usable figure — callers gate on `=== 0` first, exactly
    // like the field-quality loop in jobsSnapshot.js does — so every fixture here
    // is checked against parseSalaryToNumeric directly rather than assumed.
    name: 'jobQualityChecks: classifyUnparseableSalary splits unparseable salary causes',
    run: () => {
      // Prose: nothing resembling pay, present but genuinely nothing to extract —
      // not our bug. "401k matching" is the case looksLikeMoney used to get wrong
      // (see the k-suffix regression test above) — worth asserting through the
      // classifier too, since that's the function jobsSnapshot.js actually calls.
      for (const s of ['Competitive salary', 'DOE', '401k matching']) {
        assert(parseSalaryToNumeric(s) === 0, `precondition: "${s}" must be unparseable for this to be a meaningful prose case`);
        assert(classifyUnparseableSalary(s) === 'prose', `classifyUnparseableSalary: "${s}" → prose (nothing to extract, not our bug)`);
      }

      // Money-with-cadence: a fully healthy salary. Never reaches
      // classifyUnparseableSalary in jobsSnapshot.js's real gate (it only calls the
      // classifier when parseSalaryToNumeric returns 0) — asserted here so the
      // "healthy" half of the split is pinned down alongside the unparseable half.
      assert(parseSalaryToNumeric('$22/hour') > 0, 'money-with-cadence: annualizes to a real figure, never reaches the classifier');

      // Money-with-lost-cadence: still reads as an attempt at money (looksLikeMoney)
      // but the annualizer can't recover a usable figure — OUR bug, fixable.
      // Deliberately NOT the two exact strings ('$22.31 - $22.31 / PH', '$20 - $24')
      // another agent is concurrently making parseable at the extractor level —
      // different digits, same shape, so this test doesn't rot when that lands.
      for (const s of ['$18 - $19', '$24.10 - $24.10 / PH', 'USD55 - USD65']) {
        assert(parseSalaryToNumeric(s) === 0, `precondition: "${s}" must be unparseable for this to be a meaningful lost-cadence case`);
        assert(looksLikeMoney(s), `precondition: "${s}" must still look monetary for this to land in the lost-cadence bucket`);
        assert(classifyUnparseableSalary(s) === 'lost-cadence', `classifyUnparseableSalary: "${s}" → lost-cadence (money-shaped, our extractor's bug, fixable)`);
      }
      assert(parseSalaryToNumeric('$18.75 - $19.70 a year') === 0,
        'precondition: implausibly tiny explicit annual pay is rejected by the annualizer');
      assert(classifyUnparseableSalary('$18.75 - $19.70 a year') === 'implausible-annual',
        'implausibly tiny explicit annual pay is distinguished from a missing cadence');

      // Comma-grouped bare numbers ("70,000 - 95,000") and large bare ranges
      // ("38000 - 40000", the real Dice false-alarm) both annualize successfully —
      // they must never reach the unparseable/classifier path at all, regardless
      // of looksLikeMoney's verdict (looksLikeMoney is false for "38000 - 40000",
      // which is exactly the false alarm this fix closes: the old code used
      // looksLikeMoney itself as the health check, so this used to get flagged
      // "salary garbage" despite parsing correctly).
      assert(parseSalaryToNumeric('70,000 - 95,000') > 0, 'comma-grouped bare range parses fine, never reaches the classifier');
      assert(parseSalaryToNumeric('38000 - 40000') > 0, 'Dice false-alarm regression: bare 5-digit range parses fine despite looksLikeMoney being false for it');
      assert(!looksLikeMoney('38000 - 40000'), 'sanity: this is exactly the shape the OLD looksLikeMoney-as-arbiter check used to misflag');

      // Empty/absent: jobsSnapshot.js only enters the present-salary branch when
      // `(j.salary || '').trim()` is truthy, so empty/whitespace-only/absent
      // salaries never reach either parseSalaryToNumeric or the classifier —
      // pin that down directly since it's the gate the real report loop relies on.
      for (const s of ['', '   ', undefined, null]) {
        assert(!(s || '').trim(), `precondition: "${s}" must be treated as absent by the field-quality presence gate`);
        assert(parseSalaryToNumeric(s) === 0, `parseSalaryToNumeric("${s}") is 0 for empty/absent input (never counted as present, so this value is informational only)`);
      }
      return { ok: true };
    },
  },
{
    name: 'shared-profile lock serializes browser launchers (Indeed vs manual scraper)',
    run: async () => {
      // Two launchers must NOT overlap on the shared Chrome profile — the second
      // can't start until the first fully settles (launch→scrape→close).
      const order = [];
      let releaseA;
      const aGate = new Promise(r => { releaseA = r; });
      const p1 = withSharedProfileLock(async () => { order.push('A-start'); await aGate; order.push('A-end'); return 'a'; });
      const p2 = withSharedProfileLock(async () => { order.push('B-start'); return 'b'; });
      // Flush microtasks: A may start, but B must still be queued behind it.
      await new Promise(r => setTimeout(r, 0));
      assert(order.join(',') === 'A-start', `B must not start until A ends — got [${order.join(',')}]`);
      releaseA();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert(r1 === 'a' && r2 === 'b', 'each caller observes its own fn result');
      assert(order.join(',') === 'A-start,A-end,B-start', `B runs strictly after A — got [${order.join(',')}]`);
      // A rejection must NOT wedge the queue — the next acquirer still runs.
      const errMsg = await withSharedProfileLock(async () => { throw new Error('boom'); }).catch(e => e.message);
      const recovered = await withSharedProfileLock(async () => 'recovered');
      assert(errMsg === 'boom' && recovered === 'recovered', 'queue survives a rejected critical section');

      // A Reset/delete can abort a source card while it is queued behind a
      // different browser operation. Its callback must never start (opening a
      // login/window after the card disappeared) and its abandoned queue slot
      // must still let the next live operation acquire normally.
      let releaseHead;
      const headGate = new Promise(resolve => { releaseHead = resolve; });
      const sharedDepthBefore = getSharedProfileLockSnapshot().queueDepth;
      const head = withSharedProfileLock(() => headGate);
      await Promise.resolve();
      const controller = new AbortController();
      let ranAborted = false;
      const queued = withSharedProfileLock(() => { ranAborted = true; }, controller.signal);
      controller.abort();
      let timeoutId;
      const earlyAbort = await Promise.race([
        queued.then(() => 'resolved', error => error?.name),
        new Promise(resolve => { timeoutId = setTimeout(() => resolve('timed-out'), 100); }),
      ]);
      clearTimeout(timeoutId);
      assert(getSharedProfileLockSnapshot().queueDepth === sharedDepthBefore + 2,
        'an early-aborted caller remains in physical FIFO depth until its queued no-op reaches the head');
      const follower = withSharedProfileLock(async () => 'live-follower');
      releaseHead();
      assert(earlyAbort === 'AbortError' && ranAborted === false
        && await head === undefined && await follower === 'live-follower',
      `an aborted queued profile operation never starts and does not wedge its follower — got ${earlyAbort}`);
      assert(getSharedProfileLockSnapshot().queueDepth === sharedDepthBefore,
        'shared FIFO depth returns to baseline after the aborted physical slot settles');
      return { ok: true, order: order.join(',') };
    },
  },
{
    name: 'browser pool: captcha resolve pause holds queued scrapes until released',
    run: async () => {
      const release = pauseBrowserPool('test-captcha-resolve');
      const controller = new AbortController();
      const queued = queueScrape(
        'https://example.com/browser-pool-pause-test',
        '() => []',
        { signal: controller.signal, sourceLabel: 'browser-pool-pause-test', timeoutMs: 1000 },
      ).then(
        () => 'resolved',
        (err) => err?.message || String(err),
      );

      let released = false;
      try {
        await new Promise(r => setTimeout(r, 0));
        let state = getBrowserPoolQueueState();
        assert(state.paused, 'queue is paused while captcha resolve owns the shared profile');
        assert(state.pauseDepth >= 1, `pause depth recorded (got ${state.pauseDepth})`);
        assert(state.pauseReasons.includes('test-captcha-resolve'), `pause reason recorded (${state.pauseReasons.join(',')})`);
        assert(state.queued >= 1, `scrape stays queued while paused (queued=${state.queued})`);
        assert(state.active === 0, `paused scrape must not become active (active=${state.active})`);

        controller.abort();
        const result = await queued;
        assert(result === 'Aborted', `queued scrape aborts cleanly while paused (got ${result})`);

        release();
        released = true;
        state = getBrowserPoolQueueState();
        assert(!state.paused, 'queue resumes after the captcha resolve pause is released');
        return { ok: true };
      } finally {
        controller.abort();
        await queued.catch(() => {});
        if (!released) release();
      }
    },
  },
{
    name: 'browser pool: queueScrape dedup keys on signal identity, not just url+extractor',
    run: async () => {
      const release = pauseBrowserPool('test-dedup-signal');
      const controllerA = new AbortController();
      const controllerB = new AbortController();
      const url = 'https://example.com/browser-pool-dedup-test';
      const extractor = '() => []';
      let taskA, taskB, taskC;
      try {
        // Two independent callers targeting the identical url+extractor, but
        // with DIFFERENT AbortSignals — must NOT be coupled: each gets its
        // own queue entry, and aborting one must not affect the other.
        taskA = queueScrape(url, extractor, { signal: controllerA.signal, sourceLabel: 'dedup-test', timeoutMs: 1000 })
          .then(() => 'resolved', (err) => err?.message || String(err));
        taskB = queueScrape(url, extractor, { signal: controllerB.signal, sourceLabel: 'dedup-test', timeoutMs: 1000 })
          .then(() => 'resolved', (err) => err?.message || String(err));
        // A third call sharing controllerA's signal (and every other field)
        // SHOULD dedupe with taskA — same-signal callers are the case this
        // cache exists to optimize (e.g. every task in one scrapeMultiple()
        // batch shares one signal).
        const taskARepeat = queueScrape(url, extractor, { signal: controllerA.signal, sourceLabel: 'dedup-test', timeoutMs: 1000 });
        taskC = taskARepeat.then(() => 'resolved', (err) => err?.message || String(err));

        await new Promise(r => setTimeout(r, 0));
        const state = getBrowserPoolQueueState();
        // 2 distinct queue entries (A/B), not 1 — proves signal identity is part of the key.
        assert(state.queued === 2, `two independent signals → two distinct queue entries (got ${state.queued})`);

        controllerA.abort();
        const resultA = await taskA;
        assert(resultA === 'Aborted', `taskA aborts on its own signal (got ${resultA})`);
        const resultC = await taskC;
        assert(resultC === 'Aborted', `the same-signal repeat call also aborts (proves it deduped onto taskA, got ${resultC})`);

        // taskB must be UNAFFECTED by controllerA's abort — this is the actual bug:
        // before the fix, aborting the "leader" caller's signal would reject
        // every deduped caller, even ones (like B) that never asked to cancel.
        const stillPending = await Promise.race([
          taskB.then(() => 'settled'),
          new Promise(r => setTimeout(() => r('still-pending'), 20)),
        ]);
        assert(stillPending === 'still-pending', 'taskB (different signal) must still be pending after controllerA aborted — not coupled to it');

        controllerB.abort();
        const resultB = await taskB;
        assert(resultB === 'Aborted', `taskB aborts independently on its own signal (got ${resultB})`);

        return { ok: true };
      } finally {
        controllerA.abort();
        controllerB.abort();
        await Promise.allSettled([taskA, taskB, taskC].filter(Boolean));
        release();
      }
    },
  },
{
    // Regression test for the "Scrape timed out after Nms" bug: an anti-bot
    // reload loop can leave page.content() hanging forever (it never resolves
    // NOR rejects), and the bare `.catch(() => '')` browserPool used to call it
    // with only guards a rejection — so a stuck page silently burned the WHOLE
    // remaining scrape budget before the outer hard timeout fired, mislabeling
    // a page.content() hang as an opaque scrape-timeout instead of letting the
    // caller reach its normal empty/blocked classification. readPageContentBounded
    // fixes this with a Promise.race against a clamped deadline.
    name: 'readPageContentBounded: bounds a hung page.content() instead of waiting forever, passes through real results/errors',
    run: async () => {
      const fastPage = { content: async () => '<html>ok</html>' };
      const fast = await readPageContentBounded(fastPage, 5000);
      assert(fast === '<html>ok</html>', `a fast, resolving page.content() passes through unchanged (got ${JSON.stringify(fast)})`);

      const rejectingPage = { content: async () => { throw new Error('Protocol error'); } };
      const rejected = await readPageContentBounded(rejectingPage, 5000);
      assert(rejected === '', `a rejecting page.content() falls back to '' (got ${JSON.stringify(rejected)})`);

      // Simulates the reload-loop hang: content() never settles either way.
      const hungPage = { content: () => new Promise(() => {}) };
      const start = Date.now();
      const hungResult = await readPageContentBounded(hungPage, 50);
      const elapsed = Date.now() - start;
      assert(hungResult === '', `a hung page.content() falls back to '' instead of propagating undefined/hanging (got ${JSON.stringify(hungResult)})`);
      // The 1000ms floor (Math.max(1000, maxMs)) is a deliberate safety floor
      // against a 0/negative deadline — assert it bounds the wait, not that it
      // honors the requested 50ms exactly.
      assert(elapsed < 2000, `a hung page.content() must resolve within the bounded floor, not hang indefinitely (elapsed=${elapsed}ms)`);
      return { ok: true, elapsed };
    },
  },
{
    name: 'job run staging: per-page ledger + resumable detection + cleanup',
    run: async () => {
      const dir = path.join(os.tmpdir(), `ic-jobstaging-${process.pid}`);
      fs.mkdirSync(dir, { recursive: true });
      const canvas = path.join(dir, 'test-canvas.json');
      const T0 = 1_000_000;   // fixed clock (test runner forbids Date.now())
      try {
        await startRun(canvas, { runId: 'r1', startedAt: T0, queries: ['swe'], canonicalLocation: 'Toronto, Ontario, Canada', sourceIds: ['indeed', 'google'] });
        await recordSourcePage(canvas, { sourceId: 'indeed', query: 'swe', page: 0, jobs: [{ title: 'A' }, { title: 'B' }], now: T0 + 1 });
        await recordSourcePage(canvas, { sourceId: 'indeed', query: 'swe', page: 1, jobs: [{ title: 'C' }], now: T0 + 2 });
        await markSourceStatus(canvas, 'indeed', 'done', T0 + 3);

        const staged = await readStagedJobs(canvas);
        assert(staged.length === 3 && staged[0].job.title === 'A' && staged[2].page === 1, `staged rows recovered (${staged.length})`);

        // recent + incomplete (stage still 'searching') → resumable, with ledger
        const st = await readRunState(canvas, T0 + 100);
        assert(st && st.incomplete && st.resumable, 'recent incomplete run is resumable');
        assert(st.manifest.sources.indeed.status === 'done', 'indeed marked done');
        assert(st.manifest.sources.indeed.queries.swe.lastPage === 1, 'indeed lastPage ledger = 1');
        assert(st.manifest.inputs.canonicalLocation === 'Toronto, Ontario, Canada', 'resume manifest binds staged jobs to the exact canonical location');
        assert(st.stagedJobs.length === 3, 'run state carries staged jobs');

        // older than the 24h window → still incomplete but NOT auto-resumable
        const stale = await readRunState(canvas, T0 + RESUMABLE_MAX_AGE_MS + 5);
        assert(stale.incomplete && !stale.resumable, 'stale run is not auto-resumable');

        // 'gathered' (search done, scoring still owed) stays resumable — a
        // manifest on disk IS an unfinished run; completion = sidecar DELETION.
        await setStage(canvas, 'gathered', T0 + 200);
        const gathered = await readRunState(canvas, T0 + 300);
        assert(gathered && gathered.incomplete && gathered.resumable && gathered.manifest.stage === 'gathered',
          'gathered-stage run is still resumable (scoring not finished)');
        await clearRun(canvas);
        assert((await readRunState(canvas, T0 + 400)) === null, 'cleared run → null state (the completion signal)');

        return { ok: true, staged: staged.length };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
{
    name: 'job run staging: stale completion cannot clear a newer run',
    run: async () => {
      const dir = path.join(os.tmpdir(), `ic-jobstaging-cas-${process.pid}`);
      fs.mkdirSync(dir, { recursive: true });
      const canvas = path.join(dir, 'test-canvas.json');
      const T0 = 1_500_000;
      try {
        await startRun(canvas, { runId: 'old', startedAt: T0, queries: ['old'], sourceIds: ['indeed'] });
        await startRun(canvas, { runId: 'new', startedAt: T0 + 1, queries: ['new'], sourceIds: ['indeed'] });
        const staleCleared = await clearRun(canvas, { expectedRunId: 'old' });
        const afterStale = await readRunState(canvas, T0 + 2);
        assert(staleCleared === false && afterStale?.manifest?.runId === 'new',
          'a late completion from an older run preserves the newer manifest and staging');
        const currentCleared = await clearRun(canvas, { expectedRunId: 'new' });
        assert(currentCleared === true && await readRunState(canvas, T0 + 3) === null,
          'the matching run token clears its own sidecars');
        return { ok: true };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
{
    // A cancelled browser/API task can settle after the renderer has already
    // begun a replacement scan on the same canvas. The staging file is
    // append-only, so checking only when the manifest is written is too late:
    // predecessor rows would already pollute the successor's resumable run.
    name: 'job run staging: late predecessor writes cannot contaminate a replacement run',
    run: async () => {
      const dir = path.join(os.tmpdir(), `ic-jobstaging-fence-${process.pid}`);
      fs.mkdirSync(dir, { recursive: true });
      const canvas = path.join(dir, 'test-canvas.json');
      const T0 = 1_750_000;
      try {
        await startRun(canvas, { runId: 'old', startedAt: T0, queries: ['old'], sourceIds: ['indeed'] });
        await recordSourcePage(canvas, {
          sourceId: 'indeed', query: 'old', page: 0, jobs: [{ title: 'old-before-cancel' }],
          now: T0 + 1, expectedRunId: 'old',
        });
        await startRun(canvas, { runId: 'new', startedAt: T0 + 2, queries: ['new'], sourceIds: ['indeed'] });

        const [latePage, lateStatus, lateStage] = await Promise.all([
          recordSourcePage(canvas, {
            sourceId: 'indeed', query: 'old', page: 1, jobs: [{ title: 'old-late' }],
            now: T0 + 3, expectedRunId: 'old',
          }),
          markSourceStatus(canvas, 'indeed', 'done', T0 + 4, { expectedRunId: 'old' }),
          setStage(canvas, 'gathered', T0 + 5, { expectedRunId: 'old' }),
        ]);
        assert(latePage === false && lateStatus === false && lateStage === false,
          'every late predecessor write is rejected by the replacement run token');

        const state = await readRunState(canvas, T0 + 6);
        assert(state?.manifest?.runId === 'new' && state.manifest.stage === 'searching',
          'predecessor cannot advance the replacement manifest');
        assert(state.manifest.sources.indeed.status === 'pending',
          'predecessor cannot mark a replacement source done');
        assert(state.stagedJobs.length === 0,
          'predecessor cannot append a row to replacement staging');

        const currentPage = await recordSourcePage(canvas, {
          sourceId: 'indeed', query: 'new', page: 0, jobs: [{ title: 'new-current' }],
          now: T0 + 7, expectedRunId: 'new',
        });
        assert(currentPage === true && (await readStagedJobs(canvas))[0]?.job?.title === 'new-current',
          'the replacement run can still stage its own page');
        return { ok: true };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
{
    // Regression: the per-source completion loop in jobs.js fires one
    // markSourceStatus per source WITHOUT awaiting — all concurrent. Before the
    // per-path mutex + unique tmp name, every write shared `<manifest>.<pid>.tmp`
    // so the first rename() won and the rest hit ENOENT (lost write), and stale
    // read-modify-write clobbered every source's status but the last. Fire many
    // concurrent writers and assert ALL land and `stage` is not reverted.
    name: 'job run staging: concurrent writers do not clobber or ENOENT',
    run: async () => {
      const dir = path.join(os.tmpdir(), `ic-jobstaging-conc-${process.pid}`);
      fs.mkdirSync(dir, { recursive: true });
      const canvas = path.join(dir, 'test-canvas.json');
      const T0 = 2_000_000;
      const sources = ['indeed', 'google', 'linkedin', 'remoteok', 'dice', 'glassdoor', 'ziprecruiter', 'weworkremotely', 'usajobs'];
      try {
        await startRun(canvas, { runId: 'rc', startedAt: T0, queries: ['swe'], sourceIds: sources });
        // All concurrent, no inter-await — exactly the jobs.js completion loop.
        await Promise.all([
          ...sources.map((s, i) => markSourceStatus(canvas, s, 'done', T0 + i + 1)),
          setStage(canvas, 'gathered', T0 + 100), // races the status writes
        ]);
        const st = await readRunState(canvas, T0 + 200);
        assert(st && st.manifest, 'manifest survived concurrent writes');
        const missing = sources.filter(s => st.manifest.sources[s]?.status !== 'done');
        assert(missing.length === 0, `every source persisted 'done' (missing: ${missing.join(',') || 'none'})`);
        assert(st.manifest.stage === 'gathered', `stage not reverted by a stale write (got '${st.manifest.stage}')`);
        return { ok: true, sources: sources.length };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  },
{
    // Regression: resume start page was min(lastPage)+1 over the RECORDED
    // queries only — a query that crashed before flushing its first page had no
    // ledger entry, and since buildJobTasks applies ONE start page to EVERY
    // query of the source, that query's early pages were silently skipped.
    name: 'computeResumeStartPagesByQuery: only an unrecorded query restarts at page 1',
    run: () => {
      const perQuery = computeResumeStartPagesByQuery({
        queries: { qa: { lastPage: 3 }, qb: { lastPage: 1 } },
      }, ['qa', 'qb', 'qc']);
      assert(JSON.stringify(perQuery) === JSON.stringify([
        { startPage: 4, durable: true, terminal: false }, { startPage: 2, durable: true, terminal: false }, { startPage: 1, durable: false, terminal: false },
      ]), 'each query gets its own index-aligned next-page cursor and only an unrecorded query restarts at page 1');
      const duplicateLegacy = computeResumeStartPagesByQuery({ queries: { duplicate: { lastPage: 4 } } }, ['duplicate', 'duplicate']);
      assert(JSON.stringify(duplicateLegacy) === JSON.stringify([
        { startPage: 1, durable: false, terminal: false }, { startPage: 1, durable: false, terminal: false },
      ]), 'a legacy text-keyed cursor must not skip either ambiguous duplicate query slot');
      const duplicateIndexed = computeResumeStartPagesByQuery({ queries: { '#0': { lastPage: 4 }, '#1': { lastPage: 1 } } }, ['duplicate', 'duplicate']);
      assert(JSON.stringify(duplicateIndexed) === JSON.stringify([
        { startPage: 5, durable: true, terminal: false }, { startPage: 2, durable: true, terminal: false },
      ]), 'indexed cursors preserve distinct resume positions for duplicate query text');
      const terminalSibling = computeResumeStartPagesByQuery({ queries: { '#0': { lastPage: 3, terminal: true }, '#1': { lastPage: 1 } } }, ['first', 'second']);
      assert(terminalSibling[0]?.terminal === true && terminalSibling[1]?.terminal === false,
        'a completed query has a durable terminal marker independent of an interrupted sibling cursor');
      return { ok: true };
    },
  },
{
    name: 'jobs history: Google-for-Jobs keeps htidocid so distinct shared-path listings remain distinct',
    run: () => {
      const a = dedupKeysFor({
        url: 'https://www.google.com/search?htidocid=ABC123&foo=session-a',
      });
      const same = dedupKeysFor({
        url: 'https://google.com/search?foo=session-b&htidocid=ABC123',
      });
      const different = dedupKeysFor({
        url: 'https://google.com/search?htidocid=DEF456',
      });
      assert(a.includes('u:https://google.com/search?htidocid=ABC123') && a.some(k => same.includes(k)),
        'same Google listing ignores session params but retains stable htidocid');
      assert(!a.some(k => dedupKeysFor({ url: 'https://google.com/search?htidocid=abc123' }).includes(k)),
        'Google htidocid stays case-sensitive because it is opaque/base64-like');
      assert(!a.some(k => different.includes(k)),
        'different Google htidocid values never collapse through the shared /search path');
      const replayGoogleA = dedupKeysFor({
        url: 'https://www.google.com/search?ibp=htl;jobs&q=Retail+Sales+Associate+Canada+jobs&htidocid=nWUdn9oqgrfIvDvYAAAAAA%3D%3D&hl=en-CA',
      });
      const replayGoogleB = dedupKeysFor({
        url: 'https://www.google.com/search?ibp=htl;jobs&q=Customer+Service+Associate+Canada+jobs&htidocid=ZMarQLnfvtRm5rkhAAAAAA%3D%3D&hl=en-CA',
      });
      assert(!replayGoogleA.some(key => replayGoogleB.includes(key)),
        'replayed Google cards with distinct htidocid values remain distinct');
      const indeedA = dedupKeysFor({ url: 'https://ca.indeed.com/rc/clk?jk=abc123&bb=xyz' });
      const indeedB = dedupKeysFor({ url: 'https://ca.indeed.com/rc/clk?jk=abc123&bb=OTHER' });
      assert(indeedA.length === 1 && indeedA[0] === indeedB[0], 'Indeed redirect stubs key only on jk, never session parameters');
      assert(!dedupKeysFor({ url: 'https://ca.indeed.com/rc/clk?bb=xyz' }).some(key => key.startsWith('u:')),
        'Indeed redirect stubs without jk do not produce a misleading URL key');
      const glassdoorA = dedupKeysFor({ url: 'https://www.glassdoor.ca/job-listing/first-role-JV_IC123.htm?jl=111' });
      const glassdoorB = dedupKeysFor({ url: 'https://www.glassdoor.ca/job-listing/second-role-JV_IC123.htm?jl=222' });
      assert(glassdoorA.length === 1 && glassdoorB.length === 1 && glassdoorA[0] !== glassdoorB[0]
        && !glassdoorA[0].includes('jl=') && !glassdoorB[0].includes('jl='),
      'different Glassdoor listing paths stay distinct; jl is never elevated over the path identity');
      return { ok: true };
    },
  },
{
    name: 'jobs history: newline-safe writes round-trip and do not re-append on the next run',
    run: async () => {
      const base = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ic-jobs-history-'));
      const canvasPath = path.join(base, 'job-search.json');
      const jobs = [
        { source: 'glassdoor', company: 'Marshalls\n3.4', title: 'Retail Associate', location: 'Toronto, ON', url: 'https://www.glassdoor.ca/job-listing/retail-associate-JV_IC1.htm' },
        { source: 'indeed', company: 'Acme', title: 'Support Specialist', location: 'Toronto, ON', url: 'https://ca.indeed.com/rc/clk?jk=history-abc' },
        { source: 'indeed', company: 'Acme Hotels', title: 'Front Desk Agent', location: 'Toronto, ON', url: 'https://ca.indeed.com/rc/clk?jk=front-desk-a' },
        { source: 'indeed', company: 'Acme Hotels', title: 'Front Desk Agent', location: 'Toronto, ON', url: 'https://ca.indeed.com/rc/clk?jk=front-desk-b' },
      ];
      try {
        const first = await appendJobsHistory(canvasPath, jobs);
        const readBack = await loadJobsHistory(canvasPath);
        const second = await appendJobsHistory(canvasPath, jobs);
        assert(first.written === jobs.length, `first history write persists all jobs, got ${first.written}`);
        assert(readBack.length === jobs.length && readBack[0].company === 'Marshalls 3.4',
          `newlines collapse inside one recoverable CSV row, got ${JSON.stringify(readBack)}`);
        assert(second.written === 0, `already-written rows must not append forever, got ${second.written}`);
        const freshSameTuple = dedupAgainstHistory([
          { source: 'indeed', company: 'Acme Hotels', title: 'Front Desk Agent', location: 'Toronto, ON', url: 'https://ca.indeed.com/rc/clk?jk=front-desk-c' },
        ], readBack);
        assert(freshSameTuple.kept.length === 1,
          'history identity: a new stable URL survives despite an existing same-title/company/location requisition');
        return { ok: true, written: first.written };
      } finally {
        await fs.promises.rm(base, { recursive: true, force: true });
      }
    },
  },
{
    name: 'visitCanvasNodes: depth-first walk descends into grouped sub-canvases; non-array is a no-op',
    run: () => {
      const seen = [];
      visitCanvasNodes([
        { id: 'a', type: 'jobhub' },
        {
          id: 'g', type: 'group',
          data: { canvasData: { nodes: [
            { id: 'b', type: 'jobcard' },
            { id: 'g2', type: 'group', data: { canvasData: { nodes: [{ id: 'c', type: 'jobhub' }] } } },
          ] } },
        },
      ], (n) => seen.push(n.id));
      assert(seen.join(',') === 'a,g,b,g2,c', `visits every node depth-first incl. nested (got ${seen.join(',')})`);
      let calls = 0;
      visitCanvasNodes(null, () => { calls += 1; });
      visitCanvasNodes(undefined, () => { calls += 1; });
      visitCanvasNodes([null, undefined], () => { calls += 1; });
      assert(calls === 0, 'non-array input and null entries are skipped without calling fn');
      return { ok: true };
    },
  },
];
