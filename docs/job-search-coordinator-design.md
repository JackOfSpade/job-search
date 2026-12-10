# Job Search Coordinator — design (FINAL DRAFT, 2026-11-26)

**Status:**
- Agreed in discussion.
- Checked against the code three times: an accuracy and gap review, an optimization sweep, and a bug assessment where every finding was checked by a second agent trying to disprove it.
- **Progress (2026-11-26):** phases 1–6 are built behind the `INFINITE_CANVAS_COORDINATOR=1` gate. Build-time interface decisions are in `docs/job-search-coordinator-contract.md`. The main one: the Board app has no Coordinator box; it reads the Coordinator's stream through the member boxes it already has, using the shared registry `job-coordinators.json`. An adversarial review found 17 real issues, and all are fixed. The full unit suite passes. Not done yet:
  - Phase 6 (savings statistics) is built:
    - The recorder is `apps/job-search/electron/ipc/jobs/coordinatorSavings.js` and the panel is `apps/job-search/src/nodes/jobcoordinator/savingsView.js`.
    - It counts from the rows the run opened, plus results-page sightings taken before the cross-query dedup. A resume rebuilds it from the staging ledger.
    - LinkedIn and Dice description reads are not counted, and the panel says so.
  - G1–G5 and S1–S9 are built and apply to every run.
    - G1 was measured on the 2026-11-25 run first: 29 of 3,788 Glassdoor panels exactly matched a listing an earlier browser site had read, about 15 min. Counting LinkedIn and Dice copies, it was 96, about 48 min.
    - G1 and G2 match on the full title, company and place, and one earlier copy stands in for only one card per platform.
    - Google's page screen waits 3 s per page so it can skip panels.
    - An unclear verdict is re-screened only while it is still the provisional page-screen or Dice stamp.
    - A G1 salary carry-over is not re-staged, so it is lost on resume.
  - Nothing has been run live in the app.
  - A Coordinator resume sends the member snapshots saved on its own node, because `peek-job-run` does not return `inputs.members`.
  - A Board's display receipts for Coordinator listings are discarded, because the Board's shown-listing record already covers them per brief.
- Items marked **(proposed)** came out of those reviews and need the owner's confirmation. They are collected under "Decisions to confirm".

## Problem

Several Job Search modules can feed one Job Board. Each module spawns and owns its own source cards (`spawnSourceCardsAround`, `apps/job-search/src/nodes/JobSearchNode.jsx:2584-2637`) and runs its own scrape. When two modules have similar briefs, for example the same industry, their queries overlap. Each run then loads the same results pages and opens the same detail pages again.

Detail pages are the expensive part:
- Glassdoor panels, limited to 10 per 5 min. One real run spent 7 h 43 min on Glassdoor alone (`docs/parallel-browser-scrape-design.md`).
- Indeed and ZipRecruiter detail pages.
- LinkedIn browser enrichment.
- Dice detail fetches.

The goal is to scrape each listing once and check it against every brief.

A related problem is coverage lost today:
- **Seen history has no brief.** Production keeps one seen history per person (`shared/electron/ipc/jobsHistory.js:50-68`; `shared/electron/main.js:1338`), and its header has no brief column (`jobsHistory.js:39`). Once module A's run is finalized, module B skips opening those listings (`apps/job-search/electron/ipc/jobs/searchHandlers.js:827-875`) and drops them (`:2383`). B's brief never judges them.
- **The Board judges each listing once,** under the brief of whichever run delivered it first. A same-content copy from another module is skipped as unchanged (`apps/job-board/electron/ipc/jobs/boardIntake.js:146-157`).

## What we agreed

1. **New opt-in module: the Job Search Coordinator.** To get the saving, the user connects Job Search modules (members) to a Coordinator and connects the Coordinator to the Job Board. Using it well, for example by only grouping similar briefs, is left to the user.
2. **A member's Run button is disabled** while it is attached. The Coordinator runs for all its members.
3. **Every member checks every listing the run finds,** not only the listings its own queries surfaced. A carpentry listing found by one member's query is title-screened against the software brief too. The extra AI check is cheap: one more line in a batched screen. In return, a brief catches matches that only another member's query found.
4. **Settings: scrape the union, then filter per member.** Each member's own settings keep meaning what they say. The run's size is set by its widest member.
5. **Queries merge only when identical** after the normalization a module's queries already get: trim, case-fold and NFC (`shared/src/utils/jobSearchQueries.js:80-108`). Punctuation and wording differences stay separate, so "Senior Data Analyst" and "Sr. Data Analyst" are two queries.
6. **Edges:**
   - **Direct Board edges.** A member also wired directly to the Board has that edge ignored for new intake while it is attached. Its old listings stay (decision 8).
   - **One Coordinator per member.** A member belongs to at most one Coordinator.
   - **Single-member Coordinators** are allowed. They save nothing.
   - **Frozen at run start.** Membership and briefs are frozen when a run starts. Changes take effect on the next run.
7. **Resume** uses the member set and briefs saved with the run. If a brief has changed since, the Coordinator shows a note.
8. **Old listings.** A member's pre-Coordinator listings stay on the Board as they are. They aren't re-judged unless the user asks.
9. **Savings statistics** appear once the run is fully done. They compare the run with running each member on its own.

## Architecture

### The Coordinator is the module that owns the run

Everything per run is keyed today by the node id of the module running the search:
- **Staging and manifest:** `<base>.jobs-staging.<canvasHash>.<hash(node)>.jsonl` and `<base>.jobs-run.<canvasHash>.<hash(node)>.json` (`shared/electron/ipc/jobRunStaging.js:146-172`).
- **Run ids:** `createManualAiRunId(nodeId)` (`JobSearchNode.jsx:191-192`).
- **Listing stream:** `streamId = nodeId`, with one writer per stream (`searchHandlers.js:1173, 3650-3654`; `shared/electron/ipc/jobListingStream.js:33`).
- **Source cards:** `data.hubId`. Progress events are routed by `payload.nodeId === data.hubId` (`apps/job-search/src/nodes/JobSourceCardNode.jsx:331-345`).
- **Telemetry:** keyed by (sender, nodeId) (`shared/electron/ipc/jobs/state.js:217-260`).
- **Seen-history finalize:** `searchHandlers.js:1150-1155`.

The Coordinator is that module. It spawns the source cards, takes the `'job-search'` run-queue lease (`JobSearchNode.jsx:3560-3570`), and makes one `search-jobs` call under its own node id. All the machinery above keeps working, keyed by the Coordinator's id.

What changes is that the run carries several briefs instead of one:

```
members: [{ memberId, brief, plan, jobPreferences, jobPreferencePlan,
            careerSnapshotId, location, countryScope, sourceCoverage,
            lastCompletedRunAt, collectionLimits, sources, queries }]
```

This snapshot is taken at run start and saved in the run manifest.

**Member preparation.** Today, brief interpretation, location resolution (`resolveJobSearchLocation`) and `generateJobQueries` run inside the member's own run (`JobSearchNode.jsx:4133-4160`). The Coordinator runs each member's preparation inside its single lane turn, under the Coordinator's run id, before the shared gather. AI calls are tagged with the member's id so their cost can be attributed.

**Operation authority and career snapshots.** **(proposed)**

Today:
- A receipt's `semanticBase` carries exactly one `careerSnapshotId`.
- `search-jobs` refuses the run unless that id equals the request's id and the pinned snapshot resolves (`searchHandlers.js:76-86`).
- The renderer refuses to search without an approved immutable snapshot (`JobSearchNode.jsx:3988-3994`).

**One career data per Coordinator (built 2026-12-10).** Career files are dropped on the Coordinator, not on its members. The Coordinator compiles them once (`parse-career-data` under its own node id) and saves the result as `data.career`. It then copies that career data onto every member (`careerFromCoordinatorId` marks the copy), so member preparation, admission and coverage read the same fields as before. Run admission refuses a run unless the Coordinator's career data is approved and every member carries it. Drops and Clear are refused while a run is active, paused or saved for resume. The copy rule is in `shared/src/utils/jobCoordinatorCareer.js`, and it is shared by the v14 load migration and the live reconcile:
- A Coordinator with no career data takes the snapshot most members hold, with ties broken by canvas edge order.
- Members that held a different snapshot are replaced. Each replacement is recorded in `data.careerReplaced`, shown on the card and named in the bug report.

A standalone Job Search keeps its own career-file input. When it is connected to a Coordinator that has no career data, its career data is taken.

**Canvas document drops, replacing drops and source changes (built 2026-12-10, owner decisions).**

- **One drop is the whole career data.** The career data is exactly the files in one drop gesture: multi-selected canvas documents, several Finder files, or several files from "Choose files". A later drop replaces the whole set. Nothing adds to it. Clear career data still empties the Coordinator, but it is no longer needed before a new drop. The pure rule lives in `shared/src/utils/jobCoordinatorCareerDrop.js` (`planCoordinatorCareerDrop`, `buildCareerReplacementPatch`, `holdCareerReplacementPatch`).
- **Drag from the canvas.** A document node dragged onto a Coordinator takes the same path as a drag onto a Job Search: `findHubDropTarget` and `buildHubHoverState` in `shared/src/utils/hubNodeDrop.js`, the drop in `shared/src/hooks/useDragCorrections.js`, and the `canvas-file-nodes-dropped-on-hub` event. Every source is saved as `career.sources: [{ filePath, nodeId }]`.
- **Cue labels.**
  - Empty Coordinator: "Use as career data", or "Use N files as career data".
  - Coordinator with career data: "Replace career data", or "Replace career data (N files)".
  - During a search: "Replace career data after this search".
  - The text-only rule covers the whole selection. One non-text item refuses the drop and leaves the sources untouched.
  - A locked Coordinator says "Locked".
- **Replaced career data is kept.** Its snapshot stays in the career store, since nothing deletes snapshots. The replacement is listed in `data.careerReplaced` with reason `replaced-by-drop`, the old snapshot id and its file names. The card shows it in a dismissible note, and the bug report shows it with a digest only.
- **Members refuse drops.** A canvas document or a Finder file dropped on a member of a Coordinator is refused, with the cue "Drop on the Coordinator". A canvas document snaps back. A standalone Job Search still accepts drops.
- **Change detection.** This is new: the Job Search module had none. It lives in `useCoordinatorCareer.js`.
  - The main process takes a content fingerprint of the files at compile time (`fingerprint-career-inputs`, `careerInputsFingerprint`).
  - The fingerprint is checked again:
    - when a watched file changes, 1.5 s after the last change (`CAREER_SOURCE_CHECK_DEBOUNCE_MS`). A canvas document's edits autosave to its file, so typing in a document node produces this file change too.
    - when a source document node is deleted or pointed at another file
    - when the canvas opens, when the window gets focus, and when the Coordinator is unlocked
  - An unchanged fingerprint starts no compile.
- **Incremental recompile.**
  - A recompile after a source change passes the Coordinator's current snapshot to `parse-career-data` as `previousSnapshotId`. The main process loads that snapshot and its page state as `previousCompilation`. It does this only when the source count, names and order match. Unchanged pages are reused, and only edited pages are compiled again.
  - When a source is deleted or a drop replaces the sources, the compile runs in full.
  - The card shows live progress with the existing reuse counts. After the compile, the card and the bug report show the cause and the reuse, for example "Recompiled: source edited · 2 of 14 pages recompiled".
- **Deleted sources.**
  - The remaining sources are recompiled, and the card names each removed document ("Recompiled without projects.md …").
  - If no source remains, the card says the career data needs a source, and runs are refused (`coordinatorCareerRefusal`) until a new drop.
- **Changes during a run.** Career data never changes while a run is active, paused, saved for Resume, or holding a saved pre-search step. It also stays unchanged until the first resume check has answered.
  - An edit or deletion in that time is saved as `career.pendingChange`.
  - A drop in that time is saved as `career.pendingReplacement`, with its files and sources.
  - Both are shown on the card and survive restart. They are applied when the run ends, and are never dropped.
  - A held drop takes precedence over edits to the sources it replaces.
- **Only the latest edit is compiled.**
  - While this session compiles, the sources stay watched.
  - A newer version, checked after the 1.5 s debounce against the fingerprint the compile in flight reads, aborts that compile. The abort goes through its signal: `cancelNodeTask` with cause `career-source-superseded` and its hand-off run id.
  - Nothing from the aborted compile is stored, because its token is dropped first.
  - One compile then starts from the latest content, with a new hand-off run id, so the card's progress starts clean.
  - `career.supersededCompiles` counts these, and the bug report shows the count.
  - A change held during a run already compiles only the latest content when the run ends.
- **An unchanged profile changes nothing downstream.**
  - Today a new snapshot is copied to every member with the full career clear patch. That patch drops their queries, preference plans and achievements, so they re-prepare.
  - About a dozen consumers compare the snapshot id alone and never the fingerprint: role lock, query reuse, preference verdicts, saved-score rebind, coverage cooldown, carried results, the Board's kept scores, per-career scores and salary refresh. Repointing to a new id would rerun all of them.
  - `careerProfileFingerprint` cannot detect "unchanged": the legacy profile carries the snapshot id, so it differs for every new snapshot.
  - So `parse-career-data` also returns `profileContentFingerprint` (`careerProfileContentFingerprint`): the profile without its id, plus the career text. The career text is every source's full text, so this fingerprint is equal only when every source reads exactly as before. That happens when only bytes the reader drops changed.
  - On equal content, the Coordinator keeps its binding (snapshot id, generation, receipt) and records the new id as `lastCompile.equivalentSnapshotId`. No edit is hidden from evidence readers such as application generation: the kept snapshot's sources, segments and evidence quotes are the current text.
  - Any change of wording changes the career text, so it is copied to members as a new snapshot, as before.
  - The card and the bug report say "career profile unchanged, scores kept".
  - The rule is in `approvedCareerAfterCompile` and `careerBindingBeforeRecompile`.

With one career data, the snapshot set below normally has one element. Before this change, the Coordinator held no career data of its own. So:
- **Snapshot-set id.** The Coordinator's receipt and request carry a snapshot-set id: a deterministic 64-hex digest of the sorted, distinct member snapshot ids. The manifest records the full list.
- **Admission.** `search-jobs` admission and the run-start approved-snapshot check resolve every member's pinned snapshot. If any one is missing, the run is refused and that member is named. Replacing or deleting any member snapshot supersedes the run.
- **Resume.** `jobRunResumeOperationAuthority` and recovery recompute the snapshot-set id from the manifest and compare it with the receipt.
- **Fit scoring** happens once per distinct snapshot. Usually all members share one, so a listing is scored once.

### Where the brief enters the pipeline

The pipeline between these points is brief-independent and runs once: results pages, detail pages, enrichment and cross-source dedup.

1. **Queries** (`JobSearchNode.jsx:4105-4172`).
   - Each member's queries are built as today. The Coordinator then merges them (decision 5).
   - Each merged query keeps the list of members that asked for it. That list drives page depth, caps, warnings and statistics. It never decides which briefs check a listing (decision 3).
2. **Title screen per results page** (`searchHandlers.js:890-918`; `shared/electron/ipc/jobs/pageTitleScreen.js`). Each title group (see below) gets one batch per page, and the batches run in parallel. A card is opened if any member passes it.
3. **Role screen after the gather** (`screenJobRolesByTitle`, `searchHandlers.js:2336`). Once per title group.
4. **The Board's role-screen backstop** (`apps/job-board/electron/ipc/jobs/boardIntakeHandlers.js:70-91`). Once per title group.
5. **Dice's early full-text read** (`searchHandlers.js:1559-1566`).
   - It screens once per title group and opens a listing if any member passes it.
   - It uses the per-brief skip rule from "Seen history" in place of `dedupAgainstHistory`.
   - It writes `roleScreens[memberId]`.
6. **Off-target query warnings and rewording** (`searchHandlers.js:1970-1977`). Each merged query uses the titles of the members that asked for it.
7. **Single-source search, resolve and resume on a Coordinator's source card** (`search-jobs-single-source`; `recoveryHandlers.js:92, 1386`). They take the frozen member snapshot and the (query, location) pair from the manifest. See "Resume, recovery and startup".

**Screen once per distinct title list.**
- Members are grouped by `roleScreenTargetsKey(plan.titles)` (`shared/electron/ipc/jobRoleScreenVerdicts.js:57-60`), which ignores case, order and duplicates.
- Each group gets one call at every screening point. The verdict is copied into `roleScreens[memberId]` for each member in the group.
- There is no quality risk, because the verdict depends only on the target titles, title, company and snippet.
- This saves AI calls and tokens, not time, since the calls already run in parallel.

**The role-screen stamp becomes per member.**
- Today one `job.roleScreen` stamp (`pageTitleScreen.js:191`) makes later screens skip the listing (`searchHandlers.js:2332`, `boardIntakeHandlers.js:83-84`: `!job.roleScreen`). Under a Coordinator, one member's pass would hide the listing from the others' later screens.
- So it becomes `job.roleScreens[memberId]`, and every `!job.roleScreen` check tests the member being screened. The readers to update include the post-gather screen, the Board backstop and the `evaluate-job-preferences` backstop used by the Board's preference override stage.
- Single-module runs write a one-entry map.

### Settings: union scrape, per-member filters

**Locations.** Location is not part of the query text. Every keyword source except RemoteOK and WWR takes the run's one location as a URL parameter:
- ZipRecruiter `location=`
- Glassdoor `locId`, a hard boundary
- Google, appended to the keyword
- Indeed `l=`
- LinkedIn `location=`
- Dice and USAJobs location parameters

These are built in `apps/job-search/electron/ipc/jobs/collection.js:554-713` and used at `searchHandlers.js:926, 1343, 1622`.

So the merged unit of work is a **(query, location) pair**:
- Two members save results pages only where both query and location match. Listings found under either location are still screened for every member (decision 3).
- These move from per query to per pair:
  - task ids (`${sourceId}-${queryIndex}`, `collection.js:684`)
  - page budgets (`shared/src/utils/jobCollectionLimits.js:91-106`)
  - resume ledgers (`sourceFinishedQueries`, `startPageBySourceQuery`)
  - source country eligibility (`sourceCountryPolicies`, `searchHandlers.js:670-706`)
- Dice and USAJobs are U.S.-only and are skipped for non-U.S. locations.
- A remote member (empty location, nationwide) and a located member get different URLs for the same query.

**Sources.**
- The run uses the union of members' active sources. A source runs only for the pairs whose location it is eligible for.
- A listing from a platform that isn't among a member's own runnable sources (`getRunnableJobSourceIds` under its own `collectionLimits`) is a settings drop for that member.
- That member's cap doesn't apply on that platform.

**Date window.**
- **Each member's own window.** A member's window on each platform comes from its own `sourceCoverage` bookmark, and from its `lastCompletedRunAt` only when it has no bookmark (`shared/src/utils/jobSearchSourceCoverage.js:271-326`; `searchHandlers.js:70, 177-195`).
- **The run window.** On each platform, the run uses the union of the members' windows. Each member's date filter is its own window.

**Per-member coverage commit.** When a Coordinator run ends, each frozen member gets the same commit a solo run would make. It is built from the Coordinator's staged coverage, using the run's frozen `collectionStartedAt` and `collectionCompletedAt`.
1. **Per-source bookmarks** go through `buildSourceCoverageCommitPatch`, also on a partial run. A platform counts as completed for a member only when all of that member's pairs on it finished, or the platform was skipped for that member. Its `sourceQueryProgress`, read ledger and owed listings are filtered to its own pairs.
2. **`lastCompletedRunAt`, `lastSearchCoverageStartedAt` and `searchWindow`** are written only when the collection was full. They are not written on a partial run where a platform was blocked.

Each value only moves forward: it becomes the later of the member's current value and the run's.

**Caps.** `collectionLimits` is one module-wide pair, `{ jobsPerPlatform, pagesPerPlatform }`. A null value means Auto, which allows up to 10,000 rows and 1,000 pages (`jobCollectionLimits.js:17-20, 73-75`). Today `jobsPerPlatform` is enforced while fetching (the walker stops opening cards once the platform allowance is full), not only as a later slice.

The Coordinator keeps one allowance per member, while fetching:
- **What counts toward it.** A member's counter counts only in-window, same-platform-deduped rows found by that member's own pairs, in its own pair order and provider-rank order. That is exactly the set a solo run would have capped.
- **Rows from other members' pairs** never take a member's slots. They are screened for that member outside its cap and count as extra coverage (decision 3).
- **When the walk stops.** A pair's walk stops only when every member that asked for the pair is full. A source stops only when every member is full.
- **The summed cap.** The sum of members' `jobsPerPlatform`, or Auto if any member is on Auto, is only an outer backstop and the stream emitter's limit. It is never a run-level slice.
- **Page depth per pair.** Auto if any asking member is on Auto. Otherwise it is the largest `pagesPerPlatform` among the asking members. `resolveBrowserPageBudgets` takes one limits object, so it is called per pair with that pair's resolved limits.
- **A member's own cap** is applied to its own pairs' rows, in solo order: after the date window and same-platform dedup, before the role screen (`searchHandlers.js:2008-2012`).

**Per-member filters are verdict data, not drops.** These become part of each member's verdict instead of removing the listing from the run. A listing outside A's scope can still match B. They include:
- country scope: `filterProvablyOutsideCountryScope(job, member.location)` (`searchHandlers.js:1999`)
- the member's date window
- the member's cap over its own pairs
- the member's platform set

**The stream emitter applies run-level filters itself today, with one location and one window** (`apps/job-search/electron/ipc/jobs/listingStreamEmitter.js:112, 142-147, 160`). For a Coordinator run:
- **Country filter.** The emitter drops a row only when it is provably outside every member's country scope. Any remote or nationwide member turns that drop off.
- **Date window.** It uses the union per-source window.
- **Per-member outcomes.** It writes each member's country, window, platform and cap outcome into the record's `members` field.
- **Limit.** Its limit is the summed cap.

`send-search-listings`, `sendListingsToStream` and the renderer's `sendListings` (used by recovery and Solve) take the Coordinator's member snapshot. They write `members` the same way.

### Stream records

The Coordinator writes one stream under its own `streamId`. Each listing record keeps its brief-independent key (`sourceJobKey`, `shared/src/utils/jobIdentity.js:109-113`) and gains a `members` field. At write time, that field carries each member's page title-screen and settings-filter outcomes.

**Post-gather outcomes need their own record type.** Listing records are written page by page, before the post-gather role screen runs (`listingStreamEmitter.js:139-171`). An "update for the same key" cannot carry later outcomes as things stand:
- The content mark (`listingContentText`, `shared/src/utils/listingContent.js:1-7`) deliberately leaves out screen stamps.
- The emitter suppresses an unchanged mark (`listingStreamEmitter.js:150-161`).
- The Board skips an unchanged mark (`boardIntake.js:149-157`).

So:
- **Record type.** A `{ type: 'member-outcomes', key, runId, sourceId, members }` record is emitted after the post-gather screen for every screened row, dropped rows included. It bypasses the content-mark dedup in `page()`, `update()` and `sendListingsToStream`. `listingContentText` stays unchanged, so an outcome change never triggers a second fit score.
- **Board intake** applies it to the named members' verdicts even when the mark is unchanged. It is exempt from the "unchanged" skip. A pipeline outcome replaces a backstop outcome for the same member and targets key.
- **Backstop timing.** The Board backstop does not screen a member whose pipeline outcome is still owed. It runs for that member only once the run's final status has arrived without one.
- **Persistence.** `normalizeRecord` (`shared/electron/ipc/jobListingStream.js`) rebuilds records from a fixed field list today. It must pass through a validated, size-bounded `members` object on listing records, and the new record type. A test appends records with `members` and reads them back.

The run inputs the Board stores per `streamId\nrunId` (`apps/job-board/electron/ipc/jobs/boardListingStore.js:106-108`) grow to `run.members[memberId]`. Each entry holds that member's preferences, plan, career snapshot and settings.

### Board: one verdict per brief

**Store.**
- **The row.** `row.job` holds only the brief-independent listing.
- **Verdicts.** Each member's result is self-contained:

  ```
  verdicts: { [memberId]: { state, reason, mark, streamId, runId,
                            planKey, targetsKey, settingsKey,
                            careerSnapshotId, preferenceAssessment, roleScreen } }
  scores:   { [careerSnapshotId]: { matchScore, scoredAt, ... } }
  ```

- **Row state.** `row.state` is derived from the verdicts in a fixed order: scored > filtered > waiting > unscored > dropped. Any member's `scored` makes the row scored.
- **Keeping the listing.** The base `job` is kept while any verdict's state keeps a job.
- **Persistence.** `verdicts` and `scores` are persisted row fields. `applyRecord` (`boardListingStore.js:94-104`) keeps them, and `compactBoardListingStore` (`:205-208`) writes them back.
- **Legacy rows** are folded to `{ [row.streamId]: {...} }` on read and are never rewritten just for this. A compaction test deep-compares the folded state before and after, using rows with several verdicts.
- **Single-module streams** produce one-entry maps, so there is one code path.

**Intake.** `evaluate` (`boardIntakeHandlers.js:69-120`) runs per member that is still in, using `run.members[memberId]`.
- **Role-screen backstop:** once per title group, subject to the timing rule above.
- **Preference check:** `evaluateJobPreferences` runs once per distinct `preferencePlanFingerprint(jobPreferences, plan)`, and the result is copied into each member's verdict in the group.
  - Rule answers are never reused across plans that only partly match, because the prompt's field test depends on `plan.direction`.
  - This saves something only for cloned modules.
- **Fit score:** written to `scores[snapshotId]` once per distinct snapshot among the members still in. A member's verdict counts as `scored` only when its snapshot's entry exists.

**The "unchanged" skip becomes per member.** Today intake skips a record when the existing row has the same content mark, or was dropped for good as seen, applied or deleted (`boardIntake.js:149-157, 232-240`; `boardIntakeHandlers.js:47-66`).
- **Unchanged** now means every member in the record's `members` field already has a verdict at that mark.
- **"Seen"** becomes a per-member reason, checked against that member's history.
- **"Applied" and "deleted"** stay global, because the user acted on the job itself.
- **`decidedForGood`** is evaluated per member.

**Run-level single-brief readers become per member.** These read `run.members[memberId]` and compare against that member's verdict:
- `run.jobPreferencePlan`, `run.jobPreferences` and `run.careerSnapshotId`, including the career lookup in `judgeListings`
- `boardRunPlanKey`
- `boardRowJudgedByOtherPlan`
- the `unscored` re-evaluation selector
- `continuedBoardRun`, which carries over each member's plan matched by memberId

**Grouping key vs origin.** The Board groups rows into module inputs by `originHubId` (`jobBoardIntakeCache.js:37-46`) and reads groups only for connected module ids (`JobBoardNode.jsx:171-187, 465-480`). So:
- `originHubId` stays `row.streamId`: the Coordinator's id for Coordinator rows. It remains the grouping and intake key.
- **(proposed)** A new `originMemberId` is the first member, in Coordinator order, whose verdict passes. It is exposed with `matchedMembers`. Only per-member readers use it, and fall back to `originHubId` when it is unset:
  - compensation research (`shared/src/nodes/jobboard/mergeJobs.js:151-160`)
  - stage re-run (`apps/job-board/src/nodes/jobboard/boardStageRerun.js:32-53`)
  - Generate Résumé (`JobBoardNode.jsx:1869-1876`)

**Display.** One card per listing. It shows if any member's verdict passes, and the card names the brief or briefs it matched. The card's score, sort and categories use the origin member's snapshot score and that member's assessment.

**Shared answers.** The "ask once" pattern in the preference override stage (`apps/job-board/src/nodes/jobboard/jobBoardPreferenceOverrideStage.js:45-66`) is reused for rule answers that members share.

### Topology across the two apps

Job Search and Job Board are separate apps with separate canvases. Each app shows the other's modules as link boxes (`jobhublink`), and only `jobhub` and `jobhublink` count as searches (`shared/src/utils/jobModuleLinks.js:1-44`; `shared/src/utils/jobBoardSearchSelection.js:68-107`). The Board app can't see the edges between members and the Coordinator. So:
- **Link box.** A Coordinator link-box type is published to the Board app. It carries the member ids and each member's link fields, which are single-brief today: `jobPreferences`, `searchBriefPlan`, `preferredLocation`, `careerSnapshotId`.
- **Search detection.** `isJobSearchModuleNode` (or a sibling), `getConnectedJobSearchIds` and `isJobSearchConnectedToBoard` accept that type.
- **Read set.** The Board reads its connected search ids plus the published members of every connected Coordinator.
  - A member whose direct edge is ignored still has its existing stream rows read and kept. They go to the combine alongside the Coordinator's rows and are not re-judged (decision 8).
  - A detached member with no edge loses its rows, as today.
- **Coordinator inputs.** `liveCombineInputs` (`JobBoardNode.jsx:181-212`) and the source list (`:475`) take Coordinator rows by the Coordinator's id. They never read the single-brief link fields for it; they read the published per-member fields instead.
- **Edge rules.** Ignoring a member's direct edge is computed from the published membership. A second Coordinator edge on a member is refused when it is connected, using the canvas's usual reject cue.

### Source cards owned by a Coordinator

Renderer code assumes a source card's owner is a `jobhub`:
- Copy and paste, nested-canvas absorption and canvas interactions map `jobsourcecard.hubId → 'jobhub'` (`shared/src/utils/nestedCanvasAbsorption.js:160-161`, `shared/src/utils/jobBoardSearchSelection.js:289-312`, `shared/src/utils/canvasInteractions.js:640-656`).
- Undo and restore keep cards only when the owner is a live `jobhub` (`shared/src/utils/undoNonRestorableState.js:553-561, 643-652`).
- The card reads owner fields: `hubState`, `locked`, `providerPhaseAwaitingResume`, `careerSnapshotId`, `analysisOperation`, `resumeFingerprint`, `collectionLimits`, `searchWindow` and `canonicalLocation` (`JobSourceCardNode.jsx:626-640, 957-1006, 1700-1736`).

All of these accept the Coordinator type as an owner. The Coordinator exposes the same owner fields with run-level values: the union window, the summed caps and a location set.

**Deletion.** Deleting a Coordinator runs the same discard path as a Job Search. `collectDeletedJobAnalysisDiscards` (`canvasInteractions.js:775`) accepts the Coordinator type, so its display receipts are finalized as deleted, and its analysis snapshot and staging are cleared.

### Members while attached

- **Run is disabled,** with a reason on the button: "Runs through <Coordinator>".
- **The brief, plan, queries and settings stay editable.** Edits apply on the Coordinator's next run.
- **Career compilation stays available** (`JobSearchNode.jsx:4819-4821`). It produces the snapshot the Coordinator needs.
- **(proposed) An unfinished member run blocks attaching.** This covers a resumable run, a pending continuation, or a resolved search awaiting finish (`JobSearchNode.jsx:5200-5206, 7160-7168`). The canvas refuses the edge and says why.
- **(proposed) An unfinished Coordinator run blocks detaching.** While the Coordinator has an unfinished run (searching, paused, resumable, pending continuation or awaiting finish) whose frozen member set includes this member, the canvas refuses to remove the member edge or to add another Coordinator edge, and says why.
- **Display receipts.** When a member is attached, its own pending display receipts from its last solo run are finalized (`finalizeDisplayedJobsHistory(memberId, { excludeRunId: null })`). The same happens again at the start of each Coordinator fresh run.
- **Source cards.** The member's own source cards stay idle. The Coordinator's cards show progress.
- **Done state.** The member's done state shows its share of the Coordinator's last run, read from the run result and Board verdicts. That is the listings its brief passed, including those matched through other members' queries.
- **Detaching** restores the Run button. Nothing needs migrating.

### Seen history: shown vs judged, per brief

Today the history records only listings shown on a Board, meaning rows in the `scored` state (`boardIntakeHandlers.js:225-245`). If nothing records judged-but-rejected listings, every run would re-open, for 60 days, each listing that one member showed and another rejected.

**A separate v2 file.** `appendJobsHistory` rewrites the whole file and keeps only the six known columns. An older build of the other app would therefore strip new columns. So:
- Per-brief rows go in a new file in the same shared root, such as `.jobs-history.v2.csv`, which older builds never read or rewrite.
- The existing file stays the legacy record. Older builds keep appending shown rows to it, and its rows count as seen for every brief (decision 4 in "Decisions to confirm").
- New builds write only to v2 and read both files.
- Judged rows never go into the legacy file. There they would hide the listing from every brief.

**Columns.** v2 rows have:
- the existing columns
- **brief**: the member's node id
- **state**: `shown` or `judged`
- **briefKey**: the key of the thing the verdict depended on. A row counts only while its key still matches, so editing a brief re-opens listings the new wording never judged.
  - role-screen drops: `roleScreenTargetsKey`
  - preference drops: `preferencePlanFingerprint`
  - country drops: a hash of the member's country scope or location
  - language drops: a hash of the member's language setting

**What is written as `judged`.** Only verdicts that depend on the listing's content or scope:
- the title screen, role screen and Board backstop
- preference filters
- country scope
- language

**What is never written as `judged`:**
- **Failed or incomplete reads** (`filterJobsByDescriptionEvidence`: deferred, empty or short text, including a throttled page or timed-out panel). Recovery must retry these.
- **Cap drops.** A cap says nothing about the listing.
- **Date-window drops.** They depend on the run.
- **Platform drops.** They depend on the member's current settings.

A later run reconsiders all of these as a solo run would.

**Writing.**
- **Judged rows** go through their own entry point, such as `appendJudgedJobsHistory`. It refuses rows without brief and briefKey, and it skips the guard that keeps preference-filtered rows out of history (`jobsHistory.js:346`). `appendJobsHistory` keeps that guard for shown rows.
- **Append dedup** (`appendJobsHistoryLocked`, `jobsHistory.js:369-441`) treats a row as a duplicate only when it shares the dedup key, brief, state and briefKey. A `shown` row replaces a `judged` row for the same brief, and a judged row with a newer briefKey replaces an older one.
- **Shown rows** are written as today, per member. Listings the Board holds as scored but has not displayed yet are written too.
- **Locking.** Every history and `.pending.json` read-modify-write, in both apps, runs under a cross-process lock file in the shared root:
  - The lock is created with O_EXCL, holds the owner pid and time, and is recovered when stale: when the pid is dead or a timeout has passed.
  - It is nested inside the existing in-process `withHistoryLock`.
  - Readers that suppress listings reread the file after taking the lock.

**Board-held listings count, with matching keys.**
- **The index.** Each Board writes a small per-Board judged index under the shared app-data root, keyed by Board id. Each entry holds the listing key, member id, state (scored or filtered), planKey, targetsKey and mark. The Board writes it atomically (temp file and rename) after each intake step.
- **Reading it.** Before a page is opened, Job Search reads the index of every Board connected to the Coordinator, found through the published Coordinator→Board links.
- **When an entry counts.** A Board verdict counts as judged for a member only while its stored key matches that member's current key for that kind of drop.
- **Missing index.** A missing or unreadable index means nothing counts, and pages are opened.

**Skip rule.**
- A listing is skipped as already seen only if every member in the run has a current `shown` or `judged` row, or a matching Board-held verdict.
- Otherwise it is opened again, and only the members that lack one judge it.
- Legacy rows count for every brief when the skip rule reads them. They never stop a new per-brief row from being written.

**Display receipts** stay per (run, Board) as today (`apps/job-board/electron/ipc/jobs/boardHandlers.js:256`). See "Members while attached" for when they are finalized.

### Resume, recovery and startup

- **Resume.** The manifest saves the frozen member snapshot:
  - briefs, plans and preferences
  - career snapshots and the snapshot-set id
  - settings and coverage bookmarks
  - the merged (query, location) pairs with provenance

  Resume uses it as it is. If any member's current brief differs, the Coordinator shows "Resumed with the briefs from when this run started."
- **Recovery handlers.** Today `resolve-job-source` and `resume-job-source` apply single-brief filters themselves:
  - one `preferredLocation` and country filter (`:1072-1077`, `:1739-1764`)
  - brief-less history dedup (`:1772-1777`)
  - one `jobsPerPlatform` slice (`:1791-1793`)
  - one preference plan (`:249-250`)

  For a Coordinator run they read the member snapshot and apply per-member filters as verdict data. The source card stops sending a single `preferredLocation` for Coordinator runs.
- **Startup recovery** (`shared/src/hooks/useWorkspaceStartupRecovery.js:409-416, 518-524`) hands Coordinator manifests to the Coordinator node.

## Savings statistics

Shown on the Coordinator once its run is fully done. Each member running alone never actually happened, so the numbers are estimates and are labeled that way.

| Stat | How it's computed |
|---|---|
| Pages it would have loaded | For each member, its own reach, summed across members. **Results pages:** for each of its own (query, location) pairs, the smaller of its own `pagesPerPlatform` and the pages the pair actually returned. **Detail pages:** the deduplicated (platform, listing) sightings from those pages that its own page screen did not reject at open time, in provider-rank order and cut off at its own `jobsPerPlatform`. A sighting counts if the screen passed it, was unclear, failed open, had no verdict yet (Indeed) or wasn't screened (Google until S1, LinkedIn and Dice enrichment). |
| Pages it actually loaded | From the run's own page counter (see below), not `recordSourcePage`. `recordSourcePage` keeps only a highest-page resume cursor per (source, query index) and counts no detail pages. |
| Saved | Would-have-loaded minus actually-loaded, per platform, with a time estimate from each platform's pacing. For example, "Glassdoor: 140 panels saved ≈ 70 min". It is never clamped at zero. A negative value is shown as an extra cost, such as "Glassdoor: 40 extra panels ≈ 20 min", and is explained as the price of extra coverage. |
| Extra detail pages | Cards opened only because a member passed them whose own pairs didn't surface them (decision 3). Shown per platform with a time estimate. |
| Extra AI checks | The listing lines, and their tokens, that a screen call sent uncached for a title group with no member in that listing's pair provenance. Cached verdicts count as zero. |
| Extra coverage | Listings a member passed that have no sighting from its own pairs, or that lie beyond its own depth or cap. |
| Overlap | The share of listings that two or more members passed. When it is near zero, a hint says: "These briefs barely overlap. Running them separately may cost the same or less, because each brief's extra matches cost page loads." It is informational only. |

**Caveats shown with the stats:**
- The estimate assumes each member, run alone, would have found the same listings on the same pages. A real solo run could differ slightly because of seen history and ordering.
- Results pages are shared only where query and location both match.
- Members with different depths or caps are counted only to their own depth and cap.

**The run records** the following in the manifest, so the records survive a resume:
- **Pair provenance:** each (query, location) pair's contributing members.
- **Page counter:** every results-page load and detail-page or panel navigation, per pair and platform, including reloads after a resume and retried or empty panels.
- **Sightings:** for each listing, every (pair, platform, page) whose results page showed the card. This is recorded at card extraction, before the already-read partition, G1's skip and the post-gather cross-source dedup. The sightings of dropped copies are folded into the kept row.
- **Screen states:** for each opened listing, each member's page-screen state at open time (pass, reject, unclear, pending or not screened), plus who passed it at each later screen.
- **Screen calls:** for each screen call, the screen point, group key, listings sent, cache hits and tokens.

## Other optimizations (every run, with or without a Coordinator)

These came out of a second review. Each was found by one agent and checked by another trying to disprove it. They don't depend on the Coordinator, and each is its own build item (G1–G5, S1–S9). Under a Coordinator they apply to the shared, brief-independent scrape, and they follow the per-member rules above. They drop a listing from the run only when every member's verdict would drop it.

### G1. Skip a panel for a job already read on another platform in this run

**Waste today.**
- Browser platforms run one at a time: Indeed, ZipRecruiter, Google, then Glassdoor (`searchHandlers.js:1303-1320, 1474-1500`; `sourceRules.js:916`).
- By the time Glassdoor runs, the same jobs have often been read already. Glassdoor still opens a panel for each copy, at about 30 s per panel under its rate limit.
- The copy is only collapsed after the gather (`dedupByTitleCompany` → `dedupJobsAcrossSources`, `searchHandlers.js:2262`).
- Before a panel opens, the only checks are `partitionAlreadyReadJobs` and the title screen (`manualScraper.js:1846-1870`). `alreadyReadBySource` keys on the card's own platform (`searchHandlers.js:857-863`).

**Change.**
- Keep an in-run registry of rows already read with text, fed as each earlier platform's rows are staged.
- Before the title screen on a later browser platform, drop a card that matches a registry row from a different platform. The match is exact title + company + location, with both locations known and equal. This is stricter than `metadataMatch` (`jobIdentity.js:300-302`), because "either location unknown" is too loose for a skip that can't be undone.
- Count these skips under their own reason, "read on another platform".
- `listingsReadElsewhere` (`sourceRules.js:332-353`) can be reused with the stricter rule.
- Record the skipped card's sighting for the statistics.

**Before building, measure the overlap.** Count it from a saved run's `dedupDrops` with reason `cross-source-title-company-location`. Count only drops where the Glassdoor copy was dropped, the kept copy came from a platform that ran earlier, and both locations are known. Build G1 only if the number justifies it.

**Measured 2026-11-27 (BigQuery, read-only; suggestions only).** Among shown listings from 09-25 to 11-26, about 9–10% of distinct jobs were on two or more platforms (6.3% with a shared city, 10.8% on title and company alone). Indeed, ZipRecruiter and Glassdoor keys were 30–43% copies of other boards; LinkedIn, Dice and Google 11–19%. Indeed and Dice usually saw shared jobs before Glassdoor. Details, SQL bytes and caveats: docs/bigquery-free-tier-report.md, section 9.1 a.

**Trade-offs.**
- **Salary data.** The earlier copy now wins, but today the Glassdoor copy supplies its salary data (`reconcileGlassdoorSalaryFromDescription`, `searchHandlers.js:2790`). **(proposed)** When the Glassdoor card shows a salary on the results page, copy it onto the kept copy before the skip.
- **Distinct openings collapse.** Two genuinely different openings with the same title, company and city become one. Post-gather dedup has the same false positive.
- **Missed matches.** ZipRecruiter's company comes from a URL slug ("AT&T" becomes "AT T"), so some matches are missed. That is safe; it just saves less.
- **No saving when Glassdoor runs first.** That happens when `orderBrowserSources` moves it to the front (`searchHandlers.js:1311-1320`).
- **Parallel scraping.** If the parallel browser scrape (`docs/parallel-browser-scrape-design.md`) is also built, G1 applies only to platforms that start after another has finished.

### G2. Recognize a job shown in an earlier run on another platform

**Waste today.** Seen history matches by URL whenever there is one (`dedupKeysFor`, `shared/src/utils/jobListingIdentity.js:44-51`; `jobsHistory.js:461-520`). A job shown from Indeed last week that turns up on Glassdoor this week is treated as new:
- its panel is opened
- it gets a full fit score, which is a copy/paste handoff for the user because there's no score cache (`jobScoringCache.js:3-5`)
- it lands on the Board as a duplicate card

**Change.**
- Before a page opens, also match the card against history rows from other platforms on title, company and city, both known, with no conflicting state. The history already stores source, company, title and location (`jobsHistory.js:423-429`).
- Report these as "shown earlier on <platform>".
- For API sources, run the same match after the gather, which still saves the score and the duplicate card.
- Under per-brief history, a cross-platform match counts only for the members that have a current row for the matched copy.

**Trade-offs.**
- A genuinely different opening with the same title, company and city, or an intentional repost, is hidden for up to 60 days.

**Measured 2026-11-27 (BigQuery, read-only).** Same-platform reposts under a new URL on a later day were 2.2% of shown listings (Google 6.1%, LinkedIn 2.0%, Dice 1.9%, median 6 days apart); the cross-platform share is in G1 above. A same-URL re-sighting is invisible in the history, so this is a lower bound. Details: docs/bigquery-free-tier-report.md, section 9.1 a.
- This departs from the history's documented "fail open" stance. Requiring both cities keeps that risk down.
- Size it first: join a saved run's opened rows to the history on title|company|location where the history source differs.

### G3. Keep the copy that already has full text before LinkedIn enrichment

**Waste today.**
- Cross-source dedup keeps the first copy within a tier, and LinkedIn's results come before Indeed's.
- So when a job is on both, the LinkedIn copy can survive, and enrichment spends a rate-limited LinkedIn page load reading text the Indeed copy already had.
- Glassdoor, ZipRecruiter and Google copies already beat LinkedIn (`searchHandlers.js:1678-1680`).

**Change.** In the pre-dedup ranking, within the same tier and liveness rank, put rows that pass `filterJobsByDescriptionEvidence` first. Otherwise keep arrival order.

**Saving.** One LinkedIn guest page load per job that is on both LinkedIn and Indeed, plus that load's share of pacing and the wall budget (roughly one wall every 4 loads). `dedupDrops` can measure the count.

**Trade-offs.**
- The surviving card's source, URL and source-specific fields change, for example LinkedIn's Easy Apply URL.
- Tests that pin first-wins order need updating.

### G4. LinkedIn enrichment on resume re-opens rows that already have text

**Waste today.** On a resume with provider work left (`skipProviderCollection` false, `searchHandlers.js:597`), production LinkedIn enrichment (`searchHandlers.js:~2464-2740`) navigates again to every recovered LinkedIn row, including rows that already have text. Each costs a paced page load and guest budget.

**Change.** Send only the rows lacking text (`filterJobsByDescriptionEvidence(linkedinKept).dropped`), as the other enrichment paths do. Merge the results back by URL.

**Risk:** very low.

### G5. LinkedIn descriptions read before a Stop or crash are thrown away

**Waste today.** Nothing is staged until the LinkedIn walk ends (re-stage at `searchHandlers.js:2738-2749`). A Stop, a source-card removal or a crash loses every description read so far.

**Change.**
- Add a checkpoint callback, `onCheckpoint(rows)`, to `enrichLinkedInDescriptions`. Call it after every N successful enrichments, at the points where an enriched row is assigned, and pass the rows enriched since the last checkpoint. The caller stages those rows through `recordSourcePage`, under the existing authority and supersession checks. A Reset still discards the run.
- The existing `onProgress` hook can't be used for this: it sends only counters, before each attempt.
- On cancel, enrichment returns its partial rows so the cancel path can stage them.

G4 and G5 are proposed as one separate fix session.

### Smaller optimizations (S1–S9)

All confirmed real but small. They are listed so they aren't lost.

| # | Waste today | Change | Size |
|---|---|---|---|
| S1 | Google cards aren't title-screened before their panels open. The page screen covers only Glassdoor, ZipRecruiter and Indeed (`pageTitleScreen.js:29`; `collection.js:784-797`). | Add Google to the page screen, with a short or zero wait budget like Indeed's, so cached verdicts skip panels without slowing the walk. | About 40–70 s per 3-query Google walk, at most. |
| S2 | The post-gather role screen runs before the history and applied checks (`searchHandlers.js:2332-2343` comes before `:2374-2392`). | Run the history and applied filters first, then screen what remains. Count history drops before role drops in the funnel. | A few AI calls per run. |
| S3 | A listing can be role-screened several times in one run: in Dice's early read (no stamp kept), on the page screen when the result is "unclear" (left unstamped), after the gather, and in the Board backstop. | (a) Stamp Dice early-read verdicts per member. Drop a row only when every member's verdict is a mismatch (in a single-module run, that module's mismatches). (b) Stamp page-screen "unclear" with `titlePassDone: true` so later screens go straight to the snippet pass. (c) Cache snippet-pass outcomes per listing, keyed by `sourceJobKey`, the targets key and a snippet hash. All of these write the per-member `roleScreens` map, so S3 lands after phase 1. | Small, AI only, on every run. |
| S4 | The role-screen verdict file lives in each app's own `userData` (`jobRoleScreenVerdicts.js:214-216`), so Job Search and Job Board don't share verdicts. | Move it under the shared app-data root, with the same cross-process lock file as seen history and an atomic merge on write. Merge both existing files once. | Small, AI only. |
| S5 | The company-research cache is in memory only, with a 24 h TTL and 240 entries (`jobPreferences.js:72-74`), and it is lost on restart. | Persist verified answers to disk under the same key, with `verifiedAt`, a 7–30 day TTL and a cap in the thousands. Optionally keep a negative cache of a few days for "unverified" answers. | Small. Research only runs for briefs with strict company or perk rules. |
| S6 | Within one deferred-research call, identical company or perk rules that have different `preferenceId`s are researched separately. | Group research requests by the cleaned rule text, not by `preferenceId`. | Small. Only applies when employers and rule text are shared. |
| S7 | Dice's early full-text read runs before the window, cap and country filters, and it isn't staged (`searchHandlers.js:1560-1594`; filters at `:1998-2018`). | Before the early read, apply only the run-level filters: the union per-source window, and a country drop only when a row is provably outside every member's scope. Stage the early-read rows with `recordSourcePage` so a resume reuses them. Each member's own window, cap and country scope stay verdict data. | Small, because Dice's own walk already drops most out-of-window rows. |
| S8 | Location resolution repeats on every brief edit, even when the location text is unchanged (`JobSearchNode.jsx:4134-4140`). | Cache the result by location text, or by `careerSnapshotId` when no location is given. During Coordinator member preparation, resolve once per distinct key. | One small AI call per edit. |
| S9 | The global official-posting store isn't checked before a detail page opens (`searchHandlers.js:857-862`). | Look up the card's aliases in the store. When a found record with full text matches the scraped identity, attach that text (`descriptionSource: 'employer-posting'`) and skip the page. | Small. Only researched jobs are in the store. |

**Rejected:**
- **Merging members' title screens into one AI call.** It saves no time: the calls already run in parallel, and one combined answer takes about as long as the slowest single call.
- **Running LinkedIn enrichment during Glassdoor's rate-limit waits.** It is too complex. It would run two sites in one Chrome profile, which breaks the one-run-one-lock assumption. It would read LinkedIn copies that dedup later drops. And it saves only wall time, somewhere from zero to a few minutes.

## Decisions to confirm

1. **Career snapshots.** Each member uses its own approved snapshot. The run carries a snapshot-set id, and it is refused if any member lacks a snapshot. The fit score is computed once per distinct snapshot, which is normally once per listing.
2. **Board row origin.** `originMemberId` is the first passing member, in Coordinator order. It is used for compensation research, stage re-run and Generate Résumé. The grouping key stays the Coordinator's id.
3. **Attaching is refused** while the member has unfinished run work of its own.
4. **Legacy seen-history rows** count as seen for every brief.
5. **G1 salary carry-over.** When a Glassdoor card is skipped as read on another platform, the salary shown on its results card is copied to the kept copy.
6. **Detaching is refused** while the Coordinator has an unfinished run that includes the member.
7. **Platform as a per-member filter.** A listing from a platform a member doesn't use is a settings drop for that member. Decision 3's cross-checking therefore reaches across queries but not across platforms.

## Not in scope

- Merging near-duplicate titles (decision 5).
- A shared listing-text cache for modules running separately.
- Re-judging old Board listings when a member joins (decision 8).
- Judging a listing for a new brief from text the Board already holds.
- Parallel browser scraping (`docs/parallel-browser-scrape-design.md`). This design doesn't depend on it. G1 notes the one interaction.

## Risks

- **Many readers to update.** The per-member role-screen stamp and the per-member Board verdicts touch every reader of `job.roleScreen`, `row.state`, `row.job` scores, `originHubId` and `decidedForGood`, plus the run-level single-brief fields. All of them must be found and updated in phases 1 and 3.
- **AI calls grow with distinct title lists.** With N distinct title lists, each results page costs N title-screen calls instead of 1. That is cheap next to page loads, and the "Extra AI checks" stat shows it.
- **Process-global scraper state** (`shared/electron/ipc/browser/manualScraper/scrapeState.js`, `.../scrapeTelemetry.js`) stays correct, because a Coordinator run is one run under one profile-lock hold.
- **The two apps share files.** History, judged indexes and (with S4) role verdicts are shared between the two apps. Every read-modify-write needs the cross-process lock. New formats go in new files, so an older build can't strip them.
- **Stale comments** to fix while there:
  - `jobsHistory.js:20-21` describes only the fallback used when no shared root is set.
  - The "or the Board's own" parenthetical in `boardIntake.js:14-15` is wrong: intake uses only the run's preferences.

## Build order

Phase 1 ships on its own. **Phases 2–5 are built and tested separately but stay behind a feature gate, and are shipped together.** Before phase 5, a Coordinator run would resume through single-brief recovery, and its members would lose their old rows from the Board. Phase 6 follows.

1. **Per-member role-screen stamp and Board per-brief verdicts.**
   - `job.roleScreens`.
   - `verdicts` and `scores` with persistence, compaction and the legacy fold.
   - Derived `row.state`.
   - Per-member intake: the unchanged, seen and decided-for-good rules.
   - The run-level readers made per member.
   - `originMemberId` and `matchedMembers`.
   - Single-module streams produce one-entry maps, so existing setups don't change. The brief-less history keeps working until phase 4.
2. **Coordinator node in both apps (gated).**
   - Canvas node and member edges, with the attach and detach refusal rules.
   - The published link box and the Board read set, including attached members' old rows.
   - Members' Run disabled and their done state.
   - Source-card ownership: copy, undo, absorb, owner fields and deletion.
   - Display-receipt finalize on attach.
3. **Multi-brief run (gated).**
   - Member preparation, the snapshot-set authority and the manifest snapshot.
   - The (query, location) merge with provenance.
   - Per-member fetch allowances and page depth, the union window and the per-member coverage commit.
   - Title-group screens at every brief entry point.
   - Per-member filters as verdict data, including in the emitter and `send-search-listings`.
   - `members` on stream records, the `member-outcomes` record type, the backstop timing and `normalizeRecord`.
   - Recovery handlers read the member snapshot.
4. **Seen history per brief (gated).**
   - The v2 file, the columns and keys, `appendJudgedJobsHistory` and the append dedup.
   - The cross-process lock.
   - The per-Board judged index and the skip rule.
5. **Resume and startup (gated).** Frozen-snapshot resume, the changed-brief note and startup dispatch. Then the gate is removed.
6. **Savings statistics.** The run records listed above, plus the table.

Independent of phases 1–6, in any order:
- **G4 + G5** (LinkedIn resume and Stop fixes). Low risk, best done first.
- **G3.**
- **Measure the cross-platform overlap from a saved run, then G1 and G2** if the number justifies them.
- **S1–S9**, each on its own. S3 lands after phase 1.
