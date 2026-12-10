# Coordinator-only scraping, mixed platform dates, and a local listing archive

Status: phases 0 to 9 built and committed locally on main (2026-11-26/27). Nothing has been run live; the owner tests at the end. The "Build status" section below lists what is built, what defaults on or off, and which experiments are still needed. The rest of the document is the original design and is kept as the reference for the rules.

Line numbers below were checked against the repo on 2026-11-26. Lines marked "(map)" come from the code survey and were not re-read.

## Summary

1. **Scraping moves to the Coordinator only.** There is already one scrape engine, the `search-jobs` handler. It runs "solo" when no `members` are sent and as a Coordinator when `members` are sent. R1 deletes the solo callers and the solo branches in the handler. A Job Search module with no Coordinator shows a warning. There is no add button, and no Coordinator is ever inserted into an existing canvas.
2. **Members with different last-finished dates already get correct results.** The shared walk uses the earliest start per platform, and each member's own date filter trims the rows afterwards. The waste is that a fresh member's older rows are scraped and then dropped. R2 first proves the current behaviour with tests, then shrinks the waste using the archive.
3. **A local listing archive saves the slow part first.** The first release reuses saved detail text for cards that appear in today's live results page. That removes the roughly 30 s Glassdoor detail open and changes nothing about which listings a member sees. Skipping results pages is a later, per-platform step. It is switched on only after live evidence, because nothing in the repo shows that results pages drop closed listings.
4. **The archive lives in BigQuery only (owner decision, 2026-11-26: no duplicate data anywhere).** There is no local archive copy or fallback. Each run makes one batched, time-limited query at start into an in-memory snapshot. If that query fails, times out, is offline or the data has not loaded yet, the run reads everything live: slower, same results. The archive only saves time and never decides correctness.
5. **Build order protects correctness.** Freeze golden results from the solo path, add bug-report sections for the Coordinator, build the Coordinator features that only solo had, remove solo one branch per commit, then add the archive behind shadow mode.

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Remove the Coordinator gate on both sides (renderer and main) in the same change that removes solo. | The renderer check `isJobCoordinatorEnabled` is only `featureFlags.jobCoordinator === true` (`shared/src/utils/jobCoordinatorPlan.js:18`). Main refuses with `coordinator-disabled` at `apps/job-search/electron/ipc/jobs/coordinatorRun.js:128` and `apps/job-search/electron/ipc/jobs/searchHandlers.js:4252`. Ungating only the renderer gives a Coordinator whose Run is refused. |
| D2 | Freeze golden results from the solo route before deleting it. | `scripts/tests/job-coordinator-solo-equivalence.js` uses solo as its oracle. Deleting solo first removes the only proof that a member's result equals what it would get alone. |
| D3 | Build three solo-only behaviours on the Coordinator before removing solo: auto-offer of an interrupted resume, automatic Solve, and manual-AI pre-search recovery. | Dropping them loses user work after a quit and re-spends provider calls. The solo-only code sites are listed under R1. |
| D4 | Archive text is served only for a card seen live in this run for that member's own pair. | The member's candidate set stays identical to solo. Only the page read is replaced. |
| D5 | Page skipping from archived coverage ships later, per platform, off by default. | It serves rows with no live card. Whether results pages drop closed listings is unverified. The coverage rule that "the past never changes" holds only if lists are complete, and relevance-ranked lists are not provably complete. |
| D6 | The archive key is built from the final request parameters (minus date and page), plus an adapter version. | A new filter added to a URL builder then changes the key by itself. An unknown parameter bypasses the archive. |
| D7 | Archive coverage is stricter than the member bookmark. | A member bookmark counts a cap-hit as finished. Archive coverage must not, because top-K by relevance is not date coverage. |
| D8 | The archive is BigQuery only, with no local copy (owner decision: no duplicate data). Runs never depend on it for correctness: every failure mode reads live. | The owner does not want data stored twice. A miss only costs time, so a network dependency is acceptable here. |
| D9 | Wire the dormant stream prune and add a stream byte cap in the same work. | `pruneJobListingStream` (`shared/electron/ipc/jobListingStream.js:355`) has no production caller. The 30-day stream retention is not enforced. |

## R1. Coordinator-only scraping

### What is removed

The only IPC entry that scrapes is `search-jobs`. After R1 a call without `members` is refused with `coordinator-required`.

**Renderer, `apps/job-search/src/nodes/JobSearchNode.jsx`**

- `runPipeline` (line 3279, about 1,370 lines). It duplicates what the Coordinator already has in `shared/src/utils/jobSearchRunPrep.js` (`prepareMemberRun`, used by `useCoordinatorRun.prepareMembers`), `buildMemberSnapshot` (`apps/job-search/src/nodes/jobcoordinator/memberSnapshot.js:61`) and the cooldown and coverage helpers.
- `startProcessing` (4650) and `startProcessingWithProfile` (4984), their scrape arm only. Compiling career files stays.
- `handleRerun` (8340), scrape arm only. The `career-compilation-retry` arm only compiles career files and stays.
- `handleResumeRun` (5807) and the provider-phase auto-resume effect (map: 6570-6647).
- `handleSolveAllBlockedSources` and the `automaticSolveDue` effect (map: 7089, 7240-7264), once the Coordinator has its own (see below).
- The manual-AI pre-search `runPipeline` call (map: 10292).
- The dead USAJobs background stub and its latch (map: 2178-2262), and the stale "searches run only from a Job Board" comments.
- Buttons: Run Search, Search Again, Resume, Finish-with-saved-listings, SourcesReady "retry remaining".
- The career-drop `onCompiled` call into `startProcessingWithProfile` (map: 7382). A drop ends at "Career files ready". The `platformsVerifying` branch already behaves that way.

**Kept in JobSearchNode:** the Search Preferences and settings UI, career compile, and the score-only paths (`handleReanalyze`, `handleResumeSavedScrape`, `continueSavedJobsRescore`). None of them contact a provider.

**Main, `searchHandlers.js`.** Make `members` mandatory and delete every `!memberCtx` branch and `memberCtx ? A : B` arm (all from the map):

- 140 pinned-career admission, 176 queries, 508-524 resume rebuild.
- 961-973 solo seen history, 1048-1054 title screen, 1083-1087 sightings, 1554-1576 Indeed plan.
- 1841-1860 country filter, solo cap, solo early Dice role screen.
- 2331-2361 query rewording and settings drops, 2389 cap, 2714-2718 role-screen stamp.
- 2748-2791 solo history, applied-listing filter and `earlyMismatched`, and 2914-2935 solo history dedup.
- The run-origin allow-list at line 277 loses `rerun-button` and `job-board-scan`. The label map in `shared/electron/ipc/bugReport/jobsSnapshot.js` (map: 6660-6682) keeps reading the old values from saved reports.

**`search-jobs-single-source`** (`searchHandlers.js:4259`, preload `shared/electron/preload.js:137`). Its only runtime caller is workspace-startup continuation replay at `shared/src/hooks/useWorkspaceStartupRecovery.js:443`. Its only live use is replaying a saved continuation sidecar. Removal needs an explicit migration: a saved continuation intent from a solo run is discarded, with a one-line notice. Never replay it against a provider. Remove it from the preload, the IPC allow-list and the Job Board app list at the same time.

**Recovery handlers, `recoveryHandlers.js`.** Keep `resolve-job-source` and `resume-job-source`. They are owner-agnostic and are what source cards call. Delete the `coordinatorRun == null` arms (map: 802, 1086-1111, 1769-1838).

**Source cards.** `JobSourceCardNode.jsx` already tells the owner type with `ownerIsCoordinator` (map: line 629, ternaries at 799, 820, 984-985). Collapse the ternaries. Keep Solve and Resume.

### Where each solo-only behaviour moves

| Solo behaviour | Decision | Coordinator side |
|---|---|---|
| Auto-resume of an interrupted provider phase | Build | `JobCoordinatorNode` only peeks the manifest on mount (`useCoordinatorRun.js:225-232`) and waits for Resume. Feed it the startup plan for `jobcoordinator` manifests (map: `workspaceStartupRecovery.js:571-584`). Show the Resume panel at once with Resume focused. Resume stays an explicit click (see Risks). |
| Automatic Solve for refused descriptions | Build | Port the effect into `useCoordinatorSolveAll.js`, which already holds the manual version. |
| Manual-AI pre-search recovery | Build | `buildCoordinatorSearchPayload` sends `manualAiPreSearchRecovery: null` (`memberSnapshot.js:234`) and no manifest exists before `search-jobs` starts. Persist a small per-member pre-search marker on the Coordinator node data. `run` reads it and passes it on. Main already has `manualAiPreSearchRecoveryWindow` (map: `searchHandlers.js:196-221`). |
| Bug-report sections | Build first | Only `jobhub` is enumerated in `shared/electron/ipc/bugReport.js`, `bugReport/jobSearchDates.js`, `useIssueReporter.js`, `issueReportRedaction.js` and `jobsSnapshot.js` (map). Add members, per-member drop and verdict counts, the cooldown plan, `lastRunSavings` and stream status. |
| Per-member applied-listing filter | Fix and pin | The applied-listing filter runs globally in the shared step (map: 2914-2935). Add a fixture where member A applied to a listing and member B did not. Decide per member. The frozen golden is the arbiter. |

### The warning for a module with no Coordinator

`JobSearchNode.jsx:1465` already computes `runsThroughCoordinatorReason` from `getMemberCoordinatorId(id, nodes, edges)`. When that returns null, show a persistent warning in the Run Search slot: "This Job Search needs a Job Search Coordinator to scrape. Add one from the Jobs palette and connect it." The Run Search button is removed, not disabled. There is no add button. Nothing mutates the canvas on load. A module with a Coordinator keeps "Runs through <label>".

### The gate

Delete `INFINITE_CANVAS_COORDINATOR` and every reader:

- `shared/electron/main.js:679` and `shared/electron/preload.js:217` (the `--job-coordinator` flag).
- `coordinatorRun.js:31` and `:128`, `searchHandlers.js:4252`, `shared/electron/ipc/jobCoordinatorRegistry.js:30` and `apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js:253`.
- The renderer readers: `nodeFactory.js`, `Canvas.jsx`, `useCanvasActions.js`, `JobsTab.jsx`, `JobSearchNode.jsx` and `useCoordinatorRun.js` (map).

Rewrite `job-coordinator-gate-shared.js` as a "gate removed" test. Do the gate removal and the solo removal in one release, because each is useless without the other.

### Existing canvases (no auto-insert, no silent data loss)

- **Orphan solo manifests** (owner `jobhub`, no `members`). No provider contact and no scraping. If staged rows exist, offer one local action, "Finish with saved listings", which reuses the existing local finish logic. Otherwise offer "Discard interrupted run". Never auto-run and never auto-discard. `search-jobs` and `resume-job-source` refuse such a manifest as `coordinator-run-mismatch`. Source cards of such a hub offer only "Use saved text" and dismiss.
- **Member leftovers.** On load clear `resumeOffer`, `queuedModuleRun` and the pre-search manual-AI marker, with a one-line notice. Keep `sourceCoverage` and history rows.
- **History.** Rows stay keyed by node id (`soloSeenRows`, map: `jobCoordinatorHistory.js:71`). The Coordinator reads the same rows per member, so seen semantics carry over.

### The Board rescrape offers

The runtime Board no longer starts searches. What is left is vestigial: `classifyJobBoardSourceAdmission` (map: `shared/src/utils/jobBoardSourceAdmission.js:100`) kinds `rescrape-terminal`, `rescrape-cooldown` and `fresh-imported-input`, used at runtime only by the bug-report snapshot (map: `jobsSnapshot.js:36`, `:4307`) and tests. Delete these kinds in a final cleanup phase and drop the matching status text. Keep `jobSearchRescrapeAvailability` and `JOB_SOURCE_RESCRAPE_INTERVAL_MS` (24 h, `shared/src/utils/jobSearchSourceCoverage.js:102`). The Coordinator's cooldown uses them. The name clash is deliberate to note: `JobSearchCoordinatorContext` is the quit and delete pause registry, not the Coordinator node. Keep it.

### Tests

- **Delete** (about 30 to 35 cases, map): `job-search-board-only.js`, `job-search-rescrape-interval.js` (after R2 replaces it), and the renderer-solo cases in `job-diagnostics.js`, `job-board-provider.js`, `job-run-staging.js`, `job-resume-ingestion.js`, `job-search-split-clear.js`, `non-api-ai.js`, `fixtures-canvas.js`.
- **Convert** (about 20 to 25 cases, map): every `__getInvokeHandler('search-jobs')` solo caller to a one-member `members` payload through one helper, `soloAsMember(world, payload)`. Manifest fixtures gain `members`. Files include `job-run-staging.js`, `job-collection-scope-caveats.js`, `job-analysis-operation-authority-adversarial.js`, `official-posting-*.js`, `listing-liveness-*.js`, `research-gate.js`, `job-board-telemetry.js`, `electron-regressions.js`.
- **Add** a source-text assertion that `searchJobs(` is called only from `useCoordinatorRun.js`. Today it is also called at `JobSearchNode.jsx:4112` and `:6190`. This replaces the deleted tests.
- Many tests slice `JobSearchNode.jsx` by function name, such as `const runPipeline = useCallback`. Edit them in the same commit as the code. Do not move or split files (see memory note on source-text assertions).

### The solo-equivalence test becomes a golden-results test

1. **Capture first.** For every world in `job-coordinator-solo-equivalence.js`, run the `solo` route and write the outputs to checked-in JSON under `scripts/tests/fixtures/`: kept rows, per-member verdicts and drop reasons, caps, history rows, role-screen stamps and the applied-listing filter result.
2. **Switch the test** to compare the one-member Coordinator with the goldens. Keep the `solo` route in the file until the last deletion commit, then drop it.
3. **Where a solo arm and the Coordinator differ** (cap placement, early Dice role screen, applied-listing filter position, history position at 2748 versus 2914), the golden decides. Change a golden only by an explicit, written decision in the commit message.
4. After that, the goldens are the regression net for R3 too: the archive-on run must equal the archive-off run.

## R2. Members with different last-finished dates per platform

### What already holds (verified in the map)

- Each member has `sourceCoverage[platform]` with the walk start and `completedAt`, and its own 24 h cooldown per platform (`planMemberCooldowns`, `apps/job-search/src/nodes/jobcoordinator/cooldown.js`). A platform that is fresh for a member is removed from that member's snapshot (`buildMemberSnapshot` `sourceIds` filter), so it is out of that member's windows, run and coverage commit.
- `unionSourceWindows` (`memberSnapshot.js:164`) takes the earliest start per platform. The handler narrows per-source windows with `narrowJobSearchSourceWindows` (`apps/job-search/electron/ipc/jobs/collection.js:107`), which can only narrow.
- Each member's own start is applied after the gather: `memberPostedSince` (`coordinatorRun.js:68`) and the window drop in `applyMemberSettingsDrops`. So each member's result equals its solo result on the date axis. The shared step reads more, and the member layer decides.
- Coverage commits per member only for platforms the run finished and that member was due on.

### What is wasteful

1. One start per platform applies to every pair on it. If one member's old bookmark applies to one pair, all pairs on that platform walk back that far.
2. A fresh member does not force a walk, but a due member's old bookmark makes every due member read the older range, then drop it.
3. `coordinatorLastCompletedRunAt` returns null if any member has no anchor (map: `jobCoordinatorPlan.js`), which widens the run window to the maximum lookback. Per-source windows older than the run window are dropped by `narrowJobSearchSourceWindows`. A first-run member may therefore widen sources it is not due on. This is unverified and needs a test.

### Decision

Do not rewrite the window model first. The union window is correct, and it keeps every member equal to solo. Work in this order:

1. **Tests that pin current behaviour** (phase 4):
   - Three members on a duplicated platform: A fresh, B bookmarked 3 days ago, C bookmarked 20 days ago. Expect one scrape from C's start. A sits out. B's rows equal B alone. Coverage commits per member only for platforms that member was due on and the run finished.
   - A first-run member with a null anchor must not widen sources where it is not due. If the test fails, compute the run window from due members only.
   - A due member and a fresh member sharing a pair.
2. **Cut the waste with the archive, not with new window maps.** Once R3 coverage exists (phase 8), the handler lowers `maxAgeDaysBySource` and `collectionStartTimestampBySource` (map: `searchHandlers.js` about 1040-1100) to the uncovered gap per (source, pair). Per-pair horizons need `ageDaysFor` and `postedSinceFor` to take a pair index. Both touch `buildJobTasks` and the Indeed loop, so this is a large change. It is gated on evidence (R3 phase 8) and is not part of R1.
3. **A pair is skipped only if the claim covers the union need of every member asking for it.** Otherwise the whole union gap is walked. This is the same rule as `mergeCoordinatorCarryOvers`, where finished queries are intersected and owed keys are unioned.
4. **Gaps only shorten the request, never widen it.** The gap is rounded up to whole days plus the one-day overlap. Relative buckets can only return more than needed (Glassdoor rounds up to 1, 3, 7, 14 or 30), and the member window trims it.

Cooldown stays per member, 24 h. Commit semantics are unchanged: bookmarks advance only for finished platforms.

## R3. Listing archive

### What the user's premise gives and what it does not

A recruiter cannot post on a past date, so listings posted before today do not change their posted date. That does not make a past-date scrape reproducible, for five reasons:

- Results are relevance-ranked, and dates are not monotonic down a walk.
- Listings close, are edited, or are reposted under the same key.
- Relative date filters ("past 3 days") depend on the scrape instant.
- A listing can be indexed late.
- Each platform expresses the filter differently.

So the archive stores observations, not truth. Serving rules decide when an observation may replace a live read.

### Key

Two kinds of key.

- **Listing key.** `platform + sourceJobKey(job)` (`shared/src/utils/jobIdentity.js`, a URL-derived string per platform). One record per listing, latest read wins.
- **Search key** (for coverage only). A hash of the final request parameter set minus date and page, built where the task URL is built (`buildJobTasks`, `collection.js` about 620-890), not from member settings. It covers:
  - platform, host or market (`indeedHostForLocation`, Glassdoor domain and resolved `locId`, Dice `countryCode2`, LinkedIn `location`);
  - normalized query text (NFC, collapsed whitespace, lowercase, no stemming);
  - the location text as sent;
  - every other parameter that changes the result set: Dice `radius=30 mi` and `includeRemote`, sort (`sortBy=R`, relevance or default), and any radius, remote or job-type parameter added later;
  - the date-parameter kind (days, bucket, seconds, none);
  - an adapter version, bumped whenever a URL builder, parser or extractor changes.

  A parameter that is not in the key schema makes the archive bypass. A claim is never reused across a different value of any part.

Today no platform URL here carries radius, remote or job type except Dice (map). The key includes them anyway. The manifest does not record them as discrete fields, so phase 0 adds that capture (see phases).

Glassdoor needs two extra parts. Its `locId` for a nation-tier location does not filter, so country scope depends on egress. The key includes the resolved `locId` and the country the page reported. Also, Glassdoor can drop `fromAge` on landing. The scraper re-navigates once and, if it is still dropped, extracts anyway and relies on the client-side date filter (`manualScraper.js:1086-1094` and `:1226-1244`). A Glassdoor claim therefore records the `fromAge` actually present on the landed page. A walk whose landed route carried no `fromAge` is not date-bounded and writes no coverage.

### What is stored

**Listing record** (one per listing, 2 to 5 KB):

- the card as read: title, company, location, url, raw `posted` string, snippet;
- the detail text (description or snippet, whichever the platform uses), `descriptionCapture`, and the read route (panel, job-page, http, nav);
- `scrapedAt` (the instant of the read), the raw posted label, and `postedAbsolute` resolved against `scrapedAt`, never against now. Only date-only or ISO labels produce an absolute date. Dice is never trusted for an absolute date, because its `posted` looks like scrape time (8 listings share one timestamp in the staged run);
- a content hash of the normalized title, company, location and text;
- the liveness stamp pair (`listingLiveness` and `boardClosed`) exactly as read, with its own `at`. Page evidence is request-local only (`shared/electron/ipc/listingLivenessStore.js`) and is never stored;
- first seen, last seen, and the adapter version.

Not stored: scores, verdicts, role screens, `applyOptions`, per-member data. These are 4 to 6 times larger and are member-specific.

**Tombstone.** Written when a live read dropped the row for a structural reason (404 or 410 on an ATS host, Workday unavailable, `unavailableDetailDropped`): key, reason, final host class, `at`. A tombstone is never written from a `holdNotFoundBursts` hold (`shared/electron/ipc/jobs/registration.js:79`). That burst-held state is stored as `pending`, because the hold means "broken route, not closed".

**Sighting** (about 100 B): search key, run start, listing key, page, rank, raw posted label. Used for coverage proof and replay order. Kept 14 days.

**Coverage claim** (written only for a complete, natural-stop walk, see below): search key, walk start and end instants, the date parameter sent and the one actually landed, the earliest instant the response can contain, stop reason, pages and rows read, the cap in force (null if none), adapter version, and the machine time zone.

### Date coverage

A claim for a walk that started at T with a relative horizon of N days proves only: "the listings the platform returned for this search key, as seen at T, that were posted in `[T - N days, T)`". Rules:

1. **Trusted end.** A claim never extends into the local calendar day that contains T. Today's partial day is always re-read. This is the one-day overlap the bookmark already uses (`resolveJobSearchDateWindow` starts at local midnight of the anchor day).
2. **Trusted start.** `startOfLocalDay(T - N days) + 1 day`. Day-granular platforms treat the boundary day as unknown.
3. **Request gap.** A later request for `[S, now]` is served from the claim for `[max(S, trustedStart), trustedEnd)`. The new walk covers `[trustedEnd - 1 day, now]`, and the platform horizon is lowered to the days in that gap, rounded up.
4. **A claim can only shorten a request, never widen it.** The gap is not required to be a suffix. If the uncovered part is not a suffix, request the suffix from its earliest uncovered instant. The extra overlap is deduplicated by listing key.
5. **Time zones.** All day arithmetic uses the machine zone, as the bookmark code does. The claim stores UTC ms and the zone. If the zone differs when the claim is used, drop one extra day on each side. DST days are handled by calendar-field construction in `startOfLocalDay`.
6. **Relative labels.** A card's `posted` is resolved against the archived `scrapedAt`, not now, so "3 days ago" does not drift. `filterJobsByPostedSince` and `memberPostedSince` must accept a per-row observation instant. Live rows use now. Test: the same archive row replayed two days later gives the same member decision as at scrape time.

### Per-platform date filters

| Platform | Filter sent | Claim use |
|---|---|---|
| Indeed | `fromage=<days>` | Eligible after evidence. |
| ZipRecruiter | `days=<N>` | Eligible after evidence. List cards have no date, so the date comes from the detail page. |
| LinkedIn | `f_TPR=r<seconds>`, `sortBy=R` | Eligible after evidence. |
| USAJobs | `DatePosted=<days>`, only up to 60 | Eligible up to 60 days. |
| Dice | `postedDate` only for exactly 1, 3 or 7 days, otherwise unfiltered | Claim only for 1, 3, 7. Dice `posted` is untrusted. |
| Glassdoor | `fromAge` bucket 1, 3, 7, 14, 30 (`glassdoorPostedBucket`, `collection.js:606`), none above 30 | No page skip at first. Detail reuse only. |
| Google | none | Detail reuse only. Many cards have no date (194 of 256 in the staged run). |
| RemoteOK, WeWorkRemotely | whole rolling feed | Detail reuse only. The feed content depends on fetch time. |

"Eligible after evidence" means the per-platform switch stays off until experiments E1 and E2 pass (below).

### What counts as covered (partial and blocked runs)

A claim is written only when all of these hold. They use existing evidence: `completedSourceIds`, `sourceWalkCompleteIds`, `hasUnfinishedSources`, `collectionDisposition`, `listWalkStoppedByProviderBlock`, per-query `finishedQueries`, and per-query stop reasons.

- The query's walk ended on a natural stop (`age-window`, `empty-page`, `no-new-jobs`, or end of results). Not a block, user finish, error, truncation or cap.
- The page and job caps are not coverage. A member bookmark counts a cap-hit as finished, but an archive claim must not. If a capped walk is recorded at all, it stores the cap and depth and serves only a request whose cap is at or below it.
- A blocked platform writes no claim. In the staged run Indeed, LinkedIn and ZipRecruiter were blocked. Their listing records are still kept, since a listing is a fact, but no coverage is.
- Reuse is by listing key, never by page position, because rank order shifts between runs.
- A claim stays tied to the age-window stop heuristic (two consecutive pages with at least three dated rows and none in window, `apps/job-search/electron/ipc/jobPageStop.js`). That heuristic is not proof that every in-window listing was returned. Experiment E2 checks it.

### Read and write points

**Reads, in the order they are built:**

1. **Card prefill before the detail open (first release).** `prefillBySource` at `searchHandlers.js:1060-1078` is built only for browser sources (`BROWSER_SCRAPE_ORDER`: Indeed, ZipRecruiter, Google, Glassdoor) and calls only `prefillCardsFromOfficialPostings` (line 68). Extend it: the official-posting prefill runs first, then an archive lookup for the cards it did not fill. The row goes through `applyPrefilledPostings` and `prefilledPostingRow` (`shared/electron/ipc/browser/manualScraper/walkRules.js:332` and `:310`). Indeed has its own call at `searchHandlers.js:1577`. The contract is async and fail-open: any error is a miss.
   - `prefilledPostingRow` builds an unstamped row (map). For an archive row it must carry the archived stamp pair verbatim, or the row becomes neutral rank 2 and a closed listing could pass where a live read would have set `boardClosed`.
   - The row's `descriptionSource` is `archive`, distinct from `employer-posting`, and it carries no `officialPosting`.
2. **HTTP detail reads (second release).** LinkedIn enrichment (`enrichLinkedInDescriptionsLocked`, `collection.js:298` per map), Dice's early full-text read and ZipRecruiter detail parsing need their own lookups. They are not covered by the prefill seam.
3. **Coverage gap and pair skip (later, per platform).** At candidate-task build (map: `searchHandlers.js` about 1040-1100) lower the per-source horizon. In `buildJobTasks` mark a pair terminal when the gap is empty. HTTP sources use `pairs.eligible` in `pairFetch` (map). Indeed needs a hook beside `indeedQueryPageEnd`.

**Writes:**

- Listing records are written after `settleScrapedRowsForScoring` (`registration.js:77`), once per batch, including rows that a member later drops for its own settings. The text is member-independent. Do not write rows that were dropped as closed or burst-held. A crash can lose the run's reads. That is accepted, because a lost write is only a lost saving.
- Rows dropped before settle (window, role screen, history) do not get a record. Their detail was usually not read. A known limit on savings.
- Coverage claims are member-independent, so they are written by their own function, not inside `commitMemberCoverage` (which commits per member).
- An unfinished run writes records, never claims. Any write failure is logged once and never fails the run.

### Serving rules (all must hold, otherwise read live)

1. A live card for the same listing key was seen in this run for the member's own pair. The archive never creates listings.
2. Adapter version matches and the text passes the same description-evidence gate a live row would.
3. Card consistency. Today's title, company and location equal the archived card after normalization. The posted day, resolved against today's `now` for the live card and the archived `scrapedAt` for the record, agrees within one day. Any difference means edited or bumped, so read live and upsert. Where the live card has no usable date (Google, ZipRecruiter list cards, and Dice, whose dates are untrusted) the check uses title, company and location only, and the shorter TTL applies.
4. Age. `scrapedAt` within the text TTL: 7 days for Glassdoor and Google (no liveness read to lose), 14 days for the rest, as a starting value to be set from experiment E3. Serving never extends a record.
5. Liveness.
   - A closed or `boardClosed` stamp is never served as open. Serve it as closed or pending, so `settleBoardClosedRows` decides exactly as for a live row.
   - An `open` stamp younger than 24 h (`FRESH_OPEN_MS`, `apps/job-board/electron/ipc/listingLivenessProbe.js:27`) stays open.
   - An older `open` stamp is served as `pending`. The Board's recheck (up to 40 rows per pass, probeable hosts, per map) then re-visits it. The Board trusts an `open` recheck for 6 h (`BOARD_OPEN_RECHECK_MS`, `apps/job-board/src/nodes/jobboard/jobBoardResearchStage.js:49`). The original stamp `at` is kept, so those clocks still apply.
   - A tombstone suppresses the serve and re-reads live. Tombstones expire after 24 h and are re-verified by one live read. The 24 h value is a policy choice that matches `FRESH_OPEN_MS`, not a measured value.
   - Platforms whose route never captures liveness (Glassdoor panel, Google) serve with no stamp, the same as a live read.
6. Everything after the gather is unchanged: dedup, history, role screen, window, cap, per-member drops and scoring.

A sighting in today's results is a soft signal only. It prevents resurrecting listings that are gone from results, but it is not treated as an open stamp until experiment E1 shows that a platform's results pages omit closed listings.

### Closed, edited and reposted listings: what is known

- **Closed.** A detail read can stamp closed for LinkedIn, Indeed, Dice, ZipRecruiter and the Glassdoor job-page route (404 or 410, ZipRecruiter closed redirect, Workday unavailable, ATS closed). The Glassdoor panel route and Google capture no liveness at all (map), so for those the archive and a live read are equally "unknown". For the others a skipped read removes a signal, which is why serving rule 5 downgrades to `pending` after 24 h.
- **Bounded deviation.** A listing that closed after its last read but still shows in today's results is served `pending` instead of the live `closed` when the stamp is older than 24 h. The Board stage settles it before any application. This is the one place the archive can differ from a live scrape. With a stamp under 24 h the live read would be the same observation.
- **Edited.** There is no edit detection today. Identity is URL-based. The card check catches edits that change a card field. An edit that changes only the description inside the TTL is served stale. It affects scoring text only, and the official-posting refresh and the Generate-time check remain.
- **Reposts and bumped dates.** The same URL with a later posted day forces a live read (rule 3). A repost under a new URL is a new key and is read as new. Seen history keeps its 60-day rule (`shared/electron/ipc/jobsHistory.js:40`).

### Storage layout (BigQuery only)

Owner decision 2026-11-26: "i dont want to store duplicate data for fallbacks or anyhting". The archive has no local folder, shards, index, caps or disk floor.

- **Tables** (built by the BigQuery session, `shared/electron/bigquery/listingArchiveStore.js`): `job_search.listing_archive` (listing records and tombstones) and `job_search.listing_coverage` (coverage claims and sightings), each with a `schema_version` column and `_dedup` views. They are clustered by platform and by listing or search key, so the run-start query reads little.
- **Writes** go through `onArchiveAppend(records[])`. It is synchronous, never throws, makes no network call and is bounded. The outbox is a transient upload queue: each item is deleted once its batch has loaded. Each record has `recordId = sha256(key + contentHash + scrapedAt)`, so repeats fold.
- **Reads.** At run start, after the walk plan is known, one batched query fetches into an in-memory snapshot that lives for the run only:
  - the latest record per listing key;
  - the coverage claims for the run's platforms, search keys and date horizon.

  During the walk, a lookup for a live card checks that snapshot, and a card the snapshot lacks is read live. The snapshot is bounded by a row limit and a byte limit, holds only the latest record per key, and is dropped when the run ends.
- **Failure modes, all fail open to a live read:**
  - no credentials;
  - offline;
  - a query error;
  - a timeout of about 10 s;
  - the mirror switched off (`INFINITE_CANVAS_BIGQUERY=0`, tests);
  - records written in the last flush interval (up to about 10 min) that have not loaded yet.

  Results stay the same; only time is lost. Each case is counted in `lastRunSavings` as `archive: { snapshotRows, snapshotMs, unavailableReason }`.
- **Cost guard.** The run-start read is one query per run, filtered by platform, key and date over clustered tables, and its bytes billed are logged. If a dry run estimates the query above a fixed limit, the query is skipped and the run reads live.

### Measured sizes and growth

Measured 2026-11-26. These figures now size BigQuery, not local caps.

| Item | Value |
|---|---|
| Unique listings in the staged run | 9,540 (18,412 staged lines, 1.93 lines per listing) |
| Raw per listing, text plus card | about 5.27 KB (about 2.2 KB gzipped) |
| First backfill | about 50 MB raw |
| Steady state, one Job Search | about 380 new listings per day (estimate), about 730 MB per year raw |
| 3 to 5 Job Searches | about 1.1 to 2.2 GB per year raw (estimate) |

At these rates the 10 GB of free BigQuery storage lasts several years, and nothing is deleted.

Average text size per listing, by platform:

| Platform | Bytes |
|---|---|
| WeWorkRemotely | 6,420 |
| Indeed | 6,360 |
| Glassdoor | 6,252 |
| Google | 5,787 |
| RemoteOK | 5,310 |
| ZipRecruiter | 4,656 |
| LinkedIn | 4,479 |
| Dice | 1,130 |

### Local caps that remain

- `ROLE_SCREEN_VERDICT_MAX_ENTRIES` is raised to 50,000. This is independent of the archive.
- D9 is built as `runJobListingStreamMaintenance` (startup and after each run): age prune at 30 days. The byte cap exists but is opt-in (`maxBytes`), because the stream directory does not record reader positions and a cap could delete unread days.
- `MAX_JOB_ANALYSIS_ARTIFACT_BYTES` (128 MiB) is unchanged. The archive is not in those files.

### The BigQuery interface it uses

These functions are in `shared/electron/bigquery/listingArchiveStore.js`, on main since b81ecab1.

- `onArchiveAppend(records[])` writes records. `kind: 'coverage'` goes to `listing_coverage`, and every other kind goes to `listing_archive`.
- `queryListingArchive` and `queryListingCoverage` are for manual rehydrate and inspection.
- `queryListingArchiveSnapshot` is the runtime snapshot read. It reads by platform and search keys since a date, returns the latest record per listing key, has a timeout (`ARCHIVE_SNAPSHOT_TIMEOUT_MS`), fails open and never throws. It is on main and `loadArchiveSnapshot` in `apps/job-search/electron/ipc/jobs/listingArchive.js` calls it (the load function is injectable, so tests use a fake). No empty seam is left.
- `queryListingCoverageSnapshot` is the matching read for coverage claims and their sightings (phase 8), with the same fail-open rules.

### Experiments that gate each platform (all default OFF)

| # | Experiment | Decides |
|---|---|---|
| E1 | For known-closed listings on each board, check whether they still appear in results. | Whether a sighting counts as open evidence. |
| E2 | Re-walk the same search key twice an hour apart and diff the sets. | Whether coverage claims hold, and whether the age-window stop is trustworthy. |
| E3 | Re-read 200 archived details at 7, 14 and 30 days and compare content hashes. | The text TTL. |
| E4 | Glassdoor `fromAge` and nation-tier `locId` behaviour, and the landed-route check. | Whether a Glassdoor claim is ever date-bounded. |
| E5 | Google and the RemoteOK and WeWorkRemotely feeds: completeness. | Whether they ever get claims. |
| E6 | Spot checks around local midnight and a DST change. | The day-boundary rules. |

## Expected savings

All inputs are from the staged run. The one-run figures come from a single atypical run, and cross-run reuse has not been measured, so treat the savings as upper bounds until phase 6 reports real hit rates.

- **Glassdoor detail.** The run read 3,890 unique Glassdoor listings. 99.7% used the panel read. At about 30 s each (the task's figure, not timed by me) that is about 32 h of the 47.5 h wall time. A steady run that meets mostly known listings would skip most of those opens. The saving is the listing share that was already read, passes serving rules 1 to 4 and is not older than the TTL. Show the real figure in `lastRunSavings` per platform.
  - **Measured 2026-11-27** from the one `listing_events` run (BigQuery, read-only; nothing changed): Glassdoor about 31 s per saved listing on full pages (25.5 s/listing + 114 s/page by regression), so the 30 s figure holds; the `PACING` table is about 1.9x fast for Google and about 5x fast for LinkedIn pages. Details and caveats: docs/bigquery-free-tier-report.md, section 9.1 b.
- **Cross-site duplicates alone are small.** Only 29 of 3,788 Glassdoor panels matched a listing another browser site had read (about 15 min). The big saving is cross-run and cross-member reuse of the same listing, which is unmeasured.
- **Other platforms.** Reading Indeed, ZipRecruiter, Google and LinkedIn details uses the same lookup, but their read cost is lower and their liveness stamps often force a re-read.
- **Page skipping (later phases).** It would remove results pages for the covered days, which is the part the user wants, but only for platforms that pass E1 and E2. The bound on the saving is the covered share of the horizon, never today.
- **Disk.** The archive adds nothing on disk; it lives in BigQuery. The other local copies of the same listings (staging, analysis artifacts, stream, Board store) are out of scope here; the BigQuery session reclassifies stores under the no-duplicate rule.

## Build phases and tests

Each phase ships alone and can be reverted alone. Run focused tests per change and `npm run test:unit` once per batch.

| Phase | Work | Tests |
|---|---|---|
| 0. Safety net | Freeze solo goldens. Add Coordinator bug-report sections. Capture radius, remote, job type, sort and country as discrete fields in the request context. Raise `ROLE_SCREEN_VERDICT_MAX_ENTRIES` (optional, independent). | Equivalence test passes against goldens. Report snapshot lists a Coordinator run. |
| 1. Coordinator gaps | Resume auto-offer, automatic Solve, pre-search manual-AI marker, orphan handling, per-member applied-listing fixture. | Resume panel shows on load and starts no provider call without a click. Paused pre-search handoff resumes from the Coordinator. |
| 2. Remove solo | In one release: remove gate on both sides, add the warning, make `members` mandatory, delete solo arms one commit each, remove `search-jobs-single-source`, convert and delete tests. | Equivalence test after every commit. No auto-inserted Coordinator on load. A drop of career files does not scrape. `searchJobs(` only in `useCoordinatorRun.js`. Orphan manifest offers only local finish or discard and makes no provider call. |
| 3. Cleanup | Delete Board rescrape kinds and vestiges. | Source-text tests updated in the same commit. |
| 4. R2 tests | Three-member mixed-date test, duplicated platform, null-anchor widening. Fix the run window only if the test fails. | As described under R2. |
| 5. Archive write path (BigQuery only) | Record builder (listing records, tombstones, sightings, coverage), search key from final request parameters plus adapter versions, writes after settle through `onArchiveAppend`, the run-start snapshot read seam with its fail-open modes, stream prune wiring plus stream byte cap (D9). No local archive storage. | Key normalization, record ids stable, writes never fail or slow a run, mirror off or absent is a no-op, snapshot failure modes (offline, timeout, error, not yet loaded) all read live, the snapshot is bounded and per run. |
| 6. Detail reuse, Glassdoor first | Prefill seam with the archive tag and stamp carry, in shadow mode first (read live, compare with the archive, log mismatches, serve nothing), then on. Log hits, misses and serves per platform into `lastRunSavings`. | Archive-on run equals archive-off run per fixture except fewer detail opens. Closed, 404, ATS-drop tombstone, pending, edited card, edited text only, bumped date, 2-day-later replay, TTL boundary, lookup timeout fails open, `archive` not confused with `employer-posting`, burst-held close not stored as closed. |
| 7. Other platforms and HTTP detail | ZipRecruiter, Indeed, Google, then LinkedIn and Dice lookups. | Same fixtures per platform. |
| 8. Coverage and gap lowering | Per platform, only after E1 and E2. Per-pair horizons. | Claim written only for natural stops. Capped, blocked, user-finished and error walks write none. Capped claim not reused for a larger cap. Different host, `locId`, filter or date-kind is a miss. Today's partial day and DST and zone change. Glassdoor landed-route check. Eviction removes dependent claims. Two members with different bookmarks on a duplicated pair. |
| 9. Finish | Point the snapshot seam at the BigQuery session's batch read once it is on main. Update the status lines. | The archive-off run equals the goldens. With BigQuery absent or failing, results are unchanged. |

## Build status (2026-11-27)

What is built, by phase. Each phase is its own commit on local main (not pushed).

| Phase | State |
|---|---|
| 0 Safety net | Built. Frozen solo goldens in `scripts/tests/fixtures/job-coordinator-solo-golden/`; Coordinator bug-report section; discrete request-context fields; verdict cap 50,000. |
| 1 Coordinator gaps | Built. Resume auto-offer (focus only, no auto start), automatic Solve, pre-search manual-AI marker, orphan solo manifests, applied-listing equivalence tests. |
| 2 Remove solo | Built. Gate gone on both sides; `search-jobs` refuses a request without `members` (`coordinator-required`); `search-jobs-single-source` removed with its saved continuations discarded on load; renderer solo scrape deleted; the no-Coordinator warning replaces Run Search. Left undone: an orphan solo run can only be discarded (no local finish with saved listings). |
| 3 Cleanup | Built. Board rescrape admission kinds replaced by `terminal-not-combinable` and `awaiting-coordinator-search`. |
| 4 R2 tests | Built. One bug fixed: a null member anchor made the run window lose older days for an anchored member. |
| 5 Archive write path | Built, BigQuery only (no local folder, shards, index, caps or disk floor). Writes through `onArchiveAppend` after settle; run-start snapshot via `queryListingArchiveSnapshot`; every failure mode reads live. Stream maintenance wired (D9). |
| 6 and 7 Detail reuse | Built. Serving rules in `evaluateArchiveServe`; prefill seam for Glassdoor, Google, Indeed and ZipRecruiter, plus the LinkedIn and Dice HTTP reads. |
| 8 Coverage claims and gap lowering | Built and tested, every platform switch OFF. |
| 9 Finish | The snapshot is the real BigQuery read (see "The BigQuery interface it uses"). Design and contract docs updated. |

Defaults:

- **Detail reuse: ON for Glassdoor, Google, Indeed, ZipRecruiter, LinkedIn and Dice** (strict mode: a card must be seen live this run). `INFINITE_CANVAS_ARCHIVE_DETAIL_REUSE=0` or `off` turns all off; a comma list names platforms.
- **Shadow audit: ON.** About 1 in 20 hits is read live anyway and its content hash compared with the archive. Counts (match, mismatch, unreadable) go to `lastRunSavings.archive.detailReuse`, the Coordinator savings panel and the bug report; a mismatch is logged. This accumulates the E3 evidence during normal use.
- **Coverage claims are written** for natural stops of complete, uncapped, non-resumed walks (never for Glassdoor, Google, RemoteOK or WeWorkRemotely).
- **Gap lowering: OFF for every platform.** `INFINITE_CANVAS_ARCHIVE_COVERAGE` (comma list or `all`) turns platforms on; Glassdoor and the other no-claim platforms can never be turned on. With a switch off, the plan runs as shadow evidence only.
- **Passive evidence for E1, E2 and E6** is computed from sightings against the run-start snapshot and printed in the bug report. It adds no provider calls, only the billed BigQuery snapshot reads (one per serving platform per run, in parallel, under one time limit). `INFINITE_CANVAS_ARCHIVE_EVIDENCE=1` additionally enables the snapshot for platforms that do not serve.
- **Phase 9, BigQuery hook:** `onArchiveAppend` and `queryListingArchiveSnapshot` were already on main and are wired. Nothing is a no-op seam.

Experiments still needed before any platform's gap lowering is switched on:

- E1 and E2 (passive evidence is gathering; read the bug-report archive section after several runs).
- E3 for the text TTL (the shadow audit gathers it).
- E4 for Glassdoor date bounds, E5 for Google and the feeds. These need deliberate runs.
- E6 spot checks around local midnight and a DST change (passive counts exist).

Known residuals:

- Served-from-claim rows carry a salary only when a detail read recovered it, and their posted label is an absolute day. These differ from a live read, which is why gap lowering stays off.
- An orphan solo run (saved before solo removal) cannot be finished locally; the card offers Discard.
- No end-to-end `search-jobs` run with a stubbed BigQuery snapshot compares archive-on with archive-off. Equivalence is tested at the prefill, serve, planner and row-builder level; the handler goldens run with the mirror off.
- The 1-in-20 audit and the Glassdoor snapshot cost real BigQuery queries; `snapshotMs` and row counts are in `lastRunSavings`, bytes billed are not logged (the store caps bytes billed instead).

## Risks and open questions

**Risks**

1. Solo removal changes edge cases (applied-listing filter position, early Dice role screen, cap placement). Mitigation: frozen goldens, one deletion per commit.
2. The archive can serve text for a listing that closed or was silently edited. Mitigation: live card required, card and posted-day check, TTL, `pending` downgrade after 24 h, original stamp `at` kept. Residual: a silent description-only edit inside the TTL, and `pending` instead of `closed` for a listing that closed after the last read.
3. Dropping auto-resume would lose work after a quit, and restarting would re-spend provider calls. Hence D3. Resume still needs a click.
4. Coverage rests on lists that may be incomplete. Mitigation: off by default per platform until E1 and E2 pass.
5. The archive depends on the network for speed. Mitigation: every failure reads live, so results never depend on it; `lastRunSavings` reports when it was unavailable.
6. The key can miss a future parameter. Mitigation: built from final URL parameters, unknown parameters bypass.
7. Source-text tests slice by function name and break on moves. Edit them in the same commit and do not split files.
8. Two apps appending. Mitigation: `onArchiveAppend` is the BigQuery session's bounded, locked outbox; record ids fold repeats.
9. Adapter drift: a parser change without a version bump keeps stale cards. The bump is part of review for any URL builder or extractor change.

**Open questions (need evidence or the owner's call)**

- Which platforms' results pages omit closed listings (E1). Not established anywhere in the repo.
- Whether the age-window stop gives complete in-window coverage (E2).
- The real edit rate, to set the TTL (E3). The 7 and 14 day values are starting guesses.
- The real cross-run reuse rate for Glassdoor. Only one run was measured.
- Whether the owner wants strict equality (results pages always live, archive serves detail only) or accepts a bounded staleness window for page skipping on platforms that pass E1 and E2. This document ships the strict mode first.
- Whether the BigQuery run-start snapshot query is fast and cheap enough in practice (measured by `snapshotMs` and bytes billed).
