# BigQuery permanent store

Job Search and Job Board keep running on local disk. BigQuery holds an
append-only permanent copy of the job data, so later work has data points to
test new techniques on. Nothing in BigQuery is ever deleted. Local stores keep
their own retention: day files are pruned after 30 days, history rows after 60,
and replay samples are capped at 24 per task.

- **Project:** `job-search-store-57140e` ("Job Search Store"). Billing is linked
  so tables never expire; a sandbox project would expire tables after 60 days.
  A $1/month budget alert emails at 50/90/100 %.
- **Dataset:** `job_search`, location `US`. Storage billing model is `PHYSICAL`
  (compressed bytes); time travel is 48 h.
- **Code:** `shared/electron/bigquery/`
- **Backfill:** `scripts/bigquery-backfill.mjs`
- **Tests:** `scripts/tests/bigquery-store.js`

## Architecture

```
write site (local store) ──► mirror hook (sync, no network, never throws)
                               │  rows + dedup_key
                               ▼
                     in-memory buffer (≤2 s / 2,000 rows)
                               │  append under append.lock
                               ▼
  <shared>/bigquery-outbox/open/<table>.ndjson
                               │  every 10 min (first 60 s after start): seal = rename
                               ▼
  sealed/<table>__<stamp>__<id>.ndjson  (split to ≤64 MB, line-aligned)
                               │  batch LOAD job, id = outbox_<table>_<sha40(batch)>_<attempt>
                               ▼
  BigQuery job_search.<table>  (append-only, partitioned by DATE(recorded_at))
```

- **Local disk is the runtime store.** No run reads BigQuery or waits on it. A
  hook only builds rows and queues them in memory. The exception is the
  BigQuery-only folders (below): they are rebuilt from BigQuery at app start
  and pushed once at quit.
- **Outbox.** The outbox lives under the shared root
  (`~/Library/Application Support/infinite-canvas-shared/bigquery-outbox/`), so
  both apps feed one queue. Appends, seals and state writes take
  `append.lock`, and a flush takes `flush.lock`. Both locks come from
  `shared/electron/utils/crossProcessLock.js`.
  - A seal is only a rename, so `append.lock` is held for an instant.
  - Oversized batches are split later, under `flush.lock` alone.
  - `flush.lock` has a 6 h stale limit, because a backfill flush runs long. A
    dead owner is still detected by its pid.
- **Batch load jobs only.** Loads are free; streaming inserts are not used.
  BigQuery allows 1,500 load jobs per table per day. A 10-minute flush uses at
  most 144.
- **Idempotency.** Duplicates are stopped at four levels:
  1. **Row identity.** Each row's `dedup_key` is a 128-bit SHA-256 prefix of
     the table name plus the record's identity: its natural id and content,
     without touch-only fields such as a verdict's `usedAt`.
  2. **In-process.** A key this process already queued is dropped. That is how a
     store rewritten whole (verdicts, research cache, jobs history CSV) sends
     only what changed.
  3. **Across sessions and processes.** `seen/<table>.keys` lists the keys
     already loaded. The newest 300,000 are kept and filtered at buffer flush.
  4. **Load job id.** The id is derived from the batch content. If a load's
     reply is lost, the retry gets HTTP 409, and the existing job's outcome is
     read instead of loading twice.

  Anything that still slips through (two processes queuing the same record at
  once, a lost seen file) is hidden by the `<table>_dedup` views, which keep one
  row per `dedup_key`. **Query the `_dedup` views.** The raw tables may hold
  duplicates.
- **Retry.** A transient error stops the flush, and the batch stays sealed.
  Transient means offline, no credentials, 5xx, or a setup failure. `state.json`
  records `failures`, `lastError` and `nextAttemptAt`. Backoff is 1 min × 2^n
  with ±25 % jitter, capped at 6 h. A job that ran and failed for a non-row
  reason retries under the next attempt id.
- **Rejected rows.** If BigQuery rejects a batch's rows (`invalid` or a parse
  error), the batch is retried once with `maxBadRecords` equal to its row
  count, so the good rows load and BigQuery skips the bad ones. If even that
  fails, the batch is logged through the app logger (which feeds bug reports)
  and recorded in `state.failedBatches`. It then moves to `failed/`, which keeps
  the newest batches up to 32 MB and deletes older ones, and the queue moves
  on. A failed batch never blocks the queue.
- **Recovery on app start (both apps).** About 5 s after start, a forced flush
  ignores any backoff left by the last session. Under `flush.lock` it:
  1. deletes interrupted split parts (`sealed/*.partial`) and interrupted state
     writes (`state.json.*.tmp`);
  2. seals rows a crash left in `open/`;
  3. drops broken lines, such as a torn last line or anything that does not
     parse as a row with a `dedup_key`, and records them in
     `state.droppedBrokenLines`;
  4. loads every batch and deletes each one once its load is confirmed.

  New appends always start on a fresh line, so a torn line never swallows the
  next row. Two apps starting together take turns on `flush.lock`, and each
  batch is loaded once; content-derived job ids and dedup keys cover anything
  else. Rows still in the ≤2 s in-memory buffer at a hard crash are lost.
- **Credentials.** The client is `@google-cloud/bigquery` in the Electron main
  process, kept external to the bundle (`vite.main-externals.js`). It uses
  Google application-default credentials from `gcloud auth
  application-default login` (`~/.config/gcloud/…`). No key file is read,
  written or committed.
- **Setup.** `ensureTables()` creates the dataset, tables and views when they
  are missing. It also adds new columns as NULLABLE, so schema changes only add
  columns.
- **Size cap.** The outbox never holds more than 256 MB on disk, counting
  open, sealed and failed files. Past the cap, rows are dropped and counted in
  `state.droppedRows`; the source stores still hold them. The in-memory buffer
  stops at 50,000 rows. The backfill script lifts the cap
  (`maxBytes: Infinity`), because it queues everything before loading.
- **Switch.** `INFINITE_CANVAS_BIGQUERY=0` turns the mirror off. It never runs
  in tests (the outbox is unconfigured, so every hook is a no-op) or in the
  background E2E runtime.
- **Startup.** `shared/electron/main.js` calls `startBigQueryMirror(...)` next to
  the other shared-root setup for the job-search and job-board roles. Its app
  module `shutdown` writes the buffer to the outbox at quit, and the next start
  loads it.

## Inventory and classification

Sizes and rates were measured on 2026-11-26. "Disk + BQ" stores are mirrored by
a hook at their write site and were backfilled once.

| Store | Path | Size | Growth / write rate | Class | Mirror target |
|---|---|---|---|---|---|
| Job streams | `<shared>/job-streams/<stream>/<day>.jsonl` | 87 MB (3 days) | ~18–37 MB per active day, ~8.5k listings; appended per page; pruned after 30 days | **Disk + BQ** | `listing_events` |
| Jobs history v1 | `<shared>/jobs.jobs-history.csv` (+ legacy `<canvas>.jobs-history.csv`) | 1.4 MB | rewritten per displayed batch; rows pruned after 60 days | **Disk + BQ** | `jobs_history` |
| Jobs history v2 | `<shared>/jobs.jobs-history.v2.csv` | (not yet created) | rewritten per judged/shown batch | **Disk + BQ** | `jobs_history` |
| History staging receipt | `<history>.pending.json` | <1 KB | per displayed run | Disk only (in-flight) | — |
| Role-screen verdicts | `<shared>/job-role-screen-verdicts.json` (older: per-app userData) | 1.7–2.3 MB | whole file rewritten per screening pass; LRU cap 20k | **Disk + BQ** | `records` / `role-screen-verdicts` |
| Research cache | `<shared>/company-research-cache.json` | (not yet created) | merge-rewrite per burst of answers | **BigQuery only** between runs (folder) | `files` / `folder:infinite-canvas-shared/company-research-cache.json`; backfill rows in `records` / `company-research-cache` |
| Coordinator registry | `<shared>/job-coordinators.json` | <10 KB | on membership change | **Disk + BQ** | `records` / `job-coordinators` |
| Career snapshots | `<shared>/career-snapshot-store/career-snapshots/<id>.json` | 7.8 MB | create-once per approved import | **BigQuery only** between runs (folder) | `files` / `folder:infinite-canvas-shared/career-snapshot-store`; backfill rows in `files` / `career-snapshots` |
| Career incremental / clean layers | `<shared>/career-snapshot-store/{incremental-compilations,clean-layers}` | small | optimization caches | **BigQuery only** between runs (part of the career-snapshot folder) | `files` / `folder:infinite-canvas-shared/career-snapshot-store` |
| App presence | `<shared>/apps/<role>.json` | bytes | every few seconds | Disk only (hot) | — |
| Run staging / manifest / last-run | `<canvasDir>/<base>.jobs-staging*.jsonl`, `.jobs-run*.json`, `.jobs-last-run*.json` | transient | many writes per run; deleted on clean finish | Disk only (in-flight; raw rows reach job streams) | — |
| Board listing store | `<canvasDir>/<base>.board-listings.<h>.<h>.jsonl` | ~20 MB | appended per judged batch; compacted | **Disk + BQ** (rows, run, status; `pos` stays local) | `records` / `board-listings` |
| AI usage log | was `<userData>/claude-task-usage.jsonl` | 0.3–4.2 MB (moved) | one line per AI call (≈260–4,100/day) | **BigQuery only** | `records` / `claude-task-usage` |
| AI replay samples | was `<userData>/ai-replay-samples/<task>/*.json` | 1.6–46 MB (moved) | one ~51 KB sample per AI call | **BigQuery only, sampled** (≤12/task/day/app) | `records` / `ai-replay-samples` |
| Official postings | `<userData>/official-postings/{aliases,texts}` (judge log: BigQuery only) | 27–28 MB | per resolved posting / per judge call | **BigQuery only** between runs (folder); judge log **BigQuery only** | `files` / `folder:<app>/official-postings`; judge log `records` / `official-posting-judgments`; backfill rows in `records` / `official-posting-records`, `files` / `official-posting-texts` |
| Application improvement | `<userData>/application-improvement/` | 8 MB | per generate/save | **BigQuery only** between runs (folder) | `files` / `folder:<app>/application-improvement`; backfill rows in `records` / `application-edit-pairs`, `-summaries`, `career-imports` |
| Requirements carry | `<userData>/local-ai-requirements-carry/<job>.json` | 0.6 MB | per converged audit; 30-day retention | **Disk + BQ** | `files` / `local-ai-requirements-carry` |
| Authority anchors | `<userData>/local-ai-authority-anchors/` | 0.5 MB | per application; holds `.integrity-key` (a secret) | **Disk only** (secret material) | — |
| Glassdoor location ids | `<userData>/config.json` → `jobs.glassdoorLocIds` | <1 KB | per new location | **Disk + BQ** | `records` / `glassdoor-location-ids` |
| Settings, scrape budgets/verification, liveness calibration | `<userData>/config.json`, `scrape-*.json`, `listing-liveness-calibration.json` | <50 KB | EMA counters rewritten per run | Disk only (aggregate state) | — |
| Bug reports | `<userData>/bug-reports/*.md` | 0.5–8 MB | per user action; pruned | **Disk only** (the bug-report workflow reads them; no longer copied up) | — (36 earlier copies stay in `files`) |
| Non-API AI handoffs | `<userData>/non-api-ai-handoffs.json` (+ backups) | 1–8 MB | per durable step | Disk only (workflow state) | — |
| Canvas saves + journals | user's `*.json` canvas, `<userData>/renderer-workspace-write-journal/` | varies | per autosave | Disk only (hot) | — |
| Recovery backups | `infinite-canvas/recovery-backups/` | 251 MB | legacy canvas copies | Disk only (copies of saves) | — |
| AI test runs | `infinite-canvas/ai-test-runs/` (dev scripts) | 530 MB (moved) | per measurement session | **BigQuery only** once quiet 6 h (in-flight runs stay local) | `files` / `ai-test-runs` |
| Browser profiles, caches, GPU caches, practice models | `browser-data/`, `*Cache/`, `practice-models/`, `indeed-browser-session/` | 0.6–1.3 GB | constant churn | Disk only (not data) | — |
| Read-elsewhere registry, employer location lookup | in memory | — | — | Not persisted | — |
| Interview-helper answer banks | written by a separate repository | — | — | Out of scope | — |

`<shared>` is `~/Library/Application Support/infinite-canvas-shared`, and
`<userData>` is each app's folder (`Job Search`, `Job Board`, and the legacy
`infinite-canvas`). The backfill reads all three userData folders, the shared
root, the canvas folder (`--canvas-dir`), and the legacy `ai-test-runs`.

## BigQuery-only stores

On 2026-11-26 the user ruled that no data is kept in two places. Stores no
app reads at runtime moved to BigQuery as their only home:

- AI usage logs
- AI replay samples
- the official-posting judge log
- finished AI test runs
- the legacy `infinite-canvas` folder's copies of all of these

Bug reports stay local and are no longer copied up, because the bug-report
workflow reads the files.

**While the mirror runs** (`isBigQueryMirrorActive()`), the apps write those
stores to the outbox only; no local file is written. With the mirror off
(tests, `INFINITE_CANVAS_BIGQUERY=0`), they write locally as before, so
nothing is lost.

**`node scripts/bigquery-move-cold.mjs`** moves what is already on disk.
- **Order of work:** it renames append logs aside first, queues and loads
  every row, then looks up every row's `dedup_key` in BigQuery. A file is
  deleted only when all its rows are found.
- **In-flight runs stay:** test-run folders touched in the last 6 h are
  skipped.
- **Symlinks are left alone,** such as test-run links into a canvas folder's
  live `.local-ai/claude-runs`.
- **Safe to repeat.**
- **First run (2026-11-26):** 3,680 files, all found in BigQuery and deleted,
  635.6 MB freed.

**Reading them back:**
- `node scripts/ai-spend-report.mjs --bigquery [--app job-board]` reads the
  usage log.
- Replay samples are `records_dedup WHERE store = 'ai-replay-samples'`. The
  prompt is `payload.text` and the answer `payload.answer`.
- A test-run file is `files_dedup WHERE store = 'ai-test-runs' AND rel_path =
  …`, with the chunks joined in `chunk_index` order.

## BigQuery-only folders

Stores that runs read now also live only in BigQuery between app runs. Each one is a folder that the app keeps on disk only while it runs; the app code reads and writes it as before. The code is in `bigquery/bigQueryFolderStore.js`.

| Folder | Store name in `files` |
|---|---|
| `<shared>/career-snapshot-store/` (snapshots, clean layers, incremental compilations) | `folder:infinite-canvas-shared/career-snapshot-store` |
| `<shared>/company-research-cache.json` (that one file) | `folder:infinite-canvas-shared/company-research-cache.json` |
| `<userData>/official-postings/` (aliases, texts) | `folder:<app folder>/official-postings`, e.g. `folder:Job Board/official-postings` |
| `<userData>/application-improvement/` (state, watch list, career imports, reviews, archive) | `folder:<app folder>/application-improvement` |

**Open, at app start.** The first window waits until every folder is open, and the four folders open at once.
- **Another app already has the folder open:** the folder on disk is used as it is.
- **A crash left the folder on disk:** it is used as it is.
- **Otherwise the folder is rebuilt from BigQuery.** Every file gets its newest version (by `ingested_at`), and a newer version still waiting in the outbox wins.
- **If BigQuery cannot be read,** the app shows "Your saved data could not be loaded from BigQuery" with Retry and Quit. It never runs on an empty stand-in, because that stand-in would overwrite the real data at the next push.

**Release, at quit.** Only the last app holding the folder pushes. A shared folder also stays while the other job app runs, even a build that predates this change.
- **One push:** every file that changed since the version BigQuery holds, plus a tombstone row (`encoding = 'deleted'`) for every removed file. Unchanged files are not pushed again.
- **Then the outbox is flushed.**
- **The local copy is deleted only once BigQuery returns every pushed row's `dedup_key`.** A file written after the scan stays for the next push.
- **The quit budget is 20 s.** A push that misses it keeps the folder and records its keys. If those rows load later, the next release counts that push as done instead of sending it again.

**Leases and manifests** live in `<shared>/bigquery-outbox/folders/<hash>.json`:
- the process ids holding the folder;
- the content hash BigQuery holds for every file;
- any push not yet confirmed.

A lease whose process is gone is ignored. A per-folder cross-process lock orders the opens and releases of the two apps.

**Scripts.** `scripts/application-improvement-state.mjs` opens and releases the improvement folder and the shared career snapshots around its command while no job app runs. While one runs, the app owns the folders.

**Reading a file outside the apps:** `files WHERE store = … AND rel_path = …`, newest `ingested_at`. Join the chunks of that `content_sha256` in `chunk_index` order. A tombstone means the file was removed.

**Speed, measured live on 2026-11-26** with a copy of the Job Board's official postings (5,331 files, 26 MB):

| Step | Time |
|---|---|
| First push | 14.2 s |
| Rebuild | 11.3 s, byte-identical |
| A one-file change | 6.0 s |

The test rows were deleted afterwards.

**Not moved yet:**
- The role-screen verdict cache, job streams, seen-jobs history and Board listing state: designed in "Hot stores: BigQuery only" below, not built yet.
- The legacy `infinite-canvas` folders belong to the canvas app, which still runs on its own data.

## Hot stores: BigQuery only

Design of 2026-11-27 for the four stores the apps read and write while they
run: the role-screen verdict cache, seen history, the job listing streams and
the Board listing state. Nothing here is built yet. Sizes come from the
2026-11-27 survey of the live folders and tables.

*Revised the same day after a review against the code.* The review added G0
(writers that hold no lease), G1.6 (re-sent rows keep their keys) and G1.8
(quit order). It also fixed several things: the `presentKeys` partition
filter, `pending` covering only what was enqueued, record-set `rev`/`seq`
and generation rules, and lazy-stream reads and releases that could skip or
tombstone unfetched days. Start-up stream maintenance now waits for the
open, `sendListingsToStream` gets an index, and the Board prefetch is limited
to live Boards. The LRU-sort change and the `bigquery-store.js:661-664` edit
were dropped. The migration now writes state files, and backfill is guarded.

**Owner rules this design follows.**
- BigQuery is the only lasting home of each store. There is no local fallback
  copy and no mirror next to a disk copy.
- The internet connection is assumed to be on, so network dependence is no
  reason to keep data local.
- Local data is allowed only while the store is in use, which means while an
  app is open. The store is loaded from BigQuery when it is needed, worked on
  locally, pushed once at the end, and the local copy is deleted only after
  BigQuery returns every pushed row.
- Nothing in BigQuery is ever deleted. Usage stays well inside the free tier
  (1 TiB of queries a month, 10 GiB of storage). Every new recurring query is
  dry-run and its bytes billed are recorded before it is switched on.
- Save plus restart must look identical.
- The Board, seen-history matching, cooldowns and the Coordinator
  solo-equivalence goldens (`scripts/tests/fixtures/job-coordinator-solo-golden/`)
  must not change.

### Choice per store

| Store | Mechanism | Opened | Shared between apps | Existing BigQuery mirror |
|---|---|---|---|---|
| Role-screen verdicts | **hot record set** (new table `hot_records`, one row per changed verdict) | app start, eager | yes (`shared: true`) | `records` / `role-screen-verdicts` is frozen: no new rows, old rows kept |
| Seen history (v1 CSV, `.pending.json`, v2 CSV) | **folder store** (existing), 3 named files | app start, eager | yes | `jobs_history` is frozen |
| Job listing streams | **folder store, lazy, with append segments** | app start, metadata only; day files fetched on demand | yes | `listing_events` is frozen |
| Board listing state | **hot record set**, one scope per Board, job bodies stored once | first use of that Board (with a background prefetch at app start) | no (Job Board only) | `records` / `board-listings` is frozen |

**Why these choices.**
- *Seen history* must come back byte-exact: row order drives collision
  samples and cross-platform claim order, and v2 replaces rows in place. It
  is small, about 1.4 MB now and roughly 6–11 MB at the 60-day steady state.
  Whole-file versions are therefore the simplest exact copy, and the folder
  store already provides them.
- *Verdicts* are a keyed map of about 19k small entries, and most sessions
  change only the `usedAt` of the hits. One row per changed entry costs about
  1 MB per session. A whole-file version would cost 2.4–6 MB per session. The
  existing `records` rows cannot be reused because they carry no deletions,
  no evictions and no later `usedAt`.
- *Streams* must come back byte-exact, because the Board saves positions as
  byte offsets into the day files. They are append-only, and a past UTC day is
  never written again, so pushing only the appended bytes stores the content
  exactly once. They are too big to load at app start (87 MB now, up to about
  1 GB at 30 days), so the day files are fetched only when a reader needs them.
- *Board state* is a 281 MB append log after 2.6 days, and most of it is
  repeated full job objects. What the Board actually needs is the fold (the
  newest record per key), and `compactBoardListingStore` already writes it.
  Pushing changed keys at release, with each distinct job body stored once,
  turns about 100 MB a day of appends into the changed rows plus the new job
  bodies.
- **Rejected:** per-run load and push, and querying BigQuery on every
  lookup. Both apps read these stores many times per run, and the Board reads
  the streams days after a run. A per-run scope multiplies queries and start
  latency, and it would race the other app. A per-lookup query bills at least
  10 MB each time and adds 1–3 s to every lookup. App lifetime is the right
  scope for all four stores.

### Shared groundwork (build first)

**G0. Writers that hold no lease** (review finding; data loss without it).
Several runtimes write the four stores in the real shared root without
opening them: the background smoke test (`INFINITE_CANVAS_E2E_BACKGROUND=1`)
and `INFINITE_CANVAS_BIGQUERY=0` skip the open (`main.js:1348`, `:1355`) but
still configure the real shared root (`main.js:1340-1344`; `sharedAppDataRoot()`
always resolves `<appData>/infinite-canvas-shared`, `sharedAppData.js:27-35`,
and nothing calls `app.setPath`); the dev combined runtime registers the Board
handlers (`dev/electron/ipc/jobs.js:45,55`); the legacy `infinite-canvas` app
uses the same `job-streams` root; and an older build run after the cut-over
sees none of the stores. Once the local copies are gone, any of these starts
from nothing and writes a small fresh file. The next real start then opens it
as `disk` (`bigQueryFolderStore.js:211`) and its release pushes it as the
newest version (folder store), or diffs it against the full manifest and
writes a tombstone for every missing record (record set). Either way the real
store disappears behind the stray file. Two guards, both required:
1. **No lease, no real root.** `main.js` points `configureSharedAppDataRoot`
   at a throwaway folder under the OS temp dir whenever it will not open the
   BigQuery stores (background smoke test, `INFINITE_CANVAS_BIGQUERY=0`), and
   logs it. The production getters (`getJobRoleScreenVerdictStore`, the
   history root, `jobListingStreamRoot`, `ensureBoardListingStore`) refuse to
   write a hot store this process has not opened while a hot-store state file
   for it exists. The `create*` factories that tests use are untouched.
2. **Stray-file check at open.** A state file that exists, holds no lease
   (live or dead), has no `pending`, `hydrating` or `deleting`, and records a
   `pushedAt` means the last holder pushed and deleted the store. Local files
   found then were written by a process that held no lease. The open does not
   take them as `disk`: it rebuilds from BigQuery and folds the stray file in
   with the store's own merge rule (verdicts: `mergeEntries`; seen history:
   the stray rows through the normal append, which drops rows already
   present; Board: the stray records appended after the rebuilt fold, newest
   wins). Stream day files have no safe merge (byte offsets), so a stray day
   file stops the open with the Retry/Quit dialog naming the file. A crash
   leaves a dead lease, and a missed push leaves `pending`, so neither is
   mistaken for a stray file.

**G1. Folder-store fixes** (in `bigQueryFolderStore.js`). All folders benefit.
1. **Two-phase rebuild.**
   - *Phase 1* reads metadata only: `rel_path, chunk_index, content_sha256,
     encoding, ingested_at, recorded_at`, without `content`. It picks each
     file's winning version.
   - *Phase 2* reads `content` only for the winners. It filters on
     `recorded_at BETWEEN @lo AND @hi`, one range per distinct
     `recorded_at` day of the winners' rows as phase 1 returned them (for an
     append chain, every segment's day: segments of one day file are pushed
     on different days, and folder rows carry the file's mtime, not the push
     time), so the query reads only the partitions that hold them. Today's query
     reads `content` for every version of the store, which grows with history:
     the dry-run upper bound is 580 MB.
   - Each phase bills at least 10 MiB.
   - *Gate:* a dry run and a real run must show partition pruning
     (`totalBytesBilled` close to the winners' size) before this replaces the
     old query.
2. **Crash during a rebuild** (crash case 2 in the folder-store map).
   - Write `hydrating: {files: [...]}` to the state file before the first
     file is written, and clear it afterwards.
   - An open that finds `hydrating` with a dead lease deletes those files and
     rebuilds again. Every one of them is already in BigQuery.
3. **Crash during the delete loop** (crash case 4). Write the new manifest,
   `pushedAt` and `deleting: true` before deleting files, and clear
   `deleting` after. An open that finds `deleting` deletes the files that
   still match the manifest (all are in BigQuery) and rebuilds; `deleting`
   also keeps G0.2 from calling the leftovers stray.
4. **Push confirmation** (`presentKeys`). Add `store = @store AND
   recorded_at BETWEEN @minRecordedAt AND @maxRecordedAt`, the smallest and
   largest `recorded_at` of the rows being confirmed, so the check prunes by
   cluster and partition instead of scanning all of `files.dedup_key`. A
   filter on the push day would be wrong: folder rows carry the file's mtime
   as `recorded_at` (`fileRows(..., {modifiedAt})`, `bigQueryFolderStore.js:273`),
   so an older file's rows sit in older partitions and would never be found,
   and the push would stay `kept` at every quit.
5. **Outbox headroom.**
   - Before enqueueing, compare the push size with the outbox's free bytes
     (256 MB cap) and free buffer rows (50,000 cap).
   - If the push does not fit, enqueue it in slices: flush and wait between
     slices until the deadline. Whatever is left keeps the local copy.
   - **`pending.manifest` covers only what was enqueued.** Today it is every
     local hash (`bigQueryFolderStore.js:299`) and the next release adopts it
     whole once its keys are present (`:265`). With slices, that would mark
     files or records that were never enqueued as held by BigQuery: the next
     diff would skip them and the release after would delete them. Files or
     records not fully enqueued keep their old manifest entry, so the next
     release pushes them.
   - Rows are never silently dropped. This matters once no disk copy exists.
6. **Re-sent rows reuse their keys.** `pushId` in every row identity
   (`bigQueryFolderStore.js:269`, `:273`) means each re-push after an
   unconfirmed or partial push (crash case 3, a sliced push, a generation
   that spans quits) stores the content again. With 60 MB Board pushes and
   day-file segments that is a lasting duplicate in BigQuery. Segment rows
   (Store 3) and `hot_records` rows (G2) therefore use content-derived
   identities without `pushId`, so a re-sent row is dropped by the outbox's
   seen keys once loaded and `presentKeys` confirms the earlier copy.
   Whole-file folder rows keep `pushId`: there an A→B→A change must make a
   new newest row, and they are small.
7. **Paged results.** Add `client.queryPages()`, which uses `getQueryResults`
   with `maxResults` and `pageToken`. Rebuilds write each page to the target
   file as it arrives instead of holding a whole store in the 4 GB shared
   heap. This is needed for streams and the Board.
8. **Quit order and budget.** `releaseBigQueryFolders` releases one store at
   a time against one 20 s deadline (`bigQueryFolderStore.js:333-341`), in
   the order the opens finished (`opened.set` runs after the await, `:222`).
   With Board pushes of about 60 MB a day and day-file segments of up to
   about 37 MB (the measured first push took 14.2 s for 26 MB), a large
   store could use up the budget before verdicts or seen history are pushed.
   Release in a fixed order, smallest and most-shared first: verdicts, seen
   history, the existing folders, streams, then Boards. A store that misses
   the deadline ends `kept`, which is safe: the files stay, the next start
   opens them as `disk`, and the next release adopts or finishes the push.
   *Owner decision:* for the last app out, either let the quit run past 20 s
   with a "Saving to BigQuery" note until every push confirms, or accept that
   on heavy days a Board file stays on disk until the next quit.

**G2. Hot record set** (new module
`shared/electron/bigquery/bigQueryRecordSet.js`, new table `hot_records`).
- **Table `hot_records`**: the envelope, plus `store STRING REQUIRED`,
  `scope STRING`, `record_type STRING`, `record_id STRING`, `seq INT64`,
  `rev INT64`, `generation INT64`, `deleted BOOL` and `text STRING`.
  - DAY-partitioned on `recorded_at`, which is the push time.
  - Clustered by `[store, scope, record_type, record_id]`.
  - `text` holds the record's exact JSON text. The `JSON` type is avoided on
    purpose, because BigQuery does not keep object key order, and job objects
    are hashed and iterated by the app.
  - `dedup_key` = hash of `{store, scope, type, id, rev, generation}`, with
    no `pushId` (G1.6). `rev` is a per-store counter (`revMax` in the state
    file): a change gets `rev = ++revMax` when it is first queued, and a row
    re-sent after an unconfirmed push keeps its `rev`, so it has the same key.
    `generation` is in the key so that a generation rewrite of an unchanged
    record is not dropped as already seen, which would leave the generation
    incomplete for ever.
- **Spec**: `{ store, scope, file, codec, shared? }`. The codec maps the
  local file to `{type, id} → {text, seq}` and back. Its `write(records)`
  must give the same in-app state as the file it came from.
- **State file**: `<outbox>/records/<sha256(store+scope)[0:24]>.json`. It
  holds the same leases and cross-process lock as the folder store, plus
  `manifest: {type\nid: {sha: sha256(text), seq, rev}}`, `seqMax`, `revMax`,
  `generation`, `genStartedAt`, `genInProgress`, `liveBytes`,
  `deltaBytesSinceGen`, and `pending` / `hydrating` / `deleting` as in G1.
  `pending` holds the queued rows' ids with their `rev`, never the whole
  local manifest (G1.5).
- **Open.** The source rules are the folder store's:
  - another live lease: `shared`;
  - a local file exists: `disk`, except for a stray file (G0.2);
  - otherwise rebuild from BigQuery. The rebuild runs two queries:
    1. Find the start T of the newest complete generation: each `__gen`
       marker row carries its generation g, its start time and the live
       record count. Generation g counts as complete when
       `COUNT(DISTINCT CONCAT(record_type, '\n', record_id))` over rows with
       `generation = g AND recorded_at >= <its start>` equals that count
       (DISTINCT, because an outbox retry can load a batch twice). No
       complete marker, which is the case before the first generation, means
       T = the beginning. These columns are tiny (10 MiB billed).
    2. `SELECT record_type, record_id, seq, rev, deleted, text … WHERE store
       AND scope AND recorded_at >= @T QUALIFY ROW_NUMBER() OVER (PARTITION
       BY record_type, record_id ORDER BY rev DESC) = 1`, paged
       (`queryPages`). Deleted records are dropped, the rest are ordered by
       `seq`, `codec.write` runs, and the file is written atomically.
       `revMax` and `seqMax` are raised to at least the largest values read,
       so a state file that is behind (for example after the migration
       script pushed) can never issue a `rev` lower than one in BigQuery.
  - Rows still waiting in the outbox win over BigQuery when their `rev` is
    higher. This needs the outbox reader to read `hot_records` batches;
    today's `readPendingRows` reads only `files` batches
    (`bigQueryFolderStore.js:148-150`).
  - If BigQuery cannot be read, open fails, the app shows Retry/Quit, and
    it never runs on an empty stand-in.
- **Release** runs under the lock. Only the last lease holder pushes.
  1. Decode the local file and diff it against the manifest:
     - a changed or new record becomes a row;
     - a record that is gone becomes a `deleted = true` row (a tombstone).
       This covers forgotten verdicts, LRU evictions and pruned rows.
       Nothing in BigQuery is removed.
  2. **Order (`seq`).** Walk the file in order with `last = -1`. A record
     that is new, or whose kept `seq` is not above `last`, gets
     `seq = ++seqMax` and is pushed even if its text is unchanged; otherwise
     it keeps its `seq` and `last` becomes that `seq`. The rebuilt `seq` order
     is then exactly the file's order. Map insertion order moves in two ways
     today: a key deleted and set again goes to the end, and the LRU sort
     above the cap reorders everything (then every record gets a new `seq`,
     once).
  3. Enqueue the rows (with G1.5 slicing), flush, and confirm by `dedup_key`
     (`store`, `scope` and the push's `recorded_at` range, as in G1.4).
  4. Write the state with `deleting`, then delete the file (G1.3).
  5. **Generation rule:** when `deltaBytesSinceGen > 2 × liveBytes`, the push
     instead writes every live record again as generation g+1 (with
     `recorded_at` = now) and ends with a `__gen` marker. Rebuilds then read
     only from T onward, so rebuild bytes stay at most about 3× the live size
     however long the history gets. Old generations stay in BigQuery. A
     generation too big for one quit is recorded as `genInProgress` and
     continued at the next release with the same `rev`s and generation, so
     its rows are not stored twice; until its marker loads, rebuilds keep
     using the previous T, which is still correct.
- **Crash safety** follows the folder store:
  - a crash while running leaves the file, which opens as `disk` with the
    last confirmed manifest;
  - a rebuild writes `.partial` and renames it at the end, so a crash during
    a rebuild leaves no half file;
  - an unconfirmed push is adopted at the next release.

### Store 1: role-screen verdict cache

- **Spec:** `{ store: 'role-screen-verdicts', scope: '', file:
  <shared>/job-role-screen-verdicts.json, shared: true, codec }`.
  - It is opened by `openJobAppBigQueryFolders`. A new `records` list is
    added beside the folder list, so `jobAppBigQueryFolders` and its order,
    which tests pin at `bigquery-store.js:589` and `:659`, are left untouched.
  - It is released by `releaseBigQueryFolders` in the same quit budget, with
    `otherAppRunning`.
- **Codec.**
  - Each record: type `verdict`, id = the key, text =
    `JSON.stringify([key, outcome, reason, usedAt, companies])`.
  - `write()` builds `{version: 3, entries}` in `seq` order, which is the
    pushed file's entry order (G2 release step 2), so a rebuilt file is
    byte-identical to the pushed one.
  - **The LRU sort in `jobRoleScreenVerdicts.js:179` is NOT changed.** An
    earlier draft made it total; that is unnecessary once `seq` keeps the
    order, and it would change eviction: ties are common, not rare, because
    `record()` stamps a whole batch with one `now`
    (`jobRoleScreenVerdicts.js:265-305`), and the stable sort breaks them by
    insertion order.
- **Runtime code stays as it is:** the locks, the `mtime:size` cache, the
  legacy merge, eviction, `__setJobRoleScreenVerdictStoreForTests`, and the
  pinned line `const ROLE_SCREEN_VERDICT_MAX_ENTRIES = 50_000;`. The file
  stays where it is.
- **One change in `write()`:** drop the `mirrorRoleScreenVerdicts(doc.entries)`
  call, so the data is not written twice. The function stays exported for
  the backfill and for `bigquery-store.js:234-243` and `:284-296`.
- **Exactness:** every entry, `usedAt` included, is part of the diff, and
  `seq` keeps the entry order, so the LRU order and its tie-breaks survive
  restarts exactly.
- **First runs on the new build, before the migration:** the shared file does
  not exist, so the first open rebuilds from an empty `hot_records` and
  writes no file (an empty record set leaves the file absent, as today); the
  first lookup then merges that app's own userData file as today. That first
  release pushes everything as ordinary rows, not a generation, and later
  rebuilds read from the beginning until a generation exists.
- **Local data:**
  - `<shared>/job-role-screen-verdicts.json` exists from the first app's open
    to the last app's confirmed release.
  - The `.lock` file and `*.tmp` scratch files are transient.
  - After the migration, none of the per-app userData files exist.
- **Cost.**
  - Rebuild: about 3.4 MB of text, 10–20 MB billed in two queries, about
    2–4 s. It runs in parallel with the folder opens, so it adds little to
    app start.
  - About 60 rebuilds a month is roughly 1.2 GB of queries a month.
  - Storage: about 2–5k touched entries × about 200 B per session, around
    60 MB logical (about 15 MB physical) a month.
  - Row size: about 200 B, far below any limit.

### Store 2: seen history

- **Spec:** `{ store: 'folder:infinite-canvas-shared/jobs-history', dir:
  sharedRoot, files: ['jobs.jobs-history.csv',
  'jobs.jobs-history.csv.pending.json', 'jobs.jobs-history.v2.csv'], shared:
  true }`.
  - It goes at the end of `jobAppBigQueryFolders`, after the research spec,
    so `.find(spec => spec.files)` still finds research first.
  - The assertion at `bigquery-store.js:661-664` stays as it is and still
    passes: it releases only the research spec, which lists only
    `company-research-cache.json`, so `jobs.jobs-history.csv` is untouched by
    that release whether or not a history spec exists. (An earlier draft said
    to update it.) Its `openJobAppBigQueryFolders` calls at `:651` and `:657`
    now also open the history spec against the fake client, which must answer
    the phase-1 query.
- **No change to how history is read or written.** The paths, the 60-day
  prune, v2 replace/skip, the receipt and every reader stay byte-for-byte as
  they are. Matching, cooldowns and the goldens therefore cannot change.
- **Drop the two `mirrorJobsHistoryCsv` calls** in `jobsHistory.js`
  (`appendJobsHistoryLocked`, `appendHistoryV2`). `jobsHistory.js` is not
  moved or split. `jobsHistoryRows` stays for the backfill and for the test
  at `bigquery-store.js:222`.
- **Not part of this design:** v1 and `.pending.json` still have no
  cross-process lock. Both apps keep sharing one disk copy, so the risk is
  the same as today. Fixing it is a separate, recommended task.
- **Readers fail open** (`loadJobsHistory` returns `[]` on a read error, and
  the v2 file is skipped when absent). That is why G0 matters most here: a
  run against an unopened store would show every listing again, and its
  first append would write a small v1 file that G0.2 must catch.
- **Local data:** the three files and `jobs.jobs-history.v2.csv.lock` exist
  from the first app's open to the last app's confirmed release. The new
  build's first quit already pushes and deletes them (they open as `disk`),
  so migration step 2 only verifies.
- **Cost.**
  - Rebuild, with G1.1 pruning to the winners' days: about 10–20 MB billed,
    2–4 s.
  - Push: a changed file is pushed whole, about 1.4 MB now and 6–11 MB at
    steady state.
  - At about 60 last-app-out quits with changes a month, that is up to
    roughly 480 MB logical a month. CSV compresses well, so it is about
    100 MB physical.
  - *Revisit trigger:* if history passes 15% of storage, move it to a hot
    record set with an order key.
- **Built 2026-11-27** (`seenHistoryFolderSpec` in `bigQueryFolderStore.js`,
  tests `scripts/tests/bigquery-seen-history.js`). With it, the folder store got
  G1.1 (two-phase rebuild), G1.2 `hydrating`, G1.3 `deleting`, G1.4 pruned
  `presentKeys`, G0.2 for specs with `mergeStray` (marked by `cleared`, set only
  when a release deleted every file), and G0.1 in `jobsHistory.js` (writes
  refused while the state file exists and this process has not opened the
  store). A release now deletes all files or none, so a file written during the
  quit can never leave half a folder that the next release would tombstone.
  Not done: G1.5 slicing (a history push is at most about 11 MB, far inside the
  outbox caps; an over-cap push is not confirmed and stays `kept`), and G0.2 for
  the four older folders (no merge rule; they still open strays as `disk`).
  Dry runs, 2026-11-27, on `folder:Job Board/official-postings`: phase 1
  686 KB processed, phase 2 for three days 116 MB, an empty day 0 B, confirmation
  0 B; the old single query 580 MB. Each real query bills at least 10 MiB.
  Migration: the first quit on the new build pushes and deletes the files (they
  open as `disk`); `node scripts/bigquery-move-hot.mjs` (step 2) verifies or
  moves what is left, byte for byte, before deleting.

### Store 3: job listing streams

- **Spec:** `{ store: 'folder:infinite-canvas-shared/job-streams', dir:
  <shared>/job-streams, shared: true, lazy: true, appendOnly: /\.jsonl$/ }`.
  It goes last in the list and has no `files` field.
- **Lazy mode** is new in the folder store.
  - Open runs the phase-1 metadata query (10 MiB billed, about 1–2 s) and
    stores a remote manifest `{rel: {sha, size, segments, local:false}}` in
    the state file. It downloads only the files that do not match
    `spec.lazy` (here every `stream.json`, about 100 B each), because
    `listJobListingStreams` and maintenance find streams by reading
    `stream.json` (`jobListingStream.js:457-470`); day files stay remote.
  - `ensureFolderFiles(spec, rels)` fetches the named files with phase 2 for
    exactly those files' partitions. **The download runs outside the folder
    lock**, into `<file>.partial`; the lock is taken only to check that the
    file is still not local, rename it into place and mark it `local`.
    Holding the lock for the download would make the other app's start-up
    open wait (lock timeout 10 min, `bigQueryFolderStore.js:28`) behind a
    fetch of up to about 1 GB. The other app reuses a file that is already
    local.
  - `remoteFolderFiles(spec)` lists the files that exist only in BigQuery.
  - **Release never tombstones a file just because it is not local.** Today
    every manifest path missing locally gets a tombstone
    (`bigQueryFolderStore.js:275-283`); in lazy mode that would erase every
    day nobody fetched this session. A lazy manifest keeps `local:false`
    entries as they are, and only paths in an explicit `removed` list (filled
    by maintenance, below) get tombstones.
- **Append segments** are new in the folder store.
  - At release, a day file whose local bytes start with the version BigQuery
    holds (the same sha over the first `size` bytes) is pushed as a segment:
    only the new bytes. The segment rows carry `segment_offset INT64` and
    `base_sha256 STRING`, new NULLABLE columns that `ensureTables` adds.
  - Anything else is pushed whole.
  - A segment row's identity is `{store, rel, base_sha256, segment_offset,
    sha256(segment)}` without `pushId` (G1.6), so re-sending it after a missed
    quit stores nothing new.
  - A rebuild joins the segments in offset order and checks every sha in the
    chain.
  - The result: a day's content is stored once, however many quits it spans.
- **Changes in `jobListingStream.js`.** The file stays where it is; no
  source-text test slices it.
  - **Day listing includes remote days.** `dayFiles` (`jobListingStream.js:247-251`)
    is a `readdir`, and `readJobListingStream` uses its result to choose the
    start day, to jump a position whose day is gone to the next kept day
    (`:271-276`), and to decide which file is newest (torn last lines are
    left only in the newest). It also passes over a missing file as empty on
    `ENOENT` (`:280-285`). With local-only listing, a Board positioned on a
    day that is only in BigQuery would be moved past it, and every listing in
    it would never be judged. So `dayFiles` goes through a hook, installed
    by main.js, that returns local plus remote days minus `removed` ones; the
    default hook (tests, no BigQuery) is today's `readdir`.
  - **Fetch inside the loop.** Each function calls a second hook,
    `ensureDay(dir, day)` (it runs `ensureFolderFiles`), immediately before
    each `readFile` of a day, not once up front: `readJobListingStream` per
    day as it advances; `readLatestJobListingStreamStatus` newest first, as
    far back as it reads; `jobListingStreamTailPosition` the newest three
    days; `pruneJobListingStream` and maintenance never fetch. `ENOENT` is
    then passed over only for a day in `removed`.
  - `appendJobListingStreamRecords` makes sure today's file is local before
    its first append, so an append never starts a new file over a day that
    exists only remotely.
  - `listJobListingStreams` and `runJobListingStreamMaintenance` work over
    local plus remote days (sizes for the opt-in byte cap come from the
    manifest). Pruning a remote-only day adds it to `removed` in the state
    file without downloading it, so age pruning, and "a reader behind a
    removed day continues from the oldest kept day", behave exactly as now.
  - **Start-up maintenance waits for the open.** Today `main.js:1352` starts
    maintenance without awaiting, before the folder open at `:1356`, so it
    would run before the remote manifest exists and race the open. It moves
    into `bigQueryFoldersReady.then(...)`. The call keeps the pinned text
    `runJobListingStreamMaintenance(jobListingStreamRoot()`
    (`job-listing-archive.js:327-336`), as does the one in `searchHandlers.js`.
  - The call to `mirrorListingStreamRecords` in the append path is removed.
    `listingStreamRows` stays for the backfill and the tests. Update
    `bigquery-store.js:269-274`.
- **`sendListingsToStream` must not read every day (part of this step, not
  a follow-up).** It reads the whole stream (`listingStreamEmitter.js:49-64`)
  on every Solve, Resume and run end. In BigQuery-only that is a fetch of
  87 MB now and about 1 GB at 30 days (about 2 minutes, and the same bytes
  on disk and in the heap), on a user-visible path, and up to about 60 GB of
  queries a month. What it uses from the read: `runKnown` and `sentByRun`
  (records of this `runId` only), `marks` (only consulted for keys in
  `sentByRun`, and always overwritten by this run's later record, so only
  records from this run's first day on matter), and `withText` (any record
  of the key, any run, any day). So each stream folder gets a small
  `send-index.json`: `{version, runs: {runId: firstDay}, textKeys: {key:
  lastDayWithText}}`, updated by `appendJobListingStreamRecords` in the same serialized step as
  the append, and pushed by the folder store like any other file. The read
  then starts at `{day: runs[runId], offset: 0}` and takes `withText` from
  the `textKeys` whose day is still kept (a full read sees only kept days, so
  a key whose last text record was pruned must drop out). A missing or other-version index, or a run not in it, falls
  back to today's full read, and the index is rebuilt from it. A test runs
  both paths over the same stream and requires identical records out.
- **The legacy `infinite-canvas` app** resolves the same `job-streams` root
  and holds no lease. After the cut-over it must not be run against this root.
  The migration script refuses to start while it runs, and G0.2 stops the
  next open if it wrote a day file anyway.
- **Local data:**
  - `stream.json` for each stream;
  - today's day file once the Search appends;
  - the day files a reader has fetched.
  These exist from fetch or creation until the last app's confirmed release.
  Days that are never read never come back to disk.
- **Review fixes (2026-11-27).**
  - *Segment partition.* An append segment is recorded in its chain's first
    day (`state.roots`; `modified_at` still names the write time), so a
    chain appended over many days sits in one partition. The send index is
    eager and append-only, and before this a cold open's fetch of it scanned
    every day since its last whole rewrite (up to about 37 days). Dry runs
    on 2026-11-27 of the streams `files:contents` query: one day 1.5–21.9 MB
    (bills the 10 MiB minimum up to 22 MB); the eight days 2026-11-20 to
    2026-11-27, 173.8 MB.
  - *Quit order.* The BigQuery release at quit waits (up to 6 s,
    `shared/electron/quitWorkGate.js`) for the page and browser closers that
    stop running searches, and its budget is what is left of the 25 s quit
    backstop (at most 20 s). The streams release first lets appends already
    queued finish (`drainJobListingStreamWrites`, at most 5 s), so a run's last
    status reaches the push instead of being refused after the release.
- **Cost.**
  - Open: 10 MiB.
  - A day fetch bills about that day's size, at most about 40 MB. A typical
    session fetches one or two days: about 40–80 MB, roughly 5–10 GB a month
    across both apps.
  - `sendListingsToStream` with the index reads from the run's first day
    only: usually one or two days, already local in the session that
    appended them.
  - A new Board, a Board adding a stream, or a Coordinator whose members
    changed (`boardIntake.js:140`, position reset to null) reads from the
    oldest kept day: up to about 1 GB once, as today on disk.
  - Storage is the content once: about 0.5–1 GB logical on busy months,
    roughly 100–170 MB physical.
  - A row is one 4M-character chunk, as today.

- **Built 2026-11-27** (`jobStreamsFolderSpec`, `openLazyFolder`/`releaseLazyFolder`,
  `ensureFolderFiles`, `readBigQueryLazyFiles`, `appendSegmentRows` in
  `bigQueryFolderStore.js`; hooks in `bigquery/jobStreamFolderStore.js`; tests
  `scripts/tests/bigquery-job-streams.js`). Differences from the text above:
  - The spec sits just before seen history (not last), so history stays last
    and the existing order tests hold; its rank (3) still releases it after
    every other folder.
  - The index is `send-index.ndjson`, append-only (one line per append:
    `{v, through, runs: {runId: [firstDay, lastDay]}, text: {day: [keys]}}`),
    so it is pushed as segments like a day file instead of a whole JSON file
    per quit; `.ndjson`, so the frozen backfill never reads it as listings. A
    line a crash lost is made up by the next append (it scans from the last
    `through`), and it is rewritten whole when unreadable or when it still
    names days pruned more than 7 days before the oldest kept day.
  - A run that the (caught-up) index does not name reads nothing instead of
    falling back to the full read: with no record of the run kept, the full
    read finds nothing that changes the result. A missing or broken index
    still falls back. The equivalence test covers several runs and days,
    late text, a torn line, a lost index line, pruning and a status-only run.
  - A reader positioned at or past the end of a day only BigQuery holds moves
    on without fetching it (nothing can be appended to a day that is not local).
  - G0.2 for streams stops the open only for a local file that contradicts
    BigQuery's version; a file BigQuery does not hold, or one that only
    extends its version, is kept and pushed.
  - A version counts as held only when all its chunks and its whole chain
    have loaded; a re-push after an unconfirmed quit whose rows are still in
    the outbox builds on them instead of making new ones.
  - `readLatestJobListingStreamStatus` returns null when a day it needs cannot
    be fetched, rather than an older day's status.
  Dry runs, 2026-11-27, on the real `files` table (store has no rows yet):
  phase 1 (open) 715 KB processed without the two new columns, which the first
  load adds (each real query bills at least 10 MiB); a one-day content fetch
  21.9 MB processed as an upper bound before clustering prunes. Migration: the
  new build's quits push and delete the local streams (they open as `disk`; the
  87 MB first push may span quits). `node scripts/bigquery-move-hot.mjs` step 3
  builds missing send indexes, pushes the rest with no deadline, rebuilds every
  file from BigQuery and compares byte for byte before the release deletes
  anything. Not run against the real folders yet.

### Store 4: Board listing state

- **Spec**, created per Board: `{ store: 'board-listings', scope:
  path.basename(storePath), file: storePath, shared: false, codec }`. The
  file name already holds `sha256(canvas path)` and `sha256(board id)`, so it
  is unique.
- **Open.** At the top of the `board-intake-step`, `board-intake-state`,
  `record-board-shown-listings` and `board-intake-forget` handlers in
  `boardIntakeHandlers.js`, add `await ensureBoardListingStore(storePath)`.
  This is one added line per handler; the strings the source-text tests pin
  (`recordCoordinatorJudged(canvasFilePath, entries)`, `...boardSeenLoaders({
  canvasFilePath, nodeId })`, `needsRoleScreen`, no gate strings) stay.
- **Prefetch.** After the first window opens, the Job Board app opens in the
  background the Board scopes of the Board nodes present in the open canvas
  (their ids give `boardListingStorePath`). It does not prefetch every scope
  whose state file names this canvas: a deleted Board leaves its state file
  behind, because no renderer code calls `board-intake-forget` with
  `removeBoard` (the preload method at `shared/electron/preload.js:220` is
  unused), so that would rebuild 150+ MB per dead Board at every start.
  Intake usually finds the store ready.
  - The cards themselves live in `job-board.json` and appear at once.
  - Only intake and member-box counts wait for the rebuild.
- **Release** happens at quit, last in the quit order (G1.8), and when
  `removeBoard` runs. After `removeBoard` deletes the file, the release
  writes a tombstone for every record (nothing in BigQuery is removed) and
  records the scope as removed, so neither prefetch nor G0.2 brings it back.
- **Codec.** Add `compactedBoardListingRecords(state, at)` to
  `boardListingStore.js`, taken out of `compactBoardListingStore`.
  Compaction and the codec share it, so a rebuilt file is exactly a compacted
  file. The fold, including the `rows` Map order through `seq`, is identical,
  so the cards, seen-history checks and goldens stay identical.
  - Record ids:
    - `row`: the listing key;
    - `run`: `streamId\nrunId`;
    - `status` and `pos`: the stream id.
  - Positions are now part of the push. They live nowhere else once the
    local file is gone.
  - **Job bodies** are separate records: type `job`, id = `sha256(job text)`.
    A `row` record carries `jobSha` instead of `job`. A re-judge that changes
    only `state` or `mark` pushes about 0.5 KB, not 16 KB.
  - The fold keeps no `at` for `run`, `status` and `pos` records
    (`applyRecord`, `boardListingStore.js:186-195`), and compaction stamps
    them with `now` (`:283-292`). Their text therefore leaves `at` out, or
    every release would push every one of them again. A rebuilt file stamps
    them with the rebuild time, which nothing reads. A `row` keeps its own
    `at`, which the fold does keep.
  - **Rebuild memory.** The rows refer to job bodies by `jobSha`, so the
    rebuild reads the `job` records first into a Map (about 150 MB now),
    then pages the other records and writes each line as it goes. That is
    the same order of heap as today's cold `loadBoardListingState` of the
    281 MB file.
- **Drop the call to `mirrorBoardListingRecords`** in
  `appendBoardListingRecords`. `boardListingEntries` stays for the backfill
  and for the test at `bigquery-store.js:239`.
- **Local data:** the `.jsonl` exists from the Board's first use (or its
  prefetch) in an app session until the confirmed release at quit. The
  `*.compact.tmp` file is transient.
- **Cost today:**
  - The live fold is 10,079 keys: about 5 MB of row text plus about 150 MB
    of distinct job bodies.
  - A rebuild bills about 155–450 MB (generation rule) and takes about
    5–15 s in the background.
  - About 60 Board opens a month is 10–27 GB of queries.
  - The first push after a day of new listings is about 60 MB of new job
    bodies plus the changed rows. G1.5 slices it, and a push that does not
    fit in the 20 s quit budget keeps the file and finishes at the next
    release.
  - A job body is at most a few hundred KB, a small fraction of the 100 MB
    row limit.
- **Built 2026-11-27** (`boardListingRecordSet.js` codec, spec and
  `ensureBoardListingStore`; `boardListingHotMove.js` migration, both in
  `apps/job-board/electron/ipc/jobs/`; `compactedBoardListingRecords`,
  `foldBoardListingText` and `withBoardListingStoreFile` in
  `boardListingStore.js`; tests `scripts/tests/bigquery-board-listings.js`).
  Differences from the text above:
  - No separate prefetch: the Board node asks `board-intake-state` as soon as
    it mounts, which opens that Board, so only the Boards in the open canvas
    are fetched, as the window opens. Nothing scans state files.
  - The record set gained `codec.orderGroup`: run, row, status and pos each
    keep their own order with the `seq` rule, and job bodies have none, so a
    new run (written before the rows in a compacted file) or a new job body
    does not re-send every later record. `spec.withFile` runs the record set's
    file reads, rebuild and delete in turn with the runtime's own writes.
  - G0.1 for Boards: a run that does not open BigQuery (BigQuery off, the dev
    runtime, the smoke test) refuses a Board whose state file exists in the
    real shared root's outbox (`defaultSharedAppDataRoot()`), since Board
    files live beside the canvas and the throwaway shared root does not cover
    them; a Board BigQuery has never held works locally as before.
  - A Board released at quit (or removed) is not opened again by the same
    process; a call then fails instead of rebuilding during quit.
  - `removeBoard` releases with `removed: true` (a tombstone per record,
    `removedAt` in the state). Nothing in the renderer calls it yet.
  - The rebuild still holds the whole store in memory and writes the file in
    one go (no line-by-line paging into the file); about 2x the live size.
  - Dry runs not recorded: `hot_records` does not exist yet (it is created by
    the first load), so `--measure` reports the record-set queries as failed
    until then. Expected: the rebuild reads the live set (about 155 MB now)
    up to about 3x with the generation rule; generations and present queries
    bill the 10 MiB minimum.
  Migration: the new build's quits push a Board on disk (it opens as `disk`;
  the first 155 MB push spans quits). `node --max-old-space-size=6144
  scripts/bigquery-move-hot.mjs [--workspace <dir>]` step 4 pushes every
  `*.board-listings.*.jsonl` in the workspace folder as generation 1 with no
  deadline, rebuilds it and compares folds before the release deletes it.
  Not run against the real data yet. `bigquery-backfill.mjs` reads
  `--canvas-dir` only with `--include-hot-stores`.

- **Open owner decision: Board growth.** The live set has no age limit and
  grows by about 3.8k keys, roughly 60 MB of job bodies, per scrape day.
  This is already true of the local file (281 MB in 2.6 days). After a month
  it would be about 100k keys and 1.6 GB, which makes a minute-long rebuild
  and a 1+ GB heap. BigQuery-only makes this visible but does not cause it.
  A retention rule, such as keeping no job body for filtered or dropped rows
  older than N days, would change what the Board can re-judge, so the owner
  has to choose it. This design works unchanged under any rule chosen.

- **Review fixes (2026-11-27).**
  - *Table split.* Boards write to their own table `hot_board_records`
    (same schema and clustering as `hot_records`; `spec.table`). The
    verdict rebuild at every app start therefore never scans the Boards'
    job bodies, whatever clustering prunes.
  - *Generations query.* Marker rows carry `gen_started_ms` and `gen_count`
    columns, so the query reads no `text`, and it reads only partitions from
    the state's `genStartedAt` on (`recorded_at >= @since`; a marker is
    recorded after its generation starts). Without a state file it reads
    from 0 once, on the small columns only.
  - *Pending rows.* A release keeps every earlier unconfirmed row named in
    `pending` until a newer row for the same record is queued over it or
    BigQuery confirms it. A release that sends nothing (deadline passed, a
    failed load) no longer forgets rows that may still load from the outbox.
  - *G0.2 sign.* Every open clears `pushedAt`, so a file an `in-use` release
    keeps on disk (other app starting, no lease) is not taken as stray.
  - *Stray merge crash.* `hydrating.stray` marks a stray merge; a crash
    during it keeps the file (the stray file, or the merged file that
    replaced it whole) and merges it again, instead of deleting it.
  - Dry runs still not recorded: neither table exists yet (the first load
    creates them). Expected after the fixes: generations bill the 10 MiB
    minimum; the verdict rebuild bills the verdict rows only (KB, so 10
    MiB); a Board rebuild bills the Boards' text since that Board's
    generation start (at most about 3x the live set per Board).

### Local data over time (all four stores)

| Moment | Verdicts | Seen history | Streams | Board state |
|---|---|---|---|---|
| Neither app open | none | none | none | none |
| First app's window opening | file rebuilt (or reused from a crash) | 3 files rebuilt | `stream.json` only (manifest in the state file) | none |
| While working | file, rewritten by screens | files, rewritten by appends | fetched days, today's day file | file once the Board is used or prefetched |
| Second app opens | reuses the same files (`shared`) | same | same; fetches more days on demand | not used by Job Search |
| One app quits, the other still open | kept (in use) | kept | kept | the Job Board pushes and deletes when it quits |
| Last app quits, push confirmed | deleted | deleted | deleted (the folder is removed when empty) | deleted |
| Push missed the budget or failed | kept, `pending` recorded; the next start opens as `disk` and the next release adopts or re-pushes | same | same | same |
| Crash | kept; the next start opens as `disk` | same | same | same |

The outbox (`bigquery-outbox/`) holds rows in flight and the seen-key files.
Those are queue and dedup data, not a copy of any store.

### Free-tier budget (estimates; recorded by build step 0)

| Store | Queries a month | Storage a month (logical / physical) |
|---|---|---|
| Verdicts | about 1.2 GB | about 60 MB / 15 MB |
| Seen history | about 1.2 GB | up to about 480 MB / 100 MB |
| Streams | about 5–15 GB (with `send-index.json`; without it up to about 60 GB more) | about 0.5–1 GB / 100–170 MB |
| Board state | about 10–27 GB | about 1.5–2 GB / 300–500 MB (job bodies, row changes, generations) |
| **Total** | **under about 45 GB of 1 TiB** | **about 0.5–0.8 GB physical** |

**Queries are far inside the 1 TiB limit.** **Storage is the real limit,**
because nothing in BigQuery is deleted. The dataset bills PHYSICAL bytes and
holds 0.26 GB today. At these rates it reaches 10 GiB in roughly 12–18
months, and Board job bodies are the largest part. Before then the owner
has two options:
- a Board retention rule (see Store 4);
- accepting paid storage, at about $0.04 per GiB a month for active physical
  storage.

Whether the free 10 GiB is counted on physical bytes is still UNCONFIRMED
(free-tier report). Build step 0 checks it. Physical billing also counts
time-travel and fail-safe bytes, but those come from changed or deleted rows,
and these tables are append-only, so they should stay near zero; step 0
records them too.

The storage figures assume G1.6: with `pushId` in the identity, every missed
quit would store the Board's day of job bodies (about 60 MB logical) again.

### Migration of on-disk data

A new script, `scripts/bigquery-move-hot.mjs`, follows the pattern of
`bigquery-move-cold.mjs`.
- **Preconditions.** It refuses to run while Job Search, Job Board or the
  legacy `infinite-canvas` app is running, and when the outbox is not
  empty.
- **Build check.** It also refuses until both apps have started once on the
  new build, which shows as a state file with the new schema version, so
  the G0 guards are in place before any local copy is deleted. (Old builds
  and other lease-less writers are handled by G0, not by this check.) Note
  that the new build's own first quit already pushes and deletes seen
  history and the shared verdict file; the script verifies those and moves
  what the apps never touch.
- **State files.** Every push the script makes goes through the same
  record-set or folder-store code under the store's lock and leaves the
  store's state file as a release would (`manifest`, `seqMax`, `revMax`,
  `generation`, `pushedAt`). Otherwise the next release would diff against a
  stale manifest, and a `revMax` below the script's revs would make later
  changes lose to older rows.
- **Safety.** It is safe to repeat, and it uses `--dry-run` to list what it
  would move.
- **Verify, then delete.** For every store, push, then rebuild from BigQuery
  into a temporary directory and compare. A local file is deleted only when
  it matches:
  - folders must match byte for byte;
  - record sets must decode to deep-equal records, and every `dedup_key`
    must be present.

1. **Verdicts.**
   - Read `<shared>/job-role-screen-verdicts.json`, if it exists, and the
     per-app files in Job Search, Job Board and `infinite-canvas`,
     including any `.merged-into-shared` copies.
   - Union them with the module's own legacy-merge rules (exported from
     `jobRoleScreenVerdicts.js`). Today the union is 19,262 keys, every one
     already in `records`.
   - Push the union as the next generation of `hot_records` /
     `role-screen-verdicts`, with revs above the state's `revMax`, verify it,
     then delete all those files.
   - The runtime legacy merge then has nothing left to merge. Its code and
     tests (`gs-ai-caches.js:31-35`, `:60-75`) stay.
2. **Seen history.**
   - Run `openBigQueryFolder`, which opens as `disk` because the files are
     local, then `releaseBigQueryFolder` for the history spec: one whole push
     of the three files, about 1.4 MB.
   - Verify, then let the release delete them.
   - The stale pre-split files under `~/Desktop/Job Search`
     (`canvas.jobs-history.csv`, its `.pending.json` and the backups) are
     already in `jobs_history` as `canvas.jobs-history.csv` (5,014 rows). The
     script lists them with their row-presence check and deletes them only
     with `--include-stale-history`, which needs the owner's yes.
3. **Streams.**
   - Push each day file whole, one day per slice to keep within the outbox
     cap: 87 MB in 3 files.
   - Push `stream.json`, and build and push `send-index.json` from one full
     read.
   - Verify each file, then delete it.
   - The Board's saved byte offsets stay valid, because the bytes are
     identical.
4. **Board state.**
   - For each `*.board-listings.*.jsonl` in the workspace folder (one file,
     281 MB), load the fold and push it as generation 1: rows without
     `job`, distinct job bodies, runs, statuses and positions. That is about
     155 MB in slices of at most 64 MB, with a flush between slices.
   - Rebuild it into a temporary file and compare the fold with
     `loadBoardListingState` of the original (rows, positions, runs and
     statuses, in Map order).
   - Delete the original.
5. **Afterwards.**
   - Report counts and bytes to `docs/bigquery-storage-design.md` (this
     section's "Built" note).
   - Run `node scripts/bigquery-backfill.mjs` once in `--dry-run` to show it
     finds nothing left to backfill.
   - **Backfill guard.** `runBigQueryBackfill` reads the stream day files,
     both history CSVs, every verdict file and every Board file
     (`bigQueryBackfill.js:67-96`, `:170-174`). Run while an app is open, it
     would copy the temporary local copies into the frozen tables, which is
     a second copy. `scripts/bigquery-backfill.mjs` therefore refuses while
     Job Search or Job Board runs and skips the four hot stores unless given
     `--include-hot-stores`. `runBigQueryBackfill` itself is unchanged,
     because `bigquery-store.js:284-296` pins its counts.

### Build order

Each step ships with its focused tests. The full suite runs once at the end
of each batch.

0. **Measure.** Dry-run and real-run every new query against today's
   tables: G1.1 phases 1 and 2 for `folder:Job Board/official-postings`, the
   `hot_records` queries on a test store, and a one-day stream fetch. Record
   `totalBytesBilled`. Confirm that partition pruning applies, and confirm
   the physical free-tier accounting.
1. **G0 and G1**, with tests for:
   - the throwaway shared root for the smoke test and
     `INFINITE_CANVAS_BIGQUERY=0`, and the getters refusing unopened writes;
   - stray-file detection (and that a crash, `pending` or `deleting` is not
     taken for a stray file);
   - two-phase rebuild equivalence;
   - `hydrating` and `deleting` recovery;
   - the pruned `presentKeys`, including rows whose mtime partition is older
     than the push day;
   - slicing and headroom, with `pending.manifest` limited to what was
     enqueued;
   - the fixed quit order.
   `main.js` changes here, so also run `job-listing-archive.js` and
   `job-coordinator-gate-shared.js`, which read its source.
2. **Seen history on the folder store.**
   - Add the spec and drop the `mirrorJobsHistoryCsv` calls.
   - `bigquery-store.js:661-664` stays; check that `:651` and `:657` still
     pass with the extra spec.
   - Run `job-coordinator-history.js`, `job-coordinator-solo-equivalence.js`,
     `job-coordinator-shared.js` and `job-run-staging.js`.
   - Migrate.
3. **`hot_records` and `bigQueryRecordSet.js`, then verdicts.**
   - Add the table to `BIGQUERY_TABLES`.
   - Write the codec (order kept by `seq`; the LRU sort is not touched), add
     the eager open/release and drop the mirror call. `bigquery-record-set.js`
     covers rev/seq rules, re-sent rows keeping their keys, generations that
     span quits, tombstones, and a delete-then-re-add keeping file order.
   - Run `gs-ai-caches.js`, `job-role-lock-regressions.js`,
     `bigquery-store.js` and `job-coordinator-report.js`, plus a new
     `bigquery-record-set.js`, registered in `scripts/test-runner.js`.
   - Migrate.
4. **Lazy folders and append segments, then streams.**
   - Add the columns, `ensureFolderFiles` (download outside the lock), the
     day-listing and per-day fetch hooks in `jobListingStream.js`, release
     without tombstones for unfetched days, maintenance over remote days and
     after the open, and `send-index.json` with its equivalence test.
   - Drop the `listing_events` mirror call and update the test at
     `bigquery-store.js:264-277`.
   - Run `job-listing-stream.js`, `job-listing-archive.js`,
     `job-board-intake.js`, `job-coordinator-board.js`,
     `job-coordinator-report.js`, `job-coordinator-main-run.js` and the
     goldens.
   - Migrate.
5. **Board state.**
   - Extract `compactedBoardListingRecords`, write the codec with job
     bodies (no `at` in run/status/pos text), add the lazy open in the
     handlers, the background prefetch of the canvas's own Board nodes, and
     drop the mirror call.
   - Run `job-board-intake.js`, `job-coordinator-board.js`,
     `job-coordinator-solo-equivalence.js`, `app-split-move.js` and the
     source-text tests that read `boardIntakeHandlers.js`.
   - Migrate.
6. **Docs.**
   - Move the four inventory rows to "BigQuery only while in use", and fix
     the stale figures: the verdict cap is 50,000, not 20k, and the Board
     store is 281 MB, not ~20 MB.
   - Mark `listing_events`, `jobs_history` and the `records` stores
     `role-screen-verdicts` and `board-listings` as frozen archives.
   - Close the owner decisions on Board retention and paid storage.

## Failure modes and recovery

| Failure | Effect | Recovery |
|---|---|---|
| Offline / DNS / 5xx | flush stops; batches stay sealed; backoff up to 6 h | automatic. Force it with `node scripts/bigquery-backfill.mjs --load-only` |
| ADC missing or expired | same as offline; `state.lastError` names the auth error | `gcloud auth application-default login`, then wait or run `--load-only` |
| Load reply lost after success | retry gets 409 → reads the existing job → success | automatic; nothing is loaded twice |
| Job failed (backend) | retries under `_<attempt+1>` | automatic |
| Rows rejected (schema/JSON) | retried skipping bad rows; if that fails too, the batch is logged and recorded, then kept in `failed/` (32 MB cap) | the queue continues; to load a kept batch after fixing the cause, move it back to `sealed/` and run `--load-only` |
| App crash between buffer and append | up to ~2 s of rows not in the outbox | the source stores still hold them; rerun the backfill (idempotent) |
| Crash mid-split | original batch and some parts both present | unrenamed `.partial` parts are deleted at start; renamed parts and the original share dedup keys, and the `_dedup` views hide duplicates |
| Crash mid-append | the open file ends in a torn line | the next append starts on a fresh line; the torn line is dropped before loading and counted |
| Seen file lost | some rows re-sent | `_dedup` views hide them |
| Two apps flushing | `flush.lock` lets one run; the other skips | automatic |
| Outbox grows while offline for long | it stops at `OUTBOX_MAX_BYTES` (256 MB, counting open + sealed + failed); further rows are dropped and counted in `state.droppedRows` / `lastDropAt` | loads when back online; re-queue dropped rows with the backfill (idempotent) |
| BigQuery unreadable at app start | a folder kept only in BigQuery cannot be rebuilt | the app asks Retry / Quit and never opens an empty folder; stray files (G0.2) are read and BigQuery is read before anything is removed, and their bytes are kept in `<state>.stray` until the open is recorded |
| Quit push unconfirmed (deadline, load error) | the folder stays on disk; its keys are recorded | the next start uses the disk copy; the next quit adopts the push if it loaded, else pushes again |
| Accidental table drop | data lost beyond 7-day fail-safe | contact Google support within 7 days; time travel restores within 48 h (`FOR SYSTEM_TIME AS OF`) |

## Backfill result

Run on 2026-11-26:

```
node scripts/bigquery-backfill.mjs --canvas-dir "$HOME/Desktop/Job Search"   # queue
node scripts/bigquery-backfill.mjs --load-only                              # load
```

**First load.** 13 batches loaded. 6 were rejected because the oversized-batch
split used `readline`, which also breaks lines at U+2028/U+2029 inside JSON
strings. The split now cuts on the byte `\n` only, and a regression test covers
it. The broken local batches were set aside, not loaded. The backfill was then
re-run with `--load`; the seen keys skipped the 61,197 rows already loaded.

**Final contents (live check, 2026-11-26).** In every table the row count equals
the number of distinct `dedup_key` values, so there are no duplicates.

| Table | Rows | Records from |
|---|---|---|
| `listing_events` | 19,216 | 2026-11-24 |
| `jobs_history` | 12,896 | 2026-09-25 |
| `records` | 54,728 | 2026-08-16 |
| `files` | 3,577 | 2026-10-07 |

The archive tables `listing_archive` and `listing_coverage` are empty and wait
for the Coordinator work. Three earlier provisional archive tables, which never
held rows, were dropped when the archive spec settled on these two.

**Disk.** During the recovery the outbox briefly held about 513 MB: the
backfill queue plus the six broken batches. The broken batches were deleted
once their rows were verified loaded. The outbox is now about 3 MB, mostly
seen-key files.
