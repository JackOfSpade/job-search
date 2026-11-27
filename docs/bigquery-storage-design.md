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
- The role-screen verdict cache waits for the Coordinator session's change to `jobRoleScreenVerdicts.js`.
- Job streams, seen-jobs history and Board listing state are the Coordinator session's.
- The legacy `infinite-canvas` folders belong to the canvas app, which still runs on its own data.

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
| BigQuery unreadable at app start | a folder kept only in BigQuery cannot be rebuilt | the app asks Retry / Quit and never opens an empty folder |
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
