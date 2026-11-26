# Job Search Coordinator: build contract (phases 2–5)

The design is `docs/job-search-coordinator-design.md`. This contract fixes the interfaces that parallel builders share. When the two documents disagree, this one wins.

## 0. Deviations from the design, decided at build time

1. **No Coordinator box in the Board app.**
   - The two apps have no live link publishing. `jobhublink` boxes come from a one-time migration only.
   - The Board instead keeps its existing member boxes (`jobhublink`, id = member id).
   - It learns membership from a shared registry file (§3).
   - In the Job Search app, the user still connects Coordinator → `jobboardlink` box.
2. **What the Board reads.**
   - A Board reads the Coordinator's stream when any connected member belongs to that Coordinator.
   - It judges Coordinator records only for members it is connected to.
   - A Coordinator row's `originHubId` is the origin member's id. That member is the first passing *connected* member, so the Board's existing grouping and readers work unchanged.
   - `originMemberId` equals `originHubId` for these rows.
3. **Gate.**
   - The feature is gated by the environment variable `INFINITE_CANVAS_COORDINATOR=1`, read in the main process.
   - The renderer sees it through preload as `window.electronAPI.featureFlags?.jobCoordinator === true`.
   - With the gate off:
     - nothing new appears in the palette or factory, and Coordinator edges are refused;
     - `search-jobs` refuses a `members` payload;
     - an existing `jobcoordinator` node in a saved canvas renders as a disabled placeholder and is never deleted.

4. **Known, accepted difference from a solo run: a wrong-role Dice listing the early text read skipped.**
   - Dice's list carries no text. A solo search's early Dice read leaves a role-mismatched row out of its text pass and removes it from its results, but never tells the Board, so that row stays `waiting` (no text, never a card).
   - A Coordinator run carries the same early verdict for the member (S3a), so the Board names that row a role drop and records a `role` judged row.
   - No card, score or later-run listing differs: the row is not visible on either Board, and a `judged` row is ignored by a solo run's history. `scripts/tests/job-coordinator-solo-equivalence.js` tolerates exactly this pair.

## 1. Member snapshot (frozen at run start)

```js
// One entry per attached member, in Coordinator order (the edge order on the canvas, stable).
{
  memberId,                // the member jobhub node id
  careerSnapshotId,        // 64-hex, the member's approved snapshot
  jobPreferences,          // string
  jobPreferencePlan,       // the member's plan (titles, softPreferences, strictRequirements, direction)
  jobPreferencesInterpretation,
  queries,                 // string[] (flattened, the member's own)
  canonicalLocation,       // string ('' = nationwide/remote)
  countryScope,            // string
  rawLocation,             // string
  collectionLimits,        // { jobsPerPlatform: number|null, pagesPerPlatform: number|null }
  enabledSourceIds,        // string[] (the member's runnable sources)
  searchWindow,            // the member's run window (serialized as today)
  sourceSearchWindows,     // per-source windows, as today
  lastCompletedRunAt,      // number|null (the anchor)
  profileFingerprint,      // the member's resume fingerprint
}
```

## 2. `search-jobs` with members

- The renderer sends the normal payload, filled with run-level values, plus `members: MemberSnapshot[]`, plus a merged pair list:
  - `queries: string[]`, the merged query texts. Duplicates are allowed when the locations differ.
  - `queryLocations: string[]`, index-aligned: each pair's canonical location.
  - `queryCountries: string[]`, index-aligned: each pair's country scope.
  - `queryMembers: string[][]`, index-aligned: the member ids that asked for each pair.
- The pairs are built by `mergeCoordinatorQueries(members)`. It is a pure function in `shared/src/utils/jobCoordinatorPlan.js`:
  - merge key = `normalizeQueryText(query) + '\u0000' + canonicalLocation.toLowerCase()`;
  - normalize text the same way `flattenJobSearchQueries` does;
  - keep the first spelling seen.
- Run-level values:

  | Field | Value |
  |---|---|
  | `careerSnapshotId` | `coordinatorSnapshotSetId(members)` = sha256 of the sorted, distinct member snapshot ids joined with `\n` (64-hex) |
  | `collectionLimits` | the summed `jobsPerPlatform` (null if any member is null), and the max `pagesPerPlatform` (null if any is null) |
  | `enabledSourceIds` | the union |
  | `preferredLocation` | `''` (each pair carries its own location) |
  | `countryScope` | `''` |
  | `searchWindow` / `sourceSearchWindows` | the union (earliest start) |
  | `lastCompletedRunAt` | the min over members (`null` if any is `null`) |
  | `jobPreferences` | `''` |
  | `jobPreferencePlan` | `null` |
  | `profileFingerprint` | sha256 of the member fingerprints in Coordinator order |

- In the main process, `members` is accepted only when the gate is on and `members.length >= 1`. It is normalized once into `memberCtx`. Every existing branch runs exactly as today when `memberCtx` is null.
- Admission:
  - The receipt's `semanticBase.careerSnapshotId` must equal the snapshot-set id.
  - Every member's `careerSnapshotId` must resolve through `resolveRequiredPinnedCareerInputForHandler`. Otherwise the run is refused with `error: 'coordinator-member-snapshot-missing'` and `memberId`.

## 3. Coordinator registry (shared membership file)

- Path: `<sharedAppDataRoot>/job-coordinators.json`.
- Shape: `{ version: 1, coordinators: { [coordinatorId]: { members: [memberId...], updatedAt } } }`.
- Written by a new IPC in the Job Search app, `publish-job-coordinator`, with args `{ coordinatorId, members: [memberId...] | null }`; `null` deletes the entry.
  - Writes are atomic: temp file, then rename.
  - Writes take a cross-process lock file, `<path>.lock`. Use the helper in `shared/electron/utils/crossProcessLock.js` (§6).
- The renderer publishes whenever the Coordinator's member list changes, debounced, and on deletion.
- Read by the Board in `board-intake-step` through `readJobCoordinatorRegistry()` (`shared/electron/ipc/jobCoordinatorRegistry.js`). That function also exports `publishJobCoordinator`.

## 4. Stream records

- `run-started` `run` gains `members: { [memberId]: { jobPreferences, jobPreferencePlan, careerSnapshotId, canonicalLocation, countryScope, collectionLimits, enabledSourceIds } }`. The Board's `boardMemberRun(run, memberId)` already reads `run.members[memberId]`.
- Listing and update records gain `members: { [memberId]: { roleScreen?, drop? } }`. This is already normalized in `jobListingStream.js`.
- New record type `member-outcomes`: `{ type:'member-outcomes', key, runId, sourceId, members }`.
  - It has no `job`.
  - It is added to `JOB_LISTING_STREAM_RECORD_TYPES`.
  - Readers that assume `record.job` must skip it.
  - It is emitted after the post-gather role screen for every screened row, including dropped rows.
  - It bypasses mark dedup.
- On the Board: a `member-outcomes` record updates only those members' verdicts.
  - A `drop` becomes `dropped:settings`.
  - A `roleScreen` mismatch becomes `dropped:role`.
  - A `roleScreen` match is stored for the backstop.
  - It is exempt from the unchanged skip.
  - The Board backstop does NOT wait for it: waiting would hold intake for the whole run, which can be 35 h. A pipeline outcome that arrives later simply replaces the backstop's verdict for that member. Most repeat screens are verdict-cache hits, because they share the targets key.

## 5. Manifest (`startJobRun` inputs)

- `inputs.members`: sanitized member snapshots, size-bounded. Cap at 16 members.
- `inputs.queryLocations`, `inputs.queryCountries`, `inputs.queryMembers`: index-aligned to `inputs.queries`.
- `inputs.careerSnapshotId` is the snapshot-set id.
- `inputs.memberSnapshotIds` is the member snapshot ids.
- `inputs.queries` stays a string array, so the index-keyed ledgers (`sources[sid].queries[i]`) are unchanged.

## 6. Shared helpers (new files)

- `shared/electron/utils/crossProcessLock.js`: `withCrossProcessLock(lockPath, fn, { staleMs = 30000, pollMs = 50, timeoutMs = 15000 })`.
  - Acquire with O_EXCL create and write `{pid, t}`.
  - Recover the lock when the holder pid is dead (ESRCH) or the lock is stale.
  - Unlink in `finally` only if the content still matches ours.
- `shared/src/utils/jobCoordinatorPlan.js`, pure functions used by both renderer and main:
  - `mergeCoordinatorQueries`
  - `coordinatorSnapshotSetId` (async, uses WebCrypto/node crypto via an injected hash, or a sync sha256 polyfill already in the repo; check `shared/src/utils` for an existing sha256)
  - `coordinatorRunLimits`
  - `coordinatorUnionSources`
  - `memberRunInputs` (the `run.members` map for `run-started`)
  - `isJobCoordinatorEnabled(flags)`
- `shared/src/utils/jobRunOwner.js`: `isJobSearchRunOwnerType(type)`, which returns true for `'jobhub'` and `'jobcoordinator'`.

## 7. Node types

- Job Search app: `jobcoordinator` (component `apps/job-search/src/nodes/JobCoordinatorNode.jsx`).
- Shared `Canvas.jsx`: `jobcoordinator: OtherAppNode` placeholder, overridden by the app.
- `appRoleRules` `MODULE_FEATURE`: `jobcoordinator: 'jobSearch'`.
- Do not name anything `useJobSearchCoordinator`. That name belongs to the existing run-queue context.
- A member is a `jobhub` connected to a `jobcoordinator` by an edge, in either direction.
- `getCoordinatorMembers(coordinatorId, nodes, edges)` and `getMemberCoordinatorId(memberId, nodes, edges)` live in `shared/src/utils/jobCoordinatorTopology.js` and are pure.

## 8. Seen history v2

- File: `historyPathV2ForCanvas`, with suffix `.jobs-history.v2.csv`, using the same shared-root and fallback branch as v1.
- Header: `seen_date,source,company,title,location,url,brief,state,briefKey`.
- Exports:
  - `loadJobsHistoryV2`
  - `appendJudgedJobsHistory(canvasFilePath, rows, { brief, briefKey })`
  - `appendShownJobsHistoryV2(canvasFilePath, rows, { brief, briefKey })`
  - `createBriefSeenMatcher(legacyRows, v2Rows, members)`, where `members` is `[{brief, briefKey}]` and the matcher returns `{ seen: boolean, unseenMembers: string[] }`
  - `dedupAgainstBriefHistory(jobs, legacyRows, v2Rows, members)`, which returns `{ kept, removed, perMemberUnseen: Map<job, string[]> }`
- v1 functions and signatures are unchanged.
- briefKey per drop kind:
  - role: `roleScreenTargetsKey(plan.titles)`
  - preference: `preferencePlanFingerprint(jobPreferences, plan)`
  - country: sha1 of `countryScope|canonicalLocation`
  - language: `'lang'`
