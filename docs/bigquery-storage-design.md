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
  hook only builds rows and queues them in memory, so the apps work offline
  unchanged.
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
| Research cache | `<shared>/company-research-cache.json` | (not yet created) | merge-rewrite per burst of answers | **Disk + BQ** | `records` / `company-research-cache` |
| Coordinator registry | `<shared>/job-coordinators.json` | <10 KB | on membership change | **Disk + BQ** | `records` / `job-coordinators` |
| Career snapshots | `<shared>/career-snapshot-store/career-snapshots/<id>.json` | 7.8 MB | create-once per approved import | **Disk + BQ** | `files` / `career-snapshots` |
| Career incremental / clean layers | `<shared>/career-snapshot-store/{incremental-compilations,clean-layers}` | small | optimization caches | Disk only (derived) | — |
| App presence | `<shared>/apps/<role>.json` | bytes | every few seconds | Disk only (hot) | — |
| Run staging / manifest / last-run | `<canvasDir>/<base>.jobs-staging*.jsonl`, `.jobs-run*.json`, `.jobs-last-run*.json` | transient | many writes per run; deleted on clean finish | Disk only (in-flight; raw rows reach job streams) | — |
| Board listing store | `<canvasDir>/<base>.board-listings.<h>.<h>.jsonl` | ~20 MB | appended per judged batch; compacted | **Disk + BQ** (rows, run, status; `pos` stays local) | `records` / `board-listings` |
| AI usage log | was `<userData>/claude-task-usage.jsonl` | 0.3–4.2 MB (moved) | one line per AI call (≈260–4,100/day) | **BigQuery only** | `records` / `claude-task-usage` |
| AI replay samples | was `<userData>/ai-replay-samples/<task>/*.json` | 1.6–46 MB (moved) | one ~51 KB sample per AI call | **BigQuery only, sampled** (≤12/task/day/app) | `records` / `ai-replay-samples` |
| Official postings | `<userData>/official-postings/{aliases,texts}` (judge log: BigQuery only) | 27–28 MB | per resolved posting / per judge call | **Disk + BQ**; judge log **BigQuery only** | `records` / `official-posting-records`, `official-posting-judgments`; `files` / `official-posting-texts` |
| Application improvement | `<userData>/application-improvement/` | 8 MB | per generate/save | **Disk + BQ** | `records` / `application-edit-pairs`, `-summaries`, `career-imports`; backfill also copies archive/reviews files |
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

**Hot stores (pending).** These are the stores runs read: job streams,
seen-jobs history, Board listing state, career snapshots, the verdict,
research and official-posting caches, and application-edit state. The user
ruled that network dependency does not matter, and that temporary local data
plus one push at the end is acceptable to avoid delays during processing. The
plan:
- each run loads what it needs from BigQuery at start;
- it keeps working state on local disk while it runs;
- it pushes once at the end;
- it then deletes the local copy.

That rework touches the run and intake paths the Coordinator session owns, and
is scheduled with it.

## Schemas

Every table starts with the same envelope:

- `dedup_key STRING REQUIRED`
- `recorded_at TIMESTAMP REQUIRED`: the record's own time, or the mirror time
  when the record has none
- `ingested_at TIMESTAMP REQUIRED`
- `app STRING`: `job-search`, `job-board` or `backfill`

Tables are DAY-partitioned on `recorded_at`. Every table has a
`<table>_dedup` view. `JSON` columns hold the full original record, so no field
is lost when a typed column is missing.

| Table | Typed columns | Clustered by |
|---|---|---|
| `listing_events` | `stream_id, run_id, event_type` (listing/update/status/member-outcomes), `source_id, listing_key, query, query_index, page, title, company, location, url, payload JSON` | `source_id, event_type` |
| `jobs_history` | `history_file, seen_date DATE, source, company, title, location, url, payload JSON` (v2's `brief`, `state` and `briefKey` are in `payload`) | `source` |
| `records` | `store REQUIRED, record_type, record_id, source_path, payload JSON` | `store, record_type` |
| `files` | `store, rel_path, content_sha256, size_bytes, modified_at, encoding` (utf8/base64), `chunk_index, chunk_count, content`. Files over 4 Mi characters are split; rebuild with `STRING_AGG(content, '' ORDER BY chunk_index)` | `store` |
| `listing_archive` | `schema_version INT64 REQUIRED, record_kind, platform, search_key, listing_key, content_hash, scraped_at, record JSON`. `dedup_key` is the archive's `recordId` | `platform, search_key, record_kind` |
| `listing_coverage` | `schema_version INT64 REQUIRED, platform, search_key, covered_from DATE, covered_to DATE, scraped_at, record JSON`. `dedup_key` is the `recordId` | `platform, search_key` |

**Identity rules** (what makes a new row):

- **Listing and update events:** stream + record without `at`. Re-emitting the
  same content in the same run is one row, but changed content is a new row.
- **Status lines:** every line is a new row.
- **Jobs history:** each CSV row.
- **Verdicts:** key + outcome + reason + companies, ignoring `usedAt`.
- **Research:** key + result + negative.
- **Log lines:** the whole line.
- **Files:** path + content SHA + chunk.

## Read API

```js
import { queryBigQuery, getBigQueryClient } from 'shared/electron/bigquery/bigQueryClient.js';
const { rows, bytesProcessed } = await queryBigQuery({
  query: `SELECT source_id, COUNT(*) n FROM ${getBigQueryClient().tableRef('listing_events_dedup')}
          WHERE event_type = 'listing' AND recorded_at >= @since GROUP BY 1`,
  params: { since: '2026-11-01' },
});
```

- **Batch only.** It is not for a run's hot path.
- **Cost guard.** `maximumBytesBilled` defaults to 50 GB per query, so a
  runaway query cannot spend the monthly free 1 TB in one go. `dryRun: true`
  returns the bytes a query would scan.
- **Status.** `bigQueryMirrorStatus()` returns `state.json`: last success, last
  error, backoff, rows loaded per table, and failed batches.

## Listing archive interface

This interface is for the Coordinator session. Its archive spec is in
docs/coordinator-only-scraping-and-listing-archive.md, under "The BigQuery
interface it needs". That session owns the archive itself: keys, the local
index, serving rules and eviction. The archive works with this interface
absent or failing.

**Module:** `shared/electron/bigquery/listingArchiveStore.js`. Table names
starting `listing_archive` or `listing_coverage` are reserved for the archive.

```js
import { onArchiveAppend, queryListingArchive, queryListingCoverage } from '…/shared/electron/bigquery/listingArchiveStore.js';

onArchiveAppend(records);   // after each batched archive write; returns rows queued
```

**What a record carries:**

- `recordId`: required, 8–128 characters of `[A-Za-z0-9_.:-]`, for example
  `sha256(key + contentHash + scrapedAt)`. It becomes the `dedup_key`.
- `schemaVersion`: an integer, default 1.
- `kind`: `'coverage'` goes to `listing_coverage`; any other kind (card,
  detail, sighting, tombstone…) goes to `listing_archive`.
- Indexed into typed columns: `platform`, `searchKey`, `listingKey` (or
  `key`), `contentHash`, `scrapedAt`, and for coverage `coveredFrom` /
  `coveredTo`.
- The whole record is also kept as JSON in `record`.

**How `onArchiveAppend` behaves:**

- **Append-only.** Rows are never rewritten.
- **Idempotent.** A repeated `recordId` folds in the process, in the seen-key
  files and in the `_dedup` views.
- **Non-blocking.** It is synchronous and queues to the local outbox without
  touching the network. It never throws; malformed records are skipped and
  counted.
- **Bounded.** One call takes at most 5,000 records. The outbox has a 256 MB
  disk cap; rows past it are dropped and counted.
- **Off is a no-op.** It does nothing when the mirror is off (tests,
  `INFINITE_CANVAS_BIGQUERY=0`).

**Manual rehydrate after a local wipe.** These queries never run on a run's
path; rows reach BigQuery only after a flush, which takes minutes.

```js
await queryListingArchive({ searchKey, from: '2026-11-01', to: '2026-11-30', kinds: ['card'] }); // records scraped in [from, to], oldest first
await queryListingCoverage({ searchKey, from, to });                                           // coverage overlapping [from, to]
```

Both return the original records as published. Rehydrated rows must pass the
archive's own serving rules.

**Run-start snapshot.** The archive is BigQuery-only, so a run reads it once
at start:

```js
const snap = await queryListingArchiveSnapshot({ platform, listingKeys, searchKeys, since });
// { ok, byListingKey: Map<listingKey, latestRecord>, rows, durationMs, error? }
```

- **One batched query** over `listing_archive`: one platform, rows with a
  matching listing key or search key, `recorded_at >= since`. It keeps the
  latest record per listing key, ordered by `scraped_at`, then `ingested_at`.
- **Inputs are bounded:** each key list takes at most 20,000 keys.
- **Fails open.** It never throws. After a 10 s timeout (`timeoutMs`), or on
  any query, credential or network error, it returns
  `{ ok: false, byListingKey: new Map() }`, and the run reads everything live.
  - **Server-side bounds:** the job is cancelled after the same timeout and is
    capped at 5 GB billed.
  - **Lag:** records from the last few minutes may not be loaded yet, so a miss
    always means "read live".
- **Cost.** The table is clustered by `platform, listing_key, search_key,
  record_kind` and partitioned by day, so `since` and `platform` prune the
  scan. A live call against the empty table took 1.2 s.

## Cost (free tier: 10 GiB storage, 1 TiB queries a month; batch loads free)

The free storage allowance is per month and covers the dataset's billed bytes.
With the `PHYSICAL` model, those are compressed bytes, including 48 h of time
travel and 7 days of fail-safe.

**Measured after the backfill (2026-11-26):** about 959 MB logical.

| Table | Rows | Logical size |
|---|---|---|
| `listing_events` | 19,216 | 94 MB |
| `jobs_history` | 12,896 | 5 MB |
| `records` | 54,728 | 280 MB |
| `files` | 3,577 | 580 MB, of which 530 MB is AI test runs |

BigQuery fills in physical byte statistics a few hours after a load. The gzip
ratio of the same data is 4.2× for job streams and 5.8× for replay samples,
which puts the backfill at roughly 0.2 GB physical.

To check the real figure:

```sql
SELECT table_name, total_rows, total_logical_bytes/1e9 AS logical_gb, total_physical_bytes/1e9 AS physical_gb
FROM `job-search-store-57140e.region-us`.INFORMATION_SCHEMA.TABLE_STORAGE
WHERE table_schema = 'job_search';
```

**Growth per year**, physical at ~4.5×:

| Source | Typical (scraping ~⅓ of days, few tasks at the cap) | Worst case (every day, every task at the cap) |
|---|---|---|
| Job streams (18–37 MB per active day) | ~3 GB logical → ~0.7 GB | 13.5 GB → ~3 GB |
| AI replay samples (cap 12/task/day/app × ~51 KB; ~25 tasks) | ~2 GB → ~0.35 GB | 11 GB → ~1.9 GB |
| Usage, judgments, verdicts, Board rows, history, postings | ~1 GB → ~0.2 GB | 2 GB → ~0.4 GB |
| Files (snapshots, reports, texts, test runs) | ~0.5 GB → ~0.1 GB | 1 GB → ~0.2 GB |
| **Total** | **~1.4 GB/yr: free for ~7 years** | **~5.5 GB/yr: free for ~1.8 years** |

Without the replay cap, a busy day of up to 4,100 AI calls × 51 KB would add up
to ~75 GB logical a year.

Queries cost almost nothing at this scale. A full scan of every `_dedup` view is
a few GB, against 1 TiB free per month. Each query is capped at 50 GB billed.

**If storage nears 10 GiB:**

1. Lower `AI_REPLAY_MIRROR_PER_TASK_PER_DAY`
   (`shared/electron/bigquery/bigQueryStoreHooks.js`).
2. Or accept a few cents a month: physical storage is about $0.04/GiB/month
   active and $0.02 long-term, and tables untouched for 90 days become
   long-term automatically.

The $1/month budget alert reports any spend.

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
