# Coordinators in parallel, one scrape per platform site (2026-12-10)

Owner request (2026-12-10):
- Every Job Search Coordinator runs at the same time as the others. Today they run one after another.
- The only rule: at most one scrape of a job platform at a time, across the whole app. If Coordinator A has finished Indeed but is still scraping other sites, Coordinator B may start its own Indeed scrape.
- A platform is a unique site (base URL), so `www.indeed.com` and `ca.indeed.com` (indeed.ca) are different platforms and may scrape at the same time. The owner believes their rate limits are separate. That has to be measured before it is relied on (see "Live test").

This builds on `docs/parallel-browser-scrape-design.md` (phases 1–2: per-source scraper state; Indeed in its own Chrome folder). Phase 3 there (a folder per platform) becomes part of this work, because the trio (Google, ZipRecruiter, Glassdoor) of two Coordinators can never overlap while they share one Chrome folder.

## What serializes Coordinators today

1. **Renderer lane.** Every Coordinator Run and Resume holds the app-wide `'job-search'` lane from admission until `searchJobs` and `settleSearch` return (`useCoordinatorRun.js`). Coordinator B waits for A's entire scrape.
2. **Main-process browser phase.** `withFreshManualScraperTelemetry(runBrowserSourcesInOrder)` holds the shared-profile lock around the whole browser phase of a run, Indeed branch included. Even without the lane, B's Indeed would wait for A's Glassdoor.
3. **One Chrome folder for the trio**, and one for every Indeed host. Chrome OS-locks a folder per process.
4. **Run-start resets of process-global state** (`resetManualScraperTelemetry`, `resetManualScraperDiagnostics`, `resetManualSolveTracking`) are correct only while runs cannot overlap.

## Design

### Site keys
A scrape slot is identified by `<sourceId>@<host>`, the host of the URL the scrape actually opens:
- Indeed: `indeed@www.indeed.com`, `indeed@ca.indeed.com`, … (`indeedHostForLocation`, chosen per query).
- Glassdoor: `glassdoor@*` by default for both `www.glassdoor.com` and `www.glassdoor.ca` (see below); per host (`buildWhere().glassdoorHost`) only under `INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1`.
- ZipRecruiter, Google, LinkedIn, Dice, USAJobs, RemoteOK, WeWorkRemotely: one host each.

`rateLimiter.getCanonicalDomain` is NOT used: it merges `ca.indeed.com` into `indeed.com`.

### Main process: a slot per site, a Chrome folder per site
- `shared/electron/ipc/scrapeSlots.js`: `withScrapeSlot(key, fn, signal, label)` — one FIFO lock per key, run inline in the caller's async chain (so per-request telemetry context is kept). Snapshot for the bug report: holder label, node, run, waiting list.
- Browser folders: one per browser site. The default host of each platform keeps a plain id (`indeed`, `google`, `ziprecruiter`, `glassdoor`); another host gets `<platform>@<host>` (e.g. `indeed@ca.indeed.com`). Each is seeded once from its platform's default folder if that exists, else from `browser-data`, the way `browser-data-indeed` is seeded today. Every folder has its own FIFO lock and reservation slot. `shared` stays for everything else (LinkedIn enrichment, official-posting render, liveness probes, marketplace, Dice key harvest).
- The browser phase of a run becomes one branch per (platform, host) group. Each branch takes its site slot, then its folder lock, then scrapes. Branches run concurrently with sibling abort, like today's Indeed ∥ trio. `INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES=1` keeps running them one after another.
- HTTP sources take their site slot too, so two Coordinators never walk LinkedIn guest or Dice at once (both rate-limit by request rate from one IP). RemoteOK/WeWorkRemotely feeds are cheap but follow the same rule for consistency.
- LinkedIn enrichment takes the `linkedin@www.linkedin.com` slot as well as the shared lock, so it never overlaps another Coordinator's LinkedIn walk.
- Lock order, everywhere: site slot → `shared` folder → platform folders in `BROWSER_SCRAPE_ORDER` → regional folders sorted. `withAllProfileLocks` takes every folder in that order.

### Run-scoped state
Every scrape call runs inside `runInScrapeCall({ runId, nodeId, sourceId, hostKey })`, Indeed included. Per-source slots, pace, pinned origins, manual-solve marks, challenge-loop memory, console/network buffers and `googleApplyCapture` are keyed by run and site. A run's start clears only its own entries. Flat fields become views of the newest live slot, for old readers.

### Renderer
- A Coordinator keeps the `'job-search'` lane only for admission, cooldown planning, the login preflight and member preparation (which may open a manual AI hand-off; those stay one at a time). It releases the lane right after it commits `searching`, before `searchJobs`. Resume releases it before `searchJobs` too.
- Source-card Solve lanes are keyed by site (`job-source:<sourceId>@<host>`; every Indeed host shares `job-source:indeed@*`), so two Coordinators' Solves of different sites no longer wait on each other or on another Coordinator's whole run.
- A source waiting for a site held by another Coordinator shows "Waiting for <site> — in use by another Coordinator".

Renderer as built (2026-12-10):
- `useCoordinatorRun.js`: `releaseLaneForScrape(lease, 'run' | 'resume')` right after the `searching` commit, before `searchJobs`; the `finally` release stays (a second release is a no-op). `admissionRef` and the run guard stay set until the `finally`, so one Coordinator still never runs twice. Member preparation stays inside the lane, so two Coordinators that share a Job Search never prepare it at once. Quit reaches every Coordinator through `pauseForQuit` (each Coordinator node is a quit owner), lane or not. `stop()` takes the "stopped while queued" shortcut only when the Coordinator's own run turn was queued (`hubState: 'queued'`); a source card's Solve waiting in a site lane under the Coordinator's id is cancelled and the run is still paused through `pauseJobRunAndCancel`. A quit (`cause: 'app-quit'`) keeps a paused `sources-ready` run as it was, like the saved-workflow quit patch (review fix: a waiting Solve made quit overwrite the paused run with `done`/`empty` and skip the main-process pause).
- Site lanes live in `shared/src/utils/jobSourceSite.js` (`jobSourceSiteHost`, `jobSourceSiteKey`, `jobSourceSolveLane`). The host is the card's blocked URL when it is on the platform's own site (any country), else the platform default (`www.indeed.com`, …). Only a search host counts: the bare domain, `www.`, or a two-letter country label (`ca.indeed.com`); a sign-in, mobile or tracking host of the same platform (`secure.indeed.com`, `m.indeed.com`, `accounts.google.com`) never decides the lane (review fix: a blocked Indeed login used to get its own `indeed@secure.indeed.com` lane and so never waited behind another Coordinator's `www` Solve). A `siteWait` carried on a finished, failed or skipped source is ignored.
- Deviation: only a **Coordinator's** source card uses the site lane. A plain Job Search card's Solve keeps `'job-search'` (Indeed: `'job-search-indeed'`), because its result can continue straight into that Search's scoring, which may open a manual AI hand-off under the Solve's lease. A Coordinator's Solve runs no AI (its listings go to the Board), so it needs no `'job-search'` step.
- Auto-Solve has one lane per site (`autoSolveLaneForSource(sourceId, url)` → `<sourceId>@<host>`, Indeed always `indeed@*`), fixed per drive from each source's blocked URL. Trio sources that still share one browser folder are pressed together and take turns in main.
- The startup description recovery (`useWorkspaceStartupRecovery.js`) stays on `'job-search'`: an Indeed description retry picks its host per listing, so no single site lane fits it.
- The renderer cannot read `INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS`, so it always uses one Indeed lane (`jobSourceSiteKey('indeed', …)` → `indeed@*`; the Solve lane is `job-source:indeed@*`, site "Indeed"). That mirrors main's default, which folds every Indeed host into one slot (`indeed@*`) and one folder (`indeed`): a second Coordinator's Indeed Solve on any country site waits in the renderer and its card reads "Waiting for Indeed — another Solve is using it (N)" (review fix: per-host renderer lanes let www and ca Solves start together and then wait unexplained in main on the shared slot or folder lock). With the setting on, this only makes Indeed Solves take turns in the renderer more than needed, which is safe.
- Progress contract the renderer reads for a site wait: a `job-source-progress` beat with `status: 'queued'` (or any status carrying `siteWait`), `detail: 'Waiting for <host> — in use by another Coordinator'`, optional `siteWait: { site: '<host>' }`. `siteWait` is not sticky: the next beat without it ends the wait. The card shows it as in flight (spinner, "Waiting for <host>"), never as an error; the Coordinator's line names the waited-for sites; a Stop clears `queued` cards like `searching` ones.

## Live test: are www.indeed.com and ca.indeed.com limited separately?
Before two Indeed hosts are allowed to scrape at once, measure it:
1. Baseline: walk N result pages on `www.indeed.com` alone at the app's pacing; record challenges/403/429 per page.
2. Same on `ca.indeed.com` alone.
3. Both at once, same pacing, separate folders, same IP.
If the paired run's challenge/429 rate per host is no worse than each baseline, the limits are separate. If it rises, the hosts share a budget (IP or Cloudflare account level) and Indeed hosts must share one slot. The result and the raw counts go into `docs/ai-test-runs.md`-style journal: `docs/indeed-regional-rate-limit-test.md`.

**Changed after the test (2026-12-10):** every Indeed host shares one slot (`indeed@*`) and the one `indeed` folder by default, because the country sites share one Cloudflare zone (`docs/indeed-regional-rate-limit-test.md`). `INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1` gives each Indeed host its own slot and folder, which is the per-host design described here. **Glassdoor too (owner decision, 2026-12-10):** Glassdoor .com and .ca are separate domains with separate cookies, but a `www.glassdoor.com` search from a Canadian connection is redirected to `www.glassdoor.ca` (`manualScraper.js` records it). So a .com walk and a .ca walk at once would be two scrapes of `www.glassdoor.ca` from one IP. By default every Glassdoor host shares one slot (`glassdoor@*`) and the one `glassdoor` folder, and one run's Glassdoor tasks are one walk (`groupTasksByHost` returns one group), so the walk's own block handling covers both hosts. `INFINITE_CANVAS_GLASSDOOR_HOSTS_SEPARATE_SLOTS=1` restores a slot, folder and walk per host. The renderer's Solve and Auto-Solve lane is `glassdoor@*` ("Glassdoor") either way. ZipRecruiter and Google search one host (`www.ziprecruiter.com`, `www.google.com`) for every country, so they were always one slot each.

## Risks still to watch live
- Copied sessions: Google sign-in and Indeed PPID copied into new folders (same risk Indeed phase 2 took).
- Several headed Chromes at once: memory, focus stealing during a person's challenge.
- One 4 GB Electron heap shared by every run in the main process.

## Build status

### Stage 1 — a browser folder per site (built 2026-12-10, not run live)
- `shared/electron/ipc/platformProfileIds.js` (new, dependency-free): ids `shared`, `indeed`, `ziprecruiter`, `google`, `glassdoor`, and `<platform>@<host>` for a non-default host. Folder names `browser-data`, `browser-data-<id>`, `browser-data-<platform>-<host>`. `profileIdForSite(sourceId, urlOrHost)`, `sortProfileIdsForLocking` (the one lock order), labels, folder-name parsing. A `<platform>@<default host>` id (also without `www.`) is the plain id. A host must carry the platform's name as one of its labels, so a stray host never names a folder.
- `platformProfiles.js`: one FIFO lock per id, created on demand; `withProfileLocks(ids)`; `withAllProfileLocks` takes every fixed id plus every regional folder that is on disk, locked or reserved. `ensurePlatformProfile(id)` seeds any platform or regional folder; the source is chosen by `chooseSeedSourceProfileId`.
- `stealthBrowser.js`: `platformProfileDirPath`, reservations, tab-restore ownership (`ownedProfileIdForDir`) and `clearBrowserSession` are generic. The clear reserves and deletes every app folder, interrupted seeding copies included.
- Callers have not been switched over yet. `profileIdForPlatform` still maps everything except Indeed to `shared`. Later stages move callers to `profileIdForSite`.

Deviations from the text above, and why:
- **Seeding takes its source folder's lock, not always the shared lock.** A regional folder is copied from its platform's folder, so that folder must be quiet while it is copied. This is the one place a lock may be taken out of order (the caller may already hold a later folder's lock). The wait is bounded at 5 s and ends in `profile-seed-busy`, never a deadlock. A consequence for the next stages: while another Coordinator's `www.indeed.com` scrape holds the Indeed folder, a first `ca.indeed.com` seed answers busy. Seed regional folders before a long hold starts, or treat busy as "retry".
- **Reset Indeed session also removes the regional Indeed folders** (reserving them first; a reserved one blocks the reset). They are copies of the Indeed folder and are re-seeded from the reset folder on next use, instead of opening a Chrome on each. The reset handler holds every Indeed folder's lock (`withProfileLocks(listIndeedProfileIds())`, in lock order), not only the default one, so a regional scrape that holds its folder's lock but has not reserved it yet never has the folder deleted under it (review fix).
- **A seed re-checks its source once the source lock is granted** (review fix). The source is picked before the lock wait; if a platform folder was cleared meanwhile, the seed answers `profile-seed-busy` instead of copying a missing folder and marking the copy as done.

### Stage 2 — one scrape per site in main (built 2026-12-10, not run live)
- `apps/job-search/electron/ipc/jobs/searchHandlers.js` `runBrowserSourcesInOrder`: the single shared-folder hold around the browser phase is gone. Each source is a branch; Indeed is split per host (`groupIndeedPlanByHost`, host from `indeedHostForLocation` of each query's own location), Glassdoor per URL host (`groupTasksByHost`), ZipRecruiter and Google have one group. Each group goes through `createSiteGroupRunner` (`browserSiteGroups.js`): site slot (`withScrapeSlot(scrapeSlotKey(source, host))`) → `ensurePlatformProfileWaiting` (seed, waiting for the seed source's lock if busy, before any folder lock) → `withProfileLock(profileIdForSite)` → scrape. Groups and branches run with `Promise.allSettled` and sibling abort; the sequential setting runs them one by one in `BROWSER_SCRAPE_ORDER`. A split source reports one terminal card event after all its hosts (`emitManualSourceTerminal`, `mergeIndeedHostResults`). Post-gather totals add up across a source's host results (`providerGathered`, `executedQueries`, `revealOutcomes`).
- Indeed runs inside `runInScrapeCall({ runId, nodeId, sourceId: 'indeed', hostKey })` and takes its folder as a trailing `profileId` argument of `fetchIndeedListingsBrowser`. `scrapeManualSources` takes `runId`/`nodeId`/`hostKey`/`profileId`/`userDataDir`, reserves a platform folder for the call and closes the shared stealth singleton only when it scrapes the shared folder.
- HTTP sources (`fetchHttpSources`) fetch under their site slot (`httpSourceSlotKey`; Dice has one key for API and details). LinkedIn enrichment (`enrichLinkedInDescriptionsLocked`) takes the LinkedIn slot, then the shared lock. A source that waits emits `siteWaitProgress` (status `queued`, `siteWait`) and a `searching` beat when granted.
- Run-scoped state: `scrapeScopeKey` (`<runId>|<sourceId>@<host>`) keys per-source slots, pace, pinned origins, challenge-loop memory; console/network rows are stamped with run and node; manual-solve marks are per run (`scrapeVerification.js`); `googleApplyCapture` lives on the call. `withFreshManualScraperTelemetry` takes no lock: `beginManualScraperRun` clears only that run's entries, a full reset only when no other run is live; the last 4 ended runs are retained.
- Glassdoor's panel budget (`walkRules.js` `recentPanelRequestsBySource`) stays shared per sourceId across hosts and runs until measured.
- Tests: `scripts/tests/coordinator-parallel-dispatch.js` (same host serializes with a wait beat, different hosts and Indeed ∥ Glassdoor overlap, sequential order, stop while waiting, sibling abort, per-run state); pinned source checks updated in `indeed-own-profile.js`, `job-diagnostics.js`, `fixtures-canvas.js`, `job-source-health.js`, `page-title-screen.js`, `bugreport-2026-11-24-fixes.js`.

Deviations, and why:
- **Only the search scrape moved to per-site folders.** ZipRecruiter, Google and Glassdoor now scrape in their own folders (seeded from the shared folder), but logins, Solve windows and captcha flows (`recoveryHandlers`, accounts, auth windows) still open the shared folder. Until a later stage moves them, a sign-in done in a Solve window reaches the platform folder only by a fresh seed. This is the biggest open risk of Stage 2.
- **The Indeed description retry stays on `browser-data-indeed`** unless its caller names a folder (`runtime.profileId`); its callers are Solve/recovery flows that pick a host per listing.
- **The wait text names the holder's kind** ("another Coordinator", "another Job Search", "another site of this run", else "another run"), not always "another Coordinator", because a plain Job Search run is also a holder and an unknown holder is not guessed.
- **A run start does the old full diagnostics reset when no other run is live**, so the one-run case keeps today's clean trail.

Review fixes (Stage 2 review, 2026-12-10):
- **Dice's detail read holds the Dice slot.** The search fetch held `dice@job-search-api.svc.dhigroupinc.com`, but `enrichDiceWithArchive` (the www.dice.com detail read, both the early read and the end-of-run read) ran outside it, so two Coordinators could read Dice at once. It now runs inside the same slot; a stop while waiting reads nothing.
- **An Indeed call's run-level host is the site its queries search.** `fetchIndeedListingsBrowser` took its `host` (the re-read pass's fallback URL host for rows without a safe URL, and the session diagnostics) from the run's location, so a run located in Canada sent its `www.indeed.com` call's fallbacks to `ca.indeed.com`, outside that site's slot. When every query of the call maps to one host, that host is used; a mixed or legacy call keeps the run location.

Still open after the review (outside Stage 2's files, needs the logins/Solve stage before live use):
- Sign-ins, Solve captcha windows and the Indeed Continue/description-retry paths (`accounts.js`, `authWindows.js`, `recoveryHandlers.js`) still use the shared folder (trio) or `browser-data-indeed` (every Indeed host), and take no site slot. So a Glassdoor/ZipRecruiter/Google sign-in or captcha solved in a Solve window does not reach the folder the next scrape uses, and a `login-required` result from a platform folder invalidates a status that a fresh sign-in (in the shared folder) cannot fix. An Indeed Continue of `ca.indeed.com` queries runs in the `www` folder without the `ca` slot. `syncIndeedSessionStatusFromScrape` also records a regional folder's session as Indeed's one session status.
- Glassdoor can geo-redirect a `www.glassdoor.com` walk to `www.glassdoor.ca`; the slot follows the task URL, not the landed host. This is why Glassdoor shares one slot by default (above).

### Stage 3 — logins, login checks and Solve use the site's own folder (built 2026-12-10, not run live)
- `profileIdForPlatform(platformId, host)` is now `profileIdForSite`: Indeed, ZipRecruiter, Google and Glassdoor sign in, verify, read cookies and Solve in their own folder (a regional copy for a regional host). LinkedIn, Dice and the marketplaces stay on `shared`.
- `authWindows.js`: `openLoginWindow(platformId, sender, signal, { host })` reserves and opens the site folder (the singleton is closed only for `shared`); `readPlatformAuthCookieState(platformId, { host, profileId })` reads any platform folder through a short-lived Chrome (`withProfileFolderBrowser`, busy → `known:false`); `openNativeIndeedChallengeWindow(..., { profileId })`; `openCaptchaResolveWindow(..., { profileId, userDataDir })` reserves that folder and neither closes the singleton nor pauses the browser pool nor stamps `_lastCaptchaHandoffAt` (those happen only for `shared`).
- Native (AppleScript) windows: `withNativeWindowLock(appBundle)` — one native login/challenge window per app bundle at a time, the innermost lock (site slot → folder → native window). Each native flow reads the bundle's tab ids before it launches (only if the bundle is already running, so the read never starts it) and ignores those tabs (`excludeBaselineNativeTabs`). Remaining risk: a scrape tab of the same site opened on the same bundle WHILE a native window is up is indistinguishable from the window's own tab (Indeed's selector still requires the exact requested host and path); and with several processes of one bundle, AppleScript answers from one of them (an existing risk, unchanged).
- `accounts.js`: `verifyPlatformLogin(platformId, { host })` checks a platform folder through its own short-lived Chrome (`fetchHtmlClean(..., { browser })`); startup `verifyAllPlatforms` seeds every platform folder first and verifies each under its folder lock. `runPlatformLoginFlow(platformId, sender, { host })` takes the folder's lock; its single flight is per folder.
- Login status per folder: `folderLoginStatus.js` keeps a REGIONAL folder's verdict (scrape needs-login / authenticated preflight / login window). It never writes the platform status cache, so a `ca.indeed.com` folder without a session reads needs-login for that site only and does not block the Coordinator preflight. Shown in `getPlatformProfileDiagnostics()[id].loginStatus`. The recent-login stamp is per folder (`indeedLoginConfirmedAt`, `stampIndeedLoginConfirmed`, `forgetIndeedLoginConfirmation(reason, profileId)`). A regional folder is seeded from the platform folder (stage 1), so its first scrape starts with the platform's session.
- `recoveryHandlers.js` (via `solveSiteFolder.js`): captcha/Solve windows of a platform with its own folder hold the site slot, seed, then the folder lock; the Indeed description retry splits rows by site (`indeedHostForLocation` of each row) and runs each group under its slot + folder; the Indeed resume walks each location group under its site's slot + folder inside `runInScrapeCall`, syncing the session per folder; the Indeed native challenge holds the challenged site's folder lock (no slot: a person's check is not a scrape; the resume after it takes the slot); the native login opens the folder of the Continue's site. LinkedIn's Solve takes the LinkedIn slot, then the shared lock. Google's apply-link retry runs in Google's folder under Google's slot.
- Tests: `scripts/tests/site-folder-logins.js`; pinned checks updated in `platform-profiles.js`, `solve-ipc-failure.js`, `research-gate.js`, `job-diagnostics.js`, `auto-solve.js`, `job-resume-ingestion.js` (the last also had two stale stage-2 pins).

Deviations, and why:
- **`nativeChromeReader.js` does not exist** in this tree; the AppleScript readers are `getNativeChromeTabs` in `authWindows.js` and the challenge path in `recoveryHandlers.js`/`telemetry.js`. The native-window lock covers the windows in `authWindows.js`.
- **Scrapes do not take the native-window lock.** They are CDP-driven and never use AppleScript; making them wait for a person's native window would stall a site that is not involved. The baseline-tab exclusion covers their already-open tabs instead.
- **A Continue that owes several Indeed sites signs in to the first owed site's folder.** Another site's folder without a session shows its own needs-login once the resume reaches it.
- **A login takes no site slot**: it does not walk the site; only its folder lock is needed.
- **Startup login checks of Google/Glassdoor now run in a short-lived headless Chrome on the platform folder** instead of the shared stealth singleton (the same launcher the Indeed cookie read already used; its launch options were not compared with the singleton's). A wall there is read as inconclusive and keeps the prior status, never as logged out. Watch live.
- Reviewer fixes (2026-12-10): an Indeed Continue whose challenge is on a sign-in host (secure.indeed.com) now takes the folder of the owed walk's site instead of the default one (`solveSiteFor('indeed', challengeUrl, owedHost)`); a regional folder's cookie read also asks for that folder's own host (a host-only cookie on ca.indeed.com is not returned for indeed.com); `withSiteSlotAndFolder` turns an abort into "nothing started" (null) only while it is still waiting, so a Solve window aborted after it opened fails the IPC call as before. Residual risk, not changed: native tab ids are compared across Chrome processes of one bundle; the ids Chrome reports are large, so a collision is unlikely but not ruled out.

### Stage D — bug report (built 2026-12-10, not run live)
- New section **Scrape Slots and Browser Folders** (`shared/electron/ipc/bugReport/scrapeSlotLines.js`, wired in `bugReport.js` `buildScrapeSlotsSectionMarkdown`): the two settings (`INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS`, `INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES`); every busy site slot from `getScrapeSlotSnapshot()` (key, holder label, Coordinator/Job Search and run as digests, held and waited time, waiting count); every browser folder from `getPlatformProfileDiagnostics()` (on disk, seeded, reservation, lock holder and queue, a regional folder's own login verdict). Paths are never printed; node and run ids in lock labels become digests.
- New filter code **SCRAPESLOTS** (`bugReportCodes.js`) selects it alone. It is also in FULL, JOBS and COORDINATOR reports (the section is a few lines).
- Active IPC Tasks hang check: the browser beat and the pause are read per node (`scrapeLivenessForNode`: a slot or beat stamped with the node's id; rows of no run keep the old "latest telemetry owner" rule), and the stage/progress and scoring signals come from the node's own telemetry record, not the window's latest. A second Coordinator is no longer flagged hung during a walk, and is no longer shown another Coordinator's pause.
- Active Browser Scrape (`jobsSnapshot.js`): `scopeBrowserScrapeToReport` keeps only the reported hub's runs (or, with several hubs in the report, only the report's hubs); the flat phase, beat, pause, in-flight step and Chrome are taken from the newest kept slot when the run that wrote them last is left out, and a line says how many other runs were left out. With two or more active slots there is one `- Platform` line per run and site: `Indeed (ca.indeed.com) · module #… run #…`, with its Chrome, beat, pause, in-flight step and phase.
- Auth Window Diagnostics stealth line: running scrape Chromes are read from every slot with the folder each runs on; only one on the shared folder (or with no recorded folder) is said to hold the shared profile, and Chromes on site folders are listed by folder id.
- PERF: each step mark carries the node whose request entered it, as the report digest (`ipcUtils` installs `setMainStepNodeReader`; `noteMainStep(label, at, { nodeId })` for a caller outside a request). Stall rows say `after step X (node #…)`; the step totals split a step by node when more than one node's runs hit it.
- Listing-stream writes (`jobListingStreamWriteState().byStream`): queued steps and the BigQuery wait per stream folder, named by the stream id's digest (the folder name's first 10 hex = the Coordinator's report digest); printed under the existing "Listing stream writes" line.
- Tests: `scripts/tests/scrape-slot-report.js`; `bigquery-job-streams.js` updated for `byStream`.

Deviations, and why:
- **Rows written outside any job run (no nodeId) are kept in every hub's report**, as before; they cannot be attributed.
- **The stealth-line change is not covered by a test**: that block renders only with a live auth-window record, which tests cannot seed without the auth-window module's internals.

## Status (final cross-cutting review, 2026-12-10)

**What is built.** All five stages are in the tree, none of it committed and none run live:
- Stage 1: a browser folder per site.
- Stage 2: one scrape per site in main.
- Stage 3: logins and Solve use the site's own folder.
- Stage R: the renderer lane covers preparation only, and Solve lanes are per site.
- Stage D: the bug report has a Scrape Slots and Browser Folders section.

**Three end-to-end scenarios, traced through the code.**
1. **A and B start together. Each has Indeed (www), Glassdoor (.com) and ZipRecruiter.**
   - Each Coordinator holds the `'job-search'` lane only until its `searching` commit (`releaseLaneForScrape`), so both runs reach `search-jobs`.
   - In main, `runBrowserSourcesInOrder` gives each source its own branch. Each group takes `withScrapeSlot(<source>@<host>)`, then prepares its folder, then takes the folder lock.
   - B's groups wait on A's slots, and the card shows "Waiting for <host> — in use by another Coordinator".
   - When A's Indeed group returns, its slot is released at once. The merge and terminal card event happen outside the slot. B's Indeed is granted while A's Glassdoor walk goes on.
   - Verdict: **works.** New test: `coordinator-parallel-dispatch.js` "B takes Indeed as soon as A finishes it, while A still scrapes Glassdoor". It drives the real slots and folder locks through `runBranches` and checks that no site and no folder ever has two holders.
2. **A scrapes www.indeed.com while B scrapes ca.indeed.com.**
   - They use different slot keys and different folders (`indeed` and `indeed@ca.indeed.com`), so the two walks overlap.
   - A Solve or Continue on B's ca card resolves through `solveSiteFor('indeed', challengeUrl, owedHost)` to `indeed@ca.indeed.com`. A sign-in host such as secure.indeed.com falls back to the owed walk's site. The resume walks each location group under that site's slot and folder.
   - The renderer lane is `job-source:indeed@*` for every Indeed host, so A's and B's Indeed Solves still take turns in the renderer even in this mode (safe, slightly more serial than main).
   - (Only with `INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1`; by default the two Indeed sites take turns in one folder.) Verdict: **works, with one first-use limit.** The first ever use of a regional folder copies it from the Indeed folder, and the copy needs the Indeed folder's lock. If A's www walk holds that lock, B's ca group waits inside its own slot until A's www walk ends (`ensurePlatformProfileWaiting`). It cannot deadlock, because no holder of a folder lock waits for a slot. Once the folder is seeded, the two sites run at once. A live Chrome folder cannot be copied safely, so this was left as is. The card shows 'searching' during this wait, not a site wait. The bug report shows it as a waiter on the `indeed` folder lock.
3. **A is paused in sources-ready with Glassdoor blocked, while B scrapes Glassdoor.**
   - A's Solve (`resolve-job-source`, captcha window) goes through `solveSiteRunner`, which takes the Glassdoor slot (`glassdoor@*` by default), then the seed, then the folder lock. It waits for B's walk and sends the queued beat to A's card, then opens the window in `browser-data-glassdoor` (tested in `site-folder-logins.js`).
   - On quit, every Coordinator is a quit owner (`pauseForQuit`). `pause-job-run-and-cancel` with `app-quit` drains each node's tasks:
     - B's `search-jobs` is aborted and paused.
     - A's Solve, still waiting, gets an AbortError from the slot wait. `withSiteSlotAndFolder` turns it into null, because nothing had started, and the handler returns `resolved:false`.
   - The renderer test "quit pauses every Coordinator that is scraping, though none holds a lane" covers the renderer side.
   - Verdict: **works.**

**Sequential setting and a single run.**
- `INFINITE_CANVAS_SEQUENTIAL_BROWSER_SOURCES=1` runs one run's source branches one after another in `BROWSER_SCRAPE_ORDER`, and the host groups inside each source one after another. The per-site rule still holds across Coordinators.
  - New test: "with the sequential setting each run walks its sources one at a time".
  - The setting does not make Coordinators wait for one another; only the renderer's preparation turn does that.
- A single Coordinator run otherwise behaves as before (lane, preparation, `searching`, `searchJobs`, settle), with one difference: **ZipRecruiter, Google and Glassdoor now walk at the same time within one run**. They used to take turns in the one shared folder. Now each has its own folder, so up to four headed Chromes run per run (Indeed included), and more with several Coordinators. "Manual-verification-first" ordering now matters only under the sequential setting. Watch memory and focus stealing live. The sequential setting is the fallback.

**Deviations** are listed under each stage above. The cross-cutting review added none.

**Still needs a live run.**
- The www.indeed.com vs ca.indeed.com rate-limit test (`docs/indeed-regional-rate-limit-test.md`). Done 2026-12-10: Indeed's country sites share Cloudflare state, so they share one slot and folder by default. A paired in-app run with `INFINITE_CANVAS_INDEED_HOSTS_SEPARATE_SLOTS=1` is what would justify splitting them.
- Copied sessions in new folders: the first scrape and first sign-in of each platform folder and of each regional folder.
- Several headed Chromes at once: one 4 GB Electron heap, memory, and focus stealing during a person's check.
- Native (AppleScript) windows while several Coordinators run.
- Glassdoor redirecting a .com walk to .ca: the slot follows the task URL, not the host the walk lands on.
- AI calls inside `searchJobs` (role screen, query rewording) can now run from two Coordinators at once.
- Two Coordinators that share a member commit its coverage at overlapping times.
- The Job Board app's liveness probe still uses the default Indeed folder for every host, and it runs in another process, outside these slots.
