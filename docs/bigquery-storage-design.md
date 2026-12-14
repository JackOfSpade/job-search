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
  once, a lost seen file) is hidden by the readers, which keep one row per
  `dedup_key`. **Readers dedup on the base table with `QUALIFY`:** filter on the
  partition and clustering columns, keep
  `QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`,
  and put filters on columns outside the key after it. The `<table>_dedup` views
  stay for ad hoc use only; a filter on a view cannot reach below its window, so
  it scans the whole table ("Schema review 2026-11-27"). The raw tables may hold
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
| Research cache | `<shared>/company-research-cache.json` | (not yet created) | merge-rewrite per burst of answers | **BigQuery only** between runs (folder) | `folder_files` / `folder:infinite-canvas-shared/company-research-cache.json`; backfill rows in `records` / `company-research-cache` |
| Coordinator registry | `<shared>/job-coordinators.json` | <10 KB | on membership change | **Disk + BQ** | `records` / `job-coordinators` |
| Career snapshots | `<shared>/career-snapshot-store/career-snapshots/<id>.json` | 7.8 MB | create-once per approved import | **BigQuery only** between runs (folder) | `folder_files` / `folder:infinite-canvas-shared/career-snapshot-store`; backfill rows in `files` / `career-snapshots` |
| Career incremental / clean layers | `<shared>/career-snapshot-store/{incremental-compilations,clean-layers}` | small | optimization caches | **BigQuery only** between runs (part of the career-snapshot folder) | `folder_files` / `folder:infinite-canvas-shared/career-snapshot-store` |
| App presence | `<shared>/apps/<role>.json` | bytes | every few seconds | Disk only (hot) | — |
| Run staging / manifest / last-run | `<canvasDir>/<base>.jobs-staging*.jsonl`, `.jobs-run*.json`, `.jobs-last-run*.json` | transient | many writes per run; deleted on clean finish | Disk only (in-flight; raw rows reach job streams) | — |
| Board listing store | `<canvasDir>/<base>.board-listings.<h>.<h>.jsonl` | ~20 MB | appended per judged batch; compacted | **Disk + BQ** (rows, run, status; `pos` stays local) | `records` / `board-listings` |
| AI usage log | was `<userData>/claude-task-usage.jsonl` | 0.3–4.2 MB (moved) | one line per AI call (≈260–4,100/day) | **BigQuery only** | `records` / `claude-task-usage` |
| AI replay samples | was `<userData>/ai-replay-samples/<task>/*.json` | 1.6–46 MB (moved) | one ~51 KB sample per AI call | **BigQuery only, sampled** (≤12/task/day/app) | `records` / `ai-replay-samples` |
| Official postings | `<userData>/official-postings/{aliases,texts}` (judge log: BigQuery only) | 27–28 MB | per resolved posting / per judge call | **BigQuery only** between runs (folder); judge log **BigQuery only** | `folder_files` / `folder:<app>/official-postings`; judge log `records` / `official-posting-judgments`; backfill rows in `records` / `official-posting-records`, `files` / `official-posting-texts` |
| Application improvement | `<userData>/application-improvement/` | 8 MB | per generate/save | **BigQuery only** between runs (folder) | `folder_files` / `folder:<app>/application-improvement`; backfill rows in `records` / `application-edit-pairs`, `-summaries`, `career-imports` |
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
- Replay samples are `records WHERE store = 'ai-replay-samples'`, deduped with
  `QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`.
  The prompt is `payload.text` and the answer `payload.answer`.
- A test-run file is `files WHERE store = 'ai-test-runs' AND rel_path = …`,
  deduped the same way, with the chunks joined in `chunk_index` order.

## BigQuery-only folders

Stores that runs read now also live only in BigQuery between app runs. Each one is a folder that the app keeps on disk only while it runs; the app code reads and writes it as before. The code is in `bigquery/bigQueryFolderStore.js`.

| Folder | Store name in `folder_files` (before 2026-11-27: `files`) |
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
- **The quit waits for the push, with no 20 s cap** (owner, 2026-11-27: a large push may take longer, "but show saving progress"). A small "Saving to BigQuery" window (`shared/electron/quitSavingWindow.js`) lists each store with rows and bytes sent of its total and rows confirmed, under an overall bar, fed by `releaseBigQueryFolders({ onProgress })` (`bigQueryReleaseProgress.js`, from the outbox's batch events). A 10 min safety backstop remains (`quitWorkGate.js`). A push that misses it, fails, or is cut short by a force quit keeps the folder and records its keys. If those rows load later, the next release counts that push as done instead of sending it again.

**Kept copies (2026-12-14, owner).** Official postings and the Board listing stores (`keepLocal`) are not deleted at quit: downloading them again delayed the first window by about 12 s and the large Board by about 60 s. A clean release marks the state `kept`, and the next open checks that copy instead of rebuilding:
- **Folder:** it reads the newest versions' hashes (no `content`), reuses every local file that matches and fetches the rest, so the result is what a rebuild gives. A local file BigQuery holds differently or not at all, and that was never pushed, is saved beside the state file first.
- **Board:** a file that is no longer what was pushed is folded into a rebuild (G0.2). Otherwise it is used as it is unless BigQuery or the outbox holds rows newer than the last push (another computer), in which case it is rebuilt.
- **A failed check fails the open**, as a failed rebuild does. After a crash the folder or file is used as it is, as before. A removed Board's file is still deleted.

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
    stop running searches, and its budget is what is left of the 10 min release
    backstop (the rest of the cleanup keeps its 25 s backstop, which waits
    past 25 s only while the release runs). The streams release first lets appends already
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
    fit in the quit's 10 min backstop keeps the file and finishes at the next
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
  has to choose it. This design works unchanged under any rule chosen. The 2026-11-27 rules (hide below 70, trim
  confirmed bodies, a live-state cap) are designed in "Board size and start
  latency (2026-11-27)" below.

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
| Crash mid-split | original batch and some parts both present | unrenamed `.partial` parts are deleted at start; renamed parts and the original share dedup keys, and readers dedup on the base table with `QUALIFY` |
| Crash mid-append | the open file ends in a torn line | the next append starts on a fresh line; the torn line is dropped before loading and counted |
| Seen file lost | some rows re-sent | readers dedup on the base table with `QUALIFY` |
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

## Schema review 2026-11-27

Three table-design proposals were judged against the live dataset
(`job-search-store-57140e.job_search`, US, PHYSICAL billing, inventory taken
2026-11-27) and the code at 8ef877dd. This section is the decision and the
build plan. It was built on 2026-11-27; see "Built 2026-11-27" at the end of
this section for what changed, what was measured and where it deviates.

### Verdict

The current layout is mostly right, so most of it stays as it is. That
includes append-only tables with one envelope, DAY partitions on
`recorded_at`, store-first clustering, free batch loads, and write-time
dedup. Live data has 0 duplicate `dedup_key`s, 0 keys spanning stores and 0
keys spanning days. Storage is 253 MB physical, 2.4% of the 10 GiB tier.

The fixes are mostly query shape, plus one table split that is free only now:

1. **No code reads a `_dedup` view.** Each reader filters the base table on
   its partition and clustering columns, then dedups with `QUALIFY`.
2. **JSON paths are read in the same SELECT as the `QUALIFY`** (proposal 2).
   Measured on live data, a whole-payload read bills 74 MiB, while a paths-only
   read in the `QUALIFY` SELECT bills 10 MiB.
3. **Filters that are not part of `dedup_key` stay outside the `QUALIFY`**
   (proposal 1). `app` is not hashed into the key, so filtering it before the
   dedup would return a row for a second app that the view drops.
4. **Folder stores move to a new, still-empty `folder_files` table**
   (proposal 0). It needs no copy today because 0 `folder:*` rows exist.
5. **The client guards are fixed.** `DEFAULT_MAX_BYTES_BILLED` goes to 2 GiB,
   the dry-run 404 is fixed, and each push sends one confirmation query.

Rejected or deferred:

| Idea | From | Decision | Why |
|---|---|---|---|
| `ai_usage` table (CTAS copy of `claude-task-usage`) | P0 | rejected | The paths-in-`QUALIFY` shape already bills the 10 MiB minimum on `records`, with no copy, no second writer target and no seen-set seeding |
| Re-cluster or copy `records` | P1 (not recommended there either) | rejected | `board-listings` is frozen, so usage blocks get cleaner on their own |
| `facts JSON` on `hot_*` | P2 | deferred | A NULLABLE `ADD COLUMN` is metadata-only on a populated table too, so it can be added later at no copy cost. Its fields are the owner's choice |
| Envelope `schema_version` | P1 | deferred | No reader needs it yet; it would be additive later |
| TVFs replacing the views | P0 | not built | A TVF that passes `payload` through the window bills 74 MiB (P2 measurement). The views stay for ad hoc use |
| Re-cluster `listing_archive` while empty | P1 | not built | No evidence that it helps; the snapshot ORs `listing_key` with `search_key` |
| Materialized or scheduled dedup tables, partition expiration, `require_partition_filter` | all | not built | Same reasons as free-tier report section 6 and section 5.9 |
| Custom `QueryUsagePerDay` of about 30 GiB | P2, report 4.1 | owner action | A console setting, and the only cap that counts billed bytes |

### Measurements behind the decision

All figures are billed bytes from real runs. Dry runs report the upper bound
before cluster pruning and before JSON path pruning, so they cannot show any of
these savings. Every query returned the same 11,444 rows.

| `ai-spend-report` read shape | processed | billed |
|---|---|---|
| `records_dedup` view, whole payload (current) | 273.1 MB | 261 MiB |
| base table, `store=` filter, `QUALIFY`, whole payload | 76.7 MB | 74 MiB |
| base table, paths extracted outside a window subquery | 76.7 MB | 74 MiB |
| base table, `store=` filter, paths in the `QUALIFY` SELECT, `app` filter outside (the plan; job `schema_review_measure_1795767600`) | 3.08 MB | **10 MiB** |

The view and paths-only shapes gave the same `BIT_XOR(FARM_FINGERPRINT(...))`
over at, task, stage, model, effort and costUsd (proposal 2). Base table plus
`QUALIFY` matched the view on count, `SUM(LENGTH(payload))` and fingerprint
(proposal 1).

**`maximumBytesBilled` is checked against that pre-pruning upper bound**
(proposal 2: a 100 MB cap on a query that bills 10 MiB was refused with
"273678336 or higher required"). Two rules follow:

- A 2 GiB default is safe only while every recurring query's *upper bound*
  stays under 2 GiB.
- Folder contents reads in `files` share day partitions with `ai-test-runs`
  (330 MB in partition 20261110 alone). Their 30-day upper bound is already
  551 MiB, and `files` grows about 1 GB a month. At that rate a wide-mtime
  folder open would hit a 2 GiB cap within months and fail at app start.
- That risk is the reason for `folder_files`, and the reason to make the
  split now, while it needs no copy.

### DDL

The DDL is metadata only, or creates empty tables, so it bills 0 bytes.
`ensureTables` would create the same objects from `bigQueryTables.js`; the
plan runs them explicitly so nothing waits on a first load.

```sql
-- 1. Live drift: files lacks two columns the lazy-folder SQL names.
ALTER TABLE `job-search-store-57140e.job_search.files`
  ADD COLUMN IF NOT EXISTS base_sha256 STRING,
  ADD COLUMN IF NOT EXISTS segment_offset INT64;

-- 2. Folder stores (folder:*) get their own table, with the same columns as files.
CREATE TABLE IF NOT EXISTS `job-search-store-57140e.job_search.folder_files` (
  dedup_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, ingested_at TIMESTAMP NOT NULL, app STRING,
  store STRING NOT NULL, rel_path STRING NOT NULL, content_sha256 STRING, size_bytes INT64,
  modified_at TIMESTAMP, encoding STRING, chunk_index INT64, chunk_count INT64, content STRING,
  base_sha256 STRING, segment_offset INT64)
PARTITION BY DATE(recorded_at) CLUSTER BY store, rel_path
OPTIONS (description = 'Folder stores (folder:*) kept in BigQuery between sessions.');

-- 3. hot_records and hot_board_records: created by ensureTables from the
--    existing spec (store, scope, record_type, record_id clustering), unchanged.
```

Nothing is dropped, renamed or truncated. `files` keeps every row it has. The
six `_dedup` views stay. `ensureTables` also creates `folder_files_dedup`,
which is harmless and for ad hoc use only.

### Copy steps and verification

`folder_files` starts empty, and today no copy is due.

1. **Gate, just before the switch commit lands.** Both apps must be quit.
   - Run `SELECT store, COUNT(*) FROM files WHERE STARTS_WITH(store, 'folder:') GROUP BY store`.
     It reads `store` only, bills 10 MiB, and is expected to return 0 rows.
   - Check the local outbox for queued `files` rows with a `folder:` store
     (a one-off node read of `open/` and `sealed/`). Expected: none.
2. **If either check finds rows**, run the one-off idempotent copy:
   ```sql
   INSERT INTO `job-search-store-57140e.job_search.folder_files`
   SELECT f.* FROM `job-search-store-57140e.job_search.files` f
   WHERE STARTS_WITH(f.store, 'folder:')
     AND f.dedup_key NOT IN (SELECT dedup_key FROM `job-search-store-57140e.job_search.folder_files`);
   ```
   Re-run it until it inserts 0 rows. Queued outbox rows are re-targeted to
   `folder_files` before load; their keys stay the same (see `dedupKeyTable`
   below).
3. **Verify per store on both sides.** Count and checksum must be equal:
   ```sql
   SELECT store, COUNT(*) n, COUNT(DISTINCT dedup_key) k,
          BIT_XOR(FARM_FINGERPRINT(TO_JSON_STRING(STRUCT(dedup_key, recorded_at, ingested_at, app, store,
            rel_path, content_sha256, size_bytes, modified_at, encoding, chunk_index, chunk_count, content,
            base_sha256, segment_offset)))) fp
   FROM `job-search-store-57140e.job_search.<files|folder_files>`
   WHERE STARTS_WITH(store, 'folder:') GROUP BY store ORDER BY store;
   ```
4. **After the first quit on the new build**, re-run the gate query restricted
   to `ingested_at` after the switch. It must return 0. A non-zero result means
   an old build wrote to `files`; re-run step 2.
5. **Keep the source rows** in `files`. Nothing reads `folder:*` there after
   the switch; leave them in place, with no rename.

### Code changes per file

`shared/electron/bigquery/bigQueryTables.js`
- Add a `folder_files` spec: the `files` columns, clustered on `store` and
  `rel_path`, with `dedupKeyTable: 'files'`. Export
  `FOLDER_FILES_TABLE = 'folder_files'`.
- Change the header comment: the `_dedup` views are for ad hoc use only, and
  code must never read them.

`shared/electron/bigquery/bigQueryOutbox.js`
- `buildBigQueryRow` hashes `spec.dedupKeyTable ?? table`. A folder row
  therefore keeps the key it would have had in `files`. Fixtures, the hot-move
  verify, the pending-key state and the outbox seen-sets all stay valid.
- Add the re-target of queued `files` rows with a `folder:` store, which runs
  once at flush.

`shared/electron/bigquery/bigQueryClient.js`
- Line 12: `DEFAULT_MAX_BYTES_BILLED = 2 * 1024 ** 3`.
- `query()`: when `dryRun` is set, return
  `Number(job.metadata?.statistics?.totalBytesProcessed) || 0` straight from
  the `createQueryJob` response, and skip `getMetadata`. Today that call
  throws a 404 for every dry run.
- Line 159: replace "Read the *_dedup views" with the base-table rule.
- `SNAPSHOT_MAX_BYTES_BILLED` in `listingArchiveStore.js` stays at 5 GiB.
  Bulk and manual paths (backfill, cold move, `bigquery-move-hot --measure`)
  pass an explicit cap of at most 5 GiB.

`scripts/ai-spend-report.mjs` (`readBigQueryUsageRows`)
- New query, measured at 10 MiB:
  ```sql
  SELECT TO_JSON_STRING(JSON_STRIP_NULLS(JSON_OBJECT('at', j_at, 'task', j_task, 'stage', j_stage,
           'model', j_model, 'effort', j_effort, 'costUsd', j_cost))) AS row
  FROM (
    SELECT app, recorded_at, payload.at AS j_at, payload.task AS j_task, payload.stage AS j_stage,
           payload.model AS j_model, payload.effort AS j_effort, payload.costUsd AS j_cost
    FROM `<records>`
    WHERE store = 'claude-task-usage'
    QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1)
  WHERE (@app IS NULL OR app = @app)
  ORDER BY recorded_at
  ```
- `summarizeAiSpend` reads only these six fields (lines 78-91), so the
  summary is identical.
- `JSON_STRIP_NULLS` keeps a missing key missing. An explicit `null` also
  becomes missing, which the summary treats the same way.
- A later `--since` option must go outside the `QUALIFY`, like `app`.

`shared/electron/bigquery/listingArchiveStore.js`
- `queryListingArchive` and `queryListingCoverage` read the base table with
  `QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1`.
  The function names stay.
- `queryListingArchive` also gets
  `recorded_at >= TIMESTAMP(@from) AND recorded_at < TIMESTAMP_ADD(TIMESTAMP(@to), INTERVAL 1 DAY)`
  whenever the `scraped_at` bounds are set. This is exact: `recorded_at` is
  `scrapedAt` truncated to the millisecond (line 65), and the key holds
  `scrapedAt`, so a key never spans partitions.
- `search_key` and `record_kind` are inside the hash, so they may filter
  before the `QUALIFY`.
- Coverage snapshot, sightings: add
  `recorded_at BETWEEN TIMESTAMP(@lo) AND TIMESTAMP(@hi)`, where lo and hi are
  the min and max of `starts`, computed in JS. This is exact for the same
  reason.
- Coverage snapshot, claims: add `recorded_at >= TIMESTAMP(@coveredSince)`
  only once `listingCoverage.js` is shown to guarantee
  `covered_to <= DATE(scrapedAt)` by construction, pinned by a fixture test.
  Otherwise leave claims unfiltered; coverage is off by default.
- Leave the snapshot's `LIMIT @maxRows` without an `ORDER BY` as it is: the
  cap is never hit today. Document that it is nondeterministic.

`shared/electron/bigquery/bigQueryFolderStore.js`
- Every `tableRef('files')`, `buildBigQueryRow('files', ...)`,
  `enqueueBigQueryRows('files', ...)` and `readBigQueryOutboxRows('files', ...)`
  for folder stores becomes `FOLDER_FILES_TABLE`. That is lines 223, 284, 299,
  541, 601, 610, 696, 774, 846, 968, 1071, 1084, 1090 and 1123 at 8ef877dd.
- Edit in place. `VERSIONS_SQL`, `APPEND_VERSIONS_SQL`, `contentsQuery`,
  `PRESENT_SQL` and `presentKeys` keep their names and files, because
  source-text tests pin them.
- These readers already filter the base table on `store` (and `rel_path`,
  day ranges), dedup in their own latest-version logic, and never touch a
  view. They need only the table change.
- Push confirmation stays at one query per push: one `PRESENT_SQL` over the
  pushed rows' keys (10,000 per query). The pre-push check of an earlier
  missed push stays separate, because the diff depends on its answer. It
  runs only after a missed quit deadline.

`shared/electron/bigquery/bigQueryRecordSet.js`
- Fold the earlier-pending check (line 523) into the single post-push
  `presentKeys` in `sendPlans`. Earlier entries go into the same key batch,
  with lo and hi widened to cover them. Adoption happens after that query
  rather than before it. The diff does not depend on it, because `candidates`
  already carries those rows.
- A normal release then issues exactly one confirmation query. A generation
  marker keeps its own confirmation, because it may only be written after
  every row is confirmed. That happens once per generation, not once per
  quit.
- `GENERATIONS_SQL`, `REBUILD_SQL` and `PRESENT_SQL` are unchanged. They
  already read the base table with `store` and `scope` filters plus
  rev/generation logic.

`shared/electron/bigquery/bigQueryHotMove.js`, `bigQueryColdMove.js`, `scripts/bigquery-move-hot.mjs`
- Folder-store writes, verifies and `readFolderRowsFromBigQuery` move to
  `FOLDER_FILES_TABLE`.
- Cold-move `presentKeys` gains `store IN UNNEST(@stores)` and a
  `recorded_at` range taken from the rows. It is manual; this is hygiene.
  `dedup_key` does not fix `recorded_at` (a `files` row's is the file's
  mtime; a record with no parseable time gets its build time), and the
  outbox never reloads a seen key, so keys the bounded query misses are
  looked up again without the bound (`COLD_PRESENT_ANY_TIME_SQL`). The
  answer is the old unbounded lookup's. Dry runs 2026-11-27: bounded
  `files` 0.00 MiB, `records` 0.53 MiB (one-day window); fallback `files`
  0.17 MiB, `records` 2.81 MiB, run only when a key is missed.

Docs: replace "read the `_dedup` views" at lines 66-67 and 191-193, and in the
failure table rows "Crash mid-split" and "Seen file lost", with "readers dedup
on the base table with `QUALIFY`". Free-tier report section 5.1 then holds as
written.

Phase 2, optional, after the above has run live for a while (each item cuts
the 10 MiB-minimum multiplier):
- One `files:versions` plus one `files:contents` query for all eager folders
  at app start (`store IN UNNEST(@stores)`). This takes the first app from
  about 14 queries to about 6.
- One archive snapshot per run (`platform IN UNNEST(@platforms)`, with
  `QUALIFY` partitioned by `platform, listing_key` and a per-platform row cap)
  instead of up to 6.
- One confirmation query per physical table per quit across stores (free-tier
  report 5.4). This needs `releaseBigQueryFolders` to confirm after all loads,
  outside the per-store locks, so it is a separate design step.

### Tests

New file `scripts/tests/bigquery-query-shape.js`, registered in
`scripts/test-runner.js` next to `bigquery-store.js`. Run it with
`node --import ./scripts/test-stubs/register.mjs scripts/test-runner.js bigquery-query-shape.js`.

- **Reference evaluator.** A JS evaluator for both semantics: view (dedup by
  first `ingested_at`, then filter) and new (filter on hashed columns, dedup,
  then filter on unhashed columns). The fixtures include:
  - a duplicate key loaded twice, in both ingest orders and by two apps;
  - other stores mixed in;
  - a key re-mirrored on two days;
  - tombstoned archive records;
  - coverage claims and sightings.

  It asserts equal rows and order for `ai-spend-report`, `queryListingArchive`,
  `queryListingCoverage` and both coverage-snapshot queries.
- **`summarizeAiSpend` equivalence.** The summary over full payload rows
  deep-equals the summary over the `JSON_OBJECT`-projected rows. The fixtures
  include a missing stage, a null costUsd and non-string fields.
- **Source-text pins.**
  - No query string under `shared/`, `apps/` or `scripts/` names a `_dedup`
    view. View creation in `bigQueryClient.js` and `bigQueryTables.js` is
    exempt.
  - The `app` predicate sits after the `QUALIFY` in `readBigQueryUsageRows`.
  - The listing reads carry a `recorded_at` predicate.
  - No BigQuery code issues `DELETE`, `TRUNCATE`, `DROP TABLE` or
    `CREATE OR REPLACE TABLE`. The job log shows two ad hoc deletes on
    11-26/27, a probe row and a live-check store of 5,332 rows, and no code
    path may add one.
- **Keys.** `buildBigQueryRow` for a `folder_files` row gives the same
  `dedup_key` as the old `files` row with the same identity.
- **Client.** A dry run returns bytes without calling `getMetadata`, and the
  default cap is 2 GiB. Use the stub client.
- **Push confirmation.** Against a stub client that counts queries, a normal
  folder release and a normal record-set release each issue exactly one
  `present` query. A record-set release that carries earlier pending rows
  still issues one.
- **Existing suites.** In `bigquery-store.js`, `bigquery-job-streams.js`,
  `bigquery-record-set.js`, `bigquery-seen-history.js` and
  `bigquery-board-listings.js`, update only the expected table name for folder
  stores.

### Dry-run and billed targets

Each changed query is dry-run, giving the upper bound that the cap is checked
against, and run once for real where its table has data, giving the billed
bytes from `INFORMATION_SCHEMA.JOBS_BY_USER`. The dry-run tooling goes through
the fixed `client.query({dryRun:true})`.

| Query | Upper bound now | Billed now | Target upper bound | Target billed |
|---|---|---|---|---|
| ai-spend-report | 273 MB | 261 MiB | under 2 GiB (it grows only with `records.payload`) | 10 MiB (measured) |
| files:versions / append versions (`folder_files`) | 0.65-0.68 MiB on `files` | 10 MiB | about 0 now | 10 MiB |
| files:contents, 30-day range | 551 MiB on `files` | 41+ MiB, growing | folder content only | at or near 10 MiB |
| files:present | 0.17 MiB | 10 MiB | about 0 | 10 MiB, one per push |
| queryListingArchive / queryListingCoverage | 0 (empty) | 0 | bounded by from/to days | not measurable until data exists |
| coverage sightings | 0 (empty), unbounded | 0 | bounded by `starts` days | 10 MiB |
| Every recurring runtime query | | | under 1 GiB (half the 2 GiB cap) | |

`scripts/bigquery-dry-run-check.mjs` is new and manual. It dry-runs every
query from `recordSetQueries`, the folder-store query builders, the archive
builders and the usage report. It fails when any upper bound passes 1 GiB, so
cap refusals show up before they reach app start.

### Bytes billed per month (estimate)

Assumptions:
- 90 first-app starts, 30 second-app starts and 30 Job Board starts with 3
  Boards;
- 120 quits with about 6 changed stores each;
- 300 search runs once the archive holds data;
- 30 usage reports.

Every query bills at least 10 MiB.

| Path | Before | After this plan | After phase 2 |
|---|---|---|---|
| First-app start (14 queries; contents on `files` growing toward about 300 MiB per start) | about 26 GiB, rising | about 12 GiB (14 × 10 MiB on `folder_files`) | about 5 GiB |
| Second app and Job Board opens | about 3 GiB | about 3 GiB | about 3 GiB |
| Quit confirmations (normal path already 1 per changed store) | about 7 GiB, plus a recovery path | about 7 GiB, recovery folded | about 2.3 GiB |
| Archive snapshots (6 per run; table empty today) | about 18 GiB | about 18 GiB | about 3 GiB |
| ai-spend-report | about 7.6 GiB, growing with `records` | about 0.3 GiB | 0.3 GiB |
| **Total** | **about 61 GiB (6% of 1 TiB), growing** | **about 40 GiB (4%), flat** | **about 14 GiB (1.4%)** |

Storage does not change: no rows are copied today, and `folder_files` holds
only what would have gone into `files`. No local copy of any data is added.

The free tier was never at risk. The plan pays off in three ways:
- no scan grows with unrelated history;
- a 2 GiB per-query cap that cannot refuse app-start reads;
- a working dry-run path.

All three need to be in place before Stores 1-4 push live data.

### Built 2026-11-27

Everything above was built, except where "Deviations" says otherwise.

**BigQuery objects** (all through `ensureTables` from `bigQueryTables.js`,
which bills nothing; nothing was dropped, renamed or truncated):
- `files` gained `base_sha256` and `segment_offset` (the live drift is closed).
- New tables: `folder_files` (the `files` columns, DAY partitions on
  `recorded_at`, clustered `store, rel_path`), `hot_records` and
  `hot_board_records` (clustered `store, scope, record_type, record_id`).
- New views, ad hoc only: `folder_files_dedup`, `hot_records_dedup`,
  `hot_board_records_dedup`.

**Copy and verification.** The gate found 0 `folder:*` rows in `files`
(10 MiB billed, 8,343 bytes processed) and an empty local outbox (`open/`,
`sealed/` and `failed/` all empty; both apps quit). The idempotent
`INSERT INTO folder_files ... WHERE STARTS_WITH(store, 'folder:') AND dedup_key
NOT IN (...)` ran once and inserted 0 rows (job
`job_NprAUNxNQ3sW2K9oqR1RPz7_Dj52`, 25.7 MB processed, 25 MiB billed). The
per-store `COUNT(*)`, `COUNT(DISTINCT dedup_key)` and
`BIT_XOR(FARM_FINGERPRINT(TO_JSON_STRING(STRUCT(...))))` check returned no
groups on either side (0 = 0). `files` keeps every row. Step 4 (re-check
after the first quit on the new build) is still to run.

**Measured.** Dry-run upper bounds come from the fixed `client.query({ dryRun:
true })` (`scripts/bigquery-dry-run-check.mjs`; the old shapes were dry-run
the same way); billed bytes come from `INFORMATION_SCHEMA.JOBS_BY_USER`.

| Query | Upper bound before | Upper bound after | Billed before | Billed after |
|---|---|---|---|---|
| ai-spend-report (`records:ai-usage`) | 273,557,171 B (`records_dedup`) | 273,557,171 B (`records`) | 273,678,336 B (261 MiB) | 10,485,760 B (10 MiB; 3.33 MB processed) |
| `files:versions`, per folder | 686,402 B on `files` | 0 B on `folder_files` | 10 MiB | 10 MiB minimum |
| `files:contents`, 30-day range | 577,590,075 B on `files` | 0 B on `folder_files` | 41+ MiB, growing | 10 MiB minimum |
| `files:present` | 207,324 B on `files` | 0 B | 10 MiB | 10 MiB |
| job-streams lazy versions / contents | 715,018 B / 577,590,075 B on `files` | 0 B / 0 B | 10 MiB / 41+ MiB | 10 MiB minimum |
| `queryListingArchive` / `queryListingCoverage` | 0 B (empty, view) | 0 B (empty, base table) | 0 | 0 |
| Coverage sightings snapshot | 0 B (empty), unbounded | 0 B, bounded by the starts | 0 | 10 MiB minimum |
| Every recurring runtime query | | all under 1 GiB (largest: ai-spend-report, 261 MiB) | | |

The usage read was also checked live: the old view query and the new query
returned the same 11,444 rows, and `summarizeAiSpend` gave a deep-equal
summary over both (39 call ids).

**Code** (file and function; the names pinned by source-text tests stay):
- `bigQueryTables.js`: `folder_files` spec with `dedupKeyTable: 'files'`;
  `FOLDER_FILES_TABLE`, `FOLDER_STORE_PREFIX`, `bigQueryTableForRow`; header
  comment says code never reads the views.
- `bigQueryOutbox.js`: `buildBigQueryRow` hashes `dedupKeyTable ?? table`;
  `enqueueBigQueryRows` routes a `folder:*` row offered for `files` to
  `folder_files`; `retargetFolderRows` moves such rows out of sealed `files`
  batches (an older build's) before any load, under `flush.lock`.
- `bigQueryClient.js`: `DEFAULT_MAX_BYTES_BILLED` = 2 GiB and
  `MANUAL_MAX_BYTES_BILLED` = 5 GiB, both exported; a dry run returns
  `totalBytesProcessed` from the job-creation reply and no longer calls
  `getMetadata` (which 404s for dry runs).
- `scripts/ai-spend-report.mjs`: `USAGE_ROWS_SQL` (the shape above) and an
  exported `readBigQueryUsageRows({ app, client })`.
- `listingArchiveStore.js`: `LISTING_ARCHIVE_SQL` and `LISTING_COVERAGE_SQL`
  on the base tables; the sightings snapshot gains
  `recorded_at BETWEEN TIMESTAMP(@startLo) AND TIMESTAMP(@startHi)`.
- `bigQueryFolderStore.js`: every folder read, write and outbox read uses
  `FOLDER_FILES_TABLE`; `readPendingRows` and the new `readFolderOutboxRows`
  also read `files` batches an older build queued.
- `bigQueryColdMove.js`: `COLD_PRESENT_SQL` with `store IN UNNEST(@stores)`
  and the rows' `recorded_at` range; `bigQueryColdMove.js` and
  `bigQueryHotMove.js` pass the 5 GiB cap on every direct query.
- `scripts/bigquery-dry-run-check.mjs`: new, manual; fails when any upper
  bound passes 1 GiB.
- Tests: `scripts/tests/bigquery-query-shape.js` (registered); the folder fakes
  in `bigquery-store.js`, `bigquery-job-streams.js` and
  `bigquery-seen-history.js` now answer for `folder_files`, and the two
  rehydrate assertions in `bigquery-store.js` expect the base tables.

**Deviations from the plan.**
- *Listing archive filters.* The plan put `search_key` and `record_kind` before
  the `QUALIFY` as "inside the hash". They are not: a listing's recordId is
  `sha256(listingKey|contentHash|readAt)` (`listingArchive.js`
  `buildListingRecord`), so one id can carry two search keys. They stay after
  the dedup, as the view applied them; only the `recorded_at` bounds (readAt
  is in every archive id, and `recorded_at` is `scrapedAt`) sit before it. For
  coverage, `search_key` is in every id and sits before it; the `covered_*`
  interval depends on the writer's time zone and stays after it. A test pins
  both facts.
- *Claims filter.* `recorded_at >= @coveredSince` on the claims read was not
  added: `covered_to <= DATE(scrapedAt)` holds for claims built by
  `coverageSpan` today, but nothing guarantees it for every stored shape, and
  coverage is off by default.
- *Record-set confirmation fold.* Not built. Folding the earlier-pending check
  into the post-push query changes the release outcome (`unchanged` becomes
  `pushed`, which three existing tests pin), and a row another app already
  loaded can be loaded again, because this process's seen set does not know it. A normal release already sends exactly one confirmation
  query (tested); only a release after a missed quit deadline sends two, like
  the folder stores.
- *`scripts/bigquery-move-hot.mjs`* needed no edit: it reaches `folder_files`
  through `folderQueries`, `lazyFolderQueries` and `readFolderRowsFromBigQuery`.


## Run telemetry

Built 2026-11-27 for docs/bigquery-free-tier-report.md 4.5: one compact row
per scrape run, so scraper health, savings and AI spend become a time series.

- **What a row is.** One `search-jobs` call (`searchHandlers.js`): a fresh run
  and each resume of it are separate rows (same `run_id`, `resume` true on a
  resume; the dedup identity is run id + call start + resume). Only a call that
  reached collection writes one; a refused or superseded-before-start call
  writes nothing. It is queued once, in the handler's `finally`, so a completed,
  paused, blocked, aborted or failed call is recorded with its `end_phase`.
- **Where.** Table `run_telemetry`, DAY partitions on `recorded_at` (the call's
  end), clustered `app, end_phase`, through the shared outbox (free batch
  loads). BigQuery only: with the mirror off nothing is written anywhere, and
  nothing is added on disk. `lastRunSavings` on the Coordinator card is
  unchanged.
- **Columns.** Counts, durations, fixed codes and ids only (no listing text,
  Search Preferences, query strings, URLs or warning evidence): members, queries,
  platforms (all / completed / unfinished), results pages and detail loads
  (from the savings recorder), archive snapshot rows, lookups, hits, served,
  audits, audit mismatches and records written, coverage pairs, claims,
  lowered platforms and plan time, raw and kept listings, listings and updates
  sent to the Board, AI calls and cost, warnings and gating warnings, duration;
  JSON `drops` (funnel drops by reason), `send_drops` (stream drops by reason),
  `platform_stats` (the same counts per platform, plus its last status and
  milliseconds from run start to its finish), `ai_by_task`, `warning_codes`.
- **AI calls** are the usage rows this app's Claude task worker recorded
  between the call's start and end (`noteAiUsageForRunTelemetry`), so a call
  made for another card in that window counts too; `ai_by_task` separates them.
  The Board's judging runs in the Job Board app after the run and is not in
  the row; "cards shown" is the listings sent to the Board.
- **Size and cost.** About 1.4 KB per row (measured on the solo-equivalence
  runs through the real handler). The daily read `RUN_TELEMETRY_DAILY_SQL`
  (`queryRunTelemetryDaily`, in `scripts/bigquery-dry-run-check.mjs`) filters
  the partition before its `QUALIFY`; its 30-day dry-run bound is 0 B today
  (empty table), so each run bills the 10 MiB minimum: a daily schedule is
  about 300 MiB/month.
- **Code.** `shared/electron/bigquery/runTelemetry.js` (`startRunTelemetry`,
  `runTelemetryRow`, `mirrorRunTelemetry`, `RUN_TELEMETRY_DAILY_SQL`);
  `bigQueryTables.js` (`run_telemetry`); `claudeTaskWorker.js` (`recordUsage`
  feeds the AI tally); test `scripts/tests/bigquery-run-telemetry.js`.

## Run telemetry checks

Built 2026-11-27 for docs/bigquery-free-tier-report.md 4.6 and 4.13: a daily
summary and anomaly check over `run_telemetry`, and a weekly cost check.

- **When.** In the Job Search app only, 90 s after the BigQuery folders are
  ready at start (`startBigQueryChecks`, `shared/electron/ipc/bigQueryChecks.js`).
  It looks again hourly while the app stays open. Due-ness is by local day: the
  daily check runs once a new full local day exists since the last checked one,
  the cost check 7 local days after its last success, so most looks send no
  query. A failed check keeps its last good result, records the error and
  retries at the next start, or after 6 h while the app stays open.
  No BigQuery scheduled query is used: they would need a destination table
  (derived data) and bill the same bytes, while the in-app check costs nothing
  extra.
- **Daily summary.** `RUN_TELEMETRY_DAILY_SQL` over the 7 full local days before today (the anomaly check's day boundaries),
  totalled (runs, failed, kept, sent, AI calls and cost, warnings).
- **Anomalies.** `RUN_TELEMETRY_ANOMALY_SQL` (`runTelemetryChecks.js`): per local
  day (the machine's time zone), per-run means per app (failed share, kept,
  sent, results pages, detail pages, blocking warnings, AI cost) and per
  platform (listings, detail loads, from `platform_stats` via `JSON_KEYS`),
  built inline (no summary table is stored). The means count whole runs only
  (a fresh call, `resume` false, that ended `completed` or `sources-blocked`),
  so paused, aborted, superseded and resumed calls (partial counts) never pull
  a day down; a count a run did not record stays NULL, which AVG skips. The
  failed share counts every call that ended, whole or failed. Fed to `AI.DETECT_ANOMALIES` with
  `model => 'TimesFM 2.5'` pinned, `anomaly_prob_threshold => 0.99`, history the
  56 days before the target and target the full days since the last check
  (normally yesterday, at most 7). A series needs 14 history days. A flagged
  point is reported only when it is also at least 25 % (of max(|band middle|,
  a per-metric floor)) outside the band: PROVISIONAL, to be measured once weeks
  of runs exist.
- **Verified 2026-11-27.** The function page (last updated 2026-11-10) lists
  `TimesFM 2.5` as the default and `TimesFM 3.0` as Preview; the `model`,
  `id_cols`, `anomaly_prob_threshold` and two-query syntax are as used; it is in
  every BQML location; it is billed at the BQML prediction rate, which the
  pricing page says is inside the free 1 TiB. TimesFM 3.0 moves to token pricing
  from 2026-12-01. A literal-data run in this project (US) returned the expected
  anomaly and billed 0 B; the real query on the empty table billed 0 B. No
  plain-SQL fallback was needed.
- **Cost.** `BIGQUERY_COST_SQL` on `region-us`.INFORMATION_SCHEMA.JOBS_BY_PROJECT,
  `creation_time` from the Pacific billing month's start: bytes billed, jobs, by
  source (`app` label, MCP label, unlabelled) and the top 5 by the query's
  leading `-- tag` comment (never query text). Project only: the 1 TiB is per
  billing account. First run: 4,575,985,664 B (4.26 GiB, 0.42 %) billed this
  month over 162 jobs.
- **Surfaced.** Alerts are fixed text with counts: one sticky toast for the
  day's anomalies, one for cost when the month passes half of 1 TiB or its pace
  passes 1 TiB (`useBigQueryCheckAlerts`). The bug report gains a short
  "BigQuery Checks" section after Scrape Alarms. Results live in
  `<userData>/bigquery-checks.json` (check results and the ids of dismissed
  alerts, not a copy of data), so a restart shows the same toasts. After each
  check the renderer gets the current list and reconciles: new alerts are
  added, toasts whose alert is no longer current are removed, and a dismissed
  alert never comes back (a new check result, such as next week's cost check,
  is a new alert).

| Query | Dry-run upper bound (2026-11-27) | Billed per run | Runs per month | Per month |
|---|---|---|---|---|
| `run_telemetry:daily` (7 days) | 0 B (table empty) | 0 B now; 10 MiB minimum once rows exist | 30 | about 300 MiB |
| `run_telemetry:anomalies` (57 days) | 0 B (table empty) | 0 B now; 10 MiB minimum (about 1.4 KB per run, so under the minimum for years) | 30 | about 300 MiB |
| `bigquery:cost-check` | 856,398 B | 20 MiB (measured; 211,171 B processed) | 4-5 | about 100 MiB |
| **Total** | | | | **about 0.7 GiB (0.07 % of 1 TiB)** |

All three are in `scripts/bigquery-dry-run-check.mjs`. Tests:
`scripts/tests/bigquery-run-telemetry-checks.js`.

## Board size and start latency (2026-11-27)

Design for four owner-approved changes: hide Board cards below 70, trim job
bodies from rows that are never shown, cap the Board live state, and take
`ensureTables` off the cold start. Measured on the real Board file
(`job-board.board-listings.2d90…cc7.jsonl`, 281 MB on disk, 10,079 keys,
about 208 MB of live text) and the canvas `job-board.json` (Board `b70e8242`).
Nothing here deletes BigQuery data or adds a local copy of any data.

The section was checked against the code the same day ("Review against the
code" at the end lists what that changed).

### What the measurements change

- **Under the strict confirmation rule, no row can be trimmed today, and
  none will be until something writes a source at runtime.**
  `listing_archive` and `folder_files` both hold 0 rows. Archive appends are
  low priority and are dropped when the outbox is full, and the stream folder
  is not migrated yet. The only copy of the stream in BigQuery is
  `listing_events` (19,216 rows, written once by the backfill;
  `mirrorListingStreamRecords` has no callers, so nothing writes it at
  runtime). It covers all 9,321 stream keys, and 8,530 of the 9,288
  job-bearing Board rows have a stream record with the same key and mark.
  - *Owner decision T1:* does `listing_events` count as "the job-stream
    segment in BigQuery"? If yes, a one-off confirmation of today's rows
    bills about 89 MB (dry run: 88,741,088 B, since `listing_key` is not
    clustered there). It confirms only today's rows: new rows still need the
    archive or the stream folder.
  - *Prerequisite P1:* trimming of new rows needs a source that is really
    written: either the stream folder migrated to `folder_files`, or archive
    appends that are not dropped when the outbox is full. Until one of them
    loads rows, the trimmer runs and trims nothing (safe, but no space is
    freed).
- **Trimming the body saves about 32 % of the trim set**, not most of it:
  of about 202 MB of job in filtered and scored-below-70 rows, 65 MB is
  `description` + `snippet`. The rest is judgement (`preferenceAssessment`
  80 MB, `fitAssessment` 23 MB, `requirementAssessments` 14 MB,
  `materialGaps` 8 MB). Trimming judgement is not in the approved rule.
- **About 400 MB live is not safe** (see "Cap" below); the safe cap with
  today's whole-string read and encode is 160 MB.
- **Hidden rows dominate the live state and cannot be deleted by the user.**
  Only 80 of 3,218 scored rows are at or above 70. After body trimming,
  today's state is about 143 MB. Each scrape day adds about 3.8k keys: about
  13 KB each after trimming (about 50 MB/day), or about 20 KB each when no
  source has confirmed them yet (P1 not met, about 76 MB/day). Under a
  160 MB cap the Board is full within a day either way, and deleting the
  visible cards (about 30 KB each) frees almost nothing.
  - *Owner decision T2 (recommended):* let a hidden row whose whole row and
    job records are confirmed in `hot_board_records` (the Store 4 push) keep
    only a stub locally: key, state, reason, mark, best score, `runId`,
    `planKey`, verdict states, the score per snapshot, and the `jobSha` of
    its job record (about 0.5 KB). This is the same rule as the approved trim
    with one more confirmation source. With it the growth is about 2 MB/day,
    and the cap is reached after months, not hours.
  - **Without T2 (and P1) the cap stops new listings within a day of
    shipping, and the toast's advice cannot free the space.** So the cap's
    admission stop ships together with T2 (see "Rollout order"); it is not
    switched on alone.

### Rollout order

Each step stands on its own and can be committed and tested alone.

1. `ensureTables` fast path (section 4). No dependencies.
2. Hiding below 70 and the smaller `board-intake-state` (section 1). This
   alone removes the 204 MB clone per rows change.
3. Body trimming (section 2). It trims only what a source confirms, so it
   frees space only after T1 or P1.
4. The live-state measure, byte-based compaction, deletions that free space,
   the stream holds and the full toast (section 3). The admission stop is
   switched on only with T2, or when the owner accepts that the Board stops
   taking listings within a day. Until then the Board measures and compacts
   at the cap, but keeps reading up to a hard ceiling of
   240 MB (today's 208 MB plus the margin the measured peak allows, about
   1.9 GB of the 4,192 MB heap). Above the ceiling it stops exactly as
   described under "Admission". Today's Board (208 MB) therefore does not
   open full on the first start of the new build.

### 1. Hiding cards below 70

- **Visibility rule.** A row is shown when its state is `scored` and its
  best score is at least `RESEARCH_MIN_FIT_SCORE` (70,
  `shared/electron/ipc/resultCaps.js`). New helper
  `boardRowBestScore(row)` in `boardIntake.js`:
  - solo row: `row.job.matchScore`;
  - Coordinator row: the highest `matchScore` among
    `boardRowMatchedMembers(row)`, read from `row.scores[snapshot]`. Not
    `row.job.matchScore`, which is the origin member's score
    (`memberRowRecord`) and can be 60 while another member scored 80.
  - `unscored` and `waiting` rows are unchanged (they are not cards today
    beyond the unscored placeholders, which stay).
  - *Owner decision H1:* the 45 capped cards (raw score at least 70, shown
    score below 70) are hidden by this rule, which uses the shown score like
    the research gate. If the owner wants them kept, the rule becomes
    `max(matchScore, rawScore) >= 70` and they stay in the review bucket.
- **The score stays.** Row states, verdicts and scores are not touched, so a
  hidden listing is never scored again: an unchanged re-read is still
  `settled` (`boardIntake.js:200`).
- **Host.** `board-intake-state` (`boardIntakeHandlers.js`) sends:
  - every shown row, each with `boardBestScore` (the value the rule used);
  - `hidden: { belowThreshold, filtered }` counts and the hidden scored keys
    (keys only);
  - *location siblings:* a hidden scored row whose
    `consolidationClusterKey` (normalized title + company,
    `jobLocationConsolidation.js`) equals a shown row's, sent with its body
    and marked `consolidationOnly`. Location consolidation merges equal or
    AI-confirmed postings of one title and company across locations, and its
    representative is the highest score, so a shown card can today list the
    location of a sub-70 variant. Siblings keep that card identical. They
    are few (same title and company as one of about 80 shown rows), are never
    cards on their own, and are never trimmed while they are siblings;
  - filtered rows and hidden scored rows in full only through the new
    `board-intake-candidates` handler (pages of 500), which the renderer
    calls only while the Board preference override is active. The override
    pool is the same as today: every filtered row and every scored row,
    hidden ones included (`jobBoardOverrideListings`), because the override
    can score a hidden row at 70 or more.
  This cuts the per-revision structured clone from about 204 MB to about
  2-3 MB when no override is active.
- **Seen history stays as it is.** Hidden scored rows were recorded as shown
  until now, which is what drops them from other Boards and avoids a second
  scoring. The renderer passes the hidden keys to
  `record-board-shown-listings` as `hiddenKeys`, in the same Combine that
  would have shown them; the host builds each identity row (`source`,
  `company`, `title`, `location`, `url`, through the same `text()`) from its
  own `row.job`, and Coordinator rows go through `recordCoordinatorShown`
  for their matched members as today. The card fields these come from are
  copied from the row (`buildJobTree.js`), so the writes are the same; a
  test compares, on the real fold, the identity rows built from cards with
  the ones built from rows, and the implementation does not ship while they
  differ. A hidden key the user deleted is left out, as a deleted card is
  today.
- **Renderer.** `isJobCardVisible` / `hubCardFilter`
  (`shared/src/utils/jobCardFilters.js`) gain a fixed floor of 70 for Board
  cards, applied before the slider (the slider still works above it; a
  `scoreThreshold` below 70, such as today's 3, has no further effect).
  - The floor reads `boardBestScore` when the card has it, else
    `matchScore` (today's 2,877 cards are all solo, where the two are equal).
  - Exempt from the floor: unscored placeholders (`unscored` or a
    `scoreStatus` starting with "unscored"; their fallback 50 is finite but
    not a score) and cards with user state (`isProtectedJobCard`: an
    application, a note, a pin). A card the user acted on stays visible
    whatever its score.
  - This hides the 2,868 existing sub-70 cards at once, before any rebuild.
    The next Combine leaves sub-70 rows out because the host no longer sends
    them, so `job-board.json` shrinks then. Research and compensation results
    carried on those cards go with them; a row that comes back through the
    override is researched again only when its card is shown.
- **Count UI.** `JobBoardStreamStatus.jsx` adds "N hidden below 70" after
  "ruled out", from `summarizeBoardListingState` (new field
  `hiddenBelowThreshold`). It is a count only, with no control.
- **Hand-started actions on visible cards** (stage reruns, compensation,
  research, generate) read visible cards and are unchanged.
- **Goldens.** The Coordinator solo-equivalence goldens
  (`scripts/tests/fixtures/job-coordinator-solo-golden/`) include scored rows
  at 67, 67, 67 and 69. Their `shown` count comes from the test's own
  `markShown` over every scored row (it does not call `board-intake-state`),
  and their scored-key list is the row states. Neither changes (no row state
  changes, and seen recording is the same), so the goldens are not edited.
  If the implementation finds the test reads Board cards or
  `board-intake-state`, only the sub-70 part is updated and the commit says
  so.
- **Restart.** Visibility is a function of the saved rows, the saved card
  data and the fixed floor, so a restart shows the same cards.

### 2. Trimming job bodies

**Trim set.** Rows that are never shown and carry a job: `filtered`, and
`scored` with `boardRowBestScore < 70`. Dropped rows already carry no job.
A row leaves the set (keeps its body) when any of these holds:

- no source confirms it yet. This covers the 758 pre-stream scored rows from
  before 2026-11-24 with no `runId`;
- it has a canvas card with user state;
- it is a location sibling (section 1);
- the other-plan re-judge would select it
  (`boardRowJudgedByOtherPlan(row, run)`: a `runId`, no `planKey`, and
  criteria its run's plan does not name). That selector is fixed by the
  row's own run, so a row it does not select now is never selected later,
  and the automatic re-judge never needs a restore. The 1,251 filtered and
  652 scored rows it selects today are trimmed once they have been judged
  again (they then carry a `planKey`);
- the Board preference override is active: its pool (every filtered and
  scored row) is not trimmed until the override is cleared, so a Combine
  under an override never waits on BigQuery.

**What is removed:** `description`, `snippet` and `fullText` (when present).
Identity fields (`url`, `title`, `company`, keys), the other
`listingContentText` fields and all judgement fields stay.

**Trimmed row.** `row.job` gains a marker; `row.mark` is unchanged (it is
still the mark of the full body):

```js
job.bodyTrim = {
  v: 1,
  mark,          // boardListingMark(full job) == row.mark
  contentHash,   // archiveContentHash(full job)
  chars,         // length of the removed text, for the size count
  at,            // when it was trimmed
  from: { kind: 'archive', platform, listingKey, recordId, scrapedAt }
     // or { kind: 'stream', store: 'folder:job-streams', relPath, contentSha256, segmentOffset, offset }
     // or { kind: 'events', listingKey, recordedAt }   (only with T1)
};
```

`listingHasText` and the `saysLess` check (`boardIntake.js:199`) treat a
`bodyTrim` job as having text, so a later text-less re-read is "saying less"
as before and does not turn the row into `waiting`.

**Content match.** A source confirms a row only when restoring the body from
that source reproduces `row.mark` exactly. The trimmer checks this locally,
before trimming, against the full body it still holds:

- *Archive:* the archive keeps one text, `snippet || description`, clipped
  to 60,000 characters. So it confirms only a row whose removed text fits in
  60,000 characters and whose `snippet` and `description` are equal or one
  is empty; restoring puts the text back in the field it came from. The
  archive key is `${platform}:${sourceJobKey}` (`listingArchive.js`), built
  from the row the same way. The BigQuery side must hold a text-bearing
  record (not a sighting or tombstone) with that `listing_key` and
  `content_hash`, and its own text must equal the row's text exactly (the
  hash is taken on collapsed, lower-cased text, so it only finds candidates:
  the trim pass reads the candidates' text with the restore query, over
  their days only, and compares). Its `dedup_key` (the archive's `recordId`)
  is pinned in `from`.
- *Stream folder:* the stream record with the same key and mark sits at a
  known `(relPath, offset)` in a day file. The BigQuery side must hold every
  chunk of the segment that covers that offset, with the `content_sha256`
  the local folder state recorded for it. That sha and the segment offset
  are pinned in `from`.

**Presence check** (one query per source per trim pass, at most 5,000 keys,
reads no text):

```sql
-- archive: clustered platform, listing_key; no `record` column read
SELECT dedup_key, listing_key, content_hash
FROM `job-search-store-57140e.job_search.listing_archive`
WHERE recorded_at >= @since
  AND platform IN UNNEST(@platforms)
  AND listing_key IN UNNEST(@keys)
  AND content_hash IN UNNEST(@hashes)
  AND record_kind IN UNNEST(@textKinds)
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1;

-- stream folder: clustered store, rel_path; no `content` column read
SELECT rel_path, content_sha256, base_sha256, segment_offset, chunk_index, chunk_count
FROM `job-search-store-57140e.job_search.folder_files`
WHERE recorded_at >= @since
  AND store = 'folder:job-streams'
  AND rel_path IN UNNEST(@paths)
QUALIFY ROW_NUMBER() OVER (PARTITION BY dedup_key ORDER BY ingested_at) = 1;
```

- `@since` is the oldest candidate's stream day (not its `row.at`, which is
  when the Board judged it and can be weeks after the archive record) minus
  2 days. A record outside the window only fails to confirm, which is safe.
- The tables have no partition expiration (`bigQueryClient.js` creates them
  with none) and the app never deletes rows, so a confirmed body stays.
  The trimmer checks once per start that `listing_archive` and
  `folder_files` still report no `expirationMs`, and trims nothing if one
  appears.
- Dry runs today: 0 B each (empty tables), so both bill the 10 MiB minimum.
  At most one pass an hour while the Board is open, that is about 0.2 GiB a
  month per source. Both go in `scripts/bigquery-dry-run-check.mjs`; the
  measured bytes are recorded here when the tables fill.
- Only rows a query returns count: rows queued in the outbox never confirm
  a trim.

**When it runs.** Only while the Board is open, never at quit:

- in the `board-intake-step` handler after a caught-up step that read
  nothing new, at most once an hour, and at once when the live state is
  above 90 % of the cap;
- with a 20 s limit on the query; a query that fails or runs out of time
  trims nothing and waits for the next hour;
- the query runs on a snapshot of candidate keys, outside the store's write
  path. The trim is then applied through the same serialized append as the
  intake writes (`appendBoardListingRecords`), only to a row whose `mark`
  and `at` are unchanged since the snapshot (compare and set), as a new
  `row` record. A row an intake step changed meanwhile is skipped until the
  next pass;
- not in `runBoardIntakeStep` itself, so the goldens' harness never runs it.

So trimming never holds up intake, and intake never waits for it. A quit
makes no BigQuery query for trimming; the next release pushes rows already
trimmed.

**Re-fetch path.** `restoreBoardRowBodies(state, keys)` in a new
`apps/job-board/electron/ipc/jobs/boardBodyRestore.js`:

- groups the trimmed rows by source and day, and fetches each group with one
  query:
  - archive: `JSON_VALUE(record, '$.text')` by the pinned `dedup_key`s, with
    the presence query's filters and `DATE(recorded_at) IN UNNEST(@days)`
    over the pinned records' days only (an array of DATEs prunes; dry run on
    `listing_events`: one day of three read 20,077,264 of 94,771,314 B), so a
    batch whose records span months still reads only their days. A query
    refused for the bytes limit is asked again in halves of the days;
  - stream folder: the pinned chunks read from `folder_files` directly by
    `store`, `rel_path` and `content_sha256`, not through
    `ensureFolderFiles`. The folder store skips a removed day and a
    tombstone hides it, but the chunks stay in BigQuery, so a body trimmed
    from a day pruned after 30 days is still restorable. A segment is a
    whole-day chunk (about 35 MB), so a restore bills whole days and is
    batched by day: each day is fetched at most once per restore, in one
    metadata query (pruned to the files' days, as the trim's check was) and
    one contents query for all of them. The row pins the store, so the
    folder need not be open in the process; only a broken copy makes a row
    unavailable;
  - events (T1): `listing_events` by `recorded_at` partition and
    `listing_key`.
- puts the body back and checks `boardListingMark(job) === row.mark`;
- holds restored bodies in memory for that call only. They are not written
  back unless the row becomes shown, becomes a location sibling, or is read
  by the Board preference override (below); then the row is whole again, as
  before trimming, and there is still no second local copy.

Callers (the automatic re-judge is not one: its rows are never trimmed):

- The Board preference override, when it is switched on after rows were
  trimmed: the first `board-intake-candidates` read restores every trimmed
  row of the pool in one batched fetch and writes them back whole (see
  "Review fixes" below), so later reads fetch nothing. The override sees the
  same bodies it sees today. Its pool is then exempt from further trimming
  until it is cleared.
- `runBoardReevaluationStep` and `applyMemberOutcomes`, for a trimmed row
  they are given (a restored or re-delivered row): a row whose new outcome
  makes it shown is written with its restored body, and a row that stays
  hidden is written trimmed with the same `bodyTrim` (its source still
  holds the same body).
- Intake of a re-delivered listing, and a new Coordinator member's verdict,
  need no restore: they judge the incoming stream copy
  (`boardIntake.js:182`, `:215`, `:468`).

**Failure mode.** A judgement never runs on a trimmed job: the judging
helpers (`hasDescription`, `filterLanguage`, `evaluate`, `score`) are passed
only restored or incoming jobs, and a guard throws `BODY_TRIMMED` if a
`bodyTrim` job reaches them (tested). A restore has a 20 s limit. If it
fails, the page or step changes no row and the renderer's existing failure
backoff (up to 15 min) applies; the override Combine reports "listing text
could not be fetched" and keeps the current cards. If a restore succeeds but
the mark does not match or the source no longer has the record, the row is
left unchanged, gets `bodyTrim.unavailable = { at }` so no caller selects it
again, is counted as `bodyUnavailable` in the status summary and the bug
report counts, and is logged; it is not judged.

### 3. Live-state cap

**Measure.** `state.liveBytes`: the UTF-8 length of the latest line of each
live key in the local file (row lines embed their job), plus the run,
status and position lines, kept up to date in `applyRecord` as rows are
added, replaced and trimmed (one length per record, no extra copy). This is
also what a compaction writes. Today: about 208 MB.

**Cap: 160 MB (`BOARD_LIVE_CAP_BYTES`).** Measured release/rebuild peak
(read, decode, encode, outbox rows) is about 6x the live set, not 2x:
1,250 MB of heap for today's 208 MB, plus the 281 MB file string outside the
heap, plus the runtime's cached fold (about 1.5x live) when it is still held.
Main and every worker thread share the 4,192 MB heap, and a worker OOM
aborts the app.

| live | release peak (6x) | cached fold (1.5x) | total heap | file at 2x (byte compaction) |
|---:|---:|---:|---:|---:|
| 160 MB | 960 MB | 240 MB | about 1.2 GB | 320 MB |
| 208 MB (today) | 1,250 MB | 310 MB | about 1.6 GB | 416 MB |
| 240 MB (hard ceiling) | 1,440 MB | 360 MB | about 1.8 GB | 400 MB (compacts at 400 MB) |
| 400 MB | 2,400 MB | 600 MB | about 3.0 GB | 800 MB |

- At 400 MB the release uses about three quarters of the shared heap, and
  the file string passes the 536,870,888-character limit of a single
  `readFile(..., 'utf8')` and of `encode()`'s joined string. So 400 MB is
  not safe until read, encode and write are line by line (follow-up; the cap
  constant can then rise).
- Compaction becomes byte-based: compact when the file is at least 2x
  `liveBytes` or at least 400 MB, whichever comes first (today it waits for
  3x the records). This keeps the file under the string limit up to the
  ceiling.

**Admission and backpressure.** The job stream is the queue. "Full" means
`liveBytes` at or above the cap once the stop is on (rollout step 4), and at
or above the 240 MB ceiling before that.

- At the start of a step, when full, `runBoardIntakeStep` reads no stream
  records. Positions do not move, so new listings wait in the stream, unread,
  and are admitted oldest first (the read order is `(day, offset)`) once
  there is room.
- During a step, reading stops as soon as `liveBytes` reaches the cap, the
  same way it stops at the record budget (`boardIntake.js:213`); the
  position stops there.
- It resumes below 95 % of the cap, so it does not flap.
- Re-evaluation, deletions, shown-listing records and trimming still run
  while full. A newly connected Coordinator member's reset read waits too
  (full means no reads), so while full the owner scenario's member B waits
  with every other listing; it is never judged on a trimmed body.
- The step returns `done: false` and `full: { liveBytes, cap }`. The
  renderer uses its slow (15 s) tick while full (not the 250 ms backlog
  tick), and the member boxes say "waiting: Board full", not "caught up".
  The other-plan re-judge, which runs only after a `done` step, waits too.

**Stream retention.** Stream days are pruned after 30 days, and a reader
whose day is gone continues from the oldest day left, which would skip
waiting listings. While a Board is full it writes its oldest unread position
per stream to `board-stream-holds.json` in the stream folder (`{ boardScope:
{ streamId: { day, at } } }`; a position, not data).
`pruneJobListingStream` keeps every day at or after the oldest hold and does
not mark it removed in lazy BigQuery mode (`markFolderFilesRemoved`), so the
held day stays readable. A hold lasts until the Board reads past it or the
Board is removed (`board-intake-forget` with `removeBoard`); it does not
expire by age, since an expired hold would drop the waiting listings. The
opt-in byte cap is unchanged.

**Deleting cards frees space.** Today a deleted card's row stays `scored`
with its full job. `board-intake-step` already receives the deleted keys
(`deletedKeys`, from `boardDeletedJobKeys`, which leaves out keys a live
card still holds). The host writes `{ t: 'row', state: 'dropped', reason:
'deleted' }` (no job) for a live job-bearing row among them once the key has
been in the deleted keys through one Combine, so an undo right after the
delete still finds its row. This lowers `liveBytes` then.

- A card brought back after its row was dropped (a later undo) keeps its own
  canvas data, which carries its description, scores and assessments. The
  Board treats it like a protected card (`attachProtectedCards`), so the
  next Combine keeps it. Its row is not rebuilt and the listing is not
  scored again.
- *Owner check D1:* whether a card brought back that way should instead
  disappear at the next rebuild (simpler, but undo then only lasts until the
  next Combine).

**Toast.** While full (new listings wait: the stop episode, at the ceiling
until T2 and at the cap after; reaching the cap while the Board still reads
raises none, so today's 208 MB Board does not toast on its first start), the
Job Board shows one sticky toast per Board:
`addToast({ title: 'Board is full', description: 'This Board holds as many
listings as memory safely allows. Delete cards to make room. New listings
wait in the job stream and are added, oldest first, once there is space.',
type: 'warning', dedupeKey: 'board-full:<boardId>', onDismiss })`. Toasts
never auto-dismiss (`ToastProvider` has no timer), so no duration is passed.

- It follows the state like the BigQuery check toasts
  (`createBigQueryCheckToasts`): newest on top, removed with
  `removeToastByDedupeKey` when the Board is no longer full.
- The provider's dedupe only stops a second visible copy; a dismissed one
  would come back on the next poll. So a dismissal is saved on the Board
  node (`boardFullToastDismissedAt`), and the toast is shown again only for
  a new full episode: the host keeps `fullSince` (set when the Board fills,
  cleared below 95 %), and the toast shows when `fullSince` is later than
  the saved dismissal. A restart therefore shows the same toasts.
- At most one new episode toast per Board per day, so a Board that hovers
  at the cap after each hourly trim does not raise one every hour.
- Until T2, "Delete cards" frees little, because most of the space is
  hidden rows. The toast text is reviewed with the owner when the stop is
  switched on.

### 4. `ensureTables` off the cold start

Today: 1 + 3 x 10 = 31 serial metadata calls, 5.5-6.0 s of every cold
start, on the first-window path (`openJobAppBigQueryFolders` before
`createWindow`, with the cross-process lock held).

- **Schema version.** `bigQuerySchemaVersion()` in `bigQueryTables.js`:
  `sha256` of `{ projectId, datasetId, location, tables: [name, fields,
  clustering, partitioning, dedupViewSql(name)] sorted by name }`. After a
  successful ensure it is added to `bigquery-outbox/bigquery-schema.json`
  (`{ projectId, datasetId, versions: { <version>: at } }`), written to a
  temporary file and renamed, under the outbox's cross-process lock.
  Keeping every version ensured (not only the last) means two apps or
  builds with different specs do not reset each other's fast path.
- **Fast path.** When the stored file holds this build's version,
  `ensureTables` resolves at once (timed as `ensure-tables` with
  `skipped: true`). This is every start except the first one after a schema
  change.
- **Slow path, in parallel** (same tables, same results):
  1. `dataset.exists()`, then `createDataset` if missing;
  2. one `dataset.getTables()` list call (tables and views; 20 entries, one
     page), which replaces every `exists()`;
  3. `Promise.all` over the 10 tables, each a chain: create the table if it
     is missing, or `getMetadata()` then any `setMetadata` (columns, then
     clustering, in that order); then create the `${name}_dedup` view if
     the list lacked it. The view is created after its table within the
     chain, since a view over a missing table fails.
  That is about three round trips (about 0.5 s) instead of 31. An
  `alreadyExists` (409) from a create, when two apps race, counts as done.
  The clustering update stays as it is today (it sets this build's spec).
- **Reset.** A load or query error that says a table or column is missing
  (`notFound`, "Unrecognized name") deletes the schema file and clears the
  memoized `ensured`; the next call runs the slow path and the load retries
  once. A failed slow path writes no version, as `ensured` is cleared on
  failure today.
- **First window.** On a match nothing runs before the window. On a
  mismatch the slow path still runs before the lazy stream open's phase-1
  query (which names `base_sha256` and `segment_offset`), now in about
  0.5 s.
- **Latent race fixed.** The hot record-set opens (verdicts at start, Boards
  on first intake) now await `ensureTables` before `GENERATIONS_SQL`; on the
  fast path that costs nothing.

### Tests

- `scripts/tests/board-hide-below-threshold.js`: best score over matched
  members (60 for A and 80 for B is shown, and the card floor reads
  `boardBestScore`); `board-intake-state` sends only shown rows, the location
  siblings and the counts; a shown card consolidates with a sub-70 sibling
  exactly as before; the override pool through `board-intake-candidates`
  equals today's `jobBoardOverrideListings`; hidden keys reach seen history
  exactly as before (identity rows from rows equal those from cards); the
  floor exempts unscored placeholders and protected cards; restart shows
  the same cards.
- `scripts/tests/board-body-trim.js`: trims only confirmed rows whose
  restore reproduces the mark; keeps pre-stream rows, siblings, override
  pools and rows the other-plan selector picks; a text-less re-read of a
  trimmed row is "saying less"; compare and set skips a row changed during
  the query; a judge helper given a trimmed job throws `BODY_TRIMMED`; a
  failed or timed-out restore changes no row; a stream body restores from
  `folder_files` after its day was pruned and tombstoned; an unavailable
  body is marked and not selected again.
- **Owner scenario** (in the same file): a Coordinator with members A and B.
  A rules the listing out or scores it 60; the row is trimmed. B is connected
  with an overlapping role; the stream resets for B and B is judged on the
  stream copy with the full body, gets its own verdict and score (82), and
  the card is shown with its full body. The restore stub hangs forever and
  is asserted never called, and B's step finishes in the same number of
  steps as without trimming. A second case removes the local stream day so B
  reads it lazily from `folder_files`. For two solo Searches the existing
  behaviour holds (an unchanged mark is not judged again; there is no
  per-module verdict outside a Coordinator).
- `scripts/tests/board-live-cap.js`: `liveBytes` equals the compacted file
  length; at the cap the step reads nothing, the position does not move and
  the step is not `done`; the oldest waiting listing is admitted first after
  a deletion frees room; hysteresis at 95 %; holds keep stream days from
  pruning and from being marked removed, and do not expire by age; a
  deletion drops its row only after one Combine, and a card brought back is
  kept from its own data without a new score; the full toast is deduped,
  removed when room frees, stays dismissed across a restart, and shows
  again only for a new episode at most once a day.
- `scripts/tests/bigquery-ensure-tables.js`: a stored version makes no
  calls; a mismatch makes the parallel calls and creates the same tables,
  columns, clustering and views as before, each view after its table; two
  specs' versions both stay stored; a `notFound` load resets the version; a
  409 race counts as done; a failed slow path stores no version.
- The Coordinator solo-equivalence goldens run unchanged.

### Review against the code (2026-11-27)

What the check against the code changed in this section:

- *Cap stalls the Board at once.* Today's 208 MB is above 160 MB and no
  source can confirm a trim yet, so the first start would have opened full
  and stayed full. The stop now ships only with T2 (rollout step 4); before
  that a 240 MB ceiling applies, and P1 names the missing runtime source.
- *Restore inside intake.* The other-plan re-judge runs inline in
  `board-intake-step` after a caught-up step, so a slow restore would have
  held up the next step, and a failed one would have been re-selected every
  pass. Rows that selector picks are no longer trimmed, so that path never
  restores; restores have a 20 s limit, and an unavailable body is marked
  and not selected again.
- *Stream bodies after pruning.* `ensureFolderFiles` skips a removed day and
  a tombstone hides it, so a body confirmed only by a stream day could not
  have been restored after 30 days. The restore now reads the pinned chunks
  from `folder_files` directly.
- *Override pool.* The override scores filtered and all scored rows,
  hidden ones included; the earlier text could be read as filtered only.
  Its pool is now stated, and it is not trimmed while the override is on, so
  a Combine never waits on BigQuery.
- *Location consolidation.* Leaving sub-70 rows out would have changed shown
  "Multiple locations" cards. Location siblings are now sent and kept.
- *Card floor.* It would have hidden a Coordinator card shown for another
  member's 80 (it read the origin's 60), unscored placeholders (fallback 50)
  and cards the user applied to. It now reads `boardBestScore` and exempts
  both.
- *Holds.* A 90-day expiry would have dropped waiting listings, and in lazy
  mode the held day would still have been marked removed. Holds no longer
  expire by age and keep the day from being marked removed.
- *Deletion undo.* Rebuilding a row from the card could change the mark and
  score the listing again. The drop now waits one Combine, and a card
  brought back later is kept from its own data.
- *Toast.* `ToastProvider` has no `duration`; its dedupe does not keep a
  dismissal. The dismissal is saved per full episode, survives a restart,
  and new episodes toast at most once a day.
- *Trim at quit.* Dropped: a quit no longer makes a BigQuery query.
- *Measure.* `liveBytes` now counts the local lines (which embed the job),
  not the BigQuery codec's records.
- *ensureTables.* Views are created after their table; every ensured
  version is kept, so two apps with different specs do not keep resetting
  each other; the schema file is written atomically under the outbox lock.
- *Presence queries.* QUALIFY orders by `ingested_at` like the dedup views,
  the archive check skips sightings and tombstones and pins the `recordId`,
  `@since` uses the stream day, and the trimmer refuses to trim if a source
  table gains a partition expiration.

### Owner decisions (decided 2026-11-27)

The owner approved the four changes and said "go with your recommendations".
No decision in this section is open any more.

- **T2: yes.** A hidden row whose whole job the Board's own push put in
  `hot_board_records` keeps only a stub locally: the row fields as they are
  (key, state, reason, mark, `runId`, `planKey`, verdicts, scores,
  origin) and a stub job (`boardStubJob`: identity, the shown score,
  `rawScore`/`scoreStatus`, the matched criteria names, about 0.5 KB a line;
  measured 630 B). The whole job comes back from BigQuery in one batched,
  day-pruned query before any judgement or display. The stop at the cap is
  on by default (`INFINITE_CANVAS_BOARD_STOP_AT_CAP=0` switches it off); the
  240 MB ceiling stays as the safety net (see "Built" below).
- **P1: the Board's own push, confirmed by the record set's manifest.** It is
  the simplest correct source: it is written at runtime, it holds every row
  (today's included, after the first push), and its manifest only ever
  adopts rows a BigQuery query returned (`presentKeys`), so a row queued in
  the outbox never counts. A checkpoint push during the session
  (`checkpointBigQueryRecordSet`) makes new rows stubbable in the same
  session instead of only after the next quit.
- **T1: not built, because `listing_events` does not hold the full body
  text.** Verified on real data: a dry run (69,393,854 B) and one query
  (63,963,136 B billed) over `listing_events` since 2026-11-25 found 9,366
  listing and 2,457 update events, 6,397 listings with a snippet and only
  1,825 with a description, most of them capped at 500 characters. A trim
  needs the exact text back (`boardArchiveSource` and the stream check both
  require byte-equal bodies, and the restore must reproduce the row's mark),
  so a truncated event can never confirm a trim: rows would either never
  confirm (an 89 MB query each time for nothing) or, with a relaxed check,
  be trimmed against text that cannot restore them. The owner's condition
  ("only if `listing_events` reliably holds the full body") is not met.
  It is not needed either: `hot_board_records` holds every Board row whole
  once the first push lands, which confirms today's rows too, and a stub
  frees about 97 % of a row where a body trim frees about 32 %.
- **H1: hidden.** A capped card (raw score at least 70, shown score below 70)
  counts as below 70: the shown score is what the user sees. `boardRowShown`
  already reads the shown `matchScore`; a test pins it.
- **D1: kept.** A card brought back (Undo) after its row was dropped keeps
  its own canvas data: the Combine treats a card whose listing key the host
  reports as `dropped:deleted` (`deletedRowKeys` in `board-intake-state`) as a
  protected card (`attachProtectedCards`), so nothing rebuilds or rescores
  it.
- **Deletions that free space: built.** The Board sends
  `deletedSettledKeys` (the deleted keys the last finished Combine started
  with, still deleted and held by no live card); the host writes
  `dropped:deleted` (no job; a Coordinator row's members all get the same
  verdict) inside the serialized append, never for a key with a card on the
  canvas.

### Built 2026-11-27 (stubs, P1, deletions)

- `shared/electron/bigquery/bigQueryRecordSet.js`: the manifest keeps each
  confirmed row's push time (`at`, its `recorded_at`), and a rebuild keeps it
  for an unchanged record (`manifestOf(records, previous)`); rows only the
  outbox holds get none. `readBigQueryRecordSetConfirmed(spec)` reads the
  confirmed entries from the state file (no query).
  `checkpointBigQueryRecordSet(spec)` is a release with `keep: true`: the same
  diff, rows and confirmation query, but the lease and the file stay, no new
  generation starts, and it refuses when another live process holds the set.
- `boardListingRecordSet.js`: `boardJobSha`, `boardListingConfirmedJobs`
  (jobSha → push time), `checkpointBoardListingStore`,
  `isBoardListingStoreInBigQuery`. Timed as `record-set-checkpoint`.
- `boardListingStore.js`: `BOARD_STUB_JOB_FIELDS`, `boardStubJob`,
  `boardJobStubbed`; the summary counts `bodyStubbed`.
- `boardBodyTrim.js`: the pass stubs first (the manifest, every candidate,
  no query), compare and set includes the job's sha; the archive and stream
  checks run only for rows no push confirmed. It reports `unconfirmedChars`.
- `boardBodyRestore.js`: `BOARD_JOB_RESTORE_SQL` (base table, QUALIFY, the
  pushes' days as an array of DATEs, store/scope/record_type/record_id,
  `deleted IS NOT TRUE`; the text's sha256 must be its id and the job must
  give the row's mark), halved by days on the bytes limit; the expiration
  check now covers `hot_board_records`. Dry run: 0 B (the table is still
  empty: the first push is the first quit, or checkpoint, on this build). It
  is in `boardBodyQueries`, so `scripts/bigquery-dry-run-check.mjs` runs it.
- `boardIntake.js`: a stub judged again is saved whole (its job is new) and
  becomes a stub again once a push confirms it.
- `boardIntakeHandlers.js`: the trim run pushes first (a checkpoint) when the
  hidden text no push confirmed passes 16 MB, or near the cap;
  `boardDeletedRowRecords` and `deletedSettledKeys`; `deletedRowKeys` in the
  state. The stop at the cap applies once the Board is held in BigQuery and
  holds stubs (or made some in this process). Before that (today's 208 MB
  Board on its first start of the new build) the ceiling applies, so the
  Board never opens full and no toast shows while the first push and stub
  pass run (they start at once, since the Board is above 90 % of the cap).
- `boardLiveCap.js`: `boardLiveStopAtCap` defaults to on.
- Renderer: `JobBoardNode.jsx` sends `deletedSettledKeys` and protects cards
  of dropped rows; `jobBoardIntakeCache.js` keeps `deletedRowKeys`.
- Cost: a checkpoint is a load job (free) and one `hot_records:present`
  query (10 MiB minimum), at most once an hour per Board while it has
  unconfirmed hidden text: at most about 7 GiB a month. A restore bills only
  the pushes' days of one Board, clustered by record id.

**Simulation** (`scripts/tests/board-row-stub.js`, scaled 1:100 in keys,
rows at their real size; 208 MB start, 38 keys a scaled day = 3.8k a day,
2 % shown, 30 % scored below 70, 50 % ruled out, 18 % wrong role; half of
each day's new cards deleted each evening; hourly trim pass):

| Scenario | Peak | Day 2 | Day 30 | Growth | Stopped |
|---|---:|---:|---:|---:|---:|
| Open for 30 days (checkpoints only) | 209 MB | 14 MB | 76 MB | 1.8 MB/day | 0 h |
| Quit every night | 209 MB | 18 MB | 76 MB | 1.8 MB/day | 0 h |
| BigQuery down days 10-13 | 209 MB | 14 MB | 76 MB | 1.8 MB/day | 34 h, drained by day 14; 1 toast |
| No deletions, until full | 209 MB | 20 MB | 117 MB | 3.1 MB/day | from day 45 at 154 MB; 1 toast; up to 7.7k waiting; drained the day deletions began |
| No deletions, BigQuery never reachable | 239 MB | 239 MB | 239 MB | stopped at the ceiling | from day 1; 1 toast for 30 days; 1.4k waiting on day 1, 112k on day 30 |

Where the user deletes cards no toast shows and nothing waits at the end of
any day. Every streamed listing not yet taken waits, unread, in the stream:
the rows taken are always the oldest listings, with none skipped. Every
stub's job comes back byte for byte, and a restart measures the same record. A second case fills a Board with rows that cannot be stubbed:
it stops, nothing is read, and after deletions (through one Combine) the
waiting listings are taken oldest first with none skipped.

### Review fixes (2026-11-27, after the build)

- *Deleting cards on a stopped Board.* Deleting a card changes no listing, so
  while the Board read nothing no Combine ran, no deleted row was dropped and
  the Board stayed full (after a restart too). The intake tick now flags a
  stopped Board whose deleted cards wait for a Combine
  (`jobBoardDeletionsAwaitCombine`), and the Board's own rebuild runs one;
  the next tick drops the rows. After a restart a stopped Board combines once.
  The simulation now models when a Combine really runs (new rows, or this
  trigger) and fails without it.
- *Board preferences and kept text.* The override pool was re-read after every
  rows change, and every page with stubs ran a `hot_board_records` restore
  whose text was dropped afterwards: dozens of restores an hour while
  scraping, enough to pass the free tier. Now the first read of the pool
  fetches every kept text of the pool in one batched query (chunks of 20,000
  rows, 120 s limit) and writes those rows back whole. The pool is not trimmed
  while the override is on, so every later read is local; once the override
  is cleared the rows become stubs again after the next push confirms them. A
  failed fetch waits 5 minutes. Cost: one restore of the pool's push days per
  time the override is switched on (today's Board: about 200 MB). With the
  override on, the pool's text counts in `liveBytes` as it did before
  stubbing, so the Board stops at the 240 MB ceiling instead of the cap
  (`boardLiveLimitsFor`; the window passes `overrideActive` to
  `board-intake-state` and the step, so a restart computes the same limit):
  switching Board preferences on does not stop today's 208 MB Board at once.
  It can still fill while they stay on (about 76 MB a day of new hidden text
  while scraping, so about half a day from today's size); the full toast then
  says to clear the Board preferences, which is what makes room (the pool
  becomes stubs again after the next push). This is a limit of the override
  (it reads every saved listing in full), not of normal use.
- *Member outcome on a stub.* A member-outcomes record on a stubbed
  Coordinator row kept the stub of the old origin's whole job, so a restore
  brought back the old score and assessment. What the outcome adds (score,
  assessment, role screens of the new origin) is now kept as
  `bodyTrim.overlay`, and the restore puts it over the whole job
  (`boardMemberStubRestoredJob`): the restored job is the one the same outcome
  gives without stubs (tested against the plain run).
- *Location siblings.* `board-intake-state` starts the text fetch of a stubbed
  row that became a location sibling and says `siblingTextPending`; the
  Board's own rebuild waits for it, so the "Multiple locations" card is the
  same as without stubs. After a failed fetch (BigQuery cannot be read) it
  builds without waiting and the card can miss that location until a later
  fetch succeeds; nothing can bring the text back while BigQuery is
  unreachable.
- *Toast once a day.* A new episode held back by the once-a-day rule now says
  when it may show (`recheckAt`), and the Board shows it then, so a restart
  shows the same toasts.

**Limit.** The growth after stubbing is the stubs themselves (about 3k a day
at 630 B) and the kept cards. At 1.8 MB a day the 160 MB cap is reached
about 75 days after the first push without other action; a user who deletes
no cards grows 3.1 MB a day and reaches it on about day 45. The follow-ups that
raise it are the line-by-line read and encode (then the cap can rise to
400 MB, about 7 months), or a smaller stub (the store, scope and the second
mark are redundant, about 150 B).
